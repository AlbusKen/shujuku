import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  saveChat: vi.fn().mockResolvedValue(undefined),
  saveChatStrict: vi.fn().mockResolvedValue(undefined),
  chatIdentifier: 'k5-same-floor-seq-chat',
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
import { clearManualRefillIncrementalDataInRange_ACU } from '../../src/service/chat/chat-service';
import {
  clearLiveReplayCache_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import {
  persistTableMutationLogBatchV2_ACU,
  persistTableMutationLogV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { runTableWriteTransaction_ACU } from '../../src/service/table/table-write-transaction';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { generateDDL, parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { resolvePhysicalTableName_ACU } from '../../src/shared/sheet-identity';
import type { StorageMode } from '../../src/shared/table-storage-provider';

function makeSheet(
  sheetKey: string,
  name: string,
  rows: string[][],
  options: { headers?: string[]; orderNo?: number; storageMode?: StorageMode } = {},
) {
  const headers = options.headers ?? ['row_id', '名称', '详情'];
  const sheet: any = {
    uid: sheetKey,
    name,
    content: [headers, ...rows],
    sourceData: {},
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo: options.orderNo ?? 0,
  };
  if (options.storageMode === 'sqlite') {
    sheet.sourceData.ddl = generateDDL(sheet, sheetKey);
  }
  return sheet;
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
  mocks.saveChat.mockReset();
  mocks.saveChat.mockResolvedValue(undefined);
  mocks.saveChatStrict.mockReset();
  mocks.saveChatStrict.mockResolvedValue(undefined);
  mocks.scopeContainer = null;
  mocks.guideContainer = null;
  mocks.globalTemplateStr = '{}';
  for (const k of Object.keys(mocks.configStore)) delete mocks.configStore[k];
  stateManager._set_currentChatFileIdentifier_ACU(mocks.chatIdentifier);
  stateManager.settings_ACU.dataIsolationEnabled = false;
  stateManager.settings_ACU.dataIsolationCode = '';
  stateManager.settings_ACU.storageMode = storageMode;
  stateManager.settings_ACU.retainRecentLayers = 2;
  clearLiveReplayCache_ACU();
}

async function coldReplay() {
  clearLiveReplayCache_ACU();
  return loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
    updateRuntimeState: false,
    compatibilityMode: 'disabled',
  });
}

async function writeOnFloor(sheetKey: string, row: string[], mode: StorageMode, floor: number, tag: string) {
  const rep = await coldReplay();
  const nextData = JSON.parse(JSON.stringify(rep!.data));
  nextData[sheetKey].content.push(row);
  const sheet = nextData[sheetKey];
  const tableName = (mode === 'sqlite' && sheet.sourceData?.ddl ? parseDDLTableName(sheet.sourceData.ddl) : null)
    || resolvePhysicalTableName_ACU(sheet, sheetKey);
  const physicalCols = mode === 'sqlite' && sheet.sourceData?.ddl ? parseDDLColumnNames(sheet.sourceData.ddl) : sheet.content[0];
  const valsSql = row.map((v, i) => (i === 0 ? v : `'${v}'`)).join(', ');
  const op = mode === 'sqlite'
    ? { kind: 'sql_sheet_batch' as const, sheetKey, tableName, reason: 'system' as const, statements: [`INSERT INTO ${tableName} (${physicalCols.join(', ')}) VALUES (${valsSql})`] }
    : { kind: 'row_upsert' as const, sheetKey, rowId: row[0], cells: row };
  return runTableWriteTransaction_ACU(
    { source: 'manual_edit', reason: tag, isolationKey: '', writeSet: [{ kind: 'sheet', sheetKey }] },
    async (tx) => persistTableMutationLogV2_ACU({
      source: 'manual_edit',
      reason: tag,
      targetMessageIndex: floor,
      transactionContext: tx,
      afterData: nextData,
      candidateChangedSheetKeys: [sheetKey],
      operations: [op as any],
    }),
  );
}

describe('B: Same-floor log seq must not precede existing timeline events after manual refill purge', () => {
  for (const mode of ['native', 'sqlite'] as const) {
    it(`(${mode}) 写日志 → 隐藏 → 手动重填删减日志 → 切回模板 → 同楼继续填表 → 再隐藏 → 再恢复，新行始终都在`, async () => {
      resetState(mode);
      const sA = makeSheet('sheet_a', '人物表', [['1', '张三', '初始']], { storageMode: mode, orderNo: 0 });
      const sB = makeSheet('sheet_b', '物品表', [['1', '铁剑', '初始']], { storageMode: mode, orderNo: 1 });
      mocks.chat.push(makeAiMsg({
        checkpoint: { kind: 'full', createdAt: 1000, reason: 'init', data: { mate: { type: 'acu', version: 1 }, sheet_a: sA, sheet_b: sB } },
      }, 'AI_0'));
      mocks.guideContainer = {
        '': {
          mate: { type: 'acu', version: 1 },
          sheet_a: makeSheet('sheet_a', '人物表', [], { storageMode: mode, orderNo: 0 }),
          sheet_b: makeSheet('sheet_b', '物品表', [], { storageMode: mode, orderNo: 1 }),
        },
      };
      mocks.chat.push(makeAiMsg(undefined, 'AI_1'));

      expect((await writeOnFloor('sheet_a', ['2', '李四', 'f1_s1'], mode, 1, 'f1_s1')).saved).toBe(true);
      expect((await writeOnFloor('sheet_b', ['2', '钢盾', 'f1_s2'], mode, 1, 'f1_s2')).saved).toBe(true);

      // 隐藏 sheet_b (afterSeq=2)
      const rHide1 = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({
        mate: { type: 'acu', version: 1 },
        sheet_a: makeSheet('sheet_a', '人物表', [], { storageMode: mode, orderNo: 0 }),
      }), { presetName: 'hide_b', destructiveChangeConfirmed: true, dataMode: 'seed' });
      expect(rHide1.saved).toBe(true);

      // 手动重填删减日志（清空 floor 1 的 logEntries，但保留 sheet_hide@afterSeq=2）
      await clearManualRefillIncrementalDataInRange_ACU([1], ['sheet_a', 'sheet_b']);
      const frameAfterPurge = mocks.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      expect(frameAfterPurge.logEntries).toEqual([]);
      expect(frameAfterPurge.sheetTimelineEvents[0].checkpoint.timeline.afterSeq).toBe(2);

      // 切回模板恢复 sheet_b (afterSeq=2)
      const rReveal1 = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({
        mate: { type: 'acu', version: 1 },
        sheet_a: makeSheet('sheet_a', '人物表', [], { storageMode: mode, orderNo: 0 }),
        sheet_b: makeSheet('sheet_b', '物品表', [], { storageMode: mode, orderNo: 1 }),
      }), { presetName: 'restore_b', destructiveChangeConfirmed: true, dataMode: 'seed' });
      expect(rReveal1.saved, `reveal1 failed: ${rReveal1.error}`).toBe(true);

      // 同楼继续普通填表：新日志 seq 必须 > 2，且不改写旧事件的 afterSeq
      const rFill = await writeOnFloor('sheet_b', ['3', '恢复后新物品', 'MUST_KEEP'], mode, 1, 'fill_after_reveal');
      expect(rFill.saved, `fill after reveal failed: ${rFill.error}`).toBe(true);

      const frameAfterFill = mocks.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      const newLogSeq = frameAfterFill.logEntries[frameAfterFill.logEntries.length - 1].seq;
      expect(newLogSeq).toBeGreaterThan(2);
      // 旧事件序号未被改写
      expect(frameAfterFill.sheetTimelineEvents[0].checkpoint.timeline.afterSeq).toBe(2);
      expect(frameAfterFill.sheetTimelineEvents[1].checkpoint.timeline.afterSeq).toBe(2);

      const repAfterFill = await coldReplay();
      expect(repAfterFill!.data.sheet_b.content.some((r: any[]) => String(r[0]) === '3')).toBe(true);

      // 再隐藏、再恢复，新行始终都在
      const rHide2 = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({
        mate: { type: 'acu', version: 1 },
        sheet_a: makeSheet('sheet_a', '人物表', [], { storageMode: mode, orderNo: 0 }),
      }), { presetName: 'hide_b_2', destructiveChangeConfirmed: true, dataMode: 'seed' });
      expect(rHide2.saved, `hide2 failed: ${rHide2.error}`).toBe(true);

      const rReveal2 = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({
        mate: { type: 'acu', version: 1 },
        sheet_a: makeSheet('sheet_a', '人物表', [], { storageMode: mode, orderNo: 0 }),
        sheet_b: makeSheet('sheet_b', '物品表', [], { storageMode: mode, orderNo: 1 }),
      }), { presetName: 'restore_b_2', destructiveChangeConfirmed: true, dataMode: 'seed' });
      expect(rReveal2.saved, `reveal2 failed: ${rReveal2.error}`).toBe(true);

      const repFinal = await coldReplay();
      expect(repFinal!.data.sheet_b.content.some((r: any[]) => String(r[0]) === '3')).toBe(true);
    });

    it(`(${mode}) 只有隐藏事件、没有切回模板就继续填其他表：新日志排在隐藏事件之后且批次写入同样遵守`, async () => {
      resetState(mode);
      const sA = makeSheet('sheet_a', '人物表', [['1', '张三', '初始']], { storageMode: mode, orderNo: 0 });
      const sB = makeSheet('sheet_b', '物品表', [['1', '铁剑', '初始']], { storageMode: mode, orderNo: 1 });
      mocks.chat.push(makeAiMsg({
        checkpoint: { kind: 'full', createdAt: 1000, reason: 'init', data: { mate: { type: 'acu', version: 1 }, sheet_a: sA, sheet_b: sB } },
      }, 'AI_0'));
      mocks.guideContainer = {
        '': {
          mate: { type: 'acu', version: 1 },
          sheet_a: makeSheet('sheet_a', '人物表', [], { storageMode: mode, orderNo: 0 }),
          sheet_b: makeSheet('sheet_b', '物品表', [], { storageMode: mode, orderNo: 1 }),
        },
      };
      mocks.chat.push(makeAiMsg(undefined, 'AI_1'));

      expect((await writeOnFloor('sheet_a', ['2', '李四', 'f1_s1'], mode, 1, 'f1_s1')).saved).toBe(true);
      expect((await writeOnFloor('sheet_b', ['2', '钢盾', 'f1_s2'], mode, 1, 'f1_s2')).saved).toBe(true);

      // 仅隐藏 sheet_b (afterSeq=2)，不切回模板
      const rHide = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({
        mate: { type: 'acu', version: 1 },
        sheet_a: makeSheet('sheet_a', '人物表', [], { storageMode: mode, orderNo: 0 }),
      }), { presetName: 'hide_b_only', destructiveChangeConfirmed: true, dataMode: 'seed' });
      expect(rHide.saved).toBe(true);

      // 手动重填删减日志
      await clearManualRefillIncrementalDataInRange_ACU([1], ['sheet_a', 'sheet_b']);

      // 不切回模板，直接同楼继续填其他表 sheet_a
      const rFillOther = await writeOnFloor('sheet_a', ['3', '王五', 'other_sheet_new'], mode, 1, 'fill_other_after_hide');
      expect(rFillOther.saved, `fill other sheet failed: ${rFillOther.error}`).toBe(true);

      const frame = mocks.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      expect(frame.logEntries[0].seq).toBeGreaterThan(2);
      const rep1 = await coldReplay();
      expect(rep1!.data.sheet_a.content.some((r: any[]) => String(r[0]) === '3')).toBe(true);
      expect(rep1!.data.sheet_b).toBeUndefined();

      // 再验证 batch 写入同楼也遵守基线
      const nextData = JSON.parse(JSON.stringify(rep1!.data));
      nextData.sheet_a.content.push(['4', '赵六', 'batch_new']);
      const sheetA = nextData.sheet_a;
      const tableNameA = (mode === 'sqlite' && sheetA.sourceData?.ddl ? parseDDLTableName(sheetA.sourceData.ddl) : null)
        || resolvePhysicalTableName_ACU(sheetA, 'sheet_a');
      const colsA = mode === 'sqlite' && sheetA.sourceData?.ddl ? parseDDLColumnNames(sheetA.sourceData.ddl) : sheetA.content[0];
      const batchOp = mode === 'sqlite'
        ? { kind: 'sql_sheet_batch' as const, sheetKey: 'sheet_a', tableName: tableNameA, reason: 'system' as const, statements: [`INSERT INTO ${tableNameA} (${colsA.join(', ')}) VALUES (4, '赵六', 'batch_new')`] }
        : { kind: 'row_upsert' as const, sheetKey: 'sheet_a', rowId: '4', cells: ['4', '赵六', 'batch_new'] };
      const rBatch = await runTableWriteTransaction_ACU(
        { source: 'manual_crud', reason: 'batch_after_hide', isolationKey: '', writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }] },
        async (tx) => persistTableMutationLogBatchV2_ACU({
          source: 'manual_crud',
          afterData: nextData,
          transactionContext: tx,
          targets: [{ targetMessageIndex: 1, changedSheetKeys: ['sheet_a'], operations: [batchOp as any] }],
        }),
      );
      expect(rBatch.saved, `batch write failed: ${rBatch.error}`).toBe(true);
      const rep2 = await coldReplay();
      expect(rep2!.data.sheet_a.content.some((r: any[]) => String(r[0]) === '4')).toBe(true);
    });
  }

  it('旧版已写下 log.seq < 同楼事件 afterSeq 的历史聊天：回放读取结果保持不变，不做追溯修正', async () => {
    resetState('native');
    const sA = makeSheet('sheet_a', '人物表', [['1', '张三', '初始']], { orderNo: 0 });
    const sB = makeSheet('sheet_b', '物品表', [['1', '铁剑', '初始']], { orderNo: 1 });
    // 构造旧版已经写下的「log seq=1 小于同楼 sheet_reveal afterSeq=2」的帧
    mocks.chat.push(makeAiMsg({
      checkpoint: { kind: 'full', createdAt: 1000, reason: 'init', data: { mate: { type: 'acu', version: 1 }, sheet_a: sA, sheet_b: sB } },
    }, 'AI_0'));
    mocks.chat.push(makeAiMsg({
      logEntries: [{
        entryId: 'legacy_seq1',
        seq: 1,
        createdAt: 2000,
        source: 'manual_edit',
        targetMessageIndex: 1,
        aiFloor: 2,
        filledSheetKeys: ['sheet_b'],
        changedSheetKeys: ['sheet_b'],
        groupKeys: [],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '3', cells: ['3', '旧序行', 'before_reveal'] }],
      }],
      sheetTimelineEvents: [
        {
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 1500,
            reason: 'schema_change',
            sheetKey: 'sheet_b',
            data: sB,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 2 },
          },
        },
        {
          ordinal: 1,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 1600,
            reason: 'schema_change',
            sheetKey: 'sheet_b',
            data: sB,
            timeline: { kind: 'sheet_reveal', activateAtMessageIndex: 1, afterSeq: 2 },
          },
        },
      ],
    }, 'AI_1'));

    const rep = await coldReplay();
    expect(rep).not.toBeNull();
    // 严格按原有回放顺序：seq=1 在 afterSeq=2 之前执行，随后 hide/reveal(afterSeq=2) 按其快照生效（不追溯改写旧序）
    expect(rep!.data.sheet_b.content).toEqual([['row_id', '名称', '详情'], ['1', '铁剑', '初始']]);
    // 帧内旧事件未被修改
    expect(mocks.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].seq).toBe(1);
    expect(mocks.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame.sheetTimelineEvents[0].checkpoint.timeline.afterSeq).toBe(2);
  });
});
