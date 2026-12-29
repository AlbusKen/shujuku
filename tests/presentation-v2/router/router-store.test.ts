/**
 * router-store.test — pageRegistry 行为、可见性过滤、持久化、close 行为
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const STORAGE_KEY = 'acu_v2_ui_state';

type RouterStoreModule = typeof import('../../../src/presentation-v2/stores/router-store');
type PageRegistryModule = typeof import('../../../src/presentation-v2/router/page-registry');
type RootShellModule = typeof import('../../../src/presentation-v2/stores/root-shell-store');
type PiniaModule = typeof import('pinia');

async function freshImport(): Promise<{
  router: RouterStoreModule;
  registry: PageRegistryModule;
  rootShell: RootShellModule;
  pinia: PiniaModule;
}> {
  vi.resetModules();
  const pinia = await import('pinia');
  const { settings_ACU } = await import('../../../src/service/runtime/state-manager');
  settings_ACU.independentModules = { enabled: { agent: true, continuation: true, externalImport: true } };

  const router = await import('../../../src/presentation-v2/stores/router-store');
  const registry = await import('../../../src/presentation-v2/router/page-registry');
  const rootShell = await import('../../../src/presentation-v2/stores/root-shell-store');
  return { router, registry, rootShell, pinia };
}

function persistAdvancedMode(activePageId?: string): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    uiTierV2: { tier: 'high' },
    ...(activePageId ? { router: { activePageId } } : {}),
  }));
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('router-store · pageRegistry 基线', () => {
  const memory = ['dashboard', 'fill-mode', 'form-fill', 'plot', 'api', 'data-mgmt', 'logs'];
  const medium = ['modules', 'agent', 'continuation', 'import', 'desk-pet'];
  const high = ['world-simulation', 'content-replace', 'sql-console', 'developer'];

  it('注册表分组、顺序与名称，三档逐项检查，降档不关闭任何模块', async () => {
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const state = await import('../../../src/service/runtime/state-manager');
    const { INDEPENDENT_MODULE_IDS_ACU } = await import('../../../src/service/settings/independent-modules-service');
    const enabled = Object.fromEntries(INDEPENDENT_MODULE_IDS_ACU.map(id => [id, true]));
    state.settings_ACU.independentModules = { enabled: { ...enabled } };
    const r = m.router.useRouterStore();
    const ui = (await import('../../../src/presentation-v2/stores/ui-mode-store')).useUiModeStore();
    expect(r.groups.map(group => group.title)).toEqual(['记忆模块', '独立功能']);
    expect(r.pageRegistry.map(p => p.title)).toEqual([
      '仪表盘', '填表模式', '填表工作台', '剧情推进', 'API', '数据管理', '运行日志', '模块中心',
      'Agent 世界书', '智能续写', '外部导入', '桌面宠物', '格林推演', '正文替换', 'SQL 控制台', '开发者选项',
    ]);
    expect(r.activePageId).toBe('form-fill');
    for (const [tier, addons] of [['low', []], ['medium', medium], ['high', [...medium, ...high]]] as const) {
      ui.setTier(tier);
      expect(r.visiblePagesByGroup.memory.map(p => p.id)).toEqual(memory);
      expect(r.visiblePagesByGroup.addons.map(p => p.id)).toEqual(addons);
      expect(r.visiblePages.map(p => p.id)).toEqual([...memory, ...addons]);
    }
    r.setActivePage('world-simulation');
    expect(r.activePageId).toBe('world-simulation');
    ui.setTier('medium');
    r.ensureActiveVisible();
    expect(r.activePageId).toBe('dashboard');
    r.setActivePage('modules');
    ui.setTier('low');
    r.ensureActiveVisible();
    expect(r.activePageId).toBe('dashboard');
    expect(state.settings_ACU.independentModules.enabled).toEqual(enabled);
  });

  it('基础模式拒绝切到进阶页面，但允许 API 配置与数据管理，切档后保留数据管理页', async () => {
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    r.setActivePage('agent');
    expect(r.activePageId).toBe('form-fill');
    r.setActivePage('api');
    expect(r.activePageId).toBe('api');
    r.setActivePage('data-mgmt');
    expect(r.activePageId).toBe('data-mgmt');

    const uiMode = (await import('../../../src/presentation-v2/stores/ui-mode-store')).useUiModeStore();
    for (const tier of ['medium', 'high', 'low'] as const) {
      uiMode.setTier(tier);
      r.ensureActiveVisible();
      expect(r.visiblePages.map(p => p.id)).toContain('data-mgmt');
      expect(r.activePageId).toBe('data-mgmt');
      expect(r.visiblePagesByGroup.memory.map(p => p.id)).toContain('plot');
      r.setActivePage('plot');
      expect(r.activePageId).toBe('plot');
      r.setActivePage('data-mgmt');
    }
  });
});

describe('router-store · 高手模式可见性', () => {
  it('正文替换默认隐藏（featureGate 未开）', async () => {
    persistAdvancedMode();
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    const ids = r.visiblePages.map(p => p.id);
    expect(ids).not.toContain('basic-config');
    expect(ids).not.toContain('content-replace');
  });

  it('运行日志始终可见，SQL 可用性由页内面板处理', async () => {
    persistAdvancedMode();
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.visiblePages.map(p => p.id)).toContain('logs');
    expect(r.visiblePages.map(p => p.id)).not.toContain('sql-console');
    expect(r.visiblePages.map(p => p.id)).not.toContain('log-viewer');
    r.setSqliteMode(true);
    expect(r.visiblePages.map(p => p.id)).toContain('logs');
    r.setSqliteMode(false);
    expect(r.visiblePages.map(p => p.id)).toContain('logs');
  });

  it('初始化时从当前 settings 读取 SQLite 模式，但不再影响运行日志可见性', async () => {
    persistAdvancedMode();
    const m = await freshImport();
    const state = await import('../../../src/service/runtime/state-manager');
    state._set_settings_ACU({ ...state.settings_ACU, storageMode: 'sqlite' });
    m.pinia.setActivePinia(m.pinia.createPinia());

    const r = m.router.useRouterStore();

    expect(r.isSqliteMode).toBe(true);
    expect(r.visiblePages.map(p => p.id)).toContain('logs');
  });

  it('模块开关控制每个功能页，关闭后不可跳转，不影响剧情推进', async () => {
    persistAdvancedMode();
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const { settings_ACU } = await import('../../../src/service/runtime/state-manager');
    const { notifyNoticeSettingsChanged_ACU } = await import('../../../src/shared/notice-hub');
    settings_ACU.independentModules = { enabled: {} };
    const r = m.router.useRouterStore();
    expect(r.moduleEntries).toHaveLength(8);
    for (const page of r.moduleEntries) {
      settings_ACU.independentModules.enabled[page.moduleId] = true;
      notifyNoticeSettingsChanged_ACU();
      expect(r.visiblePagesByGroup.addons.map(p => p.id)).toEqual(['modules', page.id]);
      r.setActivePage(page.id);
      expect(r.activePageId).toBe(page.id);
      settings_ACU.independentModules.enabled[page.moduleId] = false;
      notifyNoticeSettingsChanged_ACU();
      r.ensureActiveVisible();
      r.setActivePage(page.id);
      expect(r.activePageId).toBe('dashboard');
      expect(r.visiblePagesByGroup.addons.map(p => p.id)).toEqual(['modules']);
      expect(r.visiblePagesByGroup.memory.map(p => p.id)).toContain('plot');
    }
  });
});

describe('router-store · 切页 + 持久化', () => {
  it('旧 basic-config 路由恢复到填表工作台且不隐式升档', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ router: { activePageId: 'basic-config' } }));
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('form-fill');
    expect(r.visiblePages.map(p => p.id)).toEqual(['dashboard', 'fill-mode', 'form-fill', 'plot', 'api', 'data-mgmt', 'logs']);
  });

  it('高手模式未持久化路由时默认页是 dashboard', async () => {
    persistAdvancedMode();
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('dashboard');
  });

  it('localStorage 中已有合法 id 时使用持久化值', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ uiTierV2: { tier: 'high' }, router: { activePageId: 'agent' } }));
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('agent');
  });

  it('plot 恢复为独立页，vector-index / table 保留兼容路由', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ router: { activePageId: 'plot' } }));
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('plot');
    r.setActivePage('table');
    expect(r.activePageId).toBe('form-fill');
    r.setActivePage('vector-index');
    expect(r.activePageId).toBe('fill-mode');
    const ids = r.pageRegistry.map(p => p.id);
    expect(ids).toContain('plot');
    expect(ids).not.toContain('table');
  });

  it('未开启 SQL 模块时旧 SQL 路由不能绕过门控', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ uiTierV2: { tier: 'high' }, router: { activePageId: 'sql-console' } }));
    const m = await freshImport();
    const state = await import('../../../src/service/runtime/state-manager');
    state._set_settings_ACU({ ...state.settings_ACU, storageMode: 'sqlite' });
    m.pinia.setActivePinia(m.pinia.createPinia());

    const r = m.router.useRouterStore();

    expect(r.activePageId).toBe('dashboard');
  });

  it('旧运行日志持久化路由会迁移到运行日志', async () => {
    persistAdvancedMode('log-viewer');
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('logs');
  });

  it('未知 id 落回默认页', async () => {
    persistAdvancedMode('no-such-page');
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('dashboard');
  });

  it('setActivePage 写入 localStorage', async () => {
    persistAdvancedMode();
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    r.setActivePage('continuation');
    expect(r.activePageId).toBe('continuation');
    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(persisted.router.activePageId).toBe('continuation');
    expect(persisted.router.bootPending).toBe(true);
  });

  it('setActivePage 拒绝切到不可见页', async () => {
    persistAdvancedMode();
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    r.setActivePage('advanced-tools');
    expect(r.activePageId).toBe('logs');
    r.setActivePage('sql-console');
    expect(r.activePageId).toBe('logs'); // 旧 id 兼容迁移
  });

  it('切换 SQLite 模式不会让运行日志页变成不可见', async () => {
    persistAdvancedMode();
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    r.setSqliteMode(true);
    r.setActivePage('advanced-tools');
    expect(r.activePageId).toBe('logs');
    r.setSqliteMode(false);
    expect(r.activePageId).toBe('logs');
  });

});

describe('router-store · 崩溃哨兵', () => {
  it('旧存档没有 bootPending 时仍恢复上次页面，并立即武装本轮哨兵', async () => {
    persistAdvancedMode('continuation');
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('continuation');
    expect(r.bootGeneration).toBe(1);
    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(persisted.router.activePageId).toBe('continuation');
    expect(persisted.router.bootPending).toBe(true);
  });

  it('上次页面未完成绘制时高手模式回退到 dashboard，不恢复 continuation', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      uiTierV2: { tier: 'high' },
      router: { activePageId: 'continuation', bootPending: true },
    }));
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('dashboard');
    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(persisted.router.activePageId).toBe('dashboard');
    expect(persisted.router.bootPending).toBe(true);
  });

  it('上次页面未完成绘制时基础模式回退到填表工作台', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      uiMode: { mode: 'basic' },
      router: { activePageId: 'basic-config', bootPending: true },
    }));
    const m = await freshImport();
    m.pinia.setActivePinia(m.pinia.createPinia());
    const r = m.router.useRouterStore();
    expect(r.activePageId).toBe('form-fill');
  });

  it('markBootComplete 仅在 generation 匹配时清除 bootPending', async () => {
    persistAdvancedMode('agent');
    const m = await freshImport();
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
    persistAdvancedMode();
    const m = await freshImport();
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
    vi.unstubAllGlobals();
  });

  it('scheduleRouterBootComplete_ACU 在没有 rAF 时同步 complete', async () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    const m = await freshImport();
    const onComplete = vi.fn();
    m.router.scheduleRouterBootComplete_ACU(onComplete);
    expect(onComplete).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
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
