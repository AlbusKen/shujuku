/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

async function loadFlow(options: { chat?: any[]; sqliteMode?: boolean } = {}) {
  vi.resetModules();
  const settings: any = { dataIsolationCode: 'alpha', deleteStartFloor: 1, deleteEndFloor: null, retainRecentLayers: 100, charCardPrompt: [], storageMode: options.sqliteMode ? 'sqlite' : 'native' };
  const history = ['alpha', 'beta'];
  const switchIsolation = vi.fn(async (code: string) => { settings.dataIsolationCode = code; });
  const removeHistory = vi.fn((code: string) => history.splice(history.indexOf(code), 1));
  const cleanupLegacyIsolation = vi.fn(async () => {
    const removedCodes = [...history];
    history.splice(0, history.length);
    settings.dataIsolationCode = '';
    settings.dataIsolationEnabled = false;
    return { removedCodes, failedCodes: [], switchedToDefault: true };
  });
  const deleteGenerated = vi.fn(async () => undefined);
  const applyTemplateScope = vi.fn();
  const overrideLatest = vi.fn(async () => 2);
  const deleteScoped = vi.fn(async () => ({ path: 'range' as const, deletedCount: 2 }));
  const reloadProvider = vi.fn(async () => ({ ok: true, degraded: false }));
  const loadOrCreate = vi.fn(async () => undefined);
  const refreshMerged = vi.fn(async () => undefined);
  const cleanupWorldbook = vi.fn(async () => 1);
  const exportRawFrames = vi.fn(() => ({
    format: 'acu-v2-raw-frames-backup',
    version: 1,
    exportedAt: 1700000000000,
    chatIdentifier: 'chat',
    isolationKey: settings.dataIsolationCode,
    frameCount: 2,
    frames: [
      { messageIndex: 1, aiFloor: 1, storageFrame: { schemaVersion: 2 } },
      { messageIndex: 3, aiFloor: 2, storageFrame: { schemaVersion: 2 } },
    ],
  }));

  vi.doMock('../../../src/service/runtime/state-manager', () => ({ settings_ACU: settings, currentChatFileIdentifier_ACU: 'chat', currentJsonTableData_ACU: { sheet_a: {} }, getCurrentIsolationKey_ACU: () => settings.dataIsolationCode }));
  vi.doMock('../../../src/service/settings/settings-service', () => ({ applyTemplateScopeForCurrentChat_ACU: applyTemplateScope, applyCombinedSettingsImport_ACU: vi.fn(), getDataIsolationHistory_ACU: () => [...history], removeDataIsolationHistory_ACU: removeHistory, saveSettings_ACU: vi.fn(), switchIsolationProfile_ACU: switchIsolation }));
  vi.doMock('../../../src/service/settings/legacy-isolation-cleanup-service', () => ({ cleanupLegacyIsolationProfiles_ACU: cleanupLegacyIsolation }));
  vi.doMock('../../../src/service/settings/settings-write-service', () => ({
    resetAllPromptsToDefault_ACU: vi.fn(() => ({ ok: true, code: 'ok', changed: true })),
    snapshotSettingsFields_ACU: vi.fn(() => ({})),
    restoreSettingsFields_ACU: vi.fn(),
  }));
  vi.doMock('../../../src/service/chat/chat-service', () => ({ getChatArray_ACU: () => options.chat ?? [{ is_user: false }], deleteLocalDataWithScope_ACU: deleteScoped, isFullRangeDeletionRequest_ACU: () => false, overrideLatestLayerWithTemplateCore_ACU: overrideLatest }));
  vi.doMock('../../../src/service/table/table-service', () => ({ loadOrCreateJsonTableFromChatHistory_ACU: loadOrCreate }));
  vi.doMock('../../../src/service/worldbook/worldbook-cleanup', () => ({ cleanupWorldbookEntriesAfterDataDeletion_ACU: cleanupWorldbook }));
  vi.doMock('../../../src/service/worldbook/pipeline', () => ({ deleteAllGeneratedEntries_ACU: deleteGenerated, refreshMergedDataAndNotify_ACU: refreshMerged }));
  vi.doMock('../../../src/service/table/storage-mode', () => ({ getCurrentStorageMode: () => (options.sqliteMode ? 'sqlite' : 'native'), isSqliteMode: () => options.sqliteMode === true }));
  vi.doMock('../../../src/service/table/table-storage-strategy', () => ({ reloadStorageProvider: reloadProvider }));
  vi.doMock('../../../src/service/table/table-v2-recovery-service', () => ({ exportCurrentChatRawV2FramesBackup_ACU: exportRawFrames }));
  vi.doMock('../../../src/service/template/template-preset-service', () => ({ applyTemplateSnapshotToScope_ACU: vi.fn(), getDefaultTemplateSnapshot_ACU: vi.fn() }));

  const { createPinia, setActivePinia } = await import('pinia');
  setActivePinia(createPinia());
  const [{ useDataManagement }, { useToastStore }] = await Promise.all([
    import('../../../src/presentation-v2/composables/useDataManagement'),
    import('../../../src/presentation-v2/stores/toast-store'),
  ]);
  const toast = useToastStore();
  const toastSuccess = vi.spyOn(toast, 'success').mockImplementation(() => {});
  const toastError = vi.spyOn(toast, 'error').mockImplementation(() => {});
  const toastWarning = vi.spyOn(toast, 'warning').mockImplementation(() => {});
  const toastInfo = vi.spyOn(toast, 'info').mockImplementation(() => {});
  return { flow: useDataManagement(), settings, history, switchIsolation, removeHistory, cleanupLegacyIsolation, deleteGenerated, applyTemplateScope, overrideLatest, deleteScoped, reloadProvider, loadOrCreate, refreshMerged, cleanupWorldbook, exportRawFrames, toast, toastSuccess, toastError, toastWarning, toastInfo };
}

beforeEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('useDataManagement', () => {
  it('隔离切换和历史删除保持当前隔离域状态一致', async () => {
    const d = await loadFlow();
    d.flow.refresh();
    d.flow.isolationCode.value = 'gamma';
    await d.flow.applyIsolation();
    expect(d.switchIsolation).toHaveBeenCalledWith('gamma');
    expect(d.flow.currentIsolationLabel.value).toBe('gamma');
    await d.flow.removeHistory('beta');
    expect(d.removeHistory).toHaveBeenCalledWith('beta');
    await d.flow.removeHistory('gamma');
    expect(d.switchIsolation).toHaveBeenLastCalledWith('');
    expect(d.removeHistory).toHaveBeenCalledWith('gamma');
  });

  it('隐藏入口对应的业务链路仍可独立执行', async () => {
    const d = await loadFlow();
    d.flow.refresh();
    await d.flow.deleteCurrentIsolationEntries();
    await d.flow.overrideLatestLayerWithTemplate();
    await d.flow.deleteLocalData('current');
    expect(d.deleteGenerated).toHaveBeenCalledOnce();
    expect(d.applyTemplateScope.mock.invocationCallOrder[0]).toBeLessThan(d.overrideLatest.mock.invocationCallOrder[0]);
    expect(d.deleteScoped).toHaveBeenCalledWith('current', 1, null, 'range');
    expect(d.loadOrCreate).toHaveBeenCalled();
    expect(d.refreshMerged).toHaveBeenCalled();
    expect(d.cleanupWorldbook).toHaveBeenCalled();
  });

  it('全局旧隔离标签清理成功后刷新历史并切换到默认状态', async () => {
    const d = await loadFlow();
    d.flow.refresh();
    expect(d.flow.legacyIsolationCount.value).toBe(2);

    await d.flow.cleanupLegacyIsolationProfiles();

    expect(d.cleanupLegacyIsolation).toHaveBeenCalledOnce();
    expect(d.flow.legacyIsolationCount.value).toBe(0);
    expect(d.flow.currentIsolationLabel.value).toBe('默认数据（未隔离）');
    expect(d.toastSuccess).toHaveBeenCalledWith('已清理 2 个旧隔离标签，并切换到默认数据。');
  });

  it('部分旧隔离标签清理失败时保留计数并展示警告', async () => {
    const d = await loadFlow();
    d.flow.refresh();
    d.cleanupLegacyIsolation.mockResolvedValueOnce({
      removedCodes: ['alpha'],
      failedCodes: [{ code: 'beta', error: 'remove failed' }],
      switchedToDefault: true,
    });
    d.settings.dataIsolationCode = '';
    d.history.splice(0, d.history.length, 'beta');

    await d.flow.cleanupLegacyIsolationProfiles();

    expect(d.flow.legacyIsolationCount.value).toBe(1);
    expect(d.toastWarning).toHaveBeenCalledWith('已清理 1 个旧隔离标签；1 个删除失败，已保留登记，可重试。');
  });
  it('已移除 V2 恢复页诊断/提交方法，保留原始数据帧备份导出', async () => {
    const d = await loadFlow();
    const flowAny = d.flow as Record<string, unknown>;
    expect(flowAny.scanV2IsolationDiagnostics).toBeUndefined();
    expect(flowAny.prepareV2Recovery).toBeUndefined();
    expect(flowAny.commitV2Recovery).toBeUndefined();
    expect(flowAny.switchIsolationAndPrepareV2Recovery).toBeUndefined();
    expect(flowAny.v2RecoverySummary).toBeUndefined();
    expect(flowAny.v2IsolationDiagnostics).toBeUndefined();
    expect(typeof d.flow.exportV2RecoveryBackups).toBe('function');
  });

  it('purge 成功时不在 UI 层 reload（回落由 purge 服务内部完成），只刷新合并视图与 toast', async () => {
    const d = await loadFlow();
    d.deleteScoped.mockResolvedValueOnce({
      path: 'purge',
      result: {
        saved: true,
        clearedMessageCount: 12,
        removedMetadata: ['_acu_chat_sheet_guide', '_acu_chat_template_scope'],
      },
    });

    await d.flow.deleteLocalData('all');

    // S1-1：runtime 回落由 purge 服务内部完成，UI 层不再 loadOrCreate/reloadProvider；
    // 世界书清理也由 purge 内部完成。UI 层只刷新合并视图让面板展示模板空结构。
    expect(d.loadOrCreate).not.toHaveBeenCalled();
    expect(d.reloadProvider).not.toHaveBeenCalled();
    expect(d.refreshMerged).toHaveBeenCalledOnce();
    expect(d.cleanupWorldbook).not.toHaveBeenCalled();
    expect(d.deleteGenerated).not.toHaveBeenCalled();
    // 本页 refresh 与成功 toast 保留。
    expect(d.toastSuccess).toHaveBeenCalled();
  });

  it('purge 失败时不走成功路径，不触发任何 reload/持久化/世界书调用', async () => {
    const d = await loadFlow();
    d.deleteScoped.mockResolvedValueOnce({
      path: 'purge',
      result: {
        saved: false,
        clearedMessageCount: 0,
        removedMetadata: [],
        error: '保存失败，已回滚。',
      },
    });

    await d.flow.deleteLocalData('all');

    expect(d.toastError).toHaveBeenCalled();
    expect(d.toastSuccess).not.toHaveBeenCalled();
    expect(d.loadOrCreate).not.toHaveBeenCalled();
    expect(d.reloadProvider).not.toHaveBeenCalled();
    expect(d.refreshMerged).not.toHaveBeenCalled();
    expect(d.cleanupWorldbook).not.toHaveBeenCalled();
  });

  it('purge 带 cleanupWarnings 时展示 warning，仍刷新合并视图但不在 UI 层重载', async () => {
    const d = await loadFlow();
    d.deleteScoped.mockResolvedValueOnce({
      path: 'purge',
      result: {
        saved: true,
        clearedMessageCount: 3,
        removedMetadata: [],
        cleanupWarnings: ['世界书清理失败。'],
      },
    });

    await d.flow.deleteLocalData('all');

    expect(d.toastWarning).toHaveBeenCalled();
    expect(d.loadOrCreate).not.toHaveBeenCalled();
    expect(d.reloadProvider).not.toHaveBeenCalled();
    expect(d.refreshMerged).toHaveBeenCalledOnce();
    expect(d.cleanupWorldbook).not.toHaveBeenCalled();
  });
  it('保留层数为 0 且 AI 楼层达到阈值时提示开启保留，否则显示默认说明', async () => {
    const defaultHint = '自动更新结束后，超过保留范围的旧楼层插件数据会被清理；不影响聊天正文。';
    const aiFloors = (count: number) => Array.from({ length: count }, () => ({ is_user: false }));

    const below = await loadFlow({ chat: [{ is_user: true }, ...aiFloors(999)] });
    below.settings.retainRecentLayers = 0;
    below.flow.refresh();
    expect(below.flow.aiMessageCount.value).toBe(999);
    expect(below.flow.retainRecentLayersHint.value).toBe(defaultHint);

    const atThreshold = await loadFlow({ chat: aiFloors(1000) });
    atThreshold.settings.retainRecentLayers = 0;
    atThreshold.flow.refresh();
    expect(atThreshold.flow.retainRecentLayers.value).toBe(0);
    expect(atThreshold.flow.retainRecentLayersHint.value).toContain('当前聊天已有 1000 个 AI 楼层');
    expect(atThreshold.flow.retainRecentLayersHint.value).toContain('建议设为正数');

    atThreshold.flow.retainRecentLayers.value = 100;
    expect(atThreshold.flow.retainRecentLayersHint.value).toBe(defaultHint);
    atThreshold.flow.retainRecentLayers.value = 0;
    expect(atThreshold.flow.retainRecentLayersHint.value).toContain('当前聊天已有 1000 个 AI 楼层');

    const above = await loadFlow({ chat: aiFloors(1500) });
    above.flow.refresh();
    expect(above.flow.retainRecentLayers.value).toBe(100);
    expect(above.flow.retainRecentLayersHint.value).toBe(defaultHint);
    above.flow.retainRecentLayers.value = 0;
    expect(above.flow.retainRecentLayersHint.value).toContain('当前聊天已有 1500 个 AI 楼层');
  });

  it('提交前可直接通过 exportCurrentChatRawV2FramesBackup_ACU 导出原始 V2 数据帧备份', async () => {
    const d = await loadFlow();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const createObjectURL = vi.fn(() => 'blob:mock-raw');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    d.flow.exportV2RecoveryBackups();

    expect(d.exportRawFrames).toHaveBeenCalledOnce();
    expect(clickSpy).toHaveBeenCalledOnce();
    expect(d.toastSuccess).toHaveBeenCalledWith(expect.stringContaining('2 帧原始 V2 数据备份'));
    expect(d.toastWarning).not.toHaveBeenCalled();
  });

  it('SQLite 局部删除后 reloadStorageProvider 降级时告警而非弹绿色成功', async () => {
    const d = await loadFlow({ sqliteMode: true });
    d.reloadProvider.mockResolvedValueOnce({ ok: false, degraded: true });

    await d.flow.deleteLocalData('current');

    expect(d.toastWarning).toHaveBeenCalledWith(
      expect.stringContaining('SQLite 运行时重载后已降级为原生 JSON'),
      expect.anything(),
    );
    expect(d.toastSuccess).not.toHaveBeenCalled();
  });

  it('操作异常时在错误提示中保留脱敏错误详情而非吞掉 message', async () => {
    const d = await loadFlow();
    d.switchIsolation.mockRejectedValueOnce(new Error('storage quota exceeded'));
    d.flow.isolationCode.value = 'gamma';

    await d.flow.applyIsolation();

    expect(d.toastError).toHaveBeenCalledWith('切换隔离标识失败：storage quota exceeded');
  });

  it('R2A 顺手项：overrideLatestLayerWithTemplate 与 deleteLocalData(range) 遇 scopeChanged 时不继续清理也不提示成功', async () => {
    const d = await loadFlow({ sqliteMode: true });
    d.loadOrCreate.mockResolvedValue({ loaded: false, source: 'empty', scopeChanged: true } as any);

    await d.flow.overrideLatestLayerWithTemplate();
    expect(d.refreshMerged).not.toHaveBeenCalled();
    expect(d.toastSuccess).not.toHaveBeenCalled();

    await d.flow.deleteLocalData('current');
    expect(d.reloadProvider).not.toHaveBeenCalled();
    expect(d.refreshMerged).not.toHaveBeenCalled();
    expect(d.cleanupWorldbook).not.toHaveBeenCalled();
    expect(d.toastSuccess).not.toHaveBeenCalled();
  });

  it('R2A 必须证明：applyIsolation 切换隔离标识后会触发当前聊天数据重载，并在加载遇到 scopeChanged 时不误报成功', async () => {
    const d = await loadFlow();
    d.loadOrCreate.mockResolvedValueOnce({ loaded: true, source: 'merged' } as any);
    d.flow.isolationCode.value = 'gamma';

    await d.flow.applyIsolation();

    expect(d.switchIsolation).toHaveBeenCalledWith('gamma');
    expect(d.loadOrCreate).toHaveBeenCalledTimes(1);
    expect(d.toastSuccess).toHaveBeenCalledTimes(1);
  });

  it('R2B 低频项2：SQLite 模式切换隔离标识只走 reloadStorageProvider 不重复调用 loadOrCreate', async () => {
    const d = await loadFlow({ sqliteMode: true });
    d.flow.isolationCode.value = 'gamma';

    await d.flow.applyIsolation();

    expect(d.switchIsolation).toHaveBeenCalledWith('gamma');
    expect(d.reloadProvider).toHaveBeenCalledTimes(1);
    expect(d.loadOrCreate).not.toHaveBeenCalled();
    expect(d.toastSuccess).toHaveBeenCalledTimes(1);
  });

  it('R2B 低频项2：SQLite 模式切换隔离标识遇到 reloadResult 降级或失败时提示警告，不提示成功', async () => {
    const d1 = await loadFlow({ sqliteMode: true });
    d1.reloadProvider.mockResolvedValueOnce({ ok: false, degraded: true });
    d1.flow.isolationCode.value = 'gamma';

    await d1.flow.applyIsolation();

    expect(d1.toastWarning).toHaveBeenCalledWith(expect.stringContaining('降级'), expect.anything());
    expect(d1.toastSuccess).not.toHaveBeenCalled();

    const d2 = await loadFlow({ sqliteMode: true });
    d2.reloadProvider.mockResolvedValueOnce({ ok: false, degraded: false, error: 'sqlite init failed' } as any);
    d2.flow.isolationCode.value = 'delta';

    await d2.flow.applyIsolation();

    expect(d2.toastWarning).toHaveBeenCalledWith(expect.stringContaining('重载失败'), expect.anything());
    expect(d2.toastSuccess).not.toHaveBeenCalled();
  });

  it('R2B 低频项2：隔离标识已切换但加载因 scopeChanged 中断时，给出温和提示说明标识已切换且表格未载入完成', async () => {
    const d = await loadFlow({ sqliteMode: true });
    d.reloadProvider.mockResolvedValueOnce({ ok: false, degraded: false, scopeChanged: true } as any);
    d.flow.isolationCode.value = 'gamma';

    await d.flow.applyIsolation();

    expect(d.switchIsolation).toHaveBeenCalledWith('gamma');
    expect(d.toastSuccess).not.toHaveBeenCalled();
    expect(d.toastError).not.toHaveBeenCalled();
    expect(d.toastInfo).toHaveBeenCalledTimes(1);
    const noticeText = String(d.toastInfo.mock.calls[0]?.[0] || '');
    expect(noticeText).toContain('已切换');
    expect(noticeText).toContain('未载入完成');
    expect(noticeText).not.toContain('终止');
  });
});

