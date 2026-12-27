// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 宿主保存和启动周边隔离；使用生产回放、合并、服务/UI 刷新、通知及恢复流程。
const h = vi.hoisted(() => ({
  api: {
    chatId: 'chat-A', chat: [] as any[], eventTypes: { CHAT_CHANGED: 'CHAT_CHANGED' },
    eventSource: { on: vi.fn(), emit: vi.fn() },
  },
  reloaded: vi.fn(), save: vi.fn(),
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
vi.mock('../../../src/service/worldbook/injection-engine', () => ({
  resetScriptStateForNewChat_ACU: vi.fn(),
  ensureGlobalInjectionConfigDefaults_ACU: vi.fn(config => config ?? {}),
  ensureExportConfigDefaults_ACU: vi.fn(config => config ?? {}),
}));
vi.mock('../../../src/service/agent/agent-worldbook-config-meta', () => ({ loadAgentWorldbookRuntimeControl_ACU: vi.fn() }));
vi.mock('../../../src/service/chat/checkpoint-delete-guard', () => ({
  installCheckpointDeleteGuard_ACU: vi.fn(), captureCheckpointVaultForCurrentChat_ACU: vi.fn(),
}));
vi.mock('../../../src/service/table/manual-catch-up-provisional-bridge', () => ({
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU: async () => ({ ok: true }),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({ reconcileCurrentChatFillModeOnOpen_ACU: async () => ({}) }));
vi.mock('../../../src/shared/chat-runtime-reload-signal', () => ({ notifyChatRuntimeReloaded_ACU: h.reloaded }));

import { mainInitialize_ACU } from '../../../src/presentation/bootstrap/init';
import { useDialogStore } from '../../../src/presentation-v2/stores/dialog-store';
import { _set_currentChatFileIdentifier_ACU, _set_currentJsonTableData_ACU, currentJsonTableData_ACU } from '../../../src/service/runtime/state-manager';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU, validateCurrentChatTableRecovery_ACU } from '../../../src/service/table/storage-frame-v2-replay';
import { captureChatOperationScope_ACU } from '../../../src/service/runtime/chat-operation-scope';
import { createV2HistoryRewriteState_ACU } from '../../../src/service/table/table-v2-recovery-service';
import { runUnreadableRecoveryChoiceFlow_ACU } from '../../../src/presentation-v2/composables/useUnreadableRecoveryChoiceFlow';
import { refreshMergedDataAndNotifyWithUI_ACU } from '../../../src/presentation/components/pipeline-ui-helpers';
import { __resetNoticeHubForTests_ACU, getNoticeHubSnapshot_ACU } from '../../../src/shared/notice-hub';
import { subscribeTableDataUpdated_ACU } from '../../../src/shared/table-data-update-signal';

function frame(withRows = true) {
  const content = [['row_id', '名称']];
  if (withRows) content.push(['1', '铁剑']);
  const data = { mate: { type: 'chatSheets', version: 1 }, sheet_0: {
    name: '背包', uid: 'inventory', content, sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0,
  } };
  return { version: 2, checkpoint: { kind: 'full', createdAt: 50, reason: 'init', data }, logEntries: [] };
}

function slot(storageFrame: unknown, recoveryBackup?: unknown) {
  return { '': { _acu_storage_version: 2, storageFrame, recoveryBackup } };
}
function ai(container?: unknown) {
  return { is_user: false, mes: 'AI', TavernDB_ACU_IsolatedData: container };
}
function failures() {
  return getNoticeHubSnapshot_ACU().notices.filter(n => n.text.includes('表格数据加载失败'));
}
async function load(source: '初次载入' | '切换聊天') {
  mainInitialize_ACU();
  if (source === '切换聊天') {
    const changed = h.api.eventSource.on.mock.calls.find(([name]) => name === 'CHAT_CHANGED')![1];
    await changed('chat-A');
  }
  await vi.advanceTimersByTimeAsync(1200);
  expect(h.reloaded).toHaveBeenCalledWith('chat-A');
  return failures();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  clearLiveReplayCache_ACU();
  __resetNoticeHubForTests_ACU();
  setActivePinia(createPinia());
  h.api.chatId = 'chat-A';
  _set_currentChatFileIdentifier_ACU('chat-A');
  _set_currentJsonTableData_ACU(null);
  h.save.mockResolvedValue(undefined);
  document.body.innerHTML = '<button id="send_but"></button><textarea id="send_textarea"></textarea>';
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe.each(['初次载入', '切换聊天'] as const)('真实刷新：%s', source => {
  it.each([
    ['完整存档的 logEntries 损坏', slot({ ...frame(), logEntries: 'broken-log' })],
    ['没有存档只剩坏帧', slot({ version: 2, logEntries: 'broken-log' })],
    ['容器损坏', '{broken-json'],
    ['数据槽损坏', { '': 'broken-slot' }],
  ] as const)('%s：仅提示一次并给出处理与备份入口，不自动修复', async (_, container) => {
    h.api.chat = [ai(container)];
    const before = JSON.stringify(h.api.chat);
    const choose = vi.spyOn(useDialogStore(), 'choose');
    const notices = await load(source);
    expect(JSON.stringify(h.api.chat)).toBe(before);
    expect(choose).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
    expect(notices).toHaveLength(1);
    expect(notices[0].kind).toBe('error');
    expect(notices[0].text).toMatch(/表格记录.*损坏.*无法读取/);
    expect(notices[0].text).not.toContain('终止');
    expect(notices[0].actions.map(a => a.label)).toEqual(['处理', '导出原始数据帧备份']);
  });

  it('无表格历史的新聊天不提示', async () => {
    h.api.chat = [ai()];
    expect(await load(source)).toEqual([]);
    expect(currentJsonTableData_ACU).toBeTruthy();
  });

  it('正常空表保留表头，不提示', async () => {
    h.api.chat = [ai(slot(frame(false)))];
    expect(await load(source)).toEqual([]);
    expect(currentJsonTableData_ACU.sheet_0.content).toEqual([['row_id', '名称']]);
  });

  it('旧版单对象日志可兼容读出时不提示', async () => {
    h.api.chat = [ai(slot(frame())), ai(slot({ version: 2, logEntries: {
      seq: 1, entryId: 'legacy', createdAt: 60, source: 'manual_fill', targetMessageIndex: 1, aiFloor: 2,
      filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '盾牌'] }],
    } }))];
    expect(await load(source)).toEqual([]);
    expect(currentJsonTableData_ACU.sheet_0.content).toContainEqual(['2', '盾牌']);
  });

  it('刷新完成前宿主已切到其他聊天，不把处理入口挂到新聊天', async () => {
    h.api.chat = [ai(slot({ ...frame(), logEntries: 'broken-log' }))];
    const unsubscribe = subscribeTableDataUpdated_ACU(({ reason }) => {
      if (reason === 'refresh_merged_data_ui') {
        h.api.chatId = 'chat-B';
        h.api.chat = [ai()];
      }
    });
    try {
      expect(await load(source)).toEqual([]);
      expect(h.api.chatId).toBe('chat-B');
      expect(h.save).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('从空白开始后，冷载入不因保留损坏备份而重复提示', async () => {
    h.api.chat = [ai(slot({ ...frame(), logEntries: 'broken-log' }))];
    vi.spyOn(useDialogStore(), 'choose').mockResolvedValueOnce('blank_start_all');
    const result = await runUnreadableRecoveryChoiceFlow_ACU({
      scopeBefore: captureChatOperationScope_ACU(), actionText: '处理表格加载失败',
      rewriteState: createV2HistoryRewriteState_ACU(),
    });
    expect(result.status).toBe('committed');
    h.api.chat = JSON.parse(JSON.stringify(h.api.chat));
    clearLiveReplayCache_ACU();
    expect(h.api.chat[0].TavernDB_ACU_IsolatedData[''].recoveryBackup.storageFrame.logEntries).toBe('broken-log');
    expect(await validateCurrentChatTableRecovery_ACU({ chat: h.api.chat })).toEqual({ success: true });
    expect(await load(source)).toEqual([]);
  });

  it('坏日志从提示选择空白开始：冷读为空且备份仍在，不写模板存档', async () => {
    h.api.chat = [ai(slot({ ...frame(), logEntries: 'broken-log' }))];
    const [notice] = await load(source);
    const process = notice?.actions.find(a => a.label === '处理');
    expect(process).toBeDefined();
    const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValueOnce('blank_start_all');
    let disk = '';
    h.save.mockImplementationOnce(async () => { disk = JSON.stringify(h.api.chat); });
    await process!.run();
    expect(choose).toHaveBeenCalledTimes(1);
    expect(h.save).toHaveBeenCalledTimes(1);
    const cold = JSON.parse(disk);
    const saved = cold[0].TavernDB_ACU_IsolatedData[''];
    expect(saved.storageFrame).toBeUndefined();
    expect(saved.recoveryBackup.storageFrame).toEqual({ ...frame(), logEntries: 'broken-log' });
    clearLiveReplayCache_ACU();
    expect(await validateCurrentChatTableRecovery_ACU({ chat: cold })).toEqual({ success: true });
    expect(await loadTableStateFromFramesV2Detailed_ACU(cold, '', { updateRuntimeState: false, backgroundFixation: 'skip' })).toBeNull();
    expect(h.reloaded).toHaveBeenCalledTimes(2);
  });

  it('从提示处理并还原备份后，保存的表格能独立冷回放', async () => {
    // 坏日志会阻止覆盖还原；这里用数据槽损坏、另有一层可还原备份的聊天。
    h.api.chat = [ai({ '': 'broken-slot' }), ai(slot({ version: 2, logEntries: [] }, {
      version: 1, createdAt: 100, recoveryKind: 'manual_refill_cleanup', sourceMessageIndex: 1,
      storageFrame: frame(),
    }))];
    const [notice] = await load(source);
    const process = notice?.actions.find(a => a.label === '处理');
    expect(process).toBeDefined();
    const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValueOnce('restore_backup');
    const alert = vi.spyOn(useDialogStore(), 'alert').mockResolvedValue(undefined);
    let disk = '';
    h.save.mockImplementationOnce(async () => { disk = JSON.stringify(h.api.chat); });
    await process!.run();
    expect(choose.mock.calls[0][0].actions).toContainEqual(expect.objectContaining({ value: 'restore_backup' }));
    expect(alert).not.toHaveBeenCalled();
    expect(h.save).toHaveBeenCalledTimes(1);
    clearLiveReplayCache_ACU();
    const cold = await loadTableStateFromFramesV2Detailed_ACU(JSON.parse(disk), '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    expect(cold?.data.sheet_0.content).toEqual(frame().checkpoint.data.sheet_0.content);
    expect(currentJsonTableData_ACU.sheet_0.content).toEqual(cold?.data.sheet_0.content);
  });
});

it('其他入口直接刷新仍返回模板垫底，不抛错、不弹加载提示', async () => {
  h.api.chat = [ai(slot({ ...frame(), logEntries: 'broken-log' }))];
  const result = await refreshMergedDataAndNotifyWithUI_ACU();
  expect(result.fromTemplateFallback).toBe(true);
  expect(failures()).toEqual([]);
});
