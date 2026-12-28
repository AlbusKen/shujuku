// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { readIsolatedTagData_ACU } from '../../src/data/repositories/chat-message-data-repo';
import { getLatestFrameSheetCheckpoint_ACU } from '../../src/service/table/storage-frame-v2-sheet-events';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { buildAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { runTableWriteTransaction_ACU } from '../../src/service/table/table-write-transaction';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { clearManualRefillSheetDataInRange_ACU, purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import { disposeStorageProvider, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { buildCurrentTableCheckpoint_ACU, restoreTableCheckpointToLatestAi_ACU } from '../../src/service/table/table-checkpoint-transfer';
import { prepareManualCatchUpPlan_ACU, executeCardUpdateCore_ACU, orchestrateManualUpdate_ACU, processUpdatesBatch_ACU } from '../../src/service/table/update-orchestrator';
import { getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useToastStore } from '../../src/presentation-v2/stores/toast-store';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { persistTableMutationLogV2_ACU, collectV2FullCheckpointIndices_ACU, writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { collectScheduleSummaryFromFramesV2_ACU, clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'new-table-start', template: '', respond: vi.fn() }));
vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async () => ({ messages: [{ role: 'user', content: '填表' }] }),
}));
vi.mock('../../src/shared/host-api', async original => ({
  ...(await original<typeof import('../../src/shared/host-api')>()),
  SillyTavern_API_ACU: { getCurrentChatId: () => host.id, chatId: host.id },
}));
vi.mock('../../src/data/gateways/chat-gateway', async original => ({
  ...(await original<typeof import('../../src/data/gateways/chat-gateway')>()),
  getChatArray_ACU: () => host.chat,
  getCurrentChatId_ACU: () => host.id,
  saveChatToHostStrict_ACU: vi.fn().mockResolvedValue(undefined),
  saveChatToHost_ACU: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../src/data/repositories/profile-repo', async original => ({
  ...(await original<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));
vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: async () => host.chat,
  updateReadableLorebookEntry_ACU: vi.fn().mockResolvedValue(undefined),
  getCombinedWorldbookContent_ACU: async () => '',
  refreshMergedDataAndNotify_ACU: async () => {
    // 首次仅设置模板时没有可回放的完整存档，沿用模板提交后的运行时数据。
    if (collectV2FullCheckpointIndices_ACU(host.chat, '').length) await refresh();
  },
}));

async function replay() {
  clearLiveReplayCache_ACU();
  const result = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false, backgroundFixation: 'skip', skipSnapshotCache: true,
  });
  expect(result).not.toBeNull();
  return result!.data as Record<string, any>;
}

async function refresh() {
  runtime._set_currentJsonTableData_ACU(await replay());
}

async function save() {
  const saved = await useVisualizerSave().saveTemplateToCurrentChat();
  expect(saved, useToastStore().items.map(item => item.text).join('；')).toBe(true);
}

async function applyTemplate(template: Record<string, any>) {
  const result = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify(template), {
    presetName: '切换模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(result.saved, result.error).toBe(true);
}

async function switchTemplate(template: Record<string, any>) {
  host.chat.push({ is_user: false, mes: '切换模板' });
  await applyTemplate(template);
}

describe.each(['native', 'sqlite'] as const)('加入覆盖楼层 (%s)', mode => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    host.chat = [{ is_user: false, mes: '初始数据' }];
    host.template = '';
    host.respond.mockReset();
    runtime._set_wasStoppedByUser_ACU(false);
    Object.assign(runtime.settings_ACU, {
      manualUpdateContextDepth: 5, manualUpdateBatchSize: 5, skipUpdateFloors: 0,
      retainRecentLayers: 2, vectorMemoryEnabled: false,
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
    runtime.settings_ACU.storageMode = mode;
    runtime.settings_ACU.dataIsolationEnabled = false;
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    clearLiveReplayCache_ACU();
  });

  afterEach(() => disposeStorageProvider());

  function history(sheetKey: string) {
    return resolveTableHistoryStateFromChat_ACU(host.chat, {
      sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
    });
  }

  async function init(withRow = false) {
    const store = useVisualizerStore();
    store.loadSnapshot({ mate: { type: 'chatSheets', version: 1 } });
    useVisualizerData().addSheet('A');
    const key = store.currentSheetKey!;
    host.template = JSON.stringify(store.tempData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const data = JSON.parse(host.template);
    // 只含空表壳的初始库会被编辑器降级为仅模板，保留一行实际数据但不产生填表事件。
    if (withRow) data[key].content.push(['1', '原始', '未填表']);
    const root = buildCanonicalFullCheckpoint_ACU({ data, reason: 'init', createdAt: Date.now() });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: host.chat.length - 1, isolationKey: '', checkpoint: root.checkpoint });
    await refresh();
    return key;
  }

  async function fill(sheetKey: string, rowId: string) {
    const data = await replay();
    const key = data[sheetKey] ? sheetKey : getSortedSheetKeys_ACU(data)[0];
    const sheet = { ...data[key], uid: sheetKey };
    const cells = [rowId, 'A', `行${rowId}`];
    sheet.content.push(cells);
    host.chat.push({ is_user: false, mes: `填写${rowId}` });
    const ddl = sheet.sourceData.ddl;
    const saved = await runTableWriteTransaction_ACU({
      source: 'manual_fill', reason: '填写 A', writeSet: [{ kind: 'all' }],
    }, transactionContext => persistTableMutationLogV2_ACU({
      transactionContext,
      source: 'manual_fill', afterData: { ...data, [sheetKey]: sheet },
      operations: mode === 'sqlite' ? [{ kind: 'sql_sheet_batch', sheetKey, statements: [
        `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).join(', ')}) VALUES (${rowId}, 'A', '行${rowId}');`,
      ] }] : [{ kind: 'row_upsert', sheetKey, rowId, cells }],
      filledSheetKeys: [sheetKey], candidateChangedSheetKeys: [sheetKey], groupKeys: [],
      targetMessageIndex: host.chat.length - 1, isolationKey: '', strictSave: true,
    }));
    expect(saved.saved, saved.error).toBe(true);
    await refresh();
  }

  function advance(floor: number) {
    while (host.chat.length < floor) host.chat.push({ is_user: false, mes: `楼层 ${host.chat.length + 1}` });
  }

  function checkpoint(key: string, floor: number) {
    const frame = readIsolatedTagData_ACU(host.chat[floor - 1], '')?.storageFrame;
    return getLatestFrameSheetCheckpoint_ACU(frame, key);
  }

  async function addAt(floor: number, rename = false) {
    advance(floor);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    if (rename) useVisualizerConfigEditing().renameSheet('B');
    useVisualizerData().addSheet(rename ? 'A' : 'C');
    const added = useVisualizerStore().currentSheetKey!;
    await save();
    await refresh();
    expect(checkpoint(added, floor)?.timeline?.kind).toBe('sheet_introduction');
    return added;
  }

  async function plans(key: string, covered: number, source?: Record<string, any>, catchUpCovered = covered) {
    const data = source ?? await replay();
    const auto = buildAutoUpdatePlan_ACU(host.chat, data, { autoUpdateFrequency: 1 }, '');
    const manual = await prepareManualCatchUpPlan_ACU([key]);
    expect(manual.success, manual.error).toBe(true);
    const pending = host.chat.slice(covered).map((_, i) => i + covered);
    expect.soft(auto.tablesToUpdate.find(item => item.sheetKey === key)?.allIndices ?? []).toEqual(pending);
    expect.soft(manual.plan?.waves.flatMap(wave => wave.messageIndices)).toEqual(host.chat.slice(catchUpCovered).map((_, i) => i + catchUpCovered));
  }

  function verifyBaseline(key: string, floor: number) {
    expect.soft(history(key)).toMatchObject({ lastImportBaselineAiFloor: floor, lastCompletedAiFloor: floor,
      lastTrackedUpdateAiFloor: 0, hasTrackedUpdate: false });
    expect.soft(collectScheduleSummaryFromFramesV2_ACU(host.chat, '')[key]?.lastImportBaselineAiFloor ?? 0).toBe(floor);
  }

  it('第 20 层新增，自动从 21、追平从首楼开始，原表不变', async () => {
    const key = await init();
    await fill(key, '1');
    const added = await addAt(20);
    advance(22);
    await plans(key, 2);
    await plans(added, 20, undefined, 0);
    verifyBaseline(added, 20);
    expect(checkpoint(added, 20)?.scheduleSummary).toEqual({ lastImportBaselineAiFloor: 20 });
  });

  it('第 20 层首次建表仍从首楼开始', async () => {
    advance(20);
    const key = await init();
    advance(22);
    verifyBaseline(key, 0);
    await plans(key, 0);
  });

  async function restoreAtSix() {
    const original = await init(true);
    expect((await reloadStorageProvider()).ok).toBe(true);
    const snapshot = buildCurrentTableCheckpoint_ACU();
    advance(6);
    const restored = await restoreTableCheckpointToLatestAi_ACU(snapshot);
    expect(restored.success, restored.error).toBe(true);
    expect(collectV2FullCheckpointIndices_ACU(host.chat, '')).toEqual([5]);
    await refresh();
    verifyBaseline(original, 6);
    return original;
  }

  async function reload() {
    host.chat = JSON.parse(JSON.stringify(host.chat));
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
  }

  it.each(['换模板', '编辑器'])('恢复完整存档后同楼%s加表，重载和压缩后都从第 7 楼开始', async entry => {
    const original = await restoreAtSix();
    let added: string;
    if (entry === '编辑器') {
      added = await addAt(6);
    } else {
      const store = useVisualizerStore();
      store.loadSnapshot(JSON.parse(host.template));
      useVisualizerData().addSheet('C');
      await applyTemplate(store.tempData!);
      added = getSortedSheetKeys_ACU(await replay()).find(key => key !== original)!;
    }
    expect(checkpoint(added, 6)?.timeline?.kind).toBe('sheet_introduction');
    expect.soft(checkpoint(added, 6)?.scheduleSummary?.lastImportBaselineAiFloor).toBe(6);
    await reload();
    advance(7);
    verifyBaseline(added, 6);
    await plans(added, 6, undefined, 0);
    advance(30);
    await purgeOldLayerData_ACU();
    expect(collectV2FullCheckpointIndices_ACU(host.chat, '')).toEqual([28]);
    await reload();
    verifyBaseline(original, 6);
    verifyBaseline(added, 6);
    await plans(added, 6, undefined, 0);
  });

  it.each([undefined, 0])('同楼旧引入基线为 %s 时只读推导，不写回历史', async floor => {
    await restoreAtSix();
    const added = await addAt(6);
    const intro = checkpoint(added, 6)!;
    if (floor === undefined) delete intro.scheduleSummary;
    else intro.scheduleSummary = { lastImportBaselineAiFloor: floor };
    const before = JSON.stringify(host.chat);
    await reload();
    expect(checkpoint(added, 6)?.scheduleSummary?.lastImportBaselineAiFloor).toBe(floor);
    verifyBaseline(added, 6);
    expect(JSON.stringify(host.chat)).toBe(before);
  });

  it.each([1, 6])('第 %s 楼首次使用整套模板，无表格历史时所有表从首楼开始', async floor => {
    advance(floor);
    const store = useVisualizerStore();
    store.loadSnapshot({ mate: { type: 'chatSheets', version: 1 } });
    useVisualizerData().addSheet('A');
    host.template = JSON.stringify(store.tempData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    useVisualizerData().addSheet('C');
    await applyTemplate(store.tempData!);
    const data = runtime.currentJsonTableData_ACU!;
    const keys = getSortedSheetKeys_ACU(data);
    expect(keys).toHaveLength(2);
    for (const key of keys) {
      verifyBaseline(key, 0);
      await plans(key, 0, data);
    }
  });

  it.each([false, true])('首批表隐藏恢复不是新增，已有填写=%s', async filled => {
    const key = await init(!filled);
    if (filled) await fill(key, '1');
    const added = await addAt(5);
    const data = await replay();
    await switchTemplate({ mate: data.mate, [added]: data[added] });
    expect((await replay())[key]).toBeUndefined();
    await switchTemplate(JSON.parse(host.template));
    await refresh();
    expect((await replay())[key].content.slice(1)).toEqual(filled ? [['1', 'A', '行1']] : [['1', '原始', '未填表']]);
    expect(history(key).lastCompletedAiFloor).toBe(filled ? 2 : 0);
    await plans(key, filled ? 2 : 0);
  });

  it('旧格式引入没有覆盖字段，只读推导不写回聊天', async () => {
    await init(true);
    const added = await addAt(20);
    // 旧版保存的相同操作不写加入基线，亦不保留空摘要。
    host.chat = JSON.parse(JSON.stringify(host.chat, (field, value) =>
      field === 'scheduleSummary' && value?.lastImportBaselineAiFloor === 20 ? undefined : value));
    runtime._set_allChatMessages_ACU(host.chat);
    expect(checkpoint(added, 20)?.scheduleSummary).toBeUndefined();
    const before = JSON.stringify(host.chat);
    verifyBaseline(added, 20);
    expect(JSON.stringify(host.chat)).toBe(before);
  });

  it('压缩到完整存档后重新载入仍从加入下一层填', async () => {
    await init(true);
    const added = await addAt(20);
    advance(45);
    await purgeOldLayerData_ACU();
    expect(collectV2FullCheckpointIndices_ACU(host.chat, '')).toEqual([43]);
    host.chat = JSON.parse(JSON.stringify(host.chat));
    runtime._set_allChatMessages_ACU(host.chat);
    await refresh();
    verifyBaseline(added, 20);
    await plans(added, 20, undefined, 0);
  });

  it('压缩边界恰好在引入楼层，保留已保存的加入基线', async () => {
    await init(true);
    const added = await addAt(25);
    advance(26);
    await purgeOldLayerData_ACU();
    expect(collectV2FullCheckpointIndices_ACU(host.chat, '')).toEqual([24]);
    host.chat = JSON.parse(JSON.stringify(host.chat));
    runtime._set_allChatMessages_ACU(host.chat);
    await refresh();
    verifyBaseline(added, 25);
    await plans(added, 25, undefined, 0);
  });

  it('加入后连续填写，从最新进度继续', async () => {
    await init(true);
    const added = await addAt(20);
    await fill(added, '1');
    await fill(added, '2');
    advance(24);
    expect((await replay())[added].content.slice(1)).toEqual([['1', 'A', '行1'], ['2', 'A', '行2']]);
    expect(history(added).lastTrackedUpdateAiFloor).toBe(22);
    await plans(added, 22);
  });

  it.each(['隐藏恢复', '改名', '换键归并'])('已填表%s后追平沿用自己的进度', async action => {
    const key = await init();
    await fill(key, '1');
    const added = await addAt(5);
    const data = await replay();
    if (action === '隐藏恢复') {
      await switchTemplate({ mate: data.mate, [added]: data[added] });
      await switchTemplate(JSON.parse(host.template));
    } else if (action === '改名') {
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().currentSheetKey = key;
      useVisualizerConfigEditing().renameSheet('改名后');
      await save();
      expect((await replay())[key].name).toBe('改名后');
    } else {
      const { [key]: original, ...rest } = data;
      await switchTemplate({ ...rest, sheet_rekey: { ...original, uid: 'sheet_rekey' } });
    }
    await refresh();
    advance(7);
    const active = getSortedSheetKeys_ACU(await replay()).find(k => k !== added)!;
    expect(history(active).lastTrackedUpdateAiFloor).toBe(2);
    expect((await prepareManualCatchUpPlan_ACU([active])).plan?.waves.flatMap(w => w.messageIndices)).toEqual([2, 3, 4, 5, 6]);
  });

  it('A 改名 B 同批新建 A，只有新 A 从加入层之后起算', async () => {
    const key = await init();
    await fill(key, '1');
    const added = await addAt(20, true);
    advance(22);
    expect(history(key).lastCompletedAiFloor).toBe(2);
    verifyBaseline(added, 20);
    await plans(added, 20, undefined, 0);
    await plans(key, 2);
  });

  it('已隐藏的 A 与另一张改名为 A 的表不归并、不共享填写记录', async () => {
    const key = await init();
    await fill(key, '1');
    const added = await addAt(5);
    await fill(added, '1');
    const data = await replay();
    await switchTemplate({ mate: data.mate, [added]: data[added] });
    await refresh();
    advance(8);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerConfigEditing().renameSheet('A');
    await save();
    const restored = await replay();
    expect(restored[key]).toBeUndefined();
    expect(restored[added].name).toBe('A');
    expect(history(key).lastTrackedUpdateAiFloor).toBe(2);
    expect(history(added).lastTrackedUpdateAiFloor).toBe(6);
    const summary = collectScheduleSummaryFromFramesV2_ACU(host.chat, '');
    expect(summary[key].lastFilledAiFloor).toBe(2);
    expect(summary[added].lastFilledAiFloor).toBe(6);
  });

  it.each([false, true])('重填前清理，保留同批引入=%s，不得出现填写事件', async rename => {
    const original = await init(true);
    const added = await addAt(4, rename);
    await clearManualRefillSheetDataInRange_ACU([0, 1, 2, 3], [added]);
    expect(Boolean(checkpoint(added, 4))).toBe(rename);
    expect(history(added).hasTrackedUpdate).toBe(false);
    expect((await replay())[original].content.slice(1)).toEqual([['1', '原始', '未填表']]);
  });

  for (const rename of [false, true]) {
    it.each([false, true])(`从首楼重填，保留同批引入=${rename}，首批后停止=%s`, async stop => {
      const original = await init();
      await fill(original, '1');
      const added = await addAt(4, rename);
      advance(6);
      runtime.settings_ACU.manualUpdateContextDepth = 6;
      runtime.settings_ACU.manualUpdateBatchSize = 2;
      const data = await replay();
      const ddl = data[added].sourceData.ddl;
      const order = getSortedSheetKeys_ACU(data).indexOf(added);
      let count = 0;
      host.respond.mockImplementation(async () => {
        const n = ++count;
        const statement = mode === 'sqlite'
          ? `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).join(', ')}) VALUES (${n}, '重填', '批次${n}');`
          : `insertRow(${order}, {"0":"重填","1":"批次${n}"})`;
        return `<tableEdit><!--\n${statement}\n--></tableEdit>`;
      });
      const loaded = await reloadStorageProvider();
      expect(loaded.ok, loaded.error).toBe(true);
      const result = await orchestrateManualUpdate_ACU([added], (indices, update, options) =>
        processUpdatesBatch_ACU(indices, update, options, (messages, index, kind, silent, keys, request, progress, abort) =>
          executeCardUpdateCore_ACU(messages, index, false, kind, silent, keys, request, abort ?? new AbortController(), progress)),
      refresh, { clearBeforeUpdate: true, onProgress: event => {
        if (stop && event.phase === 'preparing' && count === 1) runtime._set_wasStoppedByUser_ACU(true);
      } });
      runtime._set_wasStoppedByUser_ACU(false);
      expect(result.success, result.error).toBe(!stop);
      expect(count).toBe(stop ? 1 : 3);
      const after = await replay();
      expect(after[original].content.slice(1)).toEqual([['1', 'A', '行1']]);
      expect(history(original).lastCompletedAiFloor).toBe(2);
      expect(collectScheduleSummaryFromFramesV2_ACU(host.chat, '', { maxMessageIndex: 1 })[original].lastFilledAiFloor).toBe(2);
      expect(after[added].content.slice(1)).toEqual(Array.from({ length: count }, (_, i) => [String(i + 1), '重填', `批次${i + 1}`]));
      expect(history(added).lastTrackedUpdateAiFloor).toBe(stop ? 2 : 6);
      await plans(added, stop ? 2 : 6);
      expect.soft(history(added).lastCompletedAiFloor).toBe(stop ? 2 : 6);
      expect(collectScheduleSummaryFromFramesV2_ACU(host.chat, '')[added]?.lastFilledAiFloor).toBe(stop ? 2 : 6);
    });
  }
});
