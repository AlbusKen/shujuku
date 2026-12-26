import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  saveChat: vi.fn().mockResolvedValue(undefined),
  saveChatStrict: vi.fn().mockResolvedValue(undefined),
  chatIdentifier: 'k5-legacy-batch-compat-chat',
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
import { diagnoseV2PerSheetReadOnly_ACU } from '../../src/service/table/v2-partial-recovery-scan';
import { runTableWriteTransaction_ACU } from '../../src/service/table/table-write-transaction';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { generateDDL, parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { resolvePhysicalTableName_ACU } from '../../src/shared/sheet-identity';
import type { StorageMode } from '../../src/shared/table-storage-provider';

const FIXTURES = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'fixtures/dded8192-legacy-batch-chats.json'), 'utf8'),
);

function makeSheet(
  sheetKey: string,
  name: string,
  rows: string[][],
  options: { headers?: string[]; tableAliases?: string[]; orderNo?: number; storageMode?: StorageMode } = {},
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

function loadFixture(fixtureName: string) {
  const fx = FIXTURES[fixtureName];
  expect(fx, `missing fixture ${fixtureName}`).toBeDefined();
  resetState(fx.storageMode);
  mocks.chat.push(...JSON.parse(JSON.stringify(fx.chat)));
  mocks.guideContainer = JSON.parse(JSON.stringify(fx.guideContainer));
  mocks.scopeContainer = JSON.parse(JSON.stringify(fx.scopeContainer));
  return fx;
}

async function coldReplay(compatMode: 'apply' | 'disabled' = 'disabled') {
  clearLiveReplayCache_ACU();
  return loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
    updateRuntimeState: false,
    compatibilityMode: compatMode,
  });
}

async function writeRowOnFloor(sheetKey: string, row: string[], storageMode: StorageMode, floor: number, label: string) {
  const rep = await coldReplay('disabled');
  expect(rep?.data?.[sheetKey], `sheet ${sheetKey} missing before write`).toBeDefined();
  const nextData = JSON.parse(JSON.stringify(rep!.data));
  const sheet = nextData[sheetKey];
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
  return runTableWriteTransaction_ACU(
    { source: 'manual_edit', reason: label, isolationKey: '', writeSet: [{ kind: 'sheet', sheetKey }] },
    async (tx) => persistTableMutationLogV2_ACU({
      source: 'manual_edit',
      reason: label,
      targetMessageIndex: floor,
      transactionContext: tx,
      afterData: nextData,
      candidateChangedSheetKeys: [sheetKey],
      operations: [operation as any],
    }),
  );
}

describe('A: Legacy dded8192 batch compatibility & explicit commitBatchId', () => {
  const fixtureNames = Object.keys(FIXTURES);

  for (const fixtureName of fixtureNames) {
    it(`旧聊天 ${fixtureName} 读出与 dded8192 完全一致，并可继续填表、切模板、压缩`, async () => {
      const fx = loadFixture(fixtureName);
      const mode: StorageMode = fx.storageMode;

      const rep = await coldReplay('disabled');
      expect(rep).not.toBeNull();
      const actualKeys = Object.keys(rep!.data).filter(k => k.startsWith('sheet_')).sort();
      expect(actualKeys).toEqual(fx.expected.keys);
      for (const key of fx.expected.keys) {
        expect(rep!.data[key].name).toBe(fx.expected.names[key]);
        expect(rep!.data[key].content).toEqual(fx.expected.rows[key]);
      }

      const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
      expect(lc.activeSheetKeys).toEqual(fx.lifecycleActive);
      expect(lc.hiddenSheetKeys).toEqual(fx.lifecycleHidden);

      const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: mocks.chat, isolationKey: '' });
      expect(diag.partialSheetKeys).toEqual([]);
      expect(diag.noTrustedDataSheetKeys).toEqual([]);

      // 继续填表
      const fillFloor = mocks.chat.length;
      mocks.chat.push(makeAiMsg(undefined, 'AI_post_upgrade_fill'));
      const firstKey = actualKeys[0];
      const wRes = await writeRowOnFloor(firstKey, ['999', '升级后新行', 'ok'], mode, fillFloor, 'post_upgrade_fill');
      expect(wRes.saved, `继续填表失败: ${wRes.error}`).toBe(true);
      const repAfterFill = await coldReplay('disabled');
      expect(repAfterFill!.data[firstKey].content.some((r: any[]) => String(r[0]) === '999')).toBe(true);

      // 切换模板（新增一张表并保留旧表）
      const newTpl: any = {
        mate: { type: 'acu', version: 1 },
        [firstKey]: makeSheet(firstKey, repAfterFill!.data[firstKey].name, [], { storageMode: mode, orderNo: 0 }),
        sheet_extra_after_upgrade: makeSheet('sheet_extra_after_upgrade', '新增扩展表', [], { storageMode: mode, orderNo: 1 }),
      };
      const swRes = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify(newTpl), {
        presetName: 'upgrade_switch',
        destructiveChangeConfirmed: true,
        dataMode: 'seed',
      });
      expect(swRes.saved, `升级后切模板失败: ${swRes.error}`).toBe(true);

      // 压缩并再次回放
      mocks.chat.push(makeAiMsg(undefined, 'AI_pad_1'), makeAiMsg(undefined, 'AI_pad_2'), makeAiMsg(undefined, 'AI_pad_3'));
      await purgeOldLayerData_ACU();
      const repAfterCompact = await coldReplay('disabled');
      expect(repAfterCompact).not.toBeNull();
      expect(repAfterCompact!.data[firstKey].content.some((r: any[]) => String(r[0]) === '999')).toBe(true);
      const extraSheet = Object.values(repAfterCompact!.data).find((s: any) => s && typeof s === 'object' && s.name === '新增扩展表') as any;
      expect(extraSheet?.name).toBe('新增扩展表');
    });
  }

  for (const mode of ['native', 'sqlite'] as const) {
    it(`旧聊天上再执行新批次互换表名 (${mode})：新旧两种记录并存且回放正确`, async () => {
      const fx = loadFixture(`swap_${mode}_nocompact`);
      const existingKey = fx.expected.keys[0];
      const rep0 = await coldReplay('disabled');
      expect(rep0).not.toBeNull();

      // 先加第二张表「装备表」
      const tplWith2 = {
        mate: { type: 'acu', version: 1 },
        [existingKey]: makeSheet(existingKey, '人物表', [], { storageMode: mode, orderNo: 0 }),
        sheet_equip: makeSheet('sheet_equip', '装备表', [['1', '圣剑', '初始']], { storageMode: mode, orderNo: 1 }),
      };
      const addRes = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify(tplWith2), {
        presetName: 'add_equip',
        destructiveChangeConfirmed: true,
        dataMode: 'seed',
      });
      expect(addRes.saved, `新增第二张表失败: ${addRes.error}`).toBe(true);

      // 在同一新批次中互换「人物表」与「装备表」的名称
      const repBeforeSwap = await coldReplay('disabled');
      const curExisting = repBeforeSwap!.data[existingKey];
      const equipKey = Object.keys(repBeforeSwap!.data).find(k => k.startsWith('sheet_') && repBeforeSwap!.data[k]?.name === '装备表')!;
      expect(equipKey).toBeTruthy();
      const curEquip = repBeforeSwap!.data[equipKey];
      const swappedExisting = makeSheet(existingKey, '装备表', curExisting.content.slice(1), {
        tableAliases: ['人物表'],
        storageMode: mode,
        orderNo: 0,
      });
      const swappedEquip = makeSheet(equipKey, '人物表', curEquip.content.slice(1), {
        tableAliases: ['装备表'],
        storageMode: mode,
        orderNo: 1,
      });
      const swappedGuide = {
        mate: { type: 'acu', version: 1 },
        [existingKey]: makeSheet(existingKey, '装备表', [], { storageMode: mode, orderNo: 0 }),
        [equipKey]: makeSheet(equipKey, '人物表', [], { storageMode: mode, orderNo: 1 }),
      };

      const swapRes = await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        sheetChanges: [
          { kind: 'rebase', sheetKey: existingKey, sheetData: swappedExisting },
          { kind: 'rebase', sheetKey: equipKey, sheetData: swappedEquip },
        ],
        guideData: swappedGuide,
        syncTemplateScope: true,
        templateSource: swappedGuide,
        source: 'visualizer_v2_save',
        reason: 'new_batch_swap_on_legacy',
      });
      expect(swapRes.saved, `新批次互换失败: ${swapRes.error}`).toBe(true);

      // 验证新写入的 checkpoint 带有同一非空 commitBatchId，旧记录无 commitBatchId
      const legacyEvents = mocks.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.sheetTimelineEvents || [];
      expect(legacyEvents.every((ev: any) => ev.checkpoint.commitBatchId === undefined)).toBe(true);
      const latestEvents = mocks.chat[mocks.chat.length - 1].TavernDB_ACU_IsolatedData[''].storageFrame.sheetTimelineEvents || [];
      const swapEvents = latestEvents.slice(-2);
      expect(typeof swapEvents[0].checkpoint.commitBatchId).toBe('string');
      expect(swapEvents[0].checkpoint.commitBatchId.length).toBeGreaterThan(0);
      expect(swapEvents[0].checkpoint.commitBatchId).toBe(swapEvents[1].checkpoint.commitBatchId);

      // 冷回放与生命周期与诊断一致，两张表不互相覆盖
      const repAfterSwap = await coldReplay('disabled');
      expect(repAfterSwap).not.toBeNull();
      expect(repAfterSwap!.data[existingKey]?.name).toBe('装备表');
      expect(repAfterSwap!.data[equipKey]?.name).toBe('人物表');
      expect(repAfterSwap!.data[existingKey].content).toEqual(curExisting.content);
      expect(repAfterSwap!.data[equipKey].content).toEqual(curEquip.content);

      const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
      expect(lc.activeSheetKeys).toEqual([existingKey, equipKey].sort());
      const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: mocks.chat, isolationKey: '' });
      expect(diag.partialSheetKeys).toEqual([]);
      expect(diag.noTrustedDataSheetKeys).toEqual([]);
      expect(diag.completeSheetKeys.sort()).toEqual([existingKey, equipKey].sort());
    });

    it(`同一毫秒两次独立提交 (${mode})：先改名再让另一张表用旧名，不得少表`, async () => {
      resetState(mode);
      const sA = makeSheet('sheet_a', '人物表', [['1', '张三', 'A']], { storageMode: mode, orderNo: 0 });
      const sB = makeSheet('sheet_b', 'NPC表', [['1', '李四', 'B']], { storageMode: mode, orderNo: 1 });
      mocks.chat.push(makeAiMsg({
        checkpoint: { kind: 'full', createdAt: 1000, reason: 'init', data: { mate: { type: 'acu', version: 1 }, sheet_a: sA, sheet_b: sB } },
      }, 'AI_0'));
      mocks.guideContainer = {
        '': {
          mate: { type: 'acu', version: 1 },
          sheet_a: makeSheet('sheet_a', '人物表', [], { storageMode: mode, orderNo: 0 }),
          sheet_b: makeSheet('sheet_b', 'NPC表', [], { storageMode: mode, orderNo: 1 }),
        },
      };

      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(5000);
      try {
        // 独立提交 1：人物表 -> 主角表（无旧名别名）
        const g1 = {
          mate: { type: 'acu', version: 1 },
          sheet_a: makeSheet('sheet_a', '主角表', [], { storageMode: mode, orderNo: 0 }),
          sheet_b: makeSheet('sheet_b', 'NPC表', [], { storageMode: mode, orderNo: 1 }),
        };
        const c1 = await commitCurrentFloorTemplateChanges_ACU({
          isolationKey: '',
          sheetChanges: [{ kind: 'rebase', sheetKey: 'sheet_a', sheetData: makeSheet('sheet_a', '主角表', [['1', '张三', 'A']], { storageMode: mode, orderNo: 0 }) }],
          guideData: g1,
          syncTemplateScope: true,
          templateSource: g1,
          source: 'visualizer_v2_save',
          reason: 'same_ms_c1',
        });
        expect(c1.saved, `c1 failed: ${c1.error}`).toBe(true);

        // 独立提交 2（同一毫秒）：NPC表 -> 人物表
        const g2 = {
          mate: { type: 'acu', version: 1 },
          sheet_a: makeSheet('sheet_a', '主角表', [], { storageMode: mode, orderNo: 0 }),
          sheet_b: makeSheet('sheet_b', '人物表', [], { storageMode: mode, orderNo: 1 }),
        };
        const c2 = await commitCurrentFloorTemplateChanges_ACU({
          isolationKey: '',
          sheetChanges: [{ kind: 'rebase', sheetKey: 'sheet_b', sheetData: makeSheet('sheet_b', '人物表', [['1', '李四', 'B']], { storageMode: mode, orderNo: 1 }) }],
          guideData: g2,
          syncTemplateScope: true,
          templateSource: g2,
          source: 'visualizer_v2_save',
          reason: 'same_ms_c2',
        });

        // 两次提交若都通过，必须保留全部两张表且批次标记不同；若 c2 因旧别名冲突被拦截，也必须保持两张表完整零写入
        const rep = await coldReplay('disabled');
        expect(rep).not.toBeNull();
        const keys = Object.keys(rep!.data).filter(k => k.startsWith('sheet_')).sort();
        expect(keys).toEqual(['sheet_a', 'sheet_b']);
        const events = mocks.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.sheetTimelineEvents || [];
        if (c2.saved) {
          expect(events.length).toBe(2);
          expect(events[0].checkpoint.commitBatchId).not.toBe(events[1].checkpoint.commitBatchId);
          expect(rep!.data.sheet_a.name).toBe('主角表');
          expect(rep!.data.sheet_b.name).toBe('人物表');
        } else {
          expect(events.length).toBe(1);
          expect(rep!.data.sheet_a.name).toBe('主角表');
          expect(rep!.data.sheet_b.name).toBe('NPC表');
        }
      } finally {
        nowSpy.mockRestore();
      }
    });
  }
});
