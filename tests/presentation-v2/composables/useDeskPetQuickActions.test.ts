/**
 * 桌宠动作菜单快捷动作：检测配置、跳转日志/表格编辑器、一键追平（规划 → 内联确认 → 执行）。
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';

async function waitForCondition(predicate: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error(`等待条件超时：${label}`);
}

const plan = {
  targetAiFloor: 5,
  targetMessageIndex: 4,
  waves: [{
    startAiFloor: 3,
    endAiFloor: 5,
    messageIndices: [3, 4],
    sheetKeys: ['sheet_0', 'sheet_1'],
    groups: [{
      key: 'group-1',
      groupId: 1,
      batchSize: 2,
      sheetKeys: ['sheet_0', 'sheet_1'],
      requestOptions: null,
      updateMode: 'append',
      executionKind: 'standard' as const,
    }],
  }],
  planSignature: 'signature',
};

let runtimeKeys = ['sheet_0', 'sheet_1'];
let runtimeReady = true;
let currentFillMode: 'classic' | 'vector' | 'llm' | 'crossfire' | 'hybrid_algo' = 'hybrid_algo';
let prepareResult: any;
let orchestrateResult: any;
let orchestrateGate: Promise<void> | null = null;
let prepareGate: Promise<void> | null = null;

async function importQuickActions() {
  vi.resetModules();
  const openAcuV2App = vi.fn(async () => undefined);
  const getAcuV2PiniaForBridge = vi.fn(() => ({}) as any);
  const setActivePage = vi.fn();
  const openVisualizerSurface_ACU = vi.fn(async () => true);
  const refreshMergedDataAndNotify_ACU = vi.fn(async () => undefined);
  const prepareManualCatchUpPlan_ACU = vi.fn(async () => {
    if (prepareGate) await prepareGate;
    return prepareResult;
  });
  const orchestrateManualCatchUp_ACU = vi.fn(async () => {
    if (orchestrateGate) await orchestrateGate;
    return orchestrateResult;
  });
  const getActiveTemplatePresetMeta_ACU = vi.fn(() => ({
    presetName: '默认预设',
    displayName: '默认预设',
    mode: 'global',
    scope: 'global',
    scopeLabel: '全局',
  }));
  const settings: any = {
    independentModules: { enabled: { deskPet: true } },
    skipUpdateFloors: 0,
    autoUpdateEnabled: true,
    autoUpdateFrequency: 1,
    autoUpdateThreshold: 3,
    defaultApiPresetName: '填表预设',
    apiPresets: [
      {
        name: '填表预设',
        apiMode: 'custom',
        tavernProfile: '',
        apiConfig: { url: '', apiKey: '', model: '', useMainApi: true },
      },
      {
        name: '专用填表预设',
        apiMode: 'custom',
        tavernProfile: '',
        apiConfig: { url: 'https://api.example.com/v1', apiKey: 'sk-secret-1234567890', model: 'gpt-4.1', useMainApi: false, sendViaTavern: true },
      },
    ],
    plotSettings: { enabled: true },
    plotApiPreset: '专用填表预设',
    worldbookConfig: { injectionTarget: 'character', source: 'character', manualSelection: [] },
    characterSettings: {},
  };
  settings.skipUpdateFloors = 0;

  vi.doMock('../../../src/service/table/update-orchestrator', () => ({
    prepareManualCatchUpPlan_ACU,
    orchestrateManualCatchUp_ACU,
  }));
  vi.doMock('../../../src/service/settings/settings-readers', () => ({
    getCurrentTableDisplayData_ACU: vi.fn(() => ({ sheet_0: {}, sheet_1: {} })),
    hasRuntimeTableData_ACU: vi.fn(() => runtimeReady),
  }));
  vi.doMock('../../../src/service/template/chat-scope', () => ({
    getSortedSheetKeys_ACU: vi.fn(() => runtimeKeys.slice()),
  }));
  vi.doMock('../../../src/service/worldbook/pipeline', () => ({ refreshMergedDataAndNotify_ACU }));
  vi.doMock('../../../src/service/template/template-preset-service', () => ({ getActiveTemplatePresetMeta_ACU }));
  const runtime = {
    settings_ACU: settings,
    currentChatFileIdentifier_ACU: 'chat-a',
    currentJsonTableData_ACU: { sheet_0: { name: '背包' }, sheet_1: { name: '角色' } },
    getCurrentIsolationKey_ACU: () => '',
  };
  vi.doMock('../../../src/service/runtime/state-manager', () => runtime);
  vi.doMock('../../../src/service/fill-mode/fill-mode-chat-record', () => ({
    resolveCurrentChatFillMode_ACU: () => ({ mode: currentFillMode, source: 'chat', recordStatus: 'recorded' }),
  }));
  vi.doMock('../../../src/service/fill-mode/fill-mode-gate', () => ({
    evaluatePlotPermissionForCurrentChat_ACU: () => ({
      allowed: currentFillMode === 'llm' || currentFillMode === 'crossfire',
      reason: currentFillMode === 'llm' || currentFillMode === 'crossfire' ? 'allowed' : 'fill_mode_no_plot',
      behavior: null,
    }),
  }));
  vi.doMock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({
    getClassicReadinessForCurrentChat_ACU: () => ({ status: 'ready' }),
    getHybridAlgoReadinessForCurrentChat_ACU: () => ({ status: 'ready' }),
  }));
  vi.doMock('../../../src/service/fill-mode/recall-tag-health', () => ({
    inspectHybridAlgoRecallTagHealth_ACU: () => ({
      available: true,
      chronicleSheetName: '纪要表',
      hasRecallTagColumn: true,
      totalRows: 5,
      validCount: 5,
      missingCount: 0,
    }),
  }));
  vi.doMock('../../../src/presentation-v2/bootstrap/mount', () => ({ openAcuV2App, getAcuV2PiniaForBridge }));
  vi.doMock('../../../src/presentation-v2/surfaces/visualizer/open-visualizer-surface', () => ({ openVisualizerSurface_ACU }));
  vi.doMock('../../../src/presentation-v2/stores/router-store', () => ({ useRouterStore: () => ({ setActivePage }) }));

  const { useDeskPetQuickActions } = await import('../../../src/presentation-v2/composables/useDeskPetQuickActions');
  const { __resetNoticeHubForTests_ACU, getNoticeHubSnapshot_ACU, beginNoticeTask_ACU, notifyNoticeSettingsChanged_ACU } = await import('../../../src/shared/notice-hub');
  const {
    clearLastHybridAlgoRecallDiagnostic_ACU,
    setLastHybridAlgoRecallDiagnostic_ACU,
  } = await import('../../../src/service/hybrid-algo-recall/runtime');
  const {
    clearLastVectorTableRecallDiagnostic_ACU,
    setLastVectorTableRecallDiagnostic_ACU,
  } = await import('../../../src/service/vector/summary-vector-index-recall-status');
  const { notifyChatConfigurationChanged_ACU } = await import('../../../src/shared/chat-configuration-change');
  const { notifyChatRuntimeReloaded_ACU } = await import('../../../src/shared/chat-runtime-reload-signal');
  const { notifyTableDataUpdated_ACU } = await import('../../../src/shared/table-data-update-signal');
  __resetNoticeHubForTests_ACU();
  clearLastHybridAlgoRecallDiagnostic_ACU();
  clearLastVectorTableRecallDiagnostic_ACU();
  const scope = effectScope();
  let actions: ReturnType<typeof useDeskPetQuickActions> | null = null;
  scope.run(() => {
    actions = useDeskPetQuickActions();
  });
  return {
    actions: actions!,
    runtime,
    scope,
    openAcuV2App,
    setActivePage,
    openVisualizerSurface_ACU,
    orchestrateManualCatchUp_ACU,
    getNoticeHubSnapshot_ACU,
    beginNoticeTask_ACU,
    setLastHybridAlgoRecallDiagnostic_ACU,
    clearLastHybridAlgoRecallDiagnostic_ACU,
    setLastVectorTableRecallDiagnostic_ACU,
    clearLastVectorTableRecallDiagnostic_ACU,
    notifyChatConfigurationChanged_ACU,
    notifyChatRuntimeReloaded_ACU,
    notifyNoticeSettingsChanged_ACU,
    notifyTableDataUpdated_ACU,
  };
}

beforeEach(() => {
  runtimeKeys = ['sheet_0', 'sheet_1'];
  runtimeReady = true;
  currentFillMode = 'hybrid_algo';
  orchestrateGate = null;
  prepareGate = null;
  prepareResult = { success: true, plan };
  orchestrateResult = { success: true, outcome: 'complete', committedBucketCount: 2, dataCommitted: true };
  vi.resetModules();
});

describe('useDeskPetQuickActions', () => {
  it('检测配置返回脱敏分组与去重 API 明细，按当前模式与开关派生，并支持一键复制脱敏报告', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const { actions, scope } = await importQuickActions();
    const view = actions.configInspection.value;
    expect(view.coreSection.title).toBe('基础与开关');
    expect(view.fillModeSection.title).toBe('填表模式');
    expect(view.worldbookSection.title).toBe('世界书读写');
    expect(view.coreSection.fields.find(f => f.id === 'template')?.value).toContain('默认预设（全局）');
    expect(view.apiBindings.find(b => b.id === 'api-table')?.value).toBe('跟随默认（填表预设）');
    expect(view.apiPresets).toHaveLength(1);
    expect(view.apiPresets[0].connectionType).toBe('酒馆主 API');
    // 混合算法模式下不显示剧情推进 API
    expect(view.apiBindings.find(b => b.id === 'api-plot')).toBeUndefined();

    const copied = await actions.copyConfigReport();
    expect(copied).toBe(true);
    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedText = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(copiedText).toContain('已自动脱敏');
    expect(copiedText).toContain('API 工具调用');
    expect(copiedText).not.toContain('sk-secret-1234567890');
    expect(copiedText).not.toContain('https://api.example.com');
    scope.stop();
  });

  it.each(['专用填表预设', '失效预设'])('配置检测优先显示填表专用 API：%s', async name => {
    const { actions, scope, runtime } = await importQuickActions();
    runtime.settings_ACU.tableApiPreset = name;
    actions.detect();
    const view = actions.configInspection.value;
    const tableBinding = view.apiBindings.find(item => item.id === 'api-table');
    if (name === '专用填表预设') {
      expect(tableBinding?.value).toBe('专用填表预设');
      expect(tableBinding?.tone).toBe('neutral');
      expect(view.apiPresets[0]?.modelLabel).toBe('gpt-4.1');
      expect(view.apiPresets[0]?.sendViaLabel).toBe('酒馆转发');
    } else {
      expect(tableBinding?.value).toBe('失效预设（预设已失效）');
      expect(tableBinding?.tone).toBe('error');
    }
    scope.stop();
  });

  it('一键追平先规划并给出内联确认，确认后用同一批表执行并播报结果', async () => {
    const { actions, scope, orchestrateManualCatchUp_ACU, getNoticeHubSnapshot_ACU } = await importQuickActions();

    await actions.requestCatchUp();
    await waitForCondition(() => actions.confirm.value !== null, '追平确认卡');
    expect(actions.confirm.value?.title).toBe('补齐还没填的内容');
    expect(actions.confirm.value?.message).toContain('2 张表');
    expect(actions.confirm.value?.message).toContain('第 3~5 条 AI 回复');

    actions.acceptCatchUp();
    await waitForCondition(() => getNoticeHubSnapshot_ACU().notices.length > 0, '追平结果通知');
    expect(orchestrateManualCatchUp_ACU).toHaveBeenCalledTimes(1);
    const call = orchestrateManualCatchUp_ACU.mock.calls[0] as any[];
    expect(call[0]).toEqual(['sheet_0', 'sheet_1']);
    expect(call[2].executionSnapshot).toEqual({ sheetKeys: ['sheet_0', 'sheet_1'] });
    expect(call[2].confirmedPlan).toBeTruthy();
    expect(typeof call[2].confirmV2Recovery).toBe('function');
    expect(getNoticeHubSnapshot_ACU().notices[0].text).toContain('共写入 2 段');
    expect(getNoticeHubSnapshot_ACU().tasks).toHaveLength(0);
    scope.stop();
  });

  it('桌宠追平遇到需确认的 V2 恢复时展示内联确认卡，确认与取消均正确返回布尔值', async () => {
    const { actions, scope, orchestrateManualCatchUp_ACU } = await importQuickActions();
    let capturedConfirmResult: boolean | null = null;
    orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      capturedConfirmResult = await opts.confirmV2Recovery({
        planId: 'plan-backup',
        status: 'recoverable_from_recovery_backup',
        isolationKey: '',
        sourceMessageIndex: 0,
        affectedSheetKeys: ['sheet_0'],
        requiresConfirmation: false,
        message: '从旧备份重建修复根。',
      });
      return { success: false, outcome: 'blocked', committedBucketCount: 0, dataCommitted: false, error: '已取消' };
    });

    await actions.requestCatchUp();
    await waitForCondition(() => actions.confirm.value !== null, '追平确认卡');
    actions.acceptCatchUp();
    await waitForCondition(() => actions.confirm.value?.title === '确认从旧备份还原表格历史', '内联恢复确认卡');
    actions.cancelCatchUp();
    await waitForCondition(() => capturedConfirmResult !== null, '取消回调结果');
    expect(capturedConfirmResult).toBe(false);
    scope.stop();
  });

  it('运行时就绪失败时只提示，不生成确认卡', async () => {
    const { actions, scope, getNoticeHubSnapshot_ACU } = await importQuickActions();
    runtimeReady = false;
    await actions.requestCatchUp();
    expect(actions.confirm.value).toBeNull();
    expect(getNoticeHubSnapshot_ACU().notices[0].text).toContain('表格还没加载好');
    scope.stop();
  });

  it('确认期间运行时表集合变化时 fail-closed 取消执行', async () => {
    const { actions, scope, orchestrateManualCatchUp_ACU, getNoticeHubSnapshot_ACU } = await importQuickActions();
    await actions.requestCatchUp();
    await waitForCondition(() => actions.confirm.value !== null, '追平确认卡');
    runtimeKeys = ['sheet_0'];
    actions.acceptCatchUp();
    await waitForCondition(() => getNoticeHubSnapshot_ACU().notices.length > 0, '取消提示');
    expect(orchestrateManualCatchUp_ACU).not.toHaveBeenCalled();
    expect(getNoticeHubSnapshot_ACU().notices[0].text).toContain('确认期间表格有变化');
    scope.stop();
  });

  it('执行中被终止时播报保留的已写入内容，并恢复空闲状态', async () => {
    let release!: () => void;
    orchestrateGate = new Promise<void>(resolve => { release = resolve; });
    orchestrateResult = { success: false, outcome: 'stopped', committedBucketCount: 1, dataCommitted: false };
    const { actions, scope, getNoticeHubSnapshot_ACU } = await importQuickActions();
    await actions.requestCatchUp();
    await waitForCondition(() => actions.confirm.value !== null, '追平确认卡');
    actions.acceptCatchUp();
    await waitForCondition(() => actions.busy.value && getNoticeHubSnapshot_ACU().tasks.length > 0, '追平任务气泡');
    expect(actions.busy.value).toBe(true);
    release();
    await waitForCondition(() => !actions.busy.value, '追平结束');
    expect(getNoticeHubSnapshot_ACU().notices[0].text).toContain('已经写好的 1 段保留了');
    scope.stop();
  });

  it.each(['close', 'dispose'])('规划期间 %s 后迟到结果不恢复确认卡', async action => {
    let release!: () => void;
    prepareGate = new Promise<void>(resolve => { release = resolve; });
    const { actions, scope, orchestrateManualCatchUp_ACU } = await importQuickActions();
    const pending = actions.requestCatchUp();
    expect(actions.busy.value).toBe(true);
    if (action === 'close') actions.cancelCatchUp();
    else scope.stop();
    release();
    await pending;
    expect(actions.confirm.value).toBeNull();
    actions.acceptCatchUp();
    expect(orchestrateManualCatchUp_ACU).not.toHaveBeenCalled();
    scope.stop();
  });

  it.each(['planning', 'confirmation'])('%s 期间切换同表键聊天后拒绝旧计划', async phase => {
    let release!: () => void;
    if (phase === 'planning') prepareGate = new Promise<void>(resolve => { release = resolve; });
    const { actions, scope, runtime, orchestrateManualCatchUp_ACU } = await importQuickActions();
    const pending = actions.requestCatchUp();
    if (phase === 'confirmation') await pending;
    runtime.currentChatFileIdentifier_ACU = 'chat-b';
    if (phase === 'planning') release();
    await pending;
    actions.acceptCatchUp();
    expect(actions.confirm.value).toBeNull();
    expect(orchestrateManualCatchUp_ACU).not.toHaveBeenCalled();
    scope.stop();
  });

  it('确认期间其他入口开始追平时拒绝重复执行', async () => {
    const { actions, scope, orchestrateManualCatchUp_ACU, beginNoticeTask_ACU } = await importQuickActions();
    await actions.requestCatchUp();
    const running = beginNoticeTask_ACU('手动追平', { detail: '正在填表…' });
    actions.acceptCatchUp();
    expect(orchestrateManualCatchUp_ACU).not.toHaveBeenCalled();
    expect(actions.confirm.value).toBeNull();
    running.end();
    scope.stop();
  });

  it('已有追平任务在别处进行时拒绝重复启动', async () => {
    const { actions, scope, getNoticeHubSnapshot_ACU, beginNoticeTask_ACU } = await importQuickActions();
    const running = beginNoticeTask_ACU('手动追平', { detail: '正在填表…' });
    await actions.requestCatchUp();
    expect(actions.confirm.value).toBeNull();
    expect(getNoticeHubSnapshot_ACU().notices[0].text).toContain('已经有一次补填在进行中');
    running.end();
    scope.stop();
  });

  it('打开日志切到高级工具页，打开表格编辑器走可视化入口', async () => {
    const { actions, scope, openAcuV2App, setActivePage, openVisualizerSurface_ACU } = await importQuickActions();
    actions.openLogs();
    await waitForCondition(() => setActivePage.mock.calls.length > 0, '日志页跳转');
    expect(openAcuV2App).toHaveBeenCalled();
    expect(setActivePage).toHaveBeenCalledWith('advanced-tools');

    actions.openVisualizer();
    await waitForCondition(() => openVisualizerSurface_ACU.mock.calls.length > 0, '编辑器入口');
    expect(openVisualizerSurface_ACU).toHaveBeenCalledWith({ source: 'v2-shell' });
    scope.stop();
  });

  it('最新召回记录仅在混合算法或向量表格模式下显示，按模式与聊天作用域隔离', async () => {
    const {
      actions,
      runtime,
      scope,
      setLastHybridAlgoRecallDiagnostic_ACU,
      clearLastHybridAlgoRecallDiagnostic_ACU,
      setLastVectorTableRecallDiagnostic_ACU,
      clearLastVectorTableRecallDiagnostic_ACU,
      notifyChatConfigurationChanged_ACU,
    } = await importQuickActions();

    expect(actions.latestRecall.value?.status).toBe('empty');
    expect(actions.latestRecall.value?.hint).toBe('暂无');

    const baseTime = Date.now();
    setLastHybridAlgoRecallDiagnostic_ACU({
      timestamp: baseTime,
      mode: 'normal',
      belowThreshold: false,
      totalRowCount: 15,
      selectedCount: 2,
      blueLightCount: 2,
      elapsedMs: 3.4,
      queryText: '去找林默核对货单',
      chatFileIdentifier: 'chat-a',
      isolationKey: '',
      selectedIndexCodes: ['AM0003', 'AM0014'],
      selectedRowIds: ['3', '14'],
      recentFixedRowIds: ['14'],
      rankedRowIds: ['3'],
      selectedItems: [
        {
          rowId: '14',
          indexCode: 'AM0014',
          timeSpan: '2026-03-16 10:00',
          location: '茶馆',
          summary: '茶馆约定午后见面',
          chronicleText: '林默与主角在茶馆约定午后核对货单。',
          finalScore: 0.42,
          selectionReason: 'recent_fixed',
        },
        {
          rowId: '3',
          indexCode: 'AM0003',
          timeSpan: '2026-03-12 20:00',
          location: '旧仓库',
          summary: '仓库货单被动过',
          chronicleText: '主角发现旧仓库的货单记录存在篡改痕迹。',
          finalScore: 0.87,
          selectionReason: 'ranked',
        },
      ],
      topCandidates: [],
    });

    expect(actions.latestRecall.value?.status).toBe('ready');
    expect(actions.latestRecall.value?.hint).toBe('2 条');
    expect(actions.latestRecall.value?.metaLine).toContain('混合算法');
    expect(actions.latestRecall.value?.metaLine).toContain('命中 2/15 条');
    expect(actions.latestRecall.value?.items.map(item => item.badgeLabel)).toEqual(['近期保底', '算法 0.87']);

    for (const hiddenMode of ['classic', 'llm', 'crossfire'] as const) {
      currentFillMode = hiddenMode;
      notifyChatConfigurationChanged_ACU('fill-mode');
      expect(actions.latestRecall.value).toBeNull();
    }

    currentFillMode = 'vector';
    notifyChatConfigurationChanged_ACU('fill-mode');
    expect(actions.latestRecall.value?.status).toBe('empty');
    expect(actions.latestRecall.value?.emptyMessage).toContain('向量表格模式');

    setLastVectorTableRecallDiagnostic_ACU({
      timestamp: baseTime + 5000,
      belowThreshold: false,
      totalRowCount: 40,
      selectedCount: 2,
      blueLightCount: 2,
      elapsedMs: 420,
      queryText: '那把铜钥匙是谁留下的',
      chatFileIdentifier: 'chat-a',
      isolationKey: '',
      rerankStatus: 'applied',
      selectedItems: [
        {
          rowId: '9',
          indexCode: 'AM0009',
          timeSpan: '2026-03-13 18:00',
          location: '城东诊所',
          summary: '诊所柜底发现铜钥匙刻痕',
          chronicleText: '主角发现诊所柜底的刻痕与码头铜钥匙吻合。',
          score: 0.71,
          rerankScore: 0.93,
          selectionReason: 'ranked',
        },
        {
          rowId: '5',
          indexCode: 'AM0005',
          timeSpan: '2026-03-11 22:00',
          location: '码头',
          summary: '码头夜袭拾获铜钥匙',
          chronicleText: '蒙面人撤离时掉落一枚铜钥匙。',
          score: 0.68,
          selectionReason: 'ranked',
        },
      ],
    });

    expect(actions.latestRecall.value?.status).toBe('ready');
    expect(actions.latestRecall.value?.hint).toBe('2 条');
    expect(actions.latestRecall.value?.metaLine).toContain('向量表格');
    expect(actions.latestRecall.value?.metaLine).toContain('命中 2/40 条');
    expect(actions.latestRecall.value?.metaLine).toContain('Rerank');
    expect(actions.latestRecall.value?.items.map(item => item.badgeLabel)).toEqual(['重排 0.93', '向量 0.68']);

    runtime.currentChatFileIdentifier_ACU = 'chat-b';
    actions.refreshRecall();
    expect(actions.latestRecall.value?.status).toBe('empty');
    expect(actions.latestRecall.value?.emptyMessage).toContain('其他对话');

    clearLastHybridAlgoRecallDiagnostic_ACU();
    clearLastVectorTableRecallDiagnostic_ACU();
    scope.stop();
  });

  it('matchesRecallScope 在任一侧 chatFileIdentifier 为空时严格判不等，且聊天重载/隔离切换自动刷新', async () => {
    const {
      actions,
      runtime,
      scope,
      setLastHybridAlgoRecallDiagnostic_ACU,
      clearLastHybridAlgoRecallDiagnostic_ACU,
      notifyChatRuntimeReloaded_ACU,
      notifyNoticeSettingsChanged_ACU,
    } = await importQuickActions();

    let activeIso = 'iso-1';
    runtime.getCurrentIsolationKey_ACU = () => activeIso;
    runtime.currentChatFileIdentifier_ACU = 'chat-a';

    setLastHybridAlgoRecallDiagnostic_ACU({
      timestamp: Date.now(),
      mode: 'normal',
      belowThreshold: false,
      totalRowCount: 4,
      selectedCount: 1,
      blueLightCount: 1,
      elapsedMs: 1.5,
      queryText: '测试作用域隔离',
      chatFileIdentifier: 'chat-a',
      isolationKey: 'iso-1',
      selectedIndexCodes: [''],
      selectedRowIds: [''],
      recentFixedRowIds: [],
      rankedRowIds: [''],
      selectedItems: [
        {
          rowId: '',
          indexCode: '',
          timeSpan: '2026-03-16',
          location: '书房',
          summary: '缺省编号条目的回退校验',
          chronicleText: '正文内容',
          finalScore: 0.72,
          selectionReason: 'ranked',
        },
      ],
      topCandidates: [],
    });

    // indexCode 与 rowId 均缺省时不得渲染孤立 "#"，rowId 也不得为空串
    expect(actions.latestRecall.value?.status).toBe('ready');
    expect(actions.latestRecall.value?.items[0].rowId).toBe('row-1');
    expect(actions.latestRecall.value?.items[0].indexCode).toBe('#1');

    // 退出到无活动聊天页（activeChatId === ''）：严格判不等，绝不泄漏旧聊天快照
    runtime.currentChatFileIdentifier_ACU = '';
    notifyChatRuntimeReloaded_ACU('');
    expect(actions.latestRecall.value?.status).toBe('empty');

    // 恢复到 chat-a，再切换隔离作用域并通过设置变更通知自动刷新（无需手动 refreshRecall）
    runtime.currentChatFileIdentifier_ACU = 'chat-a';
    notifyChatRuntimeReloaded_ACU('chat-a');
    expect(actions.latestRecall.value?.status).toBe('ready');

    activeIso = 'iso-2';
    notifyNoticeSettingsChanged_ACU();
    expect(actions.latestRecall.value?.status).toBe('empty');

    // 快照侧 chatFileIdentifier 为空时，无论当前聊天非空还是为空均不得匹配
    activeIso = 'iso-1';
    setLastHybridAlgoRecallDiagnostic_ACU({
      timestamp: Date.now(),
      mode: 'normal',
      belowThreshold: false,
      totalRowCount: 1,
      selectedCount: 1,
      elapsedMs: 1,
      queryText: '空聊天ID快照',
      chatFileIdentifier: '',
      isolationKey: 'iso-1',
      selectedIndexCodes: ['AM0001'],
      selectedRowIds: ['1'],
      recentFixedRowIds: [],
      rankedRowIds: ['1'],
      selectedItems: [],
      topCandidates: [],
    });
    expect(actions.latestRecall.value?.status).toBe('empty');

    runtime.currentChatFileIdentifier_ACU = '';
    notifyChatRuntimeReloaded_ACU('');
    expect(actions.latestRecall.value?.status).toBe('empty');

    clearLastHybridAlgoRecallDiagnostic_ACU();
    scope.stop();
  });

  it('桌宠一键追平完成后带 currentTableArchiveNotice 时传 alwaysShowContent: true', async () => {
    const archiveText = '有 1 条旧记录读不出，已留备份。';
    orchestrateResult = {
      success: true,
      outcome: 'complete',
      committedBucketCount: 2,
      dataCommitted: true,
      currentTableArchiveNotice: archiveText,
    };
    const { actions, scope, getNoticeHubSnapshot_ACU } = await importQuickActions();

    await actions.requestCatchUp();
    await waitForCondition(() => actions.confirm.value !== null, '追平确认卡');
    actions.acceptCatchUp();
    await waitForCondition(() => getNoticeHubSnapshot_ACU().notices.length >= 2, '追平结果与旧记录提示');

    const notices = getNoticeHubSnapshot_ACU().notices;
    expect(notices[0].text).toContain('共写入 2 段');
    expect(notices[1]).toMatchObject({
      kind: 'info',
      text: archiveText,
      alwaysShowContent: true,
    });
    scope.stop();
  });
});
