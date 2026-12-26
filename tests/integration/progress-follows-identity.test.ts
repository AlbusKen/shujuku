// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { buildAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { runTableWriteTransaction_ACU } from '../../src/service/table/table-write-transaction';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { clearManualRefillSheetDataInRange_ACU, purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import { disposeStorageProvider, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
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

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'progress-identity', template: '', respond: vi.fn() }));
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
  refreshMergedDataAndNotify_ACU: async () => refresh(),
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

async function switchTemplate(template: Record<string, any>) {
  host.chat.push({ is_user: false, mes: '切换模板' });
  const result = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify(template), {
    presetName: '切换模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(result.saved, result.error).toBe(true);
}

describe.each(['native', 'sqlite'] as const)('填写进度跟随回放身份 (%s)', mode => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    host.chat = [{ is_user: false, mes: '初始数据' }];
    host.template = '';
    host.respond.mockReset();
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

  async function init() {
    const store = useVisualizerStore();
    store.loadSnapshot({ mate: { type: 'chatSheets', version: 1 } });
    useVisualizerData().addSheet('A');
    const key = store.currentSheetKey!;
    host.template = JSON.stringify(store.tempData);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const data = JSON.parse(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({ data, reason: 'init', createdAt: Date.now() });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 0, isolationKey: '', checkpoint: root.checkpoint });
    await refresh();
    return key;
  }

  async function fill(sheetKey: string, rowId: string) {
    const data = await replay();
    const key = getSortedSheetKeys_ACU(data)[0];
    const sheet = { ...data[key], uid: sheetKey };
    const cells = [rowId, 'A', `行${rowId}`];
    sheet.content.push(cells);
    host.chat.push({ is_user: false, mes: `填写${rowId}` });
    const ddl = sheet.sourceData.ddl;
    const saved = await runTableWriteTransaction_ACU({
      source: 'manual_fill', reason: '填写 A', writeSet: [{ kind: 'all' }],
    }, transactionContext => persistTableMutationLogV2_ACU({
      transactionContext,
      source: 'manual_fill', afterData: { mate: data.mate, [sheetKey]: sheet },
      operations: mode === 'sqlite' ? [{ kind: 'sql_sheet_batch', sheetKey, statements: [
        `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).join(', ')}) VALUES (${rowId}, 'A', '行${rowId}');`,
      ] }] : [{ kind: 'row_upsert', sheetKey, rowId, cells }],
      filledSheetKeys: [sheetKey], candidateChangedSheetKeys: [sheetKey], groupKeys: [],
      targetMessageIndex: host.chat.length - 1, isolationKey: '', strictSave: true,
    }));
    expect(saved.saved, saved.error).toBe(true);
    await refresh();
  }

  async function checkPlans(key: string) {
    host.chat.push({ is_user: false, mes: '待填' });
    const data = await replay();
    expect(data[key].content.slice(1)).toEqual([['1', 'A', '行1']]);
    const auto = buildAutoUpdatePlan_ACU(host.chat, data, { autoUpdateFrequency: 1 }, '');
    const manual = await prepareManualCatchUpPlan_ACU([key]);
    expect(manual.success, manual.error).toBe(true);
    const pending = host.chat.slice(2).map((_, i) => i + 2);
    expect.soft(auto.tablesToUpdate[0]?.allIndices).toEqual(pending);
    expect.soft(manual.plan?.waves[0]?.messageIndices).toEqual(pending);
    expect.soft(history(key).lastCompletedAiFloor).toBe(2);
    expect(collectScheduleSummaryFromFramesV2_ACU(host.chat, '')[key]?.lastFilledAiFloor).toBe(2);
  }

  it('正常切换同名异键模板保留填写进度', async () => {
    const key = await init();
    await fill(key, '1');
    const template = JSON.parse(host.template);
    await switchTemplate({ mate: template.mate, sheet_other: { ...template[key], uid: 'sheet_other' } });
    await refresh();
    await checkPlans(getSortedSheetKeys_ACU(await replay())[0]);
  });

  it('旧模板键写入形成同名锚点，冷回放归并后自动与追平都只填下一层', async () => {
    const key = await init();
    await fill('sheet_legacy', '1');
    const result = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
      updateRuntimeState: false, backgroundFixation: 'skip', skipSnapshotCache: true,
    });
    expect(result?.identityMerges).toContainEqual(expect.objectContaining({ fromKey: 'sheet_legacy', toKey: key }));
    await checkPlans(key);
    delete runtime.independentTableStates_ACU[key];
    await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
      updateRuntimeState: true, backgroundFixation: 'skip', skipSnapshotCache: true,
    });
    expect(runtime.independentTableStates_ACU[key]?.lastUpdatedAiFloor).toBe(2);
  });

  it('两键先后填写，取较新楼层且只保留归并后的摘要', async () => {
    const key = await init();
    await fill('sheet_legacy', '1');
    await fill(key, '2');
    expect((await replay())[key].content.slice(1)).toEqual([['1', 'A', '行1'], ['2', 'A', '行2']]);
    expect(history(key).lastCompletedAiFloor).toBe(3);
    expect(collectScheduleSummaryFromFramesV2_ACU(host.chat, '')).toEqual({ [key]: { lastFilledAiFloor: 3, lastChangedAiFloor: 3 } });
  });

  it('压缩至唯一完整存档再载入，数据与填写进度都在当前键', async () => {
    const key = await init();
    await fill('sheet_legacy', '1');
    for (let i = 0; i < 24; i++) host.chat.push({ is_user: false, mes: `后续 ${i}` });
    await purgeOldLayerData_ACU();
    expect(collectV2FullCheckpointIndices_ACU(host.chat, '')).toEqual([host.chat.length - 2]);
    host.chat = JSON.parse(JSON.stringify(host.chat));
    runtime._set_allChatMessages_ACU(host.chat);
    expect((await replay())[key].content.slice(1)).toEqual([['1', 'A', '行1']]);
    expect.soft(history(key).lastCompletedAiFloor).toBe(2);
    expect(collectScheduleSummaryFromFramesV2_ACU(host.chat, '')).toEqual({ [key]: { lastFilledAiFloor: 2, lastChangedAiFloor: 2 } });
  });

  it('改名 B 再新建 A，原表与新表的填写进度互不影响', async () => {
    const key = await init();
    await fill(key, '1');
    host.chat.push({ is_user: false, mes: '改名' });
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerConfigEditing().renameSheet('B');
    useVisualizerData().addSheet('A');
    const added = useVisualizerStore().currentSheetKey!;
    await save();
    const data = await replay();
    expect(data[key].name).toBe('B');
    expect(data[added].name).toBe('A');
    expect(history(key).lastCompletedAiFloor).toBe(2);
    expect(history(added).lastTrackedUpdateAiFloor).toBe(0);
  });

  it('隐藏后再恢复保留进度', async () => {
    const key = await init();
    await fill(key, '1');
    const template = JSON.parse(host.template);
    const store = useVisualizerStore();
    store.loadSnapshot({ mate: template.mate });
    useVisualizerData().addSheet('B');
    await switchTemplate(store.tempData!);
    expect((await replay())[key]).toBeUndefined();
    await switchTemplate(template);
    expect((await replay())[key].content.slice(1)).toEqual([['1', 'A', '行1']]);
    expect(history(key).lastCompletedAiFloor).toBe(2);
    expect(collectScheduleSummaryFromFramesV2_ACU(host.chat, '')[key].lastFilledAiFloor).toBe(2);
  });

  it('手动重填清理后旧键不回灌，以新结果为准', async () => {
    const key = await init();
    await fill('sheet_legacy', '1');
    await clearManualRefillSheetDataInRange_ACU([1], [key]);
    expect(history(key).lastCompletedAiFloor).toBe(0);
    expect(collectScheduleSummaryFromFramesV2_ACU(host.chat, '').sheet_legacy?.lastFilledAiFloor).toBeUndefined();
    host.chat.push({ is_user: false, mes: '重填' });
    await refresh();
    const data = await replay();
    const ddl = data[key].sourceData.ddl;
    const statement = mode === 'sqlite'
      ? `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).join(', ')}) VALUES (1, 'A', '重填');`
      : `insertRow(${getSortedSheetKeys_ACU(data).indexOf(key)}, {"0":"A","1":"重填"})`;
    host.respond.mockResolvedValue(`<tableEdit><!--\n${statement}\n--></tableEdit>`);
    const loaded = await reloadStorageProvider();
    expect(loaded.ok, loaded.error).toBe(true);
    const result = await orchestrateManualUpdate_ACU([key], (indices, update, options) =>
      processUpdatesBatch_ACU(indices, update, options, (messages, index, kind, silent, keys, request, progress, abort) =>
        executeCardUpdateCore_ACU(messages, index, false, kind, silent, keys, request, abort ?? new AbortController(), progress)),
    refresh, { clearBeforeUpdate: true });
    expect(result.success, result.error).toBe(true);
    expect((await replay())[key].content.slice(1)).toEqual([['1', 'A', '重填']]);
    expect(history(key).lastCompletedAiFloor).toBe(3);
  });

  it('无换键的聊天仍按原进度继续', async () => {
    const key = await init();
    await fill(key, '1');
    await checkPlans(key);
  });
});
