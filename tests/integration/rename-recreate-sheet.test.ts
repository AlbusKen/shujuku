// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useToastStore } from '../../src/presentation-v2/stores/toast-store';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'rename-recreate', template: '' }));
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
vi.mock('../../src/service/worldbook/pipeline', async original => ({
  ...(await original<typeof import('../../src/service/worldbook/pipeline')>()),
  loadAllChatMessages_ACU: async () => host.chat,
  refreshMergedDataAndNotify_ACU: vi.fn().mockResolvedValue(undefined),
}));

async function replay() {
  clearLiveReplayCache_ACU();
  const result = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false, backgroundFixation: 'skip',
  });
  expect(result).not.toBeNull();
  return result!.data;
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

describe.each(['native', 'sqlite'] as const)('编辑器改名再新建同名表 (%s)', mode => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    host.chat = [{ is_user: false, mes: '初始数据' }];
    host.template = '';
    runtime.settings_ACU.storageMode = mode;
    runtime.settings_ACU.dataIsolationEnabled = false;
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    clearLiveReplayCache_ACU();
  });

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

  it.each(['分两次保存', '同一次保存'])('%s，冷回放仍按键保留各自名称和数据', async scenario => {
    const original = await openOriginalSheet();
    useVisualizerConfigEditing().renameSheet('B');
    if (scenario === '分两次保存') {
      await save();
      expect((await replay())[original].sourceData.tableAliases).toContain('A');
    }
    useVisualizerData().addSheet('A');
    const added = useVisualizerStore().currentSheetKey!;
    expect(added).not.toBe(original);
    await save();
    const data = await replay();
    expect(Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith('sheet_'))
      .map(([key, sheet]) => [key, { name: sheet.name, rows: sheet.content.slice(1) }]))).toEqual({
      [original]: { name: 'B', rows: [oldRow] },
      [added]: { name: 'A', rows: [] },
    });
  });
});
