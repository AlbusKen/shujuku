// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  collectV2FullCheckpointIndices_ACU,
  persistTableMutationLogV2_ACU,
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU } from '../../src/service/table/update-orchestrator';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  id: 'n2v3-decision6-compound',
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
  refreshMergedDataAndNotify_ACU: async () => {
    if (collectV2FullCheckpointIndices_ACU(host.chat, '').length) await refresh();
  },
}));

const mate = { type: 'chatSheets', version: 1 };
const empty = '<tableEdit><!--\n--></tableEdit>';
const frame = (floor: number, chat = host.chat) => chat[floor - 1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);
const rowIds = (table: any) => table.content.slice(1).map((row: string[]) => String(row[0]));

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

describe.each(['native', 'sqlite'] as const)('N2V3 决定6 端到端复合叠加 (%s)', mode => {
  const disk = `tests/integration/.n2v3-decision6-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `n2v3-decision6-${mode}`;
    host.template = '';
    host.respond.mockReset();
    host.save.mockReset().mockImplementation(async () => write());
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, vectorMemoryEnabled: false, tableMaxRetries: 1,
      manualUpdateBatchSize: 3, manualUpdateContextDepth: 20, maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, tableApiPreset: '', tableApiPresetOverridesByName: {},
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

  const history = (sheetKey: string) => resolveTableHistoryStateFromChat_ACU(host.chat, {
    sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
  });

  const edit = (native: string, sql: string) => `<tableEdit><!--\n${mode === 'sqlite' ? sql : native}\n--></tableEdit>`;

  /**
   * 复合背景：
   * - 存档在第 6 楼（sheet_a 填到第 6 楼，有 2 行；sheet_b 填到第 6 楼）
   * - 第 12 楼换模板：sheet_a 加新列「备注」（需补 1..6 楼，batchSize=3 → 2 批），同时新增无记录空表 sheet_c（需从首楼补 1..12 楼 → 4 批）
   * - 第 12 楼再对 sheet_c 手动插入 1 行（row_id=1, filledSheetKeys=[]，不算填表记录）
   * - 追平时 sheet_c 第 1 批（1..3 楼）返回空响应；总预期批次数 = 2（补列） + 4（新表） = 6 批
   */
  async function seedCompound() {
    advance(12);
    const a = makeSheet('sheet_a', 'A', 0, false, 1);
    const b = makeSheet('sheet_b', 'B', 1, false, 2);
    a.content.push(['1', 'A行1'], ['2', 'A行2']);
    b.content.push(['1', 'B原']);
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

    // 第 12 楼同时给 sheet_a 加列、引入空表 sheet_c
    await applyTemplate({
      sheet_a: makeSheet('sheet_a', 'A', 0, true, 1),
      sheet_b: makeSheet('sheet_b', 'B', 1, false, 2),
      sheet_c: makeSheet('sheet_c', 'C', 2, false, 3),
    });
    await cold();

    // 第 12 楼手动给 sheet_c 加一行（filledSheetKeys=[]，按经理裁定不算填表记录）
    const cur = await replay();
    cur.sheet_c.content.push(['1', '手动保留行']);
    const manualSave = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 11, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 11),
      afterData: cur as any, strictSave: true,
      filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_c'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_c', rowId: '1', cells: ['1', '手动保留行'] }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_c' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(manualSave.saved, manualSave.error).toBe(true);
    await cold();
    expect(history('sheet_c').lastTrackedUpdateAiFloor).toBe(0);
    expect(history('sheet_a').newColumns?.[0]).toMatchObject({ header: '备注', completedAiFloor: 0, targetAiFloor: 6 });
  }

  function mockCompoundRespond(stopAt = 0) {
    const controller = new AbortController();
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) => {
      if (stopAt > 0 && host.respond.mock.calls.length === stopAt) controller.abort();
      if (key === 'sheet_a') {
        // 补列批次：1..3 补行1，4..6 补行2；后续正常追平 7..12 不在本次选中或正常追加
        if (floors.includes(1)) {
          return edit('updateRow(0,0,{"1":"补1"})', "UPDATE sheet_a SET memo='补1' WHERE row_id=1;");
        }
        if (floors.includes(4)) {
          return edit('updateRow(0,1,{"1":"补2"})', "UPDATE sheet_a SET memo='补2' WHERE row_id=2;");
        }
        return edit(
          floors.map((n: number) => `insertRow(0,{"0":"A新-${n}","1":"新备注-${n}"})`).join('\n'),
          floors.map((n: number) => `INSERT INTO sheet_a(name, memo) VALUES('A新-${n}', '新备注-${n}');`).join('\n'),
        );
      }
      // sheet_c：第 1 批（1..3 楼）返回空响应，其余批次每楼插入 1 行
      if (floors.includes(1)) return empty;
      return edit(
        floors.map((n: number) => `insertRow(2,{"0":"C-${n}"})`).join('\n'),
        floors.map((n: number) => `INSERT INTO sheet_c(name) VALUES('C-${n}');`).join('\n'),
      );
    });
    return controller;
  }

  it.each([0, 2, 3, 4])(
    '决定6+规则4/5叠加：混合补列 + 无记录新表首批空响应 + 后续手动行，停在第 %i 次请求后冷启动续跑，不漏不重且总批次数准确',
    async stopAt => {
      await seedCompound();
      runtime.settings_ACU.manualUpdateBatchSize = 3;

      if (stopAt === 0) {
        mockCompoundRespond(0);
        const result = await orchestrateManualCatchUp_ACU(['sheet_a', 'sheet_c'], refresh);
        expect(result.success, result.error).toBe(true);
        const actualRequests = host.respond.mock.calls.length;
        // 计划验收：总批次数要等于实际批次数（sheet_a 补列 2 批 + sheet_a 7..12 2 批 + sheet_c 1..12 4 批 = 8 批）
        expect(result.committedBucketCount).toBe(actualRequests);
        expect(frame(12).manualRefillProgress).toMatchObject({
          status: 'complete',
          totalBuckets: actualRequests,
          bucketIndex: actualRequests - 1,
        });
      } else {
        const stop = mockCompoundRespond(stopAt);
        const first = await orchestrateManualCatchUp_ACU(['sheet_a', 'sheet_c'], refresh, { abortController: stop });
        expect(first.outcome, first.error).toBe('stopped');
        expect(first.committedBucketCount).toBe(stopAt - 1);

        // 冷启动核对中间态：手动保留行不能丢，已提交行无重复 row_id
        const partial = await cold(true);
        expect(values(partial.sheet_c)).toContain('手动保留行');
        expect(new Set(rowIds(partial.sheet_c)).size).toBe(rowIds(partial.sheet_c).length);

        // 冷启动后续跑至完成
        host.respond.mockReset();
        mockCompoundRespond(0);
        const resumed = await orchestrateManualCatchUp_ACU(['sheet_a', 'sheet_c'], refresh);
        expect(resumed.success, resumed.error).toBe(true);
        const resumedRequests = host.respond.mock.calls.length;
        expect(resumed.committedBucketCount).toBe(resumedRequests);
        expect(frame(12).manualRefillProgress).toMatchObject({
          status: 'complete',
          totalBuckets: resumedRequests,
          bucketIndex: resumedRequests - 1,
        });
      }

      const final = await cold(true);
      // sheet_a：补列两行值均存在，原列值不变，且 7..12 楼各补一次
      expect(final.sheet_a.content[1]).toEqual(['1', 'A行1', '补1']);
      expect(final.sheet_a.content[2]).toEqual(['2', 'A行2', '补2']);
      for (let f = 7; f <= 12; f++) {
        expect(values(final.sheet_a).filter((v: string) => v === `A新-${f}`)).toHaveLength(1);
      }
      // sheet_c：手动保留行仍在，首批 1..3 空响应不丢后续 4..12 楼，且无重复 row_id
      const cValues = values(final.sheet_c);
      const cIds = rowIds(final.sheet_c);
      expect(cValues).toContain('手动保留行');
      expect(new Set(cIds).size).toBe(cIds.length);
      for (let f = 4; f <= 12; f++) {
        expect(cValues.filter((v: string) => v === `C-${f}`)).toHaveLength(1);
      }
      expect(cValues).toHaveLength(10); // 1 手动行 + 4..12 共 9 行
      // 规则 5：存档第 6 楼无残留更正记录
      expect(frame(6).logEntries).toEqual([]);
      expect(values(final.sheet_b)).toEqual(['B原']);
      expect(history('sheet_a').lastCompletedAiFloor).toBe(12);
      expect(history('sheet_c').lastCompletedAiFloor).toBe(12);
    },
  );

  it('决定5+决定6叠加：无记录新表先有2列手动行、再加第3列，随后从首楼追平跨存档合并，冷启动严格回放不报行宽不匹配且保留手动行', async () => {
    advance(10);
    const a = makeSheet('sheet_a', 'A', 0, false, 1);
    a.content.push(['1', 'A原']);
    const data = { mate, sheet_a: a };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 6 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 5, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold();

    // 第 10 楼引入 2 列空表 sheet_c
    await applyTemplate({
      sheet_a: makeSheet('sheet_a', 'A', 0, false, 1),
      sheet_c: makeSheet('sheet_c', 'C', 1, false, 2),
    });
    await cold();

    // 第 11 楼手动给 sheet_c 写一条 2 列行（filledSheetKeys=[]，不算填表记录）
    advance(11);
    const d11 = await replay();
    d11.sheet_c.content.push(['1', '手动两列行']);
    const save11 = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 10, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 10),
      afterData: d11 as any, strictSave: true,
      filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_c'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_c', rowId: '1', cells: ['1', '手动两列行'] }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_c' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(save11.saved, save11.error).toBe(true);
    await cold();

    // 第 12 楼给 sheet_c 加上第 3 列「备注」（此时 sheet_c 仍无填表记录）
    advance(12);
    await applyTemplate({
      sheet_a: makeSheet('sheet_a', 'A', 0, false, 1),
      sheet_c: makeSheet('sheet_c', 'C', 1, true, 2),
    });
    await cold();
    expect(history('sheet_c').lastTrackedUpdateAiFloor).toBe(0);

    // 一键追平 sheet_c：从首楼 1..12 补齐（3 列结构），跨过存档第 6 楼与第 11 楼的 2 列手动行
    runtime.settings_ACU.manualUpdateBatchSize = 3;
    host.respond.mockImplementation(async ({ floors }) => edit(
      floors.map((n: number) => `insertRow(1,{"0":"C-${n}","1":"备-${n}"})`).join('\n'),
      floors.map((n: number) => `INSERT INTO sheet_c(name, memo) VALUES('C-${n}', '备-${n}');`).join('\n'),
    ));
    const result = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(result.success, result.error).toBe(true);

    const final = await cold(true);
    expect(final.sheet_c.content[0]).toEqual(['row_id', '名称', '备注']);
    expect(values(final.sheet_c)).toContain('手动两列行');
    expect(new Set(rowIds(final.sheet_c)).size).toBe(rowIds(final.sheet_c).length);
    for (let f = 1; f <= 12; f++) {
      expect(values(final.sheet_c).filter((v: string) => v === `C-${f}`)).toHaveLength(1);
    }
    expect(frame(6).logEntries).toEqual([]);
  });
});
