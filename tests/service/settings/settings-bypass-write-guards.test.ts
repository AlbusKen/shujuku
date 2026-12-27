/**
 * tests/service/settings/settings-bypass-write-guards.test.ts
 * #88 规格第 7 条：旁路写入门禁（getTemplateSheetKeys_ACU / saveWindowState_ACU）单元测试
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const {
  mockStore,
  mockPersistTavernSettings,
  mockSaveCurrentProfileTemplate,
  mockSettings,
  mockTemplateState,
} = vi.hoisted(() => ({
  mockStore: {
    _isTavern: true,
    getItem: vi.fn((): string | null => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  },
  mockPersistTavernSettings: vi.fn(),
  mockSaveCurrentProfileTemplate: vi.fn(),
  mockSettings: { dataIsolationCode: 'slot-a' } as Record<string, any>,
  mockTemplateState: {
    value: JSON.stringify({
      mate: { type: 'chatSheets', version: 1 },
      sheet_b: { name: 'B表', content: [['row_id', '列1']] },
      sheet_a: { name: 'A表', content: [['row_id', '列1']] },
    }),
  },
}));

vi.mock('../../../src/shared/defaults-json.js', () => ({
  DEFAULT_TABLE_TEMPLATE_ACU: '{}',
  get TABLE_TEMPLATE_ACU() {
    return mockTemplateState.value;
  },
  _set_TABLE_TEMPLATE_ACU: vi.fn((next: string) => {
    mockTemplateState.value = next;
  }),
}));

vi.mock('../../../src/data/repositories/profile-repo', () => ({
  readProfileTemplateFromStorage_ACU: vi.fn(() => null),
  saveCurrentProfileTemplate_ACU: mockSaveCurrentProfileTemplate,
}));

vi.mock('../../../src/service/settings/settings-service', () => ({
  applyTemplateScopeForCurrentChat_ACU: vi.fn(),
  getConfigStorage_ACU: () => mockStore,
  persistTavernSettings_ACU: mockPersistTavernSettings,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  currentJsonTableData_ACU: null,
  getCurrentIsolationKey_ACU: vi.fn(() => ''),
  settings_ACU: mockSettings,
}));

vi.mock('../../../src/service/template/chat-scope/chat-scope-template', () => ({
  getGlobalTemplateSnapshotForCurrentProfile_ACU: vi.fn(() => ({ templateStr: mockTemplateState.value })),
  getCurrentChatTemplateScopeState_ACU: vi.fn(() => null),
  buildChatTemplateScopeStateFromCurrent_ACU: vi.fn(() => null),
  setCurrentChatTemplateScopeState_ACU: vi.fn(),
}));

vi.mock('../../../src/service/template/chat-scope/chat-scope-guide', () => ({
  migrateLegacyTemplateScopeForCurrentChat_ACU: vi.fn(() => null),
  getChatSheetGuideDataForIsolationKey_ACU: vi.fn(() => null),
  buildChatSheetGuideDataFromTemplateObj_ACU: vi.fn(() => null),
}));

vi.mock('../../../src/service/worldbook/pipeline', () => ({
  refreshMergedDataAndNotify_ACU: vi.fn(),
}));

vi.mock('../../../src/service/worldbook/injection-engine', () => ({
  ensureExportConfigDefaults_ACU: vi.fn((v: any) => v),
  ensureGlobalInjectionConfigDefaults_ACU: vi.fn((v: any) => v),
}));

vi.mock('../../../src/service/template/template-preset-service', () => ({
  getDefaultTemplateSnapshot_ACU: vi.fn(() => null),
  getTemplatePreset_ACU: vi.fn(() => null),
  getTemplatePresetDisplayName_ACU: vi.fn(() => ''),
  persistTemplateScopeSelectionState_ACU: vi.fn(),
  upsertTemplatePreset_ACU: vi.fn(),
}));

vi.mock('../../../src/presentation/window/window-styles', () => ({
  applyACUThemeToDocument_ACU: vi.fn(),
  injectACUWindowStyles: vi.fn(),
  syncACUThemeButtons_ACU: vi.fn(),
  toggleACUTheme_ACU: vi.fn(),
}));

vi.mock('../../../src/presentation/theme/theme-registry', () => ({
  applyTheme: vi.fn(),
  loadCustomThemes: vi.fn(),
}));

vi.mock('../../../src/presentation/dom-utils', () => ({
  jQuery_API_ACU: vi.fn(),
}));

vi.mock('../../../src/shared/env', () => ({
  topLevelWindow_ACU: {},
}));

vi.mock('../../../src/shared/utils', () => ({
  applySheetOrderNumbers_ACU: vi.fn(),
  cloneScopedConfigData_ACU: vi.fn((v: any) => v),
  ensureSheetOrderNumbers_ACU: vi.fn((obj: any, { baseOrderKeys }: { baseOrderKeys: string[] }) => {
    let changed = false;
    baseOrderKeys.forEach((key, index) => {
      if (obj[key] && !Number.isFinite(obj[key].orderNo)) {
        obj[key].orderNo = index;
        changed = true;
      }
    });
    return changed;
  }),
  formatPlotScopeUpdatedAt_ACU: vi.fn(() => ''),
  getChatFirstLayerMessage_ACU: vi.fn(() => null),
  hashUserInput_ACU: vi.fn((s: string) => s),
  isSummaryOrOutlineTable_ACU: vi.fn(() => false),
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  parseTableTemplateJson_ACU: vi.fn(() => JSON.parse(mockTemplateState.value)),
}));

import {
  _resetSettingsLoadReadinessForTests_ACU,
  markProfileTemplateReadFailed_ACU,
  setSettingsDeferredLoadPending_ACU,
  setSettingsLoadedFromDefaults_ACU,
  setSettingsServerCheckState_ACU,
  setSettingsStorageReadyForSave_ACU,
} from '../../../src/shared/settings-load-readiness';
import { getTemplateSheetKeys_ACU } from '../../../src/service/template/chat-scope/chat-scope-sheet';
import { saveWindowState_ACU } from '../../../src/presentation/window/window-system';

function resetTemplateWithoutOrderNo() {
  mockTemplateState.value = JSON.stringify({
    mate: { type: 'chatSheets', version: 1 },
    sheet_b: { name: 'B表', content: [['row_id', '列1']] },
    sheet_a: { name: 'A表', content: [['row_id', '列1']] },
  });
}

describe('#88 旁路写入门禁', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetSettingsLoadReadinessForTests_ACU();
    mockSettings.dataIsolationCode = 'slot-a';
    mockStore.getItem.mockReturnValue(null);
    resetTemplateWithoutOrderNo();
  });

  afterEach(() => {
    _resetSettingsLoadReadinessForTests_ACU();
  });

  describe('getTemplateSheetKeys_ACU', () => {
    it('设置未就绪时仅在内存初始化顺序号，不调用 saveCurrentProfileTemplate_ACU', () => {
      const keys = getTemplateSheetKeys_ACU();
      expect(keys).toEqual(['sheet_b', 'sheet_a']);
      expect(mockSaveCurrentProfileTemplate).not.toHaveBeenCalled();
    });

    it('处于默认未核实态或延迟加载态时，不调用 saveCurrentProfileTemplate_ACU', () => {
      setSettingsStorageReadyForSave_ACU(true);
      setSettingsLoadedFromDefaults_ACU(true);
      setSettingsServerCheckState_ACU('required');

      expect(getTemplateSheetKeys_ACU()).toEqual(['sheet_b', 'sheet_a']);
      expect(mockSaveCurrentProfileTemplate).not.toHaveBeenCalled();

      resetTemplateWithoutOrderNo();
      setSettingsLoadedFromDefaults_ACU(false);
      setSettingsDeferredLoadPending_ACU(true);

      expect(getTemplateSheetKeys_ACU()).toEqual(['sheet_b', 'sheet_a']);
      expect(mockSaveCurrentProfileTemplate).not.toHaveBeenCalled();
    });

    it('当前配置档处于模板读取失败隔离态时，不调用 saveCurrentProfileTemplate_ACU', () => {
      setSettingsStorageReadyForSave_ACU(true);
      markProfileTemplateReadFailed_ACU('');

      expect(getTemplateSheetKeys_ACU()).toEqual(['sheet_b', 'sheet_a']);
      expect(mockSaveCurrentProfileTemplate).not.toHaveBeenCalled();
    });

    it('设置已就绪、已核实且模板健康时，正常持久化初始化的顺序号', () => {
      setSettingsStorageReadyForSave_ACU(true);

      expect(getTemplateSheetKeys_ACU()).toEqual(['sheet_b', 'sheet_a']);
      expect(mockSaveCurrentProfileTemplate).toHaveBeenCalledTimes(1);
    });
  });

  describe('saveWindowState_ACU', () => {
    it('设置未就绪时，不写存储也不触发 persistTavernSettings_ACU', () => {
      saveWindowState_ACU('main-win', { width: 800, height: 600 });
      expect(mockStore.setItem).not.toHaveBeenCalled();
      expect(mockPersistTavernSettings).not.toHaveBeenCalled();
    });

    it('处于默认未核实态时，不写存储也不触发 persistTavernSettings_ACU', () => {
      setSettingsStorageReadyForSave_ACU(true);
      setSettingsLoadedFromDefaults_ACU(true);
      setSettingsServerCheckState_ACU('required');

      saveWindowState_ACU('main-win', { width: 800, height: 600 });
      expect(mockStore.setItem).not.toHaveBeenCalled();
      expect(mockPersistTavernSettings).not.toHaveBeenCalled();
    });

    it('设置已就绪且核实通过后，正常写入窗口状态并触发 persistTavernSettings_ACU', () => {
      setSettingsStorageReadyForSave_ACU(true);
      setSettingsLoadedFromDefaults_ACU(true);
      setSettingsServerCheckState_ACU('verified');

      saveWindowState_ACU('main-win', { width: 800, height: 600 });
      expect(mockStore.setItem).toHaveBeenCalledTimes(1);
      expect(mockPersistTavernSettings).toHaveBeenCalledTimes(1);
    });
  });
});
