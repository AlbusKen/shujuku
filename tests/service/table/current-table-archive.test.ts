/**
 * K1「以当前表格建立新存档」完整测试套件
 *
 * 覆盖：
 * 1. 「平时显示正常，换模板/严格检查被拦」的 4 类自然复现场景及建新存档后解除拦截验证
 * 2. 数据守恒：行数据、row_id（只去重/补空不重编号）、表键、别名、进度、导入起算基线、隐藏表（含 scheduleSummary 与 hideSourcePresetName）
 * 3. 存档落位、单根不变量、旧 full 降级为 seq<=0 checkpoint_fallback、移除旧过渡根、不覆盖已有非空 recoveryBackup（recoveryBackupHistory + 导出 + 旧读兼容）
 * 4. 模板临时垫底 / 内存空表 / 模板临时根空表不得写成完整存档
 * 5. 双不变量同时成立证明：唯一完整存档点 + 经删楼处理、直接移除末楼、重新生成、切换候选回复后之前的表格仍可读出
 * 6. 差异确认、兼容归并冲突确认、根前坏记录轻提示、无法归属坏帧/坏隐藏表拦截
 * 7. 保存失败回滚、切换聊天/隔离标识零误写（含 SQLite 重载前/中切聊）
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [] as any[],
  save: vi.fn().mockResolvedValue(undefined),
  scope: { chatKey: 'k1-archive-test', hostChatId: 'k1-archive-test', isolationKey: '' },
  storageMode: 'native' as 'native' | 'sqlite',
  reload: vi.fn().mockResolvedValue(undefined),
  didFallback: vi.fn(() => false),
  beforeRunCommit: null as null | (() => void),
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
    baseRevision: 'rev-test',
    assertFresh: () => undefined,
    runCommit: async (commit: any) => {
      h.beforeRunCommit?.();
      return commit();
    },
  }),
}));

import {
  clearLiveReplayCache_ACU,
  collectScheduleSummaryFromFramesV2_ACU,
  deriveSheetLifecycleFromFramesV2_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
  replayWithLegacyTolerances_ACU,
  validateCurrentChatTableRecovery_ACU,
} from '../../../src/service/table/storage-frame-v2-replay';
import {
  assertSingleActiveFullCheckpointV2_ACU,
  commitCurrentFloorTemplateChanges_ACU,
  persistTableMutationLogV2_ACU,
} from '../../../src/service/table/storage-frame-v2-persist';
import {
  buildCurrentTableArchivePreTailBaseFrame_ACU,
  commitPreparedCurrentTableArchive_ACU,
  commitPreparedV2Recovery_ACU,
  establishCurrentTableArchive_ACU,
  exportCurrentChatRawV2FramesBackup_ACU,
  prepareCurrentTableArchive_ACU,
  prepareV2Recovery_ACU,
} from '../../../src/service/table/table-v2-recovery-service';
import { resolveTemplateSwitchMode_ACU } from '../../../src/service/table/template-switch-mode-resolver';
import {
  captureCheckpointVaultForCurrentChat_ACU,
  recoverLostCheckpointsAfterMessageDeletion_ACU,
  resetCheckpointVault_ACU,
} from '../../../src/service/chat/checkpoint-delete-guard';
import {
  captureNativeSwipeTableIntent_ACU,
  refillNativeSwipeTableCandidate_ACU,
  registerNativeSwipeTableCandidate_ACU,
  restoreNativeSwipeTableCandidate_ACU,
} from '../../../src/service/table/native-swipe-table';
import { computeSwipeFingerprint_ACU, rollTailTag_ACU } from '../../../src/service/table/native-swipe-archive';
import { NATIVE_SWIPE_TABLE_FIELD_ACU } from '../../../src/data/repositories/chat-message-data-repo';
import { isWarnLogEnabled, setWarnLogEnabled } from '../../../src/shared/log-buffer';
import { purgeSheetKeysFromChatHistoryHard_ACU } from '../../../src/service/worldbook/injection-engine-state';
import { resolveTableStorageStrategy_ACU, isV2TagData_ACU } from '../../../src/service/table/storage-strategy-resolver';

function makeSheet(name = '背包', rows: any[][] = [['1', '铁剑']], extras: Record<string, any> = {}) {
  return {
    uid: 'inv',
    name,
    content: [['row_id', '名称'], ...rows],
    sourceData: { ...(extras.sourceData || {}) },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo: 0,
    ...extras,
    ...(extras.sourceData ? { sourceData: { ...extras.sourceData } } : {}),
  };
}

function makeTableData(rows: any[][] = [['1', '铁剑']], extraSheets: Record<string, any> = {}) {
  return {
    mate: { type: 'acu', version: 1 },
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

function resetHarness() {
  clearLiveReplayCache_ACU();
  resetCheckpointVault_ACU();
  h.chat = [];
  h.save.mockReset();
  h.save.mockResolvedValue(undefined);
  h.scope.chatKey = 'k1-archive-test';
  h.scope.hostChatId = 'k1-archive-test';
  h.scope.isolationKey = '';
  h.storageMode = 'native';
  h.reload.mockReset();
  h.reload.mockResolvedValue(undefined);
  h.didFallback.mockReset();
  h.didFallback.mockReturnValue(false);
  h.beforeRunCommit = null;
}

describe('K1 自然复现与以当前表格建立新存档解除拦截', () => {
  beforeEach(resetHarness);

  it('场景 1（旧版单对象日志）：修复前换模板被拦，建立新存档后严格通过且换模板引入新表成功', async () => {
    const newSheet = makeSheet('任务', [['1', '主线']], { uid: 'quest', orderNo: 1 });
    h.chat = [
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
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '钢盾'] }],
        },
      }),
    ];

    // 建新存档前：日常能读，但模板模式被拦且旧恢复无计划
    const normalRead = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    expect(normalRead?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '钢盾']]);
    expect(resolveTemplateSwitchMode_ACU(h.chat, '')).toMatchObject({ mode: 'blocked' });
    expect((await prepareV2Recovery_ACU()).planId).toBeUndefined();

    // 以当前表格建立新存档
    const { assessment, commit } = await establishCurrentTableArchive_ACU();
    expect(assessment.status).toBe('ready');
    expect(commit?.status).toBe('committed');
    expect(commit?.targetMessageIndex).toBe(1);
    expect(commit?.downgradedFullCheckpointIndices).toEqual([0]);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'after-singleton')).toBeNull();
    expect(resolveTemplateSwitchMode_ACU(h.chat, '')).toEqual({ mode: 'inherit' });
    expect(await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' })).toEqual({ success: true });

    // 随后换模板引入新表成功
    const guideData = { mate: { type: 'acu', version: 1 }, sheet_0: makeSheet('背包', []), sheet_quest: newSheet } as any;
    const switchResult = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      guideData,
      templateSource: guideData,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_quest', sheetData: newSheet }],
    });
    expect(switchResult.saved).toBe(true);
    const afterSwitch = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(afterSwitch?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '钢盾']]);
    expect(afterSwitch?.data.sheet_quest.content).toEqual([['row_id', '名称'], ['1', '主线']]);
  });

  it('场景 2（缺 operations 的旧补丁）：修复前换模板报 history_indeterminate，建立新存档后换模板成功', async () => {
    const newSheet = makeSheet('任务', [['1', '初始任务']], { uid: 'quest', orderNo: 1 });
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'legacy-patches-only',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          patches: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '银盾'] }],
        }],
      }),
    ];

    const guideData = { mate: { type: 'acu', version: 1 }, sheet_0: makeSheet('背包', []), sheet_quest: newSheet } as any;
    const blocked = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      guideData,
      templateSource: guideData,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_quest', sheetData: newSheet }],
    });
    expect(blocked.saved).toBe(false);
    expect(blocked.error).toContain('history_indeterminate');

    // 建立新存档后再次换模板成功
    const { commit } = await establishCurrentTableArchive_ACU();
    expect(commit?.status).toBe('committed');
    const switched = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      guideData,
      templateSource: guideData,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_quest', sheetData: newSheet }],
    });
    expect(switched.saved).toBe(true);
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(replayed?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '银盾']]);
    expect(replayed?.data.sheet_quest.content).toEqual([['row_id', '名称'], ['1', '初始任务']]);
  });

  it('场景 3（兼容回放能读出但无法固化）：9 层旧 meta_update 含 ddl，建立新存档后严格通过且移除末楼仍可读出', async () => {
    const messages: any[] = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }),
    ];
    for (let i = 1; i <= 9; i += 1) {
      messages.push(aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: `legacy-meta-ddl-${i}`,
          createdAt: i + 1,
          source: 'manual_fill',
          targetMessageIndex: i,
          aiFloor: i + 1,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [
            { kind: 'meta_update', sheetKey: 'sheet_0', meta: { sourceData: { ddl: 'CREATE TABLE inv (row_id INTEGER PRIMARY KEY, name TEXT);' } } },
            { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: String(i + 1), cells: [String(i + 1), `道具${i}`] },
          ],
        }],
      }));
    }
    h.chat = messages;

    expect((await prepareV2Recovery_ACU()).planId).toBeUndefined();
    expect((await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' })).success).toBe(false);

    const { commit } = await establishCurrentTableArchive_ACU();
    expect(commit?.status).toBe('committed');
    expect(commit?.targetMessageIndex).toBe(9);
    expect(commit?.downgradedFullCheckpointIndices).toEqual([0]);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'after-compat')).toBeNull();
    expect(await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' })).toEqual({ success: true });

    // 直接移除末楼（第 9 楼）后，凭借楼 0 降级出的 checkpoint_fallback + 缺口 2 兼容替换锚点，前 8 层全部数据仍可读出
    h.chat.pop();
    const afterPop = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    expect(afterPop?.data.sheet_0.content).toHaveLength(10); // 表头 + 铁剑 + 道具1..8
    expect(afterPop?.data.sheet_0.content[9]).toEqual(['9', '道具8']);
  });

  it('场景 4（替换锚点之后仍有日志）：无 full 根但有 data_replace + 后续日志，建立新存档后严格通过且删末楼仍可读出', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 0,
          entryId: 'fallback-anchor',
          createdAt: 1,
          source: 'system',
          targetMessageIndex: 0,
          aiFloor: 1,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'data_replace', data: makeTableData([['1', '铁剑']]), reason: 'checkpoint_fallback' }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'after-anchor-upsert',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '秘银甲'] }],
        }],
      }),
    ];

    expect((await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' })).success).toBe(false);
    expect((await prepareV2Recovery_ACU()).planId).toBeUndefined();

    const { commit } = await establishCurrentTableArchive_ACU();
    expect(commit?.status).toBe('committed');
    expect(commit?.targetMessageIndex).toBe(1);
    expect(commit?.downgradedFullCheckpointIndices).toEqual([]);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'after-anchor')).toBeNull();
    expect(await validateCurrentChatTableRecovery_ACU({ chat: h.chat, isolationKey: '' })).toEqual({ success: true });

    // 直接移除末楼后仍可读出楼 0 的替换锚点数据
    h.chat.pop();
    const afterPop = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    expect(afterPop?.baseKind).toBe('replacement_anchor');
    expect(afterPop?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑']]);
  });
});

describe('K1 存档语义、数据守恒、备份策略与边界守卫', () => {
  beforeEach(resetHarness);

  it('行数据、row_id（只去重和补空，不重编号）、表键、别名、进度、起算基线与隐藏表（含 scheduleSummary 与 hideSourcePresetName）写入前后一致，并放在带 V2 历史的最晚 AI 楼层、移除旧过渡根且不覆盖已有非空 recoveryBackup', async () => {
    const activeSheet = makeSheet('行囊', [['3', '长弓'], ['7', '箭矢'], [' 7 ', '重复箭'], ['', '无编号匕首']], {
      uid: 'bag_custom',
      sourceData: { tableAliases: ['旧背包', '储物袋'], columnAliases: { 名称: ['物品名'] } },
    });
    const hiddenSheet = makeSheet('秘密情报', [['5', '暗道坐标']], {
      uid: 'secret_intel',
      orderNo: 1,
      sourceData: { tableAliases: ['情报旧名'] },
    });
    const existingBackupOn0 = {
      version: 1 as const,
      createdAt: 10,
      recoveryKind: 'repaired_full_checkpoint' as const,
      sourceMessageIndex: 0,
      storageFrame: { version: 2 as const, logEntries: [] },
    };
    const existingBackupOn2 = {
      version: 1 as const,
      createdAt: 20,
      recoveryKind: 'repaired_full_checkpoint' as const,
      sourceMessageIndex: 2,
      storageFrame: { version: 2 as const, logEntries: [] },
    };

    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 100,
          reason: 'import',
          data: { mate: { type: 'acu', version: 1 }, sheet_bag: activeSheet, sheet_secret: hiddenSheet },
          scheduleSummary: {
            sheet_bag: { lastImportBaselineAiFloor: 1, lastFilledAiFloor: 1 },
            sheet_secret: { lastImportBaselineAiFloor: 1, lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
          },
        },
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 150,
            reason: 'schema_change',
            sheetKey: 'sheet_secret',
            data: hiddenSheet,
            scheduleSummary: { lastImportBaselineAiFloor: 1, lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
            hideSourcePresetName: '奇幻预设A',
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        }],
      }, {
        recoveryBackup: existingBackupOn0,
        spv79TransitionCheckpoint: {
          version: 1,
          kind: 'spv79_duplicate_row_id_transition',
          createdAt: 120,
          data: { mate: { type: 'acu', version: 1 }, sheet_bag: makeSheet('行囊', [['3', '旧过渡']]) },
          cutoff: { messageIndex: 0, seq: 0, operationIndex: -1 },
        },
      }),
      { is_user: true, mes: '用户提问' },
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'update-bag',
          createdAt: 200,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 2,
          filledSheetKeys: ['sheet_bag'],
          changedSheetKeys: ['sheet_bag'],
          groupKeys: [],
          operations: [
            { kind: 'meta_update', sheetKey: 'sheet_bag', meta: { sourceData: { ddl: 'CREATE TABLE bag (row_id INTEGER PRIMARY KEY, name TEXT);' } } },
            { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '12', cells: ['12', '火把'] },
          ],
        }],
      }, {
        recoveryBackup: existingBackupOn2,
        compatTransitionCheckpoint: {
          version: 1,
          kind: 'compat_replay_transition',
          createdAt: 210,
          data: { mate: { type: 'acu', version: 1 }, sheet_bag: makeSheet('行囊', [['3', '长弓'], ['7', '箭矢'], ['8', '重复箭'], ['9', '无编号匕首'], ['12', '火把']], { uid: 'bag_custom', sourceData: { tableAliases: ['旧背包', '储物袋'], columnAliases: { 名称: ['物品名'] } } }) },
          cutoff: { messageIndex: 2, seq: 1, operationIndex: 1 },
          scheduleSummary: { sheet_bag: { lastImportBaselineAiFloor: 1, lastFilledAiFloor: 2, lastChangedAiFloor: 2 } },
          tolerances: ['legacy_meta_update_ddl:1'],
        },
      }),
      // 楼层 3 是更晚的普通 AI 回复，没有 V2 历史痕迹 -> 新存档不得落到楼层 3，必须落在楼层 2
      { is_user: false, mes: '后续普通 AI 闲聊回复（无 V2 历史）' },
    ];

    const { assessment, commit } = await establishCurrentTableArchive_ACU();
    expect(assessment.status).toBe('ready');
    expect(commit?.status).toBe('committed');
    expect(commit?.targetMessageIndex).toBe(2);
    expect(commit?.downgradedFullCheckpointIndices).toEqual([0]);
    expect(commit?.removedTransitionCheckpointIndices).toEqual([0, 2]);
    expect(h.chat[3].TavernDB_ACU_IsolatedData).toBeUndefined();

    // 1. 单根不变量 & 新存档落在楼层 2
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'k1-check')).toBeNull();
    const tag0 = h.chat[0].TavernDB_ACU_IsolatedData[''];
    const tag2 = h.chat[2].TavernDB_ACU_IsolatedData[''];
    expect(tag0.storageFrame.checkpoint).toBeUndefined();
    expect(tag0.storageFrame.logEntries[0].seq).toBeLessThanOrEqual(0);
    expect(tag0.storageFrame.logEntries[0].operations[0]).toMatchObject({ kind: 'data_replace', reason: 'checkpoint_fallback' });
    expect(tag0.spv79TransitionCheckpoint).toBeUndefined();
    expect(tag2.compatTransitionCheckpoint).toBeUndefined();
    expect(tag2.storageFrame.checkpoint).toMatchObject({ kind: 'full', reason: 'integrity_repair' });

    // 2. 已有非空 recoveryBackup 不被覆盖，新备份追加进 recoveryBackupHistory，且导出包含两者，旧版本读取不受影响
    expect(tag0.recoveryBackup).toEqual(existingBackupOn0);
    expect(tag0.recoveryBackupHistory).toHaveLength(1);
    expect(tag0.recoveryBackupHistory[0].recoveryKind).toBe('current_table_archive');
    expect(tag2.recoveryBackup).toEqual(existingBackupOn2);
    expect(tag2.recoveryBackupHistory).toHaveLength(1);
    expect(tag2.recoveryBackupHistory[0].recoveryKind).toBe('current_table_archive');
    expect(isV2TagData_ACU(tag2)).toBe(true);
    expect(resolveTableStorageStrategy_ACU(h.chat, '')).toEqual({ mode: 'v2' });
    const exported = exportCurrentChatRawV2FramesBackup_ACU('', h.chat);
    expect(exported.frames.find(f => f.messageIndex === 0)?.recoveryBackupHistory).toHaveLength(1);
    expect(exported.frames.find(f => f.messageIndex === 2)?.recoveryBackupHistory).toHaveLength(1);

    // 3. 严格回放验证：行数据、row_id（保留 3、7、12，不重编号！）、表键、别名、进度、起算基线一致
    const strictReplay = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(strictReplay?.baseKind).toBe('full_checkpoint');
    expect(strictReplay?.data.sheet_bag.content).toEqual([
      ['row_id', '名称'],
      ['3', '长弓'],
      ['7', '箭矢'],
      ['8', '重复箭'],
      ['9', '无编号匕首'],
      ['12', '火把'],
    ]);
    expect(strictReplay?.data.sheet_bag.sourceData).toMatchObject({
      tableAliases: ['旧背包', '储物袋'],
      columnAliases: { 名称: ['物品名'] },
    });

    // 4. 进度与起算基线一致
    const schedule = collectScheduleSummaryFromFramesV2_ACU(h.chat, '');
    expect(schedule.sheet_bag).toEqual({
      lastImportBaselineAiFloor: 1,
      lastFilledAiFloor: 2,
      lastChangedAiFloor: 2,
    });
    expect(schedule.sheet_secret).toEqual({
      lastImportBaselineAiFloor: 1,
      lastFilledAiFloor: 1,
      lastChangedAiFloor: 1,
    });

    // 5. 隐藏表以 sheet_hide 迁移，保留数据、scheduleSummary 与 hideSourcePresetName
    const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '');
    expect(lifecycle.hiddenSheetKeys).toEqual(['sheet_secret']);
    expect(lifecycle.statusBySheetKey.sheet_secret).toMatchObject({
      status: 'hidden',
      hideSourcePresetName: '奇幻预设A',
      lastTimelineMessageIndex: 2,
      restoreSourceData: expect.objectContaining({
        name: '秘密情报',
        content: [['row_id', '名称'], ['5', '暗道坐标']],
      }),
    });
  });

  it('模板临时垫底、内存初始化空表、模板临时根空表与纯表头空表均不得写成完整存档', async () => {
    // (1) 无 V2 历史（仅内存空表）
    h.chat = [{ is_user: false, mes: '普通开场白' }];
    const noHistory = await establishCurrentTableArchive_ACU();
    expect(noHistory.assessment.status).toBe('no_v2_history');
    expect(noHistory.commit).toBeNull();
    expect(h.save).not.toHaveBeenCalled();

    // (2) 无 full checkpoint 仅靠模板临时垫底的无锚点日志
    const tpl = makeTableData([]);
    h.chat = [{
      is_user: false,
      mes: 'AI 1',
      TavernDB_ACU_ScopedConfig: { version: 1, template: { '': { mode: 'chat_override', isolationKey: '', templateStr: JSON.stringify(tpl) } } },
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            logEntries: [{ seq: 1, entryId: 'unanchored', createdAt: 1, source: 'auto_fill', targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [], operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '1', cells: ['1', '临时'] }] }],
          },
        },
      },
    }];
    // 平时 allowTemporaryTemplateBaseline=true 能垫出表格，但建存档必须拒绝
    const tempRead = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, allowTemporaryTemplateBaseline: true });
    expect(tempRead?.baseKind).toBe('temporary_template_baseline');
    const tempAttempt = await establishCurrentTableArchive_ACU();
    expect(tempAttempt.assessment.status).toBe('unreadable_or_empty');
    expect(tempAttempt.commit).toBeNull();
    expect(h.save).not.toHaveBeenCalled();

    // (3) manual_refill_template_root 空表
    h.chat = [aiMsg({
      version: 2,
      checkpoint: {
        kind: 'full',
        createdAt: 1,
        reason: 'manual',
        data: makeTableData([]),
        fallbackProvenance: {
          version: 1,
          kind: 'manual_refill_template_root',
          runId: 'run-1',
          isolationKey: '',
          targetSheetKeys: ['sheet_0'],
          rangeStartMessageIndex: 0,
          rangeEndMessageIndex: 0,
          templateFingerprint: 'fp',
          createdAt: 1,
        },
      },
      logEntries: [],
    })];
    const manualRootAttempt = await establishCurrentTableArchive_ACU();
    expect(manualRootAttempt.assessment.status).toBe('unreadable_or_empty');
    expect(manualRootAttempt.commit).toBeNull();
    expect(h.save).not.toHaveBeenCalled();

    // (4) 纯表头 init 空表（无数据行、无日志、无隐藏表）
    h.chat = [aiMsg({
      version: 2,
      checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([]) },
      logEntries: [],
    })];
    const emptyInitAttempt = await establishCurrentTableArchive_ACU();
    expect(emptyInitAttempt.assessment.status).toBe('unreadable_or_empty');
    expect(emptyInitAttempt.commit).toBeNull();
    expect(h.save).not.toHaveBeenCalled();
  });

  it('小改 1-3：已折叠合法空表允许存档、recoveryBackupHistory 裁剪记告警、archive 计划缓存清理跨聊旧计划并限容', async () => {
    // 小改 1：用户清空后已折叠成完整存档的合法空表（compaction/manual 等），不得误判为 unreadable_or_empty
    h.chat = [aiMsg({
      version: 2,
      checkpoint: {
        kind: 'full',
        createdAt: 10,
        reason: 'compaction',
        data: makeTableData([]),
        scheduleSummary: { sheet_0: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 } },
      },
      logEntries: [],
    })];
    const compactedEmpty = await establishCurrentTableArchive_ACU();
    expect(compactedEmpty.assessment.status).toBe('ready');
    expect(compactedEmpty.commit?.status).toBe('committed');

    // 小改 2：recoveryBackupHistory 超出 5 份裁剪时记录 logWarn_ACU
    resetHarness();
    const prevWarnEnabled = isWarnLogEnabled();
    setWarnLogEnabled(true);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const initBackup = {
        version: 1 as const,
        createdAt: 1,
        recoveryKind: 'repaired_full_checkpoint' as const,
        sourceMessageIndex: 0,
        storageFrame: { version: 2 as const, checkpoint: { kind: 'full' as const, createdAt: 1, reason: 'init' as const, data: makeTableData([['1', '初始备份']]) }, logEntries: [] },
      };
      const existingHistory = Array.from({ length: 5 }, (_, idx) => ({
        version: 1 as const,
        createdAt: 10 + idx,
        recoveryKind: 'current_table_archive' as const,
        sourceMessageIndex: 0,
        storageFrame: { version: 2 as const, checkpoint: { kind: 'full' as const, createdAt: 10 + idx, reason: 'manual' as const, data: makeTableData([['1', `历史备份${idx}`]]) }, logEntries: [] },
      }));
      h.chat = [aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 100, reason: 'init', data: makeTableData([['1', '当前第6份']]) },
        logEntries: [],
      }, { recoveryBackup: initBackup, recoveryBackupHistory: existingHistory })];

      const trimmedResult = await establishCurrentTableArchive_ACU();
      expect(trimmedResult.commit?.status).toBe('committed');
      expect(h.chat[0].TavernDB_ACU_IsolatedData[''].recoveryBackupHistory).toHaveLength(5);
      expect(warnSpy.mock.calls.some(args => args.some(arg => String(arg).includes('recoveryBackupHistory')))).toBe(true);
    } finally {
      warnSpy.mockRestore();
      setWarnLogEnabled(prevWarnEnabled);
    }

    // 小改 3a：切聊后重新 prepare 会清理已不属于当前聊天的旧计划
    resetHarness();
    h.chat = [aiMsg({
      version: 2,
      checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '聊天A数据']]) },
      logEntries: [],
    })];
    const planA = await prepareCurrentTableArchive_ACU();
    expect(planA.planId).toBeDefined();

    h.scope.chatKey = 'chat-B';
    h.scope.hostChatId = 'chat-B';
    h.chat = [aiMsg({
      version: 2,
      checkpoint: { kind: 'full', createdAt: 2, reason: 'init', data: makeTableData([['1', '聊天B数据']]) },
      logEntries: [],
    })];
    const planB = await prepareCurrentTableArchive_ACU();
    expect(planB.planId).toBeDefined();
    const staleCommit = await commitPreparedCurrentTableArchive_ACU(planA.planId!);
    expect(staleCommit.status).toBe('commit_failed_rolled_back');
    expect(staleCommit.error).toContain('不存在或已失效');

    // 小改 3b：同一聊天跨多隔离键连续 prepare 超出容量上限（8）时淘汰最早计划
    resetHarness();
    const isoData: Record<string, any> = {};
    for (let i = 0; i < 10; i += 1) {
      isoData[`iso_${i}`] = {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: { kind: 'full', createdAt: i + 1, reason: 'init', data: makeTableData([['1', `物品${i}`]]) },
          logEntries: [],
        },
      };
    }
    h.chat = [{ is_user: false, mes: '多隔离槽', TavernDB_ACU_IsolatedData: isoData }];
    const planIds: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      h.scope.isolationKey = `iso_${i}`;
      const assessed = await prepareCurrentTableArchive_ACU({ isolationKey: `iso_${i}` });
      expect(assessed.planId).toBeDefined();
      planIds.push(assessed.planId!);
    }
    // 最早的计划（iso_0）应已因容量上限被淘汰
    h.scope.isolationKey = 'iso_0';
    const evicted = await commitPreparedCurrentTableArchive_ACU(planIds[0]);
    expect(evicted.status).toBe('commit_failed_rolled_back');
    expect(evicted.error).toContain('不存在或已失效');
    // 最新的计划（iso_9）仍可正常提交
    h.scope.isolationKey = 'iso_9';
    const latest = await commitPreparedCurrentTableArchive_ACU(planIds[9]);
    expect(latest.status).toBe('committed');
  });

  it('界面运行时表格与重新回放一致时直接建档；不一致或兼容归并覆盖不同行时零写入并要求确认', async () => {
    // (0) 界面与回放一致 -> 直接建档
    h.chat = [aiMsg({
      version: 2,
      checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
      logEntries: [],
    })];
    const matchedAttempt = await establishCurrentTableArchive_ACU({
      runtimeTableData: makeTableData([['1', '铁剑']]),
    });
    expect(matchedAttempt.assessment.status).toBe('ready');
    expect(matchedAttempt.assessment.runtimeDiffs).toEqual([]);
    expect(matchedAttempt.commit?.status).toBe('committed');

    // (1) 界面与回放不一致 -> 零写入并返回需确认
    resetHarness();
    h.chat = [aiMsg({
      version: 2,
      checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
      logEntries: [],
    })];
    const diffAttempt = await establishCurrentTableArchive_ACU({
      runtimeTableData: makeTableData([['1', '界面改过的剑']]),
    });
    expect(diffAttempt.assessment.status).toBe('requires_confirmation');
    expect(diffAttempt.assessment.requiresConfirmation).toBe(true);
    expect(diffAttempt.assessment.runtimeDiffs).toHaveLength(1);
    expect(diffAttempt.assessment.runtimeDiffs[0]).toMatchObject({ sheetKey: 'sheet_0', reason: 'content_mismatch' });
    expect(diffAttempt.commit).toBeNull();
    expect(h.save).not.toHaveBeenCalled();

    // (2) 兼容归并覆盖过内容不同的行
    const conflictData = {
      mate: { type: 'acu', version: 1 },
      sheet_legacy: makeSheet('背包', [['1', '旧剑']], { uid: 'bag1', orderNo: 0 }),
      sheet_beibao: makeSheet('背包', [['1', '新剑']], { uid: 'bag2', orderNo: 1 }),
    } as any;
    h.chat = [aiMsg({
      version: 2,
      checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: conflictData },
      logEntries: [],
    })];
    const mergeAttempt = await establishCurrentTableArchive_ACU();
    expect(mergeAttempt.assessment.status).toBe('requires_confirmation');
    expect(mergeAttempt.assessment.conflictingIdentityMerges).toHaveLength(1);
    expect(mergeAttempt.assessment.conflictingIdentityMerges[0].conflictingRowIds).toEqual(['1']);
    expect(mergeAttempt.commit).toBeNull();
    expect(h.save).not.toHaveBeenCalled();

    // 用户显式确认后可提交
    const confirmed = await commitPreparedCurrentTableArchive_ACU(mergeAttempt.assessment.planId!, { confirmProceed: true });
    expect(confirmed.status).toBe('committed');
  });

  it('根前旧坏帧不阻断建新存档且完成后给出轻提示；根后无法归属坏帧返回 partial_unreadable 且不声称其他表完好', async () => {
    // (1) 根前坏帧：允许建档并轻提示
    h.chat = [
      aiMsg({ version: 2, logEntries: 'corrupt-pre-root' }),
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 2, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }),
    ];
    const preRootResult = await establishCurrentTableArchive_ACU();
    expect(preRootResult.assessment.status).toBe('ready');
    expect(preRootResult.commit?.status).toBe('committed');
    expect(preRootResult.commit?.unreadableOldRecordCount).toBe(1);
    expect(preRootResult.commit?.notice).toContain('有 1 条旧记录读不出，已留备份');

    // (2) 根后无法归属坏帧：返回 partial_unreadable，不自动写入，且文案绝不声称其他表完好
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }),
      aiMsg({ version: 2, logEntries: null }),
    ];
    const postRootResult = await establishCurrentTableArchive_ACU();
    expect(postRootResult.assessment.status).toBe('partial_unreadable');
    expect(postRootResult.assessment.planId).toBeUndefined();
    expect(postRootResult.assessment.requiresConfirmation).toBe(true);
    expect(postRootResult.assessment.unreadableSheets[0].attributable).toBe(false);
    expect(postRootResult.assessment.message).not.toContain('其他表完好');
    expect(postRootResult.assessment.message).not.toContain('终止');
    expect(postRootResult.commit).toBeNull();
  });

  it('阻断 4：扫描覆盖到聊天末尾，目标楼层之后存在损坏容器、损坏隔离槽或坏 V2 记录时，评估阶段即返回 partial_unreadable（不先报 ready）', async () => {
    // (1) 楼 0-1 有合法 V2 历史，楼 2（目标楼层之后）为损坏 JSON 容器
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'floor-1-ok',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }],
        }],
      }),
      { is_user: false, mes: '尾部损坏容器楼层', TavernDB_ACU_IsolatedData: '{corrupt-trailing-json' },
    ];
    const trailingCorrupt = await prepareCurrentTableArchive_ACU();
    expect(trailingCorrupt.status).toBe('partial_unreadable');
    expect(trailingCorrupt.planId).toBeUndefined();
    expect(trailingCorrupt.requiresConfirmation).toBe(true);
    expect(trailingCorrupt.unreadableSheets.some(item => item.messageIndex === 2 && !item.attributable)).toBe(true);
    expect(h.save).not.toHaveBeenCalled();

    // (2) 目标楼层之后存在非对象隔离槽（如字符串/数组）
    resetHarness();
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }),
      { is_user: false, mes: '尾部损坏标签槽', TavernDB_ACU_IsolatedData: { '': 'corrupt-tag-slot' } },
    ];
    const trailingCorruptTag = await prepareCurrentTableArchive_ACU();
    expect(trailingCorruptTag.status).toBe('partial_unreadable');
    expect(trailingCorruptTag.planId).toBeUndefined();
    expect(trailingCorruptTag.unreadableSheets.some(item => item.messageIndex === 1 && !item.attributable)).toBe(true);

    // (3) 整聊仅有损坏容器（无合法 V2 历史）-> 返回 unreadable_or_empty 而非 no_v2_history
    resetHarness();
    h.chat = [
      { is_user: false, mes: '开场白' },
      { is_user: false, mes: '损坏容器', TavernDB_ACU_IsolatedData: '{corrupt-only' },
    ];
    const onlyCorrupt = await prepareCurrentTableArchive_ACU();
    expect(onlyCorrupt.status).toBe('unreadable_or_empty');
    expect(onlyCorrupt.planId).toBeUndefined();
    expect(onlyCorrupt.unreadableSheets.some(item => item.messageIndex === 1)).toBe(true);
  });

  it('阻断 3：移除 spv79TransitionCheckpoint 与 compatTransitionCheckpoint 前写入对应楼层恢复备份（含无 storageFrame 楼层）且可无损导出，旧备份格式仍可读', async () => {
    const existingBackup = {
      version: 1 as const,
      createdAt: 10,
      recoveryKind: 'repaired_full_checkpoint' as const,
      sourceMessageIndex: 0,
      storageFrame: {
        version: 2 as const,
        checkpoint: { kind: 'full' as const, createdAt: 10, reason: 'init' as const, data: makeTableData([['1', '旧备份剑']]) },
        logEntries: [],
      },
    };
    const spv79OnFloor0 = {
      version: 1 as const,
      kind: 'spv79_duplicate_row_id_transition' as const,
      createdAt: 20,
      data: makeTableData([['1', '铁剑']]),
      cutoff: { messageIndex: 0, seq: 0, operationIndex: 0 },
    };
    const compatOnFloor1NoFrame = {
      version: 1 as const,
      kind: 'compat_replay_transition' as const,
      createdAt: 30,
      data: makeTableData([['1', '铁剑'], ['2', '木盾']]),
      cutoff: { messageIndex: 1, seq: 0, operationIndex: 0 },
      tolerances: ['legacy_meta_update_ddl'],
    };
    const compatOnTarget = {
      version: 1 as const,
      kind: 'compat_replay_transition' as const,
      createdAt: 40,
      data: makeTableData([['1', '铁剑'], ['2', '木盾'], ['3', '目标过渡剑']]),
      cutoff: { messageIndex: 2, seq: 1, operationIndex: 0 },
      tolerances: ['lenient_row_upsert'],
    };
    const spv79OnTarget = {
      version: 1 as const,
      kind: 'spv79_duplicate_row_id_transition' as const,
      createdAt: 35,
      data: makeTableData([['1', '铁剑'], ['2', '木盾']]),
      cutoff: { messageIndex: 2, seq: 0, operationIndex: 0 },
    };

    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }, { recoveryBackup: existingBackup, spv79TransitionCheckpoint: spv79OnFloor0 }),
      // 楼 1：没有 storageFrame，仅有 compatTransitionCheckpoint
      {
        is_user: false,
        mes: '仅有过渡根的楼层',
        TavernDB_ACU_IsolatedData: {
          '': {
            compatTransitionCheckpoint: compatOnFloor1NoFrame,
          },
        },
      },
      // 楼 2（目标楼层）：同时携带 storageFrame 与两种旧过渡根
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'floor-2-log',
          createdAt: 41,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '4', cells: ['4', '终剑'] }],
        }],
      }, { compatTransitionCheckpoint: compatOnTarget, spv79TransitionCheckpoint: spv79OnTarget }),
    ];

    const { commit } = await establishCurrentTableArchive_ACU();
    expect(commit?.status).toBe('committed');
    expect(commit?.removedTransitionCheckpointIndices).toEqual([0, 1, 2]);

    // 全部旧过渡根已从主槽位移除
    const tag0 = h.chat[0].TavernDB_ACU_IsolatedData[''];
    const tag1 = h.chat[1].TavernDB_ACU_IsolatedData[''];
    const tag2 = h.chat[2].TavernDB_ACU_IsolatedData[''];
    expect(tag0.spv79TransitionCheckpoint).toBeUndefined();
    expect(tag1.compatTransitionCheckpoint).toBeUndefined();
    expect(tag2.compatTransitionCheckpoint).toBeUndefined();
    expect(tag2.spv79TransitionCheckpoint).toBeUndefined();

    // 楼 0：保留原 recoveryBackup，旧 full 与 spv79TransitionCheckpoint 均进入 recoveryBackupHistory
    expect(tag0.recoveryBackup).toEqual(existingBackup);
    expect(tag0.recoveryBackupHistory?.some((b: any) => JSON.stringify(b.spv79TransitionCheckpoint) === JSON.stringify(spv79OnFloor0))).toBe(true);

    // 楼 1（无 storageFrame）：写入 recoveryBackup 且带 compatTransitionCheckpoint
    expect(tag1.storageFrame).toBeUndefined();
    expect(tag1.recoveryBackup).toMatchObject({
      version: 1,
      recoveryKind: 'current_table_archive',
      failedMessageIndex: 1,
      compatTransitionCheckpoint: compatOnFloor1NoFrame,
    });
    expect(tag1.recoveryBackup.storageFrame).toBeUndefined();

    // 楼 2（目标楼层）：storageFrame 与两种过渡根均在 recoveryBackup 中保留
    expect(tag2.recoveryBackup).toMatchObject({
      version: 1,
      recoveryKind: 'current_table_archive',
      failedMessageIndex: 2,
      compatTransitionCheckpoint: compatOnTarget,
      spv79TransitionCheckpoint: spv79OnTarget,
    });
    expect(tag2.recoveryBackup.storageFrame).toBeDefined();

    // 原始数据备份导出包含所有 3 层的过渡根备份（含无 storageFrame 的楼 1）
    const exported = exportCurrentChatRawV2FramesBackup_ACU('', h.chat);
    const exp0 = exported.frames.find(f => f.messageIndex === 0);
    const exp1 = exported.frames.find(f => f.messageIndex === 1);
    const exp2 = exported.frames.find(f => f.messageIndex === 2);
    expect(exp0?.recoveryBackupHistory?.some((b: any) => JSON.stringify(b.spv79TransitionCheckpoint) === JSON.stringify(spv79OnFloor0))).toBe(true);
    expect(exp1?.recoveryBackup?.compatTransitionCheckpoint).toEqual(compatOnFloor1NoFrame);
    expect(exp2?.recoveryBackup?.compatTransitionCheckpoint).toEqual(compatOnTarget);
    expect(exp2?.recoveryBackup?.spv79TransitionCheckpoint).toEqual(spv79OnTarget);

    // 旧备份格式（仅含 storageFrame、不含过渡根字段）仍可正常读取恢复
    h.chat = [{
      is_user: false,
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: { version: 2, logEntries: [] },
          recoveryBackup: existingBackup,
        },
      },
    }];
    const oldBackupDiag = await prepareV2Recovery_ACU();
    expect(oldBackupDiag.status).toBe('recoverable_from_recovery_backup');
  });

  it('建档后再填表、再换模板、再次建档（含多次反复建档），仍只有一个完整存档点且备份不丢失、不无限增长', async () => {
    const initialBackup = {
      version: 1 as const,
      createdAt: 1,
      recoveryKind: 'repaired_full_checkpoint' as const,
      sourceMessageIndex: 0,
      storageFrame: { version: 2 as const, checkpoint: { kind: 'full' as const, createdAt: 1, reason: 'init' as const, data: makeTableData([['1', '初始备份剑']]) }, logEntries: [] },
    };
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }, { recoveryBackup: initialBackup }),
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 'legacy-1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }],
        },
      }),
    ];

    // 第 1 次建档（落在楼 1）
    const first = await establishCurrentTableArchive_ACU();
    expect(first.commit?.status).toBe('committed');
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'round-1')).toBeNull();

    // 建档后再填表（楼 2 新增一行）
    h.chat.push(aiMsg({
      version: 2,
      logEntries: [{
        seq: 1,
        entryId: 'fill-after-archive-1',
        createdAt: 10,
        source: 'auto_fill',
        targetMessageIndex: 2,
        aiFloor: 3,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '3', cells: ['3', '秘银剑'] }],
      }],
    }));

    // 建档后再换模板（楼 2 引入新表 sheet_quest）
    const questSheet = makeSheet('任务', [['1', '主线']], { uid: 'quest', orderNo: 1 });
    const guideData = { mate: { type: 'acu', version: 1 }, sheet_0: makeSheet('背包', []), sheet_quest: questSheet } as any;
    const switchResult = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      guideData,
      templateSource: guideData,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_quest', sheetData: questSheet }],
    });
    expect(switchResult.saved).toBe(true);

    // 第 2 次建档（落在楼 2）
    const second = await establishCurrentTableArchive_ACU();
    expect(second.commit?.status).toBe('committed');
    expect(second.commit?.targetMessageIndex).toBe(2);
    expect(second.commit?.downgradedFullCheckpointIndices).toEqual([1]);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'round-2')).toBeNull();

    // 在楼 2 上连续再触发 8 次不同内容的建档：原首份 recoveryBackup 不丢失，recoveryBackupHistory 有界（<= 5）
    const firstBackupOn2 = JSON.parse(JSON.stringify(h.chat[2].TavernDB_ACU_IsolatedData[''].recoveryBackup));
    for (let round = 1; round <= 8; round += 1) {
      const frame = h.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame;
      frame.logEntries.push({
        seq: 1,
        entryId: `repeat-${round}`,
        createdAt: 100 + round,
        source: 'manual_fill',
        targetMessageIndex: 2,
        aiFloor: 3,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: String(10 + round), cells: [String(10 + round), `循环道具${round}`] }],
      });
      const again = await establishCurrentTableArchive_ACU();
      expect(again.commit?.status).toBe('committed');
      expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', `repeat-${round}`)).toBeNull();
    }

    // 楼 0 的原始 recoveryBackup 未被覆盖；楼 2 的首份 recoveryBackup 未丢失，且 history 不超过上限 5
    expect(h.chat[0].TavernDB_ACU_IsolatedData[''].recoveryBackup).toEqual(initialBackup);
    expect(h.chat[2].TavernDB_ACU_IsolatedData[''].recoveryBackup).toEqual(firstBackupOn2);
    expect(h.chat[2].TavernDB_ACU_IsolatedData[''].recoveryBackupHistory.length).toBeLessThanOrEqual(5);
    expect(h.chat[2].TavernDB_ACU_IsolatedData[''].recoveryBackupHistory.length).toBeGreaterThan(0);

    const finalReplay = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(finalReplay?.data.sheet_quest.content).toEqual([['row_id', '名称'], ['1', '主线']]);
    expect(finalReplay?.data.sheet_0.content[finalReplay!.data.sheet_0.content.length - 1]).toEqual(['18', '循环道具8']);
  });
});

describe('K1 双不变量证明：唯一完整存档点 + 删楼/直接移除末楼/重新生成/切换候选回复后之前的表格仍可读出', () => {
  beforeEach(resetHarness);

  function buildThreeFloorHistoryWithHiddenAndEarlierStaleEvents() {
    const hiddenSheet = makeSheet('隐藏笔记', [['1', '秘密']], { uid: 'hidden_note', orderNo: 1 });
    return [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'import',
          data: makeTableData([['1', '铁剑']], { sheet_note: hiddenSheet }),
          scheduleSummary: {
            sheet_0: { lastImportBaselineAiFloor: 1 },
            sheet_note: { lastImportBaselineAiFloor: 1, lastFilledAiFloor: 1 },
          },
        },
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'schema_change',
            sheetKey: 'sheet_note',
            data: hiddenSheet,
            scheduleSummary: { lastImportBaselineAiFloor: 1, lastFilledAiFloor: 1 },
            hideSourcePresetName: '测试预设',
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        }],
      }, {}, { mes: '开场白' }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'floor-1-fill',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }],
        }],
        perSheetCheckpoints: {
          sheet_0: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'manual',
            sheetKey: 'sheet_0',
            data: makeSheet('背包', [['1', '铁剑']]),
            scheduleSummary: { lastImportBaselineAiFloor: 1 },
          },
        },
      }, {}, { mes: '第 2 楼回复' }),
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 'floor-2-legacy-singleton',
          createdAt: 4,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '3', cells: ['3', '宝石'] }],
        },
      }, {}, { mes: '第 3 楼回复A', swipes: ['第 3 楼回复A'], swipe_id: 0 }),
    ];
  }

  it('证明 1（经删楼处理）：单根成立；经 checkpoint-delete-guard 删除新存档末楼后，回到上一楼状态（无末楼增量），且后续自动填表可正常继续写入', async () => {
    h.chat = buildThreeFloorHistoryWithHiddenAndEarlierStaleEvents();
    const beforePrefixSchedule = collectScheduleSummaryFromFramesV2_ACU(h.chat, '', { maxMessageIndex: 1 });
    const beforePrefixLifecycle = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '', { maxMessageIndex: 1 });

    const { commit } = await establishCurrentTableArchive_ACU();
    expect(commit?.status).toBe('committed');
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'before-delete-guard')).toBeNull();

    // 模拟保存后同步删楼保管库，然后宿主删除末楼
    captureCheckpointVaultForCurrentChat_ACU(h.chat);
    h.chat.pop();
    const guardResult = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(guardResult.recovered).toBe(true);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'after-delete-guard')).toBeNull();

    // 表格、隐藏表、进度与起算基线回到上一楼（楼 1）状态，不得残留末楼自身的「宝石」增量
    const afterDelete = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(afterDelete?.baseKind).toBe('full_checkpoint');
    expect(afterDelete?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '木盾']]);
    expect(afterDelete?.data.sheet_note).toBeUndefined();

    const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '');
    expect(lifecycle.hiddenSheetKeys).toEqual(beforePrefixLifecycle.hiddenSheetKeys);
    expect(lifecycle.statusBySheetKey.sheet_note).toMatchObject({
      status: 'hidden',
      hideSourcePresetName: '测试预设',
      restoreSourceData: expect.objectContaining({
        name: '隐藏笔记',
        content: [['row_id', '名称'], ['1', '秘密']],
      }),
    });
    const afterDeleteSchedule = collectScheduleSummaryFromFramesV2_ACU(h.chat, '');
    expect(afterDeleteSchedule.sheet_0).toEqual(beforePrefixSchedule.sheet_0);
    expect(afterDeleteSchedule.sheet_0).toEqual({
      lastImportBaselineAiFloor: 1,
      lastFilledAiFloor: 2,
      lastChangedAiFloor: 2,
    });
    expect(afterDeleteSchedule.sheet_note).toEqual(beforePrefixSchedule.sheet_note);
    expect(afterDeleteSchedule.sheet_note).toEqual({
      lastImportBaselineAiFloor: 1,
      lastFilledAiFloor: 1,
    });

    // 删楼后新增 AI 回复并执行真实自动填表，应可正常继续写入
    h.chat.push({ is_user: false, mes: '删楼后的新第 3 楼回复' });
    const afterAutoFillData = makeTableData([['1', '铁剑'], ['2', '木盾'], ['3', '删楼后自动填表剑']]);
    const autoFillResult = await persistTableMutationLogV2_ACU({
      targetMessageIndex: 2,
      source: 'auto_fill',
      afterData: afterAutoFillData,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '3', cells: ['3', '删楼后自动填表剑'] }],
      filledSheetKeys: ['sheet_0'],
      candidateChangedSheetKeys: ['sheet_0'],
      isolationKey: '',
      transactionContext: {
        baseRevision: 'rev-after-delete',
        assertFresh: () => undefined,
        runCommit: async (fn: any) => fn(),
      } as any,
    });
    expect(autoFillResult.saved).toBe(true);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'after-delete-autofill')).toBeNull();
    const afterAutoFill = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(afterAutoFill?.baseKind).toBe('full_checkpoint');
    expect(afterAutoFill?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '木盾'], ['3', '删楼后自动填表剑']]);
  });

  it('证明 2（直接移除末楼）：单根成立；不经删楼守卫直接 pop 末楼后，行数据、隐藏表、进度与起算基线均与建档前一致', async () => {
    h.chat = buildThreeFloorHistoryWithHiddenAndEarlierStaleEvents();
    const beforePrefixSchedule = collectScheduleSummaryFromFramesV2_ACU(h.chat, '', { maxMessageIndex: 1 });
    const beforePrefixLifecycle = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '', { maxMessageIndex: 1 });

    const { commit } = await establishCurrentTableArchive_ACU();
    expect(commit?.status).toBe('committed');
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'before-raw-pop')).toBeNull();

    // 直接移除末楼（不触发删楼守卫）
    h.chat.pop();
    const afterPop = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    expect(afterPop?.baseKind).toBe('replacement_anchor');
    expect(afterPop?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '木盾']]);
    expect(afterPop?.data.sheet_note).toBeUndefined();

    // 隐藏表（含数据与 hideSourcePresetName）、进度与起算基线均与建档前一致
    const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '');
    expect(lifecycle.hiddenSheetKeys).toEqual(beforePrefixLifecycle.hiddenSheetKeys);
    expect(lifecycle.statusBySheetKey.sheet_note).toMatchObject({
      status: 'hidden',
      hideSourcePresetName: '测试预设',
      restoreSourceData: expect.objectContaining({
        name: '隐藏笔记',
        content: [['row_id', '名称'], ['1', '秘密']],
      }),
    });
    const afterPopSchedule = collectScheduleSummaryFromFramesV2_ACU(h.chat, '');
    expect(afterPopSchedule.sheet_0).toEqual(beforePrefixSchedule.sheet_0);
    expect(afterPopSchedule.sheet_0).toEqual({
      lastImportBaselineAiFloor: 1,
      lastFilledAiFloor: 2,
      lastChangedAiFloor: 2,
    });
    expect(afterPopSchedule.sheet_note).toEqual(beforePrefixSchedule.sheet_note);
    expect(afterPopSchedule.sheet_note).toEqual({
      lastImportBaselineAiFloor: 1,
      lastFilledAiFloor: 1,
    });
  });

  it('证明 3 & 4（含隐藏表的重新生成与切换候选回复）：新候选从上一楼状态开始（无旧候选增量）、切回旧候选恢复原内容，且自动填表正常写入', async () => {
    h.chat = buildThreeFloorHistoryWithHiddenAndEarlierStaleEvents();
    const beforePrefixSchedule = collectScheduleSummaryFromFramesV2_ACU(h.chat, '', { maxMessageIndex: 1 });

    const { commit } = await establishCurrentTableArchive_ACU();
    expect(commit?.status).toBe('committed');
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'before-swipe')).toBeNull();

    const scope = { chatKey: h.scope.chatKey, isolationKey: '', isCurrent: () => true };

    // 模拟宿主点击重新生成（Swipe 新候选 B），含隐藏表时不得被 unsupported_checkpoint_unrollable 拦下
    h.chat[2].swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(h.chat, 2);
    expect(intent).not.toBeNull();
    h.chat[2].swipes = ['第 3 楼回复A', '第 3 楼回复B'];
    h.chat[2].mes = '第 3 楼回复B';

    const regResult = await registerNativeSwipeTableCandidate_ACU(scope, intent!);
    expect(['registered', 'updated']).toContain(regResult);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'after-swipe-register')).toBeNull();

    // 登记后未填表前：候选 B 必须回到上一楼（楼 1）状态，不得继承候选 A 的「宝石」
    const replayBUnfilled = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(replayBUnfilled?.baseKind).toBe('full_checkpoint');
    expect(replayBUnfilled?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾']);
    const lifecycleBUnfilled = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '');
    expect(lifecycleBUnfilled.hiddenSheetKeys).toEqual(['sheet_note']);
    expect(lifecycleBUnfilled.statusBySheetKey.sheet_note).toMatchObject({
      status: 'hidden',
      hideSourcePresetName: '测试预设',
      restoreSourceData: expect.objectContaining({
        name: '隐藏笔记',
        content: [['row_id', '名称'], ['1', '秘密']],
      }),
    });
    const scheduleBUnfilled = collectScheduleSummaryFromFramesV2_ACU(h.chat, '');
    expect(scheduleBUnfilled.sheet_0).toEqual(beforePrefixSchedule.sheet_0);
    expect(scheduleBUnfilled.sheet_note).toEqual(beforePrefixSchedule.sheet_note);

    // 在候选 B 上通过真实自动填表链路（persistTableMutationLogV2_ACU）写入新增量
    const refillResult = await refillNativeSwipeTableCandidate_ACU(scope, intent!, async (view) => {
      const writeResult = await persistTableMutationLogV2_ACU({
        chatView: view,
        targetMessageIndex: 2,
        source: 'auto_fill',
        afterData: makeTableData([['1', '铁剑'], ['2', '木盾'], ['3', '候选B专属圣剑']]),
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '3', cells: ['3', '候选B专属圣剑'] }],
        filledSheetKeys: ['sheet_0'],
        candidateChangedSheetKeys: ['sheet_0'],
        isolationKey: '',
        transactionContext: {
          baseRevision: 'rev-swipe-b',
          assertFresh: () => undefined,
          runCommit: async (fn: any) => fn(),
        } as any,
      });
      return writeResult.saved;
    });
    expect(refillResult).toBe('updated');

    const replayB = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(replayB?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾', '候选B专属圣剑']);
    expect(deriveSheetLifecycleFromFramesV2_ACU(h.chat, '').hiddenSheetKeys).toEqual(['sheet_note']);

    // 切换回候选 A：恢复候选 A 原来的内容（含「宝石」与隐藏表）
    h.chat[2].swipe_id = 0;
    h.chat[2].mes = '第 3 楼回复A';
    const switchToA = await restoreNativeSwipeTableCandidate_ACU(scope, 2);
    expect(switchToA).toBe('updated');
    const replayA = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(replayA?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾', '宝石']);
    expect(deriveSheetLifecycleFromFramesV2_ACU(h.chat, '').hiddenSheetKeys).toEqual(['sheet_note']);

    // 再切换回候选 B：恢复候选 B 的内容（不含「宝石」，含「候选B专属圣剑」与隐藏表）
    h.chat[2].swipe_id = 1;
    h.chat[2].mes = '第 3 楼回复B';
    const switchToB = await restoreNativeSwipeTableCandidate_ACU(scope, 2);
    expect(switchToB).toBe('updated');
    const replayBAgain = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(replayBAgain?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾', '候选B专属圣剑']);
    expect(deriveSheetLifecycleFromFramesV2_ACU(h.chat, '').hiddenSheetKeys).toEqual(['sheet_note']);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'after-swipe')).toBeNull();
  });

  it('证明 5（上一楼无法可信读出时的降级保护 & 不影响现有存档）：保留整份回退并告警，不静默丢数据，且 compaction/migration/manual 行为不变', async () => {
    // (1) 楼 0 为根前损坏旧帧（无可用基底），楼 1 为 full checkpoint + 隐藏表 -> 上一楼状态无法可信读出
    const hiddenSheet = makeSheet('隐藏笔记', [['1', '重要线索']], { uid: 'note', orderNo: 1 });
    const buildUnreadablePrefixChat = () => [
      aiMsg({ version: 2, logEntries: 'corrupt-floor-0' }, {}, { mes: '第 1 楼损坏' }),
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 2, reason: 'init', data: makeTableData([['1', '孤立数据剑']]) },
        logEntries: {
          seq: 1,
          entryId: 'floor-1-singleton',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '1', cells: ['1', '孤立数据剑'] }],
        },
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'schema_change',
            sheetKey: 'sheet_note',
            data: hiddenSheet,
            hideSourcePresetName: '孤立预设',
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 1 },
          },
        }],
      }, {}, { mes: '第 2 楼回复A', swipes: ['第 2 楼回复A'], swipe_id: 0 }),
    ];

    // 1a. 经删楼守卫删除末楼：上一楼不可读 -> 保留整份回退不丢数据，且单根成立并记录告警
    const prevWarnEnabled = isWarnLogEnabled();
    setWarnLogEnabled(true);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      h.chat = buildUnreadablePrefixChat();
      const { commit } = await establishCurrentTableArchive_ACU();
      expect(commit?.status).toBe('committed');
      captureCheckpointVaultForCurrentChat_ACU(h.chat);
      h.chat.pop();
      const guardResult = await recoverLostCheckpointsAfterMessageDeletion_ACU();
      expect(guardResult.recovered).toBe(true);
      expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '', 'fallback-after-delete')).toBeNull();
      const afterFallbackDelete = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(afterFallbackDelete?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '孤立数据剑']]);
      expect(deriveSheetLifecycleFromFramesV2_ACU(h.chat, '').hiddenSheetKeys).toEqual(['sheet_note']);
      expect(warnSpy.mock.calls.some(args => args.some(arg => String(arg).includes('上一楼状态无法可信读出')))).toBe(true);

      // 1b. 重新生成末楼：同样不因隐藏表被拦，保留整份回退且记录告警
      resetHarness();
      warnSpy.mockClear();
      h.chat = buildUnreadablePrefixChat();
      const { commit: commit2 } = await establishCurrentTableArchive_ACU();
      expect(commit2?.status).toBe('committed');
      const scope = { chatKey: h.scope.chatKey, isolationKey: '', isCurrent: () => true };
      h.chat[1].swipe_id = 1;
      const intent = captureNativeSwipeTableIntent_ACU(h.chat, 1);
      h.chat[1].swipes = ['第 2 楼回复A', '第 2 楼回复B'];
      h.chat[1].mes = '第 2 楼回复B';
      const regResult = await registerNativeSwipeTableCandidate_ACU(scope, intent!);
      expect(['registered', 'updated']).toContain(regResult);
      const afterFallbackSwipe = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(afterFallbackSwipe?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '孤立数据剑']]);
      expect(deriveSheetLifecycleFromFramesV2_ACU(h.chat, '').hiddenSheetKeys).toEqual(['sheet_note']);
      expect(warnSpy.mock.calls.some(args => args.some(arg => String(arg).includes('上一楼状态无法可信读出')))).toBe(true);
    } finally {
      warnSpy.mockRestore();
      setWarnLogEnabled(prevWarnEnabled);
    }

    // (2) 不改变 compaction / migration / manual 既有存档的 rollTailTag_ACU 行为
    const compactionTag = {
      _acu_storage_version: 2,
      storageFrame: {
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'compaction', data: makeTableData([['1', '压缩剑']]) },
        logEntries: [],
      },
    } as any;
    expect(rollTailTag_ACU(compactionTag)).toBeUndefined();

    const migrationWithTimelineTag = {
      _acu_storage_version: 2,
      storageFrame: {
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'migration', data: makeTableData([['1', '迁移剑']]) },
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 1,
            reason: 'schema_change',
            sheetKey: 'sheet_note',
            data: hiddenSheet,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        }],
      },
    } as any;
    expect(rollTailTag_ACU(migrationWithTimelineTag)).toBeUndefined();
  });

  it('复核阻断 1A（删中间楼后重生成末楼）：删掉 AI#1 后再对原末楼重新生成，木盾不得复活', async () => {
    h.chat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }, {}, { mes: '开场白' }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'f1-wood-shield',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }],
        }],
      }, {}, { mes: '第 2 楼回复' }),
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 'f2-gem-singleton',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '3', cells: ['3', '宝石'] }],
        },
      }, {}, { mes: '第 3 楼回复A', swipes: ['第 3 楼回复A'], swipe_id: 0 }),
    ];
    const { commit } = await establishCurrentTableArchive_ACU();
    expect(commit?.status).toBe('committed');

    // 删除中间楼 AI#1（携带「木盾」）
    captureCheckpointVaultForCurrentChat_ACU(h.chat);
    h.chat.splice(1, 1);
    await recoverLostCheckpointsAfterMessageDeletion_ACU();

    // 对现存末楼（原 AI#2，现下标 1）执行重新生成
    const scope = { chatKey: h.scope.chatKey, isolationKey: '', isCurrent: () => true };
    h.chat[1].swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(h.chat, 1);
    expect(intent).not.toBeNull();
    h.chat[1].swipes = ['第 3 楼回复A', '第 3 楼回复B'];
    h.chat[1].mes = '第 3 楼回复B';

    const regResult = await registerNativeSwipeTableCandidate_ACU(scope, intent!);
    expect(['registered', 'updated']).toContain(regResult);

    const replayB = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(replayB?.baseKind).toBe('full_checkpoint');
    expect(replayB?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑']);
  });

  it('复核阻断 1B（硬删表后再删末楼 / 重生成）：purgeSheetKeysFromChatHistoryHard_ACU 硬删一张表后，已删表不得复活', async () => {
    const buildTwoSheetChat = () => [
      aiMsg({
        version: 2,
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: makeTableData([['1', '铁剑']], {
            sheet_extra: makeSheet('装备', [['1', '皮甲']], { uid: 'equip', orderNo: 1 }),
          }),
        },
        logEntries: [],
      }, {}, { mes: '开场白' }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'f1-fill',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0', 'sheet_extra'],
          changedSheetKeys: ['sheet_0', 'sheet_extra'],
          groupKeys: [],
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] },
            { kind: 'row_upsert', sheetKey: 'sheet_extra', rowId: '2', cells: ['2', '铁盔'] },
          ],
        }],
      }, {}, { mes: '第 2 楼' }),
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 'f2-singleton',
          createdAt: 3,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '3', cells: ['3', '宝石'] }],
        },
      }, {}, { mes: '第 3 楼回复A', swipes: ['第 3 楼回复A'], swipe_id: 0 }),
    ];

    // (1) 硬删 sheet_extra 后经删楼守卫删除末楼 -> sheet_extra 不得复活
    h.chat = buildTwoSheetChat();
    expect((await establishCurrentTableArchive_ACU()).commit?.status).toBe('committed');
    await purgeSheetKeysFromChatHistoryHard_ACU(['sheet_extra']);
    captureCheckpointVaultForCurrentChat_ACU(h.chat);
    h.chat.pop();
    expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
    const afterDelete = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(afterDelete?.data.sheet_extra).toBeUndefined();
    expect(afterDelete?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾']);

    // (2) 硬删 sheet_extra 后对末楼重新生成 -> sheet_extra 不得复活
    resetHarness();
    h.chat = buildTwoSheetChat();
    expect((await establishCurrentTableArchive_ACU()).commit?.status).toBe('committed');
    await purgeSheetKeysFromChatHistoryHard_ACU(['sheet_extra']);
    const scope = { chatKey: h.scope.chatKey, isolationKey: '', isCurrent: () => true };
    h.chat[2].swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(h.chat, 2);
    h.chat[2].swipes = ['第 3 楼回复A', '第 3 楼回复B'];
    h.chat[2].mes = '第 3 楼回复B';
    expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scope, intent!));
    const afterSwipe = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(afterSwipe?.data.sheet_extra).toBeUndefined();
    expect(afterSwipe?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾']);
  });

  it('复核阻断 1C（修改更早楼层后再删末楼 / 重生成）：必须得到更早楼层的新内容，不得被旧快照覆盖', async () => {
    const editFloor1ToNewShield = () => {
      const frame1 = h.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      frame1.logEntries = [{
        seq: 1,
        entryId: 'floor-1-manual-refill-updated',
        createdAt: 99,
        source: 'manual_fill',
        targetMessageIndex: 1,
        aiFloor: 2,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '精钢盾'] }],
      }];
    };

    // (1) 修改更早楼层 AI#1 后经删楼守卫删除末楼 -> 必须得到「精钢盾」
    h.chat = buildThreeFloorHistoryWithHiddenAndEarlierStaleEvents();
    expect((await establishCurrentTableArchive_ACU()).commit?.status).toBe('committed');
    editFloor1ToNewShield();
    captureCheckpointVaultForCurrentChat_ACU(h.chat);
    h.chat.pop();
    expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
    const afterDelete = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(afterDelete?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '精钢盾']);

    // (2) 修改更早楼层 AI#1 后对末楼重新生成 -> 候选 B 必须得到「精钢盾」
    resetHarness();
    h.chat = buildThreeFloorHistoryWithHiddenAndEarlierStaleEvents();
    expect((await establishCurrentTableArchive_ACU()).commit?.status).toBe('committed');
    editFloor1ToNewShield();
    const scope = { chatKey: h.scope.chatKey, isolationKey: '', isCurrent: () => true };
    h.chat[2].swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(h.chat, 2);
    h.chat[2].swipes = ['第 3 楼回复A', '第 3 楼回复B'];
    h.chat[2].mes = '第 3 楼回复B';
    expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scope, intent!));
    const afterSwipe = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(afterSwipe?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '精钢盾']);
  });

  describe('终审阻断 B1：重新生成过一次的新存档仍按幸存前缀实时重放', () => {
    const buildRegeneratedBase = async (assertNoFlags = false) => {
      resetHarness();
      h.chat = [
        aiMsg({
          version: 2,
          checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
          logEntries: [],
        }, {}, { mes: '开场白', swipes: ['开场白'], swipe_id: 0 }),
        aiMsg({
          version: 2,
          logEntries: [{
            seq: 1,
            entryId: 'f1-wood-shield',
            createdAt: 2,
            source: 'manual_fill',
            targetMessageIndex: 1,
            aiFloor: 2,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }],
          }],
        }, {}, { mes: '第 2 楼回复A', swipes: ['第 2 楼回复A'], swipe_id: 0 }),
        aiMsg({
          version: 2,
          logEntries: {
            seq: 1,
            entryId: 'f2-gem-singleton',
            createdAt: 3,
            source: 'manual_fill',
            targetMessageIndex: 2,
            aiFloor: 3,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '3', cells: ['3', '宝石'] }],
          },
        }, {}, { mes: '第 3 楼回复A', swipes: ['第 3 楼回复A'], swipe_id: 0 }),
      ];
      expect((await establishCurrentTableArchive_ACU()).commit?.status).toBe('committed');
      const scope = { chatKey: h.scope.chatKey, isolationKey: '', isCurrent: () => true };
      h.chat[2].swipe_id = 1;
      const intent = captureNativeSwipeTableIntent_ACU(h.chat, 2);
      h.chat[2].swipes = ['第 3 楼回复A', '第 3 楼回复B'];
      h.chat[2].mes = '第 3 楼回复B';
      expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scope, intent!));
      if (assertNoFlags) {
        expect((h.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.archiveProvenance as any)?.preTailRolled).toBeUndefined();
        expect((h.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.archiveProvenance as any)?.preTailFallbackRetained).toBeUndefined();
      }
      return scope;
    };

    const editFloor1ToSteelShield = () => {
      h.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries = [{
        seq: 1,
        entryId: 'f1-steel-shield',
        createdAt: 99,
        source: 'manual_fill',
        targetMessageIndex: 1,
        aiFloor: 2,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '精钢盾'] }],
      }];
    };

    it('B1-a：先重新生成 AI#2，再删 AI#2、删 AI#1，木盾不得复活', async () => {
      await buildRegeneratedBase();
      captureCheckpointVaultForCurrentChat_ACU(h.chat);
      h.chat.pop();
      expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
      const afterDel2 = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(afterDel2?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾']);

      captureCheckpointVaultForCurrentChat_ACU(h.chat);
      h.chat.pop();
      expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
      const afterDel1 = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(afterDel1?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑']);
    });

    it('B1-b：先重新生成 AI#2，再删 AI#2、重新生成 AI#1，新候选只剩铁剑且切回旧候选恢复木盾', async () => {
      const scopeB = await buildRegeneratedBase();
      captureCheckpointVaultForCurrentChat_ACU(h.chat);
      h.chat.pop();
      expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
      h.chat[1].swipe_id = 1;
      const intentB = captureNativeSwipeTableIntent_ACU(h.chat, 1);
      h.chat[1].swipes = ['第 2 楼回复A', '第 2 楼回复B'];
      h.chat[1].mes = '第 2 楼回复B';
      expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scopeB, intentB!));
      const afterRegen1 = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(afterRegen1?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑']);

      h.chat[1].swipe_id = 0;
      h.chat[1].mes = '第 2 楼回复A';
      expect(await restoreNativeSwipeTableCandidate_ACU(scopeB, 1)).toBe('updated');
      const afterRestore1A = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(afterRestore1A?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾']);
    });

    it('B1-c：先重新生成 AI#2，再删中间楼 AI#1、删末楼，木盾不得复活', async () => {
      await buildRegeneratedBase();
      captureCheckpointVaultForCurrentChat_ACU(h.chat);
      h.chat.splice(1, 1);
      await recoverLostCheckpointsAfterMessageDeletion_ACU();
      captureCheckpointVaultForCurrentChat_ACU(h.chat);
      h.chat.pop();
      expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
      const afterDelMidThenTail = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(afterDelMidThenTail?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑']);
    });

    it('B1-d1（Swipe 归档有效）：AI#1 改为精钢盾后，删末楼与重新生成末楼均得精钢盾，木盾不得复活', async () => {
      await buildRegeneratedBase();
      editFloor1ToSteelShield();
      h.chat[2][NATIVE_SWIPE_TABLE_FIELD_ACU][''].activeFingerprint = computeSwipeFingerprint_ACU(h.chat, '');
      captureCheckpointVaultForCurrentChat_ACU(h.chat);
      h.chat.pop();
      expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
      const d1Del = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(d1Del?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '精钢盾']);

      const scopeD1 = await buildRegeneratedBase();
      editFloor1ToSteelShield();
      h.chat[2][NATIVE_SWIPE_TABLE_FIELD_ACU][''].activeFingerprint = computeSwipeFingerprint_ACU(h.chat, '');
      h.chat[2].swipe_id = 2;
      const intentD1 = captureNativeSwipeTableIntent_ACU(h.chat, 2);
      h.chat[2].swipes = ['第 3 楼回复A', '第 3 楼回复B', '第 3 楼回复C'];
      h.chat[2].mes = '第 3 楼回复C';
      expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scopeD1, intentD1!));
      const d1Regen = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(d1Regen?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '精钢盾']);
    });

    it('B1-d2（Swipe 归档失效）：AI#1 改为精钢盾后，归档 stale 删末楼与归档作废后重新生成末楼均得精钢盾', async () => {
      await buildRegeneratedBase();
      editFloor1ToSteelShield();
      captureCheckpointVaultForCurrentChat_ACU(h.chat);
      h.chat.pop();
      expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
      const d2StaleDel = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(d2StaleDel?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '精钢盾']);

      const scopeD2 = await buildRegeneratedBase();
      editFloor1ToSteelShield();
      delete h.chat[2][NATIVE_SWIPE_TABLE_FIELD_ACU];
      h.chat[2].swipes = ['第 3 楼回复B'];
      h.chat[2].swipe_id = 1;
      const intentD2Clean = captureNativeSwipeTableIntent_ACU(h.chat, 2);
      h.chat[2].swipes = ['第 3 楼回复B', '第 3 楼回复C'];
      h.chat[2].mes = '第 3 楼回复C';
      expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scopeD2, intentD2Clean!));
      const d2InvalidatedRegen = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(d2InvalidatedRegen?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '精钢盾']);
    });

    it('B1-e（切回旧候选 & 重新生成后再填表）：切回旧候选恢复原内容，候选 B 填表后再次重新生成与删楼均回到上一楼', async () => {
      const scopeE = await buildRegeneratedBase(true);
      const fillIntentB = { index: 2, message: h.chat[2], slot: 1, previousBody: '第 3 楼回复A' };
      const refillRes = await refillNativeSwipeTableCandidate_ACU(scopeE, fillIntentB, async (view) => {
        const cloned = JSON.parse(JSON.stringify(view.chat[2].TavernDB_ACU_IsolatedData));
        cloned[''].storageFrame.logEntries.push({
          seq: 1,
          entryId: 'b-crystal',
          createdAt: 100,
          source: 'auto_fill',
          targetMessageIndex: 2,
          aiFloor: 3,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '4', cells: ['4', '水晶'] }],
        });
        view.chat[2].TavernDB_ACU_IsolatedData = cloned;
        return true;
      });
      expect(refillRes).toBe('updated');
      const replayBFilled = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(replayBFilled?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾', '水晶']);

      h.chat[2].swipe_id = 0;
      h.chat[2].mes = '第 3 楼回复A';
      expect(await restoreNativeSwipeTableCandidate_ACU(scopeE, 2)).toBe('updated');
      const replayA = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(replayA?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾', '宝石']);

      h.chat[2].swipe_id = 1;
      h.chat[2].mes = '第 3 楼回复B';
      expect(await restoreNativeSwipeTableCandidate_ACU(scopeE, 2)).toBe('updated');
      h.chat[2].swipe_id = 2;
      const intentC = captureNativeSwipeTableIntent_ACU(h.chat, 2);
      h.chat[2].swipes = ['第 3 楼回复A', '第 3 楼回复B', '第 3 楼回复C'];
      h.chat[2].mes = '第 3 楼回复C';
      expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scopeE, intentC!));
      const replayC = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(replayC?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾']);

      h.chat[2].swipe_id = 1;
      h.chat[2].mes = '第 3 楼回复B';
      expect(await restoreNativeSwipeTableCandidate_ACU(scopeE, 2)).toBe('updated');
      captureCheckpointVaultForCurrentChat_ACU(h.chat);
      h.chat.pop();
      expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
      const afterDelFilledB = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(afterDelFilledB?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾']);
    });

    it('二次终审-1（删除 preTailFallbackRetained）：前缀损坏重生成兜底后再删/修坏楼，删末楼与再次重生成均只回旧剑，前缀持续读不出仍保整份', async () => {
      const prevWarnEnabled = isWarnLogEnabled();
      setWarnLogEnabled(true);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const buildCorruptMidAndRegenerateOnce = async () => {
        resetHarness();
        warnSpy.mockClear();
        h.chat = [
          aiMsg({
            version: 2,
            checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '旧剑']]) },
            logEntries: [],
          }, {}, { mes: '第 1 楼', swipes: ['第 1 楼'], swipe_id: 0 }),
          aiMsg({
            version: 2,
            logEntries: [{
              seq: 1,
              entryId: 'f1-corrupt-gear',
              createdAt: 2,
              source: 'manual_fill',
              targetMessageIndex: 1,
              aiFloor: 2,
              filledSheetKeys: ['sheet_0'],
              changedSheetKeys: ['sheet_0'],
              groupKeys: [],
              operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '坏楼装备'] }],
            }],
          }, {}, { mes: '第 2 楼', swipes: ['第 2 楼'], swipe_id: 0 }),
          aiMsg({
            version: 2,
            logEntries: {
              seq: 1,
              entryId: 'f2-tail-shield',
              createdAt: 3,
              source: 'manual_fill',
              targetMessageIndex: 2,
              aiFloor: 3,
              filledSheetKeys: ['sheet_0'],
              changedSheetKeys: ['sheet_0'],
              groupKeys: [],
              operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '3', cells: ['3', '末楼盾'] }],
            },
          }, {}, { mes: '第 3 楼回复A', swipes: ['第 3 楼回复A'], swipe_id: 0 }),
        ];
        expect((await establishCurrentTableArchive_ACU()).commit?.status).toBe('committed');
        // #1 变为损坏帧（#0 仍是降级基底含旧剑，#2 是新存档含旧剑/坏楼装备/末楼盾）
        h.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame = { version: 2, logEntries: 'corrupt-mid' };

        const scope = { chatKey: h.scope.chatKey, isolationKey: '', isCurrent: () => true };
        h.chat[2].swipe_id = 1;
        const intent = captureNativeSwipeTableIntent_ACU(h.chat, 2);
        h.chat[2].swipes = ['第 3 楼回复A', '第 3 楼回复B'];
        h.chat[2].mes = '第 3 楼回复B';
        expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scope, intent!));
        // 前缀读不出时保留整份存档不丢数据，且不写任何 preTailFallbackRetained 标记
        const afterFirstFallback = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
        expect(afterFirstFallback?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '旧剑', '坏楼装备', '末楼盾']);
        expect((h.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.archiveProvenance as any)?.preTailFallbackRetained).toBeUndefined();
        return scope;
      };

      try {
        // (1) 前缀一直读不出时，再次重新生成仍保留整份存档，不丢数据
        const scopeKeep = await buildCorruptMidAndRegenerateOnce();
        h.chat[2].swipe_id = 2;
        const intentKeep = captureNativeSwipeTableIntent_ACU(h.chat, 2);
        h.chat[2].swipes = ['第 3 楼回复A', '第 3 楼回复B', '第 3 楼回复C'];
        h.chat[2].mes = '第 3 楼回复C';
        expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scopeKeep, intentKeep!));
        const stillFull = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
        expect(stillFull?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '旧剑', '坏楼装备', '末楼盾']);

        // (2) 删除坏楼 #1 后：删末楼 -> 只剩旧剑（坏楼装备和末楼盾都不得回来）
        await buildCorruptMidAndRegenerateOnce();
        captureCheckpointVaultForCurrentChat_ACU(h.chat);
        h.chat.splice(1, 1);
        await recoverLostCheckpointsAfterMessageDeletion_ACU();
        captureCheckpointVaultForCurrentChat_ACU(h.chat);
        h.chat.pop();
        expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
        const delMidThenDelTail = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
        expect(delMidThenDelTail?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '旧剑']);

        // (3) 删除坏楼 #1 后：再次重新生成末楼 -> 只剩旧剑
        const scopeDelMid = await buildCorruptMidAndRegenerateOnce();
        captureCheckpointVaultForCurrentChat_ACU(h.chat);
        h.chat.splice(1, 1);
        await recoverLostCheckpointsAfterMessageDeletion_ACU();
        delete h.chat[1][NATIVE_SWIPE_TABLE_FIELD_ACU];
        h.chat[1].swipes = ['第 3 楼回复B'];
        h.chat[1].swipe_id = 1;
        const intentAfterDelMid = captureNativeSwipeTableIntent_ACU(h.chat, 1);
        h.chat[1].swipes = ['第 3 楼回复B', '第 3 楼回复C'];
        h.chat[1].mes = '第 3 楼回复C';
        expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scopeDelMid, intentAfterDelMid!));
        const delMidThenRegen = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
        expect(delMidThenRegen?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '旧剑']);

        // (4) 修复坏楼 #1（改为空日志正常帧）后：删末楼 -> 只剩旧剑
        await buildCorruptMidAndRegenerateOnce();
        h.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame = { version: 2, logEntries: [] };
        captureCheckpointVaultForCurrentChat_ACU(h.chat);
        h.chat.pop();
        expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
        const fixMidThenDelTail = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
        expect(fixMidThenDelTail?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '旧剑']);

        // (5) 修复坏楼 #1 后（归档指纹同步保持有效）：再次重新生成末楼 -> 只剩旧剑
        const scopeFixMid = await buildCorruptMidAndRegenerateOnce();
        h.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame = { version: 2, logEntries: [] };
        h.chat[2][NATIVE_SWIPE_TABLE_FIELD_ACU][''].activeFingerprint = computeSwipeFingerprint_ACU(h.chat, '');
        h.chat[2].swipe_id = 2;
        const intentAfterFixMid = captureNativeSwipeTableIntent_ACU(h.chat, 2);
        h.chat[2].swipes = ['第 3 楼回复A', '第 3 楼回复B', '第 3 楼回复C'];
        h.chat[2].mes = '第 3 楼回复C';
        expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scopeFixMid, intentAfterFixMid!));
        const fixMidThenRegen = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
        expect(fixMidThenRegen?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '旧剑']);
      } finally {
        warnSpy.mockRestore();
        setWarnLogEnabled(prevWarnEnabled);
      }
    });

    it('二次终审-2（候选 B 改写更早楼层 #0 后重新生成候选 C / 删末楼）：C 与删末楼均不含 B 写入 #0 的内容，切回 B 仍恢复 B 内容', async () => {
      const setupCandidateBEditedFloor0 = async () => {
        const scope = await buildRegeneratedBase();
        const fillIntentB = { index: 2, message: h.chat[2], slot: 1, previousBody: '第 3 楼回复A' };
        const refillRes = await refillNativeSwipeTableCandidate_ACU(scope, fillIntentB, async (view) => {
          // 候选 B 填表改写更早楼层 #0（在降级基底后追加一条日志写入「B写入早楼长矛」）
          const cloned0 = JSON.parse(JSON.stringify(view.chat[0].TavernDB_ACU_IsolatedData));
          cloned0[''].storageFrame.logEntries.push({
            seq: 1,
            entryId: 'b-edit-floor0-spear',
            createdAt: 105,
            source: 'auto_fill',
            targetMessageIndex: 0,
            aiFloor: 1,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '9', cells: ['9', 'B写入早楼长矛'] }],
          });
          view.chat[0].TavernDB_ACU_IsolatedData = cloned0;

          const cloned2 = JSON.parse(JSON.stringify(view.chat[2].TavernDB_ACU_IsolatedData));
          cloned2[''].storageFrame.logEntries.push({
            seq: 1,
            entryId: 'b-tail-spear',
            createdAt: 106,
            source: 'auto_fill',
            targetMessageIndex: 2,
            aiFloor: 3,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '9', cells: ['9', 'B写入早楼长矛'] }],
          });
          view.chat[2].TavernDB_ACU_IsolatedData = cloned2;
          return true;
        });
        expect(refillRes).toBe('updated');
        // 确认此时候选 B 确实含「B写入早楼长矛」，且 archive.base[0] 记录了改写前的 #0
        expect(h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries.some((e: any) => e.entryId === 'b-edit-floor0-spear')).toBe(true);
        const replayB = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
        expect(replayB?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾', 'B写入早楼长矛']);
        return scope;
      };

      // (a) 直接重新生成候选 C -> C 不含 B 写入 #0 的内容；切回 B 仍恢复 B 的内容
      const scope = await setupCandidateBEditedFloor0();
      h.chat[2].swipe_id = 2;
      const intentC = captureNativeSwipeTableIntent_ACU(h.chat, 2);
      h.chat[2].swipes = ['第 3 楼回复A', '第 3 楼回复B', '第 3 楼回复C'];
      h.chat[2].mes = '第 3 楼回复C';
      expect(['registered', 'updated']).toContain(await registerNativeSwipeTableCandidate_ACU(scope, intentC!));
      const replayC = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(replayC?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾']);
      expect(h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries.some((e: any) => e.entryId === 'b-edit-floor0-spear')).toBe(false);

      // 切回候选 B -> 仍恢复 B 的内容（含 #0 改写与末楼增量）
      h.chat[2].swipe_id = 1;
      h.chat[2].mes = '第 3 楼回复B';
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
      const replayBRestored = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(replayBRestored?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾', 'B写入早楼长矛']);
      expect(h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries.some((e: any) => e.entryId === 'b-edit-floor0-spear')).toBe(true);

      // (b) 删楼一侧核对：候选 B 改写更早楼层 #0 后直接删除末楼 -> 先还原 #0 再重放前缀，B 写入 #0 的内容不残留
      await setupCandidateBEditedFloor0();
      captureCheckpointVaultForCurrentChat_ACU(h.chat);
      h.chat.pop();
      expect((await recoverLostCheckpointsAfterMessageDeletion_ACU()).recovered).toBe(true);
      expect(h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries.some((e: any) => e.entryId === 'b-edit-floor0-spear')).toBe(false);
      const afterDelTail = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(afterDelTail?.data.sheet_0.content.map((r: any[]) => r[1])).toEqual(['名称', '铁剑', '木盾']);
    });
  });
});

describe('K1 安全改写、保存失败回滚与切聊保护（seq-safe-rewrite / rewrite-impl-1）', () => {
  beforeEach(resetHarness);

  it('宿主保存失败时恢复原样（内存聊天与备份均未残留改动）', async () => {
    h.chat = [
      aiMsg({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] }),
      aiMsg({ version: 2, logEntries: { seq: 1, entryId: 's1', createdAt: 2, source: 'manual_fill', targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [], operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }] } }),
    ];
    const snapshotBefore = JSON.parse(JSON.stringify(h.chat));
    h.save.mockRejectedValueOnce(new Error('磁盘写入异常'));

    const { commit } = await establishCurrentTableArchive_ACU();
    expect(commit?.status).toBe('commit_failed_rolled_back');
    expect(commit?.error).toContain('已恢复内存聊天');
    expect(commit?.error).not.toContain('终止');
    expect(h.chat).toEqual(snapshotBefore);
  });

  it('阻断 5：校验/等锁期间或保存 await 期间聊天末尾新增用户消息，成功写入与失败回滚均不得抹掉新增消息', async () => {
    // (1) 候选构造后、等锁期间聊天末尾新增用户消息 -> 仅写回受影响楼层，新增用户消息不得被抹掉且原对象引用不变
    h.chat = [
      aiMsg({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] }),
      aiMsg({ version: 2, logEntries: { seq: 1, entryId: 's1', createdAt: 2, source: 'manual_fill', targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [], operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }] } }),
    ];
    const origAi0 = h.chat[0];
    const origAi1 = h.chat[1];
    const prepared = await prepareCurrentTableArchive_ACU();
    expect(prepared.status).toBe('ready');

    const appendedDuringLockWait = { is_user: true, mes: '等锁期间新发的用户消息' };
    h.beforeRunCommit = () => {
      h.chat.push(appendedDuringLockWait);
      h.beforeRunCommit = null;
    };

    const committed = await commitPreparedCurrentTableArchive_ACU(prepared.planId!);
    expect(committed.status).toBe('committed');
    expect(h.chat).toHaveLength(3);
    expect(h.chat[0]).toBe(origAi0);
    expect(h.chat[1]).toBe(origAi1);
    expect(h.chat[2]).toBe(appendedDuringLockWait);
    expect(h.chat[2].mes).toBe('等锁期间新发的用户消息');

    // (2) 保存 await 期间聊天末尾新增用户消息且宿主保存失败 -> 仅还原受影响楼层，不得抹掉保存期间新增的用户消息
    resetHarness();
    h.chat = [
      aiMsg({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] }),
      aiMsg({ version: 2, logEntries: { seq: 1, entryId: 's1', createdAt: 2, source: 'manual_fill', targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [], operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }] } }),
    ];
    const beforeAi0 = JSON.parse(JSON.stringify(h.chat[0]));
    const beforeAi1 = JSON.parse(JSON.stringify(h.chat[1]));
    const appendedDuringSave = { is_user: true, mes: '保存 await 期间新发的用户消息' };
    h.save.mockImplementationOnce(async () => {
      h.chat.push(appendedDuringSave);
      throw new Error('宿主保存超时');
    });

    const { commit: failedCommit } = await establishCurrentTableArchive_ACU();
    expect(failedCommit?.status).toBe('commit_failed_rolled_back');
    expect(h.chat).toHaveLength(3);
    expect(h.chat[0]).toEqual(beforeAi0);
    expect(h.chat[1]).toEqual(beforeAi1);
    expect(h.chat[2]).toBe(appendedDuringSave);
    expect(h.chat[2].mes).toBe('保存 await 期间新发的用户消息');
    // (3) 保存 await 期间同聊天删除中间楼导致相邻楼移位后保存失败 -> 失败回滚不得把旧楼层数据覆写到移位后的相邻楼层
    resetHarness();
    h.chat = [
      aiMsg({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] }, {}, { mes: '第 1 楼' }),
      aiMsg({ version: 2, logEntries: { seq: 1, entryId: 's1', createdAt: 2, source: 'manual_fill', targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [], operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }] } }, {}, { mes: '第 2 楼（待删）' }),
      { is_user: false, mes: '第 3 楼（无表格数据的相邻AI楼）' },
    ];
    const neighborFloor2 = h.chat[2];
    const beforeNeighborSnapshot = JSON.parse(JSON.stringify(neighborFloor2));
    h.save.mockImplementationOnce(async () => {
      // 删除下标 1，使原本下标 2 的相邻 AI 楼层移位到下标 1
      h.chat.splice(1, 1);
      throw new Error('保存期间删楼并失败');
    });
    const { commit: shiftedFail } = await establishCurrentTableArchive_ACU();
    expect(shiftedFail?.status).toBe('commit_failed_rolled_back');
    expect(h.chat).toHaveLength(2);
    expect(h.chat[1]).toBe(neighborFloor2);
    expect(h.chat[1]).toEqual(beforeNeighborSnapshot);
  });

  it('复核阻断 2：无真实 chatId 且首楼相同的两个聊天在保存期间或重载期间切换时，须返回 scopeChanged=true 且不在新聊天上重载', async () => {
    const sharedGreeting = { is_user: false, name: '艾莉丝', send_date: '2026-12-25 10:00', mes: '完全相同的开场白' };
    const buildChatA = () => [
      {
        ...sharedGreeting,
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] },
          },
        },
      },
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 's1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }],
        },
      }),
    ];
    const buildChatB = () => [
      { ...sharedGreeting },
      { is_user: false, mes: '聊天B的第二楼（无新存档）' },
    ];

    // (1) 保存期间切换到无 chatId 且首楼相同的聊天 B -> 返回 scopeChanged=true、scopeChangeKind='chat'，且不调用 reloadStorageProvider
    h.storageMode = 'sqlite';
    h.scope.chatKey = '';
    h.scope.hostChatId = '';
    h.chat = buildChatA();
    const p1 = await prepareCurrentTableArchive_ACU();
    expect(p1.status).toBe('ready');
    h.save.mockImplementationOnce(async () => {
      h.chat = buildChatB();
    });
    const r1 = await commitPreparedCurrentTableArchive_ACU(p1.planId!);
    expect(r1).toMatchObject({
      status: 'committed_postcondition_failed',
      scopeChanged: true,
      scopeChangeKind: 'chat',
    });
    expect(h.reload).not.toHaveBeenCalled();

    // (2) 重载期间切换到无 chatId（'__host_without_chat_id__' 场景）且首楼相同的聊天 B -> 返回 scopeChanged=true、scopeChangeKind='chat'
    resetHarness();
    h.storageMode = 'sqlite';
    h.scope.chatKey = '';
    h.scope.hostChatId = '';
    h.chat = buildChatA();
    const p2 = await prepareCurrentTableArchive_ACU();
    expect(p2.status).toBe('ready');
    h.reload.mockImplementationOnce(async () => {
      h.chat = buildChatB();
    });
    const r2 = await commitPreparedCurrentTableArchive_ACU(p2.planId!);
    expect(r2).toMatchObject({
      status: 'committed_postcondition_failed',
      scopeChanged: true,
      scopeChangeKind: 'chat',
    });
    expect(h.reload).toHaveBeenCalledTimes(1);

    // (3) 对照：无真实 chatId 时，同一聊天重载后深拷贝替换数组（含刚写入的目标楼层）仍须判为同一聊天并 committed
    resetHarness();
    h.storageMode = 'sqlite';
    h.scope.chatKey = '';
    h.scope.hostChatId = '';
    h.chat = buildChatA();
    const p3 = await prepareCurrentTableArchive_ACU();
    expect(p3.status).toBe('ready');
    h.reload.mockImplementationOnce(async () => {
      h.chat = JSON.parse(JSON.stringify(h.chat));
    });
    const r3 = await commitPreparedCurrentTableArchive_ACU(p3.planId!);
    expect(r3.status).toBe('committed');
    expect(r3.scopeChanged).toBeUndefined();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('提交前切换聊天或隔离标识零写入；保存失败期间切聊不污染新聊天内存；保存后切聊不触发 SQLite 重载', async () => {
    const buildChat = () => [
      aiMsg({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] }, {}, { name: '艾莉丝', send_date: '2026-12-25 10:00', mes: '原聊天首楼' }),
      aiMsg({ version: 2, logEntries: { seq: 1, entryId: 's1', createdAt: 2, source: 'manual_fill', targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [], operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }] } }),
    ];

    // (1) 提交前切聊天 -> 零写入
    h.chat = buildChat();
    const p1 = await prepareCurrentTableArchive_ACU();
    h.scope.chatKey = 'chat-other';
    h.scope.hostChatId = 'chat-other';
    const r1 = await commitPreparedCurrentTableArchive_ACU(p1.planId!);
    expect(r1).toMatchObject({ status: 'commit_failed_rolled_back', scopeChanged: true, scopeChangeKind: 'chat' });
    expect(h.save).not.toHaveBeenCalled();

    // (2) 保存失败期间原地复用数组切聊天 -> 不回滚污染新聊天内存
    resetHarness();
    h.chat = buildChat();
    const p2 = await prepareCurrentTableArchive_ACU();
    const newChatMsgs = [{ is_user: false, name: '鲍勃', send_date: '2026-12-25 11:00', mes: '新聊天首楼' }];
    h.save.mockImplementationOnce(async () => {
      h.chat.splice(0, h.chat.length, ...JSON.parse(JSON.stringify(newChatMsgs)));
      h.scope.chatKey = 'chat-switched-err';
      h.scope.hostChatId = 'chat-switched-err';
      throw new Error('网络中断');
    });
    const r2 = await commitPreparedCurrentTableArchive_ACU(p2.planId!);
    expect(r2).toMatchObject({ status: 'commit_failed_rolled_back', scopeChanged: true, scopeChangeKind: 'chat' });
    expect(h.chat).toEqual(newChatMsgs);

    // (3) 保存成功期间切聊天（SQLite 模式）-> 报告已保存且已切换，不触发新聊天重载
    resetHarness();
    h.storageMode = 'sqlite';
    h.chat = buildChat();
    const p3 = await prepareCurrentTableArchive_ACU();
    h.save.mockImplementationOnce(async () => {
      h.chat.splice(0, h.chat.length, { is_user: false, mes: '新聊天' });
      h.scope.chatKey = 'chat-after-save';
      h.scope.hostChatId = 'chat-after-save';
    });
    const r3 = await commitPreparedCurrentTableArchive_ACU(p3.planId!);
    expect(r3).toMatchObject({ status: 'committed_postcondition_failed', scopeChanged: true, scopeChangeKind: 'chat' });
    expect(r3.error).toContain('已保存');
    expect(r3.error).not.toContain('终止');
    expect(h.reload).not.toHaveBeenCalled();
  });

  describe('终审阻断 B2 & B3：共用消息槽位判定（无 chatId 原地 splice 切聊、末尾新增消息、同名移位不误写与原引用/克隆回滚）', () => {
    const sharedGreeting = { is_user: false, name: '艾莉丝', send_date: '2026-12-25 10:00', mes: '完全相同的开场白' };
    const buildChatA = () => [
      {
        ...sharedGreeting,
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] },
          },
        },
      },
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 's1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }],
        },
      }, {}, { name: '艾莉丝', send_date: '2026-12-25 10:01', mes: '第二楼' }),
    ];
    const buildChatB = () => [
      { ...sharedGreeting },
      { is_user: false, name: '艾莉丝', send_date: '2026-12-25 10:01', mes: '第二楼' },
    ];

    it('B2-1：无真实 chatId 且首楼相同，保存期间原地 splice 切到聊天 B 时拦截且不在 B 上重载', async () => {
      h.storageMode = 'sqlite';
      h.scope.chatKey = '';
      h.scope.hostChatId = '';
      h.chat = buildChatA();
      const p1 = await prepareCurrentTableArchive_ACU();
      expect(p1.status).toBe('ready');
      const chatB1 = buildChatB();
      const snapB1 = JSON.parse(JSON.stringify(chatB1));
      h.save.mockImplementationOnce(async () => {
        h.chat.splice(0, h.chat.length, ...chatB1);
      });
      const r1 = await commitPreparedCurrentTableArchive_ACU(p1.planId!);
      expect(r1).toMatchObject({ status: 'committed_postcondition_failed', scopeChanged: true, scopeChangeKind: 'chat' });
      expect(h.reload).not.toHaveBeenCalled();
      expect(h.chat).toEqual(snapB1);
    });

    it('B2-2：无真实 chatId 且首楼相同，重载期间原地 splice 切到聊天 B 时返回 scopeChanged=true', async () => {
      h.storageMode = 'sqlite';
      h.scope.chatKey = '';
      h.scope.hostChatId = '';
      h.chat = buildChatA();
      const p2 = await prepareCurrentTableArchive_ACU();
      expect(p2.status).toBe('ready');
      const chatB2 = buildChatB();
      const snapB2 = JSON.parse(JSON.stringify(chatB2));
      h.reload.mockImplementationOnce(async () => {
        h.chat.splice(0, h.chat.length, ...chatB2);
      });
      const r2 = await commitPreparedCurrentTableArchive_ACU(p2.planId!);
      expect(r2).toMatchObject({ status: 'committed_postcondition_failed', scopeChanged: true, scopeChangeKind: 'chat' });
      expect(h.reload).toHaveBeenCalledTimes(1);
      expect(h.chat).toEqual(snapB2);
    });

    it('B2-3：无真实 chatId 且首楼相同，保存失败期间原地 splice 切到聊天 B 时不改 B 且返回 scopeChanged=true', async () => {
      h.storageMode = 'sqlite';
      h.scope.chatKey = '';
      h.scope.hostChatId = '';
      h.chat = buildChatA();
      const p3 = await prepareCurrentTableArchive_ACU();
      expect(p3.status).toBe('ready');
      const chatB3 = buildChatB();
      const snapB3 = JSON.parse(JSON.stringify(chatB3));
      h.save.mockImplementationOnce(async () => {
        h.chat.splice(0, h.chat.length, ...chatB3);
        throw new Error('保存失败并切聊');
      });
      const r3 = await commitPreparedCurrentTableArchive_ACU(p3.planId!);
      expect(r3).toMatchObject({ status: 'commit_failed_rolled_back', scopeChanged: true, scopeChangeKind: 'chat' });
      expect(h.reload).not.toHaveBeenCalled();
      expect(h.chat).toEqual(snapB3);
    });

    it('B2-4：无真实 chatId 时，同一聊天保存或重载期间末尾新增消息（原数组与克隆数组）不被误判', async () => {
      h.storageMode = 'sqlite';
      h.scope.chatKey = '';
      h.scope.hostChatId = '';
      h.chat = buildChatA();
      const p4a = await prepareCurrentTableArchive_ACU();
      const appendedInPlace = { is_user: true, mes: '保存期间新增消息（原数组）' };
      h.save.mockImplementationOnce(async () => {
        h.chat.push(appendedInPlace);
      });
      const r4a = await commitPreparedCurrentTableArchive_ACU(p4a.planId!);
      expect(r4a.status).toBe('committed');
      expect(r4a.scopeChanged).toBeUndefined();
      expect(h.chat).toHaveLength(3);
      expect(h.chat[2]).toBe(appendedInPlace);

      resetHarness();
      h.storageMode = 'sqlite';
      h.scope.chatKey = '';
      h.scope.hostChatId = '';
      h.chat = buildChatA();
      const p4b = await prepareCurrentTableArchive_ACU();
      const appendedOnClone = { is_user: true, mes: '重载期间新增消息（克隆数组）' };
      h.reload.mockImplementationOnce(async () => {
        h.chat = [...JSON.parse(JSON.stringify(h.chat)), appendedOnClone];
      });
      const r4b = await commitPreparedCurrentTableArchive_ACU(p4b.planId!);
      expect(r4b.status).toBe('committed');
      expect(r4b.scopeChanged).toBeUndefined();
      expect(h.chat).toHaveLength(3);
      expect(h.chat[2]).toBe(appendedOnClone);
    });

    it('B3-1：删楼移位且相邻楼正文/name/send_date/is_user 完全相同，保存失败不得把旧字段（含 undefined）写入相邻楼', async () => {
      h.chat = [
        aiMsg({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] }, {}, { name: '艾莉丝', send_date: '2026-12-25 10:00', mes: '开场白' }),
        aiMsg({
          version: 2,
          logEntries: {
            seq: 1,
            entryId: 's1',
            createdAt: 2,
            source: 'manual_fill',
            targetMessageIndex: 1,
            aiFloor: 2,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }],
          },
        }, {}, {
          name: '艾莉丝',
          send_date: '2026-12-25 10:01',
          mes: '完全相同的正文',
          TavernDB_ACU_Identity: 'legacy-id-1',
          [NATIVE_SWIPE_TABLE_FIELD_ACU]: {
            '': {
              version: 2,
              activeBody: '完全相同的正文',
              activeFingerprint: 'stale-fp',
              base: {},
              entries: [{ body: '完全相同的正文', frames: {} }],
            },
          },
        }),
        { is_user: false, name: '艾莉丝', send_date: '2026-12-25 10:01', mes: '完全相同的正文' },
      ];
      const identicalNeighbor = h.chat[2];
      const identicalNeighborSnap = JSON.parse(JSON.stringify(identicalNeighbor));
      h.save.mockImplementationOnce(async () => {
        h.chat.splice(1, 1);
        throw new Error('保存期间删楼移位并失败');
      });
      const { commit: r5 } = await establishCurrentTableArchive_ACU();
      expect(r5?.status).toBe('commit_failed_rolled_back');
      expect(h.chat[1]).toBe(identicalNeighbor);
      expect(h.chat[1]).toEqual(identicalNeighborSnap);
    });

    it('B3-2：原聊天未移位时，原引用与宿主克隆（替换数组及元素）两种情况保存失败均完整回滚', async () => {
      const buildChatWithIdentity = () => [
        aiMsg({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] }, {}, { name: '艾莉丝', send_date: '2026-12-25 10:00', mes: '第 1 楼' }),
        aiMsg({
          version: 2,
          logEntries: {
            seq: 1,
            entryId: 's1',
            createdAt: 2,
            source: 'manual_fill',
            targetMessageIndex: 1,
            aiFloor: 2,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }],
          },
        }, {}, { name: '艾莉丝', send_date: '2026-12-25 10:01', mes: '第 2 楼', TavernDB_ACU_Identity: 'keep-on-rollback' }),
      ];

      // (a) 原引用回滚
      h.chat = buildChatWithIdentity();
      const beforeRefRollback = JSON.parse(JSON.stringify(h.chat));
      h.save.mockRejectedValueOnce(new Error('原引用保存失败'));
      const { commit: rRef } = await establishCurrentTableArchive_ACU();
      expect(rRef?.status).toBe('commit_failed_rolled_back');
      expect(rRef?.scopeChanged).toBeUndefined();
      expect(h.chat).toEqual(beforeRefRollback);

      // (b) 宿主克隆替换数组和消息对象后的回滚
      resetHarness();
      h.chat = buildChatWithIdentity();
      const beforeCloneRollback = JSON.parse(JSON.stringify(h.chat));
      h.save.mockImplementationOnce(async () => {
        h.chat = JSON.parse(JSON.stringify(h.chat));
        throw new Error('克隆替换后保存失败');
      });
      const { commit: rClone } = await establishCurrentTableArchive_ACU();
      expect(rClone?.status).toBe('commit_failed_rolled_back');
      expect(rClone?.scopeChanged).toBeUndefined();
      expect(h.chat).toEqual(beforeCloneRollback);
    });

    const buildFourFloorChat = () => [
      aiMsg({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] }, {}, { name: '艾莉丝', send_date: '2026-12-25 10:00', mes: '开场白' }),
      { is_user: true, name: '玩家', send_date: '2026-12-25 10:01', mes: '中间用户楼' },
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 's1',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 2,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '木盾'] }],
        },
      }, {}, { name: '艾莉丝', send_date: '2026-12-25 10:02', mes: '被写末楼回复A', swipes: ['被写末楼回复A', '被写末楼回复B'], swipe_id: 0 }),
      { is_user: true, name: '玩家', send_date: '2026-12-25 10:03', mes: '末尾无关用户楼' },
    ];

    it('二次终审-3-1（无真实 chatId，保存期间删中间用户楼/末尾无关楼/被写末楼后保存失败）：留存楼层全部还原，仍有唯一完整存档点，不报已切换', async () => {
      const cases: Array<{ label: string; mutate: () => void; survivingIndices: number[] }> = [
        { label: '删中间用户楼', mutate: () => { h.chat.splice(1, 1); }, survivingIndices: [0, 2, 3] },
        { label: '删末尾无关楼', mutate: () => { h.chat.splice(3, 1); }, survivingIndices: [0, 1, 2] },
        { label: '删被写入的末楼', mutate: () => { h.chat.splice(2, 1); }, survivingIndices: [0, 1, 3] },
      ];
      for (const c of cases) {
        resetHarness();
        h.storageMode = 'sqlite';
        h.scope.chatKey = '';
        h.scope.hostChatId = '';
        h.chat = buildFourFloorChat();
        const beforeSnap = JSON.parse(JSON.stringify(h.chat));
        const p = await prepareCurrentTableArchive_ACU();
        expect(p.status).toBe('ready');
        h.save.mockImplementationOnce(async () => {
          c.mutate();
          throw new Error(`保存失败（${c.label}）`);
        });
        const res = await commitPreparedCurrentTableArchive_ACU(p.planId!);
        expect(res.status, c.label).toBe('commit_failed_rolled_back');
        expect(res.scopeChanged, c.label).toBeUndefined();
        expect(h.chat, c.label).toEqual(c.survivingIndices.map(i => beforeSnap[i]));
        expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, ''), c.label).toBeNull();
      }
    });

    it('二次终审-3-2（无真实 chatId，保存期间删中间用户楼/末尾无关楼/被写末楼后保存成功）：不误判，SQLite 正常重载一次', async () => {
      const cases: Array<{ label: string; mutate: () => void }> = [
        { label: '删中间用户楼', mutate: () => { h.chat.splice(1, 1); } },
        { label: '删末尾无关楼', mutate: () => { h.chat.splice(3, 1); } },
        { label: '删被写入的末楼', mutate: () => { h.chat.splice(2, 1); } },
      ];
      for (const c of cases) {
        resetHarness();
        h.storageMode = 'sqlite';
        h.scope.chatKey = '';
        h.scope.hostChatId = '';
        h.chat = buildFourFloorChat();
        const p = await prepareCurrentTableArchive_ACU();
        expect(p.status).toBe('ready');
        h.save.mockImplementationOnce(async () => {
          c.mutate();
        });
        const res = await commitPreparedCurrentTableArchive_ACU(p.planId!);
        expect(res.status, c.label).toBe('committed');
        expect(res.scopeChanged, c.label).toBeUndefined();
        expect(h.reload, c.label).toHaveBeenCalledTimes(1);
      }
    });

    it('二次终审-3-3（无真实 chatId，宿主克隆并改动被写楼层 name/send_date/正文/切换候选）：保存成功不误判，保存失败时克隆内容也还原', async () => {
      // (a) 保存成功：重载时克隆整组消息，且改了被写楼层的 name、send_date、正文与 swipe_id
      h.storageMode = 'sqlite';
      h.scope.chatKey = '';
      h.scope.hostChatId = '';
      h.chat = buildFourFloorChat();
      const pOk = await prepareCurrentTableArchive_ACU();
      expect(pOk.status).toBe('ready');
      h.reload.mockImplementationOnce(async () => {
        const cloned = JSON.parse(JSON.stringify(h.chat));
        cloned[2].name = '艾莉丝（改名）';
        cloned[2].send_date = '2026-12-25 12:00';
        cloned[2].mes = '被写末楼回复B';
        cloned[2].swipe_id = 1;
        h.chat = cloned;
      });
      const rOk = await commitPreparedCurrentTableArchive_ACU(pOk.planId!);
      expect(rOk.status).toBe('committed');
      expect(rOk.scopeChanged).toBeUndefined();
      expect(h.reload).toHaveBeenCalledTimes(1);

      // (b) 保存失败：保存前宿主克隆替换数组，并改了被写楼层的 name、send_date、正文、切换候选，甚至删了中间用户楼导致移位
      resetHarness();
      h.storageMode = 'sqlite';
      h.scope.chatKey = '';
      h.scope.hostChatId = '';
      h.chat = buildFourFloorChat();
      const origFloor0Data = JSON.parse(JSON.stringify(h.chat[0].TavernDB_ACU_IsolatedData));
      const origFloor2Data = JSON.parse(JSON.stringify(h.chat[2].TavernDB_ACU_IsolatedData));
      const pFail = await prepareCurrentTableArchive_ACU();
      expect(pFail.status).toBe('ready');
      h.save.mockImplementationOnce(async () => {
        const cloned = JSON.parse(JSON.stringify(h.chat));
        cloned[2].name = '艾莉丝（改名）';
        cloned[2].send_date = '2026-12-25 12:00';
        cloned[2].mes = '被写末楼回复B';
        cloned[2].swipe_id = 1;
        cloned.splice(1, 1); // 移位后原 index 2 移到 index 1
        h.chat = cloned;
        throw new Error('克隆改字段并移位后保存失败');
      });
      const rFail = await commitPreparedCurrentTableArchive_ACU(pFail.planId!);
      expect(rFail.status).toBe('commit_failed_rolled_back');
      expect(rFail.scopeChanged).toBeUndefined();
      // 克隆对象上的表格数据应被完整还原，且保留宿主改动后的新正文/name/send_date
      expect(h.chat[0].TavernDB_ACU_IsolatedData).toEqual(origFloor0Data);
      expect(h.chat[1].TavernDB_ACU_IsolatedData).toEqual(origFloor2Data);
      expect(h.chat[1].name).toBe('艾莉丝（改名）');
      expect(h.chat[1].mes).toBe('被写末楼回复B');
      expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '')).toBeNull();
    });

    it('二次终审-3-4（有真实 chatId，保存期间删楼后保存失败）：留存楼层全部完整还原，仍有唯一完整存档点', async () => {
      h.chat = buildFourFloorChat();
      const beforeSnap = JSON.parse(JSON.stringify(h.chat));
      const p = await prepareCurrentTableArchive_ACU();
      expect(p.status).toBe('ready');
      h.save.mockImplementationOnce(async () => {
        // 删中间用户楼，使原下标 2 移到下标 1
        h.chat.splice(1, 1);
        throw new Error('有真实 chatId 删楼后保存失败');
      });
      const res = await commitPreparedCurrentTableArchive_ACU(p.planId!);
      expect(res.status).toBe('commit_failed_rolled_back');
      expect(res.scopeChanged).toBeUndefined();
      expect(h.chat).toEqual([beforeSnap[0], beforeSnap[2], beforeSnap[3]]);
      expect(assertSingleActiveFullCheckpointV2_ACU(h.chat, '')).toBeNull();
    });
  });

  describe('K4（步骤 3B-4）：同名隐藏表建立当前表格存档不漏迁且写后核对可发现漏迁', () => {
    it('4C 历史（旧表 sheet_old 隐藏后引入同名活跃表 sheet_current）建档时迁入隐藏表，两张表各自保留', async () => {
      const oldRole = makeSheet('角色表', [['1', '旧勇者'], ['2', '隐藏旧行']], { uid: 'sheet_old' });
      const currentRole = makeSheet('角色表', [['1', '新主角']], { uid: 'sheet_current' });
      h.chat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: { mate: { type: 'acu', version: 1 }, sheet_old: oldRole },
          },
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 2,
              reason: 'schema_change',
              sheetKey: 'sheet_old',
              hideSourcePresetName: '旧预设A',
              data: oldRole,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          }],
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 3,
              reason: 'schema_change',
              sheetKey: 'sheet_current',
              data: currentRole,
              timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 2, afterSeq: 0 },
            },
          }],
          logEntries: [],
        }),
      ];

      const assessment = await prepareCurrentTableArchive_ACU();
      expect(assessment.status).toBe('ready');
      expect(assessment.migratedHiddenSheetKeys).toEqual(['sheet_old']);

      const commit = await commitPreparedCurrentTableArchive_ACU(assessment.planId!);
      expect(commit).toEqual(expect.objectContaining({ status: 'committed' }));
      expect(commit.migratedHiddenSheetKeys).toEqual(['sheet_old']);

      // 建档后：新存档目标层同时保留活跃表 sheet_current 和迁移来的隐藏表 sheet_old
      const postLifecycle = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '');
      expect(postLifecycle.activeSheetKeys).toEqual(['sheet_current']);
      expect(postLifecycle.hiddenSheetKeys).toEqual(['sheet_old']);
      expect(postLifecycle.statusBySheetKey.sheet_old?.restoreSourceData?.content).toEqual(oldRole.content);
      expect(postLifecycle.statusBySheetKey.sheet_old?.hideSourcePresetName).toBe('旧预设A');

      // 严格回放仍完整保留活跃表 sheet_current（不被同帧迁移的 sheet_hide(sheet_old) 误删）
      clearLiveReplayCache_ACU();
      const postReplay = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(Object.keys(postReplay!.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_current']);
      expect(postReplay!.data.sheet_current.content).toEqual(currentRole.content);

      // 写后核对口径验证：如果目标层漏迁了 sheet_old 的 sheet_hide，新存档后 lifecycle 能直接发现缺失
      const leakedChat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 10,
            reason: 'integrity_repair',
            data: { mate: { type: 'acu', version: 1 }, sheet_current: currentRole },
          },
          logEntries: [],
        }),
      ];
      const leakedLifecycle = deriveSheetLifecycleFromFramesV2_ACU(leakedChat, '');
      expect(leakedLifecycle.hiddenSheetKeys).toEqual([]);
      expect(leakedLifecycle.hiddenSheetKeys).not.toEqual(assessment.migratedHiddenSheetKeys);
    });

    it('删末楼/重生成上一楼快照（buildCurrentTableArchivePreTailBaseFrame_ACU）：两张同名表均保留且严格回放完整', async () => {
      const oldRole = makeSheet('角色表', [['1', '旧勇者'], ['2', '隐藏旧行']], { uid: 'sheet_old' });
      const currentRole = makeSheet('角色表', [['1', '新主角']], { uid: 'sheet_current' });
      const currentRoleFloor3 = makeSheet('角色表', [['1', '新主角'], ['2', '末楼新增']], { uid: 'sheet_current' });
      h.chat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: { mate: { type: 'acu', version: 1 }, sheet_old: oldRole },
          },
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 2,
              reason: 'schema_change',
              sheetKey: 'sheet_old',
              hideSourcePresetName: '旧预设A',
              data: oldRole,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          }],
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 3,
              reason: 'schema_change',
              sheetKey: 'sheet_current',
              data: currentRole,
              timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 2, afterSeq: 0 },
            },
          }],
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          logEntries: [{
            seq: 1,
            entryId: 'floor-3-append',
            createdAt: 4,
            source: 'manual_fill',
            targetMessageIndex: 3,
            aiFloor: 4,
            filledSheetKeys: ['sheet_current'],
            changedSheetKeys: ['sheet_current'],
            groupKeys: [],
            operations: [{ kind: 'sheet_replace', sheetKey: 'sheet_current', sheet: currentRoleFloor3, reason: 'manual_crud' }],
          }],
        }),
      ];

      const preTail = await buildCurrentTableArchivePreTailBaseFrame_ACU(h.chat, '', 2, { activateAtMessageIndex: 2 });
      expect(preTail.ok).toBe(true);
      if (!preTail.ok) return;
      expect(Object.keys(preTail.fullCheckpoint.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_current']);
      expect(preTail.fullCheckpoint.data.sheet_current.content).toEqual(currentRole.content);
      expect(preTail.hiddenCheckpoints.map(cp => cp.sheetKey)).toEqual(['sheet_old']);
      expect(preTail.hiddenCheckpoints[0].data.content).toEqual(oldRole.content);

      // 将上一楼快照装回独立帧做严格回放与 lifecycle 验证：活跃表不被同帧 hide 误删，隐藏表完整
      const singleFrameChat = [
        aiMsg({
          version: 2,
          checkpoint: preTail.fullCheckpoint,
          sheetTimelineEvents: preTail.hiddenCheckpoints.map((cp, ordinal) => ({ ordinal, checkpoint: cp })),
          logEntries: [],
        }),
      ];
      clearLiveReplayCache_ACU();
      const replayed = await loadTableStateFromFramesV2Detailed_ACU(singleFrameChat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(Object.keys(replayed!.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_current']);
      expect(replayed!.data.sheet_current.content).toEqual(currentRole.content);
      const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(singleFrameChat, '');
      expect(lifecycle.activeSheetKeys).toEqual(['sheet_current']);
      expect(lifecycle.hiddenSheetKeys).toEqual(['sheet_old']);
      expect(lifecycle.statusBySheetKey.sheet_old?.restoreSourceData?.content).toEqual(oldRole.content);
    });

    it('K5：表键字典序与隐藏先后相反时，建立新存档与上一楼快照均保持隐藏先后顺序，再恢复命中较晚隐藏表', async () => {
      const earlyZ = makeSheet('角色表', [['1', '早期勇者Z']], { uid: 'sheet_z_early' });
      const lateA = makeSheet('角色表', [['1', '较晚勇者A']], { uid: 'sheet_a_late' });
      const bag = makeSheet('背包', [['1', '铁剑']], { uid: 'sheet_bag', orderNo: 1 });
      h.chat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: { mate: { type: 'acu', version: 1 }, sheet_z_early: earlyZ, sheet_bag: bag },
          },
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          sheetTimelineEvents: [
            {
              ordinal: 0,
              checkpoint: {
                kind: 'sheet_full',
                createdAt: 2,
                reason: 'schema_change',
                sheetKey: 'sheet_z_early',
                data: earlyZ,
                timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
              },
            },
            {
              ordinal: 1,
              checkpoint: {
                kind: 'sheet_full',
                createdAt: 3,
                reason: 'schema_change',
                sheetKey: 'sheet_a_late',
                data: lateA,
                timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 1, afterSeq: 0 },
              },
            },
            {
              ordinal: 2,
              checkpoint: {
                kind: 'sheet_full',
                createdAt: 4,
                reason: 'schema_change',
                sheetKey: 'sheet_a_late',
                data: lateA,
                timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
              },
            },
          ],
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          logEntries: [],
        }),
      ];

      // 1. 上一楼快照保序：sheet_z_early 必须排在 sheet_a_late 之前
      const preTail = await buildCurrentTableArchivePreTailBaseFrame_ACU(h.chat, '', 1, { activateAtMessageIndex: 1 });
      expect(preTail.ok).toBe(true);
      if (!preTail.ok) return;
      expect(preTail.hiddenCheckpoints.map(cp => cp.sheetKey)).toEqual(['sheet_z_early', 'sheet_a_late']);

      // 2. 建立当前表格存档保序
      const { assessment, commit } = await establishCurrentTableArchive_ACU();
      expect(assessment.status).toBe('ready');
      expect(commit?.status).toBe('committed');
      const archivedFrame = h.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame;
      expect(archivedFrame.sheetTimelineEvents.map((e: any) => e.checkpoint.sheetKey)).toEqual([
        'sheet_z_early',
        'sheet_a_late',
      ]);

      // 3. 建档后恢复：应恢复较晚隐藏的 sheet_a_late，sheet_z_early 仍隐藏且数据不变
      const tplRole = makeSheet('角色表', [], { uid: 'sheet_tpl_role', orderNo: 0 });
      const tplBag = makeSheet('背包', [], { uid: 'sheet_tpl_bag', orderNo: 1 });
      const switchRes = await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        guideData: { mate: { type: 'acu', version: 1 }, sheet_tpl_role: tplRole, sheet_bag: bag } as any,
        templateSource: { mate: { type: 'acu', version: 1 }, sheet_tpl_role: tplRole, sheet_tpl_bag: tplBag } as any,
        sheetChanges: [{ kind: 'reveal', sheetKey: 'sheet_tpl_role', sheetData: tplRole }],
      });
      expect(switchRes.saved).toBe(true);
      clearLiveReplayCache_ACU();
      const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(afterReplay?.data.sheet_a_late?.content).toEqual(lateA.content);
      expect(afterReplay?.data.sheet_z_early).toBeUndefined();
      const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '');
      expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_z_early']);
      expect(afterLifecycle.statusBySheetKey.sheet_z_early?.restoreSourceData?.content).toEqual(earlyZ.content);
    });

    it('K5：含旧过渡根合并两次推导隐藏表时（过渡根前 2 张 + 过渡根后 1 张），建档与上一楼快照不颠倒先后', async () => {
      const pre1 = makeSheet('角色表', [['1', '过渡前1']], { uid: 'sheet_z1_pre' });
      const pre2 = makeSheet('角色表', [['1', '过渡前2']], { uid: 'sheet_z2_pre' });
      const post1 = makeSheet('角色表', [['1', '过渡后_最新']], { uid: 'sheet_a_post' });
      const bag = makeSheet('背包', [['1', '铁剑']], { uid: 'sheet_bag', orderNo: 1 });
      h.chat = [
        aiMsg({
          version: 2,
          checkpoint: {
            kind: 'full',
            createdAt: 1,
            reason: 'init',
            data: { mate: { type: 'acu', version: 1 }, sheet_z1_pre: pre1, sheet_bag: bag },
          },
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          sheetTimelineEvents: [
            {
              ordinal: 0,
              checkpoint: {
                kind: 'sheet_full',
                createdAt: 2,
                reason: 'schema_change',
                sheetKey: 'sheet_z1_pre',
                data: pre1,
                timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
              },
            },
            {
              ordinal: 1,
              checkpoint: {
                kind: 'sheet_full',
                createdAt: 3,
                reason: 'schema_change',
                sheetKey: 'sheet_z2_pre',
                data: pre2,
                timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 1, afterSeq: 0 },
              },
            },
            {
              ordinal: 2,
              checkpoint: {
                kind: 'sheet_full',
                createdAt: 4,
                reason: 'schema_change',
                sheetKey: 'sheet_z2_pre',
                data: pre2,
                timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
              },
            },
          ],
          logEntries: [],
        }),
        aiMsg(
          {
            version: 2,
            logEntries: [],
          },
          {
            compatTransitionCheckpoint: {
              version: 1,
              createdAt: 10,
              cutoff: { messageIndex: 2, seq: 0, operationIndex: 0 },
              data: { mate: { type: 'acu', version: 1 }, sheet_a_post: post1, sheet_bag: bag },
            },
          },
        ),
        aiMsg({
          version: 2,
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 20,
              reason: 'schema_change',
              sheetKey: 'sheet_a_post',
              data: post1,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 3, afterSeq: 0 },
            },
          }],
          logEntries: [],
        }),
        aiMsg({
          version: 2,
          logEntries: [],
        }),
      ];

      // 1. 上一楼快照合并两次推导：顺序必须是 [sheet_z1_pre, sheet_z2_pre, sheet_a_post]
      const preTail = await buildCurrentTableArchivePreTailBaseFrame_ACU(h.chat, '', 3, { activateAtMessageIndex: 3 });
      expect(preTail.ok).toBe(true);
      if (!preTail.ok) return;
      expect(preTail.hiddenCheckpoints.map(cp => cp.sheetKey)).toEqual([
        'sheet_z1_pre',
        'sheet_z2_pre',
        'sheet_a_post',
      ]);

      // 2. 建立新存档合并两次推导：顺序也必须是 [sheet_z1_pre, sheet_z2_pre, sheet_a_post]
      const { assessment, commit } = await establishCurrentTableArchive_ACU();
      expect(assessment.status).toBe('ready');
      expect(commit?.status).toBe('committed');
      const archivedFrame = h.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame;
      expect(archivedFrame.sheetTimelineEvents.map((e: any) => e.checkpoint.sheetKey)).toEqual([
        'sheet_z1_pre',
        'sheet_z2_pre',
        'sheet_a_post',
      ]);

      // 3. 建档后恢复：应恢复过渡根后最晚隐藏的 sheet_a_post
      const tplRole = makeSheet('角色表', [], { uid: 'sheet_tpl_role', orderNo: 0 });
      const tplBag = makeSheet('背包', [], { uid: 'sheet_tpl_bag', orderNo: 1 });
      const switchRes = await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        guideData: { mate: { type: 'acu', version: 1 }, sheet_tpl_role: tplRole, sheet_bag: bag } as any,
        templateSource: { mate: { type: 'acu', version: 1 }, sheet_tpl_role: tplRole, sheet_tpl_bag: tplBag } as any,
        sheetChanges: [{ kind: 'reveal', sheetKey: 'sheet_tpl_role', sheetData: tplRole }],
      });
      expect(switchRes.saved).toBe(true);
      clearLiveReplayCache_ACU();
      const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(afterReplay?.data.sheet_a_post?.content).toEqual(post1.content);
      const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(h.chat, '');
      expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_z1_pre', 'sheet_z2_pre']);
    });
  });
});
