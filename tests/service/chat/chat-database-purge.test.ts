import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  chatIdentity: 'chat-1',
  chatKey: 'purge-chat-key',
  isolationKey: '',
  saveStrict: vi.fn(), transaction: vi.fn(), setScope: vi.fn(), setGuide: vi.fn(),
  restoreMetadata: vi.fn(), clearRuntime: vi.fn(), deleteVector: vi.fn(), deleteEntries: vi.fn(),
  clearHotCache: vi.fn(), clearFlushTasks: vi.fn(), safeGc: vi.fn(),
  getEntries: vi.fn(), getTarget: vi.fn(), worldbookAvailable: vi.fn(),
  loadOrCreate: vi.fn(), reloadProvider: vi.fn(), sqliteMode: vi.fn(), notifyTemplate: vi.fn(),
  reconcileFillMode: vi.fn(), notifyChatConfig: vi.fn(), deferredSettingsPending: false,
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => mocks.chat,
  saveChatToHostStrict_ACU: mocks.saveStrict,
}));
vi.mock('../../../src/data/repositories/chat-message-data-repo', () => ({
  MESSAGE_TABLE_FIELDS_ACU: ['TavernDB_ACU_IsolatedData', 'TavernDB_ACU_Data', 'TavernDB_ACU_LocalMessageAnchor'],
  FIRST_MESSAGE_SCOPE_GUIDE_FIELDS_ACU: ['TavernDB_ACU_ScopedConfig', 'TavernDB_ACU_InternalSheetGuide', 'TavernDB_ACU_TableHeaderGuide'],
  clearAllTableFields_ACU: (msg: any) => {
    delete msg.TavernDB_ACU_IsolatedData; delete msg.TavernDB_ACU_Data; delete msg.TavernDB_ACU_LocalMessageAnchor;
  },
  scanResidualTableFields_ACU: (msg: any) => ['TavernDB_ACU_IsolatedData', 'TavernDB_ACU_Data', 'TavernDB_ACU_LocalMessageAnchor'].filter(key => Object.prototype.hasOwnProperty.call(msg, key)),
  scanResidualFirstMessageScopeFields_ACU: (chat: any[]) => ['TavernDB_ACU_ScopedConfig', 'TavernDB_ACU_InternalSheetGuide', 'TavernDB_ACU_TableHeaderGuide'].filter(key => Object.prototype.hasOwnProperty.call(chat[0] || {}, key)),
}));
vi.mock('../../../src/data/storage/chat-history', () => ({
  CHAT_SCOPED_CONFIG_FIELD_ACU: 'TavernDB_ACU_ScopedConfig', CHAT_SHEET_GUIDE_FIELD_ACU: 'TavernDB_ACU_InternalSheetGuide',
  getActiveChatStorageIdentity_ACU: () => mocks.chatIdentity,
  peekChatScopedConfigContainer_ACU: () => null, peekChatSheetGuideContainer_ACU: () => null,
  snapshotChatMetadataFields_ACU: () => ({ fields: [] }), restoreChatMetadataFields_ACU: mocks.restoreMetadata,
  setChatScopedConfigContainer_ACU: (chat: any[], value: any) => {
    mocks.setScope(value);
    if (value) chat[0].TavernDB_ACU_ScopedConfig = value;
    else delete chat[0].TavernDB_ACU_ScopedConfig;
  },
  setChatSheetGuideContainer_ACU: (chat: any[], value: any) => {
    mocks.setGuide(value);
    if (value) chat[0].TavernDB_ACU_InternalSheetGuide = value;
    else delete chat[0].TavernDB_ACU_InternalSheetGuide;
  },
}));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentChatFileIdentifier_ACU() { return mocks.chatKey; },
  getCurrentIsolationKey_ACU: () => mocks.isolationKey,
}));
vi.mock('../../../src/service/table/table-write-transaction', () => ({
  runTableWriteTransaction_ACU: (options: any, task: any) => mocks.transaction(options, task),
}));
vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  clearTableRuntimeWithoutReload_ACU: mocks.clearRuntime,
  reloadStorageProvider: mocks.reloadProvider,
}));
vi.mock('../../../src/service/table/table-service', () => ({ loadOrCreateJsonTableFromChatHistory_ACU: mocks.loadOrCreate }));
vi.mock('../../../src/service/table/storage-mode', () => ({ isSqliteMode: mocks.sqliteMode }));
vi.mock('../../../src/shared/template-runtime-change', () => ({ notifyTemplateRuntimeCommitted_ACU: mocks.notifyTemplate }));
vi.mock('../../../src/shared/chat-configuration-change', () => ({ notifyChatConfigurationChanged_ACU: mocks.notifyChatConfig }));
vi.mock('../../../src/shared/settings-load-readiness', () => ({ isSettingsDeferredLoadPending_ACU: () => mocks.deferredSettingsPending }));
vi.mock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({ reconcileCurrentChatFillModeOnOpen_ACU: mocks.reconcileFillMode }));
vi.mock('../../../src/service/vector/summary-vector-index-storage-service', () => ({
  deleteSummaryVectorIndexExternal_ACU: mocks.deleteVector,
  cleanupUnreachableSummaryVectorIndexFiles_ACU: mocks.safeGc,
}));
vi.mock('../../../src/data/storage/vector-index-hot-cache', () => ({
  deleteSummaryVectorHotCacheByScope_ACU: mocks.clearHotCache,
  clearSummaryVectorFlushTasksByScope_ACU: mocks.clearFlushTasks,
}));
vi.mock('../../../src/service/worldbook/worldbook-service', () => ({
  isWorldbookApiAvailable_ACU: mocks.worldbookAvailable, getLorebookEntries_ACU: mocks.getEntries, deleteLorebookEntries_ACU: mocks.deleteEntries,
}));
vi.mock('../../../src/service/worldbook/injection-engine', () => ({ getInjectionTargetLorebook_ACU: mocks.getTarget }));
vi.mock('../../../src/shared/constants', () => ({ getImportStablePrefix_ACU: () => '外部导入-' }));
vi.mock('../../../src/shared/utils', () => ({ logDebug_ACU: vi.fn(), logWarn_ACU: vi.fn(), logError_ACU: vi.fn() }));

import { purgeCurrentChatDatabaseState_ACU } from '../../../src/service/chat/chat-database-purge';

beforeEach(() => {
  vi.clearAllMocks(); mocks.saveStrict.mockResolvedValue(undefined);
  mocks.chatIdentity = 'chat-1';
  mocks.chatKey = 'purge-chat-key';
  mocks.isolationKey = '';
  mocks.transaction.mockImplementation((_options: any, task: any) => task());
  mocks.deleteVector.mockResolvedValue(undefined); mocks.worldbookAvailable.mockReturnValue(false);
  mocks.getTarget.mockResolvedValue(null); mocks.getEntries.mockResolvedValue([]);
  mocks.clearHotCache.mockResolvedValue(undefined); mocks.clearFlushTasks.mockResolvedValue(undefined); mocks.safeGc.mockResolvedValue({ failedDeletes: [] });
  mocks.loadOrCreate.mockResolvedValue({ loaded: true, source: 'initialized' });
  mocks.reloadProvider.mockResolvedValue(undefined); mocks.sqliteMode.mockReturnValue(false);
  mocks.deferredSettingsPending = false;
  mocks.reconcileFillMode.mockResolvedValue({
    record: { recorded: true, mode: 'hybrid_algo' },
    readiness: { status: 'not_classic' },
    hybridAlgoReadiness: { status: 'ready' },
  });
});

describe('purgeCurrentChatDatabaseState_ACU', () => {
  it('清空全部消息（含用户首条）且保留正文和 qrf_plot 业务字段', async () => {
    mocks.chat = [
      { is_user: true, mes: '用户正文', qrf_plot: { keep: true }, TavernDB_ACU_Data: { sheet_0: {} }, TavernDB_ACU_ScopedConfig: {} },
      { is_user: false, mes: 'AI正文', TavernDB_ACU_IsolatedData: { a: { summaryVectorIndexManifest: { indexId: 'v1' } } }, TavernDB_ACU_LocalMessageAnchor: 'x' },
    ];
    const result = await purgeCurrentChatDatabaseState_ACU();
    expect(result).toMatchObject({ saved: true, clearedMessageCount: 2, removedMetadata: ['TavernDB_ACU_ScopedConfig'] });
    expect(mocks.chat[0]).toMatchObject({ mes: '用户正文', qrf_plot: { keep: true } });
    expect(mocks.chat[1]).toMatchObject({ mes: 'AI正文' });
    expect(mocks.saveStrict).toHaveBeenCalledTimes(1);
    expect(mocks.deleteVector).toHaveBeenCalledWith({ indexId: 'v1' });
    expect(mocks.clearRuntime).toHaveBeenCalledOnce();
  });

  it('严格保存失败时恢复消息字段并严格保存回滚状态', async () => {
    mocks.chat = [{ mes: '正文', TavernDB_ACU_Data: { sheet_0: {} } }];
    mocks.saveStrict.mockRejectedValueOnce(new Error('host down')).mockResolvedValueOnce(undefined);
    const result = await purgeCurrentChatDatabaseState_ACU();
    expect(result).toMatchObject({ saved: false, error: expect.stringContaining('已回滚并严格保存恢复状态') });
    expect(mocks.chat[0].TavernDB_ACU_Data).toEqual({ sheet_0: {} });
    expect(mocks.saveStrict).toHaveBeenCalledTimes(2);
    expect(mocks.restoreMetadata).toHaveBeenCalledTimes(1);
    expect(mocks.clearRuntime).not.toHaveBeenCalled();
  });

  it('向量清理失败仅产生 warning，不撤销成功保存', async () => {
    mocks.chat = [{ TavernDB_ACU_IsolatedData: { a: { summaryVectorIndexManifest: { indexId: 'v1' } } } }];
    mocks.deleteVector.mockRejectedValueOnce(new Error('disk locked'));
    const result = await purgeCurrentChatDatabaseState_ACU();
    expect(result.saved).toBe(true);
    expect(result.cleanupWarnings?.join(' ')).toContain('disk locked');
    expect(mocks.saveStrict).toHaveBeenCalledTimes(1);
  });

  it('只有镜像 frame、没有 legacy manifest 时仍收集 sourceTableKey 作为 GC scopeHint', async () => {
    mocks.chat = [{
      TavernDB_ACU_IsolatedData: {
        '': {
          storageFrame: {
            version: 2,
            summaryVectorIndexFrame: { sourceTableKey: 'sheet_summary' },
          },
        },
      },
    }];

    const result = await purgeCurrentChatDatabaseState_ACU();

    expect(result.saved).toBe(true);
    expect(mocks.deleteVector).not.toHaveBeenCalled();
    const scope = { chatKey: 'chat-1', isolationKey: 'default', sourceTableKey: 'sheet_summary' };
    expect(mocks.clearHotCache).toHaveBeenCalledWith(scope);
    expect(mocks.clearFlushTasks).toHaveBeenCalledWith(scope);
    expect(mocks.safeGc).toHaveBeenCalledWith({ scopeHints: [scope] });
  });

  it('成功保存后按 manifest scope 清理热缓存、flush task 并运行安全 GC', async () => {
    const manifest = { indexId: 'v1', chatKey: 'chat-1', isolationKey: 'tag-A', sourceTableKey: 'sheet_summary' };
    mocks.chat = [{ TavernDB_ACU_IsolatedData: { a: { summaryVectorIndexManifest: manifest } } }];

    const result = await purgeCurrentChatDatabaseState_ACU();

    expect(result.saved).toBe(true);
    const scope = { chatKey: 'chat-1', isolationKey: 'tag-A', sourceTableKey: 'sheet_summary' };
    expect(mocks.clearHotCache).toHaveBeenCalledWith(scope);
    expect(mocks.clearFlushTasks).toHaveBeenCalledWith(scope);
    expect(mocks.safeGc).toHaveBeenCalledWith({ scopeHints: [scope] });
  });

  it('manifest.isolationKey 为空串（默认槽位）时规范化为 default 并登记清理范围；缺失 isolationKey 时仍不登记', async () => {
    const defaultManifest = { indexId: 'v-default', chatKey: 'chat-1', isolationKey: '', sourceTableKey: 'sheet_summary' };
    mocks.chat = [{ TavernDB_ACU_IsolatedData: { '': { summaryVectorIndexManifest: defaultManifest } } }];

    const result = await purgeCurrentChatDatabaseState_ACU();

    expect(result.saved).toBe(true);
    const expectedScope = { chatKey: 'chat-1', isolationKey: 'default', sourceTableKey: 'sheet_summary' };
    expect(mocks.clearHotCache).toHaveBeenCalledWith(expectedScope);
    expect(mocks.clearFlushTasks).toHaveBeenCalledWith(expectedScope);
    expect(mocks.safeGc).toHaveBeenCalledWith({ scopeHints: [expectedScope] });

    // 未提供 isolationKey 的不完整 manifest 仍只删显式引用资源，不猜测 scope
    vi.clearAllMocks();
    mocks.saveStrict.mockResolvedValue(undefined);
    mocks.transaction.mockImplementation((_options: any, task: any) => task());
    mocks.deleteVector.mockResolvedValue(undefined);
    mocks.safeGc.mockResolvedValue({ failedDeletes: [] });
    mocks.loadOrCreate.mockResolvedValue({ loaded: true, source: 'initialized' });
    const incompleteManifest = { indexId: 'v-missing', chatKey: 'chat-1', sourceTableKey: 'sheet_summary' };
    mocks.chat = [{ TavernDB_ACU_IsolatedData: { '': { summaryVectorIndexManifest: incompleteManifest } } }];

    const incompleteResult = await purgeCurrentChatDatabaseState_ACU();
    expect(incompleteResult.saved).toBe(true);
    expect(mocks.deleteVector).toHaveBeenCalledWith(incompleteManifest);
    expect(mocks.clearHotCache).not.toHaveBeenCalled();
    expect(mocks.clearFlushTasks).not.toHaveBeenCalled();
    expect(mocks.safeGc).not.toHaveBeenCalled();
  });

  it('purge 成功后回落全局模板：先清 runtime 再 loadOrCreate，native 模式不 reloadStorageProvider，并广播模板变更', async () => {
    mocks.chat = [{ TavernDB_ACU_Data: { sheet_0: {} } }];
    const result = await purgeCurrentChatDatabaseState_ACU();
    expect(result.saved).toBe(true);
    expect(mocks.clearRuntime).toHaveBeenCalledOnce();
    expect(mocks.loadOrCreate).toHaveBeenCalledOnce();
    expect(mocks.loadOrCreate.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.clearRuntime.mock.invocationCallOrder[0]);
    expect(mocks.reloadProvider).not.toHaveBeenCalled();
    expect(result.cleanupWarnings || []).toEqual([]);
    expect(mocks.notifyTemplate).toHaveBeenCalledOnce();
  });

  it('SQLite 模式下回落时额外 reloadStorageProvider', async () => {
    mocks.chat = [{ TavernDB_ACU_Data: { sheet_0: {} } }];
    mocks.sqliteMode.mockReturnValue(true);
    const result = await purgeCurrentChatDatabaseState_ACU();
    expect(result.saved).toBe(true);
    expect(mocks.loadOrCreate).toHaveBeenCalledOnce();
    expect(mocks.reloadProvider).toHaveBeenCalledOnce();
  });

  it('SQLite 模式下 reloadStorageProvider 降级时纳入 cleanupWarnings 而不静默忽略', async () => {
    mocks.chat = [{ TavernDB_ACU_Data: { sheet_0: {} } }];
    mocks.sqliteMode.mockReturnValue(true);
    mocks.reloadProvider.mockResolvedValueOnce({ ok: false, degraded: true, failureCode: 'sqlite_fallback', error: 'wasm init failed' });
    const result = await purgeCurrentChatDatabaseState_ACU();
    expect(result.saved).toBe(true);
    expect(result.cleanupWarnings?.join(' ')).toContain('sqlite_fallback');
    expect(result.cleanupWarnings?.join(' ')).toContain('wasm init failed');
    expect(mocks.notifyTemplate).not.toHaveBeenCalled();
  });

  it('回落重建失败降级为 cleanupWarnings，不推翻已成功的 purge，也不广播模板变更', async () => {
    mocks.chat = [{ TavernDB_ACU_Data: { sheet_0: {} } }];
    mocks.loadOrCreate.mockRejectedValueOnce(new Error('template broken'));
    const result = await purgeCurrentChatDatabaseState_ACU();
    expect(result.saved).toBe(true);
    expect(result.cleanupWarnings?.join(' ')).toContain('template broken');
    expect(mocks.notifyTemplate).not.toHaveBeenCalled();
  });

  it('loadOrCreate 返回 loaded:false 时同样降级为 warning', async () => {
    mocks.chat = [{ TavernDB_ACU_Data: { sheet_0: {} } }];
    mocks.loadOrCreate.mockResolvedValueOnce({ loaded: false, source: 'initialized', error: 'no template' });
    const result = await purgeCurrentChatDatabaseState_ACU();
    expect(result.saved).toBe(true);
    expect(result.cleanupWarnings?.join(' ')).toContain('no template');
  });

  it('purge 失败（严格保存回滚）时不触发回落重建', async () => {
    mocks.chat = [{ mes: '正文', TavernDB_ACU_Data: { sheet_0: {} } }];
    mocks.saveStrict.mockRejectedValueOnce(new Error('host down')).mockResolvedValueOnce(undefined);
    const result = await purgeCurrentChatDatabaseState_ACU();
    expect(result.saved).toBe(false);
    expect(mocks.loadOrCreate).not.toHaveBeenCalled();
    expect(mocks.reloadProvider).not.toHaveBeenCalled();
  });

  describe('步骤 4D 跨聊天回滚与禁止对新聊天补偿保存', () => {
    it('保存等待期间原地复用数组切到新聊天（chatId 已变而 chatKey 未变）并保存失败时，不恢复 metadata 污染新聊天且不做补偿保存', async () => {
      const sharedChat: any[] = [
        { is_user: false, name: '艾莉丝', mes: '原聊天首楼', TavernDB_ACU_Data: { sheet_0: {} }, TavernDB_ACU_ScopedConfig: { version: 1 } },
      ];
      mocks.chat = sharedChat;
      const newChatSnapshot = [
        { is_user: false, name: '鲍勃', mes: '新聊天首楼', TavernDB_ACU_Data: { sheet_new: {} } },
      ];

      mocks.saveStrict.mockImplementationOnce(async () => {
        mocks.chatIdentity = 'chat-2';
        sharedChat.splice(0, sharedChat.length, ...structuredClone(newChatSnapshot));
        throw new Error('purge host down');
      });

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(false);
      expect(result.error).toContain('purge host down');
      expect(result.error).toContain('聊天已切换');
      expect(mocks.saveStrict).toHaveBeenCalledTimes(1);
      expect(mocks.restoreMetadata).not.toHaveBeenCalled();
      expect(sharedChat).toEqual(newChatSnapshot);
      expect(mocks.clearRuntime).not.toHaveBeenCalled();
      expect(mocks.loadOrCreate).not.toHaveBeenCalled();
    });

    it('仍在原聊天（含仅切换隔离标识）保存失败时，仍照常回滚内存与 metadata 并执行补偿保存', async () => {
      mocks.chat = [{ is_user: false, name: '艾莉丝', mes: '原聊天正文', TavernDB_ACU_Data: { sheet_0: {} } }];
      mocks.saveStrict.mockImplementationOnce(async () => {
        mocks.isolationKey = 'iso-switched';
        throw new Error('purge disk full');
      }).mockResolvedValueOnce(undefined);

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(false);
      expect(result.error).toContain('已回滚并严格保存恢复状态');
      expect(result.error).toContain('purge disk full');
      expect(mocks.chat[0].TavernDB_ACU_Data).toEqual({ sheet_0: {} });
      expect(mocks.restoreMetadata).toHaveBeenCalledTimes(1);
      expect(mocks.saveStrict).toHaveBeenCalledTimes(2);
    });

    it('保存成功后期间原地复用数组切到新聊天（chatId 已变而 chatKey 未变）时，不清空也不重建新聊天运行时', async () => {
      const sharedChat: any[] = [
        { is_user: false, name: '艾莉丝', mes: '原聊天首楼', TavernDB_ACU_Data: { sheet_0: {} } },
      ];
      mocks.chat = sharedChat;
      const newChatSnapshot = [
        { is_user: false, name: '鲍勃', mes: '新聊天首楼', TavernDB_ACU_Data: { sheet_new: {} } },
      ];

      mocks.saveStrict.mockImplementationOnce(async () => {
        mocks.chatIdentity = 'chat-2';
        sharedChat.splice(0, sharedChat.length, ...structuredClone(newChatSnapshot));
      });

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(true);
      expect(result.cleanupWarnings?.join(' ')).toContain('聊天已切换');
      expect(mocks.clearRuntime).not.toHaveBeenCalled();
      expect(mocks.loadOrCreate).not.toHaveBeenCalled();
      expect(mocks.reloadProvider).not.toHaveBeenCalled();
      expect(sharedChat).toEqual(newChatSnapshot);
    });

    it('B1：保存成功后在向量外置清理期间切到新聊天时，停止安全 GC、不删除新聊天世界书条目且不重建新聊天运行时', async () => {
      const sharedChat: any[] = [{
        is_user: false,
        name: '艾莉丝',
        mes: '原聊天首楼',
        TavernDB_ACU_IsolatedData: {
          '': {
            summaryVectorIndexManifest: { indexId: 'v1', chatKey: 'chat-1', isolationKey: 'default', sourceTableKey: 'sheet_summary' },
            storageFrame: { version: 2, summaryVectorIndexFrame: { sourceTableKey: 'sheet_mirror' } },
          },
        },
      }];
      mocks.chat = sharedChat;
      mocks.worldbookAvailable.mockReturnValue(true);
      mocks.getTarget.mockResolvedValue('new-chat-lorebook');
      mocks.getEntries.mockResolvedValue([{ uid: 101, comment: 'TavernDB-ACU-WrapperStart' }]);
      mocks.deleteVector.mockImplementationOnce(async () => {
        mocks.chatIdentity = 'chat-2';
        sharedChat.splice(0, sharedChat.length, { is_user: false, name: '鲍勃', mes: '新聊天首楼' });
      });

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(true);
      expect(result.cleanupWarnings?.join(' ')).toContain('聊天已切换');
      expect(mocks.clearHotCache).toHaveBeenCalledWith({ chatKey: 'chat-1', isolationKey: 'default', sourceTableKey: 'sheet_mirror' });
      expect(mocks.safeGc).not.toHaveBeenCalled();
      expect(mocks.getTarget).not.toHaveBeenCalled();
      expect(mocks.deleteEntries).not.toHaveBeenCalled();
      expect(mocks.loadOrCreate).not.toHaveBeenCalled();
      expect(mocks.reloadProvider).not.toHaveBeenCalled();
    });

    it('B1：保存成功后在读取世界书条目期间切到新聊天时，不删除新聊天绑定世界书条目且不重建新聊天运行时', async () => {
      const sharedChat: any[] = [{
        is_user: false,
        name: '艾莉丝',
        mes: '原聊天首楼',
        TavernDB_ACU_Data: { sheet_0: {} },
      }];
      mocks.chat = sharedChat;
      mocks.worldbookAvailable.mockReturnValue(true);
      mocks.getTarget.mockResolvedValue('shared-lorebook');
      mocks.getEntries.mockImplementationOnce(async () => {
        mocks.chatIdentity = 'chat-2';
        sharedChat.splice(0, sharedChat.length, { is_user: false, name: '鲍勃', mes: '新聊天首楼' });
        return [{ uid: 202, comment: 'TavernDB-ACU-WrapperStart' }];
      });

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(true);
      expect(result.cleanupWarnings?.join(' ')).toContain('聊天已切换');
      expect(mocks.deleteEntries).not.toHaveBeenCalled();
      expect(mocks.loadOrCreate).not.toHaveBeenCalled();
      expect(mocks.reloadProvider).not.toHaveBeenCalled();
    });

    it('B1：保存成功后在删除世界书条目返回期间切到新聊天时，外层不重建新聊天运行时', async () => {
      const sharedChat: any[] = [{
        is_user: false,
        name: '艾莉丝',
        mes: '原聊天首楼',
        TavernDB_ACU_Data: { sheet_0: {} },
      }];
      mocks.chat = sharedChat;
      mocks.worldbookAvailable.mockReturnValue(true);
      mocks.getTarget.mockResolvedValue('old-lorebook');
      mocks.getEntries.mockResolvedValue([{ uid: 303, comment: 'TavernDB-ACU-WrapperStart' }]);
      mocks.deleteEntries.mockImplementationOnce(async () => {
        mocks.chatIdentity = 'chat-2';
        sharedChat.splice(0, sharedChat.length, { is_user: false, name: '鲍勃', mes: '新聊天首楼' });
      });

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(true);
      expect(result.cleanupWarnings?.join(' ')).toContain('聊天已切换');
      expect(mocks.loadOrCreate).not.toHaveBeenCalled();
      expect(mocks.reloadProvider).not.toHaveBeenCalled();
    });

    it('B2：原聊天首次获得 chatId（空字符串变为有效值且首楼指纹一致）时前后判定统一，不再误判失败并丢空内存', async () => {
      mocks.chatIdentity = '';
      mocks.chatKey = '';
      mocks.chat = [{
        is_user: false,
        name: '艾莉丝',
        send_date: '2026-12-25 10:00',
        mes: '新聊天首楼正文',
        TavernDB_ACU_Data: { sheet_0: { name: '背包' } },
      }];
      mocks.setScope.mockImplementationOnce(() => {
        mocks.chatIdentity = 'chat-first-assigned-id';
      });

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(true);
      expect(mocks.saveStrict).toHaveBeenCalledTimes(1);
      expect(mocks.chat[0].TavernDB_ACU_Data).toBeUndefined();
    });

    it('B2：排队等锁期间原地复用数组切到新聊天时，零清空且不触碰新聊天 metadata 与保存', async () => {
      const sharedChat: any[] = [{
        is_user: false,
        name: '艾莉丝',
        mes: '原聊天首楼',
        TavernDB_ACU_Data: { sheet_0: { name: '原表' } },
      }];
      mocks.chat = sharedChat;
      const newChatSnapshot = [{
        is_user: false,
        name: '鲍勃',
        mes: '新聊天首楼',
        TavernDB_ACU_Data: { sheet_new: { name: '新表' } },
      }];
      mocks.transaction.mockImplementationOnce(async (_options: any, task: any) => {
        mocks.chatIdentity = 'chat-2';
        sharedChat.splice(0, sharedChat.length, ...structuredClone(newChatSnapshot));
        return task();
      });

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(false);
      expect(result.error).toContain('发生变化');
      expect(mocks.saveStrict).not.toHaveBeenCalled();
      expect(mocks.restoreMetadata).not.toHaveBeenCalled();
      expect(sharedChat).toEqual(newChatSnapshot);
    });

    it('B3 复核：回落全局模板加载返回期间切到新聊天时，不重载新聊天 SQLite 也不广播模板变更', async () => {
      const sharedChat: any[] = [{
        is_user: false,
        name: '艾莉丝',
        mes: '原聊天首楼',
        TavernDB_ACU_Data: { sheet_0: {} },
      }];
      mocks.chat = sharedChat;
      mocks.sqliteMode.mockReturnValue(true);
      mocks.loadOrCreate.mockImplementationOnce(async () => {
        mocks.chatIdentity = 'chat-2';
        sharedChat.splice(0, sharedChat.length, { is_user: false, name: '鲍勃', mes: '新聊天首楼' });
        return { loaded: false, source: 'empty', scopeChanged: true };
      });

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(true);
      expect(result.cleanupWarnings?.join(' ')).toContain('聊天已切换');
      expect(mocks.reloadProvider).not.toHaveBeenCalled();
      expect(mocks.reconcileFillMode).not.toHaveBeenCalled();
      expect(mocks.notifyTemplate).not.toHaveBeenCalled();
    });
  });

  describe('硬清空重建后填表模式自动对账', () => {
    it('硬清空重建空运行时后自动调用 reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true })', async () => {
      mocks.chat = [{ TavernDB_ACU_Data: { sheet_0: {} } }];
      mocks.sqliteMode.mockReturnValue(true);

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(true);
      expect(result.cleanupWarnings || []).toEqual([]);
      expect(mocks.reconcileFillMode).toHaveBeenCalledTimes(1);
      expect(mocks.reconcileFillMode).toHaveBeenCalledWith({ tableLoaded: true });
      expect(mocks.reconcileFillMode.mock.invocationCallOrder[0]).toBeGreaterThan(
        mocks.loadOrCreate.mock.invocationCallOrder[0],
      );
      expect(mocks.reconcileFillMode.mock.invocationCallOrder[0]).toBeGreaterThan(
        mocks.reloadProvider.mock.invocationCallOrder[0],
      );
      // reconcile 内部已记录并通知，不重复广播
      expect(mocks.notifyChatConfig).not.toHaveBeenCalled();
      expect(mocks.notifyTemplate).toHaveBeenCalledOnce();
    });

    it('对账抛错时 purge 仍成功并记录 warning，不推翻已提交清空', async () => {
      mocks.chat = [{ TavernDB_ACU_Data: { sheet_0: {} } }];
      mocks.reconcileFillMode.mockRejectedValueOnce(new Error('reconcile network error'));

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(true);
      expect(result.cleanupWarnings?.join(' ')).toContain('reconcile network error');
      expect(mocks.notifyChatConfig).toHaveBeenCalledWith('fill-mode');
      expect(mocks.notifyTemplate).toHaveBeenCalledOnce();
    });

    it('对账返回 hybridAlgoReadiness 或 readiness 为 failed 时 purge 仍成功并记录清晰 warning', async () => {
      mocks.chat = [{ TavernDB_ACU_Data: { sheet_0: {} } }];
      mocks.reconcileFillMode.mockResolvedValueOnce({
        record: { recorded: true, mode: 'hybrid_algo' },
        readiness: { status: 'not_classic' },
        hybridAlgoReadiness: { status: 'failed', reason: 'chronicle_not_found', error: '当前表格模板没有纪要表。' },
      });

      const hybridFailed = await purgeCurrentChatDatabaseState_ACU();
      expect(hybridFailed.saved).toBe(true);
      expect(hybridFailed.cleanupWarnings?.join(' ')).toContain('混合算法召回模式自动启用失败');
      expect(hybridFailed.cleanupWarnings?.join(' ')).toContain('当前表格模板没有纪要表');
      expect(mocks.notifyTemplate).toHaveBeenCalledTimes(1);

      mocks.chat = [{ TavernDB_ACU_Data: { sheet_0: {} } }];
      mocks.reconcileFillMode.mockResolvedValueOnce({
        record: { recorded: true, mode: 'classic' },
        readiness: { status: 'failed', reason: 'state_persist_failed', error: '经典状态保存失败' },
        hybridAlgoReadiness: { status: 'not_hybrid_algo' },
      });

      const classicFailed = await purgeCurrentChatDatabaseState_ACU();
      expect(classicFailed.saved).toBe(true);
      expect(classicFailed.cleanupWarnings?.join(' ')).toContain('经典表格自动启用失败');
      expect(classicFailed.cleanupWarnings?.join(' ')).toContain('经典状态保存失败');
    });

    it('重建中途切换聊天（SQLite 重载期间或对账期间）时不操作新聊天且不广播界面通知', async () => {
      const sharedChat: any[] = [{ is_user: false, name: '艾莉丝', mes: '原聊天首楼', TavernDB_ACU_Data: { sheet_0: {} } }];
      mocks.chat = sharedChat;
      mocks.sqliteMode.mockReturnValue(true);
      mocks.reloadProvider.mockImplementationOnce(async () => {
        mocks.chatIdentity = 'chat-2';
        sharedChat.splice(0, sharedChat.length, { is_user: false, name: '鲍勃', mes: '新聊天首楼' });
        return { ok: true, degraded: false };
      });

      const switchedBeforeReconcile = await purgeCurrentChatDatabaseState_ACU();
      expect(switchedBeforeReconcile.saved).toBe(true);
      expect(switchedBeforeReconcile.cleanupWarnings?.join(' ')).toContain('聊天已切换');
      expect(mocks.reconcileFillMode).not.toHaveBeenCalled();
      expect(mocks.notifyTemplate).not.toHaveBeenCalled();

      // 对账等待期间切换聊天：不广播界面通知
      vi.clearAllMocks();
      mocks.saveStrict.mockResolvedValue(undefined);
      mocks.transaction.mockImplementation((_options: any, task: any) => task());
      mocks.loadOrCreate.mockResolvedValue({ loaded: true, source: 'initialized' });
      mocks.sqliteMode.mockReturnValue(false);
      mocks.chatIdentity = 'chat-1';
      const sharedChat2: any[] = [{ is_user: false, name: '艾莉丝', mes: '原聊天首楼', TavernDB_ACU_Data: { sheet_0: {} } }];
      mocks.chat = sharedChat2;
      mocks.reconcileFillMode.mockImplementationOnce(async () => {
        mocks.chatIdentity = 'chat-3';
        sharedChat2.splice(0, sharedChat2.length, { is_user: false, name: '查理', mes: '新聊天首楼' });
        return { record: null, readiness: { status: 'pending', reason: 'chat_changed' }, hybridAlgoReadiness: { status: 'pending', reason: 'chat_changed' } };
      });

      const switchedDuringReconcile = await purgeCurrentChatDatabaseState_ACU();
      expect(switchedDuringReconcile.saved).toBe(true);
      expect(switchedDuringReconcile.cleanupWarnings?.join(' ')).toContain('聊天已切换');
      expect(mocks.notifyChatConfig).not.toHaveBeenCalled();
      expect(mocks.notifyTemplate).not.toHaveBeenCalled();
    });

    it('全局设置延迟加载未落定时跳过自动对账，但仍通知 fill-mode 配置刷新 UI', async () => {
      mocks.chat = [{ TavernDB_ACU_Data: { sheet_0: {} } }];
      mocks.deferredSettingsPending = true;

      const result = await purgeCurrentChatDatabaseState_ACU();

      expect(result.saved).toBe(true);
      expect(result.cleanupWarnings || []).toEqual([]);
      expect(mocks.reconcileFillMode).not.toHaveBeenCalled();
      expect(mocks.notifyChatConfig).toHaveBeenCalledWith('fill-mode');
      expect(mocks.notifyTemplate).toHaveBeenCalledOnce();
    });
  });
});
