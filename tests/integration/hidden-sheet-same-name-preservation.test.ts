/**
 * tests/integration/hidden-sheet-same-name-preservation.test.ts
 *
 * K4（步骤 3B-4）端到端验证：
 * - 真实聊天压缩（purgeOldLayerData_ACU）含连续两次压缩：旧楼层删除后，同名隐藏表旧行仍可从边界楼层读出，活跃表内容不变
 * - 真实正常操作触发路径（a：换模板按 tableAliases 把活跃“人物表”改名为已隐藏的“角色表”；d：常规写入为同名不同键新表补写锚点）
 * - 其余使用处（template-switch-mode-resolver / chat-template-reconciler / template-preset-service / storage-frame-v2-persist）在同名隐藏表并存下的行为核对
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  saveChat: vi.fn().mockResolvedValue(undefined),
  saveChatStrict: vi.fn().mockResolvedValue(undefined),
  chatIdentifier: 'k4-hidden-sheet-chat',
  isolationKey: '',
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
import { purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import {
  captureCheckpointVaultForCurrentChat_ACU,
  recoverLostCheckpointsAfterMessageDeletion_ACU,
  resetCheckpointVault_ACU,
} from '../../src/service/chat/checkpoint-delete-guard';
import {
  clearLiveReplayCache_ACU,
  collectScheduleSummaryFromFramesV2_ACU,
  deriveSheetLifecycleFromFramesV2_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import { persistTableMutationLogV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { resolveTemplateSwitchMode_ACU } from '../../src/service/table/template-switch-mode-resolver';
import { reconcileChatTemplate_ACU } from '../../src/service/template/chat-template-reconciler';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';

function makeRoleSheet(sheetKey: string, name: string, rows: string[][], extras: Record<string, any> = {}) {
  return {
    uid: sheetKey,
    name,
    content: [['row_id', '姓名', '备注'], ...rows],
    sourceData: { ...(extras.sourceData || {}) },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo: extras.orderNo ?? 0,
    ...extras,
    ...(extras.sourceData ? { sourceData: { ...extras.sourceData } } : {}),
  } as any;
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

function resetIntegrationState() {
  vi.clearAllMocks();
  mocks.chat.length = 0;
  mocks.saveChat.mockResolvedValue(undefined);
  mocks.saveChatStrict.mockResolvedValue(undefined);
  mocks.scopeContainer = null;
  mocks.guideContainer = null;
  mocks.globalTemplateStr = '{}';
  for (const key of Object.keys(mocks.configStore)) delete mocks.configStore[key];
  stateManager._set_currentChatFileIdentifier_ACU(mocks.chatIdentifier);
  stateManager.settings_ACU.dataIsolationEnabled = false;
  stateManager.settings_ACU.dataIsolationCode = '';
  stateManager.settings_ACU.storageMode = 'native';
  stateManager.settings_ACU.retainRecentLayers = 2;
  clearLiveReplayCache_ACU();
}

describe('K4（步骤 3B-4）端到端：同名隐藏表在压缩、正常操作路径下不丢旧行', () => {
  beforeEach(() => {
    resetIntegrationState();
  });

  it('真实压缩流程 purgeOldLayerData_ACU（含连续两次压缩）：旧楼层删除后，隐藏表旧行仍可从边界楼层读出，在用的表内容不变', async () => {
    const oldRole = makeRoleSheet('sheet_old', '角色表', [['1', '旧勇者', '来自早期模板'], ['2', '独有隐藏行', '绝不能丢']]);
    const currentRole = makeRoleSheet('sheet_current', '角色表', [['1', '新勇者', '当前活跃数据']]);

    // 25 个 AI 楼层（retainRecentLayers=2 + buffer=20 => 首次压缩保留 23..24，清理 0..22，边界在 23）
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_old: oldRole },
        },
      }, 'AI 0'),
      makeAiMsg({
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'schema_change',
            sheetKey: 'sheet_old',
            data: oldRole,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }, 'AI 1'),
      makeAiMsg({
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'schema_change',
            sheetKey: 'sheet_current',
            data: currentRole,
            timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 2, afterSeq: 0 },
          },
        }],
      }, 'AI 2'),
    );
    for (let i = 3; i < 25; i += 1) {
      mocks.chat.push(makeAiMsg({}, `AI ${i}`));
    }

    // ── 第一次压缩 ──
    await purgeOldLayerData_ACU();

    expect(mocks.saveChatStrict).toHaveBeenCalled();
    // 旧楼层（0..22）本地表格数据已彻底删除
    expect(mocks.chat[0].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[1].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[2].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[22].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[23].TavernDB_ACU_IsolatedData).toBeDefined();

    clearLiveReplayCache_ACU();
    const afterFirstLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterFirstLifecycle.activeSheetKeys).toEqual(['sheet_current']);
    expect(afterFirstLifecycle.hiddenSheetKeys).toEqual(['sheet_old']);
    expect(afterFirstLifecycle.statusBySheetKey.sheet_old?.restoreSourceData?.content).toEqual(oldRole.content);

    const afterFirstReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(Object.keys(afterFirstReplay!.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_current']);
    expect(afterFirstReplay!.data.sheet_current.content).toEqual(currentRole.content);

    // ── 追加 25 层后执行第二次压缩 ──
    for (let i = 25; i < 50; i += 1) {
      mocks.chat.push(makeAiMsg({}, `AI ${i}`));
    }
    await purgeOldLayerData_ACU();

    // 第一次边界楼层 23 也已清理，新边界在 48
    expect(mocks.chat[23].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[47].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[48].TavernDB_ACU_IsolatedData).toBeDefined();

    clearLiveReplayCache_ACU();
    const afterSecondLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterSecondLifecycle.activeSheetKeys).toEqual(['sheet_current']);
    expect(afterSecondLifecycle.hiddenSheetKeys).toEqual(['sheet_old']);
    expect(afterSecondLifecycle.statusBySheetKey.sheet_old?.restoreSourceData?.content).toEqual(oldRole.content);

    const afterSecondReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(Object.keys(afterSecondReplay!.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_current']);
    expect(afterSecondReplay!.data.sheet_current.content).toEqual(currentRole.content);
  });

  it('正常操作路径 a：换模板先隐藏“角色表”，再经 tableAliases 把活跃“人物表”改名为“角色表”，两张表各自保留', async () => {
    mocks.chat.push(
      { is_user: false, mes: 'AI 0' },
      { is_user: true, mes: '用户 1' },
      { is_user: false, mes: 'AI 1' },
      { is_user: true, mes: '用户 2' },
      { is_user: false, mes: 'AI 2' },
    );

    const template1 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_role: makeRoleSheet('sheet_role', '角色表', [], { orderNo: 0 }),
      sheet_person: makeRoleSheet('sheet_person', '人物表', [], { orderNo: 1 }),
    };
    const r1 = await applyChatTemplateSnapshotWithReconciliation_ACU(template1, {
      source: 'ui',
      presetName: '模板1',
    });
    expect(r1.saved).toBe(true);

    // 在 AI 0 写入两张表各自的真实行数据
    const initialScope = stateManager.currentJsonTableData_ACU || {};
    const roleKey = Object.keys(initialScope).find(k => k.startsWith('sheet_') && initialScope[k]?.name === '角色表')!;
    const personKey = Object.keys(initialScope).find(k => k.startsWith('sheet_') && initialScope[k]?.name === '人物表')!;
    expect(roleKey).toBeTruthy();
    expect(personKey).toBeTruthy();
    expect(roleKey).not.toBe(personKey);

    const filledData = {
      mate: { type: 'chatSheets', version: 1 },
      [roleKey]: makeRoleSheet(roleKey, '角色表', [['1', '旧角色A', '角色表独有旧行']], { orderNo: 0 }),
      [personKey]: makeRoleSheet(personKey, '人物表', [['1', '活跃人物B', '人物表原数据']], { orderNo: 1 }),
    };
    const p1 = await persistTableMutationLogV2_ACU({
      source: 'manual_fill',
      afterData: filledData,
      operations: [],
      filledSheetKeys: [roleKey, personKey],
      candidateChangedSheetKeys: [roleKey, personKey],
      groupKeys: [],
      targetMessageIndex: 0,
      isolationKey: '',
      transactionContext: {
        baseRevision: null,
        writeSet: [{ kind: 'all' }],
        assertFresh: vi.fn(),
        runCommit: vi.fn(async (task: () => any) => task()),
      } as any,
      strictSave: true,
    });
    expect(p1.saved).toBe(true);

    // 切模板 2：只保留“人物表”，将“角色表”隐藏
    const template2 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_person: makeRoleSheet('sheet_person', '人物表', [], { orderNo: 0 }),
    };
    const r2 = await applyChatTemplateSnapshotWithReconciliation_ACU(template2, {
      source: 'ui',
      presetName: '模板2',
    });
    expect(r2.saved).toBe(true);

    // 切模板 3：用 tableAliases=['人物表'] 把活跃的“人物表”改名为“角色表”
    const template3 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_renamed: makeRoleSheet('sheet_renamed', '角色表', [], {
        orderNo: 0,
        sourceData: { tableAliases: ['人物表'] },
      }),
    };
    const r3 = await applyChatTemplateSnapshotWithReconciliation_ACU(template3, {
      source: 'ui',
      presetName: '模板3',
    });
    expect(r3.saved).toBe(true);

    // 此时：personKey 是活跃的“角色表”（含活跃人物B），roleKey 是已隐藏的“角色表”（含旧角色A）
    clearLiveReplayCache_ACU();
    const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(lifecycle.activeSheetKeys).toEqual([personKey]);
    expect(lifecycle.hiddenSheetKeys).toEqual([roleKey]);
    expect(lifecycle.statusBySheetKey[personKey]?.status).toBe('active');
    expect(lifecycle.statusBySheetKey[roleKey]?.status).toBe('hidden');
    expect(lifecycle.statusBySheetKey[roleKey]?.restoreSourceData?.content).toEqual([
      ['row_id', '姓名', '备注'],
      ['1', '旧角色A', '角色表独有旧行'],
    ]);

    const replay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(Object.keys(replay!.data).filter(k => k.startsWith('sheet_'))).toEqual([personKey]);
    expect(replay!.data[personKey].name).toBe('角色表');
    expect(replay!.data[personKey].content).toEqual([
      ['row_id', '姓名', '备注'],
      ['1', '活跃人物B', '人物表原数据'],
    ]);
  });

  it('正常操作路径 d：旧表隐藏后，常规写入 persistTableMutationLogV2_ACU 为同名不同键新表补写锚点，隐藏表旧行不丢', async () => {
    const oldRole = makeRoleSheet('sheet_old', '角色表', [['1', '旧角色', '已隐藏旧行']]);
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_old: oldRole },
        },
      }, 'AI 0'),
      makeAiMsg({
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'schema_change',
            sheetKey: 'sheet_old',
            data: oldRole,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }, 'AI 1'),
      makeAiMsg({}, 'AI 2'),
    );

    // 在 AI 2 常规写入同名不同表键 sheet_new，触发 persist 层为缺失表补写 per-sheet checkpoint 锚点
    const newSheet = makeRoleSheet('sheet_new', '角色表', [['1', '新写入角色', '新表行']]);
    const nextData = {
      mate: { type: 'acu', version: 1 },
      sheet_new: newSheet,
    };
    const writeResult = await persistTableMutationLogV2_ACU({
      source: 'manual_fill',
      afterData: nextData,
      operations: [{ kind: 'sheet_replace', sheetKey: 'sheet_new', sheet: JSON.parse(JSON.stringify(newSheet)), reason: 'manual_crud' }],
      filledSheetKeys: ['sheet_new'],
      candidateChangedSheetKeys: ['sheet_new'],
      groupKeys: [],
      targetMessageIndex: 2,
      isolationKey: '',
      transactionContext: {
        baseRevision: null,
        writeSet: [{ kind: 'all' }],
        assertFresh: vi.fn(),
        runCommit: vi.fn(async (task: () => any) => task()),
      } as any,
      strictSave: true,
    });
    expect(writeResult.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(lifecycle.activeSheetKeys).toEqual(['sheet_new']);
    expect(lifecycle.hiddenSheetKeys).toEqual(['sheet_old']);
    expect(lifecycle.statusBySheetKey.sheet_old?.restoreSourceData?.content).toEqual(oldRole.content);
  });
});

describe('K4 其余使用处核对：活跃表与隐藏表同名并存时的行为', () => {
  beforeEach(() => {
    resetIntegrationState();
  });

  function setupCoexistingSameNameHistory(options: { activeRows?: string[][] } = {}) {
    const oldRole = makeRoleSheet('sheet_old', '角色表', [['1', '旧勇者', '隐藏旧行']]);
    const currentRole = makeRoleSheet('sheet_current', '角色表', options.activeRows ?? [['1', '新勇者', '当前活跃行']]);
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_old: oldRole },
        },
      }, 'AI 0'),
      makeAiMsg({
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'schema_change',
            sheetKey: 'sheet_old',
            data: oldRole,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }, 'AI 1'),
      makeAiMsg({
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3,
            reason: 'schema_change',
            sheetKey: 'sheet_current',
            data: currentRole,
            timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 2, afterSeq: 0 },
          },
        }],
      }, 'AI 2'),
    );
    return { oldRole, currentRole };
  }

  it('template-switch-mode-resolver.ts:205：活跃表无数据行但存在同名隐藏表时，判定为 inherit 而非 pristine', () => {
    setupCoexistingSameNameHistory({ activeRows: [] });

    const mode = resolveTemplateSwitchMode_ACU(mocks.chat, '');
    expect(mode).toEqual({ mode: 'inherit' });
  });

  it('template-preset-service.ts:1042 & chat-template-reconciler.ts：活跃表与隐藏表同名时优先匹配活跃表，不报冲突、不误恢复旧表', async () => {
    const { oldRole, currentRole } = setupCoexistingSameNameHistory();

    const nextTemplate = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role: {
        uid: 'sheet_tpl_role',
        name: '角色表',
        content: [['row_id', '姓名', '备注', '称号']],
        sourceData: {},
        updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
        exportConfig: {},
        orderNo: 0,
      },
    };

    // 直接核对 reconciler 计划：优先匹配活跃表 sheet_current，产生 rebase 而非 reveal/blocker
    const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    const baseline = (await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    }))!.data;
    const plan = await reconcileChatTemplate_ACU({
      baselineData: baseline,
      templateData: nextTemplate as any,
      storageMode: 'native',
      destructiveChangeConfirmed: false,
      lifecycle,
    });
    expect(plan.blockers).toEqual([]);
    expect(plan.sheetChanges.map(c => `${c.kind}:${c.sheetKey}`)).toEqual(['rebase:sheet_current']);

    // 再跑真实 applyChatTemplateSnapshotWithReconciliation_ACU 完整链路
    const applyRes = await applyChatTemplateSnapshotWithReconciliation_ACU(nextTemplate, {
      source: 'ui',
      presetName: '升级模板',
    });
    expect(applyRes.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(Object.keys(afterReplay!.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_current']);
    expect(afterReplay!.data.sheet_current.content[0]).toEqual(['row_id', '姓名', '备注', '称号']);
    expect(afterReplay!.data.sheet_current.content[1].slice(0, 3)).toEqual(currentRole.content[1]);

    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterLifecycle.activeSheetKeys).toEqual(['sheet_current']);
    expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_old']);
    expect(afterLifecycle.statusBySheetKey.sheet_old?.restoreSourceData?.content).toEqual(oldRole.content);
  });

  it('storage-frame-v2-persist.ts:5370：并存时引入无关新表不误唤醒隐藏表；活跃表改名后再引入原名表时可经 lifecycle 恢复隐藏旧行', async () => {
    const { oldRole, currentRole } = setupCoexistingSameNameHistory();

    // 1. 引入无关新表「技能表」：不误触发 sheet_old reveal
    const addSkillTemplate = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role: makeRoleSheet('sheet_tpl_role', '角色表', [], { orderNo: 0 }),
      sheet_tpl_skill: {
        uid: 'sheet_tpl_skill',
        name: '技能表',
        content: [['row_id', '技能名']],
        sourceData: {},
        updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
        exportConfig: {},
        orderNo: 1,
      },
    };
    const rAdd = await applyChatTemplateSnapshotWithReconciliation_ACU(addSkillTemplate, {
      source: 'ui',
      presetName: '加技能表',
    });
    expect(rAdd.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const midLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(midLifecycle.hiddenSheetKeys).toEqual(['sheet_old']);
    expect(midLifecycle.activeSheetKeys).toContain('sheet_current');

    // 2. 切到不含「角色表」的模板（隐藏当前活跃表 sheet_current），再切回含「角色表」模板：
    //    storage-frame-v2-persist.ts:5370 经 lifecycle.hiddenSheetKeys 传给 resolveRevealSource_ACU，
    //    合并恢复隐藏表中的历史行且不丢失旧隐藏行。
    const rHideCurrent = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_skill: {
        uid: 'sheet_tpl_skill',
        name: '技能表',
        content: [['row_id', '技能名']],
        sourceData: {},
        updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
        exportConfig: {},
        orderNo: 0,
      },
    }, {
      source: 'ui',
      presetName: '仅技能表',
    });
    expect(rHideCurrent.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const bothHiddenLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(bothHiddenLifecycle.hiddenSheetKeys).toEqual(['sheet_current', 'sheet_old']);

    const rRestore = await applyChatTemplateSnapshotWithReconciliation_ACU(addSkillTemplate, {
      source: 'ui',
      presetName: '恢复角色表',
    });
    expect(rRestore.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const restoredReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const activeRoleKey = Object.keys(restoredReplay!.data).find(
      k => k.startsWith('sheet_') && restoredReplay!.data[k]?.name === '角色表',
    );
    expect(activeRoleKey).toBeTruthy();
    expect(restoredReplay!.data[activeRoleKey!].content.length).toBeGreaterThan(1);
  });

  it('checkpoint-delete-guard.ts:375-388：删楼迁移隐藏表后，同名不同键的隐藏表不丢，活跃表不被删', async () => {
    resetCheckpointVault_ACU();
    const oldRole = makeRoleSheet('sheet_old', '角色表', [['1', '旧勇者', '隐藏旧行']]);
    const currentRole = makeRoleSheet('sheet_current', '角色表', [['1', '新勇者', '当前活跃行']]);

    // AI 0 承载 full checkpoint(sheet_current) 与同帧迁移的 sheet_hide(sheet_old)，AI 1 为幸存楼层
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 10,
          reason: 'compaction',
          data: { mate: { type: 'acu', version: 1 }, sheet_current: currentRole },
        },
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'compaction',
            sheetKey: 'sheet_old',
            data: oldRole,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
          },
        }],
      }, 'AI 0'),
      makeAiMsg({}, 'AI 1'),
    );

    captureCheckpointVaultForCurrentChat_ACU(mocks.chat);
    // 删除承载根与隐藏表的 AI 0
    mocks.chat.splice(0, 1);

    const recovery = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(recovery.recovered).toBe(true);
    expect(recovery.graftedCount).toBeGreaterThan(0);

    clearLiveReplayCache_ACU();
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(Object.keys(afterReplay!.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_current']);
    expect(afterReplay!.data.sheet_current.content).toEqual(currentRole.content);

    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterLifecycle.activeSheetKeys).toEqual(['sheet_current']);
    expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_old']);
    expect(afterLifecycle.statusBySheetKey.sheet_old?.restoreSourceData?.content).toEqual(oldRole.content);
  });

  it('只测量：两张同名不同键的表先后都被隐藏（同 row_id=1 内容不同），再切回含该表名模板后的实际恢复与隐藏残留', async () => {
    const firstHidden = makeRoleSheet('sheet_a', '角色表', [['1', '早期勇者A', '来自第一次隐藏']]);
    const secondHidden = makeRoleSheet('sheet_b', '角色表', [['1', '较晚勇者B', '来自第二次隐藏']]);
    const otherSheet = makeRoleSheet('sheet_other', '背包', [['1', '铁剑', '保留表']], { orderNo: 1 });

    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_a: firstHidden, sheet_other: otherSheet },
        },
      }, 'AI 0'),
      makeAiMsg({
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'schema_change',
            sheetKey: 'sheet_a',
            data: firstHidden,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }, 'AI 1'),
      makeAiMsg({
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 3,
              reason: 'schema_change',
              sheetKey: 'sheet_b',
              data: secondHidden,
              timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 2, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 4,
              reason: 'schema_change',
              sheetKey: 'sheet_b',
              data: secondHidden,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 2, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 2'),
    );

    const beforeLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(beforeLifecycle.hiddenSheetKeys).toEqual(['sheet_a', 'sheet_b']);

    const restoreRes = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role: makeRoleSheet('sheet_tpl_role', '角色表', [], { orderNo: 0 }),
      sheet_tpl_other: makeRoleSheet('sheet_tpl_other', '背包', [], { orderNo: 1 }),
    }, {
      source: 'ui',
      presetName: '切回角色表',
    });
    expect(restoreRes.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    const activeRoleKey = Object.keys(afterReplay!.data).find(
      k => k.startsWith('sheet_') && afterReplay!.data[k]?.name === '角色表',
    )!;
    // K5 新规则：恢复最近一次隐藏的 sheet_b，早期隐藏的 sheet_a 保持隐藏且数据完整，不互相覆盖
    expect(activeRoleKey).toBe('sheet_b');
    expect(afterReplay!.data.sheet_b.content).toEqual(secondHidden.content);
    expect(afterLifecycle.activeSheetKeys).toEqual(['sheet_b', 'sheet_other']);
    expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_a']);
    expect(afterLifecycle.statusBySheetKey.sheet_a?.restoreSourceData?.content).toEqual(firstHidden.content);
  });

  it('正常操作路径 c（导入 JSON data_replace + 压缩固化）：旧表隐藏后导入同名不同键表，压缩后两张表各自保留', async () => {
    const oldRole = makeRoleSheet('sheet_old', '角色表', [['1', '旧角色', '已隐藏旧行']]);
    const importedRole = makeRoleSheet('sheet_imported', '角色表', [['1', '导入角色', '来自JSON导入']]);

    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_old: oldRole },
        },
      }, 'AI 0'),
      makeAiMsg({
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'schema_change',
            sheetKey: 'sheet_old',
            data: oldRole,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }, 'AI 1'),
    );
    for (let i = 2; i < 25; i += 1) {
      mocks.chat.push(makeAiMsg({}, `AI ${i}`));
    }

    // 模拟 table-import-service.ts:169：已有 full checkpoint 时以 data_replace(reason='import') 落盘同名不同键的表
    const importData = { mate: { type: 'acu', version: 1 }, sheet_imported: importedRole };
    const importRes = await persistTableMutationLogV2_ACU({
      source: 'import',
      afterData: importData,
      operations: [{ kind: 'data_replace', data: JSON.parse(JSON.stringify(importData)), reason: 'import' }],
      filledSheetKeys: ['sheet_imported'],
      candidateChangedSheetKeys: ['sheet_imported'],
      groupKeys: [],
      targetMessageIndex: 2,
      isolationKey: '',
      transactionContext: {
        baseRevision: null,
        writeSet: [{ kind: 'all' }],
        assertFresh: vi.fn(),
        runCommit: vi.fn(async (task: () => any) => task()),
      } as any,
      strictSave: true,
    });
    expect(importRes.saved).toBe(true);

    // 触发真实压缩：边界楼层 23 固化为 full checkpoint(sheet_imported) + 迁移 sheet_hide(sheet_old)
    await purgeOldLayerData_ACU();
    expect(mocks.chat[0].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[1].TavernDB_ACU_IsolatedData).toBeUndefined();

    clearLiveReplayCache_ACU();
    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterLifecycle.activeSheetKeys).toEqual(['sheet_imported']);
    expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_old']);
    expect(afterLifecycle.statusBySheetKey.sheet_old?.restoreSourceData?.content).toEqual(oldRole.content);

    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(Object.keys(afterReplay!.data).filter(k => k.startsWith('sheet_'))).toEqual(['sheet_imported']);
    expect(afterReplay!.data.sheet_imported.content).toEqual(importedRole.content);
  });
});

describe('K5（步骤 3B-5）两张及以上同名隐藏表恢复保序与不互相覆盖', () => {
  beforeEach(() => {
    resetIntegrationState();
    resetCheckpointVault_ACU();
  });

  async function runFiveStepTemplateSwitch(earlyName: string, lateName: string) {
    const roleInit = makeRoleSheet('sheet_role_1', '角色表', [['1', earlyName, '第一次隐藏内容']], { orderNo: 0 });
    const personInit = makeRoleSheet('sheet_person_2', '人物表', [['1', lateName, '第二次隐藏内容']], { orderNo: 1 });
    const bagInit = makeRoleSheet('sheet_bag', '背包', [['1', '铁剑', '保留表']], { orderNo: 2 });

    // 模板 1 初始状态：角色表、人物表、背包
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: {
            mate: { type: 'acu', version: 1 },
            sheet_role_1: roleInit,
            sheet_person_2: personInit,
            sheet_bag: bagInit,
          },
        },
      }, 'AI 0'),
    );

    // 模板 2：隐藏角色表（仅保留人物表、背包）
    const step2 = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_person: makeRoleSheet('sheet_tpl_person', '人物表', [], { orderNo: 0 }),
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 1 }),
    }, { source: 'ui', presetName: '模板2_隐藏角色表' });
    expect(step2.saved).toBe(true);

    // 模板 3：用 tableAliases:['人物表'] 把人物表改名为角色表
    const step3 = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role_renamed: makeRoleSheet('sheet_tpl_role_renamed', '角色表', [], {
        orderNo: 0,
        sourceData: { tableAliases: ['人物表'] },
      }),
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 1 }),
    }, { source: 'ui', presetName: '模板3_改名为角色表' });
    expect(step3.saved).toBe(true);

    // 模板 4：隐藏第二张角色表（仅保留背包）
    const step4 = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 0 }),
    }, { source: 'ui', presetName: '模板4_隐藏第二张角色表' });
    expect(step4.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const beforeRestoreLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(beforeRestoreLifecycle.hiddenSheetKeys).toEqual(['sheet_person_2', 'sheet_role_1']);

    // 模板 5：切回含角色表的模板
    const step5 = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role: makeRoleSheet('sheet_tpl_role', '角色表', [], { orderNo: 0 }),
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 1 }),
    }, { source: 'ui', presetName: '模板5_切回角色表' });
    expect(step5.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    return { afterReplay, afterLifecycle, roleInit, personInit };
  }

  it('用例 1a：五步换模板完整流程（较早内容字符串排序 > 较晚内容：勇者Z_早期 vs 勇者A_较晚）', async () => {
    const { afterReplay, afterLifecycle, roleInit, personInit } = await runFiveStepTemplateSwitch('勇者Z_早期', '勇者A_较晚');

    expect(afterLifecycle.activeSheetKeys).toEqual(['sheet_bag', 'sheet_person_2']);
    expect(afterReplay!.data.sheet_person_2.content).toEqual(personInit.content);
    expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_role_1']);
    expect(afterLifecycle.statusBySheetKey.sheet_role_1?.restoreSourceData?.content).toEqual(roleInit.content);
  });

  it('用例 1b：五步换模板完整流程（较早内容字符串排序 < 较晚内容：勇者A_早期 vs 勇者Z_较晚）', async () => {
    const { afterReplay, afterLifecycle, roleInit, personInit } = await runFiveStepTemplateSwitch('勇者A_早期', '勇者Z_较晚');

    expect(afterLifecycle.activeSheetKeys).toEqual(['sheet_bag', 'sheet_person_2']);
    expect(afterReplay!.data.sheet_person_2.content).toEqual(personInit.content);
    expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_role_1']);
    expect(afterLifecycle.statusBySheetKey.sheet_role_1?.restoreSourceData?.content).toEqual(roleInit.content);
  });

  it('用例 2：恢复后再执行 purgeOldLayerData_ACU，较早那张的数据仍可从隐藏表读出', async () => {
    const { roleInit, personInit } = await runFiveStepTemplateSwitch('勇者Z_早期', '勇者A_较晚');

    for (let i = 1; i < 25; i += 1) {
      mocks.chat.push(makeAiMsg({}, `AI ${i}`));
    }
    await purgeOldLayerData_ACU();
    expect(mocks.chat[0].TavernDB_ACU_IsolatedData).toBeUndefined();

    clearLiveReplayCache_ACU();
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterReplay!.data.sheet_person_2.content).toEqual(personInit.content);
    expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_role_1']);
    expect(afterLifecycle.statusBySheetKey.sheet_role_1?.restoreSourceData?.content).toEqual(roleInit.content);
  });

  it.each([
    { label: '表键字典序与隐藏先后相反（sheet_z 先隐藏、sheet_a 后隐藏）', earlyKey: 'sheet_z', lateKey: 'sheet_a' },
    { label: '表键字典序与隐藏先后相同（sheet_a 先隐藏、sheet_z 后隐藏）', earlyKey: 'sheet_a', lateKey: 'sheet_z' },
  ])('用例 3：两张都隐藏 → 连续压缩两次 → 再恢复（$label）', async ({ earlyKey, lateKey }) => {
    const earlySheet = makeRoleSheet(earlyKey, '角色表', [['1', '勇者Z_早期', '先隐藏']]);
    const lateSheet = makeRoleSheet(lateKey, '角色表', [['1', '勇者A_较晚', '后隐藏']]);
    const bag = makeRoleSheet('sheet_bag', '背包', [['1', '铁剑', '常驻']], { orderNo: 1 });

    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, [earlyKey]: earlySheet, sheet_bag: bag },
        },
      }, 'AI 0'),
      makeAiMsg({
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 2,
              reason: 'schema_change',
              sheetKey: earlyKey,
              data: earlySheet,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 3,
              reason: 'schema_change',
              sheetKey: lateKey,
              data: lateSheet,
              timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
          {
            ordinal: 2,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 4,
              reason: 'schema_change',
              sheetKey: lateKey,
              data: lateSheet,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 1'),
    );
    for (let i = 2; i < 25; i += 1) mocks.chat.push(makeAiMsg({}, `AI ${i}`));

    // 第一次压缩
    await purgeOldLayerData_ACU();
    expect(mocks.chat[0].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[1].TavernDB_ACU_IsolatedData).toBeUndefined();

    // 追加楼层后第二次压缩
    for (let i = 25; i < 50; i += 1) mocks.chat.push(makeAiMsg({}, `AI ${i}`));
    await purgeOldLayerData_ACU();
    expect(mocks.chat[23].TavernDB_ACU_IsolatedData).toBeUndefined();

    // 连续两次压缩后恢复
    const restoreRes = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role: makeRoleSheet('sheet_tpl_role', '角色表', [], { orderNo: 0 }),
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 1 }),
    }, { source: 'ui', presetName: '压缩后切回角色表' });
    expect(restoreRes.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterReplay!.data[lateKey].content).toEqual(lateSheet.content);
    expect(afterReplay!.data[earlyKey]).toBeUndefined();
    expect(afterLifecycle.hiddenSheetKeys).toEqual([earlyKey]);
    expect(afterLifecycle.statusBySheetKey[earlyKey]?.restoreSourceData?.content).toEqual(earlySheet.content);
  });

  it('用例 4（删楼迁移）：删楼迁移隐藏表后再恢复，先后顺序保持正确', async () => {
    const earlyZ = makeRoleSheet('sheet_z_early', '角色表', [['1', '勇者Z_早期', '先隐藏']]);
    const lateA = makeRoleSheet('sheet_a_late', '角色表', [['1', '勇者A_较晚', '后隐藏']]);
    const bag = makeRoleSheet('sheet_bag', '背包', [['1', '铁剑', '常驻']], { orderNo: 1 });

    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_z_early: earlyZ, sheet_bag: bag },
        },
      }, 'AI 0'),
      makeAiMsg({
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 2,
              reason: 'schema_change',
              sheetKey: 'sheet_z_early',
              data: earlyZ,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 3,
              reason: 'schema_change',
              sheetKey: 'sheet_a_late',
              data: lateA,
              timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
          {
            ordinal: 2,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 4,
              reason: 'schema_change',
              sheetKey: 'sheet_a_late',
              data: lateA,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 1'),
      makeAiMsg({}, 'AI 2'),
    );

    captureCheckpointVaultForCurrentChat_ACU();
    // 删除承载两次隐藏的中间楼层 AI 1，触发前移嫁接到 AI 2
    mocks.chat.splice(1, 1);
    const grafted = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(grafted.recovered).toBe(true);

    const restoreRes = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role: makeRoleSheet('sheet_tpl_role', '角色表', [], { orderNo: 0 }),
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 1 }),
    }, { source: 'ui', presetName: '删楼后切回角色表' });
    expect(restoreRes.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterReplay!.data.sheet_a_late.content).toEqual(lateA.content);
    expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_z_early']);
    expect(afterLifecycle.statusBySheetKey.sheet_z_early?.restoreSourceData?.content).toEqual(earlyZ.content);
  });

  it('用例 5：恢复的表再隐藏、再恢复，仍是同一张且另一张不变', async () => {
    const { roleInit, personInit } = await runFiveStepTemplateSwitch('勇者Z_早期', '勇者A_较晚');

    // 把恢复出的 sheet_person_2 再次隐藏
    const reHide = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 0 }),
    }, { source: 'ui', presetName: '再次隐藏角色表' });
    expect(reHide.saved).toBe(true);

    // 再次恢复角色表
    const reRestore = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role: makeRoleSheet('sheet_tpl_role', '角色表', [], { orderNo: 0 }),
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 1 }),
    }, { source: 'ui', presetName: '再次切回角色表' });
    expect(reRestore.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterReplay!.data.sheet_person_2.content).toEqual(personInit.content);
    expect(afterLifecycle.activeSheetKeys).toEqual(['sheet_bag', 'sheet_person_2']);
    expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_role_1']);
    expect(afterLifecycle.statusBySheetKey.sheet_role_1?.restoreSourceData?.content).toEqual(roleInit.content);
  });

  it('用例 6：三张同名隐藏表，只恢复最近一张，其余两张保持隐藏且数据不变', async () => {
    const h1 = makeRoleSheet('sheet_z_1', '角色表', [['1', '勇者Z_第1张', '最早']]);
    const h2 = makeRoleSheet('sheet_m_2', '角色表', [['1', '勇者M_第2张', '中间']]);
    const h3 = makeRoleSheet('sheet_a_3', '角色表', [['1', '勇者A_第3张', '最近']]);
    const bag = makeRoleSheet('sheet_bag', '背包', [['1', '铁剑', '常驻']], { orderNo: 1 });

    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_z_1: h1, sheet_bag: bag },
        },
      }, 'AI 0'),
      makeAiMsg({
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 100,
              reason: 'schema_change',
              sheetKey: 'sheet_z_1',
              data: h1,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 100,
              reason: 'schema_change',
              sheetKey: 'sheet_m_2',
              data: h2,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
          {
            ordinal: 2,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 100,
              reason: 'schema_change',
              sheetKey: 'sheet_a_3',
              data: h3,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 1'),
    );

    const restoreRes = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role: makeRoleSheet('sheet_tpl_role', '角色表', [], { orderNo: 0 }),
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 1 }),
    }, { source: 'ui', presetName: '切回三选一角色表' });
    expect(restoreRes.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterReplay!.data.sheet_a_3.content).toEqual(h3.content);
    expect(afterLifecycle.hiddenSheetKeys).toEqual(['sheet_m_2', 'sheet_z_1']);
    expect(afterLifecycle.statusBySheetKey.sheet_z_1?.restoreSourceData?.content).toEqual(h1.content);
    expect(afterLifecycle.statusBySheetKey.sheet_m_2?.restoreSourceData?.content).toEqual(h2.content);
  });

  it('用例 7：填表进度，恢复的表沿用自己的进度，不混入另一张同名隐藏表的进度', async () => {
    const earlySheet = makeRoleSheet('sheet_z_early', '角色表', [['1', '早期勇者', '有不同进度']]);
    const lateSheet = makeRoleSheet('sheet_a_late', '角色表', [['1', '较晚勇者', '自己的进度']]);
    const bag = makeRoleSheet('sheet_bag', '背包', [['1', '铁剑', '常驻']], { orderNo: 1 });

    // 7a：两张隐藏表各有进度（sheet_z_early=4，sheet_a_late=2），恢复后 sheet_a_late 沿用自己的 2，不混入 4
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_bag: bag },
        },
      }, 'AI 0'),
      makeAiMsg({}, 'AI 1'),
      makeAiMsg({}, 'AI 2'),
      makeAiMsg({}, 'AI 3'),
      makeAiMsg({
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 10,
              reason: 'schema_change',
              sheetKey: 'sheet_z_early',
              data: earlySheet,
              scheduleSummary: { lastFilledAiFloor: 4, lastChangedAiFloor: 4 },
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 4, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 20,
              reason: 'schema_change',
              sheetKey: 'sheet_a_late',
              data: lateSheet,
              scheduleSummary: { lastFilledAiFloor: 2, lastChangedAiFloor: 2 },
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 4, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 4'),
    );

    const restoreRes = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role: makeRoleSheet('sheet_tpl_role', '角色表', [], { orderNo: 0 }),
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 1 }),
    }, { source: 'ui', presetName: '切回核对进度' });
    expect(restoreRes.saved).toBe(true);

    const schedule = collectScheduleSummaryFromFramesV2_ACU(mocks.chat, '');
    expect(schedule.sheet_a_late?.lastFilledAiFloor).toBe(2);
    // 验证写入的 reveal checkpoint 只携带 sheet_a_late 自己的进度（不混入 sheet_z_early 的 4）
    const lastFrame = mocks.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame;
    const revealEvent = lastFrame.sheetTimelineEvents.find(
      (e: any) => e.checkpoint.sheetKey === 'sheet_a_late' && e.checkpoint.timeline?.kind === 'sheet_reveal',
    );
    expect(revealEvent?.checkpoint?.scheduleSummary).toEqual({ lastFilledAiFloor: 2, lastChangedAiFloor: 2 });

    // 7b：较晚隐藏表自身无进度、较早隐藏表有进度（lastFilledAiFloor=4），恢复后不得经 fallback 混入较早表的进度
    resetIntegrationState();
    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_bag: bag },
        },
      }, 'AI 0'),
      makeAiMsg({}, 'AI 1'),
      makeAiMsg({}, 'AI 2'),
      makeAiMsg({}, 'AI 3'),
      makeAiMsg({
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 10,
              reason: 'schema_change',
              sheetKey: 'sheet_z_early',
              data: earlySheet,
              scheduleSummary: { lastFilledAiFloor: 4, lastChangedAiFloor: 4 },
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 4, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 20,
              reason: 'schema_change',
              sheetKey: 'sheet_a_late',
              data: lateSheet,
              timeline: { kind: 'sheet_hide', activateAtMessageIndex: 4, afterSeq: 0 },
            },
          },
        ],
      }, 'AI 4'),
    );

    const restoreNoProgRes = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_tpl_role: makeRoleSheet('sheet_tpl_role', '角色表', [], { orderNo: 0 }),
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 1 }),
    }, { source: 'ui', presetName: '切回核对无进度不串表' });
    expect(restoreNoProgRes.saved).toBe(true);

    const scheduleNoProg = collectScheduleSummaryFromFramesV2_ACU(mocks.chat, '');
    expect(scheduleNoProg.sheet_a_late?.lastFilledAiFloor).toBeUndefined();
    const lastFrameNoProg = mocks.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame;
    const revealEventNoProg = lastFrameNoProg.sheetTimelineEvents.find(
      (e: any) => e.checkpoint.sheetKey === 'sheet_a_late' && e.checkpoint.timeline?.kind === 'sheet_reveal',
    );
    expect(revealEventNoProg?.checkpoint?.scheduleSummary).toBeUndefined();
  });

  it('用例 8：只有一张旧键隐藏表、用新模板键按名恢复，行为与现有规则一致', async () => {
    const legacyHidden = makeRoleSheet('sheet_legacy_999', '角色表', [['1', '旧勇者', '唯一旧隐藏表']]);
    const bag = makeRoleSheet('sheet_bag', '背包', [['1', '铁剑', '常驻']], { orderNo: 1 });

    mocks.chat.push(
      makeAiMsg({
        checkpoint: {
          kind: 'full',
          createdAt: 1,
          reason: 'init',
          data: { mate: { type: 'acu', version: 1 }, sheet_legacy_999: legacyHidden, sheet_bag: bag },
        },
      }, 'AI 0'),
      makeAiMsg({
        sheetTimelineEvents: [{
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 2,
            reason: 'schema_change',
            sheetKey: 'sheet_legacy_999',
            data: legacyHidden,
            timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        }],
      }, 'AI 1'),
    );

    const restoreRes = await applyChatTemplateSnapshotWithReconciliation_ACU({
      mate: { type: 'chatSheets', version: 1 },
      sheet_new_tpl_key: makeRoleSheet('sheet_new_tpl_key', '角色表', [], { orderNo: 0 }),
      sheet_tpl_bag: makeRoleSheet('sheet_tpl_bag', '背包', [], { orderNo: 1 }),
    }, { source: 'ui', presetName: '单张旧键按名恢复' });
    expect(restoreRes.saved).toBe(true);

    clearLiveReplayCache_ACU();
    const afterReplay = await loadTableStateFromFramesV2Detailed_ACU(mocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    const afterLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterReplay!.data.sheet_legacy_999.content).toEqual(legacyHidden.content);
    expect(afterReplay!.data.sheet_new_tpl_key).toBeUndefined();
    expect(afterLifecycle.activeSheetKeys).toEqual(['sheet_bag', 'sheet_legacy_999']);
    expect(afterLifecycle.hiddenSheetKeys).toEqual([]);
  });
});
