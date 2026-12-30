import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  tableData: null as any,
  isolationKey: '',
  chatKey: 'fill-mode-test-chat',
  settings: { plotSettings: { enabled: true } } as any,
  pending: false,
  enable: vi.fn(),
  hybridPending: false,
  enableHybridAlgo: vi.fn(),
  strictSave: vi.fn(),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentJsonTableData_ACU() { return h.tableData; },
  get settings_ACU() { return h.settings; },
  get currentChatFileIdentifier_ACU() { return h.chatKey; },
  getCurrentIsolationKey_ACU: () => h.isolationKey,
}));
vi.mock('../../../src/data/gateways/chat-gateway', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../src/data/gateways/chat-gateway')>()),
  saveChatToHostStrict_ACU: h.strictSave,
}));
vi.mock('../../../src/service/flight-mode/flight-mode-transition', () => ({
  enableFlightMode_ACU: h.enable,
  disableFlightMode_ACU: vi.fn(),
  hasPendingFlightModeEnable_ACU: () => h.pending,
}));
vi.mock('../../../src/service/hybrid-algo-recall/hybrid-algo-mode-transition', () => ({
  enableHybridAlgoMode_ACU: h.enableHybridAlgo,
  disableHybridAlgoMode_ACU: vi.fn(),
  hasPendingHybridAlgoModeEnable_ACU: () => h.hybridPending,
}));

import { getChatArray_ACU } from '../../../src/data/gateways/chat-gateway';
import { normalizeChatScopedConfigContainer_ACU, peekChatScopedConfigContainer_ACU, setChatScopedConfigContainer_ACU } from '../../../src/data/storage/chat-history';
import { HYBRID_ALGO_MODE_SCOPED_FIELD_ACU } from '../../../src/shared/models/hybrid-algo-mode-model';
import { resolveCurrentChatFillMode_ACU } from '../../../src/service/fill-mode/fill-mode-chat-record';
import { isHybridAlgoRecallEnabledForCurrentChat_ACU, isPlotAllowedForCurrentChat_ACU, isVectorPipelineEnabledForCurrentChat_ACU } from '../../../src/service/fill-mode/fill-mode-gate';
import {
  __resetFillModeReconcileForTests_ACU,
  ensureChatFillModeReconciledBeforeFill_ACU,
  getClassicReadinessForCurrentChat_ACU,
  getHybridAlgoReadinessForCurrentChat_ACU,
  reconcileCurrentChatFillModeOnOpen_ACU,
  retryClassicEnableForCurrentChat_ACU,
  retryHybridAlgoEnableForCurrentChat_ACU,
  runExclusiveWithFillModeReconcile_ACU,
} from '../../../src/service/fill-mode/fill-mode-reconcile';
import { setSettingsDeferredLoadPending_ACU } from '../../../src/shared/settings-load-readiness';
import { resetFillModeSeed_ACU, seedFillModeForTest_ACU } from '../../helpers/fill-mode-seed';

function emptyTable(): any {
  return { sheet_chronicle: { name: '纪要表', content: [['row_id', '纪要']] } };
}

function legacyTable(): any {
  return { sheet_chronicle: { name: '纪要表', content: [['row_id', '纪要'], ['1', 'a']] } };
}

/** 模拟启用成功：与真实实现一样，飞行开关与 classic 记录同次写入。 */
function enableSucceeds(): any {
  const chat = getChatArray_ACU();
  const container = normalizeChatScopedConfigContainer_ACU(peekChatScopedConfigContainer_ACU(chat));
  container.flightModeByIsolationKey = { [h.isolationKey]: { enabled: true, hiddenRowIds: [] } };
  container.fillModeByIsolationKey = { [h.isolationKey]: { mode: 'classic', recordedAt: 2 } };
  setChatScopedConfigContainer_ACU(chat, container);
  h.pending = false;
  return { ok: true };
}

/** 模拟混合算法模式启用成功：与真实实现一样，混合算法开关与 hybrid_algo 记录同次写入。 */
function enableHybridAlgoSucceeds(): any {
  const chat = getChatArray_ACU();
  const container = normalizeChatScopedConfigContainer_ACU(peekChatScopedConfigContainer_ACU(chat));
  container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU] = {
    [h.isolationKey]: { enabled: true, enabledAt: 2, chronicleSheetKey: 'sheet_chronicle', recallColumnAdded: true },
  };
  container.fillModeByIsolationKey = { [h.isolationKey]: { mode: 'hybrid_algo', recordedAt: 2 } };
  setChatScopedConfigContainer_ACU(chat, container);
  h.hybridPending = false;
  return { ok: true, chronicleRowCount: 0 };
}

describe('reconcileCurrentChatFillModeOnOpen_ACU', () => {
  beforeEach(() => {
    __resetFillModeReconcileForTests_ACU();
    h.tableData = emptyTable();
    h.isolationKey = '';
    h.chatKey = 'fill-mode-test-chat';
    h.pending = false;
    h.hybridPending = false;
    h.enable.mockReset().mockImplementation(async () => enableSucceeds());
    h.enableHybridAlgo.mockReset().mockImplementation(async () => enableHybridAlgoSucceeds());
    h.strictSave.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    setSettingsDeferredLoadPending_ACU(false);
    resetFillModeSeed_ACU();
  });

  it('新对话偏好 classic：写记录并启用，就绪', async () => {
    seedFillModeForTest_ACU({ preferred: 'classic' });
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.record).toEqual({ recorded: true, mode: 'classic' });
    expect(h.enable).toHaveBeenCalledTimes(1);
    expect(result.readiness).toEqual({ status: 'ready' });
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'classic', recordStatus: 'recorded' });
    expect(getClassicReadinessForCurrentChat_ACU()).toEqual({ status: 'ready' });
  });

  it('记录 classic 且启用半完成：打开时补完', async () => {
    seedFillModeForTest_ACU({ record: 'classic', flightEnabled: true });
    h.pending = true;
    expect(getClassicReadinessForCurrentChat_ACU()).toEqual({ status: 'pending', reason: 'not_reconciled' });
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.record).toEqual({ recorded: false, reason: 'already_recorded' });
    expect(h.enable).toHaveBeenCalledTimes(1);
    expect(result.readiness).toEqual({ status: 'ready' });
  });

  it('记录 classic 且已就绪：不重复启用', async () => {
    seedFillModeForTest_ACU({ record: 'classic', flightEnabled: true });
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(h.enable).not.toHaveBeenCalled();
    expect(result.readiness).toEqual({ status: 'ready' });
  });

  it('纪要超窗口：failed，记录保持 classic，剧情门禁仍跳过', async () => {
    seedFillModeForTest_ACU({ record: 'classic' });
    h.enable.mockResolvedValueOnce({ ok: false, reason: 'too_many_visible_chronicle_rows', visibleChronicleRowCount: 40 });
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.readiness).toMatchObject({ status: 'failed', reason: 'too_many_visible_chronicle_rows', error: expect.stringContaining('40') });
    expect(getClassicReadinessForCurrentChat_ACU()).toMatchObject({ status: 'failed', reason: 'too_many_visible_chronicle_rows' });
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'classic', recordStatus: 'recorded' });
    expect(isPlotAllowedForCurrentChat_ACU()).toBe(false);
  });

  it('状态保存失败：failed，重新启用成功后就绪', async () => {
    seedFillModeForTest_ACU({ record: 'classic' });
    h.enable.mockResolvedValueOnce({ ok: false, reason: 'state_persist_failed', error: '保存拒绝' });
    const failed = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(failed.readiness).toEqual({ status: 'failed', reason: 'state_persist_failed', error: '保存拒绝' });
    await expect(retryClassicEnableForCurrentChat_ACU()).resolves.toEqual({ status: 'ready' });
    expect(h.enable).toHaveBeenCalledTimes(2);
    expect(getClassicReadinessForCurrentChat_ACU()).toEqual({ status: 'ready' });
  });

  it('启用抛异常：failed(enable_exception)', async () => {
    seedFillModeForTest_ACU({ record: 'classic' });
    h.enable.mockRejectedValueOnce(new Error('宿主不可用'));
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.readiness).toEqual({ status: 'failed', reason: 'enable_exception', error: '宿主不可用' });
  });

  it('旧对话有表格无记录：迁移为 llm，不启用经典', async () => {
    seedFillModeForTest_ACU({ preferred: 'classic' });
    h.tableData = legacyTable();
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.record).toEqual({ recorded: true, mode: 'llm' });
    expect(result.readiness).toEqual({ status: 'not_classic' });
    expect(h.enable).not.toHaveBeenCalled();
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'llm', source: 'chat' });
  });

  it('补记保存失败：不写记录，偏好 classic 仍尝试补完经典', async () => {
    seedFillModeForTest_ACU({ preferred: 'classic' });
    h.strictSave.mockRejectedValueOnce(new Error('记录保存拒绝'));
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.record).toMatchObject({ recorded: false, reason: 'save_failed' });
    expect(h.enable).toHaveBeenCalledTimes(1);
    expect(result.readiness).toEqual({ status: 'ready' });
  });

  it('刷新降级：pending(table_not_loaded)，不写记录也不启用', async () => {
    seedFillModeForTest_ACU({ preferred: 'classic' });
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: false });
    expect(result).toEqual({
      record: null,
      readiness: { status: 'pending', reason: 'table_not_loaded' },
      hybridAlgoReadiness: { status: 'not_hybrid_algo' },
    });
    expect(h.enable).not.toHaveBeenCalled();
    expect(h.strictSave).not.toHaveBeenCalled();
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ recordStatus: 'absent' });
  });

  it('非经典记录：not_classic，不启用', async () => {
    seedFillModeForTest_ACU({ record: 'crossfire', preferred: 'classic' });
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.readiness).toEqual({ status: 'not_classic' });
    expect(getClassicReadinessForCurrentChat_ACU()).toEqual({ status: 'not_classic' });
    expect(h.enable).not.toHaveBeenCalled();
  });

  it('同一对话并发调用只启用一次', async () => {
    seedFillModeForTest_ACU({ record: 'classic' });
    const [a, b] = await Promise.all([
      reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true }),
      reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true }),
    ]);
    expect(a).toBe(b);
    expect(h.enable).toHaveBeenCalledTimes(1);
  });

  it('等待首楼桥接时宿主重载同一聊天：旧补记失效，新首楼的补记不能复用旧任务', async () => {
    const chat = seedFillModeForTest_ACU({ preferred: 'llm' });
    const first = chat[0];
    const gate = Promise.withResolvers<void>();
    const bridge = runExclusiveWithFillModeReconcile_ACU(h.chatKey, () => gate.promise);
    const stale = reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    chat[0] = { ...first };
    const fresh = reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    gate.resolve();
    await bridge;
    expect(await stale).toEqual({
      record: null,
      readiness: { status: 'pending', reason: 'chat_changed' },
      hybridAlgoReadiness: { status: 'pending', reason: 'chat_changed' },
    });
    expect(first).not.toHaveProperty('TavernDB_ACU_ScopedConfig');
    expect((await fresh).record).toEqual({ recorded: true, mode: 'llm' });
    expect(h.strictSave).toHaveBeenCalledTimes(1);
    expect(chat[0].TavernDB_ACU_ScopedConfig.fillModeByIsolationKey[''].mode).toBe('llm');
  });

  it('新对话仅含 init checkpoint（模板预置行）：不误判为旧会话，仍按偏好补记', async () => {
    seedFillModeForTest_ACU({ preferred: 'classic' });
    const chat = getChatArray_ACU();
    chat[0].TavernDB_ACU_IsolatedData = {
      [h.isolationKey]: {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: { kind: 'full', reason: 'init', data: legacyTable() },
          logEntries: [],
        },
      },
    };
    h.tableData = legacyTable();
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.record).toEqual({ recorded: true, mode: 'classic' });
    expect(h.enable).toHaveBeenCalledTimes(1);
    expect(result.readiness).toEqual({ status: 'ready' });
  });

  it('V2 对话已有填表 logEntries：按旧会话迁移为 llm，不覆盖为偏好', async () => {
    seedFillModeForTest_ACU({ preferred: 'classic' });
    const chat = getChatArray_ACU();
    chat[0].TavernDB_ACU_IsolatedData = {
      [h.isolationKey]: {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: { kind: 'full', reason: 'init', data: legacyTable() },
          logEntries: [{ seq: 1, operations: [] }],
        },
      },
    };
    h.tableData = legacyTable();
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.record).toEqual({ recorded: true, mode: 'llm' });
    expect(h.enable).not.toHaveBeenCalled();
  });

  it('全局设置延迟加载未落定时不固化默认偏好，落定后按真实偏好补记', async () => {
    seedFillModeForTest_ACU({ preferred: 'classic' });
    setSettingsDeferredLoadPending_ACU(true);
    const pendingResult = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(pendingResult.record).toBeNull();
    expect(h.strictSave).not.toHaveBeenCalled();
    expect(h.enable).not.toHaveBeenCalled();
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ recordStatus: 'absent' });

    seedFillModeForTest_ACU({ preferred: 'vector' });
    setSettingsDeferredLoadPending_ACU(false);
    const settledResult = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(settledResult.record).toEqual({ recorded: true, mode: 'vector' });
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'vector', recordStatus: 'recorded' });
  });

  it('新对话偏好 hybrid_algo：写记录并自动调用 enableHybridAlgoMode_ACU 补完加列，就绪', async () => {
    seedFillModeForTest_ACU({ preferred: 'hybrid_algo' });
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.record).toEqual({ recorded: true, mode: 'hybrid_algo' });
    expect(h.enableHybridAlgo).toHaveBeenCalledTimes(1);
    expect(h.enable).not.toHaveBeenCalled();
    expect(result.readiness).toEqual({ status: 'not_classic' });
    expect(result.hybridAlgoReadiness).toEqual({ status: 'ready' });
    expect(getHybridAlgoReadinessForCurrentChat_ACU()).toEqual({ status: 'ready' });
    expect(isHybridAlgoRecallEnabledForCurrentChat_ACU()).toBe(true);
    expect(isVectorPipelineEnabledForCurrentChat_ACU()).toBe(false);
    expect(isPlotAllowedForCurrentChat_ACU()).toBe(false);
  });

  it('记录 hybrid_algo 且启用半完成：打开时补完', async () => {
    seedFillModeForTest_ACU({ record: 'hybrid_algo' });
    const chat = getChatArray_ACU();
    const container = normalizeChatScopedConfigContainer_ACU(peekChatScopedConfigContainer_ACU(chat));
    container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU] = {
      [h.isolationKey]: { enabled: true, enabledAt: 1, chronicleSheetKey: 'sheet_chronicle', recallColumnAdded: true },
    };
    setChatScopedConfigContainer_ACU(chat, container);
    h.hybridPending = true;

    expect(getHybridAlgoReadinessForCurrentChat_ACU()).toEqual({ status: 'pending', reason: 'not_reconciled' });
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(h.enableHybridAlgo).toHaveBeenCalledTimes(1);
    expect(result.hybridAlgoReadiness).toEqual({ status: 'ready' });
  });

  it('记录 hybrid_algo 启用失败：保留诊断供 UI 重试，重试成功后就绪', async () => {
    seedFillModeForTest_ACU({ record: 'hybrid_algo' });
    h.enableHybridAlgo.mockResolvedValueOnce({ ok: false, reason: 'chronicle_not_empty', chronicleRowCount: 3 });

    const failed = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(failed.hybridAlgoReadiness).toMatchObject({
      status: 'failed',
      reason: 'chronicle_not_empty',
      error: expect.stringContaining('3'),
    });
    expect(getHybridAlgoReadinessForCurrentChat_ACU()).toMatchObject({
      status: 'failed',
      reason: 'chronicle_not_empty',
    });
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'hybrid_algo', recordStatus: 'recorded' });

    await expect(retryHybridAlgoEnableForCurrentChat_ACU()).resolves.toEqual({ status: 'ready' });
    expect(h.enableHybridAlgo).toHaveBeenCalledTimes(2);
    expect(getHybridAlgoReadinessForCurrentChat_ACU()).toEqual({ status: 'ready' });
  });

  it('hybrid_algo 刷新降级（tableLoaded=false）：pending(table_not_loaded)，不启用', async () => {
    seedFillModeForTest_ACU({ preferred: 'hybrid_algo' });
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: false });
    expect(result.hybridAlgoReadiness).toEqual({ status: 'pending', reason: 'table_not_loaded' });
    expect(getHybridAlgoReadinessForCurrentChat_ACU()).toEqual({ status: 'pending', reason: 'table_not_loaded' });
    expect(h.enableHybridAlgo).not.toHaveBeenCalled();
  });

  it('hybrid_algo 启用抛异常：failed(enable_exception)', async () => {
    seedFillModeForTest_ACU({ record: 'hybrid_algo' });
    h.enableHybridAlgo.mockRejectedValueOnce(new Error('模板提交异常'));
    const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
    expect(result.hybridAlgoReadiness).toEqual({
      status: 'failed',
      reason: 'enable_exception',
      error: '模板提交异常',
    });
  });

  describe('ensureChatFillModeReconciledBeforeFill_ACU', () => {
    it('空表且未记录模式时按全局偏好完成对账并启用 hybrid_algo', async () => {
      seedFillModeForTest_ACU({ preferred: 'hybrid_algo' });
      const result = await ensureChatFillModeReconciledBeforeFill_ACU('手动重填');
      expect(result?.record).toEqual({ recorded: true, mode: 'hybrid_algo' });
      expect(result?.hybridAlgoReadiness).toEqual({ status: 'ready' });
      expect(h.enableHybridAlgo).toHaveBeenCalledTimes(1);
    });

    it('已记录模式时不重复对账', async () => {
      seedFillModeForTest_ACU({ record: 'hybrid_algo', preferred: 'hybrid_algo' });
      const result = await ensureChatFillModeReconciledBeforeFill_ACU('手动填表');
      expect(result).toBeNull();
      expect(h.enableHybridAlgo).not.toHaveBeenCalled();
      expect(h.strictSave).not.toHaveBeenCalled();
    });

    it('已有旧表格数据行时不触发对账，避免误把旧存档当新聊天', async () => {
      seedFillModeForTest_ACU({ preferred: 'hybrid_algo' });
      h.tableData = legacyTable();
      const result = await ensureChatFillModeReconciledBeforeFill_ACU('手动追平');
      expect(result).toBeNull();
      expect(h.enableHybridAlgo).not.toHaveBeenCalled();
      expect(h.strictSave).not.toHaveBeenCalled();
    });

    it('全局设置延迟加载未落定或表数据未加载时不触发对账', async () => {
      seedFillModeForTest_ACU({ preferred: 'hybrid_algo' });
      setSettingsDeferredLoadPending_ACU(true);
      expect(await ensureChatFillModeReconciledBeforeFill_ACU('手动重填')).toBeNull();
      expect(h.enableHybridAlgo).not.toHaveBeenCalled();

      setSettingsDeferredLoadPending_ACU(false);
      h.tableData = null;
      expect(await ensureChatFillModeReconciledBeforeFill_ACU('手动重填')).toBeNull();
      expect(h.enableHybridAlgo).not.toHaveBeenCalled();
    });
  });
});
