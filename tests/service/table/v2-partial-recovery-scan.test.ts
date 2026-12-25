/**
 * K3A（步骤 3B-3a）：坏记录只读扫描、按单表推进只读回放与 recoveryBackupHistory 口径统一测试
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

  it('recoveryBackup 与 recoveryBackupHistory 含不同有效备份数据时，两处均判定不可自动还原', async () => {
    const dataA = makeTableData({ sheet_0: makeSheet('背包', [['1', '版本A']], { uid: 'inv' }) });
    const dataB = makeTableData({ sheet_0: makeSheet('背包', [['1', '版本B']], { uid: 'inv' }) });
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
              checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: dataA },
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
              checkpoint: { kind: 'full', createdAt: 20, reason: 'init', data: dataB },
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
