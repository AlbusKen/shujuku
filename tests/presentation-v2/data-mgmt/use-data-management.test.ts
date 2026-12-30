/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

async function loadFlow(options: {
  chat?: any[];
  sqliteMode?: boolean;
  fillModeRecordStatus?: 'recorded' | 'absent' | 'invalid' | 'no_chat';
  deferredSettingsPending?: boolean;
} = {}) {
  vi.resetModules();
  const settings: any = { deleteStartFloor: 1, deleteEndFloor: null, retainRecentLayers: 100, charCardPrompt: [], storageMode: options.sqliteMode ? 'sqlite' : 'native' };
  const applyTemplateScope = vi.fn();
  const overrideLatest = vi.fn(async () => 2);
  const deleteScoped = vi.fn(async () => ({ path: 'range' as const, deletedCount: 2 }));
  const reloadProvider = vi.fn(async () => ({ ok: true, degraded: false }));
  const loadOrCreate = vi.fn(async () => undefined);
  const refreshMerged = vi.fn(async () => undefined);
  const cleanupWorldbook = vi.fn(async () => 1);
  const reconcileFillMode = vi.fn(async () => ({
    record: { recorded: true, mode: 'hybrid_algo' as const },
    readiness: { status: 'not_classic' as const },
    hybridAlgoReadiness: { status: 'ready' as const },
  }));
  const resolveFillMode = vi.fn(() => ({
    mode: 'hybrid_algo' as const,
    source: 'preferred' as const,
    recordStatus: options.fillModeRecordStatus ?? 'recorded',
    preferences: { preferences: { selectedMode: 'hybrid_algo' as const } },
  }));
  const exportRawFrames = vi.fn(() => ({
    format: 'acu-v2-raw-frames-backup',
    version: 1,
    exportedAt: 1700000000000,
    chatIdentifier: 'chat',
    isolationKey: '',
    frameCount: 2,
    frames: [
      { messageIndex: 1, aiFloor: 1, storageFrame: { schemaVersion: 2 } },
      { messageIndex: 3, aiFloor: 2, storageFrame: { schemaVersion: 2 } },
    ],
  }));

  vi.doMock('../../../src/service/runtime/state-manager', () => ({ settings_ACU: settings, currentChatFileIdentifier_ACU: 'chat', currentJsonTableData_ACU: { sheet_a: {} }, getCurrentIsolationKey_ACU: () => '' }));
  vi.doMock('../../../src/service/settings/settings-service', () => ({ applyTemplateScopeForCurrentChat_ACU: applyTemplateScope, applyCombinedSettingsImport_ACU: vi.fn(), saveSettings_ACU: vi.fn() }));
  vi.doMock('../../../src/service/settings/settings-write-service', () => ({
    resetAllPromptsToDefault_ACU: vi.fn(() => ({ ok: true, code: 'ok', changed: true })),
    snapshotSettingsFields_ACU: vi.fn(() => ({})),
    restoreSettingsFields_ACU: vi.fn(),
  }));
  vi.doMock('../../../src/service/chat/chat-service', () => ({ getChatArray_ACU: () => options.chat ?? [{ is_user: false }], deleteLocalDataWithScope_ACU: deleteScoped, isFullRangeDeletionRequest_ACU: () => false, overrideLatestLayerWithTemplateCore_ACU: overrideLatest }));
  vi.doMock('../../../src/service/table/table-service', () => ({ loadOrCreateJsonTableFromChatHistory_ACU: loadOrCreate }));
  vi.doMock('../../../src/service/worldbook/worldbook-cleanup', () => ({ cleanupWorldbookEntriesAfterDataDeletion_ACU: cleanupWorldbook }));
  vi.doMock('../../../src/service/worldbook/pipeline', () => ({ refreshMergedDataAndNotify_ACU: refreshMerged }));
  vi.doMock('../../../src/service/table/storage-mode', () => ({ getCurrentStorageMode: () => (options.sqliteMode ? 'sqlite' : 'native'), isSqliteMode: () => options.sqliteMode === true }));
  vi.doMock('../../../src/service/table/table-storage-strategy', () => ({ reloadStorageProvider: reloadProvider }));
  vi.doMock('../../../src/service/table/table-v2-recovery-service', () => ({ exportCurrentChatRawV2FramesBackup_ACU: exportRawFrames }));
  vi.doMock('../../../src/service/template/template-preset-service', () => ({ applyTemplateSnapshotToScope_ACU: vi.fn(), getDefaultTemplateSnapshot_ACU: vi.fn() }));
  vi.doMock('../../../src/shared/settings-load-readiness', () => ({ isSettingsDeferredLoadPending_ACU: () => options.deferredSettingsPending === true }));
  vi.doMock('../../../src/service/fill-mode/fill-mode-chat-record', () => ({ resolveCurrentChatFillMode_ACU: resolveFillMode }));
  vi.doMock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({ reconcileCurrentChatFillModeOnOpen_ACU: reconcileFillMode }));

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
  return { flow: useDataManagement(), settings, applyTemplateScope, overrideLatest, deleteScoped, reloadProvider, loadOrCreate, refreshMerged, cleanupWorldbook, exportRawFrames, reconcileFillMode, resolveFillMode, toast, toastSuccess, toastError, toastWarning, toastInfo };
}

beforeEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('useDataManagement', () => {
  it('已移除隔离切换、历史标识、配置档找回与旧隔离清理入口', async () => {
    const d = await loadFlow();
    const flowAny = d.flow as Record<string, unknown>;
    expect(flowAny.applyIsolation).toBeUndefined();
    expect(flowAny.recoverProfileCode).toBeUndefined();
    expect(flowAny.removeHistory).toBeUndefined();
    expect(flowAny.cleanupLegacyIsolationProfiles).toBeUndefined();
    expect(flowAny.deleteCurrentIsolationEntries).toBeUndefined();
    expect(flowAny.isolationCode).toBeUndefined();
    expect(flowAny.isolationHistory).toBeUndefined();
    expect(flowAny.profileRecoveryCodes).toBeUndefined();
  });

  it('隐藏入口对应的非隔离业务链路仍可独立执行', async () => {
    const d = await loadFlow();
    d.flow.refresh();
    await d.flow.overrideLatestLayerWithTemplate();
    await d.flow.deleteLocalData('current');
    expect(d.applyTemplateScope.mock.invocationCallOrder[0]).toBeLessThan(d.overrideLatest.mock.invocationCallOrder[0]);
    expect(d.deleteScoped).toHaveBeenCalledWith('current', 1, null, 'range');
    expect(d.loadOrCreate).toHaveBeenCalled();
    expect(d.refreshMerged).toHaveBeenCalled();
    expect(d.cleanupWorldbook).toHaveBeenCalled();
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
    d.overrideLatest.mockRejectedValueOnce(new Error('storage quota exceeded'));

    await d.flow.overrideLatestLayerWithTemplate();

    expect(d.toastError).toHaveBeenCalledWith('模板覆盖失败：storage quota exceeded');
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

  it('mode=current 全范围删除清空模式记录（recordStatus=absent）后自动对账，且在 loadOrCreate 之后、refreshMerged 之前执行', async () => {
    const d = await loadFlow({ fillModeRecordStatus: 'absent' });

    await d.flow.deleteLocalData('current');

    expect(d.reconcileFillMode).toHaveBeenCalledTimes(1);
    expect(d.reconcileFillMode).toHaveBeenCalledWith({ tableLoaded: true });
    expect(d.reconcileFillMode.mock.invocationCallOrder[0]).toBeGreaterThan(d.loadOrCreate.mock.invocationCallOrder[0]);
    expect(d.reconcileFillMode.mock.invocationCallOrder[0]).toBeLessThan(d.refreshMerged.mock.invocationCallOrder[0]);
    expect(d.cleanupWorldbook).toHaveBeenCalledOnce();
    expect(d.toastSuccess).toHaveBeenCalledOnce();
  });

  it('局部删除保留模式记录（recordStatus=recorded）时不重复调用自动对账', async () => {
    const d = await loadFlow({ fillModeRecordStatus: 'recorded' });

    await d.flow.deleteLocalData('current');

    expect(d.reconcileFillMode).not.toHaveBeenCalled();
    expect(d.refreshMerged).toHaveBeenCalledOnce();
    expect(d.toastSuccess).toHaveBeenCalledOnce();
  });

  it('范围删除后自动对账抛错只打告警，不中断刷新、世界书清理与成功收尾', async () => {
    const d = await loadFlow({ fillModeRecordStatus: 'absent' });
    d.reconcileFillMode.mockRejectedValueOnce(new Error('fill mode reconcile error'));

    await d.flow.deleteLocalData('current');

    expect(d.reconcileFillMode).toHaveBeenCalledTimes(1);
    expect(d.refreshMerged).toHaveBeenCalledOnce();
    expect(d.cleanupWorldbook).toHaveBeenCalledOnce();
    expect(d.toastSuccess).toHaveBeenCalledOnce();
    expect(d.toastError).not.toHaveBeenCalled();
  });
});

