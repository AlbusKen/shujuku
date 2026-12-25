/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

async function importGuard() {
  vi.resetModules();
  const validateCurrentChatTableRecovery_ACU = vi.fn(async () => ({ success: true } as any));
  const prepareV2Recovery_ACU = vi.fn(async () => ({
    status: 'unrecoverable',
    isolationKey: '',
    sourceMessageIndex: 0,
    affectedSheetKeys: ['sheet_1'],
    requiresConfirmation: false,
    message: '无法自动修复，请先导出原始数据帧备份。',
  } as any));
  const commitPreparedV2Recovery_ACU = vi.fn(async (planId: string) => ({ status: 'committed', planId } as any));

  vi.doMock('../../src/data/gateways/chat-gateway', () => ({
    getChatArray_ACU: () => [{ is_user: false, mes: 'AI 1' }],
  }));
  vi.doMock('../../src/service/runtime/state-manager', () => ({
    currentChatFileIdentifier_ACU: 'chat-1',
    currentJsonTableData_ACU: {
      sheet_1: { name: '物品表' },
      sheet_global: { name: '全局数据表' },
    },
    getCurrentIsolationKey_ACU: () => '',
  }));
  vi.doMock('../../src/service/table/storage-frame-v2-replay', () => ({
    validateCurrentChatTableRecovery_ACU,
  }));
  vi.doMock('../../src/service/table/table-v2-recovery-service', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/service/table/table-v2-recovery-service')>();
    return {
      ...actual,
      prepareV2Recovery_ACU,
      commitPreparedV2Recovery_ACU,
      tryAutoEstablishCurrentTableArchive_ACU: vi.fn(async () => ({
        outcome: 'blocked' as const,
        assessment: {
          status: 'unreadable_or_empty' as const,
          isolationKey: '',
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
  const [{ ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU }, { useDialogStore }] = await Promise.all([
    import('../../src/presentation-v2/composables/useTemplateRecoveryGuard'),
    import('../../src/presentation-v2/stores/dialog-store'),
  ]);
  return {
    ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU,
    useDialogStore,
    validateCurrentChatTableRecovery_ACU,
    prepareV2Recovery_ACU,
    commitPreparedV2Recovery_ACU,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('useTemplateRecoveryGuard', () => {
  it('当前历史恢复验证通过时不弹窗且不触发恢复计划', async () => {
    const {
      ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU,
      useDialogStore,
      validateCurrentChatTableRecovery_ACU,
      prepareV2Recovery_ACU,
    } = await importGuard();

    const result = await ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU({ sheet_1: {} }, 'save-template');

    expect(result).toEqual({ success: true, dataWasReset: false });
    expect(useDialogStore().active).toBeNull();
    expect(validateCurrentChatTableRecovery_ACU).toHaveBeenCalledWith();
    expect(prepareV2Recovery_ACU).not.toHaveBeenCalled();
  });

  it('恢复验证失败且无可用恢复计划时，停止并展示表名、楼层、原因及备份导出提示（不指向恢复页）', async () => {
    const {
      ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU,
      useDialogStore,
      validateCurrentChatTableRecovery_ACU,
      commitPreparedV2Recovery_ACU,
    } = await importGuard();
    validateCurrentChatTableRecovery_ACU.mockResolvedValueOnce({
      success: false,
      affectedSheetKeys: ['sheet_1'],
      error: 'CHECK constraint failed',
    });

    const pending = ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU({ sheet_1: { name: '物品表' } }, 'save-template');
    await vi.waitFor(() => expect(useDialogStore().active).not.toBeNull());
    const dialog = useDialogStore();

    expect(dialog.active?.message).toContain('物品表');
    expect(dialog.active?.message).toContain('#0');
    expect(dialog.active?.message).toContain('CHECK constraint failed');
    expect(dialog.active?.message).toContain('导出原始数据帧备份');
    expect(dialog.active?.message).not.toContain('诊断 V2 数据恢复');
    expect(dialog.active?.confirmLabel).toBe('知道了');

    dialog.submitActive();
    await expect(pending).resolves.toEqual({ success: false, dataWasReset: false });
    expect(commitPreparedV2Recovery_ACU).not.toHaveBeenCalled();
  });

  it('回放依赖临时补锚且生成免确认计划时，自动备份修复并复检通过后放行模板切换', async () => {
    const {
      ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU,
      useDialogStore,
      validateCurrentChatTableRecovery_ACU,
      prepareV2Recovery_ACU,
      commitPreparedV2Recovery_ACU,
    } = await importGuard();
    validateCurrentChatTableRecovery_ACU
      .mockResolvedValueOnce({
        success: false,
        diagnosticCode: 'replay_requires_checkpoint_convergence',
        affectedSheetKeys: ['sheet_global'],
        error: '当前 V2 历史仍依赖临时 Sheet 补锚：sheet_global。',
      })
      .mockResolvedValueOnce({ success: true });
    prepareV2Recovery_ACU.mockResolvedValueOnce({
      planId: 'plan-anchor-1',
      status: 'recoverable_temporary_sheet_anchor',
      isolationKey: '',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_global'],
      requiresConfirmation: false,
      message: '可通过 integrity_repair full checkpoint 自动收敛。',
    });

    const result = await ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU({ sheet_global: { name: '全局数据表' } }, 'switch-template');

    expect(result).toEqual({ success: true, dataWasReset: false });
    expect(useDialogStore().active).toBeNull();
    expect(commitPreparedV2Recovery_ACU).toHaveBeenCalledWith('plan-anchor-1', {});
    expect(validateCurrentChatTableRecovery_ACU).toHaveBeenCalledTimes(2);
  });
});
