/**
 * tests/service/settings/settings-empty-host-load.test.ts
 * #88 规格第 1 条端到端验证：
 * 真实串联 tavern-storage + profile-repo + settings-service，
 * 当宿主 extension_settings 根对象不含 __userscripts 时，
 * loadSettings_ACU() 不得在宿主根对象上挂 __userscripts，且宿主保存调用为 0 次。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockTopLevelWindow, mockLegacyStorage, mockStorage } = vi.hoisted(() => ({
  mockTopLevelWindow: {} as Record<string, any>,
  mockLegacyStorage: {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  },
  mockStorage: {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  },
}));

vi.mock('../../../src/shared/env', () => ({
  topLevelWindow_ACU: mockTopLevelWindow,
  FORBID_BROWSER_LOCAL_STORAGE_FOR_CONFIG_ACU: false,
  ALLOW_LEGACY_LOCALSTORAGE_MIGRATION_ACU: true,
  legacyLocalStorage_ACU: mockLegacyStorage,
  storage_ACU: mockStorage,
}));

vi.mock('../../../src/shared/idb-import-temp', () => ({
  idbRequestToPromise_ACU: vi.fn().mockResolvedValue(undefined),
  isIndexedDbAvailable_ACU: vi.fn(() => false),
}));

vi.mock('../../../src/shared/runtime-env', () => ({
  isExtensionMode: vi.fn(() => false),
}));

vi.mock('../../../src/service/settings/character-scope', () => ({
  CHARACTER_SCOPE_DEFAULT_KEY_ACU: 'default',
  getLegacyChatScopeKey_ACU: () => 'test-char',
  resolveCurrentCharacterScope_ACU: () => ({ key: 'char:alice.png', reliable: true }),
  getCurrentCharacterScopeKey_ACU: () => 'char:alice.png',
}));

vi.mock('../../../src/service/settings/api-preset-service', () => ({
  API_PROMPT_POST_PROCESSING_DEFAULT_ACU: 'none',
  API_REASONING_EFFORT_DEFAULT_ACU: 'default',
  reconcileApiBindingForCurrentChat_ACU: () => ({ applied: false, presetName: '' }),
}));

vi.mock('../../../src/service/template/chat-scope', () => ({
  getCurrentChatTemplateScopeState_ACU: vi.fn(() => null),
  getGlobalTemplateSnapshotForCurrentProfile_ACU: vi.fn(() => null),
  migrateLegacyTemplateScopeForCurrentChat_ACU: vi.fn(() => null),
  normalizeTemplateScopeIsolationKey_ACU: vi.fn((k: string) => k || ''),
  sanitizeChatSheetsObject_ACU: vi.fn((obj: any) => obj),
  sanitizeTemplateSnapshotForChat_ACU: vi.fn(() => null),
}));

vi.mock('../../../src/service/template/template-preset-service', () => ({
  getDefaultTemplateSnapshot_ACU: vi.fn(() => null),
  getTemplatePreset_ACU: vi.fn(() => null),
}));

import {
  TAVERN_BRIDGE_GLOBAL_KEY_ACU,
  _resetTavernStorageState_ACU,
  initTavernSettingsBridge_ACU,
} from '../../../src/data/storage/tavern-storage';
import { _resetSettingsSaveConfirm_ACU } from '../../../src/data/storage/settings-save-confirm';
import {
  _resetSettingsLoadReadinessForTests_ACU,
  canPersistSettingsNow_ACU,
  getSettingsLoadReadinessSnapshot_ACU,
} from '../../../src/shared/settings-load-readiness';
import {
  _reset_projectedPlotWorldbookScopeKey_ACU,
  loadSettings_ACU,
} from '../../../src/service/settings/settings-service';
import { _resetProfileRecoveryState_ACU } from '../../../src/service/settings/profile-recovery-state';

describe('#88 空宿主根对象加载期零污染验证', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete mockTopLevelWindow[TAVERN_BRIDGE_GLOBAL_KEY_ACU];
    _resetTavernStorageState_ACU();
    _resetSettingsSaveConfirm_ACU();
    _resetSettingsLoadReadinessForTests_ACU();
    _resetProfileRecoveryState_ACU();
    _reset_projectedPlotWorldbookScopeKey_ACU();
  });

  afterEach(() => {
    delete mockTopLevelWindow[TAVERN_BRIDGE_GLOBAL_KEY_ACU];
    _resetTavernStorageState_ACU();
    _resetSettingsSaveConfirm_ACU();
    _resetSettingsLoadReadinessForTests_ACU();
    _resetProfileRecoveryState_ACU();
  });

  it('宿主 extension_settings 无 __userscripts 时，loadSettings_ACU 后不挂 __userscripts 且宿主保存调用 0 次', async () => {
    const saveSettingsDebounced = vi.fn();
    const root: Record<string, any> = {};
    mockTopLevelWindow[TAVERN_BRIDGE_GLOBAL_KEY_ACU] = {
      extension_settings: root,
      saveSettingsDebounced,
    };

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect('__userscripts' in root).toBe(false);
    expect(Object.keys(root)).toEqual([]);
    expect(saveSettingsDebounced).not.toHaveBeenCalled();
    expect(getSettingsLoadReadinessSnapshot_ACU()).toMatchObject({
      storageReadyForSave: true,
      loadedFromDefaults: true,
      serverCheckState: 'required',
    });
    expect(canPersistSettingsNow_ACU()).toBe(false);
  });
});
