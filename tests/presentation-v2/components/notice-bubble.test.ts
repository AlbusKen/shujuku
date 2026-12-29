/**
 * NoticeBubble 交互与错误提示行为测试：
 * - rawText 与 businessCode 透传
 * - 冗余错误码去重（HTTP_429 / 模块前缀）
 * - generic 兜底展示轻量运行日志引导
 * - 展开 <details> 后 pointerleave 不误恢复轮播关闭气泡，切 slide 后复位
 *
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import NoticeBubble from '../../../src/presentation-v2/components/NoticeBubble.vue';
import type { NoticeSlide } from '../../../src/presentation-v2/composables/useNoticeCarousel';
import { defaultNoticeBubbleAppearance_ACU } from '../../../src/shared/desk-pet-appearance';

const mountedApps: Array<{ app: App<Element>; el: HTMLElement }> = [];

function mountBubble(initialSlide: NoticeSlide, opts: {
  task?: Record<string, unknown> | null;
  showRealWork?: boolean;
  onPause?: () => void;
  onResume?: () => void;
} = {}) {
  const slideRef = ref<NoticeSlide | null>(initialSlide);
  const taskRef = ref<any>(opts.task ?? null);
  const onPause = opts.onPause ?? vi.fn();
  const onResume = opts.onResume ?? vi.fn();
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp(defineComponent({
    setup: () => () => h(NoticeBubble, {
      slide: slideRef.value,
      task: taskRef.value,
      anchor: null,
      viewportWidth: 1024,
      viewportHeight: 768,
      actionBusy: false,
      showRealWork: opts.showRealWork ?? true,
      appearance: defaultNoticeBubbleAppearance_ACU(),
      onPause,
      onResume,
    }),
  }));
  app.mount(el);
  mountedApps.push({ app, el });
  return { el, slideRef, taskRef, onPause, onResume };
}

function dispatchPointerLeave(target: HTMLElement, pointerType: 'mouse' | 'touch' = 'mouse'): void {
  const event = new Event('pointerleave', { bubbles: false });
  Object.assign(event, { pointerType });
  target.dispatchEvent(event);
}

afterEach(() => {
  while (mountedApps.length) {
    const item = mountedApps.pop()!;
    item.app.unmount();
    item.el.remove();
  }
  document.body.innerHTML = '';
});

describe('NoticeBubble 错误诊断与交互', () => {
  it('优先使用未截断的 rawText 并透传 notice.code 给错误提示引擎', () => {
    const truncated = `${'前置说明 '.repeat(80)}…`;
    const fullRaw = `${'前置说明 '.repeat(80)} API请求失败: 429 rate limit exceeded`;
    const { el } = mountBubble({
      type: 'notice',
      key: 'err-raw',
      word: '忙活',
      notice: {
        id: 'n-raw',
        kind: 'error',
        title: '自动填表',
        text: truncated,
        rawText: fullRaw,
        code: 'CONTINUATION_INTERNAL_AI_REQUEST_FAILED',
        createdAt: 0,
        actions: [],
      },
    });

    const details = el.querySelector<HTMLDetailsElement>('.acu-notice-bubble__hint');
    expect(details).not.toBeNull();
    expect(details!.dataset.hintId).toBe('http-429');
    // HTTP_429 与 HTTP 429 去重，不出现重复的 "· HTTP 429"
    const codeText = el.querySelector('.acu-notice-bubble__hint-code')?.textContent?.trim();
    expect(codeText).toBe('CONTINUATION_INTERNAL_AI_REQUEST_FAILED · HTTP_429');
  });

  it('去重冗余规则码与 HTTP 状态码（同模块泛化码与 HTTP_XXX）', () => {
    // 1. CONTINUATION_PERSIST_FAILED + CONTINUATION → 只显示 CONTINUATION_PERSIST_FAILED
    const cont = mountBubble({
      type: 'notice',
      key: 'err-cont',
      word: '忙活',
      notice: {
        id: 'n-cont',
        kind: 'error',
        title: '续写',
        text: '状态保存失败',
        code: 'CONTINUATION_PERSIST_FAILED',
        createdAt: 0,
        actions: [],
      },
    });
    expect(cont.el.querySelector('.acu-notice-bubble__hint-code')?.textContent?.trim()).toBe('CONTINUATION_PERSIST_FAILED');

    // 2. CONTINUATION_PERSIST_FAILED + NETWORK_RESET → 保留根因码
    const contNet = mountBubble({
      type: 'notice',
      key: 'err-cont-net',
      word: '忙活',
      notice: {
        id: 'n-cont-net',
        kind: 'error',
        title: '续写',
        text: '连接中断: socket hang up',
        code: 'CONTINUATION_PERSIST_FAILED',
        createdAt: 0,
        actions: [],
      },
    });
    expect(contNet.el.querySelector('.acu-notice-bubble__hint-code')?.textContent?.trim())
      .toBe('CONTINUATION_PERSIST_FAILED · NETWORK_RESET');

    // 3. HTTP_5XX + HTTP 503 → 保留具体 503
    const http503 = mountBubble({
      type: 'notice',
      key: 'err-503',
      word: '忙活',
      notice: {
        id: 'n-503',
        kind: 'error',
        title: 'API',
        text: 'API请求失败: 503 Service Unavailable',
        createdAt: 0,
        actions: [],
      },
    });
    expect(http503.el.querySelector('.acu-notice-bubble__hint-code')?.textContent?.trim()).toBe('HTTP_5XX · HTTP 503');

    // 4. 常驻错误任务传入 task.code（如 CONFIG_STORAGE_UNSAVED）不重复拼接 CONFIG_STORAGE
    const taskUnsaved = mountBubble(
      { type: 'task', key: 'task-unsaved', taskId: 't-1', word: '忙活' },
      {
        task: {
          id: 't-1',
          feature: '配置保存',
          detail: '配置未写入磁盘。请先导出当前配置，再重载页面。',
          kind: 'error',
          busy: false,
          dismissible: false,
          action: null,
          code: 'CONFIG_STORAGE_UNSAVED',
        },
      },
    );
    expect(taskUnsaved.el.querySelector<HTMLDetailsElement>('.acu-notice-bubble__hint')?.dataset.hintId).toBe('config-storage');
    expect(taskUnsaved.el.querySelector('.acu-notice-bubble__hint-code')?.textContent?.trim()).toBe('CONFIG_STORAGE_UNSAVED');
  });

  it('命中 generic 时展示轻量兜底提示引导打开运行日志，不再沉默隐藏', () => {
    const { el } = mountBubble({
      type: 'notice',
      key: 'err-generic',
      word: '忙活',
      notice: {
        id: 'n-generic',
        kind: 'error',
        title: '内部任务',
        text: 'something totally unknown happened',
        createdAt: 0,
        actions: [],
      },
    });

    const details = el.querySelector<HTMLDetailsElement>('.acu-notice-bubble__hint');
    expect(details).not.toBeNull();
    expect(details!.dataset.hintId).toBe('generic');
    expect(details!.textContent).not.toContain('高级工具');
    expect(details!.textContent).toContain('运行日志');
  });

  it('展开处理步骤后鼠标移出或触屏 pointerleave 不恢复轮播，收起或切 slide 后恢复正常', async () => {
    const onPause = vi.fn();
    const onResume = vi.fn();
    const { el, slideRef } = mountBubble(
      {
        type: 'notice',
        key: 'err-toggle-1',
        word: '忙活',
        notice: {
          id: 'n-t1',
          kind: 'error',
          title: 'API',
          text: 'API请求失败: 401 Unauthorized',
          createdAt: 0,
          actions: [],
        },
      },
      { onPause, onResume },
    );

    const bubble = el.querySelector<HTMLElement>('.acu-notice-bubble')!;
    const details = el.querySelector<HTMLDetailsElement>('.acu-notice-bubble__hint')!;

    // 展开 <details>：触发 pause
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    expect(onPause).toHaveBeenCalledTimes(1);

    // 展开期间鼠标与触屏 pointerleave 均不得触发 resume
    dispatchPointerLeave(bubble, 'mouse');
    dispatchPointerLeave(bubble, 'touch');
    expect(onResume).not.toHaveBeenCalled();

    // 收起 <details>：触发 resume
    details.open = false;
    details.dispatchEvent(new Event('toggle'));
    expect(onResume).toHaveBeenCalledTimes(1);

    // 再次展开后切换 slide key：hintOpen 自动复位，后续 pointerleave 正常触发 resume
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    expect(onPause).toHaveBeenCalledTimes(2);

    slideRef.value = {
      type: 'notice',
      key: 'err-toggle-2',
      word: '忙活',
      notice: {
        id: 'n-t2',
        kind: 'error',
        title: 'API',
        text: 'API请求失败: 502 Bad Gateway',
        createdAt: 0,
        actions: [],
      },
    };
    await nextTick();

    dispatchPointerLeave(bubble, 'mouse');
    expect(onResume).toHaveBeenCalledTimes(2);
  });

  it('showRealWork 默认关闭时，带 alwaysShowContent 的本地副本提醒直接展示真实标题和正文', () => {
    const warningText = '本地配置副本（IndexedDB）暂不可用，设置仍会正常保存到酒馆。';
    const { el } = mountBubble(
      {
        type: 'notice',
        key: 'warn-local-cache',
        word: '整理',
        notice: {
          id: 'n-warn-1',
          kind: 'warning',
          title: '本地配置副本',
          text: warningText,
          alwaysShowContent: true,
          createdAt: 0,
          actions: [],
        },
      },
      { showRealWork: false },
    );

    expect(el.querySelector('.acu-notice-bubble__heading')?.textContent?.trim()).toBe('本地配置副本');
    expect(el.querySelector('.acu-notice-bubble__text')?.textContent?.trim()).toBe(warningText);
    expect(el.querySelector('.acu-notice-bubble__detail')).toBeNull();
    expect(el.querySelector('.acu-notice-bubble__hint')).toBeNull();
  });

  it('showRealWork 默认关闭时，其他普通 warning 仍按原样用桌宠状态词隐藏正文', () => {
    const otherWarningText = '当前聊天缺少部分辅助信息，已按默认规则继续。';
    const { el } = mountBubble(
      {
        type: 'notice',
        key: 'warn-ordinary',
        word: '整理',
        notice: {
          id: 'n-warn-ordinary',
          kind: 'warning',
          title: '普通警告',
          text: otherWarningText,
          createdAt: 0,
          actions: [],
        },
      },
      { showRealWork: false },
    );

    expect(el.querySelector('.acu-notice-bubble__heading')).toBeNull();
    expect(el.querySelector('.acu-notice-bubble__text')?.textContent?.trim()).toBe('正在整理…');
    const detail = el.querySelector<HTMLElement>('.acu-notice-bubble__detail');
    expect(detail).not.toBeNull();
    expect(detail!.style.display).toBe('none');
    expect(detail!.textContent).toContain(otherWarningText);
  });

  it('showRealWork 默认关闭时，普通 info 提示仍显示状态词，带 alwaysShowContent 的 info 提示直接展示正文', () => {
    const ordinary = mountBubble(
      {
        type: 'notice',
        key: 'info-ordinary',
        word: '整理',
        notice: {
          id: 'n-info-ordinary',
          kind: 'info',
          title: '',
          text: '普通状态通知',
          createdAt: 0,
          actions: [],
        },
      },
      { showRealWork: false },
    );
    expect(ordinary.el.querySelector('.acu-notice-bubble__text')?.textContent?.trim()).toBe('正在整理…');
    expect(ordinary.el.querySelector<HTMLElement>('.acu-notice-bubble__detail')?.style.display).toBe('none');

    const archiveText = '有 1 条旧记录读不出，已留备份。';
    const alwaysShow = mountBubble(
      {
        type: 'notice',
        key: 'info-archive',
        word: '整理',
        notice: {
          id: 'n-info-archive',
          kind: 'info',
          title: '',
          text: archiveText,
          alwaysShowContent: true,
          createdAt: 0,
          actions: [],
        },
      },
      { showRealWork: false },
    );
    expect(alwaysShow.el.querySelector('.acu-notice-bubble__text')?.textContent?.trim()).toBe(archiveText);
    expect(alwaysShow.el.querySelector('.acu-notice-bubble__detail')).toBeNull();
  });
});
