// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import { parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useToastStore } from '../../src/presentation-v2/stores/toast-store';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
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
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import * as storageStrategy from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU } from '../../src/service/table/update-orchestrator';
import { getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import * as updateSignal from '../../src/shared/table-data-update-signal';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  id: 'n2v3-intersections',
  template: '',
  respond: vi.fn(),
  save: vi.fn(),
}));

vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async (chat: any[]) => ({
    floors: chat.map(m => Number(m.mes)),
    messages: [{ role: 'user', content: '填表' }],
  }),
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
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(uid: string, name: string, orderNo: number, extra = false, groupId = orderNo + 1) {
  return {
    uid,
    name,
    orderNo,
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

async function applyTemplate(tables: Record<string, any>) {
  const res = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({ mate, ...tables }), {
    presetName: '测试模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(res.saved, res.error).toBe(true);
}

describe.each(['native', 'sqlite'] as const)('N2V3 三处修复交界对抗 (%s)', mode => {
  const disk = `tests/integration/.n2v3-intersections-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `n2v3-intersections-${mode}`;
    host.template = '';
    host.respond.mockReset();
    host.save.mockReset().mockImplementation(async () => write());
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, dataIsolationCode: '', silentModeEnabled: true,
      vectorMemoryEnabled: false, tableMaxRetries: 1,
      manualUpdateBatchSize: 2, manualUpdateContextDepth: 12, maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, tableApiPreset: '', tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
    clearLiveReplayCache_ACU();
  });

  afterEach(() => {
    storageStrategy.disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
    vi.restoreAllMocks();
  });

  async function cold(strict = false) {
    storageStrategy.disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = read();
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await storageStrategy.reloadStorageProvider()).ok).toBe(true);
    expect(storageStrategy.getCurrentProviderMode()).toBe(mode);
    return strict ? replay(true) : (runtime.currentJsonTableData_ACU as Record<string, any>);
  }

  const history = (sheetKey: string) => resolveTableHistoryStateFromChat_ACU(host.chat, {
    sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
  });

  const requests = () => host.respond.mock.calls.map(([input, , options]) => [options.targetSheetKeys[0], input.floors]);

  const insertForTable = (tableData: Record<string, any>, key: string, names: string[]) => {
    const order = getSortedSheetKeys_ACU(tableData);
    const sheet = tableData[key];
    const ddl = sheet.sourceData.ddl;
    const sqlTable = parseDDLTableName(ddl);
    const sqlCol = parseDDLColumnNames(ddl)[1];
    return `<tableEdit><!--\n${names.map(name => mode === 'sqlite'
      ? `INSERT INTO ${sqlTable}(${sqlCol}) VALUES('${name}');`
      : `insertRow(${order.indexOf(key)},{"0":"${name}"})`).join('\n')}\n--></tableEdit>`;
  };

  // =========================================================================
  // 交界 1：候选归档准入 × 补列更正 × 合并
  // =========================================================================

  async function setupTailSwipeWithColumn(withColInCheckpoint: boolean) {
    advance(10);
    const a = makeSheet('sheet_a', 'A', 0, false, 1);
    const b = makeSheet('sheet_b', 'B', 1, withColInCheckpoint, 2);
    a.content.push(['1', 'A原']);
    b.content.push(withColInCheckpoint ? ['1', 'B原', '待补'] : ['1', 'B原']);
    const data = { mate, sheet_a: a, sheet_b: b };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: 1,
      scheduleSummary: {
        sheet_a: { lastFilledAiFloor: 10 },
        sheet_b: {
          lastFilledAiFloor: 10,
          newColumns: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 0, targetAiFloor: 10, autoPending: true }],
        },
      },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 9, isolationKey: '', checkpoint: root.checkpoint });
    Object.assign(host.chat[9], { mes: '候选B', swipes: ['候选B'], swipe_id: 0 });
    write();
    await cold();
    const tail = host.chat[9];

    // 候选 B 先做一次普通写入
    const cur = await replay();
    const rowB = withColInCheckpoint ? ['1', 'B改', '待补'] : ['1', 'B改'];
    cur.sheet_b.content[1] = rowB;
    const savedB = await persistTableMutationLogV2_ACU({
      source: 'group_fill', targetMessageIndex: 9, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 9),
      afterData: cur as any, strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '1', cells: rowB }],
      filledSheetKeys: ['sheet_b'], candidateChangedSheetKeys: ['sheet_b'],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_b' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(savedB.saved, savedB.error).toBe(true);

    // 切出候选 A 并登记多候选归档
    tail.swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(host.chat, 9);
    expect(intent).not.toBeNull();
    tail.swipes.push('候选A');
    tail.mes = '候选A';
    const scope = { chatKey: host.id, isolationKey: '', isCurrent: () => true };
    expect(await registerNativeSwipeTableCandidate_ACU(scope, intent!)).toBe('updated');
    await cold();
    expect(readSwipeArchive_ACU(host.chat, 9, '')).not.toBeNull();
    return { scope };
  }

  it('交界1A（规则4/5+候选准入）：合法补列更正推进并抵达存档合并后，冷启动切回旧候选与再切回均无串扰', async () => {
    const { scope } = await setupTailSwipeWithColumn(true);
    const dataAt3 = await replay();
    dataAt3.sheet_b.content[1] = ['1', 'B原', '补3'];
    // 第 1 批补列更正落在第 3 楼（ownerMessageIndex=2 < 9）
    const corr = await persistTableMutationLogV2_ACU({
      source: 'group_fill', targetMessageIndex: 2, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 2),
      afterData: dataAt3 as any, strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '1', cells: ['1', 'B原', '补3'] }],
      filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_b'],
      newColumnProgress: {
        sheet_b: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 3, targetAiFloor: 10, autoPending: false }],
      },
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_b' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(corr.saved, corr.error).toBe(true);
    expect(readSwipeArchive_ACU(read(), 9, '')).not.toBeNull();

    // 第 2 批补列更正抵达存档第 10 楼（index=9）并合并进存档
    const dataAt10 = await replay();
    dataAt10.sheet_b.content[1] = ['1', 'B原', '补10'];
    const merge = await persistTableMutationLogV2_ACU({
      source: 'group_fill', targetMessageIndex: 9, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 9),
      afterData: dataAt10 as any, strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '1', cells: ['1', 'B原', '补10'] }],
      filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_b'],
      newColumnProgress: {
        sheet_b: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 10, targetAiFloor: 10, autoPending: false }],
      },
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_b' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(merge.saved, merge.error).toBe(true);
    expect(frame(10, read()).logEntries).toEqual([]);
    expect(readSwipeArchive_ACU(read(), 9, '')).not.toBeNull();

    // 冷启动后切回候选 B，再切回候选 A，各自数据不得串扰
    const afterMerge = await cold(true);
    expect(afterMerge.sheet_b.content[1]).toEqual(['1', 'B原', '补10']);

    Object.assign(host.chat[9], { mes: '候选B', swipe_id: 0 });
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 9)).toBe('updated');
    const restoredB = await cold(true);
    expect(restoredB.sheet_b.content[1]).toEqual(['1', 'B改', '待补']);

    Object.assign(host.chat[9], { mes: '候选A', swipe_id: 1 });
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 9)).toBe('updated');
    const restoredA = await cold(true);
    expect(restoredA.sheet_b.content[1]).toEqual(['1', 'B原', '补10']);
  });

  it('交界1B（决定5+候选准入）：补列更正首次向存档补写加列结构(sheet_rebase)或合并时夹带伪造结构/进度，必须作废归档', async () => {
    // 1. 存档尚无「备注」列，补列更正按决定 5 补写 sheet_rebase → 归档必须作废，冷读严格保留新列与补值
    await setupTailSwipeWithColumn(false);
    const dataWithMemo = makeSheet('sheet_b', 'B', 1, true, 2);
    dataWithMemo.content.push(['1', 'B原', '决定5补值']);
    const cur = await replay();
    const corrAdd = await persistTableMutationLogV2_ACU({
      source: 'group_fill', targetMessageIndex: 2, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 2),
      afterData: { ...cur, sheet_b: dataWithMemo } as any, strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '1', cells: ['1', 'B原', '决定5补值'] }],
      filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_b'],
      newColumnProgress: {
        sheet_b: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 3, targetAiFloor: 10, autoPending: false }],
      },
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_b' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(corrAdd.saved, corrAdd.error).toBe(true);
    expect(readSwipeArchive_ACU(read(), 9, '')).toBeNull();
    const reloaded = await cold(true);
    expect(reloaded.sheet_b.content[0]).toEqual(['row_id', '名称', '备注']);
    expect(reloaded.sheet_b.content[1]).toEqual(['1', 'B原', '决定5补值']);

    // 2. 合并路径（!next.logEntries.length）同时夹带伪造 newColumnProgress 或多余 sheetTimelineEvents，归档必须作废
    await setupTailSwipeWithColumn(true);
    const afterTamperCol = structuredClone(host.chat);
    const fCol = frame(10, afterTamperCol);
    fCol.logEntries = [];
    fCol.newColumnProgress = {
      sheet_a: [{ header: '伪造列', addedAiFloor: 10, completedAiFloor: 10, targetAiFloor: 10, autoPending: false }],
    };
    const patchesCol = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat: host.chat, afterChat: afterTamperCol, isolationKey: '', targetIndex: 9,
      policy: 'sync_or_invalidate', source: 'group_fill', mergedCheckpoint: fCol.checkpoint,
    });
    expect(patchesCol).toMatchObject([{ messageIndex: 9, action: 'invalidated' }]);

    const afterTamperStruct = structuredClone(host.chat);
    const fStruct = frame(10, afterTamperStruct);
    fStruct.logEntries = [];
    fStruct.sheetTimelineEvents = [{
      ordinal: 0,
      checkpoint: {
        kind: 'sheet_full', reason: 'schema_change', createdAt: Date.now(), sheetKey: 'sheet_a',
        data: makeSheet('sheet_a', 'A', 0, true, 1),
        timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 9, afterSeq: 0 },
      },
    }];
    const patchesStruct = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat: host.chat, afterChat: afterTamperStruct, isolationKey: '', targetIndex: 9,
      policy: 'sync_or_invalidate', source: 'group_fill', mergedCheckpoint: fStruct.checkpoint,
    });
    expect(patchesStruct).toMatchObject([{ messageIndex: 9, action: 'invalidated' }]);
  });

  it('交界1C（规则4+候选准入）：表A的更正记录借机推进无关表B的 newColumnProgress，必须作废归档', async () => {
    await setupTailSwipeWithColumn(true);
    const beforeChat = structuredClone(host.chat);
    const archive = readSwipeArchive_ACU(beforeChat, 9, '')!;
    archive.activeFingerprint = computeSwipeFingerprint_ACU(beforeChat, '');
    const afterChat = structuredClone(beforeChat);
    const af = frame(10, afterChat);
    af.logEntries.push({
      seq: af.logEntries.length + 1, entryId: 'cross-sheet-col-prog', createdAt: Date.now(),
      source: 'group_fill', targetMessageIndex: 9, ownerMessageIndex: 2, aiFloor: 3,
      filledSheetKeys: ['sheet_a'], changedSheetKeys: ['sheet_a'], groupKeys: [],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', 'A改'] }],
    });
    af.headRevision = 'rev-cross-sheet';
    // 本次更正只改 sheet_a，却试图顺手推进 sheet_b 的补列进度
    af.newColumnProgress = {
      sheet_b: [{ header: '备注', addedAiFloor: 10, completedAiFloor: 3, targetAiFloor: 10, autoPending: false }],
    };
    const patches = planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat, afterChat, isolationKey: '', targetIndex: 9, policy: 'sync_or_invalidate', source: 'group_fill',
    });
    expect(patches).toMatchObject([{ messageIndex: 9, action: 'invalidated' }]);
  });

  // =========================================================================
  // 交界 2：重填刷新失败后再一键追平
  // =========================================================================

  async function seedRefill6to12() {
    advance(12);
    const a = makeSheet('sheet_a', 'A', 0, false, 1);
    const b = makeSheet('sheet_b', 'B', 1, false, 2);
    a.content.push(['1', 'A原1'], ['2', 'A原2']);
    b.content.push(['1', 'B原1'], ['2', 'B原2']);
    const data = { mate, sheet_a: a, sheet_b: b };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 6 }, sheet_b: { lastFilledAiFloor: 6 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 5, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold();
  }

  it.each([
    ['notify_throw', false],
    ['sqlite_reload_degraded', false],
    ['sqlite_reload_throw', false],
    ['sqlite_reload_degraded', true],
  ] as const)(
    '交界2（规则4/5+B1修复）：重填首批保存后刷新失败(%s, coldBeforeCatchUp=%s)，再一键追平完成、合并存档并作废旧会话',
    async (failureKind, coldBeforeCatchUp) => {
      if (failureKind.startsWith('sqlite_') && mode !== 'sqlite') return;
      await seedRefill6to12();
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `${key}-${n}`)));

      let spy: any;
      if (failureKind === 'notify_throw') {
        spy = vi.spyOn(updateSignal, 'notifyTableDataUpdated_ACU').mockImplementationOnce(() => {
          throw new Error('POST_SAVE_NOTIFY_EXPLODED');
        });
      } else if (failureKind === 'sqlite_reload_degraded') {
        spy = vi.spyOn(storageStrategy, 'reloadStorageProvider').mockResolvedValueOnce({
          ok: false, degraded: true, source: 'merged', failureCode: 'sqlite_reload_failed', error: 'RELOAD_DEGRADED',
        } as any);
      } else {
        spy = vi.spyOn(storageStrategy, 'reloadStorageProvider').mockImplementationOnce(async () => {
          throw new Error('POST_SAVE_RELOAD_THROW');
        });
      }

      const failed = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
      spy.mockRestore();
      expect(failed.success).toBe(false);
      expect(failed.committedBucketCount).toBe(1);
      expect(failed.dataCommitted).toBe(true);

      if (coldBeforeCatchUp) await cold();

      // 接着一键追平（检验运行时状态在失败后直接追平与冷启动后追平是否平滑衔接）
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `${key}-${n}`)));
      const caught = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
      expect(caught.success, caught.error).toBe(true);
      // 首批 1..2 已提交，追平只能补 3..12，不能重跑 1..2
      expect(requests().flatMap(([, floors]) => floors)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

      const final = await cold(true);
      expect(values(final.sheet_a)).toEqual(Array.from({ length: 12 }, (_, i) => `sheet_a-${i + 1}`));
      expect(values(final.sheet_b)).toEqual(['B原1', 'B原2']);
      // 规则 5：存档第 6 楼更正必须已合并清空
      expect(frame(6).logEntries).toEqual([]);
      expect(values(frame(6).checkpoint.data.sheet_a)).toEqual(Array.from({ length: 6 }, (_, i) => `sheet_a-${i + 1}`));
      expect(history('sheet_a').lastCompletedAiFloor).toBe(12);

      // 旧重填会话已被追平作废，再尝试续跑必须拒绝且 0 次 AI 请求
      host.respond.mockReset();
      const stale = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, {
        clearBeforeUpdate: true, resumeSession: true,
      });
      expect(stale.success).toBe(false);
      expect(host.respond).not.toHaveBeenCalled();
    },
  );

  // =========================================================================
  // 交界 3：改名后同名重建的新表，被追平从首楼补齐时跨过存档层合并
  // =========================================================================

  it.each(['分次模板', '编辑器同次', '编辑器分次'] as const)(
    '交界3（规则4/5+决定6）：改名后同名重建新表(%s)，跨存档层一键追平合并且原表数据与名称完整',
    async variant => {
      // 每个变体都重建聊天，编辑器不能沿用上个变体按聊天 ID 保存的模板。
      host.id += `-${variant}`;
      runtime._set_currentChatFileIdentifier_ACU(host.id);
      advance(12);
      const a = makeSheet('sheet_a', '甲表', 0, false, 1);
      const b = makeSheet('sheet_b', '乙表原', 1, false, 2);
      a.content.push(['1', '旧甲1']);
      b.content.push(['1', '乙原1']);
      const initData = { mate, sheet_a: a, sheet_b: b };
      host.template = JSON.stringify(initData);
      _set_TABLE_TEMPLATE_ACU(host.template);
      const root = buildCanonicalFullCheckpoint_ACU({
        data: initData as any, reason: 'init', createdAt: Date.now(),
        scheduleSummary: { sheet_a: { lastFilledAiFloor: 10 }, sheet_b: { lastFilledAiFloor: 10 } },
      });
      if (!root.checkpoint) throw new Error(root.error);
      writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 9, isolationKey: '', checkpoint: root.checkpoint });
      write();
      await cold();

      // 在存档(10)之后、改名之前（第 12 楼），原「甲表」(sheet_a) 有一条正常写入
      const d12 = await replay();
      d12.sheet_a.content.push(['2', '甲十二楼']);
      const save12 = await persistTableMutationLogV2_ACU({
        source: 'manual_crud', targetMessageIndex: 11, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 11),
        afterData: d12 as any, strictSave: true,
        filledSheetKeys: ['sheet_a'], candidateChangedSheetKeys: ['sheet_a'],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '2', cells: ['2', '甲十二楼'] }],
        transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
      });
      expect(save12.saved, save12.error).toBe(true);
      await cold();

      // 将原 sheet_a 从「甲表」改名为「丙表」，并新建同名「甲表」
      let newSheetKey = '';
      const toasts = () => useToastStore().items.map(item => item.text).join('；');
      if (variant === '分次模板') {
        // 先在第 14 楼单独改名，再在第 16 楼新建同名表
        advance(14);
        write();
        await cold();
        const aRenamed1 = makeSheet('sheet_a', '丙表', 0, false, 1);
        (aRenamed1.sourceData as any).tableAliases = ['甲表'];
        await applyTemplate({ sheet_a: aRenamed1, sheet_b: makeSheet('sheet_b', '乙表原', 1, false, 2) });
        await cold();
        advance(16);
        write();
        await cold();
        const aRenamed2 = makeSheet('sheet_a', '丙表', 0, false, 1);
        const cNew = makeSheet('sheet_c', '甲表', 2, false, 3);
        await applyTemplate({ sheet_a: aRenamed2, sheet_b: makeSheet('sheet_b', '乙表原', 1, false, 2), sheet_c: cNew });
      } else {
        const separate = variant === '编辑器分次';
        advance(separate ? 14 : 16);
        write();
        await cold();
        expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
        useVisualizerStore().selectSheet('sheet_a');
        useVisualizerConfigEditing().renameSheet('丙表');
        if (separate) {
          expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
          await cold();
          advance(16);
          write();
          await cold();
          expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
        }
        useVisualizerData().addSheet('甲表');
        newSheetKey = useVisualizerStore().currentSheetKey!;
        expect(newSheetKey, toasts()).not.toBe('sheet_a');
        expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
      }

      const preCatchUp = await cold(true);
      const sheetKeys = Object.keys(preCatchUp).filter(k => k.startsWith('sheet_'));
      if (!newSheetKey) {
        newSheetKey = sheetKeys.find(k => k !== 'sheet_a' && k !== 'sheet_b') || '';
      }
      expect(preCatchUp.sheet_a.name, JSON.stringify(sheetKeys)).toBe('丙表');
      expect(values(preCatchUp.sheet_a)).toEqual(['旧甲1', '甲十二楼']);
      expect(preCatchUp[newSheetKey], `keys=${JSON.stringify(sheetKeys)}`).toBeDefined();
      expect(preCatchUp[newSheetKey].name).toBe('甲表');
      expect(values(preCatchUp[newSheetKey])).toEqual([]);

      // 决定 6 + 规则 4/5：新同名表从首楼补齐，batchSize=4 使第 3 批(9..12)跨越存档第 10 楼触发合并，且中途在第 2 批停下再冷启动续跑
      runtime.settings_ACU.manualUpdateBatchSize = 4;
      const stop = new AbortController();
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
        if (host.respond.mock.calls.length === 2) stop.abort();
        return insertForTable(tableData, key, floors.map((n: number) => `新甲-${n}`));
      });
      const first = await orchestrateManualCatchUp_ACU([newSheetKey], refresh, { abortController: stop });
      expect(first.outcome, first.error).toBe('stopped');
      const partial = await cold(true);
      expect(values(partial.sheet_a)).toEqual(['旧甲1', '甲十二楼']);
      expect(values(partial[newSheetKey])).toEqual(['新甲-1', '新甲-2', '新甲-3', '新甲-4']);

      // 续跑跨过存档第 10 楼并补到第 16 楼
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `新甲-${n}`)));
      const resumed = await orchestrateManualCatchUp_ACU([newSheetKey], refresh);
      expect(resumed.success, resumed.error).toBe(true);

      const final = await cold(true);
      // 原表保留新名「丙表」与全部历史行，绝不能被新表覆盖或吞并
      expect(final.sheet_a.name).toBe('丙表');
      expect(values(final.sheet_a)).toEqual(['旧甲1', '甲十二楼']);
      expect(values(final.sheet_b)).toEqual(['乙原1']);
      // 新表保留名称「甲表」并完整补齐 1..16 楼
      expect(final[newSheetKey].name).toBe('甲表');
      expect(values(final[newSheetKey])).toEqual(Array.from({ length: 16 }, (_, i) => `新甲-${i + 1}`));
      // 规则 5：存档第 10 楼的更正记录已合并清空
      expect(frame(10).logEntries).toEqual([]);
      expect(history(newSheetKey).lastCompletedAiFloor).toBe(16);
      expect(history('sheet_a').lastCompletedAiFloor).toBe(12);
    },
  );
});
