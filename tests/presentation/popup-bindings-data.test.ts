/**
 * @vitest-environment jsdom
 *
 * tests/presentation/popup-bindings-data.test.ts
 *
 * 验证旧界面切换隔离标识在 SQLite 模式下重载 SQLite，
 * 并正确处理降级、失败与 scopeChanged 提示。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  sqliteMode: true,
  inputValue: 'iso-new',
  saveClickHandler: null as null | (() => Promise<void>),
  settings: { dataIsolationCode: 'iso-old' } as any,
}));

const {
  mockShowToastr,
  mockSwitchIsolation,
  mockLoadOrCreate,
  mockReloadProvider,
  mockNotifyTableUpdate,
  mockUpdateStatusDisplay,
  emptyJq,
} = vi.hoisted(() => {
  const emptyJq: any = {
    length: 0,
    on: vi.fn(),
    off: vi.fn(),
    find: vi.fn(),
    val: vi.fn(() => ''),
    prop: vi.fn(),
    text: vi.fn(),
    html: vi.fn(),
    empty: vi.fn(),
    append: vi.fn(),
    removeClass: vi.fn(),
    hide: vi.fn(),
    toggleClass: vi.fn(),
    toggle: vi.fn(),
    trigger: vi.fn(),
    hasClass: vi.fn(() => false),
    closest: vi.fn(),
  };
  for (const key of ['on', 'off', 'find', 'prop', 'text', 'html', 'empty', 'append', 'removeClass', 'hide', 'toggleClass', 'toggle', 'trigger', 'closest']) {
    emptyJq[key].mockReturnValue(emptyJq);
  }
  return {
    mockShowToastr: vi.fn(),
    mockSwitchIsolation: vi.fn(async (code: string) => { state.settings.dataIsolationCode = code; }),
    mockLoadOrCreate: vi.fn(async () => ({ loaded: true, source: 'merged' as const })),
    mockReloadProvider: vi.fn(async () => ({ ok: true, degraded: false, source: 'merged' as const })),
    mockNotifyTableUpdate: vi.fn(),
    mockUpdateStatusDisplay: vi.fn(),
    emptyJq,
  };
});

function makeFakeInput() {
  return {
    length: 1,
    val: vi.fn((next?: string) => {
      if (next !== undefined) state.inputValue = next;
      return state.inputValue;
    }),
    on: vi.fn(),
  };
}

function makeFakeSaveButton() {
  return {
    length: 1,
    on: vi.fn((event: string, handler: () => Promise<void>) => {
      if (event === 'click') state.saveClickHandler = handler;
    }),
    trigger: vi.fn(),
  };
}

vi.mock('../../src/presentation/theme/toast', () => ({ showToastr_ACU: mockShowToastr }));
vi.mock('../../src/shared/env', () => ({
  topLevelWindow_ACU: {
    AutoCardUpdaterAPI: { _notifyTableUpdate: mockNotifyTableUpdate },
  },
}));
vi.mock('../../src/shared/utils', () => ({
  isSummaryOrOutlineTable_ACU: vi.fn(() => false),
  logDebug_ACU: vi.fn(),
  logError_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
}));
vi.mock('../../src/presentation/dom-utils', () => ({
  jQuery_API_ACU: vi.fn(() => emptyJq),
}));
vi.mock('../../src/service/table/storage-mode', () => ({
  isSqliteMode: () => state.sqliteMode,
}));
vi.mock('../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: mockReloadProvider,
}));
vi.mock('../../src/service/table/table-service', () => ({
  loadOrCreateJsonTableFromChatHistory_ACU: mockLoadOrCreate,
}));
vi.mock('../../src/service/runtime/state-manager', () => ({
  settings_ACU: state.settings,
  currentChatFileIdentifier_ACU: 'chat-A',
  currentJsonTableData_ACU: null,
}));
vi.mock('../../src/presentation/state/ui-refs', () => ({
  $popupInstance_ACU: {
    on: vi.fn(),
    find: vi.fn((selector: string) => {
      if (selector.endsWith('-data-isolation-code')) return makeFakeInput();
      if (selector.endsWith('-data-isolation-save')) return makeFakeSaveButton();
      return emptyJq;
    }),
  },
  $charCardPromptToggle_ACU: emptyJq,
  $charCardPromptAreaDiv_ACU: emptyJq,
  $saveCharCardPromptButton_ACU: emptyJq,
  $resetCharCardPromptButton_ACU: emptyJq,
  $loadModelsButton_ACU: emptyJq,
  $saveApiConfigButton_ACU: emptyJq,
  $clearApiConfigButton_ACU: emptyJq,
  $useMainApiCheckbox_ACU: emptyJq,
  $customApiModelInput_ACU: emptyJq,
  $customApiModelSelect_ACU: emptyJq,
  $importTableSelectAll_ACU: emptyJq,
  $importTableSelectNone_ACU: emptyJq,
}));
vi.mock('../../src/presentation/components/settings-ui-helpers', () => ({ saveSettingsAndNotify_ACU: vi.fn() }));
vi.mock('../../src/presentation/components/import-status-ui', () => ({ updateImportStatusUI_ACU: vi.fn(async () => {}), handleTxtImportAndSplit_ACU: vi.fn() }));
vi.mock('../../src/presentation/triggers/import-process', () => ({
  clearImportLocalStorage_ACU: vi.fn(),
  clearImportedEntries_ACU: vi.fn(),
  deleteImportedEntries_ACU: vi.fn(),
  handleInjectImportedTxtSelected_ACU: vi.fn(),
}));
vi.mock('../../src/presentation/triggers/data-admin-ui', () => ({
  importCombinedSettings_ACU: vi.fn(),
  deleteLocalDataInChat_ACU: vi.fn(),
  exportCurrentJsonData_ACU: vi.fn(),
  exportTableTemplate_ACU: vi.fn(),
  importTableTemplate_ACU: vi.fn(),
  migrateLegacySummaryVectorIndex_ACU: vi.fn(),
  overrideLatestLayerWithTemplate_ACU: vi.fn(),
  resetAllToDefaults_ACU: vi.fn(),
  resetTableTemplate_ACU: vi.fn(),
}));
vi.mock('../../src/service/settings/settings-service', () => ({
  applyTemplateScopeForCurrentChat_ACU: vi.fn(),
  getDataIsolationHistory_ACU: vi.fn(() => []),
  removeDataIsolationHistory_ACU: vi.fn(),
  switchIsolationProfile_ACU: mockSwitchIsolation,
  persistCurrentTemplatePresetName_ACU: vi.fn(),
}));
vi.mock('../../src/service/settings/feature-preset-reference-service', () => ({ setFeatureApiPreset_ACU: vi.fn() }));
vi.mock('../../src/service/settings/api-preset-service', () => ({ setUseMainApi_ACU: vi.fn() }));
vi.mock('../../src/service/settings/settings-write-service', () => ({ setTableContextRules_ACU: vi.fn() }));
vi.mock('../../src/service/worldbook/pipeline', () => ({ deleteAllGeneratedEntries_ACU: vi.fn() }));
vi.mock('../../src/presentation/components/pipeline-ui-helpers', () => ({
  refreshMergedDataAndNotifyWithUI_ACU: vi.fn(),
  refreshPresetUIAfterSwitch_ACU: vi.fn(),
}));
vi.mock('../../src/service/template/template-preset-service', () => ({
  getTemplatePreset_ACU: vi.fn(),
  applyChatTemplateSnapshotWithReconciliation_ACU: vi.fn(),
  applyTemplatePresetToCurrent_ACU: vi.fn(),
  applyTemplateSnapshotToScope_ACU: vi.fn(),
  deleteTemplatePreset_ACU: vi.fn(),
  ensureUniqueTemplatePresetName_ACU: vi.fn(),
  normalizeTemplateForPresetSave_ACU: vi.fn(),
  parseImportedTemplateData_ACU: vi.fn(),
  resolveActiveTemplatePresetName_ACU: vi.fn(),
  upsertTemplatePreset_ACU: vi.fn(),
}));
vi.mock('../../src/service/template/chat-scope', () => ({
  getCurrentChatTemplateScopeState_ACU: vi.fn(),
  sanitizeTemplateSnapshotForChat_ACU: vi.fn(),
}));
vi.mock('../../src/presentation/components/template-preset-ui', () => ({ loadTemplatePresetSelect_ACU: vi.fn() }));
vi.mock('../../src/presentation/triggers/update-trigger', () => ({
  exportCombinedSettings_ACU: vi.fn(),
  handleManualMergeSummary_ACU: vi.fn(),
}));
vi.mock('../../src/service/runtime/helpers-remaining', () => ({ formatJsonToReadable_ACU: vi.fn() }));
vi.mock('../../src/presentation/components/optimization-ui', () => ({
  appendExcludeRuleRow_ACU: vi.fn(),
  readExcludeRulesFromRows_ACU: vi.fn(),
}));
vi.mock('../../src/presentation/components/update-status-display', () => ({
  updateCardUpdateStatusDisplay_ACU: mockUpdateStatusDisplay,
}));
vi.mock('../../src/presentation/components/worldbook-selector', () => ({
  populateImportWorldbookTargetSelector_ACU: vi.fn(),
}));
vi.mock('../../src/presentation/triggers/settings-ui-sync', () => ({
  saveApiConfig_ACU: vi.fn(),
  clearApiConfig_ACU: vi.fn(),
  fetchModelsAndConnect_ACU: vi.fn(),
  loadApiPreset_ACU: vi.fn(),
  saveApiPreset_ACU: vi.fn(),
  deleteApiPreset_ACU: vi.fn(),
  saveCustomCharCardPrompt_ACU: vi.fn(),
  saveImportSplitSize_ACU: vi.fn(),
  resetDefaultCharCardPrompt_ACU: vi.fn(),
  updateCustomApiInputsState_ACU: vi.fn(),
  refreshApiPresetSelectors_ACU: vi.fn(),
}));
vi.mock('../../src/presentation/components/table-selector', () => ({
  handleImportSelectAll_ACU: vi.fn(),
  handleImportSelectNone_ACU: vi.fn(),
}));
vi.mock('../../src/service/vector/summary-vector-index-state-service', () => ({
  getLatestSummaryVectorIndexSnapshotState_ACU: vi.fn(() => null),
}));
vi.mock('../../src/service/vector/summary-vector-index-rebuild-service', () => ({
  rebuildCurrentSummaryVectorIndexNow_ACU: vi.fn(),
}));
vi.mock('../../src/service/vector/summary-vector-index-chat-service', () => ({
  deleteCurrentSummaryVectorIndexFromChat_ACU: vi.fn(),
  tryRecoverSummaryVectorIndexFromExternalSnapshot_ACU: vi.fn(),
}));
vi.mock('../../src/service/settings/settings-readers', () => ({
  getCurrentWorldbookConfig_ACU: vi.fn(() => ({})),
}));
vi.mock('../../src/service/fill-mode/fill-mode-gate', () => ({
  isVectorPipelineEnabledForCurrentChat_ACU: vi.fn(() => false),
}));
vi.mock('../../src/presentation/components/status-display', () => ({
  syncManualUpdateButtonAvailability_ACU: vi.fn(),
}));
vi.mock('../../src/service/vector/summary-vector-index-storage-service', () => ({
  getSummaryVectorIndexStats_ACU: vi.fn(async () => ({ fileCount: 0, totalBytes: 0, activeCount: 0, orphanCount: 0 })),
  inspectSummaryVectorIndexHealth_ACU: vi.fn(async () => ({ legacyManifestCount: 0 })),
}));
vi.mock('../../src/data/storage/vector-index-temp-cache', () => ({ clearVectorIndexTempCache_ACU: vi.fn() }));
vi.mock('../../src/data/storage/vector-index-hot-cache', () => ({ clearSummaryVectorHotCache_ACU: vi.fn() }));
vi.mock('../../src/service/chat/chat-service', () => ({
  getChatArray_ACU: vi.fn(() => []),
  isFullRangeDeletionRequest_ACU: vi.fn(() => false),
}));

import { bindDataEvents_ACU } from '../../src/presentation/pages/popup-bindings-data';

beforeEach(async () => {
  vi.clearAllMocks();
  state.sqliteMode = true;
  state.inputValue = 'iso-new';
  state.settings.dataIsolationCode = 'iso-old';
  state.saveClickHandler = null;
  mockLoadOrCreate.mockResolvedValue({ loaded: true, source: 'merged' });
  mockReloadProvider.mockResolvedValue({ ok: true, degraded: false, source: 'merged' });
  await bindDataEvents_ACU();
  // 模拟用户在输入框中填入新的隔离标识
  state.inputValue = 'iso-new';
});

describe('popup-bindings-data 旧界面切换隔离标识', () => {
  it('R2B 低频项4：SQLite 模式下切换隔离标识必须重载 SQLite（且不重复调用 loadOrCreate）', async () => {
    expect(state.saveClickHandler).toBeTypeOf('function');
    await state.saveClickHandler!();

    expect(mockSwitchIsolation).toHaveBeenCalledWith('iso-new');
    expect(mockReloadProvider).toHaveBeenCalledTimes(1);
    expect(mockLoadOrCreate).not.toHaveBeenCalled();
    expect(mockNotifyTableUpdate).toHaveBeenCalledTimes(1);
    expect(mockShowToastr).toHaveBeenCalledWith('success', '数据载入完成！');
  });

  it('R2B 低频项4：SQLite 重载降级或失败时提示 warning，不提示成功', async () => {
    mockReloadProvider.mockResolvedValueOnce({ ok: false, degraded: true } as any);
    await state.saveClickHandler!();

    expect(mockShowToastr).toHaveBeenCalledWith('warning', expect.stringContaining('降级'));
    expect(mockShowToastr).not.toHaveBeenCalledWith('success', expect.anything());
  });

  it('R2B 低频项4：SQLite 重载遇 scopeChanged 时给出温和提示且不提示成功', async () => {
    mockReloadProvider.mockResolvedValueOnce({ ok: false, degraded: false, scopeChanged: true } as any);
    await state.saveClickHandler!();

    expect(mockShowToastr).not.toHaveBeenCalledWith('success', expect.anything());
    const infoCalls = mockShowToastr.mock.calls.filter(call => call[0] === 'info');
    expect(infoCalls.some(call => String(call[1]).includes('未载入完成') && !String(call[1]).includes('终止'))).toBe(true);
  });
});
