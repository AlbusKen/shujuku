// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import {
  createVisualizerTempRowId_ACU,
  recordVisualizerCellUpdate_ACU,
  recordVisualizerRowDelete_ACU,
  recordVisualizerRowInsert_ACU,
} from '../../src/service/visualizer/visualizer-data-ops';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  collectV2FullCheckpointIndices_ACU,
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import * as storageStrategy from '../../src/service/table/table-storage-strategy';
import {
  orchestrateManualCatchUp_ACU,
  orchestrateManualUpdate_ACU,
  processGroupedRuntimeChunk_ACU,
} from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import * as updateSignal from '../../src/shared/table-data-update-signal';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  id: 'n2v4-b2-sqlite-reload',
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
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(uid: string, name: string, orderNo: number, updateFrequency = 1) {
  return {
    uid,
    name,
    orderNo,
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

describe('N2V4 B-2 SQLite 重填失败重载、销毁后全入口重建与成功路径计数', () => {
  const disk = `tests/integration/.n2v4-b2-${process.pid}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));

  function setupMode(mode: 'native' | 'sqlite', tag: string) {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `n2v4-b2-${mode}-${tag}`;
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
  }

  afterEach(() => {
    storageStrategy.disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
    vi.restoreAllMocks();
  });

  async function cold(mode: 'native' | 'sqlite', strict = false) {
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

  const insertForMode = (mode: 'native' | 'sqlite', tableData: Record<string, any>, key: string, names: string[]) => {
    const order = getSortedSheetKeys_ACU(tableData);
    const sheet = tableData[key];
    const ddl = sheet.sourceData.ddl;
    const sqlTable = parseDDLTableName(ddl);
    const sqlCol = parseDDLColumnNames(ddl)[1];
    return `<tableEdit><!--\n${names.map(name => mode === 'sqlite'
      ? `INSERT INTO ${sqlTable}(${sqlCol}) VALUES('${name}');`
      : `insertRow(${order.indexOf(key)},{"0":"${name}"})`).join('\n')}\n--></tableEdit>`;
  };

  async function seedRefill6to12(mode: 'native' | 'sqlite') {
    advance(12);
    const a = makeSheet('sheet_a', 'A', 0, 1);
    const b = makeSheet('sheet_b', 'B', 1, 0);
    a.content.push(['1', 'A原1'], ['2', 'A原2']);
    b.content.push(['1', 'B原1'], ['2', 'B原2']);
    const data = { mate, sheet_a: a, sheet_b: b };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: 1,
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 6 }, sheet_b: { lastFilledAiFloor: 6 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 5, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold(mode);
  }

  async function failRefillAndDisposeSqlite(tag: string) {
    setupMode('sqlite', tag);
    await seedRefill6to12('sqlite');
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForMode('sqlite', tableData, key, floors.map((n: number) => `refill-${n}`)));
    // 首批保存后刷新时：先 notify 抛错进入 failManualRefillSession，再让收尾重载也降级触发 disposeStorageProvider
    const notifySpy = vi.spyOn(updateSignal, 'notifyTableDataUpdated_ACU').mockImplementationOnce(() => {
      throw new Error('PUBLISH_NOTIFY_FAIL');
    });
    const reloadSpy = vi.spyOn(storageStrategy, 'reloadStorageProvider').mockResolvedValueOnce({
      ok: false, degraded: true, source: 'merged', failureCode: 'provider_fallback', error: 'RELOAD_DEGRADED_ON_CLEANUP',
    } as any);

    const failed = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    notifySpy.mockRestore();
    reloadSpy.mockRestore();
    expect(failed.success).toBe(false);
    expect(failed.committedBucketCount).toBe(1);
    // 确认收尾路径确实销毁了过期 SQLite 实例
    expect(storageStrategy.getActiveStorageProvider()).toBeNull();
    expect(storageStrategy.getStorageRuntimeHealth_ACU().status).toBe('disposed');
  }

  it('B-2A-1：销毁 SQLite 实例后，紧接着自动填表可自动重建且新旧数据完整', async () => {
    await failRefillAndDisposeSqlite('auto-fill');
    advance(13);
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForMode('sqlite', tableData, key, floors.map((n: number) => `auto-${n}`)));

    const autoPlan = buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, '');
    const out = await executeAutoUpdatePlan_ACU(autoPlan, runtime.settings_ACU, vi.fn(), {
      processUpdates: processUpdates_ACU,
      processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      loadAllChatMessages: async () => {},
      purgeOldLayerData: async () => {},
      refreshData: refresh,
    });
    expect(out.success, out.errors?.join(';')).toBe(true);
    expect(storageStrategy.getActiveStorageProvider()?.mode).toBe('sqlite');
    expect(storageStrategy.getStorageRuntimeHealth_ACU().status).toBe('ready');

    const final = await cold('sqlite', true);
    expect(values(final.sheet_a)).toContain('refill-1');
    expect(values(final.sheet_a)).toContain('refill-2');
    expect(values(final.sheet_a)).toContain('auto-13');
    expect(values(final.sheet_b)).toEqual(['B原1', 'B原2']);
  });

  it('B-2A-2：销毁 SQLite 实例后，紧接着可视化编辑器读取与手动增删改保存可自动重建且数据正确', async () => {
    await failRefillAndDisposeSqlite('manual-crud');

    // 1. 界面读取
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    const store = useVisualizerStore();
    expect(values(store.tempData!.sheet_a)).toEqual(['refill-1', 'refill-2']);
    expect(values(store.tempData!.sheet_b)).toEqual(['B原1', 'B原2']);

    // 2. 手动修改行 + 新增行 + 删除行（登记待保存数据增量），并保存到聊天
    const row1Id = store.tempData!.sheet_a.content[1][0];
    store.tempData!.sheet_a.content[1][1] = '手改-1';
    recordVisualizerCellUpdate_ACU(store, 'sheet_a', row1Id, '名称', '手改-1');
    const tempRowId = createVisualizerTempRowId_ACU();
    store.tempData!.sheet_a.content.push([tempRowId, '手增-99']);
    recordVisualizerRowInsert_ACU(store, 'sheet_a', tempRowId);
    const delRowId = store.tempData!.sheet_b.content[2][0];
    store.tempData!.sheet_b.content.splice(2, 1); // 删除 B原2
    recordVisualizerRowDelete_ACU(store, 'sheet_b', delRowId);
    expect(await useVisualizerSave().saveDataToCurrentMessage()).toBe(true);

    // 验证落盘后严格回放与重建后的 SQLite provider 数据一致
    const final = await cold('sqlite', true);
    expect(values(final.sheet_a)).toEqual(['手改-1', 'refill-2', '手增-99']);
    expect(values(final.sheet_b)).toEqual(['B原1']);
  });

  it('B-2A-3：销毁 SQLite 实例后，紧接着一键追平可自动重建且不漏不重', async () => {
    await failRefillAndDisposeSqlite('catch-up');
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForMode('sqlite', tableData, key, floors.map((n: number) => `catchup-${n}`)));

    const out = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(out.success, out.error).toBe(true);
    expect(host.respond.mock.calls.flatMap(([input]) => input.floors)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(storageStrategy.getActiveStorageProvider()?.mode).toBe('sqlite');
    expect(storageStrategy.getStorageRuntimeHealth_ACU().status).toBe('ready');

    const final = await cold('sqlite', true);
    expect(values(final.sheet_a)).toEqual([
      'refill-1', 'refill-2',
      ...Array.from({ length: 10 }, (_, i) => `catchup-${i + 3}`),
    ]);
    expect(values(final.sheet_b)).toEqual(['B原1', 'B原2']);
  });

  it('B-2B：SQLite 零提交失败恢复清理前原数据后，SQLite provider 与聊天数据须保持一致（不留清理后空表）', async () => {
    setupMode('sqlite', 'zero-commit-restore');
    // 构造存档在第 4 楼、第 6 楼有新写入；重填范围 5..6（不走 candidateChat，走第 8506 行直接 reloadStorageProvider 清空第 6 楼数据）
    advance(6);
    const a = makeSheet('sheet_a', 'A', 0, 1);
    const b = makeSheet('sheet_b', 'B', 1, 0);
    a.content.push(['1', 'A原1']);
    b.content.push(['1', 'B原1']);
    const data = { mate, sheet_a: a, sheet_b: b };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: 1,
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 4 }, sheet_b: { lastFilledAiFloor: 4 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 3, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold('sqlite');

    // 第 5..6 楼正常追平一次，落盘 'A五六'
    host.respond.mockImplementationOnce(async () => insertForMode('sqlite', runtime.currentJsonTableData_ACU!, 'sheet_a', ['A五六']));
    const preCatch = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(preCatch.success, preCatch.error).toBe(true);
    await cold('sqlite', true);
    expect(values(storageStrategy.getActiveStorageProvider()!.getCurrentData()!.sheet_a)).toEqual(['A原1', 'A五六']);

    // 现在手动重填最近 2 楼（第 5..6 楼），让 AI 在第 1 批就抛错（committedBucketCount=0），触发恢复清理前原数据！
    runtime.settings_ACU.manualUpdateContextDepth = 2;
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    host.respond.mockReset().mockRejectedValueOnce(new Error('FIRST_BUCKET_AI_FAIL'));
    const failed = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(failed.success).toBe(false);
    expect(failed.committedBucketCount).toBeUndefined();

    // 关键断言：聊天里已恢复 ['A原1', 'A五六']，如果此时 live SQLite provider 还处于清理后的 ['A原1'] 且状态为 ready，则发生内存/磁盘分叉！
    expect(values((await replay(true)).sheet_a)).toEqual(['A原1', 'A五六']);
    const active = storageStrategy.getActiveStorageProvider();
    if (active && storageStrategy.getStorageRuntimeHealth_ACU().status === 'ready') {
      expect(values(active.getCurrentData()!.sheet_a)).toEqual(['A原1', 'A五六']);
    }

    // 紧接着直接执行一次第 7 楼自动填表（不经冷启动），不能丢失 'A五六'
    advance(7);
    host.respond.mockReset().mockImplementation(async () =>
      insertForMode('sqlite', runtime.currentJsonTableData_ACU!, 'sheet_a', ['A七楼']));
    const autoPlan = buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, '');
    const autoOut = await executeAutoUpdatePlan_ACU(autoPlan, runtime.settings_ACU, vi.fn(), {
      processUpdates: processUpdates_ACU,
      processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      loadAllChatMessages: async () => {},
      purgeOldLayerData: async () => {},
      refreshData: refresh,
    });
    expect(autoOut.success, autoOut.errors?.join(';')).toBe(true);
    const afterAuto = await cold('sqlite', true);
    expect(values(afterAuto.sheet_a)).toEqual(['A原1', 'A五六', 'A七楼']);
  });

  it('B-2C：成功路径统计 reloadStorageProvider 次数无多余重载；native 模式失败收尾不调用 SQLite reload/dispose', async () => {
    // 1. SQLite 成功路径（存档 4 楼，重填 5..6 楼，仅 1 批）
    setupMode('sqlite', 'success-count');
    advance(6);
    const a = makeSheet('sheet_a', 'A', 0, 1);
    a.content.push(['1', 'A原']);
    const data = { mate, sheet_a: a };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: 1,
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 4 } },
    });
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 3, isolationKey: '', checkpoint: root.checkpoint! });
    write();
    await cold('sqlite');

    runtime.settings_ACU.manualUpdateContextDepth = 2;
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    const reloadSpy = vi.spyOn(storageStrategy, 'reloadStorageProvider');
    const disposeSpy = vi.spyOn(storageStrategy, 'disposeStorageProvider');
    host.respond.mockImplementation(async () => insertForMode('sqlite', runtime.currentJsonTableData_ACU!, 'sheet_a', ['A新']));
    const ok = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(ok.success, ok.error).toBe(true);
    // 重填范围 5..6 不跨存档：仅清理后重载 1 次，无额外失败收尾重载，且不销毁 provider
    expect(reloadSpy.mock.calls.length).toBeLessThanOrEqual(2);
    expect(disposeSpy).not.toHaveBeenCalled();
    reloadSpy.mockRestore();
    disposeSpy.mockRestore();

    // 2. native 模式失败收尾：不触发 reloadStorageProvider，也不触发 disposeStorageProvider
    setupMode('native', 'native-unaffected');
    await seedRefill6to12('native');
    const nativeReloadSpy = vi.spyOn(storageStrategy, 'reloadStorageProvider');
    const nativeDisposeSpy = vi.spyOn(storageStrategy, 'disposeStorageProvider');
    const notifySpy = vi.spyOn(updateSignal, 'notifyTableDataUpdated_ACU').mockImplementationOnce(() => {
      throw new Error('NATIVE_NOTIFY_FAIL');
    });
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForMode('native', tableData, key, floors.map((n: number) => `native-${n}`)));
    const nativeFail = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    notifySpy.mockRestore();
    expect(nativeFail.success).toBe(false);
    expect(nativeFail.committedBucketCount).toBe(1);
    expect(nativeReloadSpy).not.toHaveBeenCalled();
    expect(nativeDisposeSpy).not.toHaveBeenCalled();
  });
});
