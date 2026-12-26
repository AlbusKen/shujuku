// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 只替换宿主保存和启动周边；通知、选择流程、恢复提交、备份下载与冷回放使用生产代码。
const h = vi.hoisted(() => ({
  api: {
    chatId: 'chat-A', chat: [] as any[], eventTypes: { CHAT_CHANGED: 'CHAT_CHANGED' },
    eventSource: { on: vi.fn(), emit: vi.fn() },
  },
  refresh: vi.fn(), reloaded: vi.fn(), save: vi.fn(), reloadProvider: vi.fn(),
}));
vi.mock('../../../src/shared/host-api', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/shared/host-api')>(), SillyTavern_API_ACU: h.api,
}));
vi.mock('../../../src/data/gateways/chat-gateway', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data/gateways/chat-gateway')>(),
  saveChatToHostStrict_ACU: h.save, saveChatToHost_ACU: h.save, forceFlushChatSave_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-connect', () => ({
  attemptToLoadCoreApis_ACU: () => true, cancelPendingContentOptimizationEvent_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger', () => ({ cancelPendingAutoFillEvent_ACU: vi.fn() }));
vi.mock('../../../src/presentation/theme/toast', () => ({ showToastr_ACU: vi.fn() }));
vi.mock('../../../src/service/settings/settings-service', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/service/settings/settings-service')>(),
  applyTemplateScopeForCurrentChat_ACU: vi.fn(), loadSettings_ACU: vi.fn(),
}));
vi.mock('../../../src/service/runtime/helpers-remaining', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/service/runtime/helpers-remaining')>(),
  loadPresetAndCleanCharacterData_ACU: vi.fn(),
}));
vi.mock('../../../src/service/worldbook/injection-engine', () => ({ resetScriptStateForNewChat_ACU: vi.fn() }));
vi.mock('../../../src/service/agent/agent-worldbook-config-meta', () => ({ loadAgentWorldbookRuntimeControl_ACU: vi.fn() }));
vi.mock('../../../src/service/chat/checkpoint-delete-guard', () => ({
  installCheckpointDeleteGuard_ACU: vi.fn(), captureCheckpointVaultForCurrentChat_ACU: vi.fn(),
}));
vi.mock('../../../src/service/table/manual-catch-up-provisional-bridge', () => ({
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU: async () => ({ ok: true }),
}));
vi.mock('../../../src/service/table/storage-mode', () => ({ getCurrentStorageMode: () => 'sqlite', isSqliteMode: () => true }));
vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: h.reloadProvider, disposeStorageProvider: vi.fn(), didSqliteFallbackAfterReload_ACU: () => false,
  getRuntimeLifecycleEpoch_ACU: () => 1, hydrateStorageProviderFromSnapshot_ACU: async () => ({ ok: true }),
  getActiveStorageProvider: () => null,
}));
vi.mock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({ reconcileCurrentChatFillModeOnOpen_ACU: async () => ({}) }));
vi.mock('../../../src/presentation/components/pipeline-ui-helpers', () => ({ refreshMergedDataAndNotifyWithUI_ACU: h.refresh }));
vi.mock('../../../src/shared/chat-runtime-reload-signal', () => ({ notifyChatRuntimeReloaded_ACU: h.reloaded }));

import { mainInitialize_ACU } from '../../../src/presentation/bootstrap/init';
import { useDialogStore } from '../../../src/presentation-v2/stores/dialog-store';
import { _set_currentChatFileIdentifier_ACU } from '../../../src/service/runtime/state-manager';
import { loadTableStateFromFramesV2Detailed_ACU, validateCurrentChatTableRecovery_ACU } from '../../../src/service/table/storage-frame-v2-replay';
import { __resetNoticeHubForTests_ACU, getNoticeHubSnapshot_ACU, shiftNotice_ACU } from '../../../src/shared/notice-hub';

function brokenChat() {
  return [{ is_user: false, mes: 'AI 1', TavernDB_ACU_IsolatedData: { '': {
    _acu_storage_version: 2, storageFrame: { version: 2, logEntries: 'broken-log' },
  } } }];
}

async function load(source: '初次载入' | '切换聊天') {
  mainInitialize_ACU();
  if (source === '切换聊天') {
    const changed = h.api.eventSource.on.mock.calls.find(([name]) => name === 'CHAT_CHANGED')![1];
    await changed('chat-A');
  }
  await vi.advanceTimersByTimeAsync(1200);
  expect(h.refresh).toHaveBeenCalledTimes(1);
  return getNoticeHubSnapshot_ACU().notices.find(n => n.text.includes('表格数据加载失败'));
}

async function failLoad(source: '初次载入' | '切换聊天' = '初次载入') {
  h.refresh.mockRejectedValueOnce(new Error('原始记录不可读'));
  const notice = await load(source);
  expect(notice?.kind).toBe('error');
  expect(notice?.text).toContain('原始记录不可读');
  expect(notice?.text).not.toContain('终止');
  const process = notice!.actions.find(a => a.label === '处理');
  const backup = notice!.actions.find(a => a.label === '导出原始数据帧备份');
  expect(process).toBeDefined();
  expect(backup).toBeDefined();
  return { process: process!, backup: backup! };
}

describe('K3C：加载失败处处理或备份', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    __resetNoticeHubForTests_ACU();
    setActivePinia(createPinia());
    h.api.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    h.api.chat = brokenChat();
    h.refresh.mockResolvedValue({ degraded: false, mergedData: { mate: {} } });
    h.save.mockResolvedValue(undefined);
    document.body.innerHTML = '<button id="send_but"></button><textarea id="send_textarea"></textarea>';
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(['初次载入', '切换聊天'] as const)('%s：给出两个入口，关闭提示不弹窗、不写入', async source => {
    const before = JSON.stringify(h.api.chat);
    const choose = vi.spyOn(useDialogStore(), 'choose');
    await failLoad(source);
    shiftNotice_ACU();
    expect(choose).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
    expect(JSON.stringify(h.api.chat)).toBe(before);
  });

  it.each([false, true])('表格可显示（degraded=%s）不提示、不弹窗', async degraded => {
    const choose = vi.spyOn(useDialogStore(), 'choose');
    h.refresh.mockResolvedValueOnce({ degraded, mergedData: { sheet_0: { name: '背包', content: [['row_id', '名称']] } } });
    expect(await load('初次载入')).toBeUndefined();
    expect(choose).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });

  it('切换聊天后从提示选择空白起点：保存时已留原帧，冷读通过并刷新界面', async () => {
    const { process } = await failLoad('切换聊天');
    const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValueOnce('blank_start_all');
    let disk = '';
    h.save.mockImplementationOnce(async () => { disk = JSON.stringify(h.api.chat); });
    h.reloaded.mockClear();
    await process.run();
    expect(choose).toHaveBeenCalledTimes(1);
    expect(h.save).toHaveBeenCalledTimes(1);
    const cold = JSON.parse(disk);
    const slot = cold[0].TavernDB_ACU_IsolatedData[''];
    expect(slot.recoveryBackup.storageFrame.logEntries).toBe('broken-log');
    expect(slot.storageFrame).toBeUndefined();
    expect(await validateCurrentChatTableRecovery_ACU({ chat: cold })).toEqual({ success: true });
    expect(h.reloadProvider).toHaveBeenCalledTimes(1);
    expect(h.refresh).toHaveBeenCalledTimes(2);
    expect(h.reloaded).toHaveBeenCalledWith('chat-A');
  });

  it('初次载入从入口还原可用备份，保存内容独立冷回放可读', async () => {
    const data = { mate: { type: 'chatSheets', version: 1 }, sheet_0: {
      name: '背包', uid: 'inventory', content: [['row_id', '名称'], ['1', '铁剑']],
      sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0,
    } };
    h.api.chat[0].TavernDB_ACU_IsolatedData[''] = {
      _acu_storage_version: 2, storageFrame: { version: 2, logEntries: [] },
      recoveryBackup: { version: 1, createdAt: 100, recoveryKind: 'manual_refill_cleanup', sourceMessageIndex: 0,
        storageFrame: { version: 2, checkpoint: { kind: 'full', createdAt: 50, reason: 'init', data }, logEntries: [] } },
    };
    const { process } = await failLoad();
    vi.spyOn(useDialogStore(), 'choose').mockResolvedValueOnce('restore_backup');
    let disk = '';
    h.save.mockImplementationOnce(async () => { disk = JSON.stringify(h.api.chat); });
    await process.run();
    expect(h.save).toHaveBeenCalledTimes(1);
    const cold = await loadTableStateFromFramesV2Detailed_ACU(JSON.parse(disk), '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    expect(cold?.data.sheet_0.content).toEqual(data.sheet_0.content);
    expect(h.refresh).toHaveBeenCalledTimes(2);
    expect(h.reloaded).toHaveBeenCalledWith('chat-A');
  });

  it.each(['取消', '点击前换聊天', '选择期间换聊天'])('%s：两个聊天逐字节不变，零写入', async scenario => {
    const chats = [h.api.chat, brokenChat()];
    chats[1][0].mes = '聊天 B';
    const before = JSON.stringify(chats);
    const switchChat = () => { h.api.chatId = 'chat-B'; h.api.chat = chats[1]; };
    const { process, backup } = await failLoad();
    const choose = vi.spyOn(useDialogStore(), 'choose').mockImplementationOnce(async () => {
      if (scenario === '选择期间换聊天') switchChat();
      return scenario === '取消' ? null : 'blank_start_all';
    });
    if (scenario === '点击前换聊天') {
      switchChat();
      const createObjectURL = vi.fn();
      vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL; });
      await backup.run();
      expect(createObjectURL).not.toHaveBeenCalled();
    }
    await process.run();
    expect(choose).toHaveBeenCalledTimes(scenario === '点击前换聊天' ? 0 : 1);
    expect(h.save).not.toHaveBeenCalled();
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(chats)).toBe(before);
  });

  it('下载的 JSON 含损坏帧、坏容器和坏槽原文，不修改聊天', async () => {
    h.api.chat.push({ is_user: false, TavernDB_ACU_IsolatedData: '{broken-json' },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': 'broken-slot' } });
    const before = JSON.stringify(h.api.chat);
    const { backup } = await failLoad();
    const createObjectURL = vi.fn((_file: Blob) => 'blob:backup');
    vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = vi.fn(); });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await backup.run();
    expect(click).toHaveBeenCalledTimes(1);
    vi.useRealTimers(); // jsdom 的 FileReader 使用异步任务派发 load。
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(createObjectURL.mock.calls[0][0]);
    });
    const payload = JSON.parse(text);
    expect(payload.frames).toMatchObject([
      { messageIndex: 0, storageFrame: { logEntries: 'broken-log' } },
      { messageIndex: 1, rawIsolatedData: '{broken-json' },
      { messageIndex: 2, rawIsolatedData: 'broken-slot' },
    ]);
    expect(h.save).not.toHaveBeenCalled();
    expect(JSON.stringify(h.api.chat)).toBe(before);
  });

  it('保存失败显示原因，不刷新、不报成功', async () => {
    const before = JSON.stringify(h.api.chat);
    const { process } = await failLoad();
    vi.spyOn(useDialogStore(), 'choose').mockResolvedValueOnce('blank_start_all');
    const alert = vi.spyOn(useDialogStore(), 'alert').mockResolvedValue(undefined);
    h.save.mockRejectedValueOnce(new Error('磁盘已满'));
    await process.run();
    expect(alert).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('磁盘已满') }));
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(getNoticeHubSnapshot_ACU().notices.some(n => n.kind === 'success')).toBe(false);
    expect(JSON.stringify(h.api.chat)).toBe(before);
  });
});
