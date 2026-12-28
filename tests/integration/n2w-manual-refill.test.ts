// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import * as storageStrategy from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU } from '../../src/service/table/update-orchestrator';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import * as updateSignal from '../../src/shared/table-data-update-signal';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'n2w-manual-refill', template: '', respond: vi.fn(), save: vi.fn() }));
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
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(name: 'A' | 'B') {
  const uid = `sheet_${name.toLowerCase()}`;
  const orderNo = name === 'A' ? 0 : 1;
  return {
    uid, name, orderNo,
    content: [['row_id', '名称']],
    sourceData: {
      note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);`,
    },
    updateConfig: { groupId: orderNo + 1, updateFrequency: 2, batchSize: 2, skipFloors: 0, contextDepth: 5 },
    exportConfig: {},
  };
}

async function replay() {
  clearLiveReplayCache_ACU();
  const state = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false, backgroundFixation: 'skip', skipSnapshotCache: true,
  });
  expect(state).not.toBeNull();
  return state!.data as Record<string, any>;
}

async function refresh() {
  runtime._set_currentJsonTableData_ACU(await replay());
}

describe.each(['native', 'sqlite'] as const)('N2W 手动重填对抗 (%s)', mode => {
  const disk = `tests/integration/.n2w-manual-refill-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `n2w-manual-refill-${mode}`;
    host.respond.mockReset();
    host.save.mockReset().mockImplementation(async () => write());
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, vectorMemoryEnabled: false, tableMaxRetries: 1,
      manualUpdateBatchSize: 2, manualUpdateContextDepth: 12, maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, tableApiPreset: '', tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
  });

  afterEach(() => {
    storageStrategy.disposeStorageProvider();
    rmSync(disk, { force: true });
    vi.restoreAllMocks();
  });

  async function cold() {
    storageStrategy.disposeStorageProvider();
    host.chat = read();
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await storageStrategy.reloadStorageProvider()).ok).toBe(true);
    expect(storageStrategy.getCurrentProviderMode()).toBe(mode);
    return runtime.currentJsonTableData_ACU as Record<string, any>;
  }

  async function seed(rootFloor = 6, totalFloors = 12) {
    advance(totalFloors);
    const data = { mate, sheet_a: makeSheet('A'), sheet_b: makeSheet('B') };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    data.sheet_a.content.push(['1', 'A原1'], ['2', 'A原2']);
    data.sheet_b.content.push(['1', 'B原1'], ['2', 'B原2']);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: rootFloor }, sheet_b: { lastFilledAiFloor: rootFloor } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: rootFloor - 1, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold();
  }

  const insert = (key: string, names: string[]) => `<tableEdit><!--\n${names.map(name => mode === 'sqlite'
    ? `INSERT INTO ${key}(name) VALUES('${name}');`
    : `insertRow(${key === 'sheet_a' ? 0 : 1},{"0":"${name}"})`).join('\n')}\n--></tableEdit>`;

  const requests = () => host.respond.mock.calls.map(([input, , options]) => [options.targetSheetKeys[0], input.floors]);

  it('手动重填停下后用一键追平接着填完（含最后一批空响应），旧重填会话不能再执行一遍', async () => {
    await seed(6, 12);
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`)));

    // 1. 手动重填 1..12，在第 2 批后停下（已提交 1..4）
    const first = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, {
      clearBeforeUpdate: true,
      onProgress: e => {
        if (e.phase === 'preparing' && requests().length === 2) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    runtime._set_wasStoppedByUser_ACU(false);
    expect(first.success).toBe(false);
    await cold();

    // 2. 用一键追平补完 5..12（让最后一批含 12 楼的请求返回空响应）
    let emptyBatchFloors: number[] = [];
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) => {
      if (floors.includes(12)) {
        emptyBatchFloors = [...floors];
        return '<tableEdit><!--\n--></tableEdit>';
      }
      return insert(key, floors.map((n: number) => `${key}-${n}`));
    });
    const caught = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(caught.success, caught.error).toBe(true);
    const expectedValues = Array.from({ length: 12 }, (_, i) => i + 1)
      .filter(f => !emptyBatchFloors.includes(f))
      .map(f => `sheet_a-${f}`);
    const afterCatchUp = await cold();
    expect(values(afterCatchUp.sheet_a)).toEqual(expectedValues);

    // 3. 再次尝试续跑旧的手动重填会话：必须拒绝且 0 次 AI 请求，原行不变
    host.respond.mockReset();
    const staleResume = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, {
      clearBeforeUpdate: true, resumeSession: true,
    });
    expect(staleResume.success).toBe(false);
    expect(host.respond).not.toHaveBeenCalled();
    expect(values((await cold()).sheet_a)).toEqual(expectedValues);
  });

  it('手动重填停下后，一键追平中途再停下，之后续跑旧重填会话只补剩余楼层不重复', async () => {
    await seed(6, 12);
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`)));

    const first = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, {
      clearBeforeUpdate: true,
      onProgress: e => {
        if (e.phase === 'preparing' && requests().length === 2) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    runtime._set_wasStoppedByUser_ACU(false);
    expect(first.success).toBe(false);
    await cold(); // 已提交 1..4

    // 一键追平中途在第 3 次请求停止
    const stop = new AbortController();
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) => {
      if (host.respond.mock.calls.length === 3) stop.abort();
      return insert(key, floors.map((n: number) => `${key}-${n}`));
    });
    const partialCatchUp = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh, { abortController: stop });
    expect(partialCatchUp.outcome).toBe('stopped');
    const committedCatchUpFloors = requests().slice(0, 2).flatMap(([, floors]) => floors);
    const lastCommittedFloor = committedCatchUpFloors.at(-1)!;
    await cold();

    // 再用手动重填续跑：只能请求剩余楼层（lastCommittedFloor+1..12），不能重跑已追平楼层
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`)));
    const resumed = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, {
      clearBeforeUpdate: true, resumeSession: true,
    });
    expect(resumed.success, resumed.error).toBe(true);
    const expectedRemaining = Array.from({ length: 12 - lastCommittedFloor }, (_, i) => lastCommittedFloor + 1 + i);
    expect(requests().flatMap(([, floors]) => floors)).toEqual(expectedRemaining);
    expect(values((await cold()).sheet_a)).toEqual(Array.from({ length: 12 }, (_, i) => `sheet_a-${i + 1}`));
  });

  it('双表手动重填停下后，一键追平只追完表 A，再续跑旧重填只跑表 B，不重复跑表 A', async () => {
    await seed(6, 12);
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`)));

    // 停在表 A 提交 2 批后（表 B 还没开始）
    const first = await orchestrateManualUpdate_ACU(['sheet_a', 'sheet_b'], processUpdates_ACU, refresh, {
      clearBeforeUpdate: true,
      onProgress: e => {
        if (e.phase === 'preparing' && requests().length === 2) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    runtime._set_wasStoppedByUser_ACU(false);
    expect(first.success).toBe(false);
    await cold();

    // 只对表 A 一键追平
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`)));
    const catchA = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(catchA.success, catchA.error).toBe(true);
    await cold();

    // 续跑双表重填会话：只能跑表 B，不能重跑表 A
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`)));
    const resumeBoth = await orchestrateManualUpdate_ACU(['sheet_a', 'sheet_b'], processUpdates_ACU, refresh, {
      clearBeforeUpdate: true, resumeSession: true,
    });
    expect(resumeBoth.success, resumeBoth.error).toBe(true);
    expect(requests().every(([key]) => key === 'sheet_b')).toBe(true);
    const final = await cold();
    expect(values(final.sheet_a)).toEqual(Array.from({ length: 12 }, (_, i) => `sheet_a-${i + 1}`));
    expect(values(final.sheet_b)).toEqual(Array.from({ length: 12 }, (_, i) => `sheet_b-${i + 1}`));
  });

  it('首批请求期间切聊（且保存前缺少指导表），原聊天不丢行，新聊天不受污染', async () => {
    await seed(6, 12);
    // 确保聊天没有指导表，触发 refillGuide 提前落盘路径
    delete host.chat[0].TavernDB_ACU_ChatSheetGuide;
    write();
    await cold();

    const originalId = host.id;
    const otherChat = Array.from({ length: 12 }, (_, i) => ({ is_user: false, mes: `other-${i + 1}` }));
    const otherBefore = JSON.stringify(otherChat);

    host.respond.mockImplementation(async () => {
      host.id = 'other-chat';
      host.chat = otherChat;
      runtime._set_currentChatFileIdentifier_ACU('other-chat');
      runtime._set_allChatMessages_ACU(otherChat);
      return insert('sheet_a', ['不应写入']);
    });

    const out = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(out.success).toBe(false);
    expect(JSON.stringify(otherChat)).toBe(otherBefore);

    host.id = originalId;
    runtime._set_currentChatFileIdentifier_ACU(originalId);
    const restored = await cold();
    expect(values(restored.sheet_a)).toEqual(['A原1', 'A原2']);
    expect(values(restored.sheet_b)).toEqual(['B原1', 'B原2']);
  });

  it('首批保存成功但界面通知刷新抛出异常时，已保存的行还在，旧数据与旧索引不写回', async () => {
    await seed(6, 12);
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`)));

    // 模拟首批严格保存成功后，界面刷新通知抛错
    const spy = vi.spyOn(updateSignal, 'notifyTableDataUpdated_ACU').mockImplementationOnce(() => {
      throw new Error('UI_REFRESH_EXPLODED');
    });

    const out = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    spy.mockRestore();
    expect(out.success).toBe(false);

    // 冷启动核对磁盘：第 1 批（1..2 楼）必须还在，旧行「A原1/A原2」与旧进度(6)不能被写回
    const after = await cold();
    expect(values(after.sheet_a)).toEqual(['sheet_a-1', 'sheet_a-2']);
    expect(resolveTableHistoryStateFromChat_ACU(host.chat, {
      sheetKey: 'sheet_a', isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
    }).lastCompletedAiFloor).toBe(2);
    // 原未选中的表 B 完好无损
    expect(values(after.sheet_b)).toEqual(['B原1', 'B原2']);
  });

  it('首批保存成功但 reloadStorageProvider 抛出异常时（SQLite 早期批次），已保存的行还在，旧数据与旧索引不写回', async () => {
    if (mode !== 'sqlite') return;
    await seed(6, 12);
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`)));

    const origReload = storageStrategy.reloadStorageProvider;
    const spy = vi.spyOn(storageStrategy, 'reloadStorageProvider').mockImplementationOnce(async () => {
      throw new Error('POST_SAVE_RELOAD_EXPLODED');
    });

    const out = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    spy.mockRestore();
    expect(out.success).toBe(false);
    expect(out.committedBucketCount).toBe(1);
    expect(out.dataCommitted).toBe(true);
    expect(out.error).toContain('数据已保存到聊天');
    expect(out.error).toContain('运行时刷新失败');
    expect(out.error).not.toContain('已恢复清理前的');

    // 关键断言：首批已落盘，绝不能因 post-save reload 抛异常而被当成 committedBucketCount===0 写回旧数据和旧索引！
    const after = await cold();
    expect(values(after.sheet_a)).toEqual(['sheet_a-1', 'sheet_a-2']);
    expect(resolveTableHistoryStateFromChat_ACU(host.chat, {
      sheetKey: 'sheet_a', isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
    }).lastCompletedAiFloor).toBe(2);
    expect(origReload).toBeDefined();
  });

  it('首批保存成功但 reloadStorageProvider 返回失败/降级结果时（SQLite 早期批次），计入已提交并停止，不写回旧备份', async () => {
    if (mode !== 'sqlite') return;
    await seed(6, 12);
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) =>
      insert(key, floors.map((n: number) => `${key}-${n}`)));

    const spy = vi.spyOn(storageStrategy, 'reloadStorageProvider').mockResolvedValueOnce({
      ok: false, degraded: true, source: 'merged', failureCode: 'sqlite_reload_failed', error: 'RELOAD_DEGRADED',
    } as any);

    const out = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    spy.mockRestore();
    expect(out.success).toBe(false);
    expect(out.committedBucketCount).toBe(1);
    expect(out.dataCommitted).toBe(true);
    expect(out.error).toContain('数据已保存到聊天');
    expect(out.error).toContain('运行时刷新失败');
    expect(out.error).not.toContain('已恢复清理前的');
    expect(host.respond).toHaveBeenCalledTimes(1);

    const after = await cold();
    expect(values(after.sheet_a)).toEqual(['sheet_a-1', 'sheet_a-2']);
    expect(resolveTableHistoryStateFromChat_ACU(host.chat, {
      sheetKey: 'sheet_a', isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
    }).lastCompletedAiFloor).toBe(2);
    expect(values(after.sheet_b)).toEqual(['B原1', 'B原2']);
  });
});
