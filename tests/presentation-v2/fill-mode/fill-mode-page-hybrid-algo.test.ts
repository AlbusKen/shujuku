/**
 * FillModePage 集成 — 混合算法召回选项、4 项参数设置、就绪重试栏、切出二次确认与向量面板隔离
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FillMode_ACU } from '../../../src/service/fill-mode/fill-mode-preferences';
import type { SetChatFillModeOptions_ACU, SetChatFillModeResult_ACU } from '../../../src/service/fill-mode/fill-mode-chat-switch';
import type { HybridAlgoReadiness_ACU } from '../../../src/service/fill-mode/fill-mode-reconcile';

const h = vi.hoisted(() => ({
  settings: {} as any,
  tableData: {
    sheet_chronicle: { name: '纪要表', content: [['row_id', '纪要', '召回标签']] },
  } as any,
  currentMode: 'hybrid_algo' as FillMode_ACU,
  currentHybridAlgoReadiness: { status: 'ready' } as HybridAlgoReadiness_ACU,
  saveSettings: vi.fn(),
  setGlobalPlotEnabled: vi.fn(),
  setZeroTkOccupyMode: vi.fn(),
  fetchAvailableModels: vi.fn(async () => ({ success: true, models: [] })),
  setCurrentChatFillMode: vi.fn(
    async (mode: FillMode_ACU, _options: SetChatFillModeOptions_ACU = {}): Promise<SetChatFillModeResult_ACU> => ({
      ok: true,
      mode,
      changed: false,
    }),
  ),
  retryClassicEnable: vi.fn(async () => ({ status: 'ready' })),
  retryHybridAlgoEnable: vi.fn(async (): Promise<HybridAlgoReadiness_ACU> => ({ status: 'ready' })),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get settings_ACU() { return h.settings; },
  currentChatFileIdentifier_ACU: 'chat-hybrid-ui',
  get currentJsonTableData_ACU() { return h.tableData; },
  getCurrentIsolationKey_ACU: () => '',
  coreApisAreReady_ACU: true,
}));
vi.mock('../../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: (...args: any[]) => h.saveSettings(...args),
  setGlobalPlotEnabled_ACU: (...args: any[]) => h.setGlobalPlotEnabled(...args),
  setZeroTkOccupyMode_ACU: (...args: any[]) => h.setZeroTkOccupyMode(...args),
}));
vi.mock('../../../src/service/ai/ai-service', () => ({
  getConnectionManagerProfiles_ACU: () => [],
  fetchAvailableModels_ACU: (...args: any[]) => h.fetchAvailableModels(...args),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-chat-record', async () => {
  const prefs = await vi.importActual<typeof import('../../../src/service/fill-mode/fill-mode-preferences')>(
    '../../../src/service/fill-mode/fill-mode-preferences',
  );
  return {
    resolveCurrentChatFillMode_ACU: () => ({
      mode: h.currentMode,
      source: 'chat_record',
      recordStatus: 'recorded',
      preferences: prefs.readFillModePreferences_ACU(),
    }),
    isClassicModeActiveForCurrentChat_ACU: () => h.currentMode === 'classic',
    isHybridAlgoModeActiveForCurrentChat_ACU: () => h.currentMode === 'hybrid_algo',
  };
});
vi.mock('../../../src/service/fill-mode/fill-mode-chat-switch', () => ({
  setCurrentChatFillMode_ACU: (mode: FillMode_ACU, options?: SetChatFillModeOptions_ACU) =>
    h.setCurrentChatFillMode(mode, options),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({
  getClassicReadinessForCurrentChat_ACU: () => (h.currentMode === 'classic' ? { status: 'ready' } : { status: 'not_classic' }),
  retryClassicEnableForCurrentChat_ACU: (...args: any[]) => h.retryClassicEnable(...args),
  getHybridAlgoReadinessForCurrentChat_ACU: () => h.currentHybridAlgoReadiness,
  retryHybridAlgoEnableForCurrentChat_ACU: () => h.retryHybridAlgoEnable(),
}));

import { nextTick } from 'vue';
import * as profileRepo from '../../../src/data/repositories/profile-repo';
import * as mount from '../../../src/presentation-v2/bootstrap/mount';
import { __resetSfcStyleRuntimeForTests } from '../../../src/presentation-v2/build/sfc-style-runtime';
import { FILL_MODE_INTROS, fillModeCopy } from '../../../src/presentation-v2/copy/fill-mode-copy';
import { __resetPersistenceForTests } from '../../../src/presentation-v2/stores/persistence';
import { __resetThemeInjectorForTests } from '../../../src/presentation-v2/theme/theme-injector';

const STORAGE_KEY = 'acu_v2_ui_state';

function resetGlobalMeta() {
  for (const key of Object.keys(profileRepo.globalMeta_ACU)) {
    delete profileRepo.globalMeta_ACU[key];
  }
  Object.assign(profileRepo.globalMeta_ACU, profileRepo.buildDefaultGlobalMeta_ACU());
}

function createSettings() {
  return {
    apiMode: 'custom',
    apiConfig: { url: '', apiKey: '', model: '', useMainApi: true, max_tokens: 60000, temperature: 1 },
    tavernProfile: '',
    streamingEnabled: false,
    apiPresets: [],
    defaultApiPresetName: '',
    apiPresetBindingsByChat: {},
    tableFillNativeToolEnabled: false,
    contentOptimizationSettings: { apiPreset: '' },
    tableApiPresetOverridesByName: {},
  } as any;
}

interface MountFillModePageOptions {
  initialMode?: FillMode_ACU;
  preferredMode?: FillMode_ACU;
  hybridAlgoReadiness?: HybridAlgoReadiness_ACU;
  onSelectMode?: (mode: FillMode_ACU, options: SetChatFillModeOptions_ACU) => Promise<SetChatFillModeResult_ACU>;
  onRetryHybridAlgo?: () => Promise<HybridAlgoReadiness_ACU>;
}

async function mountFillModePage(opts: MountFillModePageOptions = {}) {
  mount.__resetAcuV2MountForTests();
  __resetPersistenceForTests();
  __resetThemeInjectorForTests();
  __resetSfcStyleRuntimeForTests();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  localStorage.clear();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    uiTierV2: { tier: 'high' },
    router: { activePageId: 'fill-mode' },
  }));

  h.currentMode = opts.initialMode ?? 'hybrid_algo';
  h.currentHybridAlgoReadiness = opts.hybridAlgoReadiness ?? (
    h.currentMode === 'hybrid_algo' ? { status: 'ready' } : { status: 'not_hybrid_algo' }
  );
  h.settings = createSettings();
  h.tableData = {
    sheet_chronicle: { name: '纪要表', content: [['row_id', '纪要', '召回标签']] },
  };
  h.saveSettings = vi.fn();
  h.setGlobalPlotEnabled = vi.fn();
  h.setZeroTkOccupyMode = vi.fn();
  h.fetchAvailableModels = vi.fn(async () => ({ success: true, models: [] }));
  h.retryClassicEnable = vi.fn(async () => ({ status: 'ready' }));

  const saveGlobalMeta = vi.fn(() => true);

  const setCurrentChatFillMode = vi.fn(async (mode: FillMode_ACU, options: SetChatFillModeOptions_ACU = {}): Promise<SetChatFillModeResult_ACU> => {
    if (opts.onSelectMode) {
      const res = await opts.onSelectMode(mode, options);
      if (res.ok) {
        h.currentMode = res.mode;
        h.currentHybridAlgoReadiness = h.currentMode === 'hybrid_algo' ? { status: 'ready' } : { status: 'not_hybrid_algo' };
      }
      return res;
    }
    const changed = mode !== h.currentMode;
    h.currentMode = mode;
    h.currentHybridAlgoReadiness = h.currentMode === 'hybrid_algo' ? { status: 'ready' } : { status: 'not_hybrid_algo' };
    return { ok: true, mode, changed };
  });

  const retryHybridAlgoEnable = vi.fn(async (): Promise<HybridAlgoReadiness_ACU> => {
    if (opts.onRetryHybridAlgo) {
      h.currentHybridAlgoReadiness = await opts.onRetryHybridAlgo();
      return h.currentHybridAlgoReadiness;
    }
    h.currentHybridAlgoReadiness = { status: 'ready' };
    return h.currentHybridAlgoReadiness;
  });

  h.setCurrentChatFillMode = setCurrentChatFillMode;
  h.retryHybridAlgoEnable = retryHybridAlgoEnable;

  resetGlobalMeta();
  vi.spyOn(profileRepo, 'saveGlobalMeta_ACU').mockImplementation(saveGlobalMeta);
  profileRepo.globalMeta_ACU.formFillPreferencesGlobal = {
    schemaVersion: 1,
    selectedMode: opts.preferredMode ?? h.currentMode,
    classic: { recentChronicleRows: 15 },
    vector: { resultCount: 30, minScore: 0.35, candidateLimit: 200 },
    hybridAlgo: {
      recentFixedCount: 2,
      minRelevance: 0.18,
      mmrPenalty: 0.78,
      recencyHalfLifeRows: 25,
    },
  };

  await mount.openAcuV2App();
  await new Promise(r => setTimeout(r, 0));
  await nextTick();

  return {
    mount,
    profileRepo,
    saveGlobalMeta,
    setCurrentChatFillMode,
    retryHybridAlgoEnable,
    setHybridAlgoReadiness(next: HybridAlgoReadiness_ACU) {
      h.currentHybridAlgoReadiness = next;
    },
  };
}

async function openModeDropdown(): Promise<HTMLElement[]> {
  const trigger = document.querySelector<HTMLButtonElement>('[data-acu-fill-mode-select="1"] .acu-preset-dd__trigger');
  expect(trigger).not.toBeNull();
  trigger!.click();
  await nextTick();
  return Array.from(document.querySelectorAll<HTMLElement>('[data-acu-fill-mode-select="1"] .acu-preset-dd__item'));
}

async function clickModeOption(label: string): Promise<void> {
  const items = await openModeDropdown();
  const target = items.find(item => item.querySelector('.acu-preset-dd__item-name')?.textContent?.trim() === label);
  expect(target, `未找到填表模式选项：${label}`).toBeDefined();
  target!.click();
  await new Promise(r => setTimeout(r, 0));
  await nextTick();
}

async function waitForDialog(): Promise<HTMLElement> {
  for (let i = 0; i < 30; i += 1) {
    const layer = document.querySelector<HTMLElement>('.acu-dialog-layer');
    if (layer) return layer;
    await Promise.resolve();
    if (i % 5 === 4) await new Promise(r => setTimeout(r, 0));
  }
  throw new Error('等待弹窗出现超时');
}

async function clickDialogButton(label: string): Promise<void> {
  const layer = await waitForDialog();
  const btn = Array.from(layer.querySelectorAll<HTMLButtonElement>('button'))
    .find(button => button.textContent?.includes(label));
  expect(btn, `未找到弹窗按钮：${label}`).toBeDefined();
  btn!.click();
  await new Promise(r => setTimeout(r, 0));
  await nextTick();
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetGlobalMeta();
});

afterEach(async () => {
  mount.__resetAcuV2MountForTests();
  await new Promise(r => setTimeout(r, 0));
  __resetPersistenceForTests();
  __resetThemeInjectorForTests();
  __resetSfcStyleRuntimeForTests();
  resetGlobalMeta();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  localStorage.clear();
});

describe('FillModePage · 混合算法召回', () => {
  it('展示混合算法召回选项、简介文案与 4 项参数设置，且绝不渲染向量配置面板', async () => {
    const { mount, profileRepo, saveGlobalMeta } = await mountFillModePage({ initialMode: 'hybrid_algo' });

    const page = document.querySelector<HTMLElement>('.acu-v2-fill-mode-page');
    expect(page).not.toBeNull();

    // 下拉菜单含全部 5 种模式
    const items = await openModeDropdown();
    const labels = items.map(item => item.querySelector('.acu-preset-dd__item-name')?.textContent?.trim());
    expect(labels).toEqual([
      FILL_MODE_INTROS.classic.label,
      FILL_MODE_INTROS.vector.label,
      FILL_MODE_INTROS.llm.label,
      FILL_MODE_INTROS.crossfire.label,
      FILL_MODE_INTROS.hybrid_algo.label,
    ]);

    // 简介与优缺点展示
    const intro = page!.querySelector<HTMLElement>('[data-acu-fill-mode-intro="hybrid_algo"]');
    expect(intro).not.toBeNull();
    expect(intro!.textContent).toContain(FILL_MODE_INTROS.hybrid_algo.summary);
    expect(intro!.textContent).toContain(FILL_MODE_INTROS.hybrid_algo.pros);
    expect(intro!.textContent).toContain(FILL_MODE_INTROS.hybrid_algo.cons);

    // 绝不渲染向量配置面板（Embedding / Rerank）及向量导航项
    expect(document.querySelector('.acu-v2-vector-index-page')).toBeNull();
    expect(page!.textContent || '').not.toContain('Embedding / Rerank');
    const navLabels = Array.from(page!.querySelectorAll('.acu-mobile-panel-nav__item'))
      .map(el => el.textContent?.trim());
    expect(navLabels).toEqual(['填表模式']);

    // 4 项参数输入框及边界属性
    const resultCountInput = page!.querySelector<HTMLInputElement>('[data-acu-hybrid-algo-field="resultCount"] input')!;
    const recentFixedInput = page!.querySelector<HTMLInputElement>('[data-acu-hybrid-algo-field="recentFixedCount"] input')!;
    const minRelevanceInput = page!.querySelector<HTMLInputElement>('[data-acu-hybrid-algo-field="minRelevance"] input')!;
    const mmrPenaltyInput = page!.querySelector<HTMLInputElement>('[data-acu-hybrid-algo-field="mmrPenalty"] input')!;

    expect(resultCountInput).not.toBeNull();
    expect(recentFixedInput).not.toBeNull();
    expect(minRelevanceInput).not.toBeNull();
    expect(mmrPenaltyInput).not.toBeNull();

    expect({ value: resultCountInput.value, min: resultCountInput.min, max: resultCountInput.max, step: resultCountInput.step })
      .toEqual({ value: '30', min: '1', max: '200', step: '1' });
    expect(page!.textContent || '').toContain('默认 30 条');
    expect({ value: recentFixedInput.value, min: recentFixedInput.min, max: recentFixedInput.max, step: recentFixedInput.step })
      .toEqual({ value: '2', min: '0', max: '50', step: '1' });
    expect(page!.textContent || '').toContain('倒数第 2、3 条');
    expect({ value: minRelevanceInput.value, min: minRelevanceInput.min, max: minRelevanceInput.max, step: minRelevanceInput.step })
      .toEqual({ value: '0.18', min: '0', max: '1', step: '0.02' });
    expect({ value: mmrPenaltyInput.value, min: mmrPenaltyInput.min, max: mmrPenaltyInput.max, step: mmrPenaltyInput.step })
      .toEqual({ value: '0.78', min: '0.3', max: '1', step: '0.02' });

    // 修改 4 项参数并验证持久化到 globalMeta.formFillPreferencesGlobal
    resultCountInput.value = '28';
    resultCountInput.dispatchEvent(new Event('change', { bubbles: true }));
    recentFixedInput.value = '6';
    recentFixedInput.dispatchEvent(new Event('change', { bubbles: true }));
    minRelevanceInput.value = '0.24';
    minRelevanceInput.dispatchEvent(new Event('change', { bubbles: true }));
    mmrPenaltyInput.value = '0.68';
    mmrPenaltyInput.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();

    expect(saveGlobalMeta).toHaveBeenCalledTimes(4);
    expect(profileRepo.globalMeta_ACU.formFillPreferencesGlobal.hybridAlgo).toEqual({
      resultCount: 28,
      recentFixedCount: 6,
      minRelevance: 0.24,
      mmrPenalty: 0.68,
      recencyHalfLifeRows: 25,
      backfillMaxRetries: 2,
    });

    // 新增：自动重试次数设置与召回标签完整性维护区域渲染
    const retriesInput = page!.querySelector<HTMLInputElement>('[data-acu-hybrid-algo-field="backfillMaxRetries"] input')!;
    expect(retriesInput).not.toBeNull();
    expect({ value: retriesInput.value, min: retriesInput.min, max: retriesInput.max, step: retriesInput.step })
      .toEqual({ value: '2', min: '0', max: '10', step: '1' });
    retriesInput.value = '4';
    retriesInput.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect(profileRepo.globalMeta_ACU.formFillPreferencesGlobal.hybridAlgo.backfillMaxRetries).toBe(4);
    expect(page!.querySelector('[data-acu-hybrid-algo-tag-maintenance="1"]')).not.toBeNull();
    expect(page!.querySelector('[data-acu-hybrid-algo-check-tags="1"]')).not.toBeNull();
    expect(page!.querySelector('[data-acu-hybrid-algo-backfill-tags="1"]')).not.toBeNull();

    mount.__resetAcuV2MountForTests();
  });

  it('未就绪或启用失败时渲染 hybridAlgoNotReady 状态行，点击重新启用后恢复就绪', async () => {
    const { mount, retryHybridAlgoEnable } = await mountFillModePage({
      initialMode: 'hybrid_algo',
      hybridAlgoReadiness: { status: 'failed', reason: 'commit_failed', error: '模板写回失败' },
    });

    const readinessEl = document.querySelector<HTMLElement>('[data-acu-hybrid-algo-readiness="failed"]');
    expect(readinessEl).not.toBeNull();
    expect(readinessEl!.textContent).toContain(fillModeCopy.hybridAlgoReadiness.failedTitle);
    const rowText = readinessEl!.closest('.acu-form-row')?.textContent || '';
    expect(rowText).toContain(fillModeCopy.hybridAlgoReadiness.label);
    expect(rowText).toContain(fillModeCopy.hybridAlgoReadiness.failed('模板写回失败'));

    const retryButton = document.querySelector<HTMLButtonElement>('[data-acu-hybrid-algo-retry="1"]');
    expect(retryButton).not.toBeNull();
    expect(retryButton!.textContent?.trim()).toBe(fillModeCopy.hybridAlgoReadiness.retryLabel);

    retryButton!.click();
    await new Promise(r => setTimeout(r, 0));
    await nextTick();

    expect(retryHybridAlgoEnable).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-acu-hybrid-algo-readiness]')).toBeNull();

    mount.__resetAcuV2MountForTests();
  });

  it('从 hybrid_algo 有数据切出时弹出 leaveHybridAlgo 二次确认，取消不切换、确认后携参切换', async () => {
    const { mount, setCurrentChatFillMode } = await mountFillModePage({
      initialMode: 'hybrid_algo',
      onSelectMode: async (mode, options) => {
        if (!options.confirmIrreversibleChange) {
          return { ok: false, reason: 'irreversible_confirmation_required', currentMode: 'hybrid_algo' };
        }
        return { ok: true, mode, changed: true };
      },
    });

    // 1) 点击切去 LLM 模式 → 弹出 leaveHybridAlgo 确认框 → 取消
    await clickModeOption(FILL_MODE_INTROS.llm.label);
    const dialog = await waitForDialog();
    expect(dialog.textContent).toContain(fillModeCopy.leaveHybridAlgo.title);
    expect(dialog.textContent).toContain(fillModeCopy.leaveHybridAlgo.message(FILL_MODE_INTROS.llm.label));
    expect(dialog.textContent).toContain(fillModeCopy.leaveHybridAlgo.confirmLabel);
    expect(dialog.textContent).not.toContain(fillModeCopy.leaveClassic.title);

    await clickDialogButton('取消');
    expect(setCurrentChatFillMode).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-acu-fill-mode-intro="hybrid_algo"]')).not.toBeNull();

    // 2) 再次点击切去 LLM 模式 → 确认隐藏列并切换
    await clickModeOption(FILL_MODE_INTROS.llm.label);
    await clickDialogButton(fillModeCopy.leaveHybridAlgo.confirmLabel);

    expect(setCurrentChatFillMode).toHaveBeenCalledTimes(3);
    expect(setCurrentChatFillMode).toHaveBeenLastCalledWith('llm', {
      confirmIrreversibleChange: true,
      confirmTemplateScopeChange: false,
    });
    expect(document.querySelector('[data-acu-fill-mode-intro="llm"]')).not.toBeNull();

    mount.__resetAcuV2MountForTests();
  });

  it('从 classic 超阈值切出时仍弹出 leaveClassic 二次确认，不受 hybrid_algo 影响', async () => {
    const { mount } = await mountFillModePage({
      initialMode: 'classic',
      onSelectMode: async (_mode, options) => {
        if (!options.confirmIrreversibleChange) {
          return { ok: false, reason: 'irreversible_confirmation_required', currentMode: 'classic' };
        }
        return { ok: true, mode: 'llm', changed: true };
      },
    });

    await clickModeOption(FILL_MODE_INTROS.llm.label);
    const dialog = await waitForDialog();
    expect(dialog.textContent).toContain(fillModeCopy.leaveClassic.title);
    expect(dialog.textContent).toContain(fillModeCopy.leaveClassic.message(FILL_MODE_INTROS.llm.label));
    expect(dialog.textContent).not.toContain(fillModeCopy.leaveHybridAlgo.title);

    await clickDialogButton('取消');
    mount.__resetAcuV2MountForTests();
  });

  it('切入或切出 hybrid_algo 被拒绝时经 fillModeCopy.reject.message 弹窗提示', async () => {
    const { mount } = await mountFillModePage({
      initialMode: 'llm',
      onSelectMode: async () => ({
        ok: false,
        reason: 'hybrid_algo_chronicle_not_empty',
        currentMode: 'llm',
        error: '当前纪要表已有 3 条数据',
      }),
    });

    await clickModeOption(FILL_MODE_INTROS.hybrid_algo.label);
    const dialog = await waitForDialog();
    expect(dialog.textContent).toContain(fillModeCopy.reject.title);
    expect(dialog.textContent).toContain(
      fillModeCopy.reject.message('hybrid_algo_chronicle_not_empty', FILL_MODE_INTROS.llm.label, '当前纪要表已有 3 条数据'),
    );

    await clickDialogButton('知道了');
    mount.__resetAcuV2MountForTests();
  });

  it('从 hybrid_algo 切出依次触发 leaveHybridAlgo 与 templateChanged 二次确认流', async () => {
    const { mount, setCurrentChatFillMode } = await mountFillModePage({
      initialMode: 'hybrid_algo',
      onSelectMode: async (mode, options) => {
        if (!options.confirmIrreversibleChange) {
          return { ok: false, reason: 'irreversible_confirmation_required', currentMode: 'hybrid_algo' };
        }
        if (!options.confirmTemplateScopeChange) {
          return { ok: false, reason: 'template_scope_changed', currentMode: 'hybrid_algo' };
        }
        return { ok: true, mode, changed: true };
      },
    });

    await clickModeOption(FILL_MODE_INTROS.vector.label);
    const firstDialog = await waitForDialog();
    expect(firstDialog.textContent).toContain(fillModeCopy.leaveHybridAlgo.title);
    await clickDialogButton(fillModeCopy.leaveHybridAlgo.confirmLabel);

    const secondDialog = await waitForDialog();
    expect(secondDialog.textContent).toContain(fillModeCopy.templateChanged.title);
    expect(secondDialog.textContent).toContain(fillModeCopy.templateChanged.message);
    await clickDialogButton(fillModeCopy.templateChanged.confirmLabel);

    expect(setCurrentChatFillMode).toHaveBeenCalledTimes(3);
    expect(setCurrentChatFillMode).toHaveBeenLastCalledWith('vector', {
      confirmIrreversibleChange: true,
      confirmTemplateScopeChange: true,
    });
    expect(document.querySelector('[data-acu-fill-mode-intro="vector"]')).not.toBeNull();

    mount.__resetAcuV2MountForTests();
  });

  it('星标可将 hybrid_algo 设为新对话偏好模式', async () => {
    const { mount, profileRepo } = await mountFillModePage({
      initialMode: 'llm',
      preferredMode: 'classic',
    });

    const items = await openModeDropdown();
    const hybridItem = items.find(
      item => item.querySelector('.acu-preset-dd__item-name')?.textContent?.trim() === FILL_MODE_INTROS.hybrid_algo.label,
    );
    expect(hybridItem).toBeDefined();
    hybridItem!.querySelector<HTMLButtonElement>('.acu-preset-dd__star')!.click();
    await nextTick();

    expect(profileRepo.globalMeta_ACU.formFillPreferencesGlobal.selectedMode).toBe('hybrid_algo');
    mount.__resetAcuV2MountForTests();
  });

  it('切入 hybrid_algo 或 classic 缺少对应内容时先弹出补充确认框，取消不切换、确认后携 confirmBackfill 完成切换', async () => {
    const backfillInfo = {
      kind: 'hybrid_algo_recall_tags' as const,
      missingCount: 4,
      totalChronicleRows: 6,
      batchCount: 1,
      concurrency: 1,
    };
    const { mount, setCurrentChatFillMode } = await mountFillModePage({
      initialMode: 'llm',
      onSelectMode: async (mode, options) => {
        if (mode === 'hybrid_algo' && !options.confirmBackfill) {
          return {
            ok: false,
            reason: 'backfill_confirmation_required',
            currentMode: 'llm',
            targetMode: 'hybrid_algo',
            backfillInfo,
          };
        }
        return { ok: true, mode, changed: true };
      },
    });

    // 1) 点击切入 hybrid_algo -> 弹出补充确认框 -> 取消不切换
    await clickModeOption(FILL_MODE_INTROS.hybrid_algo.label);
    const dialog = await waitForDialog();
    expect(dialog.textContent).toContain(fillModeCopy.backfillHybridAlgo.title);
    expect(dialog.textContent).toContain('其中 4 条缺少有效的「召回标签」');
    await clickDialogButton('取消');
    expect(setCurrentChatFillMode).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-acu-fill-mode-intro="llm"]')).not.toBeNull();

    // 2) 再次点击并确认 -> 携带 confirmBackfill: true 完成切换
    await clickModeOption(FILL_MODE_INTROS.hybrid_algo.label);
    await clickDialogButton(fillModeCopy.backfillHybridAlgo.confirmLabel);
    expect(setCurrentChatFillMode).toHaveBeenCalledTimes(3);
    expect(setCurrentChatFillMode.mock.calls[2][0]).toBe('hybrid_algo');
    expect(setCurrentChatFillMode.mock.calls[2][1]).toMatchObject({
      confirmBackfill: true,
    });
    expect(document.querySelector('[data-acu-fill-mode-intro="hybrid_algo"]')).not.toBeNull();

    // 文案不再包含过时的「不能切回 / 无法再切回」限制说法
    expect(fillModeCopy.leaveClassic.message('混合算法召回')).not.toContain('不能再切回');
    expect(fillModeCopy.leaveHybridAlgo.message('经典表格模式')).not.toContain('无法再切回');
    expect(fillModeCopy.panels.mode.selectHint).not.toContain('其他模式不能切换到经典模式');

    mount.__resetAcuV2MountForTests();
  });

  it('决策模型评分默认关闭，开启后展示隐私提示与独立配置项并写入独立持久化键', async () => {
    const { mount, profileRepo } = await mountFillModePage({
      initialMode: 'hybrid_algo',
    });

    // 默认关闭：仅渲染开关，不展开敏感配置项与隐私提示
    const toggleWrap = document.querySelector('[data-acu-hybrid-algo-decision-toggle="1"]');
    expect(toggleWrap).not.toBeNull();
    expect(document.querySelector('[data-acu-hybrid-algo-decision-privacy="1"]')).toBeNull();
    expect(document.querySelector('[data-acu-hybrid-algo-decision-field="batchConcurrency"]')).toBeNull();

    // 点击开启开关
    const toggleBtn = toggleWrap!.querySelector('button') ?? toggleWrap as HTMLElement;
    toggleBtn.click();
    await nextTick();
    await nextTick();

    expect(document.querySelector('[data-acu-hybrid-algo-decision-privacy="1"]')).not.toBeNull();
    const apiKeyInput = document.querySelector<HTMLInputElement>(
      '[data-acu-hybrid-algo-decision-field="apiKey"] input',
    );
    expect(apiKeyInput).not.toBeNull();
    expect(apiKeyInput!.type).toBe('password');

    apiKeyInput!.value = 'AIza-demo-key';
    apiKeyInput!.dispatchEvent(new Event('change'));
    await nextTick();

    expect(profileRepo.globalMeta_ACU.hybridAlgoDecisionScoringGlobal).toMatchObject({
      enabled: true,
      protocol: 'gemini',
      apiKey: 'AIza-demo-key',
      model: 'gemini-decision-2',
      minScore: 2,
      coarseThreshold: 120,
      fineTopK: 40,
      batchConcurrency: 3,
    });
    // 切换协议到 OpenAI-compatible Decisions，默认端点与模型自动联动切换
    const protocolTrigger = document.querySelector<HTMLButtonElement>(
      '[data-acu-hybrid-algo-decision-field="protocol"] .acu-select__trigger',
    );
    expect(protocolTrigger).not.toBeNull();
    protocolTrigger!.click();
    await nextTick();
    const protocolItems = Array.from(
      document.querySelectorAll<HTMLLIElement>('[data-acu-hybrid-algo-decision-field="protocol"] .acu-select__item'),
    );
    const openAiItem = protocolItems.find((item) => item.textContent?.includes('OpenAI-compatible'));
    expect(openAiItem).toBeDefined();
    openAiItem!.click();
    await nextTick();

    const coarseInput = document.querySelector<HTMLInputElement>(
      '[data-acu-hybrid-algo-decision-field="coarseThreshold"] input',
    );
    const fineTopKInput = document.querySelector<HTMLInputElement>(
      '[data-acu-hybrid-algo-decision-field="fineTopK"] input',
    );
    const concurrencyInput = document.querySelector<HTMLInputElement>(
      '[data-acu-hybrid-algo-decision-field="batchConcurrency"] input',
    );
    expect(concurrencyInput).toMatchObject({ type: 'number', min: '1', max: '3', step: '1', value: '3' });
    concurrencyInput!.value = '1';
    concurrencyInput!.dispatchEvent(new Event('change'));
    expect(coarseInput).not.toBeNull();
    expect(fineTopKInput).not.toBeNull();
    coarseInput!.value = '180';
    coarseInput!.dispatchEvent(new Event('change'));
    fineTopKInput!.value = '50';
    fineTopKInput!.dispatchEvent(new Event('change'));
    await nextTick();

    expect(profileRepo.globalMeta_ACU.hybridAlgoDecisionScoringGlobal).toMatchObject({
      enabled: true,
      protocol: 'openai',
      transportMode: 'direct',
      endpoint: 'https://api.openai.com/v1/decisions',
      model: 'gpt-6-luna',
      coarseThreshold: 180,
      fineTopK: 50,
      batchConcurrency: 1,
    });

    // 切换请求方式到「酒馆宿主代理」并校验独立持久化
    const transportTrigger = document.querySelector<HTMLButtonElement>(
      '[data-acu-hybrid-algo-decision-field="transportMode"] .acu-select__trigger',
    );
    expect(transportTrigger).not.toBeNull();
    transportTrigger!.click();
    await nextTick();
    const transportItems = Array.from(
      document.querySelectorAll<HTMLLIElement>('[data-acu-hybrid-algo-decision-field="transportMode"] .acu-select__item'),
    );
    const hostProxyItem = transportItems.find((item) => item.textContent?.includes('酒馆宿主代理'));
    expect(hostProxyItem).toBeDefined();
    hostProxyItem!.click();
    await nextTick();

    expect(profileRepo.globalMeta_ACU.hybridAlgoDecisionScoringGlobal).toMatchObject({
      enabled: true,
      protocol: 'openai',
      transportMode: 'host_proxy',
      endpoint: 'https://api.openai.com/v1/decisions',
      batchConcurrency: 1,
      apiKey: 'AIza-demo-key',
    });
    expect(concurrencyInput!.value).toBe('1');
    // 独立存储，不污染既有 formFillPreferencesGlobal.hybridAlgo 结构
    expect(profileRepo.globalMeta_ACU.formFillPreferencesGlobal?.hybridAlgo?.decisionScoring).toBeUndefined();

    mount.__resetAcuV2MountForTests();
  });
});
