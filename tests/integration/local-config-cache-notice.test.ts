/**
 * tests/integration/local-config-cache-notice.test.ts
 * K3D（步骤 3B-4）：浏览器本地副本（IndexedDB）不可用但设置仍可保存到酒馆时，界面提醒一次。
 *
 * 使用真实 tavern-storage + profile-repo + settings-service + notice-hub +
 * settings-persistence-notice，仅在宿主边界模拟 indexedDB / SillyTavern extension_settings。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockTopLevelWindow,
  mockIsIndexedDbAvailable,
  mockLogWarn,
  mockLogError,
  mockRefreshRescue,
} = vi.hoisted(() => ({
  mockTopLevelWindow: {} as any,
  mockIsIndexedDbAvailable: vi.fn(() => true),
  mockLogWarn: vi.fn(),
  mockLogError: vi.fn(),
  mockRefreshRescue: vi.fn(async () => undefined),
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

vi.mock('../../src/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/utils')>();
  return {
    ...actual,
    logWarn_ACU: (...args: any[]) => {
      mockLogWarn(...args);
      return actual.logWarn_ACU(...args);
    },
    logError_ACU: (...args: any[]) => {
      mockLogError(...args);
      return actual.logError_ACU(...args);
    },
  };
});

vi.mock('../../src/shared/idb-import-temp', () => ({
  isIndexedDbAvailable_ACU: mockIsIndexedDbAvailable,
  idbWriteRequest_ACU: vi.fn(async (_tx: any, fn: (tx: any) => any) => {
    const req = fn(_tx);
    if (req && req.__delayPromise) {
      await req.__delayPromise;
    }
    if (req && req.__rejectError) {
      throw req.__rejectError;
    }
    return req?.result;
  }),
  idbRequestToPromise_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => [],
  saveChatToHost_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../src/service/chat/chat-service', () => ({
  getChatArray_ACU: () => [],
  saveChatToHost_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../src/data/storage/chat-history', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/data/storage/chat-history')>(),
  getActiveChatStorageIdentity_ACU: () => 'chat-k3d-1',
}));

vi.mock('../../src/service/settings/character-scope', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/service/settings/character-scope')>(),
  getCurrentCharacterScopeKey_ACU: () => 'char_default',
  resolveCurrentCharacterScope_ACU: () => ({ key: 'char_default', reliable: true }),
}));

vi.mock('../../src/presentation-v2/composables/useSettingsPersistence', () => ({
  SETTINGS_UNSAVED_TEXT_ACU: '配置未写入磁盘。',
  exportSettingsNamespaceBackup_ACU: vi.fn(() => true),
}));

vi.mock('../../src/presentation-v2/composables/useSettingsRescue', async () => {
  const { shallowRef } = await import('vue');
  return {
    settingsRescueCandidate_ACU: shallowRef(null),
    formatSettingsRescueTime_ACU: () => '2026/1/1 00:00:00',
    isSettingsRescueChecked_ACU: () => true,
    refreshSettingsRescueCandidate_ACU: mockRefreshRescue,
  };
});

import {
  STORAGE_KEY_GLOBAL_META_ACU,
  getProfileSettingsKey_ACU,
  getProfileTemplateKey_ACU,
} from '../../src/shared/data-constants';
import {
  __resetNoticeHubForTests_ACU,
  getNoticeHubSnapshot_ACU,
  notify_ACU,
  shiftNotice_ACU,
} from '../../src/shared/notice-hub';
import {
  clearProfileTemplateReadFailed_ACU,
  isProfileTemplateReadUnreadable_ACU,
  markProfileTemplateReadFailed_ACU,
  setSettingsStorageReadyForSave_ACU,
} from '../../src/shared/settings-load-readiness';
import {
  TAVERN_BRIDGE_GLOBAL_KEY_ACU,
  TAVERN_SETTINGS_NAMESPACE_ACU,
  _resetTavernStorageState_ACU,
  configIdbCache_ACU,
  configIdbDeletedKeys_ACU,
  configIdbRemoveCached_ACU,
  ensureConfigIdbCacheLoaded_ACU,
  initTavernSettingsBridge_ACU,
  isConfigIdbCacheLoadFailed_ACU,
  retryConfigIdbCacheLoad_ACU,
} from '../../src/data/storage/tavern-storage';
import { _resetSettingsSaveConfirm_ACU } from '../../src/data/storage/settings-save-confirm';
import { settings_ACU } from '../../src/service/runtime/state-manager';
import * as settingsServiceModule from '../../src/service/settings/settings-service';
import {
  LOCAL_CONFIG_CACHE_UNAVAILABLE_NOTICE_TEXT_ACU,
  TEMPLATE_READ_FAILED_NOTICE_TEXT_ACU,
  loadSettings_ACU,
  retrySettingsLoadAfterIdbFailure_ACU,
  saveSettings_ACU,
} from '../../src/service/settings/settings-service';
import {
  _resetSettingsPersistenceNotice_ACU,
  installSettingsPersistenceNotice_ACU,
} from '../../src/presentation-v2/bootstrap/settings-persistence-notice';

const VALID_TEMPLATE_A = JSON.stringify({
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: {
    name: '用户真实模板A',
    content: [['row_id', '字段1']],
    sourceData: { ddl: 'CREATE TABLE t_a (row_id INTEGER PRIMARY KEY, f1 TEXT);' },
  },
});

interface FakeIdbController {
  mode: 'ok' | 'open-error' | 'put-error';
  data: Map<string, string>;
  openCalls: number;
  errorName: string;
  secretMessage: string;
  failPutKeys: Set<string>;
  delayPutKeys: Map<string, Promise<void>>;
  install: () => void;
}

function createFakeIdbController(initialEntries: Array<[string, string]> = []): FakeIdbController {
  const controller: FakeIdbController = {
    mode: 'ok',
    data: new Map(initialEntries),
    openCalls: 0,
    errorName: 'QuotaExceededError',
    secretMessage: 'sk-idb-secret-leak-99999',
    failPutKeys: new Set<string>(),
    delayPutKeys: new Map<string, Promise<void>>(),
    install() {
      mockTopLevelWindow.indexedDB = {
        open: () => {
          controller.openCalls += 1;
          const openReq: any = {};
          if (controller.mode === 'open-error') {
            queueMicrotask(() => {
              const err = new Error(controller.secretMessage);
              err.name = controller.errorName;
              openReq.error = err;
              openReq.onerror?.();
            });
            return openReq;
          }
          const db = {
            objectStoreNames: { contains: () => true },
            createObjectStore: vi.fn(),
            transaction: () => ({
              objectStore: () => ({
                openCursor: () => {
                  const cursorReq: any = {};
                  const entries = [...controller.data.entries()];
                  let index = 0;
                  const emitNext = () => {
                    queueMicrotask(() => {
                      if (index < entries.length) {
                        const [key, value] = entries[index++];
                        cursorReq.result = { key, value, continue: emitNext };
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
                  const delayPromise = controller.delayPutKeys.get(key);
                  if (controller.mode === 'put-error' || controller.failPutKeys.has(key)) {
                    const err = new Error(controller.secretMessage);
                    err.name = controller.errorName;
                    return { __rejectError: err, ...(delayPromise ? { __delayPromise: delayPromise } : {}) };
                  }
                  controller.data.set(key, String(value));
                  return { result: key, ...(delayPromise ? { __delayPromise: delayPromise } : {}) };
                },
                delete: (key: string) => {
                  if (controller.mode === 'put-error') {
                    const err = new Error(controller.secretMessage);
                    err.name = controller.errorName;
                    return { __rejectError: err };
                  }
                  controller.data.delete(key);
                  return { result: undefined };
                },
              }),
            }),
          };
          openReq.result = db;
          queueMicrotask(() => openReq.onsuccess?.());
          return openReq;
        },
      };
    },
  };
  return controller;
}

function setupCompleteTavernNamespace(options: { includeTemplate?: boolean; apiKey?: string } = {}) {
  const apiKey = options.apiKey ?? 'sk-config-secret-12345';
  const entries: Record<string, string> = {
    [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
      version: 1,
      activeIsolationCode: '',
      isolationCodeList: [],
      migratedLegacySingleStore: true,
    }),
    [getProfileSettingsKey_ACU('')]: JSON.stringify({
      dataIsolationCode: '',
      apiPresets: [{ name: '原预设', apiMode: 'custom', apiConfig: { apiKey, model: 'gpt-test' } }],
    }),
  };
  if (options.includeTemplate !== false) {
    entries[getProfileTemplateKey_ACU('')] = VALID_TEMPLATE_A;
  }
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

function getLocalCacheNotices() {
  return getNoticeHubSnapshot_ACU().notices.filter(
    (n) => n.kind === 'warning' && n.text === LOCAL_CONFIG_CACHE_UNAVAILABLE_NOTICE_TEXT_ACU,
  );
}

function resetAll() {
  vi.clearAllMocks();
  _resetSettingsPersistenceNotice_ACU();
  Object.keys(mockTopLevelWindow).forEach((k) => delete mockTopLevelWindow[k]);
  configIdbCache_ACU.clear();
  configIdbDeletedKeys_ACU.clear();
  _resetTavernStorageState_ACU();
  _resetSettingsSaveConfirm_ACU();
  __resetNoticeHubForTests_ACU();
  clearProfileTemplateReadFailed_ACU();
  setSettingsStorageReadyForSave_ACU(false);
  (settingsServiceModule as any)._resetLocalConfigCacheNoticeStateForTests_ACU?.();
  mockIsIndexedDbAvailable.mockReturnValue(true);
}

beforeEach(() => {
  resetAll();
});

afterEach(async () => {
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 0));
  resetAll();
});

describe('K3D：本地副本（IndexedDB）不可用但设置仍可保存到酒馆时的界面提醒', () => {
  it('启动正常后保存时 IndexedDB 写入失败：保存仍成功到酒馆，界面提醒一次，重复保存不再弹，且不含密钥或“终止”', async () => {
    const { saveFn } = setupCompleteTavernNamespace({ apiKey: 'sk-config-secret-12345' });
    const idb = createFakeIdbController();
    idb.mode = 'ok';
    idb.install();

    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 运行期 IndexedDB 写入失败，但酒馆设置仍可正常保存
    idb.mode = 'put-error';
    settings_ACU.apiPresets.push({ name: '降级写入预设1' });
    const firstSave = saveSettings_ACU();
    expect(firstSave.saved).toBe(true);
    expect(firstSave.storageType).toBe('tavern');
    expect(saveFn).toHaveBeenCalled();

    // 等待异步 IndexedDB 写入失败完成
    await new Promise((resolve) => setTimeout(resolve, 10));

    const noticesAfterFirst = getLocalCacheNotices();
    expect(noticesAfterFirst).toHaveLength(1);
    expect(noticesAfterFirst[0].alwaysShowContent).toBe(true);
    const noticeText = noticesAfterFirst[0].text;
    expect(noticeText).toContain('酒馆');
    expect(noticeText).toContain('本地');
    expect(noticeText).toContain('不可用');
    expect(noticeText).not.toContain('终止');
    expect(noticeText).not.toContain('sk-config-secret-12345');
    expect(noticeText).not.toContain(idb.secretMessage);

    // 模拟界面已展示这条提醒
    const displayed = shiftNotice_ACU();
    expect(displayed?.text).toBe(LOCAL_CONFIG_CACHE_UNAVAILABLE_NOTICE_TEXT_ACU);

    // 重复保存不再弹
    settings_ACU.apiPresets.push({ name: '降级写入预设2' });
    expect(saveSettings_ACU().saved).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 日志也不含配置原文或密钥
    const allLogs = [...mockLogWarn.mock.calls, ...mockLogError.mock.calls].flat().map(String).join('\n');
    expect(allLogs).not.toContain('sk-config-secret-12345');
    expect(allLogs).not.toContain(idb.secretMessage);
  });

  it('同一次页面会话只提醒一次：已展示后切换聊天（重复 loadSettings）、重复保存与并发加载均不再弹', async () => {
    vi.useFakeTimers();
    setupCompleteTavernNamespace();
    const idb = createFakeIdbController();
    idb.mode = 'open-error';
    idb.install();

    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    // 并发/连续加载只产生 1 条
    loadSettings_ACU();
    loadSettings_ACU();
    expect(getLocalCacheNotices()).toHaveLength(1);

    // 模拟界面展示完成
    const shown = shiftNotice_ACU();
    expect(shown?.text).toBe(LOCAL_CONFIG_CACHE_UNAVAILABLE_NOTICE_TEXT_ACU);
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 推进超过 notice-hub 的 1.2 秒短期去重窗口，模拟切聊天重载和重复保存
    vi.advanceTimersByTime(5000);
    loadSettings_ACU();
    expect(saveSettings_ACU().saved).toBe(true);
    vi.advanceTimersByTime(5000);
    loadSettings_ACU();

    expect(getLocalCacheNotices()).toHaveLength(0);
  });

  it('界面尚未就绪且队列被其他启动通知挤满时不丢失提醒，界面安装后仍会补齐显示一次', async () => {
    setupCompleteTavernNamespace();
    const idb = createFakeIdbController();
    idb.mode = 'open-error';
    idb.install();

    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();
    expect(getLocalCacheNotices()).toHaveLength(1);

    // 界面尚未挂载前，大量启动通知挤满 20 条 FIFO 队列，把未展示的提醒挤出队列
    for (let i = 0; i < 25; i++) {
      notify_ACU('info', `启动期普通通知-${i}`);
    }
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 界面启动并安装通知桥接后，尚未显示过的提醒被补回队列
    installSettingsPersistenceNotice_ACU();
    expect(getLocalCacheNotices()).toHaveLength(1);

    // 消费完队列，确认实际显示了一次
    let displayedCount = 0;
    while (true) {
      const next = shiftNotice_ACU();
      if (!next) break;
      if (next.text === LOCAL_CONFIG_CACHE_UNAVAILABLE_NOTICE_TEXT_ACU) displayedCount += 1;
    }
    expect(displayedCount).toBe(1);

    // 已经显示过，再次重新安装界面或重载不再弹
    _resetSettingsPersistenceNotice_ACU();
    installSettingsPersistenceNotice_ACU();
    expect(getLocalCacheNotices()).toHaveLength(0);
  });

  it('重试成功后不再显示尚未弹出的提醒（同时覆盖回补写入成功与 retrySettingsLoadAfterIdbFailure / retryConfigIdbCacheLoad）', async () => {
    setupCompleteTavernNamespace();
    const idb = createFakeIdbController();
    idb.mode = 'open-error';
    idb.install();

    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();
    expect(getLocalCacheNotices()).toHaveLength(1);

    // 降级期间保存一次，使待回补键进入队列，并在稍后经生产重试入口一起回补成功
    settings_ACU.apiPresets.push({ name: '回补成功预设' });
    expect(saveSettings_ACU().saved).toBe(true);
    await retrySettingsLoadAfterIdbFailure_ACU('settle_failed_save_retry');
    expect(getLocalCacheNotices()).toHaveLength(1);

    // 界面尚未展示前，IndexedDB 恢复且重试与回补写入均成功 -> 撤回旧提醒
    idb.mode = 'ok';
    const retryRes = await retrySettingsLoadAfterIdbFailure_ACU('test_recover_before_display');
    expect(retryRes.recovered).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(idb.data.get(getProfileSettingsKey_ACU(''))).toContain('回补成功预设');
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 随后界面就绪时也不应再补发已取消的提醒
    installSettingsPersistenceNotice_ACU();
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 再次验证直接通过 tavern-storage 的 retryConfigIdbCacheLoad_ACU 恢复同样取消尚未弹出的提醒
    resetAll();
    setupCompleteTavernNamespace();
    idb.mode = 'open-error';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();
    expect(getLocalCacheNotices()).toHaveLength(1);

    idb.mode = 'ok';
    await expect(retryConfigIdbCacheLoad_ACU()).resolves.toBe(true);
    expect(getLocalCacheNotices()).toHaveLength(0);
    installSettingsPersistenceNotice_ACU();
    expect(getLocalCacheNotices()).toHaveLength(0);
  });

  it('设置不能写入时仍显示原有禁止写入报错且不发较轻提醒；缺少当前模板时原有模板提示不变', async () => {
    // 1. 酒馆缺少 profile settings 且 IDB 失败 -> 禁止写入，不发较轻提醒
    const nsMissingProfile: Record<string, any> = {
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
      }),
      [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
    };
    mockTopLevelWindow[TAVERN_BRIDGE_GLOBAL_KEY_ACU] = {
      extension_settings: { __userscripts: { [TAVERN_SETTINGS_NAMESPACE_ACU]: nsMissingProfile } },
      saveSettingsDebounced: vi.fn(),
    };
    const idb = createFakeIdbController();
    idb.mode = 'open-error';
    idb.install();

    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    expect(() => loadSettings_ACU()).toThrow();
    const blockedSave = saveSettings_ACU();
    expect(blockedSave.saved).toBe(false);
    expect(blockedSave.code).toBe('storage_error');
    expect(blockedSave.error).toContain('配置读取失败');
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 2. 酒馆有完整设置但缺少当前模板且 IDB 失败 -> 保持原有模板提示，不发较轻提醒
    resetAll();
    setupCompleteTavernNamespace({ includeTemplate: false });
    idb.mode = 'open-error';
    idb.install();

    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    expect(() => loadSettings_ACU()).not.toThrow();

    const notices = getNoticeHubSnapshot_ACU().notices;
    expect(notices.some((n) => n.text === TEMPLATE_READ_FAILED_NOTICE_TEXT_ACU)).toBe(true);
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 即使随后保存普通设置成功，也不应把模板提示换成或叠加上较轻的本地副本提醒
    expect(saveSettings_ACU().saved).toBe(true);
    expect(getLocalCacheNotices()).toHaveLength(0);
  });

  it('同一次 saveSettings_ACU 中配置档写入失败、全局信息稍后写入成功，提醒仍在；之后删除其他键成功，提醒也仍在', async () => {
    setupCompleteTavernNamespace();
    const idb = createFakeIdbController();
    idb.mode = 'ok';
    idb.install();

    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 模拟同一次保存中配置档大键写入失败，而全局信息小键稍后写入成功
    let releaseGlobalMetaPut!: () => void;
    const globalMetaDelay = new Promise<void>((resolve) => { releaseGlobalMetaPut = resolve; });
    idb.failPutKeys.add(getProfileSettingsKey_ACU(''));
    idb.delayPutKeys.set(STORAGE_KEY_GLOBAL_META_ACU, globalMetaDelay);

    settings_ACU.apiPresets.push({ name: '部分键写入失败预设' });
    expect(saveSettings_ACU().saved).toBe(true);

    // 等待配置档写入失败触发提醒，再放行全局信息写入成功
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(getLocalCacheNotices()).toHaveLength(1);
    releaseGlobalMetaPut();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(getLocalCacheNotices()).toHaveLength(1);

    // 之后删除其他键成功，尚未弹出的提醒仍保留
    await configIdbRemoveCached_ACU('some_other_unrelated_key');
    expect(getLocalCacheNotices()).toHaveLength(1);
  });

  it('浏览器无 IndexedDB（window.indexedDB 为空）但酒馆设置可用时，加载/保存提醒一次且重试不误撤回，未连接酒馆与缺少当前模板不误弹', async () => {
    // 1. 酒馆配置完整且无 IndexedDB：加载后提醒一次，重试不撤回，重复加载和保存不再弹
    setupCompleteTavernNamespace();
    delete mockTopLevelWindow.indexedDB;
    mockIsIndexedDbAvailable.mockReturnValue(false);

    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();
    expect(getLocalCacheNotices()).toHaveLength(1);

    // IndexedDB 仍不存在时，锁定态经 retrySettingsLoadAfterIdbFailure_ACU 重载成功后，
    // 不得因为“无加载失败标记”把刚发出的提醒撤回
    setSettingsStorageReadyForSave_ACU(false);
    (settingsServiceModule as any)._set_settingsStorageReadyForSave_ACU(false);
    await expect(retrySettingsLoadAfterIdbFailure_ACU('no_idb_retry_from_locked')).resolves.toEqual({ recovered: true });
    expect(getLocalCacheNotices()).toHaveLength(1);

    // 界面消费显示一次后，重复加载与保存均不再弹
    expect(shiftNotice_ACU()?.text).toBe(LOCAL_CONFIG_CACHE_UNAVAILABLE_NOTICE_TEXT_ACU);
    loadSettings_ACU();
    const saveRes = saveSettings_ACU();
    expect(saveRes.saved).toBe(true);
    expect(saveRes.storageType).toBe('tavern');
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 2. 启动期 IndexedDB 正常、保存前变为不可用：saveSettings_ACU 提醒一次且不触发 retrySettingsLoadAfterIdbFailure_ACU
    resetAll();
    setupCompleteTavernNamespace();
    const idb = createFakeIdbController();
    idb.mode = 'ok';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();
    expect(getLocalCacheNotices()).toHaveLength(0);

    const openCallsBeforeSave = idb.openCalls;
    delete mockTopLevelWindow.indexedDB;
    mockIsIndexedDbAvailable.mockReturnValue(false);
    const saveWhenIdbGone = saveSettings_ACU();
    expect(saveWhenIdbGone.saved).toBe(true);
    expect(saveWhenIdbGone.storageType).toBe('tavern');
    expect(getLocalCacheNotices()).toHaveLength(1);
    expect(isConfigIdbCacheLoadFailed_ACU()).toBe(false);
    expect(idb.openCalls).toBe(openCallsBeforeSave);

    // 若 saveSettings_ACU 在无 IndexedDB 时误触发了 retrySettingsLoadAfterIdbFailure_ACU，
    // 处于 read_failed 隔离态的模板会被重试重新读取并解除隔离；不触发重试则隔离态应保持不变
    markProfileTemplateReadFailed_ACU('', 'read_failed');
    expect(saveSettings_ACU().saved).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(isProfileTemplateReadUnreadable_ACU('')).toBe(true);
    clearProfileTemplateReadFailed_ACU('');

    // 3. 未连接酒馆且无 IndexedDB：不发这条提醒（保持原有 tavern_unavailable 保存警告）
    resetAll();
    delete mockTopLevelWindow.indexedDB;
    mockIsIndexedDbAvailable.mockReturnValue(false);
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();
    expect(getLocalCacheNotices()).toHaveLength(0);
    const disconnectedSave = saveSettings_ACU();
    expect(disconnectedSave.saved).toBe(true);
    expect(disconnectedSave.storageType).toBe('memory');
    expect(disconnectedSave.code).toBe('tavern_unavailable');
    expect(getLocalCacheNotices()).toHaveLength(0);

    // 4. 缺少当前模板且无 IndexedDB（无法写入模板或缺少模板回退）：
    //    当模板处于 read_failed 隔离态时仍只显示原有模板提示，不发本提醒
    resetAll();
    setupCompleteTavernNamespace({ includeTemplate: false });
    const idbMissingTpl = createFakeIdbController();
    idbMissingTpl.mode = 'open-error';
    idbMissingTpl.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();
    expect(getNoticeHubSnapshot_ACU().notices.some((n) => n.text === TEMPLATE_READ_FAILED_NOTICE_TEXT_ACU)).toBe(true);
    expect(getLocalCacheNotices()).toHaveLength(0);
    mockIsIndexedDbAvailable.mockReturnValue(false);
    expect(saveSettings_ACU().saved).toBe(true);
    expect(getLocalCacheNotices()).toHaveLength(0);
  });

  it('降级期间保存后走 retrySettingsLoadAfterIdbFailure_ACU：重读成功撤回旧提醒但回补写入失败时，新提醒应保留', async () => {
    setupCompleteTavernNamespace();
    const idb = createFakeIdbController();
    idb.mode = 'open-error';
    idb.install();

    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();
    expect(getLocalCacheNotices()).toHaveLength(1);

    // 降级期间保存一次，使配置键进入待回补队列 configIdbPendingSyncKeys_ACU
    settings_ACU.apiPresets.push({ name: '待回补预设' });
    expect(saveSettings_ACU().saved).toBe(true);
    // 等待上述保存触发的后台重试（此时仍为 open-error）结束
    await retrySettingsLoadAfterIdbFailure_ACU('settle_before_flush_fail');

    // 紧接着（< 1.2 秒内）IndexedDB 可打开并读完游标（触发 onRecovered 撤回原提醒），
    // 但紧随其后的回补写入 flushPendingConfigIdbWrites_ACU 失败（触发 onWriteFailure）
    idb.mode = 'put-error';
    await expect(retrySettingsLoadAfterIdbFailure_ACU('flush_fail_after_recovery')).resolves.toEqual({ recovered: true });
    await new Promise((resolve) => setTimeout(resolve, 15));

    expect(getLocalCacheNotices()).toHaveLength(1);
  });
});
