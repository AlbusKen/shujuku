/**
 * tests/presentation/popup-bindings-status.test.ts
 * 旧界面不再提供切换入口，同一组保护在数据管理的切换逻辑上验证：
 * - 不得提示成功；
 * - 必须把设置和 radio 选中状态与运行时对齐，不发生分叉。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  storageMode: 'native' as 'native' | 'sqlite',
  charCardPrompt: [{ role: 'system', content: '我的提示词' }],
  changeHandler: null as null | ((this: any) => Promise<void>),
  switchResult: {
    switched: false,
    mode: 'sqlite' as const,
    activeMode: 'native' as const,
    scopeChanged: true,
    reloadedForCurrentChat: true,
    failureCode: 'stale_load_discarded' as const,
    error: '切换期间聊天连续变化，未能完成模式切换。',
  } as any,
}));

const {
  mockShowToastr,
  mockSaveSettings,
  pendingError,
  mockSwitchStorageMode,
  emptyJq,
} = vi.hoisted(() => {
  const emptyJq: any = {
    length: 0,
    on: vi.fn(),
    off: vi.fn(),
    find: vi.fn(),
    val: vi.fn(() => ''),
    prop: vi.fn(),
  };
  emptyJq.on.mockReturnValue(emptyJq);
  emptyJq.off.mockReturnValue(emptyJq);
  emptyJq.find.mockReturnValue(emptyJq);
  return {
    mockShowToastr: vi.fn(),
    mockSaveSettings: vi.fn((_mode: string) => ({ saved: true })),
    pendingError: vi.fn<() => string | undefined>(),
    mockSwitchStorageMode: vi.fn(async () => state.switchResult),
    emptyJq,
  };
});

vi.mock('../../src/presentation-v2/stores/toast-store', () => ({
  useToastStore: () => Object.fromEntries(['success', 'warning', 'error'].map(kind => [kind, (text: string) => mockShowToastr(kind, text)])),
}));
vi.mock('../../src/presentation/theme/toast', () => ({ showToastr_ACU: mockShowToastr }));
vi.mock('../../src/shared/utils', () => ({ logDebug_ACU: vi.fn(), logError_ACU: vi.fn(), logWarn_ACU: vi.fn() }));
vi.mock('../../src/presentation/dom-utils', () => ({
  jQuery_API_ACU: vi.fn((target: any) => ({
    val: () => target?.value ?? 'sqlite',
    data: () => '',
    closest: () => emptyJq,
    is: () => false,
  })),
}));
vi.mock('../../src/service/runtime/state-manager', () => ({
  settings_ACU: state,
}));
vi.mock('../../src/presentation/state/ui-refs', () => ({
  $popupInstance_ACU: {
    on: vi.fn(),
    find: vi.fn((selector: string) => {
      if (selector.includes('-storage-mode')) throw new Error('不应再绑定旧入口');
      return emptyJq;
    }),
  },
  $charCardPromptSegmentsContainer_ACU: emptyJq,
  $autoUpdateTokenThresholdInput_ACU: emptyJq,
  $autoUpdateThresholdInput_ACU: emptyJq,
  $autoUpdateFrequencyInput_ACU: emptyJq,
  $updateBatchSizeInput_ACU: emptyJq,
  $maxConcurrentGroupsInput_ACU: emptyJq,
  $skipUpdateFloorsInput_ACU: emptyJq,
  $retainRecentLayersInput_ACU: emptyJq,
  $tableMaxRetriesInput_ACU: emptyJq,
  $autoUpdateEnabledCheckbox_ACU: emptyJq,
  $standardizedTableFillEnabledCheckbox_ACU: emptyJq,
  $toastMuteEnabledCheckbox_ACU: emptyJq,
  $promptTemplateEnabledCheckbox_ACU: emptyJq,
  $tableEditLastPairOnlyCheckbox_ACU: emptyJq,
  $manualUpdateCardButton_ACU: emptyJq,
  $manualTableSelectAll_ACU: emptyJq,
  $manualTableSelectNone_ACU: emptyJq,
}));
vi.mock('../../src/presentation/components/settings-ui-helpers', () => ({ saveSettingsAndNotify_ACU: vi.fn() }));
vi.mock('../../src/presentation/triggers/settings-ui-sync', () => ({
  saveAutoUpdateFrequency_ACU: vi.fn(),
  saveAutoUpdateThreshold_ACU: vi.fn(),
  saveAutoUpdateTokenThreshold_ACU: vi.fn(),
  saveMaxConcurrentGroups_ACU: vi.fn(),
  saveRetainRecentLayers_ACU: vi.fn(),
  saveSkipUpdateFloors_ACU: vi.fn(),
  saveTableMaxRetries_ACU: vi.fn(),
  saveUpdateBatchSize_ACU: vi.fn(),
}));
vi.mock('../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: () => mockSaveSettings(state.storageMode),
}));
vi.mock('../../src/service/ai/prompt-builder/table-fill-tools', () => ({
  buildTableFillDefaultPromptSegments_ACU: () => [{ role: 'system', content: '默认提示词' }],
}));
vi.mock('../../src/presentation/triggers/update-process', () => ({ handleManualUpdate_ACU: vi.fn() }));
vi.mock('../../src/presentation/components/table-selector', () => ({
  handleManualSelectAll_ACU: vi.fn(),
  handleManualSelectNone_ACU: vi.fn(),
}));
vi.mock('../../src/presentation/components/plot-editors', () => ({
  renderPromptSegments_ACU: vi.fn(),
  getCharCardPromptFromUI_ACU: vi.fn(() => []),
}));
vi.mock('../../src/service/table/table-storage-strategy', () => ({
  switchStorageMode: mockSwitchStorageMode,
  pendingRuntimeReloadError_ACU: pendingError,
  getCurrentProviderMode: vi.fn(() => state.switchResult.activeMode),
}));
vi.mock('../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: vi.fn(() => state.storageMode),
}));

import { bindStatusEvents_ACU } from '../../src/presentation/pages/popup-bindings-status';

import { useStorageModeSwitch } from '../../src/presentation-v2/composables/useStorageModeSwitch';

describe('R2A 问题4：popup-bindings-status 存储模式切换', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.storageMode = 'native';
    state.charCardPrompt = [{ role: 'system', content: '我的提示词' }];
    state.changeHandler = null;
    state.switchResult = {
      switched: false,
      mode: 'sqlite',
      activeMode: 'native',
      scopeChanged: true,
      reloadedForCurrentChat: true,
      failureCode: 'stale_load_discarded',
      error: '切换期间聊天连续变化，未能完成模式切换。',
    };
  });

  describe.each([['native', 'sqlite'], ['sqlite', 'native']] as const)('%s → %s 数据管理切换', (from, to) => {
    beforeEach(() => {
      state.storageMode = from;
      state.switchResult.mode = to;
      state.switchResult.activeMode = from;
    });

    it('未落盘时拦截，不修改设置和提示词', async () => {
      const page = useStorageModeSwitch();
      pendingError.mockReturnValueOnce('存在未落盘改动');
      await page.setStorageMode(to);
      expect(mockSaveSettings).not.toHaveBeenCalled();
      expect(mockSwitchStorageMode).not.toHaveBeenCalled();
      expect(page.storageMode.value).toBe(from);
      expect(state.storageMode).toBe(from);
      expect(state.charCardPrompt[0].content).toBe('我的提示词');
      expect(mockShowToastr).toHaveBeenCalledWith('warning', '存在未落盘改动');
    });

    it.each(['拒切', '抛错'])('%s 时按实际 provider 恢复原模式，不得提示成功', async failure => {
      const page = useStorageModeSwitch();
      if (failure === '抛错') mockSwitchStorageMode.mockRejectedValueOnce(new Error('加载失败'));
      await page.setStorageMode(to);
      expect(mockSwitchStorageMode).toHaveBeenCalledWith(to);
      expect(mockSaveSettings.mock.calls.map(call => call[0])).toEqual([to, from]);
      expect(page.storageMode.value).toBe(from);
      expect(state.storageMode).toBe(from);
      expect(state.charCardPrompt[0].content).toBe('我的提示词');
      expect(mockShowToastr).toHaveBeenCalledWith(failure === '抛错' ? 'error' : 'warning',
        expect.stringContaining(from === 'native' ? '原生模式' : 'SQLite模式'));
      expect(mockShowToastr.mock.calls.some(([kind]) => kind === 'success')).toBe(false);
    });

    it('异常发生时 provider 已切换，不得强退到旧模式', async () => {
      const page = useStorageModeSwitch();
      state.switchResult.activeMode = to;
      mockSwitchStorageMode.mockRejectedValueOnce(new Error('加载失败'));
      await page.setStorageMode(to);
      expect(mockSaveSettings.mock.calls.map(call => call[0])).toEqual([to, to]);
      expect(page.storageMode.value).toBe(to);
      expect(state.storageMode).toBe(to);
      expect(state.charCardPrompt[0].content).toBe('默认提示词');
    });
  });

  it('switchStorageMode 返回 switched:false 时不得提示成功，且回滚设置与 radio 状态与运行时对齐', async () => {
    const page = useStorageModeSwitch();
    await bindStatusEvents_ACU();
    expect(state.changeHandler).toBeNull();

    await page.setStorageMode('sqlite');

    expect(state.storageMode).toBe('native');
    expect(page.storageMode.value).toBe('native');
    expect(mockSaveSettings.mock.calls.map(c => c[0])).toEqual(['sqlite', 'native']);
    expect(mockShowToastr.mock.calls.some(c => c[0] === 'success')).toBe(false);
    expect(mockShowToastr.mock.calls.some(c => c[0] === 'warning')).toBe(true);
    expect(mockShowToastr.mock.calls.every(c => !String(c[1]).includes('终止'))).toBe(true);
  });

  it.each(['拒切', '抛错'])('R7 %s 时运行时已切换，设置、radio、提示同步到原生模式', async reason => {
    state.storageMode = 'sqlite';
    if (reason === '抛错') mockSwitchStorageMode.mockRejectedValueOnce(new Error('加载失败'));
    const page = useStorageModeSwitch();
    await page.setStorageMode('native');
    expect(mockSaveSettings.mock.calls.map(c => c[0])).toEqual(['native', 'native']);
    expect(state.storageMode).toBe('native');
    expect(page.storageMode.value).toBe('native');
    expect(state.charCardPrompt).toEqual([{ role: 'system', content: '默认提示词' }]);
    expect(mockShowToastr).toHaveBeenCalledWith(reason === '抛错' ? 'error' : 'warning', expect.stringContaining('原生模式'));
  });

  it('R7 SQLite 加载失败时只提示一次已回退', async () => {
    mockSwitchStorageMode.mockRejectedValueOnce(new Error('SQLite 模式切换失败: 加载失败。已自动回退到原生模式。'));
    const page = useStorageModeSwitch();
    await page.setStorageMode('sqlite');
    const message = mockShowToastr.mock.calls.find(c => c[0] === 'error')?.[1];
    expect(message).toContain('已回退到原生模式');
    expect(message.match(/回退/g)).toHaveLength(1);
    expect(message).not.toContain('。。');
  });

  it('R6 pending 拒切时恢复 radio，不写设置也不切换', async () => {
    state.storageMode = 'sqlite';
    pendingError.mockReturnValueOnce('存在未落盘改动');
    const page = useStorageModeSwitch();
    await page.setStorageMode('native');
    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(mockSwitchStorageMode).not.toHaveBeenCalled();
    expect(state.storageMode).toBe('sqlite');
    expect(page.storageMode.value).toBe('sqlite');
    expect(state.charCardPrompt).toEqual([{ role: 'system', content: '我的提示词' }]);
    expect(mockShowToastr).toHaveBeenCalledWith('warning', '存在未落盘改动');
  });

  it.each(['拒切', '拒切且回滚保存失败', '异常且回滚保存失败', '回滚保存抛错'])('R6 %s：保留模式和自定义提示词', async reason => {
    const custom = structuredClone(state.charCardPrompt);
    if (reason.startsWith('异常')) mockSwitchStorageMode.mockRejectedValueOnce(new Error('switch failed'));
    if (reason !== '拒切') {
      mockSaveSettings.mockReturnValueOnce({ saved: true }).mockImplementationOnce(() => {
        if (reason === '回滚保存抛错') throw new Error('save failed');
        return { saved: false };
      });
    }
    const page = useStorageModeSwitch();
    await page.setStorageMode('sqlite');
    expect(mockSaveSettings.mock.calls.map(c => c[0])).toEqual(['sqlite', 'native']);
    expect(state.storageMode).toBe(state.switchResult.activeMode);
    expect(page.storageMode.value).toBe(state.switchResult.activeMode);
    expect(state.charCardPrompt).toEqual(custom);
    if (reason !== '拒切') expect(mockShowToastr).toHaveBeenCalledWith('error', expect.stringMatching(/原生.*设置保存失败.*重试保存设置/));
  });
});
