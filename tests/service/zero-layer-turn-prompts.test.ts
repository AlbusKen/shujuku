// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type ExtensionPromptEntry = {
  value: string;
  position: number;
  depth: number;
  scan: boolean;
  role: number;
  filter?: () => Promise<boolean> | boolean;
};

const mocks = vi.hoisted(() => ({
  chat: [] as Record<string, unknown>[],
  chatId: 'chat-zl-tp-1',
  characterKey: 'char-zl-tp-1',
  preparePlot: vi.fn(),
  resolveFillMode: vi.fn(),
  buildHybridRecall: vi.fn(),
  forwardHostRequest: vi.fn(),
  claimHandler: null as null | ((req: { bodyText: string | null }) => any),
  extensionPrompts: new Map<string, ExtensionPromptEntry>(),
  setExtensionPromptCalls: [] as Array<{
    key: string;
    content: string;
    position: number;
    depth: number;
    scan?: boolean;
    role?: number;
    filter?: () => Promise<boolean> | boolean;
  }>,
  setExtensionPromptImpl: null as null | ((
    key: string,
    content: string,
    position: number,
    depth: number,
    scan?: boolean,
    role?: number,
    filter?: () => Promise<boolean> | boolean,
  ) => Promise<void> | void),
  generateImpl: null as null | ((type: string, options: { quiet_prompt: string; signal: AbortSignal }) => Promise<void>),
  hostContext: null as any,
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

vi.mock('../../src/shared/runtime-env', () => ({
  isExtensionMode: () => false,
  getHostWindow: () => ({
    SillyTavern: {
      getContext: () => mocks.hostContext,
    },
  }),
}));

vi.mock('../../src/service/runtime/state-manager', () => ({
  currentJsonTableData_ACU: { mate: { type: 'chatSheets', version: 1 } },
  pendingFinalGenerationGreenlights_ACU: [],
  getCurrentIsolationKey_ACU: () => '',
  settings_ACU: {
    apiPresets: [],
    promptTemplateSettings: { enabled: true },
    plotSettings: { enabled: true },
    zeroLayerWorldInfoScanRounds: 0,
  },
}));

import {
  ZERO_LAYER_CARRIER_FIELD_ACU,
  ZERO_LAYER_SCHEMA_VERSION_ACU,
  ZeroLayerError_ACU,
  type ZeroLayerEnvelope_ACU,
  type ZeroLayerPlotCandidate_ACU,
  type ZeroLayerTurnPrompt_ACU,
  type ZeroLayerTurn_ACU,
} from '../../src/service/zero-layer/model';
import {
  captureZeroLayerCarrier_ACU,
  physicalHistoryFingerprint_ACU,
  physicalHistorySnapshot_ACU,
} from '../../src/service/zero-layer/carrier-context';
import { emptyZeroLayerContinuation_ACU } from '../../src/service/zero-layer/continuation-store';
import { emptyZeroLayerSimulation_ACU } from '../../src/service/zero-layer/simulation-store';
import { invokeZeroLayerHostGeneration_ACU } from '../../src/data/gateways/zero-layer-generation-gateway';
import { ZeroLayerRuntime_ACU } from '../../src/service/zero-layer/runtime';
import { ZeroLayerSession_ACU } from '../../src/service/zero-layer/session';
import { ZeroLayerStore_ACU } from '../../src/service/zero-layer/store';
import { applyZeroLayerCommand_ACU } from '../../src/service/zero-layer/store-command';
import { projectZeroLayerHistory_ACU } from '../../src/service/zero-layer/history-projection';
import { buildZeroLayerTimeline_ACU, projectZeroLayerPromptHistory_ACU } from '../../src/service/zero-layer/timeline';
import { validateZeroLayerEnvelope_ACU } from '../../src/service/zero-layer/validation';
import { getTableDataFingerprint_ACU } from '../../src/service/table/table-data-upgrade-audit';
import { setTakeoverRuntimeEnabled_ACU } from '../../src/shared/takeover-control';

const ROLE_ENUM_TO_NAME: Record<number, 'system' | 'user' | 'assistant'> = {
  0: 'system',
  1: 'user',
  2: 'assistant',
};

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makePublishedTurn(
  turnId: string,
  parentTurnId: string | null,
  input: string,
  body: string,
): ZeroLayerTurn_ACU {
  const userFloorId = `uf-${turnId}`;
  const assistantFloorId = `af-${turnId}`;
  const plotCandidate: ZeroLayerPlotCandidate_ACU = {
    floorId: userFloorId,
    presetName: '',
    outcome: 'disabled',
    finalMessage: null,
    content: '',
    taskContents: {},
    finalPrompts: [],
    filterEntries: [],
    agentActive: false,
  };
  return {
    turnId,
    branchId: 'br-main',
    parentTurnId,
    attemptId: `att-${turnId}`,
    input,
    body,
    phase: 'published',
    createdAt: 1000,
    updatedAt: 1000,
    userFloor: { floorId: userFloorId, role: 'user', data: {} },
    assistantFloor: { floorId: assistantFloorId, role: 'assistant', data: {} },
    requiredEffects: ['plot'],
    effectReceipts: [{
      effectId: `${turnId}:att-${turnId}:plot`,
      kind: 'plot',
      status: 'durable',
      fingerprint: getTableDataFingerprint_ACU(plotCandidate),
    }],
    plotCandidate,
    errorCode: null,
  };
}

async function seedZeroLayerChat(publishedTurns: ZeroLayerTurn_ACU[] = []): Promise<ZeroLayerEnvelope_ACU> {
  mocks.chat = [{ mes: '序幕：风雪中的旧哨站', is_user: false, is_system: false, swipe_id: 0 }];
  const fp = await physicalHistoryFingerprint_ACU(physicalHistorySnapshot_ACU(mocks.chat));
  const headTurnId = publishedTurns.length ? publishedTurns[publishedTurns.length - 1].turnId : null;
  const envelope: ZeroLayerEnvelope_ACU = {
    schemaVersion: ZERO_LAYER_SCHEMA_VERSION_ACU,
    sessionId: 'sess-tp-1',
    carrierId: 'car-tp-1',
    scope: { chatId: mocks.chatId, characterKey: mocks.characterKey },
    carrierSwipeId: 0,
    seedBody: '序幕：风雪中的旧哨站',
    activationFingerprint: fp,
    activationMessageCount: 1,
    enabled: true,
    apiPresetName: 'preset-main',
    revision: 1,
    activeBranchId: 'br-main',
    branches: [{
      branchId: 'br-main',
      headTurnId,
      continuation: emptyZeroLayerContinuation_ACU(),
      simulation: emptyZeroLayerSimulation_ACU(),
    }],
    turns: publishedTurns,
  };
  mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = structuredClone(envelope);
  return envelope;
}

/** 模拟酒馆装配主提示词：收集当前 filter 返回 true 的 IN_PROMPT(0) 段落并入 main 末尾，再走 bindPrompt -> bindSettings -> claim。 */
async function assembleHostMessages(
  session: ZeroLayerSession_ACU,
  quietPrompt: string,
): Promise<Array<{ role: string; content: string }>> {
  const messages: Array<{ role: string; content: string }> = [
    { role: 'system', content: '[主提示词]' },
  ];
  for (const entry of mocks.extensionPrompts.values()) {
    if (entry.position !== 0 || !entry.value) continue;
    const active = entry.filter ? await entry.filter() : true;
    if (!active) continue;
    messages.push({
      role: ROLE_ENUM_TO_NAME[entry.role] ?? 'system',
      content: entry.value,
    });
  }
  messages.push({ role: 'assistant', content: '序幕：风雪中的旧哨站' });
  messages.push({ role: 'user', content: quietPrompt });
  session.bindPrompt({ chat: messages });
  return messages;
}

describe('zero-layer turnPrompts request-level injection & persistence (Step 2)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    setTakeoverRuntimeEnabled_ACU(true);
    mocks.claimHandler = null;
    mocks.extensionPrompts.clear();
    mocks.setExtensionPromptCalls = [];
    mocks.setExtensionPromptImpl = null;
    mocks.generateImpl = null;
    mocks.hostContext = {
      mainApi: 'openai',
      groupId: null,
      eventTypes: {
        CHAT_COMPLETION_PROMPT_READY: 'CHAT_COMPLETION_PROMPT_READY',
        CHAT_COMPLETION_SETTINGS_READY: 'CHAT_COMPLETION_SETTINGS_READY',
      },
      setExtensionPrompt: vi.fn(async (
        key: string,
        content: string,
        position: number,
        depth: number,
        scan?: boolean,
        role?: number,
        filter?: () => Promise<boolean> | boolean,
      ) => {
        mocks.setExtensionPromptCalls.push({ key, content, position, depth, scan, role, filter });
        if (mocks.setExtensionPromptImpl) {
          await mocks.setExtensionPromptImpl(key, content, position, depth, scan, role, filter);
          return;
        }
        if (content === '') {
          mocks.extensionPrompts.delete(key);
        } else {
          mocks.extensionPrompts.set(key, {
            value: content,
            position,
            depth,
            scan: Boolean(scan),
            role: role ?? 0,
            filter,
          });
        }
      }),
      generate: vi.fn(async (type: string, options: { quiet_prompt: string; signal: AbortSignal }) => {
        if (mocks.generateImpl) {
          await mocks.generateImpl(type, options);
        }
      }),
    };
    mocks.preparePlot.mockImplementation(async (turn: any): Promise<ZeroLayerPlotCandidate_ACU> => ({
      floorId: turn.userFloor.floorId,
      presetName: 'plot-preset-1',
      outcome: 'generated',
      finalMessage: '[剧情推进] 北门异动',
      content: '北门异动',
      taskContents: { task1: '北门异动' },
      finalPrompts: [],
      filterEntries: [],
      agentActive: false,
    }));
    mocks.resolveFillMode.mockReturnValue({
      mode: 'hybrid_algo',
      preferences: { preferences: {} },
    });
    mocks.buildHybridRecall.mockReturnValue({
      prompts: [{ role: 'system', content: '<记忆回溯>哨站旧地图</记忆回溯>', position: 'at_depth', depth: 2 }],
      filterTexts: ['哨站旧地图'],
    });
    mocks.forwardHostRequest.mockResolvedValue('并发生成正文');
    await seedZeroLayerChat();
  });

  afterEach(() => {
    setTakeoverRuntimeEnabled_ACU(true);
  });

  it('registers system turnPrompts with IN_PROMPT(0), mapped role, invocation-bound filter, and clears them in finally without swallowing original error', async () => {
    const capturedFilters: Array<() => Promise<boolean> | boolean> = [];
    const seenDuringGenerate: Array<{ key: string; value: string; position: number; role: number; filterResult: boolean }> = [];

    mocks.generateImpl = async () => {
      for (const [key, entry] of mocks.extensionPrompts.entries()) {
        const filterResult = entry.filter ? Boolean(await entry.filter()) : true;
        seenDuringGenerate.push({
          key,
          value: entry.value,
          position: entry.position,
          role: entry.role,
          filterResult,
        });
        if (entry.filter) capturedFilters.push(entry.filter);
      }
    };

    const controller = new AbortController();
    await invokeZeroLayerHostGeneration_ACU('quiet-1', controller.signal, '', [
      { id: 'sys-default', content: '系统设定段' },
      { id: 'sys-user', content: '用户视角规则', role: 'user' },
      { id: 'sys-assistant', content: '助手约定', role: 'assistant' },
    ]);

    expect(seenDuringGenerate).toHaveLength(3);
    expect(new Set(seenDuringGenerate.map(item => item.key)).size).toBe(3);
    expect(seenDuringGenerate.map(({ value, position, role, filterResult }) => ({
      value, position, role, filterResult,
    }))).toEqual([
      { value: '系统设定段', position: 0, role: 0, filterResult: true },
      { value: '用户视角规则', position: 0, role: 1, filterResult: true },
      { value: '助手约定', position: 0, role: 2, filterResult: true },
    ]);

    // After call completes: extensionPrompts are cleared AND every filter now evaluates to false
    expect(mocks.extensionPrompts.size).toBe(0);
    expect(capturedFilters).toHaveLength(3);
    for (const filter of capturedFilters) {
      expect(await filter()).toBe(false);
    }

    // Even when generate throws AND cleanup fails on the first key, original error is preserved and second key is still cleared
    const cleanupAttempts: string[] = [];
    let failedFirstCleanup = false;
    mocks.setExtensionPromptImpl = async (key, content, position, depth, scan, role, filter) => {
      if (content === '') {
        cleanupAttempts.push(key);
        if (!failedFirstCleanup) {
          failedFirstCleanup = true;
          throw new Error('cleanup failed');
        }
        mocks.extensionPrompts.delete(key);
        return;
      }
      mocks.extensionPrompts.set(key, {
        value: content, position, depth, scan: Boolean(scan), role: role ?? 0, filter,
      });
    };
    const errorFilters: Array<() => Promise<boolean> | boolean> = [];
    mocks.generateImpl = async () => {
      for (const entry of mocks.extensionPrompts.values()) {
        if (entry.filter) errorFilters.push(entry.filter);
      }
      throw new Error('host generate exploded');
    };

    await expect(invokeZeroLayerHostGeneration_ACU('quiet-2', new AbortController().signal, '', [
      { id: 'p1', content: '段一' },
      { id: 'p2', content: '段二' },
    ])).rejects.toThrow('host generate exploded');

    expect(cleanupAttempts).toHaveLength(2);
    expect(errorFilters).toHaveLength(2);
    for (const filter of errorFilters) {
      expect(await filter()).toBe(false);
    }
  });

  it('inserts depth turnPrompts at exact logical depths (0, 1, overflow, same-depth order, custom roles) on both serial and concurrent paths', async () => {
    await seedZeroLayerChat([
      makePublishedTurn('t1', null, '第一轮输入', '第一轮回复'),
      makePublishedTurn('t2', 't1', '第二轮输入', '第二轮回复'),
    ]);

    const depthPrompts: ZeroLayerTurnPrompt_ACU[] = [
      { id: 'd0-a', content: '[D0-A]', position: 'depth', depth: 0 },
      { id: 'd1-a', content: '[D1-A]', position: 'depth', depth: 1 },
      { id: 'd1-b', content: '[D1-B]', position: 'depth', depth: 1, role: 'user' },
      { id: 'd-overflow', content: '[D99-TOP]', position: 'depth', depth: 99, role: 'assistant' },
      { id: 'd0-b', content: '[D0-B]', position: 'depth', depth: 0, role: 'user' },
    ];

    // 1) Serial path
    const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
    const prepared = await session.prepare('第三轮输入', ['table'], undefined, {
      dbAssist: { plot: false, hybridRecall: false },
      turnPrompts: depthPrompts,
    });
    const serialChat: Array<{ role: string; content: string }> = [
      { role: 'system', content: '[主提示词]' },
      { role: 'assistant', content: '序幕：风雪中的旧哨站' },
      { role: 'user', content: prepared.quietPrompt },
    ];
    session.bindPrompt({ chat: serialChat });

    expect(serialChat).toEqual([
      { role: 'system', content: '[主提示词]' },
      { role: 'assistant', content: '序幕：风雪中的旧哨站' },
      { role: 'assistant', content: '[D99-TOP]' },
      { role: 'user', content: '第一轮输入' },
      { role: 'assistant', content: '第一轮回复' },
      { role: 'user', content: '第二轮输入' },
      { role: 'assistant', content: '第二轮回复' },
      { role: 'system', content: '[D1-A]' },
      { role: 'user', content: '[D1-B]' },
      { role: 'user', content: '第三轮输入' },
      { role: 'system', content: '[D0-A]' },
      { role: 'user', content: '[D0-B]' },
    ]);
    session.invalidate();

    // 2) Concurrent capture path
    const captureInv = await session.beginConcurrentCapture('并发第三轮输入', {
      dbAssist: { hybridRecall: false },
      turnPrompts: depthPrompts,
    });
    const concChat: Array<{ role: string; content: string }> = [
      { role: 'system', content: '[主提示词]' },
      { role: 'assistant', content: '序幕：风雪中的旧哨站' },
      { role: 'user', content: captureInv.quietPrompt },
    ];
    session.bindPrompt({ chat: concChat });

    expect(concChat).toEqual([
      { role: 'system', content: '[主提示词]' },
      { role: 'assistant', content: '序幕：风雪中的旧哨站' },
      { role: 'assistant', content: '[D99-TOP]' },
      { role: 'user', content: '第一轮输入' },
      { role: 'assistant', content: '第一轮回复' },
      { role: 'user', content: '第二轮输入' },
      { role: 'assistant', content: '第二轮回复' },
      { role: 'system', content: '[D1-A]' },
      { role: 'user', content: '[D1-B]' },
      { role: 'user', content: '并发第三轮输入' },
      { role: 'system', content: '[D0-A]' },
      { role: 'user', content: '[D0-B]' },
    ]);
    session.invalidate();
  });

  it.each(['serial', 'concurrent'])('appends input segments in order to only the current user message (%s)', async mode => {
    const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
    const options = {
      dbAssist: { plot: false, hybridRecall: false },
      turnPrompts: [
        { id: 'format', position: 'input', content: '[格式要求]' },
        { id: 'example', position: 'input', content: '[示例]', role: 'assistant', depth: 1 },
      ],
    } as const;
    const invocation = mode === 'serial'
      ? await session.prepare('向北走', ['table'], undefined, options)
      : await session.beginConcurrentCapture('向北走', options);

    expect(await assembleHostMessages(session, invocation.quietPrompt)).toEqual([
      { role: 'system', content: '[主提示词]' },
      { role: 'assistant', content: '序幕：风雪中的旧哨站' },
      { role: 'user', content: '向北走\n\n[格式要求]\n\n[示例]' },
    ]);
    session.invalidate();
  });

  it('isolates system and depth turnPrompts between concurrent capture and serial submit running concurrently', async () => {
    const runtime = new ZeroLayerRuntime_ACU();
    runtime.install();

    const concurrentStage2Gate = createDeferred<string>();
    const serialRequestStarted = createDeferred<void>();
    const serialRequestRelease = createDeferred<void>();
    const seenSerialMessages: Array<Array<{ role: string; content: string }>> = [];
    const seenConcurrentMessages: Array<Array<{ role: string; content: string }>> = [];

    mocks.forwardHostRequest.mockImplementation(async (captured: { payload: { messages: Array<{ role: string; content: string }> } }) => {
      seenConcurrentMessages.push(structuredClone(captured.payload.messages));
      if (seenConcurrentMessages.length === 1) {
        return concurrentStage2Gate.promise;
      }
      return '第二次并发回复';
    });

    mocks.generateImpl = async (_type, options) => {
      const messages = await assembleHostMessages(runtime.session, options.quiet_prompt);
      const data: Record<string, unknown> = { messages };
      runtime.session.bindSettings(data);
      const lease = mocks.claimHandler?.({ bodyText: JSON.stringify(data) });
      expect(lease).toBeTruthy();
      if (typeof lease.captureOnly === 'function') {
        const clonedMessages = structuredClone(messages);
        lease.captureOnly({
          payload: { messages: clonedMessages, stream: false },
          headers: { 'Content-Type': 'application/json' },
          streaming: false,
          messages: clonedMessages,
        });
        return;
      }
      seenSerialMessages.push(structuredClone(messages));
      serialRequestStarted.resolve();
      await serialRequestRelease.promise;
      await lease.beforeDispatch();
      await lease.commitReply('串行正文回复');
    };

    try {
      // Phase A: Concurrent task 1 captures in Stage 1 and pauses in Stage 2 (lock released)
      const conc1Promise = runtime.submitConcurrent('并发行动A', {
        previewOnly: true,
        dbAssist: { plot: false, hybridRecall: false },
        turnPrompts: [
          { id: 'c1-sys', content: '[CONC1-SYS]', position: 'system' },
          { id: 'c1-d0', content: '[CONC1-D0]', position: 'depth', depth: 0 },
        ],
      });

      // Wait until conc1 entered Stage 2
      while (seenConcurrentMessages.length === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
      }

      // Phase B: While conc1 is still in-flight in Stage 2, start serial submit (holds exclusive lock)
      const serialPromise = runtime.submit('串行行动B', ['table'], undefined, undefined, {
        dbAssist: { plot: false, hybridRecall: false },
        turnPrompts: [
          { id: 'ser-sys', content: '[SERIAL-SYS]', position: 'system' },
          { id: 'ser-d1', content: '[SERIAL-D1]', position: 'depth', depth: 1 },
        ],
      });
      await serialRequestStarted.promise;

      // Phase C: While serial is STILL in-flight, enqueue concurrent task 2 (waits behind serial lock)
      const conc2Promise = runtime.submitConcurrent('并发行动C', {
        previewOnly: true,
        dbAssist: { plot: false, hybridRecall: false },
        turnPrompts: [
          { id: 'c2-sys', content: '[CONC2-SYS]', position: 'system' },
          { id: 'c2-d0', content: '[CONC2-D0]', position: 'depth', depth: 0 },
        ],
      });

      // Release serial and conc1
      serialRequestRelease.resolve();
      concurrentStage2Gate.resolve('第一次并发回复');

      const [conc1Res, serialEnv, conc2Res] = await Promise.all([conc1Promise, serialPromise, conc2Promise]);
      expect(conc1Res.ok).toBe(true);
      expect(conc2Res.ok).toBe(true);
      expect(serialEnv.turns.some(t => t.input === '串行行动B' && t.phase === 'published')).toBe(true);

      // Verify zero cross-contamination across all 3 requests
      const conc1Contents = seenConcurrentMessages[0].map(m => m.content);
      expect(conc1Contents).toContain('[CONC1-SYS]');
      expect(conc1Contents).toContain('[CONC1-D0]');
      expect(conc1Contents).not.toContain('[SERIAL-SYS]');
      expect(conc1Contents).not.toContain('[SERIAL-D1]');
      expect(conc1Contents).not.toContain('[CONC2-SYS]');
      expect(conc1Contents).not.toContain('[CONC2-D0]');

      const serialContents = seenSerialMessages[0].map(m => m.content);
      expect(serialContents).toContain('[SERIAL-SYS]');
      expect(serialContents).toContain('[SERIAL-D1]');
      expect(serialContents).not.toContain('[CONC1-SYS]');
      expect(serialContents).not.toContain('[CONC1-D0]');
      expect(serialContents).not.toContain('[CONC2-SYS]');
      expect(serialContents).not.toContain('[CONC2-D0]');

      const conc2Contents = seenConcurrentMessages[1].map(m => m.content);
      expect(conc2Contents).toContain('[CONC2-SYS]');
      expect(conc2Contents).toContain('[CONC2-D0]');
      expect(conc2Contents).not.toContain('[SERIAL-SYS]');
      expect(conc2Contents).not.toContain('[SERIAL-D1]');
      expect(conc2Contents).not.toContain('[CONC1-SYS]');
      expect(conc2Contents).not.toContain('[CONC1-D0]');

      // No leftover extension prompts after all requests settle
      expect(mocks.extensionPrompts.size).toBe(0);
    } finally {
      runtime.dispose();
    }
  });

  it('reads and recovers legacy archives without turnPrompts/dbAssist fields', async () => {
    const plotCandidate: ZeroLayerPlotCandidate_ACU = {
      floorId: 'uf-legacy-1',
      presetName: '',
      outcome: 'disabled',
      finalMessage: null,
      content: '',
      taskContents: {},
      finalPrompts: [],
      filterEntries: [],
      agentActive: false,
    };
    const legacyPreparedTurn: ZeroLayerTurn_ACU = {
      turnId: 'legacy-turn-1',
      branchId: 'br-main',
      parentTurnId: null,
      attemptId: 'legacy-att-1',
      input: '旧档玩家输入',
      body: null,
      phase: 'prepared',
      createdAt: 2000,
      updatedAt: 2000,
      userFloor: { floorId: 'uf-legacy-1', role: 'user', data: {} },
      assistantFloor: { floorId: 'af-legacy-1', role: 'assistant', data: {} },
      requiredEffects: ['table', 'plot', 'simulation'],
      effectReceipts: [{
        effectId: 'legacy-turn-1:legacy-att-1:plot',
        kind: 'plot',
        status: 'durable',
        fingerprint: getTableDataFingerprint_ACU(plotCandidate),
      }],
      tableInput: {
        chatKey: mocks.chatId,
        isolationKey: '',
        storageMode: 'native',
        tableData: { mate: { type: 'chatSheets', version: 1 } },
        templateData: { mate: { type: 'chatSheets', version: 1 } },
        completedAiFloorBySheetKey: {},
        autoUpdateEnabled: true,
      },
      plotCandidate,
      errorCode: null,
    };

    const seeded = await seedZeroLayerChat([legacyPreparedTurn]);
    seeded.branches[0].headTurnId = null;
    mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = structuredClone(seeded);

    const store = new ZeroLayerStore_ACU();
    const readBack = await store.read();
    expect(readBack).toBeTruthy();
    expect(() => validateZeroLayerEnvelope_ACU(readBack!)).not.toThrow();
    expect(readBack!.turns[0].turnPrompts).toBeUndefined();
    expect(readBack!.turns[0].dbAssist).toBeUndefined();

    const runtime = new ZeroLayerRuntime_ACU();
    runtime.install();
    let recoveredMessages: Array<{ role: string; content: string }> = [];
    mocks.generateImpl = async (_type, options) => {
      recoveredMessages = await assembleHostMessages(runtime.session, options.quiet_prompt);
      const data: Record<string, unknown> = { messages: recoveredMessages };
      runtime.session.bindSettings(data);
      const lease = mocks.claimHandler?.({ bodyText: JSON.stringify(data) });
      expect(lease).toBeTruthy();
      await lease.beforeDispatch();
      await lease.commitReply('旧档恢复后的回复');
    };

    try {
      const published = await runtime.resumePrepared('legacy-turn-1', 'legacy-att-1');
      expect(published.turns[0].phase).toBe('published');
      // Default hybridRecall still ran on legacy archive without dbAssist
      expect(mocks.buildHybridRecall).toHaveBeenCalledTimes(1);
      expect(mocks.setExtensionPromptCalls).toHaveLength(0);
      expect(recoveredMessages).toEqual([
        { role: 'system', content: '[主提示词]' },
        { role: 'assistant', content: '序幕：风雪中的旧哨站' },
        { role: 'user', content: '旧档玩家输入' },
      ]);
    } finally {
      runtime.dispose();
    }
  });

  it('persists turnPrompts and dbAssist in prepare-turn, restores them on resumePrepared, and keeps turnPrompts out of turn.input and logical history projection', async () => {
    const turnPrompts: ZeroLayerTurnPrompt_ACU[] = [
      { id: 'sys-event', content: '[事件背景设定]', position: 'system', role: 'system' },
      { id: 'depth-remind', content: '[决策点提醒]', position: 'depth', depth: 0, role: 'system' },
      { id: 'input-format', content: '[本轮格式]', position: 'input' },
      { id: 'depth-recall', content: '[记忆片段]', position: 'depth', depth: 1, role: 'user' },
    ];
    const dbAssist = { plot: false, hybridRecall: false };

    const store = new ZeroLayerStore_ACU();
    const initialSession = new ZeroLayerSession_ACU(store);
    const prepared = await initialSession.prepare('推开铁门探查', ['table', 'simulation'], undefined, {
      dbAssist,
      turnPrompts,
    });
    expect(mocks.preparePlot).not.toHaveBeenCalled();
    expect(mocks.buildHybridRecall).not.toHaveBeenCalled();

    // Verify persisted turn in archive
    const persisted = await store.read();
    const savedTurn = persisted!.turns.find(t => t.turnId === prepared.logicalRef.turnId)!;
    expect(savedTurn.input).toBe('推开铁门探查');
    expect(savedTurn.turnPrompts).toEqual(turnPrompts);
    expect(savedTurn.dbAssist).toEqual(dbAssist);
    expect(() => validateZeroLayerEnvelope_ACU(persisted!)).not.toThrow();

    // Simulate page reload before dispatch: drop old session, recover via fresh runtime.resumePrepared
    initialSession.invalidate();
    mocks.preparePlot.mockClear();
    mocks.buildHybridRecall.mockClear();
    mocks.setExtensionPromptCalls = [];

    const runtime = new ZeroLayerRuntime_ACU();
    runtime.install();
    let resumedMessages: Array<{ role: string; content: string }> = [];
    mocks.generateImpl = async (_type, options) => {
      resumedMessages = await assembleHostMessages(runtime.session, options.quiet_prompt);
      const data: Record<string, unknown> = { messages: resumedMessages };
      runtime.session.bindSettings(data);
      const lease = mocks.claimHandler?.({ bodyText: JSON.stringify(data) });
      expect(lease).toBeTruthy();
      await lease.beforeDispatch();
      await lease.commitReply('铁门后是一间堆满旧箱子的储藏室。');
    };

    try {
      const published = await runtime.resumePrepared(prepared.logicalRef.turnId, prepared.logicalRef.attemptId);

      // Restored dbAssist skipped both plot and hybridRecall
      expect(mocks.preparePlot).not.toHaveBeenCalled();
      expect(mocks.buildHybridRecall).not.toHaveBeenCalled();

      // Restored input stays inside this turn's user message, before the independent depth 0 prompt.
      expect(resumedMessages).toEqual([
        { role: 'system', content: '[主提示词]' },
        { role: 'system', content: '[事件背景设定]' },
        { role: 'assistant', content: '序幕：风雪中的旧哨站' },
        { role: 'user', content: '[记忆片段]' },
        { role: 'user', content: '推开铁门探查\n\n[本轮格式]' },
        { role: 'system', content: '[决策点提醒]' },
      ]);
      // System extension prompt was cleared after request completed
      expect(mocks.extensionPrompts.size).toBe(0);

      // turn.input stores ONLY player input; logical history projection excludes turnPrompts
      const publishedTurn = published.turns.find(t => t.turnId === prepared.logicalRef.turnId)!;
      expect(publishedTurn.input).toBe('推开铁门探查');
      expect(publishedTurn.turnPrompts).toEqual(turnPrompts);
      expect(mocks.chat.map(message => message.mes)).toEqual(['序幕：风雪中的旧哨站']);
      expect(JSON.stringify(projectZeroLayerHistory_ACU(published))).not.toContain('[本轮格式]');
      const timeline = buildZeroLayerTimeline_ACU(published, mocks.chat);
      const projected = projectZeroLayerPromptHistory_ACU(timeline, '下一轮输入');
      const projectedTexts = projected.map(item => String(item.mes));
      expect(projectedTexts).toEqual([
        '序幕：风雪中的旧哨站',
        '推开铁门探查',
        '铁门后是一间堆满旧箱子的储藏室。',
        '下一轮输入',
      ]);
      for (const forbidden of ['[事件背景设定]', '[决策点提醒]', '[本轮格式]', '[记忆片段]']) {
        expect(projectedTexts.some(text => text.includes(forbidden))).toBe(false);
      }

      // Next turn's bindPrompt expansion does not replay previous turn's turnPrompts
      const nextSession = new ZeroLayerSession_ACU(store);
      const nextPrepared = await nextSession.prepare('检查旧箱子', ['table'], undefined, {
        dbAssist: { plot: false, hybridRecall: false },
      });
      const nextChat: Array<{ role: string; content: string }> = [
        { role: 'system', content: '[主提示词]' },
        { role: 'assistant', content: '序幕：风雪中的旧哨站' },
        { role: 'user', content: nextPrepared.quietPrompt },
      ];
      nextSession.bindPrompt({ chat: nextChat });
      expect(nextChat).toEqual([
        { role: 'system', content: '[主提示词]' },
        { role: 'assistant', content: '序幕：风雪中的旧哨站' },
        { role: 'user', content: '推开铁门探查' },
        { role: 'assistant', content: '铁门后是一间堆满旧箱子的储藏室。' },
        { role: 'user', content: '检查旧箱子' },
      ]);
      nextSession.invalidate();
    } finally {
      runtime.dispose();
    }
  });

  it('rejects invalid turnPrompts and dbAssist fields in validation, prepare-turn command, and concurrent capture', async () => {
    const baseEnvelope = await seedZeroLayerChat();
    const context = captureZeroLayerCarrier_ACU();

    const invalidCases: Array<{
      label: string;
      patch: Record<string, unknown>;
      messagePattern: RegExp;
    }> = [
      { label: 'turnPrompts non-array', patch: { turnPrompts: null }, messagePattern: /turnPrompts.*数组/ },
      { label: 'turnPrompt item non-object', patch: { turnPrompts: ['bad'] }, messagePattern: /提示词段.*对象/ },
      { label: 'empty id', patch: { turnPrompts: [{ id: '   ', content: 'x', position: 'system' }] }, messagePattern: /id/ },
      { label: 'non-string id', patch: { turnPrompts: [{ id: 123, content: 'x', position: 'system' }] }, messagePattern: /id/ },
      { label: 'non-string content', patch: { turnPrompts: [{ id: 'p1', content: 42, position: 'system' }] }, messagePattern: /content/ },
      { label: 'empty input content', patch: { turnPrompts: [{ id: 'p1', content: '', position: 'input' }] }, messagePattern: /content/ },
      { label: 'blank input content', patch: { turnPrompts: [{ id: 'p1', content: '  ', position: 'input' }] }, messagePattern: /content/ },
      { label: 'invalid position', patch: { turnPrompts: [{ id: 'p1', content: 'x', position: 'after' }] }, messagePattern: /position/ },
      { label: 'depth missing when position=depth', patch: { turnPrompts: [{ id: 'p1', content: 'x', position: 'depth' }] }, messagePattern: /depth/ },
      { label: 'negative depth', patch: { turnPrompts: [{ id: 'p1', content: 'x', position: 'depth', depth: -1 }] }, messagePattern: /depth/ },
      { label: 'float depth', patch: { turnPrompts: [{ id: 'p1', content: 'x', position: 'depth', depth: 1.5 }] }, messagePattern: /depth/ },
      { label: 'invalid depth on system', patch: { turnPrompts: [{ id: 'p1', content: 'x', position: 'system', depth: -2 }] }, messagePattern: /depth/ },
      { label: 'invalid role', patch: { turnPrompts: [{ id: 'p1', content: 'x', position: 'system', role: 'tool' }] }, messagePattern: /role/ },
      { label: 'dbAssist null', patch: { dbAssist: null }, messagePattern: /dbAssist.*对象/ },
      { label: 'dbAssist array', patch: { dbAssist: [] }, messagePattern: /dbAssist.*对象/ },
      { label: 'dbAssist.plot non-boolean', patch: { dbAssist: { plot: 'false' } }, messagePattern: /dbAssist\.plot/ },
      { label: 'dbAssist.hybridRecall non-boolean', patch: { dbAssist: { hybridRecall: 0 } }, messagePattern: /dbAssist\.hybridRecall/ },
    ];

    for (const testCase of invalidCases) {
      // 1) Rejected by prepare-turn command + envelope validation
      let thrown: unknown;
      try {
        applyZeroLayerCommand_ACU(baseEnvelope, {
          type: 'prepare-turn',
          turnId: `turn-bad-${testCase.label}`,
          attemptId: `att-bad-${testCase.label}`,
          input: '测试输入',
          requiredEffects: ['plot'],
          ...(testCase.patch as any),
        }, context, baseEnvelope.activationFingerprint);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, `prepare-turn should reject ${testCase.label}`).toBeInstanceOf(ZeroLayerError_ACU);
      expect((thrown as ZeroLayerError_ACU).code).toBe('corrupt-data');
      expect((thrown as ZeroLayerError_ACU).message).toMatch(testCase.messagePattern);

      // 2) Rejected directly by validateZeroLayerEnvelope_ACU on corrupted persisted archive
      const badEnvelope = structuredClone(baseEnvelope);
      badEnvelope.turns.push({
        ...makePublishedTurn('t-bad', null, '输入', '回复'),
        ...(testCase.patch as any),
      });
      badEnvelope.branches[0].headTurnId = 't-bad';
      let envThrown: unknown;
      try {
        validateZeroLayerEnvelope_ACU(badEnvelope);
      } catch (error) {
        envThrown = error;
      }
      expect(envThrown, `validateZeroLayerEnvelope_ACU should reject ${testCase.label}`).toBeInstanceOf(ZeroLayerError_ACU);
      expect((envThrown as ZeroLayerError_ACU).code).toBe('corrupt-data');
      expect((envThrown as ZeroLayerError_ACU).message).toMatch(testCase.messagePattern);
    }

    // 3) Rejected by beginConcurrentCapture as well
    const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
    await expect(session.beginConcurrentCapture('测试并发非法参数', {
      turnPrompts: [{ id: 'bad-depth', content: 'x', position: 'depth' }] as any,
    })).rejects.toMatchObject({ code: 'corrupt-data' });
    await expect(session.beginConcurrentCapture('测试并发非法dbAssist', {
      dbAssist: { hybridRecall: 'no' } as any,
    })).rejects.toMatchObject({ code: 'corrupt-data' });
  });
});
