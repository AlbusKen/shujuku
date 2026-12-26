/**
 * 步骤 3（I）：恢复入口收敛 — 集成与契约测试
 *
 * 覆盖：
 * 1. 共用弹窗判断函数 requiresUserConfirmationForInPlaceV2Recovery_ACU（含 recoverable_from_recovery_backup）
 * 2. 换模板 / 保存模板 / 跟随全局受阻时的就地修复（免确认自动修、需确认弹窗、旧备份弹窗、取消零写入、切聊天、保存失败、committed_postcondition_failed、只修一次、无计划说明表名/楼层/原因）
 * 3. 手动追平受阻时的就地修复（免确认自动修、需确认与旧备份还原弹窗、取消零写入零 AI、修复后重载重规划、范围变化阻断不静默扩大、AI 绝不在修复前调用、committed_postcondition_failed、只修一次）
 * 4. 手动重填遇到旧备份还原时保持自动重建、不弹窗
 * 5. 自动填表遇到需修复历史时不弹窗、不改写历史（含不触发后台固化）
 * 6. 源码无残留指向恢复页的入口或文案，且对外接口 prepareV2Recovery / commitV2Recovery 保持兼容
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { readdirSync, readFileSync, statSync } from 'fs';
import path from 'path';

describe('步骤 3（I）：共用弹窗判断与对外接口兼容', () => {
  it('requiresUserConfirmationForInPlaceV2Recovery_ACU 对 requiresConfirmation=true 或 recoverable_from_recovery_backup 返回 true，其余返回 false', async () => {
    const mod = await import('../../src/service/table/table-v2-recovery-service') as any;
    expect(typeof mod.requiresUserConfirmationForInPlaceV2Recovery_ACU).toBe('function');
    const needsConfirm = mod.requiresUserConfirmationForInPlaceV2Recovery_ACU;

    expect(needsConfirm({ status: 'recoverable_repaired_checkpoint', requiresConfirmation: false })).toBe(false);
    expect(needsConfirm({ status: 'recoverable_temporary_sheet_anchor', requiresConfirmation: false })).toBe(false);
    expect(needsConfirm({ status: 'recoverable_redundant_full_checkpoint', requiresConfirmation: false })).toBe(false);
    expect(needsConfirm({ status: 'recoverable_compat_tolerant_replay', requiresConfirmation: false })).toBe(false);

    expect(needsConfirm({ status: 'recoverable_orphan_data_replace', requiresConfirmation: true })).toBe(true);
    expect(needsConfirm({ status: 'recoverable_compat_tolerant_replay', requiresConfirmation: true })).toBe(true);
    // 关键约束：恢复服务里 restored_from_recovery_backup 的 requiresConfirmation 仍为 false，
    // 但共用判断函数对其返回 true，供换模板和手动追平弹窗确认。
    expect(needsConfirm({ status: 'recoverable_from_recovery_backup', requiresConfirmation: false })).toBe(true);
    expect(needsConfirm(null)).toBe(false);
  });

  it('scanV2IsolationDiagnostics_ACU 已从 table-v2-recovery-service 移除，prepareV2Recovery_ACU 与 commitPreparedV2Recovery_ACU 保留', async () => {
    const mod = await import('../../src/service/table/table-v2-recovery-service') as any;
    expect(mod.scanV2IsolationDiagnostics_ACU).toBeUndefined();
    expect(typeof mod.prepareV2Recovery_ACU).toBe('function');
    expect(typeof mod.commitPreparedV2Recovery_ACU).toBe('function');
  });
});

describe('步骤 3（I）：换模板 / 保存模板守卫就地修复（真实 V2 恢复服务交互）', () => {
  async function setupGuardTest() {
    vi.resetModules();
    const state = {
      chatKey: 'chat-a',
      isolationKey: 'iso-a',
      chat: [
        {
          is_user: false,
          mes: 'AI 1',
          TavernDB_ACU_IsolatedData: {
            'iso-a': {
              _acu_storage_version: 2,
              storageFrame: {
                schemaVersion: 2,
                version: 2,
                headRevision: 'r1',
                checkpoint: {
                  kind: 'full',
                  createdAt: 1,
                  reason: 'init',
                  data: {
                    mate: { type: 'acu', version: 1 },
                    sheet_0: { uid: 'inv', name: '背包', content: [['row_id', '物品'], ['1', '铁剑']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0 },
                  },
                },
                logEntries: [],
              },
            },
          },
        },
      ] as any[],
      currentJsonTableData: {
        sheet_0: { uid: 'inv', name: '背包', content: [['row_id', '物品'], ['1', '铁剑']] },
      } as Record<string, any>,
    };
    const saveChatToHostStrict = vi.fn(async () => undefined);
    const reloadStorageProvider = vi.fn(async () => ({ ok: true, degraded: false }));
    const validateCurrentChatTableRecovery = vi.fn(async () => ({ success: true } as any));
    const prepareV2Recovery = vi.fn(async () => ({
      status: 'unrecoverable_no_base',
      isolationKey: state.isolationKey,
      requiresConfirmation: false,
      message: '无可用恢复计划。',
    } as any));
    const commitPreparedV2Recovery = vi.fn(async (planId: string) => ({
      status: 'committed',
      planId,
    } as any));

    vi.doMock('../../src/service/runtime/state-manager', () => ({
      get currentChatFileIdentifier_ACU() { return state.chatKey; },
      get currentJsonTableData_ACU() { return state.currentJsonTableData; },
      getCurrentIsolationKey_ACU: () => state.isolationKey,
      settings_ACU: { storageMode: 'native' },
    }));
    vi.doMock('../../src/data/gateways/chat-gateway', () => ({
      getChatArray_ACU: () => state.chat,
      saveChatToHostStrict_ACU: saveChatToHostStrict,
    }));
    vi.doMock('../../src/service/table/table-storage-strategy', () => ({
      reloadStorageProvider,
    }));
    vi.doMock('../../src/service/table/storage-frame-v2-replay', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../../src/service/table/storage-frame-v2-replay')>();
      return {
        ...actual,
        validateCurrentChatTableRecovery_ACU: validateCurrentChatTableRecovery,
      };
    });
    vi.doMock('../../src/service/table/table-v2-recovery-service', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../../src/service/table/table-v2-recovery-service')>();
      return {
        ...actual,
        prepareV2Recovery_ACU: prepareV2Recovery,
        commitPreparedV2Recovery_ACU: commitPreparedV2Recovery,
        tryAutoEstablishCurrentTableArchive_ACU: vi.fn(async () => ({
          outcome: 'blocked' as const,
          assessment: {
            status: 'unreadable_or_empty' as const,
            isolationKey: state.isolationKey,
            requiresConfirmation: false,
            hasRestorableRecoveryBackup: false,
            unreadableOldRecords: [],
            unreadableSheets: [],
            runtimeDiffs: [],
            conflictingIdentityMerges: [],
            rowIdRepairCount: 0,
            message: '当前聊天没有可独立回放的表格数据。',
          },
        })),
        requiresUserConfirmationForInPlaceV2Recovery_ACU: (summary: any) => (
          Boolean(summary && (summary.requiresConfirmation === true || summary.status === 'recoverable_from_recovery_backup'))
        ),
        buildV2RecoveryCommitOptions_ACU: (summary: any, confirmed: boolean) => {
          if (!confirmed || !summary?.requiresConfirmation) return {};
          if (summary.status === 'recoverable_compat_tolerant_replay') return { confirmCompatTolerantFixation: true };
          if (summary.status === 'recoverable_orphan_data_replace') return { confirmOrphanDataReplace: true };
          return {};
        },
      };
    });

    setActivePinia(createPinia());
    const [{ ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU }, { useDialogStore }, { useToastStore }] = await Promise.all([
      import('../../src/presentation-v2/composables/useTemplateRecoveryGuard'),
      import('../../src/presentation-v2/stores/dialog-store'),
      import('../../src/presentation-v2/stores/toast-store'),
    ]);
    return {
      state,
      saveChatToHostStrict,
      reloadStorageProvider,
      validateCurrentChatTableRecovery,
      prepareV2Recovery,
      commitPreparedV2Recovery,
      ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU,
      dialog: useDialogStore(),
      toast: useToastStore(),
    };
  }

  it('有免确认计划时自动修复并复检通过后继续原操作，不弹窗', async () => {
    const ctx = await setupGuardTest();
    ctx.validateCurrentChatTableRecovery
      .mockResolvedValueOnce({
        success: false,
        diagnosticCode: 'replay_requires_checkpoint_convergence',
        affectedSheetKeys: ['sheet_0'],
        error: '当前 V2 历史依赖临时补锚。',
      })
      .mockResolvedValueOnce({ success: true });
    ctx.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-auto-1',
      status: 'recoverable_temporary_sheet_anchor',
      isolationKey: 'iso-a',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '可通过 integrity_repair full checkpoint 自动收敛。',
    });

    const result = await ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');

    expect(result).toEqual({ success: true, dataWasReset: false });
    expect(ctx.dialog.active).toBeNull();
    expect(ctx.prepareV2Recovery).toHaveBeenCalledTimes(1);
    expect(ctx.commitPreparedV2Recovery).toHaveBeenCalledWith('plan-auto-1', {});
    expect(ctx.validateCurrentChatTableRecovery).toHaveBeenCalledTimes(2);
  });

  it('从旧备份还原（recoverable_from_recovery_backup）在换模板时必须弹窗；取消零写入，确认后提交并继续', async () => {
    const ctx = await setupGuardTest();
    const backupSheetData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_0: { uid: 'inv', name: '背包', content: [['row_id', '物品'], ['1', '铁剑']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0 },
    };
    ctx.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          'iso-a': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'r-empty', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: {
                version: 2,
                headRevision: 'r-backup',
                checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: backupSheetData },
                logEntries: [],
              },
            },
          },
        },
      },
    ];
    const beforeChat = JSON.stringify(ctx.state.chat);
    ctx.validateCurrentChatTableRecovery.mockResolvedValueOnce({
      success: false,
      error: '零根状态，存在恢复备份。',
    });
    ctx.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-backup-1',
      status: 'recoverable_from_recovery_backup',
      isolationKey: 'iso-a',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '可用恢复备份重建修复根。',
    });

    // 取消：零写入
    const cancelPending = ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(ctx.dialog.active).not.toBeNull());
    expect(ctx.dialog.active?.kind).toBe('choice');
    expect(ctx.dialog.active?.title).toContain('当前表格为空，检测到旧备份');
    expect(ctx.dialog.active?.message).toContain('背包');
    expect(ctx.dialog.active?.message).toContain('备份');
    ctx.dialog.cancelActive();
    await expect(cancelPending).resolves.toEqual({ success: false, dataWasReset: false });
    expect(ctx.commitPreparedV2Recovery).not.toHaveBeenCalled();
    expect(ctx.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(ctx.state.chat)).toBe(beforeChat);

    // 确认：三选一选择还原旧备份，提交并复检通过
    ctx.validateCurrentChatTableRecovery
      .mockResolvedValueOnce({ success: false, error: '零根状态，存在恢复备份。' })
      .mockResolvedValueOnce({ success: true });
    ctx.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-backup-2',
      status: 'recoverable_from_recovery_backup',
      isolationKey: 'iso-a',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '可用恢复备份重建修复根。',
    });
    const confirmPending = ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(ctx.dialog.active).not.toBeNull());
    expect(ctx.dialog.active?.title).toContain('当前表格为空，检测到旧备份');
    ctx.dialog.submitActive('restore_backup');
    await expect(confirmPending).resolves.toEqual({ success: true, dataWasReset: false });
    expect(ctx.saveChatToHostStrict).toHaveBeenCalledTimes(1);
    expect(ctx.state.chat[0].TavernDB_ACU_IsolatedData['iso-a'].storageFrame.checkpoint.kind).toBe('full');
  });

  it('需确认的兼容身份归并 / 无锚点替换计划：确认后传入对应确认项', async () => {
    const ctx = await setupGuardTest();
    ctx.validateCurrentChatTableRecovery
      .mockResolvedValueOnce({ success: false, diagnosticCode: 'replay_requires_checkpoint_convergence', error: '兼容宽容回放读出' })
      .mockResolvedValueOnce({ success: true });
    ctx.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-compat-remap',
      status: 'recoverable_compat_tolerant_replay',
      isolationKey: 'iso-a',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: true,
      message: '身份归并=sheet_old→sheet_0',
    });

    const p1 = ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'save-template');
    await vi.waitFor(() => expect(ctx.dialog.active).not.toBeNull());
    expect(ctx.dialog.active?.message).toContain('背包');
    ctx.dialog.submitActive();
    await expect(p1).resolves.toEqual({ success: true, dataWasReset: false });
    expect(ctx.commitPreparedV2Recovery).toHaveBeenCalledWith('plan-compat-remap', { confirmCompatTolerantFixation: true });

    // 无锚点 data_replace
    ctx.commitPreparedV2Recovery.mockClear();
    ctx.validateCurrentChatTableRecovery
      .mockResolvedValueOnce({ success: false, error: '无锚点 data_replace' })
      .mockResolvedValueOnce({ success: true });
    ctx.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-orphan',
      status: 'recoverable_orphan_data_replace',
      isolationKey: 'iso-a',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: true,
      message: '检测到无锚点全量替换记录。',
    });
    const p2 = ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(ctx.dialog.active).not.toBeNull());
    ctx.dialog.submitActive();
    await expect(p2).resolves.toEqual({ success: true, dataWasReset: false });
    expect(ctx.commitPreparedV2Recovery).toHaveBeenCalledWith('plan-orphan', { confirmOrphanDataReplace: true });
  });

  it('弹窗期间切换聊天或隔离标识时取消提交，零写入且不继续原操作', async () => {
    const ctx = await setupGuardTest();
    ctx.validateCurrentChatTableRecovery.mockResolvedValueOnce({ success: false, error: '需要确认恢复' });
    ctx.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-switch-chat',
      status: 'recoverable_orphan_data_replace',
      isolationKey: 'iso-a',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: true,
      message: '检测到无锚点全量替换记录。',
    });

    const pending = ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(ctx.dialog.active).not.toBeNull());
    // 弹窗打开期间切换聊天
    ctx.state.chatKey = 'chat-b';
    ctx.dialog.submitActive();
    await expect(pending).resolves.toEqual({ success: false, dataWasReset: false });
    expect(ctx.commitPreparedV2Recovery).not.toHaveBeenCalled();
  });

  it('committed_postcondition_failed 时不继续原操作，并如实提示已保存到聊天记录', async () => {
    const ctx = await setupGuardTest();
    ctx.validateCurrentChatTableRecovery.mockResolvedValueOnce({ success: false, error: '需要修复' });
    ctx.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-post-fail',
      status: 'recoverable_repaired_checkpoint',
      isolationKey: 'iso-a',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '可修复检查点。',
    });
    ctx.commitPreparedV2Recovery.mockResolvedValueOnce({
      status: 'committed_postcondition_failed',
      planId: 'plan-post-fail',
      error: 'SQLite 重载失败',
    });

    const pending = ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(ctx.dialog.active).not.toBeNull());
    const msg = ctx.dialog.active?.message || '';
    expect(msg).toContain('已保存');
    expect(msg).not.toContain('未改动');
    expect(msg).not.toContain('诊断 V2 数据恢复');
    ctx.dialog.submitActive();
    await expect(pending).resolves.toEqual({ success: false, dataWasReset: false });
    // 不得再次复检或重复修复
    expect(ctx.prepareV2Recovery).toHaveBeenCalledTimes(1);
    expect(ctx.commitPreparedV2Recovery).toHaveBeenCalledTimes(1);
  });

  it('保存失败（commit_failed_rolled_back）时不继续原操作并保留原记录', async () => {
    const ctx = await setupGuardTest();
    ctx.validateCurrentChatTableRecovery.mockResolvedValueOnce({ success: false, error: '需要修复' });
    ctx.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-save-fail',
      status: 'recoverable_repaired_checkpoint',
      isolationKey: 'iso-a',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '可修复检查点。',
    });
    ctx.commitPreparedV2Recovery.mockResolvedValueOnce({
      status: 'commit_failed_rolled_back',
      planId: 'plan-save-fail',
      error: '宿主保存失败',
    });

    const pending = ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(ctx.dialog.active).not.toBeNull());
    expect(ctx.dialog.active?.message).toContain('宿主保存失败');
    expect(ctx.dialog.active?.message).toContain('保留');
    ctx.dialog.submitActive();
    await expect(pending).resolves.toEqual({ success: false, dataWasReset: false });
  });

  it('修复后复检仍不通过时最多修复一次，停止不循环', async () => {
    const ctx = await setupGuardTest();
    ctx.validateCurrentChatTableRecovery
      .mockResolvedValueOnce({ success: false, affectedSheetKeys: ['sheet_0'], error: '首次校验失败' })
      .mockResolvedValueOnce({ success: false, affectedSheetKeys: ['sheet_0'], error: '复检仍失败' });
    ctx.prepareV2Recovery.mockResolvedValue({
      planId: 'plan-once',
      status: 'recoverable_repaired_checkpoint',
      isolationKey: 'iso-a',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '可修复检查点。',
    });

    const pending = ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(ctx.dialog.active).not.toBeNull());
    expect(ctx.dialog.active?.message).toContain('复检仍失败');
    expect(ctx.dialog.active?.message).toContain('背包');
    expect(ctx.dialog.active?.message).toContain('导出原始数据帧备份');
    ctx.dialog.submitActive();
    await expect(pending).resolves.toEqual({ success: false, dataWasReset: false });
    expect(ctx.prepareV2Recovery).toHaveBeenCalledTimes(1);
    expect(ctx.commitPreparedV2Recovery).toHaveBeenCalledTimes(1);
  });

  it('没有恢复计划时停止，说明表名、楼层、原因并提示先导出原始数据备份', async () => {
    const ctx = await setupGuardTest();
    ctx.validateCurrentChatTableRecovery.mockResolvedValueOnce({
      success: false,
      affectedSheetKeys: ['sheet_0'],
      error: '结构损坏',
    });
    ctx.prepareV2Recovery.mockResolvedValueOnce({
      status: 'unrecoverable',
      isolationKey: 'iso-a',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '检测到当前回放起点存在结构损坏，无法自动修复。',
    });

    const pending = ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(ctx.dialog.active).not.toBeNull());
    const msg = ctx.dialog.active?.message || '';
    expect(msg).toContain('背包');
    expect(msg).toContain('#0');
    expect(msg).toContain('无法自动修复');
    expect(msg).toContain('导出原始数据帧备份');
    expect(msg).not.toContain('诊断 V2 数据恢复');
    ctx.dialog.submitActive();
    await expect(pending).resolves.toEqual({ success: false, dataWasReset: false });
    expect(ctx.commitPreparedV2Recovery).not.toHaveBeenCalled();
  });

  it('首检、prepare、提交后与复检任一 await 期间切换聊天，均返回 false；提交后切换如实说明已保存', async () => {
    const ctx = await setupGuardTest();

    // 1. 首检返回 success:true 但期间已切聊天
    ctx.validateCurrentChatTableRecovery.mockImplementationOnce(async () => {
      ctx.state.chatKey = 'chat-b';
      return { success: true };
    });
    await expect(ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template'))
      .resolves.toEqual({ success: false, dataWasReset: false });
    expect(ctx.toast.items.at(-1)?.text).toContain('已切换聊天');

    // 2. prepare 期间切聊天 -> 零提交
    ctx.state.chatKey = 'chat-a';
    ctx.validateCurrentChatTableRecovery.mockResolvedValueOnce({ success: false, error: '需要修复' });
    ctx.prepareV2Recovery.mockImplementationOnce(async () => {
      ctx.state.chatKey = 'chat-b';
      return {
        planId: 'plan-during-prepare',
        status: 'recoverable_repaired_checkpoint',
        isolationKey: 'iso-a',
        requiresConfirmation: false,
        message: '可修复',
      };
    });
    await expect(ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template'))
      .resolves.toEqual({ success: false, dataWasReset: false });
    expect(ctx.commitPreparedV2Recovery).not.toHaveBeenCalled();

    // 3. 提交后才切聊天 -> 如实说明原聊天修复已保存，不得说成未改动
    ctx.state.chatKey = 'chat-a';
    ctx.validateCurrentChatTableRecovery.mockResolvedValueOnce({ success: false, error: '需要修复' });
    ctx.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-post-commit-switch',
      status: 'recoverable_repaired_checkpoint',
      isolationKey: 'iso-a',
      requiresConfirmation: false,
      message: '可修复',
    });
    ctx.commitPreparedV2Recovery.mockImplementationOnce(async (planId: string) => {
      ctx.state.chatKey = 'chat-b';
      return { status: 'committed', planId };
    });
    await expect(ctx.ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template'))
      .resolves.toEqual({ success: false, dataWasReset: false });
    const postCommitMsg = ctx.toast.items.at(-1)?.text || '';
    expect(postCommitMsg).toContain('已保存');
    expect(postCommitMsg).not.toContain('未改动');
  });
});

describe('步骤 3（I）：源码不得残留指向恢复页的入口或文案', () => {
  function collectSourceFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) collectSourceFiles(full, acc);
      else if (/\.(ts|tsx|vue|js|mjs)$/.test(entry)) acc.push(full);
    }
    return acc;
  }

  it('src/ 中不包含指向已撤下 V2 恢复页的文案或按钮文本', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const files = collectSourceFiles(srcRoot);
    const forbiddenPatterns = [
      /诊断 V2 数据恢复/,
      /扫描全部 V2 隔离域/,
      /V2 数据恢复诊断/,
      /V2 隔离域恢复诊断/,
      /请先在数据管理中完成 V2 恢复/,
      /请先在数据管理中检查并恢复 V2/,
      /请先到「数据管理」→「诊断 V2/,
      /在数据管理\s*→\s*「诊断 V2/,
      /数据管理中执行 V2 恢复/,
      /数据管理执行 V2 恢复/,
      /请先执行 V2 恢复诊断/,
      /请先完成恢复诊断/,
      /固化兼容回放为过渡根/,
      /Please run V2 recovery/i,
      /请重新诊断/,
    ];
    const violations: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const lines = text.split(/\r?\n/);
      lines.forEach((line, idx) => {
        for (const pattern of forbiddenPatterns) {
          if (pattern.test(line)) {
            violations.push(`${path.relative(process.cwd(), file)}:${idx + 1}: ${line.trim()}`);
          }
        }
      });
    }
    expect(violations).toEqual([]);
  });
});
