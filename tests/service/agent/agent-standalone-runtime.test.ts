/**
 * agent-standalone-runtime.test — Agent 世界书独立运行引擎、物理恢复与跨角色卡失配检测单测
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isIndependentModuleEnabled: vi.fn<(id: string) => boolean>(() => true),
  getCurrentCharacterWorldbookBinding: vi.fn(async () => ({
    primary: 'CharBook',
    additional: [],
    orderedNames: ['CharBook'],
    apiSource: 'getCharWorldbookNames',
  })),
  getChatArray: vi.fn(() => []),
  createPlotWorldbookReadContext: vi.fn(() => ({
    runId: 'standalone-test-run',
    initialScope: { chatId: 'chat-1', characterId: 'char-1', reliable: true },
    bookEntriesPromises: new Map(),
    isActive: vi.fn(() => true),
    isAborted: vi.fn(() => false),
    dispose: vi.fn(),
  })),
  resolveAgentWorldbookFilterAvailability: vi.fn(),
  runAgentDecisionForPlot: vi.fn(),
  writeFinalGenerationGreenlights: vi.fn(),
  recoverAgentWorldbookAfterFailure: vi.fn(),
  restoreWorldbookGreenlights: vi.fn(),
  readAgentWorldbookStateFromWorldbooks: vi.fn(),
  resolveAgentWorldbookScopeBookNames: vi.fn(async () => ['CharBook']),
  getAgentWorldbookRuntimeRevision: vi.fn(() => 7),
  resetAgentWorldbookRuntime: vi.fn(),
  setAgentWorldbookNativeFallback: vi.fn(),
  setPendingFinalGenerationGreenlights: vi.fn(),
  logWarn: vi.fn(),
  settings: {
    plotSettings: {
      enabled: false,
    },
  } as Record<string, any>,
}));

vi.mock('../../../src/service/settings/independent-modules-service', () => ({
  isIndependentModuleEnabled_ACU: mocks.isIndependentModuleEnabled,
}));

vi.mock('../../../src/data/gateways/character-gateway', () => ({
  getCurrentCharacterWorldbookBinding_ACU: mocks.getCurrentCharacterWorldbookBinding,
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: mocks.getChatArray,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: mocks.settings,
  _set_pendingFinalGenerationGreenlights_ACU: mocks.setPendingFinalGenerationGreenlights,
}));

vi.mock('../../../src/service/runtime/plot-runtime/plot-worldbook-read-context', () => ({
  createPlotWorldbookReadContext_ACU: mocks.createPlotWorldbookReadContext,
}));

vi.mock('../../../src/service/agent/agent-worldbook-skill-meta', () => ({
  resolveAgentWorldbookFilterAvailability_ACU: mocks.resolveAgentWorldbookFilterAvailability,
}));

vi.mock('../../../src/service/agent/agent-decision-engine', () => ({
  runAgentDecisionForPlot_ACU: mocks.runAgentDecisionForPlot,
}));

vi.mock('../../../src/service/agent/agent-worldbook-takeover', () => ({
  writeFinalGenerationGreenlights_ACU: mocks.writeFinalGenerationGreenlights,
  recoverAgentWorldbookAfterFailure_ACU: mocks.recoverAgentWorldbookAfterFailure,
  restoreWorldbookGreenlights_ACU: mocks.restoreWorldbookGreenlights,
}));

vi.mock('../../../src/service/agent/agent-worldbook-config-meta', () => ({
  readAgentWorldbookStateFromWorldbooks_ACU: mocks.readAgentWorldbookStateFromWorldbooks,
  resolveAgentWorldbookScopeBookNames_ACU: mocks.resolveAgentWorldbookScopeBookNames,
}));

vi.mock('../../../src/service/agent/agent-worldbook-runtime-state', () => ({
  getAgentWorldbookRuntimeRevision_ACU: mocks.getAgentWorldbookRuntimeRevision,
  resetAgentWorldbookRuntime_ACU: mocks.resetAgentWorldbookRuntime,
  setAgentWorldbookNativeFallback_ACU: mocks.setAgentWorldbookNativeFallback,
}));

vi.mock('../../../src/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/utils')>();
  return {
    ...actual,
    logWarn_ACU: mocks.logWarn,
  };
});

import { classifyLorebookReadError_ACU } from '../../../src/shared/lorebook-read-error';
import { setAgentWorldbookSnapshotState_ACU } from '../../../src/service/agent/agent-worldbook-snapshot-state';
import {
  disableAgentModuleWithPhysicalRestore_ACU,
  inspectCurrentChatAgentTakeoverMismatch_ACU,
  isAgentWorldbookModuleEnabled_ACU,
  runStandaloneAgentWorldbookDecision_ACU,
  syncStandaloneAgentGreenlightsToLores_ACU,
} from '../../../src/service/agent/agent-standalone-runtime';

function makeAvailableControl() {
  return {
    enabled: true,
    mode: 'agent' as const,
    agentPlotExecutionMode: 'sequential' as const,
    worldbookScope: { source: 'character' as const, manualSelection: [] },
  };
}

describe('agent-standalone-runtime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setAgentWorldbookSnapshotState_ACU({
      active: false,
      selectionSignature: '',
      createdAt: 0,
      books: {},
    });
    mocks.settings.plotSettings = { enabled: false };
    mocks.isIndependentModuleEnabled.mockReturnValue(true);
    mocks.getCurrentCharacterWorldbookBinding.mockResolvedValue({
      primary: 'CharBook',
      additional: [],
      orderedNames: ['CharBook'],
      apiSource: 'getCharWorldbookNames',
    });
    mocks.getChatArray.mockReturnValue([]);
    mocks.getAgentWorldbookRuntimeRevision.mockReturnValue(7);
    mocks.createPlotWorldbookReadContext.mockImplementation(() => ({
      runId: 'standalone-test-run',
      initialScope: { chatId: 'chat-1', characterId: 'char-1', reliable: true },
      bookEntriesPromises: new Map(),
      isActive: vi.fn(() => true),
      isAborted: vi.fn(() => false),
      dispose: vi.fn(),
    }));
    mocks.resolveAgentWorldbookFilterAvailability.mockResolvedValue({
      available: true,
      configuredMode: 'agent',
      control: makeAvailableControl(),
      configSource: 'worldbook',
      skillCount: 2,
      bookNames: ['CharBook'],
      configBookName: 'CharBook',
      writableBookName: 'CharBook',
      reason: 'available',
      skillMetas: [],
    });
    mocks.writeFinalGenerationGreenlights.mockResolvedValue(true);
    mocks.recoverAgentWorldbookAfterFailure.mockResolvedValue(undefined);
    mocks.restoreWorldbookGreenlights.mockResolvedValue({
      updated: true,
      reason: 'native_worldbook_trigger_restored',
      bookNames: ['CharBook'],
      selectionSignature: 'sig-1',
      restored: 2,
      skipped: 0,
      failed: 0,
      updates: [],
    });
    mocks.readAgentWorldbookStateFromWorldbooks.mockResolvedValue({
      source: 'default',
      bookName: '',
      duplicateCount: 0,
      writableBookName: 'CharBook',
      control: { enabled: false, mode: 'disabled', worldbookScope: { source: 'character', manualSelection: [] } },
      snapshot: { active: false, selectionSignature: '', createdAt: 0, books: {} },
    });
    mocks.resolveAgentWorldbookScopeBookNames.mockResolvedValue(['CharBook']);
  });

  it('isAgentWorldbookModuleEnabled_ACU 委托 independentModules.enabled.agent，关闭或损坏态返回 false', () => {
    mocks.isIndependentModuleEnabled.mockReturnValueOnce(true);
    expect(isAgentWorldbookModuleEnabled_ACU()).toBe(true);
    expect(mocks.isIndependentModuleEnabled).toHaveBeenLastCalledWith('agent');

    mocks.isIndependentModuleEnabled.mockReturnValueOnce(false);
    expect(isAgentWorldbookModuleEnabled_ACU()).toBe(false);
    expect(mocks.isIndependentModuleEnabled).toHaveBeenLastCalledWith('agent');
  });

  it('runStandaloneAgentWorldbookDecision_ACU 模块关闭时跳过且不调用决策', async () => {
    mocks.isIndependentModuleEnabled.mockReturnValue(false);

    const res = await runStandaloneAgentWorldbookDecision_ACU({ userMessage: '你好' });

    expect(res).toEqual({
      status: 'skipped',
      greenlightCount: 0,
      greenlights: [],
      reason: 'module_disabled',
    });
    expect(mocks.resolveAgentWorldbookFilterAvailability).not.toHaveBeenCalled();
    expect(mocks.runAgentDecisionForPlot).not.toHaveBeenCalled();
    expect(mocks.writeFinalGenerationGreenlights).not.toHaveBeenCalled();
  });

  it('runStandaloneAgentWorldbookDecision_ACU 独立模式下传空任务列表调用决策并写入/缓存绿灯', async () => {
    const greenlights = [
      { bookName: 'CharBook', uid: 1, reason: '角色背景相关' },
      { bookName: 'CharBook', uid: 2, reason: '当前地点设定' },
    ];
    mocks.runAgentDecisionForPlot.mockResolvedValue({
      active: true,
      taskPlan: [],
      plotGreenlights: {},
      finalGenerationGreenlights: greenlights,
      effectiveTasks: [],
    });

    const controller = new AbortController();
    const res = await runStandaloneAgentWorldbookDecision_ACU({
      userMessage: '前往酒馆打听消息',
      signal: controller.signal,
    });

    expect(res).toEqual({
      status: 'applied',
      greenlightCount: 2,
      greenlights,
    });
    expect(mocks.createPlotWorldbookReadContext).toHaveBeenCalledWith(
      expect.objectContaining({ signal: controller.signal }),
    );
    expect(mocks.runAgentDecisionForPlot).toHaveBeenCalledWith(
      expect.objectContaining({
        userMessage: '前往酒馆打听消息',
        enabledTasks: [],
        requireTaskPlan: false,
        requireCompleteDecision: true,
        signal: controller.signal,
      }),
    );
    expect(mocks.writeFinalGenerationGreenlights).toHaveBeenCalledWith(
      greenlights,
      expect.objectContaining({ expectedRevision: 7 }),
    );
    expect(mocks.setAgentWorldbookNativeFallback).toHaveBeenCalledWith(false);
    expect(mocks.setPendingFinalGenerationGreenlights).toHaveBeenNthCalledWith(1, []);
    expect(mocks.setPendingFinalGenerationGreenlights).toHaveBeenLastCalledWith(greenlights);
    const readContext = mocks.createPlotWorldbookReadContext.mock.results[0].value;
    expect(readContext.dispose).toHaveBeenCalledTimes(1);
  });

  it('runStandaloneAgentWorldbookDecision_ACU 当可用性检查未通过时返回 skipped', async () => {
    mocks.resolveAgentWorldbookFilterAvailability.mockResolvedValue({
      available: false,
      reason: 'not_agent_mode',
      configuredMode: 'disabled',
      control: { enabled: false, mode: 'disabled', worldbookScope: { source: 'character', manualSelection: [] } },
      configSource: 'worldbook',
      skillCount: 0,
      bookNames: [],
      configBookName: 'CharBook',
      writableBookName: 'CharBook',
      skillMetas: [],
    });

    const res = await runStandaloneAgentWorldbookDecision_ACU({ userMessage: '测试' });

    expect(res).toEqual({
      status: 'skipped',
      greenlightCount: 0,
      greenlights: [],
      reason: 'not_agent_mode',
    });
    expect(mocks.runAgentDecisionForPlot).not.toHaveBeenCalled();
  });

  it('runStandaloneAgentWorldbookDecision_ACU 决策抛错或超时时 fail-safe 恢复且不向外抛异常', async () => {
    const reportWarning = vi.fn();
    mocks.runAgentDecisionForPlot.mockRejectedValue(new Error('decision timeout'));

    const res = await runStandaloneAgentWorldbookDecision_ACU({
      userMessage: '继续探索',
      reportWarning,
    });

    expect(res.status).toBe('fallback');
    expect(res.greenlightCount).toBe(0);
    expect(res.greenlights).toEqual([]);
    expect(res.error).toContain('decision timeout');
    expect(mocks.recoverAgentWorldbookAfterFailure).toHaveBeenCalledTimes(1);
    expect(mocks.recoverAgentWorldbookAfterFailure).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        phase: 'standalone_agent_decision',
        expectedRevision: 7,
        reportWarning,
      }),
    );
    expect(mocks.writeFinalGenerationGreenlights).not.toHaveBeenCalled();
    expect(mocks.setPendingFinalGenerationGreenlights).toHaveBeenLastCalledWith([]);
  });

  it('runStandaloneAgentWorldbookDecision_ACU 决策返回 active: false 时 fail-safe 恢复并返回 fallback', async () => {
    const reportWarning = vi.fn();
    mocks.runAgentDecisionForPlot.mockResolvedValue({
      active: false,
      fallbackReason: 'invalid_agent_json',
      taskPlan: [],
      plotGreenlights: {},
      finalGenerationGreenlights: [],
      effectiveTasks: [],
    });

    const res = await runStandaloneAgentWorldbookDecision_ACU({
      userMessage: '查看任务',
      reportWarning,
    });

    expect(res.status).toBe('fallback');
    expect(res.reason).toBe('invalid_agent_json');
    expect(res.error).toBeTruthy();
    expect(res.greenlightCount).toBe(0);
    expect(res.greenlights).toEqual([]);
    expect(mocks.recoverAgentWorldbookAfterFailure).toHaveBeenCalledTimes(1);
    expect(mocks.writeFinalGenerationGreenlights).not.toHaveBeenCalled();
    expect(mocks.setPendingFinalGenerationGreenlights).toHaveBeenLastCalledWith([]);
  });

  it('runStandaloneAgentWorldbookDecision_ACU 恢复函数自身抛错时仍吞掉异常返回 fallback', async () => {
    mocks.runAgentDecisionForPlot.mockRejectedValue(new Error('network error'));
    mocks.recoverAgentWorldbookAfterFailure.mockRejectedValue(new Error('recovery crashed'));

    const res = await runStandaloneAgentWorldbookDecision_ACU({ userMessage: '触发双故障' });

    expect(res.status).toBe('fallback');
    expect(res.error).toContain('network error');
  });

  it('syncStandaloneAgentGreenlightsToLores_ACU 仅更新匹配且非数据库生成的条目，不触碰 TavernDB-ACU-* 蓝灯', () => {
    const lores: Array<Record<string, any>> = [
      { bookName: 'CharBook', uid: 1, comment: '酒馆设定', enabled: false, type: 'keyword' },
      { world: 'CharBook', uid: '2', comment: '角色背景', disable: true, constant: false },
      {
        bookName: 'CharBook',
        uid: 3,
        comment: 'TavernDB-ACU-纪要索引',
        enabled: false,
        type: 'constant',
      },
      {
        world: 'CharBook',
        uid: 4,
        comment: 'TavernDB-ACU-Chronicle-001',
        disable: true,
        constant: false,
      },
      {
        bookName: 'OtherBook',
        uid: 1,
        comment: '其他书同 uid',
        enabled: false,
        type: 'keyword',
      },
      {
        bookName: 'CharBook',
        uid: 5,
        comment: '未选中条目',
        enabled: false,
        type: 'keyword',
      },
    ];

    const updated = syncStandaloneAgentGreenlightsToLores_ACU(lores, [
      { bookName: 'CharBook', uid: 1 },
      { bookName: 'CharBook', uid: 2 },
      { bookName: 'CharBook', uid: 3 },
      { bookName: 'CharBook', uid: 4 },
    ]);

    expect(updated).toBe(2);
    expect(lores[0]).toMatchObject({ enabled: true, type: 'constant' });
    expect(lores[1]).toMatchObject({ disable: false, constant: true });
    // 数据库生成条目绝不被触碰
    expect(lores[2]).toMatchObject({ enabled: false, type: 'constant' });
    expect(lores[3]).toMatchObject({ disable: true, constant: false });
    // 不匹配 bookName 或未在绿灯列表中的条目保持不变
    expect(lores[4]).toMatchObject({ enabled: false, type: 'keyword' });
    expect(lores[5]).toMatchObject({ enabled: false, type: 'keyword' });
  });

  it('syncStandaloneAgentGreenlightsToLores_ACU 会关闭未入选的 Agent 受管残留蓝灯，绝不误改数据库条目或非受管常驻蓝灯', () => {
    const takeoverComment = '旧轮命中条目\n<!-- ACU_AGENT_WORLDBOOK_TAKEOVER_META_START\n{"version":1,"kind":"agent_worldbook_takeover","previousType":"keyword"}\nACU_AGENT_WORLDBOOK_TAKEOVER_META_END -->';
    setAgentWorldbookSnapshotState_ACU({
      active: true,
      selectionSignature: 'sig-active',
      createdAt: 100,
      books: {
        CharBook: [
          { uid: 1, takeoverStatus: 'applied', previousEnabled: true, previousKeys: ['旧词'], previousType: 'selective' },
          { uid: 2, takeoverStatus: 'applied', previousEnabled: true, previousKeys: ['新词'], previousType: 'selective' },
        ],
      },
    });

    const lores: Array<Record<string, any>> = [
      // 快照内受管、上轮残留蓝灯但本轮未入选 -> 应恢复 constant=false, disable=true
      { world: 'CharBook', uid: 1, comment: '上轮入选条目', disable: false, constant: true },
      // 快照内受管、本轮新入选 -> 应点亮 constant=true, disable=false
      { world: 'CharBook', uid: 2, comment: '本轮入选条目', disable: true, constant: false },
      // 仅带 takeover meta 注释的受管条目（规范化形态）、上轮残留 -> 应恢复 enabled=false, type='keyword'
      { bookName: 'CharBook', uid: 3, comment: takeoverComment, enabled: true, type: 'constant' },
      // 数据库生成常驻蓝灯 -> 绝不误改
      { world: 'CharBook', uid: 4, comment: 'TavernDB-ACU-Chronicle-001', disable: false, constant: true },
      // 非 Agent 受管的用户原生常驻蓝灯 -> 绝不误改
      { world: 'CharBook', uid: 5, comment: '世界观常驻设定', disable: false, constant: true },
    ];

    const updated = syncStandaloneAgentGreenlightsToLores_ACU(lores, [{ bookName: 'CharBook', uid: 2 }]);

    expect(updated).toBe(3);
    expect(lores[0]).toMatchObject({ disable: true, constant: false });
    expect(lores[1]).toMatchObject({ disable: false, constant: true });
    expect(lores[2]).toMatchObject({ enabled: false, type: 'keyword' });
    expect(lores[3]).toMatchObject({ disable: false, constant: true });
    expect(lores[4]).toMatchObject({ disable: false, constant: true });

    // 本轮绿灯为空数组时，同样必须关闭此前点亮的 Agent 受管条目（uid 2），仍保护数据库与常驻蓝灯
    const clearedCount = syncStandaloneAgentGreenlightsToLores_ACU(lores, []);
    expect(clearedCount).toBe(1);
    expect(lores[1]).toMatchObject({ disable: true, constant: false });
    expect(lores[3]).toMatchObject({ disable: false, constant: true });
    expect(lores[4]).toMatchObject({ disable: false, constant: true });
  });

  it('runStandaloneAgentWorldbookDecision_ACU 决策期间 AbortController.abort() 时以非 aborted 分类执行恢复', async () => {
    const controller = new AbortController();
    const reportWarning = vi.fn();
    mocks.recoverAgentWorldbookAfterFailure.mockImplementationOnce(async (_, options) => {
      expect(() => options.assertCurrent()).not.toThrow();
    });
    mocks.runAgentDecisionForPlot.mockImplementation(async () => {
      controller.abort();
      return {
        active: true,
        taskPlan: [],
        plotGreenlights: {},
        finalGenerationGreenlights: [{ bookName: 'CharBook', uid: 1 }],
        effectiveTasks: [],
      };
    });

    const res = await runStandaloneAgentWorldbookDecision_ACU({
      userMessage: '超时测试',
      signal: controller.signal,
      reportWarning,
    });

    expect(res.status).toBe('fallback');
    expect(res.reason).toBe('aborted');
    expect(mocks.writeFinalGenerationGreenlights).not.toHaveBeenCalled();
    expect(mocks.recoverAgentWorldbookAfterFailure).toHaveBeenCalledTimes(1);
    const [recoveryErr, recoveryOptions] = mocks.recoverAgentWorldbookAfterFailure.mock.calls[0];
    expect(classifyLorebookReadError_ACU(recoveryErr)).not.toBe('aborted');
    expect((recoveryErr as any).category).toBe('standalone_timeout_or_abort');
    expect(recoveryOptions.reportWarning).toBe(reportWarning);
    // 仅在恢复持锁期间有效，释放本轮读取上下文后不得继续写入。
    expect(() => recoveryOptions.assertCurrent()).toThrow('StandaloneAgentAttemptSuperseded');
    expect(mocks.setPendingFinalGenerationGreenlights).toHaveBeenLastCalledWith([]);
  });

  it('runStandaloneAgentWorldbookDecision_ACU 决策抛出 AbortError / TaskAbortedByUser 时转为非 aborted 错误执行恢复', async () => {
    const abortErr = Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
    mocks.runAgentDecisionForPlot.mockRejectedValueOnce(abortErr);

    const res1 = await runStandaloneAgentWorldbookDecision_ACU({ userMessage: 'AbortError 测试' });
    expect(res1.status).toBe('fallback');
    expect(res1.reason).toBe('aborted');
    const [recoveryErr1] = mocks.recoverAgentWorldbookAfterFailure.mock.calls[0];
    expect(classifyLorebookReadError_ACU(recoveryErr1)).not.toBe('aborted');
    expect((recoveryErr1 as any).category).toBe('standalone_timeout_or_abort');

    mocks.recoverAgentWorldbookAfterFailure.mockClear();
    mocks.runAgentDecisionForPlot.mockRejectedValueOnce(new Error('TaskAbortedByUser'));

    const res2 = await runStandaloneAgentWorldbookDecision_ACU({ userMessage: 'TaskAbortedByUser 测试' });
    expect(res2.status).toBe('fallback');
    expect(res2.reason).toBe('aborted');
    const [recoveryErr2] = mocks.recoverAgentWorldbookAfterFailure.mock.calls[0];
    expect(classifyLorebookReadError_ACU(recoveryErr2)).not.toBe('aborted');
    expect((recoveryErr2 as any).category).toBe('standalone_timeout_or_abort');
  });

  it('runStandaloneAgentWorldbookDecision_ACU 遇到 scope_changed 时保留 scope_changed 不跨作用域恢复', async () => {
    const scopeErr = Object.assign(new Error('scope changed'), {
      name: 'WorldbookReadError_ACU',
      category: 'scope_changed',
    });
    mocks.runAgentDecisionForPlot.mockRejectedValueOnce(scopeErr);

    const res = await runStandaloneAgentWorldbookDecision_ACU({ userMessage: '切聊测试' });
    expect(res.status).toBe('fallback');
    expect(res.reason).toBe('scope_changed');
    const [recoveryErr] = mocks.recoverAgentWorldbookAfterFailure.mock.calls[0];
    expect(recoveryErr).toBe(scopeErr);
    expect(classifyLorebookReadError_ACU(recoveryErr)).toBe('scope_changed');
  });

  it('disableAgentModuleWithPhysicalRestore_ACU 单次调用 full+preserveDisabledControl 原地收敛，之后无失配误报且失败不重置运行态', async () => {
    let persistedState: Record<string, any> = {
      source: 'worldbook',
      bookName: 'CharBook',
      duplicateCount: 0,
      writableBookName: 'CharBook',
      control: {
        enabled: true,
        mode: 'agent' as const,
        agentPlotExecutionMode: 'sequential' as const,
        agentApiPreset: 'AgentPreset-1',
        worldbookScope: { source: 'manual' as const, manualSelection: ['CharBook'] },
      },
      snapshot: {
        active: true,
        selectionSignature: 'sig-1',
        createdAt: 100,
        books: {
          CharBook: [{ uid: 1, previousEnabled: true, previousKeys: ['k'], previousType: 'keyword' }],
        },
      },
    };

    mocks.readAgentWorldbookStateFromWorldbooks.mockImplementation(async () => persistedState);
    // 模拟锁内 restoreWorldbookGreenlights_ACU({ cleanupMode: 'full', preserveDisabledControl: true }) 原地收敛
    mocks.restoreWorldbookGreenlights.mockImplementationOnce(async () => {
      persistedState = {
        ...persistedState,
        control: { ...persistedState.control, enabled: false, mode: 'disabled' },
        snapshot: { active: false, selectionSignature: 'sig-1', createdAt: 0, books: {} },
      };
      return {
        updated: true,
        reason: 'native_worldbook_trigger_restored',
        bookNames: ['CharBook'],
        selectionSignature: 'sig-1',
        restored: 2,
        skipped: 0,
        failed: 0,
        updates: [],
      };
    });

    const okRes = await disableAgentModuleWithPhysicalRestore_ACU();
    expect(mocks.restoreWorldbookGreenlights).toHaveBeenCalledTimes(1);
    expect(mocks.restoreWorldbookGreenlights).toHaveBeenCalledWith({
      cleanupMode: 'full',
      preserveDisabledControl: true,
    });
    expect(mocks.resetAgentWorldbookRuntime).toHaveBeenCalledTimes(1);
    expect(mocks.setPendingFinalGenerationGreenlights).toHaveBeenCalledWith([]);
    expect(okRes).toEqual({ ok: true, restored: 2 });

    // 端到端衔接断言：模块关闭后再次检测失配必须为 false
    mocks.isIndependentModuleEnabled.mockReturnValue(false);
    expect(await inspectCurrentChatAgentTakeoverMismatch_ACU()).toEqual({
      mismatch: false,
      bookNames: [],
    });

    // 物理恢复失败 -> 返回失败且不调用 resetAgentWorldbookRuntime_ACU
    mocks.resetAgentWorldbookRuntime.mockClear();
    mocks.restoreWorldbookGreenlights.mockResolvedValueOnce({
      updated: true,
      reason: 'native_worldbook_trigger_restore_failed',
      bookNames: ['CharBook'],
      selectionSignature: 'sig-1',
      restored: 1,
      skipped: 0,
      failed: 1,
      updates: [],
    });
    const failRes = await disableAgentModuleWithPhysicalRestore_ACU();
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) {
      expect(failRes.error).toContain('1');
    }
    expect(mocks.resetAgentWorldbookRuntime).not.toHaveBeenCalled();

    // 快照/配置原地收敛写入失败 -> 返回失败且不调用 resetAgentWorldbookRuntime_ACU
    mocks.restoreWorldbookGreenlights.mockResolvedValueOnce({
      updated: true,
      reason: 'snapshot_state_write_failed',
      bookNames: ['CharBook'],
      selectionSignature: 'sig-1',
      restored: 0,
      skipped: 0,
      failed: 0,
      updates: [],
    });
    const writeFailRes = await disableAgentModuleWithPhysicalRestore_ACU();
    expect(writeFailRes.ok).toBe(false);
    if (!writeFailRes.ok) {
      expect(writeFailRes.error).toContain('snapshot_state_write_failed');
    }
    expect(mocks.resetAgentWorldbookRuntime).not.toHaveBeenCalled();

    // 存在跳过条目（result.skipped > 0） -> 不得假报成功，不重置运行态
    mocks.restoreWorldbookGreenlights.mockResolvedValueOnce({
      updated: true,
      reason: 'native_worldbook_trigger_restore_skipped',
      bookNames: ['CharBook'],
      selectionSignature: 'sig-1',
      restored: 1,
      skipped: 2,
      failed: 0,
      updates: [],
    });
    const skippedRes = await disableAgentModuleWithPhysicalRestore_ACU();
    expect(skippedRes.ok).toBe(false);
    if (!skippedRes.ok) {
      expect(skippedRes.error).toContain('2');
      expect(skippedRes.error).toContain('跳过');
    }
    expect(mocks.resetAgentWorldbookRuntime).not.toHaveBeenCalled();

    // selectionSignature 不匹配导致恢复后仍残留 active 快照 -> 不得假报成功，不重置运行态
    mocks.restoreWorldbookGreenlights.mockResolvedValueOnce({
      updated: false,
      reason: 'no_active_snapshot',
      bookNames: ['OtherBook'],
      selectionSignature: 'sig-other',
      restored: 0,
      skipped: 0,
      failed: 0,
      updates: [],
    });
    mocks.readAgentWorldbookStateFromWorldbooks.mockResolvedValueOnce({
      source: 'worldbook',
      bookName: 'CharBook',
      duplicateCount: 0,
      writableBookName: 'CharBook',
      control: { enabled: false, mode: 'disabled', worldbookScope: { source: 'character', manualSelection: [] } },
      snapshot: {
        active: true,
        selectionSignature: 'sig-old-mismatch',
        createdAt: 100,
        books: {
          CharBook: [{ uid: 1, previousEnabled: true, previousKeys: ['k'], previousType: 'keyword' }],
        },
      },
    });
    const activeMismatchRes = await disableAgentModuleWithPhysicalRestore_ACU();
    expect(activeMismatchRes.ok).toBe(false);
    if (!activeMismatchRes.ok) {
      expect(activeMismatchRes.error).toContain('快照');
    }
    expect(mocks.resetAgentWorldbookRuntime).not.toHaveBeenCalled();

    mocks.restoreWorldbookGreenlights.mockRejectedValueOnce(new Error('host write denied'));
    const throwRes = await disableAgentModuleWithPhysicalRestore_ACU();
    expect(throwRes).toEqual({ ok: false, error: 'host write denied' });
    expect(mocks.resetAgentWorldbookRuntime).not.toHaveBeenCalled();
  });

  it('inspectCurrentChatAgentTakeoverMismatch_ACU 正确检测模块关闭时的 mode=agent 与 active_snapshot 失配', async () => {
    // 模块开启时无失配
    mocks.isIndependentModuleEnabled.mockReturnValue(true);
    expect(await inspectCurrentChatAgentTakeoverMismatch_ACU()).toEqual({
      mismatch: false,
      bookNames: [],
    });
    expect(mocks.readAgentWorldbookStateFromWorldbooks).not.toHaveBeenCalled();

    // 模块关闭且存在未恢复快照 -> active_snapshot
    mocks.isIndependentModuleEnabled.mockReturnValue(false);
    mocks.readAgentWorldbookStateFromWorldbooks.mockResolvedValueOnce({
      source: 'worldbook',
      bookName: 'CharBook',
      duplicateCount: 0,
      writableBookName: 'CharBook',
      control: { enabled: true, mode: 'agent', worldbookScope: { source: 'character', manualSelection: [] } },
      snapshot: {
        active: true,
        selectionSignature: 'sig-1',
        createdAt: 100,
        books: {
          CharBook: [{ uid: 1, previousEnabled: true, previousKeys: ['k'], previousType: 'keyword' }],
          ExtraBook: [{ uid: 2, previousEnabled: true, previousKeys: ['m'], previousType: 'keyword' }],
        },
      },
    });
    expect(await inspectCurrentChatAgentTakeoverMismatch_ACU()).toEqual({
      mismatch: true,
      bookNames: ['CharBook', 'ExtraBook'],
      reason: 'active_snapshot',
    });

    // 模块关闭、无快照但卡级世界书配置 mode === 'agent' -> config_agent_mode
    mocks.resolveAgentWorldbookScopeBookNames.mockResolvedValueOnce(['CharBook', 'ManualBook']);
    mocks.readAgentWorldbookStateFromWorldbooks.mockResolvedValueOnce({
      source: 'worldbook',
      bookName: 'CharBook',
      duplicateCount: 0,
      writableBookName: 'CharBook',
      control: { enabled: true, mode: 'agent', worldbookScope: { source: 'manual', manualSelection: ['CharBook', 'ManualBook'] } },
      snapshot: { active: false, selectionSignature: '', createdAt: 0, books: {} },
    });
    expect(await inspectCurrentChatAgentTakeoverMismatch_ACU()).toEqual({
      mismatch: true,
      bookNames: ['CharBook', 'ManualBook'],
      reason: 'config_agent_mode',
    });

    // 模块关闭、无快照且配置非 agent -> 无失配
    mocks.readAgentWorldbookStateFromWorldbooks.mockResolvedValueOnce({
      source: 'worldbook',
      bookName: 'CharBook',
      duplicateCount: 0,
      writableBookName: 'CharBook',
      control: { enabled: false, mode: 'disabled', worldbookScope: { source: 'character', manualSelection: [] } },
      snapshot: { active: false, selectionSignature: '', createdAt: 0, books: {} },
    });
    expect(await inspectCurrentChatAgentTakeoverMismatch_ACU()).toEqual({
      mismatch: false,
      bookNames: [],
    });

    // M10：读取失败返回 错误原因，不得伪装成正常无失配
    mocks.readAgentWorldbookStateFromWorldbooks.mockRejectedValueOnce(new Error('lorebook unavailable'));
    expect(await inspectCurrentChatAgentTakeoverMismatch_ACU()).toMatchObject({
      mismatch: false,
      bookNames: [],
      error: 'lorebook unavailable',
    });
  });

  it('M3：旧轮 abort 后延迟结束，绝不清空新轮已应用的 pending 绿灯或覆盖世界书状态', async () => {
    mocks.isIndependentModuleEnabled.mockReturnValue(true);
    let resolveAttempt1!: (val: any) => void;
    const attempt1Decision = new Promise((resolve) => { resolveAttempt1 = resolve; });

    mocks.runAgentDecisionForPlot
      .mockImplementationOnce(() => attempt1Decision)
      .mockResolvedValueOnce({
        active: true,
        finalGenerationGreenlights: [{ bookName: 'CharBook', uid: 202 }],
      });

    const controller1 = new AbortController();
    const run1 = runStandaloneAgentWorldbookDecision_ACU({
      userMessage: '第一轮',
      signal: controller1.signal,
    });
    await Promise.resolve();
    await Promise.resolve();

    // 第一轮被中止，紧接着第二轮启动并成功写入绿灯
    controller1.abort();
    const res2 = await runStandaloneAgentWorldbookDecision_ACU({
      userMessage: '第二轮',
    });
    expect(res2.status).toBe('applied');
    expect(res2.greenlightCount).toBe(1);

    mocks.setPendingFinalGenerationGreenlights.mockClear();
    mocks.recoverAgentWorldbookAfterFailure.mockClear();

    // 第一轮在第二轮完成后才 resolve 并检测到 abort：不得清空新轮 pending 或触发恢复
    resolveAttempt1({
      active: true,
      finalGenerationGreenlights: [{ bookName: 'CharBook', uid: 101 }],
    });
    const res1 = await run1;
    expect(res1.status).toBe('fallback');
    expect(res1.reason).toBe('superseded');
    expect(mocks.setPendingFinalGenerationGreenlights).not.toHaveBeenCalled();
    expect(mocks.recoverAgentWorldbookAfterFailure).not.toHaveBeenCalled();
  });

  it('M3：旧轮等待 availability 期间被新轮取代，恢复后不得清空新轮已应用的 pending 绿灯', async () => {
    mocks.isIndependentModuleEnabled.mockReturnValue(true);
    let resolveAttempt1Availability!: (value: any) => void;
    const attempt1Availability = new Promise((resolve) => { resolveAttempt1Availability = resolve; });
    const availability = {
      available: true,
      configuredMode: 'agent',
      control: makeAvailableControl(),
      configSource: 'worldbook',
      skillCount: 2,
      bookNames: ['CharBook'],
      configBookName: 'CharBook',
      writableBookName: 'CharBook',
      reason: 'available',
      skillMetas: [],
    };
    mocks.resolveAgentWorldbookFilterAvailability
      .mockImplementationOnce(() => attempt1Availability)
      .mockResolvedValue(availability);
    mocks.runAgentDecisionForPlot.mockResolvedValue({
      active: true,
      taskPlan: [],
      plotGreenlights: {},
      finalGenerationGreenlights: [{ bookName: 'CharBook', uid: 202 }],
      effectiveTasks: [],
    });

    // 旧轮启动后停在 availability await（signal 不 abort）
    const run1 = runStandaloneAgentWorldbookDecision_ACU({ userMessage: '第一轮' });
    await Promise.resolve();
    await Promise.resolve();

    // 新轮完整跑完并应用自己的 pending 绿灯
    const res2 = await runStandaloneAgentWorldbookDecision_ACU({ userMessage: '第二轮' });
    expect(res2.status).toBe('applied');
    expect(res2.greenlights).toEqual([{ bookName: 'CharBook', uid: 202 }]);
    expect(mocks.setPendingFinalGenerationGreenlights).toHaveBeenLastCalledWith([{ bookName: 'CharBook', uid: 202 }]);

    mocks.setPendingFinalGenerationGreenlights.mockClear();
    mocks.recoverAgentWorldbookAfterFailure.mockClear();
    mocks.runAgentDecisionForPlot.mockClear();

    // 旧轮恢复后立即识别已被取代：返回 superseded，不清 pending、不触发恢复、不再决策
    resolveAttempt1Availability(availability);
    const res1 = await run1;

    expect(res1).toEqual({
      status: 'fallback',
      greenlightCount: 0,
      greenlights: [],
      reason: 'superseded',
      error: '旧轮 Agent 决策已被新轮取代。',
    });
    expect(mocks.setPendingFinalGenerationGreenlights).not.toHaveBeenCalled();
    expect(mocks.recoverAgentWorldbookAfterFailure).not.toHaveBeenCalled();
    expect(mocks.runAgentDecisionForPlot).not.toHaveBeenCalled();
  });
});
