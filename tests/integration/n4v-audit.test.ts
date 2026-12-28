// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import {
  clearManualRefillSessionAtomic_ACU,
  readManualRefillSession_ACU,
} from '../../src/service/chat/chat-service';
import * as hostState from '../../src/data/gateways/host-state-gateway';
import * as runtime from '../../src/service/runtime/state-manager';
import { previewTableFillPrompt_ACU } from '../../src/service/preview/table-fill-prompt-preview';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU,
  hasActiveProvisionalBridgeAnywhere_ACU,
  readActiveProvisionalBridge_ACU,
} from '../../src/service/table/manual-catch-up-provisional-bridge';
import { writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import * as stagingSessionModule from '../../src/service/table/table-fill-staging-session';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import {
  executeCardUpdateCore_ACU,
  orchestrateManualCatchUp_ACU,
  orchestrateManualUpdate_ACU,
  prepareManualCatchUpPlan_ACU,
  processGroupedRuntimeChunk_ACU,
  processUpdatesBatch_ACU,
} from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { getChatSheetGuideDataForIsolationKey_ACU } from '../../src/service/template/chat-scope/chat-scope-guide';
import { sanitizeTemplateSnapshotForChat_ACU } from '../../src/service/template/chat-scope/chat-scope-template';
import { globalMeta_ACU } from '../../src/data/repositories/profile-repo';
import { FILL_MODE_PREFERENCES_KEY_ACU } from '../../src/service/fill-mode/fill-mode-preferences';
import { getTableDataFingerprint_ACU } from '../../src/service/table/table-data-upgrade-audit';
import { captureZeroLayerCarrier_ACU, physicalHistoryFingerprint_ACU } from '../../src/service/zero-layer/carrier-context';
import { ZERO_LAYER_CARRIER_FIELD_ACU, type ZeroLayerEnvelope_ACU } from '../../src/service/zero-layer/model';
import { ZeroLayerStore_ACU } from '../../src/service/zero-layer/store';
import { computeAnchoredTableBackfill_ACU, createZeroLayerTableSettlement_ACU } from '../../src/service/zero-layer/table-settlement';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  id: 'n4v-legacy-chat',
  template: '',
  respond: vi.fn(),
  save: vi.fn(),
}));

vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async (chat: any[]) => ({
    floors: chat.map(m => String(m.mes)),
    messages: [{ role: 'user', content: '填表' }],
  }),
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
vi.mock('../../src/data/storage/chat-history', async original => ({
  ...(await original<typeof import('../../src/data/storage/chat-history')>()),
  getActiveChatStorageIdentity_ACU: () => host.id,
}));
vi.mock('../../src/data/repositories/profile-repo', async original => ({
  ...(await original<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));
vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: async () => host.chat,
  getCombinedWorldbookContent_ACU: async () => '',
  updateReadableLorebookEntry_ACU: vi.fn().mockResolvedValue(undefined),
  refreshMergedDataAndNotify_ACU: async () => refresh(),
}));

// 以下三份旧聊天夹具均在 main 82ef5caf 上通过当时的真实函数生成：
// 1) establishProvisionalBridge_ACU（零提交残留）
// 2) establishProvisionalBridge_ACU + persistTableMutationLogV2_ACU + advanceProvisionalBridgeCommitProgress_ACU（部分已提交残留）
// 3) commitStagedSheetsAtFullBoundaryAtomic_ACU（跨存档汇合后残留 in_progress manualRefillSessionV1）
const LEGACY_FIXTURE_BRIDGE_ZERO: any[] = JSON.parse(
  '[{"is_user":false,"mes":"M1","swipes":["M1"],"swipe_id":0,"TavernDB_ACU_IsolatedData":{"":{"_acu_storage_version":2,"storageFrame":{"version":2,"checkpoint":{"kind":"full","createdAt":1798477941926,"reason":"manual","data":{"mate":{"type":"chatSheets","version":1},"sheet_a":{"name":"A","uid":"sheet_a","orderNo":0,"content":[["row_id","名称"],["1","A_init_1"],["2","A_init_2"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_a (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":1,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}},"sheet_b":{"name":"B","uid":"sheet_b","orderNo":1,"content":[["row_id","名称"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_b (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":2,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}}},"event":{"filledSheetKeys":[],"changedSheetKeys":[],"groupKeys":[]}},"headRevision":"provisional:legacy-bridge-zero","logEntries":[]},"manualCatchUpProvisionalBridge":{"version":1,"kind":"manual_catch_up_provisional_bridge","runId":"legacy-bridge-zero","chatKey":"n4v-legacy-chat","isolationKey":"","selectedSheetKeys":["sheet_b"],"rangeStartMessageIndex":0,"originalFullCheckpointIndex":3,"phase":"provisional_active","originalFullFrameFingerprint":"fnv1a:18c42a1d","provisionalRootIndex":0,"lastCommittedTargetIndex":-1,"createdAt":1798477941926,"updatedAt":1798477941926,"originalFullFrame":{"version":2,"checkpoint":{"kind":"full","createdAt":1000,"reason":"init","data":{"mate":{"type":"chatSheets","version":1},"sheet_a":{"name":"A","uid":"sheet_a","orderNo":0,"content":[["row_id","名称"],["1","A_init_1"],["2","A_init_2"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_a (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":1,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}},"sheet_b":{"name":"B","uid":"sheet_b","orderNo":1,"content":[["row_id","名称"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_b (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":2,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}}},"scheduleSummary":{"sheet_a":{"lastFilledAiFloor":4}},"event":{"filledSheetKeys":["sheet_a"],"changedSheetKeys":["sheet_a"],"groupKeys":[]}},"logEntries":[]}}}}},{"is_user":false,"mes":"M2","swipes":["M2"],"swipe_id":0},{"is_user":false,"mes":"M3","swipes":["M3"],"swipe_id":0},{"is_user":false,"mes":"M4","swipes":["M4"],"swipe_id":0,"TavernDB_ACU_IsolatedData":{"":{"_acu_storage_version":2,"storageFrame":{"version":2,"logEntries":[]},"recoveryBackup":{"version":1,"createdAt":1798477941926,"recoveryKind":"manual_catch_up_provisional_bridge","sourceMessageIndex":3,"storageFrame":{"version":2,"checkpoint":{"kind":"full","createdAt":1000,"reason":"init","data":{"mate":{"type":"chatSheets","version":1},"sheet_a":{"name":"A","uid":"sheet_a","orderNo":0,"content":[["row_id","名称"],["1","A_init_1"],["2","A_init_2"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_a (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":1,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}},"sheet_b":{"name":"B","uid":"sheet_b","orderNo":1,"content":[["row_id","名称"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_b (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":2,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}}},"scheduleSummary":{"sheet_a":{"lastFilledAiFloor":4}},"event":{"filledSheetKeys":["sheet_a"],"changedSheetKeys":["sheet_a"],"groupKeys":[]}},"logEntries":[]}}}}},{"is_user":false,"mes":"M5","swipes":["M5"],"swipe_id":0},{"is_user":false,"mes":"M6","swipes":["M6"],"swipe_id":0}]',
);

const LEGACY_FIXTURE_BRIDGE_PARTIAL: any[] = JSON.parse(
  '[{"is_user":false,"mes":"M1","swipes":["M1"],"swipe_id":0,"TavernDB_ACU_IsolatedData":{"":{"_acu_storage_version":2,"storageFrame":{"version":2,"checkpoint":{"kind":"full","createdAt":1798477941954,"reason":"manual","data":{"mate":{"type":"chatSheets","version":1},"sheet_a":{"name":"A","uid":"sheet_a","orderNo":0,"content":[["row_id","名称"],["1","A_init_1"],["2","A_init_2"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_a (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":1,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}},"sheet_b":{"name":"B","uid":"sheet_b","orderNo":1,"content":[["row_id","名称"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_b (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":2,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}}},"event":{"filledSheetKeys":[],"changedSheetKeys":[],"groupKeys":[]}},"headRevision":"provisional:legacy-bridge-partial","logEntries":[]},"manualCatchUpProvisionalBridge":{"version":1,"kind":"manual_catch_up_provisional_bridge","runId":"legacy-bridge-partial","chatKey":"n4v-legacy-chat","isolationKey":"","selectedSheetKeys":["sheet_b"],"rangeStartMessageIndex":0,"originalFullCheckpointIndex":3,"phase":"provisional_active","originalFullFrameFingerprint":"fnv1a:18c42a1d","provisionalRootIndex":0,"lastCommittedTargetIndex":1,"createdAt":1798477941954,"updatedAt":1798477941987,"originalFullFrame":{"version":2,"checkpoint":{"kind":"full","createdAt":1000,"reason":"init","data":{"mate":{"type":"chatSheets","version":1},"sheet_a":{"name":"A","uid":"sheet_a","orderNo":0,"content":[["row_id","名称"],["1","A_init_1"],["2","A_init_2"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_a (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":1,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}},"sheet_b":{"name":"B","uid":"sheet_b","orderNo":1,"content":[["row_id","名称"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_b (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":2,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}}},"scheduleSummary":{"sheet_a":{"lastFilledAiFloor":4}},"event":{"filledSheetKeys":["sheet_a"],"changedSheetKeys":["sheet_a"],"groupKeys":[]}},"logEntries":[]}}}}},{"is_user":false,"mes":"M2","swipes":["M2"],"swipe_id":0,"TavernDB_ACU_IsolatedData":{"":{"storageFrame":{"version":2,"logEntries":[{"seq":1,"entryId":"v2_my7jbxeh_yw3dhrnn","createdAt":1798477941974,"source":"manual_fill","targetMessageIndex":1,"aiFloor":2,"filledSheetKeys":["sheet_b"],"changedSheetKeys":["sheet_b"],"groupKeys":[],"operations":[{"kind":"row_upsert","sheetKey":"sheet_b","rowId":"1","cells":["1","B_prov_1"]},{"kind":"row_upsert","sheetKey":"sheet_b","rowId":"2","cells":["2","B_prov_2"]}],"baseRevision":"provisional:legacy-bridge-partial","parentRevision":"provisional:legacy-bridge-partial","commitRevision":"1:v2_my7jbxeh_yw3dhrnn","writeSet":[{"kind":"sheet","sheetKey":"sheet_b"}]}],"headRevision":"1:v2_my7jbxeh_yw3dhrnn"},"_acu_storage_version":2}}},{"is_user":false,"mes":"M3","swipes":["M3"],"swipe_id":0},{"is_user":false,"mes":"M4","swipes":["M4"],"swipe_id":0,"TavernDB_ACU_IsolatedData":{"":{"_acu_storage_version":2,"storageFrame":{"version":2,"logEntries":[]},"recoveryBackup":{"version":1,"createdAt":1798477941954,"recoveryKind":"manual_catch_up_provisional_bridge","sourceMessageIndex":3,"storageFrame":{"version":2,"checkpoint":{"kind":"full","createdAt":1000,"reason":"init","data":{"mate":{"type":"chatSheets","version":1},"sheet_a":{"name":"A","uid":"sheet_a","orderNo":0,"content":[["row_id","名称"],["1","A_init_1"],["2","A_init_2"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_a (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":1,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}},"sheet_b":{"name":"B","uid":"sheet_b","orderNo":1,"content":[["row_id","名称"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_b (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":2,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}}},"scheduleSummary":{"sheet_a":{"lastFilledAiFloor":4}},"event":{"filledSheetKeys":["sheet_a"],"changedSheetKeys":["sheet_a"],"groupKeys":[]}},"logEntries":[]}}}}},{"is_user":false,"mes":"M5","swipes":["M5"],"swipe_id":0},{"is_user":false,"mes":"M6","swipes":["M6"],"swipe_id":0}]',
);

const LEGACY_FIXTURE_STAGED_REFILL_SESSION: any[] = JSON.parse(
  '[{"is_user":false,"mes":"M1","swipes":["M1"],"swipe_id":0},{"is_user":false,"mes":"M2","swipes":["M2"],"swipe_id":0},{"is_user":false,"mes":"M3","swipes":["M3"],"swipe_id":0},{"is_user":false,"mes":"M4","swipes":["M4"],"swipe_id":0,"TavernDB_ACU_IsolatedData":{"":{"_acu_storage_version":2,"storageFrame":{"version":2,"checkpoint":{"kind":"full","createdAt":1000,"reason":"init","data":{"mate":{"type":"chatSheets","version":1},"sheet_a":{"name":"A","uid":"sheet_a","orderNo":0,"content":[["row_id","名称"],["1","A_init_1"],["2","A_init_2"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_a (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":1,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}},"sheet_b":{"name":"B","uid":"sheet_b","orderNo":1,"content":[["row_id","名称"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_b (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":2,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}}},"scheduleSummary":{"sheet_a":{"lastFilledAiFloor":4}},"event":{"filledSheetKeys":["sheet_a"],"changedSheetKeys":["sheet_a"],"groupKeys":[]}},"logEntries":[],"sheetTimelineEvents":[{"ordinal":0,"checkpoint":{"kind":"sheet_full","createdAt":1798477976983,"reason":"manual","sheetKey":"sheet_b","data":{"name":"B","uid":"sheet_b","orderNo":1,"content":[["row_id","名称"],["1","B_staged_1"],["2","B_staged_2"],["3","B_staged_3"],["4","B_staged_4"]],"sourceData":{"note":"","initNode":"","deleteNode":"","updateNode":"","ddl":"CREATE TABLE sheet_b (\\n row_id INTEGER PRIMARY KEY, -- 行号\\n name TEXT -- 名称\\n);"},"updateConfig":{"groupId":2,"updateFrequency":1,"batchSize":2,"skipFloors":0,"contextDepth":10},"exportConfig":{}},"event":{"filledSheetKeys":["sheet_b"],"changedSheetKeys":["sheet_b"],"groupKeys":[]},"timeline":{"kind":"sheet_rebase","activateAtMessageIndex":3,"afterSeq":0}}}]},"manualRefillSessionV1":{"version":1,"kind":"manual_refill_session","runId":"legacy-refill-session-1","isolationKey":"","status":"in_progress","rangeIndices":[0,1,2,3,4,5],"targetSheetKeys":["sheet_b"],"templateFingerprint":"fnv1a:80991931","batchSize":2,"perSheetProgress":{"sheet_b":{"lastCommittedMessageIndex":3,"committedBatchCount":2,"updatedAt":2000}},"createdAt":1500,"updatedAt":2000}}}},{"is_user":false,"mes":"M5","swipes":["M5"],"swipe_id":0},{"is_user":false,"mes":"M6","swipes":["M6"],"swipe_id":0}]',
);

const disk = `tests/integration/.n4v-audit-${process.pid}.json`;
const writeDisk = () => writeFileSync(disk, JSON.stringify(host.chat));
const frameAt = (index: number, chat = host.chat) => chat[index]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const rowNames = (sheet: any) => (sheet?.content || []).slice(1).map((row: any[]) => row[1]);

function makeSheet(
  name: 'A' | 'B' | 'C',
  opts: { rows?: any[][]; groupId?: number; updateFrequency?: number; batchSize?: number } = {},
) {
  const uid = `sheet_${name.toLowerCase()}`;
  const orderNo = name === 'A' ? 0 : (name === 'B' ? 1 : 2);
  return {
    name,
    uid,
    orderNo,
    content: opts.rows ? structuredClone(opts.rows) : [['row_id', '名称']],
    sourceData: {
      note: '',
      initNode: '',
      deleteNode: '',
      updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);`,
    },
    updateConfig: {
      groupId: opts.groupId ?? (orderNo + 1),
      updateFrequency: opts.updateFrequency ?? 1,
      batchSize: opts.batchSize ?? 2,
      skipFloors: 0,
      contextDepth: 10,
    },
    exportConfig: {},
  };
}

async function refresh(skipSnapshotCache = false) {
  const state = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false,
    backgroundFixation: 'skip',
    skipSnapshotCache,
    compatibilityMode: 'disabled',
  });
  expect(state).not.toBeNull();
  runtime._set_currentJsonTableData_ACU(state!.data);
  return state!;
}

describe.each(['native', 'sqlite'] as const)('N4 独立复核探针 (%s)', mode => {
  const baseTemplate = () => ({
    mate: { type: 'chatSheets', version: 1 },
    sheet_a: makeSheet('A'),
    sheet_b: makeSheet('B'),
  });

  function editFor(sheetKey: 'sheet_a' | 'sheet_b' | 'sheet_c', label: string) {
    const idx = sheetKey === 'sheet_a' ? 0 : (sheetKey === 'sheet_b' ? 1 : 2);
    return mode === 'sqlite'
      ? `<tableEdit><!--\nINSERT INTO ${sheetKey}(name) VALUES('${label}');\n--></tableEdit>`
      : `<tableEdit><!--\ninsertRow(${idx},{"0":"${label}"})\n--></tableEdit>`;
  }

  function respondByRequest() {
    host.respond.mockImplementation(async (input: any, _unused: any, reqOpts: any) => {
      const targetKeys: string[] = reqOpts?.targetSheetKeys || ['sheet_b'];
      const tag = Array.isArray(input?.floors) ? input.floors[input.floors.length - 1] : 'X';
      const lines = targetKeys.map(sheetKey => {
        const idx = sheetKey === 'sheet_a' ? 0 : (sheetKey === 'sheet_b' ? 1 : 2);
        return mode === 'sqlite'
          ? `INSERT INTO ${sheetKey}(name) VALUES('${sheetKey}_${tag}');`
          : `insertRow(${idx},{"0":"${sheetKey}_${tag}"})`;
      });
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
  }

  async function cold() {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = JSON.parse(readFileSync(disk, 'utf8'));
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    const replay = await refresh(true);
    const reload = await reloadStorageProvider();
    expect(reload.ok, reload.error).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    return replay.data as Record<string, any>;
  }

  async function runAuto() {
    const plan = buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, '');
    return executeAutoUpdatePlan_ACU(plan, runtime.settings_ACU, vi.fn(), {
      processUpdates: (indices: number[], type: string, options: any) => processUpdatesBatch_ACU(
        indices,
        type,
        options,
        (messages, index, kind, silent, targetKeys, request, progress, abort) =>
          executeCardUpdateCore_ACU(messages, index, false, kind, silent, targetKeys, request, abort ?? new AbortController(), progress),
      ),
      processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      loadAllChatMessages: async () => host.chat,
      purgeOldLayerData: async () => {},
      refreshData: () => refresh(false),
    } as any);
  }

  function loadLegacyFixture(fixture: any[], tpl = baseTemplate()) {
    host.chat = structuredClone(fixture);
    host.template = JSON.stringify(tpl);
    _set_TABLE_TEMPLATE_ACU(host.template);
    runtime._set_allChatMessages_ACU(host.chat);
    writeDisk();
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = 'n4v-legacy-chat';
    host.template = JSON.stringify(baseTemplate());
    _set_TABLE_TEMPLATE_ACU(host.template);
    host.save.mockReset().mockImplementation(async () => writeDisk());
    host.respond.mockReset();
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode,
      apiMode: 'custom',
      dataIsolationEnabled: false,
      dataIsolationCode: '',
      vectorMemoryEnabled: false,
      tableMaxRetries: 1,
      retainRecentLayers: 0,
      autoUpdateEnabled: true,
      autoUpdateThreshold: 1,
      autoUpdateFrequency: 1,
      updateBatchSize: 2,
      manualUpdateBatchSize: 2,
      manualUpdateContextDepth: 20,
      maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0,
      skipUpdateFloors: 0,
      tableApiPreset: '',
      tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
  });

  // =========================================================================
  // A. 旧聊天残留
  // =========================================================================

  it('A-1 旧聊天残留(a) 零提交临时锚点：打开恢复回滚原根、冷启动、普通自动填表、一键追平无报错不丢数据', async () => {
    loadLegacyFixture(LEGACY_FIXTURE_BRIDGE_ZERO);
    expect(hasActiveProvisionalBridgeAnywhere_ACU(host.chat)).toBe(true);
    expect(readActiveProvisionalBridge_ACU(host.chat, '')?.runId).toBe('legacy-bridge-zero');

    const gate = await ensureNoActiveProvisionalBridgeForCurrentScope_ACU();
    expect(gate).toEqual({ ok: true, action: 'rolled_back' });
    expect(hasActiveProvisionalBridgeAnywhere_ACU(host.chat)).toBe(false);
    expect(frameAt(0)?.checkpoint?.kind).not.toBe('full');
    expect(frameAt(3)?.checkpoint?.kind).toBe('full');

    const afterCold = await cold();
    expect(rowNames(afterCold.sheet_a)).toEqual(['A_init_1', 'A_init_2']);
    expect(rowNames(afterCold.sheet_b)).toEqual([]);

    // 普通自动填表（推进第 5~6 楼）
    respondByRequest();
    const autoRes = await runAuto();
    expect(autoRes.success, autoRes.errors?.join(';')).toBe(true);
    const afterAuto = await cold();
    expect(rowNames(afterAuto.sheet_a)).toEqual(['A_init_1', 'A_init_2', 'sheet_a_M6']);
    expect(rowNames(afterAuto.sheet_b)).toContain('sheet_b_M6');

    // 一键追平（补齐表 B 存档前楼层）
    const catchUpRes = await orchestrateManualCatchUp_ACU(['sheet_b'], () => refresh(false));
    expect(catchUpRes.success, catchUpRes.error).toBe(true);
    const afterCatchUp = await cold();
    expect(rowNames(afterCatchUp.sheet_a)).toEqual(['A_init_1', 'A_init_2', 'sheet_a_M6']);
    expect(rowNames(afterCatchUp.sheet_b).length).toBeGreaterThanOrEqual(2);
    expect(hasActiveProvisionalBridgeAnywhere_ACU(host.chat)).toBe(false);
  });

  it('A-2 旧聊天残留(a) 部分已提交临时锚点：打开自动 finalize 保留已提交行、冷启动、普通填表与追平均正常', async () => {
    loadLegacyFixture(LEGACY_FIXTURE_BRIDGE_PARTIAL);
    expect(hasActiveProvisionalBridgeAnywhere_ACU(host.chat)).toBe(true);

    const gate = await ensureNoActiveProvisionalBridgeForCurrentScope_ACU();
    expect(gate).toEqual({ ok: true, action: 'finalized' });
    expect(hasActiveProvisionalBridgeAnywhere_ACU(host.chat)).toBe(false);
    expect(frameAt(0)?.checkpoint?.kind).not.toBe('full');
    expect(frameAt(3)?.checkpoint?.kind).toBe('full');

    const afterCold = await cold();
    expect(rowNames(afterCold.sheet_a)).toEqual(['A_init_1', 'A_init_2']);
    expect(rowNames(afterCold.sheet_b)).toEqual(['B_prov_1', 'B_prov_2']);

    // 随后普通自动填表
    respondByRequest();
    const autoRes = await runAuto();
    expect(autoRes.success, autoRes.errors?.join(';')).toBe(true);
    const afterAuto = await cold();
    expect(rowNames(afterAuto.sheet_a)).toEqual(['A_init_1', 'A_init_2', 'sheet_a_M6']);
    expect(rowNames(afterAuto.sheet_b)).toContain('B_prov_1');
    expect(rowNames(afterAuto.sheet_b)).toContain('B_prov_2');

    // 随后一键追平
    const catchUpRes = await orchestrateManualCatchUp_ACU(['sheet_b'], () => refresh(false));
    expect(catchUpRes.success, catchUpRes.error).toBe(true);
    const afterCatchUp = await cold();
    expect(rowNames(afterCatchUp.sheet_a)).toEqual(['A_init_1', 'A_init_2', 'sheet_a_M6']);
    expect(rowNames(afterCatchUp.sheet_b)).toContain('B_prov_1');
    expect(rowNames(afterCatchUp.sheet_b)).toContain('B_prov_2');
  });

  it('A-3 旧聊天残留(a) 未走启动恢复门直接发起一键追平：内置恢复门自动 finalize 并完成追平', async () => {
    loadLegacyFixture(LEGACY_FIXTURE_BRIDGE_PARTIAL);
    await refresh(true);
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(hasActiveProvisionalBridgeAnywhere_ACU(host.chat)).toBe(true);

    respondByRequest();
    const catchUpRes = await orchestrateManualCatchUp_ACU(['sheet_b'], () => refresh(false));
    expect(catchUpRes.success, catchUpRes.error).toBe(true);
    expect(hasActiveProvisionalBridgeAnywhere_ACU(host.chat)).toBe(false);
    expect(frameAt(3)?.checkpoint?.kind).toBe('full');

    const afterCold = await cold();
    expect(rowNames(afterCold.sheet_a)).toEqual(['A_init_1', 'A_init_2']);
    expect(rowNames(afterCold.sheet_b)).toContain('B_prov_1');
    expect(rowNames(afterCold.sheet_b)).toContain('B_prov_2');
  });

  it('A-3b 旧聊天残留(a) 未走启动恢复门直接发起普通自动填表：内置恢复门自动 finalize 并不丢数据', async () => {
    loadLegacyFixture(LEGACY_FIXTURE_BRIDGE_PARTIAL);
    await refresh(true);
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(hasActiveProvisionalBridgeAnywhere_ACU(host.chat)).toBe(true);

    respondByRequest();
    const autoRes = await runAuto();
    expect(autoRes.success, autoRes.errors?.join(';')).toBe(true);
    expect(hasActiveProvisionalBridgeAnywhere_ACU(host.chat)).toBe(false);
    expect(frameAt(3)?.checkpoint?.kind).toBe('full');

    const afterCold = await cold();
    expect(rowNames(afterCold.sheet_a)).toContain('A_init_1');
    expect(rowNames(afterCold.sheet_a)).toContain('A_init_2');
    expect(rowNames(afterCold.sheet_b)).toContain('B_prov_1');
    expect(rowNames(afterCold.sheet_b)).toContain('B_prov_2');
  });

  it('A-4 旧聊天残留(b) 旧版跨存档汇合遗留的未完成 manualRefillSessionV1：识别、续跑清理、普通填表与追平均正常', async () => {
    const makeSessionFixture = () => {
      const cloned = structuredClone(LEGACY_FIXTURE_STAGED_REFILL_SESSION);
      host.chat = cloned;
      const guide = getChatSheetGuideDataForIsolationKey_ACU('');
      const sanitized = sanitizeTemplateSnapshotForChat_ACU(guide || baseTemplate());
      cloned[3].TavernDB_ACU_IsolatedData[''].manualRefillSessionV1.templateFingerprint =
        getTableDataFingerprint_ACU((sanitized?.templateObj || baseTemplate()) as any);
      return cloned;
    };

    // 路径 1：冷启动 + 普通填表 + 一键追平
    loadLegacyFixture(makeSessionFixture());
    const read1 = readManualRefillSession_ACU(host.chat, '');
    expect(read1.status).toBe('found');
    if (read1.status === 'found') {
      expect(read1.session.status).toBe('in_progress');
      expect(read1.session.perSheetProgress.sheet_b.lastCommittedMessageIndex).toBe(3);
    }
    const initData = await cold();
    expect(rowNames(initData.sheet_a)).toEqual(['A_init_1', 'A_init_2']);
    expect(rowNames(initData.sheet_b)).toEqual(['B_staged_1', 'B_staged_2', 'B_staged_3', 'B_staged_4']);

    respondByRequest();
    const autoRes = await runAuto();
    expect(autoRes.success, autoRes.errors?.join(';')).toBe(true);
    const afterAuto = await cold();
    expect(rowNames(afterAuto.sheet_a)).toEqual(['A_init_1', 'A_init_2', 'sheet_a_M6']);
    expect(rowNames(afterAuto.sheet_b)).toContain('B_staged_1');
    expect(rowNames(afterAuto.sheet_b)).toContain('B_staged_4');

    const catchUpRes = await orchestrateManualCatchUp_ACU(['sheet_b'], () => refresh(false));
    expect(catchUpRes.success, catchUpRes.error).toBe(true);
    const afterCatchUp = await cold();
    expect(rowNames(afterCatchUp.sheet_b)).toContain('B_staged_1');

    // 路径 2：从同一残留夹具冷启动并走手动重填续跑，完成后自动清理 manualRefillSessionV1
    loadLegacyFixture(makeSessionFixture());
    await cold();
    host.respond.mockClear();
    respondByRequest();
    const resumed = await orchestrateManualUpdate_ACU(['sheet_b'], processUpdates_ACU, () => refresh(false), {
      clearBeforeUpdate: true,
      resumeSession: true,
    });
    expect(resumed.success, resumed.error).toBe(true);
    expect(resumed.resumedFromSession).toBe(true);
    // 已完成 index 0..3，只续跑 index 4..5（1 批）
    expect(host.respond).toHaveBeenCalledTimes(1);
    expect(readManualRefillSession_ACU(host.chat, '').status).toBe('none');
    const afterResume = await cold();
    expect(rowNames(afterResume.sheet_a)).toEqual(['A_init_1', 'A_init_2']);
    expect(rowNames(afterResume.sheet_b)).toEqual(['B_staged_1', 'B_staged_2', 'B_staged_3', 'B_staged_4', 'sheet_b_M6']);

    // 路径 3：放弃续跑直接清理残留会话，数据不丢
    loadLegacyFixture(makeSessionFixture());
    await cold();
    const cleared = await clearManualRefillSessionAtomic_ACU('');
    expect(cleared.success, cleared.error).toBe(true);
    expect(readManualRefillSession_ACU(host.chat, '').status).toBe('none');
    const afterClear = await cold();
    expect(rowNames(afterClear.sheet_b)).toEqual(['B_staged_1', 'B_staged_2', 'B_staged_3', 'B_staged_4']);
  });

  it('A-5 旧聊天残留(b) 未完成手动追平暂存进度（stopped）：冷启动、普通填表与追平续跑不报错不丢数据', async () => {
    // 构造存档在第 4 楼 (index=3) 的 6 楼聊天，第 1 批追平后停止产生真实 stopped manualRefillProgress
    const tpl = baseTemplate();
    const fullData = {
      mate: tpl.mate,
      sheet_a: makeSheet('A', { rows: [['row_id', '名称'], ['1', 'A_init_1'], ['2', 'A_init_2']] }),
      sheet_b: makeSheet('B'),
    };
    host.chat = Array.from({ length: 6 }, (_, i) => ({
      is_user: false,
      mes: `M${i + 1}`,
      swipes: [`M${i + 1}`],
      swipe_id: 0,
    }));
    host.template = JSON.stringify(tpl);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const cp = buildCanonicalFullCheckpoint_ACU({
      createdAt: 1000,
      reason: 'init',
      data: fullData as any,
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 4 } },
      event: { filledSheetKeys: ['sheet_a'], changedSheetKeys: ['sheet_a'], groupKeys: [] },
      context: { messageIndex: 3, aiFloor: 4, isolationKey: '', reason: 'init' },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 3, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();
    // 初始化聊天的模板引导数据，模拟真实已有表格引导的聊天
    const initScope = await applyChatTemplateSnapshotWithReconciliation_ACU(tpl as any);
    expect(initScope.saved).toBe(true);
    await cold();

    const abortController = new AbortController();
    let callCount = 0;
    host.respond.mockImplementation(async (input: any, _unused: any, reqOpts: any) => {
      callCount += 1;
      if (callCount === 2) {
        abortController.abort();
        throw new Error('aborted_on_second_batch');
      }
      const targetKeys: string[] = reqOpts?.targetSheetKeys || ['sheet_b'];
      const tag = Array.isArray(input?.floors) ? input.floors[input.floors.length - 1] : 'X';
      const lines = targetKeys.map(sheetKey => {
        const idx = sheetKey === 'sheet_a' ? 0 : 1;
        return mode === 'sqlite'
          ? `INSERT INTO ${sheetKey}(name) VALUES('${sheetKey}_${tag}');`
          : `insertRow(${idx},{"0":"${sheetKey}_${tag}"})`;
      });
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });
    const stopped = await orchestrateManualCatchUp_ACU(['sheet_b'], () => refresh(false), {
      abortController,
    });
    expect(stopped.success).toBe(false);
    expect(stopped.outcome).toBe('stopped');
    expect(stopped.committedBucketCount).toBe(1);
    const partial = await cold();
    expect(rowNames(partial.sheet_b)).toEqual(['sheet_b_M2']);

    // 随后普通自动填表 + 一键追平续跑
    respondByRequest();
    const autoRes = await runAuto();
    expect(autoRes.success, autoRes.errors?.join(';')).toBe(true);
    const catchUpRes = await orchestrateManualCatchUp_ACU(['sheet_b'], () => refresh(false));
    expect(catchUpRes.success, catchUpRes.error).toBe(true);
    const finalData = await cold();
    expect(rowNames(finalData.sheet_a)).toContain('A_init_1');
    expect(rowNames(finalData.sheet_a)).toContain('sheet_a_M6');
    expect(rowNames(finalData.sheet_b)).toContain('sheet_b_M2');
    expect(rowNames(finalData.sheet_b)).toContain('sheet_b_M4');
    expect(rowNames(finalData.sheet_b)).toContain('sheet_b_M6');
  });

  // =========================================================================
  // B. 零层结算（正常结算 + 锚定补填）
  // =========================================================================

  it('B-1/B-2 零层正常结算与锚定补填：真实入口结果准确、staging session 正常释放、物理聊天无多写帧', async () => {
    const tpl = baseTemplate();
    const initData = {
      mate: tpl.mate,
      sheet_a: makeSheet('A', { rows: [['row_id', '名称'], ['1', '物理A1']] }),
      sheet_b: makeSheet('B', { rows: [['row_id', '名称'], ['1', '物理B1']] }),
    };
    host.chat = [
      { is_user: false, mes: '开场白', swipes: ['开场白'], swipe_id: 0 },
      { is_user: true, mes: '用户1' },
      { is_user: false, mes: '物理AI2', swipes: ['物理AI2'], swipe_id: 0 },
    ];
    host.template = JSON.stringify(tpl);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const cp = buildCanonicalFullCheckpoint_ACU({
      createdAt: 1000,
      reason: 'init',
      data: initData as any,
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 2 }, sheet_b: { lastFilledAiFloor: 2 } },
      event: { filledSheetKeys: ['sheet_a', 'sheet_b'], changedSheetKeys: ['sheet_a', 'sheet_b'], groupKeys: [] },
      context: { messageIndex: 2, aiFloor: 2, isolationKey: '', reason: 'init' },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 2, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    const physicalBefore = await cold();

    // 记录物理 V2 帧快照（排除零层 carrier 字段）
    const snapshotPhysicalFrames = () => host.chat.map(m => ({
      isolated: m.TavernDB_ACU_IsolatedData ?? null,
    }));
    const framesBefore = JSON.stringify(snapshotPhysicalFrames());
    const runtimeBefore = JSON.stringify(runtime.currentJsonTableData_ACU);

    // 监视真实 staging session 的创建与释放，但不 mock 任何业务逻辑
    const createdSessions: Array<{ discardCalls: number; session: stagingSessionModule.TableFillStagingSession_ACU }> = [];
    const origCreate = stagingSessionModule.createTableFillStagingSession_ACU;
    vi.spyOn(stagingSessionModule, 'createTableFillStagingSession_ACU').mockImplementation((...args) => {
      const real = origCreate(...args);
      const tracker = { discardCalls: 0, session: real };
      const origDiscard = real.discard.bind(real);
      real.discard = async () => {
        tracker.discardCalls += 1;
        return origDiscard();
      };
      createdSessions.push(tracker);
      return real;
    });

    const cardSpy = vi.spyOn(hostState, 'getCurrentCharacterCardKey_ACU').mockReturnValue('char:n4v-zero');
    try {
      const context = captureZeroLayerCarrier_ACU();
      const fingerprint = await physicalHistoryFingerprint_ACU(context.source);
      const envelope: ZeroLayerEnvelope_ACU = {
        schemaVersion: 1,
        sessionId: 'sess-n4v-1',
        carrierId: 'car-n4v-1',
        scope: context.scope,
        carrierSwipeId: 0,
        seedBody: host.chat[0].mes,
        activationMessageCount: host.chat.length,
        activationFingerprint: fingerprint,
        enabled: true,
        apiPresetName: '',
        revision: 1,
        activeBranchId: 'br-main',
        branches: [{ branchId: 'br-main', headTurnId: null }],
        turns: [{
          turnId: 'turn-1',
          branchId: 'br-main',
          parentTurnId: null,
          attemptId: 'attempt-1',
          input: '玩家行动1',
          body: '逻辑正文1',
          phase: 'response-durable',
          createdAt: 1000,
          updatedAt: 1000,
          errorCode: null,
          userFloor: { floorId: 'u1', role: 'user', data: {} },
          assistantFloor: { floorId: 'a1', role: 'assistant', data: {} },
          requiredEffects: ['table'],
          effectReceipts: [],
          tableInput: {
            chatKey: host.id,
            isolationKey: '',
            storageMode: mode,
            tableData: structuredClone(physicalBefore) as any,
            templateData: structuredClone(tpl) as any,
            completedAiFloorBySheetKey: { sheet_a: 2, sheet_b: 2 },
            autoUpdateEnabled: true,
            scheduling: {
              autoUpdateFrequency: 1,
              skipUpdateFloors: 0,
              autoUpdateThreshold: 1,
              updateBatchSize: 1,
            },
          },
        }],
      };
      host.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = envelope;

      // 1) 正常结算
      host.respond.mockImplementation(async (_input: any, _unused: any, reqOpts: any) => {
        const key = (reqOpts?.targetSheetKeys?.[0] || 'sheet_a') as 'sheet_a' | 'sheet_b';
        return editFor(key, `零层正常_${key}`);
      });
      const signal = new AbortController().signal;
      await createZeroLayerTableSettlement_ACU(new ZeroLayerStore_ACU())(envelope, 'turn-1', 'attempt-1', signal);

      const settledEnv: ZeroLayerEnvelope_ACU = host.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU];
      const settledTable = settledEnv.turns[0].assistantFloor.data.table;
      expect(settledTable).toBeDefined();
      expect(rowNames(settledTable!.tableData.sheet_a)).toEqual(['物理A1', '零层正常_sheet_a']);
      expect(rowNames(settledTable!.tableData.sheet_b)).toEqual(['物理B1', '零层正常_sheet_b']);
      expect(settledTable!.completedAiFloorBySheetKey).toEqual({ sheet_a: 3, sheet_b: 3 });
      expect(settledEnv.turns[0].effectReceipts.some(r => r.kind === 'table' && r.status === 'durable')).toBe(true);

      // 确认所有创建的 staging session 都已调用 discard() 并拒绝再次使用
      expect(createdSessions.length).toBeGreaterThanOrEqual(2);
      for (const tracker of createdSessions) {
        expect(tracker.discardCalls).toBe(1);
        const afterDiscard = await tracker.session.applyBucket({
          historicalBase: physicalBefore,
          updateMode: 'auto',
        });
        expect(afterDiscard.ok).toBe(false);
      }

      // 确认物理聊天没有多写任何物理帧，且物理 runtime 未被污染
      expect(JSON.stringify(snapshotPhysicalFrames())).toBe(framesBefore);
      expect(JSON.stringify(runtime.currentJsonTableData_ACU)).toBe(runtimeBefore);

      // 2) 锚定补填（存在抢先发布的第 2 回合，锚定补填只处理 turn-1 不混入 turn-2）
      const backfillEnv: ZeroLayerEnvelope_ACU = structuredClone(settledEnv);
      backfillEnv.branches[0].headTurnId = 'turn-2';
      backfillEnv.turns[0].phase = 'published';
      backfillEnv.turns[0].tableBackfillStatus = 'pending';
      backfillEnv.turns.push({
        turnId: 'turn-2',
        branchId: 'br-main',
        parentTurnId: 'turn-1',
        attemptId: 'attempt-2',
        input: '玩家行动2',
        body: '抢先正文2',
        phase: 'published',
        createdAt: 2000,
        updatedAt: 2000,
        errorCode: null,
        userFloor: { floorId: 'u2', role: 'user', data: {} },
        assistantFloor: { floorId: 'a2', role: 'assistant', data: { table: { ...structuredClone(settledTable!), floorId: 'a2' } } },
        requiredEffects: [],
        effectReceipts: [],
        tableBackfillStatus: 'pending',
      });
      host.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = backfillEnv;

      const beforeBackfillSessionCount = createdSessions.length;
      const seenContextFloors: string[][] = [];
      host.respond.mockImplementation(async (input: any, _unused: any, reqOpts: any) => {
        seenContextFloors.push(input?.floors || []);
        const key = (reqOpts?.targetSheetKeys?.[0] || 'sheet_a') as 'sheet_a' | 'sheet_b';
        return editFor(key, `零层补填_${key}`);
      });

      const backfillRes = await computeAnchoredTableBackfill_ACU(backfillEnv, host.chat, 'turn-1', 'attempt-1', signal);
      expect(backfillRes.ok, backfillRes.ok ? '' : backfillRes.reason).toBe(true);
      if (backfillRes.ok) {
        expect(rowNames(backfillRes.result.tableData.sheet_a)).toEqual(['物理A1', '零层补填_sheet_a']);
        expect(rowNames(backfillRes.result.tableData.sheet_b)).toEqual(['物理B1', '零层补填_sheet_b']);
        expect(backfillRes.result.completedAiFloorBySheetKey).toEqual({ sheet_a: 3, sheet_b: 3 });
      }
      // 确认上下文严格截断在锚点回合，未混入抢先正文2
      expect(seenContextFloors.flat()).not.toContain('抢先正文2');
      // 确认新创建的 staging session 全部正常释放
      expect(createdSessions.length).toBeGreaterThan(beforeBackfillSessionCount);
      for (const tracker of createdSessions.slice(beforeBackfillSessionCount)) {
        expect(tracker.discardCalls).toBe(1);
      }
      // 物理聊天仍然零多写帧
      expect(JSON.stringify(snapshotPhysicalFrames())).toBe(framesBefore);
      expect(JSON.stringify(runtime.currentJsonTableData_ACU)).toBe(runtimeBefore);
    } finally {
      cardSpy.mockRestore();
    }
  });

  // =========================================================================
  // C. 其余项：100/160 完整示例 + 填表预览分组数量
  // =========================================================================

  it('C-1 跨存档层 100/160 完整示例：追平第 1-100 楼更正并在第 100 楼合并，101-160 楼正常写，自动与重填正常', async () => {
    const mate = { type: 'chatSheets', version: 1 };
    const sheetA = makeSheet('A', { rows: [['row_id', '名称'], ['1', 'A_base']], batchSize: 20, updateFrequency: 1 });
    const sheetC = makeSheet('C', { groupId: 3, batchSize: 20, updateFrequency: 1 });
    host.chat = Array.from({ length: 160 }, (_, i) => ({
      is_user: false,
      mes: `F${i + 1}`,
      swipes: [`F${i + 1}`],
      swipe_id: 0,
    }));
    const initTpl = { mate, sheet_a: makeSheet('A', { batchSize: 20, updateFrequency: 1 }) };
    host.template = JSON.stringify(initTpl);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const cp = buildCanonicalFullCheckpoint_ACU({
      createdAt: 1000,
      reason: 'init',
      data: { mate, sheet_a: sheetA } as any,
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 100 } },
      event: { filledSheetKeys: ['sheet_a'], changedSheetKeys: ['sheet_a'], groupKeys: [] },
      context: { messageIndex: 99, aiFloor: 100, isolationKey: '', reason: 'init' },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 99, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();

    // 在第 160 楼新加空表 sheet_c
    const nextTpl = { mate, sheet_a: makeSheet('A', { batchSize: 20, updateFrequency: 1 }), sheet_c: sheetC };
    host.template = JSON.stringify(nextTpl);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const applied = await applyChatTemplateSnapshotWithReconciliation_ACU(nextTpl as any);
    expect(applied.saved).toBe(true);
    await cold();

    runtime.settings_ACU.manualUpdateBatchSize = 20;
    runtime.settings_ACU.manualUpdateContextDepth = 160;
    const requestedBatches: string[][] = [];
    host.respond.mockImplementation(async (input: any, _unused: any, reqOpts: any) => {
      const targetKeys: string[] = reqOpts?.targetSheetKeys || ['sheet_c'];
      const floors: string[] = input?.floors || [];
      requestedBatches.push(floors);
      const last = floors[floors.length - 1] || 'X';
      const lines = targetKeys.map(k => {
        const idx = k === 'sheet_a' ? 0 : 1;
        return mode === 'sqlite'
          ? `INSERT INTO ${k}(name) VALUES('${k}_${last}');`
          : `insertRow(${idx},{"0":"${k}_${last}"})`;
      });
      return `<tableEdit><!--\n${lines.join('\n')}\n--></tableEdit>`;
    });

    // 追平 sheet_c：1-100（5 批更正并在 100 楼合并）+ 101-159（3 批）+ 160（表引入边界 1 批）= 9 批
    const catchUp = await orchestrateManualCatchUp_ACU(['sheet_c'], () => refresh(false));
    expect(catchUp.success, catchUp.error).toBe(true);
    expect(requestedBatches.length).toBe(9);
    // 第 100 楼（index=99）存档合并后无残留更正，包含前 5 批合并结果
    expect(frameAt(99)?.logEntries?.filter((e: any) => e.ownerMessageIndex !== undefined)).toEqual([]);
    expect(rowNames(frameAt(99)?.checkpoint?.data?.sheet_c)).toEqual([
      'sheet_c_F20', 'sheet_c_F40', 'sheet_c_F60', 'sheet_c_F80', 'sheet_c_F100',
    ]);
    // 第 120/140/159/160 楼（index=119/139/158/159）为普通帧（无 ownerMessageIndex）
    for (const idx of [119, 139, 158, 159]) {
      expect(frameAt(idx)?.logEntries?.length).toBeGreaterThan(0);
      expect(frameAt(idx)?.logEntries?.[0]?.ownerMessageIndex).toBeUndefined();
    }
    const afterCatchUp = await cold();
    expect(rowNames(afterCatchUp.sheet_a)).toEqual(['A_base']);
    expect(rowNames(afterCatchUp.sheet_c)).toEqual([
      'sheet_c_F20', 'sheet_c_F40', 'sheet_c_F60', 'sheet_c_F80',
      'sheet_c_F100', 'sheet_c_F120', 'sheet_c_F140', 'sheet_c_F159', 'sheet_c_F160',
    ]);
    expect(resolveTableHistoryStateFromChat_ACU(host.chat, {
      sheetKey: 'sheet_c', isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
    }).lastCompletedAiFloor).toBe(160);

    // 跨存档手动重填 sheet_c（最近 160 楼）：第 1-100 楼更正并在第 100 楼合并，101-160 正常写入
    const refillRes = await orchestrateManualUpdate_ACU(['sheet_c'], processUpdates_ACU, () => refresh(false), {
      clearBeforeUpdate: true,
    });
    expect(refillRes.success, refillRes.error).toBe(true);
    const afterRefill = await cold();
    expect(rowNames(afterRefill.sheet_a)).toEqual(['A_base']);
    expect(rowNames(afterRefill.sheet_c)).toEqual([
      'sheet_c_F20', 'sheet_c_F40', 'sheet_c_F60', 'sheet_c_F80',
      'sheet_c_F100', 'sheet_c_F120', 'sheet_c_F140', 'sheet_c_F160',
    ]);
    expect(frameAt(99)?.logEntries?.filter((e: any) => e.ownerMessageIndex !== undefined)).toEqual([]);

    // 新增第 161 楼，普通自动填表推进 sheet_c（不报错、不丢原数据）
    host.chat.push({ is_user: false, mes: 'F161', swipes: ['F161'], swipe_id: 0 });
    writeDisk();
    await cold();
    const autoRes = await runAuto();
    expect(autoRes.success, autoRes.errors?.join(';')).toBe(true);
    const afterAuto = await cold();
    expect(rowNames(afterAuto.sheet_c)).toContain('sheet_c_F161');
    expect(rowNames(afterAuto.sheet_c)).toContain('sheet_c_F20');
  });

  it('C-2 填表预览分组数量：存在跨存档待填表时 auto / manual_refill / manual_catch_up 分组与 main 一致', async () => {
    const tpl = baseTemplate();
    const fullData = {
      mate: tpl.mate,
      sheet_a: makeSheet('A', { rows: [['row_id', '名称'], ['1', 'A1']] }),
      sheet_b: makeSheet('B'),
    };
    host.chat = Array.from({ length: 6 }, (_, i) => ({
      is_user: false,
      mes: `M${i + 1}`,
      swipes: [`M${i + 1}`],
      swipe_id: 0,
    }));
    host.template = JSON.stringify(tpl);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const cp = buildCanonicalFullCheckpoint_ACU({
      createdAt: 1000,
      reason: 'init',
      data: fullData as any,
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 4 } },
      event: { filledSheetKeys: ['sheet_a'], changedSheetKeys: ['sheet_a'], groupKeys: [] },
      context: { messageIndex: 3, aiFloor: 4, isolationKey: '', reason: 'init' },
    });
    if (!cp.checkpoint) throw new Error(cp.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 3, isolationKey: '', checkpoint: cp.checkpoint });
    writeDisk();
    await cold();
    // 初始化聊天的模板引导数据，模拟真实已有表格引导的聊天
    const initScope = await applyChatTemplateSnapshotWithReconciliation_ACU(tpl as any);
    expect(initScope.saved).toBe(true);
    await cold();

    // 禁用与只读预览互斥的开关并切到经典填表模式，确保走真实预览门与规划路径
    const prevFillModePref = globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU];
    globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU] = { selectedMode: 'classic' };
    Object.assign(runtime.settings_ACU, {
      continuationPageEnabled: false,
      worldSimulationPageEnabled: false,
      contentOptimizationSettings: { enabled: false },
    });
    try {
      // buildAutoUpdatePlan_ACU：sheet_a（groupId=1）待填 [4,5]，sheet_b（groupId=2）待填 [4,5]，共 2 组
      const autoPlan = buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, '');
      expect(Object.keys(autoPlan.updateGroups).length).toBe(2);

      const catchUpPlan = await prepareManualCatchUpPlan_ACU(['sheet_a', 'sheet_b']);
      expect(catchUpPlan.success).toBe(true);
      expect(catchUpPlan.plan?.waves.length).toBeGreaterThan(0);

      const autoPreview = await previewTableFillPrompt_ACU({ scenario: 'auto' });
      expect(autoPreview.scenario).toBe('auto');
      expect(autoPreview.targetSheetKeys).toEqual(['sheet_a']);

      const refillPreview = await previewTableFillPrompt_ACU({ scenario: 'manual_refill', targetSheetKeys: ['sheet_b'] });
      expect(refillPreview.scenario).toBe('manual_refill');
      expect(refillPreview.targetSheetKeys).toEqual(['sheet_b']);

      const catchUpPreview = await previewTableFillPrompt_ACU({ scenario: 'manual_catch_up', targetSheetKeys: ['sheet_b'] });
      expect(catchUpPreview.scenario).toBe('manual_catch_up');
      expect(catchUpPreview.targetSheetKeys).toEqual(['sheet_b']);
    } finally {
      if (prevFillModePref === undefined) delete globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU];
      else globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU] = prevFillModePref;
    }
  });
});
