/**
 * FillModePage 合并剧情推进（填表与召回）集成测试
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { fillModeCopy } from '../../src/presentation-v2/copy/fill-mode-copy';
import { plotCopy } from '../../src/presentation-v2/copy/plot-copy';
import { vectorIndexCopy } from '../../src/presentation-v2/copy/vector-index-copy';
import { defaultVectorMemoryConfig_ACU } from '../../src/shared/defaults';
import type { FillMode_ACU } from '../../src/service/fill-mode/fill-mode-preferences';

const STORAGE_KEY = 'acu_v2_ui_state';

function installLocalStorageStub(): void {
  const store = new Map<string, string>();
  const storage: Storage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  vi.stubGlobal('localStorage', storage);
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      writable: true,
      value: storage,
    });
  }
}

function createSettings() {
  return {
    apiMode: 'custom',
    apiConfig: { url: '', apiKey: '', model: '', useMainApi: true, max_tokens: 60000, temperature: 1 },
    tavernProfile: '',
    streamingEnabled: false,
    apiPresets: [
      { name: 'gpt-mini', apiMode: 'custom', apiConfig: { url: 'https://x', apiKey: 'k', model: 'm', useMainApi: false, max_tokens: 1000, temperature: 1 } },
    ],
    defaultApiPresetName: 'gpt-mini',
    apiPresetBindingsByChat: {},
    tableFillNativeToolEnabled: false,
    plotSettings: {
      enabled: true,
      promptPresets: [
        { name: '记忆召回', plotTasks: [{ id: 't1', name: 'A', stage: 1, order: 0 }] },
      ],
      lastUsedPresetName: '记忆召回',
      rateMain: 1,
      ratePersonal: 1,
      rateErotic: 0,
      rateCuckold: 1,
      recallCount: 20,
      plotWorldbookConfig: { source: 'character', manualSelection: [], enabledEntries: {} },
    },
    plotSendDisguiseDisabled: false,
    plotApiPreset: '',
    plotTaskApiPresetOverridesById: {},
    contentOptimizationSettings: { apiPreset: '' },
    tableApiPresetOverridesByName: {},
  } as any;
}

function createVectorConfig() {
  return {
    enabled: true,
    threshold: 50,
    archiveTriggerCount: 9,
    archiveBatchSize: 3,
    archiveMaxConcurrency: 30,
    summaryIndexArchiveMaxConcurrency: 30,
    summaryIndexArchiveMaxInputChars: 24000,
    summaryIndexArchiveEmbeddingConcurrency: 3,
    topK: 10,
    minScore: 0.4,
    embeddingEndpoint: 'https://emb',
    embeddingApiKey: '',
    embeddingModel: 'text-embedding-3-large',
    rerankEndpoint: '',
    rerankApiKey: '',
    rerankModel: '',
    vectorNamespace: 'chat',
    entryComment: 'TavernDB-ACU-VectorMemory',
    entryKey: 'TavernDB-ACU-VectorMemory-Key',
    summaryIndexKeywordMinRows: 100,
    summaryChunkSentenceCount: 2,
    summaryPromptGroupId: 'remote-memory-archive-default',
    archiveWithoutSummary: false,
    summaryPromptGroup: [],
    keywordApiPreset: '',
    keywordContextPairCount: 1,
    keywordGenerationMaxAttempts: 3,
    keywordPromptGroup: JSON.parse(JSON.stringify(defaultVectorMemoryConfig_ACU.keywordPromptGroup)),
    recallCandidateLimit: 1000,
    recentFixedInjectCount: 50,
  };
}

async function flush(times = 4): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
  }
}

async function mountMergedFillModePage(initialMode: FillMode_ACU) {
  vi.resetModules();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    router: { activePageId: 'fill-mode' },
  }));

  let currentMode: FillMode_ACU = initialMode;
  const settings = createSettings();
  const vectorConfig = createVectorConfig();

  vi.doMock('../../src/service/runtime/state-manager', () => ({
    settings_ACU: settings,
    currentChatFileIdentifier_ACU: 'chat-merge',
    currentJsonTableData_ACU: {
      sheet_chronicle: { name: '纪要表', content: [['row_id', '纪要', '召回标签']] },
    },
    getCurrentIsolationKey_ACU: () => '',
    coreApisAreReady_ACU: true,
  }));
  vi.doMock('../../src/service/settings/settings-service', () => ({
    saveSettings_ACU: vi.fn(),
    setGlobalPlotEnabled_ACU: vi.fn((val: boolean) => {
      settings.plotSettings.enabled = val;
      return val;
    }),
    setZeroTkOccupyMode_ACU: vi.fn(),
  }));
  vi.doMock('../../src/service/ai/ai-service', () => ({
    getConnectionManagerProfiles_ACU: () => [],
    fetchAvailableModels_ACU: vi.fn(async () => ({ success: true, models: [] })),
  }));
  vi.doMock('../../src/service/fill-mode/fill-mode-chat-record', async () => {
    const prefs = await import('../../src/service/fill-mode/fill-mode-preferences');
    return {
      resolveCurrentChatFillMode_ACU: () => ({
        mode: currentMode,
        source: 'chat_record',
        recordStatus: 'recorded',
        preferences: prefs.readFillModePreferences_ACU(),
      }),
      isClassicModeActiveForCurrentChat_ACU: () => currentMode === 'classic',
      isHybridAlgoModeActiveForCurrentChat_ACU: () => currentMode === 'hybrid_algo',
    };
  });
  vi.doMock('../../src/service/fill-mode/fill-mode-chat-switch', () => ({
    setCurrentChatFillMode_ACU: vi.fn(async (mode: FillMode_ACU) => {
      currentMode = mode;
      return { ok: true, mode, changed: true };
    }),
  }));
  vi.doMock('../../src/service/fill-mode/fill-mode-reconcile', () => ({
    getClassicReadinessForCurrentChat_ACU: () => (currentMode === 'classic' ? { status: 'ready' } : { status: 'not_classic' }),
    retryClassicEnableForCurrentChat_ACU: vi.fn(async () => ({ status: 'ready' })),
    getHybridAlgoReadinessForCurrentChat_ACU: () => (currentMode === 'hybrid_algo' ? { status: 'ready' } : { status: 'not_hybrid_algo' }),
    retryHybridAlgoEnableForCurrentChat_ACU: vi.fn(async () => ({ status: 'ready' })),
  }));
  vi.doMock('../../src/service/vector/vector-memory-config', () => ({
    getCurrentVectorMemoryConfig_ACU: () => vectorConfig,
    updateGlobalVectorMemoryConfigFields_ACU: (patch: Record<string, any>) => {
      Object.assign(vectorConfig, patch);
      return { ok: true };
    },
    validateSummaryVectorIndexConfig_ACU: () => ({ valid: true, errors: [] }),
  }));
  vi.doMock('../../src/service/vector/summary-vector-index-storage-service', () => ({
    getSummaryVectorIndexStats_ACU: vi.fn(async () => ({
      status: 'ready',
      indexId: 'idx-1',
      backend: 'st-files',
      rowCount: 1,
      chunkCount: 1,
      baseShardCount: 1,
      deltaShardCount: 0,
      tombstoneRowCount: 0,
      tombstoneChunkCount: 0,
      externalTotalBytes: 100,
      cacheTotalBytes: 10,
      flushTaskDirtyCount: 0,
      flushTaskQueuedCount: 0,
      flushTaskFlushingCount: 0,
      flushTaskFailedCount: 0,
      updatedAt: '2026-12-27T00:00:00.000Z',
    })),
    inspectSummaryVectorIndexHealth_ACU: vi.fn(async () => ({ legacyManifestCount: 0, issues: [] })),
  }));
  vi.doMock('../../src/service/vector/summary-vector-index-state-service', () => ({
    getLatestSummaryVectorIndexSnapshotState_ACU: vi.fn(() => ({
      summaryVectorIndexState: { manifest: { status: 'ready', indexId: 'idx-1' }, rows: [], chunks: [] },
      layers: [],
    })),
  }));
  vi.doMock('../../src/service/worldbook/pipeline', () => ({
    getWorldbookNames_ACU: vi.fn(async () => ['world-A']),
    getLorebookEntriesByNames_ACU: vi.fn(async () => ({
      CharBook: [{ uid: 1, comment: '角色设定', name: '角色设定', enabled: true }],
    })),
    updateReadableLorebookEntry_ACU: vi.fn(async () => true),
  }));
  vi.doMock('../../src/service/worldbook/worldbook-service', () => ({
    getCurrentCharPrimaryLorebook_ACU: vi.fn(async () => 'CharBook'),
    getCurrentCharacterWorldbookBinding_ACU: vi.fn(async () => ({
      primary: 'CharBook',
      additional: [],
      orderedNames: ['CharBook'],
      apiSource: 'getCharWorldbookNames',
    })),
    getCharLorebooks_ACU: vi.fn(async () => ({ primary: 'CharBook', additional: [] })),
  }));
  vi.doMock('../../src/service/agent/agent-worldbook-takeover', () => ({
    getPlotAgentWorldbookSnapshot_ACU: () => ({ active: false, selectionSignature: '', createdAt: 0, books: {} }),
    refreshPlotAgentWorldbookSnapshotFromWorldbooks_ACU: vi.fn(async () => ({ active: false, selectionSignature: '', createdAt: 0, books: {} })),
  }));
  vi.doMock('../../src/service/preview/prompt-preview-gate', () => ({
    evaluatePromptPreviewGate_ACU: () => ({
      tableFill: { available: true, blockers: [] },
      plot: { available: true, blockers: [] },
    }),
  }));

  const profileRepo = await import('../../src/data/repositories/profile-repo');
  profileRepo.globalMeta_ACU.formFillPreferencesGlobal = {
    schemaVersion: 1,
    selectedMode: currentMode,
    classic: { recentChronicleRows: 15 },
    vector: { resultCount: 30, minScore: 0.35, candidateLimit: 200 },
    hybridAlgo: { resultCount: 20, recentFixedCount: 2, minRelevance: 0.18, mmrPenalty: 0.78, recencyHalfLifeRows: 25 },
  };

  const mount = await import('../../src/presentation-v2/bootstrap/mount');
  await mount.openAcuV2App();
  await flush();

  return { mount, settings };
}

function getNavLabels(): string[] {
  return Array.from(document.querySelectorAll('.acu-v2-fill-mode-page .acu-mobile-panel-nav__item'))
    .map(el => el.textContent?.trim() || '');
}

beforeEach(() => {
  installLocalStorageStub();
  vi.restoreAllMocks();
});

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('FillModePage · 填表模式与召回合并剧情推进', () => {
  it('fillModeCopy.pageTitle 与顶栏标题均为「填表模式与召回」', async () => {
    expect(fillModeCopy.pageTitle).toBe('填表模式与召回');
    const { mount } = await mountMergedFillModePage('classic');
    expect(document.querySelector('.acu-v2-app__page-title')?.textContent?.trim()).toBe('填表模式与召回');
    mount.__resetAcuV2MountForTests();
  });

  it.each(['classic', 'vector', 'hybrid_algo'] as const)(
    '%s 模式下不渲染剧情推进区块，也不渲染死页提示',
    async (mode) => {
      const { mount } = await mountMergedFillModePage(mode);
      const page = document.querySelector('.acu-v2-fill-mode-page')!;
      expect(page).not.toBeNull();
      expect(page.querySelector('#plot-settings-panel')).toBeNull();
      expect(page.querySelector('#plot-preset-panel')).toBeNull();
      expect(page.querySelector('#fill-mode-plot-worldbook-panel')).toBeNull();
      expect(page.querySelector('.acu-v2-plot-page__empty')).toBeNull();
      expect(page.textContent || '').not.toContain('不支持也不需要剧情推进');
      expect(getNavLabels()).not.toContain(plotCopy.nav.settings);
      expect(getNavLabels()).not.toContain(plotCopy.nav.preset);
      expect(getNavLabels()).not.toContain(plotCopy.nav.worldbook);
      mount.__resetAcuV2MountForTests();
    },
  );

  it('llm 模式下直接渲染剧情推进开关、解除发送伪装开关、预览剧情提示词按钮、PlotPresetPanel 与 FormFillPlotPanels', async () => {
    const { mount, settings } = await mountMergedFillModePage('llm');
    const page = document.querySelector('.acu-v2-fill-mode-page')!;
    expect(page.querySelector('.acu-v2-vector-index-page')).toBeNull();

    const enabledToggle = page.querySelector<HTMLButtonElement>('[data-acu-plot-enabled-toggle="1"]');
    const disguiseToggle = page.querySelector<HTMLButtonElement>('[data-acu-plot-disguise-disabled-toggle="1"]');
    const previewButton = Array.from(page.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => btn.textContent?.includes('预览剧情提示词'));

    expect(enabledToggle).not.toBeNull();
    expect(disguiseToggle).not.toBeNull();
    expect(previewButton).not.toBeUndefined();
    expect(page.querySelector('#plot-settings-panel')).not.toBeNull();
    expect(page.querySelector('#plot-preset-panel')).not.toBeNull();
    expect(page.querySelector('#fill-mode-plot-worldbook-panel')).not.toBeNull();
    expect(getNavLabels()).toEqual([
      fillModeCopy.nav.mode,
      plotCopy.nav.settings,
      plotCopy.nav.preset,
      plotCopy.nav.worldbook,
    ]);

    enabledToggle!.click();
    disguiseToggle!.click();
    await flush(2);
    expect(settings.plotSettings.enabled).toBe(false);
    expect(settings.plotSendDisguiseDisabled).toBe(true);

    mount.__resetAcuV2MountForTests();
  });

  it('crossfire 模式下同时渲染 FormFillVectorPanels(mode="crossfire") 与剧情推进区块，并包含完整锚点', async () => {
    const { mount } = await mountMergedFillModePage('crossfire');
    const page = document.querySelector('.acu-v2-fill-mode-page')!;

    expect(page.querySelector('.acu-v2-vector-index-page')).not.toBeNull();
    expect(page.querySelector('#vector-index-keyword-panel')).not.toBeNull();
    expect(page.querySelector('#vector-index-recall-panel')).not.toBeNull();
    expect(page.querySelector('#plot-settings-panel')).not.toBeNull();
    expect(page.querySelector('#plot-preset-panel')).not.toBeNull();
    expect(page.querySelector('#fill-mode-plot-worldbook-panel')).not.toBeNull();
    expect(getNavLabels()).toEqual([
      fillModeCopy.nav.mode,
      vectorIndexCopy.nav.status,
      vectorIndexCopy.nav.keyword,
      vectorIndexCopy.nav.api,
      vectorIndexCopy.nav.prompt,
      vectorIndexCopy.nav.recall,
      vectorIndexCopy.nav.archive,
      plotCopy.nav.settings,
      plotCopy.nav.preset,
      plotCopy.nav.worldbook,
    ]);

    mount.__resetAcuV2MountForTests();
  });
});
