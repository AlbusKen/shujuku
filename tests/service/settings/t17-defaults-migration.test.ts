/**
 * tests/service/settings/t17-defaults-migration.test.ts
 * T17 老用户无损平滑迁移测试（使用真实 defaults-json.js 与 defaults.ts 常量，不 mock 默认值）
 *
 * 验证铁律：
 * 1. 持有 1.4.7 旧默认填表/剧情/时间召回/交火关键词/默认模板的老用户加载后自动平滑刷新到新版；
 * 2. 手动改动过哪怕一句话的用户自定义提示词/模板/预设加载后 100% 原样保留绝不覆盖。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockSettings,
  mockGlobalMeta,
  mockReadProfileSettings,
  mockReadProfileTemplate,
  mockWriteProfileTemplate,
  mockPersistSettingsToStorage,
  mockSaveGlobalMeta,
  mockSetSettings,
  mockSetTableTemplate,
  mockGetDefaultTemplateSnapshot,
} = vi.hoisted(() => {
  const mockSettings: any = {
    dataIsolationCode: '',
    dataIsolationEnabled: false,
    storageMode: 'native',
    tableFillNativeToolEnabled: false,
    charCardPrompt: [],
    mergeSummaryPrompt: '',
    plotSettings: {},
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
    vectorMemoryConfigGlobal: null,
  };
  return {
    mockSettings,
    mockGlobalMeta,
    mockReadProfileSettings: vi.fn(() => null as any),
    mockReadProfileTemplate: vi.fn(() => null as any),
    mockWriteProfileTemplate: vi.fn(),
    mockPersistSettingsToStorage: vi.fn(() => true),
    mockSaveGlobalMeta: vi.fn(() => true),
    mockSetSettings: vi.fn((next: any) => {
      for (const k of Object.keys(mockSettings)) delete mockSettings[k];
      Object.assign(mockSettings, next);
    }),
    mockSetTableTemplate: vi.fn(),
    mockGetDefaultTemplateSnapshot: vi.fn(() => null as any),
  };
});

vi.mock('../../../src/shared/defaults-json.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/defaults-json.js')>();
  return {
    ...actual,
    _set_TABLE_TEMPLATE_ACU: mockSetTableTemplate,
  };
});

vi.mock('../../../src/data/repositories/isolation-repo', () => ({
  addDataIsolationHistory_ACU: vi.fn(),
  ensureProfileExists_ACU: vi.fn(),
  normalizeDataIsolationHistory_ACU: vi.fn(),
}));

vi.mock('../../../src/data/repositories/profile-repo', () => ({
  globalMeta_ACU: mockGlobalMeta,
  listStoredProfileCodes_ACU: vi.fn(() => []),
  loadGlobalMeta_ACU: vi.fn(),
  readProfileSettingsFromStorage_ACU: mockReadProfileSettings,
  readProfileTemplateFromStorage_ACU: mockReadProfileTemplate,
  sanitizeSettingsForProfileSave_ACU: vi.fn((obj: any) => ({ ...obj })),
  saveGlobalMeta_ACU: mockSaveGlobalMeta,
  setGlobalMetaWriteSuspended_ACU: vi.fn(),
  wasGlobalMetaMissingOnLoad_ACU: vi.fn(() => false),
  writeProfileSettingsToStorage_ACU: vi.fn(),
  writeProfileTemplateToStorage_ACU: mockWriteProfileTemplate,
}));

vi.mock('../../../src/data/storage/config-storage', () => ({
  persistSettingsToStorage_ACU: mockPersistSettingsToStorage,
}));

vi.mock('../../../src/shared/idb-import-temp', () => ({
  isIndexedDbAvailable_ACU: vi.fn(() => false),
}));

vi.mock('../../../src/data/storage/tavern-storage', () => ({
  TAVERN_SETTINGS_NAMESPACE_ACU: 'ACU__userscript_settings_v1',
  TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU: '__acuSettingsWrittenAt',
  configIdbCacheLoaded_ACU: true,
  ensureConfigIdbCacheLoaded_ACU: vi.fn().mockResolvedValue(undefined),
  getConfigStorage_ACU: vi.fn(() => ({ _isTavern: true, getItem: vi.fn(() => null), removeItem: vi.fn(), keys: vi.fn(() => []) })),
  readTavernSettingsNamespace_ACU: vi.fn(() => null),
  getTavernSettingsNamespace_ACU: vi.fn(() => null),
  getLoadedTavernSettingsWrittenAt_ACU: vi.fn(() => null),
  readSettingsWrittenAt_ACU: vi.fn(() => 0),
  initTavernSettingsBridge_ACU: vi.fn().mockResolvedValue(true),
  isConfigIdbCacheLoadFailed_ACU: vi.fn(() => false),
  isTavernBridgeInitSettled_ACU: vi.fn(() => true),
  isConfigLoadBackendStale_ACU: vi.fn(() => false),
  markConfigLoadBackend_ACU: vi.fn(),
  retryConfigIdbCacheLoad_ACU: vi.fn().mockResolvedValue(true),
  setConfigBackendStaleHandler_ACU: vi.fn(),
  migrateKeyToTavernStorageIfNeeded_ACU: vi.fn(),
  pendingSettingsReloadFromIdb_ACU: false,
  _set_pendingSettingsReloadFromIdb_ACU: vi.fn(),
  persistTavernSettings_ACU: vi.fn(),
}));

vi.mock('../../../src/data/storage/settings-save-confirm', () => ({
  getSettingsPersistenceSnapshot_ACU: () => ({
    state: 'confirmed',
    latestWriteSeq: 0,
    confirmedWriteSeq: 0,
    lastFailedWriteSeq: 0,
    lastWriteAt: 0,
  }),
}));

vi.mock('../../../src/service/plot/plot-logic', () => ({
  ensureTagRulesCompat_ACU: vi.fn(),
}));

vi.mock('../../../src/service/template/template-preset-service', () => ({
  getDefaultTemplateSnapshot_ACU: mockGetDefaultTemplateSnapshot,
  getTemplatePreset_ACU: vi.fn(() => null),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  currentChatFileIdentifier_ACU: 'test-chat',
  getCurrentIsolationKey_ACU: vi.fn(() => ''),
  settings_ACU: mockSettings,
  _set_settings_ACU: mockSetSettings,
}));

vi.mock('../../../src/service/settings/settings-readers', () => ({
  getCurrentCharSettings_ACU: vi.fn(() => ({ worldbookConfig: { zeroTkOccupyMode: false, outlineEntryEnabled: true } })),
  getCurrentWorldbookConfig_ACU: vi.fn(() => ({ zeroTkOccupyMode: false, outlineEntryEnabled: true })),
}));

vi.mock('../../../src/service/settings/character-scope', () => ({
  CHARACTER_SCOPE_DEFAULT_KEY_ACU: 'default',
  getLegacyChatScopeKey_ACU: () => 'test-chat',
  resolveCurrentCharacterScope_ACU: () => ({ key: 'char:alice.png', reliable: true }),
  getCurrentCharacterScopeKey_ACU: () => 'char:alice.png',
}));

vi.mock('../../../src/service/template/chat-scope', () => ({
  getCurrentChatTemplateScopeState_ACU: vi.fn(() => null),
  getGlobalTemplateSnapshotForCurrentProfile_ACU: vi.fn(() => null),
  migrateLegacyTemplateScopeForCurrentChat_ACU: vi.fn(() => null),
  normalizeTemplateScopeIsolationKey_ACU: vi.fn((k: any) => k || ''),
  sanitizeChatSheetsObject_ACU: vi.fn((obj: any) => obj),
  sanitizeTemplateSnapshotForChat_ACU: vi.fn((str: any) => (str ? { templateStr: str } : null)),
}));

import {
  DEFAULT_MERGE_SUMMARY_PROMPT_ACU,
  DEFAULT_PLOT_PROMPT_GROUP_ACU,
  DEFAULT_TABLE_TEMPLATE_ACU,
  DEFAULT_TIME_RECALL_PLOT_PRESET_ACU,
  LEGACY_DEFAULT_PROMPTS_V147_ACU,
  LEGACY_TABLE_TEMPLATE_SNAPSHOTS_V147_ACU,
} from '../../../src/shared/defaults-json.js';
import {
  API_PRESET_CONTEXT_TOOL_BACKFILL_VERSION_ACU,
  CONTENT_SAFETY_PLOT_PRESET_RESTORE_VERSION_ACU,
  CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU,
  CREATIVE_IDENTITY_PROMPT_UPGRADE_VERSION_ACU,
  DEFAULT_PROMPTS_REFACTOR_UPGRADE_VERSION_ACU,
  LEGACY_VECTOR_KEYWORD_PROMPT_GROUPS_V147_ACU,
  STREAMING_FORCE_DISABLE_VERSION_ACU,
  SUMMARY_INDEX_V2_WRITER_FORCE_ENABLE_VERSION_ACU,
  TABLE_FILL_PROMPT_FORCE_DEFAULT_VERSION_ACU,
  TABLE_FILL_TOOL_DEFAULT_OFF_VERSION_ACU,
  TABLE_FILL_TOOL_PROMPT_UPGRADE_VERSION_ACU,
  TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU,
  TEMPLATE_ASSISTANT_PROMPT_FORCE_DEFAULT_VERSION_ACU,
  USER_PREFILL_PROFILE_FORCE_DEFAULT_VERSION_ACU,
  USER_PREFILL_VECTOR_FORCE_DEFAULT_VERSION_ACU,
  VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU,
  VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU,
  VECTOR_MEMORY_RECALL_PARAMS_FORCE_OVERRIDE_VERSION_ACU,
  VECTOR_MEMORY_SOURCE_TEXT_UPGRADE_VERSION_ACU,
  defaultVectorMemoryConfig_ACU,
} from '../../../src/shared/defaults';
import { USER_PREFILL_CONTENT_ACU } from '../../../src/shared/user-prefill.js';
import { buildTableFillDefaultPromptSegments_ACU } from '../../../src/service/ai/prompt-builder/table-fill-tools';
import { API_POST_PROCESSING_UPGRADE_VERSION_ACU, loadSettings_ACU } from '../../../src/service/settings/settings-service';

function buildV147ProfileMarkers() {
  return {
    apiPostProcessingUpgradeVersion: API_POST_PROCESSING_UPGRADE_VERSION_ACU,
    tableTemplateDefaultsRefreshVersion: 'spv8.8.5-table-note-zero-based-columns',
    tableFillPromptForceDefaultVersion: TABLE_FILL_PROMPT_FORCE_DEFAULT_VERSION_ACU,
    tableFillToolPromptUpgradeVersion: TABLE_FILL_TOOL_PROMPT_UPGRADE_VERSION_ACU,
    tableFillToolDefaultOffVersion: TABLE_FILL_TOOL_DEFAULT_OFF_VERSION_ACU,
    userPrefillProfileForceDefaultVersion: USER_PREFILL_PROFILE_FORCE_DEFAULT_VERSION_ACU,
    templateAssistantPromptForceDefaultVersion: TEMPLATE_ASSISTANT_PROMPT_FORCE_DEFAULT_VERSION_ACU,
    streamingForceDisableVersion: STREAMING_FORCE_DISABLE_VERSION_ACU,
    creativeIdentityPromptUpgradeVersion: CREATIVE_IDENTITY_PROMPT_UPGRADE_VERSION_ACU,
    contentSafetyPromptForceDefaultVersion: CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU,
    contentSafetyPlotPresetRestoreVersion: CONTENT_SAFETY_PLOT_PRESET_RESTORE_VERSION_ACU,
    apiPresetContextToolBackfillVersion: API_PRESET_CONTEXT_TOOL_BACKFILL_VERSION_ACU,
  };
}

function buildV147VectorConfig(keywordPromptGroup: any) {
  return {
    defaultsRefreshVersion: VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU,
    summaryIndexV2WriteEnabled: true,
    summaryIndexV2WriteForceEnableVersion: SUMMARY_INDEX_V2_WRITER_FORCE_ENABLE_VERSION_ACU,
    sourceTextUpgradeVersion: VECTOR_MEMORY_SOURCE_TEXT_UPGRADE_VERSION_ACU,
    recallParamsForceOverrideVersion: VECTOR_MEMORY_RECALL_PARAMS_FORCE_OVERRIDE_VERSION_ACU,
    keywordPromptForceDefaultVersion: USER_PREFILL_VECTOR_FORCE_DEFAULT_VERSION_ACU,
    creativeIdentityPromptUpgradeVersion: CREATIVE_IDENTITY_PROMPT_UPGRADE_VERSION_ACU,
    contentSafetyPromptForceDefaultVersion: CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU,
    keywordPromptGroup: JSON.parse(JSON.stringify(keywordPromptGroup)),
    summaryPromptGroup: JSON.parse(JSON.stringify(defaultVectorMemoryConfig_ACU.summaryPromptGroup)),
  };
}

/** 根据真实模板骨架与 1.4.7 快照构造老用户已落盘的 1.4.7 默认模板字符串。 */
function buildV147StoredTemplateString(): string {
  const base = JSON.parse(JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU));
  const v147Sheets = LEGACY_TABLE_TEMPLATE_SNAPSHOTS_V147_ACU[0];
  for (const key of Object.keys(base).filter((k) => k.startsWith('sheet_'))) {
    const legacy = v147Sheets.find((s: any) => s.name === base[key].name);
    if (legacy) {
      base[key].content = [legacy.headers];
      base[key].sourceData = {
        ...base[key].sourceData,
        ...legacy.sourceData,
      };
    }
  }
  return JSON.stringify(base);
}

describe('T17 老用户平滑无损升级迁移', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGlobalMeta.activeIsolationCode = '';
    mockGlobalMeta.isolationCodeList = [];
    mockGlobalMeta.migratedLegacySingleStore = true;
    mockGlobalMeta.zeroTkOccupyModeGlobal = false;
    mockGlobalMeta.vectorMemoryConfigGlobal = null;
    mockReadProfileSettings.mockReturnValue(null);
    mockReadProfileTemplate.mockReturnValue(null);
    mockPersistSettingsToStorage.mockReturnValue(true);
    mockSaveGlobalMeta.mockReturnValue(true);
    mockGetDefaultTemplateSnapshot.mockReturnValue({ templateStr: JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU) });
  });

  it('未手动改过默认的老用户（1.4.7 Native + Plot + 时间召回 v4.9 + 交火关键词 + 默认模板）自动平滑刷新到 T17 新版', () => {
    const v147NativeBodyWithSafety = LEGACY_DEFAULT_PROMPTS_V147_ACU.charCardNativeGroups[5];
    const v147PlotWithSafety = LEGACY_DEFAULT_PROMPTS_V147_ACU.plotPromptGroups[2];
    const v147TimeRecallWithSafety = LEGACY_DEFAULT_PROMPTS_V147_ACU.timeRecallPromptGroups[2];
    const v147MergeWithSafety = LEGACY_DEFAULT_PROMPTS_V147_ACU.mergeSummaryStrings[2];
    const v147KeywordWithSafety = LEGACY_VECTOR_KEYWORD_PROMPT_GROUPS_V147_ACU[2];

    mockGlobalMeta.vectorMemoryConfigGlobal = buildV147VectorConfig(v147KeywordWithSafety);
    mockReadProfileTemplate.mockReturnValue(buildV147StoredTemplateString());
    mockReadProfileSettings.mockReturnValue({
      ...buildV147ProfileMarkers(),
      storageMode: 'native',
      tableFillNativeToolEnabled: false,
      charCardPrompt: JSON.parse(JSON.stringify(v147NativeBodyWithSafety)),
      mergeSummaryPrompt: v147MergeWithSafety,
      plotSettings: {
        enabled: true,
        promptGroup: JSON.parse(JSON.stringify(v147PlotWithSafety)),
        plotTasks: [{ id: 'defaultPlotTask', name: '默认任务', enabled: true, promptGroup: JSON.parse(JSON.stringify(v147PlotWithSafety)) }],
        prompts: [
          { id: 'mainPrompt', role: 'system', content: LEGACY_DEFAULT_PROMPTS_V147_ACU.plotMainPrompts[0] },
          { id: 'systemPrompt', role: 'user', content: LEGACY_DEFAULT_PROMPTS_V147_ACU.plotSystemPrompts[0] },
        ],
        promptPresets: [
          {
            name: '时间召回',
            _acuBuiltinPresetId: 'time-recall',
            _acuBuiltinPresetVersion: 'v4.9',
            promptGroup: JSON.parse(JSON.stringify(v147TimeRecallWithSafety)),
            plotTasks: [{ id: 'defaultPlotTask', promptGroup: JSON.parse(JSON.stringify(v147TimeRecallWithSafety)) }],
          },
        ],
      },
    });

    loadSettings_ACU();

    // 1. 填表提示词平滑刷新为新版 Native 正文默认（无 USER_PREFILL_CONTENT_ACU）
    expect(mockSettings.charCardPrompt).toEqual(buildTableFillDefaultPromptSegments_ACU(false, false));
    expect(mockSettings.charCardPrompt.some((s: any) => s.content === USER_PREFILL_CONTENT_ACU)).toBe(false);
    expect(mockSettings.mergeSummaryPrompt).toBe(DEFAULT_MERGE_SUMMARY_PROMPT_ACU);
    expect(mockSettings.defaultPromptsRefactorUpgradeVersion).toBe(DEFAULT_PROMPTS_REFACTOR_UPGRADE_VERSION_ACU);

    // 2. 剧情召回平滑刷新为新版
    expect(mockSettings.plotSettings.promptGroup).toEqual(DEFAULT_PLOT_PROMPT_GROUP_ACU);
    expect(mockSettings.plotSettings.plotTasks[0].promptGroup).toEqual(DEFAULT_PLOT_PROMPT_GROUP_ACU);

    // 3. 内置「时间召回」平滑刷新至 v5.0
    const timeRecallPreset = mockSettings.plotSettings.promptPresets.find((p: any) => p.name === '时间召回');
    expect(timeRecallPreset._acuBuiltinPresetVersion).toBe('v5.0');
    expect(timeRecallPreset.promptGroup).toEqual(DEFAULT_TIME_RECALL_PLOT_PRESET_ACU.promptGroup);

    // 4. 交火关键词提示词平滑刷新为新版（无 USER_PREFILL_CONTENT_ACU）
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.keywordPromptGroup).toEqual(defaultVectorMemoryConfig_ACU.keywordPromptGroup);
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.keywordPromptRefactorVersion).toBe(VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU);

    // 5. 未改动的 1.4.7 默认 8 表模板平滑刷新为新版默认模板
    expect(mockWriteProfileTemplate).toHaveBeenCalledWith('', JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU));
    expect(mockSettings.tableTemplateDefaultsRefreshVersion).toBe(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU);
  });

  it('未手动改过默认的 1.4.7 SQL + 原生工具开启老用户自动平滑刷新为新版 SQL 工具默认', () => {
    const v147SqlToolWithSafety = LEGACY_DEFAULT_PROMPTS_V147_ACU.charCardSqlGroups[2];
    mockReadProfileSettings.mockReturnValue({
      ...buildV147ProfileMarkers(),
      storageMode: 'sqlite',
      tableFillNativeToolEnabled: true,
      charCardPrompt: JSON.parse(JSON.stringify(v147SqlToolWithSafety)),
    });

    loadSettings_ACU();

    expect(mockSettings.charCardPrompt).toEqual(buildTableFillDefaultPromptSegments_ACU(true, true));
  });

  it('未经过 spv9.7 降级的 SQL 工具版老用户加载后安全降级为 SQL 正文默认，不会误变原生正文默认', () => {
    const markersWithoutToolDefaultOff = {
      ...buildV147ProfileMarkers(),
      tableFillToolDefaultOffVersion: '',
    };
    const v147SqlToolWithSafety = LEGACY_DEFAULT_PROMPTS_V147_ACU.charCardSqlGroups[2];
    mockReadProfileSettings.mockReturnValue({
      ...markersWithoutToolDefaultOff,
      storageMode: 'sqlite',
      tableFillNativeToolEnabled: false,
      charCardPrompt: JSON.parse(JSON.stringify(v147SqlToolWithSafety)),
    });

    loadSettings_ACU();

    const mainSeg = mockSettings.charCardPrompt.find((s: any) => s.mainSlot === 'A' || s.isMain);
    expect(mainSeg.content).toContain('INSERT INTO');
    expect(mainSeg.content).not.toContain('insertRow(表格ID');
    expect(mockSettings.tableFillToolDefaultOffVersion).toBe(TABLE_FILL_TOOL_DEFAULT_OFF_VERSION_ACU);
  });

  it('手动改过哪怕一句话的用户自定义填表/剧情/时间召回/交火关键词/模板，加载后 100% 原样保留绝不覆盖', () => {
    const customCharCard = JSON.parse(JSON.stringify(LEGACY_DEFAULT_PROMPTS_V147_ACU.charCardNativeGroups[5]));
    customCharCard[4].content += '\n用户补充的一句话填表偏好';

    const customPlotGroup = JSON.parse(JSON.stringify(LEGACY_DEFAULT_PROMPTS_V147_ACU.plotPromptGroups[2]));
    customPlotGroup[4].content += '\n用户补充的一句话召回偏好';

    const customTimeRecallGroup = JSON.parse(JSON.stringify(LEGACY_DEFAULT_PROMPTS_V147_ACU.timeRecallPromptGroups[2]));
    customTimeRecallGroup[4].content += '\n用户微调的时间规则';

    const customKeywordGroup = JSON.parse(JSON.stringify(LEGACY_VECTOR_KEYWORD_PROMPT_GROUPS_V147_ACU[2]));
    customKeywordGroup[0].content += '\n用户补充的关键词规则';

    const customTemplateObj = JSON.parse(buildV147StoredTemplateString());
    const importantCharsKey = Object.keys(customTemplateObj).find((k) => customTemplateObj[k]?.name === '重要角色表')!;
    customTemplateObj[importantCharsKey].sourceData.note += '\n用户补充：姓名后附阵营';
    const customTemplateStr = JSON.stringify(customTemplateObj);

    mockGlobalMeta.vectorMemoryConfigGlobal = buildV147VectorConfig(customKeywordGroup);
    mockReadProfileTemplate.mockReturnValue(customTemplateStr);
    mockReadProfileSettings.mockReturnValue({
      ...buildV147ProfileMarkers(),
      storageMode: 'native',
      tableFillNativeToolEnabled: false,
      charCardPrompt: JSON.parse(JSON.stringify(customCharCard)),
      mergeSummaryPrompt: '用户自定义合并提示词',
      plotSettings: {
        enabled: true,
        promptGroup: JSON.parse(JSON.stringify(customPlotGroup)),
        plotTasks: [{ id: 'defaultPlotTask', name: '默认任务', enabled: true, promptGroup: JSON.parse(JSON.stringify(customPlotGroup)) }],
        promptPresets: [
          {
            name: '时间召回',
            _acuBuiltinPresetId: 'time-recall',
            _acuBuiltinPresetVersion: 'v4.9',
            promptGroup: JSON.parse(JSON.stringify(customTimeRecallGroup)),
            plotTasks: [{ id: 'defaultPlotTask', promptGroup: JSON.parse(JSON.stringify(customTimeRecallGroup)) }],
          },
        ],
      },
    });

    loadSettings_ACU();

    // 所有用户自定义内容 100% 原样保留！
    expect(mockSettings.charCardPrompt).toEqual(customCharCard);
    expect(mockSettings.mergeSummaryPrompt).toBe('用户自定义合并提示词');
    expect(mockSettings.plotSettings.promptGroup).toEqual(customPlotGroup);
    expect(mockSettings.plotSettings.plotTasks[0].promptGroup).toEqual(customPlotGroup);
    const timeRecallPreset = mockSettings.plotSettings.promptPresets.find((p: any) => p.name === '时间召回');
    expect(timeRecallPreset.promptGroup).toEqual(customTimeRecallGroup);
    expect(timeRecallPreset._acuBuiltinPresetVersion).toBe('v4.9');
    expect(mockGlobalMeta.vectorMemoryConfigGlobal.keywordPromptGroup).toEqual(customKeywordGroup);
    // 同 8 表名同列头但改了一句 note 的自定义模板绝不被覆盖！
    expect(mockWriteProfileTemplate).not.toHaveBeenCalledWith('', JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU));
    expect(mockSettings.tableTemplateDefaultsRefreshVersion).toBe(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU);
  });
});
