/**
 * K3B（步骤 3B-3b）第一段：服务层情形判断、选项生成与安全写入测试
 *
 * 覆盖 native 与 sqlite 双模式：
 * 1. 三张表坏一张（含隐藏表）：使用最后可用内容 / 该表从空表开始 / 取消，含冷回放与二次检查不重复拦截
 * 2. 坏记录只指向隐藏表：空表开始写入空 sheet_hide，仍保持隐藏
 * 3. 坏记录无法归属与 messageIndex < 0（「无法定位楼层」，不得声称其他表完好）
 * 4. 与界面不一致：列出差异，采用可读内容 / 取消
 * 5. 只剩带数据的旧备份：还原 / 全部从空白开始（独立出口、不写空表存档、原备份仍可导出）/ 取消；
 *    备份不能安全还原时只给后两项并说明原因；模板空根阻挡还原时同一次保存内降级再还原；有真实数据时拒绝降级还原
 * 6. 全部读不出：全部从空白开始（归档原坏记录可导出、不写空表存档）/ 取消
 * 7. 表曾存在但无可信数据（flow-evidence）：底层仍拦截零写入；选择该表从空表开始后，换模板引入同名表通过
 * 8. 写入前重扫变化拒绝写入、期间切换聊天零误写、保存失败回滚、预算已用尽拦截
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [] as any[],
  save: vi.fn().mockResolvedValue(undefined),
  scope: { chatKey: 'k3b-chat-a', hostChatId: 'k3b-chat-a', isolationKey: '' },
  storageMode: 'native' as 'native' | 'sqlite',
  reload: vi.fn().mockResolvedValue({ ok: true, degraded: false }),
  didFallback: vi.fn(() => false),
  beforeRunCommit: null as null | (() => void),
  settings: {
    dataIsolationEnabled: false,
    dataIsolationCode: '',
    storageMode: 'native',
  } as Record<string, any>,
}));

vi.mock('../../../src/shared/host-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/host-api')>();
  return {
    ...actual,
    SillyTavern_API_ACU: {
      getCurrentChatId: () => h.scope.hostChatId,
      get chatId() { return h.scope.hostChatId; },
      saveChat: (...args: any[]) => h.save(...args),
    },
  };
});

vi.mock('../../../src/data/gateways/chat-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    getChatArray_ACU: () => h.chat,
    saveChatToHostStrict_ACU: (...args: any[]) => h.save(...args),
    saveChatToHost_ACU: (...args: any[]) => h.save(...args),
    saveChatToHostCoalesced_ACU: (...args: any[]) => h.save(...args),
    getCurrentChatId_ACU: () => h.scope.chatKey,
  };
});

vi.mock('../../../src/service/runtime/state-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    get settings_ACU() { return h.settings; },
    get currentChatFileIdentifier_ACU() { return h.scope.chatKey; },
    getCurrentIsolationKey_ACU: () => h.scope.isolationKey,
    get allChatMessages_ACU() { return h.chat; },
  };
});

vi.mock('../../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => h.storageMode,
  isSqliteMode: () => h.storageMode === 'sqlite',
}));

vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: (...args: any[]) => h.reload(...args),
  didSqliteFallbackAfterReload_ACU: () => h.didFallback(),
}));

vi.mock('../../../src/service/table/table-write-transaction', () => ({
  runTableWriteTransaction_ACU: async (_options: any, task: any) => task({
    baseRevision: 'rev-k3b',
    assertFresh: () => undefined,
    runCommit: async (commit: any) => {
      h.beforeRunCommit?.();
      return commit();
    },
  }),
}));

import {
  clearLiveReplayCache_ACU,
  collectScheduleSummaryFromFramesV2_ACU,
  deriveSheetLifecycleFromFramesV2_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
  validateCurrentChatTableRecovery_ACU,
} from '../../../src/service/table/storage-frame-v2-replay';
import {
  assertSingleActiveFullCheckpointV2_ACU,
  commitCurrentFloorTemplateChanges_ACU,
  hasAnyV2Checkpoint_ACU,
  persistTableMutationLogV2_ACU,
} from '../../../src/service/table/storage-frame-v2-persist';
import { resolveTemplateSwitchMode_ACU } from '../../../src/service/table/template-switch-mode-resolver';
import {
  createV2HistoryRewriteState_ACU,
  exportCurrentChatRawV2FramesBackup_ACU,
  hasAnyBlockingRecoveryBackup_ACU,
} from '../../../src/service/table/table-v2-recovery-service';
import * as partialRecoveryScan from '../../../src/service/table/v2-partial-recovery-scan';

function makeSheet(uid: string, name: string, rows: any[][] = [], orderNo = 0) {
  return {
    uid,
    name,
    content: [['row_id', '名称'], ...rows],
    sourceData: {
      note: '',
      initNode: '',
      deleteNode: '',
      updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT -- 名称\n);`,
    },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo,
  };
}

function makeThreeSheetData() {
  return {
    mate: { type: 'acu', version: 1 },
    sheet_bag: makeSheet('bag', '背包', [['1', '铁剑']], 0),
    sheet_ally: makeSheet('ally', '同伴', [['1', '艾莉丝']], 1),
    sheet_quest: makeSheet('quest', '任务', [['1', '讨伐史莱姆']], 2),
  };
}

function makeAiMessage(mes: string, tagData?: Record<string, any>) {
  const msg: Record<string, any> = { is_user: false, mes };
  if (tagData !== undefined) {
    msg.TavernDB_ACU_IsolatedData = { '': tagData };
  }
  return msg;
}

async function buildRealThreeSheetChatWithHidden(): Promise<void> {
  h.chat = [makeAiMessage('AI 1')];
  const initialData = {
    ...makeThreeSheetData(),
    sheet_secret: makeSheet('secret', '隐藏档案', [['1', '旧线索']], 3),
  };
  const initPersist = await persistTableMutationLogV2_ACU({
    targetMessageIndex: 0,
    isolationKey: '',
    source: 'auto_fill',
    afterData: initialData as any,
    operations: [],
    filledSheetKeys: ['sheet_bag', 'sheet_ally', 'sheet_quest', 'sheet_secret'],
    candidateChangedSheetKeys: ['sheet_bag', 'sheet_ally', 'sheet_quest', 'sheet_secret'],
    transactionContext: {
      baseRevision: 'rev-init',
      assertFresh: () => undefined,
      runCommit: async (commit: any) => commit(),
    },
  });
  expect(initPersist.saved).toBe(true);
  // 第 2 层：通过真实模板提交隐藏 sheet_secret
  h.chat.push(makeAiMessage('AI 2'));
  const hideRes = await commitCurrentFloorTemplateChanges_ACU({
    isolationKey: '',
    sheetChanges: [{ kind: 'hide', sheetKey: 'sheet_secret', sheetData: initialData.sheet_secret as any }],
    guideData: makeThreeSheetData() as any,
    templateSource: makeThreeSheetData() as any,
    syncTemplateScope: false,
    hideSourcePresetName: '旧预设',
    source: 'test_setup',
    reason: 'hide_secret',
    storageMode: h.storageMode,
  });
  expect(hideRes).toMatchObject({ saved: true });
  // 第 3 层：正常更新背包和同伴
  h.chat.push(makeAiMessage('AI 3'));
  const floor3After = {
    mate: { type: 'acu', version: 1 },
    sheet_bag: makeSheet('bag', '背包', [['1', '铁剑'], ['2', '秘银盾']], 0),
    sheet_ally: makeSheet('ally', '同伴', [['1', '艾莉丝'], ['2', '鲍勃']], 1),
    sheet_quest: makeSheet('quest', '任务', [['1', '讨伐史莱姆']], 2),
  };
  const floor3Res = await persistTableMutationLogV2_ACU({
    targetMessageIndex: 2,
    isolationKey: '',
    source: 'auto_fill',
    afterData: floor3After as any,
    operations: [
      { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '秘银盾'] },
      { kind: 'row_upsert', sheetKey: 'sheet_ally', rowId: '2', cells: ['2', '鲍勃'] },
    ],
    filledSheetKeys: ['sheet_bag', 'sheet_ally'],
    candidateChangedSheetKeys: ['sheet_bag', 'sheet_ally'],
    transactionContext: {
      baseRevision: 'rev-floor3',
      assertFresh: () => undefined,
      runCommit: async (commit: any) => commit(),
    },
  });
  expect(floor3Res.saved).toBe(true);
  // 第 4 层：正常更新任务表，之后由用例损坏该条记录
  h.chat.push(makeAiMessage('AI 4'));
  const floor4After = {
    ...floor3After,
    sheet_quest: makeSheet('quest', '任务', [['1', '讨伐史莱姆'], ['2', '寻找龙玉']], 2),
  };
  const floor4Res = await persistTableMutationLogV2_ACU({
    targetMessageIndex: 3,
    isolationKey: '',
    source: 'auto_fill',
    afterData: floor4After as any,
    operations: [
      { kind: 'row_upsert', sheetKey: 'sheet_quest', rowId: '2', cells: ['2', '寻找龙玉'] },
    ],
    filledSheetKeys: ['sheet_quest'],
    candidateChangedSheetKeys: ['sheet_quest'],
    transactionContext: {
      baseRevision: 'rev-floor4',
      assertFresh: () => undefined,
      runCommit: async (commit: any) => commit(),
    },
  });
  expect(floor4Res.saved).toBe(true);
  h.save.mockClear();
  clearLiveReplayCache_ACU();
}

describe.each(['native', 'sqlite'] as const)('K3B 服务层情形判断、选项生成与安全写入 [%s]', (mode) => {
  beforeEach(() => {
    h.storageMode = mode;
    h.settings.storageMode = mode;
    h.chat = [];
    h.scope = { chatKey: `k3b-chat-a-${mode}`, hostChatId: `k3b-chat-a-${mode}`, isolationKey: '' };
    h.save.mockReset().mockResolvedValue(undefined);
    h.reload.mockReset().mockResolvedValue({ ok: true, degraded: false });
    h.didFallback.mockReset().mockReturnValue(false);
    h.beforeRunCommit = null;
    clearLiveReplayCache_ACU();
  });

  it('1. 三张表坏一张：三个选项各走一遍，校验完好表、进度、隐藏表、冷回放与不重复拦截', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    const executeChoice = (partialRecoveryScan as any).executeUnreadableRecoveryChoice_ACU;
    expect(typeof prepareChoices).toBe('function');
    expect(typeof executeChoice).toBe('function');

    await buildRealThreeSheetChatWithHidden();
    // 损坏第 4 层（messageIndex=3, aiFloor=4）中指向 sheet_quest 的单条操作
    h.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0] = {
      kind: 'row_upsert',
      sheetKey: 'sheet_quest',
      rowId: '2',
      cells: 'corrupt-cells-not-array',
    };
    const snapshotBefore = JSON.stringify(h.chat);

    const plan = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
      runtimeTableData: makeThreeSheetData() as any,
    });
    expect(plan).not.toBeNull();
    expect(plan.scenario).toBe('partial_unreadable');
    expect(plan.unreadableSheets).toHaveLength(1);
    const questItem = plan.unreadableSheets[0];
    expect(questItem.sheetKey).toBe('sheet_quest');
    expect(questItem.sheetName).toBe('任务');
    expect(questItem.damagedFloors.some((f: any) => f.messageIndex === 3 && f.aiFloor === 4)).toBe(true);
    expect(questItem.missingFromAiFloor).toBe(4);
    expect(questItem.availableChoices).toEqual(['use_last_usable', 'start_empty', 'cancel']);

    // 1a. 取消：零写入
    const cancelState = createV2HistoryRewriteState_ACU();
    const cancelRes = await executeChoice(plan, { kind: 'cancel' }, { rewriteState: cancelState });
    expect(cancelRes.outcome).toBe('cancelled');
    expect(h.save).not.toHaveBeenCalled();
    expect(JSON.stringify(h.chat)).toBe(snapshotBefore);
    expect(cancelState.rewriteUsed).toBe(false);

    // 1b. 使用最后可用内容
    const usableState = createV2HistoryRewriteState_ACU();
    const usableRes = await executeChoice(
      plan,
      { kind: 'resolve_sheets', sheetDecisions: { sheet_quest: 'use_last_usable' } },
      { rewriteState: usableState },
    );
    expect(usableRes.outcome).toBe('committed');
    expect(usableState.rewriteUsed).toBe(true);
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'k3b-usable')).toBeNull();
    clearLiveReplayCache_ACU();
    const replayUsable = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayUsable?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '秘银盾']]);
    expect(replayUsable?.data.sheet_ally?.content).toEqual([['row_id', '名称'], ['1', '艾莉丝'], ['2', '鲍勃']]);
    expect(replayUsable?.data.sheet_quest?.content).toEqual([['row_id', '名称'], ['1', '讨伐史莱姆']]);
    const lifecycleUsable = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '');
    expect(lifecycleUsable.hiddenSheetKeys).toEqual(['sheet_secret']);
    expect(lifecycleUsable.statusBySheetKey.sheet_secret?.restoreSourceData?.content).toEqual([['row_id', '名称'], ['1', '旧线索']]);
    const scheduleUsable = collectScheduleSummaryFromFramesV2_ACU(h.chat, '');
    expect(scheduleUsable.sheet_bag?.lastFilledAiFloor).toBe(3);
    expect(scheduleUsable.sheet_ally?.lastFilledAiFloor).toBe(3);
    expect((await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' })).success).toBe(true);
    expect(await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '切换当前聊天模板' })).toBeNull();

    // 1c. 该表从空表开始
    await buildRealThreeSheetChatWithHidden();
    h.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0] = {
      kind: 'row_upsert',
      sheetKey: 'sheet_quest',
      rowId: '2',
      cells: 'corrupt-cells-not-array',
    };
    const planEmpty = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
    });
    const emptyState = createV2HistoryRewriteState_ACU();
    const emptyRes = await executeChoice(
      planEmpty,
      { kind: 'resolve_sheets', sheetDecisions: { sheet_quest: 'start_empty' } },
      { rewriteState: emptyState },
    );
    expect(emptyRes.outcome).toBe('committed');
    clearLiveReplayCache_ACU();
    const replayEmpty = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayEmpty?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '秘银盾']]);
    expect(replayEmpty?.data.sheet_ally?.content).toEqual([['row_id', '名称'], ['1', '艾莉丝'], ['2', '鲍勃']]);
    expect(replayEmpty?.data.sheet_quest?.content).toEqual([['row_id', '名称']]);
    expect(deriveSheetLifecycleFromFramesV2_ACU(h.chat, '').hiddenSheetKeys).toEqual(['sheet_secret']);
    expect((await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' })).success).toBe(true);
    // 再次检查不因同一批旧记录重复拦截
    expect(await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '切换当前聊天模板' })).toBeNull();
  });

  it('2. 坏记录只指向隐藏表：询问用户且选择从空表开始后写入空隐藏事件并保持隐藏', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    const executeChoice = (partialRecoveryScan as any).executeUnreadableRecoveryChoice_ACU;
    await buildRealThreeSheetChatWithHidden();
    // 损坏第 2 层（messageIndex=1）上指向 sheet_secret 的隐藏事件，使其既损坏又无其他可信隐藏数据
    const frame1 = h.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
    if (Array.isArray(frame1.sheetTimelineEvents) && frame1.sheetTimelineEvents.length > 0) {
      frame1.sheetTimelineEvents[0].checkpoint.data = { invalid: true };
    }
    if (frame1.perSheetCheckpoints?.sheet_secret) {
      frame1.perSheetCheckpoints.sheet_secret.data = { invalid: true };
    }
    // 从第 1 层 full checkpoint 中移除 sheet_secret，模拟该隐藏表无其他可信数据
    delete h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_secret;
    clearLiveReplayCache_ACU();

    const secretDef = makeSheet('secret', '隐藏档案', [], 3);
    const plan = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
      templateSheetDefinitions: { sheet_secret: secretDef as any },
    });
    expect(plan).not.toBeNull();
    expect(plan.scenario).toBe('partial_unreadable');
    const secretItem = plan.unreadableSheets.find((item: any) => item.sheetKey === 'sheet_secret');
    expect(secretItem).toBeDefined();
    expect(secretItem.isHidden).toBe(true);
    expect(secretItem.hasTrustedData).toBe(false);
    // 无可用内容且有真实表头定义时不显示 use_last_usable，提供 start_empty / cancel
    expect(secretItem.availableChoices).toEqual(['start_empty', 'cancel']);

    const rewriteState = createV2HistoryRewriteState_ACU();
    const res = await executeChoice(
      plan,
      { kind: 'resolve_sheets', sheetDecisions: { sheet_secret: 'start_empty' } },
      { rewriteState },
    );
    expect(res.outcome).toBe('committed');
    clearLiveReplayCache_ACU();
    const replay = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replay?.data.sheet_secret).toBeUndefined();
    expect(replay?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '秘银盾']]);
    const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '');
    expect(lifecycle.hiddenSheetKeys).toEqual(['sheet_secret']);
    expect(lifecycle.statusBySheetKey.sheet_secret?.restoreSourceData?.content).toEqual([['row_id', '名称']]);
    expect((await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' })).success).toBe(true);
    expect(await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '切换当前聊天模板' })).toBeNull();
  });

  it('3. 坏记录无法归属与 messageIndex < 0：如实说明无法判断影响哪些表，不得声称其他表完好', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    const formatFloor = (partialRecoveryScan as any).formatUnreadableFloorLabel_ACU;
    expect(formatFloor(-1, -1)).toBe('无法定位楼层');

    await buildRealThreeSheetChatWithHidden();
    // 在第 4 层写入无法解析的隔离容器（人工构造坏容器），属于根后无法归属坏记录
    h.chat[3].TavernDB_ACU_IsolatedData = '{corrupt-json';
    clearLiveReplayCache_ACU();

    const plan = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
    });
    expect(plan).not.toBeNull();
    expect(plan.scenario).toBe('partial_unreadable');
    expect(plan.canGuaranteeOtherSheetsIntact).toBe(false);
    expect(plan.summaryMessage).toContain('无法判断影响哪些表');
    expect(plan.summaryMessage).not.toContain('其他表完好');
    expect(plan.summaryMessage).not.toContain('终止');
  });

  it('4. 与界面不一致：列出差异表和行数，取消零写入，采用后按聊天可读内容建档', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    const executeChoice = (partialRecoveryScan as any).executeUnreadableRecoveryChoice_ACU;
    await buildRealThreeSheetChatWithHidden();
    // 运行时界面比聊天历史少一行
    const staleRuntime = makeThreeSheetData();
    const snapshotBefore = JSON.stringify(h.chat);

    const plan = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '保存当前聊天模板',
      runtimeTableData: staleRuntime as any,
    });
    expect(plan).not.toBeNull();
    expect(plan.scenario).toBe('runtime_or_merge_mismatch');
    expect(plan.availableActions).toEqual(['adopt_readable', 'cancel']);
    expect(plan.summaryMessage).toContain('背包');
    expect(plan.summaryMessage).toContain('同伴');

    const cancelRes = await executeChoice(plan, { kind: 'cancel' }, { rewriteState: createV2HistoryRewriteState_ACU() });
    expect(cancelRes.outcome).toBe('cancelled');
    expect(h.save).not.toHaveBeenCalled();
    expect(JSON.stringify(h.chat)).toBe(snapshotBefore);

    const adoptState = createV2HistoryRewriteState_ACU();
    const adoptRes = await executeChoice(plan, { kind: 'adopt_readable' }, { rewriteState: adoptState });
    expect(adoptRes.outcome).toBe('committed');
    expect(adoptState.rewriteUsed).toBe(true);
    clearLiveReplayCache_ACU();
    const replay = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replay?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '秘银盾']]);
  });

  it('5. 只剩旧备份：可还原（还原/空白/取消）、不可安全还原（只给后两项）、模板空根阻挡（同一次保存降级再还原）与真实数据根拒绝降级', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    const executeChoice = (partialRecoveryScan as any).executeUnreadableRecoveryChoice_ACU;

    const backupData = {
      mate: { type: 'acu', version: 1 },
      sheet_bag: makeSheet('bag', '背包', [['1', '旧备份神剑']], 0),
    };
    const makeOnlyBackupChat = () => [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: [] },
        recoveryBackup: {
          version: 1,
          createdAt: 100,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 0,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'full', createdAt: 100, reason: 'init', data: JSON.parse(JSON.stringify(backupData)) },
            logEntries: [],
          },
        },
      }),
    ];

    // 5a. 可还原旧备份：三选项
    h.chat = makeOnlyBackupChat();
    const planRestorable = await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '手动填表' });
    expect(planRestorable?.scenario).toBe('only_recovery_backup');
    expect(planRestorable?.availableActions).toEqual(['restore_backup', 'blank_start_all', 'cancel']);

    // 取消零写入
    const chatBefore = JSON.stringify(h.chat);
    expect((await executeChoice(planRestorable, { kind: 'cancel' }, { rewriteState: createV2HistoryRewriteState_ACU() })).outcome).toBe('cancelled');
    expect(h.save).not.toHaveBeenCalled();
    expect(JSON.stringify(h.chat)).toBe(chatBefore);

    // 还原备份
    const restoreRes = await executeChoice(planRestorable, { kind: 'restore_backup' }, { rewriteState: createV2HistoryRewriteState_ACU() });
    expect(restoreRes.outcome).toBe('committed');
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'k3b-restore')).toBeNull();
    clearLiveReplayCache_ACU();
    const replayedRestored = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayedRestored?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '旧备份神剑']]);
    expect(exportCurrentChatRawV2FramesBackup_ACU('', h.chat).frameCount).toBeGreaterThan(0);

    // 全部从空白开始：走独立出口，不写空表完整存档，原备份仍可导出，且不再重复拦截
    h.chat = makeOnlyBackupChat();
    h.save.mockClear();
    const planBlank = await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '手动填表' });
    const blankRes = await executeChoice(planBlank, { kind: 'blank_start_all' }, { rewriteState: createV2HistoryRewriteState_ACU() });
    expect(blankRes.outcome).toBe('committed');
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(hasAnyV2Checkpoint_ACU(h.chat, '')).toBe(false);
    expect(resolveTemplateSwitchMode_ACU(h.chat, '').mode).toBe('pristine');
    expect((await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' })).success).toBe(true);
    expect(hasAnyBlockingRecoveryBackup_ACU(h.chat, '')).toBe(false);
    // 原备份仍保留且可导出
    const exportedAfterBlank = exportCurrentChatRawV2FramesBackup_ACU('', h.chat);
    expect(exportedAfterBlank.frameCount).toBeGreaterThan(0);
    expect(JSON.stringify(exportedAfterBlank)).toContain('旧备份神剑');
    // 再次检查不重复拦截
    expect(await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '手动填表' })).toBeNull();

    // 5b. 备份不能安全还原（多楼层存在两份内容不同的主备份）：说明原因，只给后两项
    h.chat = [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: [] },
        recoveryBackup: {
          version: 1,
          createdAt: 100,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 0,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'full', createdAt: 100, reason: 'init', data: backupData },
            logEntries: [],
          },
        },
      }),
      makeAiMessage('AI 2', {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: [] },
        recoveryBackup: {
          version: 1,
          createdAt: 200,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 1,
          storageFrame: {
            version: 2,
            checkpoint: {
              kind: 'full',
              createdAt: 200,
              reason: 'init',
              data: { mate: { type: 'acu', version: 1 }, sheet_bag: makeSheet('bag', '背包', [['1', '另一份备份盾']], 0) },
            },
            logEntries: [],
          },
        },
      }),
    ];
    const planBlockedBackup = await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '手动填表' });
    expect(planBlockedBackup?.scenario).toBe('only_recovery_backup');
    expect(planBlockedBackup?.availableActions).toEqual(['blank_start_all', 'cancel']);
    expect(planBlockedBackup?.summaryMessage).toContain('不同');

    // 5c. 模板空根阻挡还原（existing_active_base 且现有起点仅为模板空根）：同一次保存内降级空根再还原，最终只有 1 个完整存档
    h.chat = [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 300,
            reason: 'init',
            data: { mate: { type: 'acu', version: 1 }, sheet_bag: makeSheet('bag', '背包', [], 0) },
          },
          logEntries: [],
        },
        recoveryBackup: {
          version: 1,
          createdAt: 100,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 0,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'full', createdAt: 100, reason: 'init', data: JSON.parse(JSON.stringify(backupData)) },
            logEntries: [],
          },
        },
      }),
    ];
    h.save.mockClear();
    const planTemplateRootBlocked = await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '手动填表' });
    expect(planTemplateRootBlocked?.scenario).toBe('only_recovery_backup');
    expect(planTemplateRootBlocked?.availableActions).toEqual(['restore_backup', 'blank_start_all', 'cancel']);
    const demoteRestoreRes = await executeChoice(
      planTemplateRootBlocked,
      { kind: 'restore_backup' },
      { rewriteState: createV2HistoryRewriteState_ACU() },
    );
    expect(demoteRestoreRes.outcome).toBe('committed');
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'k3b-demote-restore')).toBeNull();
    clearLiveReplayCache_ACU();
    const replayedDemoteRestore = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayedDemoteRestore?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '旧备份神剑']]);

    // 5d. 现有起点含真实数据时不得降级空根还原
    h.chat = [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 300,
            reason: 'init',
            data: { mate: { type: 'acu', version: 1 }, sheet_bag: makeSheet('bag', '背包', [['1', '当前真实数据']], 0) },
          },
          logEntries: [],
        },
        recoveryBackup: {
          version: 1,
          createdAt: 100,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 0,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'full', createdAt: 100, reason: 'init', data: JSON.parse(JSON.stringify(backupData)) },
            logEntries: [],
          },
        },
      }),
    ];
    const realRootEligibility = (await import('../../../src/service/table/table-v2-recovery-service'))
      .evaluateRecoveryBackupRestoreEligibility_ACU(h.chat, '');
    expect(realRootEligibility.canRestore).toBe(false);
    expect(realRootEligibility.requiresTemplateRootDemotion).toBe(false);
    expect(realRootEligibility.blockedReasonCode).toBe('existing_active_base');
  });

  it('6. 全部读不出且无旧备份：只给全部从空白开始与取消，归档坏记录可导出且不写空表存档', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    const executeChoice = (partialRecoveryScan as any).executeUnreadableRecoveryChoice_ACU;
    // 人工构造全部损坏且无旧备份
    h.chat = [
      makeAiMessage('AI 1', { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: 'corrupt' } }),
    ];
    const plan = await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '切换当前聊天模板' });
    expect(plan?.scenario).toBe('none_readable');
    expect(plan?.availableActions).toEqual(['blank_start_all', 'cancel']);

    const blankRes = await executeChoice(plan, { kind: 'blank_start_all' }, { rewriteState: createV2HistoryRewriteState_ACU() });
    expect(blankRes.outcome).toBe('committed');
    expect(hasAnyV2Checkpoint_ACU(h.chat, '')).toBe(false);
    expect(resolveTemplateSwitchMode_ACU(h.chat, '').mode).toBe('pristine');
    expect((await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' })).success).toBe(true);
    expect(exportCurrentChatRawV2FramesBackup_ACU('', h.chat).frameCount).toBeGreaterThan(0);
  });

  it('7. 表曾存在但无可信数据（flow-evidence）：底层仍拦截零写入，用户选该表从空表开始后引入同名表成功', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    const executeChoice = (partialRecoveryScan as any).executeUnreadableRecoveryChoice_ACU;
    // 先用真实入口在楼层 1 建立完好的 sheet_bag full checkpoint，再在楼层 0（根前）放置指向 sheet_old_quest 的坏记录
    h.chat = [makeAiMessage('AI 1'), makeAiMessage('AI 2')];
    const initBagRes = await persistTableMutationLogV2_ACU({
      targetMessageIndex: 1,
      isolationKey: '',
      source: 'auto_fill',
      afterData: {
        mate: { type: 'acu', version: 1 },
        sheet_bag: makeSheet('bag', '背包', [['1', '铁剑']], 0),
      } as any,
      operations: [],
      filledSheetKeys: ['sheet_bag'],
      candidateChangedSheetKeys: ['sheet_bag'],
      transactionContext: {
        baseRevision: 'rev-bag',
        assertFresh: () => undefined,
        runCommit: async (commit: any) => commit(),
      },
    });
    expect(initBagRes.saved).toBe(true);
    h.chat[0].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          perSheetCheckpoints: {
            sheet_old_quest: { kind: 'sheet_full', sheetKey: 'sheet_old_quest', data: { invalid: true } },
          },
          logEntries: [],
        },
      },
    };
    h.save.mockClear();
    clearLiveReplayCache_ACU();

    const newQuestSheet = makeSheet('old_quest', '任务', [], 1);
    const guideWithQuest = {
      mate: { type: 'acu', version: 1 },
      sheet_bag: makeSheet('bag', '背包', [], 0),
      sheet_old_quest: newQuestSheet,
    };
    // 底层提交必须保持拦截与零写入
    const chatBefore = JSON.stringify(h.chat);
    const blockedCommit = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_old_quest', sheetData: newQuestSheet as any }],
      guideData: guideWithQuest as any,
      templateSource: guideWithQuest as any,
      syncTemplateScope: false,
      source: 'test_evidence',
      reason: 'intro_old_quest',
      storageMode: h.storageMode,
    });
    expect(blockedCommit.saved).toBe(false);
    expect(['reveal_source_missing', 'history_indeterminate']).toContain(blockedCommit.historyBlock?.code);
    expect(h.save).not.toHaveBeenCalled();
    expect(JSON.stringify(h.chat)).toBe(chatBefore);

    // K3B 针对 historyBlock 生成选择：仅允许「该表从空表开始」或「取消」
    const evidencePlan = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
      historyBlock: blockedCommit.historyBlock,
      templateSheetDefinitions: { sheet_old_quest: newQuestSheet as any },
    });
    expect(evidencePlan?.scenario).toBe('evidence_only_sheet');
    expect(evidencePlan?.availableActions).toEqual(['start_empty', 'cancel']);

    const execRes = await executeChoice(
      evidencePlan,
      { kind: 'start_empty_evidence_sheet' },
      { rewriteState: createV2HistoryRewriteState_ACU() },
    );
    expect(execRes.outcome).toBe('committed');
    clearLiveReplayCache_ACU();

    // 用户选择空表开始后，再次引入该表通过，不再因同一批旧记录重复拦截
    const retryCommit = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_old_quest', sheetData: newQuestSheet as any }],
      guideData: guideWithQuest as any,
      templateSource: guideWithQuest as any,
      syncTemplateScope: false,
      source: 'test_evidence_retry',
      reason: 'intro_old_quest_retry',
      storageMode: h.storageMode,
    });
    expect(retryCommit.saved).toBe(true);
    clearLiveReplayCache_ACU();
    const finalReplay = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(finalReplay?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑']]);
    expect(finalReplay?.data.sheet_old_quest?.content).toEqual([['row_id', '名称']]);
  });

  it('8. 安全护栏：写入前重扫变化拒绝写入、切换聊天零误写、保存失败回滚、预算耗尽拒绝写入', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    const executeChoice = (partialRecoveryScan as any).executeUnreadableRecoveryChoice_ACU;
    await buildRealThreeSheetChatWithHidden();
    h.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0] = {
      kind: 'row_upsert',
      sheetKey: 'sheet_quest',
      rowId: '2',
      cells: 'corrupt',
    };

    const plan = await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '切换当前聊天模板' });

    // 8a. 预算已用尽 -> 零写入
    const usedState = createV2HistoryRewriteState_ACU();
    usedState.rewriteUsed = true;
    const budgetRes = await executeChoice(
      plan,
      { kind: 'resolve_sheets', sheetDecisions: { sheet_quest: 'use_last_usable' } },
      { rewriteState: usedState },
    );
    expect(budgetRes.outcome).toBe('rewrite_budget_exhausted');
    expect(h.save).not.toHaveBeenCalled();

    // 8b. 写入前聊天变化 -> 重扫不一致拒绝写入
    const chatSnap = JSON.stringify(h.chat);
    h.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0] = {
      kind: 'row_upsert',
      sheetKey: 'sheet_bag',
      rowId: '99',
      cells: ['99', '中途插入'],
    };
    const staleRes = await executeChoice(
      plan,
      { kind: 'resolve_sheets', sheetDecisions: { sheet_quest: 'use_last_usable' } },
      { rewriteState: createV2HistoryRewriteState_ACU() },
    );
    expect(staleRes.outcome).toBe('stale_changed');
    expect(h.save).not.toHaveBeenCalled();
    h.chat = JSON.parse(chatSnap);

    // 8c. 弹窗等待期间切换聊天 -> 不改动新聊天
    const freshPlan = await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '切换当前聊天模板' });
    const newChat = [makeAiMessage('新聊天 AI 1')];
    const newChatBefore = JSON.stringify(newChat);
    h.chat = newChat;
    h.scope.chatKey = `k3b-chat-b-${mode}`;
    h.scope.hostChatId = `k3b-chat-b-${mode}`;
    const switchedRes = await executeChoice(
      freshPlan,
      { kind: 'resolve_sheets', sheetDecisions: { sheet_quest: 'use_last_usable' } },
      { rewriteState: createV2HistoryRewriteState_ACU() },
    );
    expect(switchedRes.outcome).toBe('scope_switched');
    expect(h.save).not.toHaveBeenCalled();
    expect(JSON.stringify(h.chat)).toBe(newChatBefore);

    // 8d. 保存失败 -> 回滚原聊天
    h.scope.chatKey = `k3b-chat-a-${mode}`;
    h.scope.hostChatId = `k3b-chat-a-${mode}`;
    h.chat = JSON.parse(chatSnap);
    const planFail = await prepareChoices({ chat: h.chat, isolationKey: '', actionText: '切换当前聊天模板' });
    h.save.mockRejectedValueOnce(new Error('host save failed'));
    const failRes = await executeChoice(
      planFail,
      { kind: 'resolve_sheets', sheetDecisions: { sheet_quest: 'use_last_usable' } },
      { rewriteState: createV2HistoryRewriteState_ACU() },
    );
    expect(failRes.outcome).toBe('commit_failed');
    expect(JSON.stringify(h.chat)).toBe(chatSnap);
  });

  it('9. [步骤一-1] 曾存在表与其他读不出表共存：同一次选择全部列出并逐表选择，不得静默丢表或静默截断', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    const executeChoice = (partialRecoveryScan as any).executeUnreadableRecoveryChoice_ACU;

    // 楼层 0（根前）：指向 sheet_old_quest 的坏记录；楼层 1（根）：完好 sheet_bag + sheet_ally；楼层 2：sheet_ally 损坏
    h.chat = [makeAiMessage('AI 1'), makeAiMessage('AI 2'), makeAiMessage('AI 3')];
    const initRes = await persistTableMutationLogV2_ACU({
      targetMessageIndex: 1,
      isolationKey: '',
      source: 'auto_fill',
      afterData: {
        mate: { type: 'acu', version: 1 },
        sheet_bag: makeSheet('bag', '背包', [['1', '铁剑']], 0),
        sheet_ally: makeSheet('ally', '同伴', [['1', '艾莉丝']], 1),
      } as any,
      operations: [],
      filledSheetKeys: ['sheet_bag', 'sheet_ally'],
      candidateChangedSheetKeys: ['sheet_bag', 'sheet_ally'],
      transactionContext: {
        baseRevision: 'rev-init-9',
        assertFresh: () => undefined,
        runCommit: async (commit: any) => commit(),
      },
    });
    expect(initRes.saved).toBe(true);
    const floor2Res = await persistTableMutationLogV2_ACU({
      targetMessageIndex: 2,
      isolationKey: '',
      source: 'auto_fill',
      afterData: {
        mate: { type: 'acu', version: 1 },
        sheet_bag: makeSheet('bag', '背包', [['1', '铁剑']], 0),
        sheet_ally: makeSheet('ally', '同伴', [['1', '艾莉丝'], ['2', '鲍勃']], 1),
      } as any,
      operations: [
        { kind: 'row_upsert', sheetKey: 'sheet_ally', rowId: '2', cells: ['2', '鲍勃'] },
      ],
      filledSheetKeys: ['sheet_ally'],
      candidateChangedSheetKeys: ['sheet_ally'],
      transactionContext: {
        baseRevision: 'rev-f2-9',
        assertFresh: () => undefined,
        runCommit: async (commit: any) => commit(),
      },
    });
    expect(floor2Res.saved).toBe(true);
    // 人工损坏楼层 0（根前目标表）与楼层 2（根后另一张表）
    h.chat[0].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          perSheetCheckpoints: {
            sheet_old_quest: { kind: 'sheet_full', sheetKey: 'sheet_old_quest', data: { invalid: true } },
          },
          logEntries: [],
        },
      },
    };
    h.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0] = {
      kind: 'row_upsert',
      sheetKey: 'sheet_ally',
      rowId: '2',
      cells: 'corrupt-cells',
    };
    h.save.mockClear();
    clearLiveReplayCache_ACU();

    const newQuestSheet = makeSheet('old_quest', '任务', [], 2);
    const plan = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
      historyBlock: {
        code: 'history_indeterminate',
        indeterminateScope: 'before_root_target_corrupt',
        sheetKey: 'sheet_old_quest',
        sheetName: '任务',
        messageIndex: 0,
        aiFloor: 1,
        reason: '根前记录指向该表但结构损坏',
      },
      templateSheetDefinitions: { sheet_old_quest: newQuestSheet as any },
    });
    expect(plan).not.toBeNull();
    const listedKeys = plan.unreadableSheets.map((s: any) => s.sheetKey).sort();
    expect(listedKeys).toEqual(['sheet_ally', 'sheet_old_quest']);

    // 不得通过 start_empty_evidence_sheet 绕过另一张读不出表直接静默截断写入
    const bypassRes = await executeChoice(
      plan,
      { kind: 'start_empty_evidence_sheet' },
      { rewriteState: createV2HistoryRewriteState_ACU() },
    );
    expect(bypassRes.outcome).toBe('invalid_selection');
    expect(h.save).not.toHaveBeenCalled();

    // 通过逐表选择同时决定 sheet_old_quest 与 sheet_ally，成功保存且不丢表
    const resolveRes = await executeChoice(
      plan,
      {
        kind: 'resolve_sheets',
        sheetDecisions: {
          sheet_old_quest: 'start_empty',
          sheet_ally: 'use_last_usable',
        },
      },
      { rewriteState: createV2HistoryRewriteState_ACU() },
    );
    expect(resolveRes.outcome).toBe('committed');
    expect(h.save).toHaveBeenCalledTimes(1);
    clearLiveReplayCache_ACU();
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑']]);
    expect(replayed?.data.sheet_ally?.content).toEqual([['row_id', '名称'], ['1', '艾莉丝']]);
    const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '');
    expect(lifecycle.hiddenSheetKeys).toContain('sheet_old_quest');
    expect(lifecycle.statusBySheetKey.sheet_old_quest?.restoreSourceData?.content).toEqual([['row_id', '名称']]);
  });

  it('10. [步骤一-2] 兼容读取可完整读出全部表且无根后无法归属坏记录：与界面不一致或归并覆盖冲突归情形 2，与界面一致返回 null 走自动建档', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    // 10a. 人工构造兼容回放可读（sql_sheet_batch 遇重复 row_id 仅严格回放失败，兼容回放完整读出）的历史
    h.chat = [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 100,
            reason: 'init',
            data: {
              mate: { type: 'acu', version: 1 },
              sheet_bag: makeSheet('bag', '背包', [['1', '旧铁剑'], ['1', '重复编号盾']], 0),
              sheet_ally: makeSheet('ally', '同伴', [['1', '艾莉丝']], 1),
            },
          },
          logEntries: [],
        },
      }),
      makeAiMessage('AI 2', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          logEntries: [
            {
              seq: 1,
              createdAt: 200,
              source: 'auto_fill',
              operations: [
                {
                  kind: 'sql_sheet_batch',
                  sheetKey: 'sheet_bag',
                  statements: ["INSERT INTO bag (row_id, name) VALUES (2, '新药水');"],
                },
              ],
            },
          ],
        },
      }),
    ];
    clearLiveReplayCache_ACU();

    const diagBefore = await partialRecoveryScan.diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagBefore.overallStatus).toBe('partial_readable');
    expect(diagBefore.scan.canGuaranteeOtherSheetsIntact).toBe(true);

    // 运行时界面与兼容读出结果不一致 -> 应归为情形 2（runtime_or_merge_mismatch），不得误报 partial_unreadable
    const mismatchRuntime = {
      mate: { type: 'acu', version: 1 },
      sheet_bag: makeSheet('bag', '背包', [['1', '旧铁剑']], 0),
      sheet_ally: makeSheet('ally', '同伴', [['1', '艾莉丝']], 1),
    };
    const planMismatch = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
      runtimeTableData: mismatchRuntime as any,
    });
    expect(planMismatch?.scenario).toBe('runtime_or_merge_mismatch');
    expect(planMismatch?.availableActions).toEqual(['adopt_readable', 'cancel']);
    expect(planMismatch?.runtimeDiffs.some((d: any) => d.sheetKey === 'sheet_bag')).toBe(true);

    // 运行时界面与兼容读出结果一致 -> 应返回 null（走现有自动建档，不弹选择）
    const compatReplayed = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      allowTemporaryTemplateBaseline: false,
      backgroundFixation: 'skip',
    });
    expect(compatReplayed?.baseKind).toBe('compat_tolerant_replay');
    const planConsistent = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
      runtimeTableData: compatReplayed?.data as any,
    });
    expect(planConsistent).toBeNull();

    // 10b. 兼容归并覆盖过内容不同的行 -> 应归为情形 2（runtime_or_merge_mismatch），不得误报 partial_unreadable
    h.chat = [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 100,
            reason: 'init',
            data: {
              mate: { type: 'acu', version: 1 },
              sheet_legacy: makeSheet('bag1', '背包', [['1', '旧剑']], 0),
              sheet_beibao: makeSheet('bag2', '背包', [['1', '新剑']], 1),
            },
          },
          logEntries: [],
        },
      }),
    ];
    clearLiveReplayCache_ACU();
    const planMergeConflict = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
    });
    expect(planMergeConflict?.scenario).toBe('runtime_or_merge_mismatch');
    expect(planMergeConflict?.availableActions).toEqual(['adopt_readable', 'cancel']);
    expect(planMergeConflict?.conflictingIdentityMerges).toHaveLength(1);
  });

  it('11. [步骤一-3] 找不到真实表结构时不得编造 [row_id, 内容]，不提供该表从空表开始并保留全部从空白开始出路', async () => {
    const prepareChoices = (partialRecoveryScan as any).prepareUnreadableRecoveryChoices_ACU;
    const executeChoice = (partialRecoveryScan as any).executeUnreadableRecoveryChoice_ACU;

    // 楼层 0（根前）：指向 sheet_ghost 的损坏单表检查点；楼层 1（根）：只有 sheet_bag，全聊天及入参中均无 sheet_ghost 真实结构
    h.chat = [makeAiMessage('AI 1'), makeAiMessage('AI 2')];
    const initRes = await persistTableMutationLogV2_ACU({
      targetMessageIndex: 1,
      isolationKey: '',
      source: 'auto_fill',
      afterData: {
        mate: { type: 'acu', version: 1 },
        sheet_bag: makeSheet('bag', '背包', [['1', '铁剑']], 0),
      } as any,
      operations: [],
      filledSheetKeys: ['sheet_bag'],
      candidateChangedSheetKeys: ['sheet_bag'],
      transactionContext: {
        baseRevision: 'rev-11',
        assertFresh: () => undefined,
        runCommit: async (commit: any) => commit(),
      },
    });
    expect(initRes.saved).toBe(true);
    h.chat[0].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          perSheetCheckpoints: {
            sheet_ghost: { kind: 'sheet_full', sheetKey: 'sheet_ghost', data: { broken: true } },
          },
          logEntries: [],
        },
      },
    };
    h.save.mockClear();
    clearLiveReplayCache_ACU();

    // 11a. evidence_only_sheet 缺少真实结构
    const evidencePlan = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
      historyBlock: {
        code: 'history_indeterminate',
        indeterminateScope: 'before_root_target_corrupt',
        sheetKey: 'sheet_ghost',
        sheetName: '幽灵表',
        messageIndex: 0,
        aiFloor: 1,
        reason: '根前记录损坏',
      },
    });
    expect(evidencePlan).not.toBeNull();
    const ghostItem = evidencePlan.unreadableSheets.find((s: any) => s.sheetKey === 'sheet_ghost');
    expect(ghostItem?.availableChoices).not.toContain('start_empty');
    expect(evidencePlan.availableActions).not.toContain('start_empty');
    expect(evidencePlan.availableActions).toContain('blank_start_all');
    expect(evidencePlan.availableActions).toContain('cancel');
    expect(evidencePlan.summaryMessage).toMatch(/表头|结构/);

    // 强行提交 start_empty_evidence_sheet 必须被拒绝且零写入
    const forcedEmpty = await executeChoice(
      evidencePlan,
      { kind: 'start_empty_evidence_sheet' },
      { rewriteState: createV2HistoryRewriteState_ACU() },
    );
    expect(forcedEmpty.outcome).toBe('invalid_selection');
    expect(h.save).not.toHaveBeenCalled();

    // 11b. partial_unreadable 中指向隐藏表的坏记录且找不到真实结构
    h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.sheetTimelineEvents = [
      { kind: 'sheet_hide', sheetKey: 'sheet_ghost', createdAt: 10, afterSeq: 0, snapshot: { invalid: true } },
    ];
    clearLiveReplayCache_ACU();
    const partialPlan = await prepareChoices({
      chat: h.chat,
      isolationKey: '',
      actionText: '切换当前聊天模板',
    });
    expect(partialPlan?.scenario).toBe('partial_unreadable');
    const ghostPartial = partialPlan.unreadableSheets.find((s: any) => s.sheetKey === 'sheet_ghost');
    expect(ghostPartial?.availableChoices).not.toContain('start_empty');
    expect(partialPlan.availableActions).toContain('blank_start_all');
    expect(partialPlan.availableActions).toContain('cancel');
    const forcedResolve = await executeChoice(
      partialPlan,
      { kind: 'resolve_sheets', sheetDecisions: { sheet_ghost: 'start_empty' } },
      { rewriteState: createV2HistoryRewriteState_ACU() },
    );
    expect(forcedResolve.outcome).toBe('invalid_selection');
    expect(h.save).not.toHaveBeenCalled();
  });

  it('12. [步骤一-4] 零根畸形帧：validateCurrentChatTableRecovery_ACU 识别损坏，空壳帧与新聊天仍通过', async () => {
    // 12a. 零根畸形 storageFrame.logEntries
    h.chat = [
      makeAiMessage('AI 1', { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: 'corrupt' } }),
    ];
    clearLiveReplayCache_ACU();
    const malformedRes = await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' });
    expect(malformedRes.success).toBe(false);

    // 12b. 零根损坏隔离容器 JSON 字符串
    h.chat = [{ is_user: false, mes: 'AI 1', TavernDB_ACU_IsolatedData: '{broken-json' }];
    clearLiveReplayCache_ACU();
    const corruptContainerRes = await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' });
    expect(corruptContainerRes.success).toBe(false);

    // 12c. 正常降级后仅剩 { version: 2, logEntries: [] } 空壳帧 -> 必须通过
    h.chat = [
      makeAiMessage('AI 1', { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: [] } }),
    ];
    clearLiveReplayCache_ACU();
    const emptyShellRes = await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' });
    expect(emptyShellRes.success).toBe(true);

    // 12d. 无表格历史的新聊天 -> 必须通过
    h.chat = [{ is_user: false, mes: 'AI 1' }];
    clearLiveReplayCache_ACU();
    const freshRes = await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' });
    expect(freshRes.success).toBe(true);
  });
});
