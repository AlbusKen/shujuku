/**
 * useTableDataUpdatedListener — 在 Vue 组件生命周期内订阅表格数据更新信号。
 *
 * 特性：
 * - 同一微任务窗口内的多次连续写盘/刷新通知合并为一次刷新（防抖/合并）；
 * - 异步刷新进行期间若再次收到通知，当前刷新结束后仅补跑一次（防重入）；
 * - 刷新回调的同步/异步异常完全隔离，不影响写盘主链路与其他订阅方；
 * - 组件卸载（onBeforeUnmount）自动退订并作废排队的微任务，无泄漏。
 */
import { getCurrentInstance, onBeforeUnmount, onMounted } from 'vue';
import {
  subscribeTableDataUpdated_ACU,
  type TableDataUpdatedMeta_ACU,
} from '../../shared/table-data-update-signal';
import { logWarn_ACU } from '../../shared/utils';

export function useTableDataUpdatedSubscription(
  onUpdated: (meta: TableDataUpdatedMeta_ACU) => void | Promise<void>,
): void {
  if (!getCurrentInstance()) return;

  let disposed = false;
  let queued = false;
  let running = false;
  let pendingTrailing = false;
  let latestMeta: TableDataUpdatedMeta_ACU = {};
  let unsubscribe: (() => void) | null = null;

  const finishRun = () => {
    running = false;
    if (pendingTrailing && !disposed) {
      pendingTrailing = false;
      scheduleRefresh();
    }
  };

  const runRefresh = () => {
    queued = false;
    if (disposed) return;
    if (running) {
      pendingTrailing = true;
      return;
    }
    running = true;
    const meta = latestMeta;
    let maybePromise: void | Promise<void>;
    try {
      maybePromise = onUpdated(meta);
    } catch (error) {
      logWarn_ACU('[ACU-V2] table data updated refresh failed', error);
      finishRun();
      return;
    }

    if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
      void (maybePromise as Promise<void>)
        .catch((error) => {
          logWarn_ACU('[ACU-V2] table data updated async refresh failed', error);
        })
        .finally(finishRun);
    } else {
      finishRun();
    }
  };

  const scheduleRefresh = () => {
    if (disposed || queued) return;
    queued = true;
    queueMicrotask(runRefresh);
  };

  onMounted(() => {
    if (disposed) return;
    unsubscribe = subscribeTableDataUpdated_ACU((meta) => {
      if (disposed) return;
      latestMeta = meta;
      if (running) {
        pendingTrailing = true;
        return;
      }
      scheduleRefresh();
    });
  });

  onBeforeUnmount(() => {
    disposed = true;
    queued = false;
    pendingTrailing = false;
    unsubscribe?.();
    unsubscribe = null;
  });
}
