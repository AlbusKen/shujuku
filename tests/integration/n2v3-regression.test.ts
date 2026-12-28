// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  collectV2FullCheckpointIndices_ACU,
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import {
  orchestrateManualCatchUp_ACU,
  orchestrateManualUpdate_ACU,
  processGroupedRuntimeChunk_ACU,
} from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  id: 'n2v3-regression',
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
const frame = (floor: number, chat = host.chat) => chat[floor - 1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(uid: string, name: string, orderNo: number, updateFrequency: number) {
  return {
    uid, name, orderNo,
    content: [['row_id', '名称']],
    sourceData: {
      note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);`,
    },
    updateConfig: { groupId: orderNo + 1, updateFrequency, batchSize: 2, skipFloors: 0, contextDepth: 5 },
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

describe.each(['native', 'sqlite'] as const)('N2V3 存档后常规路径回归 1/1/8 (%s)', mode => {
  const disk = `tests/integration/.n2v3-regression-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `n2v3-regression-${mode}`;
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
      manualUpdateBatchSize: 2, manualUpdateContextDepth: 2, maxConcurrentGroups: 1,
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

  async function cold() {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = read();
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    return replay(true);
  }

  const history = (sheetKey: string) => resolveTableHistoryStateFromChat_ACU(host.chat, {
    sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
  });

  const insert = (key: string, names: string[]) => `<tableEdit><!--\n${names.map(name => mode === 'sqlite'
    ? `INSERT INTO ${key}(name) VALUES('${name}');`
    : `insertRow(${key === 'sheet_a' ? 0 : 1},{"0":"${name}"})`).join('\n')}\n--></tableEdit>`;

  it('规则1/3回归：不涉及存档前楼层的自动填表(1次)、手动重填(1次)、一键追平(8次)请求数与行记录不变', async () => {
    advance(4);
    const a = makeSheet('sheet_a', 'A', 0, 1);
    const b = makeSheet('sheet_b', 'B', 1, 0);
    a.content.push(['1', 'A原']);
    b.content.push(['1', 'B原']);
    const data = { mate, sheet_a: a, sheet_b: b };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 4 }, sheet_b: { lastFilledAiFloor: 4 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 3, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold();
    const archiveBefore = structuredClone(frame(4));

    // 1. 普通自动填表（第 5 楼）→ 1 次请求
    advance(5);
    host.respond.mockImplementation(async ({ floors }) =>
      insert('sheet_a', floors.map((n: number) => `auto-${n}`)));
    const autoPlan = buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, '');
    const autoOut = await executeAutoUpdatePlan_ACU(autoPlan, runtime.settings_ACU, vi.fn(), {
      processUpdates: processUpdates_ACU,
      processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      loadAllChatMessages: async () => {},
      purgeOldLayerData: async () => {},
      refreshData: refresh,
    });
    expect(autoOut.success).toBe(true);
    expect(host.respond).toHaveBeenCalledTimes(1);
    const afterAuto = await cold();
    expect(values(afterAuto.sheet_a)).toEqual(['A原', 'auto-5']);
    expect(frame(5).logEntries[0]).not.toHaveProperty('ownerMessageIndex');
    // 规则 1：新写入不得包含 SQL 语句记录
    expect(frame(5).logEntries[0].operations.every((op: any) => op.kind !== 'sql_batch' && op.kind !== 'sql_sheet_batch')).toBe(true);
    expect(frame(4)).toEqual(archiveBefore);

    // 2. 普通手动重填（第 5..6 楼，不涉及存档前楼层）→ 1 次请求
    advance(6);
    host.respond.mockReset().mockImplementation(async ({ floors }) =>
      insert('sheet_a', floors.map((n: number) => `refill-${n}`)));
    runtime.settings_ACU.manualUpdateContextDepth = 2;
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    const refillOut = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(refillOut.success, refillOut.error).toBe(true);
    expect(host.respond).toHaveBeenCalledTimes(1);
    const afterRefill = await cold();
    expect(values(afterRefill.sheet_a)).toEqual(['A原', 'refill-5', 'refill-6']);
    expect(values(afterRefill.sheet_b)).toEqual(['B原']);
    expect(frame(6).logEntries.every((e: any) => e.ownerMessageIndex === undefined)).toBe(true);
    expect(frame(6).logEntries.every((e: any) =>
      e.operations.every((op: any) => op.kind !== 'sql_batch' && op.kind !== 'sql_sheet_batch'))).toBe(true);
    expect(frame(4)).toEqual(archiveBefore);
    expect(history('sheet_a').lastCompletedAiFloor).toBe(6);

    // 3. 普通一键追平（第 7..22 楼共 16 楼，batchSize=2）→ 8 次请求
    advance(22);
    host.respond.mockReset().mockImplementation(async ({ floors }) =>
      insert('sheet_a', floors.map((n: number) => `catchup-${n}`)));
    const catchUpOut = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(catchUpOut.success, catchUpOut.error).toBe(true);
    expect(host.respond).toHaveBeenCalledTimes(8);
    expect(catchUpOut.committedBucketCount).toBe(8);
    expect(frame(22).manualRefillProgress).toMatchObject({
      status: 'complete',
      totalBuckets: 8,
      bucketIndex: 7,
    });
    const afterCatchUp = await cold();
    expect(values(afterCatchUp.sheet_a)).toEqual([
      'A原', 'refill-5', 'refill-6',
      ...Array.from({ length: 16 }, (_, i) => `catchup-${i + 7}`),
    ]);
    expect(values(afterCatchUp.sheet_b)).toEqual(['B原']);
    for (let floor = 8; floor <= 22; floor += 2) {
      const logs = frame(floor).logEntries;
      expect(logs.length).toBeGreaterThan(0);
      expect(logs[0].targetMessageIndex).toBe(floor - 1);
      expect(logs[0]).not.toHaveProperty('ownerMessageIndex');
      expect(logs[0].operations.every((op: any) => op.kind !== 'sql_batch' && op.kind !== 'sql_sheet_batch')).toBe(true);
    }
    expect(frame(4)).toEqual(archiveBefore);
    expect(history('sheet_a').lastCompletedAiFloor).toBe(22);
  });
});
