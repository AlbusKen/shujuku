/**
 * 桌宠 / 气泡 / 轮播按外观设置渲染：图片、尺寸、节奏、摆放、配色与语录池。
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, createApp, defineComponent, effectScope, h, nextTick, ref, shallowRef, type App } from 'vue';

const pos = vi.hoisted(() => ({
  value: null as null | { x: number; y: number; edge: 'left' | 'right' | 'top' | 'bottom' | null },
  save: vi.fn(),
}));

vi.mock('../../../src/presentation-v2/composables/useTaskActivity', () => ({
  readDeskPetPositionRatio: () => pos.value,
  saveDeskPetPositionRatio: (ratio: unknown) => pos.save(ratio),
}));

import DeskPet from '../../../src/presentation-v2/components/DeskPet.vue';
import DeskPetActionMenu from '../../../src/presentation-v2/components/DeskPetActionMenu.vue';
import type { DeskPetMenuRecallView } from '../../../src/presentation-v2/components/desk-pet-action-menu';
import NoticeBubble from '../../../src/presentation-v2/components/NoticeBubble.vue';
import { useNoticeCarousel, type NoticeSlide } from '../../../src/presentation-v2/composables/useNoticeCarousel';
import {
  defaultDeskPetAppearance_ACU,
  defaultNoticeBubbleAppearance_ACU,
  type DeskPetAppearance_ACU,
  type NoticeBubbleAppearance_ACU,
} from '../../../src/shared/desk-pet-appearance';
import { __resetNoticeHubForTests_ACU, getNoticeHubSnapshot_ACU, notify_ACU, subscribeNoticeHub_ACU } from '../../../src/shared/notice-hub';

const apps: Array<{ app: App<Element>; el: HTMLElement }> = [];

function mountComponent(component: unknown, props: Record<string, unknown>): HTMLElement {
  const wrapper = defineComponent({ setup: () => () => h(component as any, props) });
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp(wrapper);
  app.mount(el);
  apps.push({ app, el });
  return el;
}

/** 测试里默认关掉随机待机小动作，避免抽签干扰断言。 */
function petAppearance(edit: (appearance: DeskPetAppearance_ACU) => void = () => undefined): DeskPetAppearance_ACU {
  const appearance = defaultDeskPetAppearance_ACU();
  for (const key of Object.keys(appearance.motion.idleActionWeights) as Array<keyof DeskPetAppearance_ACU['motion']['idleActionWeights']>) {
    appearance.motion.idleActionWeights[key] = 0;
  }
  edit(appearance);
  return appearance;
}

function mountPet(appearance: DeskPetAppearance_ACU, onMenuRequest: (source: 'pointer' | 'keyboard') => void = vi.fn()) {
  const el = mountComponent(DeskPet, { busy: false, settingsVersion: 0, appearance, onMenuRequest });
  return {
    root: el.querySelector<HTMLElement>('.acu-desk-pet')!,
    img: () => el.querySelector<HTMLImageElement>('.acu-desk-pet__img'),
    peek: () => el.querySelector<HTMLImageElement>('.acu-desk-pet__peek-img'),
  };
}

function pointer(target: HTMLElement, type: string, x = 20, y = 20): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId: 1, pointerType: 'touch', button: 0, clientX: x, clientY: y });
  target.dispatchEvent(event);
}

async function advance(ms: number): Promise<void> {
  vi.advanceTimersByTime(ms);
  await nextTick();
}

afterEach(() => {
  while (apps.length) {
    const entry = apps.pop()!;
    entry.app.unmount();
    entry.el.remove();
  }
  document.body.innerHTML = '';
  pos.value = null;
  vi.useRealTimers();
});

describe('DeskPet 外观', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('缺省用内置图与 88px；自定义图替换动作帧、不套体型补偿，尺寸与动效开关生效', () => {
    const plain = mountPet(petAppearance());
    expect(plain.img()!.getAttribute('src')).toMatch(/idle/);
    expect(plain.img()!.classList.contains('is-custom')).toBe(false);
    expect(plain.root.style.width).toBe('88px');
    expect(plain.root.classList.contains('is-still')).toBe(false);

    const custom = mountPet(petAppearance(appearance => {
      appearance.images.idle = 'https://img.test/idle.png';
      appearance.size.wide = 120;
      appearance.motion.enabled = false;
    }));
    expect(custom.img()!.getAttribute('src')).toBe('https://img.test/idle.png');
    expect(custom.img()!.classList.contains('is-custom')).toBe(true);
    expect(custom.img()!.classList.contains('pose-idle')).toBe(true);
    expect(custom.root.style.width).toBe('120px');
    expect(custom.root.classList.contains('is-still')).toBe(true);
  });

  it('贴边后按设置的延时缩进，探头用自定义图；稀有造型概率与露出比例生效', async () => {
    pos.value = { x: 1, y: 0.5, edge: 'right' };
    const pet = mountPet(petAppearance(appearance => {
      appearance.images.peek = 'https://img.test/peek.png';
      appearance.motion.tuckDelayMs = 500;
      appearance.motion.peekOriginalChance = 0;
      appearance.size.peekDepthRatio = 0.5;
    }));
    await advance(499);
    expect(pet.peek()).toBeNull();
    await advance(1);
    expect(pet.peek()!.getAttribute('src')).toBe('https://img.test/peek.png');
    expect(pet.root.style.width).toBe('44px');

    const rare = mountPet(petAppearance(appearance => {
      appearance.images['peek-original'] = 'https://img.test/rare.png';
      appearance.motion.tuckDelayMs = 500;
      appearance.motion.peekOriginalChance = 1;
    }));
    await advance(500);
    expect(rare.peek()!.getAttribute('src')).toBe('https://img.test/rare.png');
  });

  it('缩进延时为 0 时不自动缩进；睡眠间隔为 0 时不睡', async () => {
    pos.value = { x: 1, y: 0.5, edge: 'right' };
    const pet = mountPet(petAppearance(appearance => {
      appearance.motion.tuckDelayMs = 0;
      appearance.motion.snoreAfterMs = 0;
    }));
    await advance(10 * 60 * 1000);
    expect(pet.peek()).toBeNull();
    expect(pet.img()!.classList.contains('pose-idle')).toBe(true);
  });

  it('按设置的时长睡着，互动反应按设置的时长结束', async () => {
    const pet = mountPet(petAppearance(appearance => {
      appearance.motion.snoreAfterMs = 5000;
      appearance.motion.reactionMs.shy = 300;
    }));
    await advance(4999);
    expect(pet.img()!.className).toMatch(/pose-idle/);
    await advance(1);
    expect(pet.img()!.className).toMatch(/pose-(snore|sit-snore)/);

    await advance(0);
    const awake = mountPet(petAppearance(appearance => {
      appearance.motion.reactionMs.shy = 300;
    }));
    pointer(awake.root, 'pointerdown');
    pointer(awake.root, 'pointerup');
    await nextTick();
    expect(awake.img()!.className).toMatch(/pose-shy/);
    await advance(299);
    expect(awake.img()!.className).toMatch(/pose-shy/);
    await advance(1);
    expect(awake.img()!.className).toMatch(/pose-idle/);
  });

  it('自定义替换图片后，单击请求菜单且保留害羞反应', async () => {
    const requests: Array<'pointer' | 'keyboard'> = [];
    const pet = mountPet(petAppearance(appearance => {
      appearance.images.idle = 'https://img.test/custom-idle.png';
      appearance.motion.reactionMs.shy = 300;
    }), source => requests.push(source));

    expect(pet.root.title).toContain('点一下显示动作菜单');
    expect(pet.img()!.getAttribute('src')).toBe('https://img.test/custom-idle.png');

    pointer(pet.root, 'pointerdown');
    pointer(pet.root, 'pointerup');
    await nextTick();
    expect(requests).toEqual(['pointer']);
    expect(pet.img()!.className).toMatch(/pose-shy/);
    expect(pet.img()!.getAttribute('src')).toMatch(/shy/);
  });

  it('键盘 Enter 与 Space 请求键盘菜单；三连点怕痒、六连点生气不被菜单截断', async () => {
    const requests: Array<'pointer' | 'keyboard'> = [];
    const pet = mountPet(petAppearance(appearance => {
      appearance.motion.reactionMs.shy = 0;
      appearance.motion.reactionMs.tickle = 0;
      appearance.motion.reactionMs.angry = 0;
    }), source => requests.push(source));

    pet.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    pet.root.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await nextTick();
    expect(requests).toEqual(['keyboard', 'keyboard']);

    const tap = () => {
      pointer(pet.root, 'pointerdown');
      pointer(pet.root, 'pointerup');
    };
    tap();
    tap();
    tap();
    await nextTick();
    expect(pet.img()!.className).toMatch(/pose-tickle/);

    tap();
    tap();
    tap();
    await nextTick();
    expect(pet.img()!.className).toMatch(/pose-angry/);
  });

  it('超过窗口、拖动、长按或指针取消不会请求菜单', async () => {
    const requests: Array<'pointer' | 'keyboard'> = [];
    const pet = mountPet(petAppearance(), () => requests.push('pointer'));

    pointer(pet.root, 'pointerdown');
    pointer(pet.root, 'pointermove', 50);
    pointer(pet.root, 'pointerup');
    await nextTick();
    expect(requests).toHaveLength(0);

    pointer(pet.root, 'pointerdown');
    await advance(550);
    pointer(pet.root, 'pointerup');
    await nextTick();
    expect(requests).toHaveLength(0);

    pointer(pet.root, 'pointerdown');
    pointer(pet.root, 'pointercancel');
    pointer(pet.root, 'pointerdown');
    pointer(pet.root, 'pointerup');
    await nextTick();
    expect(requests).toHaveLength(1);
  });

  it('待机小动作按权重抽取、按设置的间隔触发', async () => {
    const pet = mountPet(petAppearance(appearance => {
      appearance.motion.idleActionWeights.eat = 5;
      appearance.motion.idleActionMinMs = 1000;
      appearance.motion.idleActionSpreadMs = 0;
    }));
    await advance(999);
    expect(pet.img()!.className).toMatch(/pose-idle/);
    await advance(1);
    expect(pet.img()!.className).toMatch(/pose-eat-a/);
  });
});

describe('DeskPetActionMenu 动作菜单', () => {
  function mountMenu(props: Record<string, unknown> = {}) {
    const closeEvents: boolean[] = [];
    const openEvents: string[] = [];
    const el = mountComponent(DeskPetActionMenu, {
      anchor: { x: 500, y: 300, width: 88, height: 88 },
      viewportWidth: 1024,
      viewportHeight: 768,
      autoFocus: false,
      onClose: (restoreFocus: boolean) => closeEvents.push(restoreFocus),
      onOpenDashboard: () => openEvents.push('dashboard'),
      ...props,
    });
    return {
      menu: el.querySelector<HTMLElement>('.acu-desk-pet-menu')!,
      closeEvents,
      openEvents,
    };
  }

  it('点击打开仪表盘发出动作并请求收起，键盘打开时聚焦动作按钮', async () => {
    const actionMenu = mountMenu({ autoFocus: true });
    await nextTick();
    expect(actionMenu.menu.getAttribute('role')).toBe('menu');
    expect(document.activeElement).toBe(actionMenu.menu.querySelector('.acu-desk-pet-menu__action'));

    actionMenu.menu.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__action')!.click();
    await nextTick();
    expect(actionMenu.openEvents).toEqual(['dashboard']);
    expect(actionMenu.closeEvents).toEqual([false]);
  });

  it('关闭按钮、Escape 与外部点击都请求收起', async () => {
    const closeButton = mountMenu();
    closeButton.menu.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__close')!.click();
    await nextTick();
    expect(closeButton.closeEvents).toEqual([true]);

    const escaped = mountMenu();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(escaped.closeEvents).toEqual([true]);

    const outside = mountMenu();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(outside.closeEvents).toEqual([false]);
  });

  it('方向键循环菜单项，Home/End 定位首尾，Escape 阻止向外传播', async () => {
    const { menu, closeEvents } = mountMenu({ autoFocus: true });
    await nextTick();
    const actions = [...menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__action')];
    const action = actions[0];
    const second = actions[1];
    const close = menu.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__close')!;
    const key = (value: string) => {
      const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    key('ArrowDown');
    expect(document.activeElement).toBe(second);
    key('ArrowUp');
    expect(document.activeElement).toBe(action);
    key('ArrowUp');
    expect(document.activeElement).toBe(close);
    key('Home');
    expect(document.activeElement).toBe(action);
    key('End');
    expect(document.activeElement).toBe(close);
    const bubbled = vi.fn();
    document.body.addEventListener('keydown', bubbled);
    try {
      key('Escape');
      expect(closeEvents).toEqual([true]);
      expect(bubbled).not.toHaveBeenCalled();
    } finally {
      document.body.removeEventListener('keydown', bubbled);
    }
  });

  it('右侧放不下时依序换位，视口边缘最终夹进屏幕', () => {
    const leftEdge = mountMenu({ anchor: { x: 8, y: 300, width: 20, height: 20 }, viewportWidth: 1024, viewportHeight: 768 });
    expect(leftEdge.menu.style.transform).toBe('translate3d(38px, 190px, 0)');

    const rightEdge = mountMenu({ anchor: { x: 1000, y: -40, width: 20, height: 20 }, viewportWidth: 1024, viewportHeight: 768 });
    expect(rightEdge.menu.style.transform).toBe('translate3d(754px, 8px, 0)');

    const narrow = mountMenu({ anchor: { x: 40, y: 100, width: 20, height: 20 }, viewportWidth: 100, viewportHeight: 300 });
    expect(narrow.menu.style.width).toBe('84px');
    expect(narrow.menu.style.transform).toBe('translate3d(8px, 52px, 0)');
  });

  it('菜单分成跳转与功能两块，按钮各自发出动作', async () => {
    const events: string[] = [];
    const actionMenu = mountMenu({
      onOpenLogs: () => events.push('logs'),
      onOpenVisualizer: () => events.push('visualizer'),
      onCatchUp: () => events.push('catch-up'),
      onDetect: () => events.push('detect'),
    });
    await nextTick();

    const titles = [...actionMenu.menu.querySelectorAll('.acu-desk-pet-menu__section-title')].map(el => el.textContent);
    expect(titles).toEqual(['跳转', '功能']);

    const buttons = [...actionMenu.menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__action')];
    const labels = buttons.map(button => button.querySelector('.acu-desk-pet-menu__label')?.textContent);
    expect(labels).toEqual(['打开仪表盘', '打开日志', '打开表格编辑器', '一键追平', '检测当前配置']);

    buttons[1].click();
    buttons[2].click();
    buttons[3].click();
    await nextTick();
    expect(events).toEqual(['logs', 'visualizer', 'catch-up']);
  });

  it('检测当前配置切换独立子视图、支持复制脱敏报告并返回主菜单，移动端显示遮罩并叠加 visualViewport 偏移', async () => {
    const detects = vi.fn();
    const copySpy = vi.fn(async () => true);
    const configInspection = {
      version: 'v2.1.7',
      menuHint: '查看',
      paused: false,
      checkedAtText: '17:08:00',
      coreSection: {
        id: 'core',
        title: '基础与开关',
        fields: [
          { id: 'takeover', label: '数据库接管', value: '运行中', tone: 'neutral' as const },
          { id: 'storage-mode', label: '存储模式', value: 'SQLite', badge: 'DDL 已适配', tone: 'neutral' as const },
        ],
      },
      fillModeSection: {
        id: 'fill-mode',
        title: '填表模式',
        fields: [
          { id: 'fill-mode-current', label: '当前模式', value: '混合算法召回（对话记录）', tone: 'neutral' as const, fullWidth: true },
          { id: 'table-fill-native-tool', label: '填表使用工具调用', value: '关', tone: 'neutral' as const },
        ],
      },
      apiBindings: [
        { id: 'api-table', label: '填表 API', value: '主力预设', tone: 'neutral' as const },
      ],
      apiPresets: [
        {
          id: 'preset:主力预设',
          name: '主力预设',
          roles: ['填表'],
          connectionType: '自定义 API' as const,
          apiToolEnabledLabel: '开' as const,
          isCustomChannel: true,
          sendViaLabel: '酒馆转发' as const,
          customApiFormatLabel: 'OpenAI 兼容',
          modelLabel: 'gemini-2.5-flash',
          reasoningEffortLabel: '自动',
          promptPostProcessingLabel: '合并同角色(含工具)',
          hasBodyParams: false,
          hasExcludeBodyParams: false,
          hasRequestHeaders: false,
          tone: 'neutral' as const,
        },
      ],
      worldbookSection: {
        id: 'worldbook',
        title: '世界书读写',
        fields: [
          { id: 'wb-target', label: '写入目标', value: '角色卡主世界书', tone: 'neutral' as const },
          { id: 'wb-source', label: '填表读取', value: '角色卡世界书', tone: 'neutral' as const },
        ],
      },
    };

    const actionMenu = mountMenu({
      configInspection,
      copyConfigReport: copySpy,
      onDetect: detects,
    });
    await nextTick();
    const openBtn = [...actionMenu.menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__action')][4];
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__config')).toBeNull();

    openBtn.click();
    await nextTick();
    expect(detects).toHaveBeenCalledTimes(1);
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__config')).not.toBeNull();
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__config-version')?.textContent?.trim()).toBe('v2.1.7');
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__config-preset-name')?.textContent?.trim()).toBe('主力预设');
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__config-extras')?.textContent).toContain('主体参数：未填写');
    const labels = [...actionMenu.menu.querySelectorAll('.acu-desk-pet-menu__config-label')].map(el => el.textContent);
    expect(labels).toContain('数据库接管');
    expect(labels).toContain('填表使用工具调用');
    expect(labels).toContain('API 工具调用');
    expect(labels).toContain('思维强度');
    expect(labels).toContain('提示词后处理');

    const toolButtons = [...actionMenu.menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__tool-btn')];
    toolButtons[0].click();
    await nextTick();
    expect(detects).toHaveBeenCalledTimes(2);

    toolButtons[1].click();
    await Promise.resolve();
    await nextTick();
    expect(copySpy).toHaveBeenCalledTimes(1);
    expect(toolButtons[1].textContent?.trim()).toBe('已复制');

    actionMenu.menu.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__recall-back')!.click();
    await nextTick();
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__config')).toBeNull();
    expect(actionMenu.menu.querySelectorAll('.acu-desk-pet-menu__section')).toHaveLength(2);

    // 移动端窄屏：渲染防穿透遮罩并叠加 visualViewport 偏移
    const mobileClose: boolean[] = [];
    const mobileHost = mountComponent(DeskPetActionMenu, {
      anchor: { x: 280, y: 500, width: 72, height: 72 },
      viewportWidth: 390,
      viewportHeight: 700,
      viewportOffsetLeft: 0,
      viewportOffsetTop: 40,
      configInspection,
      onClose: (restoreFocus: boolean) => mobileClose.push(restoreFocus),
    });
    await nextTick();
    expect(mobileHost.querySelector('.acu-desk-pet-menu__backdrop')).toBeNull();
    const mobileMenuEl = mobileHost.querySelector<HTMLElement>('.acu-desk-pet-menu')!;
    [...mobileMenuEl.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__action')][4].click();
    await nextTick();

    const backdrop = mobileHost.querySelector<HTMLElement>('.acu-desk-pet-menu__backdrop');
    expect(backdrop).not.toBeNull();
    expect(mobileMenuEl.style.width).toBe('368px');
    expect(mobileMenuEl.style.transform).toBe('translate3d(11px, 270px, 0)');
    expect(mobileMenuEl.querySelector('.acu-desk-pet-menu__panel')?.classList.contains('is-config-open')).toBe(true);

    backdrop!.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }));
    await nextTick();
    expect(mobileClose).toEqual([false]);
  });

  it('最近本地召回可切换详情视图、展开单条纪要正文并返回主菜单', async () => {
    const refreshSpy = vi.fn();
    const actionMenu = mountMenu({
      latestRecall: {
        status: 'ready',
        hint: '2 条',
        metaLine: '命中 2/18 条 · 普通模式 · 2ms · 15:40:00',
        queryText: '去旧诊所找林默拿药箱',
        emptyMessage: '',
        errorMessage: '',
        items: [
          {
            rowId: 'r2',
            indexCode: 'AM0002',
            timeSpan: '2026-03-16 09:00',
            location: '城东·旧诊所',
            summary: '林默把药箱藏在柜底',
            chronicleText: '林默将备用药箱藏于诊所木柜底层，并叮嘱主角遇险时来取。',
            badgeLabel: '近期保底',
            badgeTone: 'fixed',
          },
          {
            rowId: 'r1',
            indexCode: 'AM0001',
            timeSpan: '2026-03-15 21:00',
            location: '',
            summary: '初次在码头受伤',
            chronicleText: '主角在旧码头遇袭受伤，林默赶来包扎。',
            badgeLabel: '算法 0.86',
            badgeTone: 'ranked',
          },
        ],
      },
      onRefreshRecall: refreshSpy,
    });
    await nextTick();

    const recallBtn = [...actionMenu.menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__action')][5];
    expect(recallBtn.querySelector('.acu-desk-pet-menu__hint')?.textContent).toBe('2 条');

    recallBtn.click();
    await nextTick();
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__recall')).not.toBeNull();
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__recall-meta')?.textContent).toContain('命中 2/18 条');
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__recall-query')?.textContent).toContain('去旧诊所找林默拿药箱');

    const itemHeads = [...actionMenu.menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__recall-item-head')];
    expect(itemHeads).toHaveLength(2);
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__recall-body')).toBeNull();

    itemHeads[0].click();
    await nextTick();
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__recall-location')?.textContent).toContain('城东·旧诊所');
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__recall-body')?.textContent).toContain('木柜底层');

    actionMenu.menu.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__recall-back')!.click();
    await nextTick();
    expect(actionMenu.menu.querySelector('.acu-desk-pet-menu__recall')).toBeNull();
    expect(actionMenu.menu.querySelectorAll('.acu-desk-pet-menu__section')).toHaveLength(2);
  });

  it('最近召回记录在无记录、异常状态及移动端窄屏下自适应展示', async () => {
    const emptyMenu = mountMenu({
      latestRecall: {
        status: 'empty',
        hint: '暂无',
        metaLine: '',
        queryText: '',
        emptyMessage: '当前「混合算法召回」模式下还没有召回记录。',
        errorMessage: '',
        items: [],
      },
    });
    await nextTick();
    [...emptyMenu.menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__action')][5].click();
    await nextTick();
    expect(emptyMenu.menu.querySelector('.acu-desk-pet-menu__recall-empty')?.textContent).toContain('还没有召回记录');

    const errMenu = mountMenu({
      latestRecall: {
        status: 'error',
        hint: '异常',
        metaLine: '混合算法 · 普通模式 · 15:41:00',
        queryText: '测试输入',
        emptyMessage: '',
        errorMessage: 'worldbook_write_timeout',
        items: [],
      },
    });
    await nextTick();
    [...errMenu.menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__action')][5].click();
    await nextTick();
    expect(errMenu.menu.querySelector('.acu-desk-pet-menu__recall-error')?.textContent).toContain('worldbook_write_timeout');

    const mobileMenu = mountMenu({
      anchor: { x: 300, y: 400, width: 72, height: 72 },
      viewportWidth: 390,
      viewportHeight: 844,
      latestRecall: {
        status: 'ready',
        hint: '1 条',
        metaLine: '向量表格 · 命中 1/35 条 · Rerank · 120ms',
        queryText: '移动端自适应测试',
        emptyMessage: '',
        errorMessage: '',
        items: [
          {
            rowId: '1',
            indexCode: 'AM0001',
            timeSpan: '2026-03-16 10:00',
            location: '老街茶馆',
            summary: '测试概览',
            chronicleText: '测试正文内容',
            badgeLabel: '重排 0.92',
            badgeTone: 'ranked',
          },
        ],
      },
    });
    await nextTick();
    [...mobileMenu.menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__action')][5].click();
    await nextTick();
    expect(mobileMenu.menu.style.width).toBe('368px');
    expect(mobileMenu.menu.style.maxHeight).toBe('540px');
    expect(mobileMenu.menu.style.transform).toBe('translate3d(11px, 302px, 0)');
    expect(mobileMenu.menu.querySelector('.acu-desk-pet-menu__panel')?.classList.contains('is-recall-open')).toBe(true);
  });

  it('召回快照更新时自动重置已展开条目，且窄桌面窗口左右定位夹紧在视口内', async () => {
    const recallRef = ref<DeskPetMenuRecallView>({
      status: 'ready',
      hint: '1 条',
      metaLine: '混合算法 · 命中 1/10 条 · 普通模式 · 2ms · 15:40:00',
      queryText: '第一轮查询',
      emptyMessage: '',
      errorMessage: '',
      items: [
        {
          rowId: 'r1',
          indexCode: 'AM0001',
          timeSpan: 'Day 1',
          location: '旧仓库',
          summary: '第一轮概览',
          chronicleText: '第一轮正文内容',
          badgeLabel: '算法 0.88',
          badgeTone: 'ranked',
        },
      ],
    });
    // 桌面窄窗 660x320：anchor 在中间偏左，左右空间均不足 340+10+8=358 且上下更窄，left/right 分支必须经 clampX 夹紧
    const wrapper = mountComponent(
      defineComponent({
        setup() {
          return () => h(DeskPetActionMenu, {
            anchor: { x: 260, y: 120, width: 72, height: 72 },
            viewportWidth: 660,
            viewportHeight: 320,
            latestRecall: recallRef.value,
          });
        },
      }),
      {},
    );
    await nextTick();
    const menuEl = wrapper.querySelector<HTMLElement>('.acu-desk-pet-menu')!;
    [...menuEl.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__action')][5].click();
    await nextTick();

    // 验证左右定位被夹紧在 [8, 660 - 340 - 8] = [8, 312]
    const match = menuEl.style.transform.match(/translate3d\((-?\d+)px,\s*(-?\d+)px,\s*0\)/);
    expect(match).not.toBeNull();
    const posX = Number(match![1]);
    expect(posX).toBeGreaterThanOrEqual(8);
    expect(posX).toBeLessThanOrEqual(660 - 340 - 8);

    // 展开第一轮条目
    const head1 = menuEl.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__recall-item-head')!;
    head1.click();
    await nextTick();
    expect(menuEl.querySelector('.acu-desk-pet-menu__recall-body')?.textContent).toBe('第一轮正文内容');

    // 切换到新一轮快照（即使包含相同 rowId），展开态应被自动重置
    recallRef.value = {
      status: 'ready',
      hint: '1 条',
      metaLine: '混合算法 · 命中 1/11 条 · 普通模式 · 3ms · 15:41:00',
      queryText: '第二轮查询',
      emptyMessage: '',
      errorMessage: '',
      items: [
        {
          rowId: 'r1',
          indexCode: 'AM0001',
          timeSpan: 'Day 1',
          location: '旧仓库',
          summary: '第二轮概览',
          chronicleText: '第二轮正文内容',
          badgeLabel: '算法 0.91',
          badgeTone: 'ranked',
        },
      ],
    };
    await nextTick();
    expect(menuEl.querySelector('.acu-desk-pet-menu__recall-body')).toBeNull();
  });

  it('追平执行中禁用追平按钮，确认卡替换动作列表', async () => {
    const busyMenu = mountMenu({ busy: true });
    await nextTick();
    const busyActions = [...busyMenu.menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__action')];
    expect(busyActions[3].disabled).toBe(true);
    expect(busyActions[3].querySelector('.acu-desk-pet-menu__label')?.textContent).toBe('正在追平…');

    const confirmed = vi.fn();
    const cancelled = vi.fn();
    const confirmMenu = mountMenu({
      confirm: { title: '一键追平全表', message: '目标：3 张表' },
      onConfirmCatchUp: confirmed,
      onCancelCatchUp: cancelled,
    });
    await nextTick();
    expect(confirmMenu.menu.querySelector('.acu-desk-pet-menu__confirm')).not.toBeNull();
    expect(confirmMenu.menu.querySelectorAll('.acu-desk-pet-menu__section')).toHaveLength(0);
    expect(confirmMenu.menu.querySelector('.acu-desk-pet-menu__confirm-text')?.textContent).toBe('目标：3 张表');

    const buttons = [...confirmMenu.menu.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__confirm-actions button')];
    buttons[0].focus();
    buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(buttons[1]);
    buttons[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(buttons[0]);
    buttons.find(button => button.textContent?.trim() === '取消')!.click();
    buttons.find(button => button.textContent?.trim() === '开始追平')!.click();
    await nextTick();
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(confirmed).toHaveBeenCalledTimes(1);
  });
});

describe('NoticeBubble 外观', () => {
  const noticeSlide: NoticeSlide = {
    type: 'notice',
    key: 'n1',
    notice: { id: 'n1', kind: 'info', title: '标题', text: '内容', createdAt: 0, actions: [] },
    word: '忙活',
  };

  function mountBubble(props: Record<string, unknown> = {}): HTMLElement {
    const el = mountComponent(NoticeBubble, {
      slide: noticeSlide,
      task: null,
      anchor: null,
      viewportWidth: 1024,
      viewportHeight: 768,
      actionBusy: false,
      showRealWork: true,
      appearance: defaultNoticeBubbleAppearance_ACU(),
      ...props,
    });
    return el.querySelector<HTMLElement>('.acu-notice-bubble')!;
  }

  it('没有桌宠时按设置的角落停靠，配色、字号与边距经 CSS 变量下发', () => {
    const plain = mountBubble();
    expect([...plain.classList]).toEqual(expect.arrayContaining(['is-docked', 'is-dock-top', 'is-dock-right']));
    expect(plain.style.getPropertyValue('--acu-nb-bg')).toBe('#fffaf0');

    const appearance: NoticeBubbleAppearance_ACU = defaultNoticeBubbleAppearance_ACU();
    appearance.dock.corner = 'bottom-left';
    appearance.dock.offsetY = 30;
    appearance.colors.background = '#202020';
    appearance.fontSize = 14;
    appearance.size.detailMaxHeight = 240;
    const bubble = mountBubble({ appearance });
    expect([...bubble.classList]).toEqual(expect.arrayContaining(['is-docked', 'is-dock-bottom', 'is-dock-left']));
    expect(bubble.classList.contains('is-dock-top')).toBe(false);
    expect(bubble.style.getPropertyValue('--acu-nb-bg')).toBe('#202020');
    expect(bubble.style.getPropertyValue('--acu-nb-font-size')).toBe('14px');
    expect(bubble.style.getPropertyValue('--acu-nb-dock-y')).toBe('30px');
    expect(bubble.style.getPropertyValue('--acu-nb-detail-max-height')).toBe('240px');
  });

  it('语录标题取自轮播片，留空时不显示标题', () => {
    const titled = mountBubble({ slide: { type: 'joke', key: 'j1', text: '一条笑话', heading: '冷知识' } });
    expect(titled.querySelector('.acu-notice-bubble__heading')!.textContent).toBe('冷知识');
    const untitled = mountBubble({ slide: { type: 'joke', key: 'j2', text: '一条笑话', heading: '' } });
    expect(untitled.querySelector('.acu-notice-bubble__heading')).toBeNull();
  });

  it('贴桌宠时按方位顺序取第一个放得下的，间距生效；都放不下时用最后一个', () => {
    const anchor = { x: 500, y: 300, width: 88, height: 88 };
    expect(mountBubble({ anchor }).classList.contains('is-above')).toBe(true);

    const leftFirst = defaultNoticeBubbleAppearance_ACU();
    leftFirst.anchor.sides = ['left', 'above'];
    expect(mountBubble({ anchor, appearance: leftFirst }).classList.contains('is-left')).toBe(true);

    const wideGap = defaultNoticeBubbleAppearance_ACU();
    wideGap.anchor.gap = 30;
    expect(mountBubble({ anchor, appearance: wideGap }).style.transform).toBe('translate3d(544px, 270px, 0)');

    const cornered = defaultNoticeBubbleAppearance_ACU();
    cornered.anchor.sides = ['above', 'left'];
    const bubble = mountBubble({ anchor: { x: 0, y: 0, width: 88, height: 88 }, appearance: cornered });
    expect(bubble.classList.contains('is-left')).toBe(true);
  });
});

describe('useNoticeCarousel 外观节奏', () => {
  beforeEach(() => {
    __resetNoticeHubForTests_ACU();
    vi.useFakeTimers();
  });

  function startCarousel(pet: { value: DeskPetAppearance_ACU }, bubble: { value: NoticeBubbleAppearance_ACU }) {
    const snapshot = shallowRef(getNoticeHubSnapshot_ACU());
    const unsubscribe = subscribeNoticeHub_ACU(() => {
      snapshot.value = getNoticeHubSnapshot_ACU();
    });
    const hubState = {
      snapshot,
      silent: computed(() => false),
      petEnabled: computed(() => true),
      jokesEnabled: computed(() => true),
      showRealWork: computed(() => false),
      petAppearance: computed(() => pet.value),
      bubbleAppearance: computed(() => bubble.value),
    };
    const scope = effectScope();
    const carousel = scope.run(() => useNoticeCarousel(hubState, computed(() => [])))!;
    return {
      carousel,
      stop: () => {
        scope.stop();
        unsubscribe();
      },
    };
  }

  it('停留时长、插播频率、语录池、语录标题与状态词都取自设置', async () => {
    const pet = ref(defaultDeskPetAppearance_ACU());
    pet.value.jokes = { mode: 'replace', heading: '冷知识', items: ['自定义笑话'] };
    pet.value.statusWords.mode = 'replace';
    pet.value.statusWords.groups.generic = ['自定义忙'];
    const bubble = ref(defaultNoticeBubbleAppearance_ACU());
    bubble.value.carousel = { slideMs: 1000, slidesPerJoke: 1, idleJokeMs: 0 };
    const { carousel, stop } = startCarousel(pet, bubble);
    try {
      notify_ACU('info', '第一条通知');
      notify_ACU('info', '第二条通知');
      notify_ACU('info', '第三条通知');
      await nextTick();
      expect(carousel.slide.value).toMatchObject({ type: 'notice', word: '自定义忙', notice: { text: '第一条通知' } });
      await advance(999);
      expect(carousel.slide.value).toMatchObject({ notice: { text: '第一条通知' } });
      await advance(1);
      expect(carousel.slide.value).toMatchObject({ type: 'joke', text: '自定义笑话', heading: '冷知识' });
      await advance(1000);
      expect(carousel.slide.value).toMatchObject({ notice: { text: '第二条通知' } });
      await advance(3000);
      expect(carousel.slide.value).toBeNull();
      await advance(60 * 60 * 1000);
      expect(carousel.slide.value).toBeNull();
    } finally {
      stop();
    }
  });

  it('不插播时消息连续播放；空闲间隔改了以后立即按新值计时', async () => {
    const pet = ref(defaultDeskPetAppearance_ACU());
    pet.value.jokes = { mode: 'replace', heading: '你知道吗？', items: ['空闲笑话'] };
    const bubble = ref(defaultNoticeBubbleAppearance_ACU());
    bubble.value.carousel = { slideMs: 1000, slidesPerJoke: 0, idleJokeMs: 0 };
    const { carousel, stop } = startCarousel(pet, bubble);
    try {
      notify_ACU('info', '甲');
      notify_ACU('info', '乙');
      notify_ACU('info', '丙');
      await nextTick();
      await advance(1000);
      expect(carousel.slide.value).toMatchObject({ notice: { text: '乙' } });
      await advance(1000);
      expect(carousel.slide.value).toMatchObject({ notice: { text: '丙' } });
      await advance(1000);
      expect(carousel.slide.value).toBeNull();

      bubble.value = { ...bubble.value, carousel: { ...bubble.value.carousel, idleJokeMs: 10000 } };
      await nextTick();
      await advance(9999);
      expect(carousel.slide.value).toBeNull();
      await advance(1);
      expect(carousel.slide.value).toMatchObject({ type: 'joke', text: '空闲笑话' });
    } finally {
      stop();
    }
  });

  it('队首待播提示带 alwaysShowContent 时先播提示不插冷笑话，冷笑话延后按原节奏播，普通提示节奏不变', async () => {
    const pet = ref(defaultDeskPetAppearance_ACU());
    pet.value.jokes = { mode: 'replace', heading: '冷知识', items: ['自定义笑话'] };
    const bubble = ref(defaultNoticeBubbleAppearance_ACU());
    bubble.value.carousel = { slideMs: 1000, slidesPerJoke: 1, idleJokeMs: 0 };
    const { carousel, stop } = startCarousel(pet, bubble);
    try {
      notify_ACU('success', '手动填表完成。');
      notify_ACU('info', '有 1 条旧记录读不出，已留备份。', { alwaysShowContent: true });
      notify_ACU('info', '后续普通提示');
      await nextTick();

      // 第 1 片：完成消息（slidesSinceJoke 变为 1，已达 slidesPerJoke）
      expect(carousel.slide.value).toMatchObject({ type: 'notice', notice: { text: '手动填表完成。' } });

      // 第 2 片：队首是 alwaysShowContent，必须紧跟播报而不被冷笑话插队
      await advance(1000);
      expect(carousel.slide.value).toMatchObject({
        type: 'notice',
        notice: { text: '有 1 条旧记录读不出，已留备份。', alwaysShowContent: true },
      });

      // 第 3 片：之后队首是普通提示，冷笑话按原节奏补播
      await advance(1000);
      expect(carousel.slide.value).toMatchObject({ type: 'joke', text: '自定义笑话', heading: '冷知识' });

      // 第 4 片：随后播放剩余普通提示
      await advance(1000);
      expect(carousel.slide.value).toMatchObject({ type: 'notice', notice: { text: '后续普通提示' } });
    } finally {
      stop();
    }
  });

  it('静默模式下带 alwaysShowContent 的提示也不弹出', async () => {
    const pet = ref(defaultDeskPetAppearance_ACU());
    const bubble = ref(defaultNoticeBubbleAppearance_ACU());
    const silent = ref(true);
    const snapshot = shallowRef(getNoticeHubSnapshot_ACU());
    const unsubscribe = subscribeNoticeHub_ACU(() => {
      snapshot.value = getNoticeHubSnapshot_ACU();
    });
    const hubState = {
      snapshot,
      silent: computed(() => silent.value),
      petEnabled: computed(() => true),
      jokesEnabled: computed(() => true),
      showRealWork: computed(() => false),
      petAppearance: computed(() => pet.value),
      bubbleAppearance: computed(() => bubble.value),
    };
    const scope = effectScope();
    const carousel = scope.run(() => useNoticeCarousel(hubState, computed(() => [])))!;
    try {
      notify_ACU('info', '有 1 条旧记录读不出，已留备份。', { alwaysShowContent: true });
      await nextTick();
      expect(carousel.slide.value).toBeNull();
    } finally {
      scope.stop();
      unsubscribe();
    }
  });
});
