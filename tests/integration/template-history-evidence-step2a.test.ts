import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  saveChat: vi.fn().mockResolvedValue(undefined),
  saveChatStrict: vi.fn().mockResolvedValue(undefined),
  settings: { dataIsolationEnabled: false, dataIsolationCode: '', storageMode: 'native' as const },
  chatIdentity: 'step2a-real-engine-chat',
  scopeContainer: null as any,
  guideContainer: null as any,
  logWarn: vi.fn(),
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: vi.fn(() => mocks.chat),
  saveChatToHost_ACU: mocks.saveChat,
  saveChatToHostCoalesced_ACU: mocks.saveChat,
  openChatSaveCoalescing_ACU: vi.fn(),
  closeChatSaveCoalescing_ACU: vi.fn(),
  forceFlushChatSave_ACU: vi.fn(async () => {}),
  saveChatToHostStrict_ACU: mocks.saveChatStrict,
}));

vi.mock('../../src/data/storage/chat-history', async importOriginal => ({
  ...(await importOriginal<any>()),
  getActiveChatStorageIdentity_ACU: vi.fn(() => mocks.chatIdentity),
  getChatScopedConfigContainer_ACU: vi.fn(() => (mocks.scopeContainer ? JSON.parse(JSON.stringify(mocks.scopeContainer)) : null)),
  peekChatScopedConfigContainer_ACU: vi.fn(() => (mocks.scopeContainer ? JSON.parse(JSON.stringify(mocks.scopeContainer)) : null)),
  setChatScopedConfigContainer_ACU: vi.fn((_chat: any[], value: any) => {
    mocks.scopeContainer = value ? JSON.parse(JSON.stringify(value)) : null;
  }),
  getChatSheetGuideContainer_ACU: vi.fn(() => (mocks.guideContainer ? JSON.parse(JSON.stringify(mocks.guideContainer)) : null)),
  peekChatSheetGuideContainer_ACU: vi.fn(() => (mocks.guideContainer ? JSON.parse(JSON.stringify(mocks.guideContainer)) : null)),
  setChatSheetGuideContainer_ACU: vi.fn((_chat: any[], value: any) => {
    mocks.guideContainer = value ? JSON.parse(JSON.stringify(value)) : null;
  }),
}));

vi.mock('../../src/shared/utils', async importOriginal => ({
  ...(await importOriginal<any>()),
  logDebug_ACU: vi.fn(),
  logWarn_ACU: mocks.logWarn,
  logError_ACU: vi.fn(),
}));

vi.mock('../../src/service/runtime/state-manager', async importOriginal => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    getCurrentIsolationKey_ACU: vi.fn(() => ''),
    settings_ACU: mocks.settings,
  };
});

// 刻意不 mock storage-frame-v2-replay、collectScheduleSummaryFromFramesV2_ACU、
// loadTableStateFromFramesV2Detailed_ACU、storage-frame-v2-persist 与 table-v2-recovery-service！
import {
  clearLiveReplayCache_ACU,
  collectScheduleSummaryFromFramesV2_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import {
  commitCurrentFloorTemplateChanges_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { prepareV2Recovery_ACU } from '../../src/service/table/table-v2-recovery-service';
import { independentTableStates_ACU } from '../../src/service/runtime/state-manager';

function makeSheet(uid: string, name: string, rows: any[][] = [], extra: Record<string, any> = {}): any {
  return {
    uid,
    name,
    sourceData: extra.sourceData || {},
    content: [['row_id', 'value'], ...rows],
    updateConfig: {},
    exportConfig: {},
    orderNo: extra.orderNo ?? 1,
    ...extra,
  };
}

function makeGuide(sheets: Record<string, any>): Record<string, any> {
  return { mate: { type: 'chatSheets', version: 1 }, ...sheets };
}

function makeFullMsg(data: Record<string, any>, frameOverrides: Record<string, any> = {}, tagExtra: Record<string, any> = {}): any {
  return {
    is_user: false,
    TavernDB_ACU_IsolatedData: {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data },
          logEntries: [],
          ...frameOverrides,
        },
        ...tagExtra,
      },
    },
  };
}

function makeFrameMsg(storageFrame: any, tagExtra: Record<string, any> = {}): any {
  return {
    is_user: false,
    TavernDB_ACU_IsolatedData: {
      '': {
        _acu_storage_version: 2,
        storageFrame,
        ...tagExtra,
      },
    },
  };
}

function makeEntry(overrides: Record<string, any> = {}): any {
  return {
    seq: 1,
    entryId: 'e1',
    createdAt: 1,
    source: 'system',
    targetMessageIndex: 0,
    aiFloor: 1,
    filledSheetKeys: [],
    changedSheetKeys: [],
    groupKeys: [],
    operations: [],
    ...overrides,
  };
}

function latestTimelineCheckpoint(frame: any, sheetKey: string): any {
  const events = (frame?.sheetTimelineEvents || []).filter((event: any) => event?.checkpoint?.sheetKey === sheetKey);
  return events[events.length - 1]?.checkpoint;
}

describe('步骤 2A 复核 7+1 项（真实引擎集成验证）', () => {
  const sheetA = makeSheet('a', '主角表', [['1', '主角']], { orderNo: 0 });
  const sheetB = makeSheet('b', '背包表', [['1', '铁剑']], { orderNo: 1 });

  beforeEach(() => {
    mocks.chat.length = 0;
    mocks.saveChat.mockReset().mockResolvedValue(undefined);
    mocks.saveChatStrict.mockReset().mockResolvedValue(undefined);
    mocks.logWarn.mockReset();
    mocks.scopeContainer = { version: 1, template: { '': { mode: 'chat_override' } } };
    mocks.guideContainer = { version: 1, tags: { '': { data: {} } } };
    for (const key of Object.keys(independentTableStates_ACU)) delete independentTableStates_ACU[key];
    clearLiveReplayCache_ACU();
  });

  // ── 问题 1：旧键（sourceData.tableAliases 中 sheet_*）与物理表名指向目标表的坏记录 ──
  it('问题 1a：目标表 sourceData.tableAliases 声明 sheet_* 旧键时，根前指向该旧键的坏记录必须拦截', async () => {
    const preRoot = makeFrameMsg({
      version: 2,
      logEntries: [makeEntry({ operations: [{ kind: 'row_delete', sheetKey: 'sheet_legacy_quest' }] })],
    });
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, preRoot, root);

    const targetSheet = makeSheet('sheet_ren_wu', '任务表', [], {
      sourceData: { tableAliases: ['sheet_legacy_quest'] },
    });
    const result = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_ren_wu', sheetData: targetSheet }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_ren_wu: targetSheet }),
    });

    expect(result.saved).toBe(false);
    expect(result.historyBlock).toMatchObject({
      code: 'history_indeterminate',
      sheetKey: 'sheet_ren_wu',
      sheetName: '任务表',
      messageIndex: 0,
    });
    expect(mocks.saveChatStrict).not.toHaveBeenCalled();
  });

  it('问题 1b：根前未知旧键 sql_sheet_batch 的 tableName 或 SQL 表名命中目标物理表名时必须拦截', async () => {
    const preRootByTableName = makeFrameMsg({
      version: 2,
      logEntries: [makeEntry({
        operations: [{ kind: 'sql_sheet_batch', sheetKey: 'sheet_unknown_99', tableName: 'renwubiao', statements: [123] }],
      })],
    });
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, preRootByTableName, root);

    const targetSheet = makeSheet('sheet_ren_wu_biao', '任务表');
    const res1 = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_ren_wu_biao', sheetData: targetSheet }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_ren_wu_biao: targetSheet }),
    });
    expect(res1.saved).toBe(false);
    expect(res1.historyBlock?.code).toBe('history_indeterminate');
    expect(res1.historyBlock?.messageIndex).toBe(0);

    // 仅在 SQL 语句里出现目标别名物理表名，且 statements 含非法项
    const preRootBySql = makeFrameMsg({
      version: 2,
      logEntries: [makeEntry({
        operations: [{ kind: 'sql_sheet_batch', sheetKey: 'sheet_unknown_98', statements: ['INSERT INTO jiurenwu (row_id) VALUES (1)', 456] }],
      })],
    });
    mocks.chat.splice(0, mocks.chat.length, preRootBySql, root);
    const targetWithAlias = makeSheet('sheet_ren_wu_biao', '任务表', [], {
      sourceData: { tableAliases: ['旧任务'] },
    });
    const res2 = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_ren_wu_biao', sheetData: targetWithAlias }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_ren_wu_biao: targetWithAlias }),
    });
    expect(res2.saved).toBe(false);
    expect(res2.historyBlock?.code).toBe('history_indeterminate');
    expect(res2.historyBlock?.messageIndex).toBe(0);
  });

  it('问题 1c：根前未知旧键 sheet_schema_migrate 的 before/target tableName 命中目标物理表名时必须拦截', async () => {
    const preRoot = makeFrameMsg({
      version: 2,
      logEntries: [makeEntry({
        operations: [{
          kind: 'sheet_schema_migrate',
          sheetKey: 'sheet_old_77',
          contractVersion: 999,
          beforeSchema: { tableName: 'renwubiao' },
          targetSchema: { tableName: 'renwubiao_v2' },
        }],
      })],
    });
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, preRoot, root);

    const targetSheet = makeSheet('sheet_ren_wu_biao', '任务表');
    const result = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_ren_wu_biao', sheetData: targetSheet }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_ren_wu_biao: targetSheet }),
    });

    expect(result.saved).toBe(false);
    expect(result.historyBlock?.code).toBe('history_indeterminate');
    expect(result.historyBlock?.messageIndex).toBe(0);
  });

  // ── 补充条目（Steering 1b）：根前 checkpoint kind 非 full 但 data 含目标表 ──
  it('补充 1b：根前 checkpoint kind 非 full 但 data 含目标表时拦截，不含目标表时不拦截', async () => {
    const preRootWithTarget = makeFrameMsg({
      version: 2,
      checkpoint: {
        kind: 'partial',
        data: { mate: { type: 'chatSheets', version: 1 }, sheet_target: makeSheet('t', '目标表', [['1', '旧数据']]) },
      },
      logEntries: [],
    });
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, preRootWithTarget, root);

    const blocked = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_target', sheetData: makeSheet('t', '目标表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_target: makeSheet('t', '目标表') }),
    });
    expect(blocked.saved).toBe(false);
    expect(blocked.historyBlock).toMatchObject({
      code: 'history_indeterminate',
      sheetKey: 'sheet_target',
      messageIndex: 0,
    });

    // data 不含目标表：只记诊断，不拦截换模板
    const preRootWithoutTarget = makeFrameMsg({
      version: 2,
      checkpoint: {
        kind: 'partial',
        data: { mate: { type: 'chatSheets', version: 1 }, sheet_unrelated: makeSheet('u', '无关表') },
      },
      logEntries: [],
    });
    const root2 = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, preRootWithoutTarget, root2);

    const allowed = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_target', sheetData: makeSheet('t', '目标表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_target: makeSheet('t', '目标表') }),
    });
    expect(allowed.saved).toBe(true);
    expect(latestTimelineCheckpoint(root2.TavernDB_ACU_IsolatedData[''].storageFrame, 'sheet_target')?.timeline?.kind).toBe('sheet_introduction');
  });

  // ── 问题 2：根前旧版单对象 logEntries ──
  it('问题 2：根前旧版单对象 logEntries 含指向目标表的坏 operation 时必须扫描并拦截', async () => {
    const preRootSingleton = makeFrameMsg({
      version: 2,
      logEntries: {
        seq: 1,
        operations: [{ kind: 'row_delete', sheetKey: 'sheet_target' }],
      },
    });
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, preRootSingleton, root);

    const result = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_target', sheetData: makeSheet('t', '目标表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_target: makeSheet('t', '目标表') }),
    });

    expect(result.saved).toBe(false);
    expect(result.historyBlock).toMatchObject({
      code: 'history_indeterminate',
      sheetKey: 'sheet_target',
      messageIndex: 0,
    });
  });

  // ── 问题 3：根前 sql_batch / table_edit_dsl 带非目标 sheetKey 或 null ──
  it('问题 3：根前 sql_batch 带非目标 sheetKey 或 null 时仍按 may_exist 走回放核查，不直接跳过', async () => {
    // 0 楼有损坏的全局 sql_batch（伪造非目标 sheetKey）且该楼 bounded replay 失败，
    // 按 may_exist 语义进入 resolveRevealSource_ACU 会捕获 bounded replay 失败（indeterminate），
    // 而不是直接跳过当作 absent 新空表引入。
    const preRootWithBadGlobal = makeFullMsg(
      { mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA },
      {
        logEntries: [makeEntry({
          operations: [{ kind: 'sql_batch', sheetKey: 'sheet_other', statements: ['INVALID SQL SYNTAX'] }],
        })],
      },
    );
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, preRootWithBadGlobal, root);

    const resNonTargetKey = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_target', sheetData: makeSheet('t', '目标表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_target: makeSheet('t', '目标表') }),
    });
    expect(resNonTargetKey.saved).toBe(false);
    expect(resNonTargetKey.historyBlock?.code).toBe('reveal_source_indeterminate');

    // 同理 sheetKey: null 也必须走 noteUnattributableGlobal
    const preRootWithNullKey = makeFullMsg(
      { mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA },
      {
        logEntries: [makeEntry({
          operations: [{ kind: 'table_edit_dsl', sheetKey: null, text: 'invalid' }],
        })],
      },
    );
    mocks.chat.splice(0, mocks.chat.length, preRootWithNullKey, root);
    // 0 楼在真实回放中：若 0 楼同时有 sheet_target 数据且未在根中出现，may_exist 应恢复而不是建空表
    preRootWithNullKey.TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_target = makeSheet('t', '目标表', [['1', '旧行']]);
    // 把 0 楼的 checkpoint 改为仅用全局 op 不含 sheet_target 键名（用别的 key 躲过 relatedKeys，仅在 replay 中可见或报错）：
    // 这里我们用无语法错误的 table_edit_dsl 但把 0 楼设为非法 op 让 replay 失败，证明确实走了 may_exist -> resolveRevealSource
    delete preRootWithNullKey.TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_target;
    preRootWithNullKey.TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations = [
      { kind: 'sql_batch', sheetKey: null, statements: ['BROKEN SQL'] },
    ];
    const resNullKey = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_target', sheetData: makeSheet('t', '目标表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_target: makeSheet('t', '目标表') }),
    });
    expect(resNullKey.saved).toBe(false);
    expect(resNullKey.historyBlock?.code).toBe('reveal_source_indeterminate');
  });

  // ── 问题 4：损坏的 scheduleSummary 和 event 读取侧净化且不污染新存档点 ──
  it('问题 4：真实回放与进度汇总对损坏的 scheduleSummary / event 自动净化，不抛 TypeError、不污染新存档点、不改旧历史', async () => {
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA, sheet_b: sheetB });
    root.TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.scheduleSummary = {
      lastFilledAiFloor: -1,
      sheet_a: { lastFilledAiFloor: 1, lastChangedAiFloor: -2, lastImportBaselineAiFloor: 1.5, extraBad: 'x' },
      sheet_b: null,
      sheet_c: 'not-object',
    };
    root.TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.event = {
      filledSheetKeys: 'not-an-array',
      changedSheetKeys: ['sheet_a', 123, null],
      groupKeys: { bad: true },
    };
    const beforeRawCheckpoint = JSON.parse(JSON.stringify(root.TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint));
    mocks.chat.splice(0, mocks.chat.length, root);

    // 1. 真实回放（含副作用 updateRuntimeState:true）不得抛 TypeError 也不得降级为 compat_tolerant_replay
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', { updateRuntimeState: true });
    expect(replayed?.baseKind).toBe('full_checkpoint');
    expect(independentTableStates_ACU.sheet_a?.lastUpdatedAiFloor).toBe(1);
    expect(independentTableStates_ACU.sheet_b).toBeUndefined();

    // 2. 真实 collectScheduleSummaryFromFramesV2_ACU 返回净化结果
    const summary = collectScheduleSummaryFromFramesV2_ACU(mocks.chat, '');
    expect(summary).toEqual({
      sheet_a: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
    });

    // 3. 换模板 hide / rebase 写入的新 checkpoint 不含损坏字段，且原历史 checkpoint 未被改写
    const result = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [
        { kind: 'rebase', sheetKey: 'sheet_a', sheetData: makeSheet('a', '主角表', [['1', '主角']]) },
        { kind: 'hide', sheetKey: 'sheet_b', sheetData: sheetB },
      ],
      guideData: makeGuide({ sheet_a: sheetA }),
    });
    expect(result.saved).toBe(true);
    expect(root.TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint).toEqual(beforeRawCheckpoint);
    const rebasedCp = latestTimelineCheckpoint(root.TavernDB_ACU_IsolatedData[''].storageFrame, 'sheet_a');
    expect(rebasedCp?.scheduleSummary).toEqual({ lastFilledAiFloor: 1, lastChangedAiFloor: 1 });
    const hiddenCp = latestTimelineCheckpoint(root.TavernDB_ACU_IsolatedData[''].storageFrame, 'sheet_b');
    expect(hiddenCp?.scheduleSummary).toBeUndefined();
  });

  // ── 问题 5：transitionRef 生效时，根后缺 seq 或截断楼层非整数 seq 必须拦截 ──
  it('问题 5：transitionRef 生效时，根后楼层缺 seq 与截断楼层非整数 seq 均按根后拦截', async () => {
    const transitionData = { mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA };
    const cutoffMsg = makeFullMsg(
      transitionData,
      { logEntries: [makeEntry({ seq: 1, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', 'v'] }] })] },
      {
        compatTransitionCheckpoint: {
          version: 1,
          kind: 'compat_replay_transition',
          createdAt: 15,
          tolerances: ['legacy_duplicate_row_ids'],
          cutoff: { messageIndex: 0, seq: 1, operationIndex: 0 },
          data: transitionData,
        },
      },
    );
    // 1 楼（messageIndex > cutoff.messageIndex）缺少 seq：operations 合法可回放，
    // patches 含未知 patch，确保走到 introductionHistoryEvidence_ACU 并按根后拦截。
    const postCutoffMissingSeq = makeFrameMsg({
      version: 2,
      logEntries: [{
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', 'v'] }],
        patches: [{ kind: 'future_unknown_patch', sheetKey: 'sheet_other' }],
      }],
    });
    const targetMsg = makeFrameMsg({ version: 2, logEntries: [] });
    mocks.chat.splice(0, mocks.chat.length, cutoffMsg, postCutoffMissingSeq, targetMsg);

    const resPost = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_new', sheetData: makeSheet('n', '新表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_new: makeSheet('n', '新表') }),
    });
    expect(resPost.saved).toBe(false);
    expect(resPost.historyBlock).toMatchObject({
      code: 'history_indeterminate',
      messageIndex: 1,
    });

    // 0 楼（messageIndex === cutoff.messageIndex）含字符串 seq='2'（非整数类型，不能靠 Number() 转换）
    const cutoffBadSeq = makeFullMsg(
      transitionData,
      { logEntries: [{ seq: '2', operations: [{ kind: 'row_delete', sheetKey: 'sheet_other', rowId: '1' }] }] },
      {
        compatTransitionCheckpoint: {
          version: 1,
          kind: 'compat_replay_transition',
          createdAt: 15,
          tolerances: ['legacy_duplicate_row_ids'],
          cutoff: { messageIndex: 0, seq: 1, operationIndex: 0 },
          data: transitionData,
        },
      },
    );
    const targetMsg2 = makeFrameMsg({ version: 2, logEntries: [] });
    mocks.chat.splice(0, mocks.chat.length, cutoffBadSeq, targetMsg2);

    const resCutoff = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_new', sheetData: makeSheet('n', '新表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_new: makeSheet('n', '新表') }),
    });
    expect(resCutoff.saved).toBe(false);
    expect(resCutoff.historyBlock).toMatchObject({
      code: 'history_indeterminate',
      messageIndex: 0,
    });
  });

  // ── 问题 6：根及之后截断 JSON 或非对象 TavernDB_ACU_IsolatedData ──
  it('问题 6：根后截断 JSON 或非对象 IsolatedData 在换模板拦截且诊断返回 unrecoverable；根前与空值不拦截', async () => {
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    const postRootTruncated = { is_user: false, TavernDB_ACU_IsolatedData: '{"": {"_acu_storage_version": 2' };
    const target = makeFrameMsg({ version: 2, logEntries: [] });
    mocks.chat.splice(0, mocks.chat.length, root, postRootTruncated, target);

    const switchRes = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_new', sheetData: makeSheet('n', '新表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_new: makeSheet('n', '新表') }),
    });
    expect(switchRes.saved).toBe(false);
    expect(switchRes.historyBlock).toMatchObject({
      code: 'history_indeterminate',
      messageIndex: 1,
    });

    const diag = await prepareV2Recovery_ACU({ chat: mocks.chat, isolationKey: '' });
    expect(diag.status).toBe('unrecoverable');
    expect(diag.sourceMessageIndex).toBe(1);

    // 根后非对象值（123）同样在换模板拦截且诊断返回 unrecoverable
    const postRootNonObject = { is_user: false, TavernDB_ACU_IsolatedData: 123 };
    mocks.chat.splice(0, mocks.chat.length, root, postRootNonObject, target);
    const switchNonObj = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_new', sheetData: makeSheet('n', '新表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_new: makeSheet('n', '新表') }),
    });
    expect(switchNonObj.saved).toBe(false);
    expect(switchNonObj.historyBlock).toMatchObject({
      code: 'history_indeterminate',
      messageIndex: 1,
    });
    const diagNonObj = await prepareV2Recovery_ACU({ chat: mocks.chat, isolationKey: '' });
    expect(diagNonObj.status).toBe('unrecoverable');
    expect(diagNonObj.sourceMessageIndex).toBe(1);

    // 根前截断 JSON + 根后空字符串/无字段：不拦截换模板，诊断 healthy
    const preRootTruncated = { is_user: false, TavernDB_ACU_IsolatedData: '{broken' };
    const rootClean = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    const emptyIsolated = { is_user: false, TavernDB_ACU_IsolatedData: '' };
    const targetClean = makeFrameMsg({ version: 2, logEntries: [] });
    mocks.chat.splice(0, mocks.chat.length, preRootTruncated, rootClean, emptyIsolated, targetClean);

    const diagClean = await prepareV2Recovery_ACU({ chat: mocks.chat, isolationKey: '' });
    expect(diagClean.status).toBe('healthy');

    const switchClean = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_new', sheetData: makeSheet('n', '新表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_new: makeSheet('n', '新表') }),
    });
    expect(switchClean.saved).toBe(true);
  });

  // ── 问题 7：恢复显示进度归属隔离、跳过空/非法/越界进度、不越过 transitionRef cutoff、重名去重修复 ──
  it('问题 7a：恢复旧表时跳过空/非整数/越界进度，仅取目标表真实进度，不误拿同别名别表进度', async () => {
    const targetValidOld = makeSheet('t1', '旧表A', [['1', '旧A数据']], { sourceData: { tableAliases: ['共别名'] } });
    const otherSameAlias = makeSheet('t2', '别表B', [['1', '别B数据']], { sourceData: { tableAliases: ['共别名'] } });

    // 0 楼：target 有真实进度 1
    const msg0 = makeFrameMsg({
      version: 2,
      logEntries: [],
      perSheetCheckpoints: {
        sheet_target: {
          kind: 'sheet_full', createdAt: 1, reason: 'schema_change', sheetKey: 'sheet_target',
          data: targetValidOld,
          scheduleSummary: { lastFilledAiFloor: 1 },
          timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
        },
      },
    });
    // 1 楼：同别名别表有进度 2；target 在此楼只有空对象 {} / 非整数 / 超过当前楼层的坏进度
    const msg1 = makeFrameMsg({
      version: 2,
      logEntries: [],
      perSheetCheckpoints: {
        sheet_other_alias: {
          kind: 'sheet_full', createdAt: 2, reason: 'schema_change', sheetKey: 'sheet_other_alias',
          data: otherSameAlias,
          scheduleSummary: { lastFilledAiFloor: 2 },
          timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
        },
        sheet_target: {
          kind: 'sheet_full', createdAt: 2, reason: 'schema_change', sheetKey: 'sheet_target',
          data: targetValidOld,
          scheduleSummary: { lastFilledAiFloor: 99, lastChangedAiFloor: 1.5 },
          timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
        },
      },
    });
    // 2 楼：回放根（共 3 个 AI 楼层），无 sheet_target
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, msg0, msg1, root);

    const res = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{
        kind: 'introduction',
        sheetKey: 'sheet_new_target',
        sheetData: makeSheet('t_new', '旧表A', [], { sourceData: { tableAliases: ['共别名'] } }),
      }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_new_target: makeSheet('t_new', '旧表A') }),
    });

    expect(res.saved).toBe(true);
    const revived = latestTimelineCheckpoint(root.TavernDB_ACU_IsolatedData[''].storageFrame, 'sheet_target');
    expect(revived?.timeline?.kind).toBe('sheet_reveal');
    expect(revived?.scheduleSummary).toEqual({ lastFilledAiFloor: 1 });
  });

  it('问题 7b：transitionRef 生效时，reveal 回退查找进度不得越过 transitionRef cutoff', async () => {
    const oldTarget = makeSheet('t1', '休眠表', [['1', '旧行']]);
    const preCutoff = makeFrameMsg({
      version: 2,
      logEntries: [],
      perSheetCheckpoints: {
        sheet_dormant: {
          kind: 'sheet_full', createdAt: 1, reason: 'schema_change', sheetKey: 'sheet_dormant',
          data: oldTarget,
          scheduleSummary: { lastFilledAiFloor: 1 },
          timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
        },
      },
    });
    const cutoffData = { mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA };
    const cutoffMsg = makeFullMsg(
      cutoffData,
      { logEntries: [] },
      {
        compatTransitionCheckpoint: {
          version: 1,
          kind: 'compat_replay_transition',
          createdAt: 15,
          tolerances: ['legacy_duplicate_row_ids'],
          cutoff: { messageIndex: 1, seq: 0, operationIndex: -1 },
          data: cutoffData,
        },
      },
    );
    // 2 楼（cutoff 之后）隐藏了 sheet_dormant 但未带 scheduleSummary
    const postCutoffHide = makeFrameMsg({
      version: 2,
      logEntries: [],
      perSheetCheckpoints: {
        sheet_dormant: {
          kind: 'sheet_full', createdAt: 20, reason: 'schema_change', sheetKey: 'sheet_dormant',
          data: oldTarget,
          timeline: { kind: 'sheet_hide', activateAtMessageIndex: 2, afterSeq: 0 },
        },
      },
    });
    mocks.chat.splice(0, mocks.chat.length, preCutoff, cutoffMsg, postCutoffHide);

    const res = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'reveal', sheetKey: 'sheet_dormant', sheetData: makeSheet('t1', '休眠表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_dormant: makeSheet('t1', '休眠表') }),
    });

    expect(res.saved).toBe(true);
    const revived = latestTimelineCheckpoint(postCutoffHide.TavernDB_ACU_IsolatedData[''].storageFrame, 'sheet_dormant');
    expect(revived?.timeline?.kind).toBe('sheet_reveal');
    // 不能越过 cutoff 拿到 0 楼的 lastFilledAiFloor: 1
    expect(revived?.scheduleSummary).toBeUndefined();
  });

  it('问题 7c：collectLogicalHistorySheetKeys 聚合多表后触发重名去重，多表共别名时不混入别表 key', async () => {
    const tableA = makeSheet('a1', '表甲', [['1', 'A']], { sourceData: { tableAliases: ['历史共名'] } });
    const tableB = makeSheet('b1', '表乙', [['1', 'B']], { sourceData: { tableAliases: ['历史共名'] } });
    // 0 楼根前同时存在 表甲（坏 operation）和 表乙（坏 operation），都带「历史共名」
    const preRoot = makeFrameMsg({
      version: 2,
      logEntries: [makeEntry({
        operations: [{ kind: 'row_delete', sheetKey: 'sheet_alpha' }],
      })],
      perSheetCheckpoints: {
        sheet_alpha: { kind: 'sheet_full', createdAt: 1, reason: 'manual', sheetKey: 'sheet_alpha', data: tableA },
        sheet_beta: { kind: 'sheet_full', createdAt: 1, reason: 'manual', sheetKey: 'sheet_beta', data: tableB },
      },
    });
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, preRoot, root);

    // 引入新表「表丙」，仅在别名中带「历史共名」：历史上有「表甲」「表乙」两个不同当前名，
    // 按歧义去重规则不应认领 sheet_alpha 或 sheet_beta，因而不会被 sheet_alpha 的坏记录误拦。
    const res = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{
        kind: 'introduction',
        sheetKey: 'sheet_gamma',
        sheetData: makeSheet('g1', '表丙', [], { sourceData: { tableAliases: ['历史共名'] } }),
      }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_gamma: makeSheet('g1', '表丙') }),
    });

    expect(res.saved).toBe(true);
    expect(latestTimelineCheckpoint(root.TavernDB_ACU_IsolatedData[''].storageFrame, 'sheet_gamma')?.timeline?.kind).toBe('sheet_introduction');
  });

  // ── 不能退步：根前无关表的坏记录在收紧第 1、3 条后仍不得拦截换模板 ──
  it('不退步：根前存在无关表的坏 sql_sheet_batch 与坏 sheet_schema_migrate 时，换模板仍成功且原记录不变', async () => {
    const preRoot = makeFrameMsg({
      version: 2,
      logEntries: [makeEntry({
        operations: [
          { kind: 'sql_sheet_batch', sheetKey: 'sheet_unrelated_1', tableName: 'wuguanbiao', statements: ['INSERT INTO wuguanbiao (row_id) VALUES (1)', 999] },
          { kind: 'sheet_schema_migrate', sheetKey: 'sheet_unrelated_2', contractVersion: 999, beforeSchema: { tableName: 'wuguan2' }, targetSchema: { tableName: 'wuguan2_new' } },
        ],
      })],
    });
    const beforePreRoot = JSON.parse(JSON.stringify(preRoot));
    const root = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, preRoot, root);

    const result = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_ren_wu_biao', sheetData: makeSheet('rw', '任务表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_ren_wu_biao: makeSheet('rw', '任务表') }),
    });

    expect(result.saved).toBe(true);
    expect(preRoot).toEqual(beforePreRoot);
    expect(latestTimelineCheckpoint(root.TavernDB_ACU_IsolatedData[''].storageFrame, 'sheet_ren_wu_biao')?.timeline?.kind).toBe('sheet_introduction');
  });

  // ── 显式 reveal 报 reveal_source_indeterminate 时补上 messageIndex ──
  it('显式 reveal 报 reveal_source_indeterminate 时必须携带 messageIndex 与 aiFloor', async () => {
    // 0 楼在 bounded replay 中失败（非法 operation kind），1 楼是无 full 根但先由 0 楼失败导致 bounded replay 无法恢复
    const badFloor0 = makeFullMsg(
      { mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA },
      { logEntries: [makeEntry({ operations: [{ kind: 'broken_unknown_op_for_reveal', sheetKey: 'sheet_a' }] })] },
    );
    const rootFloor1 = makeFullMsg({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheetA });
    mocks.chat.splice(0, mocks.chat.length, badFloor0, rootFloor1);

    const res = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      storageMode: 'native',
      createdAt: 30,
      sheetChanges: [{ kind: 'reveal', sheetKey: 'sheet_missing_reveal', sheetData: makeSheet('m', '待唤醒表') }],
      guideData: makeGuide({ sheet_a: sheetA, sheet_missing_reveal: makeSheet('m', '待唤醒表') }),
    });

    expect(res.saved).toBe(false);
    expect(res.historyBlock).toMatchObject({
      code: 'reveal_source_indeterminate',
      sheetKey: 'sheet_missing_reveal',
      sheetName: '待唤醒表',
      messageIndex: 0,
      aiFloor: 1,
    });
  });
});
