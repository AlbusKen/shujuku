/**
 * useSqlConsole.test — SQL 控制台 composable
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

function mockSqlConsoleDeps(opts: {
  sqlite?: boolean;
  queryResult?: { columns: string[]; values: any[][]; rowCount: number };
  mutationResult?: { changes: number; errors: string[] };
  queryError?: Error;
  switchStorageModeImpl?: (mode: 'native' | 'sqlite') => Promise<void>;
}) {
  let runtimeMode: 'native' | 'sqlite' = opts.sqlite === false ? 'native' : 'sqlite';
  let settingsMode: 'native' | 'sqlite' = runtimeMode;
  const executeQuery = vi.fn(() => {
    if (opts.queryError) throw opts.queryError;
    return opts.queryResult ?? { columns: ['name'], values: [['items']], rowCount: 1 };
  });
  const executeMutation = vi.fn(() => opts.mutationResult ?? { changes: 2, errors: [] });
  const provider = {
    executeQuery,
    executeMutation,
    getCurrentData: vi.fn(() => ({ mate: { type: 'acu', version: 1 }, sheet_0: { name: 'T', content: [['row_id'], ['1']] } })),
  };
  const getStorageProvider = vi.fn(() => provider);
  const resolveCurrentRuntimeReadSql = vi.fn((sql: string) => ({ sql, tableRebindCount: 0, columnRebindCount: 0 }));
  const ensureStorageProviderReady = vi.fn(async () => provider);
  const setStorageModeSpy = vi.fn((mode: 'native' | 'sqlite') => {
    settingsMode = mode;
    return { ok: true, code: 'ok', changed: true };
  });
  const restoreStorageModeSnapshotSpy = vi.fn((mode: 'native' | 'sqlite', hadPrompt: boolean, prompt: unknown) => {
    settingsMode = mode;
    if (hadPrompt) mockSettingsObj.charCardPrompt = prompt;
    else delete mockSettingsObj.charCardPrompt;
    return { ok: true, code: 'ok', changed: true };
  });
  const mockSettingsObj: Record<string, any> = {
    toastMuteEnabled: false,
    charCardPrompt: [{ role: 'USER', content: '自定义提示词' }],
  };
  const switchStorageModeSpy = vi.fn(async (mode: 'native' | 'sqlite') => {
    if (opts.switchStorageModeImpl) {
      await opts.switchStorageModeImpl(mode);
      return;
    }
    runtimeMode = mode;
  });

  vi.doMock('../../../src/service/table/storage-mode', () => ({
    isSqliteMode: () => runtimeMode === 'sqlite',
    getCurrentStorageMode: () => runtimeMode,
  }));
  vi.doMock('../../../src/service/settings/settings-write-service', async () => {
    const actual = await vi.importActual<typeof import('../../../src/service/settings/settings-write-service')>(
      '../../../src/service/settings/settings-write-service',
    );
    return {
      ...actual,
      setStorageMode_ACU: setStorageModeSpy,
      restoreStorageModeSnapshot_ACU: restoreStorageModeSnapshotSpy,
    };
  });
  vi.doMock('../../../src/service/table/table-storage-strategy', () => ({
    isStorageRuntimeReadyForSyncRead_ACU: () => true,
    getStorageProvider,
    ensureStorageProviderReady_ACU: ensureStorageProviderReady,
    switchStorageMode: switchStorageModeSpy,
  }));
  vi.doMock('../../../src/service/runtime/state-manager', () => ({
    settings_ACU: mockSettingsObj,
    currentJsonTableData_ACU: { mate: { type: 'acu', version: 1 }, sheet_0: { name: 'T', content: [['row_id'], ['1']] } },
    currentChatFileIdentifier_ACU: 'chat-a',
    isAutoUpdatingCard_ACU: false,
    getCurrentIsolationKey_ACU: vi.fn(() => 'iso-a'),
    _set_currentJsonTableData_ACU: vi.fn(),
  }));
  vi.doMock('../../../src/service/table/table-service', () => ({
    ensureLegacyStorageMigratedBeforeWrite_ACU: vi.fn().mockResolvedValue({ success: true, migrated: false }),
    persistTablesToChatMessage_ACU: vi.fn().mockResolvedValue({ saved: true, messageIndex: 1 }),
  }));
  vi.doMock('../../../src/service/table/table-write-transaction', () => ({
    runTableWriteTransaction_ACU: vi.fn(async (_options: any, task: any) => task({
      transactionId: 'tx-test',
      chatKey: 'chat-a',
      isolationKey: 'iso-a',
      source: _options.source,
      baseRevision: null,
      writeSet: _options.writeSet,
      runCommit: async (commitTask: any) => commitTask(),
    }, _options.initialData || null)),
  }));
  vi.doMock('../../../src/service/runtime/read-query-resolver', () => ({
    resolveCurrentRuntimeReadSql_ACU: resolveCurrentRuntimeReadSql,
  }));

  return {
    executeQuery,
    executeMutation,
    getStorageProvider,
    resolveCurrentRuntimeReadSql,
    setStorageModeSpy,
    restoreStorageModeSnapshotSpy,
    switchStorageModeSpy,
    getMockSettings: () => mockSettingsObj,
    setRuntimeMode: (mode: 'native' | 'sqlite') => { runtimeMode = mode; },
    getSettingsMode: () => settingsMode,
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.restoreAllMocks();
});

describe('useSqlConsole', () => {
  async function freshFlow() {
    const [{ createPinia, setActivePinia }, { useSqlConsole, __resetSqlConsoleHistoryForTests }, { useToastStore }] =
      await Promise.all([
        import('pinia'),
        import('../../../src/presentation-v2/composables/useSqlConsole'),
        import('../../../src/presentation-v2/stores/toast-store'),
      ]);
    setActivePinia(createPinia());
    __resetSqlConsoleHistoryForTests();
    return { flow: useSqlConsole(), toast: useToastStore() };
  }

  it('空 SQL 不调用 provider，并提示 warning', async () => {
    const deps = mockSqlConsoleDeps({});
    const { flow, toast } = await freshFlow();
    await flow.executeCurrent();

    expect(deps.getStorageProvider).not.toHaveBeenCalled();
    expect(toast.items.at(-1)).toMatchObject({ kind: 'warning' });
    expect(flow.history.value).toHaveLength(0);
  });

  it('执行 SELECT 查询后写入查询结果和成功历史', async () => {
    const deps = mockSqlConsoleDeps({
      queryResult: {
        columns: ['id', 'name'],
        values: [[1, 'Potion']],
        rowCount: 1,
      },
    });
    const { flow } = await freshFlow();
    flow.sqlText.value = 'SELECT id, name FROM item;';
    await flow.executeCurrent();

    expect(deps.resolveCurrentRuntimeReadSql).toHaveBeenCalledWith('SELECT id, name FROM item;');
    expect(deps.executeQuery).toHaveBeenCalledWith('SELECT id, name FROM item;');
    expect(flow.result.value.kind).toBe('query');
    expect(flow.result.value.columns).toEqual(['id', 'name']);
    expect(flow.result.value.values).toEqual([[1, 'Potion']]);
    expect(flow.history.value[0]).toMatchObject({ sql: 'SELECT id, name FROM item;', success: true });
    expect(flow.statusKind.value).toBe('success');
  });

  it('执行变更语句失败时写入错误结果和失败历史', async () => {
    const deps = mockSqlConsoleDeps({
      mutationResult: { changes: 0, errors: ['no such table: item'] },
    });
    const { flow, toast } = await freshFlow();
    flow.sqlText.value = "UPDATE item SET name = 'x';";
    await flow.executeCurrent();

    expect(deps.executeMutation).toHaveBeenCalledWith("UPDATE item SET name = 'x';", undefined);
    expect(flow.result.value.kind).toBe('error');
    expect(flow.result.value.error).toContain('no such table');
    expect(flow.history.value[0]).toMatchObject({ success: false });
    expect(toast.items.at(-1)).toMatchObject({ kind: 'error' });
  });

  it('非 SQLite 模式下拒绝执行', async () => {
    const deps = mockSqlConsoleDeps({ sqlite: false });
    const { flow } = await freshFlow();
    flow.sqlText.value = 'SELECT 1;';
    await flow.executeCurrent();

    expect(deps.getStorageProvider).not.toHaveBeenCalled();
    expect(flow.result.value.kind).toBe('error');
    expect(flow.result.value.error).toContain('SQLite 模式');
    expect(flow.history.value).toHaveLength(0);
  });

  it('存储模式异步切换期间不提前翻转 SQL 可用态，并阻止并发切换与执行 SQL', async () => {
    let resolveSwitch!: () => void;
    const switchPromise = new Promise<void>(resolve => { resolveSwitch = resolve; });
    const deps = mockSqlConsoleDeps({
      sqlite: false,
      switchStorageModeImpl: async () => {
        await switchPromise;
        deps.setRuntimeMode('sqlite');
      },
    });
    const { flow } = await freshFlow();

    expect(flow.storageMode.value).toBe('native');
    expect(flow.isSqliteAvailable.value).toBe(false);

    const pending = flow.setStorageMode('sqlite');
    expect(flow.busyAction.value).toBe('switch-storage');
    expect(flow.isSqliteAvailable.value).toBe(false);
    expect(flow.storageMode.value).toBe('native');
    expect(flow.statusLabel.value).toBe('切换存储模式中...');

    // 并发重入：切换与执行 SQL 均应被忙碌锁拦截
    flow.sqlText.value = 'SELECT 1;';
    await flow.setStorageMode('native');
    await flow.executeCurrent();
    flow.showTables();
    expect(deps.switchStorageModeSpy).toHaveBeenCalledTimes(1);
    expect(deps.getStorageProvider).not.toHaveBeenCalled();

    resolveSwitch();
    await pending;

    expect(flow.busyAction.value).toBe('');
    expect(flow.storageMode.value).toBe('sqlite');
    expect(flow.isSqliteAvailable.value).toBe(true);
  });

  it('存储模式异步切换失败时保持原 SQL 可用态、回滚设置并释放忙碌锁', async () => {
    let rejectSwitch!: (err: Error) => void;
    const switchPromise = new Promise<void>((_resolve, reject) => { rejectSwitch = reject; });
    const deps = mockSqlConsoleDeps({
      sqlite: false,
      switchStorageModeImpl: async () => {
        await switchPromise;
      },
    });
    const { flow } = await freshFlow();

    const pending = flow.setStorageMode('sqlite');
    expect(flow.busyAction.value).toBe('switch-storage');
    expect(flow.isSqliteAvailable.value).toBe(false);

    rejectSwitch(new Error('boom'));
    await pending;

    expect(deps.setStorageModeSpy).toHaveBeenNthCalledWith(1, 'sqlite');
    expect(deps.restoreStorageModeSnapshotSpy).toHaveBeenCalledWith(
      'native',
      true,
      [{ role: 'USER', content: '自定义提示词' }],
    );
    expect(deps.getMockSettings().charCardPrompt).toEqual([{ role: 'USER', content: '自定义提示词' }]);
    expect(deps.getSettingsMode()).toBe('native');
    expect(flow.storageMode.value).toBe('native');
    expect(flow.isSqliteAvailable.value).toBe(false);
    expect(flow.busyAction.value).toBe('');
  });
});
