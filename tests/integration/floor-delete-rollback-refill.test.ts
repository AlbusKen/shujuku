/**
 * tests/integration/floor-delete-rollback-refill.test.ts
 * 端到端回归：新建对话 → 生成一楼 → 填表（自动/手动）→ 删除该楼 → 验证工作台与世界书回滚 → 重生成该楼后再次触发填表
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _set_SillyTavern_API_ACU,
  _set_TavernHelper_API_ACU,
  SillyTavern_API_ACU,
  TavernHelper_API_ACU,
} from '../../src/shared/host-api';
import {
  _set_coreApisAreReady_ACU,
  _set_currentChatFileIdentifier_ACU,
  _set_currentJsonTableData_ACU,
  _set_independentTableStates_ACU,
  _set_settings_ACU,
  coreApisAreReady_ACU,
  currentChatFileIdentifier_ACU,
  currentJsonTableData_ACU,
  independentTableStates_ACU,
  settings_ACU,
} from '../../src/service/runtime/state-manager';
import {
  __resetCheckpointDeleteGuardForTests_ACU,
  __getCheckpointVaultForTests_ACU,
  captureCheckpointVaultForCurrentChat_ACU,
  recoverLostCheckpointsAfterMessageDeletion_ACU,
} from '../../src/service/chat/checkpoint-delete-guard';
import { refreshMergedDataAndNotify_ACU } from '../../src/service/worldbook/pipeline';
import { buildAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import {
  buildChatSheetGuideDataFromTemplateObj_ACU,
  setChatSheetGuideDataForIsolationKey_ACU,
} from '../../src/service/template/chat-scope';
import { TABLE_TEMPLATE_ACU, _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { persistTableMutationLogV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { runTableWriteTransaction_ACU } from '../../src/service/table/table-write-transaction';
import { readChatFromHostStrict_ACU } from '../../src/data/gateways/chat-gateway';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { getCurrentFlightModeState_ACU, setCurrentFlightModeState_ACU } from '../../src/service/flight-mode/flight-mode-state';
import {
  captureNativeSwipeTableIntent_ACU, readDeletedReplyRollback_ACU,
  registerNativeSwipeTableCandidate_ACU, refillNativeSwipeTableCandidate_ACU, restoreNativeSwipeTableCandidate_ACU,
  syncNativeSwipeTableAfterBodyEdit_ACU,
} from '../../src/service/table/native-swipe-table';
import { replaceChatMessage_ACU } from '../../src/service/chat/chat-service';

const original = {
  host: SillyTavern_API_ACU,
  helper: TavernHelper_API_ACU,
  ready: coreApisAreReady_ACU,
  chatId: currentChatFileIdentifier_ACU,
  tables: currentJsonTableData_ACU,
  independent: independentTableStates_ACU,
  settings: settings_ACU,
  template: TABLE_TEMPLATE_ACU,
};

function makeEmptyTemplateData() {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_items: {
      uid: 'sheet_items',
      name: '物品表',
      orderNo: 0,
      content: [['row_id', '物品名', '数量']],
      sourceData: {
        ddl: 'CREATE TABLE items (row_id INTEGER PRIMARY KEY, item_name TEXT, qty TEXT);',
      },
      updateConfig: {
        uiSentinel: -1,
        contextDepth: -1,
        updateFrequency: -1,
        batchSize: -1,
        skipFloors: -1,
        sendLatestRows: -1,
        groupId: -1,
      },
      exportConfig: { enabled: false },
    },
  };
}

function makeFilledData(itemName: string) {
  const data = makeEmptyTemplateData();
  data.sheet_items.content.push(['1', itemName, '1']);
  return data;
}

function createInMemoryWorldbookHost() {
  let nextUid = 100;
  const books = new Map<string, any[]>([['CharBook', []]]);
  const getEntries = (book: string) => books.get(book) || [];
  const helper = {
    getCharWorldbookNames: vi.fn(async () => ({ primary: 'CharBook', additional: [] })),
    getCharLorebooks: vi.fn(async () => ({ primary: 'CharBook', additional: [] })),
    getCurrentCharPrimaryLorebook: vi.fn(async () => 'CharBook'),
    getLorebooks: vi.fn(async () => ['CharBook']),
    getLorebookEntries: vi.fn(async (book: string) => structuredClone(getEntries(book))),
    createLorebookEntries: vi.fn(async (book: string, entries: any[]) => {
      const list = getEntries(book);
      const created = entries.map(entry => ({ ...structuredClone(entry), uid: nextUid++ }));
      list.push(...created);
      books.set(book, list);
      return created.map(entry => entry.uid);
    }),
    setLorebookEntries: vi.fn(async (book: string, updates: any[]) => {
      const list = getEntries(book);
      for (const patch of updates) {
        const target = list.find(item => item.uid === patch.uid);
        if (target) Object.assign(target, structuredClone(patch));
      }
    }),
    deleteLorebookEntries: vi.fn(async (book: string, uids: number[]) => {
      const uidSet = new Set(uids);
      books.set(book, getEntries(book).filter(entry => !uidSet.has(entry.uid)));
    }),
    getChatMessages: vi.fn(async () => []),
  };
  return {
    helper,
    getBookEntries: (book = 'CharBook') => structuredClone(getEntries(book)),
  };
}

describe('删楼回滚表格与世界书并在重生成时重新填表（端到端）', () => {
  let chat: any[];
  let saveChat: ReturnType<typeof vi.fn>;
  let wb: ReturnType<typeof createInMemoryWorldbookHost>;
  let persistedChat: any[];

  function setupHost(initialChat: any[], options: { frequency?: number; skipFloors?: number } = {}) {
    chat = initialChat;
    persistedChat = [];
    saveChat = vi.fn(async () => { persistedChat = JSON.parse(JSON.stringify(chat)); });
    wb = createInMemoryWorldbookHost();
    _set_SillyTavern_API_ACU({
      chat,
      chatId: 'chat-floor-delete-repro',
      characterId: 0,
      chatMetadata: {},
      characters: [{ name: '测试角色', avatar: 'test.png' }],
      saveChat,
      saveMetadata: vi.fn(async () => undefined),
    } as any);
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [{ chat_metadata: {} }, ...JSON.parse(JSON.stringify(persistedChat))],
    })));
    _set_TavernHelper_API_ACU(wb.helper as any);
    _set_coreApisAreReady_ACU(true);
    _set_currentChatFileIdentifier_ACU('chat-floor-delete-repro');
    _set_TABLE_TEMPLATE_ACU(JSON.stringify(makeEmptyTemplateData()));
    _set_settings_ACU({
      ...original.settings,
      dataIsolationEnabled: false,
      dataIsolationCode: '',
      autoUpdateEnabled: true,
      autoUpdateThreshold: 3,
      autoUpdateFrequency: options.frequency ?? 1,
      skipUpdateFloors: options.skipFloors ?? 0,
      updateBatchSize: 3,
      storageMode: 'native',
      worldbookConfig: {
        ...(original.settings as any)?.worldbookConfig,
        source: 'character',
        manualSelection: [],
        injectionTarget: 'character',
        enabledEntries: {},
      },
    } as any);
    _set_currentJsonTableData_ACU(null);
    _set_independentTableStates_ACU({});
    const guideData = buildChatSheetGuideDataFromTemplateObj_ACU(makeEmptyTemplateData(), { stripSeedRows: false });
    if (guideData) {
      setChatSheetGuideDataForIsolationKey_ACU('', guideData, {
        reason: 'test_setup',
        syncTemplateScope: true,
        templateSource: JSON.stringify(makeEmptyTemplateData()),
      });
    }
    __resetCheckpointDeleteGuardForTests_ACU();
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    __resetCheckpointDeleteGuardForTests_ACU();
    _set_SillyTavern_API_ACU(original.host);
    _set_TavernHelper_API_ACU(original.helper);
    _set_coreApisAreReady_ACU(original.ready);
    _set_currentChatFileIdentifier_ACU(original.chatId);
    _set_currentJsonTableData_ACU(original.tables);
    _set_independentTableStates_ACU(original.independent);
    _set_settings_ACU(original.settings);
    _set_TABLE_TEMPLATE_ACU(original.template);
  });

  it('真实 PR75 writer 的 v2 归档经宿主回读后可切换恢复并冷回放', async () => {
    // JSON 为 c464c57457bdd72d96f5d51cbd8f2844953374cd 原生 Swipe writer
    // 执行 refillNativeSwipeTableCandidate_ACU、真实 persist 和 strict save 后的宿主数据；
    // 历史模块只在生成时从 git 内存载入，不随测试或生产代码交付。
    const { readFileSync } = await import('node:fs');
    const fixture = JSON.parse(readFileSync('tests/integration/pr75-native-swipe-v2.json', 'utf8'));
    setupHost(fixture);
    await saveChat();
    chat = await readChatFromHostStrict_ACU();
    (SillyTavern_API_ACU as any).chat = chat;
    expect(chat[2].TavernDB_ACU_NativeSwipeState[''].version).toBe(2);
    chat[2].swipe_id = 0;
    chat[2].mes = 'A';
    expect(await restoreNativeSwipeTableCandidate_ACU({
      chatKey: currentChatFileIdentifier_ACU, isolationKey: '', isCurrent: () => true,
    }, 2)).toBe('updated');
    clearLiveReplayCache_ACU();
    const replay = await loadTableStateFromFramesV2Detailed_ACU(await readChatFromHostStrict_ACU(), '', {
      updateRuntimeState: false, compatibilityMode: 'disabled', backgroundFixation: 'skip',
    });
    expect(replay?.data?.sheet_items.content).toEqual([['row_id', '物品名', '数量'], ['1', 'PR75 A 的剑', '1']]);
  });

  it('登记后用真实 persist 完成前楼和候选批次，宿主回读冷重建后切换仍保留共享历史', async () => {
    setupHost([
      { is_user: false, mes: '开场白' }, { is_user: true, mes: '继续' },
      { is_user: false, mes: 'A', swipe_id: 0, swipes: ['A'] },
    ]);
    const scope = { chatKey: currentChatFileIdentifier_ACU, isolationKey: '', isCurrent: () => true };
    const persist = (index: number, data: any, chatView?: any, swipeBody?: string) => runTableWriteTransaction_ACU({
      source: 'group_fill', reason: 'swipe_persistence_regression', writeSet: [{ kind: 'all' }],
    }, tx => persistTableMutationLogV2_ACU({
      targetMessageIndex: index, source: 'group_fill', afterData: data,
      operations: data.sheet_items.content.slice(1).map((cells: string[]) => ({
        kind: 'row_upsert' as const, sheetKey: 'sheet_items', rowId: cells[0], cells,
      })),
      filledSheetKeys: ['sheet_items'], candidateChangedSheetKeys: ['sheet_items'],
      chatView, swipeBody, strictSave: true, transactionContext: tx,
    }));
    expect((await persist(0, makeEmptyTemplateData())).saved).toBe(true);
    const a = makeFilledData('A 的剑');
    a.sheet_items.content[1][0] = '2';
    expect((await persist(2, a, undefined, 'A')).saved).toBe(true);
    const reply = chat[2];
    reply.swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(chat, 2)!;
    reply.swipes.push('B');
    reply.mes = 'B';
    expect(await registerNativeSwipeTableCandidate_ACU(scope, intent)).toBe('updated');
    const beforeFill = JSON.stringify(persistedChat);
    expect(await refillNativeSwipeTableCandidate_ACU(scope, intent, async view => {
      expect((await persist(0, makeFilledData('前楼共享'), view)).saved).toBe(true);
      const b = makeFilledData('前楼共享');
      b.sheet_items.content.push(['2', 'B 的盾', '1']);
      expect((await persist(2, b, view)).saved).toBe(true);
      expect(JSON.stringify(persistedChat)).toBe(beforeFill);
      return true;
    })).toBe('updated');
    const coldReplay = async () => {
      chat = await readChatFromHostStrict_ACU();
      (SillyTavern_API_ACU as any).chat = chat;
      _set_currentJsonTableData_ACU(null);
      _set_independentTableStates_ACU({});
      clearLiveReplayCache_ACU();
      return loadTableStateFromFramesV2Detailed_ACU(chat, '', {
        updateRuntimeState: false, compatibilityMode: 'disabled', backgroundFixation: 'skip',
      });
    };
    expect((await coldReplay())?.data?.sheet_items.content).toEqual([
      ['row_id', '物品名', '数量'], ['1', '前楼共享', '1'], ['2', 'B 的盾', '1'],
    ]);
    chat[2].swipe_id = 0;
    chat[2].mes = 'A';
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect((await coldReplay())?.data?.sheet_items.content).toEqual([
      ['row_id', '物品名', '数量'], ['1', '前楼共享', '1'], ['2', 'A 的剑', '1'],
    ]);
  });

  it('经典飞行模式下未新增大总结行允许候选登记与切换，首次 Swipe 撞上大总结新增行则 fail-closed 拒绝', async () => {
    // 场景 1：未新增大总结行的普通楼层允许登记候选并写入 baseHiddenRowIds
    setupHost([{ is_user: false, mes: 'A', swipe_id: 0, swipes: ['A'] }]);
    setCurrentFlightModeState_ACU({ enabled: true, enabledAt: 1, hiddenRowIds: ['1'], bigSummarySheetKey: 'sheet_big_summary' });
    expect(getCurrentFlightModeState_ACU().enabled).toBe(true);
    chat[0].swipe_id = 1;
    const okIntent = captureNativeSwipeTableIntent_ACU(chat, 0)!;
    chat[0].swipes.push('B');
    chat[0].mes = 'B';
    const scope = { chatKey: currentChatFileIdentifier_ACU, isolationKey: '', isCurrent: () => true };
    expect(await registerNativeSwipeTableCandidate_ACU(scope, okIntent)).toBe('registered');
    expect(persistedChat[0].TavernDB_ACU_NativeSwipeState[''].baseHiddenRowIds).toEqual(['1']);

    // 场景 2：旧候选在本楼刚新增了大总结行（无先前归档）时 fail-closed 拒绝候选登记，不保存也不填表
    setupHost([
      { is_user: false, mes: '开场白' },
      { is_user: true, mes: '继续' },
      { is_user: false, mes: 'A', swipe_id: 0, swipes: ['A'] },
    ]);
    const baseData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_big_summary: { uid: 'sheet_big_summary', name: '大总结', content: [['row_id', '总结']] },
    };
    const afterBigSummary = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_big_summary: { uid: 'sheet_big_summary', name: '大总结', content: [['row_id', '总结'], ['1', '本楼刚总结']] },
    };
    expect((await runTableWriteTransaction_ACU({ source: 'auto_fill', writeSet: [{ kind: 'all' }] }, tx => persistTableMutationLogV2_ACU({
      targetMessageIndex: 0, source: 'auto_fill', afterData: baseData,
      filledSheetKeys: [], candidateChangedSheetKeys: [], strictSave: true, transactionContext: tx,
    }))).saved).toBe(true);
    expect((await runTableWriteTransaction_ACU({ source: 'group_fill', writeSet: [{ kind: 'all' }] }, tx => persistTableMutationLogV2_ACU({
      targetMessageIndex: 2, source: 'group_fill', afterData: afterBigSummary,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_big_summary', rowId: '1', cells: ['1', '本楼刚总结'] }],
      filledSheetKeys: ['sheet_big_summary'], candidateChangedSheetKeys: ['sheet_big_summary'],
      swipeBody: 'A', strictSave: true, transactionContext: tx,
    }))).saved).toBe(true);
    setCurrentFlightModeState_ACU({ enabled: true, enabledAt: 1, hiddenRowIds: ['c1'], bigSummarySheetKey: 'sheet_big_summary' });
    saveChat.mockClear();

    chat[2].swipe_id = 1;
    const blockedIntent = captureNativeSwipeTableIntent_ACU(chat, 2)!;
    chat[2].swipes.push('B');
    chat[2].mes = 'B';
    expect(await registerNativeSwipeTableCandidate_ACU(scope, blockedIntent)).toBe('unsupported_flight_base');
    const fill = vi.fn();
    expect(await refillNativeSwipeTableCandidate_ACU(scope, blockedIntent, fill)).toBe('unsupported_candidate_not_registered');
    expect(fill).not.toHaveBeenCalled();
    expect(saveChat).not.toHaveBeenCalled();
  });

  it('原生末楼删楼仅丢弃回复自身条目时，同步保管库且不保存或嫁接', async () => {
    setupHost([
      { is_user: false, mes: '开场白' },
      { is_user: true, mes: '继续' },
      { is_user: false, mes: 'A', swipe_id: 0, swipes: ['A'] },
    ]);
    const saved = await runTableWriteTransaction_ACU({
      source: 'group_fill', writeSet: [{ kind: 'all' }],
    }, tx => persistTableMutationLogV2_ACU({
      targetMessageIndex: 2, source: 'group_fill', afterData: makeFilledData('A 的剑'),
      filledSheetKeys: ['sheet_items'], candidateChangedSheetKeys: ['sheet_items'],
      swipeBody: 'A', strictSave: true, transactionContext: tx,
    }));
    expect(saved.saved).toBe(true);
    expect(persistedChat[2].TavernDB_ACU_NativeSwipeState[''].version).toBe(2);
    captureCheckpointVaultForCurrentChat_ACU();
    expect(__getCheckpointVaultForTests_ACU()?.entryCounts['']).toBe(1);
    const deleted = chat.pop();
    // 使用真实读回逻辑，不 mock replyRollback；首填回复没有需要保留的 tail anchor。
    expect(readDeletedReplyRollback_ACU(chat, deleted, currentChatFileIdentifier_ACU, '')?.tailTag).toBeNull();
    saveChat.mockClear();
    expect(await recoverLostCheckpointsAfterMessageDeletion_ACU()).toEqual({ recovered: false, graftedCount: 0 });
    expect(saveChat).not.toHaveBeenCalled();
    expect(chat[0].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(__getCheckpointVaultForTests_ACU()?.isolationKeys).toEqual([]);
  });

  it('场景 A：未预种 0 层时首次自动填表写入新楼 init full，删该楼后工作台和世界书全部回滚，重生成再次触发填表', async () => {
    const filled = makeFilledData('一楼长剑');
    setupHost([
      { is_user: false, mes: '开场白' },
      { is_user: true, mes: '玩家第一轮行动' },
      {
        is_user: false,
        mes: 'AI 第一楼正文',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'cp-init-1',
              checkpoint: {
                kind: 'full',
                createdAt: 1000,
                reason: 'init',
                data: filled,
                event: {
                  filledSheetKeys: ['sheet_items'],
                  changedSheetKeys: ['sheet_items'],
                  groupKeys: ['sheet_items'],
                },
              },
              logEntries: [],
            },
          },
        },
      },
    ], { frequency: 2, skipFloors: 0 });

    // 填表后同步保管库与世界书
    captureCheckpointVaultForCurrentChat_ACU(chat);
    await refreshMergedDataAndNotify_ACU();
    expect(currentJsonTableData_ACU?.sheet_items?.content).toHaveLength(2);
    expect(wb.getBookEntries().some(entry => entry.comment === 'TavernDB-ACU-ReadableDataTable' && entry.content.includes('一楼长剑'))).toBe(true);

    // 删除一楼 AI 回复
    chat.splice(2, 1);
    const guardResult = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(guardResult).toEqual({ recovered: false, graftedCount: 0 });
    expect(chat[0].TavernDB_ACU_IsolatedData).toBeUndefined();

    // 删楼后重放并刷新世界书
    await refreshMergedDataAndNotify_ACU();
    expect(currentJsonTableData_ACU?.sheet_items?.content).toEqual([['row_id', '物品名', '数量']]);
    expect(wb.getBookEntries().filter(entry => String(entry.comment || '').startsWith('TavernDB-ACU-'))).toEqual([]);

    // 重生成该楼后，调度必须再次安排填表（即使 frequency=2，因为上次更新楼层已回退为 0）
    chat.push({ is_user: false, mes: '重新生成的 AI 第一楼正文' });
    const plan = buildAutoUpdatePlan_ACU(chat, currentJsonTableData_ACU as any, settings_ACU, '');
    expect(plan.tablesToUpdate.map(item => item.sheetKey)).toEqual(['sheet_items']);
    expect(plan.tablesToUpdate[0].indices).toEqual([0, 2]);
  });

  it('场景 B：0 层已写入干净模板基线、一楼写入增量日志，删一楼后回滚到空基线且重生成再次填表', async () => {
    const emptyBase = makeEmptyTemplateData();
    const filled = makeFilledData('增量长剑');
    setupHost([
      {
        is_user: false,
        mes: '开场白',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'cp-seed-0',
              checkpoint: {
                kind: 'full',
                createdAt: 1000,
                reason: 'init',
                data: emptyBase,
                event: { filledSheetKeys: [], changedSheetKeys: [], groupKeys: [] },
              },
              logEntries: [],
            },
          },
        },
      },
      { is_user: true, mes: '玩家第一轮行动' },
      {
        is_user: false,
        mes: 'AI 第一楼正文',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: '1:fill-2',
              logEntries: [{
                seq: 1,
                entryId: 'fill-2',
                createdAt: 2000,
                source: 'group_fill',
                targetMessageIndex: 2,
                aiFloor: 2,
                filledSheetKeys: ['sheet_items'],
                changedSheetKeys: ['sheet_items'],
                groupKeys: ['sheet_items'],
                operations: [{
                  kind: 'sheet_replace',
                  sheetKey: 'sheet_items',
                  sheet: filled.sheet_items,
                  reason: 'system',
                }],
              }],
            },
          },
        },
      },
    ], { frequency: 1, skipFloors: 0 });

    captureCheckpointVaultForCurrentChat_ACU(chat);
    await refreshMergedDataAndNotify_ACU();
    expect(currentJsonTableData_ACU?.sheet_items?.content).toHaveLength(2);
    expect(wb.getBookEntries().some(entry => entry.comment === 'TavernDB-ACU-ReadableDataTable' && entry.content.includes('增量长剑'))).toBe(true);

    // 删除一楼 AI 回复
    chat.splice(2, 1);
    const guardResult = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(guardResult).toEqual({ recovered: false, graftedCount: 0 });

    await refreshMergedDataAndNotify_ACU();
    expect(currentJsonTableData_ACU?.sheet_items?.content).toEqual([['row_id', '物品名', '数量']]);
    expect(wb.getBookEntries().filter(entry => String(entry.comment || '').startsWith('TavernDB-ACU-'))).toEqual([]);

    chat.push({ is_user: false, mes: '重新生成的 AI 第一楼正文' });
    const plan = buildAutoUpdatePlan_ACU(chat, currentJsonTableData_ACU as any, settings_ACU, '');
    expect(plan.tablesToUpdate.map(item => item.sheetKey)).toEqual(['sheet_items']);
  });

  it('场景 C：手动填表在最新 AI 楼写入 sheet_rebase（含 lastFilledAiFloor=2），删楼后彻底回滚且 frequency=1 重生成仍触发填表', async () => {
    const emptyBase = makeEmptyTemplateData();
    const filled = makeFilledData('手填秘剑');
    setupHost([
      {
        is_user: false,
        mes: '开场白',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'cp-seed-0',
              checkpoint: {
                kind: 'full',
                createdAt: 1000,
                reason: 'init',
                data: emptyBase,
                event: { filledSheetKeys: [], changedSheetKeys: [], groupKeys: [] },
              },
              logEntries: [],
            },
          },
        },
      },
      { is_user: true, mes: '玩家第一轮行动' },
      {
        is_user: false,
        mes: 'AI 第一楼正文',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: '1:manual-2',
              logEntries: [],
              sheetTimelineEvents: [{
                ordinal: 0,
                checkpoint: {
                  kind: 'sheet_full',
                  createdAt: 2000,
                  reason: 'manual',
                  sheetKey: 'sheet_items',
                  data: filled.sheet_items,
                  scheduleSummary: { lastFilledAiFloor: 2 },
                  timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 2, afterSeq: 0 },
                },
              }],
            },
          },
        },
      },
    ], { frequency: 1, skipFloors: 0 });

    captureCheckpointVaultForCurrentChat_ACU(chat);
    await refreshMergedDataAndNotify_ACU();
    expect(currentJsonTableData_ACU?.sheet_items?.content).toHaveLength(2);
    expect(wb.getBookEntries().some(entry => entry.comment === 'TavernDB-ACU-ReadableDataTable' && entry.content.includes('手填秘剑'))).toBe(true);

    // 删除手动填表的一楼 AI 回复
    chat.splice(2, 1);
    const guardResult = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(guardResult).toEqual({ recovered: false, graftedCount: 0 });
    expect(chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.sheetTimelineEvents).toBeUndefined();

    await refreshMergedDataAndNotify_ACU();
    expect(currentJsonTableData_ACU?.sheet_items?.content).toEqual([['row_id', '物品名', '数量']]);
    expect(wb.getBookEntries().filter(entry => String(entry.comment || '').startsWith('TavernDB-ACU-'))).toEqual([]);

    // 重生成该楼后，即使是 frequency=1、skipFloors=0 也必须再次触发填表（不再被旧 lastFilledAiFloor=2 卡死）
    chat.push({ is_user: false, mes: '重新生成的 AI 第一楼正文' });
    const plan = buildAutoUpdatePlan_ACU(chat, currentJsonTableData_ACU as any, settings_ACU, '');
    expect(plan.tablesToUpdate.map(item => item.sheetKey)).toEqual(['sheet_items']);
    expect(plan.tablesToUpdate[0].indices).toEqual([0, 2]);
  });

  it('#90 第二批端到端：非 Swipe 末楼手动编辑自动同步归档，前楼写入与模板覆盖自动作废归档', async () => {
    setupHost([
      { is_user: false, mes: '开场白' },
      { is_user: true, mes: '继续' },
      { is_user: false, mes: 'A', swipe_id: 0, swipes: ['A'] },
    ]);
    const scope = { chatKey: currentChatFileIdentifier_ACU, isolationKey: '', isCurrent: () => true };
    const persist = (
      index: number,
      data: any,
      options: { chatView?: any; swipeBody?: string; source?: any } = {},
    ) => runTableWriteTransaction_ACU({
      source: options.source ?? 'group_fill', reason: 'swipe_heal_e2e', writeSet: [{ kind: 'all' }],
    }, tx => persistTableMutationLogV2_ACU({
      targetMessageIndex: index,
      source: options.source ?? 'group_fill',
      afterData: data,
      operations: data.sheet_items.content.slice(1).map((cells: string[]) => ({
        kind: 'row_upsert' as const, sheetKey: 'sheet_items', rowId: cells[0], cells,
      })),
      filledSheetKeys: ['sheet_items'],
      candidateChangedSheetKeys: ['sheet_items'],
      chatView: options.chatView,
      swipeBody: options.swipeBody,
      strictSave: true,
      transactionContext: tx,
    }));

    expect((await persist(0, makeEmptyTemplateData())).saved).toBe(true);
    expect((await persist(2, makeFilledData('A 的剑'), { swipeBody: 'A' })).saved).toBe(true);

    // 右滑生成并填充 B
    const reply = chat[2];
    reply.swipe_id = 1;
    const intentB = captureNativeSwipeTableIntent_ACU(chat, 2)!;
    reply.swipes.push('B');
    reply.mes = 'B';
    expect(await registerNativeSwipeTableCandidate_ACU(scope, intentB)).toBe('updated');
    expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async view => {
      expect((await persist(2, makeFilledData('B 的盾'), { chatView: view })).saved).toBe(true);
      return true;
    })).toBe('updated');

    // 1) 非 Swipe 手动编辑末楼（manual_crud）→ 自动同步归档，不再报 unsupported_archive_stale
    const editedB = makeFilledData('B 的盾');
    editedB.sheet_items.content.push(['2', '手动补的药水', '3']);
    expect((await persist(2, editedB, { source: 'manual_crud' })).saved).toBe(true);

    const coldReplay = async () => {
      chat = await readChatFromHostStrict_ACU();
      (SillyTavern_API_ACU as any).chat = chat;
      clearLiveReplayCache_ACU();
      return loadTableStateFromFramesV2Detailed_ACU(chat, '', {
        updateRuntimeState: false, compatibilityMode: 'disabled', backgroundFixation: 'skip',
      });
    };
    // 切回 A 与再切回 B 均成功，且 B 保留手动编辑数据
    chat[2].swipe_id = 0;
    chat[2].mes = 'A';
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect((await coldReplay())?.data?.sheet_items.content).toEqual([['row_id', '物品名', '数量'], ['1', 'A 的剑', '1']]);

    chat[2].swipe_id = 1;
    chat[2].mes = 'B';
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect((await coldReplay())?.data?.sheet_items.content).toEqual([
      ['row_id', '物品名', '数量'], ['1', 'B 的盾', '1'], ['2', '手动补的药水', '3'],
    ]);

    // 2) 非 Swipe 正文改写（如正文优化或用户编辑）自动同步归档
    chat[2].swipes[1] = 'B 改写后';
    chat[2].mes = 'B 改写后';
    expect(await syncNativeSwipeTableAfterBodyEdit_ACU(scope, 2, { trigger: 'explicit_edit' })).toBe('synced');
    chat[2].swipe_id = 0;
    chat[2].mes = 'A';
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    chat[2].swipe_id = 1;
    chat[2].mes = 'B 改写后';
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect((await coldReplay())?.data?.sheet_items.content).toEqual([
      ['row_id', '物品名', '数量'], ['1', 'B 的盾', '1'], ['2', '手动补的药水', '3'],
    ]);

    // 3) 非 Swipe system 写入（模拟模板覆盖最新层）→ 自动作废归档，不残留过期归档
    expect((await persist(2, makeEmptyTemplateData(), { source: 'system' })).saved).toBe(true);
    expect(chat[2].TavernDB_ACU_NativeSwipeState).toBeUndefined();
    expect(persistedChat[2].TavernDB_ACU_NativeSwipeState).toBeUndefined();

    // 4) 正文优化降级替换（同步更新 mes 与当前 swipes 槽位）→ 同步更新归档指纹，保留原生 Swipe 归档
    chat[2].swipes = ['A'];
    chat[2].swipe_id = 0;
    chat[2].mes = 'A';
    expect((await persist(2, makeFilledData('A2'), { swipeBody: 'A' })).saved).toBe(true);
    const oldFingerprint = chat[2].TavernDB_ACU_NativeSwipeState?.['']?.bodyFingerprint;
    expect(oldFingerprint).toBeDefined();
    expect(await replaceChatMessage_ACU(2, '优化后的 A2')).toBe(true);
    expect(chat[2].swipes[0]).toBe('优化后的 A2');
    expect(chat[2].TavernDB_ACU_NativeSwipeState?.['']?.bodyFingerprint).toBeDefined();
    expect(chat[2].TavernDB_ACU_NativeSwipeState?.['']?.bodyFingerprint).not.toBe(oldFingerprint);

    // 5) 外部异常改动导致 mes 与 swipes[0] 不一致（body_mismatch）→ 自动作废归档
    chat[2].mes = '外部手改未同步 swipes';
    expect(await syncNativeSwipeTableAfterBodyEdit_ACU(scope, 2, { trigger: 'explicit_edit' })).toBe('invalidated');
    expect(chat[2].TavernDB_ACU_NativeSwipeState).toBeUndefined();
  });

  it('#90 第二批端到端：删末楼时按条件回滚更早楼层（匹配则回滚、已改写则保留并提示）', async () => {
    const setupCandidateBWritingFloor0 = async () => {
      setupHost([
        { is_user: false, mes: '开场白' },
        { is_user: true, mes: '继续' },
        { is_user: false, mes: 'A', swipe_id: 0, swipes: ['A'] },
      ]);
      const scope = { chatKey: currentChatFileIdentifier_ACU, isolationKey: '', isCurrent: () => true };
      const persist = (index: number, data: any, chatView?: any, swipeBody?: string) => runTableWriteTransaction_ACU({
        source: 'group_fill', reason: 'swipe_rollback_e2e', writeSet: [{ kind: 'all' }],
      }, tx => persistTableMutationLogV2_ACU({
        targetMessageIndex: index,
        source: 'group_fill',
        afterData: data,
        operations: data.sheet_items.content.slice(1).map((cells: string[]) => ({
          kind: 'row_upsert' as const, sheetKey: 'sheet_items', rowId: cells[0], cells,
        })),
        filledSheetKeys: ['sheet_items'],
        candidateChangedSheetKeys: ['sheet_items'],
        chatView,
        swipeBody,
        strictSave: true,
        transactionContext: tx,
      }));
      expect((await persist(0, makeEmptyTemplateData())).saved).toBe(true);
      expect((await persist(2, makeFilledData('A 的剑'), undefined, 'A')).saved).toBe(true);

      const reply = chat[2];
      reply.swipe_id = 1;
      const intentB = captureNativeSwipeTableIntent_ACU(chat, 2)!;
      reply.swipes.push('B');
      reply.mes = 'B';
      expect(await registerNativeSwipeTableCandidate_ACU(scope, intentB)).toBe('updated');
      // 候选 B 的批次同时改写第 0 楼和第 2 楼（batchEndIndex=2 → 非共享历史，记入 archive.base[0] 与 entryB.frames[0]）
      expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async view => {
        const candidateScopedView = {
          ...view,
          onFramesPersisted: (_batchEndIndex: number | undefined, indices: number[]) => view.onFramesPersisted?.(2, indices),
        };
        const floor0ByB = makeFilledData('B 写入前楼的护符');
        expect((await persist(0, floor0ByB, candidateScopedView)).saved).toBe(true);
        const tailByB = makeFilledData('B 写入前楼的护符');
        tailByB.sheet_items.content.push(['2', 'B 的盾', '1']);
        expect((await persist(2, tailByB, candidateScopedView)).saved).toBe(true);
        return true;
      })).toBe('updated');
      captureCheckpointVaultForCurrentChat_ACU(chat);
    };

    // 场景 1：第 0 楼当前帧仍是被删候选 B 写入的那一帧 → 删除末楼后第 0 楼回滚至空基底
    await setupCandidateBWritingFloor0();
    await refreshMergedDataAndNotify_ACU();
    expect(currentJsonTableData_ACU?.sheet_items?.content).toHaveLength(3);

    chat.pop();
    const rolled = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(rolled).toEqual({ recovered: true, graftedCount: 0, rolledBackEarlierFloorIndices: [0] });
    clearLiveReplayCache_ACU();
    const afterRollbackReplay = await loadTableStateFromFramesV2Detailed_ACU(await readChatFromHostStrict_ACU(), '', {
      updateRuntimeState: false, compatibilityMode: 'disabled', backgroundFixation: 'skip',
    });
    expect(afterRollbackReplay?.data?.sheet_items.content).toEqual([['row_id', '物品名', '数量']]);

    // 场景 2：第 0 楼当前帧已被其他路径改写（不再是 B 写入的那一帧）→ 删除末楼时保留当前帧并给出可操作提示
    await setupCandidateBWritingFloor0();
    const externalFloor0Data = makeFilledData('用户手动保留的珍宝');
    const floor0Tag = structuredClone(chat[0].TavernDB_ACU_IsolatedData['']);
    floor0Tag.storageFrame.logEntries.push({
      seq: 99,
      entryId: 'manual-floor0',
      createdAt: 9999,
      source: 'manual_crud',
      targetMessageIndex: 0,
      aiFloor: 1,
      filledSheetKeys: [],
      changedSheetKeys: ['sheet_items'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_items', rowId: '1', cells: ['1', '用户手动保留的珍宝', '1'] }],
      parentRevision: floor0Tag.storageFrame.headRevision,
      commitRevision: '99:manual-floor0',
    });
    floor0Tag.storageFrame.headRevision = '99:manual-floor0';
    chat[0].TavernDB_ACU_IsolatedData = { '': floor0Tag };
    await saveChat();
    captureCheckpointVaultForCurrentChat_ACU(chat);
    saveChat.mockClear();

    chat.pop();
    const kept = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(kept.recovered).toBe(false);
    expect(kept.graftedCount).toBe(0);
    expect(kept.skippedEarlierFloorRollbacks).toEqual([{ messageIndex: 0, reason: 'frame_changed' }]);
    expect(kept.notice).toContain('第 0 楼');
    expect(kept.notice).toContain('已保留当前表格未自动回滚');
    expect(saveChat).not.toHaveBeenCalled();

    clearLiveReplayCache_ACU();
    const preservedReplay = await loadTableStateFromFramesV2Detailed_ACU(chat, '', {
      updateRuntimeState: false, compatibilityMode: 'disabled', backgroundFixation: 'skip',
    });
    expect(preservedReplay?.data?.sheet_items.content).toEqual(externalFloor0Data.sheet_items.content);
  });
});
