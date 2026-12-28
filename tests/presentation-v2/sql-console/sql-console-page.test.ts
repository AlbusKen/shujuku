/**
 * SqlConsolePage 集成 — 存储模式切换、SQL 控制台执行/历史与关闭模块不回退存储模式
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const STORAGE_KEY = 'acu_v2_ui_state';

function ensureTestLocalStorage(): Storage {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  const map = new Map<string, string>();
  const storage: Storage = {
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

ensureTestLocalStorage();

async function mountSqlConsolePage(opts: {
  initialStorageMode?: 'native' | 'sqlite';
  failStorageSwitch?: boolean;
  switchStorageModeImpl?: (mode: 'native' | 'sqlite', apply: () => void) => Promise<void>;
  queryResult?: { columns: string[]; values: any[][]; rowCount: number };
  mutationResult?: { changes: number; errors: string[] };
  /** 模拟用户自定义填表提示词（切换模式时会被默认值覆盖，失败回滚应完整恢复）。 */
  charCardPrompt?: unknown;
  initialTableData?: any;
} = {}) {
  vi.resetModules();
  document.body.innerHTML = '';
  document.head.innerHTML = '';

  const initialMode = opts.initialStorageMode ?? 'sqlite';
  let runtimeMode: 'native' | 'sqlite' = initialMode;
  const settings: any = {
    storageMode: initialMode,
    ...(opts.charCardPrompt !== undefined ? { charCardPrompt: opts.charCardPrompt } : {}),
    plotSettings: { enabled: false },
    summaryVectorIndexModeDefault: false,
    independentModules: {
      schemaVersion: 1,
      migratedFromLegacy: true,
      enabled: {
        agent: false,
        continuation: false,
        worldSimulation: false,
        externalImport: false,
        contentReplace: false,
        deskPet: true,
        sqlConsole: true,
        developer: false,
      },
    },
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify({ router: { activePageId: 'sql-console' } }));

  const saveSettings = vi.fn(() => ({ saved: true, storageType: 'memory' }));
  const setStorageModeSpy = vi.fn((mode: 'native' | 'sqlite') => {
    if (settings.storageMode === mode) {
      return { ok: true, code: 'ok', changed: false };
    }
    settings.storageMode = mode;
    if (opts.charCardPrompt !== undefined) {
      // 模拟生产 setStorageMode_ACU 切换时重置 charCardPrompt 为模式默认值。
      settings.charCardPrompt = `默认填表提示词:${mode}`;
    }
    saveSettings();
    return { ok: true, code: 'ok', changed: true };
  });
  const switchStorageModeSpy = vi.fn(async (mode: 'native' | 'sqlite') => {
    if (opts.switchStorageModeImpl) {
      await opts.switchStorageModeImpl(mode, () => {
        runtimeMode = mode;
        settings.storageMode = mode;
      });
      return;
    }
    if (opts.failStorageSwitch) throw new Error('switch failed');
    runtimeMode = mode;
    settings.storageMode = mode;
  });
  const executeQuery = vi.fn(() => opts.queryResult ?? {
    columns: ['name'],
    values: [['背包物品表']],
    rowCount: 1,
  });
  const executeMutation = vi.fn(() => opts.mutationResult ?? { changes: 1, errors: [] });
  const initialTableData = opts.initialTableData ?? {};
  const setCurrentJsonTableDataSpy = vi.fn();
  const provider = {
    executeQuery,
    executeMutation,
  };
  const getStorageProvider = vi.fn(() => provider);
  const ensureStorageProviderReady = vi.fn(async () => provider);
  let restoreStorageModeSnapshotSpy!: ReturnType<typeof vi.fn>;

  vi.doMock('../../../src/service/runtime/state-manager', () => ({
    settings_ACU: settings,
    currentJsonTableData_ACU: initialTableData,
    _set_currentJsonTableData_ACU: setCurrentJsonTableDataSpy,
    currentChatFileIdentifier_ACU: 'chat-sql',
    coreApisAreReady_ACU: true,
    isAutoUpdatingCard_ACU: false,
    getCurrentIsolationKey_ACU: () => '',
  }));
  vi.doMock('../../../src/service/settings/settings-service', () => ({
    saveSettings_ACU: saveSettings,
  }));
  vi.doMock('../../../src/service/settings/settings-write-service', async () => {
    const actual = await vi.importActual<typeof import('../../../src/service/settings/settings-write-service')>(
      '../../../src/service/settings/settings-write-service',
    );
    restoreStorageModeSnapshotSpy = vi.fn(actual.restoreStorageModeSnapshot_ACU);
    return {
      ...actual,
      setStorageMode_ACU: setStorageModeSpy,
      restoreStorageModeSnapshot_ACU: restoreStorageModeSnapshotSpy,
    };
  });
  vi.doMock('../../../src/service/table/storage-mode', () => ({
    isSqliteMode: () => runtimeMode === 'sqlite',
    getCurrentStorageMode: () => runtimeMode,
  }));
  vi.doMock('../../../src/service/table/table-storage-strategy', () => ({
    isStorageRuntimeReadyForSyncRead_ACU: () => true,
    getStorageProvider,
    ensureStorageProviderReady_ACU: ensureStorageProviderReady,
    switchStorageMode: switchStorageModeSpy,
  }));

  const sqlConsole = await import('../../../src/presentation-v2/composables/useSqlConsole');
  sqlConsole.__resetSqlConsoleHistoryForTests();

  const mount = await import('../../../src/presentation-v2/bootstrap/mount');
  await mount.openAcuV2App();
  await new Promise(r => setTimeout(r, 0));

  return {
    mount,
    settings,
    saveSettings,
    setStorageModeSpy,
    restoreStorageModeSnapshotSpy,
    switchStorageModeSpy,
    executeQuery,
    executeMutation,
    getStorageProvider,
    setCurrentJsonTableDataSpy,
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SqlConsolePage', () => {
  // 首个用例冷加载完整 v2 应用模块图，耗时明显高于后续用例；放宽超时避免受并发负载影响。
  it('同时渲染存储模式切换与 SQL 执行面板，不包含运行日志面板', async () => {
    const { mount } = await mountSqlConsolePage();

    const page = document.querySelector('.acu-v2-sql-console-page');
    expect(page).not.toBeNull();
    const text = page!.textContent || '';
    expect(text).toContain('存储模式');
    expect(text).toContain('原生 JSON');
    expect(text).toContain('SQLite');
    expect(text).toContain('兼容性最佳');
    expect(text).toContain('选择表格数据的存储模式');
    expect(text).toContain('SQL 控制台');
    expect(text).toContain('执行历史');
    expect(text).toContain('结果');
    expect(text).toContain('SQLite 模式');
    expect(text).not.toContain('搜索日志内容');
    expect(page!.querySelectorAll('.acu-panel')).toHaveLength(2);
    expect(page!.querySelector('.acu-dashboard-storage-mode')).not.toBeNull();
    // 标题与说明只由外层 AcuPanel 渲染一次，不再由 DashboardStorageModeSection 重复渲染
    const storagePanel = page!.querySelector('#sql-console-storage-panel')!;
    expect(storagePanel.querySelector('.acu-dashboard-storage-mode__label')).toBeNull();
    expect(storagePanel.querySelector('.acu-dashboard-storage-mode__desc-main')).toBeNull();
    expect((storagePanel.textContent || '').split('存储模式').length - 1).toBe(2); // 标题 1 次 + 说明文案内「选择表格数据的存储模式」1 次
    expect((storagePanel.textContent || '').split('选择表格数据的存储模式').length - 1).toBe(1);
    expect(storagePanel.querySelectorAll('.acu-panel__title')).toHaveLength(1);
    expect(storagePanel.querySelector('.acu-panel__title')?.textContent?.trim()).toBe('存储模式');
    expect(document.querySelector('.acu-v2-app__page-title')?.textContent?.trim()).toBe('存储模式');
    expect(page!.querySelector('.acu-page-header')).toBeNull();

    mount.__resetAcuV2MountForTests();
  }, 60000);

  it('每个面板都渲染常驻说明信息条', async () => {
    const { mount } = await mountSqlConsolePage();

    const panels = document.querySelectorAll('.acu-v2-sql-console-page .acu-panel');
    expect(panels.length).toBe(2);
    panels.forEach(panel => {
      expect(panel.querySelector('.acu-panel__description-region .acu-info-banner')).not.toBeNull();
      expect(panel.querySelector('.acu-panel__header .acu-info-banner')).toBeNull();
    });

    mount.__resetAcuV2MountForTests();
  });

  it('支持在原生 JSON 与 SQLite 之间切换存储模式并同步 SQL 可用状态', async () => {
    const { mount, settings, saveSettings, setStorageModeSpy, switchStorageModeSpy } = await mountSqlConsolePage({
      initialStorageMode: 'native',
    });

    const page = document.querySelector('.acu-v2-sql-console-page') as HTMLElement;
    const storageButtons = Array.from(
      page.querySelectorAll<HTMLButtonElement>(
        'div[role="radiogroup"][aria-label="存储模式"] button[role="radio"]',
      ),
    );
    expect(storageButtons.map(button => (button.textContent || '').trim())).toEqual(['原生', 'SQL']);
    expect(storageButtons.map(button => button.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(page.textContent || '').toContain('SQL 不可用');

    storageButtons[1].click();
    await new Promise(r => setTimeout(r, 0));

    expect(setStorageModeSpy).toHaveBeenCalledWith('sqlite');
    expect(switchStorageModeSpy).toHaveBeenCalledWith('sqlite');
    expect(settings.storageMode).toBe('sqlite');
    expect(saveSettings).toHaveBeenCalled();
    expect(storageButtons.map(button => button.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(page.textContent || '').toContain('SQLite 模式');
    const cards = Array.from(page.querySelectorAll<HTMLElement>('.acu-dashboard-storage-mode__card'));
    expect(cards.map(card => card.classList.contains('acu-dashboard-storage-mode__card--active'))).toEqual([false, true]);
    expect(document.body.textContent || '').toContain('已切换到 SQLite 模式。');

    mount.__resetAcuV2MountForTests();
  });

  it('异步切换存储模式完成前不提前翻转徽章且禁用并发切换与 SQL 执行', async () => {
    let resolveSwitch!: () => void;
    const switchPromise = new Promise<void>(resolve => { resolveSwitch = resolve; });
    const { mount, switchStorageModeSpy, getStorageProvider } = await mountSqlConsolePage({
      initialStorageMode: 'native',
      switchStorageModeImpl: async (_mode, apply) => {
        await switchPromise;
        apply();
      },
    });

    const page = document.querySelector('.acu-v2-sql-console-page') as HTMLElement;
    const sqlPanel = page.querySelector('#sql-console-panel')!;
    const storageButtons = Array.from(
      page.querySelectorAll<HTMLButtonElement>(
        'div[role="radiogroup"][aria-label="存储模式"] button[role="radio"]',
      ),
    );
    const textarea = page.querySelector<HTMLTextAreaElement>('textarea[aria-label="SQL 语句"]')!;
    textarea.value = 'SELECT 1;';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 0));

    const executeButton = Array.from(sqlPanel.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent?.includes('执行'))!;

    storageButtons[1].click();
    await new Promise(r => setTimeout(r, 0));

    // 切换未完成前：徽章仍为「SQL 不可用」，切换与执行按钮禁用，且重入点击不触发第二次切换
    expect(sqlPanel.querySelector('.acu-panel__header')?.textContent || '').toContain('SQL 不可用');
    expect(sqlPanel.querySelector('.acu-panel__header')?.textContent || '').not.toContain('SQLite 模式');
    expect(storageButtons.every(button => button.disabled)).toBe(true);
    expect(executeButton.disabled).toBe(true);
    expect(page.textContent || '').toContain('切换存储模式中...');

    storageButtons[0].click();
    executeButton.click();
    await new Promise(r => setTimeout(r, 0));
    expect(switchStorageModeSpy).toHaveBeenCalledTimes(1);
    expect(getStorageProvider).not.toHaveBeenCalled();

    resolveSwitch();
    await new Promise(r => setTimeout(r, 0));

    expect(sqlPanel.querySelector('.acu-panel__header')?.textContent || '').toContain('SQLite 模式');
    expect(storageButtons.every(button => !button.disabled)).toBe(true);
    expect(executeButton.disabled).toBe(false);

    mount.__resetAcuV2MountForTests();
  });

  it('存储模式切换失败时回滚设置、写日志并显示错误 toast', async () => {
    const customPrompt = [{ role: 'USER', content: '我的自定义填表提示词' }];
    const { mount, settings, setStorageModeSpy, restoreStorageModeSnapshotSpy } = await mountSqlConsolePage({
      initialStorageMode: 'native',
      failStorageSwitch: true,
      charCardPrompt: customPrompt,
    });

    const storageButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '.acu-v2-sql-console-page div[role="radiogroup"][aria-label="存储模式"] button[role="radio"]',
      ),
    );
    storageButtons[1].click();
    await new Promise(r => setTimeout(r, 0));

    expect(setStorageModeSpy).toHaveBeenNthCalledWith(1, 'sqlite');
    expect(setStorageModeSpy).toHaveBeenCalledTimes(1);
    expect(setStorageModeSpy).not.toHaveBeenCalledWith('native');
    // M8：provider 切换失败改走快照恢复，完整还原 storageMode 与用户自定义填表提示词。
    expect(restoreStorageModeSnapshotSpy).toHaveBeenCalledTimes(1);
    expect(restoreStorageModeSnapshotSpy).toHaveBeenCalledWith('native', true, customPrompt);
    expect(settings.storageMode).toBe('native');
    expect(settings.charCardPrompt).toEqual(customPrompt);
    expect(document.body.textContent || '').toContain('存储模式切换失败：switch failed');
    const { getAllLogs } = await import('../../../src/shared/log-buffer');
    expect(getAllLogs().some(entry => entry.message.includes('switch failed'))).toBe(true);

    mount.__resetAcuV2MountForTests();
  });

  it('关闭 sql-console 模块仅隐藏页面并回退 dashboard，绝不自动调用 setStorageMode_ACU("native")', async () => {
    const { mount, settings, setStorageModeSpy, switchStorageModeSpy } = await mountSqlConsolePage({
      initialStorageMode: 'sqlite',
    });

    const { useIndependentModulesStore } = await import('../../../src/presentation-v2/stores/independent-modules-store');
    const { useRouterStore } = await import('../../../src/presentation-v2/stores/router-store');
    const modules = useIndependentModulesStore();
    const router = useRouterStore();

    expect(router.activePageId).toBe('sql-console');
    setStorageModeSpy.mockClear();
    switchStorageModeSpy.mockClear();

    const result = await modules.setModuleEnabled('sqlConsole', false);
    await new Promise(r => setTimeout(r, 0));

    expect(result.ok).toBe(true);
    expect(setStorageModeSpy).not.toHaveBeenCalledWith('native');
    expect(switchStorageModeSpy).not.toHaveBeenCalledWith('native');
    expect(settings.storageMode).toBe('sqlite');
    expect(router.activePageId).toBe('dashboard');

    mount.__resetAcuV2MountForTests();
  });

  it('输入 SELECT 后执行，展示查询表格并记录历史', async () => {
    const { mount, executeQuery } = await mountSqlConsolePage({
      queryResult: {
        columns: ['id', 'name'],
        values: [[1, '药水']],
        rowCount: 1,
      },
    });

    const textarea = document.querySelector<HTMLTextAreaElement>('.acu-v2-sql-console-page textarea[aria-label="SQL 语句"]');
    expect(textarea).not.toBeNull();
    textarea!.value = 'SELECT id, name FROM item;';
    textarea!.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 0));

    const executeButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.acu-v2-sql-console-page button'))
      .find(button => button.textContent?.includes('执行'));
    expect(executeButton).not.toBeUndefined();
    executeButton!.click();
    await new Promise(r => setTimeout(r, 0));

    expect(executeQuery).toHaveBeenCalledWith('SELECT id, name FROM item;');
    const text = document.querySelector('.acu-v2-sql-console-page')?.textContent || '';
    expect(text).toContain('药水');
    expect(text).toContain('1 行');
    expect(text).toContain('成功');

    const clearButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.acu-v2-sql-console-page button'))
      .find(button => button.textContent?.includes('清空'));
    expect(clearButton).not.toBeUndefined();
    clearButton!.click();
    await new Promise(r => setTimeout(r, 0));
    expect(textarea!.value).toBe('');

    const historyItem = document.querySelector<HTMLElement>('.acu-v2-sql-console-page__sql-history-item');
    expect(historyItem).not.toBeNull();
    expect(historyItem!.tagName).toBe('BUTTON');
    expect(historyItem!.getAttribute('role')).toBeNull();
    expect(historyItem!.getAttribute('tabindex')).toBeNull();
    expect(historyItem!.querySelector('.acu-v2-sql-console-page__history-sql')?.textContent).toBe('SELECT id, name FROM item;');
    historyItem!.click();
    await new Promise(r => setTimeout(r, 0));
    expect(textarea!.value).toBe('SELECT id, name FROM item;');

    mount.__resetAcuV2MountForTests();
  });

  it('快捷查看所有表会填入 SQL 并立即执行', async () => {
    const { mount, executeQuery } = await mountSqlConsolePage();

    const showTablesButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.acu-v2-sql-console-page button'))
      .find(button => button.textContent?.includes('查看所有表'));
    expect(showTablesButton).not.toBeUndefined();
    showTablesButton!.click();
    await new Promise(r => setTimeout(r, 0));

    expect(executeQuery).toHaveBeenCalledWith(expect.stringContaining("sqlite_master"));
    const textarea = document.querySelector<HTMLTextAreaElement>('.acu-v2-sql-console-page textarea[aria-label="SQL 语句"]');
    expect(textarea?.value).toContain("sqlite_master");
    expect(document.querySelector('.acu-v2-sql-console-page')?.textContent || '').toContain('背包物品表');

    mount.__resetAcuV2MountForTests();
  });

  it('执行变更失败时展示错误结果、写入运行日志并在 Toast 中附带错误摘要', async () => {
    const { mount, executeMutation } = await mountSqlConsolePage({
      mutationResult: { changes: 0, errors: ['no such table: item'] },
    });
    const [logBuffer, hub] = await Promise.all([
      import('../../../src/shared/log-buffer'),
      import('../../../src/shared/notice-hub'),
    ]);
    logBuffer.clearLogs();
    hub.__resetNoticeHubForTests_ACU();

    const textarea = document.querySelector<HTMLTextAreaElement>('.acu-v2-sql-console-page textarea[aria-label="SQL 语句"]')!;
    textarea.value = "UPDATE item SET name = 'x';";
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 0));

    const executeButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.acu-v2-sql-console-page button'))
      .find(button => button.textContent?.includes('执行'));
    executeButton!.click();
    await new Promise(r => setTimeout(r, 0));

    expect(executeMutation).toHaveBeenCalledWith("UPDATE item SET name = 'x';", undefined);
    const text = document.querySelector('.acu-v2-sql-console-page')?.textContent || '';
    expect(text).toContain('no such table: item');
    expect(text).toContain('失败');
    expect(document.querySelector('.acu-v2-sql-console-page__sql-history-item--failure')).not.toBeNull();
    expect(logBuffer.getAllLogs().some(entry => entry.level === 'error' && entry.message.includes('no such table: item'))).toBe(true);
    expect(hub.getNoticeHubSnapshot_ACU().notices.some(notice => notice.kind === 'error' && notice.text.includes('no such table: item'))).toBe(true);

    mount.__resetAcuV2MountForTests();
  });

  it('多语句变更失败时展示执行失败且不发布部分修改', async () => {
    const initialTableData = {
      mate: { type: 'acu', version: 1 },
      sheet_0: { name: 'T', content: [['row_id', 'value'], ['1', '旧值']] },
    };
    const { mount, executeMutation, setCurrentJsonTableDataSpy } = await mountSqlConsolePage({
      mutationResult: {
        changes: 0,
        errors: ["第 2 条语句失败: INSERT INTO missing VALUES (1) → no such table: missing"],
      },
      initialTableData,
    });
    const logBuffer = await import('../../../src/shared/log-buffer');
    logBuffer.clearLogs();

    const textarea = document.querySelector<HTMLTextAreaElement>('.acu-v2-sql-console-page textarea[aria-label="SQL 语句"]')!;
    textarea.value = "UPDATE item SET name = '新值' WHERE row_id = 1;\nINSERT INTO missing VALUES (1);";
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 0));

    const executeButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.acu-v2-sql-console-page button'))
      .find(button => button.textContent?.includes('执行'));
    executeButton!.click();
    await new Promise(r => setTimeout(r, 0));

    expect(executeMutation).toHaveBeenCalledTimes(1);
    const [calledSql, calledParams] = executeMutation.mock.calls[0] as any[];
    expect(calledSql).toContain("SET name = '新值' WHERE row_id = 1");
    expect(calledSql).toContain('INSERT INTO missing VALUES (1)');
    expect(calledParams).toBeUndefined();

    const pageText = document.querySelector('.acu-v2-sql-console-page')?.textContent || '';
    expect(pageText).toContain('第 2 条语句失败');
    expect(pageText).toContain('失败');
    expect(pageText).not.toContain('执行成功');
    expect(pageText).not.toContain('行受影响');
    expect(document.querySelector('.acu-v2-sql-console-page__sql-history-item--failure')).not.toBeNull();
    expect(document.querySelector('.acu-v2-sql-console-page__sql-history-item--success')).toBeNull();
    // 失败提交不发布部分修改到 canonical JSON 视图。
    expect(setCurrentJsonTableDataSpy).not.toHaveBeenCalled();
    expect(initialTableData.sheet_0.content).toEqual([['row_id', 'value'], ['1', '旧值']]);
    expect(logBuffer.getAllLogs().some(entry => entry.level === 'error' && entry.message.includes('第 2 条语句失败'))).toBe(true);

    mount.__resetAcuV2MountForTests();
  });
});
