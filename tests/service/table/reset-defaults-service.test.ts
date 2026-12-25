import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  settings: {
    charCardPrompt: ['old'],
    mergeSummaryPrompt: 'old',
    tableKeyOrder: ['a'],
    tableUpdateLocks: { 'scope:': {} },
    specialIndexLocks: {},
    plotSettings: {},
    plotPresetBindings: {},
  } as any,
  saveSettings: vi.fn(() => ({ saved: true, storageType: 'memory' })),
  checkWritable: vi.fn(() => null as any),
  chatArray: [] as any[],
  applyTemplateScope: vi.fn(),
  snapshot: vi.fn(),
  restore: vi.fn(),
  resetPrompts: vi.fn(() => ({ ok: true, code: 'ok', changed: true })),
  getDefault: vi.fn(() => ({ templateStr: '{}', templateObj: {} })),
  applyTemplate: vi.fn(async () => ({ saved: true })),
  clearLocks: vi.fn(() => ({ changed: false })),
  clearPlot: vi.fn(async () => ({ changed: false })),
  clearTemplate: vi.fn(async () => ({ changed: false })),
  loadOrCreate: vi.fn(async () => ({ ok: true })),
  refresh: vi.fn(async () => ({ ok: true })),
  saveChat: vi.fn(async () => undefined),
  logWarn: vi.fn(),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get settings_ACU() { return h.settings; },
}));
vi.mock('../../../src/service/settings/settings-service', () => ({
  applyTemplateScopeForCurrentChat_ACU: h.applyTemplateScope,
  checkSettingsWritableForOperation_ACU: h.checkWritable,
  saveSettings_ACU: h.saveSettings,
}));
vi.mock('../../../src/service/settings/settings-write-service', () => ({
  resetAllPromptsToDefault_ACU: h.resetPrompts,
  snapshotSettingsFields_ACU: h.snapshot,
  restoreSettingsFields_ACU: h.restore,
}));
vi.mock('../../../src/service/template/template-preset-service', () => ({
  applyTemplateSnapshotToScope_ACU: h.applyTemplate,
  getDefaultTemplateSnapshot_ACU: h.getDefault,
}));
vi.mock('../../../src/service/template/chat-scope', () => ({
  clearCurrentChatTemplateSnapshots_ACU: h.clearTemplate,
}));
vi.mock('../../../src/service/runtime/helpers-table-lock', () => ({
  clearCurrentTableLocks_ACU: h.clearLocks,
}));
vi.mock('../../../src/service/plot/plot-logic', () => ({
  clearCurrentChatPlotPresetOverride_ACU: h.clearPlot,
}));
vi.mock('../../../src/service/table/table-service', () => ({
  loadOrCreateJsonTableFromChatHistory_ACU: h.loadOrCreate,
}));
vi.mock('../../../src/service/worldbook/pipeline', () => ({
  refreshMergedDataAndNotify_ACU: h.refresh,
}));
vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chatArray,
  saveChatToHost_ACU: h.saveChat,
}));
vi.mock('../../../src/shared/utils', () => ({
  logWarn_ACU: h.logWarn,
}));

import { resetAllDefaults_ACU } from '../../../src/service/table/reset-defaults-service';
import { SillyTavern_API_ACU, _set_SillyTavern_API_ACU } from '../../../src/shared/host-api';
import { CHAT_SCOPED_CONFIG_FIELD_ACU, CHAT_SHEET_GUIDE_FIELD_ACU } from '../../../src/data/storage/chat-history';

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(h.settings, {
    charCardPrompt: ['old'],
    mergeSummaryPrompt: 'old',
    tableKeyOrder: ['a'],
    tableUpdateLocks: { 'scope:': {} },
    specialIndexLocks: {},
    plotSettings: {},
    plotPresetBindings: {},
  });
  h.saveSettings.mockReturnValue({ saved: true, storageType: 'memory' });
  h.checkWritable.mockReturnValue(null);
  h.chatArray.length = 0;
  h.resetPrompts.mockReturnValue({ ok: true, code: 'ok', changed: true });
  h.getDefault.mockReturnValue({ templateStr: '{}', templateObj: {} });
  h.applyTemplate.mockResolvedValue({ saved: true });
  h.clearLocks.mockReturnValue({ changed: false });
  h.clearPlot.mockResolvedValue({ changed: false });
  h.clearTemplate.mockResolvedValue({ changed: false });
  h.loadOrCreate.mockResolvedValue({ ok: true });
  h.refresh.mockResolvedValue({ ok: true });
  h.saveChat.mockResolvedValue(undefined);
  h.snapshot.mockImplementation((fields: string[]) => {
    const out: Record<string, any> = {};
    for (const field of fields) out[field] = h.settings[field];
    return out;
  });
  h.restore.mockImplementation((snap: Record<string, any>) => Object.assign(h.settings, snap));
});

describe('reset-defaults-service', () => {
  it('全选成功：准备→清理→模板→settings→chat→派生刷新顺序完整', async () => {
    const result = await resetAllDefaults_ACU();
    expect(result.success).toBe(true);
    expect(h.resetPrompts).toHaveBeenCalledWith(undefined, { save: false });
    expect(h.clearLocks).toHaveBeenCalledWith({ save: false });
    expect(h.clearPlot).toHaveBeenCalledWith(expect.objectContaining({ saveSettings: false, saveChat: false }));
    expect(h.clearTemplate).toHaveBeenCalledWith(expect.objectContaining({ save: false }));
    expect(h.applyTemplate).toHaveBeenCalledWith('{}', expect.objectContaining({ save: false, scope: 'global', persistChatScope: false }));
    expect(h.saveSettings).toHaveBeenCalled();
    expect(h.saveChat).toHaveBeenCalled();
    expect(h.loadOrCreate).toHaveBeenCalled();
    expect(h.refresh).toHaveBeenCalled();
    expect(result.completedSteps).toEqual(expect.arrayContaining([
      'prompts', 'table_order', 'table_locks', 'plot_snapshots',
      'template_snapshots', 'template', 'settings_persist', 'chat_persist', 'derived_refresh',
    ]));
  });

  it('settings 保存失败且未发生外部持久化时回滚并标记 compensated', async () => {
    h.saveSettings.mockReturnValue({ saved: false, storageType: 'memory', code: 'settings_loading', warning: 'not ready' });

    const result = await resetAllDefaults_ACU({
      restoreTemplateAndPrompts: false,
      clearTemplateSnapshots: false,
      clearPlotSnapshots: false,
      clearTableLocks: true,
      clearTableOrder: true,
    });

    expect(result.success).toBe(false);
    expect(h.restore).toHaveBeenCalled();
    expect(result.failures.find(f => f.step === 'settings_persist')?.compensated).toBe(true);
    expect(h.saveChat).not.toHaveBeenCalled();
  });

  it('模板已提交到 profile/聊天后再保存 settings 失败时不回滚已持久化状态', async () => {
    h.saveSettings.mockReturnValue({ saved: false, storageType: 'memory', code: 'storage_error', error: 'write failed' });

    const result = await resetAllDefaults_ACU({
      restoreTemplateAndPrompts: true,
      clearTemplateSnapshots: false,
      clearPlotSnapshots: false,
      clearTableLocks: false,
      clearTableOrder: false,
    });

    expect(result.success).toBe(false);
    expect(h.applyTemplate).toHaveBeenCalled();
    expect(h.restore).not.toHaveBeenCalled();
    expect(result.failures.find(f => f.step === 'settings_persist')?.compensated).toBe(false);
  });

  it('聊天清理保存失败返回部分持久化失败与可诊断警告', async () => {
    h.saveChat.mockRejectedValue(new Error('host save failed'));

    const result = await resetAllDefaults_ACU({
      restoreTemplateAndPrompts: false,
      clearTemplateSnapshots: true,
      clearPlotSnapshots: false,
      clearTableLocks: false,
      clearTableOrder: false,
    });

    expect(result.success).toBe(false);
    expect(result.failures.find(f => f.step === 'chat_persist')?.compensated).toBe(false);
    expect(result.warnings.some(w => w.includes('聊天保存失败'))).toBe(true);
  });

  it('已提交后派生刷新失败不伪造整体未变', async () => {
    h.refresh.mockRejectedValue(new Error('refresh boom'));

    const result = await resetAllDefaults_ACU({
      restoreTemplateAndPrompts: false,
      clearTemplateSnapshots: false,
      clearPlotSnapshots: false,
      clearTableLocks: false,
      clearTableOrder: true,
    });

    expect(result.success).toBe(false);
    expect(result.completedSteps).toContain('settings_persist');
    expect(result.failures.find(f => f.step === 'derived_refresh')?.compensated).toBe(false);
  });

  it('前置写入检查未通过时，设置与聊天（含内存）均不修改且不触发保存', async () => {
    h.checkWritable.mockReturnValue({
      saved: false,
      storageType: 'memory',
      code: 'storage_error',
      error: '配置读取失败，已停止覆盖写入，请重试或重新加载。（stage=idb_open, cause=UnknownError）',
    });
    h.chatArray.push({ mes: 'keep', TavernDB_ACU_ScopedConfig: { version: 1 } });

    const result = await resetAllDefaults_ACU();

    expect(result.success).toBe(false);
    expect(result.completedSteps).toEqual([]);
    expect(h.resetPrompts).not.toHaveBeenCalled();
    expect(h.clearPlot).not.toHaveBeenCalled();
    expect(h.clearTemplate).not.toHaveBeenCalled();
    expect(h.applyTemplate).not.toHaveBeenCalled();
    expect(h.saveSettings).not.toHaveBeenCalled();
    expect(h.saveChat).not.toHaveBeenCalled();
    expect(h.settings.tableKeyOrder).toEqual(['a']);
    expect(h.chatArray[0]).toEqual({ mes: 'keep', TavernDB_ACU_ScopedConfig: { version: 1 } });
  });

  it('前置检查通过但最终 saveSettings 失败时，不保存聊天清理结果并还原内存中的聊天首条消息与 chatMetadata 改动', async () => {
    const prevHostApi = SillyTavern_API_ACU;
    const chatMetadata: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: { version: 1, template: { '': { mode: 'chat_override' } } },
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-1',
      [CHAT_SHEET_GUIDE_FIELD_ACU]: { version: 2, tags: { '': { sheet_0: { name: '原表' } } } },
      [`${CHAT_SHEET_GUIDE_FIELD_ACU}__chatId`]: 'chat-1',
    };
    const updateChatMetadata = vi.fn();
    _set_SillyTavern_API_ACU({
      chatMetadata,
      updateChatMetadata,
      getCurrentChatId: () => 'chat-1',
    } as any);
    try {
      h.chatArray.push({ mes: 'keep', [CHAT_SCOPED_CONFIG_FIELD_ACU]: { version: 1, template: { '': { mode: 'chat_override' } } } });
      h.clearTemplate.mockImplementation(async () => {
        delete h.chatArray[0][CHAT_SCOPED_CONFIG_FIELD_ACU];
        delete chatMetadata[CHAT_SCOPED_CONFIG_FIELD_ACU];
        delete chatMetadata[`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`];
        delete chatMetadata[CHAT_SHEET_GUIDE_FIELD_ACU];
        delete chatMetadata[`${CHAT_SHEET_GUIDE_FIELD_ACU}__chatId`];
        return { changed: true };
      });
      h.saveSettings.mockReturnValue({
        saved: false,
        storageType: 'tavern',
        code: 'storage_error',
        error: '酒馆设置保存调用失败，本次修改未写入磁盘。',
      });

      const result = await resetAllDefaults_ACU({
        restoreTemplateAndPrompts: false,
        clearTemplateSnapshots: true,
        clearPlotSnapshots: false,
        clearTableLocks: false,
        clearTableOrder: true,
      });

      expect(result.success).toBe(false);
      expect(h.saveChat).not.toHaveBeenCalled();
      expect(h.restore).toHaveBeenCalled();
      expect(h.chatArray[0]).toEqual({
        mes: 'keep',
        [CHAT_SCOPED_CONFIG_FIELD_ACU]: { version: 1, template: { '': { mode: 'chat_override' } } },
      });
      expect(chatMetadata[CHAT_SCOPED_CONFIG_FIELD_ACU]).toEqual({ version: 1, template: { '': { mode: 'chat_override' } } });
      expect(chatMetadata[`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]).toBe('chat-1');
      expect(chatMetadata[CHAT_SHEET_GUIDE_FIELD_ACU]).toEqual({ version: 2, tags: { '': { sheet_0: { name: '原表' } } } });
      expect(chatMetadata[`${CHAT_SHEET_GUIDE_FIELD_ACU}__chatId`]).toBe('chat-1');
      expect(updateChatMetadata).toHaveBeenCalled();
      expect(result.failures.find(f => f.step === 'settings_persist')?.compensated).toBe(true);
    } finally {
      _set_SillyTavern_API_ACU(prevHostApi);
    }
  });
});
