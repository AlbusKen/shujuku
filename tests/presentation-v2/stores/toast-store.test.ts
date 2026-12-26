/**
 * toast-store - v2 scoped toast queue forwarded to notice-hub.
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function createSettings() {
  return { silentModeEnabled: false } as any;
}

async function freshStore(settings = createSettings()) {
  vi.resetModules();
  vi.doMock("../../../src/service/runtime/state-manager", () => ({
    settings_ACU: settings,
  }));
  const [{ createPinia, setActivePinia }, { useToastStore }] =
    await Promise.all([
      import("pinia"),
      import("../../../src/presentation-v2/stores/toast-store"),
    ]);
  setActivePinia(createPinia());
  return { store: useToastStore(), settings };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("toast-store", () => {
  it("adds toast items and dismisses them automatically", async () => {
    const { store } = await freshStore();

    const id = store.success("已保存", { durationMs: 1000 });

    expect(id).toBeTruthy();
    expect(store.items).toHaveLength(1);
    expect(store.items[0]).toMatchObject({
      kind: "success",
      text: "已保存",
      durationMs: 1000,
      dismissible: true,
    });

    vi.advanceTimersByTime(999);
    expect(store.items).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(store.items).toHaveLength(0);
  });

  it("keeps durationMs zero toasts until manual dismissal", async () => {
    const { store } = await freshStore();

    store.info("不会自动消失", { durationMs: 0 });
    vi.advanceTimersByTime(10000);

    expect(store.items.map((item) => item.text)).toEqual(["不会自动消失"]);
  });

  it("keeps only the newest max stack items", async () => {
    const { store } = await freshStore();

    for (let i = 1; i <= 5; i++) {
      store.info(`消息 ${i}`, { durationMs: 0 });
    }

    expect(store.items.map((item) => item.text)).toEqual([
      "消息 2",
      "消息 3",
      "消息 4",
      "消息 5",
    ]);
  });

  it("supports manual dismiss and clear", async () => {
    const { store } = await freshStore();

    const first = store.info("第一条", { durationMs: 5000 })!;
    store.error("第二条", { durationMs: 0 });

    store.dismiss(first);
    expect(store.items.map((item) => item.text)).toEqual(["第二条"]);

    vi.advanceTimersByTime(5000);
    expect(store.items.map((item) => item.text)).toEqual(["第二条"]);

    store.clear();
    expect(store.items).toHaveLength(0);
  });

  it("updates an existing toast without adding a new item", async () => {
    const { store } = await freshStore();

    const id = store.info("处理中", { durationMs: 0 });
    const updated = store.update(id!, "success", "已完成", { durationMs: 1000 });

    expect(updated).toBe(true);
    expect(store.items).toHaveLength(1);
    expect(store.items[0]).toMatchObject({
      id,
      kind: "success",
      text: "已完成",
      durationMs: 1000,
    });

    vi.advanceTimersByTime(1000);
    expect(store.items).toHaveLength(0);
  });

  it("ignores blank text", async () => {
    const { store } = await freshStore();

    expect(store.success("   ")).toBeNull();
    expect(store.items).toHaveLength(0);
  });

  it("把业务错误码随一次性通知转发给 notice-hub，未提供时不带 code 字段", async () => {
    const { store } = await freshStore();
    const hub = await import("../../../src/shared/notice-hub");
    hub.__resetNoticeHubForTests_ACU();

    store.error("续写状态保存失败", { code: "CONTINUATION_PERSIST_FAILED" });
    store.error("普通失败");

    const [withCode, withoutCode] = hub.getNoticeHubSnapshot_ACU().notices;
    expect(withCode).toMatchObject({ kind: "error", text: "续写状态保存失败", code: "CONTINUATION_PERSIST_FAILED" });
    expect(withoutCode.text).toBe("普通失败");
    expect("code" in withoutCode).toBe(false);
  });

  it("update 结束常驻任务时透传 code 与 actions 到 notice-hub", async () => {
    const { store } = await freshStore();
    const hub = await import("../../../src/shared/notice-hub");
    hub.__resetNoticeHubForTests_ACU();

    const onClick = vi.fn();
    const id = store.info("正在填表", { durationMs: 0, feature: "手动填表" });
    expect(id).toBeTruthy();

    store.update(id!, "error", "填表失败", {
      durationMs: 4000,
      code: "MANUAL_UPDATE_FAILED",
      action: { label: "查看日志", onClick },
    });

    const snapshot = hub.getNoticeHubSnapshot_ACU();
    expect(snapshot.tasks).toHaveLength(0);
    expect(snapshot.notices).toHaveLength(1);
    expect(snapshot.notices[0]).toMatchObject({
      kind: "error",
      text: "填表失败",
      code: "MANUAL_UPDATE_FAILED",
    });
    expect(snapshot.notices[0].actions).toHaveLength(1);
    expect(snapshot.notices[0].actions[0].label).toBe("查看日志");
    await hub.runNoticeAction_ACU(snapshot.notices[0].actions[0]);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("静默模式丢弃一次性通知但 error 级通知经 notify_ACU 留痕至运行日志，常驻进度仍登记为任务", async () => {
    const { store } = await freshStore();
    const [hub, logBuffer] = await Promise.all([
      import("../../../src/shared/notice-hub"),
      import("../../../src/shared/log-buffer"),
    ]);
    logBuffer._resetForTesting();
    hub.configureNoticeHub_ACU({ isSilent: () => true });

    expect(store.success("已保存")).toBeNull();
    expect(store.error("操作失败", { code: "SILENT_ERR_CODE" })).toBeNull();
    expect(
      store.warning("需要处理", {
        muteable: false,
        action: { label: "查看", onClick: vi.fn() },
      }),
    ).toBeNull();
    const progressId = store.info("正在处理", { durationMs: 0, feature: "外部导入" });
    expect(progressId).toBeTruthy();

    expect(store.items.map((item) => item.text)).toEqual(["正在处理"]);
    expect(hub.getNoticeHubSnapshot_ACU().notices).toHaveLength(0);
    expect(hub.getNoticeHubSnapshot_ACU().tasks).toEqual([
      expect.objectContaining({ feature: "外部导入", detail: "正在处理", busy: true }),
    ]);

    const errorLogs = logBuffer.getAllLogs().filter((entry) => entry.level === "error");
    expect(errorLogs.some((entry) => entry.message.includes("SILENT_ERR_CODE") && entry.message.includes("操作失败"))).toBe(true);
    logBuffer._resetForTesting();
  });

  it("alwaysShowContent 仅在显式传 true 时透传给 notice-hub，普通提示不带该字段", async () => {
    const { store } = await freshStore();
    const hub = await import("../../../src/shared/notice-hub");
    hub.__resetNoticeHubForTests_ACU();

    store.info("有 1 条旧记录读不出，已留备份。", { muteable: false, durationMs: 6000, alwaysShowContent: true });
    store.info("普通提示");

    const [alwaysShow, ordinary] = hub.getNoticeHubSnapshot_ACU().notices;
    expect(alwaysShow).toMatchObject({
      kind: "info",
      text: "有 1 条旧记录读不出，已留备份。",
      alwaysShowContent: true,
    });
    expect(ordinary.text).toBe("普通提示");
    expect("alwaysShowContent" in ordinary).toBe(false);
  });

  it("静默模式下带 alwaysShowContent: true 的提示仍不弹出也不入队", async () => {
    const { store } = await freshStore();
    const hub = await import("../../../src/shared/notice-hub");
    hub.__resetNoticeHubForTests_ACU();
    hub.configureNoticeHub_ACU({ isSilent: () => true });

    const id = store.info("有 1 条旧记录读不出，已留备份。", {
      muteable: false,
      durationMs: 6000,
      alwaysShowContent: true,
    });

    expect(id).toBeNull();
    expect(store.items).toHaveLength(0);
    expect(hub.getNoticeHubSnapshot_ACU().notices).toHaveLength(0);
  });
});
