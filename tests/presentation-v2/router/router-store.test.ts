/**
 * router-store.test — 两段式导航注册表、独立模块门控、旧别名映射、崩溃哨兵与 Sidebar 去三档测试
 *
 * @vitest-environment jsdom
 */
import { createApp, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const STORAGE_KEY = 'acu_v2_ui_state';

const mocks = vi.hoisted(() => ({
  saveSettings: vi.fn(() => ({ saved: true })),
}));

vi.mock('../../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: mocks.saveSettings,
}));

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

type RouterStoreModule = typeof import('../../../src/presentation-v2/stores/router-store');
type IndependentModulesStoreModule = typeof import('../../../src/presentation-v2/stores/independent-modules-store');
type PageRegistryModule = typeof import('../../../src/presentation-v2/router/page-registry');
type RootShellModule = typeof import('../../../src/presentation-v2/stores/root-shell-store');
type PiniaModule = typeof import('pinia');

async function freshImport(): Promise<{
  router: RouterStoreModule;
  modules: IndependentModulesStoreModule;
  registry: PageRegistryModule;
  rootShell: RootShellModule;
  pinia: PiniaModule;
  state: typeof import('../../../src/service/runtime/state-manager');
}> {
  vi.resetModules();
  const pinia = await import('pinia');
  const state = await import('../../../src/service/runtime/state-manager');
  const modules = await import('../../../src/presentation-v2/stores/independent-modules-store');
  const router = await import('../../../src/presentation-v2/stores/router-store');
  const registry = await import('../../../src/presentation-v2/router/page-registry');
  const rootShell = await import('../../../src/presentation-v2/stores/root-shell-store');
  return { router, modules, registry, rootShell, pinia, state };
}

function makeFreshSettings(): Record<string, any> {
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

function makeLegacyAllEnabledSettings(): Record<string, any> {
  return {
    ...makeFreshSettings(),
    independentModules: {
      schemaVersion: 1,
      migratedFromLegacy: true,
      enabled: {
        agent: true,
        continuation: true,
        worldSimulation: true,
        externalImport: true,
        contentReplace: true,
        deskPet: true,
        sqlConsole: true,
        developer: true,
      },
    },
  };
}

beforeEach(() => {
  testLocalStorage.clear();
  mocks.saveSettings.mockReset();
  mocks.saveSettings.mockReturnValue({ saved: true });
});

afterEach(() => {
  testLocalStorage.clear();
  vi.unstubAllGlobals();
});

describe('router-store · 两段式导航注册表基线', () => {
  it('groups 仅含 memory（记忆模块）与 addons（独立功能）', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeFreshSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();

    expect(r.groups).toEqual([
      { id: 'memory', title: '记忆模块' },
      { id: 'addons', title: '独立功能' },
    ]);
  });

  it('注册表按 6 + 1 + 7 顺序组织', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeFreshSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();

    expect(r.pageRegistry.map(p => [p.id, p.title, p.group])).toEqual([
      ['dashboard', '仪表盘', 'memory'],
      ['api', 'API 配置', 'memory'],
      ['fill-mode', '填表与召回', 'memory'],
      ['form-fill', '填表工作台', 'memory'],
      ['data-mgmt', '数据管理', 'memory'],
      ['logs', '运行日志', 'memory'],
      ['modules', '模块管理', 'addons'],
      ['agent', 'Agent 世界书', 'addons'],
      ['continuation', '智能续写', 'addons'],
      ['world-simulation', '格林推演', 'addons'],
      ['import', '外部导入', 'addons'],
      ['content-replace', '正文替换', 'addons'],
      ['sql-console', 'SQL 控制台', 'addons'],
      ['developer', '开发者选项', 'addons'],
    ]);
  });

  it('新用户默认侧栏 memory 为 6 项、addons 仅 modules，默认页恒为 dashboard', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeFreshSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();

    expect(r.activePageId).toBe('dashboard');
    expect(r.visiblePagesByGroup.memory.map(p => p.id)).toEqual([
      'dashboard',
      'api',
      'fill-mode',
      'form-fill',
      'data-mgmt',
      'logs',
    ]);
    expect(r.visiblePagesByGroup.addons.map(p => p.id)).toEqual(['modules']);
  });
});

describe('router-store · 独立模块显隐联动', () => {
  it('开启任意独立模块后 addons 立即出现对应页，关闭后若正停在该页则回退至 dashboard', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeFreshSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    const modules = m.modules.useIndependentModulesStore();
    m.modules.setAgentDisableHandler(async () => ({ ok: true }));

    try {
      await modules.setModuleEnabled('agent', true);
      expect(r.visiblePagesByGroup.addons.map(p => p.id)).toEqual(['modules', 'agent']);

      await modules.setModuleEnabled('sqlConsole', true);
      expect(r.visiblePagesByGroup.addons.map(p => p.id)).toEqual(['modules', 'agent', 'sql-console']);

      r.setActivePage('agent');
      expect(r.activePageId).toBe('agent');
      await modules.setModuleEnabled('agent', false);
      expect(r.visiblePagesByGroup.addons.map(p => p.id)).toEqual(['modules', 'sql-console']);
      expect(r.activePageId).toBe('dashboard');

      r.setActivePage('sql-console');
      expect(r.activePageId).toBe('sql-console');
      await modules.setModuleEnabled('sqlConsole', false);
      expect(r.visiblePagesByGroup.addons.map(p => p.id)).toEqual(['modules']);
      expect(r.activePageId).toBe('dashboard');
    } finally {
      m.modules.setAgentDisableHandler(null);
    }
  });

  it('未开启的独立模块页拒绝直接跳转', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeFreshSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();

    r.setActivePage('agent');
    expect(r.activePageId).toBe('dashboard');
    r.setActivePage('sql-console');
    expect(r.activePageId).toBe('dashboard');
    r.setActivePage('developer');
    expect(r.activePageId).toBe('dashboard');
  });

  it('不再暴露已退役的 setSqliteMode、syncFeatureGate 与 FEATURE_GATE_* 兼容符号', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeFreshSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore() as Record<string, unknown>;
    const reg = m.registry as Record<string, unknown>;

    expect(r.setSqliteMode).toBeUndefined();
    expect(r.syncFeatureGate).toBeUndefined();
    expect(reg.FEATURE_GATE_CONTENT_REPLACE).toBeUndefined();
    expect(reg.FEATURE_GATE_CONTINUATION).toBeUndefined();
    expect(reg.FEATURE_GATE_WORLD_SIMULATION).toBeUndefined();
    expect(reg.FEATURE_GATE_IMPORT).toBeUndefined();
  });
});

describe('router-store · 旧路由别名兼容', () => {
  it.each([
    ['plot', 'fill-mode'],
    ['advanced-tools', 'logs'],
    ['log-viewer', 'logs'],
    ['basic-config', 'form-fill'],
    ['table', 'form-fill'],
    ['vector-index', 'fill-mode'],
  ])('别名 %s -> %s 在持久化恢复与 setActivePage 中均生效', async (legacyId, targetId) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ router: { activePageId: legacyId } }));
    const m = await freshImport();
    m.state._set_settings_ACU(makeFreshSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();

    expect(r.activePageId).toBe(targetId);

    r.setActivePage('dashboard');
    expect(r.activePageId).toBe('dashboard');
    r.setActivePage(legacyId);
    expect(r.activePageId).toBe(targetId);
  });

  it.each(['no-such-page', 'agent', 'sql-console'])('未知 id 与未启用模块页 %s 在恢复时回退至 dashboard', async (persistedId) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ router: { activePageId: persistedId } }));
    const m = await freshImport();
    m.state._set_settings_ACU(makeFreshSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('dashboard');
  });

  it('setActivePage 写入 localStorage 并武装 bootPending', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeLegacyAllEnabledSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    r.setActivePage('continuation');
    expect(r.activePageId).toBe('continuation');
    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(persisted.router.activePageId).toBe('continuation');
    expect(persisted.router.bootPending).toBe(true);
  });
});

describe('router-store · 崩溃哨兵', () => {
  it('旧存档没有 bootPending 时仍恢复上次可见页面，并立即武装本轮哨兵', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ router: { activePageId: 'continuation' } }));
    const m = await freshImport();
    m.state._set_settings_ACU(makeLegacyAllEnabledSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('continuation');
    expect(r.bootGeneration).toBe(1);
    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(persisted.router.activePageId).toBe('continuation');
    expect(persisted.router.bootPending).toBe(true);
  });

  it('上次页面未完成绘制时一律回退到 dashboard', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      router: { activePageId: 'continuation', bootPending: true },
    }));
    const m = await freshImport();
    m.state._set_settings_ACU(makeLegacyAllEnabledSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('dashboard');
    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(persisted.router.activePageId).toBe('dashboard');
    expect(persisted.router.bootPending).toBe(true);
  });

  it('markBootComplete 仅在 generation 匹配时清除 bootPending', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ router: { activePageId: 'agent' } }));
    const m = await freshImport();
    m.state._set_settings_ACU(makeLegacyAllEnabledSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    const generation = r.bootGeneration;
    r.markBootComplete(generation - 1);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).router.bootPending).toBe(true);
    r.markBootComplete(generation);
    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY)!).router;
    expect(persisted.bootPending).toBe(false);
    expect(persisted.activePageId).toBe('agent');
  });

  it('armBootPending 递增 generation，过期 complete 不能清掉新哨兵', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeFreshSettings());
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    const first = r.bootGeneration;
    r.markBootComplete(first);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).router.bootPending).toBe(false);

    const next = r.armBootPending();
    expect(next).toBe(first + 1);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).router.bootPending).toBe(true);
    r.markBootComplete(first);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).router.bootPending).toBe(true);
    r.markBootComplete(next);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).router.bootPending).toBe(false);
  });

  it('scheduleRouterBootComplete_ACU 在双 rAF 之后才调用 complete', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    const m = await freshImport();
    const onComplete = vi.fn();
    m.router.scheduleRouterBootComplete_ACU(onComplete);
    expect(onComplete).not.toHaveBeenCalled();
    expect(frames).toHaveLength(1);
    frames[0](0);
    expect(onComplete).not.toHaveBeenCalled();
    expect(frames).toHaveLength(2);
    frames[1](0);
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('scheduleRouterBootComplete_ACU 在没有 rAF 时同步 complete', async () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    const m = await freshImport();
    const onComplete = vi.fn();
    m.router.scheduleRouterBootComplete_ACU(onComplete);
    expect(onComplete).toHaveBeenCalledOnce();
  });
});

describe('Sidebar · 废除 5 连点三档弹窗与模式标签', () => {
  it('连点 5 次标题不再弹出三档设置弹窗，不再渲染轻量/进阶/高级模式标签', async () => {
    const m = await freshImport();
    m.state._set_settings_ACU(makeFreshSettings());
    const piniaInstance = m.pinia.createPinia();
    m.pinia.setActivePinia(piniaInstance);

    const { default: Sidebar } = await import('../../../src/presentation-v2/components/Sidebar.vue');
    const { useDialogStore } = await import('../../../src/presentation-v2/stores/dialog-store');
    const dialogStore = useDialogStore();
    const chooseSpy = vi.spyOn(dialogStore, 'choose');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp(Sidebar);
    app.use(piniaInstance);
    app.mount(host);
    await nextTick();

    const titleEl = host.querySelector<HTMLElement>('.acu-v2-sidebar__brand-title');
    expect(titleEl).not.toBeNull();
    for (let i = 0; i < 5; i += 1) {
      titleEl!.click();
      await nextTick();
    }

    expect(chooseSpy).not.toHaveBeenCalled();
    expect(dialogStore.active).toBeNull();
    const text = host.textContent || '';
    expect(text).not.toContain('轻量模式');
    expect(text).not.toContain('进阶模式');
    expect(text).not.toContain('高级模式');
    expect(host.querySelector('[data-acu-brand-version="1"]')).not.toBeNull();

    const groupTitles = Array.from(host.querySelectorAll('.acu-v2-sidebar__group-title')).map(n => n.textContent?.trim());
    expect(groupTitles).toEqual(['记忆模块', '独立功能']);

    app.unmount();
    host.remove();
  });
});

describe('root-shell-store · close 行为（P0-6）', () => {
  it('requestOpenRefresh 累加打开刷新 tick', async () => {
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const shell = m.rootShell.useRootShellStore();
    expect(shell.openRefreshTick).toBe(0);
    shell.requestOpenRefresh();
    shell.requestOpenRefresh();
    expect(shell.openRefreshTick).toBe(2);
  });

  it('requestScrollReset 累加 tick', async () => {
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const shell = m.rootShell.useRootShellStore();
    expect(shell.scrollResetTick).toBe(0);
    shell.requestScrollReset();
    shell.requestScrollReset();
    expect(shell.scrollResetTick).toBe(2);
  });
});
