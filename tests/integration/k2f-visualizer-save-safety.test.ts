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
import {
  consumeLastMergeQuarantinedSheetKeys_ACU,
  consumeLastMergeWarnings_ACU,
  mergeAllIndependentTablesDetailed_ACU,
} from '../../src/service/runtime/helpers-data-merge';
import {
  getSortedSheetKeys_ACU,
  setChatSheetGuideDataForIsolationKey_ACU,
} from '../../src/service/template/chat-scope';
import { assertSingleActiveFullCheckpointV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { deleteTemplatePreset_ACU, getTemplatePreset_ACU } from '../../src/service/template/template-preset-service';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useDialogStore } from '../../src/presentation-v2/stores/dialog-store';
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

  it('第 2 项：compareVisualizerDraftBaselineWithReplay 拦截 ddl / 表元数据 / 全局注入配置不一致并保留草稿', async () => {
    const runMismatchCase = async (label: string, mutateBase: (base: any) => void, expectedToken: string) => {
      resetHarness();
      h.state.chat = buildLegacySingletonLogChat(false);
      const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        backgroundFixation: 'skip',
      });
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

      const staleBase = JSON.parse(JSON.stringify(displayed!.data));
      mutateBase(staleBase);

      const store = useVisualizerStore();
      store.loadSnapshot(staleBase, Object.keys(staleBase).filter(k => k.startsWith('sheet_')));
      store.tempData!.sheet_draft = makeSheet(`草稿_${label}`, [], { uid: `draft_${label}`, orderNo: 9 });
      store.sheetOrder.push('sheet_draft');
      store.setDirty(true);

      const saved = await useVisualizerSave().saveTemplateToCurrentChat();
      expect(saved, label).toBe(false);
      // 草稿必须完整保留
      expect(store.tempData?.sheet_draft?.name, label).toBe(`草稿_${label}`);
      expect(store.dirty, label).toBe(true);
      expect(store.lastSavedTarget, label).toBeNull();
      // 新表绝不能写入聊天
      const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(afterReplay?.data.sheet_draft, label).toBeUndefined();
      const errToast = useToastStore().items.find(item => item.kind === 'error' && item.text.includes('基线不一致'));
      expect(errToast?.text || '', label).toContain(expectedToken);
    };

    // 1) ddl 不一致
    await runMismatchCase('ddl', (base) => {
      base.sheet_0.sourceData.ddl = 'CREATE TABLE inv (\n  row_id INTEGER PRIMARY KEY,\n  alt_name TEXT -- 名称\n);';
    }, '背包');

    // 2) sourceData.note 不一致
    await runMismatchCase('sourceData.note', (base) => {
      base.sheet_0.sourceData.note = '编辑器打开时的旧说明';
    }, '背包');

    // 3) updateConfig 不一致
    await runMismatchCase('updateConfig', (base) => {
      base.sheet_0.updateConfig.updateFrequency = 9;
    }, '背包');

    // 4) exportConfig 不一致
    await runMismatchCase('exportConfig', (base) => {
      base.sheet_0.exportConfig = { enabled: true, entryName: '自定义背包条目' };
    }, '背包');

    // 5) mate.globalInjectionConfig 不一致
    await runMismatchCase('globalInjectionConfig', (base) => {
      base.mate.globalInjectionConfig = {
        readableEntryPlacement: { position: 'before_character_definition', depth: 8, order: 99981 },
        wrapperPlacement: { position: 'before_character_definition', depth: 2, order: 99980 },
      };
    }, '全局注入配置');
  });

  it('第 2 项：正常保存不误拦（稀疏 orderNo、uid 差异、默认 exportConfig/globalInjectionConfig、uiSentinel、CRLF ddl 等规范化差异）', async () => {
    // 构造含稀疏 orderNo（0 和 5）、旧 uid、省略 exportConfig / globalInjectionConfig 的两张表
    const sheetA = makeSheet('背包', [['1', '铁剑']], { uid: 'inv_raw', orderNo: 0 });
    const sheetB = makeSheet('装备', [['1', '皮甲']], { uid: 'equip_raw', orderNo: 5 });
    sheetA.exportConfig = {};
    sheetB.exportConfig = {};
    h.state.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'chatSheets', version: 1 }, sheet_0: sheetA, sheet_2: sheetB },
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 'legacy-singleton-norm',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '钢盾'] }],
        },
      }),
    ];
    // 补齐与夹具一致的聊天指导表（否则会回退读取 beforeEach 里的单表全局模板）
    setChatSheetGuideDataForIsolationKey_ACU('', {
      mate: { type: 'chatSheets', version: 1 },
      sheet_0: { ...sheetA, content: [sheetA.content[0]] },
      sheet_2: { ...sheetB, content: [sheetB.content[0]] },
    }, { reason: 'test_norm_guide', syncTemplateScope: true });
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      backgroundFixation: 'skip',
    });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    // 模拟真实加载链的规范化差异：
    // - mergeSheetGuideStructureIntoData 覆盖 uid 为 sheetKey
    // - loadSnapshot 稠密重编 orderNo 为 0, 1
    // - ensureExportConfigDefaults / ensureGlobalInjectionConfigDefaults 填默认字段
    // - updateConfig 带 uiSentinel: -1、sourceData 带空字符串提示词、ddl 用 CRLF
    const loadedForVisualizer = JSON.parse(JSON.stringify(displayed!.data));
    loadedForVisualizer.sheet_0.uid = 'sheet_0';
    loadedForVisualizer.sheet_2.uid = 'sheet_2';
    loadedForVisualizer.sheet_0.sourceData.ddl = loadedForVisualizer.sheet_0.sourceData.ddl.replace(/\n/g, '\r\n');
    loadedForVisualizer.sheet_0.sourceData.initNode = '';
    loadedForVisualizer.sheet_0.updateConfig.uiSentinel = -1;
    loadedForVisualizer.sheet_0.exportConfig = {
      enabled: false,
      injectIntoWorldbook: true,
      splitByRow: false,
      entryName: '背包',
      entryType: 'constant',
      keywords: '',
      preventRecursion: true,
      injectionTemplate: '',
      extraIndexEnabled: false,
      extraIndexEntryName: '背包-索引',
      extraIndexColumns: [],
      extraIndexColumnModes: {},
      extraIndexInjectionTemplate: '',
      sqlInjectionTemplate: '',
      entryPlacement: { position: 'at_depth_as_system', depth: 2, order: 10000 },
      extraIndexPlacement: { position: 'at_depth_as_system', depth: 2, order: 10010 },
      fixedEntryPlacement: { position: 'at_depth_as_system', depth: 2, order: 99990 },
      fixedIndexPlacement: { position: 'at_depth_as_system', depth: 2, order: 99991 },
    };
    loadedForVisualizer.mate.globalInjectionConfig = {
      readableEntryPlacement: { position: 'before_character_definition', depth: 2, order: 99981 },
      wrapperPlacement: { position: 'before_character_definition', depth: 2, order: 99980 },
    };

    const store = useVisualizerStore();
    store.loadSnapshot(loadedForVisualizer, ['sheet_0', 'sheet_2']);
    store.tempData!.sheet_quest = makeSheet('任务', [], { uid: 'quest', orderNo: 2 });
    store.sheetOrder.push('sheet_quest');
    store.setDirty(true);

    const saved = await useVisualizerSave().saveTemplateToCurrentChat();

    expect(saved).toBe(true);
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data.sheet_quest?.name).toBe('任务');
  });

  it('第 2 项：草稿基线顺序与回放顺序发生反转时拦截并保留草稿', async () => {
    const sheetA = makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 });
    const sheetB = makeSheet('装备', [['1', '皮甲']], { uid: 'equip', orderNo: 1 });
    h.state.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'chatSheets', version: 1 }, sheet_0: sheetA, sheet_1: sheetB },
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 'legacy-singleton-order',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '钢盾'] }],
        },
      }),
    ];
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      backgroundFixation: 'skip',
    });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    const store = useVisualizerStore();
    // 编辑器基线按反序 ['sheet_1', 'sheet_0'] 载入（sheet_1.orderNo=0, sheet_0.orderNo=1）
    store.loadSnapshot(JSON.parse(JSON.stringify(displayed!.data)), ['sheet_1', 'sheet_0']);
    store.tempData!.sheet_draft = makeSheet('顺序冲突草稿', [], { uid: 'draft_ord', orderNo: 2 });
    store.sheetOrder.push('sheet_draft');
    store.setDirty(true);

    const saved = await useVisualizerSave().saveTemplateToCurrentChat();

    expect(saved).toBe(false);
    expect(store.tempData?.sheet_draft?.name).toBe('顺序冲突草稿');
    expect(useToastStore().items.some(item => item.kind === 'error' && item.text.includes('基线不一致'))).toBe(true);
  });

  it('第 2 项：用户在编辑器里正常调整表格顺序（moveSheet）后保存，经建档基线核对仍能通过', async () => {
    const sheetA = makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 });
    const sheetB = makeSheet('装备', [['1', '皮甲']], { uid: 'equip', orderNo: 1 });
    h.state.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'chatSheets', version: 1 }, sheet_0: sheetA, sheet_1: sheetB },
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 'legacy-singleton-reorder-ok',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '钢盾'] }],
        },
      }),
    ];
    // 补齐与夹具一致的聊天指导表并经真实 mergeAllIndependentTablesDetailed_ACU 载入
    setChatSheetGuideDataForIsolationKey_ACU('', {
      mate: { type: 'chatSheets', version: 1 },
      sheet_0: { ...sheetA, content: [sheetA.content[0]] },
      sheet_1: { ...sheetB, content: [sheetB.content[0]] },
    }, { reason: 'test_reorder_guide', syncTemplateScope: true });
    const merged = await mergeAllIndependentTablesDetailed_ACU();
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(merged.data));

    const store = useVisualizerStore();
    store.loadSnapshot(JSON.parse(JSON.stringify(merged.data)), ['sheet_0', 'sheet_1']);
    // 用户正常把 sheet_1 上移到 sheet_0 前面：tempData 的 orderNo 反转，但 templateBaseData 仍与回放一致
    store.moveSheet('sheet_1', 'up');

    const saved = await useVisualizerSave().saveTemplateToCurrentChat();

    expect(saved).toBe(true);
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data.sheet_1?.orderNo).toBe(0);
    expect(replayed?.data.sheet_0?.orderNo).toBe(1);
  });

  it('第 3 项：建档等待期间草稿被重载替换时停止提交、保留新草稿且不标记已保存，并如实说明历史已改写', async () => {
    h.state.chat = buildLegacySingletonLogChat(false);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      backgroundFixation: 'skip',
    });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    const store = useVisualizerStore();
    store.loadSnapshot(JSON.parse(JSON.stringify(displayed!.data)), ['sheet_0']);
    store.tempData!.sheet_stale = makeSheet('旧待提交表', [], { uid: 'stale', orderNo: 1 });
    store.sheetOrder.push('sheet_stale');
    store.setDirty(true);

    // 模拟建档落盘等待期间，外部刷新/重载按钮调用 loadSnapshot 替换编辑器草稿
    h.saveChatToHostStrict.mockImplementationOnce(async () => {
      const reloaded = JSON.parse(JSON.stringify(displayed!.data));
      reloaded.sheet_0.sourceData.note = '等待期间新载入的说明';
      store.loadSnapshot(reloaded, ['sheet_0']);
    });

    const saved = await useVisualizerSave().saveTemplateToCurrentChat();

    expect(saved).toBe(false);
    expect(store.lastSavedTarget).toBeNull();
    // 新草稿完整保留，未被旧变更集覆盖
    expect(store.tempData?.sheet_0?.sourceData?.note).toBe('等待期间新载入的说明');
    expect(store.tempData?.sheet_stale).toBeUndefined();
    // 旧草稿中的 sheet_stale 绝未写入聊天
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(afterReplay?.data.sheet_stale).toBeUndefined();
    const warnToast = useToastStore().items.find(item => item.kind === 'warning');
    expect(warnToast?.text || '').toContain('草稿');
    expect(warnToast?.text || '').toContain('建立新存档并留有备份');
    expect(warnToast?.text || '').not.toContain('终止');
  });
});

describe('独立复核阻断 2：经真实 mergeAllIndependentTablesDetailed_ACU + loadSnapshot 载入后的基线核对', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearLiveReplayCache_ACU();
    __resetToastStoreForTests();
    setActivePinia(createPinia());
    h.state.chatKey = 'k2f3-chat-a';
    h.state.hostChatId = 'k2f3-chat-a';
    h.state.isolationKey = '';
    h.state.storageMode = 'native';
    h.state.chat = [];
    h.state.currentJsonTableData = null;
  });

  async function loadVisualizerFromRealMerge() {
    const merged = await mergeAllIndependentTablesDetailed_ACU();
    expect(merged.scopeChanged).toBe(false);
    expect(merged.data).toBeTruthy();
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(merged.data));
    const orderedKeys = getSortedSheetKeys_ACU(merged.data!);
    const store = useVisualizerStore();
    store.loadSnapshot(JSON.parse(JSON.stringify(merged.data)), orderedKeys);
    return { store, mergedData: merged.data! };
  }

  function buildLegacyChatWithGuideOverlay() {
    // 旧存档：无 ddl、缺 updateConfig 数值项（留空对象）、旧 note、空 exportConfig、旧顺序 sheet_0=0, sheet_1=1
    const oldSheet0: Record<string, any> = {
      uid: 'sheet_0',
      name: '背包',
      content: [['row_id', '名称'], ['1', '铁剑']],
      sourceData: { note: '旧背包说明' },
      updateConfig: {},
      exportConfig: {},
      orderNo: 0,
    };
    const oldSheet1: Record<string, any> = {
      uid: 'sheet_1',
      name: '装备',
      content: [['row_id', '名称'], ['1', '皮甲']],
      sourceData: { note: '旧装备说明' },
      updateConfig: {},
      exportConfig: {},
      orderNo: 1,
    };
    h.state.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: {
            mate: { type: 'chatSheets', version: 1 },
            sheet_0: oldSheet0,
            sheet_1: oldSheet1,
          },
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 'legacy-singleton-guide-overlay',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '钢盾'] }],
        },
      }),
    ];

    // 聊天指导表：补齐 ddl、设置 updateConfig 数值项为 -1、更新 note 与 exportConfig、调换顺序（sheet_1 在前）
    const guideData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_1: {
        uid: 'sheet_1',
        name: '装备',
        content: [['row_id', '名称']],
        sourceData: {
          note: '指导表最新装备说明',
          ddl: 'CREATE TABLE sheet_1 (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT\n);',
        },
        updateConfig: {
          uiSentinel: -1,
          contextDepth: -1,
          updateFrequency: -1,
          batchSize: -1,
          skipFloors: -1,
          sendLatestRows: -1,
          groupId: -1,
        },
        exportConfig: { enabled: true, entryName: '装备-自定义世界书' },
        orderNo: 0,
      },
      sheet_0: {
        uid: 'sheet_0',
        name: '背包',
        content: [['row_id', '名称']],
        sourceData: {
          note: '指导表最新背包说明',
          ddl: 'CREATE TABLE sheet_0 (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT\n);',
        },
        updateConfig: {
          uiSentinel: -1,
          contextDepth: -1,
          updateFrequency: -1,
          batchSize: -1,
          skipFloors: -1,
          sendLatestRows: -1,
          groupId: -1,
        },
        exportConfig: { enabled: true, entryName: '背包-自定义世界书' },
        orderNo: 1,
      },
    };
    setChatSheetGuideDataForIsolationKey_ACU('', guideData, { reason: 'test_guide_overlay', syncTemplateScope: true });
  }

  it('原生模式：旧存档无 ddl / 缺 updateConfig，指导表有 ddl / -1 / 新 note / 新 exportConfig / 新顺序，建档后正常保存通过且不污染合并诊断状态', async () => {
    h.state.storageMode = 'native';
    buildLegacyChatWithGuideOverlay();

    const { store } = await loadVisualizerFromRealMerge();
    // 消费载入阶段产生的诊断，验证核对阶段不会改写 lastMergeQuarantinedSheetKeys / lastMergeWarnings
    consumeLastMergeQuarantinedSheetKeys_ACU();
    consumeLastMergeWarnings_ACU();

    expect(store.templateBaseData?.sheet_0?.sourceData?.ddl).toContain('CREATE TABLE sheet_0');
    expect(store.templateBaseData?.sheet_0?.sourceData?.note).toBe('指导表最新背包说明');
    expect(store.sheetOrder).toEqual(['sheet_1', 'sheet_0']);

    store.tempData!.sheet_quest = makeSheet('任务', [], { uid: 'sheet_quest', orderNo: 2 });
    store.sheetOrder.push('sheet_quest');
    store.setDirty(true);

    const saved = await useVisualizerSave().saveTemplateToCurrentChat();

    expect(saved).toBe(true);
    expect(consumeLastMergeQuarantinedSheetKeys_ACU()).toEqual([]);
    expect(consumeLastMergeWarnings_ACU()).toEqual([]);
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data.sheet_quest?.name).toBe('任务');
    expect(replayed?.data.sheet_0?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '钢盾']]);
  });

  it('SQLite 模式：经真实 mergeAllIndependentTablesDetailed_ACU 载入叠加指导表后，建档并正常保存通过', async () => {
    h.state.storageMode = 'sqlite';
    buildLegacyChatWithGuideOverlay();

    const { store } = await loadVisualizerFromRealMerge();
    store.tempData!.sheet_quest = makeSheet('任务', [], { uid: 'sheet_quest', orderNo: 2 });
    store.sheetOrder.push('sheet_quest');
    store.setDirty(true);

    const saved = await useVisualizerSave().saveTemplateToCurrentChat();

    expect(saved).toBe(true);
    expect(h.reloadStorageProvider).toHaveBeenCalled();
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data.sheet_quest?.name).toBe('任务');
  });

  it('只存在于指导表的表：路径 A（走建档评估）在 missing_in_replay 阶段即零写入拦截；路径 B（走冗余完整存档点恢复计划）进入基线核对时经同一投影口径放行不误拦', async () => {
    // ── 路径 A：无旧恢复计划 -> 走建档评估（prepareCurrentTableArchive_ACU）──
    {
      h.state.storageMode = 'native';
      h.state.chat = buildLegacySingletonLogChat(false);
      setChatSheetGuideDataForIsolationKey_ACU('', {
        mate: { type: 'chatSheets', version: 1 },
        sheet_0: {
          uid: 'sheet_0',
          name: '背包',
          content: [['row_id', '名称']],
          sourceData: { note: '指导表背包', ddl: 'CREATE TABLE sheet_0 (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT\n);' },
          updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
          exportConfig: {},
          orderNo: 0,
        },
        sheet_guide_only: {
          uid: 'sheet_guide_only',
          name: '仅指导表新表',
          content: [['row_id', '标题']],
          sourceData: { note: '只在指导表里', ddl: 'CREATE TABLE sheet_guide_only (\n  row_id INTEGER PRIMARY KEY,\n  title TEXT\n);' },
          updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
          exportConfig: {},
          orderNo: 1,
        },
      }, { reason: 'test_guide_only_path_a', syncTemplateScope: true });

      const { store } = await loadVisualizerFromRealMerge();
      expect(store.templateBaseData?.sheet_guide_only?.name).toBe('仅指导表新表');

      store.tempData!.sheet_draft = makeSheet('待保存新表', [], { uid: 'sheet_draft', orderNo: 2 });
      store.sheetOrder.push('sheet_draft');
      store.setDirty(true);

      const dialogStore = useDialogStore();
      const chooseSpy = vi.spyOn(dialogStore, 'choose').mockResolvedValue(null);

      const saved = await useVisualizerSave().saveTemplateToCurrentChat();

      expect(saved).toBe(false);
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      expect(chooseSpy.mock.calls[0]?.[0]?.title).toBe('聊天记录与当前界面表格不一致');
      expect(chooseSpy.mock.calls[0]?.[0]?.message).toContain('仅指导表新表');
      // 用户点取消后零写入，未写入新存档，草稿保留
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(store.tempData?.sheet_draft?.name).toBe('待保存新表');
    }

    // ── 路径 B：既有免确认 V2 恢复计划（recoverable_compat_tolerant_replay）-> 提交恢复后直接进入基线核对 ──
    vi.clearAllMocks();
    clearLiveReplayCache_ACU();
    __resetToastStoreForTests();
    setActivePinia(createPinia());
    {
      h.state.storageMode = 'native';
      const baseData = makeTableData([['1', '铁剑']]);
      h.state.chat = [
        aiMsg({
          version: 2,
          checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: baseData },
          logEntries: [{
            seq: 1,
            entryId: 'dup-rowid-compat-fixation',
            createdAt: 2,
            source: 'manual_fill',
            targetMessageIndex: 0,
            aiFloor: 1,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            groupKeys: [],
            operations: [{
              kind: 'sheet_replace',
              sheetKey: 'sheet_0',
              sheet: {
                ...makeSheet('背包', [['1', '铁剑'], ['1', '钢盾']]),
              },
            }],
          }],
        }),
        { is_user: false, mes: 'AI reply 2' },
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', {
        mate: { type: 'chatSheets', version: 1 },
        sheet_0: {
          uid: 'sheet_0',
          name: '背包',
          content: [['row_id', '名称']],
          sourceData: { note: '指导表背包', ddl: 'CREATE TABLE sheet_0 (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT\n);' },
          updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
          exportConfig: {},
          orderNo: 0,
        },
        sheet_guide_only: {
          uid: 'sheet_guide_only',
          name: '仅指导表新表',
          content: [['row_id', '标题']],
          sourceData: { note: '只在指导表里', ddl: 'CREATE TABLE sheet_guide_only (\n  row_id INTEGER PRIMARY KEY,\n  title TEXT\n);' },
          updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
          exportConfig: {},
          orderNo: 1,
        },
      }, { reason: 'test_guide_only_path_b', syncTemplateScope: true });

      const { store } = await loadVisualizerFromRealMerge();
      expect(store.templateBaseData?.sheet_guide_only?.name).toBe('仅指导表新表');

      store.tempData!.sheet_quest = makeSheet('任务', [], { uid: 'sheet_quest', orderNo: 2 });
      store.sheetOrder.push('sheet_quest');
      store.setDirty(true);

      const saved = await useVisualizerSave().saveTemplateToCurrentChat();

      expect(saved).toBe(true);
      // 确认确实经历了免确认恢复写入（过渡根）并继续完成了模板提交
      expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].compatTransitionCheckpoint).toBeTruthy();
      const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(replayed?.data.sheet_quest?.name).toBe('任务');
    }
  });

  it('旧数据修复（auto_merged 越界尾列 + null row_id）与按表名映射历史键到指导表键：经恢复后进入基线核对不误拦', async () => {
    h.state.storageMode = 'native';
    // 1) 纯投影函数直测：auto_merged 越界尾列 + null row_id + 按表名映射 + 叠加指导表元数据，且零副作用
    {
      const { projectV2ReplayDataForDisplay_ACU } = await import('../../src/service/runtime/v2-display-projection');
      const { materializeDataFromSheetGuide_ACU } = await import('../../src/service/template/chat-scope');
      const rawReplay = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_hist_bag: {
          uid: 'sheet_hist_bag',
          name: '背包',
          content: [['row_id', '名称'], [null, '铁剑', 'auto_merged']],
          sourceData: { note: '历史旧表' },
          updateConfig: {},
          exportConfig: {},
          orderNo: 0,
        },
      };
      const guide = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_guide_bag: {
          uid: 'sheet_guide_bag',
          name: '背包',
          content: [['row_id', '名称']],
          sourceData: { note: '指导表背包', ddl: 'CREATE TABLE sheet_guide_bag (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT\n);' },
          updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
          exportConfig: {},
          orderNo: 0,
        },
      };
      const projected = projectV2ReplayDataForDisplay_ACU(rawReplay, {
        sheetGuideData: guide,
        materializeGuide: materializeDataFromSheetGuide_ACU,
        getSortedKeys: getSortedSheetKeys_ACU,
        logWarnings: false,
      });
      // 入参未被原地篡改
      expect(rawReplay.sheet_hist_bag.content[1]).toEqual([null, '铁剑', 'auto_merged']);
      // 投影结果已完成尾列修复、row_id 恢复、表名键映射与 ddl 继承
      expect(projected.data?.sheet_guide_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑']]);
      expect(projected.data?.sheet_guide_bag?.sourceData?.ddl).toContain('CREATE TABLE sheet_guide_bag');
    }

    // 2) 按表名将历史表键 sheet_hist_bag 映射到指导表键 sheet_guide_bag：经免确认恢复后进入基线核对不误拦
    vi.clearAllMocks();
    clearLiveReplayCache_ACU();
    __resetToastStoreForTests();
    setActivePinia(createPinia());
    {
      const histSheet = makeSheet('背包', [['1', '铁剑']], { uid: 'sheet_hist_bag' });
      h.state.chat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: { mate: { type: 'chatSheets', version: 1 }, sheet_hist_bag: histSheet },
          },
          logEntries: [{
            seq: 1,
            entryId: 'dup-rowid-name-map',
            createdAt: 2,
            source: 'manual_fill',
            targetMessageIndex: 0,
            aiFloor: 1,
            filledSheetKeys: ['sheet_hist_bag'],
            changedSheetKeys: ['sheet_hist_bag'],
            groupKeys: [],
            operations: [{
              kind: 'sheet_replace',
              sheetKey: 'sheet_hist_bag',
              sheet: makeSheet('背包', [['1', '铁剑'], ['1', '钢盾']], { uid: 'sheet_hist_bag' }),
            }],
          }],
        }),
        { is_user: false, mes: 'AI reply 2' },
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', {
        mate: { type: 'chatSheets', version: 1 },
        sheet_guide_bag: {
          uid: 'sheet_guide_bag',
          name: '背包',
          content: [['row_id', '名称']],
          sourceData: { note: '指导表背包', ddl: 'CREATE TABLE sheet_guide_bag (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT\n);' },
          updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
          exportConfig: {},
          orderNo: 0,
        },
      }, { reason: 'test_name_mapped_key', syncTemplateScope: true });

      const { store } = await loadVisualizerFromRealMerge();
      expect(store.templateBaseData?.sheet_guide_bag?.content?.[1]).toEqual(['1', '铁剑']);

      store.tempData!.sheet_quest = makeSheet('任务', [], { uid: 'sheet_quest', orderNo: 1 });
      store.sheetOrder.push('sheet_quest');
      store.setDirty(true);

      const saved = await useVisualizerSave().saveTemplateToCurrentChat();

      expect(saved).toBe(true);
      expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].compatTransitionCheckpoint).toBeTruthy();
      const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(replayed?.data.sheet_quest?.name).toBe('任务');
    }
  });

  it('真实不一致仍须拦截且保留草稿：草稿打开后指导表被改过、行内容不同、或历史真实表多出/缺失', async () => {
    // 1) 草稿打开后指导表被改过（note 变化）-> 建档后基线核对拦截并保留草稿
    {
      h.state.storageMode = 'native';
      buildLegacyChatWithGuideOverlay();
      const { store } = await loadVisualizerFromRealMerge();
      store.tempData!.sheet_draft = makeSheet('保留草稿1', [], { uid: 'sheet_draft', orderNo: 2 });
      store.sheetOrder.push('sheet_draft');
      store.setDirty(true);

      // 模拟编辑器打开后，指导表被外部修改了 note
      setChatSheetGuideDataForIsolationKey_ACU('', {
        mate: { type: 'chatSheets', version: 1 },
        sheet_1: {
          uid: 'sheet_1',
          name: '装备',
          content: [['row_id', '名称']],
          sourceData: {
            note: '指导表最新装备说明',
            ddl: 'CREATE TABLE sheet_1 (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT\n);',
          },
          updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
          exportConfig: { enabled: true, entryName: '装备-自定义世界书' },
          orderNo: 0,
        },
        sheet_0: {
          uid: 'sheet_0',
          name: '背包',
          content: [['row_id', '名称']],
          sourceData: {
            note: '打开编辑器后外部刚改过的说明',
            ddl: 'CREATE TABLE sheet_0 (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT\n);',
          },
          updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
          exportConfig: { enabled: true, entryName: '背包-自定义世界书' },
          orderNo: 1,
        },
      }, { reason: 'external_guide_edit_after_open', syncTemplateScope: true });

      const saved = await useVisualizerSave().saveTemplateToCurrentChat();

      expect(saved).toBe(false);
      expect(store.tempData?.sheet_draft?.name).toBe('保留草稿1');
      const errMsg = useToastStore().items.find(item => item.kind === 'error')?.text || '';
      expect(errMsg).toContain('基线不一致');
      expect(errMsg).toContain('背包');
    }

    // 2) 草稿打开后行内容变化 -> 拦截并保留草稿
    vi.clearAllMocks();
    clearLiveReplayCache_ACU();
    __resetToastStoreForTests();
    setActivePinia(createPinia());
    {
      h.state.storageMode = 'native';
      buildLegacyChatWithGuideOverlay();
      const { store } = await loadVisualizerFromRealMerge();
      store.tempData!.sheet_draft = makeSheet('保留草稿2', [], { uid: 'sheet_draft', orderNo: 2 });
      store.sheetOrder.push('sheet_draft');
      store.setDirty(true);

      // 外部改动聊天中第 2 楼的行数据，使其与编辑器基线不一致
      h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries.operations[0].cells[1] = '外部改为秘银剑';
      clearLiveReplayCache_ACU();

      const dialogStore = useDialogStore();
      const chooseSpy = vi.spyOn(dialogStore, 'choose').mockResolvedValue(null);

      const saved = await useVisualizerSave().saveTemplateToCurrentChat();

      expect(saved).toBe(false);
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      const chooseOpts = chooseSpy.mock.calls[0]?.[0];
      expect(`${chooseOpts?.title || ''}\n${chooseOpts?.message || ''}`).toContain('不一致');
      expect(chooseOpts?.message).toContain('背包');
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(store.tempData?.sheet_draft?.name).toBe('保留草稿2');
    }

    // 3) 历史中真实存在的表多出（外部新增真实历史表）-> 拦截并保留草稿
    vi.clearAllMocks();
    clearLiveReplayCache_ACU();
    __resetToastStoreForTests();
    setActivePinia(createPinia());
    {
      h.state.storageMode = 'native';
      buildLegacyChatWithGuideOverlay();
      const { store } = await loadVisualizerFromRealMerge();
      store.tempData!.sheet_draft = makeSheet('保留草稿3', [], { uid: 'sheet_draft', orderNo: 2 });
      store.sheetOrder.push('sheet_draft');
      store.setDirty(true);

      // 外部在历史 checkpoint 新增了一张真实历史表
      h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_extra = makeSheet('外部新增历史表', [['1', '记录']], { uid: 'sheet_extra', orderNo: 2 });
      clearLiveReplayCache_ACU();

      const dialogStore = useDialogStore();
      const chooseSpy = vi.spyOn(dialogStore, 'choose').mockResolvedValue(null);

      const saved = await useVisualizerSave().saveTemplateToCurrentChat();

      expect(saved).toBe(false);
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      const chooseOpts = chooseSpy.mock.calls[0]?.[0];
      expect(`${chooseOpts?.title || ''}\n${chooseOpts?.message || ''}`).toContain('不一致');
      expect(chooseOpts?.message).toContain('外部新增历史表');
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(store.tempData?.sheet_draft?.name).toBe('保留草稿3');
    }
  });

  it('与界面不一致时选择采用聊天记录内容后，若草稿基线与新存档不一致则停止保存、保留草稿并说明新存档已保存，不得覆盖刚采用的内容', async () => {
    h.state.storageMode = 'native';
    buildLegacyChatWithGuideOverlay();
    const { store } = await loadVisualizerFromRealMerge();
    store.tempData!.sheet_draft = makeSheet('保留草稿-采用后不覆盖', [], { uid: 'sheet_draft', orderNo: 2 });
    store.sheetOrder.push('sheet_draft');
    store.setDirty(true);

    // 外部改动聊天中第 2 楼的行数据，使其与编辑器打开时的基线不一致
    h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries.operations[0].cells[1] = '外部改为秘银剑';
    clearLiveReplayCache_ACU();

    const dialogStore = useDialogStore();
    const chooseSpy = vi.spyOn(dialogStore, 'choose').mockResolvedValue('adopt_readable');

    const saved = await useVisualizerSave().saveTemplateToCurrentChat();

    expect(saved).toBe(false);
    expect(chooseSpy).toHaveBeenCalledTimes(1);
    expect(chooseSpy.mock.calls[0]?.[0]?.title).toBe('聊天记录与当前界面表格不一致');
    // 选择采用后只写入一次新存档，草稿未提交覆盖
    expect(h.saveChatToHostStrict).toHaveBeenCalledTimes(1);
    expect(store.tempData?.sheet_draft?.name).toBe('保留草稿-采用后不覆盖');
    const errMsg = useToastStore().items.find(item => item.kind === 'error')?.text || '';
    expect(errMsg).toContain('建立新存档并留有备份');
    expect(errMsg).toContain('基线不一致');
    expect(errMsg).toContain('背包');

    // 冷回放核对：刚采用的内容完整保留，未被草稿覆盖
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data.sheet_0?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '外部改为秘银剑']]);
    expect(replayed?.data.sheet_draft).toBeUndefined();
  });

  it('草稿打开后指导表新增一张表且原有表元数据与回放相同：保存必须被拦截且草稿保留', async () => {
    h.state.storageMode = 'native';
    const baseSheet0 = makeSheet('背包', [['1', '铁剑']], { uid: 'sheet_0', orderNo: 0 });
    h.state.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'chatSheets', version: 1 }, sheet_0: baseSheet0 },
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 'legacy-singleton-guide-add-sheet',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '钢盾'] }],
        },
      }),
    ];
    const initialGuideSheet0 = {
      uid: 'sheet_0',
      name: '背包',
      content: [['row_id', '名称']],
      sourceData: JSON.parse(JSON.stringify(baseSheet0.sourceData)),
      updateConfig: JSON.parse(JSON.stringify(baseSheet0.updateConfig)),
      exportConfig: JSON.parse(JSON.stringify(baseSheet0.exportConfig)),
      orderNo: 0,
    };
    setChatSheetGuideDataForIsolationKey_ACU('', {
      mate: { type: 'chatSheets', version: 1 },
      sheet_0: initialGuideSheet0,
    }, { reason: 'initial_guide_same_as_replay', syncTemplateScope: true });

    const { store } = await loadVisualizerFromRealMerge();
    store.tempData!.sheet_draft = makeSheet('用户草稿新表', [], { uid: 'sheet_draft', orderNo: 1 });
    store.sheetOrder.push('sheet_draft');
    store.setDirty(true);

    // 编辑器打开后，指导表外部新增了一张表 sheet_new_guide，其余原有表元数据与回放完全相同
    setChatSheetGuideDataForIsolationKey_ACU('', {
      mate: { type: 'chatSheets', version: 1 },
      sheet_0: initialGuideSheet0,
      sheet_new_guide: {
        uid: 'sheet_new_guide',
        name: '外部新增指导表',
        content: [['row_id', '标题']],
        sourceData: { note: '打开后新增', ddl: 'CREATE TABLE sheet_new_guide (\n  row_id INTEGER PRIMARY KEY,\n  title TEXT\n);' },
        updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
        exportConfig: {},
        orderNo: 1,
      },
    }, { reason: 'external_guide_added_sheet_after_open', syncTemplateScope: true });

    const saved = await useVisualizerSave().saveTemplateToCurrentChat();

    expect(saved).toBe(false);
    expect(store.tempData?.sheet_draft?.name).toBe('用户草稿新表');
    const errMsg = useToastStore().items.find(item => item.kind === 'error')?.text || '';
    expect(errMsg).toContain('基线不一致');
    expect(errMsg).toContain('外部新增指导表');
  });
});
