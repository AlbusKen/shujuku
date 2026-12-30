import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  tableData: null as any,
  isolationKey: '',
  settings: { plotSettings: { enabled: true } } as any,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentJsonTableData_ACU() { return h.tableData; },
  get settings_ACU() { return h.settings; },
  getCurrentIsolationKey_ACU: () => h.isolationKey,
}));

import { _set_SillyTavern_API_ACU } from '../../../src/shared/host-api';
import { setChatScopedConfigContainer_ACU, normalizeChatScopedConfigContainer_ACU, peekChatScopedConfigContainer_ACU } from '../../../src/data/storage/chat-history';
import { globalMeta_ACU, saveGlobalMeta_ACU } from '../../../src/data/repositories/profile-repo';
import * as profileRepo_ACU from '../../../src/data/repositories/profile-repo';
import {
  FILL_MODE_PREFERENCES_KEY_ACU,
  HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
  HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU,
  HYBRID_ALGO_RECENCY_HALF_LIFE_DEFAULT_ACU,
  HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
  HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
  normalizeFillModePreferences_ACU,
  readFillModePreferences_ACU,
  saveFillModePreferences_ACU,
  type FillMode_ACU,
} from '../../../src/service/fill-mode/fill-mode-preferences';
import {
  HYBRID_ALGO_MODE_SCOPED_FIELD_ACU,
} from '../../../src/shared/models/hybrid-algo-mode-model';
import { stageChatFillModeRecord_ACU, resolveCurrentChatFillMode_ACU, resolveUnrecordedChatFillMode_ACU } from '../../../src/service/fill-mode/fill-mode-chat-record';
import { getFillModeBehavior_ACU, resolveFillPlan_ACU } from '../../../src/service/fill-mode/fill-mode-resolver';
import {
  OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU,
  evaluatePlotPermissionForCurrentChat_ACU,
  getHybridAlgoRecallPlanForCurrentChat_ACU,
  getVectorPipelinePlanForCurrentChat_ACU,
  isHybridAlgoRecallEnabledForCurrentChat_ACU,
  isPlotAllowedForCurrentChat_ACU,
  isPlotEnabledForFillMode_ACU,
  isVectorPipelineEnabledForCurrentChat_ACU,
  setEffectivePlotEnabledForCurrentChat_ACU,
  setPlotEnabledForFillMode_ACU,
} from '../../../src/service/fill-mode/fill-mode-gate';

let chat: any[] = [];
const savedPreferences = globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU];
const savedOptionalPlot = globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
const savedPlotEnabledGlobal = globalMeta_ACU.plotEnabledGlobal;

function seedContainer(mutate: (container: Record<string, any>) => void): void {
  const container = normalizeChatScopedConfigContainer_ACU(peekChatScopedConfigContainer_ACU(chat));
  mutate(container);
  setChatScopedConfigContainer_ACU(chat, container);
}

function seedRecord(mode: FillMode_ACU): void {
  seedContainer(container => stageChatFillModeRecord_ACU(container, h.isolationKey, mode));
}

function seedFlightEnabled(): void {
  seedContainer(container => {
    container.flightModeByIsolationKey = { [h.isolationKey]: { enabled: true, hiddenRowIds: [] } };
  });
}

function seedPreferredMode(mode: FillMode_ACU): void {
  globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU] = { schemaVersion: 1, selectedMode: mode };
}

function legacyChronicleTable(): any {
  return { sheet_chronicle: { name: '纪要表', content: [['row_id', '纪要'], ['1', 'a']] } };
}

function appendLegacyVectorMessage(): void {
  chat.push({
    is_user: false,
    mes: 'reply',
    TavernDB_ACU_IsolatedData: {
      [h.isolationKey]: {
        summaryVectorIndexState: {
          sourceTableKey: 'sheet_chronicle',
          rows: [{ rowId: '1', rowKey: 'row-1', status: 'ready' }],
          chunks: [{ chunkId: 'chunk-1', rowKey: 'row-1', vector: [0.25, 0.5] }],
        },
      },
    },
  });
}

beforeEach(() => {
  chat = [{ is_user: false, mes: 'greeting' }];
  h.tableData = {};
  h.isolationKey = '';
  h.settings = { plotSettings: { enabled: true } };
  _set_SillyTavern_API_ACU({ chat, chatMetadata: {}, getCurrentChatId: () => 'chat-1' } as any);
  delete globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU];
  delete globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
  globalMeta_ACU.plotEnabledGlobal = true;
});

afterEach(() => {
  vi.restoreAllMocks();
  _set_SillyTavern_API_ACU(undefined);
  if (savedPreferences === undefined) delete globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU];
  else globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU] = savedPreferences;
  if (savedOptionalPlot === undefined) delete globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
  else globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU] = savedOptionalPlot;
  globalMeta_ACU.plotEnabledGlobal = savedPlotEnabledGlobal;
});

describe('填表模式行为映射与偏好校验', () => {
  it('五种模式对应剧情推进、默认开关、向量管线与本地混合算法门控', () => {
    expect(getFillModeBehavior_ACU('classic')).toEqual({ plotAllowed: true, plotDefaultEnabled: false, vectorPipeline: null, localAlgoRecall: false });
    expect(getFillModeBehavior_ACU('vector')).toEqual({ plotAllowed: true, plotDefaultEnabled: false, vectorPipeline: 'vector', localAlgoRecall: false });
    expect(getFillModeBehavior_ACU('llm')).toEqual({ plotAllowed: true, plotDefaultEnabled: true, vectorPipeline: null, localAlgoRecall: false });
    expect(getFillModeBehavior_ACU('crossfire')).toEqual({ plotAllowed: true, plotDefaultEnabled: true, vectorPipeline: 'crossfire', localAlgoRecall: false });
    expect(getFillModeBehavior_ACU('hybrid_algo')).toEqual({ plotAllowed: true, plotDefaultEnabled: false, vectorPipeline: null, localAlgoRecall: true });
  });

  it('运行计划只由模式决定，hybrid_algo 输出独立召回参数且禁用向量管线', () => {
    const preferences = {
      schemaVersion: 1 as const,
      selectedMode: 'classic' as const,
      classic: { recentChronicleRows: 15 },
      vector: { resultCount: 30, minScore: 0.35, candidateLimit: 20 },
      hybridAlgo: {
        resultCount: 16,
        recentFixedCount: 4,
        minRelevance: 0.22,
        mmrPenalty: 0.8,
        recencyHalfLifeRows: 30,
      },
    };
    expect(resolveFillPlan_ACU(preferences, 'vector')).toMatchObject({
      mode: 'vector',
      unmaskChronicleEntriesForContinuation: true,
      hybridAlgoRecall: null,
      vectorPipeline: { kind: 'vector', rerankRequired: true, overrides: { topK: 30, minScore: 0.35, candidateLimit: 30 } },
    });
    expect(resolveFillPlan_ACU(preferences, 'crossfire')).toMatchObject({
      vectorPipeline: { kind: 'crossfire', overrides: null },
      hybridAlgoRecall: null,
      unmaskChronicleEntriesForContinuation: false,
    });
    expect(resolveFillPlan_ACU(preferences, 'classic')).toMatchObject({
      vectorPipeline: null,
      hybridAlgoRecall: null,
      unmaskChronicleEntriesForContinuation: false,
    });
    expect(resolveFillPlan_ACU(preferences, 'llm')).toMatchObject({
      vectorPipeline: null,
      hybridAlgoRecall: null,
      unmaskChronicleEntriesForContinuation: false,
    });
    expect(resolveFillPlan_ACU(preferences, 'hybrid_algo')).toEqual({
      mode: 'hybrid_algo',
      vectorPipeline: null,
      hybridAlgoRecall: {
        resultCount: 16,
        recentFixedCount: 4,
        minRelevance: 0.22,
        mmrPenalty: 0.8,
        recencyHalfLifeRows: 30,
      },
      unmaskChronicleEntriesForContinuation: true,
    });
  });

  it('旧配置缺失 hybridAlgo 字段时不报诊断直接填默认值，非法值回退并记诊断', () => {
    expect(HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU).toBe(30);
    const legacy = normalizeFillModePreferences_ACU({
      schemaVersion: 1,
      selectedMode: 'vector',
      classic: { recentChronicleRows: 15 },
      vector: { resultCount: 30, minScore: 0.35, candidateLimit: 200 },
    });
    expect(legacy.diagnostics).toEqual([]);
    expect(legacy.preferences.hybridAlgo).toEqual({
      resultCount: HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
      recentFixedCount: HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
      minRelevance: HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
      mmrPenalty: HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU,
      recencyHalfLifeRows: HYBRID_ALGO_RECENCY_HALF_LIFE_DEFAULT_ACU,
      backfillMaxRetries: 2,
    });

    const invalid = normalizeFillModePreferences_ACU({
      schemaVersion: 1,
      selectedMode: 'hybrid_algo',
      hybridAlgo: {
        resultCount: 0,
        recentFixedCount: 99,
        minRelevance: 1.5,
        mmrPenalty: 0.1,
        recencyHalfLifeRows: 1.5,
        backfillMaxRetries: 99,
      },
    });
    expect(invalid.preferences.selectedMode).toBe('hybrid_algo');
    expect(invalid.diagnostics).toHaveLength(6);
    expect(invalid.preferences.hybridAlgo).toEqual({
      resultCount: HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
      recentFixedCount: HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
      minRelevance: HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
      mmrPenalty: HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU,
      recencyHalfLifeRows: HYBRID_ALGO_RECENCY_HALF_LIFE_DEFAULT_ACU,
      backfillMaxRetries: 2,
    });

    // 非法值保存时 fail-closed 拒绝
    const failedSave = saveFillModePreferences_ACU({
      ...legacy.preferences,
      hybridAlgo: { ...legacy.preferences.hybridAlgo, mmrPenalty: 0.2 },
    });
    expect(failedSave.ok).toBe(false);
    expect(readFillModePreferences_ACU().preferences.hybridAlgo.mmrPenalty).toBe(HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU);
  });

  it('无记录推导：飞行开关 > 混合算法开关 > 旧表格数据 > 偏好', () => {
    expect(resolveUnrecordedChatFillMode_ACU({ flightModeActive: true, hasLegacyData: true, hasSummaryVectorData: true, preferredMode: 'vector' }))
      .toEqual({ mode: 'classic', source: 'legacy', basis: 'flight' });
    expect(resolveUnrecordedChatFillMode_ACU({ flightModeActive: false, hybridAlgoModeActive: true, hasLegacyData: true, hasSummaryVectorData: true, preferredMode: 'classic' }))
      .toEqual({ mode: 'hybrid_algo', source: 'legacy', basis: 'hybrid_algo' });
    expect(resolveUnrecordedChatFillMode_ACU({ flightModeActive: false, hasLegacyData: true, hasSummaryVectorData: true, preferredMode: 'classic' }))
      .toEqual({ mode: 'crossfire', source: 'legacy', basis: 'legacy_table' });
    expect(resolveUnrecordedChatFillMode_ACU({ flightModeActive: false, hasLegacyData: true, hasSummaryVectorData: false, preferredMode: 'classic' }))
      .toEqual({ mode: 'llm', source: 'legacy', basis: 'legacy_table' });
    expect(resolveUnrecordedChatFillMode_ACU({ flightModeActive: false, hasLegacyData: false, hasSummaryVectorData: true, preferredMode: 'vector' }))
      .toEqual({ mode: 'vector', source: 'preferred', basis: 'preferred' });
  });
});

describe('当前对话模式（真实 scoped container 播种）', () => {
  it.each(['classic', 'vector', 'llm', 'crossfire', 'hybrid_algo'] as const)('记录 %s 为唯一权威', (mode) => {
    seedPreferredMode(mode === 'classic' ? 'llm' : 'classic');
    seedRecord(mode);
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode, source: 'chat', recordStatus: 'recorded' });
    const behavior = getFillModeBehavior_ACU(mode);
    expect(isPlotAllowedForCurrentChat_ACU()).toBe(behavior.plotDefaultEnabled);
    expect(isVectorPipelineEnabledForCurrentChat_ACU()).toBe(behavior.vectorPipeline !== null);
    expect(getVectorPipelinePlanForCurrentChat_ACU()?.kind ?? null).toBe(behavior.vectorPipeline);
    expect(isHybridAlgoRecallEnabledForCurrentChat_ACU()).toBe(behavior.localAlgoRecall);
    if (mode === 'hybrid_algo') {
      expect(getHybridAlgoRecallPlanForCurrentChat_ACU()).toEqual({
        resultCount: HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
        recentFixedCount: HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
        minRelevance: HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
        mmrPenalty: HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU,
        recencyHalfLifeRows: HYBRID_ALGO_RECENCY_HALF_LIFE_DEFAULT_ACU,
      });
    } else {
      expect(getHybridAlgoRecallPlanForCurrentChat_ACU()).toBeNull();
    }
  });

  it('记录 classic 且飞行开关未启用：默认关闭剧情推进（plot_disabled），手动开启后放行', () => {
    seedRecord('classic');
    expect(resolveCurrentChatFillMode_ACU().mode).toBe('classic');
    expect(evaluatePlotPermissionForCurrentChat_ACU()).toMatchObject({ allowed: false, reason: 'plot_disabled' });

    vi.spyOn(profileRepo_ACU, 'saveGlobalMeta_ACU').mockReturnValue(true);
    expect(setEffectivePlotEnabledForCurrentChat_ACU(true)).toEqual({ ok: true, mode: 'classic', enabled: true });
    expect(evaluatePlotPermissionForCurrentChat_ACU()).toMatchObject({ allowed: true, reason: 'allowed' });
  });

  it('非 LLM 模式剧情开关独立持久化、互不污染且不触碰 plotEnabledGlobal，写入失败完整回滚', () => {
    const saveSpy = vi.spyOn(profileRepo_ACU, 'saveGlobalMeta_ACU').mockReturnValue(true);
    h.settings = { plotSettings: { enabled: true } };
    globalMeta_ACU.plotEnabledGlobal = true;

    // 读时纯只读：未设置时不改写 globalMeta
    expect(isPlotEnabledForFillMode_ACU('hybrid_algo')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(globalMeta_ACU, OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU)).toBe(false);

    // 仅开启 hybrid_algo，不影响 classic / vector / plotEnabledGlobal
    expect(setPlotEnabledForFillMode_ACU('hybrid_algo', true)).toEqual({ ok: true, mode: 'hybrid_algo', enabled: true });
    expect(globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU]).toEqual({ hybrid_algo: true });
    expect(isPlotEnabledForFillMode_ACU('hybrid_algo')).toBe(true);
    expect(isPlotEnabledForFillMode_ACU('classic')).toBe(false);
    expect(isPlotEnabledForFillMode_ACU('vector')).toBe(false);
    expect(globalMeta_ACU.plotEnabledGlobal).toBe(true);
    expect(h.settings.plotSettings.enabled).toBe(true);

    // 关闭 llm 不污染 hybrid_algo 的独立开关
    expect(setPlotEnabledForFillMode_ACU('llm', false)).toEqual({ ok: true, mode: 'llm', enabled: false });
    expect(globalMeta_ACU.plotEnabledGlobal).toBe(false);
    expect(h.settings.plotSettings.enabled).toBe(false);
    expect(isPlotEnabledForFillMode_ACU('hybrid_algo')).toBe(true);

    // 保存失败时回滚内存快照
    saveSpy.mockReturnValueOnce(false);
    const failed = setPlotEnabledForFillMode_ACU('vector', true);
    expect(failed.ok).toBe(false);
    expect(failed.enabled).toBe(false);
    expect(isPlotEnabledForFillMode_ACU('vector')).toBe(false);
    expect(globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU]).toEqual({ hybrid_algo: true });
    expect(saveGlobalMeta_ACU).toHaveBeenCalled();
  });

  it('记录 llm 且飞行开关残留开启：以记录为准', () => {
    seedFlightEnabled();
    seedRecord('llm');
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'llm', source: 'chat' });
    expect(isPlotAllowedForCurrentChat_ACU()).toBe(true);
  });

  it('llm 下剧情子开关关闭：plot_disabled', () => {
    seedRecord('llm');
    h.settings = { plotSettings: { enabled: false } };
    expect(evaluatePlotPermissionForCurrentChat_ACU()).toMatchObject({ allowed: false, reason: 'plot_disabled' });
  });

  it('非法记录按无记录规则推导', () => {
    seedPreferredMode('crossfire');
    seedContainer(container => { container.fillModeByIsolationKey = { [h.isolationKey]: { mode: 'bogus' } }; });
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'crossfire', source: 'preferred', recordStatus: 'invalid' });
  });

  it('无记录且飞行开关已开：classic', () => {
    seedPreferredMode('llm');
    seedFlightEnabled();
    h.tableData = legacyChronicleTable();
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'classic', source: 'legacy', recordStatus: 'absent' });
    expect(isPlotAllowedForCurrentChat_ACU()).toBe(false);
  });

  it('无记录、有旧表格且无向量：llm', () => {
    seedPreferredMode('classic');
    h.tableData = legacyChronicleTable();
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'llm', source: 'legacy', recordStatus: 'absent' });
  });

  it('无记录、有旧表格且有有效向量：crossfire', () => {
    seedPreferredMode('classic');
    h.tableData = legacyChronicleTable();
    appendLegacyVectorMessage();
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'crossfire', source: 'legacy', recordStatus: 'absent' });
    expect(getVectorPipelinePlanForCurrentChat_ACU()).toMatchObject({ kind: 'crossfire', overrides: null });
  });

  it('无记录且混合算法开关已开（含纪要数据）：推导为 hybrid_algo，不误判为旧模式', () => {
    seedPreferredMode('llm');
    seedContainer(container => {
      container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU] = {
        [h.isolationKey]: { enabled: true, enabledAt: 1, chronicleSheetKey: 'sheet_chronicle', recallColumnAdded: true },
      };
    });
    h.tableData = legacyChronicleTable();
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'hybrid_algo', source: 'legacy', recordStatus: 'absent' });
    expect(isHybridAlgoRecallEnabledForCurrentChat_ACU()).toBe(true);
    expect(isVectorPipelineEnabledForCurrentChat_ACU()).toBe(false);
    expect(isPlotAllowedForCurrentChat_ACU()).toBe(false);
  });

  it.each(['classic', 'vector', 'llm', 'crossfire', 'hybrid_algo'] as const)('无记录新对话按偏好 %s', (mode) => {
    seedPreferredMode(mode);
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode, source: 'preferred', recordStatus: 'absent' });
    expect(isPlotAllowedForCurrentChat_ACU()).toBe(getFillModeBehavior_ACU(mode).plotDefaultEnabled);
    expect(isHybridAlgoRecallEnabledForCurrentChat_ACU()).toBe(getFillModeBehavior_ACU(mode).localAlgoRecall);
  });

  it('偏好未保存时新对话默认 hybrid_algo，剧情不推进且启用本地混合算法召回', () => {
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'hybrid_algo', source: 'preferred' });
    expect(isPlotAllowedForCurrentChat_ACU()).toBe(false);
    expect(isHybridAlgoRecallEnabledForCurrentChat_ACU()).toBe(true);
  });

  it('记录按隔离标签区分', () => {
    seedPreferredMode('classic');
    h.isolationKey = 'tagA';
    seedRecord('llm');
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'llm', source: 'chat' });
    h.isolationKey = 'tagB';
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'classic', source: 'preferred', recordStatus: 'absent' });
  });
});
