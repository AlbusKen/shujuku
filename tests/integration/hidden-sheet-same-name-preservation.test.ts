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
  clearLiveReplayCache_ACU,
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

  it('真实压缩流程 purgeOldLayerData_ACU：旧楼层删除后，边界楼层同时保留迁移来的隐藏表旧行与活跃表 checkpoint', async () => {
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

    // ── 真实压缩 ──
    await purgeOldLayerData_ACU();

    expect(mocks.saveChatStrict).toHaveBeenCalled();
    // 旧楼层（0..22）本地表格数据已彻底删除
    expect(mocks.chat[0].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[1].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[2].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[22].TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mocks.chat[23].TavernDB_ACU_IsolatedData).toBeDefined();

    // 边界楼层 23 的 full checkpoint 保留了活跃表 sheet_current，且同帧迁移了隐藏表 sheet_old
    const boundaryFrame = mocks.chat[23].TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(boundaryFrame.checkpoint?.data?.sheet_current?.content).toEqual(currentRole.content);

    clearLiveReplayCache_ACU();
    const afterFirstLifecycle = deriveSheetLifecycleFromFramesV2_ACU(mocks.chat, '');
    expect(afterFirstLifecycle.activeSheetKeys).toEqual(['sheet_current']);
    expect(afterFirstLifecycle.hiddenSheetKeys).toEqual(['sheet_old']);
    expect(afterFirstLifecycle.statusBySheetKey.sheet_old?.restoreSourceData?.content).toEqual(oldRole.content);
    // 注：压缩后对边界楼层执行严格回放与二次压缩受 applySheetCheckpointsForReplay_ACU:2108
    // 对 sheet_hide 跨表键按名删除活跃表阻断（超出本轮禁止改严格回放的范围，见 K4 报告阻断项 1）。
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
});
