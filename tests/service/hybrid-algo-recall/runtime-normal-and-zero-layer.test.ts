// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TableDataObject_ACU } from '../../../src/shared/models/table-data';
import type { HybridAlgoRecallPlan_ACU } from '../../../src/service/fill-mode/fill-mode-resolver';

const mocks = vi.hoisted(() => ({
  fillMode: 'hybrid_algo' as 'classic' | 'vector' | 'llm' | 'crossfire' | 'hybrid_algo',
  hybridPlan: {
    resultCount: 3,
    recentFixedCount: 1,
    minRelevance: 0.12,
    mmrPenalty: 0.78,
    recencyHalfLifeRows: 25,
  } as HybridAlgoRecallPlan_ACU,
  worldbookEntries: [] as Array<Record<string, any>>,
  getLorebookEntries: vi.fn(),
  setLorebookEntries: vi.fn(),
  targetLorebook: 'test-chronicle-book',
  isolationPrefix: '',
  summaryTableForBlueLight: null as any,
  chat: [] as Record<string, any>[],
  chatId: 'chat-hybrid-runtime-1',
  characterKey: 'char-hybrid-runtime-1',
  zeroLayerTableData: null as TableDataObject_ACU | null,
  currentJsonTableData: null as TableDataObject_ACU | null,
  takeoverEnabled: true,
  isZeroLayerOwned: false,
  textareaInput: '',
  processSummaryVectorBeforeGen: vi.fn(async () => ({ success: true, skipped: false })),
  orchestrateStrategy1: vi.fn(async () => ({ action: 'passthrough' })),
  orchestrateStrategy2: vi.fn(async () => ({ action: 'passthrough' })),
  listeners: new Map<string, Array<(...args: any[]) => unknown>>(),
  eventSource: null as any,
}));

mocks.eventSource = {
  on: vi.fn((event: string, cb: (...args: any[]) => unknown) => {
    mocks.listeners.set(event, [...(mocks.listeners.get(event) ?? []), cb]);
  }),
  makeFirst: vi.fn((event: string, cb: (...args: any[]) => unknown) => {
    mocks.listeners.set(event, [cb, ...(mocks.listeners.get(event) ?? [])]);
  }),
  makeLast: vi.fn((event: string, cb: (...args: any[]) => unknown) => {
    mocks.listeners.set(event, [...(mocks.listeners.get(event) ?? []), cb]);
  }),
  emit: vi.fn(async (event: string, ...args: any[]) => {
    for (const cb of [...(mocks.listeners.get(event) ?? [])]) {
      await cb(...args);
    }
  }),
};

vi.mock('../../../src/shared/takeover-control', () => ({
  isTakeoverEnabled_ACU: () => mocks.takeoverEnabled,
  captureTakeoverLease_ACU: () => ({ assertActive: () => undefined }),
  subscribeTakeoverControl_ACU: () => () => undefined,
}));

vi.mock('../../../src/shared/host-api', () => ({
  SillyTavern_API_ACU: {
    get chat() {
      return mocks.chat;
    },
    get chatId() {
      return mocks.chatId;
    },
    eventTypes: {
      CHAT_CHANGED: 'chat_changed',
      GENERATION_STARTED: 'generation_started',
      GENERATION_STOPPED: 'generation_stopped',
      GENERATION_ENDED: 'generation_ended',
      GENERATION_AFTER_COMMANDS: 'generation_after_commands',
      USER_MESSAGE_RENDERED: 'user_message_rendered',
      WORLDINFO_ENTRIES_LOADED: 'worldinfo_entries_loaded',
      GENERATE_AFTER_DATA: 'generate_after_data',
      MESSAGE_SENT: 'message_sent',
      MESSAGE_RECEIVED: 'message_received',
      MESSAGE_DELETED: 'message_deleted',
      MESSAGE_SWIPED: 'message_swiped',
    },
    get eventSource() {
      return mocks.eventSource;
    },
  },
}));

vi.mock('../../../src/presentation/theme/toast', () => ({
  showToastr_ACU: vi.fn(),
}));

vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-connect', () => ({
  attemptToLoadCoreApis_ACU: () => true,
  handleContentOptimizationEvent_ACU: vi.fn(),
  cancelPendingContentOptimizationEvent_ACU: vi.fn(),
  captureContentOptimizationEventScope_ACU: () => () => true,
}));

vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger', () => ({
  triggerAutomaticUpdateIfNeeded_ACU: vi.fn(),
  cancelPendingAutoFillEvent_ACU: vi.fn(),
  captureAutoFillEventScope_ACU: () => () => true,
}));

vi.mock('../../../src/presentation/bootstrap/zero-layer-bootstrap', () => ({
  installZeroLayerBootstrap_ACU: vi.fn(),
}));

vi.mock('../../../src/service/zero-layer/ordinary-state', () => ({
  readOrdinaryZeroLayerState_ACU: () => {
    if (mocks.isZeroLayerOwned) throw new Error('zero_layer_owned');
    return {};
  },
}));

vi.mock('../../../src/service/settings/settings-service', () => ({
  applyTemplateScopeForCurrentChat_ACU: vi.fn(),
  loadSettings_ACU: vi.fn(),
}));

vi.mock('../../../src/service/chat/checkpoint-delete-guard', () => ({
  captureCheckpointVaultForCurrentChat_ACU: vi.fn(),
  installCheckpointDeleteGuard_ACU: vi.fn(),
}));

vi.mock('../../../src/service/continuation/agent/agent-checkpoint-scheduler', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/continuation/agent/agent-checkpoint-scheduler')>();
  return {
    ...actual,
    installMaterialCheckpointScheduler_ACU: vi.fn(),
  };
});

vi.mock('../../../src/service/continuation/continuation-runtime', () => ({
  getContinuationRuntime_ACU: vi.fn(),
}));

vi.mock('../../../src/service/continuation/host-generation-bridge-registry', () => ({
  getContinuationHostGenerationBridge_ACU: () => null,
}));

vi.mock('../../../src/shared/host-input', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/host-input')>();
  return {
    ...actual,
    getSendTextareaValue_ACU: () => mocks.textareaInput,
    beginHostGenerationUi_ACU: () => () => undefined,
    releaseHostSendLock_ACU: vi.fn(),
  };
});

vi.mock('../../../src/presentation/components/summary-vector-index-ui', () => ({
  processSummaryVectorIndexBeforeGenerationWithUI_ACU: (...args: any[]) =>
    mocks.processSummaryVectorBeforeGen(...args),
  shouldRebuildSummaryVectorIndexWithUI_ACU: () => false,
  rebuildCurrentSummaryVectorIndexWithUI_ACU: vi.fn(),
  rebuildOutdatedSummaryVectorIndexInBackground_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../../src/service/plot/plot-orchestrator', () => ({
  orchestrateTavernHelperHook_ACU: vi.fn(async () => ({ action: 'passthrough' })),
  orchestrateAfterCommandsStrategy1_ACU: (...args: any[]) => mocks.orchestrateStrategy1(...args),
  orchestrateAfterCommandsStrategy2_ACU: (...args: any[]) => mocks.orchestrateStrategy2(...args),
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => mocks.chat,
  readChatFromHostStrict_ACU: async () => structuredClone(mocks.chat),
  saveChatToHostStrict_ACU: async () => undefined,
  HostChatSaveNotStartedError_ACU: class extends Error {},
}));

vi.mock('../../../src/data/gateways/host-state-gateway', () => ({
  getCurrentCharacterCardKey_ACU: () => mocks.characterKey,
}));

vi.mock('../../../src/data/storage/chat-history', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/storage/chat-history')>();
  return {
    ...actual,
    getActiveChatStorageIdentity_ACU: () => mocks.chatId,
    peekChatScopedConfigField_ACU: () => ({
      '': { mode: mocks.fillMode, recordedAt: 1700000000000 },
    }),
  };
});

vi.mock('../../../src/service/runtime/state-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    get currentJsonTableData_ACU() {
      return mocks.currentJsonTableData;
    },
    getCurrentIsolationKey_ACU: () => '',
  };
});

vi.mock('../../../src/service/fill-mode/fill-mode-chat-record', () => ({
  resolveCurrentChatFillMode_ACU: () => ({
    mode: mocks.fillMode,
    source: 'chat',
    recordStatus: 'recorded',
    preferences: {
      preferences: {
        selectedMode: mocks.fillMode,
        vector: { resultCount: 10, minScore: 0.35, candidateLimit: 30 },
        hybridAlgo: { ...mocks.hybridPlan },
      },
      diagnostics: [],
    },
  }),
}));

vi.mock('../../../src/service/fill-mode/fill-mode-gate', () => ({
  isHybridAlgoRecallEnabledForCurrentChat_ACU: () => mocks.fillMode === 'hybrid_algo',
  getHybridAlgoRecallPlanForCurrentChat_ACU: () =>
    mocks.fillMode === 'hybrid_algo' ? { ...mocks.hybridPlan } : null,
  isVectorPipelineEnabledForCurrentChat_ACU: () =>
    mocks.fillMode === 'vector' || mocks.fillMode === 'crossfire',
  getVectorPipelinePlanForCurrentChat_ACU: () => null,
  evaluatePlotPermissionForCurrentChat_ACU: () => ({
    allowed: false,
    reason: 'plot_disabled' as const,
    behavior: {
      mode: mocks.fillMode,
      source: 'chat' as const,
      recordStatus: 'recorded' as const,
      plotAllowed: true,
      plotDefaultEnabled: mocks.fillMode === 'llm' || mocks.fillMode === 'crossfire',
      vectorPipeline: mocks.fillMode === 'vector' || mocks.fillMode === 'crossfire' ? mocks.fillMode : null,
      localAlgoRecall: mocks.fillMode === 'hybrid_algo',
    },
  }),
}));

vi.mock('../../../src/service/worldbook/worldbook-service', () => ({
  isWorldbookApiAvailable_ACU: () => true,
  getLorebookEntries_ACU: (...args: any[]) => mocks.getLorebookEntries(...args),
  setLorebookEntries_ACU: (...args: any[]) => mocks.setLorebookEntries(...args),
}));

vi.mock('../../../src/service/worldbook/injection-engine', () => ({
  getInjectionTargetLorebook_ACU: async () => mocks.targetLorebook,
  getIsolationPrefix_ACU: () => mocks.isolationPrefix,
}));

vi.mock('../../../src/service/vector/summary-vector-index-archive-service', () => ({
  findSummaryTable_ACU: () => mocks.summaryTableForBlueLight,
}));

vi.mock('../../../src/service/table/table-write-transaction', () => ({
  runChatWriteExclusiveWithTableWrites_ACU: async <T>(work: () => Promise<T>) => work(),
}));

vi.mock('../../../src/service/zero-layer/table-state', () => ({
  captureZeroLayerTableInput_ACU: () => ({
    chatKey: mocks.chatId,
    isolationKey: '',
    storageMode: 'native' as const,
    tableData: structuredClone(mocks.zeroLayerTableData!),
    templateData: structuredClone(mocks.zeroLayerTableData!),
    completedAiFloorBySheetKey: {},
    autoUpdateEnabled: true,
  }),
}));

vi.mock('../../../src/service/zero-layer/plot-preparation', () => ({
  prepareZeroLayerPlot_ACU: async (turn: any) => ({
    floorId: turn.userFloor.floorId,
    presetName: '',
    outcome: 'disabled' as const,
    finalMessage: null,
    content: '',
    taskContents: {},
    finalPrompts: [],
    filterEntries: [],
    agentActive: false,
  }),
}));

import {
  buildZeroLayerHybridAlgoRecallInjection_ACU,
  clearLastHybridAlgoRecallDiagnostic_ACU,
  extractRecentTurnsForHybridAlgoRecall_ACU,
  getLastHybridAlgoRecallDiagnostic_ACU,
  runHybridAlgoNormalModeRecall_ACU,
} from '../../../src/service/hybrid-algo-recall/runtime';
import { settings_ACU } from '../../../src/service/runtime/state-manager';
import { clearConfidencePoolCache_ACU, clearScorerCorpusCache_ACU } from '../../../src/service/hybrid-algo-recall';
import {
  ZERO_LAYER_CARRIER_FIELD_ACU,
  ZERO_LAYER_SCHEMA_VERSION_ACU,
  type ZeroLayerEnvelope_ACU,
} from '../../../src/service/zero-layer/model';
import {
  physicalHistoryFingerprint_ACU,
  physicalHistorySnapshot_ACU,
} from '../../../src/service/zero-layer/carrier-context';
import { ZeroLayerSession_ACU } from '../../../src/service/zero-layer/session';
import { ZeroLayerStore_ACU } from '../../../src/service/zero-layer/store';
import { emptyZeroLayerContinuation_ACU } from '../../../src/service/zero-layer/continuation-store';
import { emptyZeroLayerSimulation_ACU } from '../../../src/service/zero-layer/simulation-store';
import { getZeroLayerPromptContext_ACU } from '../../../src/service/zero-layer/request-context';
import { handleChatCompletionReady_ACU } from '../../../src/service/runtime/helpers-remaining';
import { mainInitialize_ACU } from '../../../src/presentation/bootstrap/init';

function buildChronicleTableData(options?: {
  rowCount?: number;
  injectionTemplate?: string;
  entryPlacement?: { position: string; depth: number; order: number };
  extraIndexEnabled?: boolean;
  extraIndexColumns?: string[];
  extraIndexColumnModes?: Record<string, string>;
}): TableDataObject_ACU {
  const allRows: (string | null)[][] = [
    [
      'row_1',
      'AM0001',
      '第1天',
      '旧诊所',
      '林建国救治重伤队员',
      '老林在旧诊所连夜缝合伤员并清点抗生素药箱，发现青霉素所剩无几。',
      '实体:林建国(老林),旧诊所 | 概念:伤病救治,资源补给 | 重要度:high | 伏笔:药箱下落',
    ],
    [
      'row_2',
      'AM0002',
      '第2天',
      '北侧哨塔',
      '哨塔巡逻队发现异动',
      '沈清河带队巡逻北侧围墙，记录下荒野拾荒者车队的车辙印。',
      '实体:沈清河,北侧哨塔 | 概念:探索线索 | 重要度:normal | 伏笔:无',
    ],
    [
      'row_3',
      'AM0003',
      '第3天',
      '集市广场',
      '黑市商人交易净水滤芯',
      '周明用三罐罐头向商队换取了两套净水滤芯和手摇电台电池。',
      '实体:周明,集市广场 | 概念:交易承诺,资源补给 | 重要度:normal | 伏笔:无',
    ],
    [
      'row_4',
      'AM0004',
      '第4天',
      '旧诊所',
      '老林追查失窃止痛药',
      '林建国发现旧诊所地窖里的一盒吗啡不翼而飞，怀疑有人夜间潜入。',
      '实体:林建国(老林),旧诊所 | 概念:秘密真相,伤病救治 | 重要度:high | 伏笔:失窃吗啡',
    ],
    [
      'row_5',
      'AM0005',
      '第5天',
      '铁匠铺',
      '修理营地大门铰链',
      '工匠们加固了南门铁栓并重新涂抹防锈油。',
      '实体:铁匠铺 | 概念:资源补给 | 重要度:low | 伏笔:无',
    ],
    [
      'row_6',
      'AM0006',
      '第6天',
      '议事厅',
      '营地晚间例会分配口粮',
      '众人核对了本周口粮消耗，决定明日派侦察组前往东区仓库。',
      '实体:议事厅 | 概念:组织势力 | 重要度:normal | 伏笔:东区仓库',
    ],
  ];

  const rows = allRows.slice(0, options?.rowCount ?? allRows.length);

  return {
    mate: {
      type: 'chatSheets',
      version: 1,
      updateConfigUiSentinel: 0,
      globalInjectionConfig: {
        readableEntryPlacement: { position: 'before_character_definition', depth: 2, order: 99981 },
        wrapperPlacement: { position: 'before_character_definition', depth: 2, order: 99980 },
      },
    },
    sheet_characters: {
      uid: 'sheet_characters',
      name: '重要人物表',
      orderNo: 0,
      sourceData: {
        note: '',
        initNode: '',
        deleteNode: '',
        updateNode: '',
        insertNode: '',
      },
      updateConfig: {
        uiSentinel: 0,
        contextDepth: 3,
        updateFrequency: 1,
        batchSize: 3,
        skipFloors: 0,
      },
      exportConfig: {
        enabled: true,
        splitByRow: false,
        entryName: '重要人物表',
        entryType: 'constant',
        keywords: '',
        preventRecursion: true,
        injectionTemplate: '',
        extraIndexEnabled: false,
        extraIndexEntryName: '重要人物表-索引',
        extraIndexColumns: [],
        extraIndexColumnModes: {},
        extraIndexInjectionTemplate: '',
        entryPlacement: { position: 'at_depth_as_system', depth: 2, order: 10000 },
        extraIndexPlacement: { position: 'at_depth_as_system', depth: 2, order: 10010 },
        fixedEntryPlacement: { position: 'at_depth_as_system', depth: 2, order: 99990 },
        fixedIndexPlacement: { position: 'at_depth_as_system', depth: 2, order: 99991 },
      },
      content: [
        ['row_id', '姓名', '别名', '身份'],
        ['c1', '林建国', '老林', '营地医生'],
        ['c2', '沈清河', '清河', '巡逻队长'],
        ['c3', '周明', '', '后勤员'],
      ],
    },
    sheet_chronicle: {
      uid: 'sheet_chronicle',
      name: '纪要表',
      orderNo: 1,
      sourceData: {
        note: '',
        initNode: '',
        deleteNode: '',
        updateNode: '',
        insertNode: '',
        ddl: 'CREATE TABLE chronicle (row_id TEXT, index_code TEXT, time_span TEXT, location TEXT, summary TEXT, chronicle_text TEXT, recall_tags TEXT)',
      },
      updateConfig: {
        uiSentinel: 0,
        contextDepth: 3,
        updateFrequency: 1,
        batchSize: 3,
        skipFloors: 0,
      },
      exportConfig: {
        enabled: true,
        splitByRow: true,
        entryName: '纪要表',
        entryType: 'keyword',
        keywords: '编码索引',
        preventRecursion: true,
        injectionTemplate: options?.injectionTemplate ?? '',
        extraIndexEnabled: options?.extraIndexEnabled ?? false,
        extraIndexEntryName: '纪要索引',
        extraIndexColumns: options?.extraIndexColumns ?? [],
        extraIndexColumnModes: options?.extraIndexColumnModes ?? {},
        extraIndexInjectionTemplate: '',
        entryPlacement: options?.entryPlacement ?? {
          position: 'at_depth_as_system',
          depth: 2,
          order: 10000,
        },
        extraIndexPlacement: { position: 'at_depth_as_system', depth: 2, order: 10010 },
        fixedEntryPlacement: { position: 'at_depth_as_system', depth: 9999, order: 99987 },
        fixedIndexPlacement: { position: 'at_depth_as_system', depth: 9999, order: 99988 },
      },
      content: [
        ['row_id', '编码索引', '时间跨度', '地点', '概要', '纪要', '召回标签'],
        ...rows,
      ],
    },
  };
}

async function createZeroLayerEnvelope(chat: Record<string, any>[]): Promise<ZeroLayerEnvelope_ACU> {
  const fp = await physicalHistoryFingerprint_ACU(physicalHistorySnapshot_ACU(chat));
  return {
    schemaVersion: ZERO_LAYER_SCHEMA_VERSION_ACU,
    sessionId: 'sess-hybrid-zero-1',
    carrierId: 'car-hybrid-zero-1',
    scope: { chatId: mocks.chatId, characterKey: mocks.characterKey },
    carrierSwipeId: 0,
    seedBody: String(chat[0]?.mes || ''),
    activationFingerprint: fp,
    activationMessageCount: chat.length,
    enabled: true,
    apiPresetName: 'preset-main',
    revision: 1,
    activeBranchId: 'br-main',
    branches: [
      {
        branchId: 'br-main',
        headTurnId: null,
        continuation: emptyZeroLayerContinuation_ACU(),
        simulation: emptyZeroLayerSimulation_ACU(),
      },
    ],
    turns: [],
  };
}

describe('hybrid-algo-recall runtime (normal mode & zero-layer)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearConfidencePoolCache_ACU();
    clearScorerCorpusCache_ACU();
    clearLastHybridAlgoRecallDiagnostic_ACU();

    mocks.fillMode = 'hybrid_algo';
    mocks.hybridPlan = {
      resultCount: 3,
      recentFixedCount: 1,
      minRelevance: 0.12,
      mmrPenalty: 0.78,
      recencyHalfLifeRows: 25,
    };
    mocks.targetLorebook = 'test-chronicle-book';
    mocks.isolationPrefix = '';
    mocks.takeoverEnabled = true;
    mocks.isZeroLayerOwned = false;
    mocks.textareaInput = '';

    const defaultTable = buildChronicleTableData();
    mocks.currentJsonTableData = defaultTable;
    mocks.zeroLayerTableData = structuredClone(defaultTable);
    mocks.summaryTableForBlueLight = {
      tableKey: 'sheet_chronicle',
      table: defaultTable.sheet_chronicle,
    };

    mocks.worldbookEntries = [
      { uid: 101, comment: 'TavernDB-ACU-CustomExport-纪要表-1', keys: ['AM0001'], type: 'keyword' },
      { uid: 102, comment: 'TavernDB-ACU-CustomExport-纪要表-2', keys: ['AM0002'], type: 'constant' },
      { uid: 103, comment: 'TavernDB-ACU-CustomExport-纪要表-3', keys: ['AM0003'], type: 'keyword' },
      { uid: 104, comment: 'TavernDB-ACU-CustomExport-纪要表-4', keys: ['AM0004'], type: 'keyword' },
      { uid: 105, comment: 'TavernDB-ACU-CustomExport-纪要表-5', keys: ['AM0005'], type: 'keyword' },
      { uid: 106, comment: 'TavernDB-ACU-CustomExport-纪要表-6', keys: ['AM0006'], type: 'constant' },
      { uid: 199, comment: 'TavernDB-ACU-CustomExport-纪要索引', keys: [], type: 'constant' },
    ];
    mocks.getLorebookEntries.mockImplementation(async () => structuredClone(mocks.worldbookEntries));
    mocks.setLorebookEntries.mockImplementation(async (_book: string, updates: Array<{ uid: number; type: string }>) => {
      for (const patch of updates) {
        const entry = mocks.worldbookEntries.find((item) => item.uid === patch.uid);
        if (entry) entry.type = patch.type;
      }
    });
    mocks.chat = [
      { is_user: false, is_system: false, mes: '开场：风雪中的营地。', swipe_id: 0 },
    ];
  });

  describe('extractRecentTurnsForHybridAlgoRecall_ACU', () => {
    const history = [
      { mes: '超出范围' },
      { is_user: false, is_system: true, mes: '序言<story>较早的隐藏楼层</story>' },
      { is_user: true, mes: '上一轮问题' },
      { mes: '前言<story>中段<hide>旁注</hide></story>' },
      { role: 'user', content: '旧问题' },
      { role: 'assistant', content: '<story>早稿</story><story><b>尾声</b><br>甲&amp;乙</story>' },
      { role: 'system', content: '系统提示' },
      { mes: '规划', _qrf_from_planning: true },
      { is_user: true, mes: '当前问题' },
      { mes: '占位', _qrf_plot_pending_placeholder: true },
    ];

    it('按 $7 取三条 AI 历史，兼容隐藏楼层，应用提取标签、排除规则和 HTML 清理', () => {
      const original = settings_ACU.plotSettings;
      try {
        settings_ACU.plotSettings = {
          contextTurnCount: 3,
          contextExtractTags: 'story',
          contextExcludeRules: [{ start: '<hide>', end: '</hide>' }],
        };
        expect(extractRecentTurnsForHybridAlgoRecall_ACU(history)).toEqual([
          { role: 'assistant', text: '较早的隐藏楼层' },
          { role: 'assistant', text: '中段' },
          { role: 'assistant', text: '尾声\n甲&乙' },
        ]);
      } finally {
        settings_ACU.plotSettings = original;
      }
    });

    it('未指定条数回退一条，零条禁用，提取规则优先于旧标签', () => {
      const original = settings_ACU.plotSettings;
      try {
        settings_ACU.plotSettings = {
          contextExtractTags: 'b',
          contextExtractRules: [{ start: '<story>', end: '</story>' }],
          contextExcludeTags: 'b',
        };
        expect(extractRecentTurnsForHybridAlgoRecall_ACU(history)).toEqual([
          { role: 'assistant', text: '甲&乙' },
        ]);
        settings_ACU.plotSettings.contextTurnCount = 0;
        expect(extractRecentTurnsForHybridAlgoRecall_ACU(history)).toEqual([]);
      } finally {
        settings_ACU.plotSettings = original;
      }
    });
  });

  describe('runHybridAlgoNormalModeRecall_ACU (normal mode)', () => {
    it('switches selected Top-K + recent-fixed rows to blue light, restores unselected rows to green light, and syncs lores via onEntriesApplied', async () => {
      mocks.chat = [
        { is_user: false, is_system: false, mes: '营地恢复了片刻平静。' },
        { is_user: true, is_system: false, mes: '我准备去旧诊所看看伤员和药品。' },
      ];

      const lores = {
        globalLore: [
          { world: 'test-chronicle-book', uid: 101, constant: false },
          { world: 'test-chronicle-book', uid: 102, constant: true },
          { world: 'other-book', uid: 101, constant: false },
        ],
        characterLore: [
          { world: 'test-chronicle-book', uid: 104, constant: false },
          { world: 'test-chronicle-book', uid: 105, constant: false },
          { world: 'test-chronicle-book', uid: 106, constant: true },
        ],
      };

      const res = await runHybridAlgoNormalModeRecall_ACU({
        userInput: '老林在旧诊所查到的失窃吗啡和抗生素怎么样了？',
        chat: mocks.chat,
        onEntriesApplied: (book, entries) => {
          const typeByUid = new Map(entries.map((entry) => [String(entry.uid), entry.type]));
          for (const list of Object.values(lores)) {
            for (const entry of list) {
              if (entry.world !== book || !typeByUid.has(String(entry.uid))) continue;
              entry.constant = typeByUid.get(String(entry.uid)) === 'constant';
            }
          }
        },
      });

      expect(res.success).toBe(true);
      expect(res.belowThreshold).toBe(false);
      expect(res.totalRowCount).toBe(6);
      // 选中的应包含 AM0001 / AM0004（旧诊所+老林+药）以及近期保底 AM0005（默认跳过最新 1 条 AM0006）
      expect(res.selectedIndexCodes).toContain('AM0001');
      expect(res.selectedIndexCodes).toContain('AM0004');
      expect(res.selectedIndexCodes).toContain('AM0005');
      expect(res.blueLightCount).toBe(3);

      // 核对世界书条目已被精准切换，且纪要索引条目未被误改
      const byUid = new Map(mocks.worldbookEntries.map((e) => [e.uid, e.type]));
      expect(byUid.get(101)).toBe('constant'); // AM0001
      expect(byUid.get(104)).toBe('constant'); // AM0004
      expect(byUid.get(105)).toBe('constant'); // AM0005 (recent fixed, skip latest AM0006)
      expect(byUid.get(102)).toBe('keyword'); // 原先蓝灯应恢复绿灯
      expect(byUid.get(106)).toBe('keyword'); // 原先蓝灯应恢复绿灯
      expect(byUid.get(199)).toBe('constant'); // 纪要索引不受影响

      // 核对内存 lores 同步仅作用于目标世界书，不影响 other-book
      expect(lores.globalLore[0].constant).toBe(true); // uid 101 in test-chronicle-book
      expect(lores.globalLore[1].constant).toBe(false); // uid 102 restored
      expect(lores.globalLore[2].constant).toBe(false); // uid 101 in other-book untouched
      expect(lores.characterLore[0].constant).toBe(true); // uid 104
      expect(lores.characterLore[1].constant).toBe(true); // uid 105 (recent fixed)
      expect(lores.characterLore[2].constant).toBe(false); // uid 106 restored

      // 诊断快照已写入
      const diag = getLastHybridAlgoRecallDiagnostic_ACU();
      expect(diag).not.toBeNull();
      expect(diag?.mode).toBe('normal');
      expect(diag?.belowThreshold).toBe(false);
      expect(diag?.selectedCount).toBe(3);
      expect(diag?.blueLightCount).toBe(3);
      expect(diag?.topCandidates.length).toBeGreaterThan(0);
    });

    it('turns all chronicle entries to blue light when total rows <= resultCount (belowThreshold)', async () => {
      const smallTable = buildChronicleTableData({ rowCount: 3 });
      mocks.currentJsonTableData = smallTable;
      mocks.summaryTableForBlueLight = {
        tableKey: 'sheet_chronicle',
        table: smallTable.sheet_chronicle,
      };
      mocks.worldbookEntries = [
        { uid: 101, comment: 'TavernDB-ACU-CustomExport-纪要表-1', keys: ['AM0001'], type: 'keyword' },
        { uid: 102, comment: 'TavernDB-ACU-CustomExport-纪要表-2', keys: ['AM0002'], type: 'keyword' },
        { uid: 103, comment: 'TavernDB-ACU-CustomExport-纪要表-3', keys: ['AM0003'], type: 'keyword' },
      ];
      mocks.hybridPlan.resultCount = 5;

      const res = await runHybridAlgoNormalModeRecall_ACU({
        userInput: '随便聊聊天气',
        chat: mocks.chat,
      });

      expect(res.success).toBe(true);
      expect(res.belowThreshold).toBe(true);
      expect(res.blueLightCount).toBe(3);
      expect(mocks.worldbookEntries.every((e) => e.type === 'constant')).toBe(true);
      expect(getLastHybridAlgoRecallDiagnostic_ACU()?.belowThreshold).toBe(true);
    });

    it('is fail-safe on non-abort runtime errors and rethrows AbortError on cancelled sends', async () => {
      mocks.setLorebookEntries.mockRejectedValueOnce(new Error('worldbook_write_timeout'));
      const failSafeResult = await runHybridAlgoNormalModeRecall_ACU({
        userInput: '老林在旧诊所怎么样了？',
        chat: mocks.chat,
      });
      expect(failSafeResult.success).toBe(false);
      expect(failSafeResult.reason).toContain('worldbook_write_timeout');
      expect(getLastHybridAlgoRecallDiagnostic_ACU()?.error).toContain('worldbook_write_timeout');

      await expect(
        runHybridAlgoNormalModeRecall_ACU({
          userInput: '老林在旧诊所怎么样了？',
          chat: mocks.chat,
          assertActive: () => {
            throw new DOMException('cancelled', 'AbortError');
          },
        }),
      ).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('skips cleanly when hybrid_algo mode is disabled', async () => {
      mocks.fillMode = 'llm';
      const res = await runHybridAlgoNormalModeRecall_ACU({
        userInput: '测试输入',
        chat: mocks.chat,
      });
      expect(res).toEqual({ success: true, skipped: true, reason: 'hybrid_algo_disabled' });
      expect(mocks.getLorebookEntries).not.toHaveBeenCalled();
      expect(mocks.setLorebookEntries).not.toHaveBeenCalled();
    });
  });

  describe('buildZeroLayerHybridAlgoRecallInjection_ACU (zero-layer pure sync)', () => {
    it('applies secondary-only history depth and hard entities without leaking them through caches', () => {
      const input = { tableData: buildChronicleTableData({}), currentInput: '检查',
        history: ['开场', '守卫', '诊所'].map(mes => ({ mes, is_user: false })) };
      const before = buildZeroLayerHybridAlgoRecallInjection_ACU(input).recallResult;
      const secondary = buildZeroLayerHybridAlgoRecallInjection_ACU({ ...input,
        secondary: { contextTurnCount: 2, entities: ['落霞山脉', '落霞山脉', '白河商会'] } }).recallResult;
      expect(secondary.query.entityWeights.get('ent:落霞山脉')).toBe(1);
      expect(secondary.query.entityWeights.get('ent:白河商会')).toBe(1);
      expect(secondary.query.recentTurns.map(turn => turn.text)).toEqual(['守卫', '诊所']);
      const isolated = buildZeroLayerHybridAlgoRecallInjection_ACU({ ...input,
        secondary: { contextTurnCount: 0, entities: ['北门哨兵'] } }).recallResult;
      expect(isolated.query.recentTurns).toEqual([]);
      expect(isolated.query.entityWeights.has('ent:落霞山脉')).toBe(false);
      const after = buildZeroLayerHybridAlgoRecallInjection_ACU(input).recallResult;
      expect(after.query.entityWeights).toEqual(before.query.entityWeights);
      expect(after.selectedIndexCodes).toEqual(before.selectedIndexCodes);
      expect(after.query.recentTurns).toEqual(before.query.recentTurns);
    });

    it('hides recall_tags and row_id columns, applies default/custom template & placement, outputs filterTexts, and NEVER touches host worldbook API', () => {
      const tableData = buildChronicleTableData({
        entryPlacement: { position: 'before_character_definition', depth: 4, order: 10000 },
        extraIndexEnabled: true,
        extraIndexColumns: ['概要'],
        extraIndexColumnModes: { 概要: 'index_only' },
      });

      const injection = buildZeroLayerHybridAlgoRecallInjection_ACU({
        tableData,
        history: [
          { is_user: true, is_system: false, mes: '我想打听旧诊所的情况' },
          { is_user: false, is_system: false, mes: '老林刚从地窖上来。' },
        ],
        currentInput: '老林发现失窃的吗啡和药箱有线索吗？',
        plan: {
          resultCount: 3,
          recentFixedCount: 1,
          minRelevance: 0.12,
          mmrPenalty: 0.78,
          recencyHalfLifeRows: 25,
        },
      });

      // 零层不变式：绝不触碰任何宿主世界书 API
      expect(mocks.getLorebookEntries).not.toHaveBeenCalled();
      expect(mocks.setLorebookEntries).not.toHaveBeenCalled();

      expect(injection.belowThreshold).toBe(false);
      expect(injection.prompts).toHaveLength(1);
      const prompt = injection.prompts[0];
      expect(prompt.position).toBe('before_character_definition');
      expect(prompt.depth).toBe(0);
      expect(prompt.role).toBe('system');

      // 缺省模板回退 <记忆回溯>\n$1\n</记忆回溯>
      expect(prompt.content).toMatch(/^<记忆回溯>\n/);
      expect(prompt.content).toMatch(/\n<\/记忆回溯>$/);

      // 严格隐藏「召回标签」与 row_id 列
      expect(prompt.content).not.toContain('召回标签');
      expect(prompt.content).not.toContain('recall_tags');
      expect(prompt.content).not.toContain('重要度:high');
      expect(prompt.content).not.toContain('row_id');
      expect(prompt.content).not.toContain('row_1');

      // 包含选中的核心纪要并按原始时间序排列（AM0001 在 AM0004 之前，AM0004 在近期保底 AM0005 之前）
      const idx1 = prompt.content.indexOf('AM0001');
      const idx4 = prompt.content.indexOf('AM0004');
      const idx5 = prompt.content.indexOf('AM0005');
      expect(idx1).toBeGreaterThan(-1);
      expect(idx4).toBeGreaterThan(idx1);
      expect(idx5).toBeGreaterThan(idx4);

      // filterTexts 同时包含全可见列行与 index_only 裁剪变体，方便精确去重宿主世界书绿灯
      expect(injection.filterTexts.some((t) => t.includes('AM0001') && t.includes('林建国救治重伤队员'))).toBe(true);
      expect(injection.filterTexts.some((t) => t.includes('AM0001') && !t.includes('林建国救治重伤队员'))).toBe(true);

      const diag = getLastHybridAlgoRecallDiagnostic_ACU();
      expect(diag?.mode).toBe('zero-layer');
      expect(diag?.selectedCount).toBe(3);
    });

    it('includes all rows when belowThreshold and honors custom injectionTemplate', () => {
      const tableData = buildChronicleTableData({
        rowCount: 2,
        injectionTemplate: '[自定义回忆]\n$1\n[/自定义回忆]',
      });

      const injection = buildZeroLayerHybridAlgoRecallInjection_ACU({
        tableData,
        history: [],
        currentInput: '随便说一句',
        plan: { resultCount: 5, recentFixedCount: 1, minRelevance: 0.18, mmrPenalty: 0.78, recencyHalfLifeRows: 25 },
      });

      expect(injection.belowThreshold).toBe(true);
      expect(injection.selectedCount).toBe(2);
      expect(injection.prompts[0].content).toContain('[自定义回忆]');
      expect(injection.prompts[0].content).toContain('AM0001');
      expect(injection.prompts[0].content).toContain('AM0002');
      expect(injection.prompts[0].content).not.toContain('实体:林建国');
      expect(mocks.getLorebookEntries).not.toHaveBeenCalled();
      expect(mocks.setLorebookEntries).not.toHaveBeenCalled();
    });
  });

  describe('ZeroLayerSession_ACU dual entry points + handleChatCompletionReady_ACU injection & dedup', () => {
    it('wires createPreparedLease (prepare) into promptContext, deduplicates host greenlight without harming user text, and injects once with zero worldbook mutations', async () => {
      const tableData = buildChronicleTableData({
        entryPlacement: { position: 'at_depth_as_system', depth: 5, order: 10000 },
      });
      mocks.zeroLayerTableData = structuredClone(tableData);
      mocks.chat = [{ mes: '序幕：风雪中的旧营地', is_user: false, is_system: false, swipe_id: 0 }];
      mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = await createZeroLayerEnvelope(mocks.chat);

      const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
      const prepared = await session.prepare('老林在旧诊所查到的失窃吗啡和 AM0001 药箱怎么样了？', ['table']);

      // 模拟宿主装配阶段：bindPrompt -> bindSettings -> CHAT_COMPLETION_SETTINGS_READY
      const duplicateRowLine =
        '| AM0001 | 第1天 | 旧诊所 | 林建国救治重伤队员 | 老林在旧诊所连夜缝合伤员并清点抗生素药箱，发现青霉素所剩无几。 |';
      const duplicateRowLine4 =
        '| AM0004 | 第4天 | 旧诊所 | 老林追查失窃止痛药 | 林建国发现旧诊所地窖里的一盒吗啡不翼而飞，怀疑有人夜间潜入。 |';

      const promptMessages: Array<Record<string, any>> = [
        { role: 'system', identifier: 'worldInfoBefore', content: `基础世界观设定\n\n${duplicateRowLine}\n\n角色卡补充` },
        { role: 'system', content: duplicateRowLine4 },
        { role: 'user', content: prepared.quietPrompt },
      ];
      session.bindPrompt({ chat: promptMessages });

      // 假设用户正文恰好也引用了同一行表格文本，确保去重绝不误伤用户消息
      const turnUserMsg = promptMessages.find((m) => m.role === 'user' && String(m.content).includes('AM0001'))!;
      turnUserMsg.content = `${turnUserMsg.content}\n用户引用：${duplicateRowLine}`;

      const completionData: Record<string, any> = { messages: promptMessages };
      session.bindSettings(completionData);

      const boundContext = getZeroLayerPromptContext_ACU(completionData);
      expect(boundContext?.hybridAlgoRecallPrompts?.length).toBe(1);
      expect(boundContext?.hybridAlgoFilterTexts?.length).toBeGreaterThan(0);

      await handleChatCompletionReady_ACU(completionData);

      // 1. 宿主世界书 API 零调用
      expect(mocks.getLorebookEntries).not.toHaveBeenCalled();
      expect(mocks.setLorebookEntries).not.toHaveBeenCalled();

      // 2. worldInfoBefore 保留锚点与其余世界观，仅移除重复绿灯纪要行
      const wiBefore = completionData.messages.find((m: any) => m.identifier === 'worldInfoBefore');
      expect(wiBefore).toBeDefined();
      expect(wiBefore.content).toContain('基础世界观设定');
      expect(wiBefore.content).toContain('角色卡补充');
      expect(wiBefore.content).not.toContain(duplicateRowLine);

      // 3. 仅含重复纪要行的独立系统消息被整条移除（不留空壳）
      const residualSystemDup = completionData.messages.find(
        (m: any) => m.role === 'system' && m.injected !== true && String(m.content).includes(duplicateRowLine4),
      );
      expect(residualSystemDup).toBeUndefined();

      // 4. 用户正文里的引用完好无损
      expect(turnUserMsg.content).toContain(`用户引用：${duplicateRowLine}`);

      // 5. 注入后的 <记忆回溯> 仅出现一次，且 depth=5 在短历史中被安全钳位未抛错，且隐藏召回标签列
      const injectedBlocks = completionData.messages.filter(
        (m: any) => m.injected === true && String(m.content).includes('<记忆回溯>'),
      );
      expect(injectedBlocks).toHaveLength(1);
      expect(injectedBlocks[0].content).toContain('AM0001');
      expect(injectedBlocks[0].content).toContain('AM0004');
      expect(injectedBlocks[0].content).not.toContain('召回标签');
      expect(injectedBlocks[0].content).not.toContain('重要度:high');
    });

    it('wires beginConcurrentCapture into promptContext and injects via handleChatCompletionReady_ACU without touching host worldbook', async () => {
      const tableData = buildChronicleTableData();
      mocks.zeroLayerTableData = structuredClone(tableData);
      mocks.chat = [{ mes: '序幕：风雪中的旧营地', is_user: false, is_system: false, swipe_id: 0 }];
      mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = await createZeroLayerEnvelope(mocks.chat);

      const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
      const captureInvocation = await session.beginConcurrentCapture('去旧诊所找老林核对药箱');

      const promptMessages: Array<Record<string, any>> = [
        { role: 'system', identifier: 'worldInfoBefore', content: '基础设定' },
        { role: 'user', content: captureInvocation.quietPrompt },
      ];
      session.bindPrompt({ chat: promptMessages });

      const completionData: Record<string, any> = { messages: promptMessages };
      session.bindSettings(completionData);

      const boundContext = getZeroLayerPromptContext_ACU(completionData);
      expect(boundContext?.hybridAlgoRecallPrompts?.length).toBe(1);
      expect(boundContext?.hybridAlgoRecallPrompts?.[0].content).toContain('AM0001');
      expect(boundContext?.hybridAlgoRecallPrompts?.[0].content).not.toContain('召回标签');

      await handleChatCompletionReady_ACU(completionData);

      const injectedBlocks = completionData.messages.filter(
        (m: any) => m.injected === true && String(m.content).includes('<记忆回溯>'),
      );
      expect(injectedBlocks).toHaveLength(1);
      expect(mocks.getLorebookEntries).not.toHaveBeenCalled();
      expect(mocks.setLorebookEntries).not.toHaveBeenCalled();
    });

    it('does not attach hybridAlgoRecallPrompts in zero-layer when current chat mode is not hybrid_algo', async () => {
      mocks.fillMode = 'llm';
      mocks.chat = [{ mes: '序幕：风雪中的旧营地', is_user: false, is_system: false, swipe_id: 0 }];
      mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = await createZeroLayerEnvelope(mocks.chat);

      const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
      const captureInvocation = await session.beginConcurrentCapture('去旧诊所找老林核对药箱');
      const promptMessages: Array<Record<string, any>> = [
        { role: 'user', content: captureInvocation.quietPrompt },
      ];
      session.bindPrompt({ chat: promptMessages });
      const completionData: Record<string, any> = { messages: promptMessages };
      session.bindSettings(completionData);

      const boundContext = getZeroLayerPromptContext_ACU(completionData);
      expect(boundContext?.hybridAlgoRecallPrompts).toBeUndefined();
      expect(boundContext?.hybridAlgoFilterTexts).toBeUndefined();
    });
  });

  describe('init.ts normal mode hybridAlgoOnly pre-send hook', () => {
    let initInstalled = false;

    beforeEach(() => {
      if (!initInstalled) {
        initInstalled = true;
        vi.useFakeTimers();
        mainInitialize_ACU();
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });

    it('intercepts normal send in hybrid_algo mode, syncs lores constant flags on USER_MESSAGE_RENDERED + WORLDINFO_ENTRIES_LOADED, and skips plot & external vector recall', async () => {
      mocks.chat = [{ is_user: false, is_system: false, mes: '开场：风雪中的营地。' }];
      mocks.textareaInput = '老林在旧诊所查到的失窃吗啡和药箱怎么样了？';

      const { markUserSendIntent_ACU } = await import('../../../src/service/runtime/state-manager');
      markUserSendIntent_ACU();
      await mocks.eventSource.emit('generation_started', 'normal', {}, false);
      await mocks.eventSource.emit('generation_after_commands', 'normal', {}, false);

      // 模拟宿主入楼并派发 USER_MESSAGE_RENDERED
      mocks.chat.push({ is_user: true, is_system: false, mes: mocks.textareaInput });
      mocks.textareaInput = '';
      await mocks.eventSource.emit('user_message_rendered', 1);

      // 模拟随后加载内存 lores（故意带旧缓存状态，验证 WORLDINFO_ENTRIES_LOADED 仍同步刷新）
      const lores = {
        globalLore: [
          { world: 'test-chronicle-book', uid: 101, constant: false },
          { world: 'test-chronicle-book', uid: 102, constant: true },
          { world: 'test-chronicle-book', uid: 104, constant: false },
          { world: 'test-chronicle-book', uid: 105, constant: false },
          { world: 'test-chronicle-book', uid: 106, constant: true },
          { world: 'unrelated-book', uid: 101, constant: false },
        ],
      };
      await mocks.eventSource.emit('worldinfo_entries_loaded', lores);
      await mocks.eventSource.emit('generate_after_data', {}, false);
      await mocks.eventSource.emit('generation_ended', mocks.chat.length);

      // 验证跳过剧情推进与外部向量请求
      expect(mocks.processSummaryVectorBeforeGen).not.toHaveBeenCalled();
      expect(mocks.orchestrateStrategy1).not.toHaveBeenCalled();
      expect(mocks.orchestrateStrategy2).not.toHaveBeenCalled();

      // 验证 lores 蓝灯状态已即时同步
      const byUid = new Map(
        lores.globalLore
          .filter((entry) => entry.world === 'test-chronicle-book')
          .map((entry) => [entry.uid, entry.constant]),
      );
      expect(byUid.get(101)).toBe(true); // AM0001
      expect(byUid.get(104)).toBe(true); // AM0004
      expect(byUid.get(105)).toBe(true); // AM0005 (recent fixed, skip latest AM0006)
      expect(byUid.get(102)).toBe(false); // 恢复绿灯
      expect(byUid.get(106)).toBe(false); // 恢复绿灯
      expect(lores.globalLore.find((e) => e.world === 'unrelated-book')?.constant).toBe(false);
    });

    it('syncs lores directly during WORLDINFO_ENTRIES_LOADED when resending an existing user floor', async () => {
      mocks.chat = [
        { is_user: false, is_system: false, mes: '开场：风雪中的营地。' },
        { is_user: true, is_system: false, mes: '老林在旧诊所查到的失窃吗啡和药箱怎么样了？' },
      ];
      mocks.textareaInput = '';

      await mocks.eventSource.emit('generation_after_commands', 'normal', {}, false);

      const lores = {
        characterLore: [
          { world: 'test-chronicle-book', uid: 101, constant: false },
          { world: 'test-chronicle-book', uid: 102, constant: true },
          { world: 'test-chronicle-book', uid: 104, constant: false },
          { world: 'test-chronicle-book', uid: 105, constant: false },
          { world: 'test-chronicle-book', uid: 106, constant: true },
        ],
      };
      await mocks.eventSource.emit('worldinfo_entries_loaded', lores);
      await mocks.eventSource.emit('generate_after_data', {}, false);

      expect(mocks.processSummaryVectorBeforeGen).not.toHaveBeenCalled();
      expect(mocks.orchestrateStrategy1).not.toHaveBeenCalled();
      expect(mocks.orchestrateStrategy2).not.toHaveBeenCalled();

      expect(lores.characterLore[0].constant).toBe(true); // AM0001
      expect(lores.characterLore[1].constant).toBe(false); // AM0002 restored
      expect(lores.characterLore[2].constant).toBe(true); // AM0004
      expect(lores.characterLore[3].constant).toBe(true); // AM0005 (recent fixed)
      expect(lores.characterLore[4].constant).toBe(false); // AM0006 restored
    });
  });
});
