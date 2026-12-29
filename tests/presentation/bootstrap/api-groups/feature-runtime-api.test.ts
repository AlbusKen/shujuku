import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  saveSettings: vi.fn((): any => ({ saved: true, storageType: 'tavern' })),
  setAutoUpdate: vi.fn(),
  notify: vi.fn(),
  sim: {
    envelope: null as any,
    readUiSnapshot: vi.fn(),
    saveSettings: vi.fn(async () => undefined),
    saveUserRequirements: vi.fn(),
    sendAgentMessage: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(),
    isInFlight: vi.fn(() => false),
  },
  cont: {
    envelope: null as any,
    read: vi.fn(),
    orchestrator: { replaceSettings: vi.fn() },
    continueTask: vi.fn(),
    stopGeneration: vi.fn(),
  },
  showProgress: vi.fn(),
  hideProgress: vi.fn(),
  showDiff: vi.fn(),
  confirmDiff: vi.fn(async () => true),
  showToast: vi.fn(),
  runManual: vi.fn(),
}));

vi.mock('../../../../src/service/simulation/simulation-runtime', () => ({ getWorldSimulationRuntime_ACU: () => h.sim }));
vi.mock('../../../../src/service/continuation/continuation-runtime', () => ({ getContinuationRuntime_ACU: () => h.cont }));
vi.mock('../../../../src/service/runtime/state-manager', () => ({ settings_ACU: h.settings }));
vi.mock('../../../../src/service/settings/settings-service', () => ({ saveSettings_ACU: () => h.saveSettings() }));
vi.mock('../../../../src/service/settings/settings-write-service', async importOriginal => ({ ...(await importOriginal<object>()), setAutoUpdateEnabled_ACU: (value: boolean) => h.setAutoUpdate(value) }));
vi.mock('../../../../src/shared/notice-hub', () => ({ notifyNoticeSettingsChanged_ACU: () => h.notify() }));
vi.mock('../../../../src/presentation/components/optimization-ui/optimization-ui-overlay', () => ({
  showOptimizationOverlay_ACU: (...args: any[]) => h.showProgress(...args),
  hideOptimizationOverlay_ACU: (...args: any[]) => h.hideProgress(...args),
  showOptimizationProgressToast_ACU: (...args: any[]) => h.showProgress(...args),
  hideOptimizationProgressToast_ACU: (...args: any[]) => h.hideProgress(...args),
}));
vi.mock('../../../../src/presentation/components/optimization-ui/optimization-ui-diff', () => ({
  confirmContentReplaceDiffDialog_ACU: (...args: any[]) => h.confirmDiff(...args),
  showOptimizationDiff_ACU: (...args: any[]) => h.showDiff(...args),
}));
vi.mock('../../../../src/presentation/theme/toast', () => ({
  showToastr_ACU: (...args: any[]) => h.showToast(...args),
}));
vi.mock('../../../../src/service/chat/chat-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/service/chat/chat-service')>();
  return {
    ...actual,
    runManualContentReplace_ACU: (...args: any[]) => h.runManual(...args),
  };
});

import { createFeatureRuntimeApi_ACU } from '../../../../src/presentation/bootstrap/api-groups/feature-runtime-api';

describe('AutoCardUpdaterAPI 格林推演 / 智能续写 / 功能开关', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(h.settings)) delete h.settings[key];
    h.settings.independentModules = { enabled: { deskPet: true, continuation: true } };
    h.sim.envelope = { settings: { autoTriggerEnabled: true, dynamics: { rumorTTLDays: 30 } }, ledger: { revision: 3 }, task: null };
    h.sim.readUiSnapshot.mockImplementation(() => ({ envelope: h.sim.envelope, userRequirements: '只推演北境' }));
    h.sim.saveSettings.mockImplementation(async (next: any) => { h.sim.envelope = { ...h.sim.envelope, settings: next }; });
    h.cont.envelope = { settings: { stageSize: 'standard', maxAutomaticStages: 3 } };
    h.cont.read.mockImplementation(() => h.cont.envelope);
    h.cont.orchestrator.replaceSettings.mockImplementation(async ({ settings }: any) => { h.cont.envelope = { ...h.cont.envelope, settings }; return h.cont.envelope; });
  });

  it('格林推演读取返回深拷贝，补丁按顶层键合并后走 runtime 保存', async () => {
    const api = createFeatureRuntimeApi_ACU().worldSimulation;
    const read = api.getSettings()!;
    (read as any).dynamics.rumorTTLDays = 1;
    expect(h.sim.envelope.settings.dynamics.rumorTTLDays).toBe(30);
    const saved = await api.updateSettings({ autoTriggerEnabled: false } as any);
    expect(h.sim.saveSettings).toHaveBeenCalledWith({ autoTriggerEnabled: false, dynamics: { rumorTTLDays: 30 } });
    expect(saved).toEqual({ autoTriggerEnabled: false, dynamics: { rumorTTLDays: 30 } });
    expect(api.getLedger()).toEqual({ revision: 3 });
    expect(api.getUserRequirements()).toBe('只推演北境');
    h.sim.envelope = null;
    await expect(api.updateSettings({})).rejects.toThrow('还没有格林推演资料');
    await expect(createFeatureRuntimeApi_ACU().worldSimulation.updateSettings([] as any)).rejects.toThrow();
  });

  it('智能续写补丁合并后经 orchestrator.replaceSettings 保存', async () => {
    const api = createFeatureRuntimeApi_ACU().continuation;
    const saved = await api.updateSettings({ maxAutomaticStages: 5 } as any);
    expect(h.cont.orchestrator.replaceSettings).toHaveBeenCalledWith({ settings: { stageSize: 'standard', maxAutomaticStages: 5 } });
    expect(saved).toEqual({ stageSize: 'standard', maxAutomaticStages: 5 });
    api.stop();
    expect(h.cont.stopGeneration).toHaveBeenCalledOnce();
  });

  it('功能开关按仪表盘缺省语义读取，写入时保存并通知气泡/桌宠刷新，非法键值拒绝', () => {
    const features = createFeatureRuntimeApi_ACU().features;
    expect(features.getAll()).toMatchObject({ desktopPetEnabled: true, silentModeEnabled: false, worldSimulationPageEnabled: false, continuationPageEnabled: true });
    expect(features.set('desktopPetEnabled', false).desktopPetEnabled).toBe(false);
    expect(h.settings.independentModules.enabled.deskPet).toBe(false);
    expect(h.saveSettings).toHaveBeenCalledOnce();
    expect(h.notify).toHaveBeenCalledOnce();
    features.set('worldSimulationPageEnabled', true);
    expect(h.notify).toHaveBeenCalledTimes(2);
    features.set('autoUpdateEnabled', false);
    expect(h.setAutoUpdate).toHaveBeenCalledWith(false);
    expect(() => features.set('unknownToggle', true)).toThrow('不支持的功能开关');
    expect(() => features.set('desktopPetEnabled', 'yes')).toThrow('true 或 false');
  });

  it.each([
    ['desktopPetEnabled', 'deskPet'], ['worldSimulationPageEnabled', 'worldSimulation'],
    ['continuationPageEnabled', 'continuation'], ['externalImportPageEnabled', 'externalImport'],
  ])('旧 API %s 只读写模块 %s，不回写旧字段', (key, id) => {
    const { features } = createFeatureRuntimeApi_ACU();
    h.settings[key] = true;
    h.settings.independentModules.enabled[id] = false;
    expect(features.getAll()[key]).toBe(false);
    features.set(key, true);
    expect(h.settings.independentModules.enabled[id]).toBe(true);
    features.set(key, false);
    expect(h.settings.independentModules.enabled[id]).toBe(false);
    expect(h.settings[key]).toBe(true);
  });

  it('contentReplace 公开接口支持读写 autoOptimize / rewriteMode 设置与查询消息状态', () => {
    const cr = createFeatureRuntimeApi_ACU().contentReplace;
    expect(cr.getSettings()).toMatchObject({
      enabled: false,
      autoOptimize: true,
      rewriteMode: 'replace',
    });

    const updated = cr.updateSettings({
      enabled: true,
      autoOptimize: false,
      rewriteMode: 'rewrite',
      extractTags: 'content',
    });
    expect(updated).toMatchObject({
      enabled: true,
      autoOptimize: false,
      rewriteMode: 'rewrite',
      extractTags: 'content',
      extractRules: [{ start: '<content', end: '</content>' }],
    });
    expect(h.saveSettings).toHaveBeenCalledOnce();
    expect(() => cr.updateSettings({ rewriteMode: 'invalid' as any })).toThrow('rewriteMode');
    expect(cr.getMessageState()).toMatchObject({ hasTarget: false, messageIndex: -1 });
    expect(cr.isRunning()).toBe(false);
  });

  it('[P1-5] contentReplace.updateSettings 在 saveSettings_ACU 返回失败时抛错并回滚内存设置', () => {
    h.settings.contentOptimizationSettings = {
      enabled: false,
      autoOptimize: true,
      rewriteMode: 'replace',
    };
    h.saveSettings.mockReturnValueOnce({
      saved: false,
      storageType: 'memory',
      code: 'settings_loading',
      warning: '设置仍在加载中，本次保存已被阻止',
    });

    const cr = createFeatureRuntimeApi_ACU().contentReplace;
    expect(() => cr.updateSettings({ enabled: true, rewriteMode: 'rewrite', autoOptimize: false }))
      .toThrow('设置仍在加载中');
    expect(h.settings.contentOptimizationSettings).toEqual({
      enabled: false,
      autoOptimize: true,
      rewriteMode: 'replace',
    });
  });

  it('contentReplace.run 在非静默模式下自动挂载进度气泡、确认弹窗（当 autoApply=false）与结果摘要', async () => {
    h.settings.independentModules.enabled.contentReplace = true;
    h.settings.contentOptimizationSettings = {
      enabled: false,
      seamlessMode: false,
      autoApply: false,
      showDiff: true,
      rewriteMode: 'rewrite',
    };
    h.runManual.mockImplementationOnce(async (opts: any) => {
      opts.onProgress?.('start', '正在重写正文...');
      const ok = await opts.onConfirm?.({
        messageIndex: 1,
        mode: 'rewrite',
        originalContent: '原稿',
        optimizedContent: '新稿',
        optimizations: [{ type: 'rewrite', original: '原稿', plan: '重写', optimized: '新稿' }],
        summary: '已完成全文重写',
      });
      opts.onProgress?.('end');
      return {
        success: true,
        applied: Boolean(ok),
        messageIndex: 1,
        mode: 'rewrite',
        activeVersion: 'optimized',
        originalContent: '原稿',
        optimizedContent: '新稿',
        optimizations: [{ type: 'rewrite', original: '原稿', plan: '重写', optimized: '新稿' }],
        summary: '已完成全文重写',
      };
    });

    const cr = createFeatureRuntimeApi_ACU().contentReplace;
    const res = await cr.run({ feedback: '更自然' });
    expect(res.applied).toBe(true);
    expect(h.showProgress).toHaveBeenCalledWith('正在重写正文...');
    expect(h.confirmDiff).toHaveBeenCalledTimes(1);
    expect(h.hideProgress).toHaveBeenCalled();
    expect(h.showDiff).toHaveBeenCalledTimes(1);
  });
});
