import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  logDebug: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('../../src/shared/utils', () => ({
  logDebug_ACU: mocks.logDebug,
  logError_ACU: mocks.logError,
}));

import {
  __resetNoticeHubForTests_ACU,
  beginNoticeTask_ACU,
  configureNoticeHub_ACU,
  getNoticeHubSnapshot_ACU,
  notify_ACU,
  shiftNotice_ACU,
  toNoticePlainText_ACU,
} from '../../src/shared/notice-hub';
import {
  registerUiSurface_ACU,
  resetUiSurfaceRegistryForTests_ACU,
  showUiSurfaceToast_ACU,
} from '../../src/shared/ui-surface-registry';
import { showToastr_ACU } from '../../src/presentation/theme/toast';

describe('notice-hub & toast/ui-surface', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetNoticeHubForTests_ACU();
    resetUiSurfaceRegistryForTests_ACU();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('beginNoticeTask_ACU 与 end(outcome) 完整保留 code 与 actions', () => {
    const runAction = vi.fn();
    const task = beginNoticeTask_ACU('智能续写', {
      detail: '规划中',
      code: 'CONTINUATION_RUNNING',
      actions: [{ label: '查看设置', run: runAction }],
    });
    const snapDuring = getNoticeHubSnapshot_ACU();
    expect(snapDuring.tasks).toHaveLength(1);
    expect(snapDuring.tasks[0].code).toBe('CONTINUATION_RUNNING');
    expect(snapDuring.tasks[0].actions).toHaveLength(1);

    task.end({
      kind: 'error',
      title: '续写失败',
      text: '状态保存失败',
      code: 'CONTINUATION_PERSIST_FAILED',
      actions: [{ label: '打开设置', run: runAction }],
    });

    const notice = shiftNotice_ACU();
    expect(notice).not.toBeNull();
    expect(notice!.code).toBe('CONTINUATION_PERSIST_FAILED');
    expect(notice!.actions).toHaveLength(1);
    expect(notice!.actions[0].label).toBe('打开设置');
  });

  it('toNoticePlainText_ACU 仅剥离常见 HTML 标签，保留 <tableEdit> / <与此同时> / <空> 等领域标签', () => {
    const html = '<div>解析 <strong><tableEdit></strong> 失败<br><span>缺少 <与此同时> 与 <空></span><button>忽略按钮</button><script>alert(1)</script></div>';
    const plain = toNoticePlainText_ACU(html);
    expect(plain).toContain('<tableEdit>');
    expect(plain).toContain('<与此同时>');
    expect(plain).toContain('<空>');
    expect(plain).not.toContain('<div>');
    expect(plain).not.toContain('<strong>');
    expect(plain).not.toContain('忽略按钮');
    expect(plain).not.toContain('alert(1)');
  });

  it('超长文本截断 text 为 600 字并在 rawText 保留未截断原文，短文本不带 rawText', () => {
    notify_ACU('info', '短消息');
    const shortNotice = shiftNotice_ACU()!;
    expect(shortNotice.rawText).toBeUndefined();

    const longBody = `${'前'.repeat(610)}TAIL_DIAGNOSTIC_MARKER`;
    notify_ACU('error', longBody);
    const longNotice = shiftNotice_ACU()!;
    expect(longNotice.text.length).toBe(601);
    expect(longNotice.text.endsWith('…')).toBe(true);
    expect(longNotice.rawText).toBe(longBody);
    expect(longNotice.rawText).toContain('TAIL_DIAGNOSTIC_MARKER');
  });

  it('1.2 秒去重键纳入 code 且不截断前 120 字，避免不同尾部原因或不同错误码被误吞', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T00:00:00Z'));

    const sharedPrefix = 'A'.repeat(130);
    const id1 = notify_ACU('error', `${sharedPrefix}-reason-1`, { code: 'ERR_A' });
    const id2 = notify_ACU('error', `${sharedPrefix}-reason-2`, { code: 'ERR_A' });
    const id3 = notify_ACU('error', `${sharedPrefix}-reason-1`, { code: 'ERR_B' });
    const dup = notify_ACU('error', `${sharedPrefix}-reason-1`, { code: 'ERR_A' });

    expect(id1).not.toBeNull();
    expect(id2).not.toBeNull();
    expect(id3).not.toBeNull();
    expect(dup).toBeNull();
    expect(getNoticeHubSnapshot_ACU().notices).toHaveLength(3);
  });

  it('静默模式与队列超 20 条溢出丢弃 error 通知时使用 logError_ACU 留痕，非 error 用 logDebug_ACU', () => {
    configureNoticeHub_ACU({ isSilent: () => true });
    expect(notify_ACU('error', '静默错误', { code: 'ERR_SILENT' })).toBeNull();
    expect(notify_ACU('info', '静默信息')).toBeNull();
    expect(mocks.logError).toHaveBeenCalledTimes(1);
    expect(mocks.logError.mock.calls[0][0]).toContain('ERR_SILENT');
    expect(mocks.logDebug).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    configureNoticeHub_ACU({ isSilent: () => false });
    notify_ACU('error', '最旧错误通知', { code: 'ERR_OLDEST' });
    for (let i = 1; i <= 20; i += 1) {
      notify_ACU('info', `后续信息 ${i}`);
    }
    expect(getNoticeHubSnapshot_ACU().notices).toHaveLength(20);
    expect(mocks.logError).toHaveBeenCalledTimes(1);
    expect(mocks.logError.mock.calls[0][0]).toContain('最旧错误通知');
  });

  it('showToastr_ACU 与 showUiSurfaceToast_ACU 透传 code，openSettings 兼容可选 pageId', async () => {
    showToastr_ACU('error', '保存失败', { code: 'TOAST_ERR_1' });
    expect(shiftNotice_ACU()).toMatchObject({ kind: 'error', text: '保存失败', code: 'TOAST_ERR_1' });

    showUiSurfaceToast_ACU({ kind: 'warning', text: '无 surface 兜底', code: 'SURFACE_FALLBACK_CODE' });
    expect(shiftNotice_ACU()).toMatchObject({ kind: 'warning', text: '无 surface 兜底', code: 'SURFACE_FALLBACK_CODE' });

    const receivedPayloads: any[] = [];
    const openSettings = vi.fn(async (_pageId?: string) => {});
    registerUiSurface_ACU({
      openSettings,
      openVisualizer: async () => true,
      refreshVisualizer: async () => {},
      showToast: (payload) => receivedPayloads.push(payload),
    });
    showUiSurfaceToast_ACU({ kind: 'error', text: '走 surface', code: 'SURFACE_CODE' });
    expect(receivedPayloads).toEqual([{ kind: 'error', text: '走 surface', code: 'SURFACE_CODE' }]);
    await openSettings('api');
    expect(openSettings).toHaveBeenCalledWith('api');
  });
});
