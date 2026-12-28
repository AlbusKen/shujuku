// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import { ensureV2BoundaryCheckpointForRetainedBuffer_ACU, purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import { captureCheckpointVaultForCurrentChat_ACU, recoverLostCheckpointsAfterMessageDeletion_ACU, resetCheckpointVault_ACU } from '../../src/service/chat/checkpoint-delete-guard';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { persistTableMutationLogV2_ACU, writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { executeCardUpdateCore_ACU, orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU, processGroupedRuntimeChunk_ACU, processUpdatesBatch_ACU } from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { rebuildSummaryVectorMirror_ACU } from '../../src/service/vector/summary-vector-mirror-rebuild';
import { resolveSummaryVectorMirrorHead_ACU } from '../../src/service/vector/summary-vector-mirror-resolver';
import { loadSummaryVectorMirrorManifest_ACU } from '../../src/service/vector/summary-vector-mirror-storage';

vi.mock('../../src/data/gateways/vector-embedding-gateway', async original => ({
  ...(await original<typeof import('../../src/data/gateways/vector-embedding-gateway')>()),
  createEmbeddings_ACU: async ({ input }: { input: string[] }) => input.map((_, index) => ({ index, embedding: [index + 1, 2] })),
}));
vi.mock('../../src/service/vector/vector-memory-config', () => ({
  isVectorMemoryEnabled_ACU: () => false,
  getEffectiveSummaryVectorIndexConfig_ACU: () => ({
    embeddingEndpoint: 'https://example.invalid', embeddingApiKey: 'key', embeddingModel: 'model', embeddingDimension: 2,
    summaryIndexChunkSentenceCount: 1, summaryIndexChunkChronicleBySentence: false,
    summaryIndexArchiveMaxConcurrency: 10, summaryIndexArchiveMaxInputChars: 24000, summaryIndexArchiveEmbeddingConcurrency: 1,
  }),
  validateSummaryVectorIndexConfig_ACU: () => ({ valid: true, errors: [] }),
}));
vi.mock('../../src/service/vector/summary-vector-index-archive-service', async original => ({
  ...(await original<typeof import('../../src/service/vector/summary-vector-index-archive-service')>()),
  findSummaryTable_ACU: () => ({ summaryKey: 'sheet_a', table: runtime.currentJsonTableData_ACU!.sheet_a }),
  buildPreparedRows_ACU: (table: any) => ({ rows: table.content.slice(1).map(([rowId, value]: string[]) => ({
    rowId, vectorSourceText: value, vectorSourceHash: value,
  })), skippedRowCount: 0 }),
  buildRowChunkTexts_ACU: (text: string) => [text],
}));
vi.mock('../../src/service/vector/summary-vector-mirror-storage', async original => {
  let manifest: unknown;
  return {
    ...(await original<typeof import('../../src/service/vector/summary-vector-mirror-storage')>()),
    persistSummaryVectorMirrorPackPrepared_ACU: async () => ({ ref: { packHash: 'pack', path: 'pack', chunkCount: 4, byteLength: 32 }, file: { path: 'pack' } }),
    persistSummaryVectorMirrorManifestPrepared_ACU: async ({ rows }: any) => {
      manifest = structuredClone(rows);
      return { ref: { manifestHash: 'manifest', path: 'manifest', byteLength: 32 }, file: { path: 'manifest' } };
    },
    loadSummaryVectorMirrorManifest_ACU: async () => manifest,
    finalizeSummaryVectorMirrorFiles_ACU: vi.fn(),
  };
});
vi.mock('../../src/service/vector/summary-vector-index-chat-deletion-gc', () => ({ runScopedRetentionGcAfterFlush_ACU: vi.fn().mockResolvedValue(undefined) }));

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'n3v-audit', template: '', respond: vi.fn(), save: vi.fn() }));
vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async (chat: any[]) => ({ floors: chat.map(m => String(m.mes)), messages: [{ role: 'user', content: '填表' }] }),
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
  updateReadableLorebookEntry_ACU: vi.fn().mockResolvedValue(undefined),
  refreshMergedDataAndNotify_ACU: async () => refresh(),
}));

const disk = `tests/integration/.n3v-audit-${process.pid}.json`;
const writeDisk = () => writeFileSync(disk, JSON.stringify(host.chat));
const frameAt = (index: number) => host.chat[index]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const progressOf = (sheetKey: string) => resolveTableHistoryStateFromChat_ACU(host.chat, {
  sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
});

function makeSheet(
  name: 'A' | 'B' | 'C',
  opts: { extra?: boolean; groupId?: number; updateFrequency?: number; batchSize?: number; skipFloors?: number } = {},
) {
  const uid = `sheet_${name.toLowerCase()}`;
  const orderNo = name === 'A' ? 0 : (name === 'B' ? 1 : 2);
  const extra = Boolean(opts.extra);
  return {
    name,
    uid,
    orderNo,
    content: [['row_id', '名称', ...(extra ? ['备注'] : [])]],
    sourceData: {
      note: '',
      initNode: '',
      deleteNode: '',
      updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT${extra ? ',' : ''} -- 名称\n${extra ? " memo TEXT DEFAULT '待补' -- 备注\n" : ''});`,
    },
    updateConfig: {
      groupId: opts.groupId ?? (orderNo + 1),
      updateFrequency: opts.updateFrequency ?? 2,
      batchSize: opts.batchSize ?? 2,
      skipFloors: opts.skipFloors ?? 0,
      contextDepth: 10,
    },
    exportConfig: {},
  };
}

async function refresh(skipSnapshotCache = false) {
  const state = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false,
    backgroundFixation: 'skip',
    skipSnapshotCache,
    compatibilityMode: 'disabled',
  });
  expect(state).not.toBeNull();
  runtime._set_currentJsonTableData_ACU(state!.data);
  return state!;
}

describe.each(['native', 'sqlite'] as const)('N3 独立复核探针 (%s)', mode => {
  const edit = (nativeCmd: string, sqlCmd: string) => `<tableEdit><!--\n${mode === 'sqlite' ? sqlCmd : nativeCmd}\n--></tableEdit>`;

  async function cold() {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = JSON.parse(readFileSync(disk, 'utf8'));
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    const replay = await refresh(true);
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    return replay.data as Record<string, any>;
  }

  function makeMsgs(count: number) {
    return Array.from({ length: count }, (_, i) => ({
      is_user: false,
      mes: `M${i + 1}`,
      swipes: [`M${i + 1}`],
      swipe_id: 0,
    }));
  }

  async function runAuto() {
    const plan = buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, '');
    return executeAutoUpdatePlan_ACU(plan, runtime.settings_ACU, vi.fn(), {
      processUpdates: (indices: number[], type: string, options: any) => processUpdatesBatch_ACU(
        indices,
        type,
        options,
        (messages, index, kind, silent, targetKeys, request, progress, abort) =>
          executeCardUpdateCore_ACU(messages, index, false, kind, silent, targetKeys, request, abort ?? new AbortController(), progress),
      ),
      processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      loadAllChatMessages: async () => host.chat,
      purgeOldLayerData: async () => {},
      refreshData: () => refresh(false),
    } as any);
  }

  async function deleteMessageAt(index: number) {
    captureCheckpointVaultForCurrentChat_ACU(host.chat);
    host.chat.splice(index, 1);
    writeDisk();
    const rec = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    await refresh(true);
    return rec;
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = makeMsgs(5);
    host.save.mockReset().mockImplementation(async () => writeDisk());
    host.respond.mockReset();
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode,
      dataIsolationEnabled: false,
      vectorMemoryEnabled: false,
      tableMaxRetries: 1,
      retainRecentLayers: 0,
      manualUpdateBatchSize: 2,
      manualUpdateContextDepth: 20,
      maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0,
      skipUpdateFloors: 0,
      tableApiPreset: '',
      tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
  });

  afterEach(() => {
    resetCheckpointVault_ACU();
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
  });

  // ============================================================
  // A 组：没有候选归档时删除或重新生成最新层（只有一个回复，没滑过）
  // ============================================================

  it.each(['删除', '重新生成'])('A-1 无候选归档：单批范围跨过存档层追平（无中间结构边界），%s最新层后整批消失且再追平不漏不重', async action => {
    // 存档在第 3 楼 (index=2)，表 B 初始已在存档中但进度为 0；单批 batchSize=5 跨过存档层覆盖 1..5 楼
    const mate = { type: 'chatSheets', version: 1 };
    const baseData = { mate, sheet_a: makeSheet('A'), sheet_b: makeSheet('B') };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '初始A']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 3 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 2, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    runtime.settings_ACU.manualUpdateBatchSize = 5;
    host.respond.mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_b(name) VALUES('B_${f}');`
        : `insertRow(1,{"0":"B_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });

    const catchup1 = await orchestrateManualCatchUp_ACU(['sheet_b'], () => refresh(true));
    expect(catchup1.success, catchup1.error).toBe(true);
    expect(host.respond.mock.calls.map(([arg]) => arg.floors)).toEqual([['M1', 'M2', 'M3', 'M4', 'M5']]);
    expect((await cold()).sheet_b.content.slice(1).map((r: string[]) => r[1])).toEqual(['B_M1', 'B_M2', 'B_M3', 'B_M4', 'B_M5']);
    expect(progressOf('sheet_b').lastTrackedUpdateAiFloor).toBe(5);
    expect(host.chat[4].TavernDB_ACU_NativeSwipeState?.['']?.entries).toBeUndefined();

    await deleteMessageAt(4);
    if (action === '重新生成') {
      host.chat.push({ is_user: false, mes: 'M5_regen', swipes: ['M5_regen'], swipe_id: 0 });
      writeDisk();
    }
    const afterDelete = await cold();
    expect(afterDelete.sheet_b.content.slice(1)).toEqual([]);
    expect(progressOf('sheet_b').lastTrackedUpdateAiFloor).toBe(0);

    host.respond.mockClear();
    const catchup2 = await orchestrateManualCatchUp_ACU(['sheet_b'], () => refresh(true));
    expect(catchup2.success, catchup2.error).toBe(true);
    const expectedFloors = action === '删除' ? ['M1', 'M2', 'M3', 'M4'] : ['M1', 'M2', 'M3', 'M4', 'M5_regen'];
    expect(host.respond.mock.calls.map(([arg]) => arg.floors)).toEqual([expectedFloors]);
    expect((await cold()).sheet_b.content.slice(1).map((r: string[]) => r[1])).toEqual(expectedFloors.map(f => `B_${f}`));
    expect(progressOf('sheet_b').lastTrackedUpdateAiFloor).toBe(host.chat.length);
  });

  it.each(['删除', '重新生成'])('A-2 无候选归档（真实自动填表路径）：同一最新层既写存档层更正（skipFloors补新列）又写最新层普通行，%s最新层后更正残留', async action => {
    // 存档在第 5 楼 (index=4)，第 6 楼 (index=5) 给表 A 加新列「备注」；
    // 表 A: skipFloors=3, updateFrequency=2 -> 第 7 楼 (index=6) 触发自动补新列，recent=[2,3] 批末 index=3 < root(4)，写成存档层更正！
    // 表 B: skipFloors=0, updateFrequency=2 -> 同一轮第 7 楼自动填表写普通行到最新层 index=6！
    host.chat = makeMsgs(6);
    runtime._set_allChatMessages_ACU(host.chat);
    const mate = { type: 'chatSheets', version: 1 };
    const sheetA0 = makeSheet('A', { groupId: 1, updateFrequency: 2, batchSize: 2, skipFloors: 3 });
    const sheetB0 = makeSheet('B', { groupId: 2, updateFrequency: 2, batchSize: 2, skipFloors: 0 });
    const baseData = { mate, sheet_a: sheetA0, sheet_b: sheetB0 };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '原A']);
    baseData.sheet_b.content.push(['1', '原B']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 5 }, sheet_b: { lastFilledAiFloor: 5 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 4, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    // 第 6 楼给表 A 加列「备注」
    const addedCol = await applyChatTemplateSnapshotWithReconciliation_ACU(
      JSON.stringify({
        mate,
        sheet_a: makeSheet('A', { extra: true, groupId: 1, updateFrequency: 2, batchSize: 2, skipFloors: 3 }),
        sheet_b: makeSheet('B', { groupId: 2, updateFrequency: 2, batchSize: 2, skipFloors: 0 }),
      }),
      { presetName: '加备注列', dataMode: 'seed', destructiveChangeConfirmed: true },
    );
    expect(addedCol.saved, addedCol.error).toBe(true);
    await cold();

    // 追加第 7 楼（只有一个回复，从未滑过）
    host.chat.push({ is_user: false, mes: 'M7', swipes: ['M7'], swipe_id: 0 });
    writeDisk();
    await cold();

    host.respond.mockImplementation(async ({ floors }) => {
      if (floors.includes('M7')) {
        return edit(
          `insertRow(1,{"0":"新B_M6"})\ninsertRow(1,{"0":"新B_M7"})`,
          `INSERT INTO sheet_b(name) VALUES('新B_M6');\nINSERT INTO sheet_b(name) VALUES('新B_M7');`,
        );
      }
      return edit(
        `updateRow(0,0,{"1":"第7楼补的备注"})`,
        `UPDATE sheet_a SET memo='第7楼补的备注' WHERE row_id=1;`,
      );
    });

    const autoRes = await runAuto();
    expect(autoRes.success, autoRes.error).toBe(true);
    const filled = await cold();
    expect(filled.sheet_a.content[1][2]).toBe('第7楼补的备注');
    expect(filled.sheet_b.content.slice(1).map((r: string[]) => r[1])).toEqual(['原B', '新B_M6', '新B_M7']);
    expect(frameAt(4).logEntries.some((e: any) => e.ownerMessageIndex === 3)).toBe(true);
    expect(frameAt(6).logEntries.length).toBeGreaterThan(0);
    expect(host.chat[6].TavernDB_ACU_NativeSwipeState?.['']?.entries).toBeUndefined();

    await deleteMessageAt(6);
    if (action === '重新生成') {
      host.chat.push({ is_user: false, mes: 'M7_regen', swipes: ['M7_regen'], swipe_id: 0 });
      writeDisk();
    }
    const afterDel = await cold();
    expect(afterDel.sheet_b.content.slice(1).map((r: string[]) => r[1])).toEqual(['原B']);
    expect(progressOf('sheet_b').lastCompletedAiFloor).toBe(5);
    // 探针：期望属于这一批的存档层更正也一起撤销（实际会残留）
    expect(afterDel.sheet_a.content[1][2]).not.toBe('第7楼补的备注');
  });

  it.each(['删除', '重新生成'])('A-3 无候选归档（对照 n3b-tail 手工更正+自动填表，去掉 register）：%s最新层后更正残留', async action => {
    const mate = { type: 'chatSheets', version: 1 };
    const baseData = { mate, sheet_a: makeSheet('A', { groupId: 1, updateFrequency: 2, batchSize: 2 }) };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '原值']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 3 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 2, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    // 手工写一条存档层更正（与 n3b-tail.test.ts:correct 相同），未建立多候选 SwipeArchiveV2
    const data = JSON.parse(JSON.stringify(runtime.currentJsonTableData_ACU));
    data.sheet_a.content[1] = ['1', '本批更正'];
    const saved = await persistTableMutationLogV2_ACU({
      source: 'auto_fill',
      targetMessageIndex: 1,
      targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 1),
      afterData: data,
      strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', '本批更正'] }],
      filledSheetKeys: ['sheet_a'],
      candidateChangedSheetKeys: ['sheet_a'],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: vi.fn(), runCommit: async task => task() },
    });
    expect(saved.saved, saved.error).toBe(true);
    await cold();

    host.respond.mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_a(name) VALUES('填_${f}');`
        : `insertRow(0,{"0":"填_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
    expect((await runAuto()).success).toBe(true);
    expect((await cold()).sheet_a.content.slice(1).map((r: string[]) => r[1])).toEqual(['本批更正', '填_M4', '填_M5']);

    await deleteMessageAt(4);
    if (action === '重新生成') {
      host.chat.push({ is_user: false, mes: 'M5_regen', swipes: ['M5_regen'], swipe_id: 0 });
      writeDisk();
    }
    const afterDel = await cold();
    expect(afterDel.sheet_a.content.slice(1).map((r: string[]) => r[1])).toEqual(['原值']);
  });

  // ============================================================
  // B 组：删掉中间层后的进度
  // ============================================================

  it('B-1 删掉存档后、最新层前的中间层：进度对齐、自动填表不跳层不重填、一键追平准确', async () => {
    const mate = { type: 'chatSheets', version: 1 };
    const baseData = { mate, sheet_a: makeSheet('A', { groupId: 1, updateFrequency: 2, batchSize: 2 }) };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '存档A']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 3 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 2, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    host.respond.mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_a(name) VALUES('填_${f}');`
        : `insertRow(0,{"0":"填_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });

    expect((await runAuto()).success).toBe(true);
    expect(progressOf('sheet_a').lastCompletedAiFloor).toBe(5);

    host.chat.push({ is_user: false, mes: 'M6', swipes: ['M6'], swipe_id: 0 });
    writeDisk();
    await cold();

    // 删除中间层 M4 (index=3)
    await deleteMessageAt(3);
    await cold();
    expect(progressOf('sheet_a').lastCompletedAiFloor).toBe(4);

    host.chat.push({ is_user: false, mes: 'M7', swipes: ['M7'], swipe_id: 0 });
    writeDisk();
    await cold();
    host.respond.mockClear();
    expect((await runAuto()).success).toBe(true);
    expect(host.respond.mock.calls.map(([arg]) => arg.floors)).toEqual([['M6', 'M7']]);
    expect(progressOf('sheet_a').lastCompletedAiFloor).toBe(6);

    host.chat.push({ is_user: false, mes: 'M8', swipes: ['M8'], swipe_id: 0 });
    writeDisk();
    await cold();
    host.respond.mockClear();
    const cu = await orchestrateManualCatchUp_ACU(['sheet_a'], () => refresh(true));
    expect(cu.success, cu.error).toBe(true);
    expect(host.respond.mock.calls.map(([arg]) => arg.floors)).toEqual([['M8']]);
    expect((await cold()).sheet_a.content.slice(1).map((r: string[]) => r[1])).toEqual(['存档A', '填_M4', '填_M5', '填_M6', '填_M7', '填_M8']);
  });

  it('B-2 删掉存档层之前的中间层：对照普通批次与存档层更正的进度偏移', async () => {
    host.chat = makeMsgs(7);
    runtime._set_allChatMessages_ACU(host.chat);
    const mate = { type: 'chatSheets', version: 1 };
    const baseData = { mate, sheet_a: makeSheet('A', { groupId: 1, updateFrequency: 2, batchSize: 2 }) };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '存档A']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 5 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 4, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    const added = await applyChatTemplateSnapshotWithReconciliation_ACU(
      JSON.stringify({ mate, sheet_a: makeSheet('A'), sheet_b: makeSheet('B') }),
      { presetName: '加表B', dataMode: 'seed', destructiveChangeConfirmed: true },
    );
    expect(added.saved, added.error).toBe(true);
    await cold();

    host.respond.mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_a(name) VALUES('A_${f}');`
        : `insertRow(0,{"0":"A_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
    expect((await runAuto()).success).toBe(true);
    expect(progressOf('sheet_a').lastCompletedAiFloor).toBe(7);

    host.respond.mockReset().mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_b(name) VALUES('B_${f}');`
        : `insertRow(1,{"0":"B_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
    const partial = await orchestrateManualUpdate_ACU(['sheet_b'], processUpdates_ACU, () => refresh(true), {
      clearBeforeUpdate: true,
      onProgress: e => {
        if (e.phase === 'preparing' && host.respond.mock.calls.length === 1) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    runtime._set_wasStoppedByUser_ACU(false);
    expect(partial.success).toBe(false);
    await cold();
    expect(frameAt(4).logEntries.map((e: any) => ({ owner: e.ownerMessageIndex, aiFloor: e.aiFloor }))).toEqual([{ owner: 1, aiFloor: 2 }]);

    // 删除存档层之前的中间层 M1 (index=0)
    await deleteMessageAt(0);
    await cold();
    // 表 A 普通批次跟随前移到 6（对齐总楼层 6）
    expect(progressOf('sheet_a').lastCompletedAiFloor).toBe(6);
    // 表 B 存档层更正仍为存死的 2（未跟随 M2 前移到 1），追平跳过 M3
    expect(progressOf('sheet_b').lastTrackedUpdateAiFloor).toBe(2);
    host.respond.mockClear();
    const cuB = await orchestrateManualCatchUp_ACU(['sheet_b'], () => refresh(true));
    expect(cuB.success, cuB.error).toBe(true);
    expect(host.respond.mock.calls.flatMap(([arg]) => arg.floors)).toEqual(['M4', 'M5', 'M6', 'M7']);
  });

  it('B-3a 删掉存档层本身（scheduleSummary 存档 + 更正）：存档吸收更正并前移，各表数据与进度保持一致', async () => {
    host.chat = makeMsgs(7);
    runtime._set_allChatMessages_ACU(host.chat);
    const mate = { type: 'chatSheets', version: 1 };
    const baseData = { mate, sheet_a: makeSheet('A') };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '存档A']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 5 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 4, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    const added = await applyChatTemplateSnapshotWithReconciliation_ACU(
      JSON.stringify({ mate, sheet_a: makeSheet('A'), sheet_b: makeSheet('B') }),
      { presetName: '加表B', dataMode: 'seed', destructiveChangeConfirmed: true },
    );
    expect(added.saved, added.error).toBe(true);
    await cold();

    host.respond.mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_b(name) VALUES('B_${f}');`
        : `insertRow(1,{"0":"B_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
    await orchestrateManualUpdate_ACU(['sheet_b'], processUpdates_ACU, () => refresh(true), {
      clearBeforeUpdate: true,
      onProgress: e => {
        if (e.phase === 'preparing' && host.respond.mock.calls.length === 1) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    runtime._set_wasStoppedByUser_ACU(false);
    const before = await cold();
    expect([progressOf('sheet_a').lastCompletedAiFloor, progressOf('sheet_b').lastTrackedUpdateAiFloor]).toEqual([5, 2]);

    const rec = await deleteMessageAt(4);
    expect(rec.recovered, rec.error).toBe(true);
    const after = await cold();
    expect(after.sheet_a.content).toEqual(before.sheet_a.content);
    expect(after.sheet_b.content).toEqual(before.sheet_b.content);
    expect([progressOf('sheet_a').lastCompletedAiFloor, progressOf('sheet_b').lastTrackedUpdateAiFloor]).toEqual([5, 2]);
  });

  it('B-3b 删掉存档层本身（首次填表 init checkpoint.event 存档 + 更正）：其他表进度被抬高到嫁接目标层', async () => {
    host.chat = makeMsgs(3);
    runtime._set_allChatMessages_ACU(host.chat);
    const mate = { type: 'chatSheets', version: 1 };
    const sheetA = makeSheet('A', { groupId: 1, updateFrequency: 2, batchSize: 3 });
    host.template = JSON.stringify({ mate, sheet_a: sheetA });
    _set_TABLE_TEMPLATE_ACU(host.template);
    runtime._set_currentJsonTableData_ACU(JSON.parse(host.template));
    host.respond.mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_a(name) VALUES('A_${f}');`
        : `insertRow(0,{"0":"A_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
    expect((await runAuto()).success).toBe(true);
    await cold();
    expect(frameAt(2).checkpoint.reason).toBe('init');
    expect(progressOf('sheet_a').lastCompletedAiFloor).toBe(3);

    for (let i = 4; i <= 8; i++) host.chat.push({ is_user: false, mes: `M${i}`, swipes: [`M${i}`], swipe_id: 0 });
    writeDisk();
    await cold();
    const added = await applyChatTemplateSnapshotWithReconciliation_ACU(
      JSON.stringify({ mate, sheet_a: sheetA, sheet_b: makeSheet('B') }),
      { presetName: '加表B', dataMode: 'seed', destructiveChangeConfirmed: true },
    );
    expect(added.saved, added.error).toBe(true);
    await cold();

    host.respond.mockReset().mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_b(name) VALUES('B_${f}');`
        : `insertRow(1,{"0":"B_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
    await orchestrateManualUpdate_ACU(['sheet_b'], processUpdates_ACU, () => refresh(true), {
      clearBeforeUpdate: true,
      onProgress: e => {
        if (e.phase === 'preparing' && host.respond.mock.calls.length === 1) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    runtime._set_wasStoppedByUser_ACU(false);
    await cold();
    expect([progressOf('sheet_a').lastCompletedAiFloor, progressOf('sheet_b').lastTrackedUpdateAiFloor]).toEqual([3, 2]);

    const rec = await deleteMessageAt(2);
    expect(rec.recovered, rec.error).toBe(true);
    await cold();
    expect(progressOf('sheet_a').lastCompletedAiFloor).toBeLessThanOrEqual(3);
    expect(progressOf('sheet_b').lastTrackedUpdateAiFloor).toBe(2);
  });

  // ============================================================
  // C 组：压缩、删楼保护、向量重建、前缀快照
  // ============================================================

  it('C-1 压缩吸收更正且降级旧存档不抬高未填表进度（含 purge 清理）', async () => {
    host.chat = makeMsgs(60);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime.settings_ACU.manualUpdateContextDepth = 60;
    const mate = { type: 'chatSheets', version: 1 };
    const baseData = { mate, sheet_a: makeSheet('A', { groupId: 1, updateFrequency: 2, batchSize: 2 }) };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '保留A']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 4 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 5, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    // 在第 60 楼加入表 B
    const added = await applyChatTemplateSnapshotWithReconciliation_ACU(
      JSON.stringify({ mate, sheet_a: makeSheet('A'), sheet_b: makeSheet('B') }),
      { presetName: '加表B', dataMode: 'seed', destructiveChangeConfirmed: true },
    );
    expect(added.saved, added.error).toBe(true);
    await cold();

    // 表 B 停在第 2 楼，产生存档层更正
    host.respond.mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_b(name) VALUES('B_${f}');`
        : `insertRow(1,{"0":"B_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
    await orchestrateManualUpdate_ACU(['sheet_b'], processUpdates_ACU, () => refresh(true), {
      clearBeforeUpdate: true,
      onProgress: e => {
        if (e.phase === 'preparing' && host.respond.mock.calls.length === 1) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    runtime._set_wasStoppedByUser_ACU(false);
    const before = await cold();
    expect([progressOf('sheet_a').lastCompletedAiFloor, progressOf('sheet_b').lastTrackedUpdateAiFloor]).toEqual([4, 2]);

    // 压缩到最后 10 层 -> anchorIndex=50，旧存档 index=5 降级
    runtime.settings_ACU.retainRecentLayers = 10;
    const compacted = await ensureV2BoundaryCheckpointForRetainedBuffer_ACU();
    expect(compacted, compacted.error).toMatchObject({ success: true, changed: true });
    const afterBoundary = await cold();
    expect(afterBoundary.sheet_a.content).toEqual(before.sheet_a.content);
    expect(afterBoundary.sheet_b.content).toEqual(before.sheet_b.content);
    expect(frameAt(5).checkpoint).toBeUndefined();
    expect(frameAt(5).logEntries.some((e: any) => e.ownerMessageIndex !== undefined)).toBe(false);
    expect([progressOf('sheet_a').lastCompletedAiFloor, progressOf('sheet_b').lastTrackedUpdateAiFloor]).toEqual([4, 2]);

    await purgeOldLayerData_ACU();
    const afterPurge = await cold();
    expect(afterPurge.sheet_a.content).toEqual(before.sheet_a.content);
    expect(afterPurge.sheet_b.content).toEqual(before.sheet_b.content);
    expect([progressOf('sheet_a').lastCompletedAiFloor, progressOf('sheet_b').lastTrackedUpdateAiFloor]).toEqual([4, 2]);
  });

  it('C-2 删楼保护挪存档（含普通表 + 更正表 + 隐藏表）：删存档层后各表读出与删前一致', async () => {
    host.chat = makeMsgs(8);
    runtime._set_allChatMessages_ACU(host.chat);
    const mate = { type: 'chatSheets', version: 1 };
    const baseData = { mate, sheet_a: makeSheet('A'), sheet_c: makeSheet('C') };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '存档A']);
    baseData.sheet_c.content.push(['1', '待隐藏C']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 4 }, sheet_c: { lastFilledAiFloor: 4 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 3, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    // 第 8 楼隐藏 C、加入 B
    const switched = await applyChatTemplateSnapshotWithReconciliation_ACU(
      JSON.stringify({ mate, sheet_a: makeSheet('A'), sheet_b: makeSheet('B') }),
      { presetName: '隐藏C加B', dataMode: 'seed', destructiveChangeConfirmed: true },
    );
    expect(switched.saved, switched.error).toBe(true);
    await cold();

    host.respond.mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_b(name) VALUES('B_${f}');`
        : `insertRow(1,{"0":"B_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
    await orchestrateManualUpdate_ACU(['sheet_b'], processUpdates_ACU, () => refresh(true), {
      clearBeforeUpdate: true,
      onProgress: e => {
        if (e.phase === 'preparing' && host.respond.mock.calls.length === 1) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    runtime._set_wasStoppedByUser_ACU(false);
    const before = await cold();

    const rec = await deleteMessageAt(3);
    expect(rec.recovered, rec.error).toBe(true);
    const after = await cold();
    expect(after.sheet_a.content).toEqual(before.sheet_a.content);
    expect(after.sheet_b.content).toEqual(before.sheet_b.content);
    expect(after.sheet_c).toBeUndefined();
  });

  it('C-3a 向量重建（非空存档 + 存档后新增行）后删末楼，向量不残留且冷启动一致', async () => {
    const mate = { type: 'chatSheets', version: 1 };
    const baseData = { mate, sheet_a: makeSheet('A', { groupId: 1, updateFrequency: 2, batchSize: 2 }) };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '纪要1']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 3 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 2, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    host.respond.mockResolvedValue(edit(
      `insertRow(0,{"0":"纪要2"})\ninsertRow(0,{"0":"纪要3"})`,
      `INSERT INTO sheet_a(name) VALUES('纪要2');\nINSERT INTO sheet_a(name) VALUES('纪要3');`,
    ));
    expect((await runAuto()).success).toBe(true);
    await cold();

    const built = await rebuildSummaryVectorMirror_ACU({ reason: 'initial' });
    expect(built.success, built.errors.join(';')).toBe(true);

    const checkVectorMatchesTable = async () => {
      const data = await cold();
      const head = await resolveSummaryVectorMirrorHead_ACU({
        chat: host.chat,
        isolationKey: '',
        sourceTableKey: 'sheet_a',
        loadManifest: ref => loadSummaryVectorMirrorManifest_ACU(ref),
      });
      expect(head.status).toBe('ok');
      expect([...head.head.keys()].sort()).toEqual(data.sheet_a.content.slice(1).map((r: string[]) => r[0]).sort());
    };

    await checkVectorMatchesTable();
    await deleteMessageAt(4);
    await checkVectorMatchesTable();
  });

  it('C-3b 向量重建边界（存档行被末楼删除并新增新行）：删末楼后旧行恢复但向量未保留旧行', async () => {
    const mate = { type: 'chatSheets', version: 1 };
    const baseData = { mate, sheet_a: makeSheet('A', { groupId: 1, updateFrequency: 2, batchSize: 2 }) };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '纪要1']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 3 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 2, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    host.respond.mockResolvedValue(edit(
      `deleteRow(0,0)\ninsertRow(0,{"0":"纪要新"})`,
      `DELETE FROM sheet_a WHERE row_id=1;\nINSERT INTO sheet_a(name) VALUES('纪要新');`,
    ));
    expect((await runAuto()).success).toBe(true);
    await cold();

    const built = await rebuildSummaryVectorMirror_ACU({ reason: 'initial' });
    expect(built.success, built.errors.join(';')).toBe(true);

    await deleteMessageAt(4);
    const data = await cold();
    const head = await resolveSummaryVectorMirrorHead_ACU({
      chat: host.chat,
      isolationKey: '',
      sourceTableKey: 'sheet_a',
      loadManifest: ref => loadSummaryVectorMirrorManifest_ACU(ref),
    });
    expect(head.status).toBe('ok');
    expect([...head.head.keys()].sort()).toEqual(data.sheet_a.content.slice(1).map((r: string[]) => r[0]).sort());
  });

  it('C-4 前缀快照缓存：不手动清缓存，删最新层/删中间层/重新生成后不会读到旧结果', async () => {
    const mate = { type: 'chatSheets', version: 1 };
    const baseData = { mate, sheet_a: makeSheet('A', { groupId: 1, updateFrequency: 2, batchSize: 2 }) };
    host.template = JSON.stringify(baseData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    baseData.sheet_a.content.push(['1', '初始']);
    const cp = buildCanonicalFullCheckpoint_ACU({
      data: baseData as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 3 } },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 2, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    host.respond.mockImplementation(async ({ floors }) => {
      const lines = floors.map((f: string) => mode === 'sqlite'
        ? `INSERT INTO sheet_a(name) VALUES('填_${f}');`
        : `insertRow(0,{"0":"填_${f}"})`);
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
    expect((await runAuto()).success).toBe(true);
    const warm1 = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
      updateRuntimeState: false, backgroundFixation: 'skip',
    });
    expect(warm1!.data.sheet_a.content.slice(1).map((r: string[]) => r[1])).toEqual(['初始', '填_M4', '填_M5']);

    captureCheckpointVaultForCurrentChat_ACU(host.chat);
    host.chat.pop();
    writeDisk();
    await recoverLostCheckpointsAfterMessageDeletion_ACU();
    const afterDelete = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
      updateRuntimeState: false, backgroundFixation: 'skip',
    });
    expect(afterDelete!.data.sheet_a.content.slice(1).map((r: string[]) => r[1])).toEqual(['初始']);

    host.chat.push({ is_user: false, mes: 'M5_new', swipes: ['M5_new'], swipe_id: 0 });
    writeDisk();
    runtime._set_currentJsonTableData_ACU(afterDelete!.data);
    expect((await runAuto()).success).toBe(true);
    const afterRegen = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
      updateRuntimeState: false, backgroundFixation: 'skip',
    });
    expect(afterRegen!.data.sheet_a.content.slice(1).map((r: string[]) => r[1])).toEqual(['初始', '填_M4', '填_M5_new']);

    host.chat.splice(3, 1);
    writeDisk();
    const afterMidDel = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
      updateRuntimeState: false, backgroundFixation: 'skip',
    });
    expect(afterMidDel!.data.sheet_a.content.slice(1).map((r: string[]) => r[1])).toEqual(['初始', '填_M4', '填_M5_new']);
    expect(progressOf('sheet_a').lastCompletedAiFloor).toBe(4);
  });
});
