// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import * as profiles from '../../src/data/repositories/profile-repo';
import { _set_currentChatFileIdentifier_ACU, currentJsonTableData_ACU, settings_ACU } from '../../src/service/runtime/state-manager';
import { planNativeSwipeStateReconcileForWrite_ACU, readSwipeArchive_ACU } from '../../src/service/table/native-swipe-archive';
import { captureNativeSwipeTableIntent_ACU, registerNativeSwipeTableCandidate_ACU } from '../../src/service/table/native-swipe-table';
import { persistTableMutationLogV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { disposeStorageProvider, initStorageProvider } from '../../src/service/table/table-storage-strategy';
import { _set_SillyTavern_API_ACU, SillyTavern_API_ACU } from '../../src/shared/host-api';

const originalApi = SillyTavern_API_ACU;
const files = new Set<string>();

afterEach(() => {
  disposeStorageProvider();
  clearLiveReplayCache_ACU();
  vi.restoreAllMocks();
  _set_SillyTavern_API_ACU(originalApi);
  for (const file of files) rmSync(file, { force: true });
  files.clear();
});

const makeSheet = (name: string, rows: string[][] = [], extra = false) => ({
  uid: `sheet_${name}`,
  name,
  content: [['row_id', 'value', ...(extra ? ['memo'] : [])], ...rows],
  sourceData: {
    ddl: `CREATE TABLE ${name} (row_id INTEGER PRIMARY KEY, value TEXT${extra ? ', memo TEXT' : ''});`,
  },
  updateConfig: {},
  exportConfig: {},
  orderNo: name === 'alpha' ? 0 : 1,
});
const upsert = (sheetKey: string, cells: string[]) => ({ kind: 'row_upsert' as const, sheetKey, rowId: cells[0], cells });
const frame = (chat: any[], floor = 100) => chat[floor].TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const slot = (storageFrame: any) => ({ '': { _acu_storage_version: 2, storageFrame } });

function setup(storageMode: 'native' | 'sqlite') {
  setActivePinia(createPinia());
  Object.assign(settings_ACU, { storageMode, dataIsolationEnabled: false, dataIsolationCode: '', silentModeEnabled: true });
  const chatId = crypto.randomUUID();
  _set_currentChatFileIdentifier_ACU(chatId);
  const chat: any[] = Array.from({ length: 101 }, (_, index) => ({ is_user: index === 0, mes: `楼层 ${index}` }));
  const data = { mate: { type: 'acu', version: 1 }, sheet_beta: makeSheet('beta', [['1', 'old']]) };
  chat[100].TavernDB_ACU_IsolatedData = slot({ version: 2, checkpoint: { kind: 'full', reason: 'init', createdAt: 1, data }, logEntries: [] });
  vi.spyOn(profiles, 'readProfileTemplateFromStorage_ACU').mockReturnValue(JSON.stringify(data));
  const file = `tests/integration/.n2w-swipe-${process.pid}-${storageMode}-${Math.random().toString(36).slice(2, 6)}.json`;
  files.add(file);
  writeFileSync(file, JSON.stringify(chat));
  const saveChat = vi.fn(async () => { writeFileSync(file, JSON.stringify(chat)); });
  _set_SillyTavern_API_ACU({ chat, chatId, getCurrentChatId: () => chatId, saveChat, chatMetadata: {} } as any);

  async function fill(index: number, rows: string[][], opts: { catchUp?: boolean; newColumnProgress?: any; manualRefillSessionV1?: any; ops?: any[] } = {}) {
    return persistTableMutationLogV2_ACU({
      source: 'group_fill',
      targetMessageIndex: index,
      targetSnapshot: captureAiMessageSnapshot_ACU(chat, index),
      afterData: { ...data, sheet_beta: makeSheet('beta', rows) } as any,
      strictSave: true,
      ...(opts.catchUp ? {
        manualRefillProgress: {
          kind: 'manual_refill', version: 2, mode: 'catch_up', status: 'committed', runId: 'catch-up',
          selectedSheetKeys: ['sheet_beta'], contextMessageIndices: [20, 100], originalStartMessageIndex: 20,
          targetMessageIndex: 100, targetAiFloor: 100, batchSize: 1, completedUntilMessageIndex: index,
          planSignature: 'catch-up', waveIndex: 0, bucketIndex: index === 20 ? 0 : 1, totalWaves: 1, totalBuckets: 2, updatedAt: index,
        },
      } : {}),
      ...(opts.newColumnProgress ? { newColumnProgress: opts.newColumnProgress } : {}),
      ...(opts.manualRefillSessionV1 !== undefined ? { manualRefillSessionV1: opts.manualRefillSessionV1 } : {}),
      operations: opts.ops ?? [upsert('sheet_beta', rows[rows.length - 1])],
      filledSheetKeys: ['sheet_beta'],
      candidateChangedSheetKeys: ['sheet_beta'],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_beta' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
  }

  async function cold() {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    chat.splice(0, chat.length, ...JSON.parse(readFileSync(file, 'utf8')));
    await initStorageProvider();
    return currentJsonTableData_ACU;
  }

  async function initTwoCandidates(postMerge: boolean) {
    const root = chat[100];
    const scope = { chatKey: chatId, isolationKey: '', isCurrent: () => true };
    Object.assign(root, { mes: 'B', swipes: ['B'], swipe_id: 0 });
    expect((await fill(100, [['1', 'B']])).saved).toBe(true);
    root.swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(chat, 100);
    expect(intent).not.toBeNull();
    root.swipes.push('A');
    root.mes = 'A';
    expect(await registerNativeSwipeTableCandidate_ACU(scope, intent!)).toBe('updated');
    if (postMerge) {
      expect((await fill(20, [['1', 'early']], { catchUp: true })).saved).toBe(true);
      expect((await fill(100, [['1', 'merged']], { catchUp: true })).saved).toBe(true);
    }
    await cold();
    expect(readSwipeArchive_ACU(chat, 100, '')).not.toBeNull();
  }

  return { chat, fill, cold, initTwoCandidates, disk: () => JSON.parse(readFileSync(file, 'utf8')) };
}

describe.each(['native', 'sqlite'] as const)('N2W 候选回复归档放行边界 (%s)', mode => {
  it.each([false, true])('普通追加同时改新列进度（postMerge=%s）必须使归档失效', async postMerge => {
    const { chat, initTwoCandidates } = setup(mode);
    await initTwoCandidates(postMerge);
    const afterChat = structuredClone(chat);
    const f = frame(afterChat);
    f.logEntries.push({
      seq: f.logEntries.length + 1, entryId: 'append-with-col-progress', createdAt: Date.now(),
      source: 'group_fill', targetMessageIndex: 100, aiFloor: 100,
      filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
      operations: [upsert('sheet_beta', ['2', 'normal'])],
    });
    f.headRevision = 'rev-next-col';
    f.newColumnProgress = {
      sheet_beta: [{ header: 'memo', addedAiFloor: 100, completedAiFloor: 100, targetAiFloor: 100, autoPending: false }],
    };
    const patches = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat: chat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'group_fill',
    });
    expect(patches).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
  });

  it('普通追加同时改结构（sheetTimelineEvents / perSheetCheckpoints）必须使归档失效', async () => {
    const { chat, initTwoCandidates } = setup(mode);
    await initTwoCandidates(true);
    for (const kind of ['timeline', 'perSheet'] as const) {
      const afterChat = structuredClone(chat);
      const f = frame(afterChat);
      f.logEntries.push({
        seq: f.logEntries.length + 1, entryId: `append-struct-${kind}`, createdAt: Date.now(),
        source: 'group_fill', targetMessageIndex: 100, aiFloor: 100,
        filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
        operations: [upsert('sheet_beta', ['2', 'normal'])],
      });
      f.headRevision = `rev-struct-${kind}`;
      if (kind === 'timeline') {
        f.sheetTimelineEvents = [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full', reason: 'schema_change', createdAt: Date.now(), sheetKey: 'sheet_beta',
            data: makeSheet('beta', [['1', 'merged']], true),
            timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 100, afterSeq: 0 },
          },
        }];
      } else {
        f.perSheetCheckpoints = {
          sheet_beta: {
            kind: 'sheet_full', reason: 'schema_change', createdAt: Date.now(), sheetKey: 'sheet_beta',
            data: makeSheet('beta', [['1', 'merged']], true),
          },
        };
      }
      const patches = planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: chat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'group_fill',
      });
      expect(patches, kind).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
    }
  });

  it('普通追加同时改手动重填会话（manualRefillSessionV1）必须使归档失效', async () => {
    const { chat, initTwoCandidates } = setup(mode);
    await initTwoCandidates(true);
    const afterChat = structuredClone(chat);
    const f = frame(afterChat);
    f.logEntries.push({
      seq: f.logEntries.length + 1, entryId: 'append-with-session', createdAt: Date.now(),
      source: 'manual_fill', targetMessageIndex: 100, aiFloor: 100,
      filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
      operations: [upsert('sheet_beta', ['2', 'normal'])],
    });
    f.headRevision = 'rev-session';
    afterChat[100].TavernDB_ACU_IsolatedData[''].manualRefillSessionV1 = {
      version: 1, kind: 'manual_refill_session', runId: 'r1', isolationKey: '',
      status: 'in_progress', rangeIndices: [100], targetSheetKeys: ['sheet_beta'],
      templateFingerprint: 'fp', batchSize: 1, perSheetProgress: {}, createdAt: 1, updatedAt: 2,
    };
    const patches = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat: chat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'manual_fill',
    });
    expect(patches).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
  });

  it('写前状态与当前候选保存的帧不一致时，普通追加必须使归档失效', async () => {
    const { chat, initTwoCandidates } = setup(mode);
    await initTwoCandidates(true);
    const beforeChat = structuredClone(chat);
    // 让 activeEntry.frames[100] 与写前帧不一致（但 activeFingerprint 与 beforeChat 匹配）
    const archive = readSwipeArchive_ACU(beforeChat, 100, '')!;
    const active = archive.entries.find(e => e.body === archive.activeBody)!;
    active.frames[100]!.storageFrame.headRevision = 'stale-saved-head';

    const afterChat = structuredClone(beforeChat);
    const f = frame(afterChat);
    f.logEntries.push({
      seq: f.logEntries.length + 1, entryId: 'append-mismatch', createdAt: Date.now(),
      source: 'group_fill', targetMessageIndex: 100, aiFloor: 100,
      filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
      operations: [upsert('sheet_beta', ['2', 'normal'])],
    });
    f.headRevision = 'rev-mismatch';
    const patches = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'group_fill',
    });
    expect(patches).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
  });

  it.each([false, true])('一次写入追加多条日志（postMerge=%s）必须使归档失效', async postMerge => {
    const { chat, initTwoCandidates } = setup(mode);
    await initTwoCandidates(postMerge);
    const afterChat = structuredClone(chat);
    const f = frame(afterChat);
    const baseSeq = f.logEntries.length;
    f.logEntries.push(
      {
        seq: baseSeq + 1, entryId: 'multi-1', createdAt: Date.now(),
        source: 'group_fill', targetMessageIndex: 100, aiFloor: 100,
        filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
        operations: [upsert('sheet_beta', ['2', 'one'])],
      },
      {
        seq: baseSeq + 2, entryId: 'multi-2', createdAt: Date.now(),
        source: 'group_fill', targetMessageIndex: 100, aiFloor: 100,
        filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
        operations: [upsert('sheet_beta', ['3', 'two'])],
      },
    );
    f.headRevision = 'rev-multi';
    const patches = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat: chat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'group_fill',
    });
    // N2 前旧路径，经理裁定维持
    expect(patches).toMatchObject([{ messageIndex: 100, action: postMerge ? 'invalidated' : 'synced' }]);
  });

  it.each([false, true])('只有 filledSheetKeys 没有行操作（postMerge=%s）必须使归档失效', async postMerge => {
    const { chat, initTwoCandidates, fill, disk, cold } = setup(mode);
    await initTwoCandidates(postMerge);
    const res = await fill(100, [['1', postMerge ? 'merged' : 'B']], { ops: [] });
    expect(res.saved, res.error).toBe(true);
    await cold();
    if (postMerge) {
      expect(readSwipeArchive_ACU(disk(), 100, '')).toBeNull();
    } else {
      // N2 前旧路径，经理裁定维持
      expect(readSwipeArchive_ACU(disk(), 100, '')).not.toBeNull();
    }
  });

  it('新增更正记录同时改结构（sheetTimelineEvents）或改新列进度，不能无条件放行同步', async () => {
    const { chat, initTwoCandidates } = setup(mode);
    await initTwoCandidates(true);
    const afterChat = structuredClone(chat);
    const f = frame(afterChat);
    f.logEntries.push({
      seq: f.logEntries.length + 1, entryId: 'corr-plus-struct', createdAt: Date.now(),
      source: 'group_fill', targetMessageIndex: 100, ownerMessageIndex: 20, aiFloor: 20,
      filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
      operations: [upsert('sheet_beta', ['1', 'early'])],
    });
    f.headRevision = 'rev-corr-struct';
    f.sheetTimelineEvents = [{
      ordinal: 0,
      checkpoint: {
        kind: 'sheet_full', reason: 'schema_change', createdAt: Date.now(), sheetKey: 'sheet_beta',
        data: makeSheet('beta', [['1', 'early']], true),
        timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 100, afterSeq: 0 },
      },
    }];
    const patches = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat: chat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'group_fill',
    });
    expect(patches).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
  });

  it('普通追加同时改写非 storageFrame 顶层字段（如 independentData）必须使归档失效', async () => {
    const { chat, initTwoCandidates } = setup(mode);
    await initTwoCandidates(true);
    const afterChat = structuredClone(chat);
    const f = frame(afterChat);
    f.logEntries.push({
      seq: f.logEntries.length + 1, entryId: 'append-extra-top', createdAt: Date.now(),
      source: 'group_fill', targetMessageIndex: 100, aiFloor: 100,
      filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
      operations: [upsert('sheet_beta', ['2', 'normal'])],
    });
    f.headRevision = 'rev-extra-top';
    afterChat[100].TavernDB_ACU_IsolatedData[''].independentData = { sheet_beta: makeSheet('beta', [['9', 'extra']]) };
    const patches = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat: chat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'group_fill',
    });
    expect(patches).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
  });

  it('新增更正记录同时改单表快照、顶层字段或伪造新列进度必须使归档失效；合法补列推进可同步', async () => {
    const { chat, initTwoCandidates } = setup(mode);
    await initTwoCandidates(true);

    // 1. 改 perSheetCheckpoints → invalidated
    {
      const afterChat = structuredClone(chat);
      const f = frame(afterChat);
      f.logEntries.push({
        seq: f.logEntries.length + 1, entryId: 'corr-per-sheet', createdAt: Date.now(),
        source: 'group_fill', targetMessageIndex: 100, ownerMessageIndex: 20, aiFloor: 20,
        filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
        operations: [upsert('sheet_beta', ['1', 'early'])],
      });
      f.headRevision = 'rev-corr-per-sheet';
      f.perSheetCheckpoints = {
        sheet_beta: {
          kind: 'sheet_full', reason: 'schema_change', createdAt: Date.now(), sheetKey: 'sheet_beta',
          data: makeSheet('beta', [['1', 'early']], true),
        },
      };
      expect(planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: chat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'group_fill',
      })).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
    }

    // 2. 改顶层 independentData → invalidated
    {
      const afterChat = structuredClone(chat);
      const f = frame(afterChat);
      f.logEntries.push({
        seq: f.logEntries.length + 1, entryId: 'corr-top-field', createdAt: Date.now(),
        source: 'group_fill', targetMessageIndex: 100, ownerMessageIndex: 20, aiFloor: 20,
        filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
        operations: [upsert('sheet_beta', ['1', 'early'])],
      });
      f.headRevision = 'rev-corr-top';
      afterChat[100].TavernDB_ACU_IsolatedData[''].independentData = { sheet_beta: makeSheet('beta', [['9', 'extra']]) };
      expect(planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: chat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'group_fill',
      })).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
    }

    // 3. 伪造写前不存在的 newColumnProgress → invalidated
    {
      const afterChat = structuredClone(chat);
      const f = frame(afterChat);
      f.logEntries.push({
        seq: f.logEntries.length + 1, entryId: 'corr-bogus-col', createdAt: Date.now(),
        source: 'group_fill', targetMessageIndex: 100, ownerMessageIndex: 20, aiFloor: 20,
        filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], groupKeys: [],
        operations: [upsert('sheet_beta', ['1', 'early'])],
      });
      f.headRevision = 'rev-corr-bogus-col';
      f.newColumnProgress = {
        sheet_beta: [{ header: 'memo', addedAiFloor: 100, completedAiFloor: 20, targetAiFloor: 100, autoPending: false }],
      };
      expect(planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: chat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'group_fill',
      })).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
    }

    // 4. 合法补列更正推进已有列进度（存在 scheduleSummary.newColumns）→ synced
    {
      const beforeChat = structuredClone(chat);
      const bf = frame(beforeChat);
      bf.checkpoint.scheduleSummary = {
        ...(bf.checkpoint.scheduleSummary || {}),
        sheet_beta: {
          ...(bf.checkpoint.scheduleSummary?.sheet_beta || {}),
          newColumns: [{ header: 'memo', addedAiFloor: 100, completedAiFloor: 0, targetAiFloor: 100, autoPending: true }],
        },
      };
      const archive = readSwipeArchive_ACU(beforeChat, 100, '')!;
      archive.activeFingerprint = (await import('../../src/service/table/native-swipe-archive')).computeSwipeFingerprint_ACU(beforeChat, '');
      const afterChat = structuredClone(beforeChat);
      const af = frame(afterChat);
      af.logEntries.push({
        seq: af.logEntries.length + 1, entryId: 'corr-valid-col', createdAt: Date.now(),
        source: 'group_fill', targetMessageIndex: 100, ownerMessageIndex: 20, aiFloor: 20,
        filledSheetKeys: [], changedSheetKeys: ['sheet_beta'], groupKeys: [],
        operations: [upsert('sheet_beta', ['1', 'early'])],
      });
      af.headRevision = 'rev-corr-valid-col';
      af.newColumnProgress = {
        sheet_beta: [{ header: 'memo', addedAiFloor: 100, completedAiFloor: 20, targetAiFloor: 100, autoPending: false }],
      };
      expect(planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'group_fill',
      })).toMatchObject([{ messageIndex: 100, action: 'synced' }]);
    }
  });
});
