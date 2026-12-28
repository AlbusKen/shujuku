// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { saveChatToHostStrict_ACU } from '../../src/data/gateways/chat-gateway';
import { readIsolatedTagData_ACU } from '../../src/data/repositories/chat-message-data-repo';
import { mergeAllIndependentTables_ACU } from '../../src/service/runtime/helpers-data-merge';
import { getLatestFrameSheetCheckpoint_ACU } from '../../src/service/table/storage-frame-v2-sheet-events';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { buildAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { loadOrCreateJsonTableFromChatHistory_ACU } from '../../src/service/table/table-service';
import { applyTemplatePresetToCurrent_ACU, deleteTemplatePreset_ACU } from '../../src/service/template/template-preset-service';
import { writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, flushPendingCompatTransitionFixations_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { buildCurrentTableCheckpoint_ACU, restoreTableCheckpointToLatestAi_ACU } from '../../src/service/table/table-checkpoint-transfer';
import { processGroupedRuntimeChunk_ACU, executeCardUpdateCore_ACU, orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU, prepareManualCatchUpPlan_ACU, processUpdatesBatch_ACU } from '../../src/service/table/update-orchestrator';
import { applyTemplateScopeForCurrentChat_ACU } from '../../src/service/settings/settings-service';
import { applyTemplateSnapshotToScope_ACU, followGlobalTemplateForCurrentChat_ACU, getTemplatePreset_ACU, normalizeTemplateForPresetSave_ACU, resolveTemplateForExport_ACU, upsertTemplatePreset_ACU } from '../../src/service/template/template-preset-service';
import { getEffectiveGlobalTemplateForChat_ACU } from '../../src/service/template/chat-scope/chat-scope-global-template';
import { doesGlobalTemplateSwitchAffectCurrentChat_ACU, getActiveTemplatePresetMeta_ACU, getDefaultTemplateSnapshot_ACU, resolveActiveTemplatePresetName_ACU } from '../../src/service/template/template-preset-service';
import { importTableJsonThroughCommit_ACU } from '../../src/service/table/table-import-service';
import { loadPresetAndCleanCharacterData_ACU } from '../../src/service/runtime/plot-runtime/plot-history-preset';
import {
  setCurrentChatPlotScopeState_ACU,
  ensureChatSheetGuideSeeded_ACU, getChatSheetGuideDataForIsolationKey_ACU, getCurrentChatTemplateScopeState_ACU,
  listChatTemplateArchiveEntries_ACU,
  getSortedSheetKeys_ACU, getTemplateSheetKeys_ACU, migrateLegacyTemplateScopeForCurrentChat_ACU, setChatSheetGuideDataForIsolationKey_ACU,
} from '../../src/service/template/chat-scope';
import { parseTableTemplateJson_ACU } from '../../src/shared/utils';
import { setSettingsStorageReadyForSave_ACU } from '../../src/shared/settings-load-readiness';
import { CHAT_SHEET_GUIDE_FIELD_ACU, CHAT_SHEET_GUIDE_SEED_ROWS_FIELD_ACU, CHAT_SCOPED_CONFIG_FIELD_ACU } from '../../src/data/storage/chat-history';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { disposeStorageProvider, getActiveStorageProvider, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { createCoreDataApi } from '../../src/presentation/bootstrap/api-groups/core-data-api';
import { useTableTemplatePresets } from '../../src/presentation-v2/composables/useTableTemplatePresets';
import { SillyTavern_API_ACU } from '../../src/shared/host-api';

import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';

import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
const host = vi.hoisted(() => ({ chat: [] as any[], id: 'follow-global', template: '', save: vi.fn(), respond: vi.fn() }));
vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async () => ({ messages: [{ role: 'user', content: '填表' }] }),
}));
vi.mock('../../src/shared/host-api', async original => ({
  ...(await original<typeof import('../../src/shared/host-api')>()),
  SillyTavern_API_ACU: { getCurrentChatId: () => host.id, chatId: host.id, saveChat: host.save },
}));
vi.mock('../../src/data/gateways/chat-gateway', async original => ({
  ...(await original<typeof import('../../src/data/gateways/chat-gateway')>()),
  getChatArray_ACU: () => host.chat,
  getCurrentChatId_ACU: () => host.id,
  saveChatToHostStrict_ACU: vi.fn().mockResolvedValue(undefined),
  saveChatToHost_ACU: host.save,
}));
vi.mock('../../src/data/repositories/profile-repo', async original => ({
  ...(await original<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: () => host.template,
  assertProfileTemplateWritable_ACU: () => {},
  saveCurrentProfileTemplate_ACU: (value: string) => { host.template = value; },
}));
vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: async () => host.chat,
  updateReadableLorebookEntry_ACU: vi.fn().mockResolvedValue(undefined),
  getCombinedWorldbookContent_ACU: async () => '',
  refreshMergedDataAndNotify_ACU: vi.fn(async () => refresh()),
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

function activate(id: string, chat: any[]) {
  host.id = id;
  host.chat = JSON.parse(JSON.stringify(chat));
  runtime._set_currentChatFileIdentifier_ACU(id);
  runtime._set_allChatMessages_ACU(host.chat);
  runtime._set_currentJsonTableData_ACU(null);
  clearLiveReplayCache_ACU();
}

function reload(id = host.id, chat = host.chat) {
  activate(id, chat);
  _set_TABLE_TEMPLATE_ACU(host.template);
  return applyTemplateScopeForCurrentChat_ACU()?.mode;
}

function rekey(source: Record<string, any>, from: string, to: string) {
  const data = JSON.parse(JSON.stringify(source));
  const sheet = data[from];
  delete data[from];
  sheet.uid = to;
  sheet.sourceData.ddl = sheet.sourceData.ddl.replace(from, to);
  data[to] = sheet;
  return data;
}

const slot = () => host.chat[0][CHAT_SHEET_GUIDE_FIELD_ACU]?.tags[''];
const template = () => parseTableTemplateJson_ACU({ stripSeedRows: false })!;
const keys = (obj: any) => Object.keys(obj).filter(k => k.startsWith('sheet_'));
const globalKey = 'sheet_global';

async function apply(data: any, scope = 'global') {
  const result = await applyTemplateSnapshotToScope_ACU(data, { scope, save: false, destructiveChangeConfirmed: true });
  expect(result).toMatchObject({ saved: true });
  return result;
}

describe.each(['native', 'sqlite'] as const)('跟随全局 (%s)', mode => {
  beforeEach(() => {
    localStorage.clear();
    setSettingsStorageReadyForSave_ACU(true);
    setActivePinia(createPinia());
    host.chat = [{ is_user: false, mes: '初始数据' }];
    host.template = '';
    host.respond.mockReset();
    host.save.mockReset().mockResolvedValue(undefined);
    runtime._set_wasStoppedByUser_ACU(false);
    Object.assign(runtime.settings_ACU, {
      autoUpdateTokenThreshold: 0, manualUpdateContextDepth: 5, manualUpdateBatchSize: 5, skipUpdateFloors: 0,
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

  async function init(id = '甲') {
    activate(id, [{ is_user: false, mes: '初始数据' }]);
    const store = useVisualizerStore();
    store.loadSnapshot({ mate: { type: 'chatSheets', version: 1 } });
    useVisualizerData().addSheet('A');
    const key = 'sheet_chat_' + (id === '甲' ? 'one' : 'two');
    const data = rekey(store.tempData!, store.currentSheetKey!, key);
    data[key].content.push(['1', id, '原始']);
    host.template = JSON.stringify(rekey(store.tempData!, store.currentSheetKey!, key));
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({ data, reason: 'init', createdAt: Date.now() });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: host.chat.length - 1, isolationKey: '', checkpoint: root.checkpoint });
    await refresh();
    return key;
  }

  function advance(floor: number) {
    while (host.chat.length < floor) host.chat.push({ is_user: false, mes: `楼层 ${host.chat.length + 1}` });
  }

  async function follow() {
    const key = await init();
    const global = rekey(template(), key, globalKey);
    await apply(template(), 'chat');
    host.template = JSON.stringify(global);
    expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true, mode: 'inherit_global' });
    return key;
  }

  it('01 全局切换，重载仍跟随', async () => {
    const key = await init();
    await apply(rekey(template(), key, globalKey));
    expect(keys(template())).toEqual([key]);
    expect(reload()).toBe('inherit_global');
    expect(slot()).toMatchObject({ templateScopeMode: 'inherit_global', reason: 'template_scope_global_switch_reconcile' });
  });

  it('02 从独立模板跟随，重载后不冻结', async () => {
    const key = await follow();
    expect(reload()).toBe('inherit_global');
    expect(slot()).toMatchObject({ templateScopeMode: 'inherit_global', reason: 'template_scope_follow_global' });
    expect(keys(slot().data)).toEqual([key]);
    expect(getCurrentChatTemplateScopeState_ACU()).toBeNull();
  });

  async function fill(key: string, id: number, auto: boolean) {
    advance(host.chat.length + 1);
    const data = await replay();
    const ddl = data[key].sourceData.ddl;
    const index = getSortedSheetKeys_ACU(data).indexOf(key);
    const statement = mode === 'sqlite'
      ? `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).join(', ')}) VALUES (${id}, '填写', '行${id}');`
      : `insertRow(${index}, {"0":"填写","1":"行${id}"})`;
    host.respond.mockResolvedValue(`<tableEdit><!--\n${statement}\n--></tableEdit>`);
    const loaded = await reloadStorageProvider();
    expect(loaded.ok, loaded.error).toBe(true);
    if (auto) {
      const plan = buildAutoUpdatePlan_ACU(host.chat, data, { autoUpdateFrequency: 1, updateBatchSize: 10 }, '');
      expect(plan.tablesToUpdate.map(entry => entry.sheetKey)).toContain(key);
      const groups = Object.entries(plan.updateGroups).map(([groupKey, group]) => ({ ...group, key: groupKey, requestOptions: null }));
      const result = await processGroupedRuntimeChunk_ACU(groups, 'auto_independent', { replaceExistingIncremental: true, preserveReadableExistingIncremental: true, syncAfterCommit: false });
      expect(result.success, result.error).toBe(true);
      expect(result.committedBucketCount).toBe(1);
    } else {
      const result = await orchestrateManualCatchUp_ACU([key], refresh, {});
      expect(result.success, result.error).toBe(true);
    }
    await refresh();
    expect((await replay())[key].content.at(-1)).toEqual([String(id), '填写', `行${id}`]);
    expect(history(key).lastCompletedAiFloor).toBe(host.chat.length);
  }

  it('03 异键同名保留进度，自动填表与追平写到原键', async () => {
    const key = await init();
    await fill(key, 2, true);
    const before = (await replay())[key].content;
    await apply(rekey(template(), key, globalKey));
    reload();
    const serialized = JSON.stringify(host.chat);
    const guide = getChatSheetGuideDataForIsolationKey_ACU('', { chat: host.chat });
    expect(JSON.stringify(host.chat)).toBe(serialized);
    expect(keys(guide)).toEqual([key]);
    expect(guide![key].uid).toBe(key);
    expect(keys(await replay())).toEqual([key]);
    expect((await replay())[key].content).toEqual(before);
    expect(history(key).lastCompletedAiFloor).toBe(2);
    await refresh();
    await fill(key, 3, true);
    await fill(key, 4, false);
    expect(keys(await replay())).toEqual([key]);
  });

  it('04 重载再切全局，增删表与加入起点', async () => {
    const key = await init();
    const store = useVisualizerStore();
    store.loadSnapshot(rekey(template(), key, globalKey));
    useVisualizerData().addSheet('删除');
    await apply(store.tempData);
    reload();
    await refresh();
    advance(4);
    const target = JSON.parse(host.template);
    delete target[keys(target).find(k => target[k].name === '删除')!];
    store.loadSnapshot(target);
    useVisualizerData().addSheet('新增');
    await apply(store.tempData);
    reload();
    await refresh();
    const data = await replay();
    expect(keys(data).map(k => data[k].name).sort()).toEqual(['A', '新增']);
    expect(data[key].content.slice(1)).toEqual([['1', '甲', '原始']]);
    const added = keys(data).find(k => k !== key)!;
    advance(5);
    expect(history(added).lastCompletedAiFloor).toBe(4);
    expect((await prepareManualCatchUpPlan_ACU([added])).plan?.waves.flatMap(w => w.messageIndices)).toEqual([0, 1, 2, 3, 4]);
    expect(buildAutoUpdatePlan_ACU(host.chat, data, { autoUpdateFrequency: 1 }, '').tablesToUpdate.find(t => t.sheetKey === added)?.allIndices).toEqual([4]);
  });

  it('05 旧指引按旧规则冻结', async () => {
    await init();
    const guide = getChatSheetGuideDataForIsolationKey_ACU('');
    activate('旧', [{ is_user: false, [CHAT_SHEET_GUIDE_FIELD_ACU]: { version: 1, tags: { '': { data: guide } } } }]);
    expect(migrateLegacyTemplateScopeForCurrentChat_ACU()?.source).toBe('legacy_frozen');
  });

  it('06 已误冻结不自动改，主动跟随后解除', async () => {
    await init();
    await apply(template(), 'chat');
    delete host.chat[0][CHAT_SCOPED_CONFIG_FIELD_ACU];
    expect(reload()).toBe('chat_override');
    expect(migrateLegacyTemplateScopeForCurrentChat_ACU({ readOnly: true })?.source).toBe('legacy_frozen');
    expect(host.chat[0][CHAT_SCOPED_CONFIG_FIELD_ACU]).toBeUndefined();
    expect(reload()).toBe('chat_override');
    await refresh();
    expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true });
    expect(reload()).toBe('inherit_global');
  });

  it('07 独立模板不受全局切换影响', async () => {
    const key = await init();
    await apply(template(), 'chat');
    const before = JSON.stringify(host.chat);
    await apply(rekey(template(), key, globalKey));
    expect(JSON.stringify(host.chat)).toBe(before);
    expect(reload()).toBe('chat_override');
    expect(keys(template())).toEqual([key]);
  });

  it.each(['保存失败', '等待切聊'])('08 翻转后%s', async situation => {
    await init();
    await apply(template(), 'chat');
    const other = [{ is_user: false, mes: '新聊天' }];
    host.save.mockImplementation(async () => {
      if (getCurrentChatTemplateScopeState_ACU()) return;
      if (situation === '保存失败') throw new Error('保存失败');
      activate('另', other);
    });
    const result = await followGlobalTemplateForCurrentChat_ACU();
    expect(host.save).toHaveBeenCalled();
    if (situation === '保存失败') {
      expect(result).toMatchObject({ saved: true, mode: 'inherit_global' });
      expect(getCurrentChatTemplateScopeState_ACU()).toBeNull();
    } else {
      expect(result).toMatchObject({ saved: false, scopeSwitched: true, committedToOriginalChat: true });
      expect(host.chat).toEqual(other);
    }
  });

  it('09 改名 B 再建 A，跟随后各自独立', async () => {
    const original = await init();
    advance(2);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerConfigEditing().renameSheet('B');
    useVisualizerData().addSheet('A');
    const added = useVisualizerStore().currentSheetKey!;
    expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
    const next = rekey(rekey(template(), original, 'sheet_b'), added, 'sheet_a_new');
    host.template = JSON.stringify(next);
    expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true });
    reload();
    expect(template()[original].name).toBe('B');
    expect(template()[added].name).toBe('A');
    const data = await replay();
    expect(data[original].content.slice(1)).toEqual([['1', '甲', '原始']]);
    expect(data[added].content.slice(1)).toEqual([]);
  });

  it('10 补序号不污染全局与其他聊天', async () => {
    const key = await follow();
    const global = JSON.parse(host.template);
    delete global[globalKey].orderNo;
    host.template = JSON.stringify(global);
    reload();
    const runtimeTemplate = template();
    delete runtimeTemplate[key].orderNo;
    _set_TABLE_TEMPLATE_ACU(JSON.stringify(runtimeTemplate));
    expect(getTemplateSheetKeys_ACU()).toEqual([key]);
    expect(keys(JSON.parse(host.template))).toEqual([globalKey]);
    expect(JSON.parse(host.template)[globalKey].orderNo).toEqual(expect.any(Number));
    reload('另', [{ is_user: false, mes: '新' }]);
    expect(keys(template())).toEqual([globalKey]);
  });

  it('11 两个聊天来回切换，键与种子行各归其表', async () => {
    const one = await follow();
    const first = host.chat;
    const two = await init('乙');
    await apply(rekey(template(), two, globalKey));
    const second = host.chat;
    const global = JSON.parse(host.template);
    global[globalKey].content.push(['1', '模板', '种子']);
    host.template = JSON.stringify(global);
    for (const [id, chat, key] of [['甲', first, one], ['乙', second, two], ['甲', first, one]] as const) {
      reload(id, chat);
      const guide = getChatSheetGuideDataForIsolationKey_ACU('')!;
      expect(keys(guide)).toEqual([key]);
      expect(guide[key][CHAT_SHEET_GUIDE_SEED_ROWS_FIELD_ACU] ?? []).toEqual([]);
      expect(template()[key].content.slice(1)).toEqual([]);
      expect((await replay())[key].content.slice(1)).toEqual([['1', id, '原始']]);
    }
  });

  it('12 另一聊天更新全局，主动跟随后才更新参数，沿用原键', async () => {
    const key = await follow();
    const original = template()[key].updateConfig;
    const first = host.chat;
    const other = await init('乙');
    const target = rekey(template(), other, globalKey);
    target[globalKey].updateConfig = { ...target[globalKey].updateConfig, updateFrequency: 7 };
    await apply(target);
    await project(first);
    expect(template()[key].updateConfig).toEqual(original);
    expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true });
    await project(host.chat);
    expect(template()[key].updateConfig.updateFrequency).toBe(7);
    await expectAlreadyFollowing();
    expect((await replay())[key].content.slice(1)).toEqual([['1', '甲', '原始']]);
  });

  async function switchElsewhere() {
    const key = await follow();
    await fill(key, 2, true);
    advance(6);
    const first = host.chat;
    const other = await init('乙');
    const store = useVisualizerStore();
    store.loadSnapshot(rekey(template(), other, globalKey));
    useVisualizerData().addSheet('新增');
    const added = store.currentSheetKey!;
    const target = store.tempData!;
    target[globalKey].updateConfig = { ...target[globalKey].updateConfig, updateFrequency: 0 };
    target[added].updateConfig = { ...target[added].updateConfig, updateFrequency: 3, batchSize: 10 };
    await apply(target);
    return { key, first, added };
  }

  async function project(chat: any[]) {
    const before = JSON.stringify(chat);
    host.save.mockClear();
    vi.mocked(saveChatToHostStrict_ACU).mockClear();
    expect(reload('甲', chat)).toBe('inherit_global');
    const data = await mergeAllIndependentTables_ACU();
    runtime._set_currentJsonTableData_ACU(data);
    expect(JSON.stringify(host.chat)).toBe(before);
    expect(host.save).not.toHaveBeenCalled();
    expect(saveChatToHostStrict_ACU).not.toHaveBeenCalled();
    return data!;
  }

  async function expectAlreadyFollowing() {
    const before = JSON.stringify(host.chat);
    expect(getActiveTemplatePresetMeta_ACU().hasGlobalTemplateUpdate).toBe(false);
    host.save.mockClear();
    vi.mocked(saveChatToHostStrict_ACU).mockClear();
    expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true, alreadyFollowing: true });
    expect(JSON.stringify(host.chat)).toBe(before);
    expect(host.save).not.toHaveBeenCalled();
    expect(saveChatToHostStrict_ACU).not.toHaveBeenCalled();
  }

  it('跨聊天新增表不投影，返回和反复重载不写入聊天，自动和追平只填原表', async () => {
    const { key, first, added } = await switchElsewhere();
    const data = await project(first);
    expect(keys(data)).toEqual([key]);
    expect(keys(template())).toEqual([key]);
    expect(getActiveTemplatePresetMeta_ACU().hasGlobalTemplateUpdate).toBe(true);
    expect(data[key].content.slice(1)).toEqual([['1', '甲', '原始'], ['2', '填写', '行2']]);
    expect(template()[key].updateConfig).toEqual(slot().data[key].updateConfig);
    const auto = buildAutoUpdatePlan_ACU(host.chat, data, { autoUpdateFrequency: 1 }, '');
    expect(auto.tablesToUpdate.map(t => [t.sheetKey, t.allIndices])).toEqual([[key, [2, 3, 4, 5]]]);
    expect((await prepareManualCatchUpPlan_ACU([key])).plan?.waves.flatMap(w => w.messageIndices)).toEqual([2, 3, 4, 5]);
    expect((await replay())[added]).toBeUndefined();
    expect(history(key).lastCompletedAiFloor).toBe(2);
    await project(host.chat);
    advance(7);
    const returnedAtSix = JSON.stringify(host.chat);
    await project(host.chat);
    expect((await replay())[added]).toBeUndefined();
    // 甲在第 7 楼才首次打开新模板，与第 6 楼已打开、再聊一楼，持久化输入相同。
    await project([...first, { is_user: false, mes: '楼层 7' }]);
    expect(JSON.stringify(host.chat)).toBe(returnedAtSix);
    expect(history(key).lastCompletedAiFloor).toBe(2);
    await fill(key, 3, true);
    await fill(key, 4, false);
    expect(keys(await replay())).toEqual([key]);
  });

  it.each(['自动', '追平'])('跨聊天新增表首次%s写入后，重载保留引入记录和填写进度', async entry => {
    const { key, first, added } = await switchElsewhere();
    runtime.settings_ACU.manualUpdateBatchSize = 10;
    const before = await project(first);
    expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true });
    expect(history(added).lastCompletedAiFloor).toBe(6);
    const followed = await project(host.chat);
    expect(followed[added].name).toBe('新增');
    expect(followed[key].content).toEqual(before[key].content);
    expect(history(key).lastCompletedAiFloor).toBe(2);
    await expectAlreadyFollowing();
    advance(9);
    const data = await project(host.chat);
    const auto = buildAutoUpdatePlan_ACU(host.chat, data, { autoUpdateFrequency: 1 }, '');
    expect(auto.tablesToUpdate.map(t => [t.sheetKey, t.allIndices])).toEqual([[added, [6, 7, 8]]]);
    const ddl = data[added].sourceData.ddl;
    const statement = mode === 'sqlite'
      ? `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).join(', ')}) VALUES (1, '新增', '完成');`
      : `insertRow(${getSortedSheetKeys_ACU(data).indexOf(added)}, {"0":"新增","1":"完成"})`;
    host.respond.mockResolvedValue(`<tableEdit><!--\n${statement}\n--></tableEdit>`);
    expect((await reloadStorageProvider()).ok).toBe(true);
    const groups = Object.entries(auto.updateGroups).map(([groupKey, group]) => ({ ...group, key: groupKey, requestOptions: null }));
    const result = entry === '自动'
      ? await processGroupedRuntimeChunk_ACU(groups, 'auto_independent', { replaceExistingIncremental: true, preserveReadableExistingIncremental: true, syncAfterCommit: false })
      : await orchestrateManualCatchUp_ACU([added], refresh, {});
    expect(result.success, result.error).toBe(true);
    const reloaded = await project(host.chat);
    const manual = await prepareManualCatchUpPlan_ACU([added]);
    expect(manual.success, manual.error).toBe(true);
    expect(manual.plan?.waves).toEqual([]);
    expect(buildAutoUpdatePlan_ACU(host.chat, reloaded, { autoUpdateFrequency: 1 }, '').tablesToUpdate).toEqual([]);
    expect(history(key).lastCompletedAiFloor).toBe(2);
    expect(history(added).lastTrackedUpdateAiFloor).toBe(9);
    expect(host.chat.some(message => {
      const frame = readIsolatedTagData_ACU(message, '')?.storageFrame;
      return getLatestFrameSheetCheckpoint_ACU(frame, added)?.timeline?.kind === 'sheet_introduction';
    })).toBe(true);
  });

  it('全局缺表时仅在跟随后隐藏，恢复后原行和进度都在', async () => {
    const key = await follow();
    await fill(key, 2, true);
    const store = useVisualizerStore();
    store.loadSnapshot(JSON.parse(host.template));
    useVisualizerData().addSheet('常驻');
    await apply(store.tempData);
    const both = host.template;
    const reduced = JSON.parse(both);
    delete reduced[globalKey];
    host.template = JSON.stringify(reduced);
    const before = await project(host.chat);
    expect(keys(template())).toContain(key);
    expect(history(key).lastCompletedAiFloor).toBe(2);
    expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true });
    expect((await project(host.chat))[key]).toBeUndefined();
    await expectAlreadyFollowing();
    host.template = both;
    expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true });
    expect((await project(host.chat))[key].content).toEqual(before[key].content);
    expect(history(key).lastCompletedAiFloor).toBe(2);
  });

  it('同名异键且仅种子不同视为一致，改列后跟随一次即可', async () => {
    const key = await follow();
    const target = JSON.parse(host.template);
    target[globalKey].content.push(['1', '全局', '种子']);
    host.template = JSON.stringify(target);
    await project(host.chat);
    await expectAlreadyFollowing();
    const original = template()[key].content;
    const store = useVisualizerStore();
    store.loadSnapshot(target);
    useVisualizerConfigEditing().addColumn('备注');
    host.template = JSON.stringify(store.tempData);
    await project(host.chat);
    expect(template()[key].content).toEqual(original);
    expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true });
    await project(host.chat);
    expect(template()[key].content[0]).toContain('备注');
    await expectAlreadyFollowing();
  });

  it.each(['聊天', '全局'])('当前聊天编辑器保存单表参数到%s立即生效且重载保持', async target => {
    const key = await follow();
    await refresh();
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerConfigEditing().updateUpdateConfig('updateFrequency', 7);
    const save = useVisualizerSave({ requestGlobalPresetName: async () => '修改参数', confirmOverwriteGlobalPreset: async () => true });
    expect(await (target === '全局' ? save.saveTemplateToGlobal() : save.saveTemplateToCurrentChat())).toBe(true);
    expect(template()[key].updateConfig.updateFrequency).toBe(7);
    reload();
    expect(template()[key].updateConfig.updateFrequency).toBe(7);
  });

  it('只有开场白时选过全局模板仍使用最新全局', async () => {
    const key = await init();
    const original = template();
    reload('开场', [{ is_user: false, mes: '开场白' }]);
    await apply(original);
    host.template = JSON.stringify(rekey(original, key, globalKey));
    const before = JSON.stringify(host.chat);
    expect(reload()).toBe('inherit_global');
    expect(keys(template())).toEqual([globalKey]);
    expect(JSON.stringify(host.chat)).toBe(before);
  });

  it('开场白使用最新模板，普通首次填表保留指导和进度', async () => {
    const original = await init();
    const key = 'sheet_a';
    const global = rekey(JSON.parse(host.template), original, key);
    host.template = JSON.stringify(global);
    reload('新', [{ is_user: false, mes: '开场白' }]);
    expect(keys(template())).toEqual([key]);
    expect(slot()).toBeUndefined();
    expect(history(key).lastCompletedAiFloor).toBe(0);
    runtime._set_currentJsonTableData_ACU(template());
    const auto = buildAutoUpdatePlan_ACU(host.chat, template(), { autoUpdateFrequency: 1 }, '');
    expect(auto.tablesToUpdate[0].allIndices).toEqual([0]);
    host.respond.mockResolvedValue(`<tableEdit><!--\n${mode === 'sqlite'
      ? `INSERT INTO ${parseDDLTableName(global[key].sourceData.ddl)} (${parseDDLColumnNames(global[key].sourceData.ddl).join(', ')}) VALUES (1, '填写', '行1');`
      : 'insertRow(0, {"0":"填写","1":"行1"})'}\n--></tableEdit>`);
    expect((await reloadStorageProvider()).ok).toBe(true);
    const groups = Object.entries(auto.updateGroups).map(([groupKey, group]) => ({ ...group, key: groupKey, requestOptions: null }));
    const result = await processGroupedRuntimeChunk_ACU(groups, 'auto_independent', { replaceExistingIncremental: true, preserveReadableExistingIncremental: true, syncAfterCommit: false });
    expect(result.success, result.error).toBe(true);
    expect(slot()).toMatchObject({ templateScopeMode: 'inherit_global', reason: 'first_fill' });
    expect(keys(slot().data)).toEqual([key]);
    host.template = JSON.stringify(rekey(global, key, globalKey));
    await project(host.chat);
    expect(keys(template())).toEqual([key]);
    expect(history(key).lastCompletedAiFloor).toBe(1);
    await fill(key, 2, true);
  });

  it.each(['无指导', '旧标记', '缺标记'])('已有表格%s，返回只读使用历史结构', async kind => {
    const key = await follow();
    await fill(key, 2, true);
    if (kind === '无指导') delete host.chat[0][CHAT_SHEET_GUIDE_FIELD_ACU];
    else if (kind === '旧标记') slot().reason = 'visualizer_v2_save';
    else delete slot().templateScopeMode;
    const global = JSON.parse(host.template);
    global[globalKey].updateConfig.updateFrequency = 7;
    host.template = JSON.stringify(global);
    const before = JSON.stringify(host.chat);
    expect(reload()).toBe(kind === '缺标记' ? 'chat_override' : 'inherit_global');
    await refresh();
    expect(keys(template())).toEqual([key]);
    expect(template()[key].updateConfig.updateFrequency).not.toBe(7);
    expect(keys(getChatSheetGuideDataForIsolationKey_ACU(''))).toEqual([key]);
    expect(JSON.stringify(host.chat)).toBe(before);
    expect(history(key).lastCompletedAiFloor).toBe(2);
    await fill(key, 3, false);
  });

  it('P2R3-A 旧 preset_link 的预设已删除：普通读取回退默认且可跟随，严格桥接仍拒绝', async () => {
    const key = await init();
    host.chat[0][CHAT_SCOPED_CONFIG_FIELD_ACU] = {
      version: 1, template: { '': { mode: 'preset_link', presetName: '已删除的模板' } },
    };
    const before = JSON.stringify(host.chat);
    const defaults = keys(getDefaultTemplateSnapshot_ACU()!.templateObj);
    expect(defaults.length).toBeGreaterThan(0);
    expect(getTemplatePreset_ACU('已删除的模板')).toBeFalsy();
    expect(reload()).toBe('chat_override');
    expect(keys(template())).toEqual(defaults);
    expect(keys(getChatSheetGuideDataForIsolationKey_ACU(''))).toEqual(defaults);
    expect(resolveActiveTemplatePresetName_ACU()).toBe('已删除的模板');
    expect(getActiveTemplatePresetMeta_ACU().scope).toBe('chat');
    expect(doesGlobalTemplateSwitchAffectCurrentChat_ACU()).toBe(false);
    expect(keys(resolveTemplateForExport_ACU('chat')!.jsonData)).toEqual(defaults);
    expect(() => getChatSheetGuideDataForIsolationKey_ACU('', { chat: host.chat })).toThrow(/只读/);
    expect(() => applyTemplateScopeForCurrentChat_ACU({ readOnly: true })).toThrow(/只读/);
    expect(JSON.stringify(host.chat)).toBe(before);
    await mergeAllIndependentTables_ACU();
    expect(JSON.stringify(host.chat)).toBe(before);
    const result = await followGlobalTemplateForCurrentChat_ACU();
    expect(result).toMatchObject({ saved: true, mode: 'inherit_global' });
    expect(reload()).toBe('inherit_global');
    expect(keys(template())).toEqual([key]);
    expect((await replay())[key].content[1]).toEqual(['1', '甲', '原始']);
  });

  it.each(['V1', '指导'])('P2R3-A %s 含不规范表时只读保留其余表，严格桥接仍拒绝', async kind => {
    const key = await init();
    const data = { ...template(), sheet_broken: null };
    const message = kind === 'V1'
      ? { TavernDB_ACU_IsolatedData: { '': { independentData: data } } }
      : { [CHAT_SHEET_GUIDE_FIELD_ACU]: { version: 1, tags: { '': { data } } } };
    activate('旧', [{ is_user: false, ...message }]);
    const before = JSON.stringify(host.chat);
    expect(reload()).toBe('chat_override');
    expect(keys(template())).toEqual([key]);
    expect(getActiveTemplatePresetMeta_ACU().scope).toBe('chat');
    expect(keys(getChatSheetGuideDataForIsolationKey_ACU(''))).toEqual([key]);
    expect(() => getChatSheetGuideDataForIsolationKey_ACU('', { chat: host.chat })).toThrow(/只读/);
    expect(JSON.stringify(host.chat)).toBe(before);
  });

  it.each(['同键', '异键'])('P2R3-B 无指导的完整存档，%s全局加表加列改参数后仍依原结构全范围重填', async variant => {
    const key = await init();
    await fill(key, 2, true);
    advance(3);
    expect(slot()).toBeUndefined();
    const before = await replay();
    const store = useVisualizerStore();
    store.loadSnapshot(template());
    useVisualizerConfigEditing().addColumn('其他聊天的新列');
    useVisualizerConfigEditing().updateUpdateConfig('updateFrequency', 7);
    useVisualizerData().addSheet('其他聊天的新表');
    const changed = store.tempData!;
    expect(changed[key].content[0]).toContain('其他聊天的新列');
    expect(changed[key].updateConfig.updateFrequency).toBe(7);
    host.template = JSON.stringify(variant === '同键' ? changed : rekey(changed, key, globalKey));
    const data = await project(host.chat);
    expect(await replay()).toEqual(before);
    expect(keys(data)).toEqual([key]);
    expect(data[key].content).toEqual(before[key].content);
    expect(data[key].updateConfig).toEqual(before[key].updateConfig);
    await refill(key);
    const after = await replay();
    expect(keys(after)).toEqual([key]);
    expect(after[key].content).toEqual([before[key].content[0], ['1', '重填', '完成']]);
    expect(after[key].updateConfig).toEqual(before[key].updateConfig);
    expect(history(key).lastCompletedAiFloor).toBe(3);
    expect((await project(host.chat))[key].content).toEqual(after[key].content);
  });

  async function loadProvider() {
    const loaded = await reloadStorageProvider();
    expect(loaded.ok, loaded.error).toBe(true);
    expect(getActiveStorageProvider()?.mode).toBe(mode);
  }

  async function initTransition() {
    const key = await init();
    const duplicate = (await replay())[key];
    duplicate.content.push([' 1 ', '重复', '旧行']);
    const ddl = duplicate.sourceData.ddl;
    const tableName = parseDDLTableName(ddl);
    host.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries = [{
      seq: 1, entryId: 'legacy', createdAt: Date.now(), source: 'system', targetMessageIndex: 0, aiFloor: 1,
      filledSheetKeys: [], changedSheetKeys: [key], groupKeys: [], operations: [
        { kind: 'sheet_replace', sheetKey: key, sheet: duplicate, reason: 'system' },
        { kind: 'sql_sheet_batch', sheetKey: key, tableName, reason: 'system',
          statements: [`UPDATE ${tableName} SET ${parseDDLColumnNames(ddl)[1]} = '更新' WHERE row_id = 1`] },
      ],
    }];
    clearLiveReplayCache_ACU();
    const loaded = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', { updateRuntimeState: false });
    expect(loaded?.baseKind).toBe('compat_tolerant_replay');
    await flushPendingCompatTransitionFixations_ACU();
    await loadProvider();
    const tag = host.chat[0].TavernDB_ACU_IsolatedData[''];
    expect(tag.compatTransitionCheckpoint).toMatchObject({
      cutoff: { messageIndex: 0, seq: 1, operationIndex: 1 }, tolerances: ['legacy_duplicate_row_ids'],
    });
    expect(slot()).toBeUndefined();
    const store = useVisualizerStore();
    store.loadSnapshot(template());
    useVisualizerData().addSheet('B');
    const added = store.currentSheetKey!;
    const sheet = JSON.parse(JSON.stringify(store.tempData![added]));
    sheet.content.push(['1', '乙', '新增']);
    return { key, added, sheet, tag };
  }

  it('P2R5 过渡根同楼 JSON 导入新增表，立即导出与冷启动都可见', async () => {
    const { key, added, sheet } = await initTransition();
    const api = createCoreDataApi({ tableUpdateCallbacks: [], tableFillStartCallbacks: [], getApi: () => api });
    const imported = { ...api.exportTableAsJson(), [added]: sheet };
    const pipeline = await import('../../src/service/worldbook/pipeline');
    const actual = await vi.importActual<typeof pipeline>('../../src/service/worldbook/pipeline');
    vi.mocked(pipeline.refreshMergedDataAndNotify_ACU).mockImplementationOnce(actual.refreshMergedDataAndNotify_ACU);
    expect(await api.importTableAsJson(JSON.stringify(imported))).toBe(true);
    const frame = readIsolatedTagData_ACU(host.chat[0], '')!.storageFrame!;
    expect(frame.logEntries.at(-1)).toMatchObject({ seq: 2, operations: [{ kind: 'data_replace', data: { [added]: { name: 'B' } } }] });
    expect.soft(keys(api.exportTableAsJson())).toEqual([key, added]);
    expect.soft(api.exportTableAsJson()[added]?.content).toEqual(sheet.content);
    disposeStorageProvider();
    reload();
    await loadProvider();
    expect(keys(api.exportTableAsJson())).toEqual([key, added]);
    expect(api.exportTableAsJson()[added].content).toEqual(sheet.content);
  });

  it('P2R5 过渡根同楼截止点之后的 sheet_replace 也提供新表定义', async () => {
    const { key, added, sheet, tag } = await initTransition();
    tag.storageFrame.logEntries[0].operations.push(
      { kind: 'sheet_replace', sheetKey: added, sheet, reason: 'system' },
      { kind: 'meta_update', sheetKey: added, meta: { name: '新表' } },
    );
    disposeStorageProvider();
    reload();
    await loadProvider();
    expect(keys(runtime.currentJsonTableData_ACU)).toEqual([key, added]);
    expect(getChatSheetGuideDataForIsolationKey_ACU('')?.[added].name).toBe('新表');
    expect(tag.storageFrame.logEntries[0].operations[2].sheet.name).toBe('B');
  });

  it('P2R6 打开首楼旧 preset_link 只加载剧情预设，显式修改后冷启动恢复聊天剧情', async () => {
    await init();
    expect(upsertTemplatePreset_ACU('Previous', host.template)).toBe(true);
    host.chat[0][CHAT_SCOPED_CONFIG_FIELD_ACU] = {
      version: 1, template: { '': { mode: 'preset_link', presetName: 'Previous' } },
    };
    const preset = { name: '全局剧情', finalSystemDirective: '推进主线', recallCount: 7 };
    const previous = runtime.settings_ACU.plotSettings;
    const initial = { lastUsedPresetName: preset.name, promptPresets: [preset] };
    const updateChatMetadata = vi.fn();
    const api = Object.assign(SillyTavern_API_ACU!, { chatMetadata: {}, updateChatMetadata });
    try {
      runtime.settings_ACU.plotSettings = structuredClone(initial);
      expect(reload()).toBe('chat_override');
      await loadProvider();
      expect(updateChatMetadata).not.toHaveBeenCalled();
      await loadPresetAndCleanCharacterData_ACU();
      expect(runtime.settings_ACU.plotSettings).toMatchObject({ finalSystemDirective: '推进主线', recallCount: 7 });
      expect.soft(updateChatMetadata).not.toHaveBeenCalled();
      expect.soft(api.chatMetadata).toEqual({});

      const snapshot = { finalSystemDirective: '推进支线', recallCount: 3 };
      setCurrentChatPlotScopeState_ACU({ mode: 'chat_override', snapshot });
      const saved = updateChatMetadata.mock.lastCall?.[0];
      expect(saved).toMatchObject({ [CHAT_SCOPED_CONFIG_FIELD_ACU]: { plot: { snapshot } } });

      disposeStorageProvider();
      runtime.settings_ACU.plotSettings = structuredClone(initial);
      api.chatMetadata = JSON.parse(JSON.stringify(saved));
      expect(reload()).toBe('chat_override');
      await loadProvider();
      await loadPresetAndCleanCharacterData_ACU();
      expect(runtime.settings_ACU.plotSettings).toMatchObject(snapshot);
    } finally {
      runtime.settings_ACU.plotSettings = previous;
      Reflect.deleteProperty(api, 'chatMetadata');
      Reflect.deleteProperty(api, 'updateChatMetadata');
    }
  });

  it('P2R5 Vue 模板面板刷新首楼旧 preset_link：显示历史但不迁移到聊天元数据', async () => {
    await init();
    expect(upsertTemplatePreset_ACU('Previous', host.template)).toBe(true);
    host.chat[0][CHAT_SCOPED_CONFIG_FIELD_ACU] = {
      version: 1, template: { '': { mode: 'preset_link', presetName: 'Previous' } },
      templateArchives: { '': [{ mode: 'chat_override', archiveKey: 'saved', presetName: '历史', templateStr: host.template }] },
    };
    const updateChatMetadata = vi.fn();
    const api = Object.assign(SillyTavern_API_ACU!, { chatMetadata: {}, updateChatMetadata });
    try {
      expect(reload()).toBe('chat_override');
      await loadProvider();
      expect(updateChatMetadata).not.toHaveBeenCalled();
      const panel = useTableTemplatePresets();
      panel.refresh();
      expect(panel.chatArchiveItems.value).toMatchObject([{ value: 'saved', label: expect.stringContaining('历史') }]);
      expect(updateChatMetadata).not.toHaveBeenCalled();
      expect(api.chatMetadata).toEqual({});
    } finally {
      Reflect.deleteProperty(api, 'chatMetadata');
      Reflect.deleteProperty(api, 'updateChatMetadata');
    }
  });

  it.each(['同楼', '后续楼层'])('P2R3-C 无指导的完整存档%s导入含新增表的 JSON，重载后可见并能继续填', async location => {
    const key = await init();
    if (location === '后续楼层') advance(2);
    const store = useVisualizerStore();
    store.loadSnapshot(template());
    useVisualizerData().addSheet('B');
    const added = store.currentSheetKey!;
    host.template = JSON.stringify(store.tempData);
    const imported = JSON.parse(host.template);
    imported[key].content.push(['1', '甲', '原始']);
    imported[added].content.push(['1', '乙', '导入']);
    expect((await reloadStorageProvider()).ok).toBe(true);
    const result = await importTableJsonThroughCommit_ACU(JSON.stringify(imported));
    expect(result.success, result.error).toBe(true);
    expect(result.persisted).toBe(true);
    expect(slot()).toBeUndefined();
    expect(readIsolatedTagData_ACU(host.chat.at(-1), '')?.storageFrame?.logEntries[0].operations[0].kind).toBe('data_replace');
    const data = await project(host.chat);
    expect((await replay())[added].content).toEqual(imported[added].content);
    expect(keys(data)).toEqual([key, added]);
    expect(data[added].content).toEqual(imported[added].content);
    expect(getSortedSheetKeys_ACU(data)).toEqual([key, added]);
    await fill(added, 2, false);
    expect((await replay())[added].content.slice(1)).toEqual([['1', '乙', '导入'], ['2', '填写', '行2']]);
  });


  it('P2R3-C 同帧导入以最后一次整库替换为准，仅保留其后生效的单表变更', async () => {
    const key = await init();
    const store = useVisualizerStore();
    store.loadSnapshot(template());
    useVisualizerData().addSheet('B');
    const added = store.currentSheetKey!;
    const incoming = JSON.parse(JSON.stringify(store.tempData));
    host.template = JSON.stringify(incoming);
    expect((await reloadStorageProvider()).ok).toBe(true);
    for (const frequency of [2, 3]) {
      incoming[key].updateConfig.updateFrequency = frequency;
      const result = await importTableJsonThroughCommit_ACU(JSON.stringify(incoming));
      expect(result.success, result.error).toBe(true);
    }
    const frame = readIsolatedTagData_ACU(host.chat[0], '')!.storageFrame!;
    expect(frame.logEntries).toHaveLength(2);
    const [first, last] = frame.logEntries;
    // 与真实导入同帧：前一次替换后写的 A 已被覆盖，最后一次替换后写的 B 生效。
    frame.sheetTimelineEvents = [key, added].map((sheetKey, ordinal) => ({
      ordinal,
      checkpoint: {
        kind: 'sheet_full', reason: 'manual', createdAt: Date.now(), sheetKey,
        data: { ...incoming[sheetKey], updateConfig: { updateFrequency: 9 } },
        timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 0, afterSeq: ordinal ? last.seq : first.seq },
      },
    }));
    const before = JSON.stringify(host.chat);
    expect(reload()).toBe('inherit_global');
    const guide = getChatSheetGuideDataForIsolationKey_ACU('')!;
    expect(guide[key].updateConfig.updateFrequency).toBe(3);
    expect(guide[added].updateConfig.updateFrequency).toBe(9);
    expect(JSON.stringify(host.chat)).toBe(before);
  });

  it('有效模板返回值不能改到保存的指导表', async () => {
    const key = await follow();
    const before = JSON.stringify(host.chat);
    const effective = getEffectiveGlobalTemplateForChat_ACU({ templateObj: JSON.parse(host.template), templateStr: host.template });
    effective!.templateObj[key].sourceData.note = '篡改';
    effective!.templateObj[key].content[0][1] = '篡改';
    expect(JSON.stringify(host.chat)).toBe(before);
  });

  it('13 旧版编辑器 inherit_global 与 V1 历史继续冻结', async () => {
    await init();
    const independentData = await replay();
    activate('旧', [{ is_user: false, TavernDB_ACU_IsolatedData: { '': { independentData } } }]);
    expect(setChatSheetGuideDataForIsolationKey_ACU('', template(), { reason: 'visualizer_v2_save' })).toBe(true);
    expect(slot().templateScopeMode).toBe('inherit_global');
    expect(migrateLegacyTemplateScopeForCurrentChat_ACU()?.source).toBe('legacy_history_frozen');
  });

  it('14 后续指引写入保留明确跟随的 reason', async () => {
    const key = await follow();
    for (const reason of ['first_fill', 'seed_pollution_cleanup']) {
      const data = JSON.parse(JSON.stringify(slot().data));
      data[key].sourceData.note = reason;
      expect(setChatSheetGuideDataForIsolationKey_ACU('', data, { reason })).toBe(true);
      expect(slot().data[key].sourceData.note).toBe(reason);
      expect(slot().reason).toBe('template_scope_follow_global');
      expect(reload()).toBe('inherit_global');
      expect(template()[key].sourceData.note).toBe(reason);
    }
  });

  it('15 后续独立模板同步覆盖跟随标记', async () => {
    await follow();
    await apply(template(), 'chat');
    expect(reload()).toBe('chat_override');
    expect(slot()).toMatchObject({ templateScopeMode: 'chat_override', reason: 'chat_template_reconciliation' });
  });

  it('16 另存预设用原始全局键', async () => {
    const { first, added } = await switchElsewhere();
    await project(first);
    const saved = normalizeTemplateForPresetSave_ACU()!;
    expect(upsertTemplatePreset_ACU('另存', saved.templateStr)).toBe(true);
    expect(keys(JSON.parse(getTemplatePreset_ACU('另存')!.templateStr))).toEqual([globalKey, added]);
    expect(keys(resolveTemplateForExport_ACU('global')!.jsonData)).toEqual([globalKey, added]);
  });

  it('导入 checkpoint 先恢复独立模板再写指引', async () => {
    await follow();
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    const checkpoint = buildCurrentTableCheckpoint_ACU();
    advance(2);
    const result = await restoreTableCheckpointToLatestAi_ACU(checkpoint);
    expect(result.success, result.error).toBe(true);
    expect(slot()).toMatchObject({ templateScopeMode: 'chat_override', reason: 'checkpoint_import' });
    expect(reload()).toBe('chat_override');
  });

  async function refill(key: string) {
    const ddl = (await replay())[key].sourceData.ddl;
    const statement = mode === 'sqlite'
      ? `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).join(', ')}) VALUES (1, '重填', '完成');`
      : 'insertRow(0, {"0":"重填","1":"完成"})';
    host.respond.mockResolvedValue(`<tableEdit><!--\n${statement}\n--></tableEdit>`);
    const result = await runRefill(key);
    expect(result.success, result.error).toBe(true);
  }

  async function runRefill(key: string, resumeSession = false) {
    expect((await reloadStorageProvider()).ok).toBe(true);
    return orchestrateManualUpdate_ACU([key], (indices, update, options) =>
      processUpdatesBatch_ACU(indices, update, options, (messages, index, kind, silent, selected, request, progress, abort) =>
        executeCardUpdateCore_ACU(messages, index, false, kind, silent, selected, request, abort ?? new AbortController(), progress)),
    refresh, { clearBeforeUpdate: true, resumeSession });
  }

  for (const kind of ['preset_link', '缺标记', 'V1']) {
    it.each(['切换', '跟随全局'])(`P2R4-B ${kind} 只读打开，%s 后可恢复旧模板`, async action => {
      const key = await init();
      const previous = template();
      previous[key].updateConfig.updateFrequency = 1;
      expect(upsertTemplatePreset_ACU('Previous', JSON.stringify(previous))).toBe(true);
      if (kind === 'preset_link') {
        host.chat[0][CHAT_SCOPED_CONFIG_FIELD_ACU] = { version: 1, template: { '': { mode: 'preset_link', presetName: 'Previous' } } };
      } else if (kind === '缺标记') {
        host.chat[0][CHAT_SHEET_GUIDE_FIELD_ACU] = { version: 1, tags: { '': { data: previous } } };
      } else {
        const independentData = await replay();
        independentData[key].updateConfig.updateFrequency = 1;
        host.chat[0].TavernDB_ACU_IsolatedData = { '': { independentData } };
      }
      const next = JSON.parse(JSON.stringify(previous));
      next[key].updateConfig.updateFrequency = 4;
      host.template = JSON.stringify(next);
      expect(upsertTemplatePreset_ACU('Next', host.template)).toBe(true);
      const first = host.chat;
      const before = JSON.stringify(first);
      host.save.mockClear();
      vi.mocked(saveChatToHostStrict_ACU).mockClear();
      expect(reload()).toBe('chat_override');
      reload('乙', [{ is_user: false, mes: '开场' }]);
      expect(reload('甲', first)).toBe('chat_override');
      expect(template()[key].updateConfig.updateFrequency).toBe(1);
      expect(JSON.stringify(host.chat)).toBe(before);
      expect(host.save).not.toHaveBeenCalled();
      expect(saveChatToHostStrict_ACU).not.toHaveBeenCalled();
      if (kind === 'V1') {
        const loaded = await loadOrCreateJsonTableFromChatHistory_ACU();
        expect(loaded.loaded, loaded.error).toBe(true);
        expect(host.chat[0][CHAT_SCOPED_CONFIG_FIELD_ACU]).toBeUndefined();
        expect(slot()).toBeUndefined();
      }
      const switched = action === '切换'
        ? await applyTemplatePresetToCurrent_ACU('Next', { updateGlobal: false })
        : await followGlobalTemplateForCurrentChat_ACU();
      expect(switched, JSON.stringify(switched)).toMatchObject({ saved: true });
      expect(deleteTemplatePreset_ACU('Previous')).toBe(true);
      reload();
      expect(template()[key].updateConfig.updateFrequency).toBe(4);
      const entries = listChatTemplateArchiveEntries_ACU().filter(entry => JSON.parse(entry.templateStr)[key].updateConfig.updateFrequency === 1);
      expect(entries).toHaveLength(1);
      if (kind === 'preset_link') expect(entries[0].presetName).toBe('Previous');
      const restored = await applyTemplatePresetToCurrent_ACU(entries[0].presetName, { updateGlobal: false, chatSelectionSource: 'snapshot' });
      expect(restored).toMatchObject({ saved: true, fromLocalSnapshot: true });
      expect(reload()).toBe('chat_override');
      expect(template()[key].updateConfig.updateFrequency).toBe(1);
    });
  }


  async function setupRefill(kind: string, root: number) {
    const key = await init();
    const store = useVisualizerStore();
    store.loadSnapshot(template());
    useVisualizerData().addSheet('旁表');
    const side = store.currentSheetKey!;
    const data = JSON.parse(JSON.stringify(store.tempData));
    Object.assign(data[key].updateConfig, { batchSize: 1, contextDepth: 4 });
    data[side].updateConfig.updateFrequency = 7;
    runtime.settings_ACU.manualUpdateBatchSize = 1;
    runtime.settings_ACU.manualUpdateContextDepth = 4;
    host.template = JSON.stringify(data);
    data[key].content.push(['1', '甲', '原始']);
    data[side].content.push(['1', '旁表', '保留']);
    activate('甲', []);
    advance(root);
    if (kind === 'V1') {
      host.chat[root - 1].TavernDB_ACU_IsolatedData = { '': { independentData: data } };
      reload();
      const loaded = await loadOrCreateJsonTableFromChatHistory_ACU();
      expect(loaded.loaded, loaded.error).toBe(true);
    } else {
      const built = buildCanonicalFullCheckpoint_ACU({ data, reason: 'init', createdAt: Date.now() });
      if (!built.checkpoint) throw new Error(built.error);
      writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: root - 1, isolationKey: '', checkpoint: built.checkpoint });
    }
    expect(readIsolatedTagData_ACU(host.chat[root - 1], '')?.storageFrame?.checkpoint?.kind).toBe('full');
    advance(4);
    expect(slot()).toBeUndefined();
    const before = await project(host.chat);
    const progress = history(side).lastCompletedAiFloor;
    const ddl = data[key].sourceData.ddl;
    const respond = (n: number) => `<tableEdit><!--\n${mode === 'sqlite'
      ? `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).slice(1).join(', ')}) VALUES ('重填', '行${n}');`
      : `insertRow(0, {"0":"重填","1":"行${n}"})`}\n--></tableEdit>`;
    return { key, side, before, progress, respond };
  }

  const newRows = [1, 2, 3, 4].map(i => [String(i), '重填', `行${i}`]);
  for (const kind of ['V1', 'V2']) {
    for (const root of [1, 3]) {
      it.each(['原全局', '全局加表加列'])(`P2R4-A ${kind} 根在第${root}楼，%s，只重填 A`, async variant => {
        const { key, side, before, progress, respond } = await setupRefill(kind, root);
        if (variant === '全局加表加列') {
          const first = host.chat;
          reload('乙', first);
          const store = useVisualizerStore();
          store.loadSnapshot(template());
          store.selectSheet(key);
          useVisualizerConfigEditing().addColumn('新列');
          useVisualizerData().addSheet('新表');
          expect(store.tempData![key].content[0]).toContain('新列');
          await apply(store.tempData);
          await project(first);
        }
        let n = 0;
        host.respond.mockImplementation(async () => respond(++n));
        const result = await runRefill(key);
        expect(result.success, result.error).toBe(true);
        expect(n).toBe(4);
        expect(slot()).toMatchObject({ reason: 'first_fill', templateScopeMode: 'inherit_global' });
        disposeStorageProvider();
        const cold = await project(host.chat);
        for (const data of [cold, await replay()]) {
          expect(keys(data).sort()).toEqual([key, side].sort());
          expect(data[key].content).toEqual([before[key].content[0], ...newRows]);
          expect(data[side].content).toEqual(before[side].content);
          expect(data[side].updateConfig).toEqual(before[side].updateConfig);
        }
        expect(history(side).lastCompletedAiFloor).toBe(progress);
        expect(history(key).lastCompletedAiFloor).toBe(4);
      });
    }
  }

  it.each([0, 3])('P2R4-A 已完成 %i 批后停止，零提交恢复，否则冷启动续跑', async stop => {
    const { key, side, respond, progress } = await setupRefill('V2', 1);
    const before = await replay();
    let n = 0;
    host.respond.mockImplementation(async () => {
      if (n === stop) {
        runtime._set_wasStoppedByUser_ACU(true);
        throw new DOMException('停止', 'AbortError');
      }
      return respond(++n);
    });
    const stopped = await runRefill(key);
    expect(stopped.success).toBe(false);
    expect(host.respond).toHaveBeenCalledTimes(stop + 1);
    runtime._set_wasStoppedByUser_ACU(false);
    disposeStorageProvider();
    await project(host.chat);
    if (!stop) {
      expect(host.chat[0][CHAT_SHEET_GUIDE_FIELD_ACU]).toBeUndefined();
      expect(await replay()).toEqual(before);
      return;
    }
    expect(history(key).lastCompletedAiFloor).toBe(stop);
    host.respond.mockImplementation(async () => respond(++n));
    const result = await runRefill(key, true);
    expect(result.success, result.error).toBe(true);
    expect(n).toBe(4);
    const after = await replay();
    expect(after[key].content.slice(1)).toEqual(newRows);
    expect(after[side].content).toEqual(before[side].content);
    expect(history(side).lastCompletedAiFloor).toBe(progress);
  });

  it('P2R4-A 清理保存失败时恢复原指导表和数据', async () => {
    const { key } = await setupRefill('V2', 3);
    const before = await replay();
    vi.mocked(saveChatToHostStrict_ACU).mockRejectedValueOnce(new Error('清理保存失败'));
    expect((await runRefill(key)).success).toBe(false);
    expect(host.respond).not.toHaveBeenCalled();
    expect(host.chat[0][CHAT_SHEET_GUIDE_FIELD_ACU]).toBeUndefined();
    expect(await replay()).toEqual(before);
  });


  it('跟随后重填仍能写入聊天键', async () => {
    const key = await follow();
    reload();
    await refresh();
    advance(3);
    await refill(key);
    expect((await replay())[key].content.slice(1)).toEqual([['1', '重填', '完成']]);
    expect(history(key).lastCompletedAiFloor).toBe(3);
  });

  it('新表占用旧键时另行分配，同名原表保留其键与 DDL', async () => {
    const key = await follow();
    const global = JSON.parse(host.template);
    const added = rekey(global, globalKey, key)[key];
    added.name = '新表';
    global[key] = added;
    host.template = JSON.stringify(global);
    await project(host.chat);
    expect(keys(template())).toEqual([key]);
    expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true });
    await project(host.chat);
    const actual = template();
    expect(keys(actual)).toHaveLength(2);
    expect(actual[key].name).toBe('A');
    expect(parseDDLTableName(actual[key].sourceData.ddl)).toBe(key);
    const allocated = keys(actual).find(k => k !== key)!;
    expect(actual[allocated]).toMatchObject({ uid: allocated, name: '新表' });
    expect(parseDDLTableName(actual[allocated].sourceData.ddl)).toBe(allocated);
  });

  it('唯一历史别名匹配，种子行回退缓存不跨聊天', async () => {
    const key = await follow();
    const first = host.chat;
    const other = await init('乙');
    await apply(rekey(template(), other, globalKey));
    const second = host.chat;
    const global = JSON.parse(host.template);
    global[globalKey].name = '改名';
    global[globalKey].sourceData.tableAliases = ['A'];
    global[globalKey].content.push(['1', '模板', '种子']);
    host.template = JSON.stringify(global);
    for (const [id, chat, expected] of [['甲', first, key], ['乙', second, other], ['甲', first, key]] as const) {
      reload(id, chat);
      await refresh();
      expect(template()[expected].name).toBe('A');
      expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true });
      const guide = await ensureChatSheetGuideSeeded_ACU({ force: true });
      expect(keys(guide)).toEqual([expected]);
      expect(guide![expected].name).toBe('改名');
      expect(guide![expected][CHAT_SHEET_GUIDE_SEED_ROWS_FIELD_ACU]).toEqual([['1', '模板', '种子']]);
      expect(reload()).toBe('inherit_global');
    }
  });
});
