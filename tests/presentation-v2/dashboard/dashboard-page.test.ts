/**
 * DashboardPage 集成 — 基础/高级开关、SQL 存储模式选择、开发者总开关
 *
 * @vitest-environment jsdom
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STORAGE_KEY = "acu_v2_ui_state";

const m = vi.hoisted(() => ({
  parseTableTemplateJson_ACU: vi.fn(),
}));

function createSettings() {
  return {
    apiMode: "custom",
    apiConfig: {
      url: "",
      apiKey: "",
      model: "",
      useMainApi: true,
      max_tokens: 60000,
      temperature: 1,
    },
    tavernProfile: "",
    streamingEnabled: false,
    apiPresets: [
      {
        name: "table-fast",
        apiMode: "custom",
        apiConfig: {
          url: "",
          apiKey: "",
          model: "",
          useMainApi: true,
          max_tokens: 1000,
          temperature: 1,
        },
        tavernProfile: "",
      },
    ],
    defaultApiPresetName: "table-fast",
    apiPresetBindingsByChat: {},
    tableApiPreset: "",
    tableApiPresetOverridesByName: {},
    autoUpdateEnabled: true,
    continuationPageEnabled: true,
    externalImportPageEnabled: true,
    toastMuteEnabled: false,
    promptTemplateSettings: { enabled: true },
    zeroTkOccupyModeDefault: false,
    summaryVectorIndexModeDefault: false,
    vectorMemoryConfig: {
      embeddingEndpoint: "",
      embeddingModel: "",
      rerankEndpoint: "",
      rerankModel: "",
    },
    autoUpdateFrequency: 2,
    skipUpdateFloors: 0,
    updateBatchSize: 2,
    manualSelectedTables: [],
    hasManualSelection: false,
    storageMode: "native",
    contentOptimizationSettings: { apiPreset: "" },
    plotSettings: {
      enabled: false,
      plotTasks: [],
      promptPresets: [],
      plotWorldbookConfig: { worldbookName: "", enabledEntries: [] },
    },
    plotApiPreset: "",
    plotTaskApiPresetOverridesById: {},
  } as any;
}

function createTableData() {
  return {
    sheet_a: {
      name: "角色状态",
      content: [["id"], ["1"]],
      updateConfig: { updateFrequency: -1, skipFloors: -1 },
    },
    sheet_b: {
      name: "事件记录",
      content: [["id"], ["1"], ["2"]],
      updateConfig: { updateFrequency: 0, skipFloors: -1 },
    },
  };
}

function createSqlTableData() {
  return {
    sheet_a: {
      name: "角色状态",
      content: [
        ["row_id", "姓名"],
        ["1", "角色A"],
      ],
      sourceData: {
        ddl: "CREATE TABLE character_status (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT -- 姓名\n);",
      },
      updateConfig: { updateFrequency: -1, skipFloors: -1 },
    },
    sheet_b: {
      name: "事件记录",
      content: [
        ["row_id", "事件"],
        ["1", "抵达城门"],
      ],
      sourceData: {
        ddl: "CREATE TABLE event_log (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  event_text TEXT -- 事件\n);",
      },
      updateConfig: { updateFrequency: 0, skipFloors: -1 },
    },
  };
}

let lastMountedApp: { __resetAcuV2MountForTests: () => void } | null = null;

async function mountDashboardPage(
  settings = createSettings(),
  tableData = createTableData(),
  options: {
    chatFileIdentifier?: string;
    developerOptionsEnabled?: boolean;
    warnLogEnabled?: boolean;
    failStorageSwitch?: boolean;
    vectorPipelineEnabled?: boolean;
    historyState?: Record<string, unknown>;
    templateData?: Record<string, unknown> | null;
  } = {},
) {
  vi.resetModules();
  const takeover = await import("../../../src/shared/takeover-control");
  takeover.setTakeoverRuntimeEnabled_ACU(true);
  const setTakeover = vi.fn((enabled: boolean) => takeover.setTakeoverRuntimeEnabled_ACU(enabled));
  vi.doMock("../../../src/service/settings/takeover-control-service", () => ({ setTakeoverEnabled_ACU: setTakeover }));
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  m.parseTableTemplateJson_ACU.mockReset();
  m.parseTableTemplateJson_ACU.mockImplementation(() => {
    // 默认注入可被 Dashboard 展示的确定性模板 fixture（含 seed row）
    return {
      sheet_purge: {
        name: "PurgeFallbackTable",
        content: [
          ["row_id", "值"],
          ["seed_row_1", "不应被视为聊天数据"],
        ],
        updateConfig: { updateFrequency: 7, skipFloors: 2 },
      },
    };
  });
  vi.doMock("../../../src/shared/utils", async () => {
    const actual = await vi.importActual<typeof import("../../../src/shared/utils")>("src/shared/utils");
    return {
      ...actual,
      parseTableTemplateJson_ACU: m.parseTableTemplateJson_ACU,
    };
  });

  const saveSettings = vi.fn(() => ({ saved: true, storageType: "memory" }));
  const enableFlightMode = vi.fn(async () => ({ ok: true, visibleChronicleRowCount: 2 }));
  const disableFlightMode = vi.fn(async () => ({ ok: true }));

  vi.doMock("../../../src/service/runtime/state-manager", () => ({
    settings_ACU: settings,
    currentChatFileIdentifier_ACU:
      options.chatFileIdentifier ?? "chat-dashboard",
    currentJsonTableData_ACU: tableData,
    coreApisAreReady_ACU: true,
    getCurrentIsolationKey_ACU: () => "",
  }));
  vi.doMock("../../../src/service/settings/settings-service", () => ({
    saveSettings_ACU: saveSettings,
    setGlobalPlotEnabled_ACU: vi.fn((enabled: boolean) => {
      settings.plotSettings.enabled = enabled;
    }),
    setZeroTkOccupyMode_ACU: vi.fn((enabled: boolean) => {
      settings.zeroTkOccupyModeDefault = enabled;
    }),
    setSummaryVectorIndexMode_ACU: vi.fn((enabled: boolean) => {
      settings.summaryVectorIndexModeDefault = enabled;
    }),
  }));
  vi.doMock("../../../src/service/chat/chat-service", () => ({
    getChatArray_ACU: () => [
      { is_user: true, mes: "u1" },
      { is_user: false, mes: "a1" },
      { is_user: true, mes: "u2" },
      { is_user: false, mes: "a2" },
      { is_user: false, mes: "a3" },
    ],
  }));
  vi.doMock("../../../src/service/template/chat-scope", () => ({
    getSortedSheetKeys_ACU: (data: any) =>
      Object.keys(data).filter((k) => k.startsWith("sheet_")),
    getCurrentChatPlotScopeState_ACU: () => null,
    setCurrentChatPlotScopeState_ACU: vi.fn(),
  }));
  vi.doMock("../../../src/service/template/template-preset-service", () => ({
    getActiveTemplatePresetMeta_ACU: () => ({
      displayName: "默认预设",
      scopeLabel: "全局",
    }),
  }));
  vi.doMock("../../../src/service/table/table-history", () => ({
    resolveTableHistoryStateFromChat_ACU: (_chat: any[], opts: any) => ({
      latestAiMessageIndex: 4,
      latestDataMessageIndex: 3,
      lastTrackedUpdateMessageIndex: opts.sheetKey === "sheet_a" ? 1 : -1,
      latestDataAiFloor: 2,
      lastTrackedUpdateAiFloor: opts.sheetKey === "sheet_a" ? 1 : 0,
      hasAnyData: opts.sheetKey === "sheet_a",
      hasTrackedUpdate: opts.sheetKey === "sheet_a",
      ...(options.historyState || {}),
    }),
  }));
  vi.doMock("../../../src/service/table/storage-mode", () => ({
    getCurrentStorageMode: () => settings.storageMode,
    isSqliteMode: () => settings.storageMode === "sqlite",
  }));
  vi.doMock("../../../src/service/table/table-storage-strategy", () => ({
    getCurrentProviderMode: () => 'native',
    pendingRuntimeReloadError_ACU: vi.fn(),
    switchStorageMode: vi.fn(async (mode: string) => {
      if (options.failStorageSwitch) throw new Error("switch failed");
      settings.storageMode = mode;
      return { switched: true, mode, activeMode: mode };
    }),
  }));
  vi.doMock("../../../src/service/vector/vector-memory-config", () => ({
    getCurrentVectorMemoryConfig_ACU: () => settings.vectorMemoryConfig || {},
    validateSummaryVectorIndexConfig_ACU: (config: any) => {
      const errors: string[] = [];
      if (!String(config?.embeddingEndpoint || "").trim())
        errors.push("缺少 embeddingEndpoint");
      if (!String(config?.embeddingModel || "").trim())
        errors.push("缺少 embeddingModel");
      const hasRerankEndpoint = !!String(config?.rerankEndpoint || "").trim();
      const hasRerankModel = !!String(config?.rerankModel || "").trim();
      if (hasRerankEndpoint !== hasRerankModel)
        errors.push("rerankEndpoint 和 rerankModel 必须同时填写或同时留空");
      return { valid: errors.length === 0, errors };
    },
  }));
  // 向量服务健康项按填表模式推导是否需要就绪；这里直接控制门控结果，其余导出保持真实实现。
  vi.doMock("../../../src/service/fill-mode/fill-mode-gate", async () => {
    const actual = await vi.importActual<typeof import("../../../src/service/fill-mode/fill-mode-gate")>("src/service/fill-mode/fill-mode-gate");
    return {
      ...actual,
      isVectorPipelineEnabledForCurrentChat_ACU: () => options.vectorPipelineEnabled === true,
    };
  });
  vi.doMock("../../../src/service/ai/ai-service", () => ({
    getConnectionManagerProfiles_ACU: () => [],
    fetchAvailableModels_ACU: vi.fn(async () => ({
      success: true,
      models: [],
    })),
  }));
  vi.doMock("../../../src/service/flight-mode/flight-mode-state", () => ({
    getCurrentFlightModeState_ACU: () => ({ enabled: false, hiddenRowIds: [], bigSummarySheetKey: "" }),
  }));
  vi.doMock("../../../src/service/flight-mode/flight-mode-transition", () => ({
    enableFlightMode_ACU: enableFlightMode,
    disableFlightMode_ACU: disableFlightMode,
  }));

  vi.spyOn(window, "confirm").mockReturnValue(false);

  const mount = await import("../../../src/presentation-v2/bootstrap/mount");
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      uiTierV2: { tier: 'high' }, router: { activePageId: "dashboard" },
      devOptions: {
        developerOptionsEnabled: options.developerOptionsEnabled === true,
        warnLogEnabled: options.warnLogEnabled === true,
      },
    }),
  );
  lastMountedApp = mount;
  await mount.openAcuV2App();
  await new Promise((r) => setTimeout(r, 0));
  expect(document.querySelector('.acu-v2-dashboard-page')).not.toBeNull();
  const { useDashboardPage } = await import("../../../src/presentation-v2/composables/useDashboardPage");
  const dashboard = useDashboardPage();
  return { mount, settings, saveSettings, enableFlightMode, disableFlightMode, dashboard, setTakeover };
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  lastMountedApp?.__resetAcuV2MountForTests();
  lastMountedApp = null;
});

describe("DashboardPage", () => {
  it("runtime 为 null 时展示全局模板表名与配置，不把 seed rows 当作已有聊天数据", async () => {
    const { dashboard } = await mountDashboardPage(createSettings(), null);

    expect(dashboard.hasTables.value).toBe(true);
    const rows = dashboard.tableRows.value;
    expect(rows.length).toBe(1);
    expect(rows[0].name).toBe("PurgeFallbackTable");
    // updateConfig 来自模板 fixture（updateFrequency=7, skipFloors=2），
    // 且模板 fixture 内含 seed row，不得被当作已初始化的聊天数据。
    expect(rows[0].frequency).toBe(7);
    expect(rows[0].skip).toBe(2);
    expect(rows[0].hasTrackedUpdate).toBe(false);
    expect(rows[0].hasAnyData).toBe(false);
    expect(rows[0].lastUpdatedLabel).toBe("未初始");
  });

  it("runtime 为 null 时模板回退以 stripSeedRows 读取全局模板", async () => {
    const { dashboard } = await mountDashboardPage(createSettings(), null);
    expect(dashboard.hasTables.value).toBe(true);
    // useDashboardPage 内的 display reader必须通过 parseTableTemplateJson_ACU({ stripSeedRows: true })
    // 读取模板，避免把模板预置行当作聊天数据。
    expect(m.parseTableTemplateJson_ACU).toHaveBeenCalledWith({ stripSeedRows: true });
  });

  it("配置状态面板移除后，仪表盘展示运行概览和开关面板", () => {
    const source = readFileSync(
      "src/presentation-v2/pages/DashboardPage.vue",
      "utf8",
    );
    const copySource = readFileSync(
      "src/presentation-v2/copy/dashboard-copy.ts",
      "utf8",
    );

    expect(source).toContain("dashboardCopy.panels.healthTitle");
    expect(source).toContain("dashboardCopy.panels.togglesTitle");
    expect(copySource).toContain('healthTitle: "运行概览"');
    expect(copySource).toContain('togglesTitle: "开关"');
    expect(source).not.toContain("ConfigStatusPanel");
    expect(source).not.toContain(
      "grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);",
    );
    expect(source).not.toContain("acu-v2-dashboard-page__spacer");
  });

  it("默认渲染运行概览和基础开关；header 不再有 subtitle / 刷新按钮 / API 三件套", async () => {
    const { mount } = await mountDashboardPage();

    const page = document.querySelector(".acu-v2-dashboard-page");
    expect(page).not.toBeNull();
    const text = page!.textContent || "";

    // 配置状态面板已移除，新的运行概览面板保留概览提醒
    expect(text).not.toContain("配置状态");
    expect(text).not.toContain("当前使用 table-fast");
    expect(text).not.toContain("默认预设（全局）");
    expect(text).not.toContain("存储模式原生SQL");
    expect(
      page!.querySelector(".acu-v2-dashboard-page__setup-item"),
    ).toBeNull();
    expect(
      page!.querySelector(".acu-v2-dashboard-page__status-table"),
    ).toBeNull();
    expect(text).not.toContain("下一次");
    expect(text).not.toContain("事件记录");
    expect(text).toContain("运行概览");
    expect(text).toContain("API");
    expect(text).toContain("表格更新");
    expect(text).toContain("SQL 模式");
    expect(text).toContain("交火向量");
    expect(text).toContain("运行日志");

    const vectorHealth = Array.from(
      page!.querySelectorAll<HTMLElement>(
        ".acu-v2-dashboard-page__health-item",
      ),
    ).find((item) => (item.textContent || "").includes("交火向量"));
    expect(vectorHealth).toBeDefined();
    expect(vectorHealth!.textContent || "").toContain("未启用");
    expect(
      vectorHealth!.classList.contains(
        "acu-v2-dashboard-page__health-item--info",
      ),
    ).toBe(true);
    expect(vectorHealth!.querySelector(".acu-badge--neutral")).not.toBeNull();

    // 基础设置默认呈现
    expect(text).toContain("基础设置");
    expect(text).not.toContain("功能开关");
    expect(text).toContain("高级设置");
    expect(text).toContain("自动更新");
    expect(text).toContain("静默模式");
    expect(text).toContain("桌面宠物");
    expect(text).toContain("开启流式输出");
    expect(text).toContain("0TK 占用模式");
    expect(text).not.toContain("零层卡模式");
    expect(page!.querySelector('#acu-zero-layer-send-hint')).toBeNull();

    const visibleToggleKeys = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        "button[data-acu-toggle-key]",
      ),
    ).map((button) => button.dataset.acuToggleKey);
    expect(visibleToggleKeys).toEqual([
      "takeoverEnabled",
      "autoUpdateEnabled",
      "silentModeEnabled",
      "desktopPetEnabled",
      "deskPetJokesEnabled",
      "deskPetShowRealWork",
      "zeroTkOccupyModeDefault",
      "streamingEnabled",
    ]);

    // 默认在基础设置视图下，高级字段不可见
    expect(
      document.querySelector('button[data-acu-toggle-key="plotEnabled"]'),
    ).toBeNull();
    expect(text).not.toContain("启用条件模板功能");
    expect(text).not.toContain("交火模式默认关闭");
    expect(text).not.toContain("启用开发者选项");
    expect(text).not.toContain("启用SQL存储");
    // 旧存储模式 radio 不再由配置状态面板承载
    expect(text).not.toContain("决定表格数据如何持久化");
    expect(
      document.querySelector('div[role="radiogroup"][aria-label="存储模式"]'),
    ).toBeNull();
    expect(text).not.toContain("SQLite");

    // 旧设计已删除：subtitle / 刷新按钮 / API 三件套面板 / 规范填表 toggle
    expect(text).not.toContain("数据库运行态");
    expect(text).not.toContain("当前 API");
    expect(text).not.toContain("规范填表");
    expect(
      document.querySelector(
        'button[data-acu-toggle-key="standardizedTableFillEnabled"]',
      ),
    ).toBeNull();

    mount.__resetAcuV2MountForTests();
  });

  it("未加载聊天时表格更新和 SQL 模式使用白色提示，不显示黄色警告", async () => {
    const settings = createSettings();
    settings.storageMode = "sqlite";
    const { mount } = await mountDashboardPage(settings, createSqlTableData(), {
      chatFileIdentifier: "unknown_chat_init",
    });

    const healthItems = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".acu-v2-dashboard-page__health-item",
      ),
    );
    const tableHealth = healthItems.find((item) =>
      (item.textContent || "").includes("表格更新"),
    );
    const sqlHealth = healthItems.find((item) =>
      (item.textContent || "").includes("SQL 模式"),
    );

    expect(tableHealth).toBeDefined();
    expect(sqlHealth).toBeDefined();
    for (const item of [tableHealth!, sqlHealth!]) {
      expect(item.textContent || "").toContain("未加载聊天");
      expect(
        item.classList.contains("acu-v2-dashboard-page__health-item--info"),
      ).toBe(true);
      expect(
        item.classList.contains("acu-v2-dashboard-page__health-item--warning"),
      ).toBe(false);
      expect(item.querySelector(".acu-badge--neutral")).not.toBeNull();
      expect(item.querySelector("button")).toBeNull();
    }
    expect(tableHealth!.textContent || "").toContain("无法读取表格");
    expect(sqlHealth!.textContent || "").toContain(
      "无法检查当前聊天的表格模板是否适配",
    );

    mount.__resetAcuV2MountForTests();
  });

  it("SQLite 存储开启且表格模板适配时显示模板适配", async () => {
    const settings = createSettings();
    settings.storageMode = "sqlite";
    const { mount } = await mountDashboardPage(settings, createSqlTableData());

    const sqlHealth = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".acu-v2-dashboard-page__health-item",
      ),
    ).find((item) => (item.textContent || "").includes("SQL 模式"));

    expect(sqlHealth).toBeDefined();
    expect(sqlHealth!.textContent || "").toContain("模板适配");
    expect(sqlHealth!.textContent || "").toContain("当前存储模式是 SQLite");
    expect(sqlHealth!.textContent || "").toContain(
      "当前 2 张表都是适配 SQL 的表格模板",
    );
    expect(sqlHealth!.querySelector("button")).toBeNull();

    mount.__resetAcuV2MountForTests();
  });

  it("SQLite 存储开启但表格模板不完整时提示去表格模板补齐", async () => {
    const settings = createSettings();
    settings.storageMode = "sqlite";
    const tableData = createSqlTableData() as any;
    delete tableData.sheet_b.sourceData.ddl;
    const { mount } = await mountDashboardPage(settings, tableData);

    const sqlHealth = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".acu-v2-dashboard-page__health-item",
      ),
    ).find((item) => (item.textContent || "").includes("SQL 模式"));

    expect(sqlHealth).toBeDefined();
    expect(sqlHealth!.textContent || "").toContain("模板未适配");
    expect(sqlHealth!.textContent || "").toContain("当前是 SQLite 模式");
    expect(sqlHealth!.textContent || "").toContain("事件记录");
    expect(sqlHealth!.textContent || "").toContain("SQL 语法不完整");
    expect(sqlHealth!.textContent || "").toContain("查看表格模板");

    const action = Array.from(
      sqlHealth!.querySelectorAll<HTMLButtonElement>("button"),
    ).find((button) => (button.textContent || "").includes("查看表格模板"));
    expect(action).toBeDefined();

    mount.__resetAcuV2MountForTests();
  });

  it("原生 JSON 存储但表格模板包含 SQL 信息时默认显示中性说明", async () => {
    const settings = createSettings();
    const { mount } = await mountDashboardPage(settings, createSqlTableData());

    const sqlHealth = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".acu-v2-dashboard-page__health-item",
      ),
    ).find((item) => (item.textContent || "").includes("SQL 模式"));

    expect(sqlHealth).toBeDefined();
    expect(sqlHealth!.textContent || "").toContain("原生 JSON");
    expect(sqlHealth!.textContent || "").toContain("当前存储模式是原生 JSON");
    expect(sqlHealth!.textContent || "").toContain("不会影响原生 JSON 模式运行");
    expect(sqlHealth!.textContent || "").not.toContain("开发者检查");
    expect(
      sqlHealth!.classList.contains("acu-v2-dashboard-page__health-item--info"),
    ).toBe(true);
    expect(
      sqlHealth!.classList.contains(
        "acu-v2-dashboard-page__health-item--warning",
      ),
    ).toBe(false);

    mount.__resetAcuV2MountForTests();
  });

  it("开发者模式显示原生 JSON 下的 SQL 模板诊断", async () => {
    const settings = createSettings();
    const { mount } = await mountDashboardPage(settings, createSqlTableData(), {
      developerOptionsEnabled: true,
    });

    const sqlHealth = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".acu-v2-dashboard-page__health-item",
      ),
    ).find((item) => (item.textContent || "").includes("SQL 模式"));

    expect(sqlHealth).toBeDefined();
    expect(sqlHealth!.textContent || "").toContain("开发者提示");
    expect(sqlHealth!.textContent || "").toContain("包含 SQL 语法");
    expect(sqlHealth!.textContent || "").toContain("想换 SQLite 模式可以去切换");
    expect(
      sqlHealth!.classList.contains("acu-v2-dashboard-page__health-item--info"),
    ).toBe(true);

    mount.__resetAcuV2MountForTests();
  });

  it("API 未配置时健康面板第一项给出最高优先级提醒并可跳到 API 页", async () => {
    const settings = createSettings();
    settings.apiPresets = [];
    settings.defaultApiPresetName = "";
    settings.apiConfig.useMainApi = false;
    const { mount } = await mountDashboardPage(settings);

    const healthItems = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".acu-v2-dashboard-page__health-item",
      ),
    );
    expect(healthItems.length).toBeGreaterThanOrEqual(4);
    expect(healthItems[0].textContent || "").toContain("API");
    expect(healthItems[0].textContent || "").toContain("未配置");
    expect(healthItems[0].textContent || "").toContain(
      "API 页当前没有可用预设",
    );
    expect(healthItems[0].textContent || "").toContain("缺少端点、模型");

    const action = Array.from(
      healthItems[0].querySelectorAll<HTMLButtonElement>("button"),
    ).find((button) => (button.textContent || "").includes("配置 API"));
    expect(action).toBeDefined();
    action!.click();
    await Promise.resolve();

    const { useRouterStore } =
      await import("../../../src/presentation-v2/stores/router-store");
    expect(useRouterStore().activePageId).toBe("api");

    mount.__resetAcuV2MountForTests();
  });

  it("API 健康追踪 API 页当前预设，而不是填表专用 API", async () => {
    const settings = createSettings();
    settings.apiConfig.useMainApi = false;
    settings.tableApiPreset = "missing-table-only";
    const { mount } = await mountDashboardPage(settings);

    const healthItems = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".acu-v2-dashboard-page__health-item",
      ),
    );
    const apiText = healthItems[0].textContent || "";
    expect(apiText).toContain('API 页当前预设 "table-fast" 已配置');
    expect(apiText).toContain("使用酒馆主 API");
    expect(
      healthItems[0].querySelector(".acu-v2-dashboard-page__health-meta"),
    ).toBeNull();
    expect(apiText).not.toContain("当前填表 API");
    expect(apiText).not.toContain("当前预设：");
    expect(apiText).not.toContain("连接：");
    expect(apiText).not.toContain("填表页指定");
    expect(apiText).not.toContain("missing-table-only");

    mount.__resetAcuV2MountForTests();
  });

  it("运行日志报错会在健康面板解释并统一跳转高级工具", async () => {
    const { mount } = await mountDashboardPage();
    const { pushLog } = await import("../../../src/shared/log-buffer");

    pushLog("error", ["[ACU]", "API请求失败: 500 bad gateway"]);
    await Promise.resolve();

    const page = document.querySelector(
      ".acu-v2-dashboard-page",
    ) as HTMLElement;
    expect(page.textContent || "").toContain("服务商服务器出错或过载（5xx）");
    expect(page.textContent || "").toContain("查看运行日志");

    const logAction = Array.from(
      page.querySelectorAll<HTMLButtonElement>("button"),
    ).find((button) => (button.textContent || "").includes("查看运行日志"));
    expect(logAction).toBeDefined();
    logAction!.click();
    await Promise.resolve();

    const { useRouterStore } =
      await import("../../../src/presentation-v2/stores/router-store");
    expect(useRouterStore().activePageId).toBe("advanced-tools");

    mount.__resetAcuV2MountForTests();
  });

  it("运行日志 Warn 计数默认隐藏，仅开发者模式显示", async () => {
    const normal = await mountDashboardPage();
    let logBuffer = await import("../../../src/shared/log-buffer");

    logBuffer.pushLog("warn", ["[ACU]", "普通警告"]);
    await Promise.resolve();

    let pageText =
      document.querySelector(".acu-v2-dashboard-page")?.textContent || "";
    expect(pageText).toContain("本次前端会话没有记录到 Error 级别日志。");
    expect(pageText).not.toContain("Warn");

    normal.mount.__resetAcuV2MountForTests();

    const developer = await mountDashboardPage(createSettings(), createTableData(), {
      developerOptionsEnabled: true,
      warnLogEnabled: true,
    });
    logBuffer = await import("../../../src/shared/log-buffer");
    logBuffer.pushLog("warn", ["[ACU]", "开发者警告"]);
    await Promise.resolve();

    pageText =
      document.querySelector(".acu-v2-dashboard-page")?.textContent || "";
    expect(pageText).toContain("开发者模式下可见");
    expect(pageText).toContain("条 Warn");

    developer.mount.__resetAcuV2MountForTests();
  });

  it("填表模式使用向量召回但向量模型缺失时显示独立提醒", async () => {
    const { mount } = await mountDashboardPage(createSettings(), createTableData(), { vectorPipelineEnabled: true });

    const text =
      document.querySelector(".acu-v2-dashboard-page")?.textContent || "";
    expect(text).toContain("交火向量");
    expect(text).toContain("配置不完整");
    expect(text).toContain("缺少“Embedding → URL”");
    expect(text).toContain("缺少“Embedding → 模型名”");
    expect(text).not.toContain("embeddingEndpoint");
    expect(text).not.toContain("embeddingModel");
    expect(text).not.toContain(`服务${"地址"}`);
    expect(text).not.toContain(`模型${"名称"}`);
    expect(text).toContain("前往填表模式");

    mount.__resetAcuV2MountForTests();
  });

  it("仪表盘不再提供飞行模式开关", async () => {
    const { mount } = await mountDashboardPage();
    expect(document.querySelector('button[data-acu-toggle-key="flightMode"]')).toBeNull();
    expect(document.querySelector(".acu-v2-dashboard-page")?.textContent || "").not.toContain("飞行模式");

    mount.__resetAcuV2MountForTests();
  });

  it("接管总开关可关闭再开启且不修改原有功能配置", async () => {
    const { mount, settings, setTakeover } = await mountDashboardPage();
    const original = JSON.stringify(settings);
    const toggle = document.querySelector('button[data-acu-toggle-key="takeoverEnabled"]') as HTMLButtonElement;
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    toggle.click(); await new Promise(r => setTimeout(r, 0));
    expect(setTakeover).toHaveBeenLastCalledWith(false);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(JSON.stringify(settings)).toBe(original);
    toggle.click(); await new Promise(r => setTimeout(r, 0));
    expect(setTakeover).toHaveBeenLastCalledWith(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(JSON.stringify(settings)).toBe(original);
    mount.__resetAcuV2MountForTests();
  });

  it("修改自动填表开关会保存 settings", async () => {
    const { mount, settings, saveSettings } = await mountDashboardPage();

    const toggle = document.querySelector(
      'button[data-acu-toggle-key="autoUpdateEnabled"]',
    ) as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    toggle.click();
    await new Promise((r) => setTimeout(r, 0));

    expect(settings.autoUpdateEnabled).toBe(false);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(saveSettings).toHaveBeenCalled();

    mount.__resetAcuV2MountForTests();
  });

  it("切换到高级设置后显示高级开关、存储模式选择与开发者总开关", async () => {
    const { mount, settings, saveSettings } = await mountDashboardPage();

    // 找到 segmented control 的"高级设置"按钮
    const segmentedButtons = Array.from(
      document.querySelectorAll('button[role="radio"]'),
    ) as HTMLButtonElement[];
    const advancedBtn = segmentedButtons.find(
      (b) => (b.textContent || "").trim() === "高级设置",
    );
    expect(advancedBtn).toBeDefined();
    advancedBtn!.click();
    await new Promise((r) => setTimeout(r, 0));

    const text =
      document.querySelector(".acu-v2-dashboard-page")?.textContent || "";
    expect(document.querySelector('button[data-acu-toggle-key="plotEnabled"]')).toBeNull();
    expect(text).toContain("智能续写");
    expect(text).toContain("格林推演");
    expect(text).toContain("外部导入");
    expect(document.querySelector('button[data-acu-toggle-key="summaryVectorIndexModeEnabled"]')).toBeNull();
    expect(text).toContain("存储模式");
    expect(text).toContain("原生 JSON");
    expect(text).toContain("SQLite");
    expect(text).toContain("兼容性最佳");
    expect(text).toContain("启用开发者选项");
    expect(text).not.toContain("启用SQL存储");
    expect(text).not.toContain("启用条件模板功能");
    expect(text).not.toContain("0TK 占用模式");
    expect(text).toContain("选择表格数据的存储模式");

    const visibleToggleKeys = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        "button[data-acu-toggle-key]",
      ),
    ).map((button) => button.dataset.acuToggleKey);
    expect(visibleToggleKeys).toEqual([
      "continuationPageEnabled",
      "worldSimulationPageEnabled",
      "externalImportPageEnabled",
      "contentReplaceEnabled",
      "developerOptionsEnabled",
    ]);

    const storageGroup = document.querySelector(
      'div[role="radiogroup"][aria-label="存储模式"]',
    );
    expect(storageGroup).not.toBeNull();
    expect(storageGroup!.closest(".acu-dashboard-storage-mode")).not.toBeNull();
    expect(
      storageGroup!.classList.contains("acu-dashboard-storage-mode__switch"),
    ).toBe(true);
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".acu-dashboard-storage-mode__card",
      ),
    );
    expect(cards).toHaveLength(2);
    expect(
      cards[0].classList.contains("acu-dashboard-storage-mode__card--active"),
    ).toBe(true);
    expect(
      cards[1].classList.contains("acu-dashboard-storage-mode__card--active"),
    ).toBe(false);
    expect(text.indexOf("启用开发者选项")).toBeLessThan(
      text.indexOf("存储模式原生SQL"),
    );

    mount.__resetAcuV2MountForTests();
  });

  it("修改流式输出开关会保存 settings", async () => {
    const { mount, settings, saveSettings } = await mountDashboardPage();

    const toggle = document.querySelector(
      'button[data-acu-toggle-key="streamingEnabled"]',
    ) as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    toggle.click();
    await new Promise((r) => setTimeout(r, 0));

    expect(settings.streamingEnabled).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(saveSettings).toHaveBeenCalled();

    mount.__resetAcuV2MountForTests();
  });

  it("高级设置里的存储模式选择会切换到 SQLite", async () => {
    const { mount, settings, saveSettings } = await mountDashboardPage();

    const segmentedButtons = Array.from(
      document.querySelectorAll('button[role="radio"]'),
    ) as HTMLButtonElement[];
    const advancedBtn = segmentedButtons.find(
      (b) => (b.textContent || "").trim() === "高级设置",
    );
    advancedBtn!.click();
    await new Promise((r) => setTimeout(r, 0));

    const page = document.querySelector(
      ".acu-v2-dashboard-page",
    ) as HTMLElement;
    const storageButtons = Array.from(
      page.querySelectorAll<HTMLButtonElement>(
        'div[role="radiogroup"][aria-label="存储模式"] button[role="radio"]',
      ),
    );
    expect(
      storageButtons.map((button) => (button.textContent || "").trim()),
    ).toEqual(["原生", "SQL"]);
    expect(
      storageButtons.map((button) => button.getAttribute("aria-checked")),
    ).toEqual(["true", "false"]);

    storageButtons[1].click();
    await new Promise((r) => setTimeout(r, 0));

    expect(settings.storageMode).toBe("sqlite");
    expect(
      storageButtons.map((button) => button.getAttribute("aria-checked")),
    ).toEqual(["false", "true"]);
    const cards = Array.from(
      page.querySelectorAll<HTMLElement>(".acu-dashboard-storage-mode__card"),
    );
    expect(
      cards.map((card) =>
        card.classList.contains("acu-dashboard-storage-mode__card--active"),
      ),
    ).toEqual([false, true]);
    expect(saveSettings).toHaveBeenCalled();
    expect(page.textContent || "").not.toContain("已切换到 SQLite 模式。");
    expect(document.body.textContent || "").toContain("已切换到 SQLite 模式。");

    mount.__resetAcuV2MountForTests();
  });

  it("真实工作内容默认关闭，桌宠与普通气泡均即时刷新通知和进度，错误始终显示真实内容", async () => {
    const settings = createSettings();
    settings.deskPetJokesEnabled = false;
    const { mount, saveSettings } = await mountDashboardPage(settings);
    const hub = await import('../../../src/shared/notice-hub');
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));
    const toggle = () => document.querySelector<HTMLButtonElement>('[data-acu-toggle-key="deskPetShowRealWork"]')!;
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    hub.notify_ACU('info', '正在核对第三批纪要', { title: '纪要召回' });
    await tick();
    const body = () => document.querySelector('.acu-notice-bubble__text')?.textContent || '';
    expect(body()).toMatch(/^正在.+…$/);
    expect(body()).not.toBe('正在核对第三批纪要');
    toggle().click();
    await tick();
    expect(settings.deskPetShowRealWork).toBe(true);
    expect(saveSettings).toHaveBeenCalled();
    expect(body()).toBe('正在核对第三批纪要');
    expect(document.querySelector('.acu-notice-bubble__heading')?.textContent).toBe('纪要召回');
    expect(document.querySelector('.acu-notice-bubble__detail')).toBeNull();
    document.querySelector<HTMLButtonElement>('[data-acu-toggle-key="desktopPetEnabled"]')!.click();
    await tick();
    expect(settings.desktopPetEnabled).toBe(false);
    expect(toggle()).not.toBeNull();
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('[data-acu-toggle-key="deskPetJokesEnabled"]')).toBeNull();
    expect(body()).toBe('正在核对第三批纪要');
    expect(document.querySelector('.acu-notice-bubble__heading')?.textContent).toBe('纪要召回');
    toggle().click();
    await tick();
    expect(settings.deskPetShowRealWork).toBe(false);
    expect(body()).toMatch(/^正在.+…$/);
    toggle().click();
    await tick();
    expect(body()).toBe('正在核对第三批纪要');
    document.querySelector<HTMLButtonElement>('[data-acu-toggle-key="desktopPetEnabled"]')!.click();
    await tick();
    toggle().click();
    await tick();
    expect(body()).toMatch(/^正在.+…$/);

    const errorText = '纪要读取失败：连接中断';
    hub.notify_ACU('error', errorText, { title: '纪要召回失败' });
    document.querySelector<HTMLButtonElement>('.acu-notice-bubble__close')!.click();
    await tick();
    expect(body()).toBe(errorText);
    expect(document.querySelector('.acu-notice-bubble__heading')?.textContent).toBe('纪要召回失败');
    expect(document.querySelector('.acu-notice-bubble')?.getAttribute('role')).toBe('alert');
    expect(document.querySelector('.acu-notice-bubble__detail')).toBeNull();
    expect(document.querySelector('.acu-notice-bubble__body')?.classList.contains('is-expandable')).toBe(false);
    const errorHint = document.querySelector<HTMLDetailsElement>('.acu-notice-bubble__hint');
    expect(errorHint?.dataset.hintId).toBe('network-reset');
    expect(errorHint?.open).toBe(false);
    expect(errorHint?.querySelector('.acu-notice-bubble__hint-code')?.textContent).toBe('NETWORK_RESET');
    expect(errorHint?.querySelectorAll('.acu-notice-bubble__hint-steps li').length).toBeGreaterThan(0);
    toggle().click();
    await tick();
    expect(body()).toBe(errorText);
    toggle().click();
    await tick();
    expect(settings.deskPetShowRealWork).toBe(false);
    expect(body()).toBe(errorText);
    expect(document.querySelector('.acu-notice-bubble__detail')).toBeNull();
    document.querySelector<HTMLButtonElement>('[data-acu-toggle-key="desktopPetEnabled"]')!.click();
    await tick();
    expect(toggle()).not.toBeNull();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(body()).toBe(errorText);
    expect(document.querySelector('.acu-notice-bubble__heading')?.textContent).toBe('纪要召回失败');
    document.querySelector<HTMLButtonElement>('[data-acu-toggle-key="desktopPetEnabled"]')!.click();
    await tick();

    hub.notify_ACU('error', '续写状态保存失败', { code: 'CONTINUATION_PERSIST_FAILED' });
    document.querySelector<HTMLButtonElement>('.acu-notice-bubble__close')!.click();
    await tick();
    expect(body()).toBe('续写状态保存失败');
    // 命中同模块处理建议时，去重冗余的 CONTINUATION 规则码，仅展示业务错误码。
    expect(document.querySelector('.acu-notice-bubble__hint-code')?.textContent).toBe('CONTINUATION_PERSIST_FAILED');
    expect(document.querySelector('.acu-notice-bubble__code')).toBeNull();

    hub.notify_ACU('error', '未知故障', { code: 'CONTINUATION_TASK_NOT_FOUND' });
    document.querySelector<HTMLButtonElement>('.acu-notice-bubble__close')!.click();
    await tick();
    expect(body()).toBe('未知故障');
    // 业务错误码通过模块前缀兜底命中 continuation 处理建议，并去重冗余规则码。
    const contFallbackHint = document.querySelector<HTMLDetailsElement>('.acu-notice-bubble__hint');
    expect(contFallbackHint?.dataset.hintId).toBe('continuation');
    expect(contFallbackHint?.querySelector('.acu-notice-bubble__hint-code')?.textContent).toBe('CONTINUATION_TASK_NOT_FOUND');
    expect(document.querySelector('.acu-notice-bubble__code')).toBeNull();

    hub.notify_ACU('error', '未知故障');
    document.querySelector<HTMLButtonElement>('.acu-notice-bubble__close')!.click();
    await tick();
    expect(body()).toBe('未知故障');
    // 无业务错误码的普通未知报错命中 generic 轻量运行日志引导卡片。
    const genericHint = document.querySelector<HTMLDetailsElement>('.acu-notice-bubble__hint');
    expect(genericHint?.dataset.hintId).toBe('generic');
    expect(genericHint?.textContent).toContain('运行日志');
    expect(document.querySelector('.acu-notice-bubble__code')).toBeNull();

    const task = hub.beginNoticeTask_ACU('剧情推进', { detail: '分析记忆目录', busy: true });
    document.querySelector<HTMLButtonElement>('.acu-notice-bubble__close')!.click();
    await tick();
    toggle().click();
    await tick();
    expect(document.querySelector('.acu-notice-bubble__heading')?.textContent).toBe('剧情推进');
    expect(body()).toBe('分析记忆目录');
    task.update('整理最终提示词');
    await tick();
    expect(body()).toBe('整理最终提示词');

    document.querySelector<HTMLButtonElement>('[data-acu-toggle-key="desktopPetEnabled"]')!.click();
    await tick();
    expect(toggle()).not.toBeNull();
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(body()).toBe('整理最终提示词');
    const savesBeforeRealWorkToggle = saveSettings.mock.calls.length;
    toggle().click();
    await tick();
    expect(settings.deskPetShowRealWork).toBe(false);
    expect(saveSettings).toHaveBeenCalledTimes(savesBeforeRealWorkToggle + 1);
    expect(body()).toMatch(/^正在.+…$/);
    toggle().click();
    await tick();
    expect(settings.deskPetShowRealWork).toBe(true);
    expect(saveSettings).toHaveBeenCalledTimes(savesBeforeRealWorkToggle + 2);
    expect(document.querySelector('.acu-notice-bubble__heading')?.textContent).toBe('剧情推进');
    task.update('普通气泡持续显示工作进度');
    await tick();
    expect(body()).toBe('普通气泡持续显示工作进度');
    document.querySelector<HTMLButtonElement>('[data-acu-toggle-key="desktopPetEnabled"]')!.click();
    await tick();
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(body()).toBe('普通气泡持续显示工作进度');
    task.end();
    mount.__resetAcuV2MountForTests();
  });

  it("关闭 v2 后通知气泡仍在面板外可见", async () => {
    const { mount } = await mountDashboardPage();

    const segmentedButtons = Array.from(
      document.querySelectorAll('button[role="radio"]'),
    ) as HTMLButtonElement[];
    segmentedButtons.find((b) => (b.textContent || "").trim() === "高级设置")!.click();
    await new Promise((r) => setTimeout(r, 0));

    const storageButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        'div[role="radiogroup"][aria-label="存储模式"] button[role="radio"]',
      ),
    );
    storageButtons[1].click();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector(".acu-notice-bubble")?.textContent || "").toContain("已切换到 SQLite 模式。");

    document.querySelector<HTMLButtonElement>(".acu-v2-app__close")!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector(".acu-notice-bubble")?.textContent || "").toContain("已切换到 SQLite 模式。");

    mount.__resetAcuV2MountForTests();
  });

  it("存储模式切换失败时写日志并显示短 toast", async () => {
    const { mount } = await mountDashboardPage(createSettings(), createTableData(), {
      failStorageSwitch: true,
    });

    const segmentedButtons = Array.from(
      document.querySelectorAll('button[role="radio"]'),
    ) as HTMLButtonElement[];
    segmentedButtons.find((b) => (b.textContent || "").trim() === "高级设置")!.click();
    await new Promise((r) => setTimeout(r, 0));

    const storageButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        'div[role="radiogroup"][aria-label="存储模式"] button[role="radio"]',
      ),
    );
    storageButtons[1].click();
    await new Promise((r) => setTimeout(r, 0));

    expect(document.body.textContent || "").toContain("存储模式切换失败：switch failed");
    const { getAllLogs } = await import("../../../src/shared/log-buffer");
    expect(getAllLogs().some((entry) => entry.message.includes("switch failed"))).toBe(true);

    mount.__resetAcuV2MountForTests();
  });

  it("高级设置承载功能页开关，格林推演默认关闭并随切换控制一级页可见性", async () => {
    const { mount, settings, saveSettings } = await mountDashboardPage();

    const segmentedButtons = Array.from(
      document.querySelectorAll('button[role="radio"]'),
    ) as HTMLButtonElement[];
    const advancedBtn = segmentedButtons.find(
      (b) => (b.textContent || "").trim() === "高级设置",
    );
    expect(advancedBtn).toBeDefined();
    advancedBtn!.click();
    await new Promise((r) => setTimeout(r, 0));

    let text =
      document.querySelector(".acu-v2-dashboard-page")?.textContent || "";
    expect(text).not.toContain("剧情推进");
    expect(text).toContain("智能续写");
    expect(text).toContain("格林推演");
    expect(text).toContain("外部导入");
    expect(text).toContain("正文替换");

    expect(
      document.querySelector(".acu-v2-sidebar")?.textContent || "",
    ).toContain("剧情推进");
    expect(
      document.querySelector(".acu-v2-sidebar")?.textContent || "",
    ).toContain("智能续写");
    expect(
      document.querySelector(".acu-v2-sidebar")?.textContent || "",
    ).not.toContain("格林推演");
    expect(
      document.querySelector(".acu-v2-sidebar")?.textContent || "",
    ).toContain("外部导入");
    expect(
      document.querySelector(".acu-v2-sidebar")?.textContent || "",
    ).not.toContain("交火模式");

    const continuationToggle = document.querySelector(
      'button[data-acu-toggle-key="continuationPageEnabled"]',
    ) as HTMLButtonElement;
    const worldSimulationToggle = document.querySelector(
      'button[data-acu-toggle-key="worldSimulationPageEnabled"]',
    ) as HTMLButtonElement;
    const importToggle = document.querySelector(
      'button[data-acu-toggle-key="externalImportPageEnabled"]',
    ) as HTMLButtonElement;
    expect(document.querySelector('button[data-acu-toggle-key="plotEnabled"]')).toBeNull();
    expect(continuationToggle).not.toBeNull();
    expect(worldSimulationToggle).not.toBeNull();
    expect(importToggle).not.toBeNull();
    expect(worldSimulationToggle.getAttribute("aria-checked")).toBe("false");

    continuationToggle.click();
    worldSimulationToggle.click();
    importToggle.click();
    await Promise.resolve();

    expect(settings.continuationPageEnabled).toBe(false);
    expect(settings.worldSimulationPageEnabled).toBe(true);
    expect(settings.externalImportPageEnabled).toBe(false);
    text = document.querySelector(".acu-v2-sidebar")?.textContent || "";
    expect(text).not.toContain("智能续写");
    expect(text).toContain("格林推演");
    expect(text).not.toContain("外部导入");
    expect(worldSimulationToggle.getAttribute("aria-checked")).toBe("true");
    expect(saveSettings).toHaveBeenCalled();

    const savesBeforeDisablingWorldSimulation = saveSettings.mock.calls.length;
    worldSimulationToggle.click();
    await Promise.resolve();
    expect(settings.worldSimulationPageEnabled).toBe(false);
    expect(saveSettings).toHaveBeenCalledTimes(savesBeforeDisablingWorldSimulation + 1);
    expect(worldSimulationToggle.getAttribute("aria-checked")).toBe("false");
    text = document.querySelector(".acu-v2-sidebar")?.textContent || "";
    expect(text).toContain("功能");
    expect(text).toContain("剧情推进");
    expect(text).not.toContain("格林推演");

    mount.__resetAcuV2MountForTests();
  });

  it("正文替换开关常驻显示在外部导入下方，开启后才显示页面并启用功能", async () => {
    const settings = createSettings();
    settings.contentOptimizationSettings.enabled = false;
    const { mount } = await mountDashboardPage(settings);

    const segmentedButtons = Array.from(
      document.querySelectorAll('button[role="radio"]'),
    ) as HTMLButtonElement[];
    const advancedBtn = segmentedButtons.find(
      (b) => (b.textContent || "").trim() === "高级设置",
    );
    advancedBtn!.click();
    await new Promise((r) => setTimeout(r, 0));

    const text =
      document.querySelector(".acu-v2-dashboard-page")?.textContent || "";
    expect(text).not.toContain("功能开关");
    expect(text).toContain("正文替换");
    expect(
      document.querySelector(".acu-v2-sidebar")?.textContent || "",
    ).not.toContain("正文替换");
    expect(settings.contentOptimizationSettings.enabled).toBe(false);

    const visibleToggleKeys = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        "button[data-acu-toggle-key]",
      ),
    ).map((button) => button.dataset.acuToggleKey);
    expect(visibleToggleKeys).toEqual([
      "continuationPageEnabled",
      "worldSimulationPageEnabled",
      "externalImportPageEnabled",
      "contentReplaceEnabled",
      "developerOptionsEnabled",
    ]);

    const toggle = document.querySelector(
      'button[data-acu-toggle-key="contentReplaceEnabled"]',
    ) as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    toggle.click();
    await new Promise((r) => setTimeout(r, 0));

    expect(settings.contentOptimizationSettings.enabled).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(
      document.querySelector(".acu-v2-sidebar")?.textContent || "",
    ).toContain("正文替换");

    mount.__resetAcuV2MountForTests();
  });

  it("条件模板功能不再显示开关，并在刷新时保持开启", async () => {
    const settings = createSettings();
    settings.promptTemplateSettings.enabled = false;
    const { mount, saveSettings } = await mountDashboardPage(settings);

    const text =
      document.querySelector(".acu-v2-dashboard-page")?.textContent || "";
    expect(text).not.toContain("启用条件模板功能");
    expect(
      document.querySelector(
        'button[data-acu-toggle-key="promptTemplateEnabled"]',
      ),
    ).toBeNull();
    expect(settings.promptTemplateSettings.enabled).toBe(true);
    expect(saveSettings).toHaveBeenCalled();

    mount.__resetAcuV2MountForTests();
  });

  it("开发者总开关会写入 dev-options 持久化", async () => {
    const { mount } = await mountDashboardPage();

    const segmentedButtons = Array.from(
      document.querySelectorAll('button[role="radio"]'),
    ) as HTMLButtonElement[];
    const advancedBtn = segmentedButtons.find(
      (b) => (b.textContent || "").trim() === "高级设置",
    );
    advancedBtn!.click();
    await new Promise((r) => setTimeout(r, 0));

    const devToggle = document.querySelector(
      'button[data-acu-toggle-key="developerOptionsEnabled"]',
    ) as HTMLButtonElement;
    expect(devToggle).not.toBeNull();
    devToggle.click();
    await Promise.resolve();

    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    expect(persisted?.devOptions?.developerOptionsEnabled).toBe(true);

    mount.__resetAcuV2MountForTests();
  });
});

describe('零层面板入口反馈', () => {
  let disposePanel: (() => void) | undefined;
  afterEach(() => {
    disposePanel?.();
    disposePanel = undefined;
    vi.doUnmock('../../../src/presentation-v2/composables/useZeroLayerStatus');
    vi.doUnmock('../../../src/presentation-v2/stores/api-preset-store');
  });

  async function mountPanel() {
    vi.resetModules();
    const { createApp, ref, nextTick } = await import('vue');
    const view = ref({ status: 'disabled', intent: false, label: '已关闭',
      detail: '当前聊天尚未启用。', revision: null, headTurnId: null });
    const controls = ref({ apiPresetName: '', branchId: '', branches: [], heads: [],
      canSend: false, canExit: false, pendingTurn: null });
    const working = ref(false);
    const actionError = ref('');
    const submit = vi.fn(async () => false);
    const setEnabled = vi.fn(async (enabled: boolean) => {
      view.value = { ...view.value, status: enabled ? 'unverified' : 'disabled',
        intent: enabled, label: enabled ? '已开启' : '已关闭' };
      controls.value = { ...controls.value, canSend: enabled };
      return true;
    });
    const status = { view, controls, working, actionError, submit, setEnabled,
      worldInfoScanRounds: ref(2), setWorldInfoScanRounds: vi.fn(),
      history: ref([]), historyHasMore: ref(false), historyLoading: ref(false), historyError: ref(''),
      refresh: vi.fn(), recover: vi.fn(), stop: vi.fn(), exit: vi.fn(), abandon: vi.fn(),
      selectBranch: vi.fn(), forkBranch: vi.fn(), loadHistory: vi.fn() };
    vi.doMock('../../../src/presentation-v2/composables/useZeroLayerStatus', () => ({ useZeroLayerStatus: () => status }));
    vi.doMock('../../../src/presentation-v2/stores/api-preset-store', () => ({ useApiPresetStore: () => ({
      presets: [{ name: 'database-direct', apiMode: 'custom',
        apiConfig: { useMainApi: false, sendViaTavern: false, url: 'https://api.invalid', model: 'test' } }],
      refreshFromSettings: vi.fn(),
    }) }));
    const { default: Panel } = await import('../../../src/presentation-v2/components/DashboardZeroLayerStatus.vue');
    const root = document.createElement('div');
    document.body.appendChild(root);
    const app = createApp(Panel);
    app.mount(root);
    disposePanel = () => { app.unmount(); root.remove(); };
    await nextTick();
    return { root, status, nextTick };
  }

  it('关闭时无需选择预设即可直接启用，启用后可发送，失败保留草稿', async () => {
    const { root, status, nextTick } = await mountPanel();
    const toggle = Array.from(root.querySelectorAll<HTMLButtonElement>('button[role="switch"]'))
      .find(button => button.textContent?.includes('当前聊天启用零层'))!;
    const send = Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent === '发送逻辑回合')!;
    const input = root.querySelector<HTMLInputElement>('.acu-input-shell--text input')!;
    input.value = '开始';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(toggle.disabled).toBe(false);
    expect(send.disabled).toBe(true);
    expect(root.querySelector('#acu-zero-layer-send-hint')?.textContent).toContain('尚未启用');
    send.click();
    expect(status.submit).not.toHaveBeenCalled();

    toggle.click();
    await nextTick();
    expect(status.setEnabled).toHaveBeenCalledWith(true);
    expect(send.disabled).toBe(false);
    send.click();
    await status.submit.mock.results[0].value;
    await nextTick();
    expect(status.submit).toHaveBeenCalledWith('开始');
    expect(input.value).toBe('开始');
    status.submit.mockResolvedValueOnce(true);
    send.click();
    expect(status.submit).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(input.value).toBe(''));
    await nextTick();
    expect(send.disabled).toBe(true);
    expect(send.title).toBe('请输入本轮行动。');
  });

  it('读取失败时保留未知状态，操作期间禁止重复发送并展示具体错误', async () => {
    const { root, status, nextTick } = await mountPanel();
    status.view.value = { ...status.view.value, status: 'storage-read-failed',
      intent: null as any, detail: '存档读取失败，请只读刷新。' };
    status.actionError.value = '正文 API 连接失败';
    await nextTick();
    const toggle = root.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    const send = Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent === '发送逻辑回合')!;
    expect(toggle.disabled).toBe(true);
    expect(send.title).toBe('存档读取失败，请只读刷新。');
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('正文 API 连接失败');
    status.working.value = true;
    await nextTick();
    expect(send.disabled).toBe(true);
    expect(send.title).toContain('零层操作进行中');
  });
});

describe('DashboardPage 填表/追平落盘自动刷新', () => {
  it('停留在仪表盘不切页时，收到表格写盘完成信号后自动刷新表格更新健康卡并在卸载时退订', async () => {
    const historyState: Record<string, unknown> = {
      lastTrackedUpdateMessageIndex: 1,
      lastTrackedUpdateAiFloor: 1,
      hasAnyData: true,
      hasTrackedUpdate: true,
    };
    const { mount } = await mountDashboardPage(createSettings(), createTableData(), {
      historyState,
    });
    const [{ nextTick }, signal] = await Promise.all([
      import('vue'),
      import('../../../src/shared/table-data-update-signal'),
    ]);

    const readTableHealthCard = () =>
      Array.from(document.querySelectorAll<HTMLElement>('.acu-v2-dashboard-page__health-item'))
        .find((el) => el.textContent?.includes('表格更新'));

    // 初始：共 3 条 AI 回复、上次更新第 1 层、频率 2 -> 积压待更新
    // useDashboardPage + App.vue 挂载的 DeskPetLayer(useDeskPetQuickActions) 各订阅一次
    expect(signal.getTableDataUpdatedSubscriberCountForTests_ACU()).toBe(2);
    const beforeCard = readTableHealthCard();
    expect(beforeCard).toBeDefined();
    expect(beforeCard!.textContent).toContain('待更新');
    expect(beforeCard!.textContent).toContain('1 张表已到触发点但最后更新楼层没有前进');

    // 模拟后台追平/填表写盘落到第 3 层，不切页直接发通知
    historyState.lastTrackedUpdateMessageIndex = 4;
    historyState.lastTrackedUpdateAiFloor = 3;
    signal.notifyTableDataUpdated_ACU({ reason: 'manual_catch_up_complete', persisted: true });
    await Promise.resolve();
    await nextTick();

    const afterCard = readTableHealthCard();
    expect(afterCard).toBeDefined();
    expect(afterCard!.textContent).toContain('正常');
    expect(afterCard!.textContent).toContain('当前 1 张自动更新表没有积压');
    expect(afterCard!.textContent).toContain('已有 3 条 AI 回复');

    // 卸载后彻底退订，无泄漏
    mount.__resetAcuV2MountForTests();
    lastMountedApp = null;
    expect(signal.getTableDataUpdatedSubscriberCountForTests_ACU()).toBe(0);
  });

  async function setupStorageSwitch() {
    vi.resetModules();
    const settings = createSettings();
    settings.storageMode = 'native';
    settings.charCardPrompt = [{ role: 'system', content: '我的提示词' }];
    const setStorageModeCalls: string[] = [];
    const save = vi.fn(() => ({ saved: true, storageType: 'memory' }));
    const pendingError = vi.fn<() => string | undefined>();
    const switchMode = vi.fn(async () => ({
      switched: false,
      mode: 'sqlite',
      activeMode: 'native',
      scopeChanged: true,
      reloadedForCurrentChat: true,
      failureCode: 'stale_load_discarded',
      error: '切换期间聊天连续变化，未能完成模式切换。',
    }));

    vi.doMock('../../../src/service/runtime/state-manager', () => ({
      settings_ACU: settings,
      currentChatFileIdentifier_ACU: 'chat-dashboard',
      currentJsonTableData_ACU: createTableData(),
      coreApisAreReady_ACU: true,
      getCurrentIsolationKey_ACU: () => '',
    }));
    vi.doMock('../../../src/service/settings/settings-service', () => ({
      saveSettings_ACU: () => {
        setStorageModeCalls.push(settings.storageMode);
        return save();
      },
    }));
    vi.doMock('../../../src/service/table/storage-mode', () => ({
      getCurrentStorageMode: () => settings.storageMode,
      isSqliteMode: () => settings.storageMode === 'sqlite',
    }));
    vi.doMock('../../../src/service/table/table-storage-strategy', () => ({
      getCurrentProviderMode: () => 'native',
      pendingRuntimeReloadError_ACU: pendingError,
      switchStorageMode: switchMode,
    }));

    const { createPinia, setActivePinia } = await import('pinia');
    setActivePinia(createPinia());
    const [{ useDashboardPage }, { useToastStore }] = await Promise.all([
      import('../../../src/presentation-v2/composables/useDashboardPage'),
      import('../../../src/presentation-v2/stores/toast-store'),
    ]);
    const toast = useToastStore();
    const page = useDashboardPage();
    return { settings, page, toast, setStorageModeCalls, save, pendingError, switchMode };
  }

  it('R7 成功切换后完整刷新条件模板、正文替换和开发选项', async () => {
    const { settings, page, switchMode } = await setupStorageSwitch();
    const { writeSection } = await import('../../../src/presentation-v2/stores/persistence');
    settings.promptTemplateSettings.enabled = false;
    settings.contentOptimizationSettings = { enabled: false, enabledPreference: true, enabledSwitchTouched: true };
    writeSection('devOptions', { developerOptionsEnabled: true });
    switchMode.mockResolvedValueOnce({ switched: true, mode: 'sqlite', activeMode: 'sqlite', scopeChanged: false,
      reloadedForCurrentChat: false, failureCode: '', error: '' });
    await page.setStorageMode('sqlite');
    expect(page.storageMode.value).toBe('sqlite');
    expect(settings.promptTemplateSettings.enabled).toBe(true);
    expect(page.contentReplaceGateEnabled.value).toBe(true);
    expect(page.advancedToggles.value.find(t => t.key === 'contentReplaceEnabled')?.value).toBe(true);
    expect(page.advancedToggles.value.find(t => t.key === 'developerOptionsEnabled')?.value).toBe(true);
  });

  it.each(['拒切', '抛错'])('R7 %s 时运行时已切换，设置、显示、提示同步到原生模式', async reason => {
    const { settings, page, toast, setStorageModeCalls, switchMode } = await setupStorageSwitch();
    settings.storageMode = 'sqlite';
    settings.promptTemplateSettings.enabled = false;
    if (reason === '抛错') switchMode.mockRejectedValueOnce(new Error('加载失败'));
    await page.setStorageMode('native');
    expect(setStorageModeCalls).toEqual(['native', 'native']);
    expect(settings.storageMode).toBe('native');
    expect(page.storageMode.value).toBe('native');
    expect(settings.promptTemplateSettings.enabled).toBe(false);
    const kind = reason === '抛错' ? 'error' : 'warning';
    expect(toast.items.some(item => item.kind === kind && item.text.includes('原生模式'))).toBe(true);
  });

  it('R8 长错误原因先去掉回退说明，提示只保留一次实际运行时模式', async () => {
    const { settings, page, toast, switchMode } = await setupStorageSwitch();
    const detail = '错'.repeat(151);
    switchMode.mockRejectedValueOnce(new Error(`${detail}。已自动回退到原生模式。`));

    await page.setStorageMode('sqlite');

    expect(settings.storageMode).toBe('native');
    expect(page.storageMode.value).toBe('native');
    expect(toast.items.filter(item => item.kind === 'error').map(item => item.text))
      .toEqual([`存储模式切换失败：${detail}。已回退到原生模式。`]);
  });

  it('R6 pending 拒切时刷新显示，不写设置也不切换', async () => {
    const { settings, page, toast, save, pendingError, switchMode } = await setupStorageSwitch();
    settings.storageMode = 'sqlite';
    settings.promptTemplateSettings.enabled = false;
    pendingError.mockReturnValueOnce('存在未落盘改动');
    await page.setStorageMode('native');
    expect(save).not.toHaveBeenCalled();
    expect(switchMode).not.toHaveBeenCalled();
    expect(settings.storageMode).toBe('sqlite');
    expect(page.storageMode.value).toBe('sqlite');
    expect(settings.charCardPrompt).toEqual([{ role: 'system', content: '我的提示词' }]);
    expect(toast.items.some(item => item.kind === 'warning' && item.text.includes('未落盘'))).toBe(true);
  });

  it.each(['拒切', '拒切且回滚保存失败', '异常且回滚保存失败', '回滚保存抛错'])('R6 %s：保留模式和自定义提示词', async reason => {
    const { settings, page, toast, setStorageModeCalls, save, switchMode } = await setupStorageSwitch();
    const custom = structuredClone(settings.charCardPrompt);
    if (reason.startsWith('异常')) switchMode.mockRejectedValueOnce(new Error('switch failed'));
    if (reason !== '拒切') {
      save.mockReturnValueOnce({ saved: true, storageType: 'memory' }).mockImplementationOnce(() => {
        if (reason === '回滚保存抛错') throw new Error('save failed');
        return { saved: false, storageType: 'memory' };
      });
    }
    await page.setStorageMode('sqlite');
    await page.refresh();
    expect(setStorageModeCalls).toEqual(['sqlite', 'native']);
    expect(settings.storageMode).toBe('native');
    expect(page.storageMode.value).toBe('native');
    expect(settings.charCardPrompt).toEqual(custom);
    if (reason !== '拒切') expect(toast.items.some(item => item.kind === 'error' && /原生.*设置保存失败.*重试保存设置/.test(item.text))).toBe(true);
  });

  it('R2A 问题4：useDashboardPage.setStorageMode 在 switchStorageMode 返回未切换时不得提示成功，且设置与运行时保持一致', async () => {
    const { settings, page, toast, setStorageModeCalls } = await setupStorageSwitch();

    await page.setStorageMode('sqlite');

    expect(settings.storageMode).toBe('native');
    expect(page.storageMode.value).toBe('native');
    expect(setStorageModeCalls).toEqual(['sqlite', 'native']);
    expect(toast.items.some(item => item.kind === 'success')).toBe(false);
    expect(toast.items.some(item => item.kind === 'warning')).toBe(true);
    expect(toast.items.every(item => !item.text.includes('终止'))).toBe(true);
  });
});
