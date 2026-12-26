/**
 * K3B 第二步：接入前失败复现与接入后回归测试
 *
 * 覆盖：
 * 1. useUnreadableRecoveryChoiceFlow：写入已保存（rewriteState.rewriteUsed=true）后再抛错，必须返回 committedToOriginalChat=true 的 stopped 而非 error_fallback
 * 2. useTemplateRecoveryGuard：validation 失败且 prepareV2Recovery 返回 recoverable_from_recovery_backup 时须走三选一（含全部从空白开始），而非二选一 confirm
 * 3. orchestrateManualUpdate_ACU（手动重填与增量重填）：
 *    - 自动建档受阻接入 resolveUnreadableRecoveryChoice，选择后继续填表
 *    - 需确认恢复计划接入 confirmV2Recovery，确认后修复并继续，取消零写入
 *    - 表格为空只剩旧备份（含模板空根阻挡）走三选一而非二选一
 *    - 用户取消返回 cancelled=true、提示「已取消，未改动数据。」且不含「终止」
 *    - 手动停止任务后不得再提交尚未提交的历史改写
 * 4. orchestrateManualCatchUp_ACU（手动追平）：
 *    - 自动建档受阻与只剩旧备份（含模板空根）接入 resolveUnreadableRecoveryChoice
 *    - 取消零写入、返回 cancelled=true 且不含「终止」
 *    - 停止任务后不得再提交尚未提交的历史改写
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'k3b-step2-chat-a',
    hostChatId: 'k3b-step2-chat-a',
    isolationKey: '',
    storageMode: 'native' as 'native' | 'sqlite',
    chat: [] as any[],
    currentJsonTableData: null as Record<string, any> | null,
    tableTemplate: '',
    wasStoppedByUser: false,
    settings: {
      storageMode: 'native',
      dataIsolationEnabled: false,
      dataIsolationCode: '',
      skipUpdateFloors: 0,
      manualUpdateContextDepth: 5,
      manualUpdateBatchSize: 5,
      autoUpdateThreshold: 1,
      autoUpdateBatchSize: 5,
      autoUpdateEnabled: true,
      vectorMemoryEnabled: false,
      apiMode: 'custom',
      apiConfig: { useMainApi: true, url: '', model: '' },
    } as Record<string, any>,
  };
  const saveChatToHostStrict = vi.fn(async () => undefined);
  const reloadStorageProvider = vi.fn(async () => ({ ok: true, degraded: false }));
  return { state, saveChatToHostStrict, reloadStorageProvider };
});

vi.mock('../../src/shared/host-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/host-api')>();
  return {
    ...actual,
    SillyTavern_API_ACU: {
      getCurrentChatId: () => h.state.hostChatId,
      get chatId() { return h.state.hostChatId; },
    },
  };
});

vi.mock('../../src/data/gateways/chat-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    getChatArray_ACU: () => h.state.chat,
    saveChatToHost_ACU: (...args: any[]) => h.saveChatToHostStrict(...args),
    saveChatToHostStrict_ACU: (...args: any[]) => h.saveChatToHostStrict(...args),
    getCurrentChatId_ACU: () => h.state.chatKey,
  };
});

vi.mock('../../src/service/runtime/state-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    get settings_ACU() { return h.state.settings; },
    get currentJsonTableData_ACU() { return h.state.currentJsonTableData; },
    _set_currentJsonTableData_ACU: vi.fn((next: any) => { h.state.currentJsonTableData = next; }),
    get currentChatFileIdentifier_ACU() { return h.state.chatKey; },
    getCurrentIsolationKey_ACU: () => h.state.isolationKey,
    get TABLE_TEMPLATE_ACU() { return h.state.tableTemplate; },
    _set_TABLE_TEMPLATE_ACU: vi.fn((next: string) => { h.state.tableTemplate = next; }),
    get allChatMessages_ACU() { return h.state.chat; },
    get coreApisAreReady_ACU() { return true; },
    get isAutoUpdatingCard_ACU() { return false; },
    _set_isAutoUpdatingCard_ACU: vi.fn(),
    get wasStoppedByUser_ACU() { return h.state.wasStoppedByUser; },
    _set_wasStoppedByUser_ACU: vi.fn((v: boolean) => { h.state.wasStoppedByUser = Boolean(v); }),
    _set_manualExtraHint_ACU: vi.fn(),
  };
});

vi.mock('../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => h.state.storageMode,
  isSqliteMode: () => h.state.storageMode === 'sqlite',
}));

vi.mock('../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: (...args: any[]) => h.reloadStorageProvider(...args),
  didSqliteFallbackAfterReload_ACU: () => false,
  getActiveStorageProvider: () => null,
  ensureStorageProviderReady_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => h.state.chat),
  updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
  refreshMergedDataAndNotify_ACU: vi.fn(async () => ({ degraded: false })),
}));

import { clearLiveReplayCache_ACU } from '../../src/service/table/storage-frame-v2-replay';
import {
  createV2HistoryRewriteState_ACU,
} from '../../src/service/table/table-v2-recovery-service';
import { captureChatOperationScope_ACU } from '../../src/service/runtime/chat-operation-scope';
import {
  orchestrateManualCatchUp_ACU,
  orchestrateManualUpdate_ACU,
} from '../../src/service/table/update-orchestrator';
import { ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU } from '../../src/presentation-v2/composables/useTemplateRecoveryGuard';
import { runUnreadableRecoveryChoiceFlow_ACU } from '../../src/presentation-v2/composables/useUnreadableRecoveryChoiceFlow';
import { useDialogStore } from '../../src/presentation-v2/stores/dialog-store';
import { useToastStore, __resetToastStoreForTests } from '../../src/presentation-v2/stores/toast-store';

function makeSheet(name: string, rows: string[][], uid = 'inv', orderNo = 0) {
  return {
    uid,
    name,
    content: [['row_id', '名称'], ...rows],
    sourceData: {
      ddl: `CREATE TABLE ${uid} (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT\n);`,
    },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo,
  };
}

function makeTwoSheetData(rows0: string[][] = [['1', '铁剑']], rows1: string[][] = [['1', '击败史莱姆']]) {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_0: makeSheet('背包', rows0, 'inv', 0),
    sheet_1: makeSheet('任务', rows1, 'quest', 1),
  };
}

function aiMsg(storageFrame: any, tagExtras: Record<string, any> = {}) {
  return {
    is_user: false,
    mes: 'AI reply',
    TavernDB_ACU_IsolatedData: {
      '': {
        _acu_storage_version: 2,
        ...(storageFrame !== undefined ? { storageFrame } : {}),
        ...tagExtras,
      },
    },
  };
}

function resetEnv() {
  vi.clearAllMocks();
  clearLiveReplayCache_ACU();
  __resetToastStoreForTests();
  setActivePinia(createPinia());
  h.state.chatKey = 'k3b-step2-chat-a';
  h.state.hostChatId = 'k3b-step2-chat-a';
  h.state.isolationKey = '';
  h.state.storageMode = 'native';
  h.state.wasStoppedByUser = false;
  h.state.chat = [];
  const tpl = makeTwoSheetData([], []);
  h.state.tableTemplate = JSON.stringify(tpl);
  h.state.currentJsonTableData = JSON.parse(JSON.stringify(makeTwoSheetData()));
}

describe('K3B 第二步：核对与接入验证', () => {
  beforeEach(() => {
    resetEnv();
  });

  it('1. useUnreadableRecoveryChoiceFlow：写入已保存（rewriteUsed=true）后再抛错，必须返回 stopped(committedToOriginalChat=true) 而非 error_fallback', async () => {
    h.state.storageMode = 'sqlite';
    const backupData = makeTwoSheetData([['1', '旧剑']], [['1', '旧任务']]);
    h.state.chat = [
      aiMsg({ version: 2, logEntries: [] }, {
        recoveryBackup: {
          version: 1,
          createdAt: 100,
          recoveryKind: 'manual_refill_cleanup',
          sourceMessageIndex: 0,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'full', createdAt: 50, reason: 'init', data: backupData },
            logEntries: [],
          },
        },
      }),
    ];
    // 保存成功后重载失败，进入 presentStoppedOutcomeFeedback_ACU，再让 dialogStore.alert 抛错模拟已保存后的异常
    h.reloadStorageProvider.mockRejectedValueOnce(new Error('模拟重载失败'));
    const dialogStore = useDialogStore();
    vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce('restore_backup');
    vi.spyOn(dialogStore, 'alert').mockRejectedValueOnce(new Error('弹窗宿主渲染异常'));

    const rewriteState = createV2HistoryRewriteState_ACU();
    const scopeBefore = captureChatOperationScope_ACU(h.state.chat, '');
    const res = await runUnreadableRecoveryChoiceFlow_ACU({
      actionText: '手动填表',
      isolationKey: '',
      scopeBefore,
      rewriteState,
      runtimeTableData: makeTwoSheetData([], []) as any,
      showOutcomeFeedback: true,
      dialogStore,
      toastStore: useToastStore(),
    });

    expect(h.saveChatToHostStrict).toHaveBeenCalledTimes(1);
    expect(rewriteState.rewriteUsed).toBe(true);
    expect(res.status).toBe('stopped');
    if (res.status === 'stopped') {
      expect(res.committedToOriginalChat).toBe(true);
      expect(res.error).toContain('已保存');
    }
  });

  it('2. useTemplateRecoveryGuard：validation 失败且 prepareV2Recovery 返回 recoverable_from_recovery_backup 时走三选一（含全部从空白开始）', async () => {
    const backupData = makeTwoSheetData([['1', '旧铁剑']], [['1', '旧任务']]);
    // 零根空帧带 headRevision + 有效 recoveryBackup -> validation.success=false 且 prepareV2Recovery 返回 recoverable_from_recovery_backup
    h.state.chat = [
      aiMsg(
        {
          version: 2,
          headRevision: 'rev-orphan-1',
          logEntries: [],
        },
        {
          recoveryBackup: {
            version: 1,
            createdAt: 100,
            recoveryKind: 'manual_refill_cleanup',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 50, reason: 'init', data: backupData },
              logEntries: [],
            },
          },
        },
      ),
    ];
    h.state.currentJsonTableData = makeTwoSheetData([], []);

    const dialogStore = useDialogStore();
    const confirmSpy = vi.spyOn(dialogStore, 'confirm').mockResolvedValue(false);
    const chooseSpy = vi.spyOn(dialogStore, 'choose').mockResolvedValue(null);

    const guardResult = await ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');

    expect(guardResult.success).toBe(false);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(chooseSpy).toHaveBeenCalledTimes(1);
    const actionValues = (chooseSpy.mock.calls[0]?.[0]?.actions || []).map((a: any) => a.value);
    expect(actionValues).toEqual(['restore_backup', 'blank_start_all']);
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
  });

  it('3. orchestrateManualUpdate_ACU：需确认的恢复计划（orphan data_replace）接入 confirmV2Recovery，取消零写入且返回 cancelled', async () => {
    const fullData = makeTwoSheetData([['1', '旧铁剑']], [['1', '旧任务']]);
    h.state.chat = [
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'orphan-data-replace-1',
          createdAt: 100,
          source: 'manual_fill',
          targetMessageIndex: 0,
          aiFloor: 1,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          groupKeys: [],
          operations: [{ kind: 'data_replace', data: fullData }],
        }],
      }),
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullData));
    const chatBefore = JSON.stringify(h.state.chat);
    const confirmV2Recovery = vi.fn(async () => false);
    const processBatch = vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false }));

    const result = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      processBatch as any,
      async () => undefined,
      {
        clearBeforeUpdate: false,
        confirmV2Recovery,
      },
    );

    expect(confirmV2Recovery).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(result.error).toContain('已取消，未改动数据');
    expect(result.error).not.toContain('终止');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(processBatch).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('4. orchestrateManualUpdate_ACU（手动重填与增量填表）：模板空根阻挡旧备份时触发 resolveUnreadableRecoveryChoice 三选一', async () => {
    const backupData = makeTwoSheetData([['1', '备份宝剑']], [['1', '备份任务']]);
    const emptyTemplateData = makeTwoSheetData([], []);
    h.state.chat = [
      aiMsg(
        {
          version: 2,
          checkpoint: { kind: 'full', createdAt: 200, reason: 'init', data: emptyTemplateData },
          logEntries: [],
        },
        {
          recoveryBackup: {
            version: 1,
            createdAt: 100,
            recoveryKind: 'manual_refill_cleanup',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 50, reason: 'init', data: backupData },
              logEntries: [],
            },
          },
        },
      ),
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(emptyTemplateData));

    for (const clearBeforeUpdate of [true, false]) {
      vi.clearAllMocks();
      clearLiveReplayCache_ACU();
      const dialogStore = useDialogStore();
      const chooseSpy = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce(null);

      const result = await orchestrateManualUpdate_ACU(
        ['sheet_0'],
        vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false })) as any,
        async () => undefined,
        {
          clearBeforeUpdate,
          resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
            actionText: req.actionText,
            isolationKey: req.isolationKey,
            scopeBefore: req.scopeBefore,
            rewriteState: req.rewriteState,
            runtimeTableData: req.runtimeTableData,
            dialogStore,
            toastStore: useToastStore(),
          }),
        },
      );

      expect(chooseSpy).toHaveBeenCalledTimes(1);
      const actions = (chooseSpy.mock.calls[0]?.[0]?.actions || []).map((a: any) => a.value);
      expect(actions).toEqual(['restore_backup', 'blank_start_all']);
      expect(result.success).toBe(false);
      expect(result.cancelled).toBe(true);
      expect(result.error).toContain('已取消，未改动数据');
      expect(result.error).not.toContain('终止');
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    }
  });

  it('5. orchestrateManualCatchUp_ACU：部分表读不出受阻时调用 resolveUnreadableRecoveryChoice，取消零写入', async () => {
    const baseData = makeTwoSheetData([['1', '铁剑']], [['1', '任务一']]);
    h.state.chat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: baseData },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'bad-sheet-0',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: 'corrupt-cells-not-array' }],
        }],
      }),
      { is_user: false, mes: 'AI 3 未填楼' },
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(baseData));

    const dialogStore = useDialogStore();
    const chooseSpy = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce(null);

    const result = await orchestrateManualCatchUp_ACU(
      ['sheet_0', 'sheet_1'],
      async () => ({ degraded: false }),
      {
        executionSnapshot: { sheetKeys: ['sheet_0', 'sheet_1'] },
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore,
          toastStore: useToastStore(),
        }),
      },
    );

    expect(chooseSpy).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(result.error).toContain('已取消，未改动数据');
    expect(result.error).not.toContain('终止');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
  });

  it('6. orchestrateManualUpdate_ACU：手动停止任务后不得提交尚未提交的历史改写，未传回调时保持既有拦截与零写入', async () => {
    const fullData = makeTwoSheetData([['1', '铁剑']], [['1', '任务']]);
    h.state.chat = [
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'orphan-replace-stop-test',
          createdAt: 100,
          source: 'manual_fill',
          targetMessageIndex: 0,
          aiFloor: 1,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          groupKeys: [],
          operations: [{ kind: 'data_replace', data: fullData }],
        }],
      }),
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullData));
    const chatBefore = JSON.stringify(h.state.chat);

    // A. 未传回调：保持既有拦截、零写入
    const noCb = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false })) as any,
      async () => undefined,
      { clearBeforeUpdate: false },
    );
    expect(noCb.success).toBe(false);
    expect(noCb.cancelled).toBeUndefined();
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);

    // B. 弹窗确认期间用户手动停止（wasStoppedByUser=true），即使回调返回 true 也不得提交改写
    const stopDuringConfirm = vi.fn(async () => {
      h.state.wasStoppedByUser = true;
      return true;
    });
    const stoppedRes = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false })) as any,
      async () => undefined,
      { clearBeforeUpdate: false, confirmV2Recovery: stopDuringConfirm },
    );
    expect(stopDuringConfirm).toHaveBeenCalledTimes(1);
    expect(stoppedRes.success).toBe(false);
    expect(stoppedRes.outcome).toBe('stopped');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('7. orchestrateManualCatchUp_ACU：弹窗期间手动停止（abortController.abort）后不得提交历史改写', async () => {
    const baseData = makeTwoSheetData([['1', '铁剑']], [['1', '任务一']]);
    h.state.chat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: baseData },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'bad-sheet-0-abort',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: 'corrupt-cells-not-array' }],
        }],
      }),
      { is_user: false, mes: 'AI 3 未填楼' },
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(baseData));
    const chatBefore = JSON.stringify(h.state.chat);
    const controller = new AbortController();
    const dialogStore = useDialogStore();
    vi.spyOn(dialogStore, 'choose').mockImplementationOnce(async () => {
      controller.abort();
      return 'use_last_usable';
    });

    const result = await orchestrateManualCatchUp_ACU(
      ['sheet_0', 'sheet_1'],
      async () => ({ degraded: false }),
      {
        abortController: controller,
        executionSnapshot: { sheetKeys: ['sheet_0', 'sheet_1'] },
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          abortSignal: controller.signal,
          dialogStore,
          toastStore: useToastStore(),
        }),
      },
    );

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('stopped');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });
});
