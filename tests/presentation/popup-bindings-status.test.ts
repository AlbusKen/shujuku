/**
 * tests/presentation/popup-bindings-status.test.ts
 * 验证旧界面切换存储模式遇到切聊天未完成切换时：
 * - 不得提示成功；
 * - 必须把设置和 radio 选中状态与运行时对齐，不发生分叉。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  storageMode: 'native' as 'native' | 'sqlite',
  charCardPrompt: [{ role: 'system', content: '我的提示词' }],
  checkedRadio: 'native' as 'native' | 'sqlite',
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

function makeFakeRadioCollection() {
  return {
    length: 2,
    filter(selector: string) {
      const m = selector.match(/\[value="([^"]+)"\]/);
      const targetVal = (m?.[1] || 'native') as 'native' | 'sqlite';
      return {
        prop(name: string, val: boolean) {
          if (name === 'checked' && val) state.checkedRadio = targetVal;
        },
      };
    },
    on(event: string, handler: (this: any) => Promise<void>) {
      if (event === 'change') state.changeHandler = handler;
    },
  };
}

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
      if (selector.includes('-storage-mode')) return makeFakeRadioCollection();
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
  getCurrentProviderMode: vi.fn(() => 'native'),
}));
vi.mock('../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: vi.fn(() => state.storageMode),
}));

import { bindStatusEvents_ACU } from '../../src/presentation/pages/popup-bindings-status';

describe('R2A 问题4：popup-bindings-status 存储模式切换', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.storageMode = 'native';
    state.charCardPrompt = [{ role: 'system', content: '我的提示词' }];
    state.checkedRadio = 'native';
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

  it('switchStorageMode 返回 switched:false 时不得提示成功，且回滚设置与 radio 状态与运行时对齐', async () => {
    await bindStatusEvents_ACU();
    expect(state.changeHandler).toBeTypeOf('function');

    await state.changeHandler!.call({ value: 'sqlite' });

    expect(state.storageMode).toBe('native');
    expect(state.checkedRadio).toBe('native');
    expect(mockSaveSettings.mock.calls.map(c => c[0])).toEqual(['sqlite', 'native']);
    expect(mockShowToastr.mock.calls.some(c => c[0] === 'success')).toBe(false);
    expect(mockShowToastr.mock.calls.some(c => c[0] === 'warning')).toBe(true);
    expect(mockShowToastr.mock.calls.every(c => !String(c[1]).includes('终止'))).toBe(true);
  });

  it.each(['拒切', '抛错'])('R7 %s 时运行时已切换，设置、radio、提示同步到原生模式', async reason => {
    state.storageMode = 'sqlite';
    if (reason === '抛错') mockSwitchStorageMode.mockRejectedValueOnce(new Error('加载失败'));
    await bindStatusEvents_ACU();
    await state.changeHandler!.call({ value: 'native' });
    expect(mockSaveSettings.mock.calls.map(c => c[0])).toEqual(['native', 'native']);
    expect(state.storageMode).toBe('native');
    expect(state.checkedRadio).toBe('native');
    expect(state.charCardPrompt).toEqual([{ role: 'system', content: '默认提示词' }]);
    expect(mockShowToastr).toHaveBeenCalledWith(reason === '抛错' ? 'error' : 'warning', expect.stringContaining('原生模式'));
  });

  it('R7 SQLite 加载失败时只提示一次已回退', async () => {
    mockSwitchStorageMode.mockRejectedValueOnce(new Error('SQLite 模式切换失败: 加载失败。已自动回退到原生模式。'));
    await bindStatusEvents_ACU();
    await state.changeHandler!.call({ value: 'sqlite' });
    const message = mockShowToastr.mock.calls.find(c => c[0] === 'error')?.[1];
    expect(message).toContain('已回退到原生模式');
    expect(message.match(/回退/g)).toHaveLength(1);
    expect(message).not.toContain('。。');
  });

  it('R6 pending 拒切时恢复 radio，不写设置也不切换', async () => {
    state.storageMode = 'sqlite';
    pendingError.mockReturnValueOnce('存在未落盘改动');
    await bindStatusEvents_ACU();
    state.checkedRadio = 'native';
    await state.changeHandler!.call({ value: 'native' });
    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(mockSwitchStorageMode).not.toHaveBeenCalled();
    expect(state.storageMode).toBe('sqlite');
    expect(state.checkedRadio).toBe('sqlite');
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
    await bindStatusEvents_ACU();
    state.checkedRadio = 'sqlite';
    await state.changeHandler!.call({ value: 'sqlite' });
    expect(mockSaveSettings.mock.calls.map(c => c[0])).toEqual(['sqlite', 'native']);
    expect(state.storageMode).toBe(state.switchResult.activeMode);
    expect(state.checkedRadio).toBe(state.switchResult.activeMode);
    expect(state.charCardPrompt).toEqual(custom);
    if (reason !== '拒切') expect(mockShowToastr).toHaveBeenCalledWith('error', expect.stringMatching(/原生.*设置保存失败.*重试保存设置/));
  });
});
