import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildDefaultContinuationSettings_ACU,
  CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V17_ACU,
  CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V27_ACU,
  CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V40_ACU,
  CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V50_ACU,
  CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V53_ACU,
} from '../../../src/service/continuation/defaults';
import { ContinuationValidationError_ACU, type ContinuationEnvelope_ACU } from '../../../src/service/continuation/model';
import {
  FirstFloorContinuationStore_ACU,
  buildMigratedContinuationEnvelope_ACU,
  buildLegacyContinuationMigration_ACU,
  stripLegacyContinuationLoopFields_ACU,
  renameApiPresetReferencesInContinuationSettings_ACU,
  clearApiPresetReferencesInContinuationSettings_ACU,
} from '../../../src/service/continuation/continuation-store';
import { _set_SillyTavern_API_ACU } from '../../../src/shared/host-api';

function buildEnvelope_ACU(): ContinuationEnvelope_ACU {
  return { schemaVersion: 1, settings: buildDefaultContinuationSettings_ACU(), activeTask: null };
}

function buildRunningEnvelope_ACU(): ContinuationEnvelope_ACU {
  const envelope = buildEnvelope_ACU();
  envelope.activeTask = {
    taskId: 'task-1',
    originInstruction: '推进剧情',
    status: 'running',
    createdAt: 1,
    updatedAt: 2,
    runStartedAt: 1,
    deadlineAt: null,
    runStageCount: 1,
    activeStageId: 'stage-1',
    stages: [{
      stageId: 'stage-1',
      stageNumber: 1,
      status: 'running',
      chronicleStartCount: 0,
      chronicleEndCount: null,
      chronicleAddedCount: null,
      chronicleRange: null,
      activeRevision: 1,
      revisions: [{
        revision: 1,
        createdAt: 1,
        reason: 'initial',
        replanInstruction: '',
        frozen: true,
        outline: {
          schemaVersion: 1,
          title: '阶段',
          goal: '目标',
          totalTurns: 6,
          nodes: [{ id: 'node-1', title: '节点', goal: '节点目标', suggestedTurns: 6, turns: Array.from({ length: 6 }, (_, index) => ({ id: `turn-${index + 1}`, goal: `轮次 ${index + 1}` })) }],
        },
      }],
      activeNodeIndex: 0,
      activeTurnIndex: 0,
      completedTurns: 0,
    }],
    timeline: [],
    stopReason: null,
    lastError: null,
  };
  return envelope;
}

function expectCode_ACU(action: () => Promise<unknown>, code: string) {
  return expect(action()).rejects.toMatchObject({ error: { code } } satisfies Partial<ContinuationValidationError_ACU>);
}

describe('FirstFloorContinuationStore_ACU', () => {
  beforeEach(() => {
    _set_SillyTavern_API_ACU(undefined);
  });

  it('persists only the first-floor continuation field after host save', async () => {
    const chat: any[] = [{}];
    const chatMetadata = { untouched: true };
    const saveChat = vi.fn().mockResolvedValue(undefined);
    _set_SillyTavern_API_ACU({ chat, chatMetadata, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat } as any);

    const store = new FirstFloorContinuationStore_ACU();
    const candidate = buildEnvelope_ACU();
    await store.replaceAtomically(candidate);

    expect(saveChat).toHaveBeenCalledTimes(1);
    expect(chat[0]._qrf_continuation).toEqual(candidate);
    expect(chatMetadata).toEqual({ untouched: true });
    expect(store.read()).toEqual(candidate);
  });

  it('rejects corrupted raw snapshots without replacing them', () => {
    const chat: any[] = [{ _qrf_continuation: { schemaVersion: 1, settings: undefined, activeTask: null } }];
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    const store = new FirstFloorContinuationStore_ACU();
    expect(() => store.read()).toThrow(ContinuationValidationError_ACU);
    try { store.read(); } catch (error) {
      expect((error as ContinuationValidationError_ACU).error.code).toBe('CONTINUATION_ENVELOPE_INVALID');
    }
    expect(chat[0]._qrf_continuation.settings).toBeUndefined();
  });

  it('fails closed on unknown persisted task states', () => {
    const invalid = buildRunningEnvelope_ACU() as any;
    invalid.activeTask.status = 'unknown_running_state';
    const chat: any[] = [{ _qrf_continuation: invalid }];
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    expect(() => new FirstFloorContinuationStore_ACU().read()).toThrow(ContinuationValidationError_ACU);
    try { new FirstFloorContinuationStore_ACU().read(); } catch (error) {
      expect((error as ContinuationValidationError_ACU).error.code).toBe('CONTINUATION_ENVELOPE_INVALID');
    }
    expect(chat[0]._qrf_continuation.activeTask.status).toBe('unknown_running_state');
  });

  it('normalizes a missing stage budget baseline from schema v1 and rejects invalid explicit baselines', async () => {
    const legacy = buildRunningEnvelope_ACU();
    const chat: any[] = [{ _qrf_continuation: legacy }];
    const saveChat = vi.fn().mockResolvedValue(undefined);
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat } as any);

    const store = new FirstFloorContinuationStore_ACU();
    const restored = store.readPersisted()!;
    expect(restored.activeTask?.stageBudgetBaseCount).toBe(0);
    expect(chat[0]._qrf_continuation.activeTask.stageBudgetBaseCount).toBeUndefined();

    await store.replaceAtomically(restored, { chatIdentity: 'chat-a' });
    expect(saveChat).toHaveBeenCalledOnce();
    expect(chat[0]._qrf_continuation.activeTask.stageBudgetBaseCount).toBe(0);

    for (const stageBudgetBaseCount of [-1, 0.5, 2]) {
      const invalid = buildRunningEnvelope_ACU() as any;
      invalid.activeTask.stageBudgetBaseCount = stageBudgetBaseCount;
      _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: invalid }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);
      expect(() => new FirstFloorContinuationStore_ACU().readPersisted()).toThrow(ContinuationValidationError_ACU);
    }

    const current = buildRunningEnvelope_ACU();
    current.activeTask!.stageBudgetBaseCount = 1;
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: current }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);
    expect(new FirstFloorContinuationStore_ACU().readPersisted()?.activeTask?.stageBudgetBaseCount).toBe(1);
  });

  it('fails closed on persisted prompt segments with an unsupported role or empty content', () => {
    const invalidRole = buildEnvelope_ACU() as any;
    invalidRole.settings.outlinePrompt = [{ role: 'tool', content: 'invalid', deletable: true }];
    const invalidContent = buildEnvelope_ACU() as any;
    invalidContent.settings.agentPrompts.main = [{ role: 'user', content: '   ', deletable: true }];

    for (const envelope of [invalidRole, invalidContent]) {
      const chat: any[] = [{ _qrf_continuation: envelope }];
      _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);
      expect(() => new FirstFloorContinuationStore_ACU().read()).toThrow(ContinuationValidationError_ACU);
    }
  });

  it('旧自动修复配置可读取但不执行修复，成功保存后退役字段不落盘', async () => {
    const legacy = buildEnvelope_ACU() as any;
    legacy.settings.workflow = { autoFixEnabled: false, autoFixMaxAttempts: 3, reviseLimit: 2, repairMaxExtraReads: 2 };
    const chat: any[] = [{ _qrf_continuation: legacy }];
    const saveChat = vi.fn().mockResolvedValue(undefined);
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-legacy-repair', getCurrentChatId: () => 'chat-legacy-repair', saveChat } as any);
    const store = new FirstFloorContinuationStore_ACU();
    expect(store.read()?.settings.workflow).toEqual({ reviseLimit: 2 });
    expect(chat[0]._qrf_continuation.settings.workflow.autoFixEnabled).toBe(false);
    expect(saveChat).not.toHaveBeenCalled();
    await store.updateAtomically(current => ({ ...current!, settings: { ...current!.settings, workflow: { reviseLimit: 4 } } }));
    expect(chat[0]._qrf_continuation.settings.workflow).toEqual({ reviseLimit: 4 });
    expect(saveChat).toHaveBeenCalledOnce();
  });

  it('backfills default per-role channels for envelopes persisted before agentApiPresets existed', () => {
    const legacy = buildEnvelope_ACU() as any;
    delete legacy.settings.agentApiPresets;
    legacy.settings.apiPresetMode = 'fixed';
    legacy.settings.fixedApiPresetName = 'p1';
    const chat: any[] = [{ _qrf_continuation: legacy }];
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    const loaded = new FirstFloorContinuationStore_ACU().read()!;
    expect(loaded.settings.agentApiPresets).toEqual({
      main: { mode: 'inherit', presetName: '' },
      outline: { mode: 'inherit', presetName: '' },
      arcArchitect: { mode: 'inherit', presetName: '' },
      maintainer: { mode: 'inherit', presetName: '' },
      mainlinePlanner: { mode: 'inherit', presetName: '' },
      beatPlanner: { mode: 'inherit', presetName: '' },
      finalReviewer: { mode: 'inherit', presetName: '' },
      webResearcher: { mode: 'inherit', presetName: '' },
      instructionComposer: { mode: 'inherit', presetName: '' },
    });
    expect(loaded.settings).toMatchObject({ apiPresetMode: 'fixed', fixedApiPresetName: 'p1' });
  });

  it('丢弃语义已作废的 downtimeTurnRatio 并补上连续高压轮上限，越界值仍被拒绝', () => {
    const legacy = buildEnvelope_ACU() as any;
    delete legacy.settings.maxConsecutivePressureTurns;
    legacy.settings.downtimeTurnRatio = 0.3;
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: legacy }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);
    const migrated = new FirstFloorContinuationStore_ACU().read()!.settings as any;
    expect(migrated.maxConsecutivePressureTurns).toBe(8);
    expect(migrated.downtimeTurnRatio).toBeUndefined();

    const outOfRange = buildEnvelope_ACU() as any;
    outOfRange.settings.maxConsecutivePressureTurns = 99;
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: outOfRange }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);
    expect(() => new FirstFloorContinuationStore_ACU().read()).toThrow(ContinuationValidationError_ACU);
  });

  it.each([
    ['V16 及更早', 'spv2.2-continuation-v13'],
    ['V17', CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V17_ACU],
    ['V27', CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V27_ACU],
    ['V40', CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V40_ACU],
    ['V50', CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V50_ACU],
  ])('%s 信封读出时一次性整组重置提示词（含大纲与用户改写），渠道与其他设置不动', (_label, version) => {
    const legacy = buildEnvelope_ACU() as any;
    legacy.settings.promptForceDefaultVersion = version;
    legacy.settings.outlinePrompt = [{ role: 'user', content: '用户改过的大纲提示词', enabled: true, deletable: true }];
    legacy.settings.agentPrompts.main[1].content = '用户改写的主控段';
    legacy.settings.agentPrompts.maintainer.push({ role: 'user', content: '用户追加的维护规则', enabled: true, deletable: true });
    delete legacy.settings.agentPrompts.arcArchitect;
    legacy.settings.agentPrompts.reviewer = [{ role: 'user', content: '退役审查角色的旧提示词', enabled: true, deletable: true }];
    legacy.settings.apiPresetMode = 'fixed';
    legacy.settings.fixedApiPresetName = 'p1';
    legacy.settings.agentApiPresets.maintainer = { mode: 'fixed', presetName: 'p2' };
    legacy.settings.agentApiPresets.reviewer = { mode: 'fixed', presetName: 'p3' };
    legacy.settings.maxAutomaticStages = 3;
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: legacy }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    const loaded = new FirstFloorContinuationStore_ACU().read()!;
    const defaults = buildDefaultContinuationSettings_ACU();
    expect(loaded.settings.promptForceDefaultVersion).toBe(CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V53_ACU);
    expect(loaded.settings.outlinePrompt).toEqual(defaults.outlinePrompt);
    expect(loaded.settings.agentPrompts).toEqual(defaults.agentPrompts);
    expect(loaded.settings.agentPrompts).not.toHaveProperty('reviewer');
    expect(loaded.settings.agentApiPresets).not.toHaveProperty('reviewer');
    expect(loaded.settings.agentApiPresets.maintainer).toEqual({ mode: 'fixed', presetName: 'p2' });
    expect(loaded.settings).toMatchObject({ apiPresetMode: 'fixed', fixedApiPresetName: 'p1', maxAutomaticStages: 3 });
  });

  it('V51 升级备份旧提示词并恢复默认，保存后保留再次自定义', async () => {
    const { buildV51MaintainerQaPrompt_ACU } = await import('../../../src/service/continuation/agent/maintainer-prompt');
    const { CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V51_ACU } = await import('../../../src/service/continuation/defaults');
    const current = buildEnvelope_ACU() as any;
    current.settings.promptForceDefaultVersion = CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V51_ACU;
    current.settings.agentPrompts.maintainer = buildV51MaintainerQaPrompt_ACU();
    current.settings.agentPrompts.maintainer[2].enabled = false;
    current.settings.agentPrompts.maintainer[4].content += '\n用户补充';
    current.settings.agentPrompts.maintainer.find((segment: any) => segment.snapshotTemplate !== undefined).snapshotTemplate = '用户自定义快照';
    current.settings.outlinePrompt = [{ role: 'user', content: '用户改过的大纲提示词', enabled: true, deletable: true }];
    current.settings.agentPrompts.main[1].content = '用户改写的主控段';
    current.settings.agentPrompts.maintainer.push({ role: 'user', content: '用户追加的维护规则', enabled: true, deletable: true });
    current.settings.agentPrompts.beatPlanner[3].enabled = false;
    const previous = structuredClone(current.settings);
    const expected = buildDefaultContinuationSettings_ACU();
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: current }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    const first = new FirstFloorContinuationStore_ACU().read()!;
    const second = new FirstFloorContinuationStore_ACU().read()!;
    expect(first.settings.promptForceDefaultVersion).toBe(CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V53_ACU);
    expect(first.settings.outlinePrompt).toEqual(expected.outlinePrompt);
    expect(first.settings.agentPrompts).toEqual(expected.agentPrompts);
    expect(second.settings).toEqual(first.settings);
    expect(JSON.parse(first.settings.contentSafetyPromptBackup!)).toEqual({
      previousVersion: previous.promptForceDefaultVersion,
      outlinePrompt: previous.outlinePrompt,
      agentPrompts: previous.agentPrompts,
    });
    expect(current.settings.promptForceDefaultVersion).toBe(CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V51_ACU);
    expect(current.settings.agentPrompts.maintainer[2].content).not.toContain('优先一次交付');
    await new FirstFloorContinuationStore_ACU().replaceAtomically(first);
    expect(current.settings.promptForceDefaultVersion).toBe(CONTINUATION_PROMPT_FORCE_DEFAULT_VERSION_V51_ACU);
    expect(new FirstFloorContinuationStore_ACU().read()!.settings).toEqual(first.settings);
    const customized = structuredClone(first);
    customized.settings.agentPrompts.main[0].content = '升级后再次自定义';
    await new FirstFloorContinuationStore_ACU().replaceAtomically(customized);
    expect(new FirstFloorContinuationStore_ACU().read()!.settings).toEqual(customized.settings);
  });

  it('退役 reviewer 的提示词与渠道键读取时直接丢弃，不参与校验', () => {
    const legacy = buildEnvelope_ACU() as any;
    legacy.settings.agentPrompts.reviewer = [{ role: 'user', content: '退役审查角色的旧提示词', enabled: true, deletable: true }];
    legacy.settings.agentApiPresets.reviewer = { mode: 'random', presetName: '' };
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: legacy }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    const loaded = new FirstFloorContinuationStore_ACU().read()!;
    expect(loaded.settings.agentPrompts).not.toHaveProperty('reviewer');
    expect(loaded.settings.agentApiPresets).not.toHaveProperty('reviewer');
  });

  it('存量或缺失的 promptCacheEnabled 读出后强制为 false', () => {
    const enabled = buildEnvelope_ACU() as any;
    enabled.settings.promptCacheEnabled = true;
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: enabled }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);
    expect(new FirstFloorContinuationStore_ACU().read()!.settings.promptCacheEnabled).toBe(false);

    const missing = buildEnvelope_ACU() as any;
    delete missing.settings.promptCacheEnabled;
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: missing }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);
    expect(new FirstFloorContinuationStore_ACU().read()!.settings.promptCacheEnabled).toBe(false);
    expect(buildDefaultContinuationSettings_ACU().promptCacheEnabled).toBe(false);
  });

  it('存量信封缺 minGenerationTokens 时补默认 1000', () => {
    const missing = buildEnvelope_ACU() as any;
    delete missing.settings.minGenerationTokens;
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: missing }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);
    expect(new FirstFloorContinuationStore_ACU().read()!.settings.minGenerationTokens).toBe(1000);
    expect(buildDefaultContinuationSettings_ACU().minGenerationTokens).toBe(1000);
  });

  it('V22 信封缺终审设置与提示词时补默认值且保留用户定制提示词', () => {
    const legacy = buildEnvelope_ACU() as any;
    legacy.settings.agentPrompts.main = [{ role: 'user', content: '保留的用户主控提示词', enabled: true, deletable: true }];
    delete legacy.settings.finalReview;
    delete legacy.settings.agentPrompts.finalReviewer;
    delete legacy.settings.agentApiPresets.finalReviewer;
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: legacy }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    const loaded = new FirstFloorContinuationStore_ACU().read()!;
    expect(loaded.settings.agentPrompts.main[0].content).toBe('保留的用户主控提示词');
    expect(loaded.settings.agentPrompts.finalReviewer).toEqual(buildDefaultContinuationSettings_ACU().agentPrompts.finalReviewer);
    expect(loaded.settings.finalReview).toEqual({ enabled: false, readTokenBudget: '20%', maxExtraReads: 6 });
    expect(loaded.settings.agentApiPresets.finalReviewer).toEqual({ mode: 'inherit', presetName: '' });
  });

  it('fails closed on persisted final-review settings with illegal values', () => {
    const invalid = buildEnvelope_ACU() as any;
    invalid.settings.finalReview = { enabled: 'yes', readTokenBudget: '0%', maxExtraReads: 11 };
    _set_SillyTavern_API_ACU({ chat: [{ _qrf_continuation: invalid }], chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);
    expect(() => new FirstFloorContinuationStore_ACU().read()).toThrow(ContinuationValidationError_ACU);
  });

  it('fails closed on a persisted per-role channel with an illegal mode', () => {
    const invalid = buildEnvelope_ACU() as any;
    invalid.settings.agentApiPresets.finalReviewer = { mode: 'random', presetName: '' };
    const chat: any[] = [{ _qrf_continuation: invalid }];
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);
    expect(() => new FirstFloorContinuationStore_ACU().read()).toThrow(ContinuationValidationError_ACU);
  });

  it('restores in-memory first-floor data and attempts rollback persistence after a save failure', async () => {
    const original = buildEnvelope_ACU();
    const chat: any[] = [{ _qrf_continuation: original }];
    const saveChat = vi.fn().mockRejectedValueOnce(new Error('save failed')).mockResolvedValueOnce(undefined);
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat } as any);

    const candidate = buildEnvelope_ACU();
    candidate.settings.loopTags = '<required>';
    await expectCode_ACU(() => new FirstFloorContinuationStore_ACU().replaceAtomically(candidate), 'CONTINUATION_PERSIST_FAILED');

    expect(chat[0]._qrf_continuation).toEqual(original);
    expect(saveChat).toHaveBeenCalledTimes(2);
  });

  it('keeps the original first-floor value when both primary and rollback saves fail', async () => {
    const original = buildEnvelope_ACU();
    const chat: any[] = [{ _qrf_continuation: original }];
    const saveChat = vi.fn().mockRejectedValueOnce(new Error('primary save failed')).mockRejectedValueOnce(new Error('rollback save failed'));
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat } as any);

    const candidate = buildEnvelope_ACU();
    candidate.settings.loopTags = '<candidate>';
    await expectCode_ACU(() => new FirstFloorContinuationStore_ACU().replaceAtomically(candidate), 'CONTINUATION_PERSIST_FAILED');

    expect(chat[0]._qrf_continuation).toEqual(original);
    expect(saveChat).toHaveBeenCalledTimes(2);
  });

  it('rejects a late write when the active chat changes during persistence', async () => {
    const chatA: any[] = [{ _qrf_continuation: buildEnvelope_ACU() }];
    const chatB: any[] = [{}];
    let activeChat: any[] = chatA;
    let activeId = 'chat-a';
    const saveChat = vi.fn(async () => { activeChat = chatB; activeId = 'chat-b'; });
    _set_SillyTavern_API_ACU({ get chat() { return activeChat; }, get chatId() { return activeId; }, getCurrentChatId: () => activeId, saveChat } as any);

    const candidate = buildEnvelope_ACU();
    candidate.settings.loopTags = '<required>';
    await expectCode_ACU(() => new FirstFloorContinuationStore_ACU().replaceAtomically(candidate), 'CONTINUATION_CHAT_CHANGED');

    expect(chatA[0]._qrf_continuation.settings.loopTags).toBe('');
    expect(chatB[0]._qrf_continuation).toBeUndefined();
    expect(saveChat).toHaveBeenCalledTimes(1);
  });

  it('derives a persisted running task as paused without changing its confirmed first-floor snapshot', () => {
    const persisted = buildRunningEnvelope_ACU();
    const chat: any[] = [{ _qrf_continuation: persisted }];
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    const restored = new FirstFloorContinuationStore_ACU().read();

    expect(restored?.activeTask?.status).toBe('paused');
    expect(chat[0]._qrf_continuation.activeTask.status).toBe('running');
  });

  it('rejects stale task, stage, and revision guards before writing', async () => {
    const current = buildRunningEnvelope_ACU();
    const chat: any[] = [{ _qrf_continuation: current }];
    const saveChat = vi.fn();
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat } as any);

    await expectCode_ACU(
      () => new FirstFloorContinuationStore_ACU().replaceAtomically(buildRunningEnvelope_ACU(), { chatIdentity: 'chat-a', taskId: 'task-1', stageId: 'stage-1', revision: 2 }),
      'CONTINUATION_WRITE_GUARD_MISMATCH',
    );

    expect(saveChat).not.toHaveBeenCalled();
    expect(chat[0]._qrf_continuation).toEqual(current);
  });

  it('serializes writes across store instances for the same chat', async () => {
    const chat: any[] = [{}];
    let releaseFirstSave: (() => void) | undefined;
    const firstSaveStarted = new Promise<void>(resolve => { releaseFirstSave = resolve; });
    const saveChat = vi.fn()
      .mockImplementationOnce(() => firstSaveStarted)
      .mockResolvedValueOnce(undefined);
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat } as any);

    const first = buildEnvelope_ACU();
    first.settings.loopTags = '<first>';
    const second = buildEnvelope_ACU();
    second.settings.loopTags = '<second>';
    const firstWrite = new FirstFloorContinuationStore_ACU().replaceAtomically(first);
    const secondWrite = new FirstFloorContinuationStore_ACU().replaceAtomically(second);

    await Promise.resolve();
    expect(saveChat).toHaveBeenCalledTimes(1);
    releaseFirstSave!();
    await Promise.all([firstWrite, secondWrite]);

    expect(saveChat).toHaveBeenCalledTimes(2);
    expect(chat[0]._qrf_continuation.settings.loopTags).toBe('<second>');
  });

  it('rejects a queued write if its captured chat becomes inactive before execution', async () => {
    const chatA: any[] = [{}];
    const chatB: any[] = [{}];
    let activeChat: any[] = chatA;
    let activeId = 'chat-a';
    let releaseFirstSave: (() => void) | undefined;
    const firstSaveStarted = new Promise<void>(resolve => { releaseFirstSave = resolve; });
    const saveChat = vi.fn().mockImplementationOnce(() => firstSaveStarted);
    _set_SillyTavern_API_ACU({ get chat() { return activeChat; }, get chatId() { return activeId; }, getCurrentChatId: () => activeId, saveChat } as any);

    const first = buildEnvelope_ACU();
    first.settings.loopTags = '<first>';
    const second = buildEnvelope_ACU();
    second.settings.loopTags = '<second>';
    const firstWrite = new FirstFloorContinuationStore_ACU().replaceAtomically(first);
    const secondWrite = new FirstFloorContinuationStore_ACU().replaceAtomically(second);

    await Promise.resolve();
    expect(saveChat).toHaveBeenCalledTimes(1);
    activeChat = chatB;
    activeId = 'chat-b';
    releaseFirstSave!();

    await expectCode_ACU(() => firstWrite, 'CONTINUATION_CHAT_CHANGED');
    await expectCode_ACU(() => secondWrite, 'CONTINUATION_CHAT_CHANGED');
    expect(chatA[0]._qrf_continuation).toBeUndefined();
    expect(chatB[0]._qrf_continuation).toBeUndefined();
    expect(saveChat).toHaveBeenCalledTimes(1);
  });

  it('passes a reload-paused task into an atomic update', async () => {
    const persisted = buildRunningEnvelope_ACU();
    const chat: any[] = [{ _qrf_continuation: persisted }];
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    let receivedStatus = '';
    await new FirstFloorContinuationStore_ACU().updateAtomically(current => {
      receivedStatus = current?.activeTask?.status || '';
      return current!;
    });

    expect(receivedStatus).toBe('paused');
    expect(chat[0]._qrf_continuation.activeTask.status).toBe('paused');
  });

  it('clears an unattributable awaiting host turn while deriving the reload pause', () => {
    const persisted = buildRunningEnvelope_ACU();
    persisted.activeTask!.pendingHostTurn = {
      identity: { chatIdentity: 'chat-a', taskId: 'task-1', stageId: 'stage-1', revision: 1, nodeId: 'node-1', turnId: 'turn-1', attemptId: 'attempt-1' },
      capture: { capturedAt: 1, capturedChatLength: 1, capturedAiFloorCount: 0, generationSeq: 3 },
      retryCount: 0,
      status: 'awaiting_generation',
    } as any;
    const chat: any[] = [{ _qrf_continuation: persisted }];
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    const restored = new FirstFloorContinuationStore_ACU().read();

    expect(restored!.activeTask!.status).toBe('paused');
    expect(restored!.activeTask!.pendingHostTurn).toBeNull();
    // 持久化快照本身不被读取路径改写。
    expect(chat[0]._qrf_continuation.activeTask.pendingHostTurn.status).toBe('awaiting_generation');
  });

  it('derives an interrupted drafting or planning task as a paused failed stage after reload', () => {
    const persisted = buildRunningEnvelope_ACU();
    persisted.activeTask!.status = 'drafting';
    persisted.activeTask!.stages[0].status = 'planning';
    const chat: any[] = [{ _qrf_continuation: persisted }];
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat: vi.fn() } as any);

    const restored = new FirstFloorContinuationStore_ACU().read();

    expect(restored?.activeTask).toMatchObject({ status: 'paused', lastError: { code: 'CONTINUATION_TASK_STATE_INVALID', phase: 'load' } });
    expect(restored?.activeTask?.stages[0].status).toBe('failed');
    expect(chat[0]._qrf_continuation.activeTask).toMatchObject({ status: 'drafting', stages: [{ status: 'planning' }] });
  });


  it('migrates only retained legacy settings and never assigns prompt-array semantics', () => {
    const legacy = {
      loopSettings: { quickReplyContent: ['do not migrate'], currentPromptIndex: 2, loopTags: '<tag>', loopDelay: 7, retryDelay: 4, loopTotalDuration: 9, maxRetries: 5 },
      contextTurnCount: 8,
      contextExtractRules: [{ start: '<a>', end: '</a>' }],
      contextExcludeRules: [{ start: '<b>', end: '</b>' }],
    };
    const migration = buildLegacyContinuationMigration_ACU(legacy);

    // contextTurnCount 已随 V17 退役：旧值不再迁入新设置。
    expect(migration.settings).toMatchObject({ loopTags: '<tag>', loopDelaySeconds: 7, retryDelaySeconds: 4, totalDurationMinutes: 9, generationRetryLimit: 5 });
    expect(migration.settings).not.toHaveProperty('contextTurnCount');
    expect(migration.settings).not.toHaveProperty('quickReplyContent');
    expect(stripLegacyContinuationLoopFields_ACU(legacy)).toEqual({ loopSettings: { loopTags: '<tag>', loopDelay: 7, retryDelay: 4, loopTotalDuration: 9, maxRetries: 5 }, contextTurnCount: 8, contextExtractRules: [{ start: '<a>', end: '</a>' }], contextExcludeRules: [{ start: '<b>', end: '</b>' }] });

    const migrated = buildMigratedContinuationEnvelope_ACU(legacy);
    expect(migrated).toMatchObject({ didMigrate: true, envelope: { schemaVersion: 1, activeTask: null } });
    expect(migrated.envelope.settings).not.toHaveProperty('quickReplyContent');
  });
});

describe('continuation API preset reference cascade helpers', () => {
  it('rename 同步改写 fixed 与匹配的 agent presetName，不改其它渠道', () => {
    const settings = buildDefaultContinuationSettings_ACU();
    settings.apiPresetMode = 'fixed';
    settings.fixedApiPresetName = 'old';
    settings.agentApiPresets.main = { mode: 'fixed', presetName: 'old' };
    settings.agentApiPresets.outline = { mode: 'inherit', presetName: 'old' };
    settings.agentApiPresets.reviewer = { mode: 'fixed', presetName: 'keep' };

    const next = renameApiPresetReferencesInContinuationSettings_ACU(settings, 'old', 'new');
    expect(next).not.toBe(settings);
    expect(next.fixedApiPresetName).toBe('new');
    expect(next.agentApiPresets.main.presetName).toBe('new');
    expect(next.agentApiPresets.outline).toEqual({ mode: 'inherit', presetName: 'new' });
    expect(next.agentApiPresets.reviewer).toEqual({ mode: 'fixed', presetName: 'keep' });
  });

  it('clear 置空引用并回退 current；inherit 只清 presetName', () => {
    const settings = buildDefaultContinuationSettings_ACU();
    settings.apiPresetMode = 'fixed';
    settings.fixedApiPresetName = 'old';
    settings.agentApiPresets.main = { mode: 'fixed', presetName: 'old' };
    settings.agentApiPresets.outline = { mode: 'inherit', presetName: 'old' };
    settings.agentApiPresets.reviewer = { mode: 'fixed', presetName: 'keep' };

    const next = clearApiPresetReferencesInContinuationSettings_ACU(settings, 'old');
    expect(next.apiPresetMode).toBe('current');
    expect(next.fixedApiPresetName).toBe('');
    expect(next.agentApiPresets.main).toEqual({ mode: 'current', presetName: '' });
    expect(next.agentApiPresets.outline).toEqual({ mode: 'inherit', presetName: '' });
    expect(next.agentApiPresets.reviewer).toEqual({ mode: 'fixed', presetName: 'keep' });
  });

  it('名称不匹配时返回同一对象', () => {
    const settings = buildDefaultContinuationSettings_ACU();
    settings.fixedApiPresetName = 'keep';
    expect(renameApiPresetReferencesInContinuationSettings_ACU(settings, 'old', 'new')).toBe(settings);
    expect(clearApiPresetReferencesInContinuationSettings_ACU(settings, 'old')).toBe(settings);
  });
});

describe('零层初始化与源历史校验', () => {
  beforeEach(() => { _set_SillyTavern_API_ACU(undefined); });

  it('无宿主生成状态接口时可初始化零层并冻结启用切点', async () => {
    const { applyZeroLayerCommand_ACU } = await import('../../../src/service/zero-layer/store-command');
    const { captureBridgeActivationCut_ACU } = await import('../../../src/service/zero-layer/bridge-source');
    const { physicalHistorySnapshot_ACU } = await import('../../../src/service/zero-layer/carrier-context');
    const { ZERO_LAYER_SCHEMA_VERSION_ACU } = await import('../../../src/service/zero-layer/model');
    const carrier = { is_user: false, mes: '开场', swipe_id: 0 };
    const chat = [carrier];
    const scope = { characterKey: 'card:test', chatId: 'chat-test' };
    const context = { chat, carrier, carrierIndex: 0, swipeId: 0, scope,
      key: JSON.stringify([scope.characterKey, scope.chatId]),
      source: physicalHistorySnapshot_ACU(chat), messageRefs: [...chat] };
    const fingerprint = 'sha256:activation';
    const initialized = applyZeroLayerCommand_ACU(null,
      { type: 'initialize', apiPresetName: 'database-direct' }, context, fingerprint);
    expect(initialized.schemaVersion).toBe(ZERO_LAYER_SCHEMA_VERSION_ACU);
    expect(initialized.enabled).toBe(false);
    expect(initialized.apiPresetName).toBe('database-direct');
    expect(initialized.scope).toEqual(scope);
    const cut = captureBridgeActivationCut_ACU(context, fingerprint);
    expect(cut.messageCount).toBe(1);
    expect(cut.completedAiCount).toBe(1);
    expect(cut.refs[0]).toMatchObject({ kind: 'host', scope, messageIndex: 0, swipeId: 0 });
  });

  it('桥接仍拒绝已变化的源历史', async () => {
    const { assertBridgeSource_ACU, bridgeSourceFingerprint_ACU } = await import('../../../src/service/zero-layer/bridge-source');
    const chat = [{ is_user: false, mes: '开场', swipe_id: 0 }];
    const fingerprint = bridgeSourceFingerprint_ACU(chat);
    expect(() => assertBridgeSource_ACU(chat, fingerprint)).not.toThrow();
    chat[0].mes = '已修改的开场';
    expect(() => assertBridgeSource_ACU(chat, fingerprint)).toThrow('存量桥接来源已变化');
  });

  it('TT 冷 swipe 楼层不能生成物理历史快照，抛出专用错误码', async () => {
    const { physicalHistorySnapshot_ACU } = await import('../../../src/service/zero-layer/carrier-context');
    const { ZeroLayerError_ACU } = await import('../../../src/service/zero-layer/model');
    const cold = { is_user: false, mes: '当前槽', swipe_id: 1, swipes: [null, '当前槽'], swipe_info: [null, {}],
      tt_swipe_cold: { sourceId: 3, record: 1 } };
    let caught: unknown;
    try { physicalHistorySnapshot_ACU([{ is_user: true, mes: '用户' }, cold]); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(ZeroLayerError_ACU);
    expect((caught as InstanceType<typeof ZeroLayerError_ACU>).code).toBe('host-cold-swipes');
    // 补全后标记被宿主删除，快照照常生成。
    const hydrated = { is_user: false, mes: '当前槽', swipe_id: 1, swipes: ['旧槽', '当前槽'] };
    expect(() => physicalHistorySnapshot_ACU([hydrated])).not.toThrow();
  });

  it('冷标记识别只看 tt_swipe_cold，历史读取映射为 history-unavailable', async () => {
    const { hasUnloadedHostSwipes_ACU } = await import('../../../src/data/gateways/chat-message-snapshot');
    const { zeroLayerHistoryFailure_ACU } = await import('../../../src/service/zero-layer/history-errors');
    const { ZeroLayerError_ACU } = await import('../../../src/service/zero-layer/model');
    expect(hasUnloadedHostSwipes_ACU({ tt_swipe_cold: { sourceId: 0, record: 1 } })).toBe(true);
    expect(hasUnloadedHostSwipes_ACU({ swipes: [null, 'x'] })).toBe(false);
    expect(hasUnloadedHostSwipes_ACU(null)).toBe(false);
    const result = zeroLayerHistoryFailure_ACU(new ZeroLayerError_ACU('host-cold-swipes', 'cold'));
    expect(result).toMatchObject({ ok: false, error: { code: 'history-unavailable', retryable: false } });
  });

  it('bindSettings 兼容宿主对 messages 执行 filter 产生的新数组引用，同时拒绝伪造副本', async () => {
    const { ZeroLayerSession_ACU, ZERO_LAYER_REQUEST_ID_ACU } = await import('../../../src/service/zero-layer/session');
    const { applyZeroLayerCommand_ACU } = await import('../../../src/service/zero-layer/store-command');
    const { captureZeroLayerCarrier_ACU } = await import('../../../src/service/zero-layer/carrier-context');
    const { getZeroLayerPromptContext_ACU } = await import('../../../src/service/zero-layer/request-context');
    const { getTableDataFingerprint_ACU } = await import('../../../src/service/table/table-data-upgrade-audit');

    const carrier: Record<string, unknown> = { is_user: false, mes: '开场', swipe_id: 0 };
    const chat = [carrier];
    _set_SillyTavern_API_ACU({
      chat,
      this_chid: '0',
      characterId: 0,
      characters: [{ avatar: 'test.png', name: 'Test' }],
      getCurrentChatId: () => 'chat-test',
    } as any);
    const context = captureZeroLayerCarrier_ACU();
    const initialized = applyZeroLayerCommand_ACU(null, { type: 'initialize', apiPresetName: 'database-direct' }, context, 'sha256:act');
    const enabled = { ...initialized, enabled: true };
    const turnId = 'turn-1';
    const attemptId = 'attempt-1';
    const prepared = applyZeroLayerCommand_ACU(enabled, {
      type: 'prepare-turn', turnId, attemptId, input: '本轮输入',
      requiredEffects: ['plot'],
      tableInput: {
        chatKey: 'chat-test', isolationKey: '', storageMode: 'native',
        tableData: { mate: { type: 'chatSheets', version: 1 } },
        templateData: { mate: { type: 'chatSheets', version: 1 } },
        autoUpdateEnabled: false,
        completedAiFloorBySheetKey: {},
      },
    }, context, 'sha256:act');
    const plotCandidate = {
      floorId: prepared.turns[0].userFloor.floorId, presetName: '', outcome: 'disabled' as const,
      finalMessage: null, content: '', taskContents: {}, finalPrompts: [], filterEntries: [], agentActive: false,
    };
    const withPlot = applyZeroLayerCommand_ACU(prepared, {
      type: 'prepare-plot', turnId, attemptId,
      candidate: plotCandidate,
      receipt: {
        effectId: `${turnId}:${attemptId}:plot`, kind: 'plot', status: 'durable',
        fingerprint: getTableDataFingerprint_ACU(plotCandidate),
      },
    }, context, 'sha256:act');
    carrier._acu_zero_layer_v1 = withPlot;

    const session = new ZeroLayerSession_ACU();
    const active = (session as any).createPreparedLease(withPlot, context, turnId, attemptId);
    (session as any).active = active;
    const invocation = (session as any).preparedInvocation(active);

    const promptData = {
      dryRun: false,
      chat: [
        { role: 'system', content: 'sys' },
        { role: 'assistant', content: '开场' },
        { role: 'system', content: invocation.quietPrompt },
      ],
    };
    session.bindPrompt(promptData);

    // 伪造深拷贝数组（元素对象引用不同）应被忽略
    const forgedRequest: Record<string, unknown> = {
      type: 'quiet',
      messages: JSON.parse(JSON.stringify(promptData.chat)),
    };
    session.bindSettings(forgedRequest);
    expect(forgedRequest[ZERO_LAYER_REQUEST_ID_ACU]).toBeUndefined();
    expect(getZeroLayerPromptContext_ACU(forgedRequest)).toBeUndefined();

    // SillyTavern 1.19+ 的 messages.filter() 产生新数组引用，但元素对象引用一致，应成功绑定
    const filteredRequest: Record<string, unknown> = {
      type: 'quiet',
      messages: promptData.chat.filter(msg => msg && typeof msg === 'object'),
    };
    expect(filteredRequest.messages).not.toBe(promptData.chat);
    session.bindSettings(filteredRequest);
    expect(filteredRequest[ZERO_LAYER_REQUEST_ID_ACU]).toBe(attemptId);
    expect(getZeroLayerPromptContext_ACU(filteredRequest)).toBe(active.promptContext);
  });

  it('零层只读逻辑表读口：按活动分支返回 head 逻辑表深拷贝、未启用回退普通模式并校验快照令牌', async () => {
    const {
      readZeroLayerBranchTableData_ACU,
      readCurrentZeroLayerTableDataSync_ACU,
    } = await import('../../../src/service/zero-layer/table-state');
    const { ZeroLayerHistoryReader_ACU } = await import('../../../src/service/zero-layer/history-read');
    const { applyZeroLayerCommand_ACU } = await import('../../../src/service/zero-layer/store-command');
    const { captureZeroLayerCarrier_ACU, physicalHistoryFingerprint_ACU } = await import('../../../src/service/zero-layer/carrier-context');
    const { captureBridgeActivationCut_ACU, bridgeSourceFingerprint_ACU } = await import('../../../src/service/zero-layer/bridge-source');
    const { bridgeCandidateFingerprint_ACU } = await import('../../../src/service/zero-layer/bridge-validation');
    const { buildBridgeContinuation_ACU } = await import('../../../src/service/zero-layer/bridge-continuation');
    const { buildBridgeSimulation_ACU } = await import('../../../src/service/zero-layer/bridge-simulation');
    const { buildCanonicalFullCheckpoint_ACU } = await import('../../../src/service/table/canonical-checkpoint-builder');
    const { publishedMaterialFingerprint_ACU } = await import('../../../src/service/zero-layer/branch-materials');
    const { getTableDataFingerprint_ACU } = await import('../../../src/service/table/table-data-upgrade-audit');
    const { createCoreDataApi } = await import('../../../src/presentation/bootstrap/api-groups/core-data-api');

    const makeSheetTable = (rowValue: string) => ({
      mate: { type: 'chatSheets', version: 1 },
      sheet_chronicle: {
        uid: 'sheet_chronicle',
        name: '纪要表',
        sourceData: { note: '' },
        updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1 },
        exportConfig: { enabled: false },
        orderNo: 0,
        content: [['row_id', '摘要'], ['1', rowValue]],
      },
    });
    const baseTable = makeSheetTable('基线行');
    const turn1Table = makeSheetTable('主分支第1轮');
    const turn2Table = makeSheetTable('主分支第2轮');
    const branchBTable = makeSheetTable('分支B第2轮');

    const carrier: Record<string, unknown> = { is_user: false, mes: '开场', swipe_id: 0 };
    const chat = [carrier];
    _set_SillyTavern_API_ACU({
      chat,
      this_chid: '0',
      characterId: 0,
      characters: [{ avatar: 'test.png', name: 'Test' }],
      getCurrentChatId: () => 'chat-g3-test',
    } as any);

    // 1. 普通聊天无载体字段时，同步入口返回 active=false
    expect(readCurrentZeroLayerTableDataSync_ACU()).toEqual({ active: false });

    const context = captureZeroLayerCarrier_ACU();
    const sourceFp = bridgeSourceFingerprint_ACU(chat);
    const activationFp = await physicalHistoryFingerprint_ACU(context.source);
    const initialized = applyZeroLayerCommand_ACU(null, { type: 'initialize', apiPresetName: 'database-direct' }, context, activationFp);
    const activationCut = captureBridgeActivationCut_ACU(context, activationFp);
    const makeEmptyCont = () => structuredClone(buildBridgeContinuation_ACU(chat, activationCut).state);
    const makeEmptySimState = () => structuredClone(buildBridgeSimulation_ACU(chat, activationCut).state);
    const scheduling = {
      autoUpdateFrequency: 1,
      skipUpdateFloors: 0,
      autoUpdateThreshold: 3,
      updateBatchSize: 2,
    };
    const bridgeConfig = {
      schemaVersion: 1 as const,
      chatKey: 'chat-g3-test',
      isolationKey: '',
      storageMode: 'native' as const,
      guideData: {},
      templateData: baseTable,
      settings: {
        dataIsolationEnabled: false,
        dataIsolationCode: '',
        autoUpdateEnabled: true,
        ...scheduling,
      },
    };
    const canonicalPayload = buildCanonicalFullCheckpoint_ACU({ createdAt: 1, reason: 'migration', data: baseTable as any }).checkpoint;
    const bridgeCandidateBody: any = {
      schemaVersion: 1,
      table: {
        input: {
          chatKey: 'chat-g3-test', isolationKey: '', storageMode: 'native',
          tableData: baseTable, templateData: baseTable,
          autoUpdateEnabled: true, completedAiFloorBySheetKey: {}, scheduling,
        },
        payload: canonicalPayload,
      },
      continuation: makeEmptyCont(),
      simulation: makeEmptySimState(),
      simulationHostCompletion: null,
      availability: { table: 'pristine', continuation: 'absent', simulation: 'absent' },
    };
    const bridgeCandidate = { ...bridgeCandidateBody, fingerprint: bridgeCandidateFingerprint_ACU(bridgeCandidateBody) };
    const bridge: any = {
      schemaVersion: 1,
      migrationId: 'mig-g3-1',
      sourceRevision: 0,
      sourceFingerprint: sourceFp,
      createdAt: 1,
      config: bridgeConfig,
      configFingerprint: getTableDataFingerprint_ACU(bridgeConfig),
      activationCut,
      phase: 'reconciled',
      normalizedFingerprint: bridgeCandidate.fingerprint,
      candidate: bridgeCandidate,
      receipts: [
        { phase: 'inventory', sourceRevision: 0, sourceFingerprint: sourceFp, normalizedFingerprint: null },
        { phase: 'normalized', sourceRevision: 1, sourceFingerprint: sourceFp, normalizedFingerprint: bridgeCandidate.fingerprint },
        { phase: 'candidate', sourceRevision: 2, sourceFingerprint: sourceFp, normalizedFingerprint: bridgeCandidate.fingerprint },
        { phase: 'verified', sourceRevision: 3, sourceFingerprint: sourceFp, normalizedFingerprint: bridgeCandidate.fingerprint },
        { phase: 'activated', sourceRevision: 4, sourceFingerprint: sourceFp, normalizedFingerprint: bridgeCandidate.fingerprint },
        { phase: 'reconciled', sourceRevision: 5, sourceFingerprint: sourceFp, normalizedFingerprint: bridgeCandidate.fingerprint },
      ],
    };

    const mainBranchId = initialized.activeBranchId;
    const makeSimulationResult = (branchId: string, turnId: string, floorId: string) => ({
      schemaVersion: 1 as const,
      ref: { sessionId: initialized.sessionId, branchId, turnId, attemptId: `att_${turnId}`, floorId },
      outcome: 'skipped-by-config' as const,
      summary: '',
      ledger: null,
      fields: makeEmptySimState().fields,
      archive: makeEmptySimState().archive,
      projection: null,
    });
    const makePublishedTurn = (
      branchId: string, turnId: string, parentTurnId: string | null, input: string, body: string, tableData: any, sourceRevision: number,
    ) => {
      const userFloorId = `u_${turnId}`;
      const assistantFloorId = `a_${turnId}`;
      const tableResult = {
        floorId: assistantFloorId,
        tableData,
        completedAiFloorBySheetKey: { sheet_chronicle: 1 },
        filledSheetKeys: ['sheet_chronicle'],
      };
      const simResult = makeSimulationResult(branchId, turnId, assistantFloorId);
      const pmBody: any = {
        schemaVersion: 1 as const,
        ref: { kind: 'logical' as const, sessionId: initialized.sessionId, branchId, turnId, floorId: assistantFloorId, role: 'assistant' as const },
        sourceRevision,
        table: tableResult,
        continuation: makeEmptyCont(),
        simulation: makeEmptySimState(),
        checkpoints: null,
        fingerprint: '',
      };
      pmBody.fingerprint = publishedMaterialFingerprint_ACU(pmBody);
      return {
        turnId, branchId, parentTurnId, attemptId: `att_${turnId}`, input, body,
        phase: 'published' as const, createdAt: 1, updatedAt: 1,
        userFloor: { floorId: userFloorId, role: 'user' as const, data: {} },
        assistantFloor: { floorId: assistantFloorId, role: 'assistant' as const, data: { table: tableResult, simulation: simResult } },
        requiredEffects: ['plot', 'table', 'simulation'] as const,
        effectReceipts: [
          { effectId: `${turnId}:att_${turnId}:plot`, kind: 'plot' as const, status: 'durable' as const, fingerprint: 'fp-p' },
          { effectId: JSON.stringify([initialized.sessionId, turnId, `att_${turnId}`, 'table']), kind: 'table' as const, status: 'durable' as const, fingerprint: getTableDataFingerprint_ACU(tableResult) },
          { effectId: `${turnId}:att_${turnId}:simulation`, kind: 'simulation' as const, status: 'skipped-by-config' as const, fingerprint: getTableDataFingerprint_ACU(simResult) },
        ],
        publishedMaterials: pmBody,
        errorCode: null,
      };
    };

    // 2. 尚无已发布回合时返回已确认桥接基线表
    const emptyHeadEnvelope: any = {
      ...initialized,
      enabled: true,
      revision: 6,
      branches: [{ branchId: mainBranchId, headTurnId: null, bridge, continuation: makeEmptyCont(), simulation: makeEmptySimState() }],
      turns: [],
    };
    carrier._acu_zero_layer_v1 = emptyHeadEnvelope;
    const baseRead = readZeroLayerBranchTableData_ACU(emptyHeadEnvelope);
    expect((baseRead.sheet_chronicle as any).content[1][1]).toBe('基线行');

    // 3. 多轮与分支切换：读口精确匹配当前活动分支 head，且返回深拷贝
    const t1 = makePublishedTurn(mainBranchId, 't1', null, '输入1', '正文1', turn1Table, 4);
    const t2 = makePublishedTurn(mainBranchId, 't2', 't1', '输入2', '正文2', turn2Table, 5);
    const tB = makePublishedTurn('branch-b', 'tB', 't1', '输入B', '正文B', branchBTable, 6);
    const multiBranchEnvelope: any = {
      ...initialized,
      enabled: true,
      revision: 10,
      activeBranchId: mainBranchId,
      branches: [
        { branchId: mainBranchId, headTurnId: 't2', bridge, continuation: makeEmptyCont(), simulation: makeEmptySimState() },
        {
          branchId: 'branch-b', headTurnId: 'tB',
          fork: { sourceBranchId: mainBranchId, headTurnId: 't1', sourceRevision: 7 },
          bridge: structuredClone(bridge), continuation: makeEmptyCont(), simulation: makeEmptySimState(),
        },
      ],
      turns: [t1, t2, tB],
    };
    carrier._acu_zero_layer_v1 = multiBranchEnvelope;

    const coreApi = createCoreDataApi({ tableUpdateCallbacks: [], tableFillStartCallbacks: [], getApi: () => ({}) });
    const exportedMain = coreApi.exportTableAsJson();
    expect((exportedMain.sheet_chronicle as any).content[1][1]).toBe('主分支第2轮');
    // 改写返回值不得污染载体数据
    (exportedMain.sheet_chronicle as any).content[1][1] = '外部篡改';
    expect((coreApi.exportTableAsJson().sheet_chronicle as any).content[1][1]).toBe('主分支第2轮');

    // 切到分支 B 后自动读取分支 B head 的逻辑表
    multiBranchEnvelope.activeBranchId = 'branch-b';
    multiBranchEnvelope.revision = 11;
    expect((coreApi.exportTableAsJson().sheet_chronicle as any).content[1][1]).toBe('分支B第2轮');

    // 4. ZeroLayerHistoryReader_ACU.readTable 协议校验与 snapshotToken 一致性
    const reader = new ZeroLayerHistoryReader_ACU();
    const badVer = await reader.readTable({ version: 2 as any });
    expect(badVer).toMatchObject({ ok: false, error: { code: 'unsupported-version' } });

    const snap = await reader.getSnapshot({ version: 1 });
    expect(snap.ok).toBe(true);
    const tableRes = await reader.readTable({ version: 1, snapshotToken: (snap as any).value.snapshotToken });
    expect(tableRes.ok).toBe(true);
    expect((tableRes as any).value.branchId).toBe('branch-b');
    expect((tableRes as any).value.headTurnId).toBe('tB');
    expect((tableRes as any).value.tableData.sheet_chronicle.content[1][1]).toBe('分支B第2轮');

    // 存档 revision 前进后，旧 snapshotToken 必须报 snapshot-stale，禁止静默跨版本漂移
    multiBranchEnvelope.revision = 12;
    const staleRes = await reader.readTable({ version: 1, snapshotToken: (snap as any).value.snapshotToken });
    expect(staleRes).toMatchObject({ ok: false, error: { code: 'snapshot-stale' } });

    // 关闭零层后，同步入口回退 active=false
    multiBranchEnvelope.enabled = false;
    expect(readCurrentZeroLayerTableDataSync_ACU()).toEqual({ active: false });
  });
});

describe('Wave 1-A 续写错误码单源化与保存错误透出', () => {
  it('CONTINUATION_ERROR_CODES_ACU 含全部 53 个错误码（含 CONTINUATION_REPLAN_REMAINING_TURNS_MISMATCH）且全部通过持久化校验', async () => {
    const { CONTINUATION_ERROR_CODES_ACU, createContinuationError_ACU } = await import('../../../src/service/continuation/model');
    const { validateContinuationEnvelope_ACU } = await import('../../../src/service/continuation/continuation-store');
    expect(CONTINUATION_ERROR_CODES_ACU).toHaveLength(53);
    expect(CONTINUATION_ERROR_CODES_ACU).toContain('CONTINUATION_REPLAN_REMAINING_TURNS_MISMATCH');

    for (const code of CONTINUATION_ERROR_CODES_ACU) {
      const candidate = buildRunningEnvelope_ACU();
      candidate.activeTask!.status = 'paused';
      candidate.activeTask!.lastError = createContinuationError_ACU(code, 'replan', `err:${code}`, false);
      expect(() => validateContinuationEnvelope_ACU(candidate, 'persist')).not.toThrow();
    }
  });

  it('saveChat 失败时 error.message 保留底层存储错误摘要', async () => {
    const chat: any[] = [{ is_user: false, mes: 'hello' }];
    const saveChat = vi.fn().mockRejectedValueOnce(new Error('QuotaExceededError: storage full'));
    _set_SillyTavern_API_ACU({ chat, chatId: 'chat-a', getCurrentChatId: () => 'chat-a', saveChat } as any);
    const store = new FirstFloorContinuationStore_ACU();
    let caught: any;
    try {
      await store.updatePersistedAtomically(() => buildEnvelope_ACU());
    } catch (error) {
      caught = error;
    }
    expect(caught?.error?.code).toBe('CONTINUATION_PERSIST_FAILED');
    expect(caught?.error?.message).toContain('QuotaExceededError: storage full');
  });
});