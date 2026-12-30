import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  settings: {
    promptTemplateSettings: { enabled: true, maxNestingDepth: 10, debugMode: false },
    plotSettings: {
      plotWorldbookConfig: {
        source: 'manual',
        manualSelection: ['剧情推进书'],
      },
    },
  } as Record<string, any>,
  pendingGreenlights: [] as any[],
  loadedAgentControl: null as any,
  getAgentControlledWorldbookEntriesForFinalPrompt: vi.fn(async () => []),
  isWorldbookTakeoverActive: vi.fn(() => true),
  ensureHydrated: vi.fn(async () => undefined),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get settings_ACU() { return mocks.settings; },
  currentJsonTableData_ACU: {},
  get pendingFinalGenerationGreenlights_ACU() { return mocks.pendingGreenlights; },
  _set_pendingFinalGenerationGreenlights_ACU: vi.fn(),
}));

vi.mock('../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logError_ACU: vi.fn(),
}));

vi.mock('../../../src/service/runtime/template-vars', () => ({
  parseRandomTags_ACU: (s: string) => s,
  replaceRandomVariables_ACU: (s: string) => s,
  parseCalcTags_ACU: (s: string) => s,
  parseMaxTags_ACU: (s: string) => s,
  parseMinTags_ACU: (s: string) => s,
  replaceCalcVariables_ACU: (s: string) => s,
  replaceMaxVariables_ACU: (s: string) => s,
  replaceMinVariables_ACU: (s: string) => s,
  parseIfBlockRecursive_ACU: (s: string) => s,
  parseIfBlocksInContent_ACU: vi.fn(),
  getLatestAIMessageContent_ACU: () => '',
  getLatestUserMessageContent_ACU: () => '',
  composeSeedMatchContent_ACU: () => '',
  replaceDbSqlVariables: (s: string) => s,
}));

vi.mock('../../../src/service/runtime/plot-runtime', () => ({
  formatOutlineTableForPlot_ACU: vi.fn(),
  formatSummaryIndexForPlot_ACU: vi.fn(),
  loadPresetAndCleanCharacterData_ACU: vi.fn(),
  getPlotFromHistory_ACU: () => '',
  runOptimizationLogic_ACU: vi.fn(),
  getWorldbookContentForPlot_ACU: vi.fn(),
  getAgentControlledWorldbookEntriesForFinalPrompt_ACU: mocks.getAgentControlledWorldbookEntriesForFinalPrompt,
}));

vi.mock('../../../src/service/agent/agent-worldbook-takeover', () => ({
  isWorldbookTakeoverActive_ACU: mocks.isWorldbookTakeoverActive,
  ensurePlotAgentWorldbookSnapshotHydrated_ACU: mocks.ensureHydrated,
}));

vi.mock('../../../src/service/agent/agent-worldbook-runtime-state', () => ({
  isAgentWorldbookRuntimeEnabled_ACU: () => true,
  isAgentWorldbookNativeFallback_ACU: () => false,
  getLoadedAgentWorldbookControl_ACU: () => mocks.loadedAgentControl,
}));

import { handleChatCompletionReady_ACU } from '../../../src/service/runtime/helpers-remaining';

describe('handleChatCompletionReady_ACU Agent 世界书手动书单透传', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pendingGreenlights = [];
    mocks.loadedAgentControl = null;
    mocks.isWorldbookTakeoverActive.mockReturnValue(true);
    mocks.getAgentControlledWorldbookEntriesForFinalPrompt.mockResolvedValue([]);
  });

  it('已加载卡级 agentWorldbookControl 时将其传入最终提示词受控条目过滤，不再只依赖 plotWorldbookConfig', async () => {
    mocks.loadedAgentControl = {
      enabled: true,
      mode: 'agent',
      worldbookScope: {
        source: 'manual',
        manualSelection: ['Agent专属手动书'],
      },
    };

    const data = {
      messages: [
        { role: 'system', content: '基础系统提示' },
        { role: 'user', content: '测试输入' },
      ],
    };

    await handleChatCompletionReady_ACU(data);

    expect(mocks.getAgentControlledWorldbookEntriesForFinalPrompt).toHaveBeenCalledTimes(1);
    expect(mocks.getAgentControlledWorldbookEntriesForFinalPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        agentWorldbookControl: mocks.loadedAgentControl,
      }),
    );
  });
});
