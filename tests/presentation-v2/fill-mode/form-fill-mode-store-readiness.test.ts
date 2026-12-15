import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => ({
  tableData: { sheet_chronicle: { name: '纪要表', content: [['row_id', '纪要']] } } as any,
  settings: { plotSettings: { enabled: true } } as any,
  enable: vi.fn(),
  enableHybridAlgo: vi.fn(),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentJsonTableData_ACU() { return h.tableData; },
  get settings_ACU() { return h.settings; },
  currentChatFileIdentifier_ACU: 'fill-mode-test-chat',
  getCurrentIsolationKey_ACU: () => '',
}));
vi.mock('../../../src/data/gateways/chat-gateway', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../src/data/gateways/chat-gateway')>()),
  saveChatToHostStrict_ACU: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../src/service/flight-mode/flight-mode-transition', () => ({
  enableFlightMode_ACU: h.enable,
  disableFlightMode_ACU: vi.fn(),
  hasPendingFlightModeEnable_ACU: () => false,
}));
vi.mock('../../../src/service/hybrid-algo-recall/hybrid-algo-mode-transition', () => ({
  enableHybridAlgoMode_ACU: h.enableHybridAlgo,
  disableHybridAlgoMode_ACU: vi.fn(),
  hasPendingHybridAlgoModeEnable_ACU: () => false,
}));

import { getChatArray_ACU } from '../../../src/data/gateways/chat-gateway';
import * as profileRepo from '../../../src/data/repositories/profile-repo';
import { normalizeChatScopedConfigContainer_ACU, peekChatScopedConfigContainer_ACU, setChatScopedConfigContainer_ACU } from '../../../src/data/storage/chat-history';
import { __resetFillModeReconcileForTests_ACU, reconcileCurrentChatFillModeOnOpen_ACU } from '../../../src/service/fill-mode/fill-mode-reconcile';
import { FILL_MODE_PREFERENCES_KEY_ACU } from '../../../src/service/fill-mode/fill-mode-preferences';
import { HYBRID_ALGO_MODE_SCOPED_FIELD_ACU } from '../../../src/shared/models/hybrid-algo-mode-model';
import { FILL_MODE_INTROS } from '../../../src/presentation-v2/copy/fill-mode-copy';
import { FORM_FILL_MODE_OPTIONS, useFormFillModeStore } from '../../../src/presentation-v2/stores/form-fill-mode-store';
import { resetFillModeSeed_ACU, seedFillModeForTest_ACU } from '../../helpers/fill-mode-seed';

function enableSucceeds(): any {
  const chat = getChatArray_ACU();
  const container = normalizeChatScopedConfigContainer_ACU(peekChatScopedConfigContainer_ACU(chat));
  container.flightModeByIsolationKey = { '': { enabled: true, hiddenRowIds: [] } };
  setChatScopedConfigContainer_ACU(chat, container);
  return { ok: true };
}

function enableHybridAlgoSucceeds(): any {
  const chat = getChatArray_ACU();
  const container = normalizeChatScopedConfigContainer_ACU(peekChatScopedConfigContainer_ACU(chat));
  container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU] = {
    '': { enabled: true, enabledAt: 1, chronicleSheetKey: 'sheet_chronicle', recallColumnAdded: true },
  };
  setChatScopedConfigContainer_ACU(chat, container);
  return { ok: true };
}

describe('form-fill-mode-store 经典与混合算法召回状态', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    __resetFillModeReconcileForTests_ACU();
    h.enable.mockReset().mockImplementation(async () => enableSucceeds());
    h.enableHybridAlgo.mockReset().mockImplementation(async () => enableHybridAlgoSucceeds());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetFillModeSeed_ACU();
  });

  it('FORM_FILL_MODE_OPTIONS 包含 hybrid_algo 并与 FILL_MODE_INTROS 保持一致', () => {
    expect(FORM_FILL_MODE_OPTIONS.map(o => o.value)).toEqual([
      'classic',
      'vector',
      'llm',
      'crossfire',
      'hybrid_algo',
    ]);
    const hybridOpt = FORM_FILL_MODE_OPTIONS.find(o => o.value === 'hybrid_algo');
    expect(hybridOpt).toEqual({
      value: 'hybrid_algo',
      label: FILL_MODE_INTROS.hybrid_algo.label,
    });
    expect(hybridOpt!.label).toBe('混合算法召回');
  });

  it('经典启用失败时显示 failed，重新启用成功后刷新为 ready', async () => {
    seedFillModeForTest_ACU({ record: 'classic' });
    h.enable.mockResolvedValueOnce({ ok: false, reason: 'state_persist_failed', error: '保存拒绝' });
    await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });

    const store = useFormFillModeStore();
    expect(store.selectedMode).toBe('classic');
    expect(store.classicReadiness).toEqual({ status: 'failed', reason: 'state_persist_failed', error: '保存拒绝' });

    await expect(store.retryClassicEnable()).resolves.toEqual({ status: 'ready' });
    expect(store.classicReadiness).toEqual({ status: 'ready' });
    expect(store.retryingClassic).toBe(false);
  });

  it('未协调的经典对话显示 pending，非经典对话显示 not_classic', () => {
    seedFillModeForTest_ACU({ record: 'classic' });
    const store = useFormFillModeStore();
    expect(store.classicReadiness).toEqual({ status: 'pending', reason: 'not_reconciled' });

    seedFillModeForTest_ACU({ record: 'llm' });
    store.refresh();
    expect(store.classicReadiness).toEqual({ status: 'not_classic' });
  });

  it('混合算法启用失败时显示 failed，retryHybridAlgoEnable 成功后刷新为 ready', async () => {
    seedFillModeForTest_ACU({ record: 'hybrid_algo' });
    h.enableHybridAlgo.mockResolvedValueOnce({ ok: false, reason: 'commit_failed', error: '加列写入失败' });
    await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });

    const store = useFormFillModeStore();
    expect(store.selectedMode).toBe('hybrid_algo');
    expect(store.hybridAlgoReadiness).toEqual({ status: 'failed', reason: 'commit_failed', error: '加列写入失败' });

    await expect(store.retryHybridAlgoEnable()).resolves.toEqual({ status: 'ready' });
    expect(store.hybridAlgoReadiness).toEqual({ status: 'ready' });
    expect(store.retryingHybridAlgo).toBe(false);
  });

  it('未协调的混合算法对话显示 pending，非混合算法对话显示 not_hybrid_algo', () => {
    seedFillModeForTest_ACU({ record: 'hybrid_algo' });
    const store = useFormFillModeStore();
    expect(store.hybridAlgoReadiness).toEqual({ status: 'pending', reason: 'not_reconciled' });

    seedFillModeForTest_ACU({ record: 'vector' });
    store.refresh();
    expect(store.hybridAlgoReadiness).toEqual({ status: 'not_hybrid_algo' });
  });

  it('混合算法 4 项参数 setter 执行范围校验、持久化并保留 recencyHalfLifeRows', () => {
    seedFillModeForTest_ACU({ record: 'hybrid_algo', preferred: 'hybrid_algo' });
    profileRepo.globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU] = {
      schemaVersion: 1,
      selectedMode: 'hybrid_algo',
      classic: { recentChronicleRows: 15 },
      vector: { resultCount: 30, minScore: 0.35, candidateLimit: 200 },
      hybridAlgo: {
        resultCount: 20,
        recentFixedCount: 2,
        minRelevance: 0.18,
        mmrPenalty: 0.78,
        recencyHalfLifeRows: 40,
      },
    };
    const saveSpy = vi.spyOn(profileRepo, 'saveGlobalMeta_ACU').mockReturnValue(true);

    const store = useFormFillModeStore();
    expect(store.profiles.hybridAlgo).toEqual({
      resultCount: 20,
      recentFixedCount: 2,
      minRelevance: 0.18,
      mmrPenalty: 0.78,
      recencyHalfLifeRows: 40,
      backfillMaxRetries: 2,
    });

    store.setHybridAlgoResultCount(24);
    store.setHybridAlgoRecentFixedCount(5);
    store.setHybridAlgoMinRelevance(0.26);
    store.setHybridAlgoMmrPenalty(0.64);

    expect(store.saveError).toBeNull();
    expect(store.profiles.hybridAlgo).toEqual({
      resultCount: 24,
      recentFixedCount: 5,
      minRelevance: 0.26,
      mmrPenalty: 0.64,
      recencyHalfLifeRows: 40,
      backfillMaxRetries: 2,
    });
    expect(profileRepo.globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU].hybridAlgo).toEqual({
      resultCount: 24,
      recentFixedCount: 5,
      minRelevance: 0.26,
      mmrPenalty: 0.64,
      recencyHalfLifeRows: 40,
      backfillMaxRetries: 2,
    });
    expect(saveSpy).toHaveBeenCalledTimes(4);

    store.setHybridAlgoBackfillMaxRetries(5);
    expect(store.profiles.hybridAlgo.backfillMaxRetries).toBe(5);
    store.setHybridAlgoBackfillMaxRetries(99);
    expect(store.profiles.hybridAlgo.backfillMaxRetries).toBe(10);
    store.setHybridAlgoBackfillMaxRetries(-3);
    expect(store.profiles.hybridAlgo.backfillMaxRetries).toBe(0);
    store.setHybridAlgoBackfillMaxRetries(Number.NaN);
    expect(store.profiles.hybridAlgo.backfillMaxRetries).toBe(2);

    // 边界钳制与非法输入回退默认
    store.setHybridAlgoResultCount(999);
    expect(store.profiles.hybridAlgo.resultCount).toBe(200);
    store.setHybridAlgoResultCount(0);
    expect(store.profiles.hybridAlgo.resultCount).toBe(1);
    store.setHybridAlgoResultCount(Number.NaN);
    expect(store.profiles.hybridAlgo.resultCount).toBe(20);

    store.setHybridAlgoRecentFixedCount(99);
    expect(store.profiles.hybridAlgo.recentFixedCount).toBe(50);
    store.setHybridAlgoRecentFixedCount(-5);
    expect(store.profiles.hybridAlgo.recentFixedCount).toBe(0);
    store.setHybridAlgoRecentFixedCount('' as unknown as number);
    expect(store.profiles.hybridAlgo.recentFixedCount).toBe(2);

    store.setHybridAlgoMinRelevance(2);
    expect(store.profiles.hybridAlgo.minRelevance).toBe(1);
    store.setHybridAlgoMinRelevance(-0.5);
    expect(store.profiles.hybridAlgo.minRelevance).toBe(0);
    store.setHybridAlgoMinRelevance(Number.NaN);
    expect(store.profiles.hybridAlgo.minRelevance).toBe(0.18);

    store.setHybridAlgoMmrPenalty(1.8);
    expect(store.profiles.hybridAlgo.mmrPenalty).toBe(1);
    store.setHybridAlgoMmrPenalty(0.1);
    expect(store.profiles.hybridAlgo.mmrPenalty).toBe(0.3);
    store.setHybridAlgoMmrPenalty('' as unknown as number);
    expect(store.profiles.hybridAlgo.mmrPenalty).toBe(0.78);
    expect(store.profiles.hybridAlgo.recencyHalfLifeRows).toBe(40);
  });

  it('混合算法参数保存失败时回滚视图状态并暴露 saveError', () => {
    seedFillModeForTest_ACU({ record: 'hybrid_algo', preferred: 'hybrid_algo' });
    vi.spyOn(profileRepo, 'saveGlobalMeta_ACU').mockReturnValue(false);

    const store = useFormFillModeStore();
    expect(store.profiles.hybridAlgo.resultCount).toBe(20);

    store.setHybridAlgoResultCount(36);
    expect(store.profiles.hybridAlgo.resultCount).toBe(20);
    expect(store.saveError).toBeTruthy();
  });
});
