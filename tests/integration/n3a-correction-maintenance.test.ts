// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import { ensureV2BoundaryCheckpointForRetainedBuffer_ACU, purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import { captureCheckpointVaultForCurrentChat_ACU, recoverLostCheckpointsAfterMessageDeletion_ACU, resetCheckpointVault_ACU } from '../../src/service/chat/checkpoint-delete-guard';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU } from '../../src/service/table/update-orchestrator';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'n3a-maintenance', template: '', respond: vi.fn(), save: vi.fn() }));
vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async (chat: any[]) => ({ floors: chat.map(m => Number(m.mes)), messages: [{ role: 'user', content: '填表' }] }),
}));
vi.mock('../../src/shared/host-api', async original => ({
  ...(await original<typeof import('../../src/shared/host-api')>()),
  SillyTavern_API_ACU: { getCurrentChatId: () => host.id, chatId: host.id },
}));
vi.mock('../../src/data/gateways/chat-gateway', async original => ({
  ...(await original<typeof import('../../src/data/gateways/chat-gateway')>()),
  getChatArray_ACU: () => host.chat, getCurrentChatId_ACU: () => host.id,
  saveChatToHostStrict_ACU: host.save, saveChatToHostCoalesced_ACU: host.save, saveChatToHost_ACU: host.save,
}));
vi.mock('../../src/data/repositories/profile-repo', async original => ({
  ...(await original<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));
vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: async () => host.chat, getCombinedWorldbookContent_ACU: async () => '',
  updateReadableLorebookEntry_ACU: async () => {}, refreshMergedDataAndNotify_ACU: async () => refresh(),
}));

const disk = `tests/integration/.n3a-maintenance-${process.pid}.json`;
const write = () => writeFileSync(disk, JSON.stringify(host.chat));
const frame = (floor: number) => host.chat[floor - 1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const progress = (sheetKey: string) => resolveTableHistoryStateFromChat_ACU(host.chat, {
  sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
}).lastCompletedAiFloor;
const rows = (n: number) => Array.from({ length: n }, (_, i) => [String(i + 1), `第${i + 1}楼`]);
function sheet(name: 'A' | 'B') {
  const uid = `sheet_${name.toLowerCase()}`;
  const orderNo = name === 'A' ? 0 : 1;
  return {
    name, uid, orderNo, content: [['row_id', '名称']],
    sourceData: { note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);` },
    updateConfig: { groupId: orderNo + 1, updateFrequency: 2, batchSize: 10, skipFloors: 0, contextDepth: 5 }, exportConfig: {},
  };
}
async function refresh() {
  clearLiveReplayCache_ACU();
  const state = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false, backgroundFixation: 'skip', skipSnapshotCache: true, compatibilityMode: 'disabled',
  });
  expect(state).not.toBeNull();
  runtime._set_currentJsonTableData_ACU(state!.data);
}

describe.each(['native', 'sqlite'] as const)('更正记录与存档维护 %s', mode => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = Array.from({ length: 160 }, (_, i) => ({ is_user: false, mes: String(i + 1) }));
    host.save.mockReset().mockImplementation(async () => write());
    host.respond.mockReset().mockImplementation(async ({ floors }) => {
      const edits = floors.map((n: number) => mode === 'sqlite'
        ? `INSERT INTO sheet_b(name) VALUES('第${n}楼');` : `insertRow(1,{"0":"第${n}楼"})`);
      return `<tableEdit><!--\n${edits.join('\n')}\n--></tableEdit>`;
    });
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, vectorMemoryEnabled: false, tableMaxRetries: 1, retainRecentLayers: 0,
      manualUpdateBatchSize: 10, manualUpdateContextDepth: 160, maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, tableApiPreset: '', tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
  });
  afterEach(() => {
    resetCheckpointVault_ACU();
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
  });

  async function cold() {
    const saves = host.save.mock.calls.length;
    disposeStorageProvider();
    host.chat = JSON.parse(readFileSync(disk, 'utf8'));
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    expect(host.save).toHaveBeenCalledTimes(saves);
    const data = runtime.currentJsonTableData_ACU!;
    return structuredClone([data.sheet_a.content, data.sheet_b.content]);
  }

  async function pauseAt20() {
    const mate = { type: 'chatSheets', version: 1 };
    const data = { mate, sheet_a: sheet('A') };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    data.sheet_a.content.push(['1', '保留']);
    const root = buildCanonicalFullCheckpoint_ACU({ data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 80 } },
    });
    if (!root.checkpoint) throw Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 99, isolationKey: '', checkpoint: root.checkpoint });
    await refresh();
    const template = JSON.stringify({ mate, sheet_a: sheet('A'), sheet_b: sheet('B') });
    const added = await applyChatTemplateSnapshotWithReconciliation_ACU(template, {
      presetName: '测试模板', dataMode: 'seed', destructiveChangeConfirmed: true,
    });
    expect(added.saved, added.error).toBe(true);
    await cold();
    const partial = await orchestrateManualUpdate_ACU(['sheet_b'], processUpdates_ACU, refresh, {
      clearBeforeUpdate: true, onProgress: e => {
        if (e.phase === 'preparing' && host.respond.mock.calls.length === 2) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    runtime._set_wasStoppedByUser_ACU(false);
    expect(partial.success).toBe(false);
    const before = await cold();
    expect(before[0].slice(1)).toEqual([['1', '保留']]);
    expect(before[1].slice(1)).toEqual(rows(20));
    expect(frame(100).logEntries).toMatchObject([{ ownerMessageIndex: 9 }, { ownerMessageIndex: 19 }]);
    expect([progress('sheet_a'), progress('sheet_b')]).toEqual([80, 20]);
    return before;
  }

  it('删存档层，后继层冷启动保留两批更正与各表原进度', async () => {
    const before = await pauseAt20();
    captureCheckpointVaultForCurrentChat_ACU();
    host.chat.splice(99, 1);
    write();
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(result.recovered, result.error).toBe(true);
    expect(await cold()).toEqual(before);
    expect(frame(159).checkpoint.kind).toBe('full');
    expect(frame(159).checkpoint.data.sheet_b.content).toEqual(before[1]);
    expect(frame(159).logEntries.filter((entry: any) => entry.ownerMessageIndex !== undefined)).toEqual([]);
    expect([progress('sheet_a'), progress('sheet_b')]).toEqual([80, 20]);
  });

  it('压缩到 141 楼，旧层降级即清除更正，不依赖后续清理', async () => {
    const before = await pauseAt20();
    runtime.settings_ACU.retainRecentLayers = 20;
    const result = await ensureV2BoundaryCheckpointForRetainedBuffer_ACU();
    expect(result, result.error).toMatchObject({ success: true, changed: true, anchorIndex: 140 });
    expect(await cold()).toEqual(before);
    expect(frame(141).checkpoint.data.sheet_b.content).toEqual(before[1]);
    expect(frame(141).logEntries).toEqual([]);
    expect(frame(100).checkpoint).toBeUndefined();
    expect(frame(100).logEntries.filter((entry: any) => entry.ownerMessageIndex !== undefined)).toEqual([]);
    expect([progress('sheet_a'), progress('sheet_b')]).toEqual([80, 20]);
    const prefix = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
      maxMessageIndex: 99, updateRuntimeState: false, compatibilityMode: 'disabled', skipSnapshotCache: true,
    });
    expect(prefix?.data.sheet_b.content).toEqual(before[1]);
  });

  it('100/160 新表追平后压缩并清掉旧层，冷读全部 160 行', async () => {
    await pauseAt20();
    const resumed = await orchestrateManualCatchUp_ACU(['sheet_b'], refresh);
    expect(resumed.success, resumed.error).toBe(true);
    const before = await cold();
    expect(before[1].slice(1)).toEqual(rows(160));
    runtime.settings_ACU.retainRecentLayers = 20;
    await purgeOldLayerData_ACU();
    expect(await cold()).toEqual(before);
    expect(frame(100)).toBeUndefined();
    expect(frame(141).checkpoint.data.sheet_b.content.slice(1)).toEqual(rows(140));
    expect([progress('sheet_a'), progress('sheet_b')]).toEqual([80, 160]);
  });
});
