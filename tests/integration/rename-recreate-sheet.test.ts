// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { clearManualRefillSheetDataInRange_ACU, purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import { disposeStorageProvider, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { executeCardUpdateCore_ACU, orchestrateManualUpdate_ACU, processUpdatesBatch_ACU } from '../../src/service/table/update-orchestrator';
import { getCurrentChatTemplateScopeState_ACU, getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useToastStore } from '../../src/presentation-v2/stores/toast-store';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { collectV2FullCheckpointIndices_ACU, writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'rename-recreate', template: '', respond: vi.fn() }));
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

const oldRow = ['1', '原表', '旧行'];
async function openOriginalSheet() {
  const store = useVisualizerStore();
  store.loadSnapshot({ mate: { type: 'chatSheets', version: 1 } });
  useVisualizerData().addSheet('A');
  const original = store.currentSheetKey!;
  host.template = JSON.stringify(store.tempData);
  _set_TABLE_TEMPLATE_ACU(host.template);
  const data = JSON.parse(host.template);
  data[original].content.push(oldRow);
  const init = buildCanonicalFullCheckpoint_ACU({ data, reason: 'init', createdAt: Date.now() });
  if (!init.checkpoint) throw new Error(init.error);
  writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 0, isolationKey: '', checkpoint: init.checkpoint });
  host.chat.push({ is_user: false, mes: '编辑前' });
  runtime._set_currentJsonTableData_ACU(await replay());
  expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
  return original;
}

function summarize(data: Record<string, any>) {
  return Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith('sheet_'))
    .map(([key, sheet]) => [key, { name: sheet.name, rows: sheet.content.slice(1) }]));
}

async function switchTemplate(template: Record<string, any>) {
  host.chat.push({ is_user: false, mes: '切换模板' });
  const result = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify(template), {
    presetName: '切换模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(result.saved, result.error).toBe(true);
}

async function renameAndAdd(separate: boolean) {
  const original = await openOriginalSheet();
  useVisualizerConfigEditing().renameSheet('B');
  if (separate) {
    await save();
    expect((await replay())[original].sourceData.tableAliases).toContain('A');
  }
  useVisualizerData().addSheet('A');
  const added = useVisualizerStore().currentSheetKey!;
  expect(added).not.toBe(original);
  await save();
  expect(useVisualizerStore().templateBaseData![original].sourceData.tableAliases).toBeUndefined();
  return { original, added };
}

async function appendRows(keys: string[]) {
  const store = useVisualizerStore();
  host.chat.push({ is_user: false, mes: '分别写入' });
  for (const key of keys) {
    store.selectSheet(key);
    const index = store.currentSheet!.content.length - 1;
    store.addRow();
    store.updateCell(index, 0, store.currentSheet!.name);
    store.updateCell(index, 1, '新行');
  }
  const saved = await useVisualizerSave().saveDataToCurrentMessage();
  expect(saved, useToastStore().items.map(item => item.text).join('；')).toBe(true);
}

describe.each(['native', 'sqlite'] as const)('编辑器改名再新建同名表 (%s)', mode => {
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

  it('改名同时加列再新建原名表，原表的行按编辑器列结构保留', async () => {
    const original = await openOriginalSheet();
    const config = useVisualizerConfigEditing();
    config.renameSheet('B');
    config.addColumn('备注');
    useVisualizerData().addSheet('A');
    const added = useVisualizerStore().currentSheetKey!;
    await save();
    const data = await replay();
    expect(data[original].content).toEqual([['row_id', '列1', '列2', '备注'], [...oldRow, null]]);
    expect(data[added].content).toEqual([['row_id', '列1', '列2']]);
  });

  it('只改名保留旧名，换回原模板继承旧行', async () => {
    const original = await openOriginalSheet();
    useVisualizerConfigEditing().renameSheet('B');
    await save();
    expect((await replay())[original].sourceData.tableAliases).toContain('A');
    await switchTemplate(JSON.parse(host.template));
    expect(summarize(await replay())).toEqual({ [original]: { name: 'A', rows: [oldRow] } });
  });

  it.each(['分两次保存', '同一次保存'])('%s，冷回放仍按键保留各自名称和数据', async scenario => {
    const { original, added } = await renameAndAdd(scenario === '分两次保存');
    const data = await replay();
    expect(summarize(data)).toEqual({
      [original]: { name: 'B', rows: [oldRow] },
      [added]: { name: 'A', rows: [] },
    });
    expect(data[original].sourceData.tableAliases).toBeUndefined();
    const template = JSON.parse(JSON.stringify(data));
    template[original].content.splice(1);
    await appendRows([original, added]);
    const expected = {
      [original]: { name: 'B', rows: [oldRow, ['2', 'B', '新行']] },
      [added]: { name: 'A', rows: [['1', 'A', '新行']] },
    };
    expect(summarize(await replay())).toEqual(expected);
    await switchTemplate({ mate: template.mate, [original]: template[original] });
    expect(summarize(await replay())).toEqual({ [original]: expected[original] });
    await switchTemplate(template);
    expect(summarize(await replay())).toEqual(expected);
    for (let i = 0; i < 24; i++) host.chat.push({ is_user: false, mes: `后续 ${i}` });
    await purgeOldLayerData_ACU();
    expect(collectV2FullCheckpointIndices_ACU(host.chat, '')).toEqual([host.chat.length - 2]);
    host.chat = JSON.parse(JSON.stringify(host.chat));
    runtime._set_allChatMessages_ACU(host.chat);
    expect(summarize(await replay())).toEqual(expected);
  });

  async function refill(keys: string[]) {
    await refresh();
    const data = await replay();
    const order = getSortedSheetKeys_ACU(data);
    const statements = keys.map(key => {
      const { sourceData: { ddl }, name } = data[key];
      return mode === 'sqlite'
        ? `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).join(', ')}) VALUES (1, '${name}', '重填');`
        : `insertRow(${order.indexOf(key)}, {"0":"${name}","1":"重填"})`;
    });
    host.respond.mockResolvedValue(`<tableEdit><!--\n${statements.join('\n')}\n--></tableEdit>`);
    const loaded = await reloadStorageProvider();
    expect(loaded.ok, loaded.error).toBe(true);
    const result = await orchestrateManualUpdate_ACU(keys, (indices, update, options) =>
      processUpdatesBatch_ACU(indices, update, options, (messages, index, kind, silent, keys, request, progress, abort) =>
        executeCardUpdateCore_ACU(messages, index, false, kind, silent, keys, request, abort ?? new AbortController(), progress)),
    refresh, { clearBeforeUpdate: true });
    expect(result.success, result.error).toBe(true);
    expect(host.respond).toHaveBeenCalled();
  }

  it.each([false, true])('重填从改名前的楼层开始，仅重填 B，不丢新 A 的行（分次保存：%s）', async separate => {
    const { original, added } = await renameAndAdd(separate);
    await appendRows([original, added]);
    const template = JSON.parse(getCurrentChatTemplateScopeState_ACU().templateStr);
    expect(template[original].content).toEqual([['row_id', '列1', '列2']]);
    await refill([original]);
    expect(summarize(await replay())).toEqual({
      [original]: { name: 'B', rows: [['1', 'B', '重填']] },
      [added]: { name: 'A', rows: [['1', 'A', '新行']] },
    });
  });

  it('只预清理新 A 后，不应因丢失同批 introduction 令 B 恢复别名 A', async () => {
    const { original, added } = await renameAndAdd(false);
    await appendRows([original, added]);
    await refresh();
    await clearManualRefillSheetDataInRange_ACU([0, 1, 2], [added]);
    const data = await replay();
    expect(data[original].sourceData.tableAliases).toBeUndefined();
    expect(summarize(data)).toEqual({
      [original]: { name: 'B', rows: [oldRow, ['2', 'B', '新行']] },
      [added]: { name: 'A', rows: [] },
    });
  });

  it.each(['可见', '分次保存', '隐藏'])('仅重填新 A，%s的 B 保留改名前后的行', async visibility => {
    const { original, added } = await renameAndAdd(visibility === '分次保存');
    const template = await replay();
    template[original].content.splice(1);
    await appendRows([original, added]);
    if (visibility === '隐藏') {
      await switchTemplate({ mate: template.mate, [added]: template[added] });
      expect(summarize(await replay())).toEqual({ [added]: { name: 'A', rows: [['1', 'A', '新行']] } });
    }
    const beforeCleanup = await replay();
    expect(beforeCleanup[added].content.slice(1)).toEqual([['1', 'A', '新行']]);
    await refill([added]);
    if (visibility === '隐藏') await switchTemplate(template);
    expect(summarize(await replay())).toEqual({
      [original]: { name: 'B', rows: [oldRow, ['2', 'B', '新行']] },
      [added]: { name: 'A', rows: [['1', 'A', '重填']] },
    });
  });

  it('同时重填两表，分别得到新内容', async () => {
    const { original, added } = await renameAndAdd(false);
    await appendRows([original, added]);
    await refill([original, added]);
    expect(summarize(await replay())).toEqual({
      [original]: { name: 'B', rows: [['1', 'B', '重填']] },
      [added]: { name: 'A', rows: [['1', 'A', '重填']] },
    });
  });

  it('编辑器删除 B 并保存，不影响 A 的行', async () => {
    const { original, added } = await renameAndAdd(false);
    await appendRows([original, added]);
    useVisualizerStore().deleteSheet(original);
    await save();
    expect(summarize(await replay())).toEqual({ [added]: { name: 'A', rows: [['1', 'A', '新行']] } });
  });
});
