import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  saveChat: vi.fn().mockResolvedValue(undefined),
  saveChatStrict: vi.fn().mockResolvedValue(undefined),
  chatIdentifier: 'k5-presave-template-and-batch-ops-chat',
  scopeContainer: null as any,
  guideContainer: null as any,
  globalTemplateStr: '{}',
  configStore: {} as Record<string, string>,
}));

vi.mock('../../src/shared/host-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/host-api')>();
  return {
    ...actual,
    SillyTavern_API_ACU: {
      getCurrentChatId: () => mocks.chatIdentifier,
      get chatId() { return mocks.chatIdentifier; },
    },
  };
});

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: vi.fn(() => mocks.chat),
  getChatLength_ACU: vi.fn(() => mocks.chat.length),
  getLastMessageIndex_ACU: vi.fn(() => mocks.chat.length - 1),
  saveChatToHost_ACU: mocks.saveChat,
  saveChatToHostCoalesced_ACU: mocks.saveChat,
  openChatSaveCoalescing_ACU: vi.fn(),
  closeChatSaveCoalescing_ACU: vi.fn(),
  forceFlushChatSave_ACU: vi.fn(async () => {}),
  saveChatToHostStrict_ACU: mocks.saveChatStrict,
  stopGeneration_ACU: vi.fn(),
  deleteLastMessage_ACU: vi.fn(),
  setChatMessages_ACU: vi.fn(),
  emitMessageUpdated_ACU: vi.fn(),
  refreshMessageBlock_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../src/data/repositories/chat-message-data-repo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/data/repositories/chat-message-data-repo')>()),
  cloneIsolatedData_ACU: vi.fn((message: any) => {
    const raw = message?.TavernDB_ACU_IsolatedData;
    if (typeof raw === 'string') {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    }
    return JSON.parse(JSON.stringify(raw || {}));
  }),
  writeMessageIdentity_ACU: vi.fn((message: any, isolationConfig: any) => {
    if (isolationConfig.enabled) message.TavernDB_ACU_Identity = isolationConfig.code;
    else delete message.TavernDB_ACU_Identity;
  }),
}));

vi.mock('../../src/shared/utils', async () => {
  const actual = await vi.importActual<any>('../../src/shared/utils');
  return {
    ...actual,
    logDebug_ACU: vi.fn(),
    logWarn_ACU: vi.fn(),
    logError_ACU: vi.fn(),
  };
});

vi.mock('../../src/data/storage/chat-history', async (importOriginal) => {
  const readScope = () => (mocks.scopeContainer ? JSON.parse(JSON.stringify(mocks.scopeContainer)) : null);
  const readGuide = () => (mocks.guideContainer ? JSON.parse(JSON.stringify(mocks.guideContainer)) : null);
  return {
    ...(await importOriginal<typeof import('../../src/data/storage/chat-history')>()),
    getActiveChatStorageIdentity_ACU: vi.fn(() => mocks.chatIdentifier),
    getChatScopedConfigContainer_ACU: vi.fn(readScope),
    peekChatScopedConfigContainer_ACU: vi.fn(readScope),
    getChatSheetGuideContainer_ACU: vi.fn(readGuide),
    peekChatSheetGuideContainer_ACU: vi.fn(readGuide),
    setChatScopedConfigContainer_ACU: vi.fn((_chat: any[], value: any) => {
      mocks.scopeContainer = value ? JSON.parse(JSON.stringify(value)) : null;
    }),
    setChatSheetGuideContainer_ACU: vi.fn((_chat: any[], value: any) => {
      mocks.guideContainer = value ? JSON.parse(JSON.stringify(value)) : null;
    }),
  };
});

vi.mock('../../src/data/repositories/profile-repo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: vi.fn(() => mocks.globalTemplateStr),
  saveCurrentProfileTemplate_ACU: vi.fn(),
}));

vi.mock('../../src/service/settings/settings-service', () => ({
  loadSettings_ACU: vi.fn(),
  saveSettings_ACU: vi.fn(),
  persistCurrentTemplatePresetName_ACU: vi.fn(),
  applyTemplateScopeForCurrentChat_ACU: vi.fn(),
  persistTavernSettings_ACU: vi.fn(),
  getConfigStorage_ACU: vi.fn(() => ({
    getItem: (key: string) => mocks.configStore[key] ?? null,
    setItem: (key: string, value: string) => { mocks.configStore[key] = value; },
  })),
  setGlobalPlotEnabled_ACU: vi.fn(),
  applyCombinedSettingsImport_ACU: vi.fn(),
  getDataIsolationHistory_ACU: vi.fn(() => []),
  removeDataIsolationHistory_ACU: vi.fn(),
  switchIsolationProfile_ACU: vi.fn(),
  setSummaryVectorIndexMode_ACU: vi.fn(),
  setZeroTkOccupyMode_ACU: vi.fn(),
}));

vi.mock('../../src/data/storage/tavern-storage', () => ({
  getConfigStorage_ACU: vi.fn(() => ({
    getItem: (key: string) => mocks.configStore[key] ?? null,
    setItem: (key: string, value: string) => { mocks.configStore[key] = value; },
    removeItem: (key: string) => { delete mocks.configStore[key]; },
  })),
}));

vi.mock('../../src/service/worldbook/pipeline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/service/worldbook/pipeline')>()),
  loadAllChatMessages_ACU: vi.fn().mockResolvedValue(undefined),
  refreshMergedDataAndNotify_ACU: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/service/table/table-storage-strategy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/service/table/table-storage-strategy')>()),
  reloadStorageProvider: vi.fn().mockResolvedValue(undefined),
  didSqliteFallbackAfterReload_ACU: vi.fn(() => false),
}));

vi.mock('../../src/service/vector/summary-vector-index-storage-service', () => ({
  deleteSummaryVectorIndexExternal_ACU: vi.fn().mockResolvedValue(undefined),
  cleanupUnreachableSummaryVectorIndexFiles_ACU: vi.fn().mockResolvedValue({ failedDeletes: [] }),
}));

vi.mock('../../src/service/vector/summary-vector-mirror-fold', () => ({
  foldSummaryVectorMirrorAtBoundary_ACU: vi.fn().mockResolvedValue({ folded: false, files: [] }),
  finalizeFoldedSummaryVectorMirrorFiles_ACU: vi.fn().mockResolvedValue(undefined),
}));

import * as stateManager from '../../src/service/runtime/state-manager';
import {
  clearLiveReplayCache_ACU,
  deriveSheetLifecycleFromFramesV2_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import {
  commitCurrentFloorTemplateChanges_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { diagnoseV2PerSheetReadOnly_ACU } from '../../src/service/table/v2-partial-recovery-scan';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { generateDDL, parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import type { StorageMode } from '../../src/shared/table-storage-provider';

function makeSheet(
  sheetKey: string,
  name: string,
  rows: string[][],
  options: { headers?: string[]; tableAliases?: string[]; orderNo?: number; storageMode?: StorageMode } = {},
) {
  const headers = options.headers ?? ['row_id', '名称', '详情'];
  const sheet: any = {
    uid: sheetKey,
    name,
    content: [headers, ...rows],
    sourceData: {
      ...(options.tableAliases ? { tableAliases: [...options.tableAliases] } : {}),
    },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo: options.orderNo ?? 0,
  };
  if (options.storageMode === 'sqlite') {
    sheet.sourceData.ddl = generateDDL(sheet, sheetKey);
  }
  return sheet;
}

function makeAiMsg(storageFrame?: any, mes = 'AI reply') {
  if (!storageFrame) return { is_user: false, mes };
  return {
    is_user: false,
    mes,
    TavernDB_ACU_IsolatedData: {
      '': {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: [], ...storageFrame },
      },
    },
  };
}

function resetState(storageMode: StorageMode) {
  vi.clearAllMocks();
  mocks.chat.length = 0;
  mocks.saveChat.mockReset();
  mocks.saveChat.mockResolvedValue(undefined);
  mocks.saveChatStrict.mockReset();
  mocks.saveChatStrict.mockResolvedValue(undefined);
  mocks.scopeContainer = null;
  mocks.guideContainer = null;
  mocks.globalTemplateStr = '{}';
  for (const k of Object.keys(mocks.configStore)) delete mocks.configStore[k];
  stateManager._set_currentChatFileIdentifier_ACU(mocks.chatIdentifier);
  stateManager.settings_ACU.dataIsolationEnabled = false;
  stateManager.settings_ACU.dataIsolationCode = '';
  stateManager.settings_ACU.storageMode = storageMode;
  stateManager.settings_ACU.retainRecentLayers = 2;
  clearLiveReplayCache_ACU();
}

async function coldReplay(compatMode: 'apply' | 'disabled' = 'disabled') {
  clearLiveReplayCache_ACU();
  return loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
    updateRuntimeState: false,
    compatibilityMode: compatMode,
  });
}

describe('C: Pre-save candidate replay uses incoming template scope (zero divergence with post-save cold replay)', () => {
  for (const mode of ['native', 'sqlite'] as const) {
    it(`C-forward (${mode}): 新模板改变 preferredKeys 导致回放表键漂移时，保存前核对拒绝且零写入`, async () => {
      resetState(mode);
      const sOld = makeSheet('sheet_old', '人物表', [['1', '旧行', 'a']], { storageMode: mode, orderNo: 0 });
      const sNew = makeSheet('sheet_new', '人物表', [['2', '新行', 'b']], { storageMode: mode, orderNo: 1 });
      mocks.chat.push(makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1000,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_old: sOld, sheet_new: sNew },
        },
      }, 'AI_0'));
      const oldTpl = {
        mate: { type: 'acu', version: 1 },
        sheet_old: makeSheet('sheet_old', '人物表', [], { storageMode: mode, orderNo: 0 }),
      };
      mocks.guideContainer = { '': oldTpl };
      mocks.globalTemplateStr = JSON.stringify(oldTpl);

      const chatSnapBefore = JSON.stringify(mocks.chat);
      const guideSnapBefore = JSON.stringify(mocks.guideContainer);
      const scopeSnapBefore = JSON.stringify(mocks.scopeContainer);

      const sExtra = makeSheet('sheet_extra', '扩展表', [], { storageMode: mode, orderNo: 1 });
      const newGuide = {
        mate: { type: 'acu', version: 1 },
        sheet_new: makeSheet('sheet_new', '人物表', [], { storageMode: mode, orderNo: 0 }),
        sheet_extra: sExtra,
      };
      const commitRes = await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_extra', sheetData: sExtra }],
        guideData: newGuide,
        syncTemplateScope: true,
        templateSource: newGuide,
        source: 'template_preset',
        reason: 'c_forward_preferred_keys',
      });

      // 新模板会把 sheet_old 改并到 sheet_new，与核对期望（保留未改动表 sheet_old）不符 -> 必须拒绝且零写入！
      expect(commitRes.saved).toBe(false);
      expect(JSON.stringify(mocks.chat)).toBe(chatSnapBefore);
      expect(JSON.stringify(mocks.guideContainer)).toBe(guideSnapBefore);
      expect(JSON.stringify(mocks.scopeContainer)).toBe(scopeSnapBefore);
    });

    it(`C-redirect-and-isolation (${mode}): 恢复隐藏表发生 sheetKeyRedirects 时按重定向后新模板核对、保存后冷回放一致，且覆盖参数不污染缓存与正常读取`, async () => {
      resetState(mode);
      const sKeep = makeSheet('sheet_keep', '常驻表', [['1', '常驻A', 'x']], { storageMode: mode, orderNo: 0 });
      const sHidden = makeSheet('sheet_old_person', '人物表', [['1', '隐藏角色', 'secret']], { storageMode: mode, orderNo: 1 });
      mocks.chat.push(makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1000,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_keep: sKeep },
        },
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 1010,
            reason: 'schema_change',
            sheetKey: 'sheet_old_person',
            data: sHidden,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        }],
      }, 'AI_0'));
      const oldTpl = {
        mate: { type: 'acu', version: 1 },
        sheet_keep: makeSheet('sheet_keep', '常驻表', [], { storageMode: mode, orderNo: 0 }),
      };
      mocks.guideContainer = { '': oldTpl };
      mocks.globalTemplateStr = JSON.stringify(oldTpl);

      // 验证仅内存 templateSnapshotOverride 不污染缓存或真实聊天
      const chatBeforeOverride = JSON.stringify(mocks.chat);
      const overrideTpl = {
        mate: { type: 'acu', version: 1 },
        sheet_keep: makeSheet('sheet_keep', '常驻表', [], { storageMode: mode, orderNo: 0 }),
        sheet_phantom: makeSheet('sheet_phantom', '仅内存表', [], { storageMode: mode, orderNo: 1 }),
      };
      const overrideRep = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
        updateRuntimeState: false,
        templateSnapshotOverride: overrideTpl,
      });
      expect(overrideRep).not.toBeNull();
      expect(JSON.stringify(mocks.chat)).toBe(chatBeforeOverride);
      const normalRep = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
        updateRuntimeState: false,
      });
      expect(Object.keys(normalRep!.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_keep']);

      // 新模板用新 key sheet_tpl_person 引入「人物表」，触发 sheetKeyRedirects (sheet_tpl_person -> sheet_old_person)
      const newGuide = {
        mate: { type: 'acu', version: 1 },
        sheet_keep: makeSheet('sheet_keep', '常驻表', [], { storageMode: mode, orderNo: 0 }),
        sheet_tpl_person: makeSheet('sheet_tpl_person', '人物表', [], { storageMode: mode, orderNo: 1 }),
      };
      const commitRes = await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        sheetChanges: [{
          kind: 'introduction',
          sheetKey: 'sheet_tpl_person',
          sheetData: makeSheet('sheet_tpl_person', '人物表', [], { storageMode: mode, orderNo: 1 }),
        }],
        guideData: newGuide,
        syncTemplateScope: true,
        templateSource: newGuide,
        source: 'template_preset',
        reason: 'c_redirect_reveal_check',
      });
      expect(commitRes.saved, `C-redirect (${mode}) failed: ${commitRes.error}`).toBe(true);
      expect(commitRes.sheetKeyRedirects).toEqual([
        expect.objectContaining({ requestedKey: 'sheet_tpl_person', sheetKey: 'sheet_old_person' }),
      ]);

      // 保存后冷回放必须与核对口径完全一致
      const repAfter = await coldReplay('disabled');
      expect(Object.keys(repAfter!.data).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_keep', 'sheet_old_person']);
      expect(repAfter!.data.sheet_old_person.name).toBe('人物表');
      expect(repAfter!.data.sheet_old_person.content).toEqual([['row_id', '名称', '详情'], ['1', '隐藏角色', 'secret']]);
    });
  }
});

describe('D: Same-batch operations + hide + rename', () => {
  for (const mode of ['native', 'sqlite'] as const) {
    it(`D (${mode}): 同批隐藏表A、把表B改名为表A、同时对表C执行 meta_update operations，保存成功且三处口径一致`, async () => {
      resetState(mode);
      const sA = makeSheet('sheet_a', '表A', [['1', 'A1', 'x']], { storageMode: mode, orderNo: 0 });
      const sB = makeSheet('sheet_b', '表B', [['1', 'B1', 'y']], { storageMode: mode, orderNo: 1 });
      const sC = makeSheet('sheet_c', '表C', [['1', 'C1', 'z']], { storageMode: mode, orderNo: 2 });
      mocks.chat.push(makeAiMsg({
        checkpoint: { kind: 'full', createdAt: 1000, reason: 'init', data: { mate: { type: 'acu', version: 1 }, sheet_a: sA, sheet_b: sB, sheet_c: sC } },
      }, 'AI_0'));
      mocks.guideContainer = {
        '': {
          mate: { type: 'acu', version: 1 },
          sheet_a: makeSheet('sheet_a', '表A', [], { storageMode: mode, orderNo: 0 }),
          sheet_b: makeSheet('sheet_b', '表B', [], { storageMode: mode, orderNo: 1 }),
          sheet_c: makeSheet('sheet_c', '表C', [], { storageMode: mode, orderNo: 2 }),
        },
      };

      const gNew = {
        mate: { type: 'acu', version: 1 },
        sheet_b: makeSheet('sheet_b', '表A', [], { storageMode: mode, orderNo: 0 }),
        sheet_c: makeSheet('sheet_c', '表C改', [], { storageMode: mode, orderNo: 1 }),
      };
      const commitRes = await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        sheetChanges: [
          { kind: 'hide', sheetKey: 'sheet_a', sheetData: sA },
          { kind: 'rebase', sheetKey: 'sheet_b', sheetData: makeSheet('sheet_b', '表A', [['1', 'B1', 'y']], { storageMode: mode, orderNo: 0 }) },
          {
            kind: 'operations',
            sheetKey: 'sheet_c',
            targetSheetData: makeSheet('sheet_c', '表C改', [['1', 'C1', 'z']], { storageMode: mode, orderNo: 1 }),
            operations: [{ kind: 'meta_update', sheetKey: 'sheet_c', meta: { name: '表C改' } } as any],
          },
        ],
        guideData: gNew,
        syncTemplateScope: true,
        templateSource: gNew,
        source: 'visualizer_v2_save',
        reason: 'd_mixed_ops_hide_rename',
      });
      expect(commitRes.saved, `D (${mode}) commit failed: ${commitRes.error}`).toBe(true);

      const rep = await coldReplay('disabled');
      expect(Object.keys(rep!.data).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_b', 'sheet_c']);
      expect(rep!.data.sheet_b.name).toBe('表A');
      expect(rep!.data.sheet_b.content).toEqual([['row_id', '名称', '详情'], ['1', 'B1', 'y']]);
      expect(rep!.data.sheet_c.name).toBe('表C改');

      const lc = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
      expect(lc.activeSheetKeys).toEqual(['sheet_b', 'sheet_c']);
      expect(lc.hiddenSheetKeys).toEqual(['sheet_a']);
      expect(lc.statusBySheetKey.sheet_a.restoreSourceData?.content).toEqual([['row_id', '名称', '详情'], ['1', 'A1', 'x']]);

      const diag = await diagnoseV2PerSheetReadOnly_ACU({ chat: mocks.chat, isolationKey: '' });
      expect(diag.partialSheetKeys).toEqual([]);
      expect(diag.noTrustedDataSheetKeys).toEqual([]);
      expect(Object.keys(diag.usableActiveTableData || {}).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_b', 'sheet_c']);
      expect(diag.hiddenSheetKeys).toEqual(['sheet_a']);
    });

    it(`D-sql-rename (${mode}): 同批隐藏表A + 表B改名为表A + 对表C执行 sql_sheet_batch 插行，被模板提交白名单拒绝且零写入`, async () => {
      resetState(mode);
      const sA = makeSheet('sheet_a', '表A', [['1', 'A1', 'x']], { storageMode: mode, orderNo: 0 });
      const sB = makeSheet('sheet_b', '表B', [['1', 'B1', 'y']], { storageMode: mode, orderNo: 1 });
      const sC = makeSheet('sheet_c', '表C', [['1', 'C1', 'z']], { storageMode: 'sqlite', orderNo: 2 });
      const cTableName = parseDDLTableName(sC.sourceData.ddl)!;
      const cCols = parseDDLColumnNames(sC.sourceData.ddl);
      mocks.chat.push(makeAiMsg({
        checkpoint: { kind: 'full', createdAt: 1000, reason: 'init', data: { mate: { type: 'acu', version: 1 }, sheet_a: sA, sheet_b: sB, sheet_c: sC } },
      }, 'AI_0'));
      mocks.guideContainer = {
        '': {
          mate: { type: 'acu', version: 1 },
          sheet_a: makeSheet('sheet_a', '表A', [], { storageMode: mode, orderNo: 0 }),
          sheet_b: makeSheet('sheet_b', '表B', [], { storageMode: mode, orderNo: 1 }),
          sheet_c: makeSheet('sheet_c', '表C', [], { storageMode: 'sqlite', orderNo: 2 }),
        },
      };
      const chatBefore = JSON.stringify(mocks.chat);
      const guideBefore = JSON.stringify(mocks.guideContainer);
      const scopeBefore = JSON.stringify(mocks.scopeContainer);

      const sBAsA = makeSheet('sheet_b', '表A', [['1', 'B1', 'y']], { storageMode: mode, orderNo: 0 });
      const sCWithRow2 = makeSheet('sheet_c', '表C', [['1', 'C1', 'z'], ['2', 'C2', 'inserted']], { storageMode: 'sqlite', orderNo: 1 });
      const gNew = {
        mate: { type: 'acu', version: 1 },
        sheet_b: makeSheet('sheet_b', '表A', [], { storageMode: mode, orderNo: 0 }),
        sheet_c: makeSheet('sheet_c', '表C', [], { storageMode: 'sqlite', orderNo: 1 }),
      };
      const commitRes = await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        sheetChanges: [
          { kind: 'hide', sheetKey: 'sheet_a', sheetData: sA },
          { kind: 'rebase', sheetKey: 'sheet_b', sheetData: sBAsA },
          {
            kind: 'operations',
            sheetKey: 'sheet_c',
            targetSheetData: sCWithRow2,
            operations: [{
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_c',
              tableName: cTableName,
              reason: 'system',
              statements: [`INSERT INTO ${cTableName} (${cCols.join(', ')}) VALUES (2, 'C2', 'inserted')`],
            } as any],
          },
        ],
        guideData: gNew,
        syncTemplateScope: true,
        templateSource: gNew,
        source: 'visualizer_v2_save',
        reason: 'd_sql_rename',
      });

      expect(commitRes.saved).toBe(false);
      expect(commitRes.error || '').toContain('不允许或归属错误的 operation');
      expect(JSON.stringify(mocks.chat)).toBe(chatBefore);
      expect(JSON.stringify(mocks.guideContainer)).toBe(guideBefore);
      expect(JSON.stringify(mocks.scopeContainer)).toBe(scopeBefore);
      expect(mocks.saveChatStrict).not.toHaveBeenCalled();
    });

    it(`D-sql-intro (${mode}): 同批隐藏表A + introduction 新建同名表A + 对表C执行 sql_sheet_batch 插行，被模板提交白名单拒绝且零写入`, async () => {
      resetState(mode);
      const sA = makeSheet('sheet_a', '表A', [['1', 'A1', 'x']], { storageMode: mode, orderNo: 0 });
      const sC = makeSheet('sheet_c', '表C', [['1', 'C1', 'z']], { storageMode: 'sqlite', orderNo: 1 });
      const cTableName = parseDDLTableName(sC.sourceData.ddl)!;
      const cCols = parseDDLColumnNames(sC.sourceData.ddl);
      mocks.chat.push(makeAiMsg({
        checkpoint: { kind: 'full', createdAt: 1000, reason: 'init', data: { mate: { type: 'acu', version: 1 }, sheet_a: sA, sheet_c: sC } },
      }, 'AI_0'));
      mocks.guideContainer = {
        '': {
          mate: { type: 'acu', version: 1 },
          sheet_a: makeSheet('sheet_a', '表A', [], { storageMode: mode, orderNo: 0 }),
          sheet_c: makeSheet('sheet_c', '表C', [], { storageMode: 'sqlite', orderNo: 1 }),
        },
      };
      const chatBefore = JSON.stringify(mocks.chat);
      const guideBefore = JSON.stringify(mocks.guideContainer);
      const scopeBefore = JSON.stringify(mocks.scopeContainer);

      const sNewA = makeSheet('sheet_new_a', '表A', [['1', '新A1', 'new']], { storageMode: mode, orderNo: 0 });
      const sCWithRow2 = makeSheet('sheet_c', '表C', [['1', 'C1', 'z'], ['2', 'C2', 'inserted']], { storageMode: 'sqlite', orderNo: 1 });
      const gNew = {
        mate: { type: 'acu', version: 1 },
        sheet_new_a: makeSheet('sheet_new_a', '表A', [], { storageMode: mode, orderNo: 0 }),
        sheet_c: makeSheet('sheet_c', '表C', [], { storageMode: 'sqlite', orderNo: 1 }),
      };
      const commitRes = await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        sheetChanges: [
          { kind: 'hide', sheetKey: 'sheet_a', sheetData: sA },
          { kind: 'introduction', sheetKey: 'sheet_new_a', sheetData: sNewA, excludedHiddenSheetKeys: ['sheet_a'] },
          {
            kind: 'operations',
            sheetKey: 'sheet_c',
            targetSheetData: sCWithRow2,
            operations: [{
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_c',
              tableName: cTableName,
              reason: 'system',
              statements: [`INSERT INTO ${cTableName} (${cCols.join(', ')}) VALUES (2, 'C2', 'inserted')`],
            } as any],
          },
        ],
        guideData: gNew,
        syncTemplateScope: true,
        templateSource: gNew,
        source: 'visualizer_v2_save',
        reason: 'd_sql_intro',
      });

      expect(commitRes.saved).toBe(false);
      expect(commitRes.error || '').toContain('不允许或归属错误的 operation');
      expect(JSON.stringify(mocks.chat)).toBe(chatBefore);
      expect(JSON.stringify(mocks.guideContainer)).toBe(guideBefore);
      expect(JSON.stringify(mocks.scopeContainer)).toBe(scopeBefore);
      expect(mocks.saveChatStrict).not.toHaveBeenCalled();
    });
  }
});

describe('E: Cross-floor convergence root anchor without data_replace interference', () => {
  it('E (sqlite): 跨楼补锚且存在 sql_batch(may_exist) 时，resolveRevealSource 使用带补锚候选聊天不误拦，失败时真实聊天零写入', async () => {
    resetState('sqlite');
    const sKeep = makeSheet('sheet_keep', '常驻表', [['1', '常驻', 'ok']], { storageMode: 'sqlite', orderNo: 0 });
    const sUnanchored = makeSheet('sheet_unanchored', '补锚表', [], { storageMode: 'sqlite', orderNo: 1 });
    const sNew = makeSheet('sheet_new', '新表', [], { storageMode: 'sqlite', orderNo: 2 });
    const keepTable = parseDDLTableName(sKeep.sourceData.ddl)!;
    const keepCols = parseDDLColumnNames(sKeep.sourceData.ddl);
    const unanchoredTable = parseDDLTableName(sUnanchored.sourceData.ddl)!;
    const unanchoredCols = parseDDLColumnNames(sUnanchored.sourceData.ddl);

    const curTpl = {
      mate: { type: 'acu', version: 1 },
      sheet_keep: makeSheet('sheet_keep', '常驻表', [], { storageMode: 'sqlite', orderNo: 0 }),
      sheet_unanchored: makeSheet('sheet_unanchored', '补锚表', [], { storageMode: 'sqlite', orderNo: 1 }),
    };
    mocks.guideContainer = { '': curTpl };
    mocks.globalTemplateStr = JSON.stringify(curTpl);

    mocks.chat.push(makeAiMsg({
      checkpoint: {
        kind: 'full',
        createdAt: 1000,
        reason: 'init',
        data: { mate: { type: 'acu', version: 1 }, sheet_keep: sKeep },
      },
      logEntries: [],
    }, 'AI_0'));
    mocks.chat.push(makeAiMsg({
      logEntries: [{
        entryId: 'e_global_sql',
        seq: 1,
        createdAt: 1010,
        source: 'auto_update',
        targetMessageIndex: 1,
        aiFloor: 2,
        filledSheetKeys: ['sheet_keep'],
        changedSheetKeys: ['sheet_keep'],
        groupKeys: [],
        operations: [{
          kind: 'sql_batch',
          statements: [`INSERT INTO ${keepTable} (${keepCols.join(', ')}) VALUES (2, '常驻2', 'ok2')`],
        }],
      }],
    }, 'AI_1'));
    mocks.chat.push(makeAiMsg({
      logEntries: [{
        entryId: 'e_unanchored',
        seq: 1,
        createdAt: 1020,
        source: 'auto_update',
        targetMessageIndex: 2,
        aiFloor: 3,
        filledSheetKeys: ['sheet_unanchored'],
        changedSheetKeys: ['sheet_unanchored'],
        groupKeys: [],
        operations: [{
          kind: 'sql_sheet_batch',
          sheetKey: 'sheet_unanchored',
          tableName: unanchoredTable,
          reason: 'system',
          statements: [`INSERT INTO ${unanchoredTable} (${unanchoredCols.join(', ')}) VALUES (1, '补锚行', 'v')`],
        }],
      }],
    }, 'AI_2'));

    const preRep = await coldReplay('apply');
    expect(preRep?.requiresCheckpointConvergence).toBe(true);

    const targetGuide = {
      mate: { type: 'acu', version: 1 },
      sheet_keep: makeSheet('sheet_keep', '常驻表', [], { storageMode: 'sqlite', orderNo: 0 }),
      sheet_unanchored: makeSheet('sheet_unanchored', '补锚表', [], { storageMode: 'sqlite', orderNo: 1 }),
      sheet_new: makeSheet('sheet_new', '新表', [], { storageMode: 'sqlite', orderNo: 2 }),
    };

    // 先验证保存失败时真实聊天零写入
    const chatBeforeFail = JSON.stringify(mocks.chat);
    const guideBeforeFail = JSON.stringify(mocks.guideContainer);
    mocks.saveChatStrict.mockRejectedValueOnce(new Error('injected_save_fail'));
    const failRes = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_new', sheetData: sNew }],
      guideData: targetGuide,
      syncTemplateScope: true,
      templateSource: targetGuide,
      source: 'template_preset',
      reason: 'item_e_fail_rollback',
    });
    expect(failRes.saved).toBe(false);
    expect(JSON.stringify(mocks.chat)).toBe(chatBeforeFail);
    expect(JSON.stringify(mocks.guideContainer)).toBe(guideBeforeFail);

    // 正常保存应成功，且冷回放严格通过
    mocks.saveChatStrict.mockResolvedValue(undefined);
    const okRes = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_new', sheetData: sNew }],
      guideData: targetGuide,
      syncTemplateScope: true,
      templateSource: targetGuide,
      source: 'template_preset',
      reason: 'item_e_cross_floor',
    });
    expect(okRes.saved, `Item E failed: ${okRes.error}`).toBe(true);

    const postRep = await coldReplay('disabled');
    expect(postRep).not.toBeNull();
    expect(Object.keys(postRep!.data).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_keep', 'sheet_new', 'sheet_unanchored']);
    expect(postRep!.data.sheet_unanchored.content).toEqual([['row_id', '名称', '详情'], ['1', '补锚行', 'v']]);
    expect(postRep!.data.sheet_keep.content).toEqual([['row_id', '名称', '详情'], ['1', '常驻', 'ok'], ['2', '常驻2', 'ok2']]);
  });
});
