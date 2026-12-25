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

import { clearLiveReplayCache_ACU } from '../../../src/service/table/storage-frame-v2-replay';
import {
  prepareCurrentTableArchive_ACU,
  prepareV2Recovery_ACU,
} from '../../../src/service/table/table-v2-recovery-service';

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

function makeTableData(sheets: Record<string, any>) {
  return {
    mate: { type: 'acu', version: 1 },
    ...sheets,
  } as any;
}

function aiMsg(storageFrame: any, tagExtras: Record<string, any> = {}) {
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
  };
}

describe('K3A recoveryBackupHistory 读取口径一致性', () => {
  beforeEach(() => {
    clearLiveReplayCache_ACU();
    h.chat = [];
    h.save.mockReset();
    h.save.mockResolvedValue(undefined);
    h.scope.chatKey = 'k3a-scan-test';
    h.scope.hostChatId = 'k3a-scan-test';
    h.scope.isolationKey = '';
    h.storageMode = 'native';
  });

  it('仅 recoveryBackupHistory 存有唯一有效旧备份时，diagnoseV2Recovery 与 archive 备份判断结论一致', async () => {
    const backupData = makeTableData({
      sheet_0: makeSheet('背包', [['1', '旧备份长剑']], { uid: 'inv' }),
    });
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
          recoveryBackupHistory: [{
            version: 1,
            createdAt: 2,
            recoveryKind: 'current_table_archive',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 2, reason: 'init', data: backupData },
              logEntries: [],
            },
          }],
        },
      ),
    ];

    const recovery = await prepareV2Recovery_ACU({ chat: h.chat, isolationKey: '' });
    const archive = await prepareCurrentTableArchive_ACU({ chat: h.chat, isolationKey: '' });

    expect(archive.hasRestorableRecoveryBackup).toBe(true);
    expect(recovery.status).toBe('recoverable_from_recovery_backup');
    expect(recovery.planId).toBeTruthy();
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

    const recovery = await prepareV2Recovery_ACU({ chat: h.chat, isolationKey: '' });
    const archive = await prepareCurrentTableArchive_ACU({ chat: h.chat, isolationKey: '' });

    expect(recovery.status).toBe('unrecoverable');
    expect(recovery.planId).toBeUndefined();
    expect(archive.hasRestorableRecoveryBackup).toBe(false);
  });
});
