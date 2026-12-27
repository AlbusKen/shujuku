/**
 * module-hub-page.test — 「模块管理」总览页单测
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';

const mocks = vi.hoisted(() => ({
  saveSettings: vi.fn((): { saved: boolean; warning?: string; error?: string } => ({ saved: true })),
  notifyNoticeSettingsChanged: vi.fn(),
}));

vi.mock('../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: mocks.saveSettings,
}));

vi.mock('../../src/shared/notice-hub', async () => {
  const actual = await vi.importActual<typeof import('../../src/shared/notice-hub')>(
    '../../src/shared/notice-hub',
  );
  return {
    ...actual,
    notifyNoticeSettingsChanged_ACU: mocks.notifyNoticeSettingsChanged,
  };
});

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

function makeBaseSettings(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    apiPresets: [],
    defaultApiPresetName: '',
    tableApiPreset: '',
    plotApiPreset: '',
    apiConfig: { url: '', apiKey: '' },
    storageMode: 'native',
    desktopPetEnabled: true,
    deskPetJokesEnabled: true,
    contentOptimizationSettings: { enabled: false },
    ...overrides,
  };
}

interface MountedHub {
  app: App<Element>;
  el: HTMLElement;
  pinia: any;
  state: typeof import('../../src/service/runtime/state-manager');
  modulesStoreMod: typeof import('../../src/presentation-v2/stores/independent-modules-store');
  modulesStore: ReturnType<typeof import('../../src/presentation-v2/stores/independent-modules-store').useIndependentModulesStore>;
  routerStore: ReturnType<typeof import('../../src/presentation-v2/stores/router-store').useRouterStore>;
  dialogStore: ReturnType<typeof import('../../src/presentation-v2/stores/dialog-store').useDialogStore>;
}

const mountedList: MountedHub[] = [];

async function flushUi(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
}

async function mountModuleHub(settingsOverrides: Record<string, any> = {}): Promise<MountedHub> {
  vi.resetModules();
  testLocalStorage.clear();

  const piniaMod = await import('pinia');
  const state = await import('../../src/service/runtime/state-manager');
  state._set_settings_ACU(makeBaseSettings(settingsOverrides));

  const pinia = piniaMod.createPinia();
  piniaMod.setActivePinia(pinia);

  const modulesStoreMod = await import('../../src/presentation-v2/stores/independent-modules-store');
  const routerStoreMod = await import('../../src/presentation-v2/stores/router-store');
  const dialogStoreMod = await import('../../src/presentation-v2/stores/dialog-store');

  const modulesStore = modulesStoreMod.useIndependentModulesStore(pinia);
  const routerStore = routerStoreMod.useRouterStore(pinia);
  const dialogStore = dialogStoreMod.useDialogStore(pinia);
  routerStore.setActivePage('modules');

  const pageMod = await import('../../src/presentation-v2/pages/ModuleHubPage.vue');
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp(pageMod.default);
  app.use(pinia);
  app.mount(el);
  await flushUi();

  const result: MountedHub = {
    app,
    el,
    pinia,
    state,
    modulesStoreMod,
    modulesStore,
    routerStore,
    dialogStore,
  };
  mountedList.push(result);
  return result;
}

function getCard(el: HTMLElement, moduleId: string): HTMLElement | null {
  return el.querySelector<HTMLElement>(`[data-module-id="${moduleId}"]`);
}

function getModuleToggle(el: HTMLElement, moduleId: string): HTMLButtonElement | null {
  return el.querySelector<HTMLButtonElement>(`button[data-acu-module-toggle="${moduleId}"]`);
}

function findButtonByText(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    (btn) => btn.textContent?.trim().includes(text),
  );
}

beforeEach(() => {
  testLocalStorage.clear();
  mocks.saveSettings.mockReset();
  mocks.saveSettings.mockReturnValue({ saved: true });
  mocks.notifyNoticeSettingsChanged.mockReset();
});

afterEach(() => {
  while (mountedList.length > 0) {
    const entry = mountedList.pop()!;
    entry.modulesStoreMod.setAgentDisableHandler(null);
    entry.modulesStoreMod.setAgentRestoreOnlyHandler(null);
    entry.dialogStore.__resetForTests();
    entry.app.unmount();
    entry.el.remove();
  }
  document.body.innerHTML = '';
  testLocalStorage.clear();
  vi.unstubAllGlobals();
});

describe('ModuleHubPage', () => {
  it('分两区渲染「独立附加模块」（6 项）与「高阶与开发工具」（2 项）', async () => {
    const { el } = await mountModuleHub();

    const sections = Array.from(el.querySelectorAll<HTMLElement>('[data-module-section]'));
    expect(sections).toHaveLength(2);

    const addonSection = el.querySelector<HTMLElement>('[data-module-section="addon"]');
    const advancedSection = el.querySelector<HTMLElement>('[data-module-section="advanced"]');
    expect(addonSection).not.toBeNull();
    expect(advancedSection).not.toBeNull();
    expect(addonSection!.textContent).toContain('独立附加模块');
    expect(advancedSection!.textContent).toContain('高阶与开发工具');

    const addonCards = addonSection!.querySelectorAll('[data-module-id]');
    const advancedCards = advancedSection!.querySelectorAll('[data-module-id]');
    expect(addonCards).toHaveLength(6);
    expect(advancedCards).toHaveLength(2);

    expect(Array.from(addonCards).map((c) => c.getAttribute('data-module-id'))).toEqual([
      'agent',
      'continuation',
      'worldSimulation',
      'externalImport',
      'contentReplace',
      'deskPet',
    ]);
    expect(Array.from(advancedCards).map((c) => c.getAttribute('data-module-id'))).toEqual([
      'sqlConsole',
      'developer',
    ]);
  });

  it('开启普通模块直接生效并在卡片出现「前往配置」按钮，点击后调用 router.setActivePage', async () => {
    const { el, modulesStore, routerStore, dialogStore } = await mountModuleHub();
    const confirmSpy = vi.spyOn(dialogStore, 'confirm');
    const setActivePageSpy = vi.spyOn(routerStore, 'setActivePage');

    const card = getCard(el, 'continuation')!;
    expect(findButtonByText(card, '前往配置')).toBeUndefined();

    const toggle = getModuleToggle(el, 'continuation')!;
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    toggle.click();
    await flushUi();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(modulesStore.isEnabled('continuation')).toBe(true);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(card.textContent).toContain('已开启');

    const gotoBtn = findButtonByText(card, '前往配置');
    expect(gotoBtn).toBeDefined();
    gotoBtn!.click();
    await flushUi();

    expect(setActivePageSpy).toHaveBeenCalledWith('continuation');
    expect(routerStore.activePageId).toBe('continuation');
  });

  it('开启高阶模块弹出一次 dialogStore.confirm，取消则不开启，确认则开启', async () => {
    const { el, modulesStore, dialogStore } = await mountModuleHub();
    const confirmSpy = vi.spyOn(dialogStore, 'confirm');

    // 测试 sqlConsole：先取消再确认
    const sqlToggle = getModuleToggle(el, 'sqlConsole')!;
    sqlToggle.click();
    await flushUi();

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(dialogStore.active?.kind).toBe('confirm');
    expect(dialogStore.active?.title).toContain('SQL 控制台');

    dialogStore.cancelActive();
    await flushUi();

    expect(modulesStore.isEnabled('sqlConsole')).toBe(false);
    expect(sqlToggle.getAttribute('aria-checked')).toBe('false');

    sqlToggle.click();
    await flushUi();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    dialogStore.submitActive();
    await flushUi();

    expect(modulesStore.isEnabled('sqlConsole')).toBe(true);
    expect(sqlToggle.getAttribute('aria-checked')).toBe('true');
    expect(findButtonByText(getCard(el, 'sqlConsole')!, '前往配置')).toBeDefined();

    // 测试 developer：取消不开启，确认后开启
    const devToggle = getModuleToggle(el, 'developer')!;
    devToggle.click();
    await flushUi();
    expect(confirmSpy).toHaveBeenCalledTimes(3);
    expect(dialogStore.active?.title).toContain('开发者选项');
    dialogStore.cancelActive();
    await flushUi();
    expect(modulesStore.isEnabled('developer')).toBe(false);

    devToggle.click();
    await flushUi();
    expect(confirmSpy).toHaveBeenCalledTimes(4);
    dialogStore.submitActive();
    await flushUi();
    expect(modulesStore.isEnabled('developer')).toBe(true);

    // 关闭高阶模块无需再次弹窗
    devToggle.click();
    await flushUi();
    expect(confirmSpy).toHaveBeenCalledTimes(4);
    expect(modulesStore.isEnabled('developer')).toBe(false);
  });

  it('deskPet 开启时内嵌展示「冷笑话插播（deskPetJokesEnabled）」子开关，关闭时折叠隐藏', async () => {
    const { el, state, modulesStore } = await mountModuleHub();

    const deskPetCard = getCard(el, 'deskPet')!;
    expect(modulesStore.isEnabled('deskPet')).toBe(true);
    expect(findButtonByText(deskPetCard, '前往配置')).toBeUndefined();
    expect(deskPetCard.textContent).toContain('冷笑话插播');

    const jokesToggle = deskPetCard.querySelector<HTMLButtonElement>(
      'button[data-acu-toggle-key="deskPetJokesEnabled"]',
    );
    expect(jokesToggle).not.toBeNull();
    expect(jokesToggle!.getAttribute('aria-checked')).toBe('true');

    jokesToggle!.click();
    await flushUi();

    expect(state.settings_ACU.deskPetJokesEnabled).toBe(false);
    expect(jokesToggle!.getAttribute('aria-checked')).toBe('false');
    expect(mocks.saveSettings).toHaveBeenCalled();
    expect(mocks.notifyNoticeSettingsChanged).toHaveBeenCalledTimes(1);

    // 关闭 deskPet 后子开关折叠隐藏
    const deskPetToggle = getModuleToggle(el, 'deskPet')!;
    deskPetToggle.click();
    await flushUi();

    expect(modulesStore.isEnabled('deskPet')).toBe(false);
    expect(
      deskPetCard.querySelector('button[data-acu-toggle-key="deskPetJokesEnabled"]'),
    ).toBeNull();
    expect(deskPetCard.textContent).not.toContain('冷笑话插播');
  });

  it('关闭 agent 模块展示物理恢复加载态，失败时回滚并显示错误提示', async () => {
    const { el, modulesStore, modulesStoreMod } = await mountModuleHub();

    const agentToggle = getModuleToggle(el, 'agent')!;
    agentToggle.click();
    await flushUi();
    expect(modulesStore.isEnabled('agent')).toBe(true);

    let resolveHook!: (v: { ok: boolean; error?: string }) => void;
    modulesStoreMod.setAgentDisableHandler(
      () =>
        new Promise((resolve) => {
          resolveHook = resolve;
        }),
    );

    agentToggle.click();
    await flushUi();

    const agentCard = getCard(el, 'agent')!;
    expect(modulesStore.busyModuleId).toBe('agent');
    expect(agentCard.textContent).toContain('处理中');
    expect(agentToggle.disabled).toBe(true);

    resolveHook({ ok: false, error: '世界书物理恢复失败：目标世界书不可写' });
    await flushUi();

    expect(modulesStore.busyModuleId).toBeNull();
    expect(modulesStore.isEnabled('agent')).toBe(true);
    expect(agentToggle.getAttribute('aria-checked')).toBe('true');
    expect(el.textContent).toContain('世界书物理恢复失败：目标世界书不可写');
  });

  it('损坏态展示错误告警与「重置模块开关为默认」按钮，禁用所有开关；重置后恢复默认', async () => {
    const { el, modulesStore } = await mountModuleHub({
      independentModules: { schemaVersion: 99, enabled: 'broken' },
    });

    expect(modulesStore.corruptedError).toBeTruthy();
    const banner = el.querySelector<HTMLElement>('[data-corrupted-banner]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain(modulesStore.corruptedError!);

    const resetBtn = findButtonByText(banner!, '重置模块开关为默认');
    expect(resetBtn).toBeDefined();

    // 所有卡片开关均应禁用
    const toggles = Array.from(el.querySelectorAll<HTMLButtonElement>('button[data-acu-module-toggle]'));
    expect(toggles).toHaveLength(8);
    for (const toggle of toggles) {
      expect(toggle.disabled).toBe(true);
    }

    resetBtn!.click();
    await flushUi();

    expect(modulesStore.corruptedError).toBeNull();
    expect(el.querySelector('[data-corrupted-banner]')).toBeNull();
    expect(modulesStore.isEnabled('deskPet')).toBe(true);
    expect(modulesStore.isEnabled('agent')).toBe(false);

    const nextToggles = Array.from(el.querySelectorAll<HTMLButtonElement>('button[data-acu-module-toggle]'));
    for (const toggle of nextToggles) {
      expect(toggle.disabled).toBe(false);
    }
  });

  it('检测到跨角色卡 Agent 接管失配状态时，展示显式提示条及两个修复操作按钮', async () => {
    const { el, modulesStore, modulesStoreMod } = await mountModuleHub();

    modulesStore.setAgentMismatch({
      mismatch: true,
      bookNames: ['角色卡世界书-A', '角色卡世界书-B'],
      reason: '检测到该角色卡世界书仍处于 Agent 物理接管状态',
    });
    await flushUi();

    const mismatchBanner = el.querySelector<HTMLElement>('[data-agent-mismatch-banner]');
    expect(mismatchBanner).not.toBeNull();
    expect(mismatchBanner!.textContent).toContain('角色卡世界书-A');
    expect(mismatchBanner!.textContent).toContain('角色卡世界书-B');
    expect(mismatchBanner!.textContent).toContain('检测到该角色卡世界书仍处于 Agent 物理接管状态');

    const enableBtn = findButtonByText(mismatchBanner!, '启用 Agent 世界书模块');
    const restoreBtn = findButtonByText(mismatchBanner!, '仅恢复该世界书原生状态');
    expect(enableBtn).toBeDefined();
    expect(restoreBtn).toBeDefined();

    // 路径 1：点击「仅恢复该世界书原生状态」
    const restoreOnlySpy = vi.fn(async () => ({ ok: true }));
    modulesStoreMod.setAgentRestoreOnlyHandler(restoreOnlySpy);
    restoreBtn!.click();
    await flushUi();

    expect(restoreOnlySpy).toHaveBeenCalledTimes(1);
    expect(modulesStore.agentMismatch).toBeNull();
    expect(el.querySelector('[data-agent-mismatch-banner]')).toBeNull();

    // 路径 2：再次触发失配后点击「启用 Agent 世界书模块」
    modulesStore.setAgentMismatch({
      mismatch: true,
      bookNames: ['角色卡世界书-C'],
    });
    await flushUi();

    const mismatchBanner2 = el.querySelector<HTMLElement>('[data-agent-mismatch-banner]')!;
    const enableBtn2 = findButtonByText(mismatchBanner2, '启用 Agent 世界书模块')!;
    enableBtn2.click();
    await flushUi();

    expect(modulesStore.isEnabled('agent')).toBe(true);
    expect(modulesStore.agentMismatch).toBeNull();
    expect(el.querySelector('[data-agent-mismatch-banner]')).toBeNull();
  });

  it('损坏态点击「重置模块开关为默认」保存失败时显式展示重置失败错误', async () => {
    const { el, modulesStore } = await mountModuleHub({
      independentModules: { schemaVersion: 99, enabled: 'broken' },
    });

    expect(el.querySelector('[data-corrupted-banner]')).not.toBeNull();
    expect(el.querySelector('[data-module-error-banner]')).toBeNull();

    mocks.saveSettings.mockReturnValueOnce({
      saved: false,
      warning: '写入宿主设置失败：只读模式',
    });

    const resetBtn = findButtonByText(
      el.querySelector('[data-corrupted-banner]')!,
      '重置模块开关为默认',
    )!;
    resetBtn.click();
    await flushUi();

    expect(modulesStore.corruptedError).toBeTruthy();
    expect(el.querySelector('[data-corrupted-banner]')).not.toBeNull();
    const errBanner = el.querySelector<HTMLElement>('[data-module-error-banner]');
    expect(errBanner).not.toBeNull();
    expect(errBanner!.textContent).toContain('写入宿主设置失败：只读模式');

    // 再次重试保存成功时恢复默认并清除错误条
    resetBtn.click();
    await flushUi();

    expect(modulesStore.corruptedError).toBeNull();
    expect(el.querySelector('[data-corrupted-banner]')).toBeNull();
    expect(el.querySelector('[data-module-error-banner]')).toBeNull();
  });

  it('deskPetJokesEnabled 切换保存失败时回滚状态、跳过通知同步并展示错误提示', async () => {
    const { el, state } = await mountModuleHub();
    delete state.settings_ACU.deskPetJokesEnabled;

    const deskPetCard = getCard(el, 'deskPet')!;
    const jokesToggle = deskPetCard.querySelector<HTMLButtonElement>(
      'button[data-acu-toggle-key="deskPetJokesEnabled"]',
    )!;
    expect(jokesToggle.getAttribute('aria-checked')).toBe('true');

    mocks.saveSettings.mockReturnValueOnce({
      saved: false,
      error: '存储空间已满',
    });

    jokesToggle.click();
    await flushUi();

    expect(
      Object.prototype.hasOwnProperty.call(state.settings_ACU, 'deskPetJokesEnabled'),
    ).toBe(false);
    expect(jokesToggle.getAttribute('aria-checked')).toBe('true');
    expect(mocks.notifyNoticeSettingsChanged).not.toHaveBeenCalled();

    const errBanner = el.querySelector<HTMLElement>('[data-module-error-banner]');
    expect(errBanner).not.toBeNull();
    expect(errBanner!.textContent).toContain('存储空间已满');

    // 保存成功时正常写入、清除错误条并通知变更
    jokesToggle.click();
    await flushUi();

    expect(state.settings_ACU.deskPetJokesEnabled).toBe(false);
    expect(jokesToggle.getAttribute('aria-checked')).toBe('false');
    expect(mocks.notifyNoticeSettingsChanged).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[data-module-error-banner]')).toBeNull();
  });

  it('agentMismatch.reason 枚举映射为清晰中文，不裸露英文枚举值，且 onMounted 刷新最新状态', async () => {
    const { el, state, modulesStore } = await mountModuleHub();

    modulesStore.setAgentMismatch({
      mismatch: true,
      bookNames: ['角色卡世界书-M'],
      reason: 'config_agent_mode',
    });
    await flushUi();
    let banner = el.querySelector<HTMLElement>('[data-agent-mismatch-banner]')!;
    expect(banner.textContent).toContain('世界书配置仍处于 Agent 接管模式');
    expect(banner.textContent).not.toContain('config_agent_mode');

    modulesStore.setAgentMismatch({
      mismatch: true,
      bookNames: ['角色卡世界书-M'],
      reason: 'active_snapshot',
    });
    await flushUi();
    banner = el.querySelector<HTMLElement>('[data-agent-mismatch-banner]')!;
    expect(banner.textContent).toContain('存在尚未恢复的 Agent 接管快照');
    expect(banner.textContent).not.toContain('active_snapshot');

    // 验证新挂载时 onMounted 会主动 refresh 同步外部 settings_ACU 变化
    state.settings_ACU.independentModules.enabled.sqlConsole = true;
    const pageMod = await import('../../src/presentation-v2/pages/ModuleHubPage.vue');
    const piniaMod = await import('pinia');
    const el2 = document.createElement('div');
    document.body.appendChild(el2);
    const app2 = createApp(pageMod.default);
    app2.use(piniaMod.getActivePinia()!);
    app2.mount(el2);
    await flushUi();
    expect(modulesStore.isEnabled('sqlConsole')).toBe(true);
    app2.unmount();
    el2.remove();
  });
});
