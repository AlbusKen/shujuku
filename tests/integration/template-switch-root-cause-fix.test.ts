/**
 * 换模板少表根因修复（A / B / C / D / E）完整集成回归测试：
 * - P1（B1）：native 同音双表不误拦，sqlite 同音双表仍阻断
 * - P2（B2）：隐藏任务表后，编辑器 / AI 改表助手新建人物表避开无关隐藏表键；同名/别名隐藏表仍按名恢复
 * - P3（B4-a direct T3->T1）：新建表不得仅凭旧别名改绑到仍在用的表
 * - P4（B8.1）：活跃表改名占用另一张活跃表的旧别名，不丢表不丢数据
 * - P5（B8.3）：编辑器互换两张表名称，不合并
 * - 扩展组合：三表名称轮换、改名同时恢复隐藏表、改名+隐藏+新建同次提交，每表写行回放再压缩
 * - 旧历史兼容：同批两条同名不同键仍归并；旧版未清理别名记录回放与 60cc9616 一致
 * - B 保存前核对：直接混用 operations + hide + 同名 introduction 被拦且零写入；目标表有坏记录仍被拦
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  saveChat: vi.fn().mockResolvedValue(undefined),
  saveChatStrict: vi.fn().mockResolvedValue(undefined),
  chatIdentifier: 'root-cause-fix-test-chat',
  scopeContainer: null as any,
  guideContainer: null as any,
  globalTemplateStr: '{}',
  configStore: {} as Record<string, string>,
  candidateReplayTap: null as null | ((result: any) => any),
  candidateLifecycleTap: null as null | ((result: any, chatArg: any) => any),
}));

vi.mock('../../src/service/table/storage-frame-v2-replay', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/table/storage-frame-v2-replay')>();
  return {
    ...actual,
    loadTableStateFromFramesV2Detailed_ACU: async (...args: any[]) => {
      const result = await (actual.loadTableStateFromFramesV2Detailed_ACU as any)(...args);
      if (args[2]?.skipSnapshotCache === true && typeof mocks.candidateReplayTap === 'function') {
        return mocks.candidateReplayTap(result);
      }
      return result;
    },
    deriveSheetLifecycleFromFramesV2_ACU: (...args: any[]) => {
      const result = (actual.deriveSheetLifecycleFromFramesV2_ACU as any)(...args);
      if (typeof mocks.candidateLifecycleTap === 'function') {
        return mocks.candidateLifecycleTap(result, args[0]);
      }
      return result;
    },
  };
});

vi.mock('../../src/shared/host-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/host-api')>();
  return {
    ...actual,
    SillyTavern_API_ACU: {
      getCurrentChatId: () => mocks.chatIdentifier,
      get chatId() { return mocks.chatIdentifier; },
    },
  };
});

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: vi.fn(() => mocks.chat),
  getChatLength_ACU: vi.fn(() => mocks.chat.length),
  getLastMessageIndex_ACU: vi.fn(() => mocks.chat.length - 1),
  saveChatToHost_ACU: mocks.saveChat,
  saveChatToHostCoalesced_ACU: mocks.saveChat,
  openChatSaveCoalescing_ACU: vi.fn(),
  closeChatSaveCoalescing_ACU: vi.fn(),
  forceFlushChatSave_ACU: vi.fn(async () => {}),
  saveChatToHostStrict_ACU: mocks.saveChatStrict,
  stopGeneration_ACU: vi.fn(),
  deleteLastMessage_ACU: vi.fn(),
  setChatMessages_ACU: vi.fn(),
  emitMessageUpdated_ACU: vi.fn(),
  refreshMessageBlock_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../src/data/repositories/chat-message-data-repo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/data/repositories/chat-message-data-repo')>()),
  cloneIsolatedData_ACU: vi.fn((message: any) => {
    const raw = message?.TavernDB_ACU_IsolatedData;
    if (typeof raw === 'string') {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    }
    return JSON.parse(JSON.stringify(raw || {}));
  }),
  writeMessageIdentity_ACU: vi.fn((message: any, isolationConfig: any) => {
    if (isolationConfig.enabled) message.TavernDB_ACU_Identity = isolationConfig.code;
    else delete message.TavernDB_ACU_Identity;
  }),
}));

vi.mock('../../src/shared/utils', async () => {
  const actual = await vi.importActual<any>('../../src/shared/utils');
  return {
    ...actual,
    logDebug_ACU: vi.fn(),
    logWarn_ACU: vi.fn(),
    logError_ACU: vi.fn(),
  };
});

vi.mock('../../src/data/storage/chat-history', async (importOriginal) => {
  const readScope = () => (mocks.scopeContainer ? JSON.parse(JSON.stringify(mocks.scopeContainer)) : null);
  const readGuide = () => (mocks.guideContainer ? JSON.parse(JSON.stringify(mocks.guideContainer)) : null);
  return {
    ...(await importOriginal<typeof import('../../src/data/storage/chat-history')>()),
    getActiveChatStorageIdentity_ACU: vi.fn(() => mocks.chatIdentifier),
    getChatScopedConfigContainer_ACU: vi.fn(readScope),
    peekChatScopedConfigContainer_ACU: vi.fn(readScope),
    getChatSheetGuideContainer_ACU: vi.fn(readGuide),
    peekChatSheetGuideContainer_ACU: vi.fn(readGuide),
    setChatScopedConfigContainer_ACU: vi.fn((_chat: any[], value: any) => {
      mocks.scopeContainer = value ? JSON.parse(JSON.stringify(value)) : null;
    }),
    setChatSheetGuideContainer_ACU: vi.fn((_chat: any[], value: any) => {
      mocks.guideContainer = value ? JSON.parse(JSON.stringify(value)) : null;
    }),
  };
});

vi.mock('../../src/data/repositories/profile-repo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: vi.fn(() => mocks.globalTemplateStr),
  saveCurrentProfileTemplate_ACU: vi.fn(),
}));

vi.mock('../../src/service/settings/settings-service', () => ({
  loadSettings_ACU: vi.fn(),
  saveSettings_ACU: vi.fn(),
  persistCurrentTemplatePresetName_ACU: vi.fn(),
  applyTemplateScopeForCurrentChat_ACU: vi.fn(),
  persistTavernSettings_ACU: vi.fn(),
  getConfigStorage_ACU: vi.fn(() => ({
    getItem: (key: string) => mocks.configStore[key] ?? null,
    setItem: (key: string, value: string) => { mocks.configStore[key] = value; },
  })),
  setGlobalPlotEnabled_ACU: vi.fn(),
  applyCombinedSettingsImport_ACU: vi.fn(),
  getDataIsolationHistory_ACU: vi.fn(() => []),
  removeDataIsolationHistory_ACU: vi.fn(),
  switchIsolationProfile_ACU: vi.fn(),
  setSummaryVectorIndexMode_ACU: vi.fn(),
  setZeroTkOccupyMode_ACU: vi.fn(),
}));

vi.mock('../../src/data/storage/tavern-storage', () => ({
  getConfigStorage_ACU: vi.fn(() => ({
    getItem: (key: string) => mocks.configStore[key] ?? null,
    setItem: (key: string, value: string) => { mocks.configStore[key] = value; },
    removeItem: (key: string) => { delete mocks.configStore[key]; },
  })),
}));

vi.mock('../../src/service/worldbook/pipeline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/service/worldbook/pipeline')>()),
  loadAllChatMessages_ACU: vi.fn().mockResolvedValue(undefined),
  refreshMergedDataAndNotify_ACU: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/service/table/table-storage-strategy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/service/table/table-storage-strategy')>()),
  reloadStorageProvider: vi.fn().mockResolvedValue(undefined),
  didSqliteFallbackAfterReload_ACU: vi.fn(() => false),
}));

vi.mock('../../src/service/vector/summary-vector-index-storage-service', () => ({
  deleteSummaryVectorIndexExternal_ACU: vi.fn().mockResolvedValue(undefined),
  cleanupUnreachableSummaryVectorIndexFiles_ACU: vi.fn().mockResolvedValue({ failedDeletes: [] }),
}));

vi.mock('../../src/service/vector/summary-vector-mirror-fold', () => ({
  foldSummaryVectorMirrorAtBoundary_ACU: vi.fn().mockResolvedValue({ folded: false, files: [] }),
  finalizeFoldedSummaryVectorMirrorFiles_ACU: vi.fn().mockResolvedValue(undefined),
}));

import * as stateManager from '../../src/service/runtime/state-manager';
import { clearManualRefillIncrementalDataInRange_ACU, purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import {
  clearLiveReplayCache_ACU,
  deriveSheetLifecycleFromFramesV2_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import {
  commitCurrentFloorTemplateChanges_ACU,
  persistTableMutationLogV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { runTableWriteTransaction_ACU } from '../../src/service/table/table-write-transaction';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import {
  buildStableSheetKeyCandidate_ACU,
  resolvePhysicalTableName_ACU,
} from '../../src/shared/sheet-identity';
import { generateDDL, parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import type { StorageMode } from '../../src/shared/table-storage-provider';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { compileTemplateAssistantDraft_ACU } from '../../src/service/template-assistant/compiler';

function makeSheet(
  sheetKey: string,
  name: string,
  rows: string[][],
  options: {
    headers?: string[];
    tableAliases?: string[];
    orderNo?: number;
    storageMode?: StorageMode;
  } = {},
) {
  const headers = options.headers ?? ['row_id', '名称', '详情'];
  const sheet: any = {
    uid: sheetKey,
    name,
    content: [headers, ...rows],
    sourceData: {
      ...(options.tableAliases ? { tableAliases: [...options.tableAliases] } : {}),
    },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo: options.orderNo ?? 0,
  };
  if (options.storageMode === 'sqlite') {
    sheet.sourceData.ddl = generateDDL(sheet, sheetKey);
  }
  return sheet;
}

function makeTemplate(sheets: Record<string, any>) {
  return { mate: { type: 'acu', version: 1 }, ...sheets } as any;
}

function makeAiMsg(storageFrame?: any, mes = 'AI reply') {
  if (!storageFrame) return { is_user: false, mes };
  return {
    is_user: false,
    mes,
    TavernDB_ACU_IsolatedData: {
      '': {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: [], ...storageFrame },
      },
    },
  };
}

function resetState(storageMode: StorageMode = 'native') {
  vi.clearAllMocks();
  setActivePinia(createPinia());
  mocks.chat.length = 0;
  mocks.saveChat.mockResolvedValue(undefined);
  mocks.saveChatStrict.mockResolvedValue(undefined);
  mocks.scopeContainer = null;
  mocks.guideContainer = null;
  mocks.globalTemplateStr = '{}';
  mocks.candidateReplayTap = null;
  mocks.candidateLifecycleTap = null;
  for (const key of Object.keys(mocks.configStore)) delete mocks.configStore[key];
  stateManager._set_currentChatFileIdentifier_ACU(mocks.chatIdentifier);
  stateManager.settings_ACU.dataIsolationEnabled = false;
  stateManager.settings_ACU.dataIsolationCode = '';
  stateManager.settings_ACU.storageMode = storageMode;
  stateManager.settings_ACU.retainRecentLayers = 2;
  clearLiveReplayCache_ACU();
}

async function switchTemplate(templateObj: any, presetName = 'preset') {
  return applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify(templateObj), {
    presetName,
    destructiveChangeConfirmed: true,
    dataMode: 'seed',
  });
}

async function coldReplay() {
  clearLiveReplayCache_ACU();
  const res = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
    updateRuntimeState: false,
    compatibilityMode: 'disabled',
  });
  expect(res).not.toBeNull();
  return res!;
}

async function writeRow(sheetKey: string, row: string[], storageMode: StorageMode, targetMessageIndex: number) {
  const rep = await coldReplay();
  const nextData = JSON.parse(JSON.stringify(rep.data));
  const sheet = nextData[sheetKey];
  expect(sheet, `待写入的表 ${sheetKey} 不存在`).toBeDefined();
  const headers: string[] = sheet.content[0];
  const paddedRow = headers.map((_h, idx) => row[idx] ?? '');
  sheet.content.push(paddedRow);
  const tableName = (storageMode === 'sqlite' && sheet.sourceData?.ddl ? parseDDLTableName(sheet.sourceData.ddl) : null)
    || resolvePhysicalTableName_ACU(sheet, sheetKey);
  const physicalCols = storageMode === 'sqlite' && sheet.sourceData?.ddl
    ? parseDDLColumnNames(sheet.sourceData.ddl)
    : headers;
  const colsSql = physicalCols.join(', ');
  const valsSql = paddedRow.map((v, idx) => (idx === 0 && /^\d+$/.test(String(v)) ? String(v) : `'${String(v).replace(/'/g, "''")}'`)).join(', ');
  const operation = storageMode === 'sqlite'
    ? {
      kind: 'sql_sheet_batch' as const,
      sheetKey,
      tableName,
      reason: 'system' as const,
      statements: [`INSERT INTO ${tableName} (${colsSql}) VALUES (${valsSql})`],
    }
    : {
      kind: 'row_upsert' as const,
      sheetKey,
      rowId: paddedRow[0],
      cells: paddedRow,
    };
  const res = await runTableWriteTransaction_ACU(
    { source: 'manual_edit', reason: 'test_write_row', isolationKey: '', writeSet: [{ kind: 'sheet', sheetKey }] },
    async (transactionContext) => persistTableMutationLogV2_ACU({
      source: 'manual_edit',
      reason: 'test_write_row',
      targetMessageIndex,
      transactionContext,
      afterData: nextData,
      candidateChangedSheetKeys: [sheetKey],
      operations: [operation as any],
    }),
  );
  expect(res.saved).toBe(true);
}

async function writeOneRowPerActiveSheetAndCompact(storageMode: StorageMode, tag: string) {
  const before = await coldReplay();
  const activeKeys = Object.keys(before.data).filter(k => k.startsWith('sheet_')).sort();
  const expectedByKey = new Map<string, { name: string; rows: string[][] }>();
  const writeFloor = mocks.chat.length;
  mocks.chat.push(makeAiMsg(undefined, `AI_write_${tag}`));
  for (const [idx, key] of activeKeys.entries()) {
    const sheet = before.data[key];
    const rowId = String(900 + idx + 1);
    const newRow = [rowId, `新行_${sheet.name}`, `来自_${tag}`];
    await writeRow(key, newRow, storageMode, writeFloor);
    const headers: string[] = sheet.content[0];
    const padded = headers.map((_h, i) => newRow[i] ?? '');
    expectedByKey.set(key, {
      name: sheet.name,
      rows: [...sheet.content.slice(1), padded],
    });
  }

  const afterWrite = await coldReplay();
  expect(Object.keys(afterWrite.data).filter(k => k.startsWith('sheet_')).sort()).toEqual(activeKeys);
  for (const key of activeKeys) {
    const exp = expectedByKey.get(key)!;
    expect(afterWrite.data[key]?.name).toBe(exp.name);
    expect(afterWrite.data[key]?.content.slice(1)).toEqual(exp.rows);
  }

  const hiddenBefore = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
  const hiddenExpected = new Map<string, { name: string; rows: string[][] }>();
  for (const hk of hiddenBefore.hiddenSheetKeys) {
    const src = hiddenBefore.statusBySheetKey[hk]?.restoreSourceData;
    if (src) hiddenExpected.set(hk, { name: src.name, rows: src.content.slice(1) });
  }

  for (let i = 0; i < 24; i++) mocks.chat.push(makeAiMsg(undefined, `AI_pad_${tag}_${i}`));
  await purgeOldLayerData_ACU();

  const afterCompact = await coldReplay();
  expect(Object.keys(afterCompact.data).filter(k => k.startsWith('sheet_')).sort()).toEqual(activeKeys);
  for (const key of activeKeys) {
    const exp = expectedByKey.get(key)!;
    expect(afterCompact.data[key]?.name).toBe(exp.name);
    expect(afterCompact.data[key]?.content.slice(1)).toEqual(exp.rows);
  }
  const hiddenAfter = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
  expect(hiddenAfter.hiddenSheetKeys).toEqual(hiddenBefore.hiddenSheetKeys);
  for (const [hk, exp] of hiddenExpected) {
    expect(hiddenAfter.statusBySheetKey[hk]?.restoreSourceData?.name).toBe(exp.name);
    expect(hiddenAfter.statusBySheetKey[hk]?.restoreSourceData?.content.slice(1)).toEqual(exp.rows);
  }
}

function summarizeActive(data: Record<string, any>) {
  return Object.entries(data)
    .filter(([k]) => k.startsWith('sheet_'))
    .map(([key, s]: [string, any]) => ({
      key,
      name: s.name,
      rows: (s.content || []).slice(1),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

// =========================================================================
// P1 - P5 核心场景（native 与 sqlite 双模式）
// =========================================================================
describe('P1-P5 核心场景', () => {
  it.each<StorageMode>(['native', 'sqlite'])('P1 [%s]：同音不同名双表同时在用（任务表+人物表），native 放行不串表，sqlite 阻断并提示改名', async (storageMode) => {
    resetState(storageMode);
    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          sheet_task_legacy: makeSheet('sheet_task_legacy', '任务表', [['1', '找宝藏', '进行中']], { orderNo: 0, storageMode }),
          sheet_person_legacy: makeSheet('sheet_person_legacy', '人物表', [['1', '主角', '满血']], { orderNo: 1, storageMode }),
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '地图', 'x1']], { orderNo: 2, storageMode }),
        }),
      },
    }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));

    const sameTpl = makeTemplate({
      sheet_task_legacy: makeSheet('sheet_task_legacy', '任务表', [], { orderNo: 0, storageMode }),
      sheet_person_legacy: makeSheet('sheet_person_legacy', '人物表', [], { orderNo: 1, storageMode }),
      sheet_bag: makeSheet('sheet_bag', '背包', [], { orderNo: 2, storageMode }),
    });
    const rSame = await switchTemplate(sameTpl, 'P1_same');

    const nextTpl = makeTemplate({
      sheet_task_legacy: makeSheet('sheet_task_legacy', '任务表', [], { orderNo: 0, storageMode }),
      sheet_person_legacy: makeSheet('sheet_person_legacy', '人物表', [], { orderNo: 1, storageMode }),
      sheet_bag: makeSheet('sheet_bag', '背包', [], { headers: ['row_id', '名称', '详情', '数量'], orderNo: 2, storageMode }),
    });
    const rSwitch = await switchTemplate(nextTpl, 'P1_add_col');

    if (storageMode === 'native') {
      expect(rSame.saved).toBe(true);
      expect(rSwitch.saved).toBe(true);
      const rep = await coldReplay();
      expect(rep.data.sheet_task_legacy?.name).toBe('任务表');
      expect(rep.data.sheet_task_legacy?.content.slice(1)).toEqual([['1', '找宝藏', '进行中']]);
      expect(rep.data.sheet_person_legacy?.name).toBe('人物表');
      expect(rep.data.sheet_person_legacy?.content.slice(1)).toEqual([['1', '主角', '满血']]);
      expect(rep.data.sheet_bag?.content[0]).toEqual(['row_id', '名称', '详情', '数量']);
      await writeOneRowPerActiveSheetAndCompact(storageMode, 'P1');
    } else {
      expect(rSame.saved).toBe(false);
      expect(rSwitch.saved).toBe(false);
      expect(`${rSwitch.error || ''} ${(rSwitch.blockers || []).join(' ')}`).toMatch(/拼音相同|重命名|物理表名冲突|不能共享同一 key/);
    }
  });

  it.each<StorageMode>(['native', 'sqlite'])('P2 [%s]：隐藏任务表后，编辑器新建人物表应避开隐藏表键并成功保存，任务表仍隐藏且数据完整', async (storageMode) => {
    resetState(storageMode);
    const kTask = buildStableSheetKeyCandidate_ACU('任务表')!;
    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          [kTask]: makeSheet(kTask, '任务表', [['1', '旧任务', '主线']], { storageMode }),
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '药水', 'x1']], { storageMode }),
        }),
      },
    }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));

    expect((await switchTemplate(makeTemplate({
      sheet_bag: makeSheet('sheet_bag', '背包', [], { storageMode }),
    }), 'P2_hide_task')).saved).toBe(true);

    // 经真实 useVisualizerData().addSheet 分配新表键
    const activeData = (await coldReplay()).data;
    const store = useVisualizerStore();
    store.loadSnapshot(activeData, Object.keys(activeData).filter(k => k.startsWith('sheet_')));
    const visualizerData = useVisualizerData();
    visualizerData.addSheet('人物表');

    const addedKey = store.sheetOrder.find(k => store.tempData?.[k]?.name === '人物表')!;
    expect(addedKey).toBeDefined();
    expect(addedKey).not.toBe(kTask);

    // 同步经 commitCurrentFloorTemplateChanges_ACU（模拟编辑器保存路径）落盘
    mocks.chat.push(makeAiMsg(undefined, 'AI 2'));
    const newPersonSheet = makeSheet(addedKey, '人物表', [], { storageMode });
    const orderedData = makeTemplate({ ...activeData, [addedKey]: newPersonSheet });
    const commitRes = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      sheetChanges: [{ kind: 'introduction', sheetKey: addedKey, sheetData: newPersonSheet }],
      deletedSheetKeys: [],
      guideData: orderedData,
      syncTemplateScope: true,
      templateSource: orderedData,
      source: 'visualizer_v2_save',
      reason: 'visualizer_v2_schema_change',
      storageMode,
    });
    expect(commitRes.saved).toBe(true);

    const rep = await coldReplay();
    expect(rep.data[addedKey]?.name).toBe('人物表');
    expect(rep.data[addedKey]?.content.slice(1)).toEqual([]);
    const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(lc.hiddenSheetKeys).toEqual([kTask]);
    expect(lc.statusBySheetKey[kTask]?.restoreSourceData?.name).toBe('任务表');
    expect(lc.statusBySheetKey[kTask]?.restoreSourceData?.content.slice(1)).toEqual([['1', '旧任务', '主线']]);

    await writeOneRowPerActiveSheetAndCompact(storageMode, `P2_${storageMode}`);
  });

  it.each<StorageMode>(['native', 'sqlite'])('P3 [%s]：隐藏角色表→人物表改名角色表→直接切回含角色表/人物表/背包模板，三表完整不丢人物表', async (storageMode) => {
    resetState(storageMode);
    const kRole = buildStableSheetKeyCandidate_ACU('角色表')!;
    const kPerson = buildStableSheetKeyCandidate_ACU('人物表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;

    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          [kRole]: makeSheet(kRole, '角色表', [['1', '早角色', 'r0']], { orderNo: 0, storageMode }),
          [kPerson]: makeSheet(kPerson, '人物表', [['1', '旧人物', 'p0']], { orderNo: 1, storageMode }),
          [kBag]: makeSheet(kBag, '背包', [['1', '水', '1']], { orderNo: 2, storageMode }),
        }),
      },
    }, 'AI 0'));

    mocks.chat.push(makeAiMsg(undefined, 'AI 1'));
    expect((await switchTemplate(makeTemplate({
      [kPerson]: makeSheet(kPerson, '人物表', [], { orderNo: 0, storageMode }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 1, storageMode }),
    }), 'P3_hide_role')).saved).toBe(true);

    mocks.chat.push(makeAiMsg(undefined, 'AI 2'));
    expect((await switchTemplate(makeTemplate({
      [kRole]: makeSheet(kRole, '角色表', [], { tableAliases: ['人物表'], orderNo: 0, storageMode }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 1, storageMode }),
    }), 'P3_rename_person_to_role')).saved).toBe(true);

    mocks.chat.push(makeAiMsg(undefined, 'AI 3'));
    const rDirect = await switchTemplate(makeTemplate({
      [kRole]: makeSheet(kRole, '角色表', [], { orderNo: 0, storageMode }),
      [kPerson]: makeSheet(kPerson, '人物表', [], { orderNo: 1, storageMode }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 2, storageMode }),
    }), 'P3_direct_back_to_T1');
    expect(rDirect.saved).toBe(true);

    const rep = await coldReplay();
    const active = summarizeActive(rep.data);
    expect(active.map(s => s.name)).toEqual(['人物表', '背包', '角色表']);
    expect(rep.data[kPerson]?.name).toBe('角色表');
    expect(rep.data[kPerson]?.content.slice(1)).toEqual([['1', '旧人物', 'p0']]);
    const personEntry = active.find(s => s.name === '人物表')!;
    expect(personEntry.key).not.toBe(kPerson);
    expect(personEntry.key).not.toBe(kRole);
    expect(personEntry.rows).toEqual([]);
    const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(lc.hiddenSheetKeys).toEqual([kRole]);
    expect(lc.statusBySheetKey[kRole]?.restoreSourceData?.content.slice(1)).toEqual([['1', '早角色', 'r0']]);

    await writeOneRowPerActiveSheetAndCompact(storageMode, `P3_${storageMode}`);
  });

  it.each<StorageMode>(['native', 'sqlite'])('P4 [%s]：人物表改名主角表→再把NPC表改名人物表，两表及数据均完整保留', async (storageMode) => {
    resetState(storageMode);
    const kNpc = buildStableSheetKeyCandidate_ACU('NPC表')!;
    const kPerson = buildStableSheetKeyCandidate_ACU('人物表')!;
    const kRole = buildStableSheetKeyCandidate_ACU('主角表')!;

    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          [kNpc]: makeSheet(kNpc, 'NPC表', [['1', '铁匠', 'NPC数据']], { orderNo: 0, storageMode }),
          [kPerson]: makeSheet(kPerson, '人物表', [['1', '勇者', '主角数据']], { orderNo: 1, storageMode }),
        }),
      },
    }, 'AI 0'));

    mocks.chat.push(makeAiMsg(undefined, 'AI 1'));
    expect((await switchTemplate(makeTemplate({
      [kNpc]: makeSheet(kNpc, 'NPC表', [], { orderNo: 0, storageMode }),
      [kRole]: makeSheet(kRole, '主角表', [], { tableAliases: ['人物表'], orderNo: 1, storageMode }),
    }), 'P4_step1')).saved).toBe(true);

    mocks.chat.push(makeAiMsg(undefined, 'AI 2'));
    const r2 = await switchTemplate(makeTemplate({
      [kPerson]: makeSheet(kPerson, '人物表', [], { tableAliases: ['NPC表'], orderNo: 0, storageMode }),
      [kRole]: makeSheet(kRole, '主角表', [], { orderNo: 1, storageMode }),
    }), 'P4_step2');
    expect(r2.saved).toBe(true);

    const rep = await coldReplay();
    const active = summarizeActive(rep.data);
    expect(active.map(s => s.name)).toEqual(['主角表', '人物表']);
    expect(rep.data[kPerson]?.name).toBe('主角表');
    expect(rep.data[kPerson]?.content.slice(1)).toEqual([['1', '勇者', '主角数据']]);
    expect(rep.data[kNpc]?.name).toBe('人物表');
    expect(rep.data[kNpc]?.content.slice(1)).toEqual([['1', '铁匠', 'NPC数据']]);

    await writeOneRowPerActiveSheetAndCompact(storageMode, `P4_${storageMode}`);
  });

  it.each<StorageMode>(['native', 'sqlite'])('P5 [%s]：编辑器互换两张表的名称（甲表↔乙表），两表不合并且各自原数据完整', async (storageMode) => {
    resetState(storageMode);
    const kA = buildStableSheetKeyCandidate_ACU('甲表')!;
    const kB = buildStableSheetKeyCandidate_ACU('乙表')!;
    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          [kA]: makeSheet(kA, '甲表', [['1', '原甲数据', 'A']], { orderNo: 0, storageMode }),
          [kB]: makeSheet(kB, '乙表', [['1', '原乙数据', 'B']], { orderNo: 1, storageMode }),
        }),
      },
    }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));

    const base = (await coldReplay()).data;
    const newA = JSON.parse(JSON.stringify(base[kA]));
    newA.name = '乙表';
    const newB = JSON.parse(JSON.stringify(base[kB]));
    newB.name = '甲表';
    if (storageMode === 'sqlite') {
      newA.sourceData.ddl = generateDDL(newA, kA);
      newB.sourceData.ddl = generateDDL(newB, kB);
    }
    const guide = makeTemplate({ [kA]: newA, [kB]: newB });
    const rSwap = await commitCurrentFloorTemplateChanges_ACU({
      guideData: guide,
      storageMode,
      targetMessageIndex: 1,
      source: 'visualizer_v2_save',
      reason: 'visualizer_v2_schema_change',
      sheetChanges: [
        { kind: 'rebase', sheetKey: kA, sheetData: newA },
        { kind: 'rebase', sheetKey: kB, sheetData: newB },
      ],
    });
    expect(rSwap.saved).toBe(true);

    const rep = await coldReplay();
    expect(rep.data[kA]?.name).toBe('乙表');
    expect(rep.data[kA]?.content.slice(1)).toEqual([['1', '原甲数据', 'A']]);
    expect(rep.data[kB]?.name).toBe('甲表');
    expect(rep.data[kB]?.content.slice(1)).toEqual([['1', '原乙数据', 'B']]);

    await writeOneRowPerActiveSheetAndCompact(storageMode, `P5_${storageMode}`);
  });
});

// =========================================================================
// 扩展组合、旧历史兼容、保存前核对与坏记录拦截
// =========================================================================
describe('扩展组合、兼容与核对护栏', () => {
  it.each<StorageMode>(['native', 'sqlite'])('三张表名称轮换（甲→乙→丙→甲）后写行、回放并压缩', async (storageMode) => {
    resetState(storageMode);
    const kA = buildStableSheetKeyCandidate_ACU('甲表')!;
    const kB = buildStableSheetKeyCandidate_ACU('乙表')!;
    const kC = buildStableSheetKeyCandidate_ACU('丙表')!;
    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          [kA]: makeSheet(kA, '甲表', [['1', '原甲', 'A']], { orderNo: 0, storageMode }),
          [kB]: makeSheet(kB, '乙表', [['1', '原乙', 'B']], { orderNo: 1, storageMode }),
          [kC]: makeSheet(kC, '丙表', [['1', '原丙', 'C']], { orderNo: 2, storageMode }),
        }),
      },
    }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));

    const base = (await coldReplay()).data;
    const nextA = JSON.parse(JSON.stringify(base[kA])); nextA.name = '乙表';
    const nextB = JSON.parse(JSON.stringify(base[kB])); nextB.name = '丙表';
    const nextC = JSON.parse(JSON.stringify(base[kC])); nextC.name = '甲表';
    if (storageMode === 'sqlite') {
      nextA.sourceData.ddl = generateDDL(nextA, kA);
      nextB.sourceData.ddl = generateDDL(nextB, kB);
      nextC.sourceData.ddl = generateDDL(nextC, kC);
    }
    const res = await commitCurrentFloorTemplateChanges_ACU({
      guideData: makeTemplate({ [kA]: nextA, [kB]: nextB, [kC]: nextC }),
      storageMode,
      targetMessageIndex: 1,
      source: 'visualizer_v2_save',
      reason: 'visualizer_v2_schema_change',
      sheetChanges: [
        { kind: 'rebase', sheetKey: kA, sheetData: nextA },
        { kind: 'rebase', sheetKey: kB, sheetData: nextB },
        { kind: 'rebase', sheetKey: kC, sheetData: nextC },
      ],
    });
    expect(res.saved).toBe(true);
    const rep = await coldReplay();
    expect(rep.data[kA]?.name).toBe('乙表');
    expect(rep.data[kA]?.content.slice(1)).toEqual([['1', '原甲', 'A']]);
    expect(rep.data[kB]?.name).toBe('丙表');
    expect(rep.data[kB]?.content.slice(1)).toEqual([['1', '原乙', 'B']]);
    expect(rep.data[kC]?.name).toBe('甲表');
    expect(rep.data[kC]?.content.slice(1)).toEqual([['1', '原丙', 'C']]);

    await writeOneRowPerActiveSheetAndCompact(storageMode, `rotate3_${storageMode}`);
  });

  it.each<StorageMode>(['native', 'sqlite'])('一张表改名同时恢复一张隐藏表（换模板与编辑器双场景）后写行、回放并压缩', async (storageMode) => {
    resetState(storageMode);
    const kRole = buildStableSheetKeyCandidate_ACU('角色表')!;
    const kPerson = buildStableSheetKeyCandidate_ACU('人物表')!;
    const kArch = buildStableSheetKeyCandidate_ACU('归档表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;

    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          [kRole]: makeSheet(kRole, '角色表', [['1', '早角色', 'early']], { orderNo: 0, storageMode }),
          [kPerson]: makeSheet(kPerson, '人物表', [['1', '晚人物', 'late']], { orderNo: 1, storageMode }),
          [kBag]: makeSheet(kBag, '背包', [['1', '水', '1']], { orderNo: 2, storageMode }),
        }),
      },
    }, 'AI 0'));

    // 隐藏角色表
    mocks.chat.push(makeAiMsg(undefined, 'AI 1'));
    expect((await switchTemplate(makeTemplate({
      [kPerson]: makeSheet(kPerson, '人物表', [], { storageMode }),
      [kBag]: makeSheet(kBag, '背包', [], { storageMode }),
    }), 's1')).saved).toBe(true);

    // 换模板：把活跃的人物表改名为归档表 + 同时恢复隐藏的角色表
    mocks.chat.push(makeAiMsg(undefined, 'AI 2'));
    const r2 = await switchTemplate(makeTemplate({
      [kArch]: makeSheet(kArch, '归档表', [], { tableAliases: ['人物表'], orderNo: 0, storageMode }),
      [kRole]: makeSheet(kRole, '角色表', [], { orderNo: 1, storageMode }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 2, storageMode }),
    }), 's2');
    expect(r2.saved).toBe(true);

    const rep = await coldReplay();
    expect(summarizeActive(rep.data).map(s => s.name)).toEqual(['归档表', '背包', '角色表']);
    expect(rep.data[kPerson]?.name).toBe('归档表');
    expect(rep.data[kPerson]?.content.slice(1)).toEqual([['1', '晚人物', 'late']]);
    expect(rep.data[kRole]?.name).toBe('角色表');
    expect(rep.data[kRole]?.content.slice(1)).toEqual([['1', '早角色', 'early']]);

    await writeOneRowPerActiveSheetAndCompact(storageMode, `rename_reveal_${storageMode}`);
  });

  it.each<StorageMode>(['native', 'sqlite'])('改名、隐藏、新建出现在同一次提交后写行、回放并压缩', async (storageMode) => {
    resetState(storageMode);
    const kHero = buildStableSheetKeyCandidate_ACU('英雄表')!;
    const kQuest = buildStableSheetKeyCandidate_ACU('任务表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;
    const kEquip = buildStableSheetKeyCandidate_ACU('装备表')!;
    const kTitle = buildStableSheetKeyCandidate_ACU('称号表')!;

    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          [kHero]: makeSheet(kHero, '英雄表', [['1', '亚瑟', '骑士']], { orderNo: 0, storageMode }),
          [kQuest]: makeSheet(kQuest, '任务表', [['1', '讨伐恶龙', '主线']], { orderNo: 1, storageMode }),
          [kBag]: makeSheet(kBag, '背包', [['1', '面包', 'x2']], { orderNo: 2, storageMode }),
        }),
      },
    }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));

    // 英雄表改名为称号表 + 任务表隐藏 + 新建装备表
    const r = await switchTemplate(makeTemplate({
      [kTitle]: makeSheet(kTitle, '称号表', [], { tableAliases: ['英雄表'], orderNo: 0, storageMode }),
      [kEquip]: makeSheet(kEquip, '装备表', [], { orderNo: 1, storageMode }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 2, storageMode }),
    }), 'combo_rename_hide_intro');
    expect(r.saved).toBe(true);

    const rep = await coldReplay();
    expect(summarizeActive(rep.data).map(s => s.name)).toEqual(['称号表', '背包', '装备表']);
    expect(rep.data[kHero]?.name).toBe('称号表');
    expect(rep.data[kHero]?.content.slice(1)).toEqual([['1', '亚瑟', '骑士']]);
    expect(rep.data[kEquip]?.name).toBe('装备表');
    expect(rep.data[kEquip]?.content.slice(1)).toEqual([]);
    const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(lc.hiddenSheetKeys).toEqual([kQuest]);
    expect(lc.statusBySheetKey[kQuest]?.restoreSourceData?.content.slice(1)).toEqual([['1', '讨伐恶龙', '主线']]);

    await writeOneRowPerActiveSheetAndCompact(storageMode, `combo_${storageMode}`);
  });

  it('编辑器与 AI 改表助手新建表：无关隐藏表避开其键；同名/别名隐藏表仍沿用按名恢复', async () => {
    resetState('native');
    const kTask = buildStableSheetKeyCandidate_ACU('任务表')!;
    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          [kTask]: makeSheet(kTask, '任务表', [['1', '旧任务', '主线']], { tableAliases: ['旧委派'] }),
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '药水', 'x1']]),
        }),
      },
    }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));

    expect((await switchTemplate(makeTemplate({
      sheet_bag: makeSheet('sheet_bag', '背包', []),
    }), 'hide_task')).saved).toBe(true);

    const activeData = (await coldReplay()).data;

    // 1. 编辑器新建同名「任务表」和别名「旧委派」时，不排除 kTask，沿用按名恢复
    const store1 = useVisualizerStore();
    store1.loadSnapshot(activeData, ['sheet_bag']);
    useVisualizerData().addSheet('任务表');
    expect(store1.tempData?.[kTask]?.name).toBe('任务表');

    // 2. AI 改表助手（compiler）新建同音无关表「人物表」，必须避开 kTask
    const compileResult = compileTemplateAssistantDraft_ACU({
      tempData: activeData,
      sheetOrder: ['sheet_bag'],
      currentSheetKey: 'sheet_bag',
      draft: {
        protocolVersion: 2,
        selectedSheetKey: 'sheet_bag',
        operations: [{ op: 'add_sheet', sheetName: '人物表', headers: ['名称', '详情'] }],
      } as any,
    });
    const personKey = compileResult.orderedSheetKeys.find(k => compileResult.candidateData[k]?.name === '人物表')!;
    expect(personKey).toBeDefined();
    expect(personKey).not.toBe(kTask);
  });

  it('旧历史兼容：同一批里两条同名不同键的记录仍归并；旧版未清理别名的记录回放一致', async () => {
    resetState('native');
    // 1. 同批两条同名不同键记录
    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '水', '1']]),
        }),
      },
      sheetTimelineEvents: [
        {
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 20,
            reason: 'schema_change',
            sheetKey: 'sheet_legacy_role_a',
            data: makeSheet('sheet_legacy_role_a', '角色表', [['1', '甲', 'a']]),
            timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        },
        {
          ordinal: 1,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 20,
            reason: 'schema_change',
            sheetKey: 'sheet_legacy_role_b',
            data: makeSheet('sheet_legacy_role_b', '角色表', [['2', '乙', 'b']]),
            timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        },
      ],
    }, 'AI 0'));

    const rep1 = await coldReplay();
    const roleKeys = Object.keys(rep1.data).filter(k => k.startsWith('sheet_') && rep1.data[k].name === '角色表');
    expect(roleKeys).toHaveLength(1);
    expect(rep1.data[roleKeys[0]].content.slice(1).map((r: any) => r[0]).sort()).toEqual(['1', '2']);

    // 2. 旧版写下、没有清理别名的记录（分属不同提交：先 A 改名 B 带别名 A，后续单独提交另一张表叫 A）
    resetState('native');
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            sheet_a: makeSheet('sheet_a', '甲表', [['1', '旧甲', 'old_a']]),
          }),
        },
      }, 'AI 0'),
      makeAiMsg({
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 20,
              reason: 'schema_change',
              sheetKey: 'sheet_a',
              data: makeSheet('sheet_a', '乙表', [['1', '旧甲', 'old_a']], { tableAliases: ['甲表'] }),
              timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 30, // 不同提交
              reason: 'schema_change',
              sheetKey: 'sheet_a_legacy_dup',
              data: makeSheet('sheet_a_legacy_dup', '甲表', [['2', '补录', 'dup']]),
              timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 1'),
    );
    const rep2 = await coldReplay();
    // 与 60cc9616 相同：不同提交且旧记录未清理别名时，仍沿用旧归并语义
    const active2 = Object.keys(rep2.data).filter(k => k.startsWith('sheet_'));
    expect(active2).toEqual(['sheet_a']);
    expect(rep2.data.sheet_a.content.slice(1).map((r: any) => r[0]).sort()).toEqual(['1', '2']);
  });

  it.each<StorageMode>(['native', 'sqlite'])('同楼删减日志留下 afterSeq>日志尾 的隐藏事件后，再切回模板与带 operations 提交仍保持正确先后', async (storageMode) => {
    resetState(storageMode);
    const kRole = buildStableSheetKeyCandidate_ACU('角色表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            [kRole]: makeSheet(kRole, '角色表', [['1', '主角', '满血']], { orderNo: 0, storageMode }),
            [kBag]: makeSheet(kBag, '背包', [['1', '药水', 'x1']], { orderNo: 1, storageMode }),
          }),
        },
      }, 'AI 0'),
      makeAiMsg(undefined, 'AI 1'),
    );

    // 1. 在楼层 1 给背包写一条日志（seq=1），再隐藏角色表（afterSeq=1）
    await writeRow(kBag, ['2', '干粮', 'x2'], storageMode, 1);
    expect((await switchTemplate(makeTemplate({
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 0, storageMode }),
    }), 'seq_hide_role')).saved).toBe(true);

    const frame1BeforeClear = mocks.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame1BeforeClear.logEntries.map((e: any) => e.seq)).toEqual([1]);
    const hideEventBefore = frame1BeforeClear.sheetTimelineEvents.find((e: any) => e.checkpoint.sheetKey === kRole);
    expect(hideEventBefore?.checkpoint?.timeline?.afterSeq).toBe(1);

    // 2. 通过真实手动重填预清理入口裁剪楼层 1 的背包日志 → 留下 logEntries=[] 但 sheet_hide(afterSeq=1)
    const cleared = await clearManualRefillIncrementalDataInRange_ACU([1], [kBag]);
    expect(cleared).toBeGreaterThan(0);
    const frame1AfterClear = mocks.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame1AfterClear.logEntries).toEqual([]);
    expect(frame1AfterClear.sheetTimelineEvents[0].checkpoint.timeline.afterSeq).toBe(1);

    // 3. 在同一楼层切回含角色表的模板：角色表必须恢复成功且不被旧 hide(afterSeq=1) 盖掉
    const resReveal = await switchTemplate(makeTemplate({
      [kRole]: makeSheet(kRole, '角色表', [], { orderNo: 0, storageMode }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 1, storageMode }),
    }), 'seq_reveal_role');
    expect(resReveal.saved).toBe(true);

    // 旧隐藏事件序号未被改写
    expect(mocks.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame.sheetTimelineEvents[0].checkpoint.timeline.afterSeq).toBe(1);
    const repReveal = await coldReplay();
    expect(repReveal.data[kRole]?.name).toBe('角色表');
    expect(repReveal.data[kRole]?.content.slice(1)).toEqual([['1', '主角', '满血']]);

    // 4. 再在同一楼层（当前 logEntries=[] 但已有 afterSeq=1 事件）提交带 operations 的混合变更：
    //    新日志 seq 必须 > 1，确保位于旧事件与新事件之后，且通过全部校验
    const updatedBag = makeSheet(kBag, '背包', [['1', '药水', 'x1']], { orderNo: 7, storageMode });
    const resOps = await commitCurrentFloorTemplateChanges_ACU({
      guideData: makeTemplate({ [kRole]: repReveal.data[kRole], [kBag]: updatedBag }),
      storageMode,
      targetMessageIndex: 1,
      sheetChanges: [
        { kind: 'hide', sheetKey: kRole, sheetData: repReveal.data[kRole] },
        {
          kind: 'operations',
          sheetKey: kBag,
          targetSheetData: updatedBag,
          operations: [{ kind: 'meta_update', sheetKey: kBag, meta: { orderNo: 7 } }],
        },
      ],
    });
    expect(resOps.saved).toBe(true);
    const finalFrame1 = mocks.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(finalFrame1.logEntries[finalFrame1.logEntries.length - 1]?.seq).toBeGreaterThan(1);
    const repOps = await coldReplay();
    expect(repOps.data[kRole]).toBeUndefined();
    expect(repOps.data[kBag]?.orderNo).toBe(7);
    expect(deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '').hiddenSheetKeys).toEqual([kRole]);
  });

  it.each<StorageMode>(['native', 'sqlite'])('B 必测：operations + hide + 同名 introduction 混用时正确保存且不少表 [%s]', async (storageMode) => {
    resetState(storageMode);
    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          sheet_old_a: makeSheet('sheet_old_a', '甲表', [['1', '旧甲', 'old']], { storageMode }),
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '水', '1']], { storageMode }),
        }),
      },
    }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));

    mocks.scopeContainer = { existing: 'scope_before' };
    mocks.guideContainer = { existing: 'guide_before' };
    const scopeBefore = JSON.stringify(mocks.scopeContainer);
    const guideBefore = JSON.stringify(mocks.guideContainer);

    const base = (await coldReplay()).data;
    const updatedBag = makeSheet('sheet_bag', '背包', [['1', '水', '1']], { orderNo: 9, storageMode });
    const newA = makeSheet('sheet_new_a', '甲表', [['1', '新甲', 'new']], { storageMode });
    const res = await commitCurrentFloorTemplateChanges_ACU({
      guideData: makeTemplate({ sheet_bag: updatedBag, sheet_new_a: newA }),
      storageMode,
      targetMessageIndex: 1,
      syncTemplateScope: true,
      templateSource: makeTemplate({ sheet_bag: updatedBag, sheet_new_a: newA }),
      sheetChanges: [
        { kind: 'hide', sheetKey: 'sheet_old_a', sheetData: base.sheet_old_a },
        { kind: 'introduction', sheetKey: 'sheet_new_a', sheetData: newA, excludedHiddenSheetKeys: ['sheet_old_a'] },
        {
          kind: 'operations',
          sheetKey: 'sheet_bag',
          targetSheetData: updatedBag,
          operations: [{ kind: 'meta_update', sheetKey: 'sheet_bag', meta: { orderNo: 9 } }],
        },
      ],
    });

    expect(res.saved, `expected save to succeed: ${res.error}`).toBe(true);
    expect(mocks.saveChatStrict).toHaveBeenCalledTimes(1);

    const rep = await coldReplay();
    const activeKeys = Object.keys(rep.data).filter(k => k.startsWith('sheet_')).sort();
    expect(activeKeys).toEqual(['sheet_bag', 'sheet_new_a']);
    expect(activeKeys).toHaveLength(2);
    expect(rep.data.sheet_new_a?.name).toBe('甲表');
    expect(rep.data.sheet_new_a?.content).toEqual([['row_id', '名称', '详情'], ['1', '新甲', 'new']]);
    expect(rep.data.sheet_bag?.orderNo).toBe(9);
    expect(rep.data.sheet_bag?.content).toEqual([['row_id', '名称', '详情'], ['1', '水', '1']]);

    const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(lc.hiddenSheetKeys).toEqual(['sheet_old_a']);
    expect(lc.statusBySheetKey.sheet_old_a?.status).toBe('hidden');
    expect(lc.statusBySheetKey.sheet_old_a?.restoreSourceData?.content).toEqual([['row_id', '名称', '详情'], ['1', '旧甲', 'old']]);

    expect(JSON.stringify(mocks.guideContainer)).not.toBe(guideBefore);
    expect(Object.keys(mocks.guideContainer?.tags?.['']?.data || {}).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_bag', 'sheet_new_a']);
    expect(JSON.stringify(mocks.scopeContainer)).not.toBe(scopeBefore);
    const scopeTemplateObj = JSON.parse(mocks.scopeContainer?.template?.['']?.templateStr || '{}');
    expect(Object.keys(scopeTemplateObj).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_bag', 'sheet_new_a']);

    // 通过真实提交入口隐藏 sheet_new_a 并显式恢复旧隐藏表 sheet_old_a，确认“旧甲”行可完整取回
    const restoredOldGuide = makeTemplate({
      sheet_bag: updatedBag,
      sheet_old_a: makeSheet('sheet_old_a', '甲表', [], { storageMode }),
    });
    const restoreRes = await commitCurrentFloorTemplateChanges_ACU({
      guideData: restoredOldGuide,
      storageMode,
      targetMessageIndex: 1,
      syncTemplateScope: true,
      templateSource: restoredOldGuide,
      sheetChanges: [
        { kind: 'hide', sheetKey: 'sheet_new_a', sheetData: rep.data.sheet_new_a },
        { kind: 'reveal', sheetKey: 'sheet_old_a', sheetData: makeSheet('sheet_old_a', '甲表', [], { storageMode }) },
      ],
    });
    expect(restoreRes.saved, `restore sheet_old_a failed: ${restoreRes.error}`).toBe(true);
    const repRestored = await coldReplay();
    expect(Object.keys(repRestored.data).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_bag', 'sheet_old_a']);
    expect(repRestored.data.sheet_old_a?.name).toBe('甲表');
    expect(repRestored.data.sheet_old_a?.content).toEqual([['row_id', '名称', '详情'], ['1', '旧甲', 'old']]);
  });

  describe.each<StorageMode>(['native', 'sqlite'])('B 必测：人为故障拦截与零副作用 [%s]', (storageMode) => {
    const setupBase = () => {
      resetState(storageMode);
      mocks.chat.push(makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            sheet_hero: makeSheet('sheet_hero', '英雄表', [['1', '亚瑟', '骑士']], { orderNo: 0, storageMode }),
            sheet_bag: makeSheet('sheet_bag', '背包', [['1', '药水', 'x1']], { orderNo: 1, storageMode }),
          }),
        },
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 11,
            reason: 'schema_change',
            sheetKey: 'sheet_hidden_note',
            data: makeSheet('sheet_hidden_note', '隐藏笔记', [['1', '秘密', 's1']], { storageMode }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        }],
      }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));
      mocks.scopeContainer = { mark: 'scope_init' };
      mocks.guideContainer = { mark: 'guide_init' };
    };

    const runRenameCommit = async (useExistingCache = false) => {
      const base = useExistingCache
        ? (await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', { updateRuntimeState: false }))!.data
        : (await coldReplay()).data;
      const renamedHero = JSON.parse(JSON.stringify(base.sheet_hero));
      renamedHero.name = '主角表';
      if (storageMode === 'sqlite') renamedHero.sourceData.ddl = generateDDL(renamedHero, 'sheet_hero');
      const guide = makeTemplate({ sheet_hero: renamedHero, sheet_bag: base.sheet_bag });
      return commitCurrentFloorTemplateChanges_ACU({
        guideData: guide,
        storageMode,
        targetMessageIndex: 1,
        syncTemplateScope: true,
        templateSource: guide,
        sheetChanges: [{ kind: 'rebase', sheetKey: 'sheet_hero', sheetData: renamedHero }],
      });
    };

    it('人为少一张表 → 拒绝保存、零变化、不调用保存', async () => {
      setupBase();
      const chatBefore = JSON.stringify(mocks.chat);
      const scopeBefore = JSON.stringify(mocks.scopeContainer);
      const guideBefore = JSON.stringify(mocks.guideContainer);
      mocks.candidateReplayTap = (result) => {
        const cloned = JSON.parse(JSON.stringify(result));
        delete cloned.data.sheet_bag;
        return cloned;
      };
      const res = await runRenameCommit(true);
      expect(res.saved).toBe(false);
      expect(res.error || '').toContain('背包');
      expect(res.error || '').toContain('未写入');
      expect(res.error || '').not.toContain('终止');
      expect(mocks.saveChatStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(mocks.chat)).toBe(chatBefore);
      expect(JSON.stringify(mocks.scopeContainer)).toBe(scopeBefore);
      expect(JSON.stringify(mocks.guideContainer)).toBe(guideBefore);
    });

    it('人为错名 → 拒绝保存、零变化、不调用保存', async () => {
      setupBase();
      const chatBefore = JSON.stringify(mocks.chat);
      const scopeBefore = JSON.stringify(mocks.scopeContainer);
      const guideBefore = JSON.stringify(mocks.guideContainer);
      mocks.candidateReplayTap = (result) => {
        const cloned = JSON.parse(JSON.stringify(result));
        cloned.data.sheet_hero.name = '被篡改的表名';
        return cloned;
      };
      const res = await runRenameCommit();
      expect(res.saved).toBe(false);
      expect(res.error || '').toContain('主角表');
      expect(res.error || '').toContain('未写入');
      expect(res.error || '').not.toContain('终止');
      expect(mocks.saveChatStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(mocks.chat)).toBe(chatBefore);
      expect(JSON.stringify(mocks.scopeContainer)).toBe(scopeBefore);
      expect(JSON.stringify(mocks.guideContainer)).toBe(guideBefore);
    });

    it('人为丢行 → 拒绝保存、零变化、不调用保存', async () => {
      setupBase();
      const chatBefore = JSON.stringify(mocks.chat);
      const scopeBefore = JSON.stringify(mocks.scopeContainer);
      const guideBefore = JSON.stringify(mocks.guideContainer);
      mocks.candidateReplayTap = (result) => {
        const cloned = JSON.parse(JSON.stringify(result));
        cloned.data.sheet_hero.content = [cloned.data.sheet_hero.content[0]];
        return cloned;
      };
      const res = await runRenameCommit();
      expect(res.saved).toBe(false);
      expect(res.error || '').toContain('主角表');
      expect(res.error || '').toContain('未写入');
      expect(res.error || '').not.toContain('终止');
      expect(mocks.saveChatStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(mocks.chat)).toBe(chatBefore);
      expect(JSON.stringify(mocks.scopeContainer)).toBe(scopeBefore);
      expect(JSON.stringify(mocks.guideContainer)).toBe(guideBefore);
    });

    it('人为隐藏表丢失 → 拒绝保存、零变化、不调用保存', async () => {
      setupBase();
      const chatBefore = JSON.stringify(mocks.chat);
      const scopeBefore = JSON.stringify(mocks.scopeContainer);
      const guideBefore = JSON.stringify(mocks.guideContainer);
      mocks.candidateLifecycleTap = (result, chatArg) => {
        if (chatArg === mocks.chat) return result;
        const cloned = JSON.parse(JSON.stringify(result));
        cloned.hiddenSheetKeys = [];
        delete cloned.statusBySheetKey.sheet_hidden_note;
        return cloned;
      };
      const res = await runRenameCommit();
      expect(res.saved).toBe(false);
      expect(res.error || '').toContain('隐藏笔记');
      expect(res.error || '').toContain('未写入');
      expect(res.error || '').not.toContain('终止');
      expect(mocks.saveChatStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(mocks.chat)).toBe(chatBefore);
      expect(JSON.stringify(mocks.scopeContainer)).toBe(scopeBefore);
      expect(JSON.stringify(mocks.guideContainer)).toBe(guideBefore);
    });

    it('候选回放前后：真实聊天、运行时状态和回放缓存均不变', async () => {
      setupBase();
      // 预热真实聊天回放缓存与运行时状态
      const warm = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', { updateRuntimeState: false });
      expect(warm).not.toBeNull();
      const runtimeBefore = JSON.stringify(stateManager.independentTableStates_ACU);
      const chatBefore = JSON.stringify(mocks.chat);

      mocks.candidateReplayTap = (result) => {
        const cloned = JSON.parse(JSON.stringify(result));
        delete cloned.data.sheet_bag;
        return cloned;
      };
      const res = await runRenameCommit(true);
      expect(res.saved).toBe(false);
      expect(JSON.stringify(mocks.chat)).toBe(chatBefore);
      expect(JSON.stringify(stateManager.independentTableStates_ACU)).toBe(runtimeBefore);

      // 真实聊天回放缓存仍完整命中，未被候选回放污染或清空
      mocks.candidateReplayTap = null;
      const afterHit = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', { updateRuntimeState: false });
      expect(afterHit?.metrics?.replayReuseCount).toBe(1);
    });
  });

  describe.each<StorageMode>(['native', 'sqlite'])('B 必测：旧历史兼容不新增误拦 [%s]', (storageMode) => {
    it('旧历史含同名不同键归并：仍可正常保存', async () => {
      resetState(storageMode);
      mocks.chat.push(makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            sheet_legacy_bag: makeSheet('sheet_legacy_bag', '背包', [['1', '旧药水', 'x1']], { orderNo: 0, storageMode }),
            sheet_bag: makeSheet('sheet_bag', '背包', [['2', '新药水', 'x2']], { orderNo: 1, storageMode }),
          }),
        },
      }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));

      const res = await switchTemplate(makeTemplate({
        sheet_bag: makeSheet('sheet_bag', '背包', [], { headers: ['row_id', '名称', '详情', '备注'], orderNo: 0, storageMode }),
      }), 'compat_same_name_merge');
      expect(res.saved).toBe(true);
      const rep = await coldReplay();
      const bagKey = Object.keys(rep.data).find(k => k.startsWith('sheet_') && rep.data[k]?.name === '背包')!;
      expect(rep.data[bagKey].content.slice(1).map((r: any) => r[0]).sort()).toEqual(['1', '2']);
    });

    it('旧历史含行标识修补（缺失/空 row_id）：仍可正常保存', async () => {
      resetState(storageMode);
      mocks.chat.push(makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            sheet_bag: makeSheet('sheet_bag', '背包', [['', '无ID药水', 'x1'], ['2', '干粮', 'x2']], { orderNo: 0, storageMode }),
          }),
        },
      }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));

      const res = await switchTemplate(makeTemplate({
        sheet_bag: makeSheet('sheet_bag', '行囊', [], { tableAliases: ['背包'], orderNo: 0, storageMode }),
      }), 'compat_row_id_repair');
      expect(res.saved).toBe(true);
      const rep = await coldReplay();
      expect(rep.data.sheet_bag?.name).toBe('行囊');
      expect(rep.data.sheet_bag?.content.slice(1).length).toBeGreaterThanOrEqual(2);
    });

    it('旧历史含收敛补锚（provisional temporary_sheet_anchor）：仍可正常收敛并保存', async () => {
      resetState(storageMode);
      const bagSheet = makeSheet('sheet_bag', '背包', [['1', '药水', 'x1']], { orderNo: 0, storageMode });
      const taskSheet = makeSheet('sheet_task', '任务表', [], { orderNo: 1, storageMode });
      const tpl = makeTemplate({ sheet_bag: makeSheet('sheet_bag', '背包', [], { orderNo: 0, storageMode }), sheet_task: taskSheet });
      mocks.globalTemplateStr = JSON.stringify(tpl);

      const tableName = storageMode === 'sqlite' ? (parseDDLTableName(taskSheet.sourceData.ddl) || 'renwubiao') : 'renwubiao';
      const cols = storageMode === 'sqlite' ? parseDDLColumnNames(taskSheet.sourceData.ddl) : ['row_id', '名称', '详情'];
      mocks.chat.push(
        makeAiMsg({
          checkpoint: {
            kind: 'full',
            createdAt: 10,
            reason: 'init',
            data: makeTemplate({ sheet_bag: bagSheet }),
          },
        }, 'AI 0'),
        makeAiMsg({
          logEntries: [{
            seq: 1,
            entryId: 'e_anchor',
            createdAt: 15,
            source: 'manual_fill',
            targetMessageIndex: 1,
            aiFloor: 2,
            filledSheetKeys: ['sheet_task'],
            changedSheetKeys: ['sheet_task'],
            groupKeys: [],
            operations: [{
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_task',
              tableName,
              reason: 'system',
              statements: [`INSERT INTO ${tableName} (${cols.join(', ')}) VALUES (1, '补锚任务', 'ok')`],
            }],
          }],
        }, 'AI 1'),
        makeAiMsg(undefined, 'AI 2'),
      );

      const res = await switchTemplate(makeTemplate({
        sheet_bag: makeSheet('sheet_bag', '背包', [], { headers: ['row_id', '名称', '详情', '重量'], orderNo: 0, storageMode }),
        sheet_task: taskSheet,
      }), 'compat_convergence');
      expect(res.saved).toBe(true);
      const rep = await coldReplay();
      expect(rep.data.sheet_task?.content.slice(1).map((r: any) => r[0])).toEqual(['1']);
      expect(rep.data.sheet_bag?.content[0]).toEqual(['row_id', '名称', '详情', '重量']);
    });

    it('旧历史含过渡根（spv79TransitionCheckpoint）：仍可正常保存', async () => {
      resetState(storageMode);
      const transitionData = makeTemplate({
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '过渡药水', 'x1']], { orderNo: 0, storageMode }),
      });
      mocks.chat.push({
        is_user: false,
        mes: 'AI 0',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            spv79TransitionCheckpoint: {
              version: 1,
              kind: 'spv79_duplicate_row_id_transition',
              createdAt: 10,
              cutoff: { messageIndex: 0, seq: 0, operationIndex: 0 },
              data: transitionData,
            },
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 5, reason: 'init', data: transitionData },
              logEntries: [],
            },
          },
        },
      }, makeAiMsg(undefined, 'AI 1'));

      const res = await switchTemplate(makeTemplate({
        sheet_bag: makeSheet('sheet_bag', '储物袋', [], { tableAliases: ['背包'], orderNo: 0, storageMode }),
      }), 'compat_transition_root');
      expect(res.saved).toBe(true);
      const rep = await coldReplay();
      expect(rep.data.sheet_bag?.name).toBe('储物袋');
      expect(rep.data.sheet_bag?.content.slice(1)).toEqual([['1', '过渡药水', 'x1']]);
    });

    it('旧历史含隐藏表缺恢复数据：仍可正常保存', async () => {
      resetState(storageMode);
      mocks.chat.push(makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            sheet_bag: makeSheet('sheet_bag', '背包', [['1', '水', 'x1']], { orderNo: 0, storageMode }),
          }),
        },
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 11,
            reason: 'schema_change',
            sheetKey: 'sheet_missing_restore',
            // 故意省略 restoreSourceData 的典型旧隐藏表（无 data / 无数据行）
            data: makeSheet('sheet_missing_restore', '旧空隐表', [], { storageMode }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        }],
      }, 'AI 0'), makeAiMsg(undefined, 'AI 1'));
      // 模拟生命周期缺少 restoreSourceData（例如早期历史无有效 restoreSourceData）
      const origTap = mocks.candidateLifecycleTap;
      mocks.candidateLifecycleTap = (result) => {
        const entry = result.statusBySheetKey?.sheet_missing_restore;
        if (entry?.status === 'hidden') delete entry.restoreSourceData;
        return result;
      };
      try {
        const base = (await coldReplay()).data;
        const renamedBag = JSON.parse(JSON.stringify(base.sheet_bag));
        renamedBag.name = '行囊';
        if (storageMode === 'sqlite') renamedBag.sourceData.ddl = generateDDL(renamedBag, 'sheet_bag');
        const res = await commitCurrentFloorTemplateChanges_ACU({
          guideData: makeTemplate({ sheet_bag: renamedBag }),
          storageMode,
          targetMessageIndex: 1,
          sheetChanges: [{ kind: 'rebase', sheetKey: 'sheet_bag', sheetData: renamedBag }],
        });
        expect(res.saved).toBe(true);
      } finally {
        mocks.candidateLifecycleTap = origTap;
      }
    });
  });

  it('目标表自己有坏记录时仍被拦截且零写入', async () => {
    resetState('sqlite');
    const kPerson = buildStableSheetKeyCandidate_ACU('人物表')!;
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            sheet_bag: makeSheet('sheet_bag', '背包', [['1', '水', '1']], { storageMode: 'sqlite' }),
          }),
        },
        logEntries: [{
          seq: 1,
          createdAt: 15,
          source: 'manual_edit',
          filledSheetKeys: [],
          changedSheetKeys: [],
          groupKeys: [],
          operations: [{ kind: 'sql_sheet_batch', sheetKey: kPerson, tableName: 'renwubiao', statements: 'CORRUPT_NOT_ARRAY' }],
        }],
      }, 'AI 0'),
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 20,
          reason: 'compaction',
          data: makeTemplate({
            sheet_bag: makeSheet('sheet_bag', '背包', [['1', '水', '1']], { storageMode: 'sqlite' }),
          }),
        },
      }, 'AI 1'),
      makeAiMsg(undefined, 'AI 2'),
    );

    const base = (await coldReplay()).data;
    const personSheet = makeSheet(kPerson, '人物表', [], { storageMode: 'sqlite' });
    const res = await commitCurrentFloorTemplateChanges_ACU({
      guideData: makeTemplate({ ...base, [kPerson]: personSheet }),
      storageMode: 'sqlite',
      targetMessageIndex: 2,
      sheetChanges: [{ kind: 'introduction', sheetKey: kPerson, sheetData: personSheet }],
    });
    expect(res.saved).toBe(false);
    expect((res as any).historyBlock?.code).toBe('history_indeterminate');
    expect(mocks.saveChatStrict).not.toHaveBeenCalled();
  });
});
