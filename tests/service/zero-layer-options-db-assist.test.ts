// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chat: [] as Record<string, unknown>[],
  chatId: 'chat-zl-opt-1',
  characterKey: 'char-zl-opt-1',
  preparePlot: vi.fn(),
  resolveFillMode: vi.fn(),
  buildHybridRecall: vi.fn(),
  invokeHostGeneration: vi.fn(),
  forwardHostRequest: vi.fn(),
  claimHandler: null as null | ((req: { bodyText: string | null }) => any),
  ensurePlotAgentHydrated: vi.fn(),
  getAgentWorldbookEntries: vi.fn(),
  agentWorldbookEnabled: true,
  worldbookTakeoverActive: true,
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => mocks.chat,
  readChatFromHostStrict_ACU: async () => structuredClone(mocks.chat),
  saveChatToHostStrict_ACU: async () => undefined,
  HostChatSaveNotStartedError_ACU: class extends Error {},
}));

vi.mock('../../src/data/gateways/host-state-gateway', () => ({
  getCurrentCharacterCardKey_ACU: () => mocks.characterKey,
}));

vi.mock('../../src/data/storage/chat-history', () => ({
  getActiveChatStorageIdentity_ACU: () => mocks.chatId,
  getChatScopedConfigField_ACU: () => null,
}));

vi.mock('../../src/service/table/table-write-transaction', () => ({
  runChatWriteExclusiveWithTableWrites_ACU: async <T>(work: () => Promise<T>) => work(),
}));

vi.mock('../../src/service/zero-layer/table-state', () => ({
  captureZeroLayerTableInput_ACU: () => ({
    chatKey: mocks.chatId,
    isolationKey: '',
    storageMode: 'native' as const,
    tableData: { mate: { type: 'chatSheets', version: 1 } },
    templateData: { mate: { type: 'chatSheets', version: 1 } },
    completedAiFloorBySheetKey: {},
    autoUpdateEnabled: true,
  }),
}));

vi.mock('../../src/service/zero-layer/plot-preparation', () => ({
  prepareZeroLayerPlot_ACU: (...args: unknown[]) => mocks.preparePlot(...args),
}));

vi.mock('../../src/service/fill-mode/fill-mode-chat-record', () => ({
  resolveCurrentChatFillMode_ACU: (...args: unknown[]) => mocks.resolveFillMode(...args),
}));

vi.mock('../../src/service/fill-mode/fill-mode-resolver', () => ({
  resolveFillPlan_ACU: () => ({
    hybridAlgoRecall: {
      resultCount: 5,
      recentFixedCount: 1,
      minRelevance: 0.18,
      mmrPenalty: 0.78,
      recencyHalfLifeRows: 25,
    },
  }),
}));

vi.mock('../../src/service/hybrid-algo-recall/runtime', () => ({
  buildZeroLayerHybridAlgoRecallInjection_ACU: (...args: unknown[]) => mocks.buildHybridRecall(...args),
}));

vi.mock('../../src/data/gateways/zero-layer-generation-gateway', () => ({
  requireZeroLayerHostGeneration_ACU: () => undefined,
  invokeZeroLayerHostGeneration_ACU: (...args: unknown[]) => mocks.invokeHostGeneration(...args),
}));

vi.mock('../../src/service/zero-layer/host-request-forwarder', () => ({
  installZeroLayerRequestForwarder_ACU: (hooks: { claim: (req: { bodyText: string | null }) => any }) => {
    mocks.claimHandler = hooks.claim;
    return () => {
      if (mocks.claimHandler === hooks.claim) mocks.claimHandler = null;
    };
  },
  forwardZeroLayerHostRequest_ACU: (...args: unknown[]) => mocks.forwardHostRequest(...args),
}));

vi.mock('../../src/service/zero-layer/feature-policy', () => ({
  isZeroLayerFeatureEnabled_ACU: () => true,
  assertZeroLayerFeatureEnabled_ACU: () => undefined,
}));

vi.mock('../../src/service/ai/api-call', () => ({
  getApiConfigByPreset_ACU: (name: string) => ({
    presetName: name,
    apiMode: 'custom',
    apiConfig: { url: 'https://example.test/v1', model: 'test-model', apiKey: 'k' },
  }),
  requireResolvedApiPreset_ACU: () => undefined,
  assertResolvedPresetDirectTransport_ACU: () => undefined,
  callAIWithResolvedPreset_ACU: (...args: unknown[]) => mocks.callAIWithResolvedPreset(...args),
}));

vi.mock('../../src/service/simulation/simulation-runtime', () => ({
  getWorldSimulationRuntime_ACU: () => ({
    handleLogicalCompletion: async (envelope: any, turnId: string, attemptId: string) => {
      const store = new ZeroLayerStore_ACU();
      await store.commit({
        type: 'record-effect',
        turnId,
        attemptId,
        receipt: {
          effectId: `${turnId}:${attemptId}:simulation`,
          kind: 'simulation',
          status: 'skipped-by-config',
          fingerprint: `sim-${turnId}`,
        },
        userData: {},
        assistantData: {},
      }, envelope.revision);
    },
    stop: async () => undefined,
  }),
}));

vi.mock('../../src/shared/takeover-control', () => ({
  isTakeoverEnabled_ACU: () => true,
}));

vi.mock('../../src/service/runtime/state-manager', () => ({
  currentJsonTableData_ACU: { mate: { type: 'chatSheets', version: 1 } },
  pendingFinalGenerationGreenlights_ACU: [],
  getCurrentIsolationKey_ACU: () => '',
  settings_ACU: {
    apiPresets: [],
    promptTemplateSettings: { enabled: true },
    plotSettings: { enabled: true },
  },
}));

vi.mock('../../src/service/agent/agent-worldbook-runtime-state', () => ({
  isAgentWorldbookRuntimeEnabled_ACU: () => mocks.agentWorldbookEnabled,
  isAgentWorldbookNativeFallback_ACU: () => false,
}));

vi.mock('../../src/service/agent/agent-worldbook-takeover', () => ({
  ensurePlotAgentWorldbookSnapshotHydrated_ACU: (...args: unknown[]) => mocks.ensurePlotAgentHydrated(...args),
  isWorldbookTakeoverActive_ACU: () => mocks.worldbookTakeoverActive,
}));

vi.mock('../../src/service/runtime/plot-runtime', () => ({
  getPlotFromHistory_ACU: () => '',
  getWorldbookContentForPlot_ACU: async () => '',
  getAgentControlledWorldbookEntriesForFinalPrompt_ACU: (...args: unknown[]) => mocks.getAgentWorldbookEntries(...args),
}));

vi.mock('../../src/presentation/components/zero-layer-stable-view', () => ({
  ZeroLayerStableView_ACU: class {
    isMounted = false;
    mount = vi.fn(async () => { this.isMounted = true; });
    resync = vi.fn(async () => undefined);
    dispose = vi.fn(() => { this.isMounted = false; });
    setBusy = vi.fn();
    isSourceCurrent = vi.fn(() => true);
    bindGameFrame = vi.fn();
  },
}));

vi.mock('../../src/presentation/theme/toast', () => ({
  showToastr_ACU: vi.fn(),
}));

vi.mock('../../src/service/zero-layer/notifications', () => ({
  subscribeZeroLayerChanges_ACU: () => () => undefined,
  notifyZeroLayerChanges_ACU: vi.fn(),
}));

vi.mock('../../src/service/zero-layer/ordinary-context', () => ({
  bindOrdinaryZeroLayerContext_ACU: vi.fn(),
  installOrdinaryZeroLayerRequestGate_ACU: () => () => undefined,
  invalidateOrdinaryZeroLayerRequests_ACU: vi.fn(),
}));

vi.mock('../../src/service/zero-layer/ordinary-state', () => ({
  readOrdinaryZeroLayerState_ACU: () => null,
}));

vi.mock('../../src/service/zero-layer/host-generation', () => {
  const eventSource = {
    on: vi.fn(),
    removeListener: vi.fn(),
    emit: vi.fn(),
  };
  const hostContext = {
    eventSource,
    eventTypes: {
      CHAT_COMPLETION_PROMPT_READY: 'CHAT_COMPLETION_PROMPT_READY',
      CHAT_COMPLETION_SETTINGS_READY: 'CHAT_COMPLETION_SETTINGS_READY',
      CHAT_CHANGED: 'CHAT_CHANGED',
      GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS',
    },
  };
  return {
    isZeroLayerHostInvocation_ACU: () => false,
    getZeroLayerHostContext_ACU: () => hostContext,
    requireZeroLayerHostGeneration_ACU: () => hostContext,
  };
});

vi.mock('../../src/shared/chat-runtime-reload-signal', () => ({
  subscribeChatRuntimeReloaded_ACU: () => () => undefined,
}));

vi.mock('../../src/shared/runtime-env', () => ({
  getHostWindow: () => ({
    document: null,
    fetch: vi.fn(),
  }),
}));

import {
  ZERO_LAYER_CARRIER_FIELD_ACU,
  ZERO_LAYER_SCHEMA_VERSION_ACU,
  type ZeroLayerEnvelope_ACU,
  type ZeroLayerPlotCandidate_ACU,
  type ZeroLayerTurnPrompt_ACU,
} from '../../src/service/zero-layer/model';
import { physicalHistoryFingerprint_ACU, physicalHistorySnapshot_ACU } from '../../src/service/zero-layer/carrier-context';
import { emptyZeroLayerContinuation_ACU } from '../../src/service/zero-layer/continuation-store';
import { emptyZeroLayerSimulation_ACU } from '../../src/service/zero-layer/simulation-store';
import { ZERO_LAYER_REQUEST_ID_ACU, ZeroLayerSession_ACU } from '../../src/service/zero-layer/session';
import { ZeroLayerStore_ACU } from '../../src/service/zero-layer/store';
import { getZeroLayerRuntime_ACU, ZeroLayerRuntime_ACU } from '../../src/service/zero-layer/runtime';
import { getZeroLayerPromptContext_ACU } from '../../src/service/zero-layer/request-context';
import { validateZeroLayerEnvelope_ACU } from '../../src/service/zero-layer/validation';
import { handleChatCompletionReady_ACU } from '../../src/service/runtime/helpers-remaining';
import { submitZeroLayerInputForPage_ACU } from '../../src/presentation/bootstrap/zero-layer-bootstrap';

async function seedZeroLayerChat(): Promise<ZeroLayerEnvelope_ACU> {
  mocks.chat = [{ mes: '序幕：风雪中的哨站', is_user: false, is_system: false, swipe_id: 0 }];
  const fp = await physicalHistoryFingerprint_ACU(physicalHistorySnapshot_ACU(mocks.chat));
  const envelope: ZeroLayerEnvelope_ACU = {
    schemaVersion: ZERO_LAYER_SCHEMA_VERSION_ACU,
    sessionId: 'sess-opt-1',
    carrierId: 'car-opt-1',
    scope: { chatId: mocks.chatId, characterKey: mocks.characterKey },
    carrierSwipeId: 0,
    seedBody: '序幕：风雪中的哨站',
    activationFingerprint: fp,
    activationMessageCount: 1,
    enabled: true,
    apiPresetName: 'preset-main',
    revision: 1,
    activeBranchId: 'br-main',
    branches: [{
      branchId: 'br-main',
      headTurnId: null,
      continuation: emptyZeroLayerContinuation_ACU(),
      simulation: emptyZeroLayerSimulation_ACU(),
    }],
    turns: [],
  };
  mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = structuredClone(envelope);
  return envelope;
}

function createSimpleSettlement(store: ZeroLayerStore_ACU) {
  return async (envelope: ZeroLayerEnvelope_ACU, turnId: string, attemptId: string) => {
    const turn = envelope.turns.find(item => item.turnId === turnId && item.attemptId === attemptId)!;
    const afterTable = await store.commit({
      type: 'record-effect',
      turnId,
      attemptId,
      receipt: { effectId: `${turnId}:table`, kind: 'table', status: 'durable', fingerprint: `fp-t-${turnId}` },
      userData: {},
      assistantData: {
        table: {
          floorId: turn.assistantFloor.floorId,
          tableData: { mate: { type: 'chatSheets', version: 1 } },
          completedAiFloorBySheetKey: {},
          filledSheetKeys: [],
        },
      },
      tableBackfillStatus: 'settled',
    }, envelope.revision);
    await store.commit({
      type: 'record-effect',
      turnId,
      attemptId,
      receipt: { effectId: `${turnId}:simulation`, kind: 'simulation', status: 'skipped-by-config', fingerprint: `fp-s-${turnId}` },
      userData: {},
      assistantData: {},
    }, afterTable.revision);
  };
}

describe('zero-layer options propagation & dbAssist switches (Step 1)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.claimHandler = null;
    mocks.agentWorldbookEnabled = true;
    mocks.worldbookTakeoverActive = true;
    await seedZeroLayerChat();

    mocks.preparePlot.mockImplementation(async (turn: any): Promise<ZeroLayerPlotCandidate_ACU> => ({
      floorId: turn.userFloor.floorId,
      presetName: 'plot-preset-1',
      outcome: 'generated',
      finalMessage: '[剧情推进] 北门外传来脚步声',
      content: '北门外传来脚步声',
      taskContents: { task1: '北门外传来脚步声' },
      finalPrompts: [],
      filterEntries: [],
      agentActive: false,
    }));

    mocks.resolveFillMode.mockReturnValue({
      mode: 'hybrid_algo',
      preferences: { preferences: {} },
    });

    mocks.buildHybridRecall.mockReturnValue({
      prompts: [{ role: 'system', content: '<记忆回溯>旧诊所药箱记录</记忆回溯>', position: 'at_depth', depth: 2 }],
      filterTexts: ['旧诊所药箱记录'],
    });

    mocks.ensurePlotAgentHydrated.mockResolvedValue(undefined);
    mocks.getAgentWorldbookEntries.mockResolvedValue([]);
    mocks.forwardHostRequest.mockResolvedValue('并发生成的正文回复');
  });

  it('overrides only the current recall plan, including prepared recovery and concurrent capture', async () => {
    const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
    const prepared = await session.prepare('巡逻', ['table'], undefined, { dbAssist: { hybridRecallCount: 30 } });
    session.invalidate();
    await session.recoverPrepared(prepared.logicalRef.turnId, prepared.logicalRef.attemptId);
    session.invalidate();
    await session.beginConcurrentCapture('预览', { dbAssist: { hybridRecallCount: 200 } });
    session.invalidate();
    await session.beginConcurrentCapture('默认');
    expect(mocks.buildHybridRecall.mock.calls.map(([input]) => input.plan.resultCount)).toEqual([30, 30, 200, 5]);
    session.invalidate();
  });

  it.each([0, -1, 201, 1.5, NaN, '30'])('rejects invalid hybridRecallCount %s', async count => {
    const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
    const options = { dbAssist: { hybridRecallCount: count as number } };
    await expect(session.beginConcurrentCapture('预览', options)).rejects.toThrow(/hybridRecallCount/);
    await expect(session.prepare('巡逻', ['table'], undefined, options)).rejects.toThrow(/hybridRecallCount/);
    expect(mocks.buildHybridRecall).not.toHaveBeenCalled();
  });

  it('keeps default behavior unchanged when dbAssist is omitted (serial plot + hybridRecall, concurrent hybridRecall + empty plotCandidate)', async () => {
    const store = new ZeroLayerStore_ACU();
    const session = new ZeroLayerSession_ACU(store);

    const prepared = await session.prepare('检查哨站外围', ['table']);
    expect(mocks.preparePlot).toHaveBeenCalledTimes(1);
    expect(mocks.buildHybridRecall).toHaveBeenCalledTimes(1);

    const messages: Array<Record<string, unknown>> = [{ role: 'user', content: prepared.quietPrompt }];
    session.bindPrompt({ chat: messages });
    expect(messages.some(m => m.role === 'system' && m.content === '[剧情推进] 北门外传来脚步声')).toBe(true);

    const req: Record<string, unknown> = { messages };
    session.bindSettings(req);
    const bound = getZeroLayerPromptContext_ACU(req);
    expect(bound?.plotCandidate?.outcome).toBe('generated');
    expect(bound?.hybridAlgoRecallPrompts).toHaveLength(1);
    session.invalidate();

    // Concurrent capture without options: hybridRecall still runs, and plotCandidate is pre-populated as disabled
    mocks.preparePlot.mockClear();
    mocks.buildHybridRecall.mockClear();
    const captureInv = await session.beginConcurrentCapture('巡查仓库');
    expect(mocks.preparePlot).not.toHaveBeenCalled();
    expect(mocks.buildHybridRecall).toHaveBeenCalledTimes(1);

    const concMessages: Array<Record<string, unknown>> = [{ role: 'user', content: captureInv.quietPrompt }];
    session.bindPrompt({ chat: concMessages });
    const concReq: Record<string, unknown> = { messages: concMessages };
    session.bindSettings(concReq);
    const concBound = getZeroLayerPromptContext_ACU(concReq);
    expect(concBound?.hybridAlgoRecallPrompts).toHaveLength(1);
    expect(concBound?.plotCandidate).toMatchObject({
      outcome: 'disabled',
      finalMessage: null,
      content: '',
      taskContents: {},
      finalPrompts: [],
      filterEntries: [],
      agentActive: false,
    });

    // Must not fall into ordinary-mode Agent worldbook final prompt branch
    await handleChatCompletionReady_ACU(concReq);
    expect(mocks.ensurePlotAgentHydrated).not.toHaveBeenCalled();
    expect(mocks.getAgentWorldbookEntries).not.toHaveBeenCalled();
    session.invalidate();
  });

  it('skips prepareZeroLayerPlot_ACU when dbAssist.plot is false and stays compatible with recoverPrepared, bindPrompt, and settleAndPublish', async () => {
    const store = new ZeroLayerStore_ACU();
    const session = new ZeroLayerSession_ACU(store, createSimpleSettlement(store));

    const prepared = await session.prepare('原地休整', ['table', 'simulation'], undefined, {
      dbAssist: { plot: false },
    });
    expect(mocks.preparePlot).not.toHaveBeenCalled();
    expect(mocks.buildHybridRecall).toHaveBeenCalledTimes(1);

    const afterPrepare = await store.read();
    expect(afterPrepare).toBeTruthy();
    expect(() => validateZeroLayerEnvelope_ACU(afterPrepare!)).not.toThrow();
    const savedTurn = afterPrepare!.turns.find(t => t.turnId === prepared.logicalRef.turnId)!;
    expect(savedTurn.plotCandidate).toEqual({
      floorId: savedTurn.userFloor.floorId,
      presetName: '',
      outcome: 'disabled',
      finalMessage: null,
      content: '',
      taskContents: {},
      finalPrompts: [],
      filterEntries: [],
      agentActive: false,
    });
    expect(savedTurn.effectReceipts.some(r => r.kind === 'plot' && r.status === 'durable')).toBe(true);

    // Simulate reload before dispatch and verify recoverPrepared handles disabled plotCandidate cleanly
    session.invalidate();
    mocks.buildHybridRecall.mockClear();
    const recovered = await session.recoverPrepared(prepared.logicalRef.turnId, prepared.logicalRef.attemptId);
    expect(mocks.preparePlot).not.toHaveBeenCalled();
    // recoverPrepared lacks options so hybridRecall retains default enabled behavior
    expect(mocks.buildHybridRecall).toHaveBeenCalledTimes(1);

    const messages: Array<Record<string, unknown>> = [{ role: 'user', content: recovered.quietPrompt }];
    session.bindPrompt({ chat: messages });
    expect(messages).toEqual([{ role: 'user', content: '原地休整' }]);

    const req: Record<string, unknown> = { messages };
    session.bindSettings(req);
    const bound = getZeroLayerPromptContext_ACU(req);
    expect(bound?.plotCandidate?.outcome).toBe('disabled');

    const lease = session.claim({
      bodyText: JSON.stringify({
        messages,
        [ZERO_LAYER_REQUEST_ID_ACU]: recovered.logicalRef.attemptId,
      }),
    });
    expect(lease).toBeTruthy();
    await lease!.beforeDispatch();
    await lease!.commitReply('你在篝火旁短暂休整，体力略微恢复。');
    const published = await session.finish();

    const publishedTurn = published.turns.find(t => t.turnId === prepared.logicalRef.turnId)!;
    expect(publishedTurn.phase).toBe('published');
    expect(publishedTurn.plotCandidate?.outcome).toBe('disabled');
  });

  it('skips hybrid recall on both serial and concurrent paths when dbAssist.hybridRecall is false', async () => {
    const store = new ZeroLayerStore_ACU();
    const session = new ZeroLayerSession_ACU(store);

    // Serial path
    const prepared = await session.prepare('清点库存', ['table'], undefined, {
      dbAssist: { plot: false, hybridRecall: false, hybridRecallCount: 30 },
    });
    expect(mocks.preparePlot).not.toHaveBeenCalled();
    expect(mocks.resolveFillMode).not.toHaveBeenCalled();
    expect(mocks.buildHybridRecall).not.toHaveBeenCalled();

    const serialMessages: Array<Record<string, unknown>> = [{ role: 'user', content: prepared.quietPrompt }];
    session.bindPrompt({ chat: serialMessages });
    const serialReq: Record<string, unknown> = { messages: serialMessages };
    session.bindSettings(serialReq);
    const serialBound = getZeroLayerPromptContext_ACU(serialReq);
    expect(serialBound?.hybridAlgoRecallPrompts).toBeUndefined();
    expect(serialBound?.hybridAlgoFilterTexts).toBeUndefined();
    session.invalidate();

    // Concurrent capture path (direct session call)
    const captureInv = await session.beginConcurrentCapture('外出搜寻柴火', {
      dbAssist: { hybridRecall: false },
    });
    expect(mocks.resolveFillMode).not.toHaveBeenCalled();
    expect(mocks.buildHybridRecall).not.toHaveBeenCalled();

    const concMessages: Array<Record<string, unknown>> = [{ role: 'user', content: captureInv.quietPrompt }];
    session.bindPrompt({ chat: concMessages });
    const concReq: Record<string, unknown> = { messages: concMessages };
    session.bindSettings(concReq);
    const concBound = getZeroLayerPromptContext_ACU(concReq);
    expect(concBound?.hybridAlgoRecallPrompts).toBeUndefined();
    expect(concBound?.hybridAlgoFilterTexts).toBeUndefined();
    expect(concBound?.plotCandidate?.outcome).toBe('disabled');
    session.invalidate();

    // Concurrent runtime path (runtime.submitConcurrent passes options into session.beginConcurrentCapture)
    const runtime = new ZeroLayerRuntime_ACU();
    runtime.install();
    const captureSpy = vi.spyOn(runtime.session, 'beginConcurrentCapture');
    mocks.invokeHostGeneration.mockImplementationOnce(async (quietPrompt: string) => {
      const msgs: Array<Record<string, unknown>> = [{ role: 'user', content: quietPrompt }];
      runtime.session.bindPrompt({ chat: msgs });
      const data: Record<string, unknown> = { messages: msgs };
      runtime.session.bindSettings(data);
      const lease = mocks.claimHandler?.({ bodyText: JSON.stringify(data) });
      lease?.captureOnly?.({
        payload: { messages: msgs, stream: false },
        headers: { 'Content-Type': 'application/json' },
        streaming: false,
        messages: msgs,
      });
    });

    const opts = {
      previewOnly: true,
      dbAssist: { plot: false, hybridRecall: false },
      turnPrompts: [{ id: 'tp-1', content: '本轮引导', position: 'system' as const }],
    };
    const res = await runtime.submitConcurrent('试探西侧围墙', opts);
    expect(res.ok).toBe(true);
    expect(res.committed).toBe(false);
    expect(captureSpy).toHaveBeenCalledWith('试探西侧围墙', opts);
    expect(mocks.resolveFillMode).not.toHaveBeenCalled();
    expect(mocks.buildHybridRecall).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('propagates non-concurrent options from submitZeroLayerInputForPage_ACU through submitQueued -> submit -> session.prepare', async () => {
    const runtime = getZeroLayerRuntime_ACU();
    runtime.install();
    const submitQueuedSpy = vi.spyOn(runtime, 'submitQueued');
    const submitSpy = vi.spyOn(runtime, 'submit');
    const prepareSpy = vi.spyOn(runtime.session, 'prepare');

    mocks.invokeHostGeneration.mockImplementationOnce(async (quietPrompt: string) => {
      const msgs: Array<Record<string, unknown>> = [{ role: 'user', content: quietPrompt }];
      runtime.session.bindPrompt({ chat: msgs });
      const data: Record<string, unknown> = { messages: msgs };
      runtime.session.bindSettings(data);
      const lease = mocks.claimHandler?.({ bodyText: JSON.stringify(data) });
      expect(lease).toBeTruthy();
      await lease.beforeDispatch();
      await lease.commitReply('围墙修补完毕。');
    });

    const turnPrompts: ZeroLayerTurnPrompt_ACU[] = [
      { id: 'sys-1', content: '系统规则提示', position: 'system', role: 'system' },
      { id: 'depth-1', content: '临近提醒', position: 'depth', depth: 0, role: 'system' },
    ];
    const options = {
      dbAssist: { plot: false, hybridRecall: false },
      turnPrompts,
    };

    try {
      const result = await submitZeroLayerInputForPage_ACU('修补北侧木栅栏', options);
      expect(result.sessionId).toBe('sess-opt-1');
      expect(submitQueuedSpy).toHaveBeenCalledWith('修补北侧木栅栏', ['table'], options);
      expect(submitSpy).toHaveBeenCalledWith('修补北侧木栅栏', ['table'], undefined, undefined, options);
      expect(prepareSpy).toHaveBeenCalledWith('修补北侧木栅栏', ['table', 'simulation'], undefined, options);
      expect(mocks.preparePlot).not.toHaveBeenCalled();
      expect(mocks.resolveFillMode).not.toHaveBeenCalled();
      expect(mocks.buildHybridRecall).not.toHaveBeenCalled();
    } finally {
      submitQueuedSpy.mockRestore();
      submitSpy.mockRestore();
      prepareSpy.mockRestore();
      runtime.dispose();
    }
  });

  it('preserves default 2-arg submitQueued and default dbAssist behavior when submitZeroLayerInputForPage_ACU is called without options', async () => {
    const runtime = getZeroLayerRuntime_ACU();
    runtime.install();
    const submitQueuedSpy = vi.spyOn(runtime, 'submitQueued');
    const prepareSpy = vi.spyOn(runtime.session, 'prepare');

    mocks.invokeHostGeneration.mockImplementationOnce(async (quietPrompt: string) => {
      const msgs: Array<Record<string, unknown>> = [{ role: 'user', content: quietPrompt }];
      runtime.session.bindPrompt({ chat: msgs });
      const data: Record<string, unknown> = { messages: msgs };
      runtime.session.bindSettings(data);
      const lease = mocks.claimHandler?.({ bodyText: JSON.stringify(data) });
      expect(lease).toBeTruthy();
      await lease.beforeDispatch();
      await lease.commitReply('一切正常。');
    });

    try {
      const result = await submitZeroLayerInputForPage_ACU('巡视哨站');
      expect(result.sessionId).toBe('sess-opt-1');
      expect(submitQueuedSpy).toHaveBeenCalledWith('巡视哨站', ['table']);
      expect(prepareSpy).toHaveBeenCalledWith('巡视哨站', ['table', 'simulation'], undefined, undefined);
      expect(mocks.preparePlot).toHaveBeenCalledTimes(1);
      expect(mocks.buildHybridRecall).toHaveBeenCalledTimes(1);
    } finally {
      submitQueuedSpy.mockRestore();
      prepareSpy.mockRestore();
      runtime.dispose();
    }
  });
});
