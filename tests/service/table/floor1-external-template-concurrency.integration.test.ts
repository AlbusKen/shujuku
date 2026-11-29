import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  saveChat: vi.fn().mockResolvedValue(undefined),
  saveChatStrict: vi.fn().mockResolvedValue(undefined),
  settings: {
    storageMode: 'native',
    autoUpdateEnabled: true,
    autoUpdateFrequency: 1,
    autoUpdateThreshold: 3,
    autoUpdateTokenThreshold: 0,
    skipUpdateFloors: 0,
    updateBatchSize: 3,
    maxConcurrentGroups: 1,
    tableMaxRetries: 1,
    dataIsolationEnabled: false,
    dataIsolationCode: '',
    silentModeEnabled: true,
    discardUnauthorizedTableEditsEnabled: true,
  } as any,
  chatIdentifier: 'floor1-concurrency',
  aiCallHook: null as null | ((opts: any, dynamicContent: any) => Promise<string>),
  globalTemplateStr: '',
}));

vi.mock('../../../src/shared/host-api', () => ({
  SillyTavern_API_ACU: {
    get chat() { return mocks.chat; },
    get chatMetadata() { return mocks.chatMetadata; },
    get chatId() { return mocks.chatIdentifier; },
    saveChat: mocks.saveChat,
    saveMetadata: mocks.saveChat,
  },
  TavernHelper_API_ACU: {
    getLorebookEntries: vi.fn(async () => []),
    getWorldbookNames: vi.fn(async () => []),
    getCharWorldbookNames: vi.fn(() => ({ primary: null, additional: [] })),
    getCurrentCharPrimaryLorebook: vi.fn(async () => null),
  },
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: vi.fn(() => mocks.chat),
  getChatLength_ACU: vi.fn(() => mocks.chat.length),
  getChatMessages_ACU: vi.fn(async () => mocks.chat.map((m, idx) => ({ id: idx, is_user: m.is_user, message: m.mes }))),
  saveChatToHost_ACU: mocks.saveChat,
  saveChatToHostCoalesced_ACU: mocks.saveChat,
  openChatSaveCoalescing_ACU: vi.fn(),
  closeChatSaveCoalescing_ACU: vi.fn(),
  forceFlushChatSave_ACU: vi.fn(async () => {}),
  saveChatToHostStrict_ACU: mocks.saveChatStrict,
  registerPostChatSaveListener_ACU: vi.fn(),
}));

vi.mock('../../../src/data/repositories/profile-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/repositories/profile-repo')>();
  return {
    ...actual,
    readProfileTemplateFromStorage_ACU: vi.fn(() => mocks.globalTemplateStr),
    saveProfileTemplateToStorage_ACU: vi.fn((str: string) => { mocks.globalTemplateStr = str; }),
  };
});

vi.mock('../../../src/data/storage/chat-history', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/storage/chat-history')>();
  return {
    ...actual,
    getActiveChatStorageIdentity_ACU: vi.fn(() => mocks.chatIdentifier),
  };
});

vi.mock('../../../src/data/gateways/character-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/gateways/character-gateway')>();
  return {
    ...actual,
    getCurrentCharacterWorldbookBinding_ACU: vi.fn(async () => ({ primary: null, additional: [], orderedNames: [], apiSource: 'getCharWorldbookNames' })),
  };
});

vi.mock('../../../src/service/worldbook/pipeline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/worldbook/pipeline')>();
  return {
    ...actual,
    deleteAllGeneratedEntries_ACU: vi.fn(async () => {}),
    loadAllChatMessages_ACU: vi.fn(async () => {}),
    updateReadableLorebookEntry_ACU: vi.fn(async () => {}),
    getCombinedWorldbookContent_ACU: vi.fn(async () => ''),
  };
});

vi.mock('../../../src/service/ai/prompt-builder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/ai/prompt-builder')>();
  return {
    ...actual,
    callCustomOpenAI_ACU: vi.fn(async (dyn: any, _abort: any, opts: any) => {
      if (mocks.aiCallHook) return await mocks.aiCallHook(opts, dyn);
      if (mocks.settings.storageMode === 'sqlite') {
        return `<tableEdit>
INSERT INTO sheet_zhu_jue_xin_xi_biao (name, identity_text) VALUES ('阿不思', '法师');
INSERT INTO sheet_zhong_yao_jue_se_biao (name, role_type) VALUES ('林小雨', '同伴');
</tableEdit>`;
      }
      return `<tableEdit>
<!--
insertRow(1, {"0": "阿不思", "1": "法师"})
insertRow(2, {"0": "林小雨", "1": "同伴"})
-->
</tableEdit>`;
    }),
  };
});

import {
  settings_ACU,
  _set_currentChatFileIdentifier_ACU,
  currentJsonTableData_ACU,
} from '../../../src/service/runtime/state-manager';
import { _set_TABLE_TEMPLATE_ACU } from '../../../src/shared/defaults-json.js';
import {
  disposeStorageProvider,
  initStorageProvider,
  reloadStorageProvider,
} from '../../../src/service/table/table-storage-strategy';
import { applyTemplateScopeForCurrentChat_ACU } from '../../../src/service/settings/settings-service';
import { ensureInitialSeedCheckpoint_ACU } from '../../../src/service/runtime/helpers-data-merge';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../../src/service/table/update-scheduler';
import {
  processUpdatesBatch_ACU,
  executeCardUpdateCore_ACU,
  processGroupedRuntimeChunk_ACU,
  executeAutoFillStagingGroups_ACU,
} from '../../../src/service/table/update-orchestrator';
import { resolveTableHistoryStatesFromChat_ACU } from '../../../src/service/table/table-history';
import { createTableCrudApi } from '../../../src/presentation/bootstrap/api-groups/table-crud-api';
import { createTemplatePresetApi } from '../../../src/presentation/bootstrap/api-groups/template-preset-api';
import { getSortedSheetKeys_ACU } from '../../../src/service/template/chat-scope';
import { refreshMergedDataAndNotify_ACU } from '../../../src/service/worldbook/pipeline';
import { isSqliteMode } from '../../../src/service/table/storage-mode';

function buildFixtureTemplate() {
  return {
    mate: { type: 'chatSheets', version: 2, updateConfigUiSentinel: -1 },
    sheet_chang_jing_di_dian_biao: {
      uid: 'sheet_chang_jing_di_dian_biao',
      name: '场景地点表',
      sourceData: {
        note: '场景地点',
        ddl: 'CREATE TABLE chang_jing_di_dian_biao (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  location_name TEXT NOT NULL UNIQUE -- 地点名称\n);',
      },
      content: [['row_id', '地点名称']],
      updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, groupId: -1 },
      exportConfig: { enabled: false },
      orderNo: 0,
    },
    sheet_zhu_jue_xin_xi_biao: {
      uid: 'sheet_zhu_jue_xin_xi_biao',
      name: '主角信息表',
      sourceData: {
        note: '主角信息',
        ddl: 'CREATE TABLE zhu_jue_xin_xi_biao (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT NOT NULL, -- 姓名\n  identity_text TEXT -- 身份\n);',
      },
      content: [['row_id', '姓名', '身份']],
      updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, groupId: -1 },
      exportConfig: { enabled: false },
      orderNo: 1,
    },
    sheet_zhong_yao_jue_se_biao: {
      uid: 'sheet_zhong_yao_jue_se_biao',
      name: '重要角色表',
      sourceData: {
        note: '重要角色',
        ddl: 'CREATE TABLE zhong_yao_jue_se_biao (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT NOT NULL, -- 姓名\n  role_type TEXT -- 类型\n);',
      },
      content: [['row_id', '姓名', '类型']],
      updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, groupId: -1 },
      exportConfig: { enabled: false },
      orderNo: 2,
    },
    sheet_wu_pin_biao: {
      uid: 'sheet_wu_pin_biao',
      name: '物品表',
      sourceData: {
        note: '背包物品',
        ddl: 'CREATE TABLE wu_pin_biao (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  item_name TEXT NOT NULL UNIQUE, -- 物品名称\n  quantity INTEGER NOT NULL DEFAULT 1 -- 数量\n);',
      },
      content: [['row_id', '物品名称', '数量']],
      updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, groupId: -1 },
      exportConfig: { enabled: false },
      orderNo: 3,
    },
    sheet_cai_yi_ji_neng_biao: {
      uid: 'sheet_cai_yi_ji_neng_biao',
      name: '才艺技能表',
      sourceData: {
        note: '外部维护技能表',
        ddl: 'CREATE TABLE cai_yi_ji_neng_biao (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  role_name TEXT NOT NULL, -- 角色姓名\n  skill_name TEXT NOT NULL, -- 技能\n  skill_value TEXT -- 数值\n);',
      },
      content: [['row_id', '角色姓名', '技能', '数值']],
      updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: 0, batchSize: -1, skipFloors: -1 },
      exportConfig: { enabled: false },
      orderNo: 4,
    },
  };
}

function makeExternalSheet(uid: string, name: string, columns: string[], orderNo: number) {
  return {
    uid,
    name,
    sourceData: {
      note: `${name}，由外部扩展维护。`,
      initNode: '禁止。',
      deleteNode: '禁止。',
      updateNode: '禁止。',
      insertNode: '禁止。',
    },
    content: [['row_id', ...columns]],
    updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: 0, batchSize: -1, skipFloors: -1 },
    exportConfig: { enabled: false, injectIntoWorldbook: false },
    orderNo,
  };
}

function appendDdlCol(ddl: string, sqlCol: string, header: string) {
  const closeIdx = ddl.lastIndexOf(')');
  const before = ddl.slice(0, closeIdx);
  const after = ddl.slice(closeIdx);
  const lines = before.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim()) {
      const commentIdx = lines[i].indexOf('--');
      if (commentIdx >= 0) {
        lines[i] = `${lines[i].slice(0, commentIdx).trimEnd()}, ${lines[i].slice(commentIdx)}`;
      } else {
        lines[i] = `${lines[i].trimEnd()},`;
      }
      break;
    }
  }
  return `${lines.join('\n')}\n  ${sqlCol} TEXT -- ${header}\n${after}`;
}

async function runAutoFillPlan(settingsObj: any) {
  const plan = buildAutoUpdatePlan_ACU(mocks.chat, currentJsonTableData_ACU!, settingsObj, '');
  const useGrouped = !isSqliteMode();
  const result = await executeAutoUpdatePlan_ACU(
    plan,
    settingsObj,
    () => {},
    {
      processUpdates: async (indices, mode, options) => processUpdatesBatch_ACU(
        indices,
        mode,
        options,
        async (messagesToUse, saveTargetIndex, updateMode, isSilentMode, targetSheetKeys, requestOptions, progressContext, abortController) => (
          executeCardUpdateCore_ACU(
            messagesToUse,
            saveTargetIndex,
            false,
            updateMode,
            isSilentMode,
            targetSheetKeys,
            requestOptions,
            abortController || new AbortController(),
            progressContext,
          )
        ),
      ),
      ...(useGrouped ? {
        processGroupedUpdates: async (groups, mode, options) => processGroupedRuntimeChunk_ACU(groups, mode, options),
      } : {}),
      processStagingGroupedUpdates: async (groups, mode, options) => executeAutoFillStagingGroups_ACU(groups, mode, {
        ...options,
        boundary: {
          fullCheckpointIndices: plan.boundary?.fullCheckpointIndices || [],
          requiresBoundaryStaging: plan.boundary?.requiresBoundaryStaging || false,
        },
      }),
      refreshData: async () => ({}),
      loadAllChatMessages: async () => {},
      purgeOldLayerData: async () => {},
    },
  );
  return { plan, result };
}

describe('Floor-1 auto-fill concurrency with external template & CRUD writes (IGS)', () => {
  let crudApi: ReturnType<typeof createTableCrudApi>;
  let templateApi: ReturnType<typeof createTemplatePresetApi>;

  async function initChat(storageMode: 'native' | 'sqlite') {
    mocks.chat.length = 0;
    for (const k of Object.keys(mocks.chatMetadata)) delete mocks.chatMetadata[k];
    mocks.settings.storageMode = storageMode;
    Object.assign(settings_ACU, mocks.settings);
    mocks.chatIdentifier = `floor1-concurrency-${storageMode}-${Math.random().toString(36).slice(2, 8)}`;
    _set_currentChatFileIdentifier_ACU(mocks.chatIdentifier);
    mocks.globalTemplateStr = JSON.stringify(buildFixtureTemplate());
    _set_TABLE_TEMPLATE_ACU(mocks.globalTemplateStr);
    mocks.aiCallHook = null;

    disposeStorageProvider();
    mocks.chat.push({ is_user: false, mes: '开场白：阿不思在雪山醒来，遇见林小雨。' });
    applyTemplateScopeForCurrentChat_ACU();
    await initStorageProvider();

    const apiCtx: any = { getApi: () => ({ ...crudApi, ...templateApi, _notifyTableUpdate: () => {} }) };
    crudApi = createTableCrudApi(apiCtx);
    templateApi = createTemplatePresetApi(apiCtx);
  }

  async function runExternalOnboarding() {
    let tpl = JSON.parse(JSON.stringify(templateApi.getTableTemplate({ scope: 'chat' })));
    tpl.sheet_igsstore = makeExternalSheet('sheet_igsstore', 'IGS·存储', ['记录ID', '载荷JSON'], Object.keys(tpl).length);
    const imp1 = await templateApi.importTemplateFromData(tpl, { scope: 'chat', dataMode: 'seed' });
    expect(imp1.success).toBe(true);

    const ins1 = await crudApi.insertRow({
      tableName: 'IGS·存储',
      data: { 记录ID: 'layout-v2', 载荷JSON: '{"v":2}' },
      skipNotify: true,
      skipRefresh: true,
    });
    expect(ins1).toBeGreaterThan(0);

    tpl = JSON.parse(JSON.stringify(templateApi.getTableTemplate({ scope: 'chat' })));
    tpl.sheet_igsstatlog = makeExternalSheet('sheet_igsstatlog', 'IGS数值·日志', ['记录ID', '载荷JSON'], Object.keys(tpl).length);
    const imp2 = await templateApi.importTemplateFromData(tpl, { scope: 'chat', dataMode: 'seed' });
    expect(imp2.success).toBe(true);

    const ins2 = await crudApi.insertRow({
      tableName: 'IGS数值·日志',
      data: { 记录ID: 'stat-1', 载荷JSON: '{"hp":55}' },
      skipNotify: true,
      skipRefresh: true,
    });
    expect(ins2).toBeGreaterThan(0);

    const ins3 = await crudApi.insertRow({
      tableName: '才艺技能表',
      data: { 角色姓名: '阿不思', 技能: '力量', 数值: '12' },
      skipNotify: true,
      skipRefresh: true,
    });
    expect(ins3).toBeGreaterThan(0);

    tpl = JSON.parse(JSON.stringify(templateApi.getTableTemplate({ scope: 'chat' })));
    const invKey = Object.keys(tpl).find(k => k.startsWith('sheet_') && tpl[k]?.name === '物品表')!;
    tpl[invKey].content[0] = [...tpl[invKey].content[0], '类别'];
    tpl[invKey].sourceData.ddl = appendDdlCol(tpl[invKey].sourceData.ddl, 'lei_bie', '类别');
    tpl[invKey].updateConfig = { ...tpl[invKey].updateConfig, updateFrequency: 0 };
    tpl.sheet_igscbgear = makeExternalSheet('sheet_igscbgear', 'IGS战斗·装配', ['物品名称', '定义JSON'], Object.keys(tpl).length);
    const impInv = await templateApi.importTemplateFromData(tpl, { scope: 'chat', dataMode: 'seed' });
    expect(impInv.success).toBe(true);

    await refreshMergedDataAndNotify_ACU();
  }

  it('native 模式下连续外部模板导入不对未改动的普通表产生虚假 DDL sheet_rebase', async () => {
    await initChat('native');
    mocks.chat.push({ is_user: true, mes: '开始冒险' });
    mocks.chat.push({ is_user: false, mes: '阿不思走向林小雨。' });

    await runExternalOnboarding();

    const frame = mocks.chat[2]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
    const timelineEvents = frame?.sheetTimelineEvents || [];
    const spuriousNormalRebases = timelineEvents.filter((event: any) =>
      event?.checkpoint?.timeline?.kind === 'sheet_rebase'
      && ['sheet_chang_jing_di_dian_biao', 'sheet_zhu_jue_xin_xi_biao', 'sheet_zhong_yao_jue_se_biao'].includes(event?.checkpoint?.sheetKey),
    );
    expect(spuriousNormalRebases).toEqual([]);
  });

  for (const mode of ['native', 'sqlite'] as const) {
    it(`${mode} 模式：一楼填表调用 AI 期间并发执行外部建表与写行（无 chat[0] 锚点），双方数据均保留且一楼正常标记已更新`, async () => {
      await initChat(mode);
      mocks.chat.push({ is_user: true, mes: '开始冒险' });
      mocks.chat.push({ is_user: false, mes: '阿不思走向林小雨。' });

      let injected = false;
      mocks.aiCallHook = async () => {
        if (!injected) {
          injected = true;
          await runExternalOnboarding();
        }
        return mode === 'sqlite'
          ? `<tableEdit>\nINSERT INTO sheet_zhu_jue_xin_xi_biao (name, identity_text) VALUES ('阿不思', '法师');\n</tableEdit>`
          : `<tableEdit>\n<!--\ninsertRow(1, {"0": "阿不思", "1": "法师"})\n-->\n</tableEdit>`;
      };

      const { result } = await runAutoFillPlan(settings_ACU);
      await refreshMergedDataAndNotify_ACU();

      expect(result.success).toBe(true);
      expect(result.errors).toEqual([]);
      expect(currentJsonTableData_ACU?.sheet_zhu_jue_xin_xi_biao?.content?.length).toBe(2);
      expect(currentJsonTableData_ACU?.sheet_igs_cun_chu?.content?.length).toBe(2);
      expect(currentJsonTableData_ACU?.sheet_igs_shu_zhi_ri_zhi?.content?.length).toBe(2);
      expect(currentJsonTableData_ACU?.sheet_cai_yi_ji_neng_biao?.content?.length).toBe(2);
      expect(currentJsonTableData_ACU?.sheet_wu_pin_biao?.content?.[0]).toContain('类别');

      const keys = getSortedSheetKeys_ACU(currentJsonTableData_ACU!);
      const hist = resolveTableHistoryStatesFromChat_ACU(
        mocks.chat,
        keys.map(k => ({ sheetKey: k, isSummaryTable: false, isolationKey: '', settings: settings_ACU })),
      );
      expect(hist.get('sheet_zhu_jue_xin_xi_biao')?.hasTrackedUpdate).toBe(true);
      expect(hist.get('sheet_chang_jing_di_dian_biao')?.hasTrackedUpdate).toBe(true);
    });

    it(`${mode} 模式：chat[0] 已有 header-only init checkpoint 时并发外部建表与写行，一楼正常填表且新列/新表在重载后不丢失`, async () => {
      await initChat(mode);
      mocks.chat.push({ is_user: true, mes: '开始冒险' });
      const seedRes = await ensureInitialSeedCheckpoint_ACU({
        reason: 'generation_after_commands_before_ai',
        allowPendingFirstUserMessage: true,
      });
      if ((seedRes as any)?.success && isSqliteMode()) await reloadStorageProvider();
      mocks.chat.push({ is_user: false, mes: '阿不思走向林小雨。' });

      let injected = false;
      mocks.aiCallHook = async () => {
        if (!injected) {
          injected = true;
          await runExternalOnboarding();
        }
        return mode === 'sqlite'
          ? `<tableEdit>\nINSERT INTO sheet_zhu_jue_xin_xi_biao (name, identity_text) VALUES ('阿不思', '法师');\n</tableEdit>`
          : `<tableEdit>\n<!--\ninsertRow(1, {"0": "阿不思", "1": "法师"})\n-->\n</tableEdit>`;
      };

      const { result } = await runAutoFillPlan(settings_ACU);
      await reloadStorageProvider();
      await refreshMergedDataAndNotify_ACU();

      expect(result.success).toBe(true);
      expect(currentJsonTableData_ACU?.sheet_zhu_jue_xin_xi_biao?.content?.length).toBe(2);
      expect(currentJsonTableData_ACU?.sheet_igs_cun_chu?.content?.length).toBe(2);
      expect(currentJsonTableData_ACU?.sheet_igs_shu_zhi_ri_zhi?.content?.length).toBe(2);
      expect(currentJsonTableData_ACU?.sheet_cai_yi_ji_neng_biao?.content?.length).toBe(2);
      expect(currentJsonTableData_ACU?.sheet_wu_pin_biao?.content?.[0]).toContain('类别');
    });
  }

  it('native 模式：一楼首次填表期间外部向非目标表（updateFrequency=0）插行时不会被陈旧 sheet_replace 覆盖', async () => {
    await initChat('native');
    await runExternalOnboarding();
    mocks.chat.push({ is_user: true, mes: '继续前进' });
    mocks.chat.push({ is_user: false, mes: '阿不思展示敏捷身手。' });

    let injected = false;
    mocks.aiCallHook = async () => {
      if (!injected) {
        injected = true;
        await crudApi.insertRow({
          tableName: '才艺技能表',
          data: { 角色姓名: '阿不思', 技能: '敏捷', 数值: '14' },
          skipNotify: true,
          skipRefresh: true,
        });
      }
      return `<tableEdit>\n<!--\ninsertRow(1, {"0": "阿不思", "1": "法师"})\n-->\n</tableEdit>`;
    };

    const { result } = await runAutoFillPlan(settings_ACU);
    await reloadStorageProvider();
    await refreshMergedDataAndNotify_ACU();

    expect(result.success).toBe(true);
    expect(currentJsonTableData_ACU?.sheet_zhu_jue_xin_xi_biao?.content?.length).toBe(2);
    expect(currentJsonTableData_ACU?.sheet_cai_yi_ji_neng_biao?.content?.length).toBe(3);
  });

  it('native 模式：若并发写入真实修改了 AI 目标表的数据行，仍拒绝提交以保护并发修改不丢失', async () => {
    await initChat('native');
    mocks.chat.push({ is_user: true, mes: '开始冒险' });
    mocks.chat.push({ is_user: false, mes: '阿不思登场。' });

    let injected = false;
    mocks.aiCallHook = async () => {
      if (!injected) {
        injected = true;
        await crudApi.insertRow({
          tableName: '主角信息表',
          data: { 姓名: '手动写入的主角', 身份: '守夜人' },
          skipNotify: true,
          skipRefresh: true,
        });
      }
      return `<tableEdit>\n<!--\ninsertRow(1, {"0": "阿不思", "1": "法师"})\n-->\n</tableEdit>`;
    };

    const { result } = await runAutoFillPlan(settings_ACU);
    expect(result.success).toBe(false);
    expect(result.errors.join('\n')).toMatch(/runtime revision conflict/i);
    expect(currentJsonTableData_ACU?.sheet_zhu_jue_xin_xi_biao?.content?.[1]).toContain('手动写入的主角');
  });

  it('sqlite 模式：chat[0] 仅含 header-only init checkpoint 时 pristine 导入新列与新表，重载后保留新结构', async () => {
    await initChat('sqlite');
    mocks.chat.push({ is_user: true, mes: '开始冒险' });
    const seedRes = await ensureInitialSeedCheckpoint_ACU({
      reason: 'generation_after_commands_before_ai',
      allowPendingFirstUserMessage: true,
    });
    expect((seedRes as any)?.success).toBe(true);
    await reloadStorageProvider();

    const tpl = JSON.parse(JSON.stringify(templateApi.getTableTemplate({ scope: 'chat' })));
    tpl.sheet_wu_pin_biao.content[0] = [...tpl.sheet_wu_pin_biao.content[0], '类别'];
    tpl.sheet_wu_pin_biao.sourceData.ddl = appendDdlCol(tpl.sheet_wu_pin_biao.sourceData.ddl, 'lei_bie', '类别');
    tpl.sheet_igscbgear = makeExternalSheet('sheet_igscbgear', 'IGS战斗·装配', ['物品名称', '定义JSON'], Object.keys(tpl).length);

    const imp = await templateApi.importTemplateFromData(tpl, { scope: 'chat', dataMode: 'seed' });
    expect(imp.success).toBe(true);

    await reloadStorageProvider();
    await refreshMergedDataAndNotify_ACU();
    expect(currentJsonTableData_ACU?.sheet_wu_pin_biao?.content?.[0]).toContain('类别');
    expect(currentJsonTableData_ACU?.sheet_igs_zhan_dou_zhuang_pei).toBeDefined();
  });
});
