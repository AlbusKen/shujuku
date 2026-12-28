// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useToastStore } from '../../src/presentation-v2/stores/toast-store';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  collectV2FullCheckpointIndices_ACU,
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import * as storageStrategy from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU } from '../../src/service/table/update-orchestrator';
import { getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  id: 'n2v6-meta-rename',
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
    get chatMetadata() { return host.chatMetadata; },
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
const frameAt = (floor: number) => host.chat[floor - 1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(uid: string, name: string, orderNo: number, groupId = orderNo + 1, aliases?: string[]) {
  return {
    uid,
    name,
    orderNo,
    content: [['row_id', '名称']],
    sourceData: {
      note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);`,
      ...(aliases?.length ? { tableAliases: aliases } : {}),
    },
    updateConfig: { groupId, updateFrequency: 2, batchSize: 2, skipFloors: 0, contextDepth: 5 },
    exportConfig: {},
  };
}

async function replay(strict = false, maxMessageIndex?: number) {
  clearLiveReplayCache_ACU();
  const state = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false,
    backgroundFixation: 'skip',
    skipSnapshotCache: true,
    ...(strict ? { compatibilityMode: 'disabled' as const } : {}),
    ...(maxMessageIndex !== undefined ? { maxMessageIndex } : {}),
  });
  expect(state).not.toBeNull();
  return state!.data as Record<string, any>;
}

async function refresh() {
  runtime._set_currentJsonTableData_ACU(await replay());
}

async function applyTemplate(tables: Record<string, any>) {
  const res = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({ mate, ...tables }), {
    presetName: '测试模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(res.saved, res.error).toBe(true);
}

describe.each(['native', 'sqlite'] as const)('N2V6 改法 2（同日志改名预判与别名逐项剔除）对抗复核 (%s)', mode => {
  const disk = `tests/integration/.n2v6-rename-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));
  let caseSeq = 0;

  beforeEach(() => {
    caseSeq += 1;
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.chatMetadata = {};
    host.id = `n2v6-rename-${mode}-${caseSeq}`;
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
  });

  afterEach(() => {
    storageStrategy.disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
    vi.restoreAllMocks();
  });

  async function cold(strict = false) {
    storageStrategy.disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = read();
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    const reload = await storageStrategy.reloadStorageProvider();
    expect(reload.ok, reload.error).toBe(true);
    expect(storageStrategy.getCurrentProviderMode()).toBe(mode);
    return strict ? replay(true) : (runtime.currentJsonTableData_ACU as Record<string, any>);
  }

  const insertForTable = (tableData: Record<string, any>, key: string, names: string[]) => {
    const order = getSortedSheetKeys_ACU(tableData);
    const sheet = tableData[key];
    const ddl = sheet.sourceData.ddl;
    const sqlTable = parseDDLTableName(ddl);
    const sqlCol = parseDDLColumnNames(ddl)[1];
    return `<tableEdit><!--\n${names.map(name => mode === 'sqlite'
      ? `INSERT INTO ${sqlTable}(${sqlCol}) VALUES('${name}');`
      : `insertRow(${order.indexOf(key)},{"0":"${name}"})`).join('\n')}\n--></tableEdit>`;
  };

  async function seedThreeSheets(names: [string, string, string] = ['甲表', '乙表', '丙表'], floor = 6) {
    advance(floor);
    const a = makeSheet('sheet_a', names[0], 0, 1);
    const b = makeSheet('sheet_b', names[1], 1, 2);
    const c = makeSheet('sheet_c', names[2], 2, 3);
    a.content.push(['1', '甲数据1']);
    b.content.push(['1', '乙数据1']);
    c.content.push(['1', '丙数据1']);
    const data = { mate, sheet_a: a, sheet_b: b, sheet_c: c };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: 1,
      scheduleSummary: {
        sheet_a: { lastFilledAiFloor: floor },
        sheet_b: { lastFilledAiFloor: floor },
        sheet_c: { lastFilledAiFloor: floor },
      },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: floor - 1, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold(true);
  }

  it('2-A1（真实写入路径）：编辑器单次保存三张表轮换名字（甲→乙、乙→丙、丙→甲），严格冷启动与后续追平均不串表', async () => {
    await seedThreeSheets(['甲表', '乙表', '丙表'], 6);
    advance(8);
    write();
    await cold(true);

    const toasts = () => useToastStore().items.map(item => item.text).join('；');
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('乙表');
    useVisualizerStore().selectSheet('sheet_b');
    useVisualizerConfigEditing().renameSheet('丙表');
    useVisualizerStore().selectSheet('sheet_c');
    useVisualizerConfigEditing().renameSheet('甲表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);

    const after = await cold(true);
    expect(Object.keys(after).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_a', 'sheet_b', 'sheet_c']);
    expect(after.sheet_a.name).toBe('乙表');
    expect(after.sheet_b.name).toBe('丙表');
    expect(after.sheet_c.name).toBe('甲表');
    expect(values(after.sheet_a)).toEqual(['甲数据1']);
    expect(values(after.sheet_b)).toEqual(['乙数据1']);
    expect(values(after.sheet_c)).toEqual(['丙数据1']);

    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForTable(tableData, key, floors.map((n: number) => `${key}-f${n}`)));
    const caught = await orchestrateManualCatchUp_ACU(['sheet_a', 'sheet_b', 'sheet_c'], refresh);
    expect(caught.success, caught.error).toBe(true);
    const final = await cold(true);
    expect(values(final.sheet_a)).toEqual(['甲数据1', 'sheet_a-f7', 'sheet_a-f8']);
    expect(values(final.sheet_b)).toEqual(['乙数据1', 'sheet_b-f7', 'sheet_b-f8']);
    expect(values(final.sheet_c)).toEqual(['丙数据1', 'sheet_c-f7', 'sheet_c-f8']);
  });

  it('2-A2（[手工帧补充]）：单条日志内连续三个 meta_update 三向轮换（甲→乙、乙→丙、丙→甲），严格回放与冷启动正确且冲突别名剔除', async () => {
    await seedThreeSheets(['甲表', '乙表', '丙表'], 6);
    advance(8);
    host.chat[7].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision: 'rev-3way-rotate',
          logEntries: [{
            seq: 1,
            entryId: 'entry-3way-rotate',
            createdAt: 10,
            source: 'template_assistant',
            targetMessageIndex: 7,
            aiFloor: 8,
            filledSheetKeys: [],
            changedSheetKeys: ['sheet_a', 'sheet_b', 'sheet_c'],
            groupKeys: [],
            operations: [
              { kind: 'meta_update', sheetKey: 'sheet_a', meta: { name: '乙表', sourceData: { tableAliases: ['甲表', '旧甲别名'] } } },
              { kind: 'meta_update', sheetKey: 'sheet_b', meta: { name: '丙表', sourceData: { tableAliases: ['乙表', '旧乙别名'] } } },
              { kind: 'meta_update', sheetKey: 'sheet_c', meta: { name: '甲表', sourceData: { tableAliases: ['丙表', '旧丙别名'] } } },
            ],
            writeSet: [{ kind: 'all' }],
          }],
        },
      },
    };
    write();

    const after = await cold(true);
    expect(after.sheet_a.name).toBe('乙表');
    expect(after.sheet_b.name).toBe('丙表');
    expect(after.sheet_c.name).toBe('甲表');
    // 被其他表终态占用的别名应剔除，不冲突的合法旧别名应保留
    expect(after.sheet_a.sourceData.tableAliases).toEqual(['旧甲别名']);
    expect(after.sheet_b.sourceData.tableAliases).toEqual(['旧乙别名']);
    expect(after.sheet_c.sourceData.tableAliases).toEqual(['旧丙别名']);
    expect(values(after.sheet_a)).toEqual(['甲数据1']);
    expect(values(after.sheet_b)).toEqual(['乙数据1']);
    expect(values(after.sheet_c)).toEqual(['丙数据1']);
  });

  it('2-B（[手工帧补充]）：回放截点落在同条日志中间（spv79TransitionCheckpoint 截在 op0 后，仅回放半批改名），不能崩溃或造成重名覆盖', async () => {
    await seedThreeSheets(['甲表', '乙表', '丙表'], 6);
    advance(8);
    // 构造 8 楼单条日志含 3 个改名（甲→乙、乙→丙、丙→甲），且过渡根截在 operationIndex=0（op0 已在过渡根，只回放 op1 和 op2）
    const midData = await replay(true);
    midData.sheet_a.name = '乙表';
    host.chat[7].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        spv79TransitionCheckpoint: {
          kind: 'spv79_duplicate_row_id_transition',
          version: 1,
          createdAt: 9,
          cutoff: { messageIndex: 7, seq: 1, operationIndex: 0 },
          data: midData,
          scheduleSummary: {
            sheet_a: { lastFilledAiFloor: 6 },
            sheet_b: { lastFilledAiFloor: 6 },
            sheet_c: { lastFilledAiFloor: 6 },
          },
        },
        storageFrame: {
          version: 2,
          headRevision: 'rev-half-batch',
          logEntries: [{
            seq: 1,
            entryId: 'entry-half-batch',
            createdAt: 10,
            source: 'template_assistant',
            targetMessageIndex: 7,
            aiFloor: 8,
            filledSheetKeys: [],
            changedSheetKeys: ['sheet_a', 'sheet_b', 'sheet_c'],
            groupKeys: [],
            operations: [
              { kind: 'meta_update', sheetKey: 'sheet_a', meta: { name: '乙表', sourceData: { tableAliases: ['甲表'] } } },
              { kind: 'meta_update', sheetKey: 'sheet_b', meta: { name: '丙表', sourceData: { tableAliases: ['乙表'] } } },
              { kind: 'meta_update', sheetKey: 'sheet_c', meta: { name: '甲表', sourceData: { tableAliases: ['丙表'] } } },
            ],
            writeSet: [{ kind: 'all' }],
          }],
        },
      },
    };
    write();

    const after = await replay(false);
    expect(Object.keys(after).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_a', 'sheet_b', 'sheet_c']);
    expect(after.sheet_a.name).toBe('乙表');
    expect(after.sheet_b.name).toBe('丙表');
    expect(after.sheet_c.name).toBe('甲表');
    expect(values(after.sheet_a)).toEqual(['甲数据1']);
    expect(values(after.sheet_b)).toEqual(['乙数据1']);
    expect(values(after.sheet_c)).toEqual(['丙数据1']);
  });

  it('2-B2（[手工帧补充]）：同楼存在 sheet_hide（afterSeq 切开两条日志）且第一条日志让位目标名给已隐藏表，半批回放与全量回放一致', async () => {
    await seedThreeSheets(['甲表', '乙表', '丙表'], 6);
    // 8 楼隐藏 sheet_b（乙表）
    advance(8);
    await applyTemplate({
      sheet_a: makeSheet('sheet_a', '甲表', 0, 1),
      sheet_c: makeSheet('sheet_c', '丙表', 2, 3),
    });
    await cold(true);
    // 10 楼：日志 seq=1 把 sheet_a 改为「乙表」，同帧 afterSeq=1 隐藏 sheet_c，日志 seq=2 把 sheet_a 改为「丙表」
    advance(10);
    const d8 = await replay(true);
    host.chat[9].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision: 'rev-seq-hide',
          logEntries: [
            {
              seq: 1,
              entryId: 'e1',
              createdAt: 20,
              source: 'template_assistant',
              targetMessageIndex: 9,
              aiFloor: 10,
              filledSheetKeys: [],
              changedSheetKeys: ['sheet_a'],
              groupKeys: [],
              operations: [{ kind: 'meta_update', sheetKey: 'sheet_a', meta: { name: '乙表', sourceData: { tableAliases: ['甲表'] } } }],
              writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
            },
            {
              seq: 2,
              entryId: 'e2',
              createdAt: 21,
              source: 'template_assistant',
              targetMessageIndex: 9,
              aiFloor: 10,
              filledSheetKeys: [],
              changedSheetKeys: ['sheet_a'],
              groupKeys: [],
              operations: [{ kind: 'meta_update', sheetKey: 'sheet_a', meta: { name: '丙表', sourceData: { tableAliases: ['甲表', '乙表'] } } }],
              writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
            },
          ],
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              reason: 'schema_change',
              createdAt: 20,
              sheetKey: 'sheet_c',
              data: d8.sheet_c,
              event: { filledSheetKeys: [], changedSheetKeys: ['sheet_c'], groupKeys: [] },
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 9, afterSeq: 1 },
            },
          }],
        },
      },
    };
    write();
    const after = await cold(true);
    expect(Object.keys(after).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_a']);
    expect(after.sheet_a.name).toBe('丙表');
    expect(values(after.sheet_a)).toEqual(['甲数据1']);
  });

  it('2-C（真实写入路径）：改名目标是一张已隐藏表的名字，再恢复原隐藏表时不得静默吞并或丢失两表数据', async () => {
    await seedThreeSheets(['甲表', '乙表', '秘境'], 6);
    // 8 楼隐藏 sheet_c（秘境）
    advance(8);
    await applyTemplate({
      sheet_a: makeSheet('sheet_a', '甲表', 0, 1),
      sheet_b: makeSheet('sheet_b', '乙表', 1, 2),
    });
    await cold(true);
    expect((await replay(true)).sheet_c).toBeUndefined();

    // 10 楼编辑器把 sheet_a 改名为已隐藏表「秘境」
    advance(10);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('秘境');
    const savedRename = await useVisualizerSave().saveTemplateToCurrentChat();
    const renameToasts = useToastStore().items.map(i => i.text).join('；');

    if (savedRename) {
      const after10 = await cold(true);
      expect(after10.sheet_a.name).toBe('秘境');
      expect(values(after10.sheet_a)).toEqual(['甲数据1']);

      // 12 楼应用模板同时包含当前名为「秘境」的 sheet_a（改回「甲表」）和原隐藏的 sheet_c（「秘境」），或两表同名尝试恢复
      advance(12);
      const revealSameName = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({
        mate,
        sheet_a: makeSheet('sheet_a', '秘境', 0, 1),
        sheet_b: makeSheet('sheet_b', '乙表', 1, 2),
        sheet_c: makeSheet('sheet_c', '秘境', 2, 3),
      }), { presetName: '同名冲突恢复', dataMode: 'seed', destructiveChangeConfirmed: true });
      // 同模板两张同名表应被明确拦截或不得静默丢失甲/丙数据
      if (revealSameName.saved) {
        const after12 = await cold(true);
        const allRows = Object.values(after12)
          .filter((v: any) => v && typeof v === 'object' && Array.isArray(v.content))
          .flatMap((v: any) => values(v));
        expect(allRows, `renameToasts=${renameToasts}`).toContain('甲数据1');
        expect(allRows, `renameToasts=${renameToasts}`).toContain('丙数据1');
      } else {
        // 明确拒绝重名恢复，此时把 sheet_a 改回甲表后再恢复 sheet_c 必须完整恢复丙数据1
        await applyTemplate({
          sheet_a: makeSheet('sheet_a', '甲表', 0, 1),
          sheet_b: makeSheet('sheet_b', '乙表', 1, 2),
          sheet_c: makeSheet('sheet_c', '秘境', 2, 3),
        });
        const after12 = await cold(true);
        expect(Object.keys(after12).filter(k => k.startsWith('sheet_')).sort(), `after12=${JSON.stringify(Object.entries(after12).filter(([k]) => k.startsWith('sheet_')).map(([k, v]: any) => [k, v.name, values(v)]))}`).toEqual(['sheet_a', 'sheet_b', 'sheet_c']);
        expect(values(after12.sheet_a)).toEqual(['甲数据1']);
        expect(values(after12.sheet_c)).toEqual(['丙数据1']);
      }
    } else {
      // 如果编辑器直接拒绝改名为隐藏表名，也应保持原状无损
      expect(renameToasts.length).toBeGreaterThan(0);
      const after10 = await cold(true);
      expect(after10.sheet_a.name).toBe('甲表');
    }
  });

  it('2-D（真实写入路径）：原表改名后持有合法旧别名，另一表未占用该别名时不得误剔；被他表占用并剔除后，后续模板按表键仍能精准匹配', async () => {
    await seedThreeSheets(['人物', '装备', '技能'], 6);
    advance(8);
    write();
    await cold(true);

    // 8 楼编辑器把 sheet_a 从「人物」改名为「角色」（应保留合法别名「人物」）
    const toasts = () => useToastStore().items.map(item => item.text).join('；');
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('角色');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    const after8 = await cold(true);
    expect(after8.sheet_a.name).toBe('角色');
    expect(after8.sheet_a.sourceData.tableAliases || []).toContain('人物');

    // 10 楼：新模板带着原名「人物」（使用新 key sheet_person_new），同时不含 sheet_a 键时，
    // 按旧别名「人物」应能认回 sheet_a，不丢原数据「甲数据1」
    advance(10);
    await applyTemplate({
      sheet_person_new: makeSheet('sheet_person_new', '人物', 0, 1),
      sheet_b: makeSheet('sheet_b', '装备', 1, 2),
      sheet_c: makeSheet('sheet_c', '技能', 2, 3),
    });
    const after10 = await cold(true);
    const personSheet = Object.values(after10).find((s: any) => s?.name === '人物') as any;
    expect(personSheet).toBeDefined();
    expect(values(personSheet)).toEqual(['甲数据1']);

    // 12 楼：再改回「角色」，并新建同名表「人物」占用旧名，验证 sheet_a 冲突别名被剔除后两表互不吞并，且按表键模板仍可精确对应
    advance(12);
    write();
    await cold(true);
    const keyPerson = Object.keys(after10).find(k => k.startsWith('sheet_') && after10[k].name === '人物')!;
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet(keyPerson);
    useVisualizerConfigEditing().renameSheet('角色');
    useVisualizerData().addSheet('人物');
    const keyNewPerson = useVisualizerStore().currentSheetKey!;
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);

    const after12 = await cold(true);
    expect(after12[keyPerson].name).toBe('角色');
    expect(after12[keyNewPerson].name).toBe('人物');
    expect(after12[keyPerson].sourceData.tableAliases || []).not.toContain('人物');
    expect(values(after12[keyPerson])).toEqual(['甲数据1']);
    expect(values(after12[keyNewPerson])).toEqual([]);

    // 14 楼：再次按表键应用模板（sheet_a/keyPerson 名为「角色」，keyNewPerson 名为「人物」），确认两表各自独立不串
    advance(14);
    await applyTemplate({
      [keyPerson]: makeSheet(keyPerson, '角色', 0, 1),
      [keyNewPerson]: makeSheet(keyNewPerson, '人物', 3, 4),
      sheet_b: makeSheet('sheet_b', '装备', 1, 2),
      sheet_c: makeSheet('sheet_c', '技能', 2, 3),
    });
    const after14 = await cold(true);
    expect(values(after14[keyPerson])).toEqual(['甲数据1']);
    expect(values(after14[keyNewPerson])).toEqual([]);
  });
});
