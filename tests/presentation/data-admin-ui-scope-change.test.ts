/**
 * tests/presentation/data-admin-ui-scope-change.test.ts
 * 验证 R2A 顺手项：data-admin-ui.ts:151 / :368 遇到 scopeChanged 时
 * 不继续清理世界书，也不提示成功。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockShowToastr,
  mockDeleteLocalDataWithScope,
  mockOverrideLatestLayer,
  mockLoadOrCreate,
  mockReloadProvider,
  mockRefreshMergedWithUI,
  mockCleanupWorldbook,
  mockUpdateStatus,
} = vi.hoisted(() => ({
  mockShowToastr: vi.fn(),
  mockDeleteLocalDataWithScope: vi.fn(),
  mockOverrideLatestLayer: vi.fn(),
  mockLoadOrCreate: vi.fn(),
  mockReloadProvider: vi.fn(),
  mockRefreshMergedWithUI: vi.fn(),
  mockCleanupWorldbook: vi.fn(),
  mockUpdateStatus: vi.fn(),
}));

vi.mock('../../src/presentation/theme/toast', () => ({ showToastr_ACU: mockShowToastr }));
vi.mock('../../src/service/table/storage-mode', () => ({ isSqliteMode: vi.fn(() => true) }));
vi.mock('../../src/service/table/table-storage-strategy', () => ({ reloadStorageProvider: mockReloadProvider }));
vi.mock('../../src/service/chat/chat-service', () => ({
  getChatArray_ACU: vi.fn(() => [{ is_user: false, mes: 'AI' }]),
  deleteLocalDataWithScope_ACU: mockDeleteLocalDataWithScope,
  overrideLatestLayerWithTemplateCore_ACU: mockOverrideLatestLayer,
}));
vi.mock('../../src/service/worldbook/worldbook-service', () => ({ isWorldbookApiAvailable_ACU: vi.fn(() => true) }));
vi.mock('../../src/service/worldbook/worldbook-cleanup', () => ({
  cleanupWorldbookEntriesAfterDataDeletion_ACU: mockCleanupWorldbook,
}));
vi.mock('../../src/service/runtime/state-manager', () => ({
  currentChatFileIdentifier_ACU: 'chat-A',
  currentJsonTableData_ACU: null,
  getCurrentIsolationKey_ACU: vi.fn(() => ''),
  settings_ACU: {},
}));
vi.mock('../../src/presentation/state/ui-refs', () => ({ $popupInstance_ACU: { find: vi.fn(() => ({ length: 0 })) } }));
vi.mock('../../src/service/settings/settings-write-service', () => ({ resetAllPromptsToDefault_ACU: vi.fn() }));
vi.mock('../../src/service/template/chat-scope', () => ({ sanitizeChatSheetsObject_ACU: vi.fn(v => v) }));
vi.mock('../../src/presentation/components/pipeline-ui-helpers', () => ({
  refreshMergedDataAndNotifyWithUI_ACU: mockRefreshMergedWithUI,
  refreshPresetUIAfterSwitch_ACU: vi.fn(),
}));
vi.mock('../../src/shared/utils', () => ({
  ensureSheetOrderNumbers_ACU: vi.fn(),
  logDebug_ACU: vi.fn(),
  logError_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  parseTableTemplateJson_ACU: vi.fn(() => ({ sheet_0: { name: '表', content: [['row_id']] } })),
}));
vi.mock('../../src/service/table/table-service', () => ({
  loadOrCreateJsonTableFromChatHistory_ACU: mockLoadOrCreate,
}));
vi.mock('../../src/service/template/template-preset-service', () => ({
  applyChatTemplateSnapshotWithReconciliation_ACU: vi.fn(),
  applyTemplateSnapshotToScope_ACU: vi.fn(),
  getDefaultTemplateSnapshot_ACU: vi.fn(),
  getTemplatePreset_ACU: vi.fn(),
  normalizeTemplateOperationScope_ACU: vi.fn(),
  parseImportedTemplateData_ACU: vi.fn(),
  resolveTemplateForExport_ACU: vi.fn(),
  upsertTemplatePreset_ACU: vi.fn(),
}));
vi.mock('../../src/service/settings/settings-service', () => ({ applyCombinedSettingsImport_ACU: vi.fn() }));
vi.mock('../../src/presentation/components/template-preset-ui', () => ({
  getTemplatePresetSelectJQ_ACU: vi.fn(),
  refreshTemplatePresetSelectInUI_ACU: vi.fn(),
}));
vi.mock('../../src/presentation/components/update-status-display', () => ({
  updateCardUpdateStatusDisplay_ACU: mockUpdateStatus,
}));
vi.mock('../../src/service/vector/summary-vector-index-archive-service', () => ({
  migrateLegacySummaryVectorIndexToContentAddressed_ACU: vi.fn(),
}));
vi.mock('../../src/presentation/components/plot-editors', () => ({ renderPromptSegments_ACU: vi.fn() }));

import {
  deleteLocalDataInChat_ACU,
  overrideLatestLayerWithTemplate_ACU,
} from '../../src/presentation/triggers/data-admin-ui';

describe('R2A 顺手项：data-admin-ui 遇 scopeChanged 时停止清理且不提示成功', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('confirm', vi.fn(() => true));
    mockDeleteLocalDataWithScope.mockResolvedValue({ path: 'range', deletedCount: 2 });
    mockOverrideLatestLayer.mockResolvedValue(1);
    mockLoadOrCreate.mockResolvedValue({ loaded: false, source: 'empty', scopeChanged: true });
    mockReloadProvider.mockResolvedValue({ ok: true, degraded: false });
    mockRefreshMergedWithUI.mockResolvedValue({ scopeChanged: true });
  });

  it('deleteLocalDataInChat_ACU 在加载返回 scopeChanged 时跳过重载、世界书清理与成功提示', async () => {
    await deleteLocalDataInChat_ACU('current', 1, 2);

    expect(mockReloadProvider).not.toHaveBeenCalled();
    expect(mockRefreshMergedWithUI).not.toHaveBeenCalled();
    expect(mockCleanupWorldbook).not.toHaveBeenCalled();
    expect(mockShowToastr.mock.calls.some(c => c[0] === 'success')).toBe(false);
  });

  it('overrideLatestLayerWithTemplate_ACU 在加载返回 scopeChanged 时跳过刷新与成功提示', async () => {
    await overrideLatestLayerWithTemplate_ACU();

    expect(mockRefreshMergedWithUI).not.toHaveBeenCalled();
    expect(mockShowToastr.mock.calls.some(c => c[0] === 'success')).toBe(false);
  });
});
