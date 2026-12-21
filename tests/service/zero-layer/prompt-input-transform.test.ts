import { afterEach, describe, expect, it } from 'vitest';
import {
  clearZeroLayerPromptInputTransformsForTest_ACU,
  projectZeroLayerPromptInput_ACU,
  registerZeroLayerPromptInputTransform_ACU,
} from '../../../src/service/zero-layer/prompt-input-transform';
import { projectZeroLayerPromptHistory_ACU } from '../../../src/service/zero-layer/timeline';
import { buildZeroLayerWorldInfoScanText_ACU } from '../../../src/service/zero-layer/world-info-scan';

describe('zero-layer prompt input transform (business-agnostic)', () => {
  afterEach(() => {
    clearZeroLayerPromptInputTransformsForTest_ACU();
  });

  it('chains transforms in registration order, isolates errors, and unregisters idempotently', () => {
    const off1 = registerZeroLayerPromptInputTransform_ACU(({ raw }) => raw.replace(/<opaque>[\s\S]*?<\/opaque>/g, '[BRIEF]'));
    const offBad = registerZeroLayerPromptInputTransform_ACU(() => { throw new Error('boom'); });
    const offEmpty = registerZeroLayerPromptInputTransform_ACU(() => '   ');
    const off2 = registerZeroLayerPromptInputTransform_ACU(({ raw, phase }) => `${raw} (${phase})`);

    const projected = projectZeroLayerPromptInput_ACU('Hello <opaque>{"ops":[1,2,3]}</opaque>', {
      sessionId: 's1',
      branchId: 'main',
      turnId: 't1',
      phase: 'current',
    });
    expect(projected).toBe('Hello [BRIEF] (current)');

    off2();
    off2(); // idempotent
    offBad();
    offEmpty();
    expect(projectZeroLayerPromptInput_ACU('Hello <opaque>x</opaque>', {
      sessionId: 's1',
      branchId: 'main',
      phase: 'history',
    })).toBe('Hello [BRIEF]');

    off1();
    expect(projectZeroLayerPromptInput_ACU('Hello <opaque>x</opaque>', {
      sessionId: 's1',
      branchId: 'main',
      phase: 'history',
    })).toBe('Hello <opaque>x</opaque>');
  });

  it('projects logical user history & world-info scan without mutating stored turn.input', () => {
    const rawStored = '继续探索\n<meta>{"huge":[1,2,3]}</meta>';
    const off = registerZeroLayerPromptInputTransform_ACU(({ raw }) => raw.replace(/<meta>[\s\S]*?<\/meta>/g, '【摘要】').trim());
    try {
      const snapshot = {
        scope: { chatId: 'c1', carrierId: 'm0', carrierSwipeId: 0 },
        sessionId: 's1',
        revision: 1,
        branchId: 'main',
        headTurnId: 't1',
        completedAiCount: 1,
        floors: [
          {
            ref: { kind: 'logical' as const, sessionId: 's1', branchId: 'main', turnId: 't1', floorId: 'f1', role: 'user' as const },
            role: 'user' as const,
            body: rawStored,
            aiOrdinal: null,
            data: {},
          },
          {
            ref: { kind: 'logical' as const, sessionId: 's1', branchId: 'main', turnId: 't1', floorId: 'f2', role: 'assistant' as const },
            role: 'assistant' as const,
            body: 'AI正文',
            aiOrdinal: 1,
            data: {},
          },
        ],
      };
      const projectedHistory = projectZeroLayerPromptHistory_ACU(snapshot, '新输入\n<meta>{"ops":[]}</meta>');
      expect(projectedHistory[0].mes).toBe('继续探索\n【摘要】');
      expect(projectedHistory[1].mes).toBe('AI正文');
      expect(projectedHistory[2].mes).toBe('新输入\n【摘要】');
      // Original stored snapshot untouched
      expect(snapshot.floors[0].body).toBe(rawStored);

      const envelope = {
        schemaVersion: 1 as const,
        sessionId: 's1',
        scope: { chatId: 'c1', characterKey: 'char1' },
        carrierId: 'm0',
        carrierSwipeId: 0,
        seedBody: '开场白',
        activationFingerprint: 'fp1',
        activationMessageCount: 1,
        enabled: true,
        apiPresetName: '',
        revision: 2,
        activeBranchId: 'main',
        branches: [{ branchId: 'main', headTurnId: 't2' }],
        turns: [
          {
            turnId: 't1',
            branchId: 'main',
            parentTurnId: null,
            attemptId: 'a1',
            input: rawStored,
            body: '第一轮正文',
            phase: 'published' as const,
            createdAt: 1000,
            updatedAt: 1000,
            userFloor: { floorId: 'f1u', role: 'user' as const, data: {} },
            assistantFloor: { floorId: 'f1a', role: 'assistant' as const, data: {} },
            requiredEffects: [],
            effectReceipts: [],
            errorCode: null,
          },
          {
            turnId: 't2',
            branchId: 'main',
            parentTurnId: 't1',
            attemptId: 'a2',
            input: rawStored,
            body: '第二轮正文',
            phase: 'published' as const,
            createdAt: 2000,
            updatedAt: 2000,
            userFloor: { floorId: 'f2u', role: 'user' as const, data: {} },
            assistantFloor: { floorId: 'f2a', role: 'assistant' as const, data: {} },
            requiredEffects: [],
            effectReceipts: [],
            errorCode: null,
          },
        ],
      };
      const scanText = buildZeroLayerWorldInfoScanText_ACU(envelope, 2);
      expect(scanText).not.toContain('"huge"');
      expect(scanText).toContain('【摘要】');
      // Original stored envelope turns untouched
      expect(envelope.turns[0].input).toBe(rawStored);
      expect(envelope.turns[1].input).toBe(rawStored);
    } finally {
      off();
    }
  });
});
