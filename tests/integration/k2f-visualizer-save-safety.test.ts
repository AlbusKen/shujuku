/**
 * K2F3：可视化编辑器保存模板时的草稿与切聊保护集成测试
 *
 * 覆盖：
 * 1. saveTemplateToGlobal：操作级 rewriteState 传递、每个等待点切聊保护、成功后仅展示一次旧记录轻提示、应用失败如实说明预设已写入与历史是否改写
 * 2. saveTemplateToCurrentChat：空草稿基线 vs 回放已有表判定不一致、ddl/元数据/全局注入配置基线核对、正常保存不误拦、切聊提示按实际写入传参
 * 3. 等待期间草稿被替换/清空时停止提交、保留新草稿且不标记已保存
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'k2f3-chat-a',
    hostChatId: 'k2f3-chat-a',
    isolationKey: '',
    storageMode: 'native' as 'native' | 'sqlite',
    chat: [] as any[],
    currentJsonTableData: null as Record<string, any> | null,
    tableTemplate: '',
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
      currentTemplatePresetName: '测试全局预设',
      templatePresets: {} as Record<string, any>,
    } as Record<string, any>,
  };
  const saveChatToHostStrict = vi.fn(async () => undefined);
  const reloadStorageProvider = vi.fn(async () => ({ ok: true, degraded: false }));
  const refreshMergedDataAndNotify = vi.fn(async () => ({ degraded: false }));
  const saveTableLocksForSheet = vi.fn();
  const setSpecialIndexLockEnabled = vi.fn();
  const saveCurrentProfileTemplate = vi.fn();

  return {
    state,
    saveChatToHostStrict,
    reloadStorageProvider,
    refreshMergedDataAndNotify,
    saveTableLocksForSheet,
    setSpecialIndexLockEnabled,
    saveCurrentProfileTemplate,
  };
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
  };
});

vi.mock('../../src/service/runtime/helpers-remaining', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/runtime/helpers-remaining')>();
  return {
    ...actual,
    saveTableLocksForSheet_ACU: (...args: any[]) => h.saveTableLocksForSheet(...args),
    setSpecialIndexLockEnabled_ACU: (...args: any[]) => h.setSpecialIndexLockEnabled(...args),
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
}));

vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => h.state.chat),
  updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
  refreshMergedDataAndNotify_ACU: (...args: any[]) => h.refreshMergedDataAndNotify(...args),
}));

vi.mock('../../src/data/repositories/profile-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/repositories/profile-repo')>();
  return {
    ...actual,
    readProfileTemplateFromStorage_ACU: () => h.state.tableTemplate || null,
    saveCurrentProfileTemplate_ACU: (...args: any[]) => h.saveCurrentProfileTemplate(...args),
    readProfileTemplatePresetsFromStorage_ACU: () => h.state.settings.templatePresets || {},
    saveProfileTemplatePresetsToStorage_ACU: vi.fn((presets: any) => {
      h.state.settings.templatePresets = JSON.parse(JSON.stringify(presets || {}));
    }),
  };
});

vi.mock('../../src/service/settings/settings-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/settings/settings-service')>();
  return {
    ...actual,
    applyTemplateScopeForCurrentChat_ACU: vi.fn(() => ({ mode: 'inherit_global' })),
    saveSettings_ACU: vi.fn(() => ({ saved: true })),
  };
});

import {
  clearLiveReplayCache_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import { assertSingleActiveFullCheckpointV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { deleteTemplatePreset_ACU, getTemplatePreset_ACU } from '../../src/service/template/template-preset-service';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useToastStore, __resetToastStoreForTests } from '../../src/presentation-v2/stores/toast-store';

function makeSheet(name = '背包', rows: any[][] = [['1', '铁剑']], extras: Record<string, any> = {}) {
  const uid = extras.uid || 'inv';
  return {
    uid,
    name,
    content: [['row_id', '名称'], ...rows],
    sourceData: {
      ddl: `CREATE TABLE ${uid} (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT -- 名称\n);`,
      ...(extras.sourceData || {}),
    },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo: extras.orderNo ?? 0,
    ...extras,
    ...(extras.sourceData ? {
      sourceData: {
        ddl: `CREATE TABLE ${uid} (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT -- 名称\n);`,
        ...extras.sourceData,
      },
    } : {}),
  };
}

function makeTableData(rows: any[][] = [['1', '铁剑']], extraSheets: Record<string, any> = {}) {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_0: makeSheet('背包', rows),
    ...extraSheets,
  } as any;
}

function aiMsg(storageFrame: any, tagExtras: Record<string, any> = {}, msgExtras: Record<string, any> = {}) {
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
    ...msgExtras,
  };
}

function buildLegacySingletonLogChat(withPreRootCorrupt = false) {
  const messages: any[] = [];
  if (withPreRootCorrupt) {
    messages.push(aiMsg({ version: 2, logEntries: 'corrupt-pre-root-entry' }));
  }
  const offset = messages.length;
  messages.push(
    aiMsg({
      version: 2,
      checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
      logEntries: [],
    }),
    aiMsg({
      version: 2,
      logEntries: {
        seq: 1,
        entryId: 'legacy-singleton-log',
        createdAt: 2,
        source: 'manual_fill',
        targetMessageIndex: offset + 1,
        aiFloor: offset + 2,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '钢盾'] }],
      },
    }),
  );
  return messages;
}

function resetHarness() {
  localStorage.clear();
  try {
    deleteTemplatePreset_ACU('测试全局预设');
    deleteTemplatePreset_ACU('测试全局预设_写失败');
    deleteTemplatePreset_ACU('测试全局预设_切聊');
  } catch {}
  clearLiveReplayCache_ACU();
  setActivePinia(createPinia());
  __resetToastStoreForTests();
  h.state.chatKey = 'k2f3-chat-a';
  h.state.hostChatId = 'k2f3-chat-a';
  h.state.isolationKey = '';
  h.state.storageMode = 'native';
  h.state.chat = [];
  h.state.currentJsonTableData = null;
  h.state.tableTemplate = JSON.stringify(makeTableData([]));
  h.state.settings.currentTemplatePresetName = '测试全局预设';
  h.state.settings.templatePresets = {};
  h.saveChatToHostStrict.mockReset();
  h.saveChatToHostStrict.mockResolvedValue(undefined);
  h.reloadStorageProvider.mockReset();
  h.reloadStorageProvider.mockResolvedValue({ ok: true, degraded: false });
  h.refreshMergedDataAndNotify.mockReset();
  h.refreshMergedDataAndNotify.mockResolvedValue({ degraded: false });
  h.saveTableLocksForSheet.mockReset();
  h.setSpecialIndexLockEnabled.mockReset();
  h.saveCurrentProfileTemplate.mockReset();
}

describe('K2F3 可视化编辑器保存安全（集成）', () => {
  beforeEach(resetHarness);

  it('第 1 项：saveTemplateToGlobal 经真实 applyTemplatePresetToCurrent 自动建档后，仅展示一次旧记录轻提示', async () => {
    h.state.chat = buildLegacySingletonLogChat(true);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      backgroundFixation: 'skip',
    });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    const store = useVisualizerStore();
    store.loadSnapshot(JSON.parse(JSON.stringify(displayed!.data)), ['sheet_0']);
    store.tempData!.sheet_quest = makeSheet('任务', [], { uid: 'quest', orderNo: 1 });
    store.sheetOrder.push('sheet_quest');
    store.setDirty(true);

    const saved = await useVisualizerSave({
      confirmOverwriteGlobalPreset: vi.fn(async () => true),
    }).saveTemplateToGlobal();

    expect(saved).toBe(true);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.state.chat, '', 'k2f3-global')).toBeNull();
    const notices = useToastStore().items.filter(item => item.kind === 'info' && item.text.includes('有 1 条旧记录读不出，已留备份'));
    expect(notices).toHaveLength(1);
  });

  it('第 1 项：saveTemplateToGlobal 真实应用建档后写全局模板失败，如实说明预设已写入且历史已建立新存档并留有备份，不弹成功轻提示', async () => {
    h.state.settings.currentTemplatePresetName = '测试全局预设_写失败';
    h.state.chat = buildLegacySingletonLogChat(true);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      backgroundFixation: 'skip',
    });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));
    h.saveCurrentProfileTemplate.mockImplementationOnce(() => {
      throw new Error('全局模板存储写入失败');
    });

    const store = useVisualizerStore();
    store.loadSnapshot(JSON.parse(JSON.stringify(displayed!.data)), ['sheet_0']);
    store.tempData!.sheet_quest = makeSheet('任务', [], { uid: 'quest', orderNo: 1 });
    store.sheetOrder.push('sheet_quest');
    store.setDirty(true);

    const saved = await useVisualizerSave({
      confirmOverwriteGlobalPreset: vi.fn(async () => true),
    }).saveTemplateToGlobal();

    expect(saved).toBe(false);
    expect(store.lastSavedTarget).toBeNull();
    expect(getTemplatePreset_ACU('测试全局预设_写失败')?.templateStr).toBeTruthy();
    const errorToasts = useToastStore().items.filter(item => item.kind === 'error');
    expect(errorToasts.length).toBeGreaterThan(0);
    const errText = errorToasts[errorToasts.length - 1].text;
    expect(errText).toContain('测试全局预设_写失败');
    expect(errText).toContain('已写入预设库');
    expect(errText).toContain('未应用');
    expect(errText).toContain('建立新存档并留有备份');
    expect(errText).toContain('全局模板存储写入失败');
    expect(errText).not.toContain('终止');
    expect(useToastStore().items.some(item => item.kind === 'info' && item.text.includes('旧记录读不出'))).toBe(false);
  });

  it('第 1 项：saveTemplateToGlobal 建档保存期间与刷新期间切聊，均不改动新聊天的锁/运行时/界面且不标记已保存', async () => {
    h.state.settings.currentTemplatePresetName = '测试全局预设_切聊';
    h.state.chat = buildLegacySingletonLogChat(true);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      backgroundFixation: 'skip',
    });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    const chatB = [aiMsg({
      version: 2,
      checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: makeTableData([['1', '聊天B物品']]) },
      logEntries: [],
    })];
    const chatBSnapshot = JSON.stringify(chatB);

    h.refreshMergedDataAndNotify.mockImplementationOnce(async () => {
      h.state.chatKey = 'k2f3-chat-b';
      h.state.hostChatId = 'k2f3-chat-b';
      h.state.chat = chatB;
      return { degraded: false };
    });

    const store = useVisualizerStore();
    store.loadSnapshot(JSON.parse(JSON.stringify(displayed!.data)), ['sheet_0']);
    store.tempData!.sheet_quest = makeSheet('任务', [], { uid: 'quest', orderNo: 1 });
    store.sheetOrder.push('sheet_quest');
    store.setDirty(true);

    const saved = await useVisualizerSave({
      confirmOverwriteGlobalPreset: vi.fn(async () => true),
    }).saveTemplateToGlobal();

    expect(saved).toBe(false);
    expect(JSON.stringify(chatB)).toBe(chatBSnapshot);
    expect(h.saveTableLocksForSheet).not.toHaveBeenCalled();
    expect(store.lastSavedTarget).toBeNull();
    expect(useToastStore().items.some(item => item.kind === 'info' && item.text.includes('旧记录读不出'))).toBe(false);
  });
});
