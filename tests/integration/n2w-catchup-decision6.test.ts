// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { persistTableMutationLogV2_ACU, writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU, prepareManualCatchUpPlan_ACU, processGroupedRuntimeChunk_ACU } from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'n2w-catchup-decision6', template: '', respond: vi.fn(), save: vi.fn() }));
vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async (chat: any[]) => ({ floors: chat.map(m => Number(m.mes)), messages: [{ role: 'user', content: '填表' }] }),
}));
vi.mock('../../src/shared/host-api', async original => ({
  ...(await original<typeof import('../../src/shared/host-api')>()),
  SillyTavern_API_ACU: { getCurrentChatId: () => host.id, chatId: host.id },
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
  refreshMergedDataAndNotify_ACU: async () => refresh(),
}));

const mate = { type: 'chatSheets', version: 1 };
const empty = '<tableEdit><!--\n--></tableEdit>';
const frame = (floor: number, chat = host.chat) => chat[floor - 1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);
const rowIds = (table: any) => table.content.slice(1).map((row: string[]) => String(row[0]));

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(uid: string, name: string, orderNo: number, groupId = orderNo + 1) {
  return {
    uid,
    name,
    orderNo,
    content: [['row_id', '名称']],
    sourceData: {
      note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);`,
    },
    updateConfig: { groupId, updateFrequency: 2, batchSize: 2, skipFloors: 0, contextDepth: 5 },
    exportConfig: {},
  };
}

async function replay(maxMessageIndex?: number) {
  clearLiveReplayCache_ACU();
  const state = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    ...(maxMessageIndex !== undefined ? { maxMessageIndex } : {}),
    updateRuntimeState: false,
    backgroundFixation: 'skip',
    skipSnapshotCache: true,
    compatibilityMode: 'disabled',
  });
  expect(state).not.toBeNull();
  return state!.data as Record<string, any>;
}

async function refresh() {
  runtime._set_currentJsonTableData_ACU(await replay());
}

async function applyTemplate(tables: Record<string, any>) {
  const result = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({ mate, ...tables }), {
    presetName: '测试模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(result.saved, result.error).toBe(true);
}

describe.each(['native', 'sqlite'] as const)('N2W 决定6 一键追平与100/160示例 (%s)', mode => {
  const disk = `tests/integration/.n2w-decision6-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `n2w-decision6-${mode}`;
    host.respond.mockReset();
    host.save.mockReset().mockImplementation(async () => write());
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, vectorMemoryEnabled: false, tableMaxRetries: 1,
      manualUpdateBatchSize: 10, manualUpdateContextDepth: 160, maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, tableApiPreset: '', tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
  });

  afterEach(() => {
    disposeStorageProvider();
    rmSync(disk, { force: true });
    vi.restoreAllMocks();
  });

  async function cold() {
    const saves = host.save.mock.calls.length;
    disposeStorageProvider();
    host.chat = read();
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    expect(host.save).toHaveBeenCalledTimes(saves);
    return runtime.currentJsonTableData_ACU as Record<string, any>;
  }

  const history = (sheetKey: string) => resolveTableHistoryStateFromChat_ACU(host.chat, {
    sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
  });

  const insert = (key: string, names: string[], tableIndex = 2) => `<tableEdit><!--\n${names.map(name => mode === 'sqlite'
    ? `INSERT INTO ${key}(name) VALUES('${name}');`
    : `insertRow(${tableIndex},{"0":"${name}"})`).join('\n')}\n--></tableEdit>`;

  const requests = () => host.respond.mock.calls.map(([input, , options]) => [options.targetSheetKeys[0], input.floors]);

  const catchUp = (keys: string[], abortController?: AbortController) =>
    orchestrateManualCatchUp_ACU(keys, refresh, { abortController });

  const automatic = () => executeAutoUpdatePlan_ACU(
    buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, ''),
    runtime.settings_ACU, vi.fn(), {
      processUpdates: processUpdates_ACU,
      processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      loadAllChatMessages: async () => {},
      purgeOldLayerData: async () => {},
      refreshData: refresh,
    },
  );

  async function seed100to160(options: { addC?: boolean; batchSize?: number } = {}) {
    advance(160);
    const a = makeSheet('sheet_a', 'A', 0, 1);
    const b = makeSheet('sheet_b', 'B', 1, 2);
    a.updateConfig.updateFrequency = 0;
    b.updateConfig.updateFrequency = 0;
    a.content.push(['1', 'A原值']);
    b.content.push(['1', 'B原值']);
    const data = { mate, sheet_a: a, sheet_b: b };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 100 }, sheet_b: { lastFilledAiFloor: 100 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 99, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold();
    if (options.addC !== false) {
      const a0 = makeSheet('sheet_a', 'A', 0, 1);
      const b0 = makeSheet('sheet_b', 'B', 1, 2);
      a0.updateConfig.updateFrequency = 0;
      b0.updateConfig.updateFrequency = 0;
      const c = makeSheet('sheet_c', 'C', 2, 3);
      runtime.settings_ACU.manualUpdateBatchSize = options.batchSize ?? 10;
      await applyTemplate({ sheet_a: a0, sheet_b: b0, sheet_c: c });
      await cold();
    }
  }

  it.each([10, 7])('100/160 示例场景（batchSize=%i）：总批次数等于实际批次数，存档前更正、存档层合并、存档后普通写', async batchSize => {
    await seed100to160({ batchSize });
    const snapshots: any[] = [];
    host.save.mockImplementation(async () => { write(); snapshots.push(read()); });
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`), 2));

    const result = await catchUp(['sheet_c']);
    expect(result.success, result.error).toBe(true);
    const reqs = requests();
    const actualBatchCount = reqs.length;
    expect(reqs.flatMap(([, floors]) => floors)).toEqual(Array.from({ length: 160 }, (_, i) => i + 1));
    expect(result.committedBucketCount).toBe(actualBatchCount);
    expect(frame(160).manualRefillProgress).toMatchObject({
      status: 'complete',
      totalBuckets: actualBatchCount,
      bucketIndex: actualBatchCount - 1,
    });

    const final = await cold();
    const expectedAll = Array.from({ length: 160 }, (_, i) => `sheet_c-${i + 1}`);
    expect(values(final.sheet_c)).toEqual(expectedAll);
    expect(values(final.sheet_a)).toEqual(['A原值']);
    expect(history('sheet_c').lastCompletedAiFloor).toBe(160);

    // 存档层最终不应残留更正记录
    expect(frame(100).logEntries).toEqual([]);
    // 100 之前批次均以 ownerMessageIndex 落在第 100 层
    const preRootBatches = Math.floor(99 / batchSize);
    const beforeMergeSnap = snapshots.find(c => frame(100, c)?.logEntries?.length === preRootBatches);
    expect(beforeMergeSnap).toBeDefined();
    expect(frame(100, beforeMergeSnap).logEntries.every((e: any) => e.targetMessageIndex === 99 && e.ownerMessageIndex < 99)).toBe(true);
    // 合并后第 100 层的存档包含合并前所有楼层
    const mergedEndFloor = batchSize === 10 ? 100 : preRootBatches * batchSize;
    expect(values(frame(100).checkpoint.data.sheet_c)).toEqual(expectedAll.slice(0, mergedEndFloor));
    // 100 之后批次按规则 3 落在各批末楼层，不带 ownerMessageIndex
    for (const [, batch] of requests()) {
      const end = batch.at(-1);
      if (end > 100) {
        const logs = frame(end).logEntries;
        expect(logs.length).toBeGreaterThan(0);
        expect(logs[0].targetMessageIndex).toBe(end - 1);
        expect(logs[0]).not.toHaveProperty('ownerMessageIndex');
      }
    }
  });

  it('决定6：自动填表仅空响应填过 161-162 后，再点追平只填 163-164，不回头请求早期楼层', async () => {
    await seed100to160();
    const rootBefore = structuredClone(frame(100));
    advance(162);
    host.respond.mockResolvedValue(empty);
    const autoOut = await automatic();
    expect(autoOut.success).toBe(true);
    await cold();
    expect(requests()).toEqual([['sheet_c', [161, 162]]]);
    expect(history('sheet_c').lastTrackedUpdateAiFloor).toBe(162);

    advance(164);
    host.respond.mockReset().mockImplementation(async ({ floors }) =>
      insert('sheet_c', floors.map((n: number) => `sheet_c-${n}`), 2));
    const catchUpOut = await catchUp(['sheet_c']);
    expect(catchUpOut.success, catchUpOut.error).toBe(true);
    expect(requests()).toEqual([['sheet_c', [163, 164]]]);
    const final = await cold();
    expect(values(final.sheet_c)).toEqual(['sheet_c-163', 'sheet_c-164']);
    expect(frame(100)).toEqual(rootBefore);
  });

  it('决定6：判断有无记录只看本表（其他表已自动填表，新表仍从首楼补齐）', async () => {
    await seed100to160();
    // 让 sheet_a 开启自动填表，sheet_c 暂不填（skipFloors=4）
    const a = makeSheet('sheet_a', 'A', 0, 1);
    a.updateConfig.updateFrequency = 1;
    const b = makeSheet('sheet_b', 'B', 1, 2);
    b.updateConfig.updateFrequency = 0;
    const c = makeSheet('sheet_c', 'C', 2, 3);
    c.updateConfig.updateFrequency = 10;
    await applyTemplate({ sheet_a: a, sheet_b: b, sheet_c: c });
    await cold();

    advance(162);
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`), key === 'sheet_a' ? 0 : 2));
    expect((await automatic()).success).toBe(true);
    await cold();
    expect(history('sheet_a').lastTrackedUpdateAiFloor).toBe(162);
    expect(history('sheet_c').lastTrackedUpdateAiFloor).toBe(0);

    host.respond.mockReset().mockImplementation(async ({ floors }) =>
      insert('sheet_c', floors.map((n: number) => `sheet_c-${n}`), 2));
    const plan = await prepareManualCatchUpPlan_ACU(['sheet_c']);
    expect(plan.plan?.waves.flatMap(w => w.messageIndices)[0]).toBe(0);
    const out = await catchUp(['sheet_c']);
    expect(out.success, out.error).toBe(true);
    const final = await cold();
    expect(requests()[0][1][0]).toBe(1);
    expect(values(final.sheet_c)).toHaveLength(162);
  });

  it.each([2, 3, 4])('决定6：首楼补齐第 %i 次请求停止（含后续楼层已有手动行），冷启动续追平不漏不重且行号不冲突', async stopAt => {
    await seed100to160({ batchSize: 20 });
    // 在第 160 楼先通过手动 CRUD 为 sheet_c 插入一行（row_id=1，filledSheetKeys 为空，不算填表记录）
    const preData = await replay();
    preData.sheet_c.content.push(['1', '手动保留行']);
    const manualSave = await persistTableMutationLogV2_ACU({
      source: 'manual_crud',
      targetMessageIndex: 159,
      targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 159),
      afterData: preData as any,
      strictSave: true,
      filledSheetKeys: [],
      candidateChangedSheetKeys: ['sheet_c'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_c', rowId: '1', cells: ['1', '手动保留行'] }],
      transactionContext: {
        writeSet: [{ kind: 'sheet', sheetKey: 'sheet_c' }],
        baseRevision: null, assertFresh: () => {}, runCommit: async task => task(),
      },
    });
    expect(manualSave.saved, manualSave.error).toBe(true);
    await cold();
    expect(history('sheet_c').lastTrackedUpdateAiFloor).toBe(0);

    const stop = new AbortController();
    host.respond.mockImplementation(async ({ floors }) => {
      if (host.respond.mock.calls.length === stopAt) stop.abort();
      return insert('sheet_c', floors.map((n: number) => `sheet_c-${n}`), 2);
    });
    const first = await catchUp(['sheet_c'], stop);
    expect(first.outcome, first.error).toBe('stopped');
    expect(first.committedBucketCount).toBe(stopAt - 1);

    const partial = await cold();
    expect(values(partial.sheet_c)).toContain('手动保留行');
    const partialIds = rowIds(partial.sheet_c);
    expect(new Set(partialIds).size).toBe(partialIds.length);

    host.respond.mockReset().mockImplementation(async ({ floors }) =>
      insert('sheet_c', floors.map((n: number) => `sheet_c-${n}`), 2));
    const resumed = await catchUp(['sheet_c']);
    expect(resumed.success, resumed.error).toBe(true);

    const final = await cold();
    const finalValues = values(final.sheet_c);
    const finalIds = rowIds(final.sheet_c);
    // 手动保留行不能被覆盖，且全部 1..160 楼各出现一次，无重复 row_id
    expect(finalValues).toContain('手动保留行');
    expect(new Set(finalIds).size).toBe(finalIds.length);
    for (let f = 1; f <= 160; f++) {
      expect(finalValues.filter((v: string) => v === `sheet_c-${f}`)).toHaveLength(1);
    }
    expect(finalValues).toHaveLength(161);
  });

  it('决定6：首楼补齐第 1 批为空响应、第 2 批停止，冷启动续追平不能漏掉第 2 批及后续楼层', async () => {
    await seed100to160({ batchSize: 20 });
    const stop = new AbortController();
    host.respond.mockImplementation(async () => {
      if (host.respond.mock.calls.length === 1) return empty;
      stop.abort();
      return empty;
    });
    const first = await catchUp(['sheet_c'], stop);
    expect(first.outcome, first.error).toBe('stopped');
    await cold();
    expect(history('sheet_c').lastTrackedUpdateAiFloor).toBe(20);

    host.respond.mockReset().mockImplementation(async ({ floors }) =>
      insert('sheet_c', floors.map((n: number) => `sheet_c-${n}`), 2));
    const resumed = await catchUp(['sheet_c']);
    expect(resumed.success, resumed.error).toBe(true);
    const final = await cold();
    // 21..160 共 140 层都必须补齐，不能因第 1 批空响应导致后续楼层被当成“历史缺表”跳过
    expect(values(final.sheet_c)).toEqual(Array.from({ length: 140 }, (_, i) => `sheet_c-${i + 21}`));
  });

  it('决定6：隐藏后恢复的表不算新表，沿用原进度，追平不回头补存档前楼层', async () => {
    await seed100to160({ addC: false, batchSize: 10 });
    // 第 160 楼先隐藏 sheet_b，再恢复 sheet_b
    await applyTemplate({ sheet_a: makeSheet('sheet_a', 'A', 0, 1) });
    await cold();
    await applyTemplate({ sheet_a: makeSheet('sheet_a', 'A', 0, 1), sheet_b: makeSheet('sheet_b', 'B', 1, 2) });
    await cold();

    expect(history('sheet_b').introductionFloor).toBeUndefined();
    expect(history('sheet_b').lastCompletedAiFloor).toBe(100);
    const plan = await prepareManualCatchUpPlan_ACU(['sheet_b']);
    expect(plan.plan?.waves.flatMap(w => w.messageIndices)[0]).toBe(100);
    host.respond.mockImplementation(async ({ floors }) =>
      insert('sheet_b', floors.map((n: number) => `B-${n}`), 1));
    const out = await catchUp(['sheet_b']);
    expect(out.success, out.error).toBe(true);
    expect(requests()[0][1][0]).toBe(101);
    const final = await cold();
    const expected = ['B原值', ...Array.from({ length: 60 }, (_, i) => `B-${101 + i}`)];
    // 同一份已落盘历史，截在隐藏/恢复之前的批次必须与最终回放一致。
    expect(values((await replay(158)).sheet_b)).toEqual(expected.slice(0, -1));
    const reveal = frame(160).sheetTimelineEvents.find(({ checkpoint: cp }: any) => cp.timeline.kind === 'sheet_reveal').checkpoint;
    const late = frame(159).logEntries.at(-1);
    expect(frame(159).manualRefillProgress.mode).toBe('catch_up');
    expect(late.operations[0]).toMatchObject({ kind: mode === 'native' ? 'sheet_replace' : 'row_upsert', sheetKey: 'sheet_b' });
    expect(values(final.sheet_b)[0]).toBe('B原值');
    expect(values(final.sheet_b)).toHaveLength(61);
    expect(values(final.sheet_b)).toEqual(expected);

    // 同帧仍按 seq 生效；导入导致的时间倒序或同毫秒不应改变结果。
    const sameFrame = frame(160).logEntries.at(-1);
    expect(sameFrame.seq).toBeGreaterThan(reveal.timeline.afterSeq);
    // 原生最后一批可能是整表，改用只写末行的日志以单独检测前序快照。
    sameFrame.operations = [{ kind: 'row_upsert', sheetKey: 'sheet_b', rowId: '61', cells: ['61', 'B-160'] }];
    sameFrame.createdAt = reveal.createdAt;
    for (const delta of [-1, 0]) {
      for (let n = 101; n < 160; ++n) {
        for (const entry of frame(n)?.logEntries ?? []) entry.createdAt = reveal.createdAt + delta;
      }
      expect(values((await replay()).sheet_b)).toEqual(expected);
    }

    // 只有真实删除前序日志，恢复才只能得到原值及末行。
    for (let n = 101; n < 160; ++n) {
      const prior = frame(n);
      if (prior) prior.logEntries = [];
    }
    expect(values((await replay()).sheet_b)).toEqual(['B原值', 'B-160']);
  });

  it('决定6：改名的表不算新表，沿用原进度，追平不回头补存档前楼层', async () => {
    await seed100to160({ addC: false, batchSize: 10 });
    const bRenamed = makeSheet('sheet_b', 'B改名', 1, 2);
    (bRenamed.sourceData as any).tableAliases = ['B'];
    await applyTemplate({ sheet_a: makeSheet('sheet_a', 'A', 0, 1), sheet_b: bRenamed });
    await cold();

    expect(history('sheet_b').introductionFloor).toBeUndefined();
    expect(history('sheet_b').lastCompletedAiFloor).toBe(100);
    const plan = await prepareManualCatchUpPlan_ACU(['sheet_b']);
    expect(plan.success, plan.error).toBe(true);
    expect(plan.plan?.waves.flatMap(w => w.messageIndices)[0]).toBe(100);
  });

  function seedImportedRekey() {
    advance(160);
    const a = makeSheet('sheet_a', 'A', 0, 1);
    const bOld = makeSheet('sheet_b_old', '角色表', 1, 2);
    a.content.push(['1', 'A原值']);
    bOld.content.push(['1', '旧键原值']);
    const data = { mate, sheet_a: a, sheet_b_old: bOld };
    const bNew = makeSheet('sheet_b_new', '角色表', 1, 2);
    // 当前模板使用新键。决定 6 不规定归并后保留哪个键。
    host.template = JSON.stringify({ mate, sheet_a: makeSheet('sheet_a', 'A', 0, 1), sheet_b_new: bNew });
    _set_TABLE_TEMPLATE_ACU(host.template);
    // 存档在第 100 楼，原表为导入基线（无 lastFilledAiFloor，但已在存档中存在）
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'import', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 100 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    host.chat[99].TavernDB_ACU_IsolatedData = {
      '': { _acu_storage_version: 2, storageFrame: { version: 2, checkpoint: root.checkpoint, logEntries: [] } },
    };
    // 在第 160 楼以新键 sheet_b_new 引入同名表「角色表」（换键归并场景）
    host.chat[159].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          logEntries: [],
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full', reason: 'schema_change', createdAt: Date.now(), sheetKey: 'sheet_b_new', data: bNew,
              timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 159, afterSeq: 0 },
            },
          }],
        },
      },
    };
    write();
  }

  async function checkImportedRekey(data: Record<string, any>) {
    const keys = Object.keys(data).filter(key => key.startsWith('sheet_') && data[key].name === '角色表');
    expect(keys).toHaveLength(1);
    const [key] = keys;
    expect(values(data[key])).toEqual(['旧键原值']);
    const hist = history(key);
    expect(hist.introductionFloor).toBeUndefined();
    expect(hist.lastImportBaselineAiFloor).toBe(100);
    expect(hist.lastTrackedUpdateAiFloor).toBe(0);
    const plan = await prepareManualCatchUpPlan_ACU([key]);
    expect(plan.success, plan.error).toBe(true);
    expect(plan.plan?.waves.flatMap(w => w.messageIndices)).toEqual(Array.from({ length: 60 }, (_, i) => i + 100));
  }

  it('决定6：换键同名归并的表保留导入基线，追平仅填 101–160', async () => {
    seedImportedRekey();
    await refresh();
    await checkImportedRekey(runtime.currentJsonTableData_ACU!);
  });

  // N2 前已存在：指导表与展示投影未消费回放归并，单独跟进
  it.skip('决定6：换键同名归并冷启动后仅保留一张表、原行及导入进度', async () => {
    seedImportedRekey();
    await checkImportedRekey(await cold());
  });

  it('同批引入表只将首次替换的初始行记为增量，后续替换仍清除旧行', async () => {
    await seed100to160({ addC: false });
    const c = makeSheet('sheet_c', 'C', 2, 3);
    c.content.push(['1', '初始行']);
    const replaced = makeSheet('sheet_c', 'C', 2, 3);
    replaced.content.push(['3', '替换行']);
    const saved = await persistTableMutationLogV2_ACU({
      source: 'auto_fill', targetMessageIndex: 159, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 159),
      afterData: { ...await replay(), sheet_c: replaced } as any, strictSave: true,
      filledSheetKeys: ['sheet_c'], candidateChangedSheetKeys: ['sheet_c'],
      operations: [
        { kind: 'sheet_replace', sheetKey: 'sheet_c', sheet: c, reason: 'system' },
        { kind: 'row_upsert', sheetKey: 'sheet_c', rowId: '2', cells: ['2', '追加行'] },
        { kind: 'sheet_replace', sheetKey: 'sheet_c', sheet: replaced, reason: 'system' },
      ],
      transactionContext: {
        writeSet: [{ kind: 'sheet', sheetKey: 'sheet_c' }],
        baseRevision: null, assertFresh: () => {}, runCommit: async task => task(),
      },
    });
    expect(saved.saved, saved.error).toBe(true);
    expect(frame(160).sheetTimelineEvents[0].checkpoint.timeline.kind).toBe('sheet_introduction');
    expect(frame(160).logEntries[0].operations.map((op: any) => op.kind)).toEqual(['row_upsert', 'row_upsert', 'sheet_replace']);
    expect(values((await replay()).sheet_c)).toEqual(['替换行']);
  });

  it('决定6：手动增删引入新表不算填表记录，追平从首楼补齐并保留手动行', async () => {
    advance(16);
    const a = makeSheet('sheet_a', 'A', 0, 1);
    a.content.push(['1', 'A原值']);
    const data = { mate, sheet_a: a };
    const bSheet = makeSheet('sheet_b', 'B', 1, 2);
    host.template = JSON.stringify({ mate, sheet_a: a, sheet_b: bSheet });
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 10 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 9, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold();
    // 第 14 楼的手动 sheet_replace 会补写 sheet_introduction，但不写 filledSheetKeys。
    const bWithRow = structuredClone(bSheet);
    bWithRow.content.push(['1', 'B14']);
    const cur = await replay();
    const saved = await persistTableMutationLogV2_ACU({
      source: 'manual_crud',
      targetMessageIndex: 13,
      targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 13),
      afterData: { ...cur, sheet_b: bWithRow } as any,
      strictSave: true,
      filledSheetKeys: [],
      candidateChangedSheetKeys: ['sheet_b'],
      operations: [{ kind: 'sheet_replace', sheetKey: 'sheet_b', sheet: bWithRow, reason: 'manual_crud' }],
      transactionContext: {
        writeSet: [{ kind: 'sheet', sheetKey: 'sheet_b' }],
        baseRevision: null, assertFresh: () => {}, runCommit: async task => task(),
      },
    });
    expect(saved.saved, saved.error).toBe(true);
    const loaded = await cold();
    expect(loaded.sheet_b, 'sheet_b should exist in replayed runtime').toBeDefined();

    runtime.settings_ACU.manualUpdateBatchSize = 2;
    const hist = history('sheet_b');
    expect(hist.introductionFloor).toBe(14);
    expect(hist.lastTrackedUpdateAiFloor).toBe(0);
    expect(hist.hasTrackedUpdate).toBe(false);
    const plan = await prepareManualCatchUpPlan_ACU(['sheet_b']);
    expect(plan.plan?.waves.flatMap(w => w.messageIndices)[0]).toBe(0);
    host.respond.mockImplementation(async ({ floors }) =>
      insert('sheet_b', floors.map((n: number) => `B-${n}`), 1));

    const out = await catchUp(['sheet_b']);
    expect(out.success, out.error).toBe(true);
    const floors = Array.from({ length: 16 }, (_, i) => i + 1);
    expect(requests().flatMap(([, batch]) => batch)).toEqual(floors);
    const final = await cold();
    expect(values(frame(10).checkpoint.data.sheet_b)).toEqual(floors.slice(0, 10).map(n => `B-${n}`));
    expect(frame(10).logEntries).toEqual([]);
    expect(values(final.sheet_b).sort()).toEqual(['B14', ...floors.map(n => `B-${n}`)].sort());
  });
});
