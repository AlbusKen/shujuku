/**
 * tests/integration/load-and-refresh-chat-switch-race.test.ts
 *
 * 复现 B3 第二轮复核阻断：
 * 旧格式聊天 A 迁移保存较慢，期间切换到已有 V2 表格数据的聊天 B，且 A 晚于 B 完成时：
 * - loadOrCreateJsonTableFromChatHistory_ACU 不得把“已切换聊天”混同为“没有表格”，
 *   不得用空模板覆盖 B 的运行时、不得给 B 写指导表并保存、不得删掉 B 的自动生成世界书条目；
 * - refreshMergedDataAndNotify_ACU 不得用空结构覆盖 B 的运行时、不得改写 B 的世界书、不得发更新通知；
 * - 正常空聊天与仍在原聊天时，初始化、加载与刷新行为保持不变。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _set_SillyTavern_API_ACU } from '../../src/shared/host-api';
import { subscribeTableDataUpdated_ACU } from '../../src/shared/table-data-update-signal';

interface MockLorebookEntry {
  uid: number;
  comment: string;
  content: string;
  enabled: boolean;
  keys?: string[];
  key?: string[];
}

const state = vi.hoisted(() => ({
  sharedChat: [] as any[],
  hostChatId: 'chat-A',
  chatKey: 'shared-chat-key',
  isolationKey: '',
  currentJsonTableData: null as any,
  allChatMessages: [] as any[],
  saveCount: 0,
  saveStrictHook: null as null | (() => Promise<void>),
  saveLooseHook: null as null | (() => Promise<void>),
  lorebookEntriesByBook: {} as Record<string, MockLorebookEntry[]>,
  targetBookByChatId: {
    'chat-A': 'book-A',
    'chat-B': 'book-B',
  } as Record<string, string>,
  templateJson: JSON.stringify({
    mate: { type: 'chatSheets', version: 1 },
    sheet_b: {
      uid: 'sheet_b',
      name: 'B聊天背包',
      content: [['row_id', '物品名']],
      sourceData: {},
      updateConfig: {},
      exportConfig: {},
      orderNo: 0,
    },
  }),
  settings: {
    dataIsolationEnabled: false,
    dataIsolationCode: '',
    storageMode: 'native',
    skipUpdateFloors: 0,
    knownCustomEntryNames: [] as string[],
    tableOrder: [] as string[],
  } as any,
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: vi.fn(() => state.sharedChat),
  getChatLength_ACU: vi.fn(() => state.sharedChat.length),
  saveChatToHost_ACU: vi.fn(async () => {
    state.saveCount += 1;
    if (state.saveLooseHook) await state.saveLooseHook();
  }),
  saveChatToHostStrict_ACU: vi.fn(async () => {
    state.saveCount += 1;
    if (state.saveStrictHook) await state.saveStrictHook();
  }),
}));

vi.mock('../../src/data/gateways/character-gateway', () => ({
  getCharLorebooks_ACU: vi.fn(async () => ({
    primary: state.targetBookByChatId[state.hostChatId] ?? 'book-B',
    additional: [],
  })),
  getChatMessages_ACU: vi.fn(async () => state.sharedChat),
}));

vi.mock('../../src/data/gateways/host-state-gateway', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/data/gateways/host-state-gateway')>();
  return {
    ...actual,
    getCurrentCharacterId_ACU: vi.fn(() => state.hostChatId),
    getCurrentCharacterCardKey_ACU: vi.fn(() => state.hostChatId),
  };
});

vi.mock('../../src/data/gateways/worldbook-gateway', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/data/gateways/worldbook-gateway')>();
  return {
    ...actual,
    createLorebookReadGuard_ACU: vi.fn(async () => async () => {}),
    isWorldbookApiAvailable_ACU: vi.fn(() => true),
    getCurrentCharacterWorldbookBinding_ACU: vi.fn(async () => ({
      primary: state.targetBookByChatId[state.hostChatId] ?? 'book-B',
      additional: [],
    })),
    getLorebookEntries_ACU: vi.fn(async (book: string) => structuredClone(state.lorebookEntriesByBook[book] ?? [])),
    getLorebookEntriesRequired_ACU: vi.fn(async (book: string) => structuredClone(state.lorebookEntriesByBook[book] ?? [])),
    setLorebookEntries_ACU: vi.fn(async (book: string, updates: MockLorebookEntry[]) => {
      const list = state.lorebookEntriesByBook[book] ?? (state.lorebookEntriesByBook[book] = []);
      for (const upd of updates) {
        const idx = list.findIndex(item => item.uid === upd.uid);
        if (idx >= 0) list[idx] = { ...list[idx], ...structuredClone(upd) };
        else list.push(structuredClone(upd));
      }
    }),
    createLorebookEntries_ACU: vi.fn(async (book: string, entries: Omit<MockLorebookEntry, 'uid'>[]) => {
      const list = state.lorebookEntriesByBook[book] ?? (state.lorebookEntriesByBook[book] = []);
      let nextUid = list.reduce((max, item) => Math.max(max, item.uid), 0) + 1;
      for (const entry of entries) {
        list.push({ ...structuredClone(entry), uid: nextUid++ });
      }
    }),
    deleteLorebookEntries_ACU: vi.fn(async (book: string, uids: number[]) => {
      const list = state.lorebookEntriesByBook[book] ?? [];
      state.lorebookEntriesByBook[book] = list.filter(item => !uids.includes(item.uid));
    }),
    listLorebooks_ACU: vi.fn(async () => Object.keys(state.lorebookEntriesByBook)),
    getWorldBooks_ACU: vi.fn(async () => Object.keys(state.lorebookEntriesByBook)),
    normalizeLorebookEntriesForRead_ACU: vi.fn((entries: unknown) => (Array.isArray(entries) ? entries : [])),
    resolveLorebookNameFromList_ACU: vi.fn((name: unknown) => String(name ?? '') || null),
  };
});

vi.mock('../../src/service/runtime/state-manager', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    settings_ACU: state.settings,
    get currentJsonTableData_ACU() { return state.currentJsonTableData; },
    _set_currentJsonTableData_ACU: vi.fn((value: any) => { state.currentJsonTableData = value; }),
    get allChatMessages_ACU() { return state.allChatMessages; },
    _set_allChatMessages_ACU: vi.fn((value: any) => { state.allChatMessages = value; }),
    get currentChatFileIdentifier_ACU() { return state.chatKey; },
    getCurrentIsolationKey_ACU: vi.fn(() => state.isolationKey),
    get coreApisAreReady_ACU() { return true; },
    getCurrentWorldbookConfig_ACU: vi.fn(() => ({
      source: 'character',
      injectionTarget: 'character',
      manualSelection: [],
      enabledEntries: {},
      zeroTkOccupyMode: false,
    })),
  };
});

vi.mock('../../src/service/settings/settings-service', () => ({
  applyTemplateScopeForCurrentChat_ACU: vi.fn(),
  saveSettings_ACU: vi.fn(),
}));

vi.mock('../../src/shared/utils', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/shared/utils')>();
  return {
    ...actual,
    logDebug_ACU: vi.fn(),
    logWarn_ACU: vi.fn(),
    logError_ACU: vi.fn(),
    parseTableTemplateJson_ACU: vi.fn(() => JSON.parse(state.templateJson)),
  };
});

import { loadOrCreateJsonTableFromChatHistory_ACU } from '../../src/service/table/table-service';
import { refreshMergedDataAndNotify_ACU, updateReadableLorebookEntry_ACU } from '../../src/service/worldbook/pipeline';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';

function makeSheet(uid: string, name: string, rows: string[][]) {
  return {
    uid,
    name,
    content: [['row_id', '物品名'], ...rows],
    sourceData: {},
    updateConfig: {},
    exportConfig: {},
    orderNo: 0,
  };
}

function buildLegacyChatA() {
  const sheetA = makeSheet('sheet_a', 'A聊天旧表', [['1', '旧聊天铁剑']]);
  return [
    {
      is_user: false,
      name: '艾莉丝',
      send_date: '2026-12-25 10:00',
      mes: '聊天 A 首楼',
      TavernDB_ACU_IndependentData: { sheet_a: sheetA },
      TavernDB_ACU_ModifiedKeys: ['sheet_a'],
    },
  ];
}

function buildV2ChatB() {
  const sheetB = makeSheet('sheet_b', 'B聊天背包', [['1', 'B聊天圣剑']]);
  const dataB = { mate: { type: 'chatSheets', version: 1 }, sheet_b: sheetB } as any;
  const cpResult = buildCanonicalFullCheckpoint_ACU({
    createdAt: 100,
    reason: 'init',
    data: structuredClone(dataB),
    context: { messageIndex: 2, aiFloor: 2, isolationKey: '' },
  });
  if (!cpResult.checkpoint) throw new Error(cpResult.error);
  return {
    dataB,
    chat: [
      { is_user: false, name: '鲍勃', send_date: '2026-12-25 11:00', mes: '聊天 B 首楼' },
      { is_user: true, name: '玩家', send_date: '2026-12-25 11:01', mes: '打开背包' },
      {
        is_user: false,
        name: '鲍勃',
        send_date: '2026-12-25 11:02',
        mes: '聊天 B 回复',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'checkpoint:chat-b',
              checkpoint: cpResult.checkpoint,
              logEntries: [],
            },
          },
        },
      },
    ],
  };
}

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(res => { resolve = res; });
  return { promise, resolve };
}

describe('B3 第二轮复核：聊天 A 晚于聊天 B 加载/刷新完成时不得污染 B', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.sharedChat.length = 0;
    state.hostChatId = 'chat-A';
    state.chatKey = 'shared-chat-key';
    state.isolationKey = '';
    state.currentJsonTableData = null;
    state.allChatMessages = [];
    state.saveCount = 0;
    state.saveStrictHook = null;
    state.saveLooseHook = null;
    state.lorebookEntriesByBook = {
      'book-A': [{ uid: 1, comment: 'TavernDB-ACU-WrapperStart', content: 'A世界书', enabled: true }],
      'book-B': [{ uid: 10, comment: 'TavernDB-ACU-WrapperStart', content: 'B原有世界书内容', enabled: true }],
    };
    _set_SillyTavern_API_ACU({ getCurrentChatId: () => state.hostChatId } as any);
  });

  afterEach(() => {
    _set_SillyTavern_API_ACU(undefined);
  });

  it('loadOrCreateJsonTableFromChatHistory_ACU：旧格式 A 迁移晚于 B 加载结束时，B 的运行时、聊天内容、保存次数和世界书条目均不变', async () => {
    state.sharedChat.push(...buildLegacyChatA());
    const migrationGate = createDeferred();
    const migrationEntered = createDeferred();
    state.saveStrictHook = async () => {
      migrationEntered.resolve();
      await migrationGate.promise;
    };

    // 1. 聊天 A 开始加载并在旧格式迁移保存上挂起
    const loadAPromise = loadOrCreateJsonTableFromChatHistory_ACU();
    await migrationEntered.promise;

    // 2. 期间原地复用数组切到已有 V2 表格、缺指导表的聊天 B（chatId 已变而 chatKey 未变），且 B 完成加载
    const { dataB, chat: chatB } = buildV2ChatB();
    state.hostChatId = 'chat-B';
    state.sharedChat.splice(0, state.sharedChat.length, ...structuredClone(chatB));
    const loadBResult = await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(loadBResult.loaded).toBe(true);
    expect(loadBResult.source).toBe('merged');
    expect(state.currentJsonTableData).toMatchObject({ sheet_b: { content: dataB.sheet_b.content } });

    const bChatBeforeAResumes = structuredClone(state.sharedChat);
    const bRuntimeBeforeAResumes = structuredClone(state.currentJsonTableData);
    const bLorebookBeforeAResumes = structuredClone(state.lorebookEntriesByBook['book-B']);
    const saveCountBeforeAResumes = state.saveCount;

    // 3. 放行聊天 A 的慢迁移保存完成
    migrationGate.resolve();
    const loadAResult = await loadAPromise;

    // 断言：A 识别到已切换并提前停止，B 的所有真实状态完全不变
    expect(loadAResult.loaded).toBe(false);
    expect(loadAResult.scopeChanged).toBe(true);
    expect(loadAResult.error).toBeUndefined();
    expect(state.currentJsonTableData).toEqual(bRuntimeBeforeAResumes);
    expect(state.sharedChat).toEqual(bChatBeforeAResumes);
    expect(state.saveCount).toBe(saveCountBeforeAResumes);
    expect(state.lorebookEntriesByBook['book-B']).toEqual(bLorebookBeforeAResumes);
  });

  it('refreshMergedDataAndNotify_ACU：旧格式 A 迁移晚于 B 刷新结束时，B 的运行时、世界书条目不变，且不发 A 的数据更新通知', async () => {
    state.sharedChat.push(...buildLegacyChatA());
    const migrationGate = createDeferred();
    const migrationEntered = createDeferred();
    state.saveStrictHook = async () => {
      migrationEntered.resolve();
      await migrationGate.promise;
    };

    // 1. 聊天 A 开始刷新并在旧格式迁移保存上挂起
    const refreshAPromise = refreshMergedDataAndNotify_ACU();
    await migrationEntered.promise;

    // 2. 切到聊天 B 并完成 B 的刷新
    const { dataB, chat: chatB } = buildV2ChatB();
    state.hostChatId = 'chat-B';
    state.sharedChat.splice(0, state.sharedChat.length, ...structuredClone(chatB));
    const refreshBResult = await refreshMergedDataAndNotify_ACU();
    expect(refreshBResult.fromTemplateFallback).toBe(false);
    expect(state.currentJsonTableData.sheet_b.content).toEqual(dataB.sheet_b.content);

    const bRuntimeBeforeAResumes = structuredClone(state.currentJsonTableData);
    const bChatBeforeAResumes = structuredClone(state.sharedChat);
    const bLorebookBeforeAResumes = structuredClone(state.lorebookEntriesByBook['book-B']);
    const saveCountBeforeAResumes = state.saveCount;

    // 仅记录 A 恢复后是否发出了错误通知
    const notificationsAfterB: any[] = [];
    const unsubscribe = subscribeTableDataUpdated_ACU(payload => {
      notificationsAfterB.push(payload);
    });
    try {
      migrationGate.resolve();
      const refreshAResult = await refreshAPromise;

      expect((refreshAResult as any).scopeChanged).toBe(true);
      expect(refreshAResult.degraded).toBe(false);
      expect(state.currentJsonTableData).toEqual(bRuntimeBeforeAResumes);
      expect(state.sharedChat).toEqual(bChatBeforeAResumes);
      expect(state.saveCount).toBe(saveCountBeforeAResumes);
      expect(state.lorebookEntriesByBook['book-B']).toEqual(bLorebookBeforeAResumes);
      expect(notificationsAfterB).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it('正常空聊天仍能初始化，仍在原聊天时加载与刷新行为保持不变', async () => {
    // 1. 正常空聊天（无任何消息/表数据）仍走初始化
    state.hostChatId = 'chat-empty';
    const emptyLoad = await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(emptyLoad.loaded).toBe(true);
    expect(emptyLoad.source).toBe('initialized');
    expect(emptyLoad.scopeChanged).toBeUndefined();
    expect(state.currentJsonTableData.sheet_b.name).toBe('B聊天背包');
    expect(state.currentJsonTableData.sheet_b.content).toEqual([['row_id', '物品名']]);

    // 2. 仍在原聊天时加载与刷新照常同步运行时、世界书并发出通知
    const { dataB, chat: chatB } = buildV2ChatB();
    state.hostChatId = 'chat-B';
    state.sharedChat.splice(0, state.sharedChat.length, ...structuredClone(chatB));
    const notifications: any[] = [];
    const unsubscribe = subscribeTableDataUpdated_ACU(payload => {
      notifications.push(payload);
    });
    try {
      const normalRefresh = await refreshMergedDataAndNotify_ACU();
      expect((normalRefresh as any).scopeChanged).toBeUndefined();
      expect(normalRefresh.fromTemplateFallback).toBe(false);
      expect(state.currentJsonTableData.sheet_b.content).toEqual(dataB.sheet_b.content);
      expect(notifications.length).toBeGreaterThanOrEqual(1);
    } finally {
      unsubscribe();
    }
  });

  it('updateReadableLorebookEntry_ACU：合并等待期间切到聊天 B 时，不覆盖 B 运行时也不改写 B 的世界书条目', async () => {
    state.sharedChat.push(...buildLegacyChatA());
    const migrationGate = createDeferred();
    const migrationEntered = createDeferred();
    state.saveStrictHook = async () => {
      migrationEntered.resolve();
      await migrationGate.promise;
    };

    const syncAPromise = updateReadableLorebookEntry_ACU(true, false, null, null);
    await migrationEntered.promise;

    const { dataB, chat: chatB } = buildV2ChatB();
    state.hostChatId = 'chat-B';
    state.sharedChat.splice(0, state.sharedChat.length, ...structuredClone(chatB));
    state.currentJsonTableData = structuredClone(dataB);
    const bRuntimeBefore = structuredClone(state.currentJsonTableData);
    const bLorebookBefore = structuredClone(state.lorebookEntriesByBook['book-B']);

    migrationGate.resolve();
    await syncAPromise;

    expect(state.currentJsonTableData).toEqual(bRuntimeBefore);
    expect(state.lorebookEntriesByBook['book-B']).toEqual(bLorebookBefore);
  });
});
