/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('table-data-update-signal', () => {
  it('通知所有订阅方、隔离单个订阅方异常，并在退订后不再收到通知', async () => {
    const signal = await import('../../src/shared/table-data-update-signal');
    const received: Array<{ reason?: string; persisted?: boolean }> = [];

    const unsubBad = signal.subscribeTableDataUpdated_ACU(() => {
      throw new Error('subscriber boom');
    });
    const unsubGood = signal.subscribeTableDataUpdated_ACU((meta) => {
      received.push(meta);
    });

    expect(signal.getTableDataUpdatedSubscriberCountForTests_ACU()).toBe(2);
    expect(() => signal.notifyTableDataUpdated_ACU({ reason: 'manual_catch_up_complete', persisted: true })).not.toThrow();
    expect(received).toEqual([{ reason: 'manual_catch_up_complete', persisted: true }]);

    unsubBad();
    unsubGood();
    expect(signal.getTableDataUpdatedSubscriberCountForTests_ACU()).toBe(0);

    signal.notifyTableDataUpdated_ACU({ reason: 'after_unsub' });
    expect(received).toHaveLength(1);
  });
});

describe('useTableDataUpdatedSubscription', () => {
  it('合并同一微任务内的连续写盘通知、支持异步重入尾部补刷，并在卸载时退订无泄漏', async () => {
    const [{ createApp, h, nextTick }, signal, listener] = await Promise.all([
      import('vue'),
      import('../../src/shared/table-data-update-signal'),
      import('../../src/presentation-v2/composables/useTableDataUpdatedListener'),
    ]);

    let releaseFirstRefresh: (() => void) | null = null;
    const calls: string[] = [];
    const onUpdated = vi.fn((meta: { reason?: string }) => {
      calls.push(meta.reason || '');
      if (calls.length === 1) {
        return new Promise<void>((resolve) => {
          releaseFirstRefresh = resolve;
        });
      }
    });

    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      setup() {
        listener.useTableDataUpdatedSubscription(onUpdated);
        return () => h('div');
      },
    });
    app.mount(host);
    await nextTick();
    expect(signal.getTableDataUpdatedSubscriberCountForTests_ACU()).toBe(1);

    // 同一微任务窗口连发多次通知 -> 合并为一次
    signal.notifyTableDataUpdated_ACU({ reason: 'batch_1' });
    signal.notifyTableDataUpdated_ACU({ reason: 'batch_2' });
    await Promise.resolve();
    expect(calls).toEqual(['batch_2']);

    // 异步刷新进行期间再连发两次 -> 结束后仅补跑一次
    signal.notifyTableDataUpdated_ACU({ reason: 'batch_3' });
    signal.notifyTableDataUpdated_ACU({ reason: 'batch_4' });
    await Promise.resolve();
    expect(calls).toEqual(['batch_2']);

    releaseFirstRefresh!();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual(['batch_2', 'batch_4']);

    // 卸载后退订且不再触发
    app.unmount();
    host.remove();
    expect(signal.getTableDataUpdatedSubscriberCountForTests_ACU()).toBe(0);

    signal.notifyTableDataUpdated_ACU({ reason: 'after_unmount' });
    await Promise.resolve();
    expect(calls).toEqual(['batch_2', 'batch_4']);
  });

  it('刷新回调同步或异步抛错时被隔离，不影响后续通知与其他订阅者', async () => {
    const [{ createApp, h, nextTick }, signal, listener] = await Promise.all([
      import('vue'),
      import('../../src/shared/table-data-update-signal'),
      import('../../src/presentation-v2/composables/useTableDataUpdatedListener'),
    ]);

    let count = 0;
    const onUpdated = vi.fn(() => {
      count += 1;
      if (count === 1) throw new Error('sync refresh error');
      if (count === 2) return Promise.reject(new Error('async refresh error'));
    });

    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      setup() {
        listener.useTableDataUpdatedSubscription(onUpdated);
        return () => h('div');
      },
    });
    app.mount(host);
    await nextTick();

    signal.notifyTableDataUpdated_ACU({ reason: 'err_1' });
    await new Promise((r) => setTimeout(r, 0));
    signal.notifyTableDataUpdated_ACU({ reason: 'err_2' });
    await new Promise((r) => setTimeout(r, 0));
    signal.notifyTableDataUpdated_ACU({ reason: 'ok_3' });
    await new Promise((r) => setTimeout(r, 0));

    expect(onUpdated).toHaveBeenCalledTimes(3);
    app.unmount();
    host.remove();
    expect(signal.getTableDataUpdatedSubscriberCountForTests_ACU()).toBe(0);
  });
});

describe('写盘与 UI 刷新收口点通知发射', () => {
  it('refreshMergedDataAndNotifyWithUI_ACU 与 callback-api._notifyTableUpdate 会发出表格更新信号', async () => {
    vi.doMock('../../src/shared/env', () => ({
      topLevelWindow_ACU: { AutoCardUpdaterAPI: { _notifyTableUpdate: vi.fn() } },
    }));
    vi.doMock('../../src/shared/ui-surface-registry', () => ({
      getUiSurface_ACU: () => null,
    }));
    vi.doMock('../../src/shared/utils', () => ({ logDebug_ACU: vi.fn(), logError_ACU: vi.fn() }));
    vi.doMock('../../src/service/worldbook/pipeline', () => ({
      refreshMergedDataAndNotify_ACU: vi.fn(async () => ({ ok: true })),
    }));
    vi.doMock('../../src/presentation/state/ui-refs', () => ({
      $manualTableSelector_ACU: null,
      $importTableSelector_ACU: null,
    }));
    vi.doMock('../../src/presentation/components/table-selector', () => ({
      renderManualTableSelector_ACU: vi.fn(),
      renderImportTableSelector_ACU: vi.fn(),
    }));
    vi.doMock('../../src/presentation/components/update-status-display', () => ({
      updateCardUpdateStatusDisplay_ACU: vi.fn(),
    }));
    vi.doMock('../../src/presentation/components/template-preset-ui', () => ({
      loadTemplatePresetSelect_ACU: vi.fn(),
    }));
    vi.doMock('../../src/presentation/pages/popup-helpers', () => ({
      loadPlotSettingsToUI_ACU: vi.fn(),
    }));
    vi.doMock('../../src/service/runtime/state-manager', () => ({
      currentJsonTableData_ACU: { sheet_a: { name: '角色状态', content: [['row_id']] } },
    }));

    const [signal, { refreshMergedDataAndNotifyWithUI_ACU }, { createCallbackApi }] = await Promise.all([
      import('../../src/shared/table-data-update-signal'),
      import('../../src/presentation/components/pipeline-ui-helpers'),
      import('../../src/presentation/bootstrap/api-groups/callback-api'),
    ]);

    const events: Array<{ reason?: string; persisted?: boolean }> = [];
    const unsubscribe = signal.subscribeTableDataUpdated_ACU((meta) => events.push(meta));

    await refreshMergedDataAndNotifyWithUI_ACU({ skipNotify: true, awaitFrontendReadback: false });
    const api = createCallbackApi({
      tableUpdateCallbacks: [],
      tableFillStartCallbacks: [],
      getApi: () => ({}),
    });
    api._notifyTableUpdate({ persisted: true });

    expect(events).toEqual([
      { reason: 'refresh_merged_data_ui', persisted: true },
      { reason: 'api_notify_table_update', persisted: true },
    ]);

    unsubscribe();
    expect(signal.getTableDataUpdatedSubscriberCountForTests_ACU()).toBe(0);
  });
});
