/**
 * tests/integration/native-autofill-chat-template-sync.test.ts
 *
 * R11 真实集成测试：原生模式下，当聊天级模板（9 张表，含「大总结」sheet_da_zong_jie）
 * 与全局缓存 TABLE_TEMPLATE_ACU（8 张默认表）不一致时，走真实自动填表入口：
 * 1. 修复前应因 templateForLookup 误读全局缓存而整组报 IDENTITY_CONFLICT（表身份重绑定失败）；
 *    修复后 9 张表全部正常完成填表，对保存副本做冷回放校验全部写入结果，且模板种子行不混入结果。
 * 2. 反向用例：真正无法对应或别名冲突的表，仍必须报表身份重绑定失败，绝不放宽校验。
 * 3. 无聊天级模板（inherit_global）时，与原行为一致，全局 8 张表正常完成填表。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  chatId: 'r11-native-autofill-chat',
  configStore: {} as Record<string, string>,
  savedChatCopies: [] as any[][],
  toastErrors: [] as string[],
  aiCalls: [] as Array<{ targetSheetKeys: string[]; tableData: any }>,
  nextAiResponseBuilder: null as null | ((options: any) => string),
}));

vi.mock('../../src/data/storage/tavern-storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/data/storage/tavern-storage')>()),
  getConfigStorage_ACU: () => ({
    _isTavern: true,
    getItem: (key: string) => (Object.prototype.hasOwnProperty.call(h.configStore, key) ? h.configStore[key] : null),
    setItem: (key: string, val: string) => { h.configStore[key] = String(val); },
    removeItem: (key: string) => { delete h.configStore[key]; },
    keys: () => Object.keys(h.configStore),
  }),
}));

vi.mock('../../src/shared/host-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/shared/host-api')>()),
  SillyTavern_API_ACU: {
    get chat() { return h.chat; },
    get chatId() { return h.chatId; },
    get chatMetadata() { return h.chatMetadata; },
    getCurrentChatId: () => h.chatId,
    saveMetadata: vi.fn(async () => undefined),
  },
  jQuery_API_ACU: null,
}));

vi.mock('../../src/shared/env', () => ({
  topLevelWindow_ACU: {
    AutoCardUpdaterAPI: {
      _notifyTableUpdate: vi.fn(),
      _notifyTableFillStart: vi.fn(),
    },
  },
}));

vi.mock('../../src/presentation/theme/toast', () => ({
  showToastr_ACU: vi.fn((type: string, message: string) => {
    if (type === 'error') h.toastErrors.push(String(message || ''));
  }),
}));

vi.mock('../../src/presentation/components/status-display', () => ({
  syncManualUpdateButtonAvailability_ACU: vi.fn(),
}));

vi.mock('../../src/presentation/components/update-status-display', () => ({
  updateCardUpdateStatusDisplay_ACU: vi.fn(),
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: vi.fn(() => h.chat),
  getChatLength_ACU: vi.fn(() => h.chat.length),
  getLastMessageIndex_ACU: vi.fn(() => h.chat.length - 1),
  getCurrentChatId_ACU: vi.fn(() => h.chatId),
  saveChatToHost_ACU: vi.fn(async () => {
    h.savedChatCopies.push(JSON.parse(JSON.stringify(h.chat)));
  }),
  saveChatToHostStrict_ACU: vi.fn(async () => {
    h.savedChatCopies.push(JSON.parse(JSON.stringify(h.chat)));
  }),
  saveChatToHostCoalesced_ACU: vi.fn(async () => {
    h.savedChatCopies.push(JSON.parse(JSON.stringify(h.chat)));
  }),
  openChatSaveCoalescing_ACU: vi.fn(),
  closeChatSaveCoalescing_ACU: vi.fn(),
  forceFlushChatSave_ACU: vi.fn(async () => undefined),
  stopGeneration_ACU: vi.fn(),
  deleteLastMessage_ACU: vi.fn(),
  setChatMessages_ACU: vi.fn(),
  emitMessageUpdated_ACU: vi.fn(),
  refreshMessageBlock_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../src/data/gateways/character-gateway', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/data/gateways/character-gateway')>()),
  getCurrentCharacterWorldbookBinding_ACU: vi.fn(async () => ({ primary: null, additional: [], orderedNames: [], apiSource: 'none' })),
}));

vi.mock('../../src/data/gateways/worldbook-gateway', () => ({
  getLorebookEntries_ACU: vi.fn(async () => []),
  setLorebookEntries_ACU: vi.fn(async () => undefined),
  createLorebookEntries_ACU: vi.fn(async () => undefined),
  deleteLorebookEntries_ACU: vi.fn(async () => undefined),
  getCurrentCharacterWorldbookBinding_ACU: vi.fn(async () => ({ primary: null, additional: [], orderedNames: [], apiSource: 'none' })),
  getCurrentCharPrimaryLorebook_ACU: vi.fn(async () => null),
  listLorebooks_ACU: vi.fn(async () => []),
  resolveLorebookNameFromList_ACU: vi.fn(() => null),
  isWorldbookApiAvailable_ACU: vi.fn(() => true),
}));

vi.mock('../../src/service/worldbook/pipeline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/worldbook/pipeline')>();
  return {
    ...actual,
    loadAllChatMessages_ACU: vi.fn(async () => undefined),
    updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
  };
});

vi.mock('../../src/service/fill-mode/fill-mode-reconcile', () => ({
  reconcileCurrentChatFillModeOnOpen_ACU: vi.fn(async () => ({ record: null })),
}));

vi.mock('../../src/service/ai/prompt-builder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/ai/prompt-builder')>();
  return {
    ...actual,
    callCustomOpenAI_ACU: vi.fn(async (_dynamicContent: any, _abortController: any, options: any) => {
      h.aiCalls.push({
        targetSheetKeys: [...(options?.targetSheetKeys || [])],
        tableData: options?.tableData ? JSON.parse(JSON.stringify(options.tableData)) : null,
      });
      if (h.nextAiResponseBuilder) {
        return h.nextAiResponseBuilder(options);
      }
      return '';
    }),
  };
});

vi.mock('../../src/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/utils')>();
  return {
    ...actual,
    logDebug_ACU: vi.fn(),
    logWarn_ACU: vi.fn(),
    logError_ACU: vi.fn(),
  };
});

import { buildDefaultTableTemplateObject_ACU, buildDefaultTableTemplateString_ACU } from '../../src/shared/table-defaults/index.js';
import { TABLE_TEMPLATE_ACU, _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU } from '../../src/shared/defaults';
import {
  STORAGE_KEY_GLOBAL_META_ACU,
  getProfileSettingsKey_ACU,
  getProfileTemplateKey_ACU,
} from '../../src/shared/data-constants';
import { buildFlightModeBigSummarySheet_ACU } from '../../src/service/flight-mode/big-summary-sheet-def';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import {
  buildChatSheetGuideDataFromTemplateObj_ACU,
  buildChatTemplateScopeStateFromCurrent_ACU,
  getSortedSheetKeys_ACU,
  setCurrentChatTemplateScopeState_ACU,
} from '../../src/service/template/chat-scope';
import { processGroupedRuntimeChunk_ACU } from '../../src/service/table/update-orchestrator';
import { triggerAutomaticUpdateIfNeeded_ACU } from '../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger';
import {
  _set_allChatMessages_ACU,
  _set_currentChatFileIdentifier_ACU,
  _set_currentJsonTableData_ACU,
  _set_isAutoUpdatingCard_ACU,
  _set_settings_ACU,
  _set_wasStoppedByUser_ACU,
  currentJsonTableData_ACU,
  settings_ACU,
} from '../../src/service/runtime/state-manager';
import { applyTemplateScopeForCurrentChat_ACU, loadSettings_ACU } from '../../src/service/settings/settings-service';
import { disposeStorageProvider, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { setTakeoverRuntimeEnabled_ACU } from '../../src/shared/takeover-control';
import { buildStableSheetKeyCandidate_ACU } from '../../src/shared/sheet-identity';

const BIG_SUMMARY_SHEET_KEY = buildStableSheetKeyCandidate_ACU('大总结') || 'sheet_da_zong_jie';
const SEED_ROW_MARKER = 'TEMPLATE_SEED_MUST_NOT_LEAK';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function normalizeAllSheetsForSingleGroup(templateObj: Record<string, any>, options: { withSeedRows?: boolean } = {}) {
  const out = clone(templateObj);
  const sheetKeys = Object.keys(out).filter(k => k.startsWith('sheet_'));
  sheetKeys.forEach((key, idx) => {
    const sheet = out[key];
    const headerRow = Array.isArray(sheet.content?.[0]) ? [...sheet.content[0]] : ['row_id', '内容'];
    sheet.updateConfig = {
      ...(sheet.updateConfig || {}),
      uiSentinel: -1,
      contextDepth: 10,
      updateFrequency: 1,
      batchSize: 5,
      skipFloors: 0,
      groupId: 1,
    };
    sheet.orderNo = idx;
    if (options.withSeedRows) {
      const seedRow = ['seed-1', ...headerRow.slice(1).map((_col: any, colIdx: number) => `${SEED_ROW_MARKER}_${key}_${colIdx}`)];
      sheet.content = [headerRow, seedRow];
    } else {
      sheet.content = [headerRow];
    }
  });
  return out;
}

function buildNineTableChatTemplate(globalEightTemplate: Record<string, any>) {
  const nineTemplate = normalizeAllSheetsForSingleGroup(globalEightTemplate, { withSeedRows: true });
  const chronicleEntry = Object.entries(nineTemplate).find(([k, v]: [string, any]) => k.startsWith('sheet_') && v?.name === '纪要表');
  if (!chronicleEntry) throw new Error('测试夹具缺少纪要表');
  const bigSummary = buildFlightModeBigSummarySheet_ACU(chronicleEntry[1], nineTemplate);
  bigSummary.uid = 'sheet_acu_flight_big_summary';
  bigSummary.updateConfig = {
    ...(bigSummary.updateConfig || {}),
    uiSentinel: -1,
    contextDepth: 10,
    updateFrequency: 1,
    batchSize: 5,
    skipFloors: 0,
    groupId: 1,
  };
  bigSummary.orderNo = 8;
  bigSummary.content = [
    ['row_id', '总结'],
    ['seed-big-1', `${SEED_ROW_MARKER}_big_summary`],
  ];
  nineTemplate[BIG_SUMMARY_SHEET_KEY] = bigSummary;
  return nineTemplate;
}

function buildHeaderOnlyTableData(templateObj: Record<string, any>): Record<string, any> {
  const data: Record<string, any> = { mate: clone(templateObj.mate || { type: 'chatSheets', version: 1 }) };
  for (const key of Object.keys(templateObj)) {
    if (!key.startsWith('sheet_')) continue;
    const sheet = clone(templateObj[key]);
    sheet.content = [Array.isArray(sheet.content?.[0]) ? [...sheet.content[0]] : ['row_id', '值']];
    data[key] = sheet;
  }
  return data;
}

function buildChatWithCheckpoint(baseTableData: Record<string, any>) {
  const sheetKeys = Object.keys(baseTableData).filter(k => k.startsWith('sheet_'));
  const checkpointResult = buildCanonicalFullCheckpoint_ACU({
    createdAt: 1000,
    reason: 'init',
    data: clone(baseTableData) as any,
    event: { filledSheetKeys: sheetKeys, changedSheetKeys: sheetKeys, groupKeys: [] },
    context: { messageIndex: 2, aiFloor: 2, isolationKey: '', reason: 'init' },
  });
  if (!checkpointResult.checkpoint) {
    throw new Error(`构造 V2 checkpoint 失败：${checkpointResult.error}`);
  }
  return [
    {
      is_user: false,
      mes: '开场白（第 1 层 AI）',
    },
    {
      is_user: true,
      mes: '玩家第一轮发言。',
    },
    {
      is_user: false,
      mes: '第 2 层 AI 回复（已建立 9 表 V2 checkpoint）。',
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            schemaVersion: 2,
            version: 2,
            headRevision: 'rev-init',
            checkpoint: checkpointResult.checkpoint,
            logEntries: [],
          },
        },
      },
    },
    {
      is_user: true,
      mes: '玩家第二轮推进剧情，查看最新状态并记录大总结。',
    },
    {
      is_user: false,
      mes: '这是新生成的第 3 层 AI 正文回复，包含足够的剧情内容用于触发原生模式自动填表。',
    },
  ];
}

function buildInsertAllTablesResponse(options: any, valuePrefix: string): string {
  const tableData = options?.tableData || {};
  const targetSheetKeys: string[] = options?.targetSheetKeys || [];
  const indexedSheetKeys = getSortedSheetKeys_ACU(tableData);
  const lines: string[] = [];
  for (const sheetKey of targetSheetKeys) {
    const tableIndex = indexedSheetKeys.indexOf(sheetKey);
    const sheet = tableData[sheetKey];
    if (tableIndex < 0 || !sheet || !Array.isArray(sheet.content?.[0])) continue;
    const businessColCount = Math.max(1, sheet.content[0].length - 1);
    const rowMap: Record<string, string> = {};
    for (let col = 0; col < businessColCount; col++) {
      rowMap[String(col)] = `${valuePrefix}_${sheetKey}_c${col}`;
    }
    lines.push(`insertRow(${tableIndex}, ${JSON.stringify(rowMap)})`);
  }
  return `<tableEdit>\n${lines.join('\n')}\n</tableEdit>`;
}

function setupNativeSettings() {
  _set_settings_ACU({
    storageMode: 'native',
    dataIsolationEnabled: false,
    dataIsolationCode: '',
    autoUpdateEnabled: true,
    autoUpdateThreshold: 1,
    autoUpdateFrequency: 1,
    updateBatchSize: 5,
    skipUpdateFloors: 0,
    autoUpdateTokenThreshold: 0,
    tableFillMinResponseLength: 0,
    tableMaxRetries: 1,
    maxConcurrentGroups: 1,
    streamingEnabled: false,
    apiMode: 'custom',
    apiConfig: { useMainApi: false, url: 'http://mock.local', apiKey: 'mock-key', model: 'mock-model', max_tokens: 4096 },
    charCardPrompt: [{ role: 'USER', content: '请更新表格', isMain: true, mainSlot: 'A' }],
    tableApiPresetOverridesByName: {},
    tableEditLastPairOnly: false,
    toastMuteEnabled: false,
  } as any);
}

beforeEach(() => {
  vi.clearAllMocks();
  h.chat = [];
  h.chatMetadata = {};
  h.chatId = 'r11-native-autofill-chat';
  h.configStore = {};
  h.savedChatCopies = [];
  h.toastErrors = [];
  h.aiCalls = [];
  h.nextAiResponseBuilder = null;

  disposeStorageProvider();
  setTakeoverRuntimeEnabled_ACU(true);
  setupNativeSettings();
  _set_currentChatFileIdentifier_ACU(h.chatId);
  _set_isAutoUpdatingCard_ACU(false);
  _set_wasStoppedByUser_ACU(false);
  _set_TABLE_TEMPLATE_ACU(buildDefaultTableTemplateString_ACU());
});

describe('R11：原生模式自动填表与聊天模板来源一致性', () => {
  it('原生模式：聊天模板 9 表（含大总结与种子行）、全局缓存 8 表时，走真实自动填表入口应完成全部 9 张表填写且不混入种子行', async () => {
    const globalEightObj = normalizeAllSheetsForSingleGroup(buildDefaultTableTemplateObject_ACU(), { withSeedRows: false });
    const chatNineObj = buildNineTableChatTemplate(globalEightObj);
    const chatNineSheetKeys = Object.keys(chatNineObj).filter(k => k.startsWith('sheet_'));
    expect(Object.keys(globalEightObj).filter(k => k.startsWith('sheet_'))).toHaveLength(8);
    expect(chatNineSheetKeys).toHaveLength(9);
    expect(chatNineSheetKeys).toContain(BIG_SUMMARY_SHEET_KEY);

    // 1. 构造带 9 表初始 V2 checkpoint 的真实聊天，并写入 9 表 chat_override
    const initialNineData = buildHeaderOnlyTableData(chatNineObj);
    h.chat = buildChatWithCheckpoint(initialNineData);
    _set_allChatMessages_ACU(h.chat);
    const guideData = buildChatSheetGuideDataFromTemplateObj_ACU(chatNineObj, { stripSeedRows: true });
    const scopeState = buildChatTemplateScopeStateFromCurrent_ACU({
      isolationKey: '',
      presetName: '经典9表',
      source: 'flight_mode',
      templateSource: chatNineObj,
      guideData,
    });
    expect(scopeState).not.toBeNull();
    setCurrentChatTemplateScopeState_ACU(scopeState!, { isolationKey: '', reason: 'r11_test_setup' });

    // 2. 模拟页面刷新/延迟重载后：全局缓存 TABLE_TEMPLATE_ACU 停留在 8 表，而内存回放数据有 9 表
    _set_TABLE_TEMPLATE_ACU(JSON.stringify(globalEightObj));
    _set_currentJsonTableData_ACU(clone(initialNineData));

    h.nextAiResponseBuilder = (options) => buildInsertAllTablesResponse(options, 'r11_filled');

    // 3. 走真实自动填表入口
    await triggerAutomaticUpdateIfNeeded_ACU();

    // 4. 验证：无身份重绑定报错、AI 收到全部 9 张表、已持久化保存
    expect(h.toastErrors).toEqual([]);
    expect(h.aiCalls).toHaveLength(1);
    expect(h.aiCalls[0].targetSheetKeys).toHaveLength(9);
    expect(h.aiCalls[0].targetSheetKeys).toContain(BIG_SUMMARY_SHEET_KEY);
    expect(h.savedChatCopies.length).toBeGreaterThan(0);

    // 5. 对最后一次保存的聊天副本做冷回放（跳过快照缓存、只读不改运行态），确认 9 张表全部落盘且未混入种子行
    const savedCopy = h.savedChatCopies[h.savedChatCopies.length - 1];
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(savedCopy, '', {
      skipSnapshotCache: true,
      updateRuntimeState: false,
    });
    expect(replayed).toBeTruthy();
    expect(replayed!.data).toBeTruthy();

    for (const sheetKey of chatNineSheetKeys) {
      const sheet = replayed!.data![sheetKey];
      expect(sheet, `冷回放缺少表 ${sheetKey}`).toBeTruthy();
      expect(sheet.content.length, `表 ${sheetKey} 未写入新行`).toBe(2);
      const insertedRow = sheet.content[1];
      const expectedColIdx = insertedRow.length - 1;
      expect(insertedRow[expectedColIdx]).toBe(`r11_filled_${sheetKey}_c${expectedColIdx - 1}`);
      expect(JSON.stringify(sheet.content)).not.toContain(SEED_ROW_MARKER);
    }
  });

  it('反向用例 A：真正无法对应的表（无任何有效别名来源）仍必须报身份重绑定失败且不写入', async () => {
    const globalEightObj = normalizeAllSheetsForSingleGroup(buildDefaultTableTemplateObject_ACU(), { withSeedRows: false });
    const chatNineObj = buildNineTableChatTemplate(globalEightObj);
    const initialNineData = buildHeaderOnlyTableData(chatNineObj);

    h.chat = buildChatWithCheckpoint(initialNineData);
    _set_allChatMessages_ACU(h.chat);

    const guideData = buildChatSheetGuideDataFromTemplateObj_ACU(chatNineObj, { stripSeedRows: true });
    const scopeState = buildChatTemplateScopeStateFromCurrent_ACU({
      isolationKey: '',
      presetName: '经典9表',
      source: 'flight_mode',
      templateSource: chatNineObj,
      guideData,
    });
    setCurrentChatTemplateScopeState_ACU(scopeState!, { isolationKey: '', reason: 'r11_reverse_unresolved' });
    _set_TABLE_TEMPLATE_ACU(JSON.stringify(globalEightObj));
    _set_currentJsonTableData_ACU(clone(initialNineData));

    const result = await processGroupedRuntimeChunk_ACU(
      [{
        key: 'group_unresolved',
        groupId: 1,
        indices: [4],
        sheetKeys: ['sheet_truly_unmapped_ghost'],
        batchSize: 5,
      }],
      'auto_independent',
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('找不到表');
    expect(result.error).toContain('sheet_truly_unmapped_ghost');
    expect(h.aiCalls).toHaveLength(0);
    expect(h.savedChatCopies).toHaveLength(0);
  });

  it('反向用例 B：调度快照中某表的别名同时指向模板中两张不同表时，仍必须报身份重绑定失败且不写入', async () => {
    const globalEightObj = normalizeAllSheetsForSingleGroup(buildDefaultTableTemplateObject_ACU(), { withSeedRows: false });
    const chatNineObj = buildNineTableChatTemplate(globalEightObj);
    const initialNineData = buildHeaderOnlyTableData(chatNineObj);

    h.chat = buildChatWithCheckpoint(initialNineData);
    _set_allChatMessages_ACU(h.chat);

    const guideData = buildChatSheetGuideDataFromTemplateObj_ACU(chatNineObj, { stripSeedRows: true });
    const scopeState = buildChatTemplateScopeStateFromCurrent_ACU({
      isolationKey: '',
      presetName: '经典9表',
      source: 'flight_mode',
      templateSource: chatNineObj,
      guideData,
    });
    setCurrentChatTemplateScopeState_ACU(scopeState!, { isolationKey: '', reason: 'r11_reverse_conflict' });
    _set_TABLE_TEMPLATE_ACU(JSON.stringify(globalEightObj));

    // 构造真实多候选冲突：调度快照里的旧表键同时带有「纪要表」与「大总结」两张表的别名证据
    const conflictingSchedulingData = clone(initialNineData);
    conflictingSchedulingData.sheet_ambiguous_legacy = {
      uid: 'sheet_ambiguous_legacy',
      name: '歧义旧表',
      sourceData: {
        ddl: 'CREATE TABLE ambiguous_legacy (row_id INTEGER PRIMARY KEY, val TEXT);',
        tableAliases: ['纪要表', '大总结'],
      },
      content: [['row_id', '值']],
      updateConfig: { contextDepth: 10, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: 1 },
      exportConfig: {},
      orderNo: 9,
    };
    _set_currentJsonTableData_ACU(conflictingSchedulingData);

    const result = await processGroupedRuntimeChunk_ACU(
      [{
        key: 'group_conflict',
        groupId: 1,
        indices: [4],
        sheetKeys: ['sheet_ambiguous_legacy'],
        batchSize: 5,
      }],
      'auto_independent',
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('无法区分');
    expect(result.error).toContain('纪要表');
    expect(result.error).toContain('大总结');
    expect(result.error).toContain('歧义旧表');
    expect(h.aiCalls).toHaveLength(0);
    expect(h.savedChatCopies).toHaveLength(0);
  });

  it('无聊天级模板（inherit_global）时：沿用全局 8 表模板正常完成自动填表，行为与原实现一致', async () => {
    const globalEightObj = normalizeAllSheetsForSingleGroup(buildDefaultTableTemplateObject_ACU(), { withSeedRows: false });
    const globalEightKeys = Object.keys(globalEightObj).filter(k => k.startsWith('sheet_'));
    const initialEightData = buildHeaderOnlyTableData(globalEightObj);

    h.chat = buildChatWithCheckpoint(initialEightData);
    _set_allChatMessages_ACU(h.chat);
    // 不写任何 chat_override，仅用全局缓存 8 表
    _set_TABLE_TEMPLATE_ACU(JSON.stringify(globalEightObj));
    _set_currentJsonTableData_ACU(clone(initialEightData));

    h.nextAiResponseBuilder = (options) => buildInsertAllTablesResponse(options, 'global_filled');

    await triggerAutomaticUpdateIfNeeded_ACU();

    expect(h.toastErrors).toEqual([]);
    expect(h.aiCalls).toHaveLength(1);
    expect(h.aiCalls[0].targetSheetKeys).toHaveLength(8);
    expect(h.savedChatCopies.length).toBeGreaterThan(0);

    const savedCopy = h.savedChatCopies[h.savedChatCopies.length - 1];
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(savedCopy, '', {
      skipSnapshotCache: true,
      updateRuntimeState: false,
    });
    expect(replayed).toBeTruthy();
    expect(replayed!.data).toBeTruthy();
    for (const sheetKey of globalEightKeys) {
      const sheet = replayed!.data![sheetKey];
      expect(sheet?.content.length).toBe(2);
      const insertedRow = sheet!.content[1];
      const expectedColIdx = insertedRow.length - 1;
      expect(insertedRow[expectedColIdx]).toBe(`global_filled_${sheetKey}_c${expectedColIdx - 1}`);
    }
    expect(currentJsonTableData_ACU).toBeTruthy();
  });

  it('R12+R11 复核（SQLite 模式）：刷新并只读应用聊天 9 表模板后（全局仍 8 表），SQLite 自动填表完成全部 9 张表且冷回放一致', async () => {
    const globalEightObj = normalizeAllSheetsForSingleGroup(buildDefaultTableTemplateObject_ACU(), { withSeedRows: false });
    const chatNineObj = buildNineTableChatTemplate(globalEightObj);
    const chatNineSheetKeys = Object.keys(chatNineObj).filter(k => k.startsWith('sheet_'));
    const initialNineData = buildHeaderOnlyTableData(chatNineObj);

    // 全局配置存储为 8 表，聊天作用域为 9 表
    h.configStore[STORAGE_KEY_GLOBAL_META_ACU] = JSON.stringify({
      activeIsolationCode: '',
      isolationCodeList: [],
      migratedLegacySingleStore: true,
    });
    h.configStore[getProfileSettingsKey_ACU('')] = JSON.stringify({
      storageMode: 'sqlite',
      autoUpdateEnabled: true,
      tableTemplateDefaultsRefreshVersion: TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU,
    });
    h.configStore[getProfileTemplateKey_ACU('')] = JSON.stringify(globalEightObj);

    h.chat = buildChatWithCheckpoint(initialNineData);
    _set_allChatMessages_ACU(h.chat);
    const guideData = buildChatSheetGuideDataFromTemplateObj_ACU(chatNineObj, { stripSeedRows: true });
    const scopeState = buildChatTemplateScopeStateFromCurrent_ACU({
      isolationKey: '',
      presetName: '经典9表',
      source: 'flight_mode',
      templateSource: chatNineObj,
      guideData,
    });
    setCurrentChatTemplateScopeState_ACU(scopeState!, { isolationKey: '', reason: 'r12_sqlite_setup' });

    const chatBeforeReload = JSON.stringify(h.chat);
    const metaBeforeReload = JSON.stringify(h.chatMetadata);

    // 模拟设置重载把 TABLE_TEMPLATE_ACU 重置为 8 表后，再以只读方式恢复 9 表聊天模板
    loadSettings_ACU();
    applyTemplateScopeForCurrentChat_ACU({ isolationKey: '', readOnly: true });

    expect(JSON.stringify(h.chat)).toBe(chatBeforeReload);
    expect(JSON.stringify(h.chatMetadata)).toBe(metaBeforeReload);
    expect(Object.keys(JSON.parse(TABLE_TEMPLATE_ACU)).filter(k => k.startsWith('sheet_'))).toHaveLength(9);

    // 配置为 SQLite 自动填表并装载 SQLite provider
    setupNativeSettings();
    settings_ACU.storageMode = 'sqlite';
    _set_currentJsonTableData_ACU(clone(initialNineData));
    const reloadRes = await reloadStorageProvider();
    expect(reloadRes.ok).toBe(true);

    h.nextAiResponseBuilder = (options) => {
      const tableData = options?.tableData || {};
      const targetSheetKeys: string[] = options?.targetSheetKeys || [];
      const statements: string[] = [];
      for (const sheetKey of targetSheetKeys) {
        const sheet = tableData[sheetKey];
        const ddl = String(sheet?.sourceData?.ddl || '');
        const tableMatch = ddl.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*?)\)\s*;/i);
        if (!tableMatch) continue;
        const tableName = tableMatch[1];
        const colLines = tableMatch[2]
          .split('\n')
          .map(line => line.replace(/--.*$/, '').trim())
          .filter(line => line && !/^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)\b/i.test(line));
        const colDefs = colLines
          .map(line => {
            const cleaned = line.replace(/,\s*$/, '').trim();
            const m = cleaned.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z]+)/);
            return m ? { name: m[1], type: m[2].toUpperCase() } : null;
          })
          .filter((x): x is { name: string; type: string } => Boolean(x));
        const cols = colDefs.map(c => c.name);
        const vals = colDefs.map((c, idx) => {
          if (c.name === 'row_id') return '1';
          if (c.type.includes('INT') || c.type.includes('REAL') || c.type.includes('NUM')) return String(idx + 1);
          return `'r12_sql_${sheetKey}_c${idx}'`;
        });
        statements.push(`INSERT INTO ${tableName} (${cols.join(', ')}) VALUES (${vals.join(', ')});`);
      }
      return `<tableEdit>\n${statements.join('\n')}\n</tableEdit>`;
    };

    await triggerAutomaticUpdateIfNeeded_ACU();

    expect(h.toastErrors).toEqual([]);
    expect(h.aiCalls).toHaveLength(1);
    expect(h.aiCalls[0].targetSheetKeys).toHaveLength(9);
    expect(h.aiCalls[0].targetSheetKeys).toContain(BIG_SUMMARY_SHEET_KEY);
    expect(h.savedChatCopies.length).toBeGreaterThan(0);

    const savedCopy = h.savedChatCopies[h.savedChatCopies.length - 1];
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(savedCopy, '', {
      skipSnapshotCache: true,
      updateRuntimeState: false,
    });
    expect(replayed?.data).toBeTruthy();
    for (const sheetKey of chatNineSheetKeys) {
      const sheet = replayed!.data![sheetKey];
      expect(sheet, `SQLite 冷回放缺少表 ${sheetKey}`).toBeTruthy();
      expect(sheet.content.length, `SQLite 表 ${sheetKey} 未写入新行`).toBe(2);
      expect(JSON.stringify(sheet.content)).not.toContain(SEED_ROW_MARKER);
    }
  });
});
