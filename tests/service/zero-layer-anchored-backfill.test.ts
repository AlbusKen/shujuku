// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  chat: [] as Record<string, unknown>[],
  serverChat: null as Record<string, unknown>[] | null,
  saveError: null as Error | null,
  chatId: 'chat-anchored-backfill-1',
  characterKey: 'char-anchored-1',
  bridgeConfig: null as any,
  computeBackfill: vi.fn(),
  logWarn: vi.fn(),
  hostEventSource: {
    emit: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => mockState.chat,
  readChatFromHostStrict_ACU: async () => structuredClone(mockState.serverChat ?? mockState.chat),
  saveChatToHostStrict_ACU: async () => {
    if (mockState.saveError) throw mockState.saveError;
    mockState.serverChat = structuredClone(mockState.chat);
  },
  HostChatSaveNotStartedError_ACU: class extends Error {},
}));
vi.mock('../../src/data/gateways/host-state-gateway', () => ({
  getCurrentCharacterCardKey_ACU: () => mockState.characterKey,
}));
vi.mock('../../src/data/storage/chat-history', () => ({
  getActiveChatStorageIdentity_ACU: () => mockState.chatId,
}));
vi.mock('../../src/service/table/table-write-transaction', () => ({
  runChatWriteExclusiveWithTableWrites_ACU: async <T>(work: () => Promise<T>) => work(),
}));
vi.mock('../../src/service/zero-layer/table-settlement', async () => {
  const actual = await vi.importActual<typeof import('../../src/service/zero-layer/table-settlement')>(
    '../../src/service/zero-layer/table-settlement',
  );
  return {
    ...actual,
    computeAnchoredTableBackfill_ACU: (...args: any[]) => mockState.computeBackfill(...args),
  };
});
vi.mock('../../src/shared/utils', async () => {
  const actual = await vi.importActual<typeof import('../../src/shared/utils')>('../../src/shared/utils');
  return {
    ...actual,
    logWarn_ACU: (...args: any[]) => mockState.logWarn(...args),
  };
});
vi.mock('../../src/service/zero-layer/feature-policy', () => ({
  isZeroLayerFeatureEnabled_ACU: () => true,
  assertZeroLayerFeatureEnabled_ACU: () => undefined,
}));
vi.mock('../../src/service/zero-layer/host-request-forwarder', () => ({
  installZeroLayerRequestForwarder_ACU: () => () => undefined,
  forwardZeroLayerHostRequest_ACU: vi.fn(async () => '正文'),
}));
vi.mock('../../src/service/zero-layer/host-generation', () => ({
  isZeroLayerHostInvocation_ACU: () => false,
  getZeroLayerHostContext_ACU: () => ({
    eventSource: mockState.hostEventSource,
    eventTypes: {
      GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS',
      CHAT_COMPLETION_PROMPT_READY: 'CHAT_COMPLETION_PROMPT_READY',
      CHAT_COMPLETION_SETTINGS_READY: 'CHAT_COMPLETION_SETTINGS_READY',
      CHAT_CHANGED: 'CHAT_CHANGED',
      MESSAGE_DELETED: 'MESSAGE_DELETED',
      MESSAGE_SWIPED: 'MESSAGE_SWIPED',
      GENERATION_STOPPED: 'GENERATION_STOPPED',
    },
  }),
  requireZeroLayerHostGeneration_ACU: () => ({
    eventSource: mockState.hostEventSource,
    eventTypes: { GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS' },
  }),
}));
vi.mock('../../src/shared/runtime-env', () => ({
  getHostWindow: () => ({
    fetch: vi.fn(),
    document: { getElementById: () => null },
  }),
}));
vi.mock('../../src/presentation/components/zero-layer-stable-view', () => ({
  ZeroLayerStableView_ACU: class {
    isMounted = true;
    mount = vi.fn(async () => undefined);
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
vi.mock('../../src/service/zero-layer/ordinary-context', () => ({
  bindOrdinaryZeroLayerContext_ACU: vi.fn(),
  installOrdinaryZeroLayerRequestGate_ACU: () => () => undefined,
  invalidateOrdinaryZeroLayerRequests_ACU: vi.fn(),
}));
vi.mock('../../src/shared/chat-runtime-reload-signal', () => ({
  subscribeChatRuntimeReloaded_ACU: () => () => undefined,
}));
vi.mock('../../src/service/zero-layer/bridge-config', async () => {
  const { checkpointFingerprint_ACU } = await vi.importActual<typeof import('../../src/service/zero-layer/checkpoint-payload')>(
    '../../src/service/zero-layer/checkpoint-payload',
  );
  return {
    captureBridgeConfig_ACU: () => structuredClone(mockState.bridgeConfig),
    assertBridgeConfig_ACU: (_chat: any[], expected: string) => {
      if (checkpointFingerprint_ACU(mockState.bridgeConfig) !== expected) {
        throw new Error('bridge-config-mismatch');
      }
    },
  };
});

import { HostChatSaveNotStartedError_ACU } from '../../src/data/gateways/chat-gateway';
import { createZeroLayerExitApi_ACU } from '../../src/presentation/bootstrap/api-groups/zero-layer-api';
import { captureZeroLayerTableInput_ACU, readZeroLayerBranchTableData_ACU } from '../../src/service/zero-layer/table-state';
import { checkpointTurnRef_ACU } from '../../src/service/zero-layer/checkpoint-payload';
import * as storageMode from '../../src/service/table/storage-mode';
import * as sql from '../../src/service/table/sql-table-service';
import * as fillMode from '../../src/service/fill-mode/fill-mode-chat-record';
import * as runtimeState from '../../src/service/runtime/state-manager';
import { captureExitSource_ACU } from '../../src/service/zero-layer/exit-source';
import { ZERO_LAYER_CARRIER_FIELD_ACU, ZERO_LAYER_SCHEMA_VERSION_ACU, ZeroLayerError_ACU, type ZeroLayerEnvelope_ACU, type ZeroLayerTableResult_ACU } from '../../src/service/zero-layer/model';
import { captureZeroLayerCarrier_ACU, physicalHistoryFingerprint_ACU, physicalHistorySnapshot_ACU } from '../../src/service/zero-layer/carrier-context';
import { ZeroLayerStore_ACU } from '../../src/service/zero-layer/store';
import { getZeroLayerRuntime_ACU } from '../../src/service/zero-layer/runtime';
import { pendingZeroLayerPersistence_ACU } from '../../src/service/zero-layer/persistence-state';
import { getPublishedZeroLayerPath_ACU } from '../../src/service/zero-layer/timeline';
import { validateZeroLayerEnvelope_ACU } from '../../src/service/zero-layer/validation';
import { getTableDataFingerprint_ACU } from '../../src/service/table/table-data-upgrade-audit';
import { buildBridgeContinuation_ACU } from '../../src/service/zero-layer/bridge-continuation';
import { buildBridgeSimulation_ACU } from '../../src/service/zero-layer/bridge-simulation';
import { bridgeCandidateFingerprint_ACU } from '../../src/service/zero-layer/bridge-validation';
import { checkpointFingerprint_ACU } from '../../src/service/zero-layer/checkpoint-payload';
import { ZERO_LAYER_BRIDGE_PHASES_ACU, type ZeroLayerBridgeCandidate_ACU, type ZeroLayerBridgeConfig_ACU, type ZeroLayerBridgeState_ACU } from '../../src/service/zero-layer/bridge-model';
import { bridgeSourceFingerprint_ACU } from '../../src/service/zero-layer/bridge-source';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  recoverZeroLayerAutoForPage_ACU,
  recoverZeroLayerBridgeForPage_ACU,
  recoverZeroLayerForPage_ACU,
} from '../../src/presentation/bootstrap/zero-layer-bootstrap';

function makeTable(rows: string[][]) {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_0: {
      uid: 'sheet_0',
      name: '营地成员表',
      sourceData: {},
      updateConfig: {},
      exportConfig: {},
      orderNo: 0,
      content: [['row_id', '姓名', '状态'], ...rows],
    },
  } as any;
}

describe('zero-layer anchored async table backfill', () => {
  it('inserts Turn 1 backfilled table at Turn 1 anchor even after Turn 2 already published, forward-propagates to Turn 2 & in-flight Turn 3, and ignores off-branch anchors', async () => {
    const baseTable = makeTable([['1', '林野', '开局']]);
    const t1FilledTable = makeTable([['1', '林野', '第1轮已更新'], ['2', '老陶', '修补砖窑']]);
    const t2FilledTable = makeTable([['1', '林野', '第2轮已更新'], ['2', '老陶', '修补砖窑'], ['3', '苏禾', '带来草药']]);

    for (const table of [baseTable, t1FilledTable, t2FilledTable]) {
      table.sheet_log = { ...table.sheet_0, name: '纪要表', uid: 'sheet_log', content: [
        ['row_id', '编码索引', '时间跨度', '概览', '纪要', '参与人', '召回标签'],
      ] };
    }

    mockState.chat = [{ mes: '开场白', is_user: false, is_system: false, swipe_id: 0 }];
    const fp = await physicalHistoryFingerprint_ACU(physicalHistorySnapshot_ACU(mockState.chat));

    const makeTableRes = (floorId: string, tableData: any, frontier: number, filled: string[] = []): ZeroLayerTableResult_ACU => ({
      floorId,
      tableData: structuredClone(tableData),
      completedAiFloorBySheetKey: { sheet_0: frontier },
      filledSheetKeys: filled,
    });
    const simResult = {
      schemaVersion: 1,
      floorId: '',
      ledger: null,
      fields: {
        schemaVersion: 1,
        columns: {},
      },
      archive: {
        schemaVersion: 1,
        entries: [],
      },
    } as any;

    const t1TablePlaceholder = makeTableRes('f-a1', baseTable, 1, []);
    const t2TablePlaceholder = makeTableRes('f-a2', baseTable, 1, []);

    const envelope: ZeroLayerEnvelope_ACU = {
      schemaVersion: ZERO_LAYER_SCHEMA_VERSION_ACU,
      sessionId: 'sess-1',
      carrierId: 'car-1',
      scope: { chatId: mockState.chatId, characterKey: mockState.characterKey },
      carrierSwipeId: 0,
      seedBody: '开场白',
      activationFingerprint: fp,
      activationMessageCount: 1,
      enabled: true,
      apiPresetName: 'preset-1',
      revision: 10,
      activeBranchId: 'br-main',
      branches: [
        {
          branchId: 'br-main',
          headTurnId: 't2',
          programChronicles: [{ anchorTurnId: null, batchId: 'initial', rowId: '1', sheetKey: 'sheet_log',
            row: { indexCode: 'AM0001', timeSpan: '清晨', summary: '集合', chronicleText: '广场集合',
              participants: ['林野'], recallTags: '人物:林野' } }],
        },
        {
          branchId: 'br-other',
          headTurnId: null,
        },
      ],
      turns: [
        {
          turnId: 't1',
          branchId: 'br-main',
          parentTurnId: null,
          attemptId: 'att-1',
          input: '第1轮行动',
          body: '第1轮正文已提前发布',
          phase: 'published',
          createdAt: 1000,
          updatedAt: 1000,
          userFloor: { floorId: 'f-u1', role: 'user', data: {} },
          assistantFloor: {
            floorId: 'f-a1',
            role: 'assistant',
            data: { table: t1TablePlaceholder, simulation: { ...simResult, floorId: 'f-a1' } },
          },
          requiredEffects: ['table', 'simulation'],
          effectReceipts: [
            { effectId: 'eff-t1-table', kind: 'table', status: 'durable', fingerprint: getTableDataFingerprint_ACU(t1TablePlaceholder) },
            { effectId: 'eff-t1-sim', kind: 'simulation', status: 'skipped-by-config', fingerprint: 'skip-1' },
          ],
          tableBackfillStatus: 'pending',
          tableInput: {
            chatKey: 'chat-1',
            isolationKey: '',
            storageMode: 'native',
            tableData: structuredClone(baseTable),
            templateData: structuredClone(baseTable),
            completedAiFloorBySheetKey: { sheet_0: 1 },
            autoUpdateEnabled: true,
          },
          errorCode: null,
        },
        {
          turnId: 't2',
          branchId: 'br-main',
          parentTurnId: 't1',
          attemptId: 'att-2',
          input: '第2轮行动（在t1填表完成前就已先出正文！）',
          body: '第2轮正文抢先发布',
          phase: 'published',
          createdAt: 2000,
          updatedAt: 2000,
          userFloor: { floorId: 'f-u2', role: 'user', data: {} },
          assistantFloor: {
            floorId: 'f-a2',
            role: 'assistant',
            data: { table: t2TablePlaceholder, simulation: { ...simResult, floorId: 'f-a2' } },
          },
          requiredEffects: ['table', 'simulation'],
          effectReceipts: [
            { effectId: 'eff-t2-table', kind: 'table', status: 'durable', fingerprint: getTableDataFingerprint_ACU(t2TablePlaceholder) },
            { effectId: 'eff-t2-sim', kind: 'simulation', status: 'skipped-by-config', fingerprint: 'skip-2' },
          ],
          tableBackfillStatus: 'pending',
          tableInput: {
            chatKey: 'chat-1',
            isolationKey: '',
            storageMode: 'native',
            tableData: structuredClone(baseTable),
            templateData: structuredClone(baseTable),
            completedAiFloorBySheetKey: { sheet_0: 1 },
            autoUpdateEnabled: true,
          },
          errorCode: null,
        },
        {
          turnId: 't3',
          branchId: 'br-main',
          parentTurnId: 't2',
          attemptId: 'att-3',
          input: '第3轮正在生成中',
          body: null,
          phase: 'dispatching',
          createdAt: 3000,
          updatedAt: 3000,
          userFloor: { floorId: 'f-u3', role: 'user', data: {} },
          assistantFloor: { floorId: 'f-a3', role: 'assistant', data: {} },
          requiredEffects: ['table', 'simulation'],
          effectReceipts: [],
          tableInput: {
            chatKey: 'chat-1',
            isolationKey: '',
            storageMode: 'native',
            tableData: structuredClone(baseTable),
            templateData: structuredClone(baseTable),
            completedAiFloorBySheetKey: { sheet_0: 1 },
            autoUpdateEnabled: true,
          },
          errorCode: null,
        },
      ],
    };

    validateZeroLayerEnvelope_ACU(envelope);
    mockState.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = envelope;
    const store = new ZeroLayerStore_ACU();

    // 1. 回填锚点 t1（此时 t2 已先发布、t3 正在 dispatching！）
    const res1 = await store.commitAnchoredTableBackfill('sess-1', 'br-main', {
      turnId: 't1',
      attemptId: 'att-1',
      floorId: 'f-a1',
      result: makeTableRes('f-a1', t1FilledTable, 2, ['sheet_0']),
      status: 'settled',
    });

    expect(res1.applied).toBe(true);
    expect(res1.propagatedCount).toBe(1);
    const envAfterT1 = validateZeroLayerEnvelope_ACU(res1.envelope);
    const t1After = envAfterT1.turns.find(t => t.turnId === 't1')!;
    const t2After = envAfterT1.turns.find(t => t.turnId === 't2')!;
    const t3After = envAfterT1.turns.find(t => t.turnId === 't3')!;

    expect(t1After.tableBackfillStatus).toBe('settled');
    for (const data of [(t1After.assistantFloor.data.table as ZeroLayerTableResult_ACU).tableData,
      (t2After.assistantFloor.data.table as ZeroLayerTableResult_ACU).tableData,
      t2After.tableInput!.tableData, t3After.tableInput!.tableData]) {
      expect(data.sheet_log.content[1]).toEqual(['1', 'AM0001', '清晨', '集合', '广场集合', '林野', '人物:林野']);
    }
    expect((t1After.assistantFloor.data.table as ZeroLayerTableResult_ACU).tableData.sheet_0.content.length).toBe(3);
    // t2 自动承接了 t1 的真表作为占位表与下轮填表基底（保留 t2 自己的 floorId 与 pending 状态）
    expect(t2After.tableBackfillStatus).toBe('pending');
    expect((t2After.assistantFloor.data.table as ZeroLayerTableResult_ACU).floorId).toBe('f-a2');
    expect((t2After.assistantFloor.data.table as ZeroLayerTableResult_ACU).tableData.sheet_0.content[2]).toEqual(['2', '老陶', '修补砖窑']);
    expect(t2After.tableInput?.completedAiFloorBySheetKey.sheet_0).toBe(2);
    // 在途的 t3 的 tableInput 也同步更新到最新真表！
    expect(t3After.tableInput?.tableData.sheet_0.content[2]).toEqual(['2', '老陶', '修补砖窑']);
    expect(t3After.tableInput?.completedAiFloorBySheetKey.sheet_0).toBe(2);

    // 沿已发布链读当前分支 head (=t2) 的表数据，已立刻可见 t1 回填的新行，且只剩 1 个 pending 锚点！
    const publishedAfterT1 = getPublishedZeroLayerPath_ACU(envAfterT1);
    expect((publishedAfterT1[publishedAfterT1.length - 1].assistantFloor.data.table as ZeroLayerTableResult_ACU).tableData.sheet_0.content[2]).toEqual(['2', '老陶', '修补砖窑']);
    expect(publishedAfterT1.filter(t => t.tableBackfillStatus === 'pending').length).toBe(1);

    // 2. 紧接着队列按序回填锚点 t2
    const res2 = await store.commitAnchoredTableBackfill('sess-1', 'br-main', {
      turnId: 't2',
      attemptId: 'att-2',
      floorId: 'f-a2',
      result: makeTableRes('f-a2', t2FilledTable, 3, ['sheet_0']),
      status: 'settled',
    });
    expect(res2.applied).toBe(true);
    const envAfterT2 = validateZeroLayerEnvelope_ACU(res2.envelope);
    const publishedAfterT2 = getPublishedZeroLayerPath_ACU(envAfterT2);
    expect((publishedAfterT2[publishedAfterT2.length - 1].assistantFloor.data.table as ZeroLayerTableResult_ACU).tableData.sheet_0.content[3]).toEqual(['3', '苏禾', '带来草药']);
    expect(publishedAfterT2.filter(t => t.tableBackfillStatus === 'pending').length).toBe(0);

    // 3. 幂等/防错位：对已 settled 的锚点或非活动分支锚点重复回填一律安全拒绝
    const dup = await store.commitAnchoredTableBackfill('sess-1', 'br-main', {
      turnId: 't1',
      attemptId: 'att-1',
      floorId: 'f-a1',
      result: makeTableRes('f-a1', baseTable, 1, []),
      status: 'settled',
    });
    expect(dup.applied).toBe(false);
    expect(dup.reason).toBe('anchor-not-pending');

    const wrongBranch = await store.commitAnchoredTableBackfill('sess-1', 'br-other', {
      turnId: 't2',
      attemptId: 'att-2',
      floorId: 'f-a2',
      result: makeTableRes('f-a2', baseTable, 1, []),
      status: 'settled',
    });
    expect(wrongBranch.applied).toBe(false);
    expect(wrongBranch.reason).toBe('scope-changed');
  });

  afterEach(() => {
    mockState.serverChat = null;
    mockState.saveError = null;
    mockState.computeBackfill.mockReset();
    mockState.logWarn.mockReset();
    pendingZeroLayerPersistence_ACU.clear();
  });

  async function buildSinglePendingEnvelope(chatIdSuffix: string, initialTable?: ReturnType<typeof makeTable>) {
    mockState.chatId = `chat-anchored-backfill-${chatIdSuffix}`;
    mockState.chat = [{ mes: '开场白', is_user: false, is_system: false, swipe_id: 0 }];
    const fp = await physicalHistoryFingerprint_ACU(physicalHistorySnapshot_ACU(mockState.chat));
    const baseTable = initialTable ?? makeTable([['1', '林野', '开局']]);
    const filledTable = makeTable([['1', '林野', '已回填'], ['2', '老陶', '修补完成']]);
    const placeholder: ZeroLayerTableResult_ACU = {
      floorId: 'f-a1',
      tableData: structuredClone(baseTable),
      completedAiFloorBySheetKey: { sheet_0: 1 },
      filledSheetKeys: [],
    };
    const settledResult: ZeroLayerTableResult_ACU = {
      floorId: 'f-a1',
      tableData: structuredClone(filledTable),
      completedAiFloorBySheetKey: { sheet_0: 2 },
      filledSheetKeys: ['sheet_0'],
    };
    const simResult = {
      schemaVersion: 1,
      floorId: 'f-a1',
      ledger: null,
      fields: { schemaVersion: 1, columns: {} },
      archive: { schemaVersion: 1, entries: [] },
    } as any;
    const scope = { chatId: mockState.chatId, characterKey: mockState.characterKey };
    const activationCut = {
      schemaVersion: 1 as const,
      sourceFingerprint: fp,
      messageCount: 1,
      completedAiCount: 1,
      refs: [{
        kind: 'host' as const,
        messageIndex: 0,
        swipeId: 0,
        sourceFingerprint: fp,
        scope,
      }],
    };
    const bridgeConfig: ZeroLayerBridgeConfig_ACU = {
      schemaVersion: 1,
      chatKey: mockState.chatId,
      isolationKey: '',
      storageMode: 'native',
      guideData: {},
      templateData: structuredClone(baseTable),
      settings: {
        dataIsolationEnabled: false,
        dataIsolationCode: '',
        autoUpdateEnabled: true,
        autoUpdateFrequency: 1,
        skipUpdateFloors: 0,
        autoUpdateThreshold: 0,
        updateBatchSize: 1,
      },
    };
    mockState.bridgeConfig = structuredClone(bridgeConfig);
    const bridgeContinuation = buildBridgeContinuation_ACU(mockState.chat, activationCut);
    const bridgeSimulation = buildBridgeSimulation_ACU(mockState.chat, activationCut);
    const fullCheckpoint = buildCanonicalFullCheckpoint_ACU({ createdAt: 500, reason: 'migration', data: structuredClone(baseTable) }).checkpoint!;
    const bridgeCandidate: ZeroLayerBridgeCandidate_ACU = {
      schemaVersion: 1,
      table: {
        input: {
          chatKey: mockState.chatId,
          isolationKey: '',
          storageMode: 'native',
          tableData: structuredClone(baseTable),
          templateData: structuredClone(baseTable),
          completedAiFloorBySheetKey: { sheet_0: 1 },
          autoUpdateEnabled: true,
          scheduling: {
            autoUpdateFrequency: 1,
            skipUpdateFloors: 0,
            autoUpdateThreshold: 0,
            updateBatchSize: 1,
          },
        },
        payload: fullCheckpoint,
      },
      continuation: bridgeContinuation.state,
      simulation: bridgeSimulation.state,
      simulationHostCompletion: bridgeSimulation.hostCompletion,
      availability: {
        table: 'pristine',
        continuation: bridgeContinuation.availability,
        simulation: bridgeSimulation.availability,
      },
      fingerprint: '',
    };
    bridgeCandidate.fingerprint = bridgeCandidateFingerprint_ACU(bridgeCandidate);
    const bridgeSourceFp = bridgeSourceFingerprint_ACU(mockState.chat);
    const reconciledBridge: ZeroLayerBridgeState_ACU = {
      schemaVersion: 1,
      migrationId: `mig-${chatIdSuffix}`,
      phase: 'reconciled',
      sourceRevision: 1,
      sourceFingerprint: bridgeSourceFp,
      createdAt: 500,
      config: bridgeConfig,
      configFingerprint: checkpointFingerprint_ACU(bridgeConfig),
      activationCut,
      normalizedFingerprint: bridgeCandidate.fingerprint,
      candidate: bridgeCandidate,
      receipts: ZERO_LAYER_BRIDGE_PHASES_ACU.map((phase, index) => ({
        phase,
        sourceRevision: index + 1,
        sourceFingerprint: bridgeSourceFp,
        normalizedFingerprint: index === 0 ? null : bridgeCandidate.fingerprint,
      })),
    };
    const envelope: ZeroLayerEnvelope_ACU = {
      schemaVersion: ZERO_LAYER_SCHEMA_VERSION_ACU,
      sessionId: `sess-${chatIdSuffix}`,
      carrierId: `car-${chatIdSuffix}`,
      scope,
      carrierSwipeId: 0,
      seedBody: '开场白',
      activationFingerprint: fp,
      activationMessageCount: 1,
      enabled: true,
      apiPresetName: 'preset-1',
      revision: 10,
      activeBranchId: 'br-main',
      branches: [{
        branchId: 'br-main',
        headTurnId: 't1',
        bridge: reconciledBridge,
        continuation: structuredClone(bridgeContinuation.state),
        simulation: structuredClone(bridgeSimulation.state),
      }],
      turns: [
        {
          turnId: 't1',
          branchId: 'br-main',
          parentTurnId: null,
          attemptId: 'att-1',
          input: '第1轮行动',
          body: '第1轮正文已发布',
          phase: 'published',
          createdAt: 1000,
          updatedAt: 1000,
          userFloor: { floorId: 'f-u1', role: 'user', data: {} },
          assistantFloor: {
            floorId: 'f-a1',
            role: 'assistant',
            data: { table: placeholder, simulation: simResult },
          },
          requiredEffects: ['table', 'simulation'],
          effectReceipts: [
            { effectId: 'eff-t1-table', kind: 'table', status: 'durable', fingerprint: getTableDataFingerprint_ACU(placeholder) },
            { effectId: 'eff-t1-sim', kind: 'simulation', status: 'skipped-by-config', fingerprint: 'skip-1' },
          ],
          tableBackfillStatus: 'pending',
          tableInput: {
            chatKey: mockState.chatId,
            isolationKey: '',
            storageMode: 'native',
            tableData: structuredClone(baseTable),
            templateData: structuredClone(baseTable),
            completedAiFloorBySheetKey: { sheet_0: 1 },
            autoUpdateEnabled: true,
          },
          errorCode: null,
        },
      ],
    };
    validateZeroLayerEnvelope_ACU(envelope);
    mockState.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = envelope;
    mockState.serverChat = structuredClone(mockState.chat);
    return { envelope, settledResult };
  }

  describe('分支程序纪要提交', () => {
    const api = createZeroLayerExitApi_ACU();
    const originalIdentity = runtimeState.currentChatFileIdentifier_ACU;
    afterEach(() => {
      vi.restoreAllMocks();
      runtimeState._set_currentChatFileIdentifier_ACU(originalIdentity);
    });
    async function prepare() {
      const data = makeTable([]);
      data.sheet_0.name = '纪要表';
      data.sheet_0.content = [
        ['row_id', '编码索引', '时间跨度', '概览', '纪要', '重要对话', '参与人', '召回标签'],
        ['7', 'AM0001', '昨天', '开局', '初到废土', '', '老林', '人物:老林'],
      ];
      const { envelope } = await buildSinglePendingEnvelope('program', data);
      runtimeState._set_currentChatFileIdentifier_ACU(mockState.chatId);
      vi.spyOn(runtimeState, 'getCurrentIsolationKey_ACU').mockReturnValue('');
      vi.spyOn(storageMode, 'getCurrentStorageMode').mockReturnValue('native');
      vi.spyOn(sql, 'captureSqlTableApplyScope_ACU').mockReturnValue({ templateDataWithRows: data } as any);
      vi.spyOn(fillMode, 'resolveCurrentChatFillMode_ACU').mockReturnValue({ mode: 'hybrid_algo', recordStatus: 'recorded',
        preferences: { preferences: { hybridAlgo: { resultCount: 30 } } } } as any);
      envelope.branches[0].headTurnId = null;
      const sim = envelope.branches[0].simulation!;
      envelope.turns[0].assistantFloor.data.simulation = {
        schemaVersion: 1, outcome: 'skipped-by-config', summary: '', ledger: null, projection: null,
        ref: { sessionId: envelope.sessionId, branchId: 'br-main', turnId: 't1', attemptId: 'att-1', floorId: 'f-a1' },
        fields: sim.fields, archive: sim.archive,
      };
      envelope.turns[0].phase = 'effects-durable';
      delete envelope.turns[0].tableBackfillStatus;
      mockState.serverChat = structuredClone(mockState.chat);
      const store = new ZeroLayerStore_ACU();
      const published = await store.commit({ type: 'transition-turn', phase: 'published',
        turnId: 't1', attemptId: 'att-1' }, envelope.revision);
      const request = { expectedSessionId: published.sessionId, expectedBranchId: published.activeBranchId,
        expectedHeadTurnId: 't1', expectedRevision: published.revision, batchId: 'ledger:2-17',
        row: { indexCode: 'AM0002', timeSpan: '今天', summary: '相遇', chronicleText: '在旧诊所遇到阿青',
          participants: ['阿青', '老林'], recallTags: '人物:阿青,老林 | 主题:相遇 | 重要度:high | 伏笔:无' } };
      return { store, published, request };
    }
    it('保存后立即可读、召回命中、下一回合继承，重复提交不增修订；退出携带当前纪要', async () => {
      const { request, store, published } = await prepare();
      const results = await Promise.all([api.appendZeroLayerChronicle(request), api.appendZeroLayerChronicle(request)]);
      expect(results).toEqual([false, true].map(duplicate => ({ ok: true, value: {
        duplicate, indexCode: 'AM0002', revision: published.revision + 1 } })));
      const saved = (await store.read())!;
      expect(saved.turns).toEqual(published.turns);
      const input = captureZeroLayerTableInput_ACU(saved, mockState.chat);
      expect(input.tableData.sheet_0.content[2]).toEqual(['8', 'AM0002', '今天', '相遇', '在旧诊所遇到阿青', '', '阿青、老林', request.row.recallTags]);
      expect(readZeroLayerBranchTableData_ACU(saved)).toEqual(input.tableData);
      expect(await api.recallZeroLayerChronicles({ query: '诊所', participants: ['阿青'] })).toEqual({ ok: true,
        value: { text: expect.stringContaining('遇到阿青'), rows: [{ indexCode: 'AM0002', participants: ['阿青', '老林'] }] } });
      const disabled = await store.commit({ type: 'set-enabled', enabled: false }, saved.revision);
      const exit = captureExitSource_ACU(disabled, mockState.chat, { expectedRevision: disabled.revision,
        head: checkpointTurnRef_ACU(disabled, disabled.turns[0]), target: disabled.branches[0].bridge!.activationCut.refs[0] } as any);
      expect(exit.table.tableData).toEqual(input.tableData);
    });
    it('从共享 head 分叉只继承可见批次，回退到开场消失，切回原分支恢复', async () => {
      const { request, store } = await prepare();
      expect((await api.appendZeroLayerChronicle(request)).ok).toBe(true);
      const saved = (await store.read())!;
      const fork = await store.commit({ type: 'fork-branch', branchId: 'sibling',
        head: checkpointTurnRef_ACU(saved, saved.turns[0]) }, saved.revision);
      expect(readZeroLayerBranchTableData_ACU(fork).sheet_0.content).toHaveLength(3);
      expect(await api.appendZeroLayerChronicle(request)).toMatchObject({ error: { code: 'scope-changed' } });
      const rolled = await store.commit({ type: 'fork-branch', branchId: 'before', head: null }, fork.revision);
      expect(readZeroLayerBranchTableData_ACU(rolled).sheet_0.content).toHaveLength(2);
      const original = await store.commit({ type: 'select-branch', branchId: 'br-main' }, rolled.revision);
      expect(readZeroLayerBranchTableData_ACU(original).sheet_0.content).toHaveLength(3);
    });
    it('拒绝过期、无效、冲突和待回填写入，损坏字段不当空集', async () => {
      const { request, store, published } = await prepare();
      const append = api.appendZeroLayerChronicle;
      expect(await append({ ...request, expectedRevision: 0 })).toMatchObject({ error: { code: 'revision-conflict' } });
      expect(await append({ ...request, row: { ...request.row, recallTags: '无' } })).toMatchObject({ error: { code: 'invalid-chronicle' } });
      expect(await append({ ...request, row: { ...request.row, indexCode: 'AM0001' } })).toMatchObject({ error: { code: 'index-conflict' } });
      expect(await append(request)).toMatchObject({ ok: true });
      expect(await append({ ...request, row: { ...request.row, summary: '不同内容' } })).toMatchObject({ error: { code: 'batch-conflict' } });
      const broken = (await store.read())!;
      broken.branches[0].programChronicles![0].anchorTurnId = 'unreachable';
      expect(() => validateZeroLayerEnvelope_ACU(broken)).toThrow(/程序纪要/);
      published.turns[0].tableBackfillStatus = 'pending';
      mockState.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = published;
      mockState.serverChat = structuredClone(mockState.chat);
      expect(await append(request)).toMatchObject({ error: { code: 'effects-pending' } });
    });
    it('保存未开始与结果未知均不报成功，未知状态下不允许重试写入', async () => {
      const { request, store, published } = await prepare();
      mockState.saveError = new HostChatSaveNotStartedError_ACU('未开始');
      expect(await api.appendZeroLayerChronicle(request)).toMatchObject({ error: { code: 'persist-failed' } });
      expect((await store.read())!.revision).toBe(published.revision);
      mockState.saveError = new Error('断线');
      expect(await api.appendZeroLayerChronicle(request)).toMatchObject({ error: { code: 'persist-unknown' } });
      mockState.saveError = null;
      expect(await api.appendZeroLayerChronicle(request)).toMatchObject({ error: { code: 'persist-unknown' } });
    });
  });

  it('keeps the material snapshot valid after actual publication and anchored backfill', async () => {
    const { envelope, settledResult } = await buildSinglePendingEnvelope('published-material');
    envelope.branches[0].headTurnId = null;
    envelope.turns[0].phase = 'effects-durable';
    mockState.serverChat = structuredClone(mockState.chat);
    const store = new ZeroLayerStore_ACU();
    const published = await store.commit({ type: 'transition-turn', phase: 'published',
      turnId: 't1', attemptId: 'att-1' }, envelope.revision);
    const snapshot = published.turns[0].publishedMaterials!;
    expect(snapshot.table).not.toEqual(settledResult);
    const result = await store.commitAnchoredTableBackfill(published.sessionId, published.activeBranchId, {
      turnId: 't1', attemptId: 'att-1', floorId: 'f-a1', result: settledResult, status: 'settled',
    });
    expect(result.applied).toBe(true);
    const saved = await store.read();
    expect(saved!.turns[0].publishedMaterials).toMatchObject({
      table: settledResult, continuation: snapshot.continuation, simulation: snapshot.simulation,
      sourceRevision: snapshot.sourceRevision,
    });
  });

  it('enables a reconciled bridge after chat[0] receives database scoped config', async () => {
    const { envelope } = await buildSinglePendingEnvelope('enable-after-scoped-config');
    envelope.enabled = false;
    mockState.chat[0].TavernDB_ACU_ScopedConfig = {
      fillModeByIsolationKey: { '': { mode: 'llm', recordedAt: 2000 } },
    };

    const store = new ZeroLayerStore_ACU();
    const enabled = await store.commit({ type: 'set-enabled', enabled: true }, envelope.revision);

    expect(enabled.enabled).toBe(true);
    expect((mockState.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] as ZeroLayerEnvelope_ACU).enabled).toBe(true);
    expect((mockState.serverChat![0][ZERO_LAYER_CARRIER_FIELD_ACU] as ZeroLayerEnvelope_ACU).enabled).toBe(true);
  });

  it('halts scheduleTableBackfill cleanly on committed.reason === persist-unknown without looping, then resumes to settled after recoverZeroLayerAutoForPage_ACU', async () => {
    const { envelope, settledResult } = await buildSinglePendingEnvelope('persist-unknown-auto');
    const runtime = getZeroLayerRuntime_ACU();
    const ctx = captureZeroLayerCarrier_ACU();

    // 模拟在 computeAnchoredTableBackfill_ACU 计算期间，另一个写入口触发了 persist-unknown
    mockState.computeBackfill.mockImplementationOnce(async () => {
      pendingZeroLayerPersistence_ACU.set(ctx.key, {
        before: structuredClone(envelope),
        candidate: structuredClone(envelope),
        source: ctx.source,
      });
      return { result: settledResult };
    }).mockImplementation(async () => ({ result: settledResult }));

    runtime.scheduleTableBackfill();

    // 显式识别 persist-unknown 并记录告警后干净中止，不会重试进入第二轮 computeBackfill
    await vi.waitFor(() => {
      expect(mockState.logWarn).toHaveBeenCalled();
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(mockState.computeBackfill).toHaveBeenCalledTimes(1);
    // 仍处于 fail-closed 的 persist-unknown，且锚点仍为 pending
    expect(() => runtime.store.readSnapshot()).toThrowError(ZeroLayerError_ACU);
    expect((mockState.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] as ZeroLayerEnvelope_ACU).turns[0].tableBackfillStatus).toBe('pending');

    // 执行 recoverZeroLayerAutoForPage_ACU：回读成功解除 persist-unknown 后，自动重排并回填至 settled
    const recovered = await recoverZeroLayerAutoForPage_ACU();
    expect(recovered.ok).toBe(true);

    await vi.waitFor(() => {
      const latest = runtime.store.readSnapshot();
      expect(latest?.turns[0].tableBackfillStatus).toBe('settled');
    });
    const finalEnv = runtime.store.readSnapshot()!;
    expect((finalEnv.turns[0].assistantFloor.data.table as ZeroLayerTableResult_ACU).tableData.sheet_0.content[2]).toEqual(['2', '老陶', '修补完成']);
    expect(mockState.computeBackfill).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['recoverZeroLayerForPage_ACU', () => recoverZeroLayerForPage_ACU()],
    ['recoverZeroLayerBridgeForPage_ACU', () => recoverZeroLayerBridgeForPage_ACU()],
  ])('halts when commitAnchoredTableBackfill throws persist-unknown and automatically settles pending backfill after %s', async (label, runRecover) => {
    const { settledResult } = await buildSinglePendingEnvelope(`persist-throw-${label}`);
    const runtime = getZeroLayerRuntime_ACU();

    mockState.computeBackfill.mockImplementation(async () => ({ result: settledResult }));
    // 首次持久化保存失败，使 ZeroLayerStore 进入 persist-unknown
    mockState.saveError = new Error('network-save-timeout');

    runtime.scheduleTableBackfill();
    await vi.waitFor(() => {
      expect(mockState.logWarn).toHaveBeenCalled();
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(mockState.computeBackfill).toHaveBeenCalledTimes(1);
    expect(() => runtime.store.readSnapshot()).toThrowError(ZeroLayerError_ACU);

    // 宿主保存恢复正常后执行对应 recover 入口，自动重排 pending 回填至 settled
    mockState.saveError = null;
    await runRecover();

    await vi.waitFor(() => {
      const latest = runtime.store.readSnapshot();
      expect(latest?.turns[0].tableBackfillStatus).toBe('settled');
    });
    expect(mockState.computeBackfill).toHaveBeenCalledTimes(2);
  });
});
