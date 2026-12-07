/**
 * table-data-update-signal — 表格数据写盘 / 合并刷新完成后的轻量显式通知信号。
 *
 * 此模块不依赖 Vue 或宿主窗口；当填表（手动追平每批/全量、手动填表、自动填表）
 * 或数据合并刷新落盘收口后发出通知，已挂载的 V2 页面（如 DashboardPage、FormFillPage）
 * 自动重读运行时与聊天楼层进度状态。
 *
 * 订阅方异常完全隔离，不得反向破坏写盘或刷新主链路。
 */
export interface TableDataUpdatedMeta_ACU {
  reason?: string;
  persisted?: boolean;
}

export type TableDataUpdatedListener_ACU = (meta: TableDataUpdatedMeta_ACU) => void;

const listeners_ACU = new Set<TableDataUpdatedListener_ACU>();

export function notifyTableDataUpdated_ACU(meta: TableDataUpdatedMeta_ACU = {}): void {
  const normalizedMeta: TableDataUpdatedMeta_ACU = {
    ...(typeof meta.reason === 'string' && meta.reason.trim() ? { reason: meta.reason.trim() } : {}),
    persisted: meta.persisted !== false,
  };
  for (const listener of [...listeners_ACU]) {
    try {
      listener(normalizedMeta);
    } catch {
      // 订阅方异常不得反向破坏表格写盘或数据刷新主链路。
    }
  }
}

export function subscribeTableDataUpdated_ACU(listener: TableDataUpdatedListener_ACU): () => void {
  listeners_ACU.add(listener);
  return () => {
    listeners_ACU.delete(listener);
  };
}

/** 仅供单元测试验证订阅清理与无泄漏。 */
export function getTableDataUpdatedSubscriberCountForTests_ACU(): number {
  return listeners_ACU.size;
}
