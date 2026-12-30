/**
 * mount.test — D15.1 自动验证：两种 jsdom 场景下挂载点和样式注入位置正确
 *
 * 场景 1（当前文档）：window.parent === window，根节点与样式在当前 document
 * 场景 2（父文档）：mock window.parent 指向另一个 JSDOM，根节点与样式必须
 *                  出现在父 document，且子 document 不残留可见根节点
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { nextTick } from 'vue';
import { ACU_PRODUCT_VERSION_ACU } from '../../../src/shared/product-brand';

const ROOT_ID = 'acu-app-v2';
const STYLE_DATA_ATTR = 'data-acu-v2-sfc';
const STORAGE_KEY = 'acu_v2_ui_state';
const APPEARANCE_STYLE_NODE_ID = 'acu-v2-appearance';

type MountModule = typeof import('../../../src/presentation-v2/bootstrap/mount');
type HostModule = typeof import('../../../src/presentation-v2/bootstrap/host-document');
type StyleRuntimeModule = typeof import('../../../src/presentation-v2/build/sfc-style-runtime');

async function freshImport(): Promise<{
  mount: MountModule;
  host: HostModule;
  styleRuntime: StyleRuntimeModule;
}> {
  vi.resetModules();
  const [mount, host, styleRuntime] = await Promise.all([
    import('../../../src/presentation-v2/bootstrap/mount'),
    import('../../../src/presentation-v2/bootstrap/host-document'),
    import('../../../src/presentation-v2/build/sfc-style-runtime'),
  ]);
  const { settings_ACU } = await import('../../../src/service/runtime/state-manager');
  settings_ACU.independentModules = { enabled: { deskPet: true } };
  return { mount, host, styleRuntime };
}

function setParent(parent: any) {
  Object.defineProperty(window, 'parent', {
    value: parent,
    writable: true,
    configurable: true,
  });
}

function persistAdvancedMode(): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ uiTierV2: { tier: 'high' } }));
}

function petPointer(target: HTMLElement, type: string): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId: 1, pointerType: 'touch', button: 0, clientX: 20, clientY: 20 });
  target.dispatchEvent(event);
}

afterEach(() => {
  // jsdom 默认 window.parent === window；测试结束恢复
  setParent(window);
});

describe('mount — 当前文档场景', () => {
  beforeEach(() => {
    setParent(window);
    document.body.innerHTML = '';
    window.localStorage.clear();
  });

  it('window.parent === window 时，根节点和 SFC 样式都注入当前 document', async () => {
    persistAdvancedMode();
    const { mount, host, styleRuntime } = await freshImport();
    expect(host.getAcuHostSource()).toBe('current-document');

    await mount.openAcuV2App();

    const root = document.getElementById(ROOT_ID);
    expect(root).not.toBeNull();
    expect(root!.parentElement).toBe(document.body);

    // 直接驱动样式运行时，验证 host document 路由（vitest 的 vite 接入会把
    // SFC 真实 <style> 块走 vite 自己的 CSS 管线，绕过 sfc-style-injector，
    // 所以测试在生产路径之外手动触发一次 injectSfcStyle）
    styleRuntime.injectSfcStyle('.acu-v2-test{color:red}', 'mount-test#current');
    const styles = document.head.querySelectorAll(`style[${STYLE_DATA_ATTR}]`);
    expect(styles.length).toBeGreaterThan(0);

    const text = root!.textContent || '';
    expect(text).toContain('奶·数据库 III');
    expect(root!.querySelector('[data-acu-brand-version="1"]')?.textContent?.trim()).toBe(`v${ACU_PRODUCT_VERSION_ACU}`);
    // 高级模式默认页是 dashboard，sidebar 有"记忆模块/独立功能"两组标题
    expect(text).toContain('仪表盘');
    expect(text).toContain('记忆模块');
    expect(text).toContain('独立功能');

    mount.__resetAcuV2MountForTests();
  }, 30000);

  it('打开后再关闭，根节点保留但 display 变 none', async () => {
    const { mount } = await freshImport();
    await mount.openAcuV2App();
    mount.closeAcuV2App();

    const root = document.getElementById(ROOT_ID);
    expect(root).not.toBeNull();
    expect(root!.style.display).toBe('none');

    mount.__resetAcuV2MountForTests();
  });

  it('ensureAcuV2AppMounted 挂载根节点但不打开 shell', async () => {
    persistAdvancedMode();
    const { mount } = await freshImport();
    mount.ensureAcuV2AppMounted();
    const root = document.getElementById(ROOT_ID);
    expect(root).not.toBeNull();
    expect(root!.style.display).toBe('none');
    const pinia = mount.getAcuV2PiniaForBridge();
    expect(pinia).not.toBeNull();
    const { useRootShellStore } = await import('../../../src/presentation-v2/stores/root-shell-store');
    expect(useRootShellStore(pinia!).isOpen).toBe(false);
    mount.__resetAcuV2MountForTests();
  });

  it('单击桌宠显示动作菜单，点击菜单按钮后打开面板并切到仪表盘', async () => {
    const { mount } = await freshImport();
    mount.ensureAcuV2AppMounted();
    await nextTick();

    const root = document.getElementById(ROOT_ID);
    expect(root).not.toBeNull();
    expect(root!.style.display).toBe('none');
    const pinia = mount.getAcuV2PiniaForBridge();
    const { useRouterStore } = await import('../../../src/presentation-v2/stores/router-store');
    const router = useRouterStore(pinia!);
    router.setActivePage('form-fill');
    await nextTick();
    expect(document.querySelector('.acu-v2-app__page-title')?.textContent?.trim()).toBe('填表工作台');

    const pet = document.querySelector<HTMLElement>('.acu-desk-pet');
    expect(pet).not.toBeNull();
    petPointer(pet!, 'pointerdown');
    petPointer(pet!, 'pointerup');
    await nextTick();

    const action = document.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__action');
    expect(action).not.toBeNull();
    expect(action!.textContent).toContain('打开仪表盘');
    expect(root!.style.display).toBe('none');
    action!.click();
    await nextTick();

    expect(root!.style.display).toBe('');
    expect(document.querySelector('.acu-v2-app__page-title')?.textContent?.trim()).toBe('仪表盘');
    expect(router.activePageId).toBe('dashboard');

    mount.__resetAcuV2MountForTests();
  }, 30000);

  it('鼠标菜单可切换为键盘操作，关闭后焦点返回桌宠并可再次打开', async () => {
    const { mount } = await freshImport();
    try {
      mount.ensureAcuV2AppMounted();
      await nextTick();
      const pet = document.querySelector<HTMLElement>('.acu-desk-pet')!;
      pet.focus();
      petPointer(pet, 'pointerdown');
      petPointer(pet, 'pointerup');
      await nextTick();
      const action = document.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__action')!;
      expect(document.activeElement).toBe(pet);
      for (let index = 0; index < 2; index += 1) {
        pet.focus();
        pet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await nextTick();
        await nextTick();
        expect(document.activeElement).toBe(action);
      }
      action.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await nextTick();
      expect(document.querySelector('.acu-desk-pet-menu')).toBeNull();
      expect(document.activeElement).toBe(pet);
      expect(pet.getAttribute('aria-expanded')).toBe('false');
      pet.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      await nextTick();
      await nextTick();
      expect(document.activeElement).toBe(document.querySelector('.acu-desk-pet-menu__action'));
      document.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__close')!.click();
      await nextTick();
      expect(document.activeElement).toBe(pet);
      expect(document.querySelector('.acu-desk-pet-menu')).toBeNull();
    } finally {
      mount.__resetAcuV2MountForTests();
    }
  }, 30000);

  it('三连点桌宠仍怕痒且不会直接打开面板', async () => {
    const { mount } = await freshImport();
    mount.ensureAcuV2AppMounted();
    await nextTick();

    const root = document.getElementById(ROOT_ID);
    const pet = document.querySelector<HTMLElement>('.acu-desk-pet')!;
    for (let index = 0; index < 3; index += 1) {
      petPointer(pet, 'pointerdown');
      petPointer(pet, 'pointerup');
    }
    await nextTick();

    expect(document.querySelector('.acu-desk-pet-menu')).not.toBeNull();
    expect(document.querySelector('.acu-desk-pet__img')!.className).toMatch(/pose-tickle/);
    expect(root!.style.display).toBe('none');

    mount.__resetAcuV2MountForTests();
  }, 30000);

  it('点击菜单打开仪表盘在可视化编辑器打开时保留编辑器，关闭后回到仪表盘', async () => {
    const { mount } = await freshImport();
    mount.ensureAcuV2AppMounted();
    await nextTick();

    const root = document.getElementById(ROOT_ID);
    const pinia = mount.getAcuV2PiniaForBridge();
    const { useRouterStore } = await import('../../../src/presentation-v2/stores/router-store');
    const { useVisualizerStore } = await import('../../../src/presentation-v2/stores/visualizer-store');
    const router = useRouterStore(pinia!);
    const visualizer = useVisualizerStore(pinia!);
    router.setActivePage('form-fill');
    visualizer.open({ source: 'external-api', wasShellOpen: false, previousPageId: 'form-fill' });
    await nextTick();
    await vi.waitFor(() => {
      expect(visualizer.isLoading).toBe(false);
      expect(visualizer.lastLoadedAt).toBeGreaterThan(0);
    });
    visualizer.assistantUserRequest = '保留未提交的编辑草稿';
    visualizer.setDirty(true);

    const pet = document.querySelector<HTMLElement>('.acu-desk-pet')!;
    petPointer(pet, 'pointerdown');
    petPointer(pet, 'pointerup');
    await nextTick();
    document.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__action')!.click();
    await nextTick();

    expect(root!.style.display).toBe('');
    expect(visualizer.isActive).toBe(true);
    expect(visualizer.dirty).toBe(true);
    expect(visualizer.assistantUserRequest).toBe('保留未提交的编辑草稿');
    expect(router.activePageId).toBe('dashboard');
    expect(visualizer.closeSurface()).toEqual({ shouldCloseShell: false, previousPageId: 'dashboard' });
    await nextTick();
    expect(document.querySelector('.acu-v2-app__page-title')?.textContent?.trim()).toBe('仪表盘');

    mount.__resetAcuV2MountForTests();
  }, 30000);

  it('主题按钮可以打开主题菜单，并在外部点击后关闭', async () => {
    const { mount } = await freshImport();
    await mount.openAcuV2App();

    const themeButton = document.querySelector('.acu-v2-app__theme-btn') as HTMLButtonElement | null;
    expect(themeButton).not.toBeNull();
    expect(themeButton!.classList.contains('acu-icon-btn')).toBe(true);

    themeButton!.click();
    await Promise.resolve();

    const menu = document.querySelector('.acu-v2-app__theme-menu') as HTMLElement | null;
    expect(menu).not.toBeNull();
    expect(menu!.textContent).toContain('浅色');
    expect(menu!.textContent).toContain('地雷色');
    expect(menu!.textContent).toContain('界面缩放');
    expect(menu!.querySelector('[title^="内置主题不可删除"]')).toBeNull();

    document.body.click();
    await Promise.resolve();

    expect(menu!.classList.contains('is-closing')).toBe(true);

    mount.__resetAcuV2MountForTests();
  });

  it('外观菜单可以切换界面缩放，并持久化到 appearance section', async () => {
    const { mount } = await freshImport();
    await mount.openAcuV2App();

    const root = document.getElementById(ROOT_ID);
    const style = document.getElementById(APPEARANCE_STYLE_NODE_ID) as HTMLStyleElement | null;
    expect(root).not.toBeNull();
    expect(style).not.toBeNull();
    expect(root!.getAttribute('data-acu-ui-scale')).toBe('100');
    expect(style!.textContent).toContain('--acu-ui-scale: 1;');

    const themeButton = document.querySelector('.acu-v2-app__theme-btn') as HTMLButtonElement | null;
    expect(themeButton).not.toBeNull();
    themeButton!.click();
    await Promise.resolve();

    const menu = document.querySelector('.acu-v2-app__theme-menu') as HTMLElement | null;
    expect(menu).not.toBeNull();
    const scaleButtons = Array.from(
      menu!.querySelectorAll<HTMLButtonElement>('.acu-v2-app__scale-control .acu-segmented__item'),
    );
    const option125 = scaleButtons.find(button => button.textContent?.trim() === '125%');
    expect(option125).not.toBeNull();

    option125!.click();
    await Promise.resolve();

    expect(root!.getAttribute('data-acu-ui-scale')).toBe('125');
    expect(style!.textContent).toContain('--acu-ui-scale: 1.25;');
    expect(style!.textContent).toContain('--acu-font-size-body: 15px;');
    const persisted = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
    expect(persisted.appearance).toEqual({ uiScale: '125' });
    expect(menu!.textContent).toContain('125%');

    mount.__resetAcuV2MountForTests();
  });

  it('notice bubble is teleported outside the app root so it stays visible when the shell is closed', async () => {
    const { mount } = await freshImport();
    await mount.openAcuV2App();

    const pinia = mount.getAcuV2PiniaForBridge();
    expect(pinia).not.toBeNull();
    const { useToastStore } = await import('../../../src/presentation-v2/stores/toast-store');
    useToastStore(pinia!).info('手动填表开始。', { durationMs: 0, muteable: false, feature: '手动填表' });
    await nextTick();
    await nextTick();

    const root = document.getElementById(ROOT_ID);
    const shell = document.querySelector<HTMLElement>('.acu-v2-app__shell');
    const bubble = document.querySelector<HTMLElement>('.acu-notice-bubble');

    expect(root).not.toBeNull();
    expect(shell).not.toBeNull();
    expect(bubble).not.toBeNull();
    expect(root!.contains(bubble!)).toBe(false);
    expect(shell!.contains(bubble!)).toBe(false);
    // 任务片默认只显示「正在XXXX…」，明细需点击气泡后才展开。
    expect(bubble!.querySelector('.acu-notice-bubble__text')!.textContent).toMatch(/正在.+…/);
    const detail = bubble!.querySelector<HTMLElement>('.acu-notice-bubble__detail');
    expect(detail).not.toBeNull();
    expect(detail!.style.display).toBe('none');
    bubble!.querySelector<HTMLElement>('.acu-notice-bubble__body')!.click();
    await nextTick();
    expect(detail!.style.display).not.toBe('none');
    expect(detail!.textContent).toContain('手动填表');
    expect(detail!.textContent).toContain('手动填表开始。');

    mount.closeAcuV2App();
    await nextTick();
    expect(document.querySelector('.acu-notice-bubble')).not.toBeNull();

    mount.__resetAcuV2MountForTests();
  });

  it('汉堡按钮打开移动端导航抽屉，点击页面项后关闭抽屉并切换页面', async () => {
    persistAdvancedMode();
    const { mount } = await freshImport();
    await mount.openAcuV2App();

    const menuButton = document.querySelector('.acu-v2-app__menu') as HTMLButtonElement | null;
    expect(menuButton).not.toBeNull();
    expect(menuButton!.classList.contains('acu-icon-btn')).toBe(true);
    expect(menuButton!.getAttribute('aria-expanded')).toBe('false');

    menuButton!.click();
    await Promise.resolve();

    const drawer = document.querySelector<HTMLElement>('.acu-v2-app__mobile-nav');
    expect(drawer).not.toBeNull();
    expect(menuButton!.getAttribute('aria-expanded')).toBe('true');
    expect(drawer!.querySelector('.acu-v2-app__mobile-nav-header')).toBeNull();
    expect(drawer!.textContent).toContain('奶·数据库 III');
    expect(drawer!.querySelector('[data-acu-brand-version="1"]')?.textContent?.trim()).toBe(`v${ACU_PRODUCT_VERSION_ACU}`);
    expect(drawer!.getAttribute('data-acu-mobile-nav-width')).toBe('var(--acu-mobile-nav-width)');
    expect(drawer!.style.width).toBe('var(--acu-mobile-nav-width)');
    expect(drawer!.style.maxWidth).toBe('calc(100% - var(--acu-mobile-nav-edge-gap))');
    expect(drawer!.style.flex).toBe('0 0 var(--acu-mobile-nav-width)');

    const formFillButton = drawer!.querySelector('[data-page-id="form-fill"]') as HTMLButtonElement | null;
    expect(formFillButton).not.toBeNull();
    formFillButton!.click();
    await Promise.resolve();

    const layer = document.querySelector('.acu-v2-app__mobile-nav-layer');
    expect(layer?.classList.contains('is-closing')).toBe(true);
    expect(menuButton!.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('.acu-v2-app__page-title')?.textContent?.trim()).toBe('填表工作台');

    mount.__resetAcuV2MountForTests();
  });

  it('移动端导航抽屉通过遮罩 click 关闭并避免穿透底层控件', async () => {
    const { mount } = await freshImport();
    await mount.openAcuV2App();

    const menuButton = document.querySelector('.acu-v2-app__menu') as HTMLButtonElement | null;
    expect(menuButton).not.toBeNull();

    menuButton!.click();
    await Promise.resolve();

    const layer = document.querySelector('.acu-v2-app__mobile-nav-layer') as HTMLElement | null;
    expect(layer).not.toBeNull();
    expect(menuButton!.getAttribute('aria-expanded')).toBe('true');

    layer!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();

    expect(menuButton!.getAttribute('aria-expanded')).toBe('false');
    expect(layer!.classList.contains('is-closing')).toBe(true);

    mount.__resetAcuV2MountForTests();
  });
});

describe('mount — 父文档场景（iframe 模拟）', () => {
  let parentDom: JSDOM;

  beforeEach(() => {
    parentDom = new JSDOM('<!doctype html><html><head></head><body></body></html>');
    setParent(parentDom.window);
    document.body.innerHTML = '';
    window.localStorage.clear();
  });

  afterEach(() => {
    parentDom.window.close();
  });

  it('window.parent !== window 且可访问 parent.document 时，根节点出现在父文档', async () => {
    const { mount, host, styleRuntime } = await freshImport();
    expect(host.getAcuHostSource()).toBe('parent-document');
    expect(host.getAcuHostDocument()).toBe(parentDom.window.document);

    await mount.openAcuV2App();

    const parentRoot = parentDom.window.document.getElementById(ROOT_ID);
    expect(parentRoot).not.toBeNull();
    expect(parentRoot!.parentElement).toBe(parentDom.window.document.body);
    expect(parentRoot!.getAttribute('data-acu-host-source')).toBe('parent-document');

    const childRoot = document.getElementById(ROOT_ID);
    expect(childRoot).toBeNull();

    // 模拟 SFC <style> 通过运行时注入，验证落点是父文档而不是子文档
    styleRuntime.injectSfcStyle('.acu-v2-test{color:blue}', 'mount-test#parent');
    const parentStyles = parentDom.window.document.head.querySelectorAll(
      `style[${STYLE_DATA_ATTR}]`,
    );
    expect(parentStyles.length).toBeGreaterThan(0);
    const childStyles = document.head.querySelectorAll(
      `style[${STYLE_DATA_ATTR}]`,
    );
    expect(childStyles.length).toBe(0);

    mount.__resetAcuV2MountForTests();
  });

  it('嵌套 iframe 时选择可访问链路中最外层宿主文档', async () => {
    const narrowParent = new JSDOM('<!doctype html><html><head></head><body></body></html>');
    const wideTop = new JSDOM('<!doctype html><html><head></head><body></body></html>');
    Object.defineProperty(narrowParent.window, 'innerWidth', { value: 184, configurable: true });
    Object.defineProperty(narrowParent.window, 'innerHeight', { value: 720, configurable: true });
    Object.defineProperty(wideTop.window, 'innerWidth', { value: 1024, configurable: true });
    Object.defineProperty(wideTop.window, 'innerHeight', { value: 768, configurable: true });
    Object.defineProperty(narrowParent.window, 'parent', {
      value: wideTop.window,
      configurable: true,
    });
    setParent(narrowParent.window);

    const { mount, host } = await freshImport();
    expect(host.getAcuHostSource()).toBe('parent-document');
    expect(host.getAcuHostDocument()).toBe(wideTop.window.document);

    await mount.openAcuV2App();

    expect(wideTop.window.document.getElementById(ROOT_ID)).not.toBeNull();
    expect(narrowParent.window.document.getElementById(ROOT_ID)).toBeNull();
    expect(document.getElementById(ROOT_ID)).toBeNull();

    mount.__resetAcuV2MountForTests();
    narrowParent.window.close();
    wideTop.window.close();
  });

  it('嵌套 iframe 时即使最外层视口指标为 0，也选择最外层可访问文档', async () => {
    const narrowParent = new JSDOM('<!doctype html><html><head></head><body></body></html>');
    const outerTop = new JSDOM('<!doctype html><html><head></head><body></body></html>');
    Object.defineProperty(narrowParent.window, 'innerWidth', { value: 184, configurable: true });
    Object.defineProperty(narrowParent.window, 'innerHeight', { value: 720, configurable: true });
    Object.defineProperty(outerTop.window, 'innerWidth', { value: 0, configurable: true });
    Object.defineProperty(outerTop.window, 'innerHeight', { value: 0, configurable: true });
    Object.defineProperty(narrowParent.window, 'parent', {
      value: outerTop.window,
      configurable: true,
    });
    setParent(narrowParent.window);

    const { mount, host } = await freshImport();
    expect(host.getAcuHostDocument()).toBe(outerTop.window.document);

    await mount.openAcuV2App();

    expect(outerTop.window.document.getElementById(ROOT_ID)).not.toBeNull();
    expect(narrowParent.window.document.getElementById(ROOT_ID)).toBeNull();

    mount.__resetAcuV2MountForTests();
    narrowParent.window.close();
    outerTop.window.close();
  });

  it('父文档挂载时，Vue 创建的表单控件属于父文档 realm', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      uiTierV2: { tier: 'high' },
      router: { activePageId: 'api' },
    }));

    const { mount } = await freshImport();
    await mount.openAcuV2App();

    const pinia = mount.getAcuV2PiniaForBridge();
    expect(pinia).not.toBeNull();
    const { useDialogStore } = await import('../../../src/presentation-v2/stores/dialog-store');
    void useDialogStore(pinia!).prompt({
      title: '测试输入框',
      message: '用于确认父文档挂载节点的 realm。',
      label: '名称',
      requireNonEmpty: false,
    });
    await nextTick();

    const parentDoc = parentDom.window.document;
    const input = parentDoc.querySelector('input.acu-input') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(input!.ownerDocument).toBe(parentDoc);
    expect(input!).toBeInstanceOf(parentDom.window.HTMLInputElement);
    expect(input!).not.toBeInstanceOf(window.HTMLInputElement);

    mount.__resetAcuV2MountForTests();
  });

  it('父文档挂载时，主题菜单响应父文档外部点击关闭', async () => {
    const { mount } = await freshImport();

    await mount.openAcuV2App();

    const parentDoc = parentDom.window.document;
    const themeButton = parentDoc.querySelector('.acu-v2-app__theme-btn') as HTMLButtonElement | null;
    expect(themeButton).not.toBeNull();

    themeButton!.click();
    await Promise.resolve();

    const menu = parentDoc.querySelector('.acu-v2-app__theme-menu') as HTMLElement | null;
    expect(menu).not.toBeNull();

    parentDoc.body.dispatchEvent(new parentDom.window.Event('pointerdown', { bubbles: true }));
    await Promise.resolve();

    expect(menu!.classList.contains('is-closing')).toBe(true);

    mount.__resetAcuV2MountForTests();
  });

  it('桌宠菜单在父文档处理键盘焦点和外部关闭，不抢占外部控件焦点', async () => {
    const { mount } = await freshImport();
    try {
      mount.ensureAcuV2AppMounted();
      await nextTick();
      const doc = parentDom.window.document;
      const pet = doc.querySelector<HTMLElement>('.acu-desk-pet')!;
      pet.focus();
      pet.dispatchEvent(new parentDom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await nextTick();
      await nextTick();
      const action = doc.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__action')!;
      expect(action).not.toBeNull();
      expect(doc.activeElement).toBe(action);
      expect(document.querySelector('.acu-desk-pet-menu')).toBeNull();
      action.dispatchEvent(new parentDom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      expect(doc.activeElement).toBe(pet);
      expect(doc.querySelector('.acu-desk-pet-menu')).toBeNull();
      pet.dispatchEvent(new parentDom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await nextTick();
      await nextTick();
      const outside = doc.createElement('button');
      doc.body.appendChild(outside);
      outside.focus();
      outside.dispatchEvent(new parentDom.window.Event('pointerdown', { bubbles: true }));
      await nextTick();
      expect(doc.activeElement).toBe(outside);
      expect(doc.querySelector('.acu-desk-pet-menu')).toBeNull();
    } finally {
      mount.__resetAcuV2MountForTests();
    }
  }, 30000);

  it('父文档不可访问时降级到当前文档（getter 抛错）', async () => {
    setParent({
      get document() {
        throw new Error('SecurityError: cross-origin');
      },
    });

    const { mount, host } = await freshImport();
    expect(host.getAcuHostSource()).toBe('current-document');

    await mount.openAcuV2App();

    expect(document.getElementById(ROOT_ID)).not.toBeNull();

    mount.__resetAcuV2MountForTests();
  });
});
