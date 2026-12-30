import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  settings: {
    plotSettings: { enabled: true, lastUsedPresetName: '默认预设' },
    streamingEnabled: false,
    plotApiPreset: '',
    plotTaskApiPresetOverridesById: {},
    apiPresets: [],
  } as any,
  runPlotTasks: vi.fn(),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get settings_ACU() { return h.settings; },
  getCurrentIsolationKey_ACU: () => '',
  currentJsonTableData_ACU: {},
}));

vi.mock('../../../src/service/runtime/plot-runtime/plot-task-engine', () => ({
  runPlotTasksRuntime_ACU: (...args: any[]) => h.runPlotTasks(...args),
}));

import { _set_SillyTavern_API_ACU } from '../../../src/shared/host-api';
import { globalMeta_ACU } from '../../../src/data/repositories/profile-repo';
import {
  FILL_MODE_PREFERENCES_KEY_ACU,
  type FillMode_ACU,
} from '../../../src/service/fill-mode/fill-mode-preferences';
import { OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU } from '../../../src/service/fill-mode/fill-mode-gate';
import { setChatScopedConfigContainer_ACU, normalizeChatScopedConfigContainer_ACU } from '../../../src/data/storage/chat-history';
import { stageChatFillModeRecord_ACU } from '../../../src/service/fill-mode/fill-mode-chat-record';
import { prepareZeroLayerPlot_ACU } from '../../../src/service/zero-layer/plot-preparation';

function seedChatMode(mode: FillMode_ACU): void {
  const chat: any[] = [{ is_user: false, mes: '开场白' }];
  const container = normalizeChatScopedConfigContainer_ACU(null);
  stageChatFillModeRecord_ACU(container, '', mode);
  setChatScopedConfigContainer_ACU(chat, container);
  _set_SillyTavern_API_ACU({ chat, chatMetadata: {}, getCurrentChatId: () => 'zl-chat-1' } as any);
}

function makeTurn(): any {
  return {
    turnId: 'turn-1',
    branchId: 'branch-1',
    input: '推进一下',
    userFloor: { floorId: 'floor-1' },
    tableInput: { storageMode: 'native', tableData: {} },
  };
}

describe('prepareZeroLayerPlot_ACU 统一填表模式门控', () => {
  const savedPreferences = globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU];
  const savedOptionalPlot = globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];

  beforeEach(() => {
    vi.clearAllMocks();
    h.settings.plotSettings = { enabled: true, lastUsedPresetName: '默认预设' };
    delete globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU];
    delete globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
    h.runPlotTasks.mockResolvedValue({
      finalMessage: '零层规划指令',
      saveContent: '保存内容',
      successfulResults: [{ taskId: 'task1', rawResponse: '任务结果' }],
      failedResults: [],
      enabledTaskCount: 1,
      agentActive: false,
    });
  });

  afterEach(() => {
    _set_SillyTavern_API_ACU(undefined);
    if (savedPreferences === undefined) delete globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU];
    else globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU] = savedPreferences;
    if (savedOptionalPlot === undefined) delete globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
    else globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU] = savedOptionalPlot;
  });

  it.each(['classic', 'vector', 'hybrid_algo'] as const)(
    '%s 模式默认未开启剧情推进时，即使 plotSettings.enabled=true 也不得偷跑零层剧情',
    async (mode) => {
      seedChatMode(mode);
      const candidate = await prepareZeroLayerPlot_ACU(makeTurn(), [], new AbortController().signal, () => {});
      expect(candidate.outcome).toBe('disabled');
      expect(h.runPlotTasks).not.toHaveBeenCalled();
    },
  );

  it.each(['classic', 'vector', 'hybrid_algo'] as const)(
    '%s 模式手动开启独立剧情开关后，零层允许执行剧情规划',
    async (mode) => {
      seedChatMode(mode);
      h.settings.plotSettings.enabled = false; // 即使 llm 全局关，独立开关仍独立生效
      globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU] = { [mode]: true };
      const candidate = await prepareZeroLayerPlot_ACU(makeTurn(), [], new AbortController().signal, () => {});
      expect(candidate.outcome).toBe('generated');
      expect(candidate.finalMessage).toBe('零层规划指令');
      expect(h.runPlotTasks).toHaveBeenCalledOnce();
    },
  );

  it('llm 模式沿用 plotSettings.enabled 门控', async () => {
    seedChatMode('llm');
    h.settings.plotSettings.enabled = false;
    const disabledCandidate = await prepareZeroLayerPlot_ACU(makeTurn(), [], new AbortController().signal, () => {});
    expect(disabledCandidate.outcome).toBe('disabled');
    expect(h.runPlotTasks).not.toHaveBeenCalled();

    h.settings.plotSettings.enabled = true;
    const enabledCandidate = await prepareZeroLayerPlot_ACU(makeTurn(), [], new AbortController().signal, () => {});
    expect(enabledCandidate.outcome).toBe('generated');
    expect(h.runPlotTasks).toHaveBeenCalledOnce();
  });
});
