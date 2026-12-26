import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveErrorTextHint } from '../../src/presentation-v2/composables/log-error-hints';
import { prepareAIInput_ACU } from '../../src/service/ai/prompt-builder/prompt-prepare';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { disposeStorageProvider } from '../../src/service/table/table-storage-strategy';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { rebindSheetKeysThroughTableAliasesDetailed_ACU } from '../../src/shared/sql-read-resolver';
const host = vi.hoisted(() => ({ chat: [] as any[], id: 'identity-messages', template: '', save: vi.fn() }));
vi.mock('../../src/shared/host-api', async original => ({
  ...(await original<typeof import('../../src/shared/host-api')>()),
  SillyTavern_API_ACU: { getCurrentChatId: () => host.id, chatId: host.id },
}));
vi.mock('../../src/data/gateways/chat-gateway', async original => ({
  ...(await original<typeof import('../../src/data/gateways/chat-gateway')>()),
  getChatArray_ACU: () => host.chat,
  getCurrentChatId_ACU: () => host.id,
  saveChatToHostStrict_ACU: host.save,
  saveChatToHost_ACU: host.save,
}));
vi.mock('../../src/data/repositories/profile-repo', async original => ({
  ...(await original<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));

function table(uid: string, name: string, tableAliases: string[] = []) {
  return {
    uid, name, content: [['row_id', 'item']], updateConfig: {}, exportConfig: {}, orderNo: 0,
    sourceData: { tableAliases, ddl: `CREATE TABLE ${uid} (row_id INTEGER PRIMARY KEY, item TEXT);` },
  };
}

function checkMessage(message: string, id: string, ...labels: string[]) {
  expect(message).not.toMatch(/重绑定|物理表|基底|别名证据|终止|已损坏/);
  for (const label of labels) expect(message).toContain(label);
  expect(resolveErrorTextHint(message).id).toBe(id);
}

describe.each(['native', 'sqlite'] as const)('表格对应失败 (%s)', mode => {
  beforeEach(() => {
    host.chat = [{ is_user: false, mes: '初始数据' }];
    host.save.mockReset();
    runtime.settings_ACU.storageMode = mode;
    runtime.settings_ACU.dataIsolationEnabled = false;
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    clearLiveReplayCache_ACU();
  });
  afterEach(() => disposeStorageProvider());

  // 两种模式共用相同的匹配入口；原生表不依赖建表语句。
  function failure(keys: string[], source: Record<string, any>, target: Record<string, any> | null, reason?: string) {
    if (mode === 'native') {
      for (const entry of [...Object.values(source), ...Object.values(target || {})]) delete entry.sourceData.ddl;
    }
    try {
      rebindSheetKeysThroughTableAliasesDetailed_ACU(keys, source, target, { collectUnmatchedTarget: true });
    } catch (error: any) {
      if (reason) expect(error.reason).toBe(reason);
      return String(error.message);
    }
    throw new Error('应当拦截');
  }

  it('同一个名称指向的全部表都可见', () => {
    const targets = {
      sheet_a: table('sheet_a', '人物表', ['角色']),
      sheet_b: table('sheet_b', '队友表', ['角色']),
      sheet_c: table('sheet_c', '敌人表', ['角色']),
    };
    const message = failure(['角色'], {}, targets, 'target_alias_ambiguous');
    checkMessage(message, 'identity-conflict', '无法区分', '角色', '人物表', '队友表', '敌人表');
    expect(message).not.toContain('sheet_');
    checkMessage(failure(['角色'], targets, {}, 'source_alias_ambiguous'), 'identity-conflict', '角色', '人物表', '队友表', '敌人表');
  });

  it('两张原表对应同一张表时显示两张原表和目标表', () => {
    const source = { sheet_a: table('sheet_a', '旧表甲'), sheet_b: table('sheet_b', '旧表乙') };
    const target = { sheet_c: table('sheet_c', '新表', ['sheet_a', 'sheet_b']) };
    const message = failure(['sheet_a', 'sheet_b'], source, target, 'many_to_one_conflict');
    checkMessage(message, 'identity-conflict', '无法区分', '新表', '旧表甲', '旧表乙');
    expect(message).not.toContain('sheet_');
  });

  it('读不出当前表格数据时不推断冲突或损坏', () => {
    const message = failure(['sheet_a'], { sheet_a: table('sheet_a', '人物表') }, null, 'target_unavailable');
    checkMessage(message, 'identity-unreadable', '读不出', '人物表');
    expect(message).not.toMatch(/损坏|冲突|sheet_a/);
  });

  it('两边都没有登记的名称仍拦截，不误报历史楼层缺表', () => {
    const message = failure(['失踪表'], {}, {}, 'source_alias_unresolved');
    checkMessage(message, 'identity-missing', '找不到', '失踪表');
    expect(message).not.toMatch(/楼层|冲突|损坏/);
  });

  it('同名表在登记前就发生冲突时显示两个表键', () => {
    const target = { sheet_a: table('sheet_a', '人物表'), sheet_b: table('sheet_b', '人物表') };
    checkMessage(failure(['人物表'], {}, target), 'identity-conflict', '无法区分', '人物表', 'sheet_a', 'sheet_b');
  });

  it.each([
    {
      title: '名称和原表键分别对应不同表',
      baseline: { sheet_a: table('sheet_a', '主角'), sheet_b: table('sheet_b', '队友') },
      template: { sheet_a: table('sheet_a', '队友') }, labels: ['主角', '队友'],
    },
    {
      title: '历史名称同时对应多张原表',
      baseline: { sheet_a: table('sheet_a', '主角', ['人物']), sheet_b: table('sheet_b', '队友') },
      template: { sheet_c: table('sheet_c', '人物', ['队友']) }, labels: ['人物', '主角', '队友'],
    },
    {
      title: '多张模板表认领同一张原表',
      baseline: { sheet_a: table('sheet_a', '人物', ['主角', '队友']) },
      template: { sheet_b: table('sheet_b', '主角'), sheet_c: table('sheet_c', '队友') }, labels: ['人物', '主角', '队友'],
    },
  ])('换模板：$title，未写入', async ({ baseline, template, labels }) => {
    const mate = { type: 'chatSheets', version: 1 };
    const data = { mate, ...baseline };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    data.sheet_a.content.push(['1', '原数据']);
    const root = buildCanonicalFullCheckpoint_ACU({ data, reason: 'init', createdAt: Date.now() });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 0, isolationKey: '', checkpoint: root.checkpoint });
    runtime._set_currentJsonTableData_ACU(data);
    const before = structuredClone(host.chat);
    const result = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({ mate, ...template }), {
      presetName: '测试', dataMode: 'seed', destructiveChangeConfirmed: true,
    });
    expect(result.saved).toBe(false);
    expect(host.save).not.toHaveBeenCalled();
    expect(host.chat).toEqual(before);
    checkMessage(result.error || '', 'identity-conflict', '无法区分', '请', ...labels);
  });
});

it('SQLite 准备填表遇到同名表：保留不可重试标记并显示候选表键', async () => {
  runtime.settings_ACU.storageMode = 'sqlite';
  const tableData = { sheet_a: table('sheet_a', '人物表'), sheet_b: table('sheet_b', '人物表') };
  const result = await prepareAIInput_ACU([], 'standard', null, { tableData, isolatedSnapshot: true, templateScope: null });
  expect(result).toMatchObject({ ok: false, retryable: false, failureCode: 'authored_table_name_conflict' });
  checkMessage(result.message, 'identity-conflict', '无法区分', '人物表', 'sheet_a', 'sheet_b');
});
