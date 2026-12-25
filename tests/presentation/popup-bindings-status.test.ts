/**
 * tests/presentation/popup-bindings-status.test.ts
 * 验证旧界面切换存储模式遇到切聊天未完成切换时：
 * - 不得提示成功；
 * - 必须把设置和 radio 选中状态与运行时对齐，不发生分叉。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  storageMode: 'native' as 'native' | 'sqlite',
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
  mockSetStorageMode,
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
    mockSetStorageMode: vi.fn((mode: 'native' | 'sqlite') => {
      state.storageMode = mode;
      return { ok: true, code: 'ok', changed: true };
    }),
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
  settings_ACU: {},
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
vi.mock('../../src/service/settings/settings-write-service', () => ({
  setStorageMode_ACU: mockSetStorageMode,
  setAutoUpdateEnabled_ACU: vi.fn(),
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
    expect(mockSetStorageMode.mock.calls.map(c => c[0])).toEqual(['sqlite', 'native']);
    expect(mockShowToastr.mock.calls.some(c => c[0] === 'success')).toBe(false);
    expect(mockShowToastr.mock.calls.some(c => c[0] === 'warning')).toBe(true);
    expect(mockShowToastr.mock.calls.every(c => !String(c[1]).includes('终止'))).toBe(true);
  });
});
