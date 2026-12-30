/**
 * tests/service/settings/settings-service.test.ts
 * 设置加载/保存编排 单元测试
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { USER_PREFILL_CONTENT_ACU } from '../../../src/shared/user-prefill.js';
import { ConfigStorageReadError_ACU } from '../../../src/data/storage/config-read';
import { readFillModePreferences_ACU, saveFillModePreferences_ACU } from '../../../src/service/fill-mode/fill-mode-preferences';

const {
  mockSettings,
  mockGlobalMeta,
  mockGetConfigStorage,
  mockIsIndexedDbAvailable,
  mockInitTavernSettingsBridge,
  mockPersistSettingsToStorage,
  mockSaveGlobalMeta,
  mockLoadGlobalMeta,
  mockReadProfileSettings,
  mockReadProfileTemplate,
  mockWriteProfileSettings,
  mockWriteProfileTemplate,
  mockSanitizeSettingsForProfileSave,
  mockSetSettings,
  mockSetTableTemplate,
  mockGetCurrentIsolationKey,
  mockGetCurrentCharSettings,
  mockGetCurrentWorldbookConfig,
  mockEnsureTagRulesCompat,
  mockNormalizeTemplatePresetSelectionValue,
  mockGetCurrentTemplatePresetName,
  mockGetCurrentChatTemplateScopeState,
  mockMigrateLegacyTemplateScopeForCurrentChat,
  mockNormalizeTemplateScopeIsolationKey,
  mockSanitizeTemplateSnapshotForChat,
  mockGetTemplatePreset,
  mockGetDefaultTemplateSnapshot,
  mockGetGlobalTemplateSnapshotForCurrentProfile,
  mockSanitizeChatSheetsObject,
  mockEnsureSheetOrderNumbers,
  mockEnsureConfigIdbCacheLoaded,
  mockMigrateKeyToTavernStorage,
  mockSetPendingSettingsReloadFromIdb,
  mockGetTavernSettingsNamespace,
  mockGetLoadedTavernSettingsWrittenAt,
  mockPersistTavernSettings,
  DEFAULT_TEMPLATE_STR_ACU,
  NEW_DEFAULT_TEMPLATE_STR_ACU,
  CUSTOM_TEMPLATE_STR_ACU,
} = vi.hoisted(() => {
  const mockSettings: any = {
    dataIsolationCode: '',
    dataIsolationEnabled: false,
    charCardPrompt: [],
    mergeSummaryPrompt: '',
    mergeTargetCount: 1,
    mergeBatchSize: 5,
    mergeStartIndex: 1,
    mergeEndIndex: null,
    autoMergeEnabled: false,
    autoMergeThreshold: 20,
    autoMergeReserve: 0,
    deleteStartFloor: null,
    deleteEndFloor: null,
    plotSettings: { plotWorldbookConfig: null },
    plotPresetBindings: {},
    currentTemplatePresetName: '',
    maxConcurrentGroups: 1,
    zeroTkOccupyModeDefault: false,
    characterSettings: {},
  };
  const mockGlobalMeta: any = {
    activeIsolationCode: '',
    isolationCodeList: [],
    migratedLegacySingleStore: true,
    zeroTkOccupyModeGlobal: false,
  };
  const DEFAULT_TEMPLATE_STR_ACU = '{"mate":{"type":"chatSheets","version":1},"sheet_0":{"name":"默认表","content":[["row_id","值"]],"sourceData":{"ddl":"CREATE TABLE default_table (row_id INTEGER PRIMARY KEY, value TEXT);"}}}';
  const NEW_DEFAULT_TEMPLATE_STR_ACU = '{"mate":{"type":"chatSheets","version":1},"sheet_0":{"name":"默认表","content":[["row_id","值"]],"sourceData":{"ddl":"CREATE TABLE default_table (row_id INTEGER PRIMARY KEY, value TEXT);"},"updated":true}}';
  const CUSTOM_TEMPLATE_STR_ACU = '{"mate":{"type":"chatSheets","version":1},"sheet_custom":{"name":"自定义表","content":[["row_id","自定义列"]],"sourceData":{"ddl":"CREATE TABLE custom_table (row_id INTEGER PRIMARY KEY, custom_value TEXT);"}}}';
  return {
    mockSettings,
    mockGlobalMeta,
    mockGetConfigStorage: vi.fn(),
    mockIsIndexedDbAvailable: vi.fn(() => false),
    mockInitTavernSettingsBridge: vi.fn().mockResolvedValue(undefined),
    mockPersistSettingsToStorage: vi.fn(),
    mockSaveGlobalMeta: vi.fn(),
    mockLoadGlobalMeta: vi.fn(),
    mockReadProfileSettings: vi.fn(() => null),
    mockReadProfileTemplate: vi.fn(() => null),
    mockWriteProfileSettings: vi.fn(),
    mockWriteProfileTemplate: vi.fn(),
    mockSanitizeSettingsForProfileSave: vi.fn((obj: any) => ({ ...obj })),
    mockSetSettings: vi.fn((newSettings: any) => {
      Object.assign(mockSettings, newSettings);
    }),
    mockSetTableTemplate: vi.fn(),
    mockGetCurrentIsolationKey: vi.fn(() => ''),
    mockGetCurrentCharSettings: vi.fn(() => ({ worldbookConfig: { zeroTkOccupyMode: false, outlineEntryEnabled: true } })),
    mockGetCurrentWorldbookConfig: vi.fn(() => ({ zeroTkOccupyMode: false, outlineEntryEnabled: true })),
    mockEnsureTagRulesCompat: vi.fn(),
    mockNormalizeTemplatePresetSelectionValue: vi.fn((v: any) => v || ''),
    mockGetCurrentTemplatePresetName: vi.fn(() => ''),
    mockGetCurrentChatTemplateScopeState: vi.fn(() => null),
    mockMigrateLegacyTemplateScopeForCurrentChat: vi.fn(() => null),
    mockNormalizeTemplateScopeIsolationKey: vi.fn((key: any) => key || ''),
    mockSanitizeTemplateSnapshotForChat: vi.fn((str: any) => str ? { templateStr: str } : null),
    mockGetTemplatePreset: vi.fn(() => null),
    mockGetDefaultTemplateSnapshot: vi.fn(() => null),
    mockGetGlobalTemplateSnapshotForCurrentProfile: vi.fn(() => null),
    mockSanitizeChatSheetsObject: vi.fn((obj: any) => obj),
    mockEnsureSheetOrderNumbers: vi.fn(() => false),
    mockEnsureConfigIdbCacheLoaded: vi.fn().mockResolvedValue(undefined),
    mockMigrateKeyToTavernStorage: vi.fn(),
    mockSetPendingSettingsReloadFromIdb: vi.fn(),
    mockGetTavernSettingsNamespace: vi.fn((): Record<string, unknown> | null => null),
    mockGetLoadedTavernSettingsWrittenAt: vi.fn((): number | null => null),
    mockPersistTavernSettings: vi.fn(),
    DEFAULT_TEMPLATE_STR_ACU,
    NEW_DEFAULT_TEMPLATE_STR_ACU,
    CUSTOM_TEMPLATE_STR_ACU,
  };
});

vi.mock('../../../src/shared/data-constants', () => ({
  STORAGE_KEY_ALL_SETTINGS_ACU: 'ACU_ALL_SETTINGS',
  STORAGE_KEY_CUSTOM_TEMPLATE_ACU: 'ACU_CUSTOM_TEMPLATE',
  STORAGE_KEY_GLOBAL_META_ACU: 'ACU_GLOBAL_META',
  STORAGE_KEY_PROFILE_PREFIX_ACU: 'ACU_PROFILE',
  STORAGE_KEY_TEMPLATE_PRESETS_ACU: 'ACU_TEMPLATE_PRESETS',
  getProfileSettingsKey_ACU: (code: string) => `ACU_PROFILE_${code}`,
  getProfileTemplateKey_ACU: (code: string) => `ACU_TEMPLATE_${code}`,
  normalizeIsolationCode_ACU: (code: any) => String(code || '').trim(),
}));

vi.mock('../../../src/shared/defaults-json.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../src/shared/defaults-json.js')>(),
  DEFAULT_BUILTIN_PLOT_PRESETS_ACU: [{ name: '时间召回', _acuBuiltinPresetId: 'time-recall', _acuBuiltinPresetVersion: 'test' }],
  DEFAULT_CHAR_CARD_PROMPT_ACU: [{ role: 'USER', content: '默认提示词' }],
  DEFAULT_CHAR_CARD_PROMPT_SQL_ACU: [{ role: 'USER', content: '默认 sql 提示词' }],
  TABLE_FILL_MAIN_PROMPT_HISTORY_ACU: { native: ['旧默认原生主段'], sql: ['旧默认 sql 主段'] },
  DEFAULT_MERGE_SUMMARY_PROMPT_ACU: '默认合并提示词',
  DEFAULT_PLOT_SETTINGS_ACU: { enabled: false },
  DEFAULT_TABLE_TEMPLATE_ACU: DEFAULT_TEMPLATE_STR_ACU,
  ORIGINAL_DEFAULT_TABLE_TEMPLATE_ACU: JSON.stringify(DEFAULT_TEMPLATE_STR_ACU),
  get TABLE_TEMPLATE_ACU() { return '{"mate":{"type":"chatSheets","version":1}}'; },
  _set_TABLE_TEMPLATE_ACU: mockSetTableTemplate,
}));

vi.mock('../../../src/shared/defaults', () => ({
  DEFAULT_AUTO_UPDATE_FREQUENCY_ACU: 1,
  DEFAULT_AUTO_UPDATE_THRESHOLD_ACU: 3,
  DEFAULT_AUTO_UPDATE_TOKEN_THRESHOLD_ACU: 500,
  TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU: 'test-table-defaults-refresh',
  TABLE_FILL_PROMPT_FORCE_DEFAULT_VERSION_ACU: 'test-prompt-force-default',
  TABLE_FILL_TOOL_PROMPT_UPGRADE_VERSION_ACU: 'test-table-fill-tool-prompt-upgrade',
  TABLE_FILL_TOOL_DEFAULT_OFF_VERSION_ACU: 'test-table-fill-tool-default-off',
  API_PRESET_CONTEXT_TOOL_BACKFILL_VERSION_ACU: 'test-api-preset-context-tool-backfill',
  TEMPLATE_ASSISTANT_PROMPT_FORCE_DEFAULT_VERSION_ACU: 'test-template-assistant-prompt-force-default',
  STREAMING_FORCE_DISABLE_VERSION_ACU: 'test-streaming-force-disable',
  VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU: 'spv3.6.3-keyword-prompt-content-based-refresh',
  VECTOR_MEMORY_SOURCE_TEXT_UPGRADE_VERSION_ACU: 'spv9.2-chronicle-source-text',
  VECTOR_MEMORY_LEGACY_MIN_SCORE_DEFAULTS_ACU: [0.45],
  VECTOR_MEMORY_RECALL_PARAMS_FORCE_OVERRIDE_VERSION_ACU: 'spv9.2-recall-params-force-override',
  VECTOR_MEMORY_RECALL_PARAM_KEYS_ACU: ['summaryIndexKeywordMinRows', 'topK', 'minScore', 'recallCandidateLimit', 'bm25CandidateLimit', 'recentFixedInjectCount', 'rerankBatchSize'],
  SUMMARY_INDEX_V2_WRITER_FORCE_ENABLE_VERSION_ACU: 'spv3.6.10-v2-writer-force-enable',
  USER_PREFILL_PROFILE_FORCE_DEFAULT_VERSION_ACU: 'test-user-prefill-profile-force-default',
  USER_PREFILL_VECTOR_FORCE_DEFAULT_VERSION_ACU: 'test-user-prefill-vector-force-default',
  CREATIVE_IDENTITY_PROMPT_UPGRADE_VERSION_ACU: 'spv9.6-creative-identity-prompt',
  CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU: 'test-content-safety-default-prompts',
  CONTENT_SAFETY_PLOT_PRESET_RESTORE_VERSION_ACU: 'test-content-safety-plot-preset-restore',
  DEFAULT_PROMPTS_REFACTOR_UPGRADE_VERSION_ACU: 'test-t17-prompts-refactor',
  VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU: 'test-t17-keyword-prompt-refactor',
  LEGACY_VECTOR_KEYWORD_PROMPT_GROUPS_V147_ACU: [],

  defaultWorldbookConfig_ACU: {
    zeroTkOccupyMode: false,
    outlineEntryEnabled: true,
  },
  defaultVectorMemoryConfig_ACU: { 
    enabled: false,
    archiveTriggerCount: 9,
    archiveBatchSize: 3,
    archiveMaxConcurrency: 3,
    summaryIndexArchiveMaxConcurrency: 30,
    topK: 200,
    minScore: 0.35,
    recallCandidateLimit: 1000,
    bm25CandidateLimit: 1000,
    summaryIndexKeywordMinRows: 200,
    recentFixedInjectCount: 50,
    summaryIndexV2WriteEnabled: true,
    summaryIndexV2WriteScopeAllowlist: [],
    summaryPromptGroup: [],
    keywordPromptGroup: [],
    keywordGenerationEnabled: true,
    rerankBatchSize: 300,
    summaryIndexChunkChronicleBySentence: false,
  },
  buildDefaultPlotWorldbookConfig_ACU: () => ({ source: 'character', manualSelection: [], enabledEntries: {} }),
  buildDefaultAgentWorldbookPromptTemplates_ACU: () => ({
    agentDecisionPromptSegments: [],
    agentSkillifyPromptSegments: [],
  }),
  buildDefaultAgentWorldbookControl_ACU: () => ({
    enabled: false,
    mode: 'disabled',
    scopeMode: 'follow_worldbook_page_selection',
    agentApiPreset: '',
    agentSkillApiPreset: '',
    contextSettingsConfigured: false,
    contextSettings: {},
    agentDecisionPromptSegments: [],
    agentSkillifyPromptSegments: [],
    maxEntriesPerChannel: { plot: 20, tableFill: 20, finalGeneration: 20 },
  }),
  buildDefaultContentOptimizationPromptGroup_ACU: () => [],
  buildDefaultContentRewritePromptGroup_ACU: () => [],
}));

const profileRecoveryMocks = vi.hoisted(() => ({
  wasGlobalMetaMissingOnLoad: vi.fn(() => false),
}));

vi.mock('../../../src/data/repositories/profile-repo', () => ({
  globalMeta_ACU: mockGlobalMeta,
  loadGlobalMeta_ACU: mockLoadGlobalMeta,
  readProfileSettingsFromStorage_ACU: mockReadProfileSettings,
  readProfileTemplateFromStorage_ACU: mockReadProfileTemplate,
  sanitizeSettingsForProfileSave_ACU: mockSanitizeSettingsForProfileSave,
  saveGlobalMeta_ACU: mockSaveGlobalMeta,
  wasGlobalMetaMissingOnLoad_ACU: profileRecoveryMocks.wasGlobalMetaMissingOnLoad,
  writeProfileSettingsToStorage_ACU: mockWriteProfileSettings,
  writeProfileTemplateToStorage_ACU: mockWriteProfileTemplate,
}));

vi.mock('../../../src/shared/template-preset-utils', () => ({
  getCurrentTemplatePresetName_ACU: mockGetCurrentTemplatePresetName,
  normalizeTemplatePresetSelectionValue_ACU: mockNormalizeTemplatePresetSelectionValue,
}));

vi.mock('../../../src/data/storage/config-storage', () => ({
  persistSettingsToStorage_ACU: mockPersistSettingsToStorage,
}));

vi.mock('../../../src/shared/idb-import-temp', () => ({
  isIndexedDbAvailable_ACU: mockIsIndexedDbAvailable,
}));

vi.mock('../../../src/data/storage/tavern-storage', () => ({
  TAVERN_SETTINGS_NAMESPACE_ACU: 'ACU__userscript_settings_v1',
  TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU: '__acuSettingsWrittenAt',
  configIdbCacheLoaded_ACU: false,
  configIdbRebuilt_ACU: false,
  ensureConfigIdbCacheLoaded_ACU: mockEnsureConfigIdbCacheLoaded,
  getConfigStorage_ACU: mockGetConfigStorage,
  readTavernSettingsNamespace_ACU: mockGetTavernSettingsNamespace,
  getTavernSettingsNamespace_ACU: mockGetTavernSettingsNamespace,
  getLoadedTavernSettingsWrittenAt_ACU: mockGetLoadedTavernSettingsWrittenAt,
  readSettingsWrittenAt_ACU: (entries: any) => {
    const raw = entries && typeof entries === 'object' ? entries.__acuSettingsWrittenAt : undefined;
    const val = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(val) && val > 0 ? val : 0;
  },
  initTavernSettingsBridge_ACU: mockInitTavernSettingsBridge,
  isConfigIdbCacheLoadFailed_ACU: vi.fn(() => false),
  isTavernBridgeInitSettled_ACU: vi.fn(() => true),
  isConfigLoadBackendStale_ACU: vi.fn(() => false),
  markConfigLoadBackend_ACU: vi.fn(),
  retryConfigIdbCacheLoad_ACU: vi.fn().mockResolvedValue(true),
  setConfigBackendStaleHandler_ACU: vi.fn(),
  setConfigIdbStatusHandlers_ACU: vi.fn(),
  migrateKeyToTavernStorageIfNeeded_ACU: mockMigrateKeyToTavernStorage,
  pendingSettingsReloadFromIdb_ACU: false,
  _set_pendingSettingsReloadFromIdb_ACU: mockSetPendingSettingsReloadFromIdb,
  persistTavernSettings_ACU: mockPersistTavernSettings,
}));

const mockPersistenceSnapshot = vi.hoisted(() => ({
  state: 'confirmed',
  latestWriteSeq: 0,
  confirmedWriteSeq: 0,
  lastFailedWriteSeq: 0,
  lastWriteAt: 0,
}));
vi.mock('../../../src/data/storage/settings-save-confirm', () => ({
  getSettingsPersistenceSnapshot_ACU: () => ({ ...mockPersistenceSnapshot }),
}));

vi.mock('../../../src/service/plot/plot-logic', () => ({
  ensureTagRulesCompat_ACU: mockEnsureTagRulesCompat,
}));

vi.mock('../../../src/service/template/template-preset-service', () => ({
  getDefaultTemplateSnapshot_ACU: mockGetDefaultTemplateSnapshot,
  getTemplatePreset_ACU: mockGetTemplatePreset,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  currentChatFileIdentifier_ACU: 'test-char',
  getCurrentIsolationKey_ACU: mockGetCurrentIsolationKey,
  settings_ACU: mockSettings,
  _set_settings_ACU: mockSetSettings,
}));

vi.mock('../../../src/service/settings/settings-readers', () => ({
  getCurrentCharSettings_ACU: mockGetCurrentCharSettings,
  getCurrentWorldbookConfig_ACU: mockGetCurrentWorldbookConfig,
}));

const mockCharacterScope = vi.hoisted(() => ({ key: 'char:alice.png', reliable: true }));
vi.mock('../../../src/service/settings/character-scope', () => ({
  CHARACTER_SCOPE_DEFAULT_KEY_ACU: 'default',
  getLegacyChatScopeKey_ACU: () => 'test-char',
  resolveCurrentCharacterScope_ACU: () => ({ ...mockCharacterScope }),
  getCurrentCharacterScopeKey_ACU: () => mockCharacterScope.key,
}));

vi.mock('../../../src/service/template/chat-scope', () => ({
  getCurrentChatTemplateScopeState_ACU: mockGetCurrentChatTemplateScopeState,
  getGlobalTemplateSnapshotForCurrentProfile_ACU: mockGetGlobalTemplateSnapshotForCurrentProfile,
  migrateLegacyTemplateScopeForCurrentChat_ACU: mockMigrateLegacyTemplateScopeForCurrentChat,
  normalizeTemplateScopeIsolationKey_ACU: mockNormalizeTemplateScopeIsolationKey,
  sanitizeChatSheetsObject_ACU: mockSanitizeChatSheetsObject,
  sanitizeTemplateSnapshotForChat_ACU: mockSanitizeTemplateSnapshotForChat,
}));

vi.mock('../../../src/shared/utils', () => ({
  deepMerge_ACU: (target: any, source: any) => ({ ...target, ...source }),
  ensureSheetOrderNumbers_ACU: mockEnsureSheetOrderNumbers,
  logDebug_ACU: vi.fn(),
  logError_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
}));

import {
  saveSettings_ACU,
  applyPlotWorldbookSelectionForCurrentCharacter_ACU,
  syncPlotWorldbookSelectionToCharacterStore_ACU,
  _reset_projectedPlotWorldbookScopeKey_ACU,
  loadSettings_ACU,
  loadTemplateFromStorage_ACU,
  buildDefaultSettings_ACU,
  applyTemplateScopeForCurrentChat_ACU,
  persistCurrentTemplatePresetName_ACU,
  setGlobalPlotEnabled_ACU,
  setZeroTkOccupyMode_ACU,
  applyCombinedSettingsImport_ACU,
  forceApiPromptPostProcessingOnce_ACU,
  API_POST_PROCESSING_UPGRADE_VERSION_ACU,
  _set_settingsStorageReadyForSave_ACU,
  verifySettingsWithServerBeforeFirstWrite_ACU,
  getSettingsLoadReadinessSnapshot_ACU,
  TEMPLATE_CORRUPT_NOTICE_TEXT_ACU,
} from '../../../src/service/settings/settings-service';
import { SERVER_CONFLICT_NOTICE_TEXT_ACU, _setServerSettingsFetcherForTests_ACU } from '../../../src/service/settings/settings-server-sync';
import { _resetSettingsLoadReadinessForTests_ACU, isProfileTemplateReadFailed_ACU } from '../../../src/shared/settings-load-readiness';
import { __resetNoticeHubForTests_ACU, getNoticeHubSnapshot_ACU } from '../../../src/shared/notice-hub';
import { afterEach } from 'vitest';

beforeEach(() => {
  vi.clearAllMocks();
  __resetNoticeHubForTests_ACU();
  _setServerSettingsFetcherForTests_ACU(null);
  _resetSettingsLoadReadinessForTests_ACU();
  mockGetTavernSettingsNamespace.mockReset().mockReturnValue(null);
  mockGetLoadedTavernSettingsWrittenAt.mockReset().mockReturnValue(null);
  mockPersistTavernSettings.mockReset();
  mockGetConfigStorage.mockReset().mockReturnValue(undefined);
  mockIsIndexedDbAvailable.mockReset().mockReturnValue(false);
  mockPersistSettingsToStorage.mockReset().mockReturnValue(true);
  delete mockSettings.contentSafetyPromptForceDefaultVersion;
  delete mockSettings.contentSafetyPromptBackup;
  delete mockSettings.apiConfig;
  delete mockSettings.apiPresets;
  delete mockSettings.apiPostProcessingUpgradeVersion;
  delete mockSettings.apiPostProcessingUpgradeBackup;
  mockReadProfileSettings.mockReset().mockReturnValue(null);
  mockLoadGlobalMeta.mockReset();
  mockReadProfileTemplate.mockReset().mockReturnValue(null);
  mockGetCurrentWorldbookConfig.mockReset().mockReturnValue({ zeroTkOccupyMode: false, outlineEntryEnabled: true });
  mockGetCurrentChatTemplateScopeState.mockReset().mockReturnValue(null);
  mockMigrateLegacyTemplateScopeForCurrentChat.mockReset().mockReturnValue(null);
  mockNormalizeTemplatePresetSelectionValue.mockReset().mockImplementation((v: any) => v || '');
  mockGetTemplatePreset.mockReset().mockReturnValue(null);
  mockSanitizeTemplateSnapshotForChat.mockReset().mockImplementation((str: any) => str ? { templateStr: str } : null);
  mockGetDefaultTemplateSnapshot.mockReset().mockReturnValue(null);
  mockGetGlobalTemplateSnapshotForCurrentProfile.mockReset().mockReturnValue(null);
  mockSanitizeChatSheetsObject.mockReset().mockImplementation((obj: any) => obj);
  mockEnsureSheetOrderNumbers.mockReset().mockReturnValue(false);
  mockSettings.dataIsolationCode = '';
  mockSettings.dataIsolationEnabled = false;
  mockSettings.storageMode = 'native';
  mockSettings.charCardPrompt = [];
  mockSettings.mergeSummaryPrompt = '';
  mockSettings.plotSettings = { plotWorldbookConfig: null };
  mockSettings.plotPresetBindings = {};
  mockSettings.currentTemplatePresetName = '';
  mockSettings.tableTemplateDefaultsRefreshVersion = '';
  mockSettings.tableFillPromptForceDefaultVersion = '';
  mockSettings.maxConcurrentGroups = 1;
  mockSettings.zeroTkOccupyModeDefault = false;
  mockSettings.characterSettings = {};
  mockGlobalMeta.activeIsolationCode = '';
  mockGlobalMeta.isolationCodeList = [];
  mockGlobalMeta.migratedLegacySingleStore = true;
  mockGlobalMeta.zeroTkOccupyModeGlobal = false;
  mockGlobalMeta.vectorMemoryConfigGlobal = null;
  delete mockSettings.plotWorldbookConfigByCharacter;
  mockCharacterScope.key = 'char:alice.png';
  mockCharacterScope.reliable = true;
  _reset_projectedPlotWorldbookScopeKey_ACU();
  _set_settingsStorageReadyForSave_ACU(true);
});

// ═══ 剧情世界书选择：以角色卡为单位 ═══
describe('applyPlotWorldbookSelectionForCurrentCharacter_ACU', () => {
  const manualSelection = () => ({
    source: 'manual',
    manualSelection: ['旧世界书'],
    enabledEntries: { '旧世界书': [1, 2] },
  });

  it('升级后首次遇到可靠角色卡键：把现有全局选择归入该角色卡（不丢失手动选择）', () => {
    mockSettings.plotSettings = {
      plotWorldbookConfig: manualSelection(),
      promptTemplate: '保留的剧情提示词',
    };

    const result = applyPlotWorldbookSelectionForCurrentCharacter_ACU();

    expect(result).toEqual({ scopeKey: 'char:alice.png', outcome: 'migrated' });
    expect(mockSettings.plotSettings.promptTemplate).toBe('保留的剧情提示词');
    expect(mockSettings.plotSettings.plotWorldbookConfig).toEqual(manualSelection());
    expect(mockSettings.plotWorldbookConfigByCharacter['char:alice.png']).toEqual(manualSelection());
  });

  it('宿主角色状态未就绪且尚无按卡存储时延后迁移，保持当前全局选择', () => {
    mockCharacterScope.key = 'test-char';
    mockCharacterScope.reliable = false;
    mockSettings.plotSettings = { plotWorldbookConfig: manualSelection() };

    const result = applyPlotWorldbookSelectionForCurrentCharacter_ACU();

    expect(result).toEqual({ scopeKey: '', outcome: 'deferred' });
    expect(mockSettings.plotSettings.plotWorldbookConfig).toEqual(manualSelection());
    expect(mockSettings.plotWorldbookConfigByCharacter).toBeUndefined();
    // 延后期间保存设置不得把全局选择写进错误的键
    expect(syncPlotWorldbookSelectionToCharacterStore_ACU()).toBe('');
    expect(mockSettings.plotWorldbookConfigByCharacter).toBeUndefined();
  });

  it('已有该角色卡记录时恢复它，即使运行时字段已被打回默认', () => {
    mockSettings.plotWorldbookConfigByCharacter = { 'char:alice.png': manualSelection() };
    mockSettings.plotSettings = {
      plotWorldbookConfig: { source: 'character', manualSelection: [], enabledEntries: {} },
    };

    const result = applyPlotWorldbookSelectionForCurrentCharacter_ACU();

    expect(result).toEqual({ scopeKey: 'char:alice.png', outcome: 'restored' });
    expect(mockSettings.plotSettings.plotWorldbookConfig).toEqual(manualSelection());
    expect(mockSettings.plotSettings.plotWorldbookConfig).not.toBe(mockSettings.plotWorldbookConfigByCharacter['char:alice.png']);
  });

  it('按卡存储已存在时，新角色卡从默认值开始，不继承上一张卡的选择', () => {
    mockSettings.plotWorldbookConfigByCharacter = { 'char:alice.png': manualSelection() };
    mockSettings.plotSettings = { plotWorldbookConfig: manualSelection() };
    mockCharacterScope.key = 'char:bob.png';

    const result = applyPlotWorldbookSelectionForCurrentCharacter_ACU();

    expect(result).toEqual({ scopeKey: 'char:bob.png', outcome: 'default' });
    expect(mockSettings.plotSettings.plotWorldbookConfig).toEqual({ source: 'character', manualSelection: [], enabledEntries: {} });
    expect(mockSettings.plotWorldbookConfigByCharacter['char:alice.png']).toEqual(manualSelection());
    expect(mockSettings.plotWorldbookConfigByCharacter['char:bob.png']).toEqual({ source: 'character', manualSelection: [], enabledEntries: {} });
  });

  it('同一张卡切换聊天：A 卡手动选择 → 切到 B 卡 → 切回 A 卡仍是手动选择', () => {
    mockGetConfigStorage.mockReturnValue({ _isTavern: true, getItem: vi.fn(), setItem: vi.fn() });
    mockSettings.plotWorldbookConfigByCharacter = {};
    mockSettings.plotSettings = { plotWorldbookConfig: { source: 'character', manualSelection: [], enabledEntries: {} } };

    applyPlotWorldbookSelectionForCurrentCharacter_ACU();
    mockSettings.plotSettings.plotWorldbookConfig.source = 'manual';
    mockSettings.plotSettings.plotWorldbookConfig.manualSelection = ['A 专用书'];
    expect(saveSettings_ACU().saved).toBe(true);

    mockCharacterScope.key = 'char:bob.png';
    expect(applyPlotWorldbookSelectionForCurrentCharacter_ACU().outcome).toBe('default');
    expect(mockSettings.plotSettings.plotWorldbookConfig.source).toBe('character');
    saveSettings_ACU();

    mockCharacterScope.key = 'char:alice.png';
    expect(applyPlotWorldbookSelectionForCurrentCharacter_ACU().outcome).toBe('restored');
    expect(mockSettings.plotSettings.plotWorldbookConfig).toEqual({
      source: 'manual',
      manualSelection: ['A 专用书'],
      enabledEntries: {},
    });
  });

  it('保存时回写到投影所属的角色卡槽位，而不是当前宿主解析出的键', () => {
    mockSettings.plotWorldbookConfigByCharacter = { 'char:alice.png': manualSelection() };
    mockSettings.plotSettings = { plotWorldbookConfig: { source: 'character', manualSelection: [], enabledEntries: {} } };
    applyPlotWorldbookSelectionForCurrentCharacter_ACU();
    mockSettings.plotSettings.plotWorldbookConfig.manualSelection.push('新增书');

    // 模拟宿主已切卡但 CHAT_CHANGED 尚未处理时触发的保存
    mockCharacterScope.key = 'char:bob.png';
    expect(syncPlotWorldbookSelectionToCharacterStore_ACU()).toBe('char:alice.png');
    expect(mockSettings.plotWorldbookConfigByCharacter['char:bob.png']).toBeUndefined();
    expect(mockSettings.plotWorldbookConfigByCharacter['char:alice.png']).toEqual({
      source: 'manual',
      manualSelection: ['旧世界书', '新增书'],
      enabledEntries: { '旧世界书': [1, 2] },
    });
  });

  it('不改动填表世界书配置（characterSettings）', () => {
    const formFillWorldbookConfig = {
      source: 'manual',
      manualSelection: ['填表世界书'],
      enabledEntries: { '填表世界书': [7] },
    };
    mockSettings.characterSettings = { 'char:alice.png': { worldbookConfig: formFillWorldbookConfig } };
    mockSettings.plotSettings = { plotWorldbookConfig: manualSelection() };

    applyPlotWorldbookSelectionForCurrentCharacter_ACU();

    expect(mockSettings.characterSettings['char:alice.png'].worldbookConfig).toBe(formFillWorldbookConfig);
  });
});

// ═══ saveSettings_ACU ═══
describe('saveSettings_ACU', () => {
  beforeEach(() => {
    Object.assign(mockPersistenceSnapshot, { state: 'confirmed', latestWriteSeq: 0, confirmedWriteSeq: 0, lastFailedWriteSeq: 0, lastWriteAt: 0 });
  });

  it('tavern 存储正常时返回 { saved: true, storageType: "tavern" }', () => {
    mockGetConfigStorage.mockReturnValue({ _isTavern: true, getItem: vi.fn(), setItem: vi.fn() });
    mockPersistSettingsToStorage.mockImplementationOnce(() => {
      Object.assign(mockPersistenceSnapshot, { state: 'pending', latestWriteSeq: 1 });
      return true;
    });
    const result = saveSettings_ACU();
    expect(result).toEqual({ saved: true, storageType: 'tavern', persistence: 'pending', writeSeq: 1 });
    expect(mockPersistSettingsToStorage).toHaveBeenCalledTimes(1);
    expect(mockSaveGlobalMeta).toHaveBeenCalledTimes(1);
  });

  it('本次保存中宿主保存调用同步失败时返回 saved:false', () => {
    mockGetConfigStorage.mockReturnValue({ _isTavern: true });
    mockPersistSettingsToStorage.mockImplementationOnce(() => {
      Object.assign(mockPersistenceSnapshot, { state: 'unsaved', latestWriteSeq: 1, lastFailedWriteSeq: 1 });
      return true;
    });
    expect(saveSettings_ACU()).toMatchObject({
      saved: false, storageType: 'tavern', code: 'storage_error', persistence: 'unsaved', writeSeq: 1,
    });
  });

  it('更早的同步失败不改变本次保存结果，但如实返回未落盘状态', () => {
    Object.assign(mockPersistenceSnapshot, { state: 'unsaved', latestWriteSeq: 1, lastFailedWriteSeq: 1 });
    mockGetConfigStorage.mockReturnValue({ _isTavern: true });
    mockPersistSettingsToStorage.mockImplementationOnce(() => {
      Object.assign(mockPersistenceSnapshot, { latestWriteSeq: 2 });
      return true;
    });
    expect(saveSettings_ACU()).toMatchObject({ saved: true, storageType: 'tavern', persistence: 'unsaved', writeSeq: 2 });
  });

  it('非 tavern + IndexedDB 可用时返回 indexeddb 并带 warning', () => {
    mockGetConfigStorage.mockReturnValue({ _isTavern: false });
    mockIsIndexedDbAvailable.mockReturnValue(true);
    const result = saveSettings_ACU();
    expect(result.saved).toBe(true);
    expect(result.storageType).toBe('indexeddb');
    expect(result.warning).toBeDefined();
  });

  it('非 tavern + IndexedDB 不可用时返回 memory 并带 warning', () => {
    mockGetConfigStorage.mockReturnValue({ _isTavern: false });
    mockIsIndexedDbAvailable.mockReturnValue(false);
    const result = saveSettings_ACU();
    expect(result.saved).toBe(true);
    expect(result.storageType).toBe('memory');
    expect(result.warning).toContain('刷新后会丢失');
  });

  it('getConfigStorage 抛错时返回 { saved: false, error }', () => {
    mockGetConfigStorage.mockImplementation(() => { throw new Error('存储异常'); });
    const result = saveSettings_ACU();
    expect(result.saved).toBe(false);
    expect(result.storageType).toBe('memory');
    expect(result.error).toBeDefined();
  });
});

describe('forceApiPromptPostProcessingOnce_ACU', () => {
  beforeEach(() => {
    mockGetConfigStorage.mockReturnValue({ _isTavern: true });
    mockSettings.apiConfig = { promptPostProcessing: '', sendViaTavern: false };
    mockSettings.apiPresets = [
      { name: '预设一', apiConfig: { promptPostProcessing: 'single', sendViaTavern: true }, enabled: false },
      { name: '预设二', apiConfig: { model: 'test-model' } },
    ];
  });

  it('迁移当前配置和全部预设，备份旧模式并将标记与配置一起保存', () => {
    let persisted: any;
    mockPersistSettingsToStorage.mockImplementationOnce((settings: any) => {
      persisted = JSON.parse(JSON.stringify(settings));
      return true;
    });
    forceApiPromptPostProcessingOnce_ACU();
    expect(persisted.apiConfig).toEqual({ promptPostProcessing: 'merge_tools', sendViaTavern: false });
    expect(persisted.apiPresets).toEqual([
      { name: '预设一', apiConfig: { promptPostProcessing: 'merge_tools', sendViaTavern: true }, enabled: false },
      { name: '预设二', apiConfig: { model: 'test-model', promptPostProcessing: 'merge_tools' } },
    ]);
    expect(persisted.apiPostProcessingUpgradeVersion).toBe(API_POST_PROCESSING_UPGRADE_VERSION_ACU);
    expect(persisted.apiPostProcessingUpgradeBackup).toEqual({
      current: '', presets: [
        { name: '预设一', promptPostProcessing: 'single' },
        { name: '预设二', promptPostProcessing: null },
      ],
    });
    expect(mockPersistSettingsToStorage).toHaveBeenCalledTimes(1);
  });

  it('成功迁移后不再覆盖当前配置和预设中的用户修改或原备份', () => {
    forceApiPromptPostProcessingOnce_ACU();
    const backup = structuredClone(mockSettings.apiPostProcessingUpgradeBackup);
    mockSettings.apiConfig.promptPostProcessing = 'strict';
    mockSettings.apiPresets[0].apiConfig.promptPostProcessing = 'single';
    mockPersistSettingsToStorage.mockClear();
    forceApiPromptPostProcessingOnce_ACU();
    expect(mockSettings.apiConfig.promptPostProcessing).toBe('strict');
    expect(mockSettings.apiPresets[0].apiConfig.promptPostProcessing).toBe('single');
    expect(mockSettings.apiPostProcessingUpgradeBackup).toEqual(backup);
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
  });

  it.each([false, true])('保存失败恢复字段存在性、旧标记和备份，允许重试（有旧标记：%s）', hasPrevious => {
    const previousBackup = { current: 'strict', presets: [] };
    if (hasPrevious) {
      mockSettings.apiPostProcessingUpgradeVersion = 'previous-upgrade';
      mockSettings.apiPostProcessingUpgradeBackup = previousBackup;
    }
    const before = structuredClone({ apiConfig: mockSettings.apiConfig, apiPresets: mockSettings.apiPresets });
    mockPersistSettingsToStorage.mockReturnValueOnce(false);
    forceApiPromptPostProcessingOnce_ACU();
    expect(mockSettings.apiConfig).toEqual(before.apiConfig);
    expect(mockSettings.apiPresets).toEqual(before.apiPresets);
    expect(Object.hasOwn(mockSettings.apiPresets[1].apiConfig, 'promptPostProcessing')).toBe(false);
    if (hasPrevious) {
      expect(mockSettings.apiPostProcessingUpgradeVersion).toBe('previous-upgrade');
      expect(mockSettings.apiPostProcessingUpgradeBackup).toBe(previousBackup);
    } else {
      expect(Object.hasOwn(mockSettings, 'apiPostProcessingUpgradeVersion')).toBe(false);
      expect(Object.hasOwn(mockSettings, 'apiPostProcessingUpgradeBackup')).toBe(false);
    }
    forceApiPromptPostProcessingOnce_ACU();
    expect(mockSettings.apiConfig.promptPostProcessing).toBe('merge_tools');
    expect(mockSettings.apiPostProcessingUpgradeVersion).toBe(API_POST_PROCESSING_UPGRADE_VERSION_ACU);
    expect(mockPersistSettingsToStorage).toHaveBeenCalledTimes(2);
  });

  it('设置尚未可靠加载时不修改配置也不写入标记', () => {
    _set_settingsStorageReadyForSave_ACU(false);
    forceApiPromptPostProcessingOnce_ACU();
    expect(mockSettings.apiConfig.promptPostProcessing).toBe('');
    expect(Object.hasOwn(mockSettings, 'apiPostProcessingUpgradeVersion')).toBe(false);
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
  });
});

// ═══ buildDefaultSettings_ACU ═══
describe('buildDefaultSettings_ACU', () => {
  it('返回包含所有必要字段的默认设置对象', () => {
    const defaults = buildDefaultSettings_ACU();
    expect(defaults.apiConfig).toBeDefined();
    expect(defaults.apiConfig.useMainApi).toBe(true);
    expect(defaults.autoUpdateThreshold).toBe(3);
    expect(defaults.autoUpdateEnabled).toBe(true);
    expect(defaults.maxConcurrentGroups).toBe(1);
    expect(defaults.discardUnauthorizedTableEditsEnabled).toBe(true);
    expect(defaults.storageMode).toBe('native');
    expect(defaults.promptTemplateSettings).toBeDefined();
    expect(defaults.promptTemplateSettings.enabled).toBe(true);
    expect(defaults.contentOptimizationSettings).toBeDefined();
    expect(defaults.contentOptimizationSettings.enabled).toBe(false);
  });

  it('plotSettings 是深拷贝，修改不影响默认常量', () => {
    const defaults1 = buildDefaultSettings_ACU();
    const defaults2 = buildDefaultSettings_ACU();
    defaults1.plotSettings.customField = 'modified';
    expect(defaults2.plotSettings.customField).toBeUndefined();
  });

  it('characterSettings 初始为空对象', () => {
    const defaults = buildDefaultSettings_ACU();
    expect(defaults.characterSettings).toEqual({});
  });
});

// ═══ applyCombinedSettingsImport_ACU ═══
describe('applyCombinedSettingsImport_ACU', () => {
  beforeEach(() => {
    // saveSettings_ACU 内部会调用 getConfigStorage，需要 mock
    mockGetConfigStorage.mockReturnValue({ _isTavern: true });
  });

  it('导入 prompt 字段', () => {
    const fields = applyCombinedSettingsImport_ACU({
      prompt: [{ role: 'USER', content: '新提示词' }],
    });
    expect(fields).toContain('charCardPrompt');
    expect(mockSettings.charCardPrompt).toEqual([{ role: 'USER', content: '新提示词' }]);
  });

  it('导入合并设置字段', () => {
    const fields = applyCombinedSettingsImport_ACU({
      autoMergeEnabled: true,
      autoMergeThreshold: 30,
      mergeBatchSize: 10,
    });
    expect(fields).toContain('autoMergeEnabled');
    expect(fields).toContain('autoMergeThreshold');
    expect(mockSettings.autoMergeEnabled).toBe(true);
    expect(mockSettings.autoMergeThreshold).toBe(30);
    expect(mockSettings.mergeBatchSize).toBe(10);
  });

  it('导入 AI 改表助手提示词段（归一化 role 与空内容过滤）', () => {
    const fields = applyCombinedSettingsImport_ACU({
      templateAssistantPromptSegments: [
        { role: 'system', content: '规则一', deletable: false },
        { role: 'weird', content: '   ' },
        { role: 'assistant', content: '样例' },
      ],
    });
    expect(fields).toContain('templateAssistantPromptSegments');
    expect(mockSettings.templateAssistantPromptSegments).toEqual([
      { role: 'SYSTEM', content: '规则一', deletable: false, pinned: false },
      { role: 'assistant', content: '样例', deletable: true, pinned: false },
    ]);
  });

  it('templateAssistantPromptSegments 非数组时不导入', () => {
    mockSettings.templateAssistantPromptSegments = [{ role: 'SYSTEM', content: '原有' }];
    const fields = applyCombinedSettingsImport_ACU({ templateAssistantPromptSegments: 'not-array' });
    expect(fields).not.toContain('templateAssistantPromptSegments');
    expect(mockSettings.templateAssistantPromptSegments).toEqual([{ role: 'SYSTEM', content: '原有' }]);
  });

  it('空对象不修改任何字段', () => {
    const fields = applyCombinedSettingsImport_ACU({});
    // 不包含 charCardPrompt（因为 combinedData.prompt 不是数组）
    expect(fields).not.toContain('charCardPrompt');
  });

  it('导入后调用 saveSettings_ACU 持久化', () => {
    applyCombinedSettingsImport_ACU({ prompt: [{ role: 'USER', content: '测试' }] });
    expect(mockPersistSettingsToStorage).toHaveBeenCalled();
  });

  it('保存失败时回滚全部导入字段并抛错', () => {
    mockSettings.charCardPrompt = [{ role: 'USER', content: '原有' }];
    mockSettings.mergeSummaryPrompt = '原有合并';
    mockPersistSettingsToStorage.mockImplementationOnce(() => {
      throw new Error('存储写入失败');
    });

    expect(() => applyCombinedSettingsImport_ACU({
      prompt: [{ role: 'USER', content: '新提示词' }],
      mergeSummaryPrompt: '新合并',
    })).toThrow('合并配置保存失败');

    // 回滚：恢复导入前值
    expect(mockSettings.charCardPrompt).toEqual([{ role: 'USER', content: '原有' }]);
    expect(mockSettings.mergeSummaryPrompt).toBe('原有合并');
  });

  it('保存返回 saved:false 时回滚全部导入字段并抛错', () => {
    mockSettings.charCardPrompt = [{ role: 'USER', content: '原有' }];
    mockSettings.mergeSummaryPrompt = '原有合并';
    _set_settingsStorageReadyForSave_ACU(false);

    expect(() => applyCombinedSettingsImport_ACU({
      prompt: [{ role: 'USER', content: '新提示词' }],
      mergeSummaryPrompt: '新合并',
    })).toThrow();

    expect(mockSettings.charCardPrompt).toEqual([{ role: 'USER', content: '原有' }]);
    expect(mockSettings.mergeSummaryPrompt).toBe('原有合并');
    _set_settingsStorageReadyForSave_ACU(true);
  });
});

// ═══ persistCurrentTemplatePresetName_ACU ═══
describe('persistCurrentTemplatePresetName_ACU', () => {
  it('settingsObj 为 null 时返回空字符串', () => {
    expect(persistCurrentTemplatePresetName_ACU(null, '预设A')).toBe('');
  });

  it('save=true 时固定持久化到默认配置档', () => {
    const obj: any = { dataIsolationCode: 'code1' };
    persistCurrentTemplatePresetName_ACU(obj, '预设A', { save: true });
    expect(obj.currentTemplatePresetName).toBe('预设A');
    expect(mockPersistSettingsToStorage).toHaveBeenCalledWith(obj, '');
  });

  it('save=false 时不触发持久化', () => {
    const obj: any = {};
    persistCurrentTemplatePresetName_ACU(obj, '预设B', { save: false });
    expect(obj.currentTemplatePresetName).toBe('预设B');
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
  });
});

// ═══ setZeroTkOccupyMode_ACU ═══
describe('setZeroTkOccupyMode_ACU', () => {
  beforeEach(() => {
    mockGetConfigStorage.mockReturnValue({ _isTavern: true });
  });

  it('启用时设置 zeroTkOccupyMode=true 且 outlineEntryEnabled=false', () => {
    const cfg: any = { zeroTkOccupyMode: false, outlineEntryEnabled: true };
    mockGetCurrentWorldbookConfig.mockReturnValue(cfg);
    setZeroTkOccupyMode_ACU(true);
    expect(cfg.zeroTkOccupyMode).toBe(true);
    expect(cfg.outlineEntryEnabled).toBe(false);
    expect(mockSettings.zeroTkOccupyModeDefault).toBe(true);
    expect(mockGlobalMeta.zeroTkOccupyModeGlobal).toBe(true);
    expect(mockSaveGlobalMeta).toHaveBeenCalled();
  });

  it('禁用时设置 zeroTkOccupyMode=false 且 outlineEntryEnabled=true', () => {
    const cfg: any = { zeroTkOccupyMode: true, outlineEntryEnabled: false };
    mockGetCurrentWorldbookConfig.mockReturnValue(cfg);
    setZeroTkOccupyMode_ACU(false);
    expect(cfg.zeroTkOccupyMode).toBe(false);
    expect(cfg.outlineEntryEnabled).toBe(true);
    expect(mockSettings.zeroTkOccupyModeDefault).toBe(false);
  });
});

// ═══ applyTemplateScopeForCurrentChat_ACU ═══
describe('applyTemplateScopeForCurrentChat_ACU', () => {
  it('chat_override 模式：使用聊天级模板覆盖', () => {
    mockGetCurrentChatTemplateScopeState.mockReturnValue({
      mode: 'chat_override',
      templateStr: '{"mate":{"type":"chatSheets"},"sheet_0":{"name":"覆盖表"}}',
      presetName: '预设X',
    });
    mockSanitizeTemplateSnapshotForChat.mockReturnValue({
      templateStr: '{"mate":{"type":"chatSheets"},"sheet_0":{"name":"覆盖表"}}',
    });

    const result = applyTemplateScopeForCurrentChat_ACU();
    expect(result).not.toBeNull();
    expect(result!.mode).toBe('chat_override');
    expect(mockSetTableTemplate).toHaveBeenCalled();
  });

  it('preset_link 兼容模式：应用后对外按聊天快照处理', () => {
    mockGetCurrentChatTemplateScopeState.mockReturnValue({
      mode: 'preset_link',
      presetName: '预设A',
    });
    mockNormalizeTemplatePresetSelectionValue.mockReturnValue('预设A');
    mockGetTemplatePreset.mockReturnValue({ templateStr: '{"sheet_0":{}}' });
    mockSanitizeTemplateSnapshotForChat.mockReturnValue({ templateStr: '{"sheet_0":{}}' });

    const result = applyTemplateScopeForCurrentChat_ACU();
    expect(result).not.toBeNull();
    expect(result!.mode).toBe('chat_override');
    expect(result!.presetName).toBe('预设A');
  });

  it('无有效快照时回退到全局模板', () => {
    mockGetCurrentChatTemplateScopeState.mockReturnValue(null);
    mockMigrateLegacyTemplateScopeForCurrentChat.mockReturnValue(null);
    mockGetGlobalTemplateSnapshotForCurrentProfile.mockReturnValue({
      templateStr: '{"sheet_0":{"name":"全局表"}}',
    });

    const result = applyTemplateScopeForCurrentChat_ACU();
    expect(result).not.toBeNull();
    expect(result!.mode).toBe('inherit_global');
  });

  it('所有快照都无效时返回 null', () => {
    mockGetCurrentChatTemplateScopeState.mockReturnValue(null);
    mockMigrateLegacyTemplateScopeForCurrentChat.mockReturnValue(null);
    mockGetGlobalTemplateSnapshotForCurrentProfile.mockReturnValue(null);

    const result = applyTemplateScopeForCurrentChat_ACU();
    expect(result).toBeNull();
  });
});

// ═══ loadSettings_ACU ═══
describe('loadSettings_ACU', () => {
  beforeEach(() => {
    mockGetConfigStorage.mockReturnValue({
      _isTavern: true,
      getItem: vi.fn(() => null),
      removeItem: vi.fn(),
    });
    mockReadProfileSettings.mockReturnValue(null);
    mockReadProfileTemplate.mockReturnValue(null);
  });

  it('无保存设置时使用默认值', () => {
    loadSettings_ACU();
    // _set_settings_ACU 应被调用，传入默认设置
    expect(mockSetSettings).toHaveBeenCalled();
    const calledWith = mockSetSettings.mock.calls[0][0];
    expect(calledWith.autoUpdateEnabled).toBe(true);
    expect(calledWith.maxConcurrentGroups).toBe(1);
    expect(calledWith.discardUnauthorizedTableEditsEnabled).toBe(true);
  });

  it('新安装全部关闭，首次保存前不写入默认值', () => {
    loadSettings_ACU();
    expect(Object.values(mockSettings.independentModules.enabled)).toEqual(Array(8).fill(false));
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
  });

  it.each(['native', 'sqlite'])('旧设置 %s 按启用状态迁移并持久化，已有字段不再迁移', storageMode => {
    vi.stubGlobal('window', { localStorage: { getItem: () => JSON.stringify({ devOptions: { developerOptionsEnabled: true } }) } });
    try {
      mockReadProfileSettings.mockReturnValue({
        storageMode, continuationPageEnabled: true, worldSimulationPageEnabled: true,
        plotSettings: { agentWorldbookControl: { mode: 'agent' } },
        contentOptimizationSettings: { enabled: true },
      });
      loadSettings_ACU();
      const enabled = { continuation: true, worldSimulation: true, agent: true, developer: true,
        contentReplace: true, externalImport: true, deskPet: true, sqlConsole: true };
      expect(mockSettings.independentModules).toEqual({ enabled });
      expect(mockPersistSettingsToStorage).toHaveBeenCalledWith(expect.objectContaining({ independentModules: { enabled } }), '');
      for (const independentModules of [{ enabled: { continuation: false } }, { enabled: 'broken' }, null]) {
        mockReadProfileSettings.mockReturnValue({ independentModules, continuationPageEnabled: true });
        loadSettings_ACU();
        expect(mockSettings.independentModules).toEqual(independentModules);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    [{ continuationPageEnabled: true, externalImportPageEnabled: false, desktopPetEnabled: true }, { continuation: true, externalImport: false, deskPet: true }],
    [{ continuationPageEnabled: false, externalImportPageEnabled: true, desktopPetEnabled: false }, { continuation: false, externalImport: true, deskPet: false }],
    [{}, { continuation: true, externalImport: true, deskPet: true }],
  ])('旧续写、外部导入、桌宠开关 %j 分别迁移，缺省开启', (legacy, expected) => {
    mockReadProfileSettings.mockReturnValue(legacy);
    loadSettings_ACU();
    expect(mockSettings.independentModules.enabled).toMatchObject(expected);
  });

  it('无旧 Agent 字段时迁移保留卡级接管，旧续写页关闭时续写模块关闭', async () => {
    const runtime = await import('../../../src/service/agent/agent-worldbook-runtime-state');
    mockReadProfileSettings.mockReturnValue({ continuationPageEnabled: false });
    loadSettings_ACU();
    expect(mockSettings.independentModules.enabled).toEqual({
      agent: true, continuation: false, developer: false, worldSimulation: false,
      contentReplace: false, externalImport: true, deskPet: true, sqlConsole: true,
    });
    expect(runtime.isAgentWorldbookRuntimeEnabled_ACU()).toBe(false);
    try {
      const card = { ...mockSettings.plotSettings.agentWorldbookControl, mode: 'agent', enabled: true };
      expect(runtime.setLoadedAgentWorldbookControl_ACU(card, runtime.getAgentWorldbookRuntimeRevision_ACU())).toBe(true);
      expect(runtime.isAgentWorldbookRuntimeEnabled_ACU()).toBe(true);
      mockSettings.independentModules.enabled.agent = false;
      expect(runtime.isAgentWorldbookRuntimeEnabled_ACU()).toBe(false);
    } finally {
      runtime.resetAgentWorldbookRuntime_ACU();
    }
  });

  it.each([true, false])('旧正文替换实际启用值 %s 优先于冲突的页面偏好，不改变自动执行设置', enabled => {
    mockReadProfileSettings.mockReturnValue({
      contentOptimizationSettings: { enabled, enabledPreference: !enabled, enabledSwitchTouched: true, autoOptimize: false },
    });
    loadSettings_ACU();
    expect(mockSettings.independentModules.enabled.contentReplace).toBe(enabled);
    expect(mockSettings.contentOptimizationSettings.autoOptimize).toBe(false);
  });

  it('旧版手选书仅用作正文替换的独立初始值，不共享数组或覆盖已有选择', () => {
    const plotWorldbookConfig = { source: 'manual', manualSelection: ['剧情书'] };
    mockReadProfileSettings.mockReturnValue({ plotSettings: { plotWorldbookConfig } });
    loadSettings_ACU();
    const loaded = mockSetSettings.mock.calls[0][0];
    expect(loaded.contentOptimizationSettings.worldbookConfig).toEqual(plotWorldbookConfig);
    expect(loaded.contentOptimizationSettings.worldbookConfig.manualSelection).not.toBe(plotWorldbookConfig.manualSelection);
    const own = { source: 'manual', manualSelection: ['正文书'] };
    mockReadProfileSettings.mockReturnValue({ plotSettings: { plotWorldbookConfig }, contentOptimizationSettings: { worldbookConfig: own } });
    loadSettings_ACU();
    expect(mockSetSettings.mock.calls.at(-1)![0].contentOptimizationSettings.worldbookConfig).toEqual(own);
  });

  it('合并已保存设置并升级时间召回旧尾段，保留自定义且持久化', () => {
    mockGlobalMeta.plotEnabledGlobal = true;
    const rules = { role: 'USER', content: '自定义时间分组规则', deletable: false };
    const legacyTail = { role: 'assistant', content: '收到，天之音开始执行！', enabled: false, deletable: true };
    const group = [rules, legacyTail];
    const customGroup = [rules, { ...legacyTail }];
    mockReadProfileSettings.mockReturnValue({
      autoUpdateEnabled: false,
      customField: '自定义值',
      userPrefillProfileForceDefaultVersion: 'test-user-prefill-profile-force-default',
      contentSafetyPromptForceDefaultVersion: 'test-content-safety-default-prompts',
      creativeIdentityPromptUpgradeVersion: 'spv9.6-creative-identity-prompt',
      plotSettings: {
        enabled: true,
        lastUsedPresetName: '时间召回',
        recallCount: 7,
        promptGroup: group,
        plotTasks: [{ id: 'defaultPlotTask', enabled: false, promptGroup: group }],
        promptPresets: [{ name: '时间召回', _acuBuiltinPresetId: 'time-recall', _acuBuiltinPresetVersion: 'test', promptGroup: group, plotTasks: [{ id: 'defaultPlotTask', promptGroup: group }] }, { name: '自定义', promptGroup: customGroup }],
      },
    });
    loadSettings_ACU();
    expect(mockSetSettings).toHaveBeenCalled();
    // deepMerge 的 mock 实现是 { ...target, ...source }，source 覆盖 target
    const calledWith = mockSetSettings.mock.calls[0][0];
    expect(calledWith.autoUpdateEnabled).toBe(false);
    expect(calledWith.customField).toBe('自定义值');
    expect(calledWith.discardUnauthorizedTableEditsEnabled).toBe(true);
    const expectedGroup = [rules, { ...legacyTail, role: 'user', content: USER_PREFILL_CONTENT_ACU }];
    expect(mockSettings.plotSettings.promptGroup).toEqual(expectedGroup);
    expect(mockSettings.plotSettings.plotTasks[0]).toMatchObject({ enabled: false, promptGroup: expectedGroup });
    expect(mockSettings.plotSettings.promptPresets[0].promptGroup).toEqual(expectedGroup);
    expect(mockSettings.plotSettings.promptPresets[0].plotTasks[0].promptGroup).toEqual(expectedGroup);
    expect(mockSettings.plotSettings.promptPresets[1].promptGroup).toEqual(customGroup);
    expect(mockSettings.plotSettings).toMatchObject({ enabled: true, recallCount: 7 });
    expect(mockPersistSettingsToStorage).toHaveBeenCalledWith(mockSettings, expect.any(String));
    expect(group.at(-1)).toEqual(legacyTail);
  });

  it('补齐缺失的 V2 rollout 开关与 allowlist，且持久化全局配置', () => {
    mockReadProfileSettings.mockReturnValue({});
    mockGlobalMeta.vectorMemoryConfigGlobal = {
      defaultsRefreshVersion: 'old-vector-defaults',
    };

    loadSettings_ACU();

    expect(mockGlobalMeta.vectorMemoryConfigGlobal.summaryIndexV2WriteEnabled).toBe(true);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.summaryIndexV2WriteScopeAllowlist).toEqual([]);
    expect(mockSaveGlobalMeta).toHaveBeenCalled();
  });

  it('当前 defaults marker 下仍补齐缺失的 V2 rollout 字段并持久化，不触发关键词默认值覆盖', () => {
    mockReadProfileSettings.mockReturnValue({});
    mockGlobalMeta.vectorMemoryConfigGlobal = {
      defaultsRefreshVersion: 'spv3.6.3-keyword-prompt-content-based-refresh',
      contentSafetyPromptForceDefaultVersion: 'test-content-safety-default-prompts',
      keywordPromptGroup: [{ content: '用户自定义关键词提示词' }],
    };

    loadSettings_ACU();

    expect(mockGlobalMeta.vectorMemoryConfigGlobal.summaryIndexV2WriteEnabled).toBe(true);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.summaryIndexV2WriteScopeAllowlist).toEqual([]);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.keywordPromptGroup).toEqual([{ content: '用户自定义关键词提示词' }]);
    expect(mockSaveGlobalMeta).toHaveBeenCalled();
  });

  it('spv9.2 源文本升级：minScore 仍是旧默认 0.45 时迁到新默认，并写入 marker', () => {
    mockReadProfileSettings.mockReturnValue({});
    mockGlobalMeta.vectorMemoryConfigGlobal = {
      defaultsRefreshVersion: 'spv3.6.3-keyword-prompt-content-based-refresh',
      minScore: 0.45,
      contentSafetyPromptForceDefaultVersion: 'test-content-safety-default-prompts',
      keywordPromptGroup: [{ content: '用户自定义关键词提示词' }],
    };

    loadSettings_ACU();

    const config = mockGlobalMeta.vectorMemoryConfigGlobal;
    expect(config.minScore).toBe(0.35);
    expect(config.sourceTextUpgradeVersion).toBe('spv9.2-chronicle-source-text');
    expect(config.keywordGenerationEnabled).toBe(true);
    expect(config.rerankBatchSize).toBe(300);
    expect(config.summaryIndexChunkChronicleBySentence).toBe(false);
    // 独立 marker 不得触发关键词提示词覆盖。
    expect(config.keywordPromptGroup).toEqual([{ content: '用户自定义关键词提示词' }]);
    expect(mockSaveGlobalMeta).toHaveBeenCalled();
  });

  it('spv9.2 源文本升级：用户自定义过的 minScore 不动；已写 marker 后不再迁移', () => {
    // 召回参数强制覆盖 marker 已写入，单独验证源文本迁移只碰旧默认值。
    mockGlobalMeta.vectorMemoryConfigGlobal = {
      defaultsRefreshVersion: 'spv3.6.3-keyword-prompt-content-based-refresh',
      recallParamsForceOverrideVersion: 'spv9.2-recall-params-force-override',
      minScore: 0.6,
    };
    loadSettings_ACU();
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.minScore).toBe(0.6);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.sourceTextUpgradeVersion).toBe('spv9.2-chronicle-source-text');

    mockGlobalMeta.vectorMemoryConfigGlobal = {
      defaultsRefreshVersion: 'spv3.6.3-keyword-prompt-content-based-refresh',
      sourceTextUpgradeVersion: 'spv9.2-chronicle-source-text',
      recallParamsForceOverrideVersion: 'spv9.2-recall-params-force-override',
      minScore: 0.45,
      keywordGenerationEnabled: false,
    };
    loadSettings_ACU();
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.minScore).toBe(0.45);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.keywordGenerationEnabled).toBe(false);
  });

  it('spv9.2 召回参数一次性强制覆盖：只刷召回参数，不动 API/密钥/模型/提示词/命名空间', () => {
    mockReadProfileSettings.mockReturnValue({});
    mockGlobalMeta.vectorMemoryConfigGlobal = {
      defaultsRefreshVersion: 'spv3.6.3-keyword-prompt-content-based-refresh',
      sourceTextUpgradeVersion: 'spv9.2-chronicle-source-text',
      summaryIndexKeywordMinRows: 100,
      topK: 60,
      minScore: 0.6,
      recallCandidateLimit: 300,
      bm25CandidateLimit: 300,
      recentFixedInjectCount: 1,
      rerankBatchSize: 50,
      embeddingEndpoint: 'https://user-embedding.test',
      embeddingApiKey: 'sk-user',
      embeddingModel: 'user-model',
      rerankEndpoint: 'https://user-rerank.test',
      rerankModel: 'user-rerank',
      vectorNamespace: 'my-space',
      keywordApiPreset: 'kw-preset',
      keywordGenerationEnabled: false,
      contentSafetyPromptForceDefaultVersion: 'test-content-safety-default-prompts',
      keywordPromptGroup: [{ content: '用户自定义关键词提示词' }],
    };

    loadSettings_ACU();

    const config = mockGlobalMeta.vectorMemoryConfigGlobal;
    expect(config.summaryIndexKeywordMinRows).toBe(200);
    expect(config.topK).toBe(200);
    expect(config.minScore).toBe(0.35);
    expect(config.recallCandidateLimit).toBe(1000);
    expect(config.bm25CandidateLimit).toBe(1000);
    expect(config.recentFixedInjectCount).toBe(50);
    expect(config.rerankBatchSize).toBe(300);
    expect(config.recallParamsForceOverrideVersion).toBe('spv9.2-recall-params-force-override');
    expect(config.embeddingEndpoint).toBe('https://user-embedding.test');
    expect(config.embeddingApiKey).toBe('sk-user');
    expect(config.embeddingModel).toBe('user-model');
    expect(config.rerankEndpoint).toBe('https://user-rerank.test');
    expect(config.rerankModel).toBe('user-rerank');
    expect(config.vectorNamespace).toBe('my-space');
    expect(config.keywordApiPreset).toBe('kw-preset');
    expect(config.keywordGenerationEnabled).toBe(false);
    expect(config.keywordPromptGroup).toEqual([{ content: '用户自定义关键词提示词' }]);
    expect(mockSaveGlobalMeta).toHaveBeenCalled();
  });

  it('spv9.2 召回参数 marker 已写入后，保留用户之后自行修改的召回参数', () => {
    mockGlobalMeta.vectorMemoryConfigGlobal = {
      defaultsRefreshVersion: 'spv3.6.3-keyword-prompt-content-based-refresh',
      sourceTextUpgradeVersion: 'spv9.2-chronicle-source-text',
      recallParamsForceOverrideVersion: 'spv9.2-recall-params-force-override',
      topK: 80,
      minScore: 0.5,
      recentFixedInjectCount: 20,
    };

    loadSettings_ACU();

    expect(mockGlobalMeta.vectorMemoryConfigGlobal.topK).toBe(80);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.minScore).toBe(0.5);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.recentFixedInjectCount).toBe(20);
  });

  it('一次性强制开启 V2 writer：未标记 marker 的显式 false 会被反转为 true 并写入 marker', () => {
    mockReadProfileSettings.mockReturnValue({});
    mockGlobalMeta.vectorMemoryConfigGlobal = {
      defaultsRefreshVersion: 'spv3.6.3-keyword-prompt-content-based-refresh',
      summaryIndexV2WriteEnabled: false,
      summaryIndexV2WriteScopeAllowlist: ['scope-user-configured'],
    };

    loadSettings_ACU();

    expect(mockGlobalMeta.vectorMemoryConfigGlobal.summaryIndexV2WriteEnabled).toBe(true);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.summaryIndexV2WriteScopeAllowlist).toEqual(['scope-user-configured']);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.summaryIndexV2WriteForceEnableVersion)
      .toBe('spv3.6.10-v2-writer-force-enable');
    expect(mockSaveGlobalMeta).toHaveBeenCalled();
  });

  it('已标记 V2 writer force enable marker 后，保留用户手动关闭的 writer 显式意图', () => {
    mockGlobalMeta.vectorMemoryConfigGlobal = {
      defaultsRefreshVersion: 'spv3.6.3-keyword-prompt-content-based-refresh',
      summaryIndexV2WriteEnabled: false,
      summaryIndexV2WriteScopeAllowlist: ['scope-user-configured'],
      summaryIndexV2WriteForceEnableVersion: 'spv3.6.10-v2-writer-force-enable',
    };

    loadSettings_ACU();

    expect(mockGlobalMeta.vectorMemoryConfigGlobal.summaryIndexV2WriteEnabled).toBe(false);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.summaryIndexV2WriteScopeAllowlist).toEqual(['scope-user-configured']);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.summaryIndexV2WriteForceEnableVersion)
      .toBe('spv3.6.10-v2-writer-force-enable');
  });

  it.each(['corrupt', 'read_failed'] as const)('读取异常 %s 时停止启动和保存，可靠重载后恢复', reason => {
    const failure = new ConfigStorageReadError_ACU('profile', reason);
    mockReadProfileSettings.mockImplementation(() => { throw failure; });
    expect(() => loadSettings_ACU()).toThrow(failure);
    expect(mockSetSettings).not.toHaveBeenCalled();
    expect(mockSaveGlobalMeta).not.toHaveBeenCalled();
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
    expect(mockMigrateKeyToTavernStorage).not.toHaveBeenCalled();
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'storage_error' });
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
    mockReadProfileSettings.mockReturnValue({ autoUpdateEnabled: true });
    expect(() => loadSettings_ACU()).not.toThrow();
    expect(saveSettings_ACU().saved).toBe(true);
  });

  it.each(['global-corrupt', 'profile-corrupt', 'migration-corrupt', 'global-read-failed', 'profile-read-failed', 'template-read-failed'] as const)(
    '真实 repository 启动保护：%s 保留原文且不写回', async scenario => {
      const repo = await vi.importActual<typeof import('../../../src/data/repositories/profile-repo')>(
        '../../../src/data/repositories/profile-repo',
      );
      const values = new Map<string, string>([
        ['ACU_GLOBAL_META', JSON.stringify({ activeIsolationCode: '', migratedLegacySingleStore: true })],
        ['ACU_PROFILE_', '{"apiConfig":{"model":"saved"}}'],
        ['ACU_TEMPLATE_', DEFAULT_TEMPLATE_STR_ACU],
      ]);
      if (scenario === 'global-corrupt') values.set('ACU_GLOBAL_META', '{"activeIsolationCode":"","vectorMemoryConfigGlobal":');
      if (scenario === 'profile-corrupt') values.set('ACU_PROFILE_', '{"apiConfig":');
      if (scenario === 'migration-corrupt') {
        values.set('ACU_GLOBAL_META', '{"activeIsolationCode":"","migratedLegacySingleStore":false}');
        values.set('ACU_ALL_SETTINGS', '{"apiConfig":');
      }
      const original = new Map(values);
      const storage = {
        _isTavern: true,
        getItem: vi.fn((key: string) => {
          if ((scenario === 'global-read-failed' && key === 'ACU_GLOBAL_META') ||
              (scenario === 'profile-read-failed' && key === 'ACU_PROFILE_') ||
              (scenario === 'template-read-failed' && key === 'ACU_TEMPLATE_')) throw new Error('unavailable');
          return values.get(key) ?? null;
        }),
        setItem: vi.fn((key: string, value: string) => values.set(key, value)),
        removeItem: vi.fn((key: string) => values.delete(key)),
      };
      mockGetConfigStorage.mockReturnValue(storage);
      mockLoadGlobalMeta.mockImplementation(() => Object.assign(mockGlobalMeta, repo.loadGlobalMeta_ACU()));
      mockReadProfileSettings.mockImplementation(repo.readProfileSettingsFromStorage_ACU);
      mockReadProfileTemplate.mockImplementation(repo.readProfileTemplateFromStorage_ACU);
      expect(() => loadSettings_ACU()).toThrow(expect.objectContaining({
        reason: scenario.endsWith('read-failed') ? 'read_failed' : 'corrupt',
      }));
      expect(mockSetSettings).not.toHaveBeenCalled();
      expect(mockSaveGlobalMeta).not.toHaveBeenCalled();
      expect(mockWriteProfileSettings).not.toHaveBeenCalled();
      expect(mockWriteProfileTemplate).not.toHaveBeenCalled();
      expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
      expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'storage_error' });
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(storage.removeItem).not.toHaveBeenCalled();
      expect(values).toEqual(original);
    },
  );

  it('真实 repository 启动保护：template-corrupt 隔离暂用默认模板、发出可见提示且普通保存不覆盖原模板', async () => {
    const repo = await vi.importActual<typeof import('../../../src/data/repositories/profile-repo')>(
      '../../../src/data/repositories/profile-repo',
    );
    const corruptRaw = '{"mate":{"type":"chatSheets"}';
    const values = new Map<string, string>([
      ['ACU_GLOBAL_META', JSON.stringify({ activeIsolationCode: '', migratedLegacySingleStore: true })],
      ['ACU_PROFILE_', '{"apiConfig":{"model":"saved"}}'],
      ['ACU_TEMPLATE_', corruptRaw],
    ]);
    const storage = {
      _isTavern: true,
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => values.set(key, value)),
      removeItem: vi.fn((key: string) => values.delete(key)),
    };
    mockGetConfigStorage.mockReturnValue(storage);
    mockLoadGlobalMeta.mockImplementation(() => Object.assign(mockGlobalMeta, repo.loadGlobalMeta_ACU()));
    mockReadProfileSettings.mockImplementation(repo.readProfileSettingsFromStorage_ACU);
    mockReadProfileTemplate.mockImplementation(repo.readProfileTemplateFromStorage_ACU);
    mockGetDefaultTemplateSnapshot.mockReturnValue({ templateStr: NEW_DEFAULT_TEMPLATE_STR_ACU });

    expect(() => loadSettings_ACU()).not.toThrow();
    expect(isProfileTemplateReadFailed_ACU('')).toBe(true);
    expect(mockWriteProfileTemplate).not.toHaveBeenCalled();
    expect(values.get('ACU_TEMPLATE_')).toBe(corruptRaw);
    expect(getNoticeHubSnapshot_ACU().notices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'warning', text: TEMPLATE_CORRUPT_NOTICE_TEXT_ACU }),
      ]),
    );

    // 后续普通设置保存不覆盖原损坏模板，且保持模板读取失败隔离态
    expect(saveSettings_ACU().saved).toBe(true);
    expect(values.get('ACU_TEMPLATE_')).toBe(corruptRaw);
    expect(isProfileTemplateReadFailed_ACU('')).toBe(true);

    // 用户主动保存/导入模板后，解除默认 profile 的模板读取失败隔离态
    repo.saveCurrentProfileTemplate_ACU(DEFAULT_TEMPLATE_STR_ACU, { dataIsolationCode: 'saved' });
    expect(values.get('ACU_TEMPLATE_')).toBe(DEFAULT_TEMPLATE_STR_ACU);
    expect(isProfileTemplateReadFailed_ACU('')).toBe(false);
  });

  it('一次性默认模板刷新会覆盖旧默认模板', () => {
    mockReadProfileSettings.mockReturnValue({});
    mockReadProfileTemplate.mockReturnValue(DEFAULT_TEMPLATE_STR_ACU);
    mockGetDefaultTemplateSnapshot.mockReturnValue({ templateStr: NEW_DEFAULT_TEMPLATE_STR_ACU });

    loadSettings_ACU();

    expect(mockSetTableTemplate).toHaveBeenCalledWith(NEW_DEFAULT_TEMPLATE_STR_ACU);
    expect(mockWriteProfileTemplate).toHaveBeenCalledWith('', NEW_DEFAULT_TEMPLATE_STR_ACU);
    expect(mockSettings.tableTemplateDefaultsRefreshVersion).toBe('test-table-defaults-refresh');
  });

  it('一次性默认模板刷新遇到命名预设时只记录版本，不覆盖模板', () => {
    mockReadProfileSettings.mockReturnValue({ currentTemplatePresetName: '我的预设' });
    mockReadProfileTemplate.mockReturnValue(DEFAULT_TEMPLATE_STR_ACU);
    mockGetDefaultTemplateSnapshot.mockReturnValue({ templateStr: NEW_DEFAULT_TEMPLATE_STR_ACU });

    loadSettings_ACU();

    expect(mockNormalizeTemplatePresetSelectionValue).toHaveBeenCalledWith('我的预设');
    expect(mockSettings.currentTemplatePresetName).toBe('我的预设');
    expect(mockWriteProfileTemplate).not.toHaveBeenCalledWith('', NEW_DEFAULT_TEMPLATE_STR_ACU);
    expect(mockSetTableTemplate).not.toHaveBeenCalledWith(NEW_DEFAULT_TEMPLATE_STR_ACU);
    expect(mockSettings.tableTemplateDefaultsRefreshVersion).toBe('test-table-defaults-refresh');
  });

  it('一次性默认模板刷新会保留结构不同的用户自定义默认槽位模板', () => {
    mockReadProfileTemplate.mockReturnValue(CUSTOM_TEMPLATE_STR_ACU);
    mockGetDefaultTemplateSnapshot.mockReturnValue({ templateStr: NEW_DEFAULT_TEMPLATE_STR_ACU });

    loadSettings_ACU();

    expect(mockWriteProfileTemplate).not.toHaveBeenCalledWith('', NEW_DEFAULT_TEMPLATE_STR_ACU);
    expect(mockSetTableTemplate).not.toHaveBeenCalledWith(NEW_DEFAULT_TEMPLATE_STR_ACU);
    expect(mockSettings.tableTemplateDefaultsRefreshVersion).toBe('test-table-defaults-refresh');
  });

  it('加载旧配置时自动清除已移除的严格 JSON 遗留字段', () => {
    mockReadProfileSettings.mockReturnValue({
      strictJsonTableFillEnabled: true,
      strictJsonCharCardPrompt: [{ role: 'USER', content: '旧提示词' }],
      strictJsonSqlCharCardPrompt: [{ role: 'USER', content: '旧 sql 提示词' }],
      strictJsonTableFillForceDisableVersion: 'legacy-marker',
    });

    loadSettings_ACU();

    expect(mockSettings).not.toHaveProperty('strictJsonTableFillEnabled');
    expect(mockSettings).not.toHaveProperty('strictJsonCharCardPrompt');
    expect(mockSettings).not.toHaveProperty('strictJsonSqlCharCardPrompt');
    expect(mockSettings).not.toHaveProperty('strictJsonTableFillForceDisableVersion');
  });

  it('一次性强制恢复会覆盖用户自定义的填表提示词', () => {
    mockReadProfileSettings.mockReturnValue({
      storageMode: 'native',
      charCardPrompt: [{ role: 'USER', content: '用户自定义提示词', enabled: false }],
    });

    loadSettings_ACU();

    expect(mockSettings.charCardPrompt).toEqual([{ role: 'USER', content: '默认提示词' }]);
    expect(mockSettings.tableFillPromptForceDefaultVersion).toBe('test-prompt-force-default');
  });

  it('SQLite 模式的一次性强制恢复使用 SQL 默认填表提示词', () => {
    mockReadProfileSettings.mockReturnValue({
      storageMode: 'sqlite',
      charCardPrompt: [{ role: 'USER', content: '我自己写的提示词' }],
    });

    loadSettings_ACU();

    expect(mockSettings.charCardPrompt).toEqual([{ role: 'USER', content: '默认 sql 提示词' }]);
    expect(mockSettings.tableFillPromptForceDefaultVersion).toBe('test-prompt-force-default');
  });

  it('已记录强制恢复版本时不再改写用户后续自定义提示词', () => {
    mockReadProfileSettings.mockReturnValue({
      tableFillPromptForceDefaultVersion: 'test-prompt-force-default',
      contentSafetyPromptForceDefaultVersion: 'test-content-safety-default-prompts',
      charCardPrompt: [{ role: 'USER', content: '迁移后再次自定义' }],
    });

    loadSettings_ACU();

    expect(mockSettings.charCardPrompt[0].content).toBe('迁移后再次自定义');
  });

  it('一次性强制恢复会清空 AI 改表助手自定义提示词并写入 marker', () => {
    mockReadProfileSettings.mockReturnValue({
      templateAssistantPromptSegments: [
        { role: 'SYSTEM', content: '历史自定义改表助手提示词', deletable: false, pinned: true },
      ],
    });

    loadSettings_ACU();

    // 空数组不是空提示词：它是既有契约，运行时会回退到内置伪 role 默认提示词。
    expect(mockSettings.templateAssistantPromptSegments).toEqual([]);
    expect(mockSettings.templateAssistantPromptForceDefaultVersion)
      .toBe('test-template-assistant-prompt-force-default');
    expect(mockPersistSettingsToStorage).toHaveBeenCalled();
  });

  it('已记录 AI 改表助手恢复 marker 后，保留用户后续保存的自定义提示词', () => {
    const customized = [
      { role: 'SYSTEM', content: '迁移后再次自定义的改表助手提示词', deletable: false, pinned: true },
    ];
    mockReadProfileSettings.mockReturnValue({
      templateAssistantPromptForceDefaultVersion: 'test-template-assistant-prompt-force-default',
      contentSafetyPromptForceDefaultVersion: 'test-content-safety-default-prompts',
      templateAssistantPromptSegments: customized,
    });

    loadSettings_ACU();

    expect(mockSettings.templateAssistantPromptSegments).toEqual(customized);
    expect(mockSettings.templateAssistantPromptForceDefaultVersion)
      .toBe('test-template-assistant-prompt-force-default');
  });

  it('多个一次性升级在加载结束合并为一次设置保存', () => {
    mockReadProfileSettings.mockReturnValue({
      templateAssistantPromptSegments: [{ role: 'SYSTEM', content: '历史自定义', deletable: false }],
      charCardPrompt: [{ role: 'USER', content: '用户自定义提示词' }],
    });

    loadSettings_ACU();

    expect(mockSettings.tableFillPromptForceDefaultVersion).toBe('test-prompt-force-default');
    expect(mockSettings.templateAssistantPromptForceDefaultVersion).toBe('test-template-assistant-prompt-force-default');
    expect(mockPersistSettingsToStorage).toHaveBeenCalledTimes(1);
  });

  it('加载期统一保存失败时不抛错，下一次加载重试', () => {
    mockReadProfileSettings.mockReturnValue({
      charCardPrompt: [{ role: 'USER', content: '用户自定义提示词' }],
    });
    mockPersistSettingsToStorage.mockReturnValue(false);

    expect(() => loadSettings_ACU()).not.toThrow();
    expect(mockPersistSettingsToStorage).toHaveBeenCalledTimes(1);
    mockPersistSettingsToStorage.mockReturnValue(true);
  });

});

describe('混合算法召回条数一次性升级', () => {
  // 仓库走真实 JSON 读写与门禁，宿主只用当前测试的内存副本。
  const values = new Map<string, string>();
  const storage = {
    _isTavern: true,
    getItem: (key: string) => values.get(key) ?? null,
    getTavernItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => values.set(key, value)),
  };
  function seed(preferences?: unknown) {
    const meta = JSON.parse(values.get('ACU_GLOBAL_META') ?? '{"migratedLegacySingleStore":true}');
    values.set('ACU_GLOBAL_META', JSON.stringify({ ...meta, formFillPreferencesGlobal: preferences }));
  }
  function stored() {
    return JSON.parse(values.get('ACU_GLOBAL_META')!).formFillPreferencesGlobal;
  }
  function customize(resultCount: number) {
    const { preferences } = readFillModePreferences_ACU();
    return saveFillModePreferences_ACU({ ...preferences, hybridAlgo: { ...preferences.hybridAlgo, resultCount } });
  }

  beforeEach(async () => {
    const repo = await vi.importActual<typeof import('../../../src/data/repositories/profile-repo')>(
      '../../../src/data/repositories/profile-repo',
    );
    values.clear();
    values.set('ACU_PROFILE_', '{}');
    values.set('ACU_TEMPLATE_', DEFAULT_TEMPLATE_STR_ACU);
    mockGetConfigStorage.mockReturnValue(storage);
    mockReadProfileSettings.mockImplementation(repo.readProfileSettingsFromStorage_ACU);
    mockReadProfileTemplate.mockImplementation(repo.readProfileTemplateFromStorage_ACU);
    profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockImplementation(repo.wasGlobalMetaMissingOnLoad_ACU);
    mockLoadGlobalMeta.mockImplementation(() => {
      delete mockGlobalMeta.formFillPreferencesGlobal;
      return Object.assign(mockGlobalMeta, repo.loadGlobalMeta_ACU());
    });
    mockSaveGlobalMeta.mockImplementation(options => {
      Object.assign(repo.globalMeta_ACU, mockGlobalMeta);
      return repo.saveGlobalMeta_ACU(options);
    });
  });
  afterEach(() => {
    mockSaveGlobalMeta.mockReset();
    profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(false);
    delete mockGlobalMeta.formFillPreferencesGlobal;
    _setServerSettingsFetcherForTests_ACU(null);
  });

  it.each([12, 20, 30, 50])('旧值 %i 只覆盖一次，保留原始字段，手调回 20 后切换聊天不重置', count => {
    const original = {
      schemaVersion: 1, selectedMode: 'vector', classic: { recentChronicleRows: 9 },
      vector: { resultCount: 99, candidateLimit: 400 }, unknown: ['keep'],
      hybridAlgo: { resultCount: count, recentFixedCount: 4, minRelevance: 0.22, mmrPenalty: 0.6,
        recencyHalfLifeRows: 35, backfillMaxRetries: 7, extra: 'keep' },
    };
    seed(original);
    loadSettings_ACU();
    expect(stored()).toEqual({ ...original, hybridAlgo: { ...original.hybridAlgo, resultCount: 30 }, hybridAlgoResultCount30Applied: true });
    expect(readFillModePreferences_ACU().preferences.hybridAlgo.resultCount).toBe(30);
    expect(mockSaveGlobalMeta).toHaveBeenCalledTimes(1);
    expect(customize(20).ok).toBe(true);
    mockCharacterScope.key = 'char:bob.png';
    loadSettings_ACU();
    expect(stored().hybridAlgo.resultCount).toBe(20);
    expect(readFillModePreferences_ACU().preferences.hybridAlgo.resultCount).toBe(20);
  });

  // 先跑完其他升级，保留已就绪的配置档以单独验证全局迁移分支。
  function settleProfile() {
    seed();
    loadSettings_ACU();
    const profile = JSON.stringify(mockSettings);
    values.set('ACU_PROFILE_', profile);
    mockPersistSettingsToStorage.mockClear();
    mockSaveGlobalMeta.mockClear();
    return profile;
  }

  it('配置档已就绪时仅写全局一次，完成后重载不重复写入', () => {
    const profile = settleProfile();
    seed({ selectedMode: 'hybrid_algo', hybridAlgo: { resultCount: 50 } });
    loadSettings_ACU();
    expect(stored().hybridAlgo.resultCount).toBe(30);
    loadSettings_ACU();
    expect(mockSaveGlobalMeta).toHaveBeenCalledTimes(1);
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
    expect(values.get('ACU_PROFILE_')).toBe(profile);
  });

  it.each(['broken', { hybridAlgo: [] }, { hybridAlgo: { resultCount: 201 } }])(
    '损坏偏好 %j 继续诊断并保留原始值', raw => {
      seed(raw);
      loadSettings_ACU();
      const { preferences, diagnostics } = readFillModePreferences_ACU();
      expect(preferences.hybridAlgo.resultCount).toBe(30);
      expect(diagnostics).toHaveLength(1);
      expect(stored()).toEqual(raw);
    },
  );

  it.each(['ACU_GLOBAL_META', 'ACU_PROFILE_', '未连接酒馆', '缺配置档'])('加载保护：%s 不触发迁移写入', localKey => {
    settleProfile();
    const old = { hybridAlgo: { resultCount: 12 } };
    seed(old);
    if (localKey === '缺配置档') values.delete('ACU_PROFILE_');
    mockGetConfigStorage.mockReturnValue({
      ...storage, _isTavern: localKey !== '未连接酒馆',
      getTavernItem: (key: string) => key === localKey ? null : storage.getItem(key),
    });
    loadSettings_ACU();
    expect(mockSaveGlobalMeta).not.toHaveBeenCalled();
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
    expect(stored()).toEqual(old);
    expect(mockGlobalMeta.formFillPreferencesGlobal).toEqual(old);
  });

  it.each([undefined, { selectedMode: 'classic' }, { hybridAlgo: { recentFixedCount: 3 } }])(
    '缺项 %j 不补写原始偏好，首次自定义后重载仍有效', raw => {
      seed(raw);
      loadSettings_ACU();
      expect(stored()).toEqual(raw);
      expect(readFillModePreferences_ACU().preferences.hybridAlgo.resultCount).toBe(30);
      expect(customize(1).ok).toBe(true);
      loadSettings_ACU();
      expect(readFillModePreferences_ACU().preferences.hybridAlgo.resultCount).toBe(1);
    },
  );

  it('新装核对前拒绝保存并回滚，核对通过后首次自定义与标记一起保存', async () => {
    _setServerSettingsFetcherForTests_ACU(vi.fn().mockResolvedValue({ status: 'empty', namespace: null }));
    loadSettings_ACU();
    expect(customize(200).ok).toBe(false);
    expect(mockGlobalMeta).not.toHaveProperty('formFillPreferencesGlobal');
    expect(values.has('ACU_GLOBAL_META')).toBe(false);
    await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(customize(200).ok).toBe(true);
    loadSettings_ACU();
    expect(readFillModePreferences_ACU().preferences.hybridAlgo.resultCount).toBe(200);
  });

  it('写入失败不留下标记，重载重试，手动保存失败回滚已迁移值', () => {
    const old = { hybridAlgo: { resultCount: 12 } };
    seed(old);
    storage.setItem.mockImplementationOnce(() => { throw new Error('offline'); });
    loadSettings_ACU();
    expect(stored()).toEqual(old);
    expect(mockGlobalMeta.formFillPreferencesGlobal).toEqual(old);
    loadSettings_ACU();
    expect(stored().hybridAlgo.resultCount).toBe(30);
    storage.setItem.mockImplementationOnce(() => { throw new Error('offline'); });
    expect(customize(15).ok).toBe(false);
    expect(mockGlobalMeta.formFillPreferencesGlobal).toEqual(stored());
    expect(stored().hybridAlgo.resultCount).toBe(30);
  });
});

// ═══ #88 多设备访问防默认覆盖：加载期禁写 + 首次写入前服务器核对 ═══
describe('#88 设置防覆盖保护', () => {
  beforeEach(() => {
    mockGetConfigStorage.mockReturnValue({
      _isTavern: true,
      getItem: vi.fn(() => null),
      removeItem: vi.fn(),
      keys: vi.fn(() => []),
    });
    mockReadProfileSettings.mockReturnValue(null);
    mockReadProfileTemplate.mockReturnValue(null);
    mockSaveGlobalMeta.mockReturnValue(true);
    profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(false);
  });

  afterEach(() => {
    _setServerSettingsFetcherForTests_ACU(null);
    profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(false);
  });

  it('globalMeta、配置档设置与模板均缺失时，加载期仅在内存填充默认值，零写回', () => {
    profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(true);
    mockGetDefaultTemplateSnapshot.mockReturnValue({ templateStr: NEW_DEFAULT_TEMPLATE_STR_ACU });

    loadSettings_ACU();

    expect(mockSetSettings).toHaveBeenCalled();
    expect(mockSetTableTemplate).toHaveBeenCalled();
    expect(mockSaveGlobalMeta).not.toHaveBeenCalled();
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
    expect(mockWriteProfileSettings).not.toHaveBeenCalled();
    expect(mockWriteProfileTemplate).not.toHaveBeenCalled();
    expect(getSettingsLoadReadinessSnapshot_ACU()).toMatchObject({
      loadedFromDefaults: true,
      serverCheckState: 'required',
    });
  });

  it('仅配置档设置缺失（globalMeta 存在但无交火配置）时，加载期不写回任何键', () => {
    profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(false);
    mockGlobalMeta.vectorMemoryConfigGlobal = null;
    delete mockGlobalMeta.plotEnabledGlobal;

    loadSettings_ACU();

    expect(mockSaveGlobalMeta).not.toHaveBeenCalled();
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
    expect(mockWriteProfileSettings).not.toHaveBeenCalled();
    expect(mockWriteProfileTemplate).not.toHaveBeenCalled();
    expect(getSettingsLoadReadinessSnapshot_ACU()).toMatchObject({
      loadedFromDefaults: true,
      serverCheckState: 'required',
    });
  });

  it('globalMeta.vectorMemoryConfigGlobal 迁移但配置档设置缺失时，加载期仅在内存完成迁移、绝不写回 globalMeta 或默认配置档设置', () => {
    mockGlobalMeta.vectorMemoryConfigGlobal = {
      defaultsRefreshVersion: 'old-vector-defaults',
    };
    mockReadProfileSettings.mockReturnValue(null);

    loadSettings_ACU();

    expect(mockGlobalMeta.vectorMemoryConfigGlobal.defaultsRefreshVersion)
      .toBe('spv3.6.3-keyword-prompt-content-based-refresh');
    expect(mockSaveGlobalMeta).not.toHaveBeenCalled();
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
    expect(mockWriteProfileSettings).not.toHaveBeenCalled();
    expect(getSettingsLoadReadinessSnapshot_ACU()).toMatchObject({
      loadedFromDefaults: true,
      serverCheckState: 'required',
    });
  });

  it('globalMeta 缺失但默认槽位存在旧设置时，加载期仍禁止自动写回以免固化空隔离码', () => {
    profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(true);
    mockReadProfileSettings.mockReturnValue({
      charCardPrompt: [{ role: 'USER', content: '已有自定义提示词' }],
    });

    loadSettings_ACU();

    expect(mockSaveGlobalMeta).not.toHaveBeenCalled();
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
    expect(mockWriteProfileSettings).not.toHaveBeenCalled();
    expect(mockWriteProfileTemplate).not.toHaveBeenCalled();
  });

  it.each(['{broken-json', '{}', '[]', '{"mate":{"type":"chatSheets"}}', '{"sheet_0":{"name":"缺mate"}}'])(
    '模板损坏（%s）时 loadTemplateFromStorage_ACU 隔离暂用默认模板、给出可见提示且绝不写回原模板',
    raw => {
      __resetNoticeHubForTests_ACU();
      mockReadProfileTemplate.mockReturnValue(raw);

      const res = loadTemplateFromStorage_ACU('');

      expect(res).toEqual({ loaded: 'corrupt_fallback', changed: false });
      expect(isProfileTemplateReadFailed_ACU('')).toBe(true);
      expect(mockWriteProfileTemplate).not.toHaveBeenCalled();
      expect(getNoticeHubSnapshot_ACU().notices).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'warning', text: TEMPLATE_CORRUPT_NOTICE_TEXT_ACU }),
        ]),
      );
    },
  );

  it('模板存储层读取失败（read_failed）时 loadTemplateFromStorage_ACU 保留结构化错误不静默吞掉', () => {
    mockReadProfileTemplate.mockImplementation(() => {
      throw new ConfigStorageReadError_ACU('ACU_TEMPLATE_', 'read_failed');
    });

    expect(() => loadTemplateFromStorage_ACU('')).toThrow(expect.objectContaining({
      code: 'CONFIG_STORAGE_READ_FAILED',
      reason: 'read_failed',
    }));
    expect(mockWriteProfileTemplate).not.toHaveBeenCalled();
  });

  it('已保存模板已是归一化状态时，加载期不重复写回模板', () => {
    const normalized = '{"mate":{"type":"chatSheets","version":1,"updateConfigUiSentinel":-1},"sheet_0":{"name":"自定义表","content":[["row_id","列"]],"sourceData":{"ddl":"CREATE TABLE t (row_id INTEGER PRIMARY KEY);"}}}';
    mockReadProfileTemplate.mockReturnValue(normalized);

    const res = loadTemplateFromStorage_ACU('');

    expect(res).toEqual({ loaded: 'persisted', changed: false });
    expect(mockWriteProfileTemplate).not.toHaveBeenCalled();
  });

  it('默认态首次写入前向服务器核对：确认服务器为空后解锁保存并退出默认态', async () => {
    profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(true);
    const fetcher = vi.fn().mockResolvedValue({ status: 'empty', namespace: null });
    _setServerSettingsFetcherForTests_ACU(fetcher);

    loadSettings_ACU();

    // 首次同步写入被拦下并触发后台服务器核对
    const firstAttempt = saveSettings_ACU();
    expect(firstAttempt).toMatchObject({ saved: false, code: 'settings_loading' });
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
    expect(mockSaveGlobalMeta).not.toHaveBeenCalled();

    // 等待核对完成（与上面自动触发的请求共享同一 promise）
    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(getSettingsLoadReadinessSnapshot_ACU()).toMatchObject({
      loadedFromDefaults: true,
      serverCheckState: 'verified',
    });

    // 核对通过后重试保存成功，并解除默认态标记
    const secondAttempt = saveSettings_ACU();
    expect(secondAttempt.saved).toBe(true);
    expect(mockPersistSettingsToStorage).toHaveBeenCalledTimes(1);
    expect(getSettingsLoadReadinessSnapshot_ACU().loadedFromDefaults).toBe(false);
  });

  it('默认态首次写入前向服务器核对：服务器已存在配置时拒绝覆盖、只读回填并重载真实配置', async () => {
    const ns: Record<string, unknown> = {};
    const store = {
      _isTavern: true,
      getItem: vi.fn((key: string) => (Object.prototype.hasOwnProperty.call(ns, key) ? ns[key] : null)),
      removeItem: vi.fn((key: string) => { delete ns[key]; }),
      keys: vi.fn(() => Object.keys(ns)),
    };
    mockGetConfigStorage.mockReturnValue(store);
    mockGetTavernSettingsNamespace.mockReturnValue(ns);
    mockLoadGlobalMeta.mockImplementation(() => {
      const raw = ns.ACU_GLOBAL_META;
      if (!raw) {
        profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(true);
        Object.assign(mockGlobalMeta, { activeIsolationCode: '', isolationCodeList: [], migratedLegacySingleStore: true });
      } else {
        profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(false);
        Object.assign(mockGlobalMeta, JSON.parse(String(raw)));
      }
      return mockGlobalMeta;
    });
    mockReadProfileSettings.mockImplementation((code: string) => {
      const raw = ns[`ACU_PROFILE_${code}`];
      return raw ? JSON.parse(String(raw)) : null;
    });

    // 1) 启动时本地命名空间为空 -> 加载默认值，零写入
    loadSettings_ACU();
    expect(mockSettings.autoUpdateEnabled).toBe(true);
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();

    // 2) 服务器实际上存有另一台设备的真实配置
    const serverNs = {
      ACU_GLOBAL_META: JSON.stringify({ activeIsolationCode: '', isolationCodeList: [], migratedLegacySingleStore: true }),
      ACU_PROFILE_: JSON.stringify({ autoUpdateEnabled: false, customField: 'from-device-a' }),
      __acuSettingsWrittenAt: 1700000000000,
    };
    _setServerSettingsFetcherForTests_ACU(vi.fn().mockResolvedValue({ status: 'present', namespace: serverNs }));

    // 3) 首次写入被拦截；核对发现服务器已有设置 -> 只读回填并重载，不调用 persistTavernSettings_ACU
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'settings_loading' });
    const verifyResult = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verifyResult).toMatchObject({
      status: 'conflict',
      reason: 'server_has_settings',
      hydrated: true,
      reloaded: true,
    });
    expect(mockPersistTavernSettings).not.toHaveBeenCalled();
    expect(mockSettings.autoUpdateEnabled).toBe(false);
    expect(mockSettings.customField).toBe('from-device-a');
    expect(getNoticeHubSnapshot_ACU().notices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'warning', text: SERVER_CONFLICT_NOTICE_TEXT_ACU }),
      ]),
    );
    expect(getSettingsLoadReadinessSnapshot_ACU()).toMatchObject({
      loadedFromDefaults: false,
      serverCheckState: 'not_required',
    });
  });

  it('默认态首次写入前服务器核对失败时 fail-closed，持续阻止默认配置写入', async () => {
    profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(true);
    _setServerSettingsFetcherForTests_ACU(vi.fn().mockRejectedValue(new Error('网络不可达')));

    loadSettings_ACU();

    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'settings_loading' });
    const verifyResult = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verifyResult).toEqual({ status: 'error', error: '网络不可达' });
    expect(getSettingsLoadReadinessSnapshot_ACU()).toMatchObject({
      loadedFromDefaults: true,
      serverCheckState: 'error',
      serverCheckError: '网络不可达',
    });

    // 再次尝试保存仍然被拦截且暴露 server_check_failed，绝不把网络失败当成空配置放行
    const retry = saveSettings_ACU();
    expect(retry).toMatchObject({ saved: false, code: 'server_check_failed', error: '网络不可达' });
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
    expect(mockSaveGlobalMeta).not.toHaveBeenCalled();
  });

  it('启动早期读空但随后宿主回填了本地酒馆命名空间：saveSettings_ACU 同步拦截并重载，绝不覆盖', () => {
    const ns: Record<string, unknown> = {};
    const store = {
      _isTavern: true,
      getItem: vi.fn((key: string) => (Object.prototype.hasOwnProperty.call(ns, key) ? ns[key] : null)),
      removeItem: vi.fn(),
      keys: vi.fn(() => Object.keys(ns)),
    };
    mockGetConfigStorage.mockReturnValue(store);
    mockLoadGlobalMeta.mockImplementation(() => {
      const raw = ns.ACU_GLOBAL_META;
      profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(!raw);
      if (raw) Object.assign(mockGlobalMeta, JSON.parse(String(raw)));
      return mockGlobalMeta;
    });
    mockReadProfileSettings.mockImplementation((code: string) => {
      const raw = ns[`ACU_PROFILE_${code}`];
      return raw ? JSON.parse(String(raw)) : null;
    });

    loadSettings_ACU();
    expect(getSettingsLoadReadinessSnapshot_ACU().loadedFromDefaults).toBe(true);

    // 模拟宿主 applySettingsSnapshot 在插件启动后才填充 extension_settings
    ns.ACU_GLOBAL_META = JSON.stringify({ activeIsolationCode: '', isolationCodeList: [], migratedLegacySingleStore: true });
    ns.ACU_PROFILE_ = JSON.stringify({ autoUpdateEnabled: false, customField: 'host-late-hydrated' });

    const res = saveSettings_ACU();
    expect(res).toMatchObject({ saved: false, code: 'server_conflict' });
    expect(getNoticeHubSnapshot_ACU().notices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'warning', text: SERVER_CONFLICT_NOTICE_TEXT_ACU }),
      ]),
    );
    expect(mockSettings.autoUpdateEnabled).toBe(false);
    expect(mockSettings.customField).toBe('host-late-hydrated');
    expect(getSettingsLoadReadinessSnapshot_ACU().loadedFromDefaults).toBe(false);
  });

  it('默认态未核对前，setGlobalPlotEnabled / setZeroTkOccupyMode / persistCurrentTemplatePresetName 同样被阻断', () => {
    profileRecoveryMocks.wasGlobalMetaMissingOnLoad.mockReturnValue(true);
    _setServerSettingsFetcherForTests_ACU(vi.fn(() => new Promise(() => { /* keep pending */ })));

    loadSettings_ACU();
    mockSaveGlobalMeta.mockClear();
    mockPersistSettingsToStorage.mockClear();

    setGlobalPlotEnabled_ACU(false);
    setZeroTkOccupyMode_ACU(true);
    persistCurrentTemplatePresetName_ACU(mockSettings, '测试预设', { save: true });

    expect(mockSaveGlobalMeta).not.toHaveBeenCalled();
    expect(mockPersistSettingsToStorage).not.toHaveBeenCalled();
  });

  it('加载期非 ConfigStorageReadError_ACU 异常保留阶段与底层错误名，绝不泄露配置原文或密钥', () => {
    mockReadProfileSettings.mockImplementation(() => {
      throw new TypeError('sk-live-secret-api-key-123456 {"apiKey":"top-secret"}');
    });

    let caught: any;
    try {
      loadSettings_ACU();
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(ConfigStorageReadError_ACU);
    expect(caught).toMatchObject({
      code: 'CONFIG_STORAGE_READ_FAILED',
      reason: 'read_failed',
      stage: 'profile_settings',
      causeName: 'TypeError',
    });
    expect(String(caught)).not.toContain('sk-live-secret-api-key-123456');
    expect(String(caught)).not.toContain('top-secret');
  });
});
