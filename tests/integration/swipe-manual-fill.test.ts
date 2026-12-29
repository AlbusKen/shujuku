// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import {
  captureCheckpointVaultForCurrentChat_ACU,
  recoverLostCheckpointsAfterMessageDeletion_ACU,
  resetCheckpointVault_ACU,
} from '../../src/service/chat/checkpoint-delete-guard';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  planNativeSwipeStateReconcileForBodyEdit_ACU,
  planNativeSwipeStateReconcileForWrite_ACU,
  readSwipeArchive_ACU,
  rollTailTag_ACU,
} from '../../src/service/table/native-swipe-archive';
import {
  captureNativeSwipeTableIntent_ACU,
  readDeletedReplyRollback_ACU,
  registerNativeSwipeTableCandidate_ACU,
  restoreNativeSwipeTableCandidate_ACU,
} from '../../src/service/table/native-swipe-table';
import { establishCurrentTableArchive_ACU } from '../../src/service/table/table-v2-recovery-service';
import {
  persistTableMutationLogV2_ACU,
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { getTableDataFingerprint_ACU } from '../../src/service/table/table-data-upgrade-audit';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import {
  orchestrateManualCatchUp_ACU,
  orchestrateManualUpdate_ACU,
  processGroupedRuntimeChunk_ACU,
} from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'swipe-manual-fill', template: '', respond: vi.fn(), save: vi.fn() }));

vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async (chat: any[]) => ({ floors: chat.map(m => String(m.mes)), messages: [{ role: 'user', content: '填表' }] }),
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
  refreshMergedDataAndNotify_ACU: async () => refresh(),
}));

const mate = { type: 'chatSheets', version: 1 };
const values = (table: any) => (table?.content ?? []).slice(1).map((row: string[]) => row[1]);
const frameAt = (index: number, chat = host.chat) => chat[index]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;

function makeSheet(name: 'A' | 'B', opts: { updateFrequency?: number; batchSize?: number } = {}) {
  const uid = `sheet_${name.toLowerCase()}`;
  const orderNo = name === 'A' ? 0 : 1;
  return {
    uid,
    name,
    orderNo,
    content: [['row_id', '名称']],
    sourceData: {
      note: '',
      initNode: '',
      deleteNode: '',
      updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);`,
    },
    updateConfig: {
      groupId: orderNo + 1,
      updateFrequency: opts.updateFrequency ?? 1,
      batchSize: opts.batchSize ?? 1,
      skipFloors: 0,
      contextDepth: 10,
    },
    exportConfig: {},
  };
}

function makeMessages(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    is_user: false,
    mes: `M${i + 1}`,
    swipes: [`M${i + 1}`],
    swipe_id: 0,
  }));
}

async function replayChat(chat: any[]) {
  clearLiveReplayCache_ACU();
  const state = await loadTableStateFromFramesV2Detailed_ACU(chat, '', {
    updateRuntimeState: false,
    backgroundFixation: 'skip',
    skipSnapshotCache: true,
    compatibilityMode: 'disabled',
  });
  return state;
}

async function refresh() {
  const state = await replayChat(host.chat);
  runtime._set_currentJsonTableData_ACU(state ? state.data : JSON.parse(host.template));
}

describe.each(['native', 'sqlite'] as const)('末楼手动填表后滑动整批丢弃与候选归档 (%s)', mode => {
  const disk = `tests/integration/.swipe-manual-fill-${process.pid}-${mode}.json`;
  const writeDisk = () => writeFileSync(disk, JSON.stringify(host.chat));
  const readDisk = () => JSON.parse(readFileSync(disk, 'utf8'));
  const scope = () => ({ chatKey: host.id, isolationKey: '', isCurrent: () => true });
  const progressOf = (sheetKey: string, chat = host.chat) => resolveTableHistoryStateFromChat_ACU(chat, {
    sheetKey,
    isolationKey: '',
    settings: runtime.settings_ACU,
    isSummaryTable: false,
  }).lastCompletedAiFloor;

  const insertCmd = (sheetKey: 'sheet_a' | 'sheet_b', names: string[]) => `<tableEdit><!--\n${names.map(name => (
    mode === 'sqlite'
      ? `INSERT INTO ${sheetKey}(name) VALUES('${name}');`
      : `insertRow(${sheetKey === 'sheet_a' ? 0 : 1},{"0":"${name}"})`
  )).join('\n')}\n--></tableEdit>`;

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `swipe-manual-fill-${mode}`;
    host.template = '';
    host.respond.mockReset();
    host.save.mockReset().mockImplementation(async () => writeDisk());
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode,
      dataIsolationEnabled: false,
      dataIsolationCode: '',
      silentModeEnabled: true,
      vectorMemoryEnabled: false,
      tableMaxRetries: 1,
      retainRecentLayers: 0,
      manualUpdateBatchSize: 1,
      manualUpdateContextDepth: 1,
      maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0,
      skipUpdateFloors: 0,
      tableApiPreset: '',
      tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
    clearLiveReplayCache_ACU();
  });

  afterEach(() => {
    resetCheckpointVault_ACU();
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
    vi.restoreAllMocks();
  });

  async function cold() {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = readDisk();
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    const state = await replayChat(host.chat);
    runtime._set_currentJsonTableData_ACU(state ? state.data : JSON.parse(host.template));
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    return runtime.currentJsonTableData_ACU as Record<string, any>;
  }

  async function seedChat(opts: { totalFloors: number; rootFloor: number; aRows?: string[][]; bRows?: string[][] }) {
    host.chat = makeMessages(opts.totalFloors);
    runtime._set_allChatMessages_ACU(host.chat);
    const data = { mate, sheet_a: makeSheet('A'), sheet_b: makeSheet('B') };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    if (opts.aRows) data.sheet_a.content.push(...opts.aRows);
    if (opts.bRows) data.sheet_b.content.push(...opts.bRows);
    const created = buildCanonicalFullCheckpoint_ACU({
      data: data as any,
      reason: 'init',
      createdAt: Date.now(),
      scheduleSummary: {
        sheet_a: { lastFilledAiFloor: opts.rootFloor },
        sheet_b: { lastFilledAiFloor: opts.rootFloor },
      },
    });
    if (!created.checkpoint) throw new Error(created.error);
    writeInitFullCheckpointFrameV2_ACU({
      chat: host.chat,
      targetIndex: opts.rootFloor - 1,
      isolationKey: '',
      checkpoint: created.checkpoint,
    });
    writeDisk();
    await cold();
  }

  async function simulateDeleteTailBaseline(persistedSnapshot: any[]) {
    const savedChat = host.chat;
    const savedSave = host.save.getMockImplementation();
    const copy = structuredClone(persistedSnapshot);
    host.chat = copy;
    runtime._set_allChatMessages_ACU(copy);
    host.save.mockImplementation(async () => {});
    captureCheckpointVaultForCurrentChat_ACU(copy);
    copy.pop();
    await recoverLostCheckpointsAfterMessageDeletion_ACU();
    const state = await replayChat(copy);
    const data = state ? state.data : JSON.parse(host.template);
    const result = {
      aValues: values(data.sheet_a),
      bValues: values(data.sheet_b),
      aProgress: progressOf('sheet_a', copy),
      bProgress: progressOf('sheet_b', copy),
    };
    resetCheckpointVault_ACU();
    host.chat = savedChat;
    runtime._set_allChatMessages_ACU(savedChat);
    if (savedSave) host.save.mockImplementation(savedSave);
    return result;
  }

  async function swipeOutNewCandidate(newBody: string) {
    const index = host.chat.length - 1;
    const tail = host.chat[index];
    tail.swipe_id = tail.swipes.length;
    const intent = captureNativeSwipeTableIntent_ACU(host.chat, index);
    expect(intent).not.toBeNull();
    tail.swipes.push(newBody);
    tail.mes = newBody;
    return registerNativeSwipeTableCandidate_ACU(scope(), intent!);
  }

  async function switchCandidate(slot: number) {
    const index = host.chat.length - 1;
    const tail = host.chat[index];
    tail.swipe_id = slot;
    tail.mes = tail.swipes[slot];
    return restoreNativeSwipeTableCandidate_ACU(scope(), index);
  }

  it('末楼单层手动填表后滑出新候选：整批丢弃并与删最新层一致，切回恢复，新候选追平不漏不重', async () => {
    await seedChat({ totalFloors: 5, rootFloor: 3, aRows: [['1', 'A原1']], bRows: [['1', 'B原1']] });

    // 先在第 4 楼写入正常增量，使批前状态位于第 4 楼
    const afterFloor4 = structuredClone(runtime.currentJsonTableData_ACU!);
    afterFloor4.sheet_a.content.push(['2', 'A_4']);
    const saved4 = await persistTableMutationLogV2_ACU({
      source: 'group_fill',
      targetMessageIndex: 3,
      targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 3),
      afterData: afterFloor4 as any,
      strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '2', cells: ['2', 'A_4'] }],
      filledSheetKeys: ['sheet_a'],
      candidateChangedSheetKeys: ['sheet_a'],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(saved4.saved, saved4.error).toBe(true);
    await cold();

    // 对末楼（第 5 楼）执行单层手动填表
    runtime.settings_ACU.manualUpdateContextDepth = 1;
    runtime.settings_ACU.manualUpdateBatchSize = 1;
    host.respond.mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `手填_${f}`)));
    const manualRes = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(manualRes.success, manualRes.error).toBe(true);
    const afterManual = await cold();
    expect(values(afterManual.sheet_a)).toEqual(['A原1', 'A_4', '手填_M5']);
    expect(progressOf('sheet_a')).toBe(5);
    expect(frameAt(4)?.sheetTimelineEvents?.some((e: any) => e.checkpoint?.timeline?.kind === 'sheet_rebase')).toBe(true);

    // 基线：同一个聊天删掉最新层后的表格与进度
    const deleteBaseline = await simulateDeleteTailBaseline(readDisk());
    expect(deleteBaseline).toEqual({
      aValues: ['A原1', 'A_4'],
      bValues: ['B原1'],
      aProgress: 4,
      bProgress: 3,
    });

    // 滑出新候选 M5_B（尚未填表）
    expect(await swipeOutNewCandidate('M5_B')).toBe('updated');
    const afterSwipe = await cold();
    expect(readSwipeArchive_ACU(host.chat, 4, '')).not.toBeNull();
    expect(values(afterSwipe.sheet_a)).toEqual(deleteBaseline.aValues);
    expect(values(afterSwipe.sheet_b)).toEqual(deleteBaseline.bValues);
    expect(progressOf('sheet_a')).toBe(deleteBaseline.aProgress);
    expect(progressOf('sheet_b')).toBe(deleteBaseline.bProgress);

    // 切回原候选 M5：恢复手动填表的表格与进度
    expect(await switchCandidate(0)).toBe('updated');
    const restoredA = await cold();
    expect(values(restoredA.sheet_a)).toEqual(['A原1', 'A_4', '手填_M5']);
    expect(progressOf('sheet_a')).toBe(5);

    // 切回新候选 M5_B 并追平：只补第 5 楼，不漏不重
    expect(await switchCandidate(1)).toBe('updated');
    await cold();
    host.respond.mockReset().mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `追平_${f}`)));
    const caught = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(caught.success, caught.error).toBe(true);
    expect(host.respond.mock.calls.map(([input]) => input.floors)).toEqual([['M5_B']]);
    const afterCatchUp = await cold();
    expect(values(afterCatchUp.sheet_a)).toEqual(['A原1', 'A_4', '追平_M5_B']);
    expect(progressOf('sheet_a')).toBe(5);

    // 再次来回切换两个候选并冷启动核对
    expect(await switchCandidate(0)).toBe('updated');
    expect(values((await cold()).sheet_a)).toEqual(['A原1', 'A_4', '手填_M5']);
    expect(await switchCandidate(1)).toBe('updated');
    expect(values((await cold()).sheet_a)).toEqual(['A原1', 'A_4', '追平_M5_B']);
  });

  it('跨多层手动重填（第 4–8 层，含跨存档单批覆盖）后末楼滑动：整批丢弃并与删最新层一致，切回恢复且新候选追平不漏不重', async () => {
    // 存档在第 6 楼 (index=5)，手动重填第 4–8 层（单批 batchSize=5 跨过存档层）
    await seedChat({ totalFloors: 8, rootFloor: 6, aRows: [['1', 'A原1'], ['2', 'A原2']], bRows: [['1', 'B原1']] });
    runtime.settings_ACU.manualUpdateContextDepth = 5;
    runtime.settings_ACU.manualUpdateBatchSize = 5;
    host.respond.mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `跨档_${f}`)));

    const manualRes = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(manualRes.success, manualRes.error).toBe(true);
    const afterManual = await cold();
    expect(values(afterManual.sheet_a)).toEqual(['跨档_M4', '跨档_M5', '跨档_M6', '跨档_M7', '跨档_M8']);
    expect(values(afterManual.sheet_b)).toEqual(['B原1']);
    expect(progressOf('sheet_a')).toBe(8);
    expect(frameAt(7)?.sheetTimelineEvents?.some((e: any) => e.checkpoint?.timeline?.kind === 'sheet_rebase')).toBe(true);

    // 对照删掉最新层
    const deleteBaseline = await simulateDeleteTailBaseline(readDisk());

    // 滑出新候选 M8_B
    expect(await swipeOutNewCandidate('M8_B')).toBe('updated');
    const afterSwipe = await cold();
    expect(readSwipeArchive_ACU(host.chat, 7, '')).not.toBeNull();
    expect(values(afterSwipe.sheet_a)).toEqual(deleteBaseline.aValues);
    expect(values(afterSwipe.sheet_b)).toEqual(deleteBaseline.bValues);
    expect(progressOf('sheet_a')).toBe(deleteBaseline.aProgress);
    expect(progressOf('sheet_b')).toBe(deleteBaseline.bProgress);
    expect(values(afterSwipe.sheet_a)).toEqual([]);
    expect(progressOf('sheet_a')).toBe(0);

    // 切回原候选 M8：完整恢复第 4–8 层重填结果
    expect(await switchCandidate(0)).toBe('updated');
    const restoredA = await cold();
    expect(values(restoredA.sheet_a)).toEqual(['跨档_M4', '跨档_M5', '跨档_M6', '跨档_M7', '跨档_M8']);
    expect(progressOf('sheet_a')).toBe(8);

    // 切回新候选 M8_B 并追平：从进度起点补齐到 M8_B，不漏不重
    expect(await switchCandidate(1)).toBe('updated');
    await cold();
    runtime.settings_ACU.manualUpdateBatchSize = 8;
    host.respond.mockReset().mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `补_${f}`)));
    const caught = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(caught.success, caught.error).toBe(true);
    const afterCatchUp = await cold();
    expect(values(afterCatchUp.sheet_a)).toEqual(['补_M1', '补_M2', '补_M3', '补_M4', '补_M5', '补_M6', '补_M7', '补_M8_B']);
    expect(progressOf('sheet_a')).toBe(8);
    expect(values(afterCatchUp.sheet_b)).toEqual(['B原1']);
  });

  it('跨多层手动重填（第 4–8 层，跨存档多批次）后末楼滑动：仅丢弃末批，与删最新层一致，新候选追平只补末楼', async () => {
    await seedChat({ totalFloors: 8, rootFloor: 6, aRows: [['1', 'A原1']], bRows: [['1', 'B原1']] });
    runtime.settings_ACU.manualUpdateContextDepth = 5;
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    host.respond.mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `分批_${f}`)));

    const manualRes = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(manualRes.success, manualRes.error).toBe(true);
    const afterManual = await cold();
    expect(values(afterManual.sheet_a)).toEqual(['分批_M4', '分批_M5', '分批_M6', '分批_M7', '分批_M8']);
    expect(progressOf('sheet_a')).toBe(8);

    const deleteBaseline = await simulateDeleteTailBaseline(readDisk());
    expect(deleteBaseline).toEqual({
      aValues: ['分批_M4', '分批_M5', '分批_M6', '分批_M7'],
      bValues: ['B原1'],
      aProgress: 7,
      bProgress: 6,
    });

    expect(await swipeOutNewCandidate('M8_B')).toBe('updated');
    const afterSwipe = await cold();
    expect(values(afterSwipe.sheet_a)).toEqual(deleteBaseline.aValues);
    expect(values(afterSwipe.sheet_b)).toEqual(deleteBaseline.bValues);
    expect(progressOf('sheet_a')).toBe(deleteBaseline.aProgress);
    expect(progressOf('sheet_b')).toBe(deleteBaseline.bProgress);

    // 切回原候选恢复第 8 楼，切回新候选追平只补第 8 楼
    expect(await switchCandidate(0)).toBe('updated');
    expect(values((await cold()).sheet_a)).toEqual(['分批_M4', '分批_M5', '分批_M6', '分批_M7', '分批_M8']);
    expect(await switchCandidate(1)).toBe('updated');
    await cold();
    host.respond.mockReset().mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `补_${f}`)));
    const caught = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(caught.success, caught.error).toBe(true);
    expect(host.respond.mock.calls.map(([input]) => input.floors)).toEqual([['M8_B']]);
    expect(values((await cold()).sheet_a)).toEqual(['分批_M4', '分批_M5', '分批_M6', '分批_M7', '补_M8_B']);
    expect(progressOf('sheet_a')).toBe(8);
  });

  it('不跨存档的跨多层手动重填（存档在第 3 层，第 4–8 层单批重填）后末楼滑动：退回第 3 层，再追平不漏不重', async () => {
    await seedChat({ totalFloors: 8, rootFloor: 3, aRows: [['1', 'A原1']], bRows: [['1', 'B原1']] });
    runtime.settings_ACU.manualUpdateContextDepth = 5;
    runtime.settings_ACU.manualUpdateBatchSize = 5;
    host.respond.mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `同侧_${f}`)));

    const manualRes = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(manualRes.success, manualRes.error).toBe(true);
    expect(values((await cold()).sheet_a)).toEqual(['A原1', '同侧_M4', '同侧_M5', '同侧_M6', '同侧_M7', '同侧_M8']);

    const deleteBaseline = await simulateDeleteTailBaseline(readDisk());
    expect(deleteBaseline).toEqual({
      aValues: ['A原1'],
      bValues: ['B原1'],
      aProgress: 3,
      bProgress: 3,
    });

    expect(await swipeOutNewCandidate('M8_B')).toBe('updated');
    const afterSwipe = await cold();
    expect(values(afterSwipe.sheet_a)).toEqual(deleteBaseline.aValues);
    expect(progressOf('sheet_a')).toBe(deleteBaseline.aProgress);

    expect(await switchCandidate(0)).toBe('updated');
    expect(values((await cold()).sheet_a)).toEqual(['A原1', '同侧_M4', '同侧_M5', '同侧_M6', '同侧_M7', '同侧_M8']);

    expect(await switchCandidate(1)).toBe('updated');
    await cold();
    host.respond.mockReset().mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `再补_${f}`)));
    const caught = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(caught.success, caught.error).toBe(true);
    expect(host.respond.mock.calls.map(([input]) => input.floors)).toEqual([['M4', 'M5', 'M6', 'M7', 'M8_B']]);
    expect(values((await cold()).sheet_a)).toEqual(['A原1', '再补_M4', '再补_M5', '再补_M6', '再补_M7', '再补_M8_B']);
    expect(progressOf('sheet_a')).toBe(8);
  });

  it('无更早存档时末楼手动重填建立模板临时根 + sheet_rebase，滑动与删最新层一致退回空表', async () => {
    host.chat = makeMessages(3);
    runtime._set_allChatMessages_ACU(host.chat);
    const tpl = { mate, sheet_a: makeSheet('A'), sheet_b: makeSheet('B') };
    host.template = JSON.stringify(tpl);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const filledSheetA = makeSheet('A');
    filledSheetA.content.push(['1', '仅末楼手填']);
    host.chat[2].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision: 'rev-manual-root',
          checkpoint: {
            kind: 'full',
            createdAt: 1000,
            reason: 'manual',
            data: structuredClone(tpl),
            fallbackProvenance: {
              version: 1,
              kind: 'manual_refill_template_root',
              runId: 'manual-refill:test',
              isolationKey: '',
              targetSheetKeys: ['sheet_a'],
              rangeStartMessageIndex: 2,
              rangeEndMessageIndex: 2,
              templateFingerprint: getTableDataFingerprint_ACU(tpl),
              createdAt: 1000,
            },
          },
          logEntries: [{
            seq: 1,
            entryId: 'e1',
            createdAt: 1001,
            source: 'manual_fill',
            targetMessageIndex: 2,
            aiFloor: 3,
            filledSheetKeys: ['sheet_a'],
            changedSheetKeys: ['sheet_a'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', '仅末楼手填'] }],
          }],
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 1002,
              reason: 'manual',
              sheetKey: 'sheet_a',
              data: filledSheetA,
              scheduleSummary: { lastFilledAiFloor: 3 },
              timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 2, afterSeq: 1 },
            },
          }],
        },
      },
    };
    writeDisk();
    await cold();

    const deleteBaseline = await simulateDeleteTailBaseline(readDisk());
    expect(deleteBaseline).toEqual({ aValues: [], bValues: [], aProgress: 0, bProgress: 0 });

    expect(await swipeOutNewCandidate('M3_B')).toBe('updated');
    const afterSwipe = await cold();
    expect(values(afterSwipe.sheet_a)).toEqual(deleteBaseline.aValues);
    expect(progressOf('sheet_a')).toBe(deleteBaseline.aProgress);

    expect(await switchCandidate(0)).toBe('updated');
    const restored = await cold();
    expect(values(restored.sheet_a)).toEqual(['仅末楼手填']);
    expect(progressOf('sheet_a')).toBe(3);
  });

  it('存档层既有更正记录在末楼单层手动填表后滑动时保留（与删最新层一致），自动填表与压缩存档行为不变', async () => {
    await seedChat({ totalFloors: 5, rootFloor: 3, aRows: [['1', 'A原1']], bRows: [['1', 'B原1']] });

    // 先在存档层（index=2）写入一条属于第 2 楼的更正记录
    const corrected = structuredClone(runtime.currentJsonTableData_ACU!);
    corrected.sheet_a.content[1] = ['1', '先前更正'];
    const corrRes = await persistTableMutationLogV2_ACU({
      source: 'auto_fill',
      targetMessageIndex: 1,
      targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 1),
      afterData: corrected as any,
      strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', '先前更正'] }],
      filledSheetKeys: ['sheet_a'],
      candidateChangedSheetKeys: ['sheet_a'],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(corrRes.saved, corrRes.error).toBe(true);
    await cold();

    // 末楼手动填表
    runtime.settings_ACU.manualUpdateContextDepth = 1;
    runtime.settings_ACU.manualUpdateBatchSize = 1;
    host.respond.mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `手填_${f}`)));
    expect((await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true })).success).toBe(true);
    await cold();

    const deleteBaseline = await simulateDeleteTailBaseline(readDisk());
    expect(deleteBaseline).toEqual({ aValues: ['先前更正'], bValues: ['B原1'], aProgress: 3, bProgress: 3 });

    expect(await swipeOutNewCandidate('M5_B')).toBe('updated');
    const afterSwipe = await cold();
    expect(values(afterSwipe.sheet_a)).toEqual(deleteBaseline.aValues);
    expect(progressOf('sheet_a')).toBe(deleteBaseline.aProgress);
    expect(frameAt(2)?.logEntries).toHaveLength(1);

    // 自动填表写入末楼行为不变
    await seedChat({ totalFloors: 5, rootFloor: 3, aRows: [['1', 'A原1']], bRows: [['1', 'B原1']] });
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) => (
      insertCmd(key, floors.map((f: string) => `自动_${key}_${f}`))
    ));
    const autoPlan = buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, '');
    const autoRes = await executeAutoUpdatePlan_ACU(autoPlan, runtime.settings_ACU, vi.fn(), {
      processUpdates: processUpdates_ACU,
      processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      loadAllChatMessages: async () => host.chat,
      purgeOldLayerData: async () => {},
      refreshData: refresh,
    });
    expect(autoRes.success, autoRes.error).toBe(true);
    await cold();
    expect(await swipeOutNewCandidate('M5_AutoB')).toBe('updated');
    expect(values((await cold()).sheet_a)).toEqual(['A原1', '自动_sheet_a_M4']);
    expect(await switchCandidate(0)).toBe('updated');
    expect(values((await cold()).sheet_a)).toEqual(['A原1', '自动_sheet_a_M4', '自动_sheet_a_M5']);

    // 在新候选上再次执行手动填表，结果不漏不重
    expect(await switchCandidate(1)).toBe('updated');
    await cold();
    runtime.settings_ACU.manualUpdateContextDepth = 1;
    runtime.settings_ACU.manualUpdateBatchSize = 1;
    host.respond.mockReset().mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `再手填_${f}`)));
    const refillB = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(refillB.success, refillB.error).toBe(true);
    const afterRefillB = await cold();
    expect(values(afterRefillB.sheet_a)).toEqual(['A原1', '自动_sheet_a_M4', '再手填_M5_AutoB']);
    expect(progressOf('sheet_a')).toBe(5);

    // 压缩存档所在末楼仍拒绝滑动且不改盘
    await seedChat({ totalFloors: 3, rootFloor: 3, aRows: [['1', '压缩A']] });
    frameAt(2).checkpoint.reason = 'compaction';
    writeDisk();
    await cold();
    host.save.mockClear();
    expect(await swipeOutNewCandidate('M3_CompB')).toBe('unsupported_checkpoint_unrollable');
    expect(host.save).not.toHaveBeenCalled();
    expect(readSwipeArchive_ACU(readDisk(), 2, '')).toBeNull();
  });

  it('调用方边界：非手动 sheetTimelineEvents 仍不可回滚，不得误建归档或误同步绑定（222 / 430 / 453 / 682）', async () => {
    await seedChat({ totalFloors: 3, rootFloor: 1, aRows: [['1', 'A原1']] });
    const schemaTag: any = {
      _acu_storage_version: 2,
      storageFrame: {
        version: 2,
        headRevision: 'rev-schema',
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2000,
            reason: 'schema_change',
            sheetKey: 'sheet_a',
            data: makeSheet('A'),
            timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 2, afterSeq: 0 },
          },
        }],
      },
    };
    const hideTag: any = {
      _acu_storage_version: 2,
      storageFrame: {
        version: 2,
        headRevision: 'rev-hide',
        logEntries: [],
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2000,
            reason: 'schema_change',
            sheetKey: 'sheet_b',
            data: makeSheet('B'),
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 2, afterSeq: 0 },
          },
        }],
      },
    };
    expect(rollTailTag_ACU(schemaTag)).toBeUndefined();
    expect(rollTailTag_ACU(hideTag)).toBeUndefined();

    // 1) line 222: v1 归档若活动帧含 schema_change sheetTimelineEvents，不得升级为 v2 归档
    const v1Chat = structuredClone(host.chat);
    v1Chat[2].TavernDB_ACU_IsolatedData = { '': structuredClone(schemaTag) };
    v1Chat[2].TavernDB_ACU_NativeSwipeState = {
      '': {
        version: 1,
        activeBody: 'M3',
        prefixFingerprint: getTableDataFingerprint_ACU([v1Chat[0].TavernDB_ACU_IsolatedData[''], null]),
        entries: [{ body: 'M3', tag: structuredClone(schemaTag) }],
      },
    };
    expect(readSwipeArchive_ACU(v1Chat, 2, '')).toBeNull();

    // 2) line 430: 单候选绑定遇到 schema_change sheetTimelineEvents 必须 invalidated，不能误判为 synced
    const beforeBindChat = structuredClone(host.chat);
    beforeBindChat[2].TavernDB_ACU_IsolatedData = {
      '': { _acu_storage_version: 2, storageFrame: { version: 2, headRevision: 'rev-old', logEntries: [] } },
    };
    beforeBindChat[2].TavernDB_ACU_NativeSwipeState = {
      '': { version: 2, slot: 0, bodyFingerprint: getTableDataFingerprint_ACU('M3'), head: 'rev-old' },
    };
    const afterBindChat = structuredClone(beforeBindChat);
    afterBindChat[2].TavernDB_ACU_IsolatedData = { '': structuredClone(schemaTag) };
    expect(planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat: beforeBindChat,
      afterChat: afterBindChat,
      isolationKey: '',
      policy: 'sync_or_invalidate',
      source: 'manual_crud',
      targetIndex: 2,
    })).toMatchObject([{ messageIndex: 2, action: 'invalidated', next: undefined }]);

    // 3) line 453: 多候选归档遇到 schema_change sheetTimelineEvents 必须 invalidated
    const beforeArchChat = structuredClone(host.chat);
    beforeArchChat[2].swipes = ['M3', 'M3_B'];
    beforeArchChat[2].swipe_id = 1;
    beforeArchChat[2].mes = 'M3_B';
    beforeArchChat[2].TavernDB_ACU_NativeSwipeState = {
      '': {
        version: 2,
        activeBody: 'M3_B',
        activeFingerprint: getTableDataFingerprint_ACU([beforeArchChat[0].TavernDB_ACU_IsolatedData[''], null, null]),
        base: { 2: null },
        entries: [{ body: 'M3', frames: {} }, { body: 'M3_B', frames: {} }],
      },
    };
    const afterArchChat = structuredClone(beforeArchChat);
    afterArchChat[2].TavernDB_ACU_IsolatedData = { '': structuredClone(schemaTag) };
    expect(planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat: beforeArchChat,
      afterChat: afterArchChat,
      isolationKey: '',
      policy: 'sync_or_invalidate',
      source: 'manual_crud',
      targetIndex: 2,
    })).toMatchObject([{ messageIndex: 2, action: 'invalidated', next: undefined }]);

    // 4) line 682: 正文改写遇单候选绑定 + schema_change sheetTimelineEvents 必须 invalidated
    const bodyEditChat = structuredClone(beforeBindChat);
    bodyEditChat[2].TavernDB_ACU_IsolatedData = { '': structuredClone(schemaTag) };
    bodyEditChat[2].TavernDB_ACU_NativeSwipeState[''].head = 'rev-schema';
    bodyEditChat[2].swipes = ['M3_改'];
    bodyEditChat[2].mes = 'M3_改';
    expect(planNativeSwipeStateReconcileForBodyEdit_ACU({
      chat: bodyEditChat,
      index: 2,
      isolationKey: '',
      previousBody: 'M3',
      trigger: 'explicit_edit',
    })).toMatchObject({ messageIndex: 2, action: 'invalidated', next: undefined });
  });

  it('末楼为「以当前表格建立的存档」且叠加手动 sheet_rebase 时，滑动与删除（含单候选绑定）均回退到上一楼前缀并与删楼守卫一致', async () => {
    await seedChat({ totalFloors: 4, rootFloor: 2, aRows: [['1', 'A原1']], bRows: [['1', 'B原1']] });

    // 第 3 楼写正常增量（前缀状态为 ['A原1', 'A_3']，进度 3）
    const after3 = structuredClone(runtime.currentJsonTableData_ACU!);
    after3.sheet_a.content.push(['2', 'A_3']);
    const saved3 = await persistTableMutationLogV2_ACU({
      source: 'group_fill',
      targetMessageIndex: 2,
      targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 2),
      afterData: after3 as any,
      strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '2', cells: ['2', 'A_3'] }],
      filledSheetKeys: ['sheet_a'],
      candidateChangedSheetKeys: ['sheet_a'],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(saved3.saved, saved3.error).toBe(true);

    // 第 4 楼（末楼）写增量后，在末楼建立「以当前表格建立的新存档」
    const after4 = structuredClone(after3);
    after4.sheet_a.content.push(['3', 'A_4旧']);
    const saved4 = await persistTableMutationLogV2_ACU({
      source: 'group_fill',
      targetMessageIndex: 3,
      targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 3),
      afterData: after4 as any,
      strictSave: true,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '3', cells: ['3', 'A_4旧'] }],
      filledSheetKeys: ['sheet_a'],
      candidateChangedSheetKeys: ['sheet_a'],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(saved4.saved, saved4.error).toBe(true);
    await cold();

    const archiveRes = await establishCurrentTableArchive_ACU({ isolationKey: '', confirmProceed: true });
    expect(archiveRes.commit?.status, archiveRes.commit?.error).toBe('committed');
    await cold();
    expect(frameAt(3)?.checkpoint?.archiveProvenance?.kind).toBe('current_table_archive');

    // 在带 current_table_archive 的末楼上执行单层手动填表，叠加 manual sheet_rebase
    runtime.settings_ACU.manualUpdateContextDepth = 1;
    runtime.settings_ACU.manualUpdateBatchSize = 1;
    host.respond.mockImplementation(async ({ floors }) => insertCmd('sheet_a', floors.map((f: string) => `归档手填_${f}`)));
    const manualRes = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(manualRes.success, manualRes.error).toBe(true);
    const afterManual = await cold();
    expect(values(afterManual.sheet_a)).toEqual(['A原1', 'A_3', '归档手填_M4']);
    expect(progressOf('sheet_a')).toBe(4);
    expect(frameAt(3)?.checkpoint?.archiveProvenance?.kind).toBe('current_table_archive');
    expect(frameAt(3)?.sheetTimelineEvents?.some((e: any) => (
      e.checkpoint?.reason === 'manual' && e.checkpoint?.timeline?.kind === 'sheet_rebase'
    ))).toBe(true);

    // 1) 基线：删楼守卫直接删除末楼
    const persistedWithManualArchive = readDisk();
    const deleteBaseline = await simulateDeleteTailBaseline(persistedWithManualArchive);
    expect(deleteBaseline).toEqual({
      aValues: ['A原1', 'A_3'],
      bValues: ['B原1'],
      aProgress: 3,
      bProgress: 2,
    });

    // 2) 带单候选绑定时删除末楼：readDeletedReplyRollback_ACU 第 389 行必须返回 null，交由删楼守卫重放上一楼前缀
    const boundCopy = structuredClone(persistedWithManualArchive);
    const boundHead = frameAt(3, boundCopy)?.headRevision;
    expect(typeof boundHead).toBe('string');
    expect(boundHead.length).toBeGreaterThan(0);
    boundCopy[3].TavernDB_ACU_NativeSwipeState = {
      '': {
        version: 2,
        slot: 0,
        bodyFingerprint: getTableDataFingerprint_ACU('M4'),
        head: boundHead,
      },
    };
    const deletedWithBinding = boundCopy.pop();
    expect(readDeletedReplyRollback_ACU(boundCopy, deletedWithBinding, host.id, '')).toBeNull();
    const deleteWithBindingBaseline = await simulateDeleteTailBaseline((() => {
      const withBind = structuredClone(persistedWithManualArchive);
      withBind[3].TavernDB_ACU_NativeSwipeState = {
        '': {
          version: 2,
          slot: 0,
          bodyFingerprint: getTableDataFingerprint_ACU('M4'),
          head: frameAt(3, withBind)?.headRevision,
        },
      };
      return withBind;
    })());
    expect(deleteWithBindingBaseline).toEqual(deleteBaseline);

    // 3) 滑动出新候选 M4_B：经第 572 行走 buildCurrentTableArchivePreTailBaseFrame_ACU，写盘冷启动核对与删楼守卫一致
    expect(await swipeOutNewCandidate('M4_B')).toBe('updated');
    const afterSwipe = await cold();
    expect(readSwipeArchive_ACU(host.chat, 3, '')).not.toBeNull();
    expect(values(afterSwipe.sheet_a)).toEqual(deleteBaseline.aValues);
    expect(values(afterSwipe.sheet_b)).toEqual(deleteBaseline.bValues);
    expect(progressOf('sheet_a')).toBe(deleteBaseline.aProgress);
    expect(progressOf('sheet_b')).toBe(deleteBaseline.bProgress);

    // 4) 切回原候选 M4 并冷启动核对：完整恢复末楼手动填表结果
    expect(await switchCandidate(0)).toBe('updated');
    const restoredA = await cold();
    expect(values(restoredA.sheet_a)).toEqual(['A原1', 'A_3', '归档手填_M4']);
    expect(progressOf('sheet_a')).toBe(4);
  });
});
