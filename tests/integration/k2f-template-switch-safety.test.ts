/**
 * tests/integration/k2f-template-switch-safety.test.ts
 * K2F 换模板链路数据安全回归测试：
 * 1. 换模板前已改写历史、提交命中 historyBlock 时的报错文案（不声称未写入，保留表名/楼层/原因；未改写时保持原文案不变）
 * 2. useTablePresetManagement.deletePreset 在各等待点切聊后停止，不写新聊天、不删预设并准确说明已保存状态
 * 3. template-preset-service 在提交后 reloadStorageProvider / refreshMergedDataAndNotify_ACU / flipCurrentChatScopeToInheritGlobal_ACU 等等待点切聊时，
 *    不改写新聊天的模板范围、指导表、历史和运行时，并准确反馈原聊天与全局模板的生效状态
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V2HistoryBlockDetail_ACU } from '../../src/service/table/storage-frame-v2-persist';
import type { V2HistoryRewriteState_ACU } from '../../src/service/table/table-v2-recovery-service';

const SAMPLE_HISTORY_BLOCK: V2HistoryBlockDetail_ACU = {
  code: 'reveal_source_missing',
  sheetKey: 'sheet_task',
  sheetName: '任务追踪表',
  messageIndex: 3,
  aiFloor: 2,
  reason: '历史记录表明该表曾存在，但无法定位可信恢复来源',
};

const SAMPLE_CANDIDATE = {
  mate: { type: 'chatSheets', version: 1 },
  sheet_0: {
    uid: 'sheet_0',
    name: '测试表',
    content: [['row_id', '名称']],
    sourceData: {},
    updateConfig: {},
    exportConfig: {},
  },
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

// ═════════════════════════════════════════════════════════════════════════════
// 问题 1：换模板前已改写历史、提交命中 historyBlock 的报错文案
// ═════════════════════════════════════════════════════════════════════════════

describe('K2F-1: 历史已改写后命中 historyBlock 的报错文案', () => {
  async function importPresetsHarness() {
    vi.resetModules();
    let currentChatKey = 'chat-a';
    let currentIsolationKey = '';
    let selectedGlobal = 'global-A';
    let selectedChat = 'global-A';
    let activeScope: 'global' | 'chat' = 'global';
    let activeMode = 'inherit_global';
    let chatHasMessages = true;
    let archiveEntries: any[] = [
      {
        archiveKey: 'archive-1',
        presetName: '归档模板',
        templateStr: '{"sheet_1":{"name":"表1"}}',
        label: '归档模板',
      },
    ];
    let guardRewriteKind: 'none' | 'v2_recovery' | 'current_table_archive' = 'none';

    const applyTemplateSnapshotToScope_ACU = vi.fn(async () => ({ saved: true, presetName: selectedChat }));
    const applyTemplatePresetToCurrent_ACU = vi.fn(async () => ({ saved: true, presetName: selectedChat }));
    const ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU = vi.fn(
      async (_guide: any, _action: any, options?: { rewriteState?: V2HistoryRewriteState_ACU }) => {
        if (guardRewriteKind !== 'none' && options?.rewriteState) {
          options.rewriteState.rewriteUsed = true;
          options.rewriteState.rewriteKind = guardRewriteKind;
        }
        return { success: true, dataWasReset: false };
      },
    );

    vi.doMock('../../src/service/runtime/state-manager', () => ({
      settings_ACU: {},
      get currentChatFileIdentifier_ACU() { return currentChatKey; },
      getCurrentIsolationKey_ACU: () => currentIsolationKey,
    }));
    vi.doMock('../../src/service/table/storage-mode', () => ({
      isSqliteMode: () => false,
    }));
    vi.doMock('../../src/service/table/table-storage-strategy', () => ({
      reloadStorageProvider: vi.fn(async () => undefined),
    }));
    vi.doMock('../../src/presentation-v2/composables/useTemplateRecoveryGuard', () => ({
      ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU,
      resolveTemplateCommitUnreadableChoice_ACU: vi.fn(async () => ({ retry: false, handled: false })),
      captureCurrentRecoveryScope_ACU: () => ({ chatKey: currentChatKey, isolationKey: currentIsolationKey }),
      currentRecoveryScopeMatches_ACU: (scope: { chatKey: string; isolationKey: string }) => (
        scope.chatKey === currentChatKey && scope.isolationKey === currentIsolationKey
      ),
    }));
    vi.doMock('../../src/presentation-v2/composables/templateFollowGlobalFlow', () => ({
      promptFollowGlobalAfterSetDefault_ACU: vi.fn(async () => true),
      runFollowGlobalTemplateFlow_ACU: vi.fn(async () => true),
    }));
    vi.doMock('../../src/service/template/chat-scope', () => ({
      buildChatSheetGuideDataFromTemplateObj_ACU: (value: any) => (value ? { sheet_1: value.sheet_1 || {} } : null),
      getCurrentChatTemplateScopeState_ACU: () => (activeMode === 'chat_override'
        ? { mode: 'chat_override', presetName: selectedChat, templateStr: '{"sheet_1":{}}', guideData: { sheet_1: {} } }
        : null),
      listChatTemplateArchiveEntries_ACU: () => archiveEntries,
      sanitizeChatSheetsObject_ACU: (value: any) => value,
      sanitizeTemplateSnapshotForChat_ACU: (value: any) => {
        if (!value) return null;
        const obj = typeof value === 'string' ? JSON.parse(value) : value;
        return { templateObj: obj, templateStr: JSON.stringify(obj) };
      },
    }));
    vi.doMock('../../src/shared/template-preset-utils', () => ({
      getCurrentTemplatePresetName_ACU: () => selectedGlobal,
      normalizeTemplatePresetSelectionValue_ACU: (value: string) => String(value || '').trim(),
      sanitizeFilenameComponent_ACU: (value: string) => String(value || '').trim(),
      deriveTemplatePresetNameForImport_ACU: () => '导入模板',
    }));
    vi.doMock('../../src/service/template/template-preset-service', () => ({
      applyTemplateSnapshotToScope_ACU,
      applyTemplatePresetToCurrent_ACU,
      canWriteCurrentProfileTemplate_ACU: () => ({ writable: true as const }),
      deleteTemplatePreset_ACU: vi.fn(() => true),
      doesGlobalTemplateSwitchAffectCurrentChat_ACU: () => chatHasMessages && activeMode === 'inherit_global',
      getActiveTemplatePresetMeta_ACU: () => ({ presetName: selectedChat, scope: activeScope, mode: activeMode }),
      ensureUniqueTemplatePresetName_ACU: (name: string) => name,
      getDefaultTemplateSnapshot_ACU: () => ({ templateObj: { sheet_1: {} }, templateStr: '{"sheet_1":{}}' }),
      getRuntimeTemplateSnapshot_ACU: () => ({ templateStr: '{"sheet_1":{}}', templateObj: { sheet_1: {} } }),
      getTemplatePreset_ACU: () => ({ templateStr: '{"sheet_1":{}}' }),
      listTemplatePresetNames_ACU: () => ['global-A', 'chat-A'],
      normalizeTemplateForPresetSave_ACU: () => ({ templateStr: '{"sheet_1":{}}' }),
      parseImportedTemplateData_ACU: () => ({ templateObj: { sheet_1: {} }, templateStr: '{"sheet_1":{}}' }),
      resolveActiveTemplatePresetName_ACU: () => selectedChat,
      resolveTemplateForExport_ACU: vi.fn(() => ({ jsonData: { sheet_1: {} }, fromPresetName: 'global-A' })),
      upsertTemplatePreset_ACU: vi.fn(() => true),
    }));

    const { createPinia, setActivePinia } = await import('pinia');
    setActivePinia(createPinia());
    const [{ useTableTemplatePresets }, { useToastStore }, { useDialogStore }] = await Promise.all([
      import('../../src/presentation-v2/composables/useTableTemplatePresets'),
      import('../../src/presentation-v2/stores/toast-store'),
      import('../../src/presentation-v2/stores/dialog-store'),
    ]);
    return {
      presets: useTableTemplatePresets(),
      toast: useToastStore(),
      dialog: useDialogStore(),
      applyTemplatePresetToCurrent_ACU,
      applyTemplateSnapshotToScope_ACU,
      setGuardRewriteKind: (kind: 'none' | 'v2_recovery' | 'current_table_archive') => { guardRewriteKind = kind; },
      setActiveMode: (mode: string) => {
        activeMode = mode;
        activeScope = mode === 'inherit_global' ? 'global' : 'chat';
      },
      setChatHasMessages: (value: boolean) => { chatHasMessages = value; },
    };
  }

  it('未改写历史时，formatTemplateOperationError_ACU 保持既有“切换模板受阻，已停止且未写入”文案一字不变', async () => {
    const { formatTemplateOperationError_ACU } = await import('../../src/presentation-v2/composables/template-operation-error');
    const text = formatTemplateOperationError_ACU({
      saved: false,
      error: 'V2 reveal_source_missing',
      historyBlock: SAMPLE_HISTORY_BLOCK,
    });
    expect(text).toBe(
      '切换模板受阻，已停止且未写入：表「任务追踪表」（sheet_task），第 2 AI楼层（消息 #3），原因：历史记录表明该表曾存在，但无法定位可信恢复来源。',
    );
  });

  it('历史已改写后，useTableTemplatePresets 4 处入口命中 historyBlock 时不再声称未写入，且保留表名、楼层和原因', async () => {
    const historyBlockResult = {
      saved: false,
      error: 'V2 reveal_source_missing: sheet_task',
      historyBlock: SAMPLE_HISTORY_BLOCK,
    };

    // 1) selectGlobalPreset
    {
      const h = await importPresetsHarness();
      h.setGuardRewriteKind('current_table_archive');
      h.applyTemplatePresetToCurrent_ACU.mockResolvedValueOnce(historyBlockResult as any);
      await h.presets.selectGlobalPreset('global:chat-A');
      const errText = h.presets.message.value?.text || '';
      expect(errText).toContain('历史已以当前表格建立新存档并留有备份');
      expect(errText).not.toContain('未写入');
      expect(errText).not.toContain('终止');
      expect(errText).toContain('任务追踪表');
      expect(errText).toContain('sheet_task');
      expect(errText).toContain('第 2 AI楼层（消息 #3）');
      expect(errText).toContain('无法定位可信恢复来源');
    }

    // 2) selectChatPreset
    {
      const h = await importPresetsHarness();
      h.setGuardRewriteKind('v2_recovery');
      h.applyTemplatePresetToCurrent_ACU.mockResolvedValueOnce(historyBlockResult as any);
      await h.presets.selectChatPreset('global:chat-A');
      const errText = h.presets.message.value?.text || '';
      expect(errText).toContain('历史已改写并留有备份');
      expect(errText).not.toContain('未写入');
      expect(errText).not.toContain('终止');
      expect(errText).toContain('表「任务追踪表」（sheet_task）');
      expect(errText).toContain('第 2 AI楼层（消息 #3）');
      expect(errText).toContain('无法定位可信恢复来源');
    }

    // 3) restoreArchivedChatTemplate
    {
      const h = await importPresetsHarness();
      h.setGuardRewriteKind('current_table_archive');
      h.applyTemplateSnapshotToScope_ACU.mockResolvedValueOnce(historyBlockResult as any);
      const pending = h.presets.restoreArchivedChatTemplate();
      await vi.waitFor(() => expect(h.dialog.active?.kind).toBe('choice'));
      h.dialog.submitActive('archive-1');
      await pending;
      const errText = h.presets.message.value?.text || '';
      expect(errText).toContain('历史已以当前表格建立新存档并留有备份');
      expect(errText).not.toContain('未写入');
      expect(errText).not.toContain('终止');
      expect(errText).toContain('表「任务追踪表」（sheet_task）');
      expect(errText).toContain('第 2 AI楼层（消息 #3）');
      expect(errText).toContain('无法定位可信恢复来源');
    }

    // 4) importPresetForCurrentChat
    {
      const h = await importPresetsHarness();
      h.setGuardRewriteKind('v2_recovery');
      h.applyTemplateSnapshotToScope_ACU.mockResolvedValueOnce(historyBlockResult as any);
      const file = new File(['{"sheet_1":{"name":"导入表"}}'], 'import.json', { type: 'application/json' });
      await h.presets.importPresetForCurrentChat(file);
      const errText = h.presets.message.value?.text || '';
      expect(errText).toContain('历史已改写并留有备份');
      expect(errText).not.toContain('未写入');
      expect(errText).not.toContain('终止');
      expect(errText).toContain('表「任务追踪表」（sheet_task）');
      expect(errText).toContain('第 2 AI楼层（消息 #3）');
      expect(errText).toContain('无法定位可信恢复来源');
    }
  });

  it('未改写历史时，selectChatPreset 命中 historyBlock 保持“已停止且未写入”原样不变', async () => {
    const h = await importPresetsHarness();
    h.setGuardRewriteKind('none');
    h.applyTemplatePresetToCurrent_ACU.mockResolvedValueOnce({
      saved: false,
      error: 'V2 reveal_source_missing: sheet_task',
      historyBlock: SAMPLE_HISTORY_BLOCK,
    } as any);
    await h.presets.selectChatPreset('global:chat-A');
    expect(h.presets.message.value?.text).toBe(
      '切换模板受阻，已停止且未写入：表「任务追踪表」（sheet_task），第 2 AI楼层（消息 #3），原因：历史记录表明该表曾存在，但无法定位可信恢复来源。',
    );
  });

  it('服务层已附加改写前缀的 result 直接传入 formatTemplateOperationError_ACU 时也不再声称未写入', async () => {
    const { formatTemplateOperationError_ACU } = await import('../../src/presentation-v2/composables/template-operation-error');
    const text = formatTemplateOperationError_ACU({
      saved: false,
      error: '历史已改写并留有备份，但模板切换未完成：V2 reveal_source_missing: sheet_task',
      historyBlock: SAMPLE_HISTORY_BLOCK,
    });
    expect(text).toContain('历史已改写并留有备份');
    expect(text).not.toContain('未写入');
    expect(text).not.toContain('终止');
    expect(text).toContain('表「任务追踪表」（sheet_task）');
    expect(text).toContain('第 2 AI楼层（消息 #3）');
    expect(text).toContain('无法定位可信恢复来源');
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 问题 2：useTablePresetManagement.deletePreset 切聊保护
// ═════════════════════════════════════════════════════════════════════════════

describe('K2F-2: deletePreset 切聊保护', () => {
  async function importManagementHarness(options?: { defaultPreset?: string; activePreset?: string }) {
    vi.resetModules();
    let currentChatKey = 'chat-a';
    let currentIsolationKey = '';
    const defaultPreset = options?.defaultPreset ?? 'global-A';
    const activePreset = options?.activePreset ?? 'global-A';
    const deleteTemplatePreset = vi.fn(() => true);
    const applyTemplatePresetToCurrent = vi.fn(async () => ({ saved: true, presetName: '', isDefault: true }));

    vi.doMock('../../src/service/template/template-preset-service', () => ({
      applyTemplatePresetToCurrent_ACU: applyTemplatePresetToCurrent,
      canWriteCurrentProfileTemplate_ACU: () => ({ writable: true as const }),
      deleteTemplatePreset_ACU: deleteTemplatePreset,
      doesGlobalTemplateSwitchAffectCurrentChat_ACU: () => true,
      ensureUniqueTemplatePresetName_ACU: (name: string) => name,
      getActiveTemplatePresetMeta_ACU: () => ({ presetName: activePreset, scope: 'global', mode: 'inherit_global' }),
      getDefaultTemplateSnapshot_ACU: () => ({ templateStr: '{"sheet_a":{}}' }),
      getRuntimeTemplateSnapshot_ACU: () => ({ templateStr: '{"sheet_a":{}}', templateObj: { sheet_a: {} } }),
      getTemplatePreset_ACU: () => ({ templateStr: '{}' }),
      listTemplatePresetNames_ACU: () => ['global-A', 'global-B'],
      resolveActiveTemplatePresetName_ACU: () => activePreset,
      resolveTemplateForExport_ACU: vi.fn(),
      upsertTemplatePreset_ACU: vi.fn(() => true),
    }));
    vi.doMock('../../src/service/template/chat-scope', () => ({
      sanitizeChatSheetsObject_ACU: (value: any) => value,
      buildChatSheetGuideDataFromTemplateObj_ACU: (value: any) => (value ? { sheets: {} } : null),
    }));
    vi.doMock('../../src/shared/template-preset-utils', () => ({
      sanitizeFilenameComponent_ACU: (value: string) => value,
      normalizeTemplatePresetSelectionValue_ACU: (value: unknown) => String(value ?? '').trim(),
      getCurrentTemplatePresetName_ACU: () => defaultPreset,
    }));
    vi.doMock('../../src/service/runtime/state-manager', () => ({
      settings_ACU: { currentTemplatePresetName: defaultPreset },
      get currentChatFileIdentifier_ACU() { return currentChatKey; },
      getCurrentIsolationKey_ACU: () => currentIsolationKey,
    }));
    vi.doMock('../../src/presentation-v2/composables/useTemplateRecoveryGuard', () => ({
      ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU: vi.fn(async () => ({ success: true, dataWasReset: false })),
      resolveTemplateCommitUnreadableChoice_ACU: vi.fn(async () => ({ retry: false, handled: false })),
      captureCurrentRecoveryScope_ACU: () => ({ chatKey: currentChatKey, isolationKey: currentIsolationKey }),
      currentRecoveryScopeMatches_ACU: (scope: { chatKey: string; isolationKey: string }) => (
        scope.chatKey === currentChatKey && scope.isolationKey === currentIsolationKey
      ),
    }));
    vi.doMock('../../src/presentation-v2/surfaces/visualizer/open-visualizer-surface', () => ({
      openVisualizerSurface_ACU: vi.fn(async () => true),
    }));
    vi.doMock('../../src/presentation-v2/composables/templateFollowGlobalFlow', () => ({
      promptFollowGlobalAfterSetDefault_ACU: vi.fn(async () => true),
      runFollowGlobalTemplateFlow_ACU: vi.fn(async () => true),
    }));

    const { createPinia, setActivePinia } = await import('pinia');
    setActivePinia(createPinia());
    const [{ useTablePresetManagement }, { useDialogStore }, { useToastStore }] = await Promise.all([
      import('../../src/presentation-v2/composables/useTablePresetManagement'),
      import('../../src/presentation-v2/stores/dialog-store'),
      import('../../src/presentation-v2/stores/toast-store'),
    ]);
    return {
      management: useTablePresetManagement(),
      dialog: useDialogStore(),
      toast: useToastStore(),
      deleteTemplatePreset,
      applyTemplatePresetToCurrent,
      setCurrentChatKey: (value: string) => { currentChatKey = value; },
    };
  }

  it('全局默认回退等待期间切聊后，不再对新聊天调用 applyTemplatePresetToCurrent_ACU，也不删除预设，并说明已保存内容', async () => {
    const h = await importManagementHarness({ defaultPreset: 'global-A', activePreset: 'global-A' });
    h.applyTemplatePresetToCurrent.mockImplementationOnce(async () => {
      h.setCurrentChatKey('chat-b');
      return { saved: true, presetName: '', isDefault: true };
    });

    const pending = h.management.deletePreset('global-A');
    h.dialog.submitActive();
    await pending;

    expect(h.applyTemplatePresetToCurrent).toHaveBeenCalledTimes(1);
    expect(h.applyTemplatePresetToCurrent).toHaveBeenCalledWith('', expect.objectContaining({ updateGlobal: true }));
    expect(h.deleteTemplatePreset).not.toHaveBeenCalled();
    expect(h.toast.items.some(item => item.kind === 'success')).toBe(false);
    const lastToast = h.toast.items.at(-1)?.text || '';
    expect(lastToast).toContain('全局默认');
    expect(lastToast).toContain('切换聊天');
    expect(lastToast).toContain('未删除');
    expect(lastToast).not.toContain('终止');
  });

  it('当前聊天回退等待期间切聊后，不删除预设，并说明原聊天回退已保存、预设未删除', async () => {
    const h = await importManagementHarness({ defaultPreset: 'global-B', activePreset: 'global-A' });
    h.applyTemplatePresetToCurrent.mockImplementationOnce(async () => {
      h.setCurrentChatKey('chat-b');
      return { saved: true, presetName: '', isDefault: true };
    });

    const pending = h.management.deletePreset('global-A');
    h.dialog.submitActive();
    await pending;

    expect(h.applyTemplatePresetToCurrent).toHaveBeenCalledTimes(1);
    expect(h.applyTemplatePresetToCurrent).toHaveBeenCalledWith('', expect.objectContaining({ updateGlobal: false }));
    expect(h.deleteTemplatePreset).not.toHaveBeenCalled();
    expect(h.toast.items.some(item => item.kind === 'success')).toBe(false);
    const lastToast = h.toast.items.at(-1)?.text || '';
    expect(lastToast).toContain('原聊天');
    expect(lastToast).toContain('已保存');
    expect(lastToast).toContain('切换聊天');
    expect(lastToast).toContain('未删除');
    expect(lastToast).not.toContain('终止');
  });

  it('仅全局默认（非活跃）回退等待期间切聊后，不删除预设，并说明全局回退已保存、预设未删除', async () => {
    const h = await importManagementHarness({ defaultPreset: 'global-A', activePreset: 'global-B' });
    h.applyTemplatePresetToCurrent.mockImplementationOnce(async () => {
      h.setCurrentChatKey('chat-b');
      return { saved: true, presetName: '', isDefault: true };
    });

    const pending = h.management.deletePreset('global-A');
    h.dialog.submitActive();
    await pending;

    expect(h.applyTemplatePresetToCurrent).toHaveBeenCalledTimes(1);
    expect(h.deleteTemplatePreset).not.toHaveBeenCalled();
    expect(h.toast.items.some(item => item.kind === 'success')).toBe(false);
    const lastToast = h.toast.items.at(-1)?.text || '';
    expect(lastToast).toContain('全局默认');
    expect(lastToast).toContain('切换聊天');
    expect(lastToast).toContain('未删除');
    expect(lastToast).not.toContain('终止');
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 问题 3：template-preset-service 提交后等待点切聊保护
// ═════════════════════════════════════════════════════════════════════════════

describe('K2F-3: template-preset-service 等待点切聊保护', () => {
  async function importServiceHarness() {
    vi.resetModules();
    vi.doUnmock('../../src/service/template/template-preset-service');
    const chatA = [{ is_user: false, name: 'CharA', send_date: '1', mes: 'hello A' }];
    const chatB = [{ is_user: false, name: 'CharB', send_date: '2', mes: 'hello B' }];
    let activeChat = chatA;
    let activeChatId = 'chat-a';
    let currentIsolationKey = '';
    let tableTemplate = '{"sheet_0":{"name":"旧全局表"}}';

    const setTableTemplate = vi.fn((val: string) => { tableTemplate = val; });
    const saveCurrentProfileTemplate = vi.fn();
    const persistCurrentTemplatePresetName = vi.fn();
    const saveSettings = vi.fn(() => ({ saved: true }));
    const applyTemplateScopeForCurrentChat = vi.fn();
    const saveChatToHost = vi.fn(async () => undefined);
    const setCurrentChatTemplateScopeState = vi.fn();
    const clearChatSheetGuideDataForIsolationKey = vi.fn();
    const getCurrentChatTemplateScopeState = vi.fn<() => any>(() => null);
    const getGlobalTemplateSnapshotForCurrentProfile = vi.fn(() => ({
      templateObj: SAMPLE_CANDIDATE,
      templateStr: JSON.stringify(SAMPLE_CANDIDATE),
    }));
    const refreshMergedDataAndNotify = vi.fn(async () => undefined);
    const reloadStorageProvider = vi.fn(async () => undefined);
    const commitChanges = vi.fn(async () => ({ saved: true, mode: 'v2_commit' }));
    const commitScopeOnly = vi.fn(async () => ({ saved: true, mode: 'scope_only' }));
    const reconcileChatTemplate = vi.fn(async () => ({
      candidateData: SAMPLE_CANDIDATE,
      sheetChanges: [{ kind: 'operations', sheetKey: 'sheet_0', targetSheetData: SAMPLE_CANDIDATE.sheet_0, operations: [] }],
      deletedSheetKeys: [],
      blockers: [],
      audit: [],
    }));
    const setCurrentJsonTableData = vi.fn();
    const mockSettings: any = { templatePresetName: '旧预设', dataIsolationEnabled: false };

    vi.doMock('../../src/shared/data-constants', () => ({
      STORAGE_KEY_TEMPLATE_PRESETS_ACU: 'template_presets',
    }));
    vi.doMock('../../src/shared/defaults-json.js', () => ({
      DEFAULT_TABLE_TEMPLATE_ACU: '{"sheet_0":{"name":"默认表"}}',
      get TABLE_TEMPLATE_ACU() { return tableTemplate; },
      _set_TABLE_TEMPLATE_ACU: setTableTemplate,
    }));
    vi.doMock('../../src/shared/template-preset-utils', () => ({
      DEFAULT_TEMPLATE_PRESET_OPTION_VALUE_ACU: '__default__',
      getCurrentTemplatePresetName_ACU: vi.fn(() => '新全局预设'),
      isDefaultTemplatePresetSelection_ACU: vi.fn((v: string) => !v || v === '__default__'),
      normalizeTemplatePresetSelectionValue_ACU: vi.fn((v: string) => (v === '__default__' ? '' : (v || '').trim())),
    }));
    vi.doMock('../../src/data/storage/tavern-storage', () => ({
      getConfigStorage_ACU: vi.fn(() => ({ getItem: () => null, setItem: () => undefined })),
    }));
    vi.doMock('../../src/data/repositories/profile-repo', () => ({
      assertProfileTemplateWritable_ACU: vi.fn(),
      saveCurrentProfileTemplate_ACU: saveCurrentProfileTemplate,
    }));
    vi.doMock('../../src/service/settings/settings-service', () => ({
      isSettingsReadLocked_ACU: vi.fn(() => false),
      persistCurrentTemplatePresetName_ACU: persistCurrentTemplatePresetName,
      saveSettings_ACU: saveSettings,
      applyTemplateScopeForCurrentChat_ACU: applyTemplateScopeForCurrentChat,
    }));
    vi.doMock('../../src/service/runtime/state-manager', () => ({
      currentJsonTableData_ACU: { mate: { type: 'chatSheets', version: 1 } },
      get currentChatFileIdentifier_ACU() { return activeChatId; },
      getCurrentIsolationKey_ACU: () => currentIsolationKey,
      settings_ACU: mockSettings,
      _set_currentJsonTableData_ACU: setCurrentJsonTableData,
    }));
    vi.doMock('../../src/data/gateways/chat-gateway', () => ({
      getChatArray_ACU: () => activeChat,
      saveChatToHost_ACU: saveChatToHost,
    }));
    vi.doMock('../../src/data/storage/chat-history', () => ({
      getActiveChatStorageIdentity_ACU: () => activeChatId,
    }));
    vi.doMock('../../src/service/template/chat-scope', () => ({
      activateChatTemplatePresetSelection_ACU: vi.fn(),
      buildChatSheetGuideDataFromData_ACU: vi.fn((data: any) => data),
      buildChatSheetGuideDataFromTemplateObj_ACU: vi.fn((templateObj: any) => ({ mate: templateObj?.mate, sheets: {} })),
      buildChatTemplatePresetLinkState_ACU: vi.fn(),
      buildChatTemplateScopeStateFromCurrent_ACU: vi.fn(),
      clearChatSheetGuideDataForIsolationKey_ACU: clearChatSheetGuideDataForIsolationKey,
      getChatSheetGuideDataForIsolationKey_ACU: vi.fn(() => null),
      getCurrentChatTemplateScopeState_ACU: getCurrentChatTemplateScopeState,
      getGlobalTemplateSnapshotForCurrentProfile_ACU: getGlobalTemplateSnapshotForCurrentProfile,
      listChatTemplatePresetEntries_ACU: vi.fn(() => []),
      migrateLegacyTemplateScopeForCurrentChat_ACU: vi.fn(() => null),
      normalizeTemplateScopeIsolationKey_ACU: vi.fn((k: string) => k),
      normalizeTemplateScopeMode_ACU: vi.fn((mode: string) => (['chat_override', 'preset_link'].includes(mode) ? mode : 'inherit_global')),
      sanitizeChatSheetsObject_ACU: vi.fn((obj: any) => obj),
      sanitizeTemplateSnapshotForChat_ACU: vi.fn((obj: any) => {
        if (!obj) return null;
        const parsed = typeof obj === 'string' ? JSON.parse(obj) : obj;
        return { templateObj: parsed, templateStr: JSON.stringify(parsed) };
      }),
      setCurrentChatTemplateScopeState_ACU: setCurrentChatTemplateScopeState,
      upsertChatTemplatePresetEntry_ACU: vi.fn(),
    }));
    vi.doMock('../../src/service/worldbook/pipeline', () => ({
      refreshMergedDataAndNotify_ACU: refreshMergedDataAndNotify,
    }));
    vi.doMock('../../src/shared/utils', () => ({
      logWarn_ACU: vi.fn(),
      logError_ACU: vi.fn(),
      logDebug_ACU: vi.fn(),
      ensureSheetOrderNumbers_ACU: vi.fn(),
      parseTableTemplateJson_ACU: vi.fn(() => SAMPLE_CANDIDATE),
    }));
    vi.doMock('../../src/service/worldbook/injection-engine', () => ({
      buildDefaultExportConfig_ACU: vi.fn(() => ({})),
      ensureExportConfigDefaults_ACU: vi.fn((c: any) => c),
    }));
    vi.doMock('../../src/service/template/chat-template-reconciler', () => ({
      reconcileChatTemplate_ACU: reconcileChatTemplate,
    }));
    vi.doMock('../../src/service/table/storage-frame-v2-persist', () => ({
      commitCurrentFloorTemplateChanges_ACU: commitChanges,
      commitCurrentFloorTemplateScopeOnly_ACU: commitScopeOnly,
      isHistoryBlockEligibleForCurrentTableArchive_ACU: () => false,
    }));
    vi.doMock('../../src/service/table/storage-frame-v2-replay', () => ({
      validateCurrentChatTableRecovery_ACU: vi.fn(async () => ({ success: true })),
      loadTableStateFromFramesV2Detailed_ACU: vi.fn(async () => ({ baseKind: 'full_checkpoint', data: SAMPLE_CANDIDATE })),
      deriveSheetLifecycleFromFramesV2_ACU: vi.fn(() => null),
      hasStructuralReplayCompatibilityRepairs_ACU: () => false,
      V2ReplayAbortedError_ACU: class extends Error {},
    }));
    vi.doMock('../../src/service/table/storage-strategy-resolver', () => ({
      resolveTableStorageStrategy_ACU: vi.fn(() => ({ mode: 'v2' })),
    }));
    vi.doMock('../../src/service/table/template-switch-mode-resolver', () => ({
      resolveTemplateSwitchMode_ACU: vi.fn(() => ({ mode: 'inherit' })),
    }));
    vi.doMock('../../src/service/table/table-write-transaction', () => ({
      captureTableRuntimeRevisionForWriteSet_ACU: vi.fn(() => 'runtime-v1:test'),
    }));
    vi.doMock('../../src/service/table/storage-mode', () => ({
      isSqliteMode: vi.fn(() => true),
      getCurrentStorageMode: vi.fn(() => 'sqlite'),
    }));
    vi.doMock('../../src/service/table/table-storage-strategy', () => ({
      reloadStorageProvider,
      didSqliteFallbackAfterReload_ACU: vi.fn(() => false),
    }));

    const [service, runtimeChange] = await Promise.all([
      import('../../src/service/template/template-preset-service'),
      import('../../src/shared/template-runtime-change'),
    ]);

    return {
      service,
      runtimeChange,
      switchToChatB: () => {
        activeChat = chatB;
        activeChatId = 'chat-b';
      },
      getTableTemplate: () => tableTemplate,
      mocks: {
        setTableTemplate,
        saveCurrentProfileTemplate,
        persistCurrentTemplatePresetName,
        saveSettings,
        applyTemplateScopeForCurrentChat,
        saveChatToHost,
        setCurrentChatTemplateScopeState,
        clearChatSheetGuideDataForIsolationKey,
        getCurrentChatTemplateScopeState,
        refreshMergedDataAndNotify,
        reloadStorageProvider,
        commitChanges,
        commitScopeOnly,
        setCurrentJsonTableData,
      },
    };
  }

  it('reloadStorageProvider 等待期间切聊：不执行 refreshMergedDataAndNotify_ACU，返回 saved:false 并说明原聊天已保存', async () => {
    const h = await importServiceHarness();
    h.mocks.reloadStorageProvider.mockImplementationOnce(async () => {
      h.switchToChatB();
    });

    const result: any = await h.service.applyChatTemplateSnapshotWithReconciliation_ACU(SAMPLE_CANDIDATE, {
      source: 'test_chat_switch',
      presetName: '目标预设',
    });

    expect(result.saved).toBe(false);
    expect(result.committedToOriginalChat).toBe(true);
    expect(result.scopeSwitched).toBe(true);
    expect(result.error).toContain('原聊天');
    expect(result.error).toContain('已保存');
    expect(result.error).toContain('切换聊天');
    expect(result.error).not.toContain('终止');
    expect(h.mocks.refreshMergedDataAndNotify).not.toHaveBeenCalled();
  });

  it('refreshMergedDataAndNotify_ACU 等待期间切聊：返回 saved:false 并说明原聊天已保存', async () => {
    const h = await importServiceHarness();
    h.mocks.refreshMergedDataAndNotify.mockImplementationOnce(async () => {
      h.switchToChatB();
    });

    const result: any = await h.service.applyChatTemplateSnapshotWithReconciliation_ACU(SAMPLE_CANDIDATE, {
      source: 'test_chat_switch',
      presetName: '目标预设',
    });

    expect(result.saved).toBe(false);
    expect(result.committedToOriginalChat).toBe(true);
    expect(result.scopeSwitched).toBe(true);
    expect(result.error).toContain('原聊天');
    expect(result.error).toContain('已保存');
    expect(result.error).toContain('切换聊天');
    expect(result.error).not.toContain('终止');
  });

  it('followGlobalTemplateForCurrentChat_ACU 在 reloadStorageProvider 等待期间切聊：不改写新聊天模板范围、指导表和运行时', async () => {
    const h = await importServiceHarness();
    h.mocks.getCurrentChatTemplateScopeState.mockReturnValue({
      mode: 'chat_override',
      presetName: '旧覆盖',
      templateStr: '{"sheet_x":{}}',
    });
    h.mocks.reloadStorageProvider.mockImplementationOnce(async () => {
      h.switchToChatB();
    });

    const result: any = await h.service.followGlobalTemplateForCurrentChat_ACU({ source: 'test_follow' });

    expect(result.saved).toBe(false);
    expect(result.committedToOriginalChat).toBe(true);
    expect(result.error).toContain('原聊天');
    expect(result.error).toContain('已保存');
    expect(result.error).not.toContain('终止');
    expect(h.mocks.setCurrentChatTemplateScopeState).not.toHaveBeenCalled();
    expect(h.mocks.clearChatSheetGuideDataForIsolationKey).not.toHaveBeenCalled();
    expect(h.mocks.saveChatToHost).not.toHaveBeenCalled();
    // applyTemplateScopeForCurrentChat 只在切聊前为原聊天调用了 1 次，切聊后不得再次调用
    expect(h.mocks.applyTemplateScopeForCurrentChat).toHaveBeenCalledTimes(1);
    expect(h.mocks.refreshMergedDataAndNotify).not.toHaveBeenCalled();
  });

  it('followGlobalTemplateForCurrentChat_ACU 在 refreshMergedDataAndNotify_ACU 等待期间切聊：不翻转新聊天 scope、不触发新聊天运行时刷新', async () => {
    const h = await importServiceHarness();
    h.mocks.getCurrentChatTemplateScopeState.mockReturnValue({
      mode: 'chat_override',
      presetName: '旧覆盖',
      templateStr: '{"sheet_x":{}}',
    });
    h.mocks.refreshMergedDataAndNotify.mockImplementationOnce(async () => {
      h.switchToChatB();
    });

    const result: any = await h.service.followGlobalTemplateForCurrentChat_ACU({ source: 'test_follow' });

    expect(result.saved).toBe(false);
    expect(result.committedToOriginalChat).toBe(true);
    expect(result.error).toContain('原聊天');
    expect(result.error).toContain('已保存');
    expect(result.error).not.toContain('终止');
    expect(h.mocks.setCurrentChatTemplateScopeState).not.toHaveBeenCalled();
    expect(h.mocks.clearChatSheetGuideDataForIsolationKey).not.toHaveBeenCalled();
    expect(h.mocks.saveChatToHost).not.toHaveBeenCalled();
    expect(h.mocks.applyTemplateScopeForCurrentChat).toHaveBeenCalledTimes(1);
  });

  it('followGlobalTemplateForCurrentChat_ACU 在 flipCurrentChatScopeToInheritGlobal_ACU 保存期间切聊：不对新聊天执行运行时应用与通知', async () => {
    const h = await importServiceHarness();
    h.mocks.getCurrentChatTemplateScopeState.mockReturnValue({
      mode: 'chat_override',
      presetName: '旧覆盖',
      templateStr: '{"sheet_x":{}}',
    });
    const runtimeListener = vi.fn();
    const unsub = h.runtimeChange.subscribeTemplateRuntimeChanges_ACU(runtimeListener);
    h.mocks.saveChatToHost.mockImplementationOnce(async () => {
      h.switchToChatB();
    });

    let result: any;
    try {
      result = await h.service.followGlobalTemplateForCurrentChat_ACU({ source: 'test_follow' });
    } finally {
      unsub();
    }

    expect(result.saved).toBe(false);
    expect(result.committedToOriginalChat).toBe(true);
    expect(result.scopeSwitched).toBe(true);
    expect(result.error).toContain('原聊天');
    expect(result.error).toContain('已保存');
    expect(result.error).not.toContain('终止');
    // 仅在切聊前的原聊天中各触发 1 次，切聊后不得再次为新聊天调用
    expect(h.mocks.applyTemplateScopeForCurrentChat).toHaveBeenCalledTimes(1);
    expect(runtimeListener).toHaveBeenCalledTimes(1);
  });

  it('applyTemplateSnapshotToScope_ACU 全局切换在原聊天已提交、全局模板尚未保存时切聊（reloadStorageProvider / refreshMergedDataAndNotify_ACU）：不写全局模板、不碰新聊天，且返回结果准确反映原聊天已保存与全局未保存', async () => {
    for (const switchPoint of ['reloadStorageProvider', 'refreshMergedDataAndNotify'] as const) {
      const h = await importServiceHarness();
      const beforeGlobalTemplate = h.getTableTemplate();
      if (switchPoint === 'reloadStorageProvider') {
        h.mocks.reloadStorageProvider.mockImplementationOnce(async () => {
          h.switchToChatB();
        });
      } else {
        h.mocks.refreshMergedDataAndNotify.mockImplementationOnce(async () => {
          h.switchToChatB();
        });
      }

      const result: any = await h.service.applyTemplateSnapshotToScope_ACU(SAMPLE_CANDIDATE, {
        scope: 'global',
        source: 'ui_global_select',
        presetName: '新全局预设',
      });

      expect(result.saved).toBe(false);
      expect(result.reconciledCurrentChat).toBe(true);
      expect(result.committedToOriginalChat).toBe(true);
      expect(result.globalTemplateSaved).toBe(false);
      expect(result.scopeSwitched).toBe(true);
      expect(result.error).toContain('原聊天');
      expect(result.error).toContain('已保存');
      expect(result.error).toContain('未保存全局模板');
      expect(result.error).not.toContain('终止');

      // 全局模板未改动
      expect(h.getTableTemplate()).toBe(beforeGlobalTemplate);
      expect(h.mocks.setTableTemplate).not.toHaveBeenCalled();
      expect(h.mocks.saveCurrentProfileTemplate).not.toHaveBeenCalled();
      expect(h.mocks.persistCurrentTemplatePresetName).not.toHaveBeenCalled();
      expect(h.mocks.saveSettings).not.toHaveBeenCalled();

      // 新聊天范围、指导表与运行时均未改动
      expect(h.mocks.setCurrentChatTemplateScopeState).not.toHaveBeenCalled();
      expect(h.mocks.clearChatSheetGuideDataForIsolationKey).not.toHaveBeenCalled();
      expect(h.mocks.saveChatToHost).not.toHaveBeenCalled();
      expect(h.mocks.applyTemplateScopeForCurrentChat).toHaveBeenCalledTimes(1);
    }
  });

  it('applyTemplateSnapshotToScope_ACU 全局切换在全局模板已保存、flipCurrentChatScopeToInheritGlobal_ACU 等待期间切聊：同步全局预设名但不改写新聊天运行时，返回准确告警', async () => {
    const h = await importServiceHarness();
    const runtimeListener = vi.fn();
    const unsub = h.runtimeChange.subscribeTemplateRuntimeChanges_ACU(runtimeListener);
    h.mocks.saveChatToHost.mockImplementationOnce(async () => {
      h.switchToChatB();
    });

    let result: any;
    try {
      result = await h.service.applyTemplateSnapshotToScope_ACU(SAMPLE_CANDIDATE, {
        scope: 'global',
        source: 'ui_global_select',
        presetName: '新全局预设',
      });
    } finally {
      unsub();
    }

    expect(result.saved).toBe(true);
    expect(result.globalTemplateSaved).toBe(true);
    expect(result.committedToOriginalChat).toBe(true);
    expect(result.scopeSwitched).toBe(true);
    expect(result.runtimeReady).toBe(false);
    expect(result.postCommitWarning).toContain('全局模板与原聊天变更已保存');
    expect(result.postCommitWarning).toContain('切换聊天');
    expect(result.postCommitWarning).not.toContain('终止');
    // 全局模板和预设名一致落盘
    expect(h.mocks.saveCurrentProfileTemplate).toHaveBeenCalledTimes(1);
    expect(h.mocks.persistCurrentTemplatePresetName).toHaveBeenCalledWith(expect.anything(), '新全局预设', { save: false });
    expect(h.mocks.saveSettings).toHaveBeenCalledTimes(1);
    // 切聊后不得再次为新聊天刷新运行时或广播
    expect(h.mocks.applyTemplateScopeForCurrentChat).toHaveBeenCalledTimes(1);
    expect(h.mocks.refreshMergedDataAndNotify).toHaveBeenCalledTimes(1);
    expect(runtimeListener).toHaveBeenCalledTimes(1);
  });
});
