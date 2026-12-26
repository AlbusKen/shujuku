/**
 * tests/integration/hidden-sheet-key-collision-and-recovery.test.ts
 *
 * 覆盖 K5 复核阻断修复的端到端回归测试（native 与 sqlite 双模式）：
 * - 4C：同音不同名隐藏表撞键（任务表隐藏 -> 引入人物表 -> 切回任务表 -> 切回人物表）
 * - 同音不同名两表同时在用仍阻断并提示改名
 * - 4A：直接提交 introduction 时派生键撞上较早同名隐藏表 -> 恢复较晚那张
 * - 直接提交 introduction 时表键相同但名称和别名都对不上 -> 不得凭表键直取无关隐藏表
 * - 3A / 3B：协调层排除同名隐藏表后，提交层不得按旧别名唤醒并吞并新表
 * - A3（两种表顺序）：五步换模板切回完整模板（含历史 SQL、去冲突别名、重复导入同模板、双表写入回放、压缩）
 * - 目标表自身存在坏记录仍拦截
 * - 单张旧键隐藏表由新键模板按名恢复，行为不变
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  saveChat: vi.fn().mockResolvedValue(undefined),
  saveChatStrict: vi.fn().mockResolvedValue(undefined),
  chatIdentifier: 'hidden-sheet-collision-recovery-chat',
  isolationKey: '',
  scopeContainer: null as any,
  guideContainer: null as any,
  globalTemplateStr: '{}',
  configStore: {} as Record<string, string>,
}));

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
import { purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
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
import { buildStableSheetKeyCandidate_ACU, resolvePhysicalTableName_ACU } from '../../src/shared/sheet-identity';
import { generateDDL } from '../../src/data/sqlite/schema-mapper';
import type { StorageMode } from '../../src/shared/table-storage-provider';

function makeSheet(
  sheetKey: string,
  name: string,
  rows: string[][],
  options: {
    headers?: string[];
    tableAliases?: string[];
    orderNo?: number;
    withDdl?: boolean;
  } = {},
) {
  const headers = options.headers || ['row_id', '名称', '详情'];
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
  if (options.withDdl) {
    sheet.sourceData.ddl = generateDDL(sheet, sheetKey);
  }
  return sheet;
}

function makeTemplate(sheets: Record<string, any>) {
  return {
    mate: { type: 'chatSheets', version: 1 },
    ...sheets,
  } as any;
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

function resetState(storageMode: StorageMode) {
  vi.clearAllMocks();
  mocks.chat.length = 0;
  mocks.saveChat.mockResolvedValue(undefined);
  mocks.saveChatStrict.mockResolvedValue(undefined);
  mocks.scopeContainer = null;
  mocks.guideContainer = null;
  mocks.globalTemplateStr = '{}';
  for (const key of Object.keys(mocks.configStore)) delete mocks.configStore[key];
  stateManager._set_currentChatFileIdentifier_ACU(mocks.chatIdentifier);
  stateManager.settings_ACU.dataIsolationEnabled = false;
  stateManager.settings_ACU.dataIsolationCode = '';
  stateManager.settings_ACU.storageMode = storageMode;
  stateManager.settings_ACU.retainRecentLayers = 2;
  clearLiveReplayCache_ACU();
}

async function switchTemplate(templateData: any, presetName: string) {
  return applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify(templateData), {
    presetName,
    source: 'test_switch',
    destructiveChangeConfirmed: true,
    dataMode: 'replace',
  });
}

async function writeRowToSheet(
  storageMode: StorageMode,
  sheetKey: string,
  sheetName: string,
  row: [string, string, string],
  targetMessageIndex: number,
) {
  const replayed = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
    updateRuntimeState: false,
    compatibilityMode: 'disabled',
  });
  const afterData = JSON.parse(JSON.stringify(replayed!.data));
  const targetSheet = afterData[sheetKey];
  expect(targetSheet).toBeDefined();
  targetSheet.content.push([...row]);

  const physicalName = resolvePhysicalTableName_ACU(targetSheet, sheetKey);
  const operations: any[] = storageMode === 'sqlite'
    ? [{
      kind: 'sql_sheet_batch',
      sheetKey,
      tableName: physicalName,
      statements: [`INSERT INTO ${physicalName} (row_id, ming_cheng, xiang_qing) VALUES (${Number(row[0])}, '${row[1]}', '${row[2]}');`],
      reason: 'ai_fill',
    }]
    : [{
      kind: 'row_upsert',
      sheetKey,
      rowId: row[0],
      cells: [...row],
    }];

  const res = await runTableWriteTransaction_ACU({
    source: 'ai_fill',
    reason: `write_${sheetName}_${row[0]}`,
    isolationKey: '',
    writeSet: [{ kind: 'row', sheetKey }],
  }, async (tx) => persistTableMutationLogV2_ACU({
    isolationKey: '',
    targetMessageIndex,
    source: 'ai_fill',
    filledSheetKeys: [sheetKey],
    changedSheetKeys: [sheetKey],
    afterData,
    operations,
    transactionContext: tx,
  }));
  expect(res.saved).toBe(true);
}

function assertNoTransientFieldsPersisted(chat: any[]) {
  const serialized = JSON.stringify(chat);
  expect(serialized).not.toContain('excludedHiddenSheetKeys');
}

describe.each(['native', 'sqlite'] as const)('隐藏表撞键与恢复一致性（%s 模式）', (storageMode) => {
  const withDdl = storageMode === 'sqlite';

  beforeEach(() => {
    resetState(storageMode);
  });

  it('4C：同音表名（任务表隐藏后引入人物表）分配新键不串数据，往复切换与双表写入回放均正确', async () => {
    const kTask = buildStableSheetKeyCandidate_ACU('任务表')!;
    const kPerson = buildStableSheetKeyCandidate_ACU('人物表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;
    expect(kTask).toBe(kPerson);

    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: makeTemplate({
          [kTask]: makeSheet(kTask, '任务表', [['1', '击败史莱姆', '主线任务']], { orderNo: 0, withDdl }),
          [kBag]: makeSheet(kBag, '背包', [['1', '药水', 'x1']], { orderNo: 1, withDdl }),
        }),
      },
    }, 'AI 0'));

    // 在任务表隐藏前真实写入一行（sqlite 下产生 tableName='renwubiao' 的 sql_sheet_batch）
    mocks.chat.push(makeAiMsg(undefined, 'AI 1'));
    await writeRowToSheet(storageMode, kTask, '任务表', ['2', '收集草药', '支线任务'], 1);

    // 切模板隐藏任务表
    mocks.chat.push(makeAiMsg(undefined, 'AI 2'));
    const hideRes = await switchTemplate(makeTemplate({
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 0, withDdl }),
    }), 'T_hide_task');
    expect(hideRes.saved).toBe(true);

    // 切模板引入人物表（派生键同为 sheet_ren_wu_biao）
    mocks.chat.push(makeAiMsg(undefined, 'AI 3'));
    const introRes = await switchTemplate(makeTemplate({
      [kPerson]: makeSheet(kPerson, '人物表', [], { orderNo: 0, withDdl }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 1, withDdl }),
    }), 'T_intro_person');
    expect(introRes.saved).toBe(true);
    assertNoTransientFieldsPersisted(mocks.chat);

    clearLiveReplayCache_ACU();
    const afterIntro = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const lcAfterIntro = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');

    const personEntry = Object.entries(afterIntro!.data).find(([k, s]: [string, any]) => k.startsWith('sheet_') && s?.name === '人物表');
    expect(personEntry).toBeDefined();
    const personKey = personEntry![0];
    expect(personKey).not.toBe(kTask);
    expect((personEntry![1] as any).content.slice(1)).toEqual([]);
    // 任务表仍隐藏且数据完整
    expect(lcAfterIntro.hiddenSheetKeys).toContain(kTask);
    expect(lcAfterIntro.statusBySheetKey[kTask]?.restoreSourceData?.name).toBe('任务表');
    expect(lcAfterIntro.statusBySheetKey[kTask]?.restoreSourceData?.content.slice(1)).toEqual([
      ['1', '击败史莱姆', '主线任务'],
      ['2', '收集草药', '支线任务'],
    ]);

    // 给人物表写入一行自己的数据
    mocks.chat.push(makeAiMsg(undefined, 'AI 4'));
    await writeRowToSheet(storageMode, personKey, '人物表', ['1', '爱丽丝', '法师'], 4);

    // 切回任务表（隐藏人物表）-> 恢复任务表原数据
    mocks.chat.push(makeAiMsg(undefined, 'AI 5'));
    const backToTask = await switchTemplate(makeTemplate({
      [kTask]: makeSheet(kTask, '任务表', [], { orderNo: 0, withDdl }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 1, withDdl }),
    }), 'T_back_task');
    expect(backToTask.saved).toBe(true);
    clearLiveReplayCache_ACU();
    const replayTask = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayTask!.data[kTask]?.name).toBe('任务表');
    expect(replayTask!.data[kTask]?.content.slice(1)).toEqual([
      ['1', '击败史莱姆', '主线任务'],
      ['2', '收集草药', '支线任务'],
    ]);

    // 再切回人物表 -> 恢复人物表自己的数据
    mocks.chat.push(makeAiMsg(undefined, 'AI 6'));
    const backToPerson = await switchTemplate(makeTemplate({
      [kPerson]: makeSheet(kPerson, '人物表', [], { orderNo: 0, withDdl }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 1, withDdl }),
    }), 'T_back_person');
    expect(backToPerson.saved).toBe(true);
    clearLiveReplayCache_ACU();
    const replayPerson = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayPerson!.data[personKey]?.name).toBe('人物表');
    expect(replayPerson!.data[personKey]?.content.slice(1)).toEqual([
      ['1', '爱丽丝', '法师'],
    ]);
    assertNoTransientFieldsPersisted(mocks.chat);
  });

  it('同音不同名两张表同时在用（任务表 + 人物表）：native 可保存且两表独立不串，sqlite 阻断并提示改名', async () => {
    const kTask = buildStableSheetKeyCandidate_ACU('任务表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            [kTask]: makeSheet(kTask, '任务表', [['1', '任务1', '主线']], { orderNo: 0, withDdl }),
            [kBag]: makeSheet(kBag, '背包', [['1', '药水', 'x1']], { orderNo: 1, withDdl }),
          }),
        },
      }, 'AI 0'),
      makeAiMsg(undefined, 'AI 1'),
    );

    const res = await switchTemplate(makeTemplate({
      [kTask]: makeSheet(kTask, '任务表', [], { orderNo: 0, withDdl }),
      sheet_tpl_person: makeSheet('sheet_tpl_person', '人物表', [], { orderNo: 1, withDdl }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 2, withDdl }),
    }), 'T_homophone_active');

    if (storageMode === 'native') {
      expect(res.saved).toBe(true);
      clearLiveReplayCache_ACU();
      const replay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      const personKey = Object.keys(replay!.data).find(k => k.startsWith('sheet_') && replay!.data[k]?.name === '人物表')!;
      expect(personKey).toBeDefined();
      expect(personKey).not.toBe(kTask);
      expect(replay!.data[kTask]?.name).toBe('任务表');
      expect(replay!.data[kTask]?.content.slice(1)).toEqual([['1', '任务1', '主线']]);
      expect(replay!.data[personKey]?.content.slice(1)).toEqual([]);
    } else {
      expect(res.saved).toBe(false);
      expect(`${res.error || ''} ${(res.blockers || []).join(' ')}`).toMatch(/拼音相同|重命名|物理表名冲突|不能共享同一 key/);
    }
  });

  it('4A：直接提交 introduction 命中较早同名隐藏表的派生键时，恢复较晚隐藏的那张且较早那张不变', async () => {
    const kRole = buildStableSheetKeyCandidate_ACU('角色表')!;
    const kPerson = buildStableSheetKeyCandidate_ACU('人物表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;

    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            [kBag]: makeSheet(kBag, '背包', [['1', '水', '1']], { orderNo: 0, withDdl }),
          }),
        },
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 11,
              reason: 'schema_change',
              sheetKey: kRole,
              data: makeSheet(kRole, '角色表', [['1', '早隐角色表', 'early']], { orderNo: 0, withDdl }),
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 12,
              reason: 'schema_change',
              sheetKey: kPerson,
              data: makeSheet(kPerson, '角色表', [['1', '晚隐角色表', 'late']], { orderNo: 0, withDdl }),
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 0'),
      makeAiMsg(undefined, 'AI 1'),
    );

    const base = (await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', { updateRuntimeState: false }))!.data;
    const targetRole = makeSheet(kRole, '角色表', [], { orderNo: 0, withDdl });
    const res = await commitCurrentFloorTemplateChanges_ACU({
      guideData: makeTemplate({ ...base, [kRole]: targetRole }),
      storageMode,
      reason: 'test_4a_direct_intro',
      targetMessageIndex: 1,
      sheetChanges: [{ kind: 'introduction', sheetKey: kRole, sheetData: targetRole }],
    });
    expect(res.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');

    expect(replayed!.data[kPerson]?.name).toBe('角色表');
    expect(replayed!.data[kPerson]?.content.slice(1)).toEqual([['1', '晚隐角色表', 'late']]);
    expect(replayed!.data[kRole]).toBeUndefined();
    expect(lc.hiddenSheetKeys).toEqual([kRole]);
    expect(lc.statusBySheetKey[kRole]?.restoreSourceData?.content.slice(1)).toEqual([['1', '早隐角色表', 'early']]);
  });

  it('直接提交 introduction 时表键相同但名称和别名都对不上，不得把无关隐藏表灌进新表', async () => {
    const kTask = buildStableSheetKeyCandidate_ACU('任务表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            [kBag]: makeSheet(kBag, '背包', [['1', '水', '1']], { orderNo: 0, withDdl }),
          }),
        },
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 11,
              reason: 'schema_change',
              sheetKey: kTask,
              data: makeSheet(kTask, '任务表', [['1', '任务绝密行', 'task']], { orderNo: 0, withDdl }),
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 0'),
      makeAiMsg(undefined, 'AI 1'),
    );

    const base = (await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', { updateRuntimeState: false }))!.data;
    const personSheet = makeSheet(kTask, '人物表', [], { orderNo: 0, withDdl });
    const res = await commitCurrentFloorTemplateChanges_ACU({
      guideData: makeTemplate({ ...base, [kTask]: personSheet }),
      storageMode,
      reason: 'test_direct_intro_wrong_name_same_key',
      targetMessageIndex: 1,
      sheetChanges: [{ kind: 'introduction', sheetKey: kTask, sheetData: personSheet }],
    });

    expect(res.saved).toBe(false);
    clearLiveReplayCache_ACU();
    const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(lc.hiddenSheetKeys).toEqual([kTask]);
    expect(lc.statusBySheetKey[kTask]?.restoreSourceData?.name).toBe('任务表');
    expect(lc.statusBySheetKey[kTask]?.restoreSourceData?.content.slice(1)).toEqual([['1', '任务绝密行', 'task']]);
  });

  it('3A：两张同名隐藏表（早隐带别名人物表），模板同时含角色表与人物表时互不串表，双表写入后回放不串', async () => {
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            sheet_bag: makeSheet('sheet_bag', '背包', [['1', '盐', '1']], { orderNo: 0, withDdl }),
          }),
        },
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 11,
              reason: 'schema_change',
              sheetKey: 'sheet_legacy_1',
              data: makeSheet('sheet_legacy_1', '角色表', [['1', '原人物表数据', 'p1']], { tableAliases: ['人物表'], orderNo: 0, withDdl }),
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 12,
              reason: 'schema_change',
              sheetKey: 'sheet_legacy_2',
              data: makeSheet('sheet_legacy_2', '角色表', [['1', '晚角色表数据', 'r2']], { orderNo: 0, withDdl }),
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 0'),
      makeAiMsg(undefined, 'AI 1'),
    );

    const res = await switchTemplate(makeTemplate({
      sheet_tpl_role: makeSheet('sheet_tpl_role', '角色表', [], { orderNo: 0, withDdl }),
      sheet_tpl_person: makeSheet('sheet_tpl_person', '人物表', [], { orderNo: 1, withDdl }),
      sheet_bag: makeSheet('sheet_bag', '背包', [], { orderNo: 2, withDdl }),
    }), 'T_3A');
    expect(res.saved).toBe(true);
    assertNoTransientFieldsPersisted(mocks.chat);

    clearLiveReplayCache_ACU();
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');

    expect(replayed!.data.sheet_legacy_2?.name).toBe('角色表');
    expect(replayed!.data.sheet_legacy_2?.content.slice(1)).toEqual([['1', '晚角色表数据', 'r2']]);
    const personEntry = Object.entries(replayed!.data).find(([k, s]: [string, any]) => k.startsWith('sheet_') && s?.name === '人物表');
    expect(personEntry).toBeDefined();
    const personKey = personEntry![0];
    expect(personKey).not.toBe('sheet_legacy_1');
    expect(personKey).not.toBe('sheet_legacy_2');
    expect((personEntry![1] as any).content.slice(1)).toEqual([]);
    expect(lc.hiddenSheetKeys).toEqual(['sheet_legacy_1']);
    expect(lc.statusBySheetKey.sheet_legacy_1?.restoreSourceData?.content.slice(1)).toEqual([['1', '原人物表数据', 'p1']]);

    // 切换后给两张表各写入一行，再回放，数据不串
    mocks.chat.push(makeAiMsg(undefined, 'AI 2'));
    await writeRowToSheet(storageMode, 'sheet_legacy_2', '角色表', ['2', '新角色行', 'role_new'], 2);
    mocks.chat.push(makeAiMsg(undefined, 'AI 3'));
    await writeRowToSheet(storageMode, personKey, '人物表', ['1', '新人物行', 'person_new'], 3);

    clearLiveReplayCache_ACU();
    const afterWrites = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(afterWrites!.data.sheet_legacy_2?.content.slice(1)).toEqual([
      ['1', '晚角色表数据', 'r2'],
      ['2', '新角色行', 'role_new'],
    ]);
    expect(afterWrites!.data[personKey]?.content.slice(1)).toEqual([
      ['1', '新人物行', 'person_new'],
    ]);
  });

  it('3B：两张同名隐藏表分别带别名旧人物/旧英雄，模板含英雄表与人物表时各自正确，早隐数据完整', async () => {
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            sheet_bag: makeSheet('sheet_bag', '背包', [['1', '盐', '1']], { orderNo: 0, withDdl }),
          }),
        },
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 11,
              reason: 'schema_change',
              sheetKey: 'sheet_legacy_1',
              data: makeSheet('sheet_legacy_1', '角色表', [['1', '旧人物数据', 'old_p']], { tableAliases: ['旧人物'], orderNo: 0, withDdl }),
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 12,
              reason: 'schema_change',
              sheetKey: 'sheet_legacy_2',
              data: makeSheet('sheet_legacy_2', '角色表', [['1', '旧英雄数据', 'old_h']], { tableAliases: ['旧英雄'], orderNo: 0, withDdl }),
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 0'),
      makeAiMsg(undefined, 'AI 1'),
    );

    const res = await switchTemplate(makeTemplate({
      sheet_t1: makeSheet('sheet_t1', '英雄表', [], { tableAliases: ['旧英雄'], orderNo: 0, withDdl }),
      sheet_t2: makeSheet('sheet_t2', '人物表', [], { tableAliases: ['旧人物'], orderNo: 1, withDdl }),
      sheet_bag: makeSheet('sheet_bag', '背包', [], { orderNo: 2, withDdl }),
    }), 'T_3B');
    expect(res.saved).toBe(true);
    assertNoTransientFieldsPersisted(mocks.chat);

    clearLiveReplayCache_ACU();
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');

    expect(replayed!.data.sheet_legacy_2?.name).toBe('英雄表');
    expect(replayed!.data.sheet_legacy_2?.content.slice(1)).toEqual([['1', '旧英雄数据', 'old_h']]);
    const personEntry = Object.entries(replayed!.data).find(([k, s]: [string, any]) => k.startsWith('sheet_') && s?.name === '人物表');
    expect(personEntry).toBeDefined();
    expect(personEntry![0]).not.toBe('sheet_legacy_1');
    expect((personEntry![1] as any).content.slice(1)).toEqual([]);
    expect(lc.hiddenSheetKeys).toEqual(['sheet_legacy_1']);
    expect(lc.statusBySheetKey.sheet_legacy_1?.restoreSourceData?.content.slice(1)).toEqual([['1', '旧人物数据', 'old_p']]);
  });

  it.each([
    { label: '顺序1（角色表, 人物表, 背包）', order: ['role', 'person', 'bag'] as const },
    { label: '顺序2（人物表, 角色表, 背包）', order: ['person', 'role', 'bag'] as const },
  ])('A3 $label：五步换模板切回完整模板、旧SQL可回放、重复导入同模板、双表写入回放与压缩均不丢表不串数据', async ({ order }) => {
    const kRole = buildStableSheetKeyCandidate_ACU('角色表')!;
    const kPerson = buildStableSheetKeyCandidate_ACU('人物表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;

    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 100,
        reason: 'init',
        data: makeTemplate({
          [kRole]: makeSheet(kRole, '角色表', [['1', '早期勇者', '早数据']], { orderNo: 0, withDdl }),
          [kPerson]: makeSheet(kPerson, '人物表', [['1', '后来人物', '晚数据']], { orderNo: 1, withDdl }),
          [kBag]: makeSheet(kBag, '背包', [['1', '回血药', 'x3']], { orderNo: 2, withDdl }),
        }),
      },
    }, 'AI 0'));

    // 改名前给人物表写入一行历史记录（sqlite 下记录为针对 renwubiao 的 sql_sheet_batch）
    mocks.chat.push(makeAiMsg(undefined, 'AI 1'));
    await writeRowToSheet(storageMode, kPerson, '人物表', ['2', '改名前写入', 'sql_before_rename'], 1);

    // T2 隐藏角色表
    mocks.chat.push(makeAiMsg(undefined, 'AI 2'));
    expect((await switchTemplate(makeTemplate({
      [kPerson]: makeSheet(kPerson, '人物表', [], { orderNo: 0, withDdl }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 1, withDdl }),
    }), 'T2')).saved).toBe(true);

    // T3 把人物表改名为角色表（kPerson 现在叫角色表，带旧别名「人物表」）
    mocks.chat.push(makeAiMsg(undefined, 'AI 3'));
    expect((await switchTemplate(makeTemplate({
      [kRole]: makeSheet(kRole, '角色表', [], { tableAliases: ['人物表'], orderNo: 0, withDdl }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 1, withDdl }),
    }), 'T3')).saved).toBe(true);

    // 改名后再写一行历史记录（sqlite 下记录为针对 jiaosebiao 的 sql_sheet_batch）
    mocks.chat.push(makeAiMsg(undefined, 'AI 4'));
    await writeRowToSheet(storageMode, kPerson, '角色表', ['3', '改名后写入', 'sql_after_rename'], 4);

    // T4 隐藏第二张角色表（仅保留背包）
    mocks.chat.push(makeAiMsg(undefined, 'AI 5'));
    expect((await switchTemplate(makeTemplate({
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 0, withDdl }),
    }), 'T4')).saved).toBe(true);

    const buildTemplate5 = () => {
      const defs = {
        role: [kRole, makeSheet(kRole, '角色表', [], { orderNo: order.indexOf('role'), withDdl })] as const,
        person: [kPerson, makeSheet(kPerson, '人物表', [], { orderNo: order.indexOf('person'), withDdl })] as const,
        bag: [kBag, makeSheet(kBag, '背包', [], { orderNo: order.indexOf('bag'), withDdl })] as const,
      };
      return makeTemplate(Object.fromEntries(order.map(k => defs[k])));
    };

    // T5 切回同时含角色表 + 人物表 + 背包的模板
    mocks.chat.push(makeAiMsg(undefined, 'AI 6'));
    const res5 = await switchTemplate(buildTemplate5(), 'T5');
    expect(res5.saved).toBe(true);
    assertNoTransientFieldsPersisted(mocks.chat);

    clearLiveReplayCache_ACU();
    const rep5 = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const lc5 = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    const activeEntries5 = Object.entries(rep5!.data).filter(([k]) => k.startsWith('sheet_'));
    expect(activeEntries5).toHaveLength(3);

    // 角色表恢复的是最近隐藏的 kPerson，保留改名前后全部 3 行历史数据
    expect(rep5!.data[kPerson]?.name).toBe('角色表');
    expect(rep5!.data[kPerson]?.content.slice(1)).toEqual([
      ['1', '后来人物', '晚数据'],
      ['2', '改名前写入', 'sql_before_rename'],
      ['3', '改名后写入', 'sql_after_rename'],
    ]);
    // 人物表是新空表且使用新键
    const personEntry = activeEntries5.find(([, s]: [string, any]) => s?.name === '人物表');
    expect(personEntry).toBeDefined();
    const newPersonKey = personEntry![0];
    expect(newPersonKey).not.toBe(kPerson);
    expect(newPersonKey).not.toBe(kRole);
    expect((personEntry![1] as any).content.slice(1)).toEqual([]);
    // 较早的角色表 kRole 仍隐藏且数据完整
    expect(lc5.hiddenSheetKeys).toEqual([kRole]);
    expect(lc5.statusBySheetKey[kRole]?.restoreSourceData?.content.slice(1)).toEqual([['1', '早期勇者', '早数据']]);

    // E：再次导入同一模板一次 -> 保存成功，三张表和隐藏表都不变
    mocks.chat.push(makeAiMsg(undefined, 'AI 7'));
    const resRepeat = await switchTemplate(buildTemplate5(), 'T5_repeat');
    expect(resRepeat.saved).toBe(true);
    clearLiveReplayCache_ACU();
    const repRepeat = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const lcRepeat = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(Object.keys(repRepeat!.data).filter(k => k.startsWith('sheet_')).sort()).toEqual([kBag, kPerson, newPersonKey].sort());
    expect(repRepeat!.data[kPerson]?.name).toBe('角色表');
    expect(repRepeat!.data[newPersonKey]?.name).toBe('人物表');
    expect(lcRepeat.hiddenSheetKeys).toEqual([kRole]);
    expect(lcRepeat.statusBySheetKey[kRole]?.restoreSourceData?.content.slice(1)).toEqual([['1', '早期勇者', '早数据']]);

    // 切换后给角色表与人物表各写入一行，再回放，数据不串
    mocks.chat.push(makeAiMsg(undefined, 'AI 8'));
    await writeRowToSheet(storageMode, kPerson, '角色表', ['4', '角色新增', 'role_4'], 8);
    mocks.chat.push(makeAiMsg(undefined, 'AI 9'));
    await writeRowToSheet(storageMode, newPersonKey, '人物表', ['1', '人物新增', 'person_1'], 9);

    clearLiveReplayCache_ACU();
    const repAfterWrites = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(repAfterWrites!.data[kPerson]?.content.slice(1)).toEqual([
      ['1', '后来人物', '晚数据'],
      ['2', '改名前写入', 'sql_before_rename'],
      ['3', '改名后写入', 'sql_after_rename'],
      ['4', '角色新增', 'role_4'],
    ]);
    expect(repAfterWrites!.data[newPersonKey]?.content.slice(1)).toEqual([
      ['1', '人物新增', 'person_1'],
    ]);

    // 补足楼层并压缩一次 -> 三张表和隐藏表都不变
    while (mocks.chat.length < 28) {
      mocks.chat.push(makeAiMsg(undefined, `AI ${mocks.chat.length}`));
    }
    await purgeOldLayerData_ACU();
    clearLiveReplayCache_ACU();
    const repAfterCompact = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const lcAfterCompact = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(Object.keys(repAfterCompact!.data).filter(k => k.startsWith('sheet_')).sort()).toEqual([kBag, kPerson, newPersonKey].sort());
    expect(repAfterCompact!.data[kPerson]?.content.slice(1)).toEqual([
      ['1', '后来人物', '晚数据'],
      ['2', '改名前写入', 'sql_before_rename'],
      ['3', '改名后写入', 'sql_after_rename'],
      ['4', '角色新增', 'role_4'],
    ]);
    expect(repAfterCompact!.data[newPersonKey]?.content.slice(1)).toEqual([
      ['1', '人物新增', 'person_1'],
    ]);
    expect(lcAfterCompact.hiddenSheetKeys).toEqual([kRole]);
    expect(lcAfterCompact.statusBySheetKey[kRole]?.restoreSourceData?.content.slice(1)).toEqual([['1', '早期勇者', '早数据']]);
    assertNoTransientFieldsPersisted(mocks.chat);
  });

  it('目标表自己有根前坏记录时仍被拦截，不得当作新空表覆盖', async () => {
    const kPerson = buildStableSheetKeyCandidate_ACU('人物表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;
    // 楼层 0（根前）：包含指向人物表自身的损坏 perSheetCheckpoint
    // 楼层 1（最新 full 根）：仅含背包
    mocks.chat.push(
      makeAiMsg({
        perSheetCheckpoints: {
          [kPerson]: { kind: 'corrupt_sheet_checkpoint', sheetKey: kPerson, data: 'not-an-object' },
        },
      }, 'AI 0'),
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 20,
          reason: 'init',
          data: makeTemplate({
            [kBag]: makeSheet(kBag, '背包', [['1', '火把', 'x1']], { orderNo: 0, withDdl }),
          }),
        },
      }, 'AI 1'),
      makeAiMsg(undefined, 'AI 2'),
    );

    const res = await switchTemplate(makeTemplate({
      [kPerson]: makeSheet(kPerson, '人物表', [], { orderNo: 0, withDdl }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 1, withDdl }),
    }), 'T_corrupt_target');

    expect(res.saved).toBe(false);
    expect(res.error || '').toMatch(/损坏|历史|无法验证|拦截|恢复/);
  });

  it('只有一张旧键隐藏表、模板用新键按名恢复，行为不变', async () => {
    const kBagNew = buildStableSheetKeyCandidate_ACU('背包')!;
    const kRole = buildStableSheetKeyCandidate_ACU('角色表')!;
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            [kRole]: makeSheet(kRole, '角色表', [['1', '主角', '正常']], { orderNo: 0, withDdl }),
          }),
        },
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 11,
              reason: 'schema_change',
              sheetKey: 'sheet_legacy_bag_001',
              data: makeSheet('sheet_legacy_bag_001', '背包', [['1', '旧背包剑', '传说']], { orderNo: 1, withDdl }),
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 0'),
      makeAiMsg(undefined, 'AI 1'),
    );

    const res = await switchTemplate(makeTemplate({
      [kRole]: makeSheet(kRole, '角色表', [], { orderNo: 0, withDdl }),
      [kBagNew]: makeSheet(kBagNew, '背包', [], { orderNo: 1, withDdl }),
    }), 'T_single_legacy_reveal');
    expect(res.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(replayed!.data.sheet_legacy_bag_001?.name).toBe('背包');
    expect(replayed!.data.sheet_legacy_bag_001?.content.slice(1)).toEqual([['1', '旧背包剑', '传说']]);
    expect(replayed!.data[kBagNew]).toBeUndefined();
    expect(lc.hiddenSheetKeys).toEqual([]);
  });

  it('4C 根前 SQL 物理表名重叠：任务表在回放起点前有 renwubiao 的 sql_sheet_batch 时，引入人物表不被误判为旧表', async () => {
    const kTask = buildStableSheetKeyCandidate_ACU('任务表')!;
    const kPerson = buildStableSheetKeyCandidate_ACU('人物表')!;
    const kBag = buildStableSheetKeyCandidate_ACU('背包')!;
    expect(kTask).toBe(kPerson);

    // 楼层 0（根前）：任务表写过物理表名 renwubiao 的 sql_sheet_batch（sqlite 历史证据会按物理名扫描根前帧）
    // 楼层 1（最新 full 根）：仅活跃背包 + 隐藏的任务表
    mocks.chat.push(
      makeAiMsg({
        logEntries: [{
          entryId: 'pre-root-task-sql',
          seq: 1,
          createdAt: 5,
          source: 'ai_fill',
          targetMessageIndex: 0,
          aiFloor: 1,
          filledSheetKeys: [kTask],
          changedSheetKeys: [kTask],
          groupKeys: [],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: kTask,
            tableName: 'renwubiao',
            statements: ["INSERT INTO renwubiao (row_id, ming_cheng, xiang_qing) VALUES (2, '根前任务', '主线');"],
            reason: 'ai_fill',
          }],
        }],
      }, 'AI 0'),
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'init',
          data: makeTemplate({
            [kBag]: makeSheet(kBag, '背包', [['1', '药水', 'x1']], { orderNo: 0, withDdl }),
          }),
        },
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 11,
            reason: 'schema_change',
            sheetKey: kTask,
            data: makeSheet(kTask, '任务表', [['1', '击败史莱姆', '主线'], ['2', '根前任务', '主线']], { orderNo: 0, withDdl }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }, 'AI 1'),
      makeAiMsg(undefined, 'AI 2'),
    );

    const res = await switchTemplate(makeTemplate({
      [kPerson]: makeSheet(kPerson, '人物表', [], { orderNo: 0, withDdl }),
      [kBag]: makeSheet(kBag, '背包', [], { orderNo: 1, withDdl }),
    }), 'T_4c_pre_root_sql');
    expect(res.saved).toBe(true);
    assertNoTransientFieldsPersisted(mocks.chat);

    clearLiveReplayCache_ACU();
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    const personEntry = Object.entries(replayed!.data).find(([k, s]: [string, any]) => k.startsWith('sheet_') && s?.name === '人物表');
    expect(personEntry).toBeDefined();
    expect(personEntry![0]).not.toBe(kTask);
    expect((personEntry![1] as any).content.slice(1)).toEqual([]);
    expect(lc.hiddenSheetKeys).toEqual([kTask]);
    expect(lc.statusBySheetKey[kTask]?.restoreSourceData?.content.slice(1)).toEqual([
      ['1', '击败史莱姆', '主线'],
      ['2', '根前任务', '主线'],
    ]);
  });
});
