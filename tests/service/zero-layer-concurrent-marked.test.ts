import { describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  chat: [] as Record<string, unknown>[],
  chatId: 'chat-concurrent-1',
  characterKey: 'char-concurrent-1',
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => mockState.chat,
  readChatFromHostStrict_ACU: async () => structuredClone(mockState.chat),
  saveChatToHostStrict_ACU: async () => undefined,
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
vi.mock('../../src/service/zero-layer/table-state', () => ({
  captureZeroLayerTableInput_ACU: () => ({
    chatKey: 'chat-concurrent-1',
    isolationKey: '',
    storageMode: 'native',
    tableData: { mate: { type: 'chatSheets', version: 1 } },
    templateData: { mate: { type: 'chatSheets', version: 1 } },
    completedAiFloorBySheetKey: {},
    autoUpdateEnabled: true,
  }),
}));

import { ZERO_LAYER_CARRIER_FIELD_ACU, ZERO_LAYER_SCHEMA_VERSION_ACU, type ZeroLayerEnvelope_ACU } from '../../src/service/zero-layer/model';
import { physicalHistoryFingerprint_ACU, physicalHistorySnapshot_ACU } from '../../src/service/zero-layer/carrier-context';
import { ZeroLayerSession_ACU } from '../../src/service/zero-layer/session';
import { ZeroLayerStore_ACU } from '../../src/service/zero-layer/store';
import { emptyZeroLayerContinuation_ACU } from '../../src/service/zero-layer/continuation-store';
import { emptyZeroLayerSimulation_ACU } from '../../src/service/zero-layer/simulation-store';
import { getPublishedZeroLayerPath_ACU } from '../../src/service/zero-layer/timeline';
import { validateZeroLayerEnvelope_ACU } from '../../src/service/zero-layer/validation';

describe('zero-layer concurrent marked-turn commit', () => {
  it('commits multiple prepared turns atomically onto the latest headTurnId without losing any turn or breaking envelope validation', async () => {
    mockState.chat = [{ mes: '序幕：风雪中的旧哨站', is_user: false, is_system: false, swipe_id: 0 }];
    const fp = await physicalHistoryFingerprint_ACU(physicalHistorySnapshot_ACU(mockState.chat));

    const initialEnvelope: ZeroLayerEnvelope_ACU = {
      schemaVersion: ZERO_LAYER_SCHEMA_VERSION_ACU,
      sessionId: 'sess-concurrent-1',
      carrierId: 'car-concurrent-1',
      scope: { chatId: mockState.chatId, characterKey: mockState.characterKey },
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
        headTurnId: null,
        continuation: emptyZeroLayerContinuation_ACU(),
        simulation: emptyZeroLayerSimulation_ACU(),
      }],
      turns: [],
      checkpoints: [],
      summary: { schemaVersion: 1, content: '', coveredThroughTurnId: null, updatedAt: 1 },
      plot: { schemaVersion: 1, latest: null, updatedAt: 1 },
      bridge: { schemaVersion: 1, latest: null, updatedAt: 1 },
    };
    mockState.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = structuredClone(initialEnvelope);

    const store = new ZeroLayerStore_ACU();
    const settledTurnIds: string[] = [];
    const session = new ZeroLayerSession_ACU(store, async (envelope, turnId, attemptId) => {
      settledTurnIds.push(turnId);
      const t = envelope.turns.find(item => item.turnId === turnId && item.attemptId === attemptId);
      expect(t).toBeTruthy();
      let cur = await store.commit({
        type: 'record-effect',
        turnId,
        attemptId,
        receipt: { effectId: `${turnId}:table`, kind: 'table', status: 'durable', fingerprint: `fp-t-${turnId}` },
        userData: {},
        assistantData: {
          table: {
            floorId: t!.assistantFloor.floorId,
            tableData: { mate: { type: 'chatSheets', version: 1 } },
            completedAiFloorBySheetKey: {},
            filledSheetKeys: [],
          },
        },
        tableBackfillStatus: 'pending',
      }, envelope.revision);
      await store.commit({
        type: 'record-effect',
        turnId,
        attemptId,
        receipt: { effectId: `${turnId}:simulation`, kind: 'simulation', status: 'skipped-by-config', fingerprint: `fp-s-${turnId}` },
        userData: {},
        assistantData: {},
      }, cur.revision);
    });

    // Simulate two concurrent marked turns finishing out of order (event pregen finishes first, then expedition)
    const first = await session.commitPreparedTurn(
      '[营地沉浸事件·开篇预生成] 围墙西侧传来急促敲门声',
      '[igs-scene:旧哨站内院|黄昏|阴云] 围墙外传来急促的拍门声。',
      {
        requiredEffects: ['table'],
        expectedSessionId: 'sess-concurrent-1',
        expectedBranchId: 'br-main',
      },
    );

    const second = await session.commitPreparedTurn(
      '[主角带队探险] 前往废弃五金店搜刮物资',
      '[igs-scene:废弃五金店|黄昏|风沙] 卷帘门半掩着，铁锈味扑面而来。',
      {
        requiredEffects: ['table'],
        expectedSessionId: 'sess-concurrent-1',
        expectedBranchId: 'br-main',
      },
    );

    expect(first.turnId).not.toBe(second.turnId);
    expect(settledTurnIds).toEqual([first.turnId, second.turnId]);

    const finalEnvelope = await store.read();
    expect(finalEnvelope).toBeTruthy();
    expect(() => validateZeroLayerEnvelope_ACU(finalEnvelope!)).not.toThrow();

    const path = getPublishedZeroLayerPath_ACU(finalEnvelope!);
    expect(path.map(t => t.turnId)).toEqual([first.turnId, second.turnId]);
    expect(path[0].parentTurnId).toBeNull();
    expect(path[1].parentTurnId).toBe(first.turnId);
    expect(path[0].phase).toBe('published');
    expect(path[1].phase).toBe('published');
    // Physical chat array stays strictly at 1 message!
    expect(mockState.chat.length).toBe(1);
  });

  it('rejects commitPreparedTurn when expectedSessionId mismatches (scope isolation guard)', async () => {
    mockState.chat = [{ mes: '序幕', is_user: false, is_system: false, swipe_id: 0 }];
    const fp = await physicalHistoryFingerprint_ACU(physicalHistorySnapshot_ACU(mockState.chat));
    const env: ZeroLayerEnvelope_ACU = {
      schemaVersion: ZERO_LAYER_SCHEMA_VERSION_ACU,
      sessionId: 'sess-A',
      carrierId: 'car-A',
      scope: { chatId: mockState.chatId, characterKey: mockState.characterKey },
      carrierSwipeId: 0,
      seedBody: '序幕',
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
      checkpoints: [],
      summary: { schemaVersion: 1, content: '', coveredThroughTurnId: null, updatedAt: 1 },
      plot: { schemaVersion: 1, latest: null, updatedAt: 1 },
      bridge: { schemaVersion: 1, latest: null, updatedAt: 1 },
    };
    mockState.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = structuredClone(env);
    const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
    await expect(session.commitPreparedTurn('测试输入', '测试正文', { expectedSessionId: 'sess-WRONG' }))
      .rejects.toThrow('回写时会话已切换');
  });
});
