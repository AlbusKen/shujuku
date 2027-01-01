import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  chat: [] as Record<string, unknown>[],
  chatKey: 'chat-table-settlement-1',
  isolationKey: '',
  storageMode: 'native' as 'native' | 'sqlite',
  apiPresetSnapshot: {
    apiMode: 'custom' as const,
    apiConfig: {
      url: 'https://example.invalid/v1',
      apiKey: 'test-key',
      model: 'test-model',
      useMainApi: false,
      requestTimeoutSeconds: 180 as unknown,
      max_tokens: 4096,
      temperature: 0.7,
      bodyParams: '',
      excludeBodyParams: '',
    },
    tavernProfile: '',
  },
  collectGroupFillResponse: vi.fn(),
  applyUnifiedGroupFillResponses: vi.fn(),
}));

vi.mock('../../src/service/runtime/state-manager', () => ({
  get currentChatFileIdentifier_ACU() {
    return mockState.chatKey;
  },
  getCurrentIsolationKey_ACU: () => mockState.isolationKey,
  settings_ACU: {
    tableApiPreset: 'preset-table',
    streamingEnabled: false,
  },
}));

vi.mock('../../src/service/ai/api-call', () => ({
  getApiConfigByPreset_ACU: () => mockState.apiPresetSnapshot,
  requireResolvedApiPreset_ACU: () => undefined,
}));

vi.mock('../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => mockState.storageMode,
}));

vi.mock('../../src/service/table/table-storage-strategy', () => ({
  createDetachedSqlTableService_ACU: () => null,
}));

vi.mock('../../src/service/table/sql-table-service', () => ({
  captureSqlTableApplyScope_ACU: ({ templateData }: { templateData: unknown }) => ({ templateData }),
}));

vi.mock('../../src/service/table/update-scheduler', () => ({
  buildAutoUpdatePlan_ACU: (_messages: unknown[], _data: unknown, _scheduling: unknown, _iso: unknown, _unused: unknown, opts: { aiMessageIndices: number[] }) => ({
    updateGroups: {
      group_default: {
        groupId: 'group_default',
        batchSize: 1,
        indices: [opts.aiMessageIndices[opts.aiMessageIndices.length - 1]],
        sheetKeys: ['sheet_0'],
      },
    },
  }),
}));

vi.mock('../../src/service/table/update-orchestrator', () => ({
  collectGroupFillResponse_ACU: (...args: any[]) => mockState.collectGroupFillResponse(...args),
  applyUnifiedGroupFillResponses_ACU: (...args: any[]) => mockState.applyUnifiedGroupFillResponses(...args),
  resolveTableApiPresetOverride_ACU: () => '',
  resolveUpdateMode_ACU: () => 'auto',
}));

vi.mock('../../src/service/table/table-fill-boundary-staging', () => ({
  createTableFillStagingRunContext_ACU: (input: unknown) => input,
}));

vi.mock('../../src/service/table/table-fill-staging-session', () => ({
  createTableFillStagingSession_ACU: () => ({
    discard: vi.fn(async () => undefined),
  }),
}));

vi.mock('../../src/service/worldbook/read-context', () => ({
  createLorebookReadContext_ACU: () => ({
    dispose: vi.fn(),
  }),
}));

vi.mock('../../src/service/zero-layer/carrier-context', async () => {
  const actual = await vi.importActual<typeof import('../../src/service/zero-layer/carrier-context')>(
    '../../src/service/zero-layer/carrier-context',
  );
  return {
    ...actual,
    captureZeroLayerCarrier_ACU: () => ({ chat: mockState.chat }),
    assertZeroLayerCarrier_ACU: () => undefined,
    readZeroLayerCarrier_ACU: (ctx: { chat: Record<string, unknown>[] }) => ctx.chat[0]?._acu_zero_layer_v1,
  };
});

import {
  ZERO_LAYER_CARRIER_FIELD_ACU,
  ZERO_LAYER_SCHEMA_VERSION_ACU,
  ZeroLayerError_ACU,
  type ZeroLayerEnvelope_ACU,
} from '../../src/service/zero-layer/model';
import {
  carryForwardZeroLayerTableSettlement_ACU,
  computeAnchoredTableBackfill_ACU,
  createZeroLayerTableSettlement_ACU,
  resolveZeroLayerTableBucketTimeoutMs_ACU,
} from '../../src/service/zero-layer/table-settlement';
import type { ZeroLayerStore_ACU } from '../../src/service/zero-layer/store';

function createBaseTableData() {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_0: {
      uid: 'sheet_0',
      name: '纪要表',
      sourceData: {},
      updateConfig: {},
      exportConfig: {},
      orderNo: 0,
      content: [['row_id', '事件']],
    },
  } as any;
}

function createEnvelope(phase: 'response-durable' | 'published', backfillStatus?: 'pending'): ZeroLayerEnvelope_ACU {
  const tableData = createBaseTableData();
  const turnId = 'turn-1';
  const attemptId = 'attempt-1';
  return {
    schemaVersion: ZERO_LAYER_SCHEMA_VERSION_ACU,
    sessionId: 'sess-timeout-1',
    carrierId: 'car-timeout-1',
    scope: { chatId: mockState.chatKey, characterKey: 'char-1' },
    carrierSwipeId: 0,
    seedBody: '开场白',
    activationFingerprint: 'fp-1',
    activationMessageCount: 1,
    enabled: true,
    apiPresetName: 'preset-main',
    revision: 2,
    activeBranchId: 'br-main',
    branches: [{
      branchId: 'br-main',
      headTurnId: phase === 'published' ? turnId : null,
    }],
    turns: [{
      turnId,
      branchId: 'br-main',
      parentTurnId: null,
      attemptId,
      input: '玩家行动',
      body: 'AI 正文回复',
      phase,
      createdAt: 1000,
      updatedAt: 1000,
      userFloor: { floorId: 'floor-u1', role: 'user', data: {} },
      assistantFloor: { floorId: 'floor-a1', role: 'assistant', data: {} },
      requiredEffects: ['table'],
      effectReceipts: phase === 'published'
        ? [{
          effectId: JSON.stringify(['sess-timeout-1', turnId, attemptId, 'table']),
          kind: 'table',
          status: 'durable',
          fingerprint: 'fp-table-carry-forward',
        }]
        : [],
      tableInput: {
        chatKey: mockState.chatKey,
        isolationKey: mockState.isolationKey,
        storageMode: mockState.storageMode,
        tableData,
        templateData: structuredClone(tableData),
        completedAiFloorBySheetKey: {},
        autoUpdateEnabled: true,
        scheduling: {
          autoUpdateFrequency: 1,
          skipUpdateFloors: 0,
          autoUpdateThreshold: 1,
          updateBatchSize: 1,
        },
      },
      ...(backfillStatus ? { tableBackfillStatus: backfillStatus } : {}),
      errorCode: null,
    }],
    checkpoints: [],
    summary: { schemaVersion: 1, content: '', coveredThroughTurnId: null, updatedAt: 1 },
    plot: { schemaVersion: 1, latest: null, updatedAt: 1 },
    bridge: { schemaVersion: 1, latest: null, updatedAt: 1 },
  };
}

describe('resolveZeroLayerTableBucketTimeoutMs_ACU', () => {
  it('returns default 300_000ms when config or timeout field is omitted', () => {
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU()).toBe(300_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU(null)).toBe(300_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({})).toBe(300_000);
  });

  it('clamps smaller preset values to the 120_000ms lower bound', () => {
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: 30 })).toBe(120_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: 119 })).toBe(120_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: 120 })).toBe(120_000);
  });

  it('respects valid values inside the [120s, 300s] range', () => {
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: 180 })).toBe(180_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: '180' })).toBe(180_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: 180.9 })).toBe(180_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: 300 })).toBe(300_000);
  });

  it('clamps oversized preset values to the 300_000ms upper bound', () => {
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: 600 })).toBe(300_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: 999999 })).toBe(300_000);
  });

  it('falls back to default 300_000ms on invalid or non-positive values', () => {
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: 0 })).toBe(300_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: -45 })).toBe(300_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: 'invalid' })).toBe(300_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: '' })).toBe(300_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: Number.NaN })).toBe(300_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: Number.POSITIVE_INFINITY })).toBe(300_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: null })).toBe(300_000);
    expect(resolveZeroLayerTableBucketTimeoutMs_ACU({ requestTimeoutSeconds: undefined })).toBe(300_000);
  });
});

describe('zero-layer table settlement bucket timeout behavior', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockState.collectGroupFillResponse.mockReset();
    mockState.applyUnifiedGroupFillResponses.mockReset();
    mockState.apiPresetSnapshot.apiConfig.requestTimeoutSeconds = 180;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(['sync', 'carry', 'backfill'])('preserves program chronicles during %s settlement', async path => {
    const envelope = path === 'backfill' ? createEnvelope('published', 'pending') : createEnvelope('response-durable');
    const input = envelope.turns[0].tableInput!;
    const header = ['row_id', '编码索引', '时间跨度', '概览', '纪要', '参与人', '召回标签'];
    const program = ['1', 'AM0001', '清晨', '集合', '广场集合', '林野', '人物:林野'];
    const ai = ['2', 'AM0002', '夜晚', '休息', '回房休息', '林野', '人物:林野'];
    envelope.branches[0].programChronicles = [{ batchId: 'ledger', anchorTurnId: null, rowId: '1', sheetKey: 'sheet_0',
      row: { indexCode: 'AM0001', timeSpan: '清晨', summary: '集合', chronicleText: '广场集合', participants: ['林野'], recallTags: '人物:林野' } }];
    input.tableData.sheet_0.content = [header, program];
    input.templateData.sheet_0.content = [header];
    mockState.chat = [{ mes: '开场白', is_user: false, is_system: false, [ZERO_LAYER_CARRIER_FIELD_ACU]: envelope }];
    const replacement = structuredClone(input.tableData);
    replacement.sheet_0.content = [header, ai];
    mockState.collectGroupFillResponse.mockResolvedValue({ success: true });
    mockState.applyUnifiedGroupFillResponses.mockResolvedValue({ success: true, tableData: replacement });
    const signal = new AbortController().signal;
    if (path === 'backfill') {
      const result = await computeAnchoredTableBackfill_ACU(envelope, mockState.chat, 'turn-1', 'attempt-1', signal);
      expect(result.ok && result.result.tableData.sheet_0.content).toEqual([header, ai, program]);
      return;
    }
    const commit = vi.fn(async command => {
      if (command.type === 'stage-table') envelope.turns[0].tableCandidate = command.candidate;
      return envelope;
    });
    const store = { commit } as unknown as ZeroLayerStore_ACU;
    if (path === 'sync') {
      await createZeroLayerTableSettlement_ACU(store)(envelope, 'turn-1', 'attempt-1', signal);
    } else {
      input.tableData.sheet_0.content = [header];
      await carryForwardZeroLayerTableSettlement_ACU(store, envelope, 'turn-1', 'attempt-1', signal);
    }
    expect(commit.mock.calls.at(-1)![0].assistantData.table.tableData.sheet_0.content)
      .toEqual(path === 'sync' ? [header, ai, program] : [header, program]);
  });

  it('waits for configured 180s timeout instead of aborting at 45s in createZeroLayerTableSettlement_ACU', async () => {
    const envelope = createEnvelope('response-durable');
    mockState.chat = [{ mes: '开场白', is_user: false, is_system: false, [ZERO_LAYER_CARRIER_FIELD_ACU]: envelope }];

    let capturedBucketController: AbortController | undefined;
    mockState.collectGroupFillResponse.mockImplementation((_req: unknown, _unused: unknown, bucketController: AbortController) => {
      capturedBucketController = bucketController;
      return new Promise(() => {});
    });

    const settle = createZeroLayerTableSettlement_ACU({ commit: vi.fn() } as unknown as ZeroLayerStore_ACU);
    const outerController = new AbortController();
    let settledError: unknown = null;
    const runPromise = settle(envelope, 'turn-1', 'attempt-1', outerController.signal).catch(err => {
      settledError = err;
    });

    await vi.advanceTimersByTimeAsync(45_000);
    expect(capturedBucketController).toBeDefined();
    expect(capturedBucketController!.signal.aborted).toBe(false);
    expect(settledError).toBeNull();

    await vi.advanceTimersByTimeAsync(134_999);
    expect(capturedBucketController!.signal.aborted).toBe(false);
    expect(settledError).toBeNull();

    await vi.advanceTimersByTimeAsync(1);
    await runPromise;

    expect(capturedBucketController!.signal.aborted).toBe(true);
    expect(settledError).toBeInstanceOf(ZeroLayerError_ACU);
    expect((settledError as ZeroLayerError_ACU).code).toBe('effects-pending');
    expect((settledError as ZeroLayerError_ACU).message).toContain('超时');
  });

  it('aborts immediately on external signal cancellation and clears the bucket timer', async () => {
    const envelope = createEnvelope('response-durable');
    mockState.chat = [{ mes: '开场白', is_user: false, is_system: false, [ZERO_LAYER_CARRIER_FIELD_ACU]: envelope }];

    let capturedBucketController: AbortController | undefined;
    mockState.collectGroupFillResponse.mockImplementation((_req: unknown, _unused: unknown, bucketController: AbortController) => {
      capturedBucketController = bucketController;
      return new Promise((_resolve, reject) => {
        bucketController.signal.addEventListener('abort', () => {
          reject(new ZeroLayerError_ACU('scope-changed', '表格结算已中止。'));
        }, { once: true });
      });
    });

    const settle = createZeroLayerTableSettlement_ACU({ commit: vi.fn() } as unknown as ZeroLayerStore_ACU);
    const outerController = new AbortController();
    const runPromise = settle(envelope, 'turn-1', 'attempt-1', outerController.signal);
    const capturedError = runPromise.catch(err => err);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(capturedBucketController).toBeDefined();
    expect(capturedBucketController!.signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(1);

    outerController.abort();
    const err = await capturedError;

    expect(capturedBucketController!.signal.aborted).toBe(true);
    expect(err).toBeInstanceOf(ZeroLayerError_ACU);
    expect((err as ZeroLayerError_ACU).code).toBe('scope-changed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('respects configured timeout in computeAnchoredTableBackfill_ACU instead of 45s hardcode', async () => {
    const envelope = createEnvelope('published', 'pending');
    mockState.chat = [{ mes: '开场白', is_user: false, is_system: false, [ZERO_LAYER_CARRIER_FIELD_ACU]: envelope }];

    let capturedBucketController: AbortController | undefined;
    mockState.collectGroupFillResponse.mockImplementation((_req: unknown, _unused: unknown, bucketController: AbortController) => {
      capturedBucketController = bucketController;
      return new Promise(() => {});
    });

    const outerController = new AbortController();
    let settledOutcome: Awaited<ReturnType<typeof computeAnchoredTableBackfill_ACU>> | null = null;
    const backfillPromise = computeAnchoredTableBackfill_ACU(
      envelope,
      mockState.chat,
      'turn-1',
      'attempt-1',
      outerController.signal,
    ).then(result => {
      settledOutcome = result;
      return result;
    });

    await vi.advanceTimersByTimeAsync(45_000);
    expect(capturedBucketController).toBeDefined();
    expect(capturedBucketController!.signal.aborted).toBe(false);
    expect(settledOutcome).toBeNull();

    await vi.advanceTimersByTimeAsync(135_000);
    const outcome = await backfillPromise;

    expect(capturedBucketController!.signal.aborted).toBe(true);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe('后台锚点填表超时');
    }
  });
});
