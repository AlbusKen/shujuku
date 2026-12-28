/**
 * independent-modules-store.test — 独立模块 Pinia store 单测
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const STORAGE_KEY = 'acu_v2_ui_state';

const mocks = vi.hoisted(() => ({
  saveSettings: vi.fn(() => ({ saved: true })),
}));

vi.mock('../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: mocks.saveSettings,
}));

async function freshImport() {
  vi.resetModules();
  const pinia = await import('pinia');
  const state = await import('../../src/service/runtime/state-manager');
  const service = await import('../../src/service/settings/independent-modules-service');
  const modulesStore = await import('../../src/presentation-v2/stores/independent-modules-store');
  const routerStore = await import('../../src/presentation-v2/stores/router-store');
  const devOptionsStore = await import('../../src/presentation-v2/stores/dev-options-store');
  return { pinia, state, service, modulesStore, routerStore, devOptionsStore };
}

function makeBaseSettings(): Record<string, any> {
  return {
    apiPresets: [],
    defaultApiPresetName: '',
    tableApiPreset: '',
    plotApiPreset: '',
    apiConfig: { url: '', apiKey: '' },
    storageMode: 'native',
    desktopPetEnabled: true,
    contentOptimizationSettings: { enabled: false },
  };
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function ensureTestLocalStorage(): Storage {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  const storage = createMemoryStorage();
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      writable: true,
      value: storage,
    });
  }
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: storage,
  });
  return storage;
}

const testLocalStorage = ensureTestLocalStorage();

beforeEach(() => {
  testLocalStorage.clear();
  mocks.saveSettings.mockReset();
  mocks.saveSettings.mockReturnValue({ saved: true });
});

afterEach(() => {
  testLocalStorage.clear();
  vi.unstubAllGlobals();
});

describe('independent-modules-store', () => {
  it('全新安装初始化仅开启 deskPet，其余 7 项为 false', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeBaseSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();

    expect(store.corruptedError).toBeNull();
    expect(store.busyModuleId).toBeNull();
    expect(store.enabled).toEqual({
      agent: false,
      continuation: false,
      worldSimulation: false,
      externalImport: false,
      contentReplace: false,
      deskPet: true,
      sqlConsole: false,
      developer: false,
    });
    expect(store.isEnabled('deskPet')).toBe(true);
    expect(store.isEnabled('agent')).toBe(false);
    expect(m.state.settings_ACU.independentModules?.migratedFromLegacy).toBe(true);
  });

  it('老用户迁移：从 uiTierV2 与 devOptions 读取迁移基线，不误判为全新安装', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      uiTierV2: { tier: 'high' },
      devOptions: { developerOptionsEnabled: true },
    }));
    const m = await freshImport();
    m.state._set_settings_ACU(makeBaseSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();

    expect(store.enabled.agent).toBe(false);
    expect(store.enabled.continuation).toBe(true);
    expect(store.enabled.externalImport).toBe(true);
    expect(store.enabled.sqlConsole).toBe(true);
    expect(store.enabled.developer).toBe(true);
    expect(store.enabled.worldSimulation).toBe(false);
    expect(store.enabled.contentReplace).toBe(false);
    expect(store.enabled.deskPet).toBe(true);
  });

  it('正常切换模块状态并同步到 router-store（含关闭当前停留页回退至 dashboard）', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeBaseSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();
    const router = m.routerStore.useRouterStore();

    expect(router.visiblePagesByGroup.addons.map((p) => p.id)).toEqual(['modules']);

    const enableRes = await store.setModuleEnabled('sqlConsole', true);
    expect(enableRes.ok).toBe(true);
    expect(store.isEnabled('sqlConsole')).toBe(true);
    expect(router.visiblePagesByGroup.addons.map((p) => p.id)).toEqual(['modules', 'sql-console']);

    router.setActivePage('sql-console');
    expect(router.activePageId).toBe('sql-console');

    const disableRes = await store.setModuleEnabled('sqlConsole', false);
    expect(disableRes.ok).toBe(true);
    expect(store.isEnabled('sqlConsole')).toBe(false);
    expect(router.visiblePagesByGroup.addons.map((p) => p.id)).toEqual(['modules']);
    expect(router.activePageId).toBe('dashboard');
  });

  it('关闭 agent 模块且物理恢复钩子失败时，开关回滚为 true、不保存为 false，并暴露错误信息', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeBaseSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();
    await store.setModuleEnabled('agent', true);
    mocks.saveSettings.mockClear();

    let busyDuringHook: string | null = null;
    m.modulesStore.setAgentDisableHandler(async () => {
      busyDuringHook = store.busyModuleId;
      return { ok: false, error: 'write failed' };
    });

    const res = await store.setModuleEnabled('agent', false);

    expect(busyDuringHook).toBe('agent');
    expect(store.busyModuleId).toBeNull();
    expect(res).toEqual({ ok: false, error: 'write failed' });
    expect(store.enabled.agent).toBe(true);
    expect(store.isEnabled('agent')).toBe(true);
    expect(store.lastError).toBe('write failed');
    expect(m.state.settings_ACU.independentModules?.enabled?.agent).toBe(true);
    expect(mocks.saveSettings).not.toHaveBeenCalled();

    m.modulesStore.setAgentDisableHandler(null);
  });

  it('关闭 agent 模块且物理恢复钩子抛错 reject 时，开关回滚为 true、不保存为 false，并暴露错误信息', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeBaseSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();
    await store.setModuleEnabled('agent', true);
    mocks.saveSettings.mockClear();

    m.modulesStore.setAgentDisableHandler(async () => {
      throw new Error('hook crashed');
    });

    const res = await store.setModuleEnabled('agent', false);

    expect(store.busyModuleId).toBeNull();
    expect(res).toEqual({ ok: false, error: 'hook crashed' });
    expect(store.enabled.agent).toBe(true);
    expect(store.isEnabled('agent')).toBe(true);
    expect(store.lastError).toBe('hook crashed');
    expect(m.state.settings_ACU.independentModules?.enabled?.agent).toBe(true);
    expect(mocks.saveSettings).not.toHaveBeenCalled();

    m.modulesStore.setAgentDisableHandler(null);
  });

  it('开关已为 false 且存在 agentMismatch 时再调 setModuleEnabled(agent, false) 不清空 agentMismatch', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeBaseSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();
    expect(store.enabled.agent).toBe(false);
    const mismatch = {
      mismatch: true,
      bookNames: ['残留接管世界书'],
      reason: '检测到未恢复的物理接管快照',
    };
    store.setAgentMismatch(mismatch);

    const disableHook = vi.fn(async () => ({ ok: true }));
    m.modulesStore.setAgentDisableHandler(disableHook);

    const res = await store.setModuleEnabled('agent', false);

    expect(res.ok).toBe(true);
    expect(disableHook).not.toHaveBeenCalled();
    expect(store.agentMismatch).toEqual(mismatch);

    m.modulesStore.setAgentDisableHandler(null);
  });

  it('agent 物理恢复钩子成功时，关闭 agent 并同步持久化为 false', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeBaseSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();
    const router = m.routerStore.useRouterStore();
    await store.setModuleEnabled('agent', true);
    router.setActivePage('agent');

    const disableHook = vi.fn(async () => ({ ok: true }));
    m.modulesStore.setAgentDisableHandler(disableHook);

    const res = await store.setModuleEnabled('agent', false);

    expect(disableHook).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    expect(store.enabled.agent).toBe(false);
    expect(store.busyModuleId).toBeNull();
    expect(store.lastError).toBeNull();
    expect(m.state.settings_ACU.independentModules?.enabled?.agent).toBe(false);
    expect(router.activePageId).toBe('dashboard');

    m.modulesStore.setAgentDisableHandler(null);
  });

  it('agentMismatch 状态设置与 restoreMismatchedAgentWorldbook 钩子调用', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeBaseSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();
    store.setAgentMismatch({
      mismatch: true,
      bookNames: ['角色世界书 A'],
      reason: '检测到物理接管快照',
    });
    expect(store.agentMismatch).toEqual({
      mismatch: true,
      bookNames: ['角色世界书 A'],
      reason: '检测到物理接管快照',
    });

    m.modulesStore.setAgentRestoreOnlyHandler(async () => ({ ok: false, error: 'restore failed' }));
    const failRes = await store.restoreMismatchedAgentWorldbook();
    expect(failRes).toEqual({ ok: false, error: 'restore failed' });
    expect(store.agentMismatch?.mismatch).toBe(true);
    expect(store.lastError).toBe('restore failed');

    m.modulesStore.setAgentRestoreOnlyHandler(async () => ({ ok: true }));
    const okRes = await store.restoreMismatchedAgentWorldbook();
    expect(okRes.ok).toBe(true);
    expect(store.agentMismatch).toBeNull();
    expect(store.lastError).toBeNull();

    m.modulesStore.setAgentRestoreOnlyHandler(null);
  });

  it('冷启动延迟加载门禁期不将 settings_loading 挂在 lastError，就绪通知后自动 refresh 完成迁移与同步', async () => {
    const m = await freshImport();
    const readiness = await import('../../src/shared/settings-load-readiness');
    readiness._resetSettingsLoadReadinessForTests_ACU();
    readiness.setSettingsDeferredLoadPending_ACU(true);
    m.state._set_settings_ACU({
      ...makeBaseSettings(),
      contentOptimizationSettings: { enabled: true },
    });
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();
    expect(store.lastError).toBeNull();
    expect(store.enabled.contentReplace).toBe(true);
    expect(mocks.saveSettings).not.toHaveBeenCalled();

    // 模拟延迟加载期间返回 settings_loading：也不应挂在 lastError
    readiness.setSettingsDeferredLoadPending_ACU(false);
    mocks.saveSettings.mockReturnValueOnce({
      saved: false,
      code: 'settings_loading',
      warning: '设置仍在加载中',
    } as any);
    store.refresh();
    expect(store.lastError).toBeNull();
    expect(store.enabled.contentReplace).toBe(true);

    // 模拟后端重载完成，服务端配置开启 developer 并关闭 contentReplace
    m.state._set_settings_ACU({
      ...makeBaseSettings(),
      independentModules: {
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
          developer: true,
        },
      },
    });
    readiness.notifySettingsLoaded_ACU();

    expect(store.lastError).toBeNull();
    expect(store.enabled.contentReplace).toBe(false);
    expect(store.enabled.developer).toBe(true);
    expect(m.devOptionsStore.useDevOptionsStore().developerOptionsEnabled).toBe(true);
    readiness._resetSettingsLoadReadinessForTests_ACU();
  });

  it('关闭 agent 时世界书已恢复但开关保存失败，返回明确的中间态提示而非误导全部回滚', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeBaseSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();
    await store.setModuleEnabled('agent', true);

    const disableHook = vi.fn(async () => ({ ok: true }));
    m.modulesStore.setAgentDisableHandler(disableHook);
    mocks.saveSettings.mockReturnValueOnce({
      saved: false,
      error: '宿主写入超时',
    } as any);

    const res = await store.setModuleEnabled('agent', false);

    expect(disableHook).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('当前角色卡世界书已恢复原生状态，但模块开关保存失败，请重试');
    expect(res.error).toContain('宿主写入超时');
    expect(store.lastError).toBe(res.error);
    expect(store.enabled.agent).toBe(true);

    m.modulesStore.setAgentDisableHandler(null);
  });

  it('损坏态下 corruptedError 非空、全部 fail-closed、setModuleEnabled 被拒绝，resetCorrupted 恢复默认', async () => {
    const m = await freshImport();
    const rawCorrupted = { schemaVersion: 99, enabled: 'broken' };
    m.state._set_settings_ACU({
      ...makeBaseSettings(),
      independentModules: rawCorrupted,
    });
    m.pinia.setActivePinia(m.pinia.createPinia());

    const store = m.modulesStore.useIndependentModulesStore();
    const router = m.routerStore.useRouterStore();

    expect(store.corruptedError).toBeTruthy();
    expect(store.isEnabled('deskPet')).toBe(false);
    expect(store.isEnabled('agent')).toBe(false);
    expect(router.visiblePagesByGroup.addons.map((p) => p.id)).toEqual(['modules']);
    // 损坏原始值在读取时不被隐式改写
    expect(m.state.settings_ACU.independentModules).toEqual(rawCorrupted);

    const rejected = await store.setModuleEnabled('agent', true);
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toBeTruthy();
    expect(mocks.saveSettings).not.toHaveBeenCalled();

    const resetRes = store.resetCorrupted();
    expect(resetRes.ok).toBe(true);
    expect(store.corruptedError).toBeNull();
    expect(store.lastError).toBeNull();
    expect(store.isEnabled('deskPet')).toBe(true);
    expect(store.isEnabled('agent')).toBe(false);
    expect(m.state.settings_ACU.independentModules?.schemaVersion).toBe(1);
    expect(mocks.saveSettings).toHaveBeenCalledTimes(1);
  });
});
