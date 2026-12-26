// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 仅隔离宿主保存与启动周边；合并、回放、指导表读取、服务/UI 刷新与恢复流程全部走生产实现。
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
vi.mock('../../../src/service/worldbook/injection-engine', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/service/worldbook/injection-engine')>(),
  resetScriptStateForNewChat_ACU: vi.fn(),
  getInjectionTargetLorebook_ACU: vi.fn().mockResolvedValue(null),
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
import { getChatSheetGuideDataForIsolationKey_ACU } from '../../../src/service/template/chat-scope';
import * as replayModule from '../../../src/service/table/storage-frame-v2-replay';
import { refreshMergedDataAndNotifyWithUI_ACU } from '../../../src/presentation/components/pipeline-ui-helpers';
import { __resetNoticeHubForTests_ACU, getNoticeHubSnapshot_ACU } from '../../../src/shared/notice-hub';

function frame(withRows = true) {
  const content = [['row_id', '名称']];
  if (withRows) content.push(['1', '铁剑']);
  const data = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_0: {
      name: '背包', uid: 'sheet_0', content, sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0,
    },
  };
  return { version: 2, checkpoint: { kind: 'full', createdAt: 50, reason: 'init', data }, logEntries: [] };
}

function guideScope() {
  const guideData = frame(false).checkpoint.data;
  return {
    version: 1,
    template: {
      '': {
        mode: 'chat_override',
        isolationKey: '',
        presetName: '测试模板',
        templateStr: JSON.stringify(guideData),
        guideData,
        updatedAt: 40,
        source: 'ui',
      },
    },
  };
}

function slot(storageFrame: unknown, recoveryBackup?: unknown) {
  return { '': { _acu_storage_version: 2, storageFrame, recoveryBackup } };
}
function ai(container?: unknown) {
  return { is_user: false, mes: 'AI', TavernDB_ACU_IsolatedData: container };
}
function aiWithGuide(container?: unknown) {
  return { ...ai(container), TavernDB_ACU_ScopedConfig: guideScope() };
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
  replayModule.clearLiveReplayCache_ACU();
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

describe.each(['初次载入', '切换聊天'] as const)('已有指导表的真实刷新：%s', source => {
  it.each([
    ['聊天指导表 + 容器损坏', () => [aiWithGuide('{broken-json')]],
    ['聊天指导表 + 数据槽损坏', () => [aiWithGuide({ '': 'broken-slot' })]],
    ['全局默认模板指导表 + 容器损坏', () => [ai('{broken-json')]],
    ['全局默认模板指导表 + 数据槽损坏', () => [ai({ '': 'broken-slot' })]],
  ] as const)('%s：仅提示一次并给出处理与备份入口，不自动修复，不新增整聊天回放', async (_, buildChat) => {
    h.api.chat = buildChat();
    const guide = getChatSheetGuideDataForIsolationKey_ACU('');
    expect(guide && Object.keys(guide).some(k => k.startsWith('sheet_'))).toBe(true);
    const replaySpy = vi.spyOn(replayModule, 'loadTableStateFromFramesV2_ACU');
    const before = JSON.stringify(h.api.chat);
    const choose = vi.spyOn(useDialogStore(), 'choose');
    const notices = await load(source);
    expect(JSON.stringify(h.api.chat)).toBe(before);
    expect(choose).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
    expect(replaySpy).not.toHaveBeenCalled();
    expect(currentJsonTableData_ACU).toBeTruthy();
    expect(notices).toHaveLength(1);
    expect(notices[0].kind).toBe('error');
    expect(notices[0].text).toMatch(/表格记录.*损坏.*无法读取/);
    expect(notices[0].text).not.toContain('终止');
    expect(notices[0].actions.map(a => a.label)).toEqual(['处理', '导出原始数据帧备份']);
  });

  it.each([
    ['容器损坏', '{broken-json'],
    ['数据槽损坏', { '': 'broken-slot' }],
  ] as const)('已有聊天指导表且%s：从提示选择全部从空白开始后，冷载入不再重复提示', async (_, container) => {
    h.api.chat = [aiWithGuide(container)];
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
    h.api.chat = cold;
    replayModule.clearLiveReplayCache_ACU();
    __resetNoticeHubForTests_ACU();
    expect(await replayModule.validateCurrentChatTableRecovery_ACU({ chat: cold })).toEqual({ success: true });
    expect(await load(source)).toEqual([]);
    expect(currentJsonTableData_ACU.sheet_0.content).toEqual([['row_id', '名称']]);
  });

  it('已有聊天指导表且数据槽损坏、另有可还原旧备份：从提示还原后能独立冷回放且不再提示', async () => {
    h.api.chat = [
      aiWithGuide({ '': 'broken-slot' }),
      ai(slot({ version: 2, logEntries: [] }, {
        version: 1, createdAt: 100, recoveryKind: 'manual_refill_cleanup', sourceMessageIndex: 1,
        storageFrame: frame(),
      })),
    ];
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
    const cold = JSON.parse(disk);
    h.api.chat = cold;
    replayModule.clearLiveReplayCache_ACU();
    __resetNoticeHubForTests_ACU();
    const replayed = await replayModule.loadTableStateFromFramesV2Detailed_ACU(cold, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    expect(replayed?.data.sheet_0.content).toEqual(frame().checkpoint.data.sheet_0.content);
    expect(await load(source)).toEqual([]);
    expect(currentJsonTableData_ACU.sheet_0.content).toEqual(frame().checkpoint.data.sheet_0.content);
  });

  it.each([
    ['新聊天', () => [aiWithGuide()]],
    ['正常空表', () => [aiWithGuide(slot(frame(false)))]],
    ['清空过的空壳帧表格', () => [aiWithGuide(slot({ version: 2, logEntries: [] }))]],
    ['清空过的空数据槽', () => [aiWithGuide({ '': {} })]],
    ['只剩旧备份', () => [aiWithGuide({
      '': {
        recoveryBackup: {
          version: 1, createdAt: 100, recoveryKind: 'manual_refill_cleanup', sourceMessageIndex: 0,
          storageFrame: frame(),
        },
      },
    })]],
    ['空壳帧加旧备份', () => [aiWithGuide(slot({ version: 2, logEntries: [] }, {
      version: 1, createdAt: 100, recoveryKind: 'manual_refill_cleanup', sourceMessageIndex: 0,
      storageFrame: frame(),
    }))]],
    ['兼容可读的旧版单对象日志', () => [aiWithGuide(slot(frame())), ai(slot({ version: 2, logEntries: {
      seq: 1, entryId: 'legacy-guide', createdAt: 60, source: 'manual_fill', targetMessageIndex: 1, aiFloor: 2,
      filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '盾牌'] }],
    } }))]],
  ] as const)('已有指导表但属于%s时不提示', async (kind, buildChat) => {
    h.api.chat = buildChat();
    expect(getChatSheetGuideDataForIsolationKey_ACU('')?.sheet_0).toBeDefined();
    const replaySpy = vi.spyOn(replayModule, 'loadTableStateFromFramesV2_ACU');
    expect(await load(source)).toEqual([]);
    if (kind === '新聊天' || kind === '清空过的空数据槽' || kind === '只剩旧备份') {
      expect(replaySpy).not.toHaveBeenCalled();
    } else {
      expect(replaySpy).toHaveBeenCalledTimes(1);
    }
    if (kind === '兼容可读的旧版单对象日志') {
      expect(currentJsonTableData_ACU.sheet_0.content).toContainEqual(['2', '盾牌']);
    } else {
      expect(currentJsonTableData_ACU.sheet_0.content).toEqual([['row_id', '名称']]);
    }
  });
});

it('已有指导表且容器损坏：其他入口直接刷新不抛错、不弹加载提示', async () => {
  h.api.chat = [aiWithGuide('{broken-json')];
  const result = await refreshMergedDataAndNotifyWithUI_ACU();
  expect(result.mergedData?.sheet_0?.content).toEqual([['row_id', '名称']]);
  expect(result.isUnreadableHistoryCurrent?.()).toBe(true);
  expect(failures()).toEqual([]);
});
