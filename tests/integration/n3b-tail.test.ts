// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import { captureCheckpointVaultForCurrentChat_ACU, recoverLostCheckpointsAfterMessageDeletion_ACU, resetCheckpointVault_ACU } from '../../src/service/chat/checkpoint-delete-guard';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { captureNativeSwipeTableIntent_ACU, registerNativeSwipeTableCandidate_ACU, restoreNativeSwipeTableCandidate_ACU } from '../../src/service/table/native-swipe-table';
import { persistTableMutationLogV2_ACU, writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU, processGroupedRuntimeChunk_ACU } from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { rebuildSummaryVectorMirror_ACU, snapshotSummaryVectorMirrorExcludingRows_ACU, publishSummaryVectorMirrorRowRemovalSnapshot_ACU } from '../../src/service/vector/summary-vector-mirror-rebuild';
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
    persistSummaryVectorMirrorPackPrepared_ACU: async () => ({ ref: { packHash: 'pack', path: 'pack', chunkCount: 3, byteLength: 24 }, file: { path: 'pack' } }),
    persistSummaryVectorMirrorManifestPrepared_ACU: async ({ rows }: any) => {
      manifest = structuredClone(rows);
      return { ref: { manifestHash: 'manifest', path: 'manifest', byteLength: 24 }, file: { path: 'manifest' } };
    },
    loadSummaryVectorMirrorManifest_ACU: async () => manifest,
    finalizeSummaryVectorMirrorFiles_ACU: vi.fn(),
  };
});
vi.mock('../../src/service/vector/summary-vector-index-chat-deletion-gc', () => ({ runScopedRetentionGcAfterFlush_ACU: vi.fn().mockResolvedValue(undefined) }));

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'n3b-tail', template: '', respond: vi.fn(), save: vi.fn() }));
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
  getChatArray_ACU: () => host.chat, getCurrentChatId_ACU: () => host.id,
  saveChatToHostStrict_ACU: host.save, saveChatToHostCoalesced_ACU: host.save, saveChatToHost_ACU: host.save,
}));
vi.mock('../../src/data/repositories/profile-repo', async original => ({
  ...(await original<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));
vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: async () => host.chat, getCombinedWorldbookContent_ACU: async () => '',
  updateReadableLorebookEntry_ACU: vi.fn(), refreshMergedDataAndNotify_ACU: async () => refresh(),
}));

const disk = `tests/integration/.n3b-tail-${process.pid}.json`;
const write = () => writeFileSync(disk, JSON.stringify(host.chat));
const frame = (index: number) => host.chat[index]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const scope = { chatKey: host.id, isolationKey: '', isCurrent: () => true };
const history = () => resolveTableHistoryStateFromChat_ACU(host.chat, {
  sheetKey: 'sheet_a', isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
});
async function refresh() {
  const replay = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
  expect(replay?.baseKind).toBe('full_checkpoint');
  runtime._set_currentJsonTableData_ACU(replay!.data);
}
async function register(body: string) {
  const index = host.chat.length - 1;
  const tail = host.chat[index];
  tail.swipe_id = tail.swipes.length;
  const intent = captureNativeSwipeTableIntent_ACU(host.chat, index);
  expect(intent).not.toBeNull();
  tail.swipes.push(body);
  tail.mes = body;
  return registerNativeSwipeTableCandidate_ACU(scope, intent!);
}
async function correct(value: string) {
  const data = JSON.parse(JSON.stringify(runtime.currentJsonTableData_ACU));
  const cells = ['1', value];
  data.sheet_a.content[1] = cells;
  const result = await persistTableMutationLogV2_ACU({
    source: 'auto_fill', targetMessageIndex: 1, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 1),
    afterData: data, strictSave: true, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells }],
    filledSheetKeys: ['sheet_a'], candidateChangedSheetKeys: ['sheet_a'],
    transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: vi.fn(), runCommit: async task => task() },
  });
  expect(result.saved, result.error).toBe(true);
  expect(frame(2).logEntries.at(-1).ownerMessageIndex).toBe(1);
}

describe.each(['native', 'sqlite'] as const)('末楼批次 %s', mode => {
  async function cold() {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = JSON.parse(readFileSync(disk, 'utf8'));
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    return runtime.currentJsonTableData_ACU!.sheet_a.content.slice(1).map((row: string[]) => row[1]);
  }
  beforeEach(async () => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = Array.from({ length: 5 }, (_, i) => ({ is_user: false, mes: String(i + 1) }));
    Object.assign(host.chat[4], { swipes: ['5'], swipe_id: 0 });
    host.save.mockReset().mockImplementation(async () => write());
    host.respond.mockReset().mockImplementation(async ({ floors }) => `<tableEdit><!--\n${floors.map((n: number) => mode === 'sqlite'
      ? `INSERT INTO sheet_a(name) VALUES('填${n}');` : `insertRow(0,{"0":"填${n}"})`).join('\n')}\n--></tableEdit>`);
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, vectorMemoryEnabled: false, tableMaxRetries: 1,
      manualUpdateBatchSize: 2, manualUpdateContextDepth: 1, maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, tableApiPreset: '', tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
    const data = { mate: { type: 'chatSheets', version: 1 }, sheet_a: {
      name: 'A', uid: 'sheet_a', orderNo: 0, content: [['row_id', '名称']],
      sourceData: { ddl: 'CREATE TABLE sheet_a (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);' },
      updateConfig: { groupId: 1, updateFrequency: 2, batchSize: 2, skipFloors: 0, contextDepth: 5 }, exportConfig: {},
    } };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    data.sheet_a.content.push(['1', '原值']);
    const created = buildCanonicalFullCheckpoint_ACU({ data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 3 } },
    });
    if (!created.checkpoint) throw Error(created.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 2, isolationKey: '', checkpoint: created.checkpoint });
    write();
    await cold();
  });
  afterEach(() => {
    resetCheckpointVault_ACU();
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
  });
  const auto = () => executeAutoUpdatePlan_ACU(
    buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, ''), runtime.settings_ACU, vi.fn(), {
      processUpdates: processUpdates_ACU, processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      loadAllChatMessages: vi.fn(), purgeOldLayerData: vi.fn(), refreshData: refresh,
    });
  async function removeTail() {
    captureCheckpointVaultForCurrentChat_ACU(host.chat);
    host.chat.pop();
    write();
    await recoverLostCheckpointsAfterMessageDeletion_ACU();
    await refresh();
  }
  it.each(['删除', '重新生成'])('%s后只撤回当前候选的更正和整批行，冷启动再追平', async action => {
    await correct('先前更正');
    expect(await cold()).toEqual(['先前更正']);
    expect(await register('05')).toBe('registered');
    await correct('候选更正');
    expect(await cold()).toEqual(['候选更正']);
    expect((await auto()).success).toBe(true);
    expect(await cold()).toEqual(['候选更正', '填4', '填5']);
    expect(history().lastCompletedAiFloor).toBe(5);
    await removeTail();
    expect(runtime.currentJsonTableData_ACU!.sheet_a.content.slice(1)).toEqual([['1', '先前更正']]);
    if (action === '重新生成') {
      host.chat.push({ is_user: false, mes: '005' });
      write();
    }
    expect(await cold()).toEqual(['先前更正']);
    expect(frame(2).logEntries).toHaveLength(1);
    expect(history().lastCompletedAiFloor).toBe(3);
    const result = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(result.success, result.error).toBe(true);
    const expected = action === '删除' ? [4] : [4, 5];
    expect(await cold()).toEqual(['先前更正', ...expected.map(n => `填${n}`)]);
    expect(history().lastCompletedAiFloor).toBe(host.chat.length);
    expect(host.respond.mock.calls.map(([input]) => input.floors)).toEqual([[4, 5], expected]);
  });
  it('更正与进度只跟随活动候选，来回切换并冷启动', async () => {
    expect(await register('05')).toBe('registered');
    await correct('候选更正');
    await cold();
    expect((await auto()).success).toBe(true);
    await cold();
    for (const slot of [0, 1, 0, 1]) {
      const tail = host.chat[4];
      Object.assign(tail, { swipe_id: slot, mes: tail.swipes[slot] });
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 4)).toBe('updated');
      expect(await cold()).toEqual(slot ? ['候选更正', '填4', '填5'] : ['原值']);
      expect(history().lastCompletedAiFloor).toBe(slot ? 5 : 3);
    }
  });
  it('已追平末楼再滑动，退回批前而不是被追平进度拦截', async () => {
    expect((await orchestrateManualCatchUp_ACU(['sheet_a'], refresh)).success).toBe(true);
    expect(await cold()).toEqual(['原值', '填4', '填5']);
    expect(await register('05')).toBe('updated');
    expect(await cold()).toEqual(['原值']);
    expect(history().lastCompletedAiFloor).toBe(3);
  });
  it('删中间层后普通批次随实际批末移动，不留越界进度', async () => {
    expect((await auto()).success).toBe(true);
    host.chat.splice(3, 1);
    write();
    expect(await cold()).toEqual(['原值', '填4', '填5']);
    expect(history().lastCompletedAiFloor).toBe(4);
  });
  it.each(['空存档重建', '删行快照'])('%s不能将批末向量固化在更早的存档里', async action => {
    if (action === '空存档重建') {
      frame(2).checkpoint.data.sheet_a.content.splice(1);
      write();
      await cold();
    }
    expect((await auto()).success).toBe(true);
    await cold();
    const built = await rebuildSummaryVectorMirror_ACU({ reason: 'initial' });
    expect(built.success, built.errors.join(';')).toBe(true);
    if (action === '删行快照') {
      const snapshot = await snapshotSummaryVectorMirrorExcludingRows_ACU({ sourceTableKey: 'sheet_a', excludedRowIds: [] });
      expect(snapshot.kind).toBe('ready');
      const published = await publishSummaryVectorMirrorRowRemovalSnapshot_ACU(snapshot);
      expect(published.success, published.errors.join(';')).toBe(true);
    }
    async function checkMirror() {
      await cold();
      const head = await resolveSummaryVectorMirrorHead_ACU({
        chat: host.chat, isolationKey: '', sourceTableKey: 'sheet_a', loadManifest: ref => loadSummaryVectorMirrorManifest_ACU(ref),
      });
      expect(head.status).toBe('ok');
      expect([...head.head.keys()].sort()).toEqual(runtime.currentJsonTableData_ACU!.sheet_a.content.slice(1).map((row: string[]) => row[0]).sort());
    }
    await checkMirror();
    await removeTail();
    await checkMirror();
  });
});
