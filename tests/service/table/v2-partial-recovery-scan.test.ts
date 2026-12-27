/**
 * K3A（步骤 3B-3a）：坏记录只读扫描、按单表推进只读回放与 recoveryBackupHistory 口径统一测试
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_SHEET_GUIDE_FIELD_ACU } from '../../../src/data/storage/chat-history';
import { getSortedSheetKeys_ACU } from '../../../src/service/template/chat-scope';

const h = vi.hoisted(() => ({
  chat: [] as any[],
  save: vi.fn().mockResolvedValue(undefined),
  scope: { chatKey: 'k3a-scan-test', hostChatId: 'k3a-scan-test', isolationKey: '' },
  storageMode: 'native' as 'native' | 'sqlite',
  reload: vi.fn().mockResolvedValue(undefined),
  didFallback: vi.fn(() => false),
  settings: {
    dataIsolationEnabled: false,
    dataIsolationCode: '',
    storageMode: 'native',
  } as Record<string, any>,
}));

vi.mock('../../../src/shared/host-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/host-api')>();
  return {
    ...actual,
    SillyTavern_API_ACU: {
      getCurrentChatId: () => h.scope.hostChatId,
      get chatId() { return h.scope.hostChatId; },
    },
  };
});

vi.mock('../../../src/data/gateways/chat-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    getChatArray_ACU: () => h.chat,
    saveChatToHostStrict_ACU: h.save,
    saveChatToHost_ACU: h.save,
    getCurrentChatId_ACU: () => h.scope.chatKey,
  };
});

vi.mock('../../../src/service/runtime/state-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    get settings_ACU() { return h.settings; },
    get currentChatFileIdentifier_ACU() { return h.scope.chatKey; },
    getCurrentIsolationKey_ACU: () => h.scope.isolationKey,
    get allChatMessages_ACU() { return h.chat; },
  };
});

vi.mock('../../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => h.storageMode,
  isSqliteMode: () => h.storageMode === 'sqlite',
}));

vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: h.reload,
  didSqliteFallbackAfterReload_ACU: h.didFallback,
}));

vi.mock('../../../src/service/table/table-write-transaction', () => ({
  runTableWriteTransaction_ACU: async (_options: any, task: any) => task({
    baseRevision: 'rev-k3a',
    assertFresh: () => undefined,
    runCommit: async (commit: any) => commit(),
  }),
}));

import { SyncBridge } from '../../../src/data/sqlite/sync-bridge';
import { independentTableStates_ACU } from '../../../src/service/runtime/state-manager';
import {
  clearLiveReplayCache_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
} from '../../../src/service/table/storage-frame-v2-replay';
import {
  commitPreparedV2Recovery_ACU,
  hasAnyRestorableRecoveryBackup_ACU,
  prepareCurrentTableArchive_ACU,
  prepareV2Recovery_ACU,
} from '../../../src/service/table/table-v2-recovery-service';
import {
  diagnoseV2PerSheetReadOnly_ACU,
  scanV2UnreadableRecords_ACU,
} from '../../../src/service/table/v2-partial-recovery-scan';

function makeSheet(
  name: string,
  rows: any[][] = [],
  extras: Record<string, any> = {},
) {
  return {
    uid: extras.uid || name,
    name,
    content: [['row_id', '名称'], ...rows],
    sourceData: { ...(extras.sourceData || {}) },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo: extras.orderNo ?? 0,
    ...extras,
    ...(extras.sourceData ? { sourceData: { ...extras.sourceData } } : {}),
  };
}

function makeSqlSheet(
  name: string,
  physicalTableName: string,
  rows: any[][] = [],
  extras: Record<string, any> = {},
) {
  return makeSheet(name, rows, {
    uid: extras.uid || physicalTableName,
    content: [['row_id', 'name'], ...rows],
    sourceData: {
      ddl: `CREATE TABLE ${physicalTableName} (row_id INTEGER PRIMARY KEY, name TEXT);`,
      ...(extras.sourceData || {}),
    },
    ...extras,
  });
}

function makeTableData(sheets: Record<string, any>) {
  return {
    mate: { type: 'acu', version: 1 },
    ...sheets,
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

function userMsg(text = 'user') {
  return { is_user: true, mes: text };
}

function resetHarness() {
  clearLiveReplayCache_ACU();
  for (const key of Object.keys(independentTableStates_ACU)) {
    delete independentTableStates_ACU[key];
  }
  h.chat = [];
  h.save.mockReset();
  h.save.mockResolvedValue(undefined);
  h.scope.chatKey = 'k3a-scan-test';
  h.scope.hostChatId = 'k3a-scan-test';
  h.scope.isolationKey = '';
  h.storageMode = 'native';
  h.settings.storageMode = 'native';
}

describe('K3A recoveryBackupHistory 读取口径一致性', () => {
  beforeEach(resetHarness);

  it('仅 recoveryBackupHistory 存有唯一有效旧备份时，diagnoseV2Recovery 与 hasAnyRestorableRecoveryBackup 结论一致且可提交还原', async () => {
    const backupData = makeTableData({
      sheet_0: makeSheet('背包', [['1', '旧备份长剑']], { uid: 'inv' }),
    });
    const demotedBackup = {
      version: 1 as const,
      createdAt: 1,
      recoveryKind: 'demoted_template_only_root' as const,
      sourceMessageIndex: 0,
      storageFrame: {
        version: 2 as const,
        checkpoint: { kind: 'full' as const, createdAt: 1, reason: 'init' as const, data: makeTableData({ sheet_0: makeSheet('背包', []) }) },
        logEntries: [],
      },
    };
    const historyBackup = {
      version: 1 as const,
      createdAt: 2,
      recoveryKind: 'current_table_archive' as const,
      sourceMessageIndex: 0,
      storageFrame: {
        version: 2 as const,
        checkpoint: { kind: 'full' as const, createdAt: 2, reason: 'init' as const, data: backupData },
        logEntries: [],
      },
    };
    h.chat = [
      aiMsg(
        { version: 2, logEntries: [] },
        {
          recoveryBackup: demotedBackup,
          recoveryBackupHistory: [historyBackup],
        },
      ),
    ];

    expect(hasAnyRestorableRecoveryBackup_ACU(h.chat, '')).toBe(true);
    const recovery = await prepareV2Recovery_ACU({ chat: h.chat, isolationKey: '' });
    const archive = await prepareCurrentTableArchive_ACU({ chat: h.chat, isolationKey: '' });

    expect(archive.hasRestorableRecoveryBackup).toBe(true);
    expect(recovery.status).toBe('recoverable_from_recovery_backup');
    expect(recovery.planId).toBeTruthy();

    // 确认从 recoveryBackupHistory 还原提交成功且保留原 recoveryBackup 与 recoveryBackupHistory
    const commit = await commitPreparedV2Recovery_ACU(recovery.planId!);
    expect(commit.status).toBe('committed');
    const restoredTag = h.chat[0].TavernDB_ACU_IsolatedData[''];
    expect(restoredTag.recoveryBackup).toEqual(demotedBackup);
    expect(restoredTag.recoveryBackupHistory).toEqual([historyBackup]);
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '旧备份长剑']]);
  });

  it('主备份无可用数据时，recoveryBackupHistory 内部含不同有效备份数据则两处均判定不可自动还原', async () => {
    const dataA = makeTableData({ sheet_0: makeSheet('背包', [['1', '历史版A']], { uid: 'inv' }) });
    const dataB = makeTableData({ sheet_0: makeSheet('背包', [['1', '历史版B']], { uid: 'inv' }) });
    h.chat = [
      aiMsg(
        { version: 2, logEntries: [] },
        {
          recoveryBackup: {
            version: 1,
            createdAt: 1,
            recoveryKind: 'demoted_template_only_root',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData({ sheet_0: makeSheet('背包', []) }) },
              logEntries: [],
            },
          },
          recoveryBackupHistory: [
            {
              version: 1,
              createdAt: 10,
              recoveryKind: 'repaired_full_checkpoint',
              sourceMessageIndex: 0,
              storageFrame: {
                version: 2,
                checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: dataA },
                logEntries: [],
              },
            },
            {
              version: 1,
              createdAt: 20,
              recoveryKind: 'current_table_archive',
              sourceMessageIndex: 0,
              storageFrame: {
                version: 2,
                checkpoint: { kind: 'full', createdAt: 20, reason: 'init', data: dataB },
                logEntries: [],
              },
            },
          ],
        },
      ),
    ];

    expect(hasAnyRestorableRecoveryBackup_ACU(h.chat, '')).toBe(false);
    const recovery = await prepareV2Recovery_ACU({ chat: h.chat, isolationKey: '' });
    const archive = await prepareCurrentTableArchive_ACU({ chat: h.chat, isolationKey: '' });

    expect(recovery.status).toBe('unrecoverable');
    expect(recovery.planId).toBeUndefined();
    expect(archive.hasRestorableRecoveryBackup).toBe(false);
    expect(archive.recoveryBackupBlockedReason).toContain('内容不同');
  });

  it('存在损坏 V2 帧且仅 recoveryBackupHistory 留有旧备份时，两处均判定不可自动还原且原因一致', async () => {
    const backupData = makeTableData({ sheet_0: makeSheet('背包', [['1', '旧剑']], { uid: 'inv' }) });
    h.chat = [
      aiMsg(
        { version: 2, logEntries: 'corrupt' },
        {
          recoveryBackupHistory: [{
            version: 1,
            createdAt: 10,
            recoveryKind: 'repaired_full_checkpoint',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: backupData },
              logEntries: [],
            },
          }],
        },
      ),
    ];

    expect(hasAnyRestorableRecoveryBackup_ACU(h.chat, '')).toBe(false);
    const recovery = await prepareV2Recovery_ACU({ chat: h.chat, isolationKey: '' });
    const archive = await prepareCurrentTableArchive_ACU({ chat: h.chat, isolationKey: '' });
    expect(recovery.status).toBe('unrecoverable');
    expect(archive.hasRestorableRecoveryBackup).toBe(false);
    expect(archive.recoveryBackupBlockedReason).toBeTruthy();
  });
});

describe('K3A 坏记录只读扫描与按单表推进回放（原生路径与 SQLite 路径）', () => {
  beforeEach(resetHarness);

  it('原生路径：存档点之后某张表损坏时，报告坏记录所在楼层而非存档起点；完好表读最新，坏表给最后可用内容和缺失起点，且零副作用', async () => {
    h.storageMode = 'native';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '主线1']], { uid: 'quest', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      userMsg('第一轮'),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'floor2-ok',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '药水'] },
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: ['2', '主线2'] },
          ],
        }],
      }),
      userMsg('第二轮'),
      // 消息下标 4（第 3 AI 楼层）：sheet_0 完好，sheet_1 写入非数组 cells 的损坏 row_upsert（严格与兼容回放均无法读取）
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'floor4-sheet1-bad',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 4,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '3', cells: ['3', '钢盾'] },
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '3', cells: 'corrupt-cells' as any },
          ],
        }],
      }),
      userMsg('第三轮'),
      // 消息下标 6（第 4 AI 楼层）：两表都有后续增量，但 sheet_1 应冻结在消息 2 的状态，sheet_0 推进到最新
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'floor6-latest',
          createdAt: 4,
          source: 'manual_fill',
          targetMessageIndex: 6,
          aiFloor: 4,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '4', cells: ['4', '圣杯'] },
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '4', cells: ['4', '主线4'] },
          ],
        }],
      }),
    ];

    const chatSnapshotBefore = JSON.parse(JSON.stringify(h.chat));
    const runtimeStatesBefore = JSON.parse(JSON.stringify(independentTableStates_ACU));

    const diagnosis = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    const scanOnly = await scanV2UnreadableRecords_ACU({ chat: h.chat, isolationKey: '' });

    expect(scanOnly).toEqual(diagnosis.scan);
    expect(diagnosis.overallStatus).toBe('partial_readable');
    expect(diagnosis.rootMessageIndex).toBe(0);
    expect(diagnosis.rootAiFloor).toBe(1);

    // 坏记录报告的是消息下标 4 / 第 3 AI 楼层，绝不是存档起点 0
    expect(diagnosis.scan.unreadableRecordCount).toBe(1);
    expect(diagnosis.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(diagnosis.scan.hasUnattributableRecords).toBe(false);
    expect(diagnosis.scan.canGuaranteeOtherSheetsIntact).toBe(true);
    expect(diagnosis.scan.records[0]).toMatchObject({
      messageIndex: 4,
      aiFloor: 3,
      scope: 'at_or_after_root',
      artifactKind: 'operation',
      operationKind: 'row_upsert',
      attribution: 'single_sheet',
      sheetKeys: ['sheet_1'],
      seq: 1,
      operationIndex: 1,
    });

    // 完好表 sheet_0 读到最新内容（消息 6 / 第 4 AI 楼）
    expect(diagnosis.completeSheetKeys).toEqual(['sheet_0']);
    expect(diagnosis.sheetsByKey.sheet_0).toMatchObject({
      sheetKey: 'sheet_0',
      sheetName: '背包',
      visibility: 'active',
      isHidden: false,
      status: 'complete',
      hasTrustedData: true,
      lastUsableMessageIndex: 6,
      lastUsableAiFloor: 4,
      affectedByUnattributableRecord: false,
    });
    expect(diagnosis.sheetsByKey.sheet_0.missingFromMessageIndex).toBeUndefined();
    expect(diagnosis.sheetsByKey.sheet_0.data?.content).toEqual([
      ['row_id', '名称'],
      ['1', '铁剑'],
      ['2', '药水'],
      ['3', '钢盾'],
      ['4', '圣杯'],
    ]);

    // 坏表 sheet_1 给出最后可用内容（消息 2 / 第 2 AI 楼）与缺失起点（消息 4 / 第 3 AI 楼）
    expect(diagnosis.partialSheetKeys).toEqual(['sheet_1']);
    expect(diagnosis.sheetsByKey.sheet_1).toMatchObject({
      sheetKey: 'sheet_1',
      sheetName: '任务',
      visibility: 'active',
      isHidden: false,
      status: 'partial',
      hasTrustedData: true,
      lastUsableMessageIndex: 2,
      lastUsableAiFloor: 2,
      missingFromMessageIndex: 4,
      missingFromAiFloor: 3,
    });
    expect(diagnosis.sheetsByKey.sheet_1.data?.content).toEqual([
      ['row_id', '名称'],
      ['1', '主线1'],
      ['2', '主线2'],
    ]);

    // 扫描前后聊天数据与运行时状态深度相等，零写入
    expect(h.chat).toEqual(chatSnapshotBefore);
    expect(independentTableStates_ACU).toEqual(runtimeStatesBefore);
    expect(h.save).not.toHaveBeenCalled();

    // 现有严格回放仍按原失败规则失败，且 diagnoseV2Recovery 的 sourceMessageIndex 指向坏记录楼层 4
    await expect(loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    })).rejects.toThrow(/messageIndex=4/);
    const strictDiag = await prepareV2Recovery_ACU({ chat: h.chat, isolationKey: '' });
    expect(strictDiag.status).toBe('unrecoverable');
    expect(strictDiag.sourceMessageIndex).toBe(4);
  });

  it('SQLite 路径：一张表 SQL 损坏时其他完好表读到最新内容，坏表给出最后可用内容与缺失起点', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            sheet_1: makeSqlSheet('任务', 'quest_tbl', [['1', '初探']], { orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'sql-f1-ok',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_0', tableName: 'inv_tbl', statements: ["INSERT INTO inv_tbl (row_id, name) VALUES (2, '银剑')"] },
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_1', tableName: 'quest_tbl', statements: ["INSERT INTO quest_tbl (row_id, name) VALUES (2, '深入')"] },
          ],
        }],
      }),
      // 消息 2（第 3 AI 楼层）：sheet_1 引用不存在的列导致 SQLite 执行失败
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'sql-f2-bad-sheet1',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_0', tableName: 'inv_tbl', statements: ["INSERT INTO inv_tbl (row_id, name) VALUES (3, '金剑')"] },
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_1', tableName: 'quest_tbl', statements: ["INSERT INTO quest_tbl (row_id, missing_col) VALUES (3, '坏任务')"] },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'sql-f3-ok',
          createdAt: 4,
          source: 'manual_fill',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_0', tableName: 'inv_tbl', statements: ["INSERT INTO inv_tbl (row_id, name) VALUES (4, '龙剑')"] },
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_1', tableName: 'quest_tbl', statements: ["INSERT INTO quest_tbl (row_id, name) VALUES (4, '终章')"] },
          ],
        }],
      }),
    ];

    const chatBefore = JSON.parse(JSON.stringify(h.chat));
    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.overallStatus).toBe('partial_readable');
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(true);
    expect(result.scan.records).toHaveLength(1);
    expect(result.scan.records[0]).toMatchObject({
      messageIndex: 2,
      aiFloor: 3,
      attribution: 'single_sheet',
      sheetKeys: ['sheet_1'],
      operationKind: 'sql_sheet_batch',
    });
    // 错误原因已脱敏，不含 VALUES 里的剧情文本
    expect(result.scan.records[0].reason).not.toContain('坏任务');

    expect(result.completeSheetKeys).toEqual(['sheet_0']);
    expect(result.sheetsByKey.sheet_0.data?.content).toEqual([
      ['row_id', 'name'],
      ['1', '铁剑'],
      ['2', '银剑'],
      ['3', '金剑'],
      ['4', '龙剑'],
    ]);
    expect(result.partialSheetKeys).toEqual(['sheet_1']);
    expect(result.sheetsByKey.sheet_1).toMatchObject({
      status: 'partial',
      lastUsableMessageIndex: 1,
      lastUsableAiFloor: 2,
      missingFromMessageIndex: 2,
      missingFromAiFloor: 3,
    });
    expect(result.sheetsByKey.sheet_1.data?.content).toEqual([
      ['row_id', 'name'],
      ['1', '初探'],
      ['2', '深入'],
    ]);
    expect(h.chat).toEqual(chatBefore);
    expect(h.save).not.toHaveBeenCalled();
  });

  it('SQLite 多表 sql_batch 失败且无法拆分归属时，按涉及的全部表处理不猜测，未涉及的第三张表保持完好读最新', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            sheet_1: makeSqlSheet('任务', 'quest_tbl', [['1', '初探']], { orderNo: 1 }),
            sheet_2: makeSqlSheet('角色', 'hero_tbl', [['1', '勇者']], { orderNo: 2 }),
          }),
        },
        logEntries: [],
      }),
      // 消息 1（第 2 AI 楼）：sql_batch 同时涉及 inv_tbl 与 quest_tbl，第二条语句失败导致整个批次失败
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'multi-sql-batch-fail',
          createdAt: 2,
          source: 'raw_sql_batch',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [{
            kind: 'sql_batch',
            statements: [
              "INSERT INTO inv_tbl (row_id, name) VALUES (2, '未提交钢剑')",
              "INSERT INTO quest_tbl (row_id, bad_col) VALUES (2, '失败任务')",
            ],
          }],
        }],
      }),
      // 消息 2（第 3 AI 楼）：三张表各有后续增量，sheet_2 未被波及应推进到最新
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'after-multi-fail',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0', 'sheet_1', 'sheet_2'],
          changedSheetKeys: ['sheet_0', 'sheet_1', 'sheet_2'],
          operations: [
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_0', tableName: 'inv_tbl', statements: ["INSERT INTO inv_tbl (row_id, name) VALUES (3, '跳过物品')"] },
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_1', tableName: 'quest_tbl', statements: ["INSERT INTO quest_tbl (row_id, name) VALUES (3, '跳过任务')"] },
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_2', tableName: 'hero_tbl', statements: ["INSERT INTO hero_tbl (row_id, name) VALUES (2, '法师')"] },
          ],
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.overallStatus).toBe('partial_readable');
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(true);
    expect(result.scan.records).toHaveLength(1);
    expect(result.scan.records[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      attribution: 'multi_sheet',
      sheetKeys: ['sheet_0', 'sheet_1'],
      operationKind: 'sql_batch',
    });

    // 涉及的两张表同时冻结在消息 0 状态，从消息 1（第 2 AI 楼）起缺内容
    expect(result.partialSheetKeys).toEqual(['sheet_0', 'sheet_1']);
    expect(result.sheetsByKey.sheet_0).toMatchObject({
      status: 'partial',
      lastUsableMessageIndex: 0,
      lastUsableAiFloor: 1,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
    });
    expect(result.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', 'name'], ['1', '铁剑']]);
    expect(result.sheetsByKey.sheet_1).toMatchObject({
      status: 'partial',
      lastUsableMessageIndex: 0,
      lastUsableAiFloor: 1,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
    });
    expect(result.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', 'name'], ['1', '初探']]);

    // 未涉及的 sheet_2 完好并推进到最新
    expect(result.completeSheetKeys).toEqual(['sheet_2']);
    expect(result.sheetsByKey.sheet_2.data?.content).toEqual([
      ['row_id', 'name'],
      ['1', '勇者'],
      ['2', '法师'],
    ]);
  });

  it('SQLite 路径：sql_batch 引用未知表导致无法归属时，单独标记并明确不能保证其他表完好', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            sheet_1: makeSqlSheet('任务', 'quest_tbl', [['1', '初探']], { orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'sql-unknown-table',
          createdAt: 2,
          source: 'raw_sql_batch',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: [],
          changedSheetKeys: [],
          operations: [{
            kind: 'sql_batch',
            statements: ["INSERT INTO mystery_unknown_tbl (row_id, name) VALUES (2, '未知')"],
          }],
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(result.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(false);
    expect(result.scan.unattributableRecords).toHaveLength(1);
    expect(result.scan.unattributableRecords[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      attribution: 'unattributable',
      sheetKeys: [],
      operationKind: 'sql_batch',
    });
    expect(result.completeSheetKeys).toEqual([]);
    expect(result.partialSheetKeys).toEqual(['sheet_0', 'sheet_1']);
  });

  it('坏的是隐藏表：覆盖有先前可用数据的隐藏表（partial）与无任何可信数据的隐藏表（no_trusted_data），且均标明为隐藏表', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_hidden_ok: makeSheet('完好隐藏表', [['1', '秘宝']], { uid: 'hid_ok', orderNo: 1 }),
            sheet_hidden_partial: makeSheet('半损隐藏表', [['1', '旧线索']], { uid: 'hid_part', orderNo: 2 }),
          }),
        },
        logEntries: [],
      }),
      // 消息 1（第 2 AI 楼）：sheet_hidden_ok 正常隐藏；sheet_hidden_partial 的 hide 事件数据损坏；
      // sheet_hidden_none 从未有过可信数据，其 hide 事件数据损坏
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'floor1-active-update',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '盾牌'] }],
        }],
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 100,
              reason: 'schema_change',
              sheetKey: 'sheet_hidden_ok',
              data: makeSheet('完好隐藏表', [['1', '秘宝'], ['2', '密信']], { uid: 'hid_ok', orderNo: 1 }),
              hideSourcePresetName: '旧模板A',
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 1 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 101,
              reason: 'schema_change',
              sheetKey: 'sheet_hidden_partial',
              data: { name: '半损隐藏表', content: 'corrupt-content' },
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 1 },
            },
          },
          {
            ordinal: 2,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 102,
              reason: 'schema_change',
              sheetKey: 'sheet_hidden_none',
              data: null,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 1 },
            },
          },
        ],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.overallStatus).toBe('partial_readable');
    expect(result.scan.unreadableRecordCount).toBe(2);
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(true);

    // 活跃表 sheet_0 与完好隐藏表 sheet_hidden_ok 均为 complete
    expect(result.completeSheetKeys).toEqual(['sheet_0', 'sheet_hidden_ok']);
    expect(result.sheetsByKey.sheet_hidden_ok).toMatchObject({
      visibility: 'hidden',
      isHidden: true,
      status: 'complete',
      hasTrustedData: true,
      hideSourcePresetName: '旧模板A',
      lastUsableMessageIndex: 1,
      lastUsableAiFloor: 2,
    });
    expect(result.sheetsByKey.sheet_hidden_ok.data?.content).toEqual([
      ['row_id', '名称'],
      ['1', '秘宝'],
      ['2', '密信'],
    ]);

    // 半损隐藏表：在消息 0 有可用数据，消息 1 hide 损坏 -> partial + 隐藏表标记
    expect(result.partialSheetKeys).toEqual(['sheet_hidden_partial']);
    expect(result.sheetsByKey.sheet_hidden_partial).toMatchObject({
      visibility: 'hidden',
      isHidden: true,
      status: 'partial',
      hasTrustedData: true,
      lastUsableMessageIndex: 0,
      lastUsableAiFloor: 1,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
    });
    expect(result.sheetsByKey.sheet_hidden_partial.data?.content).toEqual([['row_id', '名称'], ['1', '旧线索']]);

    // 无任何可信数据的隐藏表：no_trusted_data + data=null + isHidden=true
    expect(result.noTrustedDataSheetKeys).toEqual(['sheet_hidden_none']);
    expect(result.sheetsByKey.sheet_hidden_none).toMatchObject({
      visibility: 'hidden',
      isHidden: true,
      status: 'no_trusted_data',
      hasTrustedData: false,
      data: null,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
    });
    expect(result.hiddenSheetKeys).toEqual(['sheet_hidden_none', 'sheet_hidden_ok', 'sheet_hidden_partial']);
    // usableActiveTableData 只含活跃表，不含隐藏表
    expect(Object.keys(result.usableActiveTableData || {}).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_0']);
  });

  it('坏记录无法归属时单独标记，明确标识不能保证其他表完好，不得将其他表标为 complete', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv' }),
            sheet_1: makeSheet('任务', [['1', '初探']], { uid: 'quest' }),
          }),
        },
        logEntries: [],
      }),
      // 消息 1（第 2 AI 楼）：整个存储帧结构损坏，无法判断归属哪张表
      aiMsg({ version: 2, logEntries: 'corrupt-log-entries' }),
      // 消息 2（第 3 AI 楼）：即使后面还有看似正常的写入，也不能保证 sheet_0 未受消息 1 影响
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'after-unattributable',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '后续道具'] }],
        }],
      }),
    ];

    const chatBefore = JSON.parse(JSON.stringify(h.chat));
    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.scan.unreadableRecordCount).toBe(1);
    expect(result.scan.unattributableRecordCount).toBe(1);
    expect(result.scan.atOrAfterRootUnattributableCount).toBe(1);
    expect(result.scan.hasUnattributableRecords).toBe(true);
    expect(result.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(false);
    expect(result.scan.unattributableRecords).toHaveLength(1);
    expect(result.scan.unattributableRecords[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      scope: 'at_or_after_root',
      artifactKind: 'storage_frame',
      attribution: 'unattributable',
      sheetKeys: [],
    });

    // 不得宣称任何表完好
    expect(result.completeSheetKeys).toEqual([]);
    expect(result.partialSheetKeys).toEqual(['sheet_0', 'sheet_1']);
    expect(result.sheetsByKey.sheet_0).toMatchObject({
      status: 'partial',
      affectedByUnattributableRecord: true,
      lastUsableMessageIndex: 0,
      lastUsableAiFloor: 1,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
    });
    expect(result.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', '名称'], ['1', '铁剑']]);
    expect(result.sheetsByKey.sheet_1).toMatchObject({
      status: 'partial',
      affectedByUnattributableRecord: true,
      lastUsableMessageIndex: 0,
      lastUsableAiFloor: 1,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
    });
    expect(h.chat).toEqual(chatBefore);
  });

  it('全部读不出时返回 none_readable、无可读表且保留所有坏记录位置', async () => {
    h.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: '{not-valid-json',
      },
      aiMsg({ version: 2, logEntries: 'broken' }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.overallStatus).toBe('none_readable');
    expect(result.readableSheetKeys).toEqual([]);
    expect(result.usableActiveTableData).toBeNull();
    expect(result.scan.unreadableRecordCount).toBe(2);
    expect(result.scan.unattributableRecordCount).toBe(2);
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(false);
    expect(result.scan.records.map(r => ({ messageIndex: r.messageIndex, aiFloor: r.aiFloor }))).toEqual([
      { messageIndex: 0, aiFloor: 1 },
      { messageIndex: 1, aiFloor: 2 },
    ]);
  });

  it('只有模板临时垫底空表（含空 init 根与无根模板 + 无锚点日志）不算读出', async () => {
    // 场景 A：空 init 存档点（无数据行、无日志、无进度）
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [], { uid: 'inv' }),
          }),
        },
        logEntries: [],
      }),
    ];

    const emptyInitRes = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(emptyInitRes.isTemplateBaselineOnly).toBe(true);
    expect(emptyInitRes.overallStatus).toBe('template_only_empty');
    expect(emptyInitRes.readableSheetKeys).toEqual([]);
    expect(emptyInitRes.usableActiveTableData).toBeNull();
    expect(emptyInitRes.sheetsByKey.sheet_0.hasTrustedData).toBe(false);
    expect(emptyInitRes.sheetsByKey.sheet_0.data).toBeNull();

    // 场景 B：无 full 根、聊天有模板快照，但只有无锚点 sql_sheet_batch（不得用模板垫底假装读出）
    const templateObj = makeTableData({
      sheet_0: makeSqlSheet('背包', 'inv_tbl', []),
    });
    h.chat = [
      aiMsg(
        {
          version: 2,
          logEntries: [{
            seq: 1,
            entryId: 'unanchored-op',
            createdAt: 2,
            source: 'manual_fill',
            targetMessageIndex: 0,
            aiFloor: 1,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            operations: [{
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_0',
              tableName: 'inv_tbl',
              statements: ["INSERT INTO inv_tbl (row_id, name) VALUES (1, '孤立道具')"],
            }],
          }],
        },
        {},
        {
          TavernDB_ACU_ScopedConfig: {
            version: 1,
            template: { '': { mode: 'chat_override', isolationKey: '', templateStr: JSON.stringify(templateObj) } },
          },
        },
      ),
    ];

    const unanchoredRes = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(unanchoredRes.overallStatus).toBe('none_readable');
    expect(unanchoredRes.readableSheetKeys).toEqual([]);
    expect(unanchoredRes.usableActiveTableData).toBeNull();
    expect(unanchoredRes.noTrustedDataSheetKeys).toEqual(['sheet_0']);
    expect(unanchoredRes.scan.records).toHaveLength(1);
    expect(unanchoredRes.scan.records[0]).toMatchObject({
      messageIndex: 0,
      aiFloor: 1,
      attribution: 'single_sheet',
      sheetKeys: ['sheet_0'],
    });
  });

  it('只剩旧备份时返回 only_recovery_backup 并给出与 diagnoseV2Recovery 一致的旧备份诊断', async () => {
    const backupData = makeTableData({
      sheet_0: makeSheet('背包', [['1', '旧备份盾牌']], { uid: 'inv' }),
    });
    h.chat = [
      aiMsg(
        { version: 2, logEntries: [] },
        {
          recoveryBackupHistory: [{
            version: 1,
            createdAt: 10,
            recoveryKind: 'current_table_archive',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: backupData },
              logEntries: [],
            },
          }],
        },
      ),
    ];

    const chatBefore = JSON.parse(JSON.stringify(h.chat));
    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.overallStatus).toBe('only_recovery_backup');
    expect(result.readableSheetKeys).toEqual([]);
    expect(result.usableActiveTableData).toBeNull();
    expect(result.recoveryBackup).toMatchObject({
      status: 'restorable',
      hasRestorableBackup: true,
      hasAnyBackupEvidence: true,
      sourceMessageIndex: 0,
      sourceAiFloor: 1,
      sourceSlot: 'recoveryBackupHistory',
    });
    expect(h.chat).toEqual(chatBefore);
    expect(h.save).not.toHaveBeenCalled();
  });

  it('根前无关坏记录仅计入 beforeRootUnreadableCount 且不影响根后完好表；但根前坏记录指向无其他可信数据的隐藏表时明确标出', async () => {
    h.chat = [
      // 消息 0（根前）：包含一个无关坏帧，以及消息 1 的坏隐藏表事件
      aiMsg({ version: 2, logEntries: 'pre-root-corrupt' }),
      aiMsg({
        version: 2,
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 5,
            reason: 'schema_change',
            sheetKey: 'sheet_lost_hidden',
            data: null,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }),
      // 消息 2（当前完整存档点，回放起点）：仅含完好活跃表 sheet_0
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'compaction',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv' }),
          }),
        },
        logEntries: [],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.rootMessageIndex).toBe(2);
    expect(result.rootAiFloor).toBe(3);
    expect(result.scan.beforeRootUnreadableCount).toBe(2);
    expect(result.scan.atOrAfterRootUnreadableCount).toBe(0);
    expect(result.scan.hasUnattributableRecords).toBe(true);
    expect(result.scan.hasUnattributableAtOrAfterRoot).toBe(false);
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(true);

    // 根后活跃表完好，根前无其他可信数据的坏隐藏表被显式标出
    expect(result.completeSheetKeys).toEqual(['sheet_0']);
    expect(result.noTrustedDataSheetKeys).toEqual(['sheet_lost_hidden']);
    expect(result.sheetsByKey.sheet_lost_hidden).toMatchObject({
      visibility: 'hidden',
      isHidden: true,
      status: 'no_trusted_data',
      hasTrustedData: false,
      data: null,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
    });
    expect(result.overallStatus).toBe('partial_readable');
  });
});

describe('K3A 复核问题复现与回归（一.1-5、二）', () => {
  beforeEach(resetHarness);

  it('一.1a：坏表冻结后遇到只有表头的结构变更不恢复，遇到自带完整行数据的快照后重新推进并继续应用后续操作，且保留坏记录明细', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '旧主线1']], { uid: 'quest', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      // 消息 1（第 2 AI 楼）：sheet_1 发生损坏
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'bad-sheet1-floor1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'corrupt' as any }],
        }],
      }),
      // 消息 2（第 3 AI 楼）：只有表头的结构变更（schema_change 无行数据）不算完整内容，不能解冻坏表
      aiMsg({
        version: 2,
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'schema_change',
            sheetKey: 'sheet_1',
            data: makeSheet('任务', [], { uid: 'quest', orderNo: 1 }),
            timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 2, afterSeq: 0 },
          },
        }],
      }),
      // 消息 3（第 4 AI 楼）：带完整行数据的可信快照（sheet_rebase 含数据行），sheet_1 应从这里恢复
      aiMsg({
        version: 2,
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 4,
            reason: 'manual',
            sheetKey: 'sheet_1',
            data: makeSheet('任务', [['1', '重整主线1'], ['2', '重整主线2']], { uid: 'quest', orderNo: 1 }),
            timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 3, afterSeq: 0 },
          },
        }],
      }),
      // 消息 4（第 5 AI 楼）：恢复后继续应用后续增量
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'after-recover-floor4',
          createdAt: 5,
          source: 'manual_fill',
          targetMessageIndex: 4,
          aiFloor: 5,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '银剑'] },
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '3', cells: ['3', '后续主线3'] },
          ],
        }],
      }),
    ];

    // 先验证仅扫描到消息 2（只有表头的结构变更）：sheet_1 仍冻结在消息 0，不把空表头当恢复
    const atHeaderOnly = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '', maxMessageIndex: 2 });
    expect(atHeaderOnly.sheetsByKey.sheet_1).toMatchObject({
      status: 'partial',
      lastUsableMessageIndex: 0,
      missingFromMessageIndex: 1,
    });
    expect(atHeaderOnly.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '旧主线1']]);

    // 扫描到末尾（消息 4）：sheet_1 从消息 3 的完整快照重新推进并应用消息 4 增量，同时保留消息 1 坏记录明细
    const full = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(full.scan.unreadableRecordCount).toBe(1);
    expect(full.scan.records[0]).toMatchObject({ messageIndex: 1, aiFloor: 2, sheetKeys: ['sheet_1'] });
    expect(full.sheetsByKey.sheet_1.unreadableRecords).toHaveLength(1);
    expect(full.sheetsByKey.sheet_1).toMatchObject({
      status: 'complete',
      hasTrustedData: true,
      lastUsableMessageIndex: 4,
      lastUsableAiFloor: 5,
    });
    expect(full.sheetsByKey.sheet_1.missingFromMessageIndex).toBeUndefined();
    expect(full.sheetsByKey.sheet_1.data?.content).toEqual([
      ['row_id', '名称'],
      ['1', '重整主线1'],
      ['2', '重整主线2'],
      ['3', '后续主线3'],
    ]);
  });

  it('一.1b：无法归属的坏记录之后，重新得到完整行数据的表可恢复并继续推进，其余表仍标为不能保证完好', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '旧铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '旧任务']], { uid: 'quest', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      // 消息 1（第 2 AI 楼）：无法归属的坏帧
      aiMsg({ version: 2, logEntries: 'unattributable-corrupt' }),
      // 消息 2（第 3 AI 楼）：仅 sheet_0 通过 sheet_replace 得到自带完整行数据的新内容
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'sheet0-full-replace',
          createdAt: 3,
          source: 'manual_crud',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{
            kind: 'sheet_replace',
            sheetKey: 'sheet_0',
            sheet: makeSheet('背包', [['1', '重铸铁剑'], ['2', '重铸盾牌']], { uid: 'inv', orderNo: 0 }),
            reason: 'manual_crud',
          }],
        }],
      }),
      // 消息 3（第 4 AI 楼）：sheet_0 继续追加增量；sheet_1 一直没有完整快照，增量不得应用
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'after-sheet0-recover',
          createdAt: 4,
          source: 'manual_fill',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '3', cells: ['3', '恢复后药水'] },
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: ['2', '不应推进的任务'] },
          ],
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(false);
    expect(result.scan.unattributableRecords).toHaveLength(1);
    expect(result.completeSheetKeys).toEqual(['sheet_0']);
    expect(result.sheetsByKey.sheet_0).toMatchObject({
      status: 'complete',
      affectedByUnattributableRecord: false,
      lastUsableMessageIndex: 3,
      lastUsableAiFloor: 4,
    });
    expect(result.sheetsByKey.sheet_0.missingFromMessageIndex).toBeUndefined();
    expect(result.sheetsByKey.sheet_0.data?.content).toEqual([
      ['row_id', '名称'],
      ['1', '重铸铁剑'],
      ['2', '重铸盾牌'],
      ['3', '恢复后药水'],
    ]);

    // sheet_1 未重新获得完整内容，仍标为不能保证完好且保留消息 0 最后可用内容
    expect(result.partialSheetKeys).toEqual(['sheet_1']);
    expect(result.sheetsByKey.sheet_1).toMatchObject({
      status: 'partial',
      affectedByUnattributableRecord: true,
      lastUsableMessageIndex: 0,
      lastUsableAiFloor: 1,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
    });
    expect(result.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '旧任务']]);
  });

  it('一.2：被 data_replace 移除的表不会复活，结果与严格回放一致', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_removed: makeSheet('已移除旧表', [['1', '旧数据']], { uid: 'old', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'data-replace-drop-sheet',
          createdAt: 2,
          source: 'import',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: makeTableData({
              sheet_0: makeSheet('背包', [['1', '新铁剑']], { uid: 'inv', orderNo: 0 }),
            }),
          }],
        }],
      }),
    ];

    const strict = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(Object.keys(strict!.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_0']);
    expect(diag.allSheetKeys).toEqual(['sheet_0']);
    expect(diag.completeSheetKeys).toEqual(['sheet_0']);
    expect(diag.sheetsByKey.sheet_removed).toBeUndefined();
    expect(Object.keys(diag.usableActiveTableData || {}).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_0']);
  });

  it('一.3：SQLite 导出失败时不得吞错，也不得将旧内容报成更晚楼层的完整内容', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            sheet_1: makeSqlSheet('任务', 'quest_tbl', [['1', '初探']], { orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'sql-ok-floor1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_1', tableName: 'quest_tbl', statements: ["INSERT INTO quest_tbl (row_id, name) VALUES (2, '楼1任务')"] },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'sql-export-fail-floor2',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_1', tableName: 'quest_tbl', statements: ["INSERT INTO quest_tbl (row_id, name) VALUES (3, '楼2导出异常任务')"] },
          ],
        }],
      }),
    ];

    const originalExport = SyncBridge.prototype.exportToTableData;
    const exportSpy = vi.spyOn(SyncBridge.prototype, 'exportToTableData').mockImplementation(function (this: SyncBridge, ...args: any[]) {
      const exported = (originalExport as any).apply(this, args);
      const questRows = exported?.sheet_1?.content;
      if (Array.isArray(questRows) && questRows.some((row: any) => Array.isArray(row) && String(row[0]) === '3')) {
        throw new Error('模拟 SQLite 导出损坏');
      }
      return exported;
    });

    try {
      const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
      expect(result.scan.unreadableRecordCount).toBe(1);
      expect(result.scan.records[0]).toMatchObject({
        messageIndex: 2,
        aiFloor: 3,
        attribution: 'single_sheet',
        sheetKeys: ['sheet_1'],
      });
      expect(result.scan.records[0].reason).toContain('模拟 SQLite 导出损坏');
      expect(result.sheetsByKey.sheet_1).toMatchObject({
        status: 'partial',
        lastUsableMessageIndex: 1,
        lastUsableAiFloor: 2,
        missingFromMessageIndex: 2,
        missingFromAiFloor: 3,
      });
      expect(result.sheetsByKey.sheet_1.data?.content).toEqual([
        ['row_id', 'name'],
        ['1', '初探'],
        ['2', '楼1任务'],
      ]);
      expect(result.completeSheetKeys).toEqual(['sheet_0']);
    } finally {
      exportSpy.mockRestore();
    }
  });

  it('一.4：SQL 批次执行到一半失败时（单表与多表），已执行的第 1 句会回滚，不会混进最后可用内容', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';

    // 1) 单表 sql_sheet_batch：第 1 句成功、第 2 句失败
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            sheet_1: makeSqlSheet('任务', 'quest_tbl', [['1', '初探']], { orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'single-half-fail',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: 'sheet_1',
            tableName: 'quest_tbl',
            statements: [
              "INSERT INTO quest_tbl (row_id, name) VALUES (2, '单表半途脏行')",
              "INSERT INTO quest_tbl (row_id, missing_col) VALUES (3, '触发失败')",
            ],
          }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'single-after',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: 'sheet_0',
            tableName: 'inv_tbl',
            statements: ["INSERT INTO inv_tbl (row_id, name) VALUES (2, '完好银剑')"],
          }],
        }],
      }),
    ];

    const singleRes = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(singleRes.sheetsByKey.sheet_1).toMatchObject({
      status: 'partial',
      lastUsableMessageIndex: 0,
      missingFromMessageIndex: 1,
    });
    expect(singleRes.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', 'name'], ['1', '初探']]);
    expect(singleRes.sheetsByKey.sheet_0.data?.content).toEqual([
      ['row_id', 'name'],
      ['1', '铁剑'],
      ['2', '完好银剑'],
    ]);

    // 2) 多表 sql_batch：第 1 句写入 inv_tbl 成功、第 2 句写入 quest_tbl 失败 -> 两表均不残留第 1 句脏行
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            sheet_1: makeSqlSheet('任务', 'quest_tbl', [['1', '初探']], { orderNo: 1 }),
            sheet_2: makeSqlSheet('角色', 'hero_tbl', [['1', '勇者']], { orderNo: 2 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'multi-half-fail',
          createdAt: 2,
          source: 'raw_sql_batch',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [{
            kind: 'sql_batch',
            statements: [
              "INSERT INTO inv_tbl (row_id, name) VALUES (2, '多表半途脏行')",
              "INSERT INTO quest_tbl (row_id, missing_col) VALUES (2, '触发失败')",
            ],
          }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'multi-after',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_2'],
          changedSheetKeys: ['sheet_2'],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: 'sheet_2',
            tableName: 'hero_tbl',
            statements: ["INSERT INTO hero_tbl (row_id, name) VALUES (2, '牧师')"],
          }],
        }],
      }),
    ];

    const multiRes = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(multiRes.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', 'name'], ['1', '铁剑']]);
    expect(multiRes.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', 'name'], ['1', '初探']]);
    expect(multiRes.sheetsByKey.sheet_2.data?.content).toEqual([
      ['row_id', 'name'],
      ['1', '勇者'],
      ['2', '牧师'],
    ]);
  });

  it('一.5：sql_sheet_batch 语句引用无法识别的表名失败时，标为无法归属而非仅归属单表', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            sheet_1: makeSqlSheet('任务', 'quest_tbl', [['1', '初探']], { orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'sql-sheet-unknown-target',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: 'sheet_1',
            tableName: 'quest_tbl',
            statements: ["INSERT INTO unrecognized_mystery_tbl (row_id, name) VALUES (2, '未知表写入')"],
          }],
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(result.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(false);
    expect(result.scan.unattributableRecords).toHaveLength(1);
    expect(result.scan.unattributableRecords[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      attribution: 'unattributable',
      sheetKeys: [],
      operationKind: 'sql_sheet_batch',
    });
    expect(result.completeSheetKeys).toEqual([]);
  });

  it('二：主备份与 recoveryBackupHistory 内容不同时，仍可从主备份还原；多楼层主备份冲突保持拦截', async () => {
    const dataPrimary = makeTableData({ sheet_0: makeSheet('背包', [['1', '主备份长剑']], { uid: 'inv' }) });
    const dataHistory = makeTableData({ sheet_0: makeSheet('背包', [['1', '更晚归档历史版']], { uid: 'inv' }) });

    // A) 同楼层主备份与 history 内容不同：应仍以主备份为准可还原
    h.chat = [
      aiMsg(
        { version: 2, logEntries: [] },
        {
          recoveryBackup: {
            version: 1,
            createdAt: 10,
            recoveryKind: 'repaired_full_checkpoint',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: dataPrimary },
              logEntries: [],
            },
          },
          recoveryBackupHistory: [{
            version: 1,
            createdAt: 20,
            recoveryKind: 'current_table_archive',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 20, reason: 'init', data: dataHistory },
              logEntries: [],
            },
          }],
        },
      ),
    ];

    expect(hasAnyRestorableRecoveryBackup_ACU(h.chat, '')).toBe(true);
    const recovery = await prepareV2Recovery_ACU({ chat: h.chat, isolationKey: '' });
    const archive = await prepareCurrentTableArchive_ACU({ chat: h.chat, isolationKey: '' });
    expect(recovery.status).toBe('recoverable_from_recovery_backup');
    expect(recovery.planId).toBeTruthy();
    expect(archive.hasRestorableRecoveryBackup).toBe(true);

    // 提交还原应恢复主备份数据（dataPrimary）
    const commit = await commitPreparedV2Recovery_ACU(recovery.planId!);
    expect(commit.status).toBe('committed');
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '主备份长剑']]);

    // B) 多个楼层的主备份互相冲突：保持原有拦截，两处一致判定不可自动还原
    resetHarness();
    h.chat = [
      aiMsg(
        { version: 2, logEntries: [] },
        {
          recoveryBackup: {
            version: 1,
            createdAt: 10,
            recoveryKind: 'repaired_full_checkpoint',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: dataPrimary },
              logEntries: [],
            },
          },
        },
      ),
      aiMsg(
        { version: 2, logEntries: [] },
        {
          recoveryBackup: {
            version: 1,
            createdAt: 20,
            recoveryKind: 'current_table_archive',
            sourceMessageIndex: 1,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 20, reason: 'init', data: dataHistory },
              logEntries: [],
            },
          },
        },
      ),
    ];

    expect(hasAnyRestorableRecoveryBackup_ACU(h.chat, '')).toBe(false);
    const conflictRec = await prepareV2Recovery_ACU({ chat: h.chat, isolationKey: '' });
    const conflictArc = await prepareCurrentTableArchive_ACU({ chat: h.chat, isolationKey: '' });
    expect(conflictRec.status).toBe('unrecoverable');
    expect(conflictRec.planId).toBeUndefined();
    expect(conflictArc.hasRestorableRecoveryBackup).toBe(false);
  });

  it('二（确认）：当前根仅为模板空表且同楼留有带数据旧备份时，不放宽 existing_active_base，两处口径与提交流程边界一致', async () => {
    const backupData = makeTableData({ sheet_0: makeSheet('背包', [['1', '旧备份道具']], { uid: 'inv' }) });
    h.chat = [
      aiMsg(
        {
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 20,
            reason: 'init',
            data: makeTableData({ sheet_0: makeSheet('背包', [], { uid: 'inv' }) }),
          },
          logEntries: [],
        },
        {
          recoveryBackup: {
            version: 1,
            createdAt: 10,
            recoveryKind: 'repaired_full_checkpoint',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: backupData },
              logEntries: [],
            },
          },
        },
      ),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    const rec = await prepareV2Recovery_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.isTemplateBaselineOnly).toBe(true);
    expect(diag.overallStatus).toBe('only_recovery_backup');
    expect(diag.recoveryBackup).toMatchObject({
      status: 'blocked',
      hasRestorableBackup: false,
      hasAnyBackupEvidence: true,
      blockedReasonCode: 'existing_active_base',
    });
    expect(hasAnyRestorableRecoveryBackup_ACU(h.chat, '')).toBe(false);
    // 现有 diagnoseV2Recovery 命中 full checkpoint 分支返回 healthy（无恢复计划）
    expect(rec.status).toBe('healthy');
    expect(rec.planId).toBeUndefined();
  });
});

describe('K3A 四：无坏记录对照用例（与 loadTableStateFromFramesV2Detailed_ACU 完全一致）', () => {
  beforeEach(resetHarness);

  function extractVisibleSheets(data: Record<string, any> | null | undefined): Record<string, any> {
    const out: Record<string, any> = {
      mate: data?.mate,
    };
    for (const key of Object.keys(data || {}).filter(k => k.startsWith('sheet_')).sort()) {
      out[key] = {
        uid: data![key].uid,
        name: data![key].name,
        content: data![key].content,
        orderNo: data![key].orderNo,
        sourceData: data![key].sourceData,
        updateConfig: data![key].updateConfig,
        exportConfig: data![key].exportConfig,
      };
    }
    return out;
  }

  it('原生路径：含改名归并、隐藏后恢复、data_replace（含移表）与 SQL 批次时，可见表结果与严格回放完全一致', async () => {
    h.storageMode = 'native';
    h.settings.storageMode = 'native';
    const templateObj = makeTableData({
      sheet_inv_new: makeSqlSheet('背包', 'inv_tbl', [], { uid: 'inv_new', orderNo: 0 }),
      sheet_quest: makeSqlSheet('任务', 'quest_tbl', [], { uid: 'quest', orderNo: 1 }),
    });
    h.chat = [
      // 消息 0：旧键 sheet_inv_old 与新键 sheet_inv_new 同名「背包」（触发改名/同表身份归并），另有 sheet_quest 与待移除表 sheet_tmp
      aiMsg(
        {
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: makeTableData({
              sheet_inv_old: makeSqlSheet('背包', 'inv_old_tbl', [['1', '旧铁剑']], { uid: 'inv_old', orderNo: 0 }),
              sheet_inv_new: makeSqlSheet('背包', 'inv_tbl', [['2', '新银剑']], { uid: 'inv_new', orderNo: 0 }),
              sheet_quest: makeSqlSheet('任务', 'quest_tbl', [['1', '初探']], { uid: 'quest', orderNo: 1 }),
              sheet_tmp: makeSqlSheet('临时表', 'tmp_tbl', [['1', '待删']], { uid: 'tmp', orderNo: 2 }),
            }),
          },
          logEntries: [],
        },
        {},
        {
          TavernDB_ACU_ScopedConfig: {
            version: 1,
            template: { '': { mode: 'chat_override', isolationKey: '', templateStr: JSON.stringify(templateObj) } },
          },
        },
      ),
      // 消息 1：隐藏 sheet_quest，并对归并后的背包用原生 row_upsert 写行
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'native-p1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_inv_new'],
          changedSheetKeys: ['sheet_inv_new'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_inv_old', rowId: '3', cells: ['3', '金剑'] },
          ],
        }],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'schema_change',
            sheetKey: 'sheet_quest',
            data: makeSqlSheet('任务', 'quest_tbl', [['1', '初探'], ['2', '隐藏前任务']], { uid: 'quest', orderNo: 1 }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 1 },
          },
        }],
      }),
      // 消息 2：data_replace 移除 sheet_tmp，保留背包最新内容
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'native-p2-replace',
          createdAt: 4,
          source: 'import',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_inv_new'],
          changedSheetKeys: ['sheet_inv_new'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: makeTableData({
              sheet_inv_new: makeSqlSheet('背包', 'inv_tbl', [['1', '旧铁剑'], ['2', '新银剑'], ['3', '金剑']], { uid: 'inv_new', orderNo: 0 }),
            }),
          }],
        }],
      }),
      // 消息 3：恢复隐藏表 sheet_quest，再通过 SQL 批次更新两张表
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 2,
          entryId: 'native-p3-sql',
          createdAt: 6,
          source: 'raw_sql_batch',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_inv_new', 'sheet_quest'],
          changedSheetKeys: ['sheet_inv_new', 'sheet_quest'],
          operations: [{
            kind: 'sql_batch',
            statements: [
              "INSERT INTO inv_tbl (row_id, name) VALUES (4, '龙剑')",
              "INSERT INTO quest_tbl (row_id, name) VALUES (3, '恢复后任务')",
            ],
          }],
        }],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 5,
            reason: 'schema_change',
            sheetKey: 'sheet_quest',
            data: makeSqlSheet('任务', 'quest_tbl', [['1', '初探'], ['2', '隐藏前任务']], { uid: 'quest', orderNo: 1 }),
            timeline: { kind: 'sheet_reveal', activateAtMessageIndex: 3, afterSeq: 1 },
          },
        }],
      }),
    ];

    const strict = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(strict).not.toBeNull();
    expect(diag.overallStatus).toBe('all_complete');
    expect(diag.scan.unreadableRecordCount).toBe(0);
    expect(extractVisibleSheets(diag.usableActiveTableData)).toEqual(extractVisibleSheets(strict!.data));
    expect(diag.sheetsByKey.sheet_tmp).toBeUndefined();
  });

  it('SQLite 路径：含改名归并、隐藏后恢复、data_replace（含移表）与 sql_sheet_batch/sql_batch 时，可见表结果与严格回放完全一致', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    const templateObj = makeTableData({
      sheet_inv_new: makeSqlSheet('背包', 'inv_tbl', [], { uid: 'inv_new', orderNo: 0 }),
      sheet_quest: makeSqlSheet('任务', 'quest_tbl', [], { uid: 'quest', orderNo: 1 }),
    });
    h.chat = [
      aiMsg(
        {
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: makeTableData({
              sheet_inv_old: makeSqlSheet('背包', 'inv_old_tbl', [['1', '旧铁剑']], { uid: 'inv_old', orderNo: 0 }),
              sheet_inv_new: makeSqlSheet('背包', 'inv_tbl', [['2', '新银剑']], { uid: 'inv_new', orderNo: 0 }),
              sheet_quest: makeSqlSheet('任务', 'quest_tbl', [['1', '初探']], { uid: 'quest', orderNo: 1 }),
              sheet_tmp: makeSqlSheet('临时表', 'tmp_tbl', [['1', '待删']], { uid: 'tmp', orderNo: 2 }),
            }),
          },
          logEntries: [],
        },
        {},
        {
          TavernDB_ACU_ScopedConfig: {
            version: 1,
            template: { '': { mode: 'chat_override', isolationKey: '', templateStr: JSON.stringify(templateObj) } },
          },
        },
      ),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'sqlite-p1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_inv_new'],
          changedSheetKeys: ['sheet_inv_new'],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: 'sheet_inv_old',
            tableName: 'inv_old_tbl',
            statements: ["INSERT INTO inv_old_tbl (row_id, name) VALUES (3, '金剑')"],
          }],
        }],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'schema_change',
            sheetKey: 'sheet_quest',
            data: makeSqlSheet('任务', 'quest_tbl', [['1', '初探'], ['2', '隐藏前任务']], { uid: 'quest', orderNo: 1 }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 1 },
          },
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'sqlite-p2-replace',
          createdAt: 4,
          source: 'import',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_inv_new'],
          changedSheetKeys: ['sheet_inv_new'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: makeTableData({
              sheet_inv_new: makeSqlSheet('背包', 'inv_tbl', [['1', '旧铁剑'], ['2', '新银剑'], ['3', '金剑']], { uid: 'inv_new', orderNo: 0 }),
            }),
          }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 2,
          entryId: 'sqlite-p3-sql',
          createdAt: 6,
          source: 'raw_sql_batch',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_inv_new', 'sheet_quest'],
          changedSheetKeys: ['sheet_inv_new', 'sheet_quest'],
          operations: [
            {
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_inv_new',
              tableName: 'inv_tbl',
              statements: ["UPDATE inv_tbl SET name = '精锻金剑' WHERE row_id = 3"],
            },
            {
              kind: 'sql_batch',
              statements: [
                "INSERT INTO inv_tbl (row_id, name) VALUES (4, '龙剑')",
                "INSERT INTO quest_tbl (row_id, name) VALUES (3, '恢复后任务')",
              ],
            },
          ],
        }],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 5,
            reason: 'schema_change',
            sheetKey: 'sheet_quest',
            data: makeSqlSheet('任务', 'quest_tbl', [['1', '初探'], ['2', '隐藏前任务']], { uid: 'quest', orderNo: 1 }),
            timeline: { kind: 'sheet_reveal', activateAtMessageIndex: 3, afterSeq: 1 },
          },
        }],
      }),
    ];

    const strict = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(strict).not.toBeNull();
    expect(diag.overallStatus).toBe('all_complete');
    expect(diag.scan.unreadableRecordCount).toBe(0);
    expect(extractVisibleSheets(diag.usableActiveTableData)).toEqual(extractVisibleSheets(strict!.data));
    expect(diag.sheetsByKey.sheet_tmp).toBeUndefined();
  });
});

describe('K3A 复核阻断 B2：DSL 下标按含冻结表的逻辑顺序解析且结构损坏后不信任下标', () => {
  beforeEach(resetHarness);

  it('B2a：冻结表之后的 DSL 命令命中冻结表下标时，绝不串写进后续完好表', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '主线1']], { uid: 'quest', orderNo: 1 }),
            sheet_2: makeSheet('角色', [['1', '勇者']], { uid: 'hero', orderNo: 2 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2a-corrupt-sheet1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'corrupt' as any },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2a-dsl-hit-frozen',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'table_edit_dsl', text: 'insertRow(1, {"0":"脏任务写入"})' },
          ],
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.scan.unreadableRecordCount).toBe(1);
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(true);
    expect(result.completeSheetKeys).toEqual(['sheet_0', 'sheet_2']);
    expect(result.partialSheetKeys).toEqual(['sheet_1']);
    expect(result.sheetsByKey.sheet_2.data?.content).toEqual([['row_id', '名称'], ['1', '勇者']]);
    expect(result.sheetsByKey.sheet_2.lastUsableMessageIndex).toBe(0);
    expect(result.sheetsByKey.sheet_1).toMatchObject({
      status: 'partial',
      lastUsableMessageIndex: 0,
      missingFromMessageIndex: 1,
    });
  });

  it('B2b：冻结表占位后，DSL 只命中完好表（包括冻结表之后的下标）时写到正确的表', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '主线1']], { uid: 'quest', orderNo: 1 }),
            sheet_2: makeSheet('角色', [['1', '勇者']], { uid: 'hero', orderNo: 2 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2b-corrupt-sheet1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'corrupt' as any },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2b-dsl-hit-healthy',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0', 'sheet_2'],
          changedSheetKeys: ['sheet_0', 'sheet_2'],
          operations: [
            { kind: 'table_edit_dsl', text: 'insertRow(0, {"0":"银剑"})\ninsertRow(2, {"0":"法师"})' },
          ],
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.scan.unreadableRecordCount).toBe(1);
    expect(result.completeSheetKeys).toEqual(['sheet_0', 'sheet_2']);
    expect(result.partialSheetKeys).toEqual(['sheet_1']);
    expect(result.sheetsByKey.sheet_0.data?.content.map(r => r[1])).toEqual(['名称', '铁剑', '银剑']);
    expect(result.sheetsByKey.sheet_0.lastUsableMessageIndex).toBe(2);
    expect(result.sheetsByKey.sheet_2.data?.content.map(r => r[1])).toEqual(['名称', '勇者', '法师']);
    expect(result.sheetsByKey.sheet_2.lastUsableMessageIndex).toBe(2);
    expect(result.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '主线1']]);
  });

  it('B2c：DSL 同时命中冻结表与完好表时，按多表规则同时冻结且不写入完好表', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '主线1']], { uid: 'quest', orderNo: 1 }),
            sheet_2: makeSheet('角色', [['1', '勇者']], { uid: 'hero', orderNo: 2 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2c-corrupt-sheet1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'corrupt' as any },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2c-dsl-mixed',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1', 'sheet_2'],
          changedSheetKeys: ['sheet_1', 'sheet_2'],
          operations: [
            { kind: 'table_edit_dsl', text: 'insertRow(1, {"0":"坏表任务"})\ninsertRow(2, {"0":"不应写入角色"})' },
          ],
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.scan.unreadableRecordCount).toBe(2);
    expect(result.scan.records[1]).toMatchObject({
      messageIndex: 2,
      aiFloor: 3,
      attribution: 'multi_sheet',
      sheetKeys: ['sheet_1', 'sheet_2'],
      operationKind: 'table_edit_dsl',
    });
    expect(result.completeSheetKeys).toEqual(['sheet_0']);
    expect(result.partialSheetKeys).toEqual(['sheet_1', 'sheet_2']);
    expect(result.sheetsByKey.sheet_2).toMatchObject({
      status: 'partial',
      lastUsableMessageIndex: 0,
      missingFromMessageIndex: 2,
    });
    expect(result.sheetsByKey.sheet_2.data?.content).toEqual([['row_id', '名称'], ['1', '勇者']]);
  });

  it('B2d：坏的整表替换或坏的结构事件导致表增删/顺序不可信后，DSL 不得据此写入任何完好表', async () => {
    // 场景 1：坏的 sheet_replace 之后
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '主线1']], { uid: 'quest', orderNo: 1 }),
            sheet_2: makeSheet('角色', [['1', '勇者']], { uid: 'hero', orderNo: 2 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2d-bad-sheet-replace',
          createdAt: 2,
          source: 'manual_crud',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'sheet_replace', sheetKey: 'sheet_1', sheet: null as any, reason: 'manual_crud' },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2d-dsl-after-bad-replace',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [
            { kind: 'table_edit_dsl', text: 'insertRow(0, {"0":"不可信下标写入"})' },
          ],
        }],
      }),
    ];

    const resReplace = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(resReplace.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(resReplace.scan.canGuaranteeOtherSheetsIntact).toBe(false);
    expect(resReplace.completeSheetKeys).toEqual([]);
    expect(resReplace.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', '名称'], ['1', '铁剑']]);

    // 场景 2：坏的 sheetTimelineEvents（结构事件）之后
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '主线1']], { uid: 'quest', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'schema_change',
            sheetKey: 'sheet_1',
            data: null,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2d-dsl-after-bad-timeline',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [
            { kind: 'table_edit_dsl', text: 'insertRow(0, {"0":"结构损坏后写入"})' },
          ],
        }],
      }),
    ];

    const resTimeline = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(resTimeline.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(resTimeline.scan.canGuaranteeOtherSheetsIntact).toBe(false);
    expect(resTimeline.completeSheetKeys).toEqual([]);
    expect(resTimeline.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', '名称'], ['1', '铁剑']]);
  });
});

describe('K3A 复核阻断 B4：同名归并识别冻结表且 merge 不得掩盖旧行残缺', () => {
  beforeEach(resetHarness);

  it('B4a：sheet_old 损坏后以仅表头 sheet_introduction 引入同名 sheet_new，应归并成一张表并保持 partial', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_old: makeSheet('背包', [['1', '旧剑']], { uid: 'inv_old', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b4a-corrupt-old',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_old'],
          changedSheetKeys: ['sheet_old'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_old', rowId: '2', cells: 'corrupt' as any },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'schema_change',
            sheetKey: 'sheet_new',
            data: makeSheet('背包', [], { uid: 'inv_new', orderNo: 0 }),
            timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 2, afterSeq: 0 },
          },
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.allSheetKeys).toEqual(['sheet_old']);
    expect(result.completeSheetKeys).toEqual([]);
    expect(result.partialSheetKeys).toEqual(['sheet_old']);
    expect(result.sheetsByKey.sheet_new).toBeUndefined();
    expect(result.sheetsByKey.sheet_old).toMatchObject({
      status: 'partial',
      lastUsableMessageIndex: 0,
      missingFromMessageIndex: 1,
    });
    expect(result.sheetsByKey.sheet_old.data?.content).toEqual([['row_id', '名称'], ['1', '旧剑']]);
  });

  it('B4b：sheet_old 损坏后以带行数据的 sheet_introduction（schema_change）引入同名 sheet_new，merge 依赖残缺旧行故归并后仍不得标 complete', async () => {
    // 先验证无损坏时严格回放确实走 merge 并把 sheet_old 的旧行带进结果
    const healthyChat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_old: makeSheet('背包', [['1', '旧剑']], { uid: 'inv_old', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'schema_change',
            sheetKey: 'sheet_new',
            data: makeSheet('背包', [['2', '新剑']], { uid: 'inv_new', orderNo: 0 }),
            timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }),
    ];
    const strictMerged = await loadTableStateFromFramesV2Detailed_ACU(healthyChat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(Object.keys(strictMerged!.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_old']);
    expect(strictMerged!.data.sheet_old.content).toEqual([
      ['row_id', '名称'],
      ['1', '旧剑'],
      ['2', '新剑'],
    ]);

    // 真实损坏场景：消息 1 损坏 sheet_old，消息 2 用 schema_change + 完整行数据引入同名 sheet_new，消息 3 对 sheet_new 写入
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_old: makeSheet('背包', [['1', '旧剑']], { uid: 'inv_old', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b4b-corrupt-old',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_old'],
          changedSheetKeys: ['sheet_old'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_old', rowId: '2', cells: 'corrupt' as any },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'schema_change',
            sheetKey: 'sheet_new',
            data: makeSheet('背包', [['2', '新剑']], { uid: 'inv_new', orderNo: 0 }),
            timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 2, afterSeq: 0 },
          },
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b4b-after-intro-write',
          createdAt: 4,
          source: 'manual_fill',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_new'],
          changedSheetKeys: ['sheet_new'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_new', rowId: '3', cells: ['3', '后续药水'] },
          ],
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.allSheetKeys).toEqual(['sheet_old']);
    expect(result.completeSheetKeys).toEqual([]);
    expect(result.partialSheetKeys).toEqual(['sheet_old']);
    expect(result.sheetsByKey.sheet_new).toBeUndefined();
    expect(result.sheetsByKey.sheet_old).toMatchObject({
      status: 'partial',
      lastUsableMessageIndex: 0,
      missingFromMessageIndex: 1,
    });
    expect(result.sheetsByKey.sheet_old.data?.content).toEqual([['row_id', '名称'], ['1', '旧剑']]);
  });

  it('B4c：sheet_old 损坏后以 sheet_replace 引入同名 sheet_new，replace 模式不继承残缺旧行，归并成一张表并可解冻标 complete', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_old: makeSheet('背包', [['1', '旧剑']], { uid: 'inv_old', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b4c-corrupt-old',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_old'],
          changedSheetKeys: ['sheet_old'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_old', rowId: '2', cells: 'corrupt' as any },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b4c-replace-new',
          createdAt: 3,
          source: 'manual_crud',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_new'],
          changedSheetKeys: ['sheet_new'],
          operations: [{
            kind: 'sheet_replace',
            sheetKey: 'sheet_new',
            sheet: makeSheet('背包', [['1', '重铸剑']], { uid: 'inv_new', orderNo: 0 }),
            reason: 'manual_crud',
          }],
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.allSheetKeys).toEqual(['sheet_old']);
    expect(result.completeSheetKeys).toEqual(['sheet_old']);
    expect(result.partialSheetKeys).toEqual([]);
    expect(result.sheetsByKey.sheet_new).toBeUndefined();
    expect(result.sheetsByKey.sheet_old.data?.content).toEqual([['row_id', '名称'], ['1', '重铸剑']]);
    expect(result.sheetsByKey.sheet_old.lastUsableMessageIndex).toBe(2);
  });
});

describe('K3A 复核阻断 B3/B5：统一内容完整性判据（解冻、隐藏与无法归属后新表）', () => {
  beforeEach(resetHarness);

  it('B3a：坏表遇到仅表头的 sheet_replace / legacy sheet_replace / data_replace 均应解冻并继续推进', async () => {
    // 1) operation sheet_replace (manual_crud, 仅表头) -> row_upsert
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '旧任务']], { uid: 'quest', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3a-corrupt-sheet1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'corrupt' as any }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3a-header-only-replace',
          createdAt: 3,
          source: 'manual_crud',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{
            kind: 'sheet_replace',
            sheetKey: 'sheet_1',
            sheet: makeSheet('任务', [], { uid: 'quest', orderNo: 1 }),
            reason: 'manual_crud',
          }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3a-after-replace-upsert',
          createdAt: 4,
          source: 'manual_fill',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '1', cells: ['1', '新任务'] }],
        }],
      }),
    ];

    const resOp = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(resOp.scan.unreadableRecordCount).toBe(1);
    expect(resOp.completeSheetKeys).toEqual(['sheet_0', 'sheet_1']);
    expect(resOp.sheetsByKey.sheet_1).toMatchObject({
      status: 'complete',
      hasTrustedData: true,
      lastUsableMessageIndex: 3,
      lastUsableAiFloor: 4,
    });
    expect(resOp.sheetsByKey.sheet_1.missingFromMessageIndex).toBeUndefined();
    expect(resOp.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '新任务']]);

    // 2) legacy patch sheet_replace (仅表头) -> row_upsert
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_1: makeSheet('任务', [['1', '旧任务']], { uid: 'quest', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3a-legacy-bad',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          patches: [{ kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'corrupt' as any }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3a-legacy-replace',
          createdAt: 3,
          source: 'manual_crud',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          patches: [{ kind: 'sheet_replace', sheetKey: 'sheet_1', sheet: makeSheet('任务', [], { uid: 'quest', orderNo: 0 }) }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3a-legacy-after',
          createdAt: 4,
          source: 'manual_fill',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          patches: [{ kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '1', cells: ['1', '补丁新任务'] }],
        }],
      }),
    ];

    const resLegacy = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(resLegacy.completeSheetKeys).toEqual(['sheet_1']);
    expect(resLegacy.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '补丁新任务']]);

    // 3) data_replace (0 行) 解冻坏表
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_1: makeSheet('任务', [['1', '旧任务']], { uid: 'quest', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3a-dr-bad',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'corrupt' as any }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3a-dr-empty',
          createdAt: 3,
          source: 'import',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: makeTableData({
              sheet_1: makeSheet('任务', [], { uid: 'quest', orderNo: 0 }),
            }),
          }],
        }],
      }),
    ];

    const resDr = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(resDr.completeSheetKeys).toEqual(['sheet_1']);
    expect(resDr.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称']]);
    expect(resDr.sheetsByKey.sheet_1.lastUsableMessageIndex).toBe(2);
  });

  it('B3b：坏表遇到仅表头的 schema_change sheet_hide 时，转 hidden 且移出 usableActiveTableData，同时保留原最后可用内容与冻结状态', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '旧任务']], { uid: 'quest', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3b-corrupt-sheet1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'corrupt' as any }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'schema_change',
            sheetKey: 'sheet_1',
            data: makeSheet('任务', [], { uid: 'quest', orderNo: 1 }),
            hideSourcePresetName: '切模板A',
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 2, afterSeq: 0 },
          },
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.hiddenSheetKeys).toEqual(['sheet_1']);
    expect(result.sheetsByKey.sheet_1).toMatchObject({
      visibility: 'hidden',
      isHidden: true,
      status: 'partial',
      hasTrustedData: true,
      lastUsableMessageIndex: 0,
      lastUsableAiFloor: 1,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
      hideSourcePresetName: '切模板A',
    });
    expect(result.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '旧任务']]);
    expect(Object.keys(result.usableActiveTableData || {}).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_0']);
  });

  it('B5：无法归属坏记录后，仅表头 sheet_replace 引入的新表可标 complete 并继续推进；仅表头 sheet_introduction 引入的新表标 partial 并冻结、补齐 missingFrom 与 unreadableRecords 且后续增量不推进', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      // 消息 1：logEntries 为 'corrupt'（无法归属坏记录）
      aiMsg({ version: 2, logEntries: 'corrupt' }),
      // 消息 2：分别用仅表头的 sheet_replace 和仅表头的 sheet_introduction 引入两张新表
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b5-replace-new',
          createdAt: 3,
          source: 'manual_crud',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_new_replace'],
          changedSheetKeys: ['sheet_new_replace'],
          operations: [{
            kind: 'sheet_replace',
            sheetKey: 'sheet_new_replace',
            sheet: makeSheet('新替换表', [], { uid: 'new_rep', orderNo: 1 }),
            reason: 'manual_crud',
          }],
        }],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 4,
            reason: 'schema_change',
            sheetKey: 'sheet_new_intro',
            data: makeSheet('新引入表', [], { uid: 'new_intro', orderNo: 2 }),
            timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 2, afterSeq: 1 },
          },
        }],
      }),
      // 消息 3：对两张新表都做 row_upsert
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b5-after-upsert',
          createdAt: 5,
          source: 'manual_fill',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_new_replace', 'sheet_new_intro'],
          changedSheetKeys: ['sheet_new_replace', 'sheet_new_intro'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_new_replace', rowId: '1', cells: ['1', '替换后写入'] },
            { kind: 'row_upsert', sheetKey: 'sheet_new_intro', rowId: '1', cells: ['1', '不应推进的写入'] },
          ],
        }],
      }),
    ];

    const result = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(result.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(result.scan.canGuaranteeOtherSheetsIntact).toBe(false);

    // 仅表头 sheet_replace 完整决定了内容 -> 可标 complete 并应用消息 3 增量
    expect(result.completeSheetKeys).toEqual(['sheet_new_replace']);
    expect(result.sheetsByKey.sheet_new_replace).toMatchObject({
      status: 'complete',
      affectedByUnattributableRecord: false,
      lastUsableMessageIndex: 3,
      lastUsableAiFloor: 4,
    });
    expect(result.sheetsByKey.sheet_new_replace.missingFromMessageIndex).toBeUndefined();
    expect(result.sheetsByKey.sheet_new_replace.data?.content).toEqual([
      ['row_id', '名称'],
      ['1', '替换后写入'],
    ]);

    // 仅表头 sheet_introduction 不能完整决定内容 -> partial + 冻结 + 补齐 missingFrom 与 unreadableRecords + 消息 3 不推进
    expect(result.partialSheetKeys).toEqual(['sheet_0', 'sheet_new_intro']);
    expect(result.sheetsByKey.sheet_new_intro).toMatchObject({
      status: 'partial',
      affectedByUnattributableRecord: true,
      lastUsableMessageIndex: 2,
      lastUsableAiFloor: 3,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
    });
    expect(result.sheetsByKey.sheet_new_intro.unreadableRecords).toHaveLength(1);
    expect(result.sheetsByKey.sheet_new_intro.unreadableRecords[0].messageIndex).toBe(1);
    expect(result.sheetsByKey.sheet_new_intro.data?.content).toEqual([['row_id', '名称']]);
  });
});

describe('K3A 复核阻断 B1：合法历史不得被误报', () => {
  beforeEach(resetHarness);

  it('B1a：data_replace 移除旧表换新表（同名同 DDL）且存在同名隐藏表时，活跃表别名不歧义，与严格回放一致', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_old: makeSqlSheet('背包', 'inv_tbl', [['1', '旧铁剑']], { uid: 'inv_old', orderNo: 0 }),
            sheet_hid_old: makeSqlSheet('任务', 'quest_tbl', [['1', '旧任务']], { uid: 'quest_old', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1a-data-replace',
          createdAt: 2,
          source: 'import',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_new', 'sheet_quest_active'],
          changedSheetKeys: ['sheet_new', 'sheet_quest_active'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: makeTableData({
              sheet_new: makeSqlSheet('背包', 'inv_tbl', [['1', '新铁剑']], { uid: 'inv_new', orderNo: 0 }),
              sheet_quest_active: makeSqlSheet('任务', 'quest_tbl', [['1', '新任务']], { uid: 'quest_active', orderNo: 1 }),
            }),
          }],
        }],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 1.5,
            reason: 'schema_change',
            sheetKey: 'sheet_hid_old',
            data: makeSqlSheet('任务', 'quest_tbl', [['1', '旧任务']], { uid: 'quest_old', orderNo: 1 }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1a-sql-insert',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_new', 'sheet_quest_active'],
          changedSheetKeys: ['sheet_new', 'sheet_quest_active'],
          operations: [
            {
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_new',
              tableName: 'inv_tbl',
              statements: ["INSERT INTO inv_tbl (row_id, name) VALUES (2, '银剑')"],
            },
            {
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_quest_active',
              tableName: 'quest_tbl',
              statements: ["INSERT INTO quest_tbl (row_id, name) VALUES (2, '主线2')"],
            },
          ],
        }],
      }),
    ];

    const strict = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(strict).not.toBeNull();
    expect(strict!.data.sheet_new.content).toEqual([['row_id', 'name'], ['1', '新铁剑'], ['2', '银剑']]);
    expect(strict!.data.sheet_quest_active.content).toEqual([['row_id', 'name'], ['1', '新任务'], ['2', '主线2']]);

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.scan.unreadableRecordCount).toBe(0);
    expect(diag.overallStatus).toBe('all_complete');
    expect(diag.sheetsByKey.sheet_new.data?.content).toEqual(strict!.data.sheet_new.content);
    expect(diag.sheetsByKey.sheet_quest_active.data?.content).toEqual(strict!.data.sheet_quest_active.content);
  });

  it('B1b：休眠表 sql_sheet_batch 在归属判断之前跳过，与严格回放一致不误报', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    const dormantSheet = {
      uid: 'dormant',
      name: '休眠表',
      content: [['row_id', '']],
      sourceData: {},
      updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
      exportConfig: {},
      orderNo: 1,
    };
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            sheet_dormant: dormantSheet,
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1b-dormant-sql',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_dormant'],
          changedSheetKeys: ['sheet_dormant'],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: 'sheet_dormant',
            tableName: 'dormant_tbl',
            statements: ["INSERT INTO totally_unknown_dormant_tbl (row_id) VALUES (1)"],
          }],
        }],
      }),
    ];

    const strict = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(strict).not.toBeNull();

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.scan.unreadableRecordCount).toBe(0);
    expect(diag.overallStatus).toBe('all_complete');
  });

  it('B1c：ALTER TABLE RENAME TO、CREATE TABLE、CREATE/DROP INDEX、WITH AS MATERIALIZED 严格回放通过且扫描不误报', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('invtbl', 'invtbl', [['1', '铁剑']], { orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1c-legal-sql-variants',
          createdAt: 2,
          source: 'raw_sql_batch',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [
            {
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_0',
              tableName: 'invtbl',
              statements: [
                'CREATE INDEX IF NOT EXISTS idx_inv_name ON invtbl (name)',
                'DROP INDEX IF EXISTS idx_inv_name',
                "WITH cte AS MATERIALIZED (SELECT 2 AS id, '钢剑' AS nm) INSERT INTO invtbl (row_id, name) SELECT id, nm FROM cte",
              ],
            },
            {
              kind: 'sql_batch',
              statements: [
                'ALTER TABLE invtbl RENAME TO invtbl_bak',
                'CREATE TABLE invtbl (row_id INTEGER PRIMARY KEY, name TEXT)',
                'INSERT INTO invtbl (row_id, name) SELECT row_id, name FROM invtbl_bak',
                'DROP TABLE invtbl_bak',
              ],
            },
          ],
        }],
      }),
    ];

    const strict = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(strict).not.toBeNull();
    expect(strict!.data.sheet_0.content).toEqual([['row_id', 'name'], ['1', '铁剑'], ['2', '钢剑']]);

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.scan.unreadableRecordCount).toBe(0);
    expect(diag.overallStatus).toBe('all_complete');
    expect(diag.sheetsByKey.sheet_0.data?.content).toEqual(strict!.data.sheet_0.content);
  });

  it('B1d：空文本 table_edit_dsl 与严格回放一致不记坏（含存在冻结表时）', async () => {
    // 1) 无损坏：严格回放通过且扫描 0 坏记录
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1d-empty-dsl',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: [],
          changedSheetKeys: [],
          operations: [
            { kind: 'table_edit_dsl', text: '' },
            { kind: 'table_edit_dsl', text: '   \n\t  ' },
          ],
        }],
      }),
    ];

    const strict = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(strict).not.toBeNull();

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.scan.unreadableRecordCount).toBe(0);
    expect(diag.overallStatus).toBe('all_complete');

    // 2) 存在冻结表时，空文本 table_edit_dsl 仍不得记坏或连带冻结完好表
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSheet('任务', [['1', '主线1']], { uid: 'quest', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1d-corrupt-sheet1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'corrupt' as any }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1d-empty-dsl-with-frozen',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: [],
          changedSheetKeys: [],
          operations: [{ kind: 'table_edit_dsl', text: '   ' }],
        }],
      }),
    ];

    const diagWithFrozen = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagWithFrozen.scan.unreadableRecordCount).toBe(1);
    expect(diagWithFrozen.scan.canGuaranteeOtherSheetsIntact).toBe(true);
    expect(diagWithFrozen.completeSheetKeys).toEqual(['sheet_0']);
  });

  it('B1e：已移除或已隐藏表的 row_upsert/row_delete/meta_update 按严格回放规则跳过，严格抛错或无基底缺表仍记坏', async () => {
    // 1) 已被 data_replace 移除或 sheet_hide 隐藏的表：普通 row_upsert/row_delete/meta_update 跳过，严格回放通过
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            sheet_removed: makeSheet('待移除', [['1', '旧']], { uid: 'rem', orderNo: 1 }),
            sheet_hidden: makeSheet('待隐藏', [['1', '藏']], { uid: 'hid', orderNo: 2 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1e-remove-and-hide',
          createdAt: 2,
          source: 'import',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: makeTableData({
              sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            }),
          }],
        }],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 1.5,
            reason: 'schema_change',
            sheetKey: 'sheet_hidden',
            data: makeSheet('待隐藏', [['1', '藏']], { uid: 'hid', orderNo: 2 }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1e-skip-removed-and-hidden',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_removed', 'sheet_hidden'],
          changedSheetKeys: ['sheet_removed', 'sheet_hidden'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_removed', rowId: '2', cells: ['2', '跳过'] },
            { kind: 'row_delete', sheetKey: 'sheet_removed', rowId: '1' },
            { kind: 'meta_update', sheetKey: 'sheet_removed', meta: { name: '新名' } },
            { kind: 'row_upsert', sheetKey: 'sheet_hidden', rowId: '2', cells: ['2', '跳过隐藏'] },
          ],
        }],
      }),
    ];

    const strictSkip = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(strictSkip).not.toBeNull();

    const diagSkip = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagSkip.scan.unreadableRecordCount).toBe(0);
    expect(diagSkip.overallStatus).toBe('all_complete');

    // 2) 严格回放会抛错的情形：对已移除表做空 row_id 的 row_upsert 删除 -> 严格回放抛错，扫描仍记坏
    h.chat.push(aiMsg({
      version: 2,
      logEntries: [{
        seq: 1,
        entryId: 'b1e-empty-rowid-delete-throw',
        createdAt: 4,
        source: 'manual_fill',
        targetMessageIndex: 3,
        aiFloor: 4,
        filledSheetKeys: ['sheet_removed'],
        changedSheetKeys: ['sheet_removed'],
        operations: [
          { kind: 'row_upsert', sheetKey: 'sheet_removed', rowId: '1', cells: ['', '触发删除抛错'] },
        ],
      }],
    }));
    await expect(loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    })).rejects.toThrow(/row_upsert/);

    const diagThrow = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagThrow.scan.unreadableRecordCount).toBe(1);
    expect(diagThrow.scan.records[0]).toMatchObject({
      messageIndex: 3,
      attribution: 'single_sheet',
      sheetKeys: ['sheet_removed'],
      operationKind: 'row_upsert',
    });

    // 3) 从未有可信基底的幽灵表（非可信移除/隐藏）：必须记坏，不得放过
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1e-missing-base-ghost',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_ghost'],
          changedSheetKeys: ['sheet_ghost'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_ghost', rowId: '1', cells: ['1', '无基底写入'] },
          ],
        }],
      }),
    ];
    const diagGhost = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagGhost.scan.unreadableRecordCount).toBe(1);
    expect(diagGhost.scan.records[0]).toMatchObject({
      messageIndex: 1,
      attribution: 'single_sheet',
      sheetKeys: ['sheet_ghost'],
    });
  });

  it('B1f：存在冻结表时，sql_sheet_batch 无法静态归属但能证明不涉及冻结表时可试执行并按导出差异更新，涉及冻结表时不得试执行', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            sheet_1: makeSqlSheet('任务', 'quest_tbl', [['1', '初探']], { orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      // 消息 1：损坏 sheet_1
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1f-corrupt-sheet1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: 'sheet_1',
            tableName: 'quest_tbl',
            statements: ["INSERT INTO quest_tbl (row_id, missing_col) VALUES (2, '坏')"],
          }],
        }],
      }),
      // 消息 2：对完好表 sheet_0 执行含 CREATE TABLE 的 sql_sheet_batch（不涉及冻结的 quest_tbl）
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1f-disjoint-try-exec',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: 'sheet_0',
            tableName: 'inv_tbl',
            statements: [
              'CREATE TEMP TABLE temp_extra_tbl (row_id INTEGER PRIMARY KEY, name TEXT)',
              "INSERT INTO temp_extra_tbl (row_id, name) VALUES (2, '试执行银剑')",
              'INSERT INTO inv_tbl (row_id, name) SELECT row_id, name FROM temp_extra_tbl',
              'DROP TABLE temp_extra_tbl',
            ],
          }],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.scan.unreadableRecordCount).toBe(1);
    expect(diag.scan.canGuaranteeOtherSheetsIntact).toBe(true);
    expect(diag.sheetsByKey.sheet_0.status).toBe('complete');
    expect(diag.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', 'name'], ['1', '铁剑'], ['2', '试执行银剑']]);
    expect(diag.sheetsByKey.sheet_1.status).toBe('partial');
  });
});

describe('K3A 一并处理：DROP 冻结表移除与合法场景全字段严格回放对照', () => {
  beforeEach(resetHarness);

  it('单条操作只 DROP 一张已冻结的表时，该表应移除不再以 partial 残留，坏记录明细保留在 scan.records', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            sheet_1: makeSqlSheet('任务', 'quest_tbl', [['1', '旧任务']], { orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      // 消息 1：损坏 sheet_1
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'drop-frozen-corrupt',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: 'sheet_1',
            tableName: 'quest_tbl',
            statements: ["INSERT INTO quest_tbl (row_id, bad_col) VALUES (2, '坏')"],
          }],
        }],
      }),
      // 消息 2：单条操作只 DROP 已冻结的 quest_tbl
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'drop-frozen-table',
          createdAt: 3,
          source: 'raw_sql_batch',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{
            kind: 'sql_batch',
            statements: ['DROP TABLE IF EXISTS quest_tbl'],
          }],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    // 坏记录明细仍保留在 scan.records
    expect(diag.scan.unreadableRecordCount).toBe(1);
    expect(diag.scan.records[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      attribution: 'single_sheet',
      sheetKeys: ['sheet_1'],
    });
    // sheet_1 已被 DROP 移除，不再以 partial 残留
    expect(diag.allSheetKeys).toEqual(['sheet_0']);
    expect(diag.partialSheetKeys).toEqual([]);
    expect(diag.completeSheetKeys).toEqual(['sheet_0']);
    expect(diag.sheetsByKey.sheet_1).toBeUndefined();
  });

  it('严格回放全字段对照（含 uid/orderNo/sourceData/updateConfig/exportConfig/mate 及 B1 合法场景）：内容一致且根后坏记录为 0', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    const dormantSheet = {
      uid: 'dormant',
      name: '休眠表',
      content: [['row_id', '']],
      sourceData: { note: 'dormant-meta' },
      updateConfig: { contextDepth: 3, updateFrequency: 2, batchSize: 4, skipFloors: 1, groupId: 7 },
      exportConfig: { enabled: true },
      orderNo: 2,
    };
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_old: makeSqlSheet('invtbl', 'invtbl', [['1', '旧铁剑']], {
              uid: 'inv_old',
              orderNo: 0,
              exportConfig: { format: 'md' },
            }),
            sheet_removed: makeSheet('旧临时表', [['1', '临时']], { uid: 'rem', orderNo: 1 }),
            sheet_hid: makeSqlSheet('隐藏任务', 'hid_tbl', [['1', '密令']], { uid: 'hid', orderNo: 3 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'parity-replace',
          createdAt: 2,
          source: 'import',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_new', 'sheet_dormant'],
          changedSheetKeys: ['sheet_new', 'sheet_dormant'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: makeTableData({
              sheet_new: makeSqlSheet('invtbl', 'invtbl', [['1', '新铁剑']], {
                uid: 'inv_new',
                orderNo: 0,
                exportConfig: { format: 'json' },
              }),
              sheet_dormant: dormantSheet,
            }),
          }],
        }],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 1.5,
            reason: 'schema_change',
            sheetKey: 'sheet_hid',
            data: makeSqlSheet('隐藏任务', 'hid_tbl', [['1', '密令']], { uid: 'hid', orderNo: 3 }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'parity-legal-ops',
          createdAt: 3,
          source: 'raw_sql_batch',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_new'],
          changedSheetKeys: ['sheet_new'],
          operations: [
            { kind: 'table_edit_dsl', text: '   ' },
            { kind: 'row_upsert', sheetKey: 'sheet_removed', rowId: '2', cells: ['2', '跳过已移除'] },
            { kind: 'row_delete', sheetKey: 'sheet_hid', rowId: '1' },
            { kind: 'meta_update', sheetKey: 'sheet_removed', meta: { name: '跳过元更新' } },
            {
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_dormant',
              tableName: 'dormant_tbl',
              statements: ['INSERT INTO nonexistent_dormant_tbl (row_id) VALUES (1)'],
            },
            {
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_new',
              tableName: 'invtbl',
              statements: [
                'CREATE INDEX IF NOT EXISTS idx_parity_name ON invtbl (name)',
                'DROP INDEX IF EXISTS idx_parity_name',
                "WITH cte AS MATERIALIZED (SELECT 2 AS id, '圣剑' AS nm) INSERT INTO invtbl (row_id, name) SELECT id, nm FROM cte",
              ],
            },
            {
              kind: 'sql_batch',
              statements: [
                'ALTER TABLE invtbl RENAME TO invtbl_mig',
                'CREATE TABLE invtbl (row_id INTEGER PRIMARY KEY, name TEXT)',
                'INSERT INTO invtbl (row_id, name) SELECT row_id, name FROM invtbl_mig',
                'DROP TABLE invtbl_mig',
              ],
            },
          ],
        }],
      }),
    ];

    const strict = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(strict).not.toBeNull();
    expect(diag.overallStatus).toBe('all_complete');
    expect(diag.scan.atOrAfterRootUnreadableCount).toBe(0);
    expect(diag.scan.unreadableRecordCount).toBe(0);
    const extractFull = (data: Record<string, any> | null | undefined) => {
      const out: Record<string, any> = { mate: data?.mate };
      for (const key of Object.keys(data || {}).filter(k => k.startsWith('sheet_')).sort()) {
        out[key] = {
          uid: data![key].uid,
          name: data![key].name,
          content: data![key].content,
          orderNo: data![key].orderNo,
          sourceData: data![key].sourceData,
          updateConfig: data![key].updateConfig,
          exportConfig: data![key].exportConfig,
        };
      }
      return out;
    };
    expect(extractFull(diag.usableActiveTableData)).toEqual(extractFull(strict!.data));
  });
});

describe('K3A 增量复核收敛：严格回放优先与 7 项阻断回归', () => {
  beforeEach(() => {
    resetHarness();
  });

  it('阶段 1（严格回放优先）：阻断 5 合法历史与阻断 7 合法历史直接与严格回放完全一致，且不写回放缓存/保留隐藏表与准确楼层', async () => {
    // 1) 阻断 5 合法历史：第 1 楼 sheet_0（1行），第 2 楼 sheet_replace 引入同名 sheet_old，第 3 楼 perSheetCheckpoints.sheet_old (manual, 1行新行)
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '勇者']], { uid: 'role_0', orderNo: 0 }),
            sheet_keep: makeSheet('背包表', [['1', '木剑']], { uid: 'bag_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b5-replace',
          createdAt: 2,
          source: 'manual_edit',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_old'],
          changedSheetKeys: ['sheet_old'],
          operations: [{
            kind: 'sheet_replace',
            sheetKey: 'sheet_old',
            sheet: makeSheet('角色表', [['1', '勇者']], { uid: 'role_old', orderNo: 0 }),
          }],
        }],
      }),
      aiMsg({
        version: 2,
        perSheetCheckpoints: {
          sheet_old: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'manual',
            sheetKey: 'sheet_old',
            data: makeSheet('角色表', [['2', '法师']], { uid: 'role_old', orderNo: 0 }),
          },
        },
        logEntries: [],
      }),
    ];

    const chatBefore = JSON.parse(JSON.stringify(h.chat));
    const runtimeBefore = JSON.parse(JSON.stringify(independentTableStates_ACU));

    const diagB5 = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    // 只读证明：随后在宿主聊天上跑严格回放不得命中 liveReplayCache（replayReuseCount 必须为 0）
    const strictB5 = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });

    expect(strictB5).not.toBeNull();
    expect(strictB5!.metrics.replayReuseCount).toBe(0);
    expect(h.chat).toEqual(chatBefore);
    expect(independentTableStates_ACU).toEqual(runtimeBefore);
    expect(h.save).not.toHaveBeenCalled();

    expect(diagB5.overallStatus).toBe('all_complete');
    expect(diagB5.scan.atOrAfterRootUnreadableCount).toBe(0);
    expect(diagB5.sheetsByKey.sheet_0.data?.content).toEqual(strictB5!.data.sheet_0.content);
    expect(diagB5.sheetsByKey.sheet_0.data?.content).toEqual([
      ['row_id', '名称'],
      ['1', '勇者'],
      ['2', '法师'],
    ]);
    expect(diagB5.sheetsByKey.sheet_0.lastUsableMessageIndex).toBeUndefined();
    expect(diagB5.sheetsByKey.sheet_0.lastUsableAiFloor).toBeUndefined();
    // 严格回放优先路径下完好的活跃表不再推算并输出 lastUsable* 字段
    expect(diagB5.sheetsByKey.sheet_keep.lastUsableMessageIndex).toBeUndefined();
    expect(diagB5.sheetsByKey.sheet_keep.lastUsableAiFloor).toBeUndefined();

    // 2) 阻断 7 合法历史：三张表且 getSortedSheetKeys_ACU 返回空（通过不匹配的 chatSheetGuide 触发对象键序回退）
    resetHarness();
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('表A', 'tbl_z', [['1', 'A1']], { uid: 'a', orderNo: 0 }),
            sheet_1: makeSqlSheet('表B', 'tbl_m', [['1', 'B1']], { uid: 'b', orderNo: 1 }),
            sheet_2: makeSqlSheet('表C', 'tbl_a', [['1', 'C1']], { uid: 'c', orderNo: 2 }),
          }),
        },
        logEntries: [],
      }, {
        // 仅含不匹配键的指导表，使 getSortedSheetKeys_ACU 返回空数组并回退 Object.keys
        sheetGuide: {
          sheet_unrelated_guide: { name: '无关指导表', orderNo: 0 },
        },
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b7-op',
          createdAt: 2,
          source: 'raw_sql_batch',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [
            {
              kind: 'sheet_replace',
              sheetKey: 'sheet_0',
              sheet: makeSqlSheet('表A', 'tbl_z', [], { uid: 'a', orderNo: 0 }),
            },
            {
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_1',
              tableName: 'tbl_m',
              statements: ["INSERT INTO tbl_m (row_id, name) VALUES (2, 'B2')"],
            },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b7-dsl',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'table_edit_dsl', text: 'updateRow(2, 0, {"0":"C1改"})' },
          ],
        }],
      }),
    ];

    const strictB7 = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const diagB7 = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    expect(strictB7).not.toBeNull();
    expect(diagB7.overallStatus).toBe('all_complete');
    expect(diagB7.scan.atOrAfterRootUnreadableCount).toBe(0);
    expect(diagB7.sheetsByKey.sheet_0.data?.content).toEqual(strictB7!.data.sheet_0.content);
    expect(diagB7.sheetsByKey.sheet_1.data?.content).toEqual(strictB7!.data.sheet_1.content);
    expect(diagB7.sheetsByKey.sheet_2.data?.content).toEqual(strictB7!.data.sheet_2.content);
  });

  it('阶段 1（严格回放优先）：起点后有坏 storageFrame 且严格回放不报错时仍报告坏记录，不得返回 all_complete', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '木剑']], { uid: 'bag', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg('CORRUPT_STORAGE_FRAME' as any),
    ];

    // 严格回放收集帧时跳过坏帧，本身不报错
    const strict = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(strict).not.toBeNull();

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.overallStatus).not.toBe('all_complete');
    expect(diag.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(diag.scan.records[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      scope: 'at_or_after_root',
      artifactKind: 'storage_frame',
      attribution: 'unattributable',
    });
  });

  it('阶段 1（严格回放优先）：起点前坏记录照常列出不影响完好态，隐藏表从根前与根后 sheet_hide 保留且不与活跃表重复', async () => {
    h.chat = [
      // 第 0 楼（起点前）：根前隐藏表事件
      aiMsg({
        version: 2,
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 1,
            reason: 'schema_change',
            sheetKey: 'sheet_hid_pre',
            hideSourcePresetName: '旧预设A',
            data: makeSheet('根前隐藏表', [['1', '秘籍']], { uid: 'hid_pre', orderNo: 2 }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        }],
        logEntries: [],
      }),
      // 第 1 楼（起点前）：损坏帧
      aiMsg('BAD_PRE_ROOT_FRAME' as any),
      // 第 2 楼（起点）：full checkpoint
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 2,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('背包', [['1', '铁剑']], { uid: 'bag', orderNo: 0 }),
            sheet_hid_post: makeSheet('根后隐藏表', [['1', '旧任务']], { uid: 'hid_post', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      // 第 3 楼：隐藏 sheet_hid_post 并更新 sheet_0
      aiMsg({
        version: 2,
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'schema_change',
            sheetKey: 'sheet_hid_post',
            hideSourcePresetName: '旧预设B',
            data: makeSheet('根后隐藏表', [['1', '旧任务']], { uid: 'hid_post', orderNo: 1 }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 3, afterSeq: 0 },
          },
        }],
        logEntries: [{
          seq: 1,
          entryId: 'upd-bag',
          createdAt: 3,
          source: 'manual_edit',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{
            kind: 'row_upsert',
            sheetKey: 'sheet_0',
            rowId: '2',
            cells: ['2', '银剑'],
          }],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.overallStatus).toBe('all_complete');
    expect(diag.scan.beforeRootUnreadableCount).toBe(1);
    expect(diag.scan.atOrAfterRootUnreadableCount).toBe(0);
    expect(diag.completeSheetKeys.sort()).toEqual(['sheet_0', 'sheet_hid_post', 'sheet_hid_pre']);
    expect(diag.hiddenSheetKeys.sort()).toEqual(['sheet_hid_post', 'sheet_hid_pre']);
    expect(diag.sheetsByKey.sheet_hid_pre).toMatchObject({
      isHidden: true,
      status: 'complete',
      hideSourcePresetName: '旧预设A',
      lastUsableMessageIndex: 0,
      lastUsableAiFloor: 1,
    });
    expect(diag.sheetsByKey.sheet_hid_post).toMatchObject({
      isHidden: true,
      status: 'complete',
      hideSourcePresetName: '旧预设B',
      lastUsableMessageIndex: 3,
      lastUsableAiFloor: 4,
    });
    expect(Object.keys(diag.usableActiveTableData || {}).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_0']);
  });

  it('阻断 1（legacy sheet_replace）：损坏同名表后由 legacy patches 引入同名新 key，立即归并保留新内容与第 3 楼、维持 partial，第 4 楼 SQL 不误冻无关表', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      // 第 1 楼（messageIndex=0）
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('角色表', 'role_tbl', [['1', '旧勇者']], { uid: 'role_0', orderNo: 0 }),
            sheet_other: makeSqlSheet('物品表', 'item_tbl', [['1', '铁剑']], { uid: 'item_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      // 第 2 楼（messageIndex=1）：损坏 sheet_0
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1-corrupt-role',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{
            kind: 'row_upsert',
            sheetKey: 'sheet_0',
            rowId: '2',
            cells: 'CORRUPT_CELLS' as any,
          }],
        }],
      }),
      // 第 3 楼（messageIndex=2）：legacy patches 的 sheet_replace 引入同名 sheet_new（新勇者、法师）
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1-legacy-sheet-replace',
          createdAt: 3,
          source: 'manual_edit',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_new'],
          changedSheetKeys: ['sheet_new'],
          patches: [{
            kind: 'sheet_replace',
            sheetKey: 'sheet_new',
            sheet: makeSqlSheet('角色表', 'role_tbl', [['1', '新勇者'], ['2', '法师']], { uid: 'role_new', orderNo: 0 }),
          }],
        }],
      }),
      // 第 4 楼（messageIndex=3）：对「角色表」做 sql_sheet_batch
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1-sql-role-floor4',
          createdAt: 4,
          source: 'raw_sql_batch',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_new'],
          changedSheetKeys: ['sheet_new'],
          operations: [{
            kind: 'sql_sheet_batch',
            sheetKey: 'sheet_new',
            tableName: '角色表',
            statements: ["INSERT INTO role_tbl (row_id, name) VALUES (3, '牧师')"],
          }],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    // 任何时刻都不应残留两张同名表
    expect(diag.sheetsByKey.sheet_new).toBeUndefined();
    expect(diag.allSheetKeys.sort()).toEqual(['sheet_0', 'sheet_other']);
    // sheet_0 合并了新内容且楼层推进到第 3 楼（messageIndex=2, aiFloor=3），但因并入残缺旧行仍保持 partial
    expect(diag.sheetsByKey.sheet_0).toMatchObject({
      status: 'partial',
      hasTrustedData: true,
      lastUsableMessageIndex: 2,
      lastUsableAiFloor: 3,
      missingFromMessageIndex: 1,
      missingFromAiFloor: 2,
    });
    expect(diag.sheetsByKey.sheet_0.data?.content).toEqual([
      ['row_id', 'name'],
      ['1', '新勇者'],
      ['2', '法师'],
    ]);
    // 第 4 楼对「角色表」的 SQL 仅命中已冻结的 sheet_0，不误冻无关的 sheet_other
    expect(diag.scan.unreadableRecordCount).toBe(1);
    expect(diag.scan.canGuaranteeOtherSheetsIntact).toBe(true);
    expect(diag.completeSheetKeys).toEqual(['sheet_other']);
    expect(diag.partialSheetKeys).toEqual(['sheet_0']);
  });

  it('阻断 2（无法归属历史报告 vs 当前受影响态）：全有效 data_replace 后清除当前受影响态，后续 DROP INDEX 不误报；隐藏表不得因 data_replace 变为完好', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      // 第 1 楼（messageIndex=0）：活跃表 sheet_0 + 隐藏表 sheet_hid
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '木剑']], { uid: 'inv', orderNo: 0 }),
          }),
        },
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 1.5,
            reason: 'schema_change',
            sheetKey: 'sheet_hid',
            hideSourcePresetName: '旧预设',
            data: makeSheet('隐藏日志', [['1', '旧密令']], { uid: 'hid', orderNo: 1 }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        }],
        logEntries: [],
      }),
      // 第 2 楼（messageIndex=1）：未知操作（无法归属）
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2-unknown-op',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: [],
          changedSheetKeys: [],
          operations: [{ kind: 'mystery_unknown_op' } as any],
        }],
      }),
      // 第 3 楼（messageIndex=2）：全部有效的 data_replace
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2-valid-data-replace',
          createdAt: 3,
          source: 'import',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: makeTableData({
              sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '精钢剑']], { uid: 'inv', orderNo: 0 }),
            }),
          }],
        }],
      }),
      // 第 4 楼（messageIndex=3）：DROP INDEX IF EXISTS idx_nonexistent
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2-drop-index',
          createdAt: 4,
          source: 'raw_sql_batch',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{
            kind: 'sql_batch',
            statements: ['DROP INDEX IF EXISTS idx_nonexistent'],
          }],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    // 仅报告第 2 楼的无法归属坏记录，第 4 楼 DROP INDEX 不误报
    expect(diag.scan.unreadableRecordCount).toBe(1);
    expect(diag.scan.records[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      attribution: 'unattributable',
      operationKind: 'mystery_unknown_op',
    });
    // 历史上出现过根后无法归属坏记录仍如实报告
    expect(diag.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(diag.scan.canGuaranteeOtherSheetsIntact).toBe(false);
    // 活跃表 sheet_0 由全有效 data_replace 完整确立且未被第 4 楼误冻
    expect(diag.completeSheetKeys).toEqual(['sheet_0']);
    expect(diag.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', 'name'], ['1', '精钢剑']]);
    // 隐藏表不受 data_replace 决定，必须仍保持 partial
    expect(diag.sheetsByKey.sheet_hid).toMatchObject({
      isHidden: true,
      status: 'partial',
      affectedByUnattributableRecord: true,
    });
    expect(diag.partialSheetKeys).toEqual(['sheet_hid']);
  });

  it('阻断 3（根前坏快照后可信移除）：起点后经 data_replace 或 DROP TABLE 移除的表不再以 no_trusted_data 出现（严格与按单表路径均成立），从未取得可信内容的表仍列出并拦截', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';

    // 1) 严格回放路径：根前有 sheet_1 坏快照，起点存档含有效 sheet_1，之后经 data_replace 移除
    h.chat = [
      aiMsg({
        version: 2,
        perSheetCheckpoints: {
          sheet_1: { kind: 'sheet_full', createdAt: 1, reason: 'manual', sheetKey: 'sheet_1', data: null as any },
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 2,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '木剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSqlSheet('临时表', 'tmp_tbl', [['1', '旧行']], { uid: 'tmp', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3-data-replace-remove',
          createdAt: 3,
          source: 'import',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: makeTableData({
              sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { uid: 'inv', orderNo: 0 }),
            }),
          }],
        }],
      }),
    ];
    const diagStrictRemove = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagStrictRemove.overallStatus).toBe('all_complete');
    expect(diagStrictRemove.noTrustedDataSheetKeys).toEqual([]);
    expect(diagStrictRemove.sheetsByKey.sheet_1).toBeUndefined();
    expect(diagStrictRemove.scan.beforeRootUnreadableCount).toBe(1);

    // 2) 按单表推进路径：根前有 sheet_1 与 sheet_never 坏快照，起点存档含有效 sheet_1（不含 sheet_never），
    //    之后 DROP TABLE 移除 sheet_1，且另有无关坏表 sheet_bad 强制走按单表推进
    resetHarness();
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = [
      aiMsg({
        version: 2,
        perSheetCheckpoints: {
          sheet_1: { kind: 'sheet_full', createdAt: 1, reason: 'manual', sheetKey: 'sheet_1', data: null as any },
          sheet_never: { kind: 'sheet_full', createdAt: 1, reason: 'manual', sheetKey: 'sheet_never', data: null as any },
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 2,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '木剑']], { uid: 'inv', orderNo: 0 }),
            sheet_1: makeSqlSheet('tmptbl', 'tmptbl', [['1', '旧行']], { uid: 'tmp', orderNo: 1 }),
            sheet_bad: makeSqlSheet('受损表', 'bad_tbl', [['1', '旧']], { uid: 'bad', orderNo: 2 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3-drop-and-corrupt-other',
          createdAt: 3,
          source: 'raw_sql_batch',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1', 'sheet_bad'],
          changedSheetKeys: ['sheet_1', 'sheet_bad'],
          operations: [
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_1', tableName: 'tmptbl', statements: ['DROP TABLE tmptbl'] },
            { kind: 'row_upsert', sheetKey: 'sheet_bad', rowId: '2', cells: 'BAD_CELLS' as any },
          ],
        }],
      }),
    ];
    const diagPerSheetRemove = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    // sheet_1 已被可信 DROP TABLE 移除，不得以 no_trusted_data 出现
    expect(diagPerSheetRemove.sheetsByKey.sheet_1).toBeUndefined();
    // sheet_never 从未取得可信内容，仍须以 no_trusted_data 列出
    expect(diagPerSheetRemove.noTrustedDataSheetKeys).toEqual(['sheet_never']);
    expect(diagPerSheetRemove.sheetsByKey.sheet_never).toMatchObject({
      status: 'no_trusted_data',
      hasTrustedData: false,
    });
    expect(diagPerSheetRemove.completeSheetKeys).toEqual(['sheet_0']);
  });

  it('阻断 4（休眠表跳过护栏）：休眠表已冻结或 statements 非数组时不得走休眠跳过，跨表 SQL 冻结受波及完好表且非法 statements 记为无法归属', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    const dormantSheet = {
      uid: 'dormant_1',
      name: '休眠表',
      content: [['row_id', '']],
      sourceData: {},
      updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
      exportConfig: {},
      orderNo: 1,
    };
    h.chat = [
      // 第 1 楼：活跃表 sheet_0 + 休眠表 sheet_1
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('角色表', 'hero_tbl', [['1', '勇者']], { uid: 'hero', orderNo: 0 }),
            sheet_1: dormantSheet,
          }),
        },
        logEntries: [],
      }),
      // 第 2 楼：用 sheet=null 的 sheet_replace 损坏 sheet_1
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b4-corrupt-dormant',
          createdAt: 2,
          source: 'manual_edit',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [{
            kind: 'sheet_replace',
            sheetKey: 'sheet_1',
            sheet: null as any,
          }],
        }],
      }),
      // 第 3 楼：两条 sheetKey=sheet_1 的 sql_sheet_batch：第一条实际写 hero_tbl，第二条 statements 非数组
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b4-cross-and-bad-stmts',
          createdAt: 3,
          source: 'raw_sql_batch',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            {
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_1',
              tableName: 'dormant_tbl',
              statements: ["INSERT INTO hero_tbl (row_id, name) VALUES (2, '越权写入')"],
            },
            {
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_1',
              tableName: 'dormant_tbl',
              statements: 'NOT_AN_ARRAY' as any,
            },
          ],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    // 两条均不得被跳过：共 3 条坏记录（楼 1 损坏 sheet_1 + 楼 2 跨表 multi_sheet + 楼 2 非法 statements unattributable）
    expect(diag.scan.unreadableRecordCount).toBe(3);
    expect(diag.scan.records[1]).toMatchObject({
      messageIndex: 2,
      aiFloor: 3,
      attribution: 'multi_sheet',
      sheetKeys: ['sheet_0', 'sheet_1'],
      operationKind: 'sql_sheet_batch',
    });
    expect(diag.scan.records[2]).toMatchObject({
      messageIndex: 2,
      aiFloor: 3,
      attribution: 'unattributable',
      operationKind: 'sql_sheet_batch',
    });
    // sheet_0 绝不得仍标 complete，且未写入「越权写入」
    expect(diag.completeSheetKeys).toEqual([]);
    expect(diag.sheetsByKey.sheet_0.status).toBe('partial');
    expect(diag.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', 'name'], ['1', '勇者']]);
  });

  it('阻断 5（按单表推进路径下的 perSheetCheckpoints 同名归并）：历史中另有无关坏表强制走按单表推进时，manual 快照仍与严格回放一致保留旧行并加入新行', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '勇者']], { uid: 'role_0', orderNo: 0 }),
            sheet_bad: makeSheet('无关坏表', [['1', '旧值']], { uid: 'bad_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b5-replace-and-corrupt-other',
          createdAt: 2,
          source: 'manual_edit',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_old', 'sheet_bad'],
          changedSheetKeys: ['sheet_old', 'sheet_bad'],
          operations: [
            {
              kind: 'sheet_replace',
              sheetKey: 'sheet_old',
              sheet: makeSheet('角色表', [['1', '勇者']], { uid: 'role_old', orderNo: 0 }),
            },
            {
              kind: 'row_upsert',
              sheetKey: 'sheet_bad',
              rowId: '2',
              cells: 'CORRUPT_BAD_SHEET' as any,
            },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        perSheetCheckpoints: {
          sheet_old: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'manual',
            sheetKey: 'sheet_old',
            data: makeSheet('角色表', [['2', '法师']], { uid: 'role_old', orderNo: 0 }),
          },
        },
        logEntries: [],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });

    // 确认确实走了按单表推进路径（sheet_bad 报坏，sheet_0 完好）
    expect(diag.scan.unreadableRecordCount).toBe(1);
    expect(diag.partialSheetKeys).toEqual(['sheet_bad']);
    expect(diag.completeSheetKeys).toEqual(['sheet_0']);
    // sheet_0 必须保留旧行「勇者」并加入新行「法师」，与严格回放一致
    expect(diag.sheetsByKey.sheet_0.data?.content).toEqual([
      ['row_id', '名称'],
      ['1', '勇者'],
      ['2', '法师'],
    ]);
    expect(diag.sheetsByKey.sheet_0.lastUsableMessageIndex).toBe(2);
    expect(diag.sheetsByKey.sheet_0.lastUsableAiFloor).toBe(3);
  });

  it('阻断 6（SQL 引用冻结表保守拦截）：FROM (frozent)、WITH frozent + main.frozent、逗号 main.frozent、ALTER RENAME TO frozent 均不得执行或归为单表', async () => {
    const runVariant = async (sql: string) => {
      resetHarness();
      h.storageMode = 'sqlite';
      h.settings.storageMode = 'sqlite';
      h.chat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: makeTableData({
              sheet_frozen: makeSqlSheet('frozent', 'frozent', [['1', '旧冻']], { uid: 'frozent', orderNo: 0 }),
              sheet_ok: makeSqlSheet('okt', 'okt', [['1', '初始好']], { uid: 'okt', orderNo: 1 }),
            }),
          },
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          logEntries: [{
            seq: 1,
            entryId: 'b6-freeze-frozent',
            createdAt: 2,
            source: 'manual_fill',
            targetMessageIndex: 1,
            aiFloor: 2,
            filledSheetKeys: ['sheet_frozen'],
            changedSheetKeys: ['sheet_frozen'],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_frozen', rowId: '2', cells: 'BROKEN' as any }],
          }],
        }),
        aiMsg({
          version: 2,
          logEntries: [{
            seq: 1,
            entryId: 'b6-suspect-sql',
            createdAt: 3,
            source: 'raw_sql_batch',
            targetMessageIndex: 2,
            aiFloor: 3,
            filledSheetKeys: ['sheet_ok'],
            changedSheetKeys: ['sheet_ok'],
            operations: [{ kind: 'sql_batch', statements: [sql] }],
          }],
        }),
      ];
      return diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    };

    // 1) FROM (frozent)：括号表名 → 无法归属，不试执行，不归为单表
    const d1 = await runVariant('INSERT INTO okt (row_id, name) SELECT 2, name FROM (frozent)');
    expect(d1.scan.unreadableRecordCount).toBe(2);
    expect(d1.scan.records[1]).toMatchObject({ messageIndex: 2, attribution: 'unattributable' });
    expect(d1.completeSheetKeys).toEqual([]);
    expect(d1.sheetsByKey.sheet_ok.data?.content).toEqual([['row_id', 'name'], ['1', '初始好']]);

    // 2) WITH frozent AS (...) INSERT INTO okt ... FROM main.frozent：CTE 重名 + schema 前缀 → 无法归属
    const d2 = await runVariant("WITH frozent AS (SELECT 2 AS row_id, '假' AS name) INSERT INTO okt (row_id, name) SELECT 2, name FROM main.frozent");
    expect(d2.scan.unreadableRecordCount).toBe(2);
    expect(d2.scan.records[1]).toMatchObject({ messageIndex: 2, attribution: 'unattributable' });
    expect(d2.completeSheetKeys).toEqual([]);
    expect(d2.sheetsByKey.sheet_ok.data?.content).toEqual([['row_id', 'name'], ['1', '初始好']]);

    // 3) FROM okt a, main.frozent b：逗号连接带 schema 前缀 → 无法归属
    const d3 = await runVariant('INSERT INTO okt (row_id, name) SELECT 2, b.name FROM okt a, main.frozent b');
    expect(d3.scan.unreadableRecordCount).toBe(2);
    expect(d3.scan.records[1]).toMatchObject({ messageIndex: 2, attribution: 'unattributable' });
    expect(d3.completeSheetKeys).toEqual([]);
    expect(d3.sheetsByKey.sheet_ok.data?.content).toEqual([['row_id', 'name'], ['1', '初始好']]);

    // 4) ALTER TABLE okt RENAME TO frozent：改名目标命中冻结表 → 拦截，不得执行也不得保留 okt complete
    const d4 = await runVariant('ALTER TABLE okt RENAME TO frozent');
    expect(d4.scan.unreadableRecordCount).toBe(2);
    expect(d4.scan.records[1].messageIndex).toBe(2);
    expect(d4.scan.records[1].attribution).not.toBe('single_sheet');
    expect(d4.completeSheetKeys).toEqual([]);
    expect(d4.sheetsByKey.sheet_ok.status).toBe('partial');
  });

  it('阻断 7（按单表推进下 SQL 之后的对象键序 DSL 护栏）：回退对象键序且起点后执行过 SQL 时，DSL 判不可信不写入任何完好表；getSortedSheetKeys 有稳定顺序时照常执行', async () => {
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    // 1) 对象键序回退 + 起点后执行过 SQL + 另有坏表强制按单表推进 → 第 3 楼 DSL 不得写入任何完好表
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSqlSheet('表A', 'tblz', [['1', 'A1']], { uid: 'a', orderNo: 0 }),
            sheet_1: makeSqlSheet('表B', 'tblm', [['1', 'B1']], { uid: 'b', orderNo: 1 }),
            sheet_2: makeSqlSheet('表C', 'tbla', [['1', 'C1']], { uid: 'c', orderNo: 2 }),
            sheet_bad: makeSqlSheet('坏表', 'tblbad', [['1', 'X1']], { uid: 'bad', orderNo: 3 }),
          }),
        },
        logEntries: [],
      }, {}, {
        // 聊天级指导优先于历史存档推导；无任何匹配键时只能回退到对象键序。
        [CHAT_SHEET_GUIDE_FIELD_ACU]: {
          version: 1,
          tags: { '': { data: makeTableData({
            sheet_unrelated_guide: makeSqlSheet('无关指导表', 'unrelated', [], { uid: 'unrelated', orderNo: 0 }),
          }) } },
        },
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b7-sql-and-corrupt',
          createdAt: 2,
          source: 'raw_sql_batch',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0', 'sheet_1', 'sheet_bad'],
          changedSheetKeys: ['sheet_0', 'sheet_1', 'sheet_bad'],
          operations: [
            { kind: 'sheet_replace', sheetKey: 'sheet_0', sheet: makeSqlSheet('表A', 'tblz', [], { uid: 'a', orderNo: 0 }) },
            { kind: 'sql_sheet_batch', sheetKey: 'sheet_1', tableName: 'tblm', statements: ["INSERT INTO tblm (row_id, name) VALUES (2, 'B2')"] },
            { kind: 'row_upsert', sheetKey: 'sheet_bad', rowId: '2', cells: 'BAD_CELLS' as any },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b7-dsl-after-sql',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_2'],
          changedSheetKeys: ['sheet_2'],
          operations: [
            { kind: 'table_edit_dsl', text: 'updateRow(2, 0, {"0":"C1改"})' },
          ],
        }],
      }),
    ];

    expect(getSortedSheetKeys_ACU(h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data)).toEqual([]);
    const diagFallback = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagFallback.scan.unreadableRecordCount).toBe(2);
    expect(diagFallback.scan.records[1]).toMatchObject({
      messageIndex: 2,
      aiFloor: 3,
      attribution: 'unattributable',
      operationKind: 'table_edit_dsl',
    });
    // 不得误写 sheet_1 或 sheet_2
    expect(diagFallback.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', 'name'], ['1', 'B1'], ['2', 'B2']]);
    expect(diagFallback.sheetsByKey.sheet_2.data?.content).toEqual([['row_id', 'name'], ['1', 'C1']]);

    // 2) getSortedSheetKeys_ACU 能给出稳定顺序时（聊天级模板/指导表包含全部活跃表键），SQL 后的 DSL 照常精准更新 sheet_2
    delete (h.chat[0].TavernDB_ACU_IsolatedData[''] as any).sheetGuide;
    const stableGuide = makeTableData({
      sheet_0: makeSqlSheet('表A', 'tblz', [], { uid: 'a', orderNo: 0 }),
      sheet_1: makeSqlSheet('表B', 'tblm', [], { uid: 'b', orderNo: 1 }),
      sheet_2: makeSqlSheet('表C', 'tbla', [], { uid: 'c', orderNo: 2 }),
      sheet_bad: makeSqlSheet('坏表', 'tblbad', [], { uid: 'bad', orderNo: 3 }),
    });
    (h.chat[0] as any).TavernDB_ACU_ScopedConfig = {
      version: 1,
      template: {
        '': {
          mode: 'chat_override',
          isolationKey: '',
          templateStr: JSON.stringify(stableGuide),
          guideData: stableGuide,
        },
      },
    };
    const diagStable = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagStable.scan.unreadableRecordCount).toBe(1);
    expect(diagStable.completeSheetKeys.sort()).toEqual(['sheet_0', 'sheet_1', 'sheet_2']);
    expect(diagStable.sheetsByKey.sheet_2.data?.content).toEqual([['row_id', 'name'], ['1', 'C1改']]);
  });
});

describe('K3A 总体对照用例：三段混合历史全字段对照、单表插坏对照与坏帧拦截', () => {
  beforeEach(() => {
    resetHarness();
  });

  const extractFullTable = (data: Record<string, any> | null | undefined, keys?: readonly string[]) => {
    const out: Record<string, any> = { mate: data?.mate };
    const targetKeys = keys
      ? [...keys].filter(k => k.startsWith('sheet_')).sort()
      : Object.keys(data || {}).filter(k => k.startsWith('sheet_')).sort();
    for (const key of targetKeys) {
      if (!data?.[key]) continue;
      out[key] = {
        uid: data[key].uid,
        name: data[key].name,
        content: data[key].content,
        orderNo: data[key].orderNo,
        sourceData: data[key].sourceData,
        updateConfig: data[key].updateConfig,
        exportConfig: data[key].exportConfig,
      };
    }
    return out;
  };

  it('混合历史 A（换表 data_replace + 隐藏 + 0 行清空 + row_upsert/meta_update）：全字段与严格回放一致；单表插坏后完好表与去坏严格回放一致', async () => {
    const buildHistoryA = (withSingleTableBad: boolean) => [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: {
            mate: { type: 'acu', version: 1, customTag: 'history-a' },
            sheet_bag: makeSheet('背包', [['1', '木剑']], {
              uid: 'bag_uid',
              orderNo: 0,
              sourceData: { note: 'bag-init' },
              updateConfig: { contextDepth: 4, updateFrequency: 2, batchSize: 3, skipFloors: 0, groupId: 1 },
              exportConfig: { format: 'md' },
            }),
            sheet_old_quest: makeSheet('旧任务', [['1', '旧线']], { uid: 'old_q', orderNo: 1 }),
            sheet_secret: makeSheet('秘境', [['1', '禁地']], { uid: 'sec_uid', orderNo: 2 }),
          } as any,
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 1.5,
            reason: 'schema_change',
            sheetKey: 'sheet_secret',
            hideSourcePresetName: '预设A',
            data: makeSheet('秘境', [['1', '禁地']], { uid: 'sec_uid', orderNo: 2 }),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
        logEntries: [{
          seq: 1,
          entryId: 'mix-a-replace',
          createdAt: 2,
          source: 'import',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_bag', 'sheet_quest_v2'],
          changedSheetKeys: ['sheet_bag', 'sheet_quest_v2'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: {
              mate: { type: 'acu', version: 1, customTag: 'history-a-v2' },
              sheet_bag: makeSheet('背包', [['1', '精铁剑']], {
                uid: 'bag_uid_v2',
                orderNo: 0,
                sourceData: { note: 'bag-v2' },
                updateConfig: { contextDepth: 6, updateFrequency: 1, batchSize: 4, skipFloors: 1, groupId: 2 },
                exportConfig: { format: 'json', enabled: true },
              }),
              sheet_quest_v2: makeSheet('新任务', [['1', '主线A']], {
                uid: 'quest_v2_uid',
                orderNo: 1,
                sourceData: { note: 'quest-v2' },
                exportConfig: { format: 'csv' },
              }),
            } as any,
          }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'mix-a-floor2',
          createdAt: 3,
          source: 'manual_edit',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_bag', 'sheet_quest_v2'],
          changedSheetKeys: ['sheet_bag', 'sheet_quest_v2'],
          operations: [
            {
              kind: 'sheet_replace',
              sheetKey: 'sheet_quest_v2',
              sheet: makeSheet('新任务', [], {
                uid: 'quest_v2_uid',
                orderNo: 1,
                sourceData: { note: 'quest-cleared' },
                exportConfig: { format: 'csv' },
              }),
            },
            ...(withSingleTableBad
              ? [{ kind: 'row_upsert' as const, sheetKey: 'sheet_quest_v2', rowId: '2', cells: 'BAD_QUEST_ROW' as any }]
              : []),
            { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '治疗药水'] },
            { kind: 'meta_update', sheetKey: 'sheet_bag', meta: { exportConfig: { format: 'yaml', enabled: true } } },
          ],
        }],
      }),
    ];

    // 1) 无坏记录：与严格回放全字段一致
    h.chat = buildHistoryA(false);
    const strictClean = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const diagClean = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(strictClean).not.toBeNull();
    expect(diagClean.overallStatus).toBe('all_complete');
    expect(diagClean.scan.atOrAfterRootUnreadableCount).toBe(0);
    expect(extractFullTable(diagClean.usableActiveTableData)).toEqual(extractFullTable(strictClean!.data));
    expect(diagClean.hiddenSheetKeys).toEqual(['sheet_secret']);

    // 2) 插入仅影响 sheet_quest_v2 的单表坏记录：complete 表（sheet_bag）与去掉坏记录后的严格回放全字段一致
    resetHarness();
    h.chat = buildHistoryA(true);
    const diagBroken = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagBroken.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(diagBroken.completeSheetKeys.sort()).toEqual(['sheet_bag', 'sheet_secret']);
    expect(diagBroken.partialSheetKeys).toEqual(['sheet_quest_v2']);
    expect(extractFullTable(diagBroken.usableActiveTableData, ['sheet_bag'])).toEqual(
      extractFullTable(strictClean!.data, ['sheet_bag']),
    );
  });

  it('混合历史 B（同名改名归并 + perSheetCheckpoints + SQL ALTER/CREATE/DROP/MATERIALIZED + legacy patch）：全字段与严格回放一致；单表插坏后完好表与去坏严格回放一致', async () => {
    const buildHistoryB = (withSingleTableBad: boolean) => [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_hero: makeSheet('角色表', [['1', '剑士']], {
              uid: 'hero_0',
              orderNo: 0,
              sourceData: { note: 'hero-init' },
              exportConfig: { format: 'md' },
            }),
            sheet_inv: makeSqlSheet('invtbl', 'invtbl', [['1', '旧剑']], {
              uid: 'inv_0',
              orderNo: 1,
              exportConfig: { format: 'json' },
            }),
            sheet_log: makeSheet('战报', [['1', '开局']], {
              uid: 'log_0',
              orderNo: 2,
              updateConfig: { contextDepth: 2, updateFrequency: 1, batchSize: 2, skipFloors: 0, groupId: 3 },
            }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'mix-b-floor1',
          createdAt: 2,
          source: 'raw_sql_batch',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_hero_old', 'sheet_inv'],
          changedSheetKeys: ['sheet_hero_old', 'sheet_inv'],
          operations: [
            {
              kind: 'sheet_replace',
              sheetKey: 'sheet_hero_old',
              sheet: makeSheet('角色表', [['1', '剑士']], { uid: 'hero_old', orderNo: 0, sourceData: { note: 'hero-init' }, exportConfig: { format: 'md' } }),
            },
            {
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_inv',
              tableName: 'invtbl',
              statements: [
                "WITH src AS MATERIALIZED (SELECT 2 AS id, '秘银剑' AS nm) INSERT INTO invtbl (row_id, name) SELECT id, nm FROM src",
              ],
            },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        perSheetCheckpoints: {
          sheet_hero_old: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'manual',
            sheetKey: 'sheet_hero_old',
            data: makeSheet('角色表', [['2', '弓手']], { uid: 'hero_old', orderNo: 0, sourceData: { note: 'hero-init' }, exportConfig: { format: 'md' } }),
          },
        },
        logEntries: [{
          seq: 1,
          entryId: 'mix-b-floor2-sql',
          createdAt: 3.5,
          source: 'raw_sql_batch',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_inv'],
          changedSheetKeys: ['sheet_inv'],
          operations: [{
            kind: 'sql_batch',
            statements: [
              'ALTER TABLE invtbl RENAME TO invtbl_tmp',
              'CREATE TABLE invtbl (row_id INTEGER PRIMARY KEY, name TEXT)',
              'INSERT INTO invtbl (row_id, name) SELECT row_id, name FROM invtbl_tmp',
              'DROP TABLE invtbl_tmp',
            ],
          }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'mix-b-floor3-legacy',
          createdAt: 4,
          source: 'manual_edit',
          targetMessageIndex: 3,
          aiFloor: 4,
          filledSheetKeys: ['sheet_log'],
          changedSheetKeys: ['sheet_log'],
          patches: withSingleTableBad
            ? [{ kind: 'row_upsert', sheetKey: 'sheet_log', rowId: '2', cells: 'BAD_LOG_PATCH' as any }]
            : [{ kind: 'row_upsert', sheetKey: 'sheet_log', rowId: '2', cells: ['2', '首胜'] }],
        }],
      }),
    ];

    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = buildHistoryB(false);
    const strictClean = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const diagClean = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(strictClean).not.toBeNull();
    expect(diagClean.overallStatus).toBe('all_complete');
    expect(diagClean.scan.atOrAfterRootUnreadableCount).toBe(0);
    expect(extractFullTable(diagClean.usableActiveTableData)).toEqual(extractFullTable(strictClean!.data));

    resetHarness();
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = buildHistoryB(true);
    const diagBroken = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagBroken.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(diagBroken.completeSheetKeys.sort()).toEqual(['sheet_hero', 'sheet_inv']);
    expect(diagBroken.partialSheetKeys).toEqual(['sheet_log']);
    expect(extractFullTable(diagBroken.usableActiveTableData, ['sheet_hero', 'sheet_inv'])).toEqual(
      extractFullTable(strictClean!.data, ['sheet_hero', 'sheet_inv']),
    );
  });

  it('混合历史 C（DSL + SQL + 隐藏 + 0 行清空 + 坏存储帧拦截）：全字段与严格回放一致；单表插坏后完好表一致；附加坏存储帧时严格回放不报错但扫描仍报坏', async () => {
    const stableGuide = makeTableData({
      sheet_0: makeSheet('装备', [], { uid: 'eq_0', orderNo: 0 }),
      sheet_1: makeSheet('技能', [], { uid: 'sk_0', orderNo: 1 }),
      sheet_2: makeSqlSheet('achvtbl', 'achvtbl', [], { uid: 'ac_0', orderNo: 2 }),
    });
    const buildHistoryC = (opts: { corruptSheet1?: boolean; appendCorruptFrame?: boolean } = {}) => {
      const msgs: any[] = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: makeTableData({
              sheet_0: makeSheet('装备', [['1', '皮甲']], { uid: 'eq_0', orderNo: 0, exportConfig: { format: 'md' } }),
              sheet_1: makeSheet('技能', [['1', '火球']], { uid: 'sk_0', orderNo: 1, exportConfig: { format: 'txt' } }),
              sheet_2: makeSqlSheet('achvtbl', 'achvtbl', [['1', '初出茅庐']], { uid: 'ac_0', orderNo: 2 }),
            }),
          },
          logEntries: [],
        }, {}, {
          TavernDB_ACU_ScopedConfig: {
            version: 1,
            template: {
              '': {
                mode: 'chat_override',
                isolationKey: '',
                templateStr: JSON.stringify(stableGuide),
                guideData: stableGuide,
              },
            },
          },
        }),
        aiMsg({
          version: 2,
          logEntries: [{
            seq: 1,
            entryId: 'mix-c-floor1',
            createdAt: 2,
            source: 'manual_fill',
            targetMessageIndex: 1,
            aiFloor: 2,
            filledSheetKeys: ['sheet_0', 'sheet_1', 'sheet_2'],
            changedSheetKeys: ['sheet_0', 'sheet_1', 'sheet_2'],
            operations: [
              { kind: 'table_edit_dsl', text: 'insertRow(0, {"0":"锁甲"})\nupdateRow(1, 0, {"0":"大火球"})' },
              {
                kind: 'sql_sheet_batch',
                sheetKey: 'sheet_2',
                tableName: 'achvtbl',
                statements: ["INSERT INTO achvtbl (row_id, name) VALUES (2, '屠龙者')"],
              },
              ...(opts.corruptSheet1
                ? [{ kind: 'row_upsert' as const, sheetKey: 'sheet_1', rowId: '2', cells: 'BAD_SKILL' as any }]
                : []),
            ],
          }],
        }),
        aiMsg({
          version: 2,
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 2.5,
              reason: 'schema_change',
              sheetKey: 'sheet_2',
              hideSourcePresetName: '预设C',
              data: makeSqlSheet('achvtbl', 'achvtbl', [['1', '初出茅庐'], ['2', '屠龙者']], { uid: 'ac_0', orderNo: 2 }),
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 2, afterSeq: 0 },
            },
          }],
          logEntries: [{
            seq: 1,
            entryId: 'mix-c-floor2',
            createdAt: 3,
            source: 'manual_fill',
            targetMessageIndex: 2,
            aiFloor: 3,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            operations: [
              { kind: 'sheet_replace', sheetKey: 'sheet_0', sheet: makeSheet('装备', [], { uid: 'eq_0', orderNo: 0, exportConfig: { format: 'md' } }) },
              { kind: 'table_edit_dsl', text: 'insertRow(0, {"0":"龙鳞甲"})' },
            ],
          }],
        }),
      ];
      if (opts.appendCorruptFrame) {
        msgs.push(aiMsg('SILENT_CORRUPT_FRAME' as any));
      }
      return msgs;
    };

    // 1) 无坏记录：与严格回放全字段一致
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = buildHistoryC();
    const strictClean = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const diagClean = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(strictClean).not.toBeNull();
    expect(diagClean.overallStatus).toBe('all_complete');
    expect(diagClean.scan.atOrAfterRootUnreadableCount).toBe(0);
    expect(extractFullTable(diagClean.usableActiveTableData)).toEqual(extractFullTable(strictClean!.data));
    expect(diagClean.hiddenSheetKeys).toEqual(['sheet_2']);

    // 2) 插入仅影响 sheet_1 的单表坏记录：complete 表（sheet_0）与去坏严格回放一致
    resetHarness();
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = buildHistoryC({ corruptSheet1: true });
    const diagBroken = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagBroken.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(diagBroken.completeSheetKeys.sort()).toEqual(['sheet_0', 'sheet_2']);
    expect(diagBroken.partialSheetKeys).toEqual(['sheet_1']);
    expect(extractFullTable(diagBroken.usableActiveTableData, ['sheet_0'])).toEqual(
      extractFullTable(strictClean!.data, ['sheet_0']),
    );

    // 3) 起点之后附加坏存储帧：严格回放跳过坏帧不报错，但扫描仍必须报坏且不得返回 all_complete
    resetHarness();
    h.storageMode = 'sqlite';
    h.settings.storageMode = 'sqlite';
    h.chat = buildHistoryC({ appendCorruptFrame: true });
    const strictWithCorruptFrame = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(strictWithCorruptFrame).not.toBeNull();
    const diagWithCorruptFrame = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagWithCorruptFrame.overallStatus).not.toBe('all_complete');
    expect(diagWithCorruptFrame.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(diagWithCorruptFrame.scan.records[0]).toMatchObject({
      messageIndex: 3,
      aiFloor: 4,
      artifactKind: 'storage_frame',
      attribution: 'unattributable',
    });
  });
});

describe('K3A 收口阻断 1：严格回放失败兜底与单表快照重复 row_id 校验', () => {
  beforeEach(resetHarness);

  it('复现 1A：perSheetCheckpoints 含重复 row_id 时，严格回放报错且扫描不得静默改写行号后标 all_complete', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_1: makeSheet('背包', [['1', '木剑']], { uid: 'bag_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        perSheetCheckpoints: {
          sheet_0: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'manual',
            sheetKey: 'sheet_0',
            data: makeSheet('角色表', [['1', '主角A'], ['1', '主角B']], { uid: 'role_0', orderNo: 0 }),
          },
        },
        logEntries: [{
          seq: 1,
          entryId: 'b1a-floor1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: ['2', '铁盾'] },
          ],
        }],
      }),
    ];

    await expect(
      loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      }),
    ).rejects.toThrow(/duplicate_row_id|重复/);

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.overallStatus).toBe('partial_readable');
    expect(diag.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(diag.scan.records[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      artifactKind: 'per_sheet_checkpoint',
      attribution: 'single_sheet',
      sheetKeys: ['sheet_0'],
    });
    expect(diag.sheetsByKey.sheet_0.status).toBe('partial');
    expect(diag.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', '名称'], ['1', '主角']]);
    expect(diag.sheetsByKey.sheet_0.lastUsableMessageIndex).toBe(0);
    expect(diag.sheetsByKey.sheet_0.missingFromMessageIndex).toBe(1);
    expect(diag.sheetsByKey.sheet_1.status).toBe('complete');
    expect(diag.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '木剑'], ['2', '铁盾']]);
  });

  it('复现 1B：严格回放失败而按单表推进未检出坏记录时，必须补记无法归属坏记录并令活跃表不标完好', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1b-floor1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [],
          patches: [
            {
              kind: 'sheet_replace',
              sheetKey: 'sheet_new',
              sheet: makeSheet('角色表', [['2', '同伴']], { uid: 'role_new', orderNo: 0 }),
              reason: 'fallback',
            },
            {
              kind: 'row_upsert',
              sheetKey: 'sheet_0',
              rowId: '2',
              cells: ['', ''],
            },
          ],
        }],
      }),
    ];

    await expect(
      loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      }),
    ).rejects.toThrow(/不存在|row_id/);

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.overallStatus).not.toBe('all_complete');
    expect(diag.scan.atOrAfterRootUnreadableCount).toBeGreaterThanOrEqual(1);
    expect(diag.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(diag.scan.canGuaranteeOtherSheetsIntact).toBe(false);
    expect(diag.scan.unattributableRecords[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      scope: 'at_or_after_root',
      attribution: 'unattributable',
    });
    expect(diag.completeSheetKeys).toEqual([]);
    expect(diag.sheetsByKey.sheet_0.status).toBe('partial');
    expect(diag.sheetsByKey.sheet_0.affectedByUnattributableRecord).toBe(true);
  });

  it('复现 1C：按单表推进抓到的坏记录明显不是严格回放失败的那一条时，仍补记无法归属坏记录且其他表不得标完好', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_1: makeSheet('背包', [['1', '木剑']], { uid: 'bag_0', orderNo: 1 }),
            sheet_2: makeSheet('任务', [['1', '出发']], { uid: 'quest_0', orderNo: 2 }),
          }),
        },
        logEntries: [],
      }),
      // 第 1 楼：严格回放会在此处 legacy patches 失败，按单表推进未检出该条
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1c-floor1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [],
          patches: [
            {
              kind: 'sheet_replace',
              sheetKey: 'sheet_new',
              sheet: makeSheet('角色表', [['2', '同伴']], { uid: 'role_new', orderNo: 0 }),
              reason: 'fallback',
            },
            {
              kind: 'row_upsert',
              sheetKey: 'sheet_0',
              rowId: '2',
              cells: ['', ''],
            },
          ],
        }],
      }),
      // 第 2 楼：对 sheet_1 有一条单表坏记录，对 sheet_2 有正常更新；严格回放从未执行到第 2 楼
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b1c-floor2',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1', 'sheet_2'],
          changedSheetKeys: ['sheet_1', 'sheet_2'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'BROKEN_CELLS' as any },
            { kind: 'row_upsert', sheetKey: 'sheet_2', rowId: '2', cells: ['2', '抵达'] },
          ],
        }],
      }),
    ];

    await expect(
      loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      }),
    ).rejects.toThrow();

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.overallStatus).not.toBe('all_complete');
    expect(diag.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(diag.scan.canGuaranteeOtherSheetsIntact).toBe(false);
    // 既保留第 2 楼单表坏记录，又补记第 1 楼严格回放失败的无法归属记录
    expect(diag.scan.records.some(r => r.messageIndex === 1 && r.attribution === 'unattributable')).toBe(true);
    expect(diag.scan.records.some(r => r.messageIndex === 2 && r.sheetKeys.includes('sheet_1'))).toBe(true);
    // sheet_2 不得标 complete
    expect(diag.completeSheetKeys).toEqual([]);
    expect(diag.sheetsByKey.sheet_2.status).toBe('partial');
    expect(diag.sheetsByKey.sheet_2.affectedByUnattributableRecord).toBe(true);
  });
});

describe('K3A 收口阻断 2：坏内容预检与按单表逐条记坏', () => {
  beforeEach(resetHarness);

  it('2.1：sql_batch 的 statements 为 null 或空字符串时，不得被静默跳过标 all_complete', async () => {
    for (const badStatements of [null, '']) {
      resetHarness();
      h.storageMode = 'sqlite';
      h.settings.storageMode = 'sqlite';
      h.chat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: makeTableData({
              sheet_0: makeSqlSheet('背包', 'inv_tbl', [['1', '铁剑']], { orderNo: 0 }),
            }),
          },
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          logEntries: [{
            seq: 1,
            entryId: 'b2-sql-bad',
            createdAt: 2,
            source: 'raw_sql_batch',
            targetMessageIndex: 1,
            aiFloor: 2,
            filledSheetKeys: [],
            changedSheetKeys: [],
            operations: [
              { kind: 'sql_batch', statements: badStatements as any },
            ],
          }],
        }),
      ];

      const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
      expect(diag.overallStatus).toBe('partial_readable');
      expect(diag.scan.atOrAfterRootUnreadableCount).toBe(1);
      expect(diag.scan.hasUnattributableAtOrAfterRoot).toBe(true);
      expect(diag.scan.records[0]).toMatchObject({
        messageIndex: 1,
        aiFloor: 2,
        artifactKind: 'operation',
        operationKind: 'sql_batch',
        attribution: 'unattributable',
      });
      expect(diag.sheetsByKey.sheet_0.status).toBe('partial');
      expect(diag.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', 'name'], ['1', '铁剑']]);
    }
  });

  it('2.2：data_replace 为空对象时保留之前可读表为最后可用内容；某张表缺少 content 时仅影响该表；合法 0 行表仍有效', async () => {
    // (a) data_replace 为空对象 {}
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_1: makeSheet('背包', [['1', '木剑']], { uid: 'bag_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2-empty-replace',
          createdAt: 2,
          source: 'import',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: [],
          changedSheetKeys: [],
          operations: [{ kind: 'data_replace', data: {} as any, reason: 'import' }],
        }],
      }),
    ];

    const emptyDiag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(emptyDiag.overallStatus).toBe('partial_readable');
    expect(emptyDiag.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(emptyDiag.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(emptyDiag.sheetsByKey.sheet_0.status).toBe('partial');
    expect(emptyDiag.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', '名称'], ['1', '主角']]);
    expect(emptyDiag.sheetsByKey.sheet_1.status).toBe('partial');
    expect(emptyDiag.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '木剑']]);

    // (b) data_replace 中 sheet_1 缺少 content，sheet_0 有效（含合法 0 行表）
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_1: makeSheet('背包', [['1', '木剑']], { uid: 'bag_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2-partial-replace',
          createdAt: 2,
          source: 'import',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          operations: [{
            kind: 'data_replace',
            reason: 'import',
            data: makeTableData({
              sheet_0: makeSheet('角色表', [], { uid: 'role_0', orderNo: 0 }),
              sheet_1: { uid: 'bag_0', name: '背包' },
            }),
          }],
        }],
      }),
    ];

    const missingContentDiag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(missingContentDiag.overallStatus).toBe('partial_readable');
    expect(missingContentDiag.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(missingContentDiag.scan.records[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      operationKind: 'data_replace',
      attribution: 'single_sheet',
      sheetKeys: ['sheet_1'],
    });
    expect(missingContentDiag.sheetsByKey.sheet_0.status).toBe('complete');
    expect(missingContentDiag.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', '名称']]);
    expect(missingContentDiag.sheetsByKey.sheet_1.status).toBe('partial');
    expect(missingContentDiag.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '木剑']]);
  });

  it('2.3：sheet_replace（operation 与 legacy patch）缺少 content 或 sheetKey 不合法时必须检出', async () => {
    // (a) operation sheet_replace 缺少 content（仅影响该表）
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_1: makeSheet('背包', [['1', '木剑']], { uid: 'bag_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2-sr-op-nocontent',
          createdAt: 2,
          source: 'manual_crud',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'sheet_replace', sheetKey: 'sheet_1', sheet: { uid: 'bag_0', name: '背包' } as any, reason: 'manual_crud' },
            { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '同伴'] },
          ],
        }],
      }),
    ];

    const opDiag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(opDiag.overallStatus).toBe('partial_readable');
    expect(opDiag.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(opDiag.scan.records[0]).toMatchObject({
      messageIndex: 1,
      operationKind: 'sheet_replace',
      attribution: 'single_sheet',
      sheetKeys: ['sheet_1'],
    });
    expect(opDiag.sheetsByKey.sheet_0.status).toBe('complete');
    expect(opDiag.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', '名称'], ['1', '主角'], ['2', '同伴']]);
    expect(opDiag.sheetsByKey.sheet_1.status).toBe('partial');
    expect(opDiag.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '木剑']]);

    // (b) operation sheet_replace sheetKey 不合法（无法归属）
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2-sr-op-badkey',
          createdAt: 2,
          source: 'manual_crud',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: [],
          changedSheetKeys: [],
          operations: [
            { kind: 'sheet_replace', sheetKey: 'bad_key', sheet: makeSheet('角色表', [['1', '主角']]) as any, reason: 'manual_crud' },
          ],
        }],
      }),
    ];

    const badKeyDiag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(badKeyDiag.overallStatus).toBe('partial_readable');
    expect(badKeyDiag.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(badKeyDiag.sheetsByKey.sheet_0.status).toBe('partial');

    // (c) legacy patch sheet_replace 缺少 content（仅影响该表）
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_1: makeSheet('背包', [['1', '木剑']], { uid: 'bag_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2-sr-patch-nocontent',
          createdAt: 2,
          source: 'manual_crud',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [],
          patches: [
            { kind: 'sheet_replace', sheetKey: 'sheet_1', sheet: { uid: 'bag_0', name: '背包' } as any, reason: 'fallback' },
            { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '同伴'] },
          ],
        }],
      }),
    ];

    const patchDiag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(patchDiag.overallStatus).toBe('partial_readable');
    expect(patchDiag.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(patchDiag.scan.records[0]).toMatchObject({
      messageIndex: 1,
      artifactKind: 'patch',
      operationKind: 'sheet_replace',
      attribution: 'single_sheet',
      sheetKeys: ['sheet_1'],
    });
    expect(patchDiag.sheetsByKey.sheet_0.status).toBe('complete');
    expect(patchDiag.sheetsByKey.sheet_1.status).toBe('partial');
  });

  it('2.4：legacy patch 的 kind 未知时必须检出且仅影响归属表（缺少有效 sheetKey 时标无法归属）', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_1: makeSheet('背包', [['1', '木剑']], { uid: 'bag_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b2-unknown-patch-kind',
          createdAt: 2,
          source: 'manual_crud',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [],
          patches: [
            { kind: 'mystery_patch_kind', sheetKey: 'sheet_1' } as any,
            { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '同伴'] },
          ],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.overallStatus).toBe('partial_readable');
    expect(diag.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(diag.scan.records[0]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      artifactKind: 'patch',
      operationKind: 'mystery_patch_kind',
      attribution: 'single_sheet',
      sheetKeys: ['sheet_1'],
    });
    expect(diag.sheetsByKey.sheet_0.status).toBe('complete');
    expect(diag.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', '名称'], ['1', '主角'], ['2', '同伴']]);
    expect(diag.sheetsByKey.sheet_1.status).toBe('partial');
    expect(diag.sheetsByKey.sheet_1.data?.content).toEqual([['row_id', '名称'], ['1', '木剑']]);
  });
});

describe('K3A 收口阻断 3：起点存档移除表的合法跳过与必要拦截', () => {
  beforeEach(resetHarness);

  it('3A/3B：起点前有可信内容且不在起点存档的 sheet_removed，后续 patch 类修改在严格回放优先与按单表推进两条路径均合法跳过', async () => {
    const buildRemovedHistory = (withUnrelatedBadSheet: boolean) => [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_removed: makeSheet('旧活动表', [['1', '旧活动']], { uid: 'rem_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 2,
          reason: 'manual',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            ...(withUnrelatedBadSheet
              ? { sheet_other: makeSheet('背包', [['1', '木剑']], { uid: 'bag_0', orderNo: 1 }) }
              : {}),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [
          {
            seq: 1,
            entryId: 'b3-ops-on-removed',
            createdAt: 3,
            source: 'manual_crud',
            targetMessageIndex: 2,
            aiFloor: 3,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            operations: [
              { kind: 'row_upsert', sheetKey: 'sheet_removed', rowId: '2', cells: ['2', '新活动'] },
              { kind: 'row_delete', sheetKey: 'sheet_removed', rowId: '1' },
              { kind: 'meta_update', sheetKey: 'sheet_removed', meta: { name: '改名旧表' } },
              { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '同伴'] },
              ...(withUnrelatedBadSheet
                ? [{ kind: 'row_upsert' as const, sheetKey: 'sheet_other', rowId: '2', cells: 'BROKEN' as any }]
                : []),
            ],
          },
          {
            seq: 2,
            entryId: 'b3-patches-on-removed',
            createdAt: 4,
            source: 'manual_crud',
            targetMessageIndex: 2,
            aiFloor: 3,
            filledSheetKeys: [],
            changedSheetKeys: [],
            operations: [],
            patches: [
              { kind: 'row_upsert', sheetKey: 'sheet_removed', rowId: '3', cells: ['3', '旧补丁'] },
              { kind: 'row_delete', sheetKey: 'sheet_removed', rowId: '3' },
              { kind: 'meta_update', sheetKey: 'sheet_removed', meta: { orderNo: 9 } },
            ],
          },
        ],
      }),
    ];

    // 3A：严格回放优先路径
    h.chat = buildRemovedHistory(false);
    const strictRes = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(strictRes).not.toBeNull();
    expect(strictRes!.data.sheet_removed).toBeUndefined();

    const diagStrict = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagStrict.overallStatus).toBe('all_complete');
    expect(diagStrict.scan.atOrAfterRootUnreadableCount).toBe(0);
    expect(diagStrict.sheetsByKey.sheet_removed).toBeUndefined();
    expect(diagStrict.sheetsByKey.sheet_0.status).toBe('complete');
    expect(diagStrict.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', '名称'], ['1', '主角'], ['2', '同伴']]);

    // 3B：按单表推进路径（另有一条无关坏记录）
    resetHarness();
    h.chat = buildRemovedHistory(true);
    const diagPerSheet = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagPerSheet.overallStatus).toBe('partial_readable');
    expect(diagPerSheet.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(diagPerSheet.scan.records[0].sheetKeys).toEqual(['sheet_other']);
    expect(diagPerSheet.sheetsByKey.sheet_removed).toBeUndefined();
    expect(diagPerSheet.sheetsByKey.sheet_0.status).toBe('complete');
    expect(diagPerSheet.sheetsByKey.sheet_0.data?.content).toEqual([['row_id', '名称'], ['1', '主角'], ['2', '同伴']]);
    expect(diagPerSheet.sheetsByKey.sheet_other.status).toBe('partial');
  });

  it('3C：必须保留的拦截——从未存在表、根前仅坏记录表、空 row_id 删行、以及起点存档本身损坏的表', async () => {
    // (1) 从未有过可信内容的表 + (2) 起点前只有坏记录的表
    h.chat = [
      aiMsg({
        version: 2,
        perSheetCheckpoints: {
          sheet_only_bad: { kind: 'sheet_full', createdAt: 1, reason: 'manual', sheetKey: 'sheet_only_bad', data: null as any },
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 2,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3c-missing-sheets',
          createdAt: 3,
          source: 'manual_crud',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: [],
          changedSheetKeys: [],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_never', rowId: '1', cells: ['1', '幽灵'] },
            { kind: 'row_upsert', sheetKey: 'sheet_only_bad', rowId: '1', cells: ['1', '无基底'] },
          ],
        }],
      }),
    ];
    const diagNever = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagNever.overallStatus).toBe('partial_readable');
    expect(diagNever.scan.atOrAfterRootUnreadableCount).toBe(2);
    expect(diagNever.scan.records.filter(r => r.scope === 'at_or_after_root').map(r => r.sheetKeys)).toEqual([
      ['sheet_never'],
      ['sheet_only_bad'],
    ]);

    // (3) 严格回放本身会报错的修改：对已移除表做空 row_id 删行
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_removed: makeSheet('旧活动表', [['1', '旧活动']], { uid: 'rem_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 2,
          reason: 'manual',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3c-legacy-empty-rowid-delete',
          createdAt: 3,
          source: 'manual_crud',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: [],
          changedSheetKeys: [],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_removed', rowId: '1', cells: ['', ''] },
          ],
        }],
      }),
    ];
    await expect(
      loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      }),
    ).rejects.toThrow();
    const diagEmptyDelete = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagEmptyDelete.overallStatus).toBe('partial_readable');
    expect(diagEmptyDelete.scan.atOrAfterRootUnreadableCount).toBe(1);
    expect(diagEmptyDelete.scan.records[0]).toMatchObject({
      messageIndex: 2,
      sheetKeys: ['sheet_removed'],
      operationKind: 'row_upsert',
    });

    // (4) 起点存档里该表本身损坏时，不算被移除
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_corrupt_at_root: makeSheet('受损表', [['1', '旧数据']], { uid: 'cor_0', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 2,
          reason: 'manual',
          data: makeTableData({
            sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
            sheet_corrupt_at_root: { uid: 'cor_0', name: '受损表' }, // 缺少 content，在起点本身损坏
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'b3c-after-corrupt-root',
          createdAt: 3,
          source: 'manual_crud',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_corrupt_at_root'],
          changedSheetKeys: ['sheet_corrupt_at_root'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_corrupt_at_root', rowId: '2', cells: ['2', '追加'] },
          ],
        }],
      }),
    ];
    const diagCorruptAtRoot = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diagCorruptAtRoot.overallStatus).toBe('partial_readable');
    expect(diagCorruptAtRoot.scan.atOrAfterRootUnreadableCount).toBeGreaterThanOrEqual(1);
    expect(diagCorruptAtRoot.sheetsByKey.sheet_corrupt_at_root).toMatchObject({
      status: 'no_trusted_data',
      hasTrustedData: false,
      missingFromMessageIndex: 1,
    });
    expect(diagCorruptAtRoot.sheetsByKey.sheet_0.status).toBe('complete');
  });
});

describe('K3A 严格回放路径活跃表不输出楼层与未知楼层处理', () => {
  beforeEach(resetHarness);

  it('中间楼层短暂同名后改回：严格回放路径两张活跃表内容正确、状态完好，且不输出 lastUsable*', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_a: makeSheet('角色表', [['1', '主角']], { uid: 'role_a', orderNo: 0 }),
            sheet_b: makeSheet('背包', [['1', '木剑']], { uid: 'bag_b', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'temp-rename-floor1',
          createdAt: 2,
          source: 'manual_crud',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_b'],
          changedSheetKeys: ['sheet_b'],
          operations: [
            { kind: 'meta_update', sheetKey: 'sheet_b', meta: { name: '角色表' } },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'rename-back-floor2',
          createdAt: 3,
          source: 'manual_crud',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_b'],
          changedSheetKeys: ['sheet_b'],
          operations: [
            { kind: 'meta_update', sheetKey: 'sheet_b', meta: { name: '背包' } },
          ],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.overallStatus).toBe('all_complete');
    expect(diag.sheetsByKey.sheet_a.status).toBe('complete');
    expect(diag.sheetsByKey.sheet_a.lastUsableMessageIndex).toBeUndefined();
    expect(diag.sheetsByKey.sheet_a.lastUsableAiFloor).toBeUndefined();
    expect(diag.sheetsByKey.sheet_a.data?.content).toEqual([['row_id', '名称'], ['1', '主角']]);
    expect(diag.sheetsByKey.sheet_b.status).toBe('complete');
    expect(diag.sheetsByKey.sheet_b.lastUsableMessageIndex).toBeUndefined();
    expect(diag.sheetsByKey.sheet_b.lastUsableAiFloor).toBeUndefined();
    expect(diag.sheetsByKey.sheet_b.data?.name).toBe('背包');
    expect(diag.sheetsByKey.sheet_b.data?.content).toEqual([['row_id', '名称'], ['1', '木剑']]);
  });

  it('短暂同名期间 sheet_a 自身新增一行、第 2 楼 sheet_b 改回：严格回放路径两张表内容正确、状态完好，且不输出 lastUsable*', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData({
            sheet_a: makeSheet('角色表', [['1', '主角']], { uid: 'role_a', orderNo: 0 }),
            sheet_b: makeSheet('背包', [['1', '木剑']], { uid: 'bag_b', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'temp-rename-and-add-row-floor1',
          createdAt: 2,
          source: 'manual_crud',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_a', 'sheet_b'],
          changedSheetKeys: ['sheet_a', 'sheet_b'],
          operations: [
            { kind: 'meta_update', sheetKey: 'sheet_b', meta: { name: '角色表' } },
            { kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '2', cells: ['2', '同伴'] },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'rename-back-floor2',
          createdAt: 3,
          source: 'manual_crud',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_b'],
          changedSheetKeys: ['sheet_b'],
          operations: [
            { kind: 'meta_update', sheetKey: 'sheet_b', meta: { name: '背包' } },
          ],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.overallStatus).toBe('all_complete');
    expect(diag.sheetsByKey.sheet_a.status).toBe('complete');
    expect(diag.sheetsByKey.sheet_a.lastUsableMessageIndex).toBeUndefined();
    expect(diag.sheetsByKey.sheet_a.lastUsableAiFloor).toBeUndefined();
    expect(diag.sheetsByKey.sheet_a.data?.content).toEqual([['row_id', '名称'], ['1', '主角'], ['2', '同伴']]);
    expect(diag.sheetsByKey.sheet_b.status).toBe('complete');
    expect(diag.sheetsByKey.sheet_b.lastUsableMessageIndex).toBeUndefined();
    expect(diag.sheetsByKey.sheet_b.lastUsableAiFloor).toBeUndefined();
    expect(diag.sheetsByKey.sheet_b.data?.name).toBe('背包');
    expect(diag.sheetsByKey.sheet_b.data?.content).toEqual([['row_id', '名称'], ['1', '木剑']]);
  });

  it('改动 2a：未知楼层（messageIndex < 0）的无法归属坏记录不得把 -1/0 写入表的 missingFrom*', async () => {
    // 第 0 楼仅有 spv79TransitionCheckpoint（无 storageFrame），第 1 楼为首个存储帧且 legacy patch 严格回放失败，
    // 使 strictStartMessageIndex (0) !== replayFrameIndices[0] (1) 且无 onEntryApplied，触发未知楼层 (-1) 兜底。
    h.chat = [
      {
        is_user: false,
        mes: 'AI reply',
        TavernDB_ACU_IsolatedData: {
          '': {
            spv79TransitionCheckpoint: {
              version: 1,
              kind: 'spv79_duplicate_row_id_transition',
              createdAt: 1,
              data: makeTableData({
                sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
              }),
              cutoff: { messageIndex: 0, seq: 0, operationIndex: 0 },
            },
          },
        },
      },
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'unknown-floor-fallback',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [],
          patches: [
            {
              kind: 'sheet_replace',
              sheetKey: 'sheet_new',
              sheet: makeSheet('角色表', [['2', '同伴']], { uid: 'role_new', orderNo: 0 }),
              reason: 'fallback',
            },
            {
              kind: 'row_upsert',
              sheetKey: 'sheet_0',
              rowId: '2',
              cells: ['', ''],
            },
          ],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.overallStatus).toBe('partial_readable');
    expect(diag.scan.hasUnattributableAtOrAfterRoot).toBe(true);
    expect(diag.scan.unattributableRecords).toHaveLength(1);
    expect(diag.scan.unattributableRecords[0]).toMatchObject({
      messageIndex: -1,
      aiFloor: 0,
      attribution: 'unattributable',
    });
    expect(diag.sheetsByKey.sheet_0.status).toBe('partial');
    expect(diag.sheetsByKey.sheet_0.affectedByUnattributableRecord).toBe(true);
    expect(diag.sheetsByKey.sheet_0.missingFromMessageIndex).toBeUndefined();
    expect(diag.sheetsByKey.sheet_0.missingFromAiFloor).toBeUndefined();
  });

  it('改动 2b：记录排序将未知楼层（messageIndex < 0）的坏记录排在真实楼层坏记录之后', async () => {
    h.chat = [
      {
        is_user: false,
        mes: 'AI reply',
        TavernDB_ACU_IsolatedData: {
          '': {
            spv79TransitionCheckpoint: {
              version: 1,
              kind: 'spv79_duplicate_row_id_transition',
              createdAt: 1,
              data: makeTableData({
                sheet_0: makeSheet('角色表', [['1', '主角']], { uid: 'role_0', orderNo: 0 }),
                sheet_1: makeSheet('背包', [['1', '木剑']], { uid: 'bag_0', orderNo: 1 }),
              }),
              cutoff: { messageIndex: 0, seq: 0, operationIndex: 0 },
            },
          },
        },
      },
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'unknown-floor-legacy-patch',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          operations: [],
          patches: [
            {
              kind: 'sheet_replace',
              sheetKey: 'sheet_new',
              sheet: makeSheet('角色表', [['2', '同伴']], { uid: 'role_new', orderNo: 0 }),
              reason: 'fallback',
            },
            {
              kind: 'row_upsert',
              sheetKey: 'sheet_0',
              rowId: '2',
              cells: ['', ''],
            },
          ],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'real-floor-bad-op',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_1'],
          changedSheetKeys: ['sheet_1'],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_1', rowId: '2', cells: 'BROKEN_CELLS' as any },
          ],
        }],
      }),
    ];

    const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
    expect(diag.overallStatus).toBe('partial_readable');
    expect(diag.scan.records.map(r => r.messageIndex)).toEqual([2, -1]);
    expect(diag.scan.records[0]).toMatchObject({
      messageIndex: 2,
      aiFloor: 3,
      attribution: 'single_sheet',
      sheetKeys: ['sheet_1'],
    });
    expect(diag.scan.records[1]).toMatchObject({
      messageIndex: -1,
      aiFloor: 0,
      attribution: 'unattributable',
    });
    // sheet_0 仅受未知楼层记录波及，不写入 -1/0；sheet_1 在第 2 楼已有真实缺失起点
    expect(diag.sheetsByKey.sheet_0.missingFromMessageIndex).toBeUndefined();
    expect(diag.sheetsByKey.sheet_0.missingFromAiFloor).toBeUndefined();
    expect(diag.sheetsByKey.sheet_1.missingFromMessageIndex).toBe(2);
    expect(diag.sheetsByKey.sheet_1.missingFromAiFloor).toBe(3);
  });

  describe('K4：坏记录扫描 applySingleSheetCheckpoint 对 sheet_hide 与严格回放同口径', () => {
    it('同帧含活跃 sheet_current 完整存档与同名 sheet_hide(sheet_old)（无坏记录）：两张表均按各自表键保留且内容完整', async () => {
      const oldRole = makeSheet('角色表', [['1', '旧勇者'], ['2', '隐藏旧行']], { uid: 'sheet_old', orderNo: 0 });
      const currentRole = makeSheet('角色表', [['1', '当前活跃勇者']], { uid: 'sheet_current', orderNo: 0 });
      h.chat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 10,
            reason: 'compaction',
            data: makeTableData({ sheet_current: currentRole }),
          },
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 2,
              reason: 'compaction',
              sheetKey: 'sheet_old',
              hideSourcePresetName: '旧预设',
              data: oldRole,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          }],
          logEntries: [],
        }),
      ];

      const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
      expect(diag.overallStatus).toBe('all_complete');
      expect(diag.sheetsByKey.sheet_current).toMatchObject({
        visibility: 'active',
        status: 'complete',
      });
      expect(diag.sheetsByKey.sheet_current.data?.content).toEqual(currentRole.content);
      expect(diag.sheetsByKey.sheet_old).toMatchObject({
        visibility: 'hidden',
        status: 'complete',
        hideSourcePresetName: '旧预设',
      });
      expect(diag.sheetsByKey.sheet_old.data?.content).toEqual(oldRole.content);
    });

    it('同帧含活跃 sheet_current 与同名 sheet_hide(sheet_old) 且另有一条无关表坏记录：两张同名表均完好保留', async () => {
      const oldRole = makeSheet('角色表', [['1', '旧勇者'], ['2', '隐藏旧行']], { uid: 'sheet_old', orderNo: 0 });
      const currentRole = makeSheet('角色表', [['1', '当前活跃勇者']], { uid: 'sheet_current', orderNo: 0 });
      const bagSheet = makeSheet('背包', [['1', '铁剑']], { uid: 'sheet_bag', orderNo: 1 });
      h.chat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 10,
            reason: 'compaction',
            data: makeTableData({ sheet_current: currentRole, sheet_bag: bagSheet }),
          },
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 2,
              reason: 'compaction',
              sheetKey: 'sheet_old',
              data: oldRole,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          }],
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          logEntries: [{
            seq: 1,
            entryId: 'unrelated-bag-bad-op',
            createdAt: 11,
            source: 'manual_fill',
            targetMessageIndex: 1,
            aiFloor: 2,
            filledSheetKeys: ['sheet_bag'],
            changedSheetKeys: ['sheet_bag'],
            operations: [
              { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: 'BROKEN_CELLS' as any },
            ],
          }],
        }),
      ];

      const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
      expect(diag.overallStatus).toBe('partial_readable');
      expect(diag.sheetsByKey.sheet_bag.status).toBe('partial');
      expect(diag.sheetsByKey.sheet_current).toMatchObject({
        visibility: 'active',
        status: 'complete',
      });
      expect(diag.sheetsByKey.sheet_current.data?.content).toEqual(currentRole.content);
      expect(diag.sheetsByKey.sheet_old).toMatchObject({
        visibility: 'hidden',
        status: 'complete',
      });
      expect(diag.sheetsByKey.sheet_old.data?.content).toEqual(oldRole.content);
    });

    it('冻结的坏表被仅表头 schema_change 的 sheet_hide 隐藏时，仍保持冻结状态与原最后可用内容', async () => {
      const bagSheet = makeSheet('背包', [['1', '铁剑']], { uid: 'sheet_bag', orderNo: 0 });
      const headerOnlyBag = makeSheet('背包', [], { uid: 'sheet_bag', orderNo: 0 });
      h.chat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: makeTableData({ sheet_bag: bagSheet }),
          },
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          logEntries: [{
            seq: 1,
            entryId: 'bag-bad-before-hide',
            createdAt: 2,
            source: 'manual_fill',
            targetMessageIndex: 1,
            aiFloor: 2,
            filledSheetKeys: ['sheet_bag'],
            changedSheetKeys: ['sheet_bag'],
            operations: [
              { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: 'BROKEN_CELLS' as any },
            ],
          }],
        }),
        aiMsg({
          version: 2,
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 3,
              reason: 'schema_change',
              sheetKey: 'sheet_bag',
              data: headerOnlyBag,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 2, afterSeq: 0 },
            },
          }],
          logEntries: [],
        }),
      ];

      const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: h.chat, isolationKey: '' });
      expect(diag.sheetsByKey.sheet_bag).toMatchObject({
        visibility: 'hidden',
        status: 'partial',
      });
      expect(diag.sheetsByKey.sheet_bag.data?.content).toEqual(bagSheet.content);
    });
  });
});
