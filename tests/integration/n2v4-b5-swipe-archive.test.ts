// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  computeSwipeFingerprint_ACU,
  planNativeSwipeStateReconcileForWrite_ACU,
  readSwipeArchive_ACU,
} from '../../src/service/table/native-swipe-archive';
import {
  captureNativeSwipeTableIntent_ACU,
  registerNativeSwipeTableCandidate_ACU,
  restoreNativeSwipeTableCandidate_ACU,
} from '../../src/service/table/native-swipe-table';
import {
  collectV2FullCheckpointIndices_ACU,
  persistTableMutationLogV2_ACU,
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  id: 'n2v4-b5-swipe-archive',
  template: '',
  save: vi.fn(),
}));

vi.mock('../../src/shared/host-api', async original => ({
  ...(await original<typeof import('../../src/shared/host-api')>()),
  SillyTavern_API_ACU: {
    get chat() { return host.chat; },
    get chatId() { return host.id; },
    getCurrentChatId: () => host.id,
    saveChat: (...args: any[]) => host.save(...args),
    chatMetadata: {},
  },
}));
vi.mock('../../src/data/gateways/chat-gateway', async original => ({
  ...(await original<typeof import('../../src/data/gateways/chat-gateway')>()),
  getChatArray_ACU: () => host.chat,
  getCurrentChatId_ACU: () => host.id,
  saveChatToHostStrict_ACU: host.save,
  saveChatToHostCoalesced_ACU: host.save,
  saveChatToHost_ACU: host.save,
}));
vi.mock('../../src/data/repositories/profile-repo', async original => ({
  ...(await original<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));
vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: async () => host.chat,
  getCombinedWorldbookContent_ACU: async () => '',
  updateReadableLorebookEntry_ACU: async () => {},
  refreshMergedDataAndNotify_ACU: async () => {
    if (collectV2FullCheckpointIndices_ACU(host.chat, '').length) await refresh();
  },
}));

const mate = { type: 'chatSheets', version: 1 };
const frame = (floor: number, chat = host.chat) => chat[floor - 1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(uid: string, name: string, orderNo: number, extra = false, groupId = orderNo + 1) {
  return {
    uid, name, orderNo,
    content: [['row_id', '名称', ...(extra ? ['备注'] : [])]],
    sourceData: {
      note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT${extra ? ',' : ''} -- 名称\n${extra ? " memo TEXT DEFAULT '待补' -- 备注\n" : ''});`,
    },
    updateConfig: { groupId, updateFrequency: 2, batchSize: 2, skipFloors: 0, contextDepth: 5 },
    exportConfig: {},
  };
}

async function replay(strict = false) {
  clearLiveReplayCache_ACU();
  const state = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false,
    backgroundFixation: 'skip',
    skipSnapshotCache: true,
    ...(strict ? { compatibilityMode: 'disabled' as const } : {}),
  });
  expect(state).not.toBeNull();
  return state!.data as Record<string, any>;
}

async function refresh() {
  runtime._set_currentJsonTableData_ACU(await replay());
}

describe.each(['native', 'sqlite'] as const)('N2V4 B-5 候选归档准入正反对抗 (%s)', mode => {
  const disk = `tests/integration/.n2v4-b5-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `n2v4-b5-${mode}`;
    host.template = '';
    host.save.mockReset().mockImplementation(async () => write());
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, dataIsolationCode: '', silentModeEnabled: true,
      vectorMemoryEnabled: false, tableMaxRetries: 1,
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
    clearLiveReplayCache_ACU();
  });

  afterEach(() => {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
    vi.restoreAllMocks();
  });

  async function cold(strict = false) {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = read();
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    return strict ? replay(true) : (runtime.currentJsonTableData_ACU as Record<string, any>);
  }

  async function setupTailArchive(opts: { withHidden?: 'single' | 'double'; withColProgressInFrame?: boolean } = {}) {
    advance(10);
    const a = makeSheet('sheet_a', 'A', 0, false, 1);
    const b = makeSheet('sheet_b', 'B', 1, true, 2);
    const c = makeSheet('sheet_c', 'C', 2, false, 3);
    a.content.push(['1', 'A原']);
    b.content.push(['1', 'B原', '待补']);
    c.content.push(['1', 'C原']);
    const data: Record<string, any> = opts.withHidden
      ? { mate, sheet_a: a, sheet_b: b }
      : { mate, sheet_a: a, sheet_b: b, sheet_c: c };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any,
      reason: opts.withHidden ? 'integrity_repair' : 'init',
      createdAt: 1,
      ...(opts.withHidden ? { archiveProvenance: { kind: 'current_table_archive' as const, sourceMessageIndex: 9, createdAt: 1 } } : {}),
      scheduleSummary: {
        sheet_a: { lastFilledAiFloor: 10 },
        sheet_b: {
          lastFilledAiFloor: 10,
          newColumns: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 0, targetAiFloor: 10, autoPending: true }],
        },
        ...(opts.withHidden ? {} : { sheet_c: { lastFilledAiFloor: 10 } }),
      },
    });
    if (!root.checkpoint) throw new Error(root.error);
    if (opts.withHidden) {
      host.chat[9].TavernDB_ACU_IsolatedData = {
        '': {
          storageFrame: {
            version: 2,
            headRevision: 'archive-init-rev',
            checkpoint: root.checkpoint,
            logEntries: [],
          },
        },
      };
    } else {
      writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 9, isolationKey: '', checkpoint: root.checkpoint });
    }
    const f = frame(10);
    if (opts.withHidden) {
      const hide1 = {
        kind: 'sheet_full', reason: 'integrity_repair', createdAt: 2, sheetKey: 'sheet_c',
        data: c, event: { filledSheetKeys: [], changedSheetKeys: ['sheet_c'], groupKeys: [] },
        timeline: { kind: 'sheet_hide', activateAtMessageIndex: 9, afterSeq: 0 },
      };
      if (opts.withHidden === 'single') {
        f.sheetTimelineEvents = [{ ordinal: 0, checkpoint: hide1 }];
      } else {
        const hide2 = {
          kind: 'sheet_full', reason: 'integrity_repair', createdAt: 4, sheetKey: 'sheet_d',
          data: makeSheet('sheet_d', 'D', 3, false, 4), event: { filledSheetKeys: [], changedSheetKeys: ['sheet_d'], groupKeys: [] },
          timeline: { kind: 'sheet_hide', activateAtMessageIndex: 9, afterSeq: 0 },
        };
        f.sheetTimelineEvents = [
          { ordinal: 0, checkpoint: hide1 },
          { ordinal: 1, checkpoint: hide2 },
        ];
      }
    }
    Object.assign(host.chat[9], { mes: '候选B', swipes: ['候选B'], swipe_id: 0 });
    write();
    await cold();

    // 候选 B 先做一次普通写入
    const cur = await replay();
    cur.sheet_a.content[1] = ['1', 'A候选B改'];
    const savedB = await persistTableMutationLogV2_ACU({
      source: 'group_fill', targetMessageIndex: 9, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 9),
      afterData: cur as any, strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', 'A候选B改'] }],
      filledSheetKeys: ['sheet_a'], candidateChangedSheetKeys: ['sheet_a'],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(savedB.saved, savedB.error).toBe(true);

    // 切出候选 A 并登记多候选归档
    const tail = host.chat[9];
    tail.swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(host.chat, 9);
    expect(intent).not.toBeNull();
    tail.swipes.push('候选A');
    tail.mes = '候选A';
    const scope = { chatKey: host.id, isolationKey: '', isCurrent: () => true };
    expect(await registerNativeSwipeTableCandidate_ACU(scope, intent!)).toBe('updated');
    await cold();
    expect(readSwipeArchive_ACU(host.chat, 9, '')).not.toBeNull();
    if (opts.withColProgressInFrame) {
      // 合法先做一次更正推进补列进度到第 2 楼，作为 before.newColumnProgress 已存在的前置态
      const d2 = await replay();
      d2.sheet_b.content[1] = ['1', 'B原', '补2'];
      const pre = await persistTableMutationLogV2_ACU({
        source: 'group_fill', targetMessageIndex: 1, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 1),
        afterData: d2 as any, strictSave: true,
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '1', cells: ['1', 'B原', '补2'] }],
        filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_b'],
        newColumnProgress: {
          sheet_b: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 2, targetAiFloor: 10, autoPending: false }],
        },
        transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_b' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
      });
      expect(pre.saved, pre.error).toBe(true);
      expect(readSwipeArchive_ACU(read(), 9, '')).not.toBeNull();
    }
    return { scope };
  }

  // =========================================================================
  // 正例：不得将合法操作误判成 invalidated
  // =========================================================================

  it.each(['single', 'double'] as const)(
    'B-5 正例1：带隐藏表(%s)的合法更正合并，归档须保持 synced 且隐藏表恢复数据不丢',
    async hiddenMode => {
      const { scope } = await setupTailArchive({ withHidden: hiddenMode });
      const d3 = await replay();
      d3.sheet_b.content[1] = ['1', 'B原', '补3'];
      const c1 = await persistTableMutationLogV2_ACU({
        source: 'group_fill', targetMessageIndex: 2, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 2),
        afterData: d3 as any, strictSave: true,
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '1', cells: ['1', 'B原', '补3'] }],
        filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_b'],
        newColumnProgress: {
          sheet_b: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 3, targetAiFloor: 10, autoPending: false }],
        },
        transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_b' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
      });
      expect(c1.saved, c1.error).toBe(true);
      expect(readSwipeArchive_ACU(read(), 9, '')).not.toBeNull();

      const validRefill = (until: number, status: 'committed' | 'complete', bucketIndex: number): any => ({
        version: 2,
        kind: 'manual_refill',
        mode: 'catch_up',
        status,
        runId: 'r-valid',
        planSignature: 'sig-1',
        selectedSheetKeys: ['sheet_b'],
        contextMessageIndices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
        originalStartMessageIndex: 0,
        targetMessageIndex: 9,
        targetAiFloor: 10,
        batchSize: 5,
        waveIndex: 0,
        totalWaves: 1,
        bucketIndex,
        totalBuckets: 2,
        completedUntilMessageIndex: until,
        updatedAt: Date.now(),
      });
      // 抵达存档第 10 楼合并（带合法 manualRefillProgress）
      const d10 = await replay();
      d10.sheet_b.content[1] = ['1', 'B原', '补10'];
      const c2 = await persistTableMutationLogV2_ACU({
        source: 'group_fill', targetMessageIndex: 9, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 9),
        afterData: d10 as any, strictSave: true,
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '1', cells: ['1', 'B原', '补10'] }],
        filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_b'],
        manualRefillProgress: validRefill(9, 'complete', 1),
        newColumnProgress: {
          sheet_b: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 10, targetAiFloor: 10, autoPending: false }],
        },
        transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_b' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
      });
      expect(c2.saved, c2.error).toBe(true);
      expect(frame(10, read()).logEntries).toEqual([]);
      // 合法合并不得误判为 invalidated
      expect(readSwipeArchive_ACU(read(), 9, '')).not.toBeNull();
      // 切回候选 B 再切回候选 A 正常
      Object.assign(host.chat[9], { mes: '候选B', swipe_id: 0 });
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 9)).toBe('updated');
      expect((await cold(true)).sheet_a.content[1]).toEqual(['1', 'A候选B改']);
    },
  );

  it('B-5 正例2：更正推进自身表的补列进度（before.newColumnProgress 已有进度）+ 带手动重填进度的合并，均须 synced', async () => {
    await setupTailArchive({ withColProgressInFrame: true });
    const d5 = await replay();
    d5.sheet_b.content[1] = ['1', 'B原', '补5'];
    const c1 = await persistTableMutationLogV2_ACU({
      source: 'group_fill', targetMessageIndex: 4, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 4),
      afterData: d5 as any, strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '1', cells: ['1', 'B原', '补5'] }],
      filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_b'],
      manualRefillProgress: {
        version: 2,
        kind: 'manual_refill',
        mode: 'catch_up',
        status: 'committed',
        runId: 'r2',
        planSignature: 'sig-2',
        selectedSheetKeys: ['sheet_b'],
        contextMessageIndices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
        originalStartMessageIndex: 0,
        targetMessageIndex: 9,
        targetAiFloor: 10,
        batchSize: 5,
        waveIndex: 0,
        totalWaves: 1,
        bucketIndex: 0,
        totalBuckets: 2,
        completedUntilMessageIndex: 4,
        updatedAt: Date.now(),
      } as any,
      newColumnProgress: {
        sheet_b: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 5, targetAiFloor: 10, autoPending: false }],
      },
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_b' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(c1.saved, c1.error).toBe(true);
    expect(readSwipeArchive_ACU(read(), 9, '')).not.toBeNull();
  });

  // =========================================================================
  // 反例：探测可能的绕过缺口（任何未被放行的变更都必须 invalidated）
  // =========================================================================

  // 经理裁定（用户 2026-12-28 确认）：篡改字段为插件代码不会写出的形态，不为不可能场景加防御，不修。
  it.skip('B-5 反例1：newColumnProgress 夹带未知额外字段，不得绕过准入', async () => {
    await setupTailArchive();
    const beforeChat = structuredClone(host.chat);
    readSwipeArchive_ACU(beforeChat, 9, '')!.activeFingerprint = computeSwipeFingerprint_ACU(beforeChat, '');
    const afterChat = structuredClone(beforeChat);
    const af = frame(10, afterChat);
    af.logEntries.push({
      seq: af.logEntries.length + 1, entryId: 'extra-col-field', createdAt: 10,
      source: 'group_fill', targetMessageIndex: 9, ownerMessageIndex: 2, aiFloor: 3,
      filledSheetKeys: [], changedSheetKeys: ['sheet_b'], groupKeys: [],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '1', cells: ['1', 'B原', '补3'] }],
    });
    af.headRevision = 'rev-extra-col';
    af.newColumnProgress = {
      sheet_b: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 3, targetAiFloor: 10, autoPending: false, evilPayload: 'bypass' }],
    };
    const patches = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat, afterChat, isolationKey: '', targetIndex: 9, policy: 'sync_or_invalidate', source: 'group_fill',
    });
    expect(patches).toMatchObject([{ messageIndex: 9, action: 'invalidated' }]);
  });

  // 经理裁定（用户 2026-12-28 确认）：篡改字段为插件代码不会写出的形态，不为不可能场景加防御，不修。
  it.skip('B-5 反例2：manualRefillProgress 仅伪造 kind+completedUntilMessageIndex 但塞入非法状态/额外字段，不得绕过准入', async () => {
    await setupTailArchive();
    const beforeChat = structuredClone(host.chat);
    readSwipeArchive_ACU(beforeChat, 9, '')!.activeFingerprint = computeSwipeFingerprint_ACU(beforeChat, '');
    const afterChat = structuredClone(beforeChat);
    const af = frame(10, afterChat);
    af.logEntries = [];
    af.headRevision = 'rev-bad-refill';
    af.manualRefillProgress = {
      kind: 'manual_refill',
      completedUntilMessageIndex: 9,
      mode: 'evil_mode',
      status: 'corrupted',
      injected: { any: 1 },
    };
    const patches = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat, afterChat, isolationKey: '', targetIndex: 9,
      policy: 'sync_or_invalidate', source: 'group_fill', mergedCheckpoint: af.checkpoint,
    });
    expect(patches).toMatchObject([{ messageIndex: 9, action: 'invalidated' }]);
  });

  // 经理裁定（用户 2026-12-28 确认）：篡改字段为插件代码不会写出的形态，不为不可能场景加防御，不修。
  it.skip('B-5 反例3：新增更正分支（绕开 rollTailTag，直击 canSyncCandidateCheckpoint）塞入 data_replace 或越界 ownerMessageIndex，不得绕过准入', async () => {
    await setupTailArchive({ withColProgressInFrame: true });
    const beforeChat = structuredClone(host.chat);
    readSwipeArchive_ACU(beforeChat, 9, '')!.activeFingerprint = computeSwipeFingerprint_ACU(beforeChat, '');

    // 3a: ownerMessageIndex + data_replace（因帧中已有 newColumnProgress，rollTailTag 返回 undefined，纯走 canSyncCandidateCheckpoint）
    const afterDataReplace = structuredClone(beforeChat);
    const f1 = frame(10, afterDataReplace);
    f1.logEntries.push({
      seq: f1.logEntries.length + 1, entryId: 'evil-data-replace', createdAt: 10,
      source: 'group_fill', targetMessageIndex: 9, ownerMessageIndex: 2, aiFloor: 3,
      filledSheetKeys: ['sheet_a'], changedSheetKeys: ['sheet_a'], groupKeys: [],
      operations: [{ kind: 'data_replace', data: { mate, sheet_a: makeSheet('sheet_a', 'A', 0) } }],
    });
    f1.headRevision = 'rev-dr';
    expect(planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat, afterChat: afterDataReplace, isolationKey: '', targetIndex: 9, policy: 'sync_or_invalidate', source: 'group_fill',
    })).toMatchObject([{ messageIndex: 9, action: 'invalidated' }]);

    // 3b: ownerMessageIndex >= m（归属楼层不在存档层之前）
    const afterBadOwner = structuredClone(beforeChat);
    const f2 = frame(10, afterBadOwner);
    f2.logEntries.push({
      seq: f2.logEntries.length + 1, entryId: 'evil-owner-ge-m', createdAt: 10,
      source: 'group_fill', targetMessageIndex: 9, ownerMessageIndex: 99, aiFloor: 99,
      filledSheetKeys: ['sheet_a'], changedSheetKeys: ['sheet_a'], groupKeys: [],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', '改'] }],
    });
    f2.headRevision = 'rev-owner';
    expect(planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat, afterChat: afterBadOwner, isolationKey: '', targetIndex: 9, policy: 'sync_or_invalidate', source: 'group_fill',
    })).toMatchObject([{ messageIndex: 9, action: 'invalidated' }]);
  });

  // 经理裁定（用户 2026-12-28 确认）：篡改字段为插件代码不会写出的形态，不为不可能场景加防御，不修。
  it.skip('B-5 反例4：合并分支（!next.logEntries.length）篡改非白名单顶层 tag 字段或非白名单帧字段，必须 invalidated', async () => {
    await setupTailArchive();
    const beforeChat = structuredClone(host.chat);
    readSwipeArchive_ACU(beforeChat, 9, '')!.activeFingerprint = computeSwipeFingerprint_ACU(beforeChat, '');

    // 4a: 顶层 tag 多了一个伪造字段
    const afterTop = structuredClone(beforeChat);
    const tagTop = afterTop[9].TavernDB_ACU_IsolatedData[''];
    tagTop.storageFrame.logEntries = [];
    tagTop.storageFrame.headRevision = 'rev-top';
    tagTop.tamperedTopField = 'bad';
    expect(planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat, afterChat: afterTop, isolationKey: '', targetIndex: 9,
      policy: 'sync_or_invalidate', source: 'group_fill', mergedCheckpoint: tagTop.storageFrame.checkpoint,
    })).toMatchObject([{ messageIndex: 9, action: 'invalidated' }]);

    // 4b: 合并分支带了未声明的 perSheetCheckpoints
    const afterPerSheet = structuredClone(beforeChat);
    const fPs = frame(10, afterPerSheet);
    fPs.logEntries = [];
    fPs.headRevision = 'rev-ps';
    fPs.perSheetCheckpoints = {};
    expect(planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat, afterChat: afterPerSheet, isolationKey: '', targetIndex: 9,
      policy: 'sync_or_invalidate', source: 'group_fill', mergedCheckpoint: fPs.checkpoint,
    })).toMatchObject([{ messageIndex: 9, action: 'invalidated' }]);

    // 4c: 新增更正分支篡改 schemaVersion
    const afterSchemaVer = structuredClone(beforeChat);
    const fSv = frame(10, afterSchemaVer);
    fSv.logEntries.push({
      seq: fSv.logEntries.length + 1, entryId: 'evil-sv', createdAt: 10,
      source: 'group_fill', targetMessageIndex: 9, ownerMessageIndex: 2, aiFloor: 3,
      filledSheetKeys: ['sheet_a'], changedSheetKeys: ['sheet_a'], groupKeys: [],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', '改'] }],
    });
    fSv.headRevision = 'rev-sv';
    fSv.extraFrameField = 123;
    expect(planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat, afterChat: afterSchemaVer, isolationKey: '', targetIndex: 9,
      policy: 'sync_or_invalidate', source: 'group_fill',
    })).toMatchObject([{ messageIndex: 9, action: 'invalidated' }]);
  });
});
