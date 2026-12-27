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
  const scan = vi.fn(async () => [{ isolationKey: 'alpha', status: 'ok', requiresConfirmation: false, message: 'ok', isCurrentIsolation: true }]);
  const prepare = vi.fn(async () => ({ planId: 'plan-1', status: 'recoverable_orphan_data_replace', isolationKey: 'alpha', requiresConfirmation: true, message: 'recover' }));
  const commit = vi.fn(async () => ({ status: 'committed', planId: 'plan-1' }));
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
  vi.doMock('../../../src/service/table/table-v2-recovery-service', () => ({ scanV2IsolationDiagnostics_ACU: scan, prepareV2Recovery_ACU: prepare, commitPreparedV2Recovery_ACU: commit, exportCurrentChatRawV2FramesBackup_ACU: exportRawFrames }));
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
  return { flow: useDataManagement(), settings, history, switchIsolation, removeHistory, cleanupLegacyIsolation, deleteGenerated, applyTemplateScope, overrideLatest, deleteScoped, reloadProvider, loadOrCreate, refreshMerged, cleanupWorldbook, scan, prepare, commit, exportRawFrames, toast, toastSuccess, toastError, toastWarning };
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
  it('V2 诊断与恢复只透传服务端冻结的 planId 和确认值', async () => {
    const d = await loadFlow();
    await d.flow.scanV2IsolationDiagnostics();
    expect(d.scan).toHaveBeenCalledOnce();
    expect(d.prepare).not.toHaveBeenCalled();
    expect(d.flow.v2IsolationDiagnostics.value).toHaveLength(1);

    await d.flow.prepareV2Recovery();
    await d.flow.commitV2Recovery({ confirmOrphanDataReplace: true });
    expect(d.prepare).toHaveBeenCalledOnce();
    expect(d.commit).toHaveBeenCalledWith('plan-1', { confirmOrphanDataReplace: true });

    // 兼容回放固化 plan：确认位按原样透传，不由 UI 层推断。
    d.prepare.mockResolvedValueOnce({
      planId: 'plan-compat', status: 'recoverable_compat_tolerant_replay', isolationKey: 'alpha',
      requiresConfirmation: true, message: '身份归并=sheet_a→sheet_b',
    });
    await d.flow.prepareV2Recovery();
    await d.flow.commitV2Recovery({ confirmOrphanDataReplace: false, confirmCompatTolerantFixation: true });
    expect(d.commit).toHaveBeenLastCalledWith('plan-compat', { confirmOrphanDataReplace: false, confirmCompatTolerantFixation: true });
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

  it('V2 诊断返回 healthy 时弹 success 而非 warning', async () => {
    const d = await loadFlow();
    d.prepare.mockResolvedValueOnce({
      status: 'healthy',
      isolationKey: 'alpha',
      requiresConfirmation: false,
      message: '当前 V2 数据健康，无需恢复。',
    });

    await d.flow.prepareV2Recovery();

    expect(d.toastSuccess).toHaveBeenCalledWith('当前 V2 数据健康，无需恢复。');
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

  it('切换配置档成功后刷新 independentModulesStore 与 devOptionsStore 镜像', async () => {
    const d = await loadFlow();
    const [{ useIndependentModulesStore }, { useDevOptionsStore }] = await Promise.all([
      import('../../../src/presentation-v2/stores/independent-modules-store'),
      import('../../../src/presentation-v2/stores/dev-options-store'),
    ]);
    const modulesStore = useIndependentModulesStore();
    const devOptionsStore = useDevOptionsStore();
    expect(modulesStore.enabled.developer).toBe(false);
    expect(devOptionsStore.developerOptionsEnabled).toBe(false);

    d.switchIsolation.mockImplementationOnce(async (code: string) => {
      d.settings.dataIsolationCode = code;
      d.settings.independentModules = {
        schemaVersion: 1,
        migratedFromLegacy: true,
        enabled: {
          agent: true,
          continuation: false,
          worldSimulation: true,
          externalImport: false,
          contentReplace: false,
          deskPet: true,
          sqlConsole: false,
          developer: true,
        },
      };
    });

    d.flow.isolationCode.value = 'beta';
    await d.flow.applyIsolation();

    expect(modulesStore.enabled.agent).toBe(true);
    expect(modulesStore.enabled.worldSimulation).toBe(true);
    expect(modulesStore.enabled.developer).toBe(true);
    expect(devOptionsStore.developerOptionsEnabled).toBe(true);
  });
});

