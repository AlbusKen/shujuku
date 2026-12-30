import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [{ is_user: false, mes: '开场白', swipe_id: 0 }] as any[],
  container: null as any,
  tableData: null as any,
  template: null as any,
  scopeState: null as any,
  isolationKey: '',
  strictSave: vi.fn().mockResolvedValue(undefined),
  commit: vi.fn(),
  setLock: vi.fn(),
  deleteLock: vi.fn(),
  zeroLayerActive: false,
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chat,
  saveChatToHost_ACU: h.strictSave,
  saveChatToHostCoalesced_ACU: h.strictSave,
  openChatSaveCoalescing_ACU: vi.fn(),
  closeChatSaveCoalescing_ACU: vi.fn(),
  forceFlushChatSave_ACU: vi.fn(async () => {}),
  saveChatToHostStrict_ACU: h.strictSave,
}));

vi.mock('../../../src/data/storage/chat-history', () => ({
  getChatScopedConfigContainer_ACU: () => h.container,
  getChatScopedConfigField_ACU: (_chat: unknown[], field: string) => h.container?.[field],
  peekChatScopedConfigContainer_ACU: () => h.container,
  peekChatScopedConfigField_ACU: (_chat: unknown[], field: string) => h.container?.[field],
  getActiveChatStorageIdentity_ACU: () => (h.chat.length > 0 ? 'test-chat-hybrid' : ''),
  normalizeChatScopedConfigContainer_ACU: (value: any) => JSON.parse(JSON.stringify(value || { version: 1 })),
  setChatScopedConfigContainer_ACU: (_chat: any[], value: any) => {
    h.container = value;
  },
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentJsonTableData_ACU() {
    return h.tableData;
  },
  getCurrentIsolationKey_ACU: () => h.isolationKey,
  settings_ACU: {
    continuationPageEnabled: false,
    contentOptimizationSettings: { enabled: false },
    worldSimulationPageEnabled: false,
    plotSettings: { enabled: true },
  },
}));

vi.mock('../../../src/service/runtime/helpers-table-lock', () => ({
  setSpecialIndexLockEnabled_ACU: h.setLock,
  deleteTableLocksForSheet_ACU: h.deleteLock,
}));

vi.mock('../../../src/service/template/template-preset-service', () => ({
  applyChatTemplateSnapshotWithReconciliation_ACU: h.commit,
}));

vi.mock('../../../src/service/template/chat-scope/chat-scope-template', () => ({
  getCurrentChatTemplateScopeState_ACU: () => h.scopeState,
  getGlobalTemplateSnapshotForCurrentProfile_ACU: () => h.template,
}));

vi.mock('../../../src/service/zero-layer/ordinary-state', () => ({
  readOrdinaryZeroLayerState_ACU: () => {
    if (h.zeroLayerActive) {
      throw new Error('普通生成前必须显式完成退出桥接');
    }
    return null;
  },
}));

vi.mock('../../../src/data/repositories/chat-message-data-repo', () => ({
  readIsolatedTagData_ACU: () => null,
}));

import {
  HYBRID_ALGO_MODE_SCOPED_FIELD_ACU,
  HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU,
  HYBRID_ALGO_RECALL_COLUMN_NAME_ACU,
  HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU,
} from '../../../src/shared/models/hybrid-algo-mode-model';
import {
  getSheetColumnProjection_ACU,
  parseDDLColumnInfos_ACU,
  validateDDLTextAgainstHeaders_ACU,
} from '../../../src/shared/ddl-utils';
import type { Sheet_ACU, TableDataObject_ACU } from '../../../src/shared/models/table-data';
import { reconcileChatTemplate_ACU } from '../../../src/service/template/chat-template-reconciler';
import {
  canEnableHybridAlgoMode_ACU,
  countChronicleRowsForHybridAlgo_ACU,
  getCurrentHybridAlgoModeState_ACU,
  hasPendingHybridAlgoModeEnable_ACU,
  isZeroLayerActiveForHybridAlgoGuard_ACU,
} from '../../../src/service/hybrid-algo-recall/hybrid-algo-mode-state';
import {
  appendRecallTagColumnToChronicleSheet_ACU,
  disableHybridAlgoMode_ACU,
  enableHybridAlgoMode_ACU,
} from '../../../src/service/hybrid-algo-recall/hybrid-algo-mode-transition';
import * as profileRepo_ACU from '../../../src/data/repositories/profile-repo';
import { OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU, isPlotEnabledForFillMode_ACU } from '../../../src/service/fill-mode/fill-mode-gate';
import {
  promoteCurrentChatFillModeForPlotPreset_ACU,
  setCurrentChatFillMode_ACU,
} from '../../../src/service/fill-mode/fill-mode-chat-switch';
import { resolveCurrentChatFillMode_ACU } from '../../../src/service/fill-mode/fill-mode-chat-record';
import { evaluatePromptPreviewGate_ACU } from '../../../src/service/preview/prompt-preview-gate';
import { FILL_MODE_INTROS, fillModeCopy } from '../../../src/presentation-v2/copy/fill-mode-copy';

function buildChronicleSheet(options: { withDDL?: boolean; rows?: Array<Array<string | null>> } = {}): Sheet_ACU {
  const withDDL = options.withDDL !== false;
  const rows = options.rows ?? [];
  return {
    uid: 'sheet_ji_yao_biao',
    name: '纪要表',
    content: [
      ['row_id', '时间跨度', '地点', '纪要', '概览', '编码索引'],
      ...rows,
    ],
    sourceData: {
      note: '轮次日志。\n- 列0: 时间跨度\n- 列1: 地点\n- 列2: 纪要\n- 列3: 概览\n- 列4: 编码索引',
      initNode: '初始化记录。',
      deleteNode: '禁止删除。',
      updateNode: '禁止操作。',
      insertNode: '每轮插入一条纪要记录。',
      ...(withDDL
        ? {
          ddl: `CREATE TABLE sheet_ji_yao_biao ( -- 纪要表
  row_id INTEGER PRIMARY KEY, -- 行号
  time_span TEXT NOT NULL, -- 时间跨度
  location TEXT NOT NULL, -- 地点
  chronicle_text TEXT NOT NULL, -- 纪要
  summary TEXT, -- 概览
  code_index TEXT NOT NULL UNIQUE CHECK(code_index GLOB 'AM[0-9][0-9][0-9][0-9]') -- 编码索引
);`,
        }
        : {}),
    },
    updateConfig: {
      uiSentinel: -1,
      contextDepth: 3,
      updateFrequency: 1,
      batchSize: 1,
      skipFloors: 0,
    },
    exportConfig: {
      enabled: true,
      splitByRow: false,
      entryName: '纪要',
      entryType: 'constant',
      keywords: '编码索引',
      preventRecursion: true,
      injectionTemplate: '<记忆回溯>\n$1\n</记忆回溯>',
      extraIndexEnabled: true,
      extraIndexEntryName: '纪要索引',
      extraIndexColumns: ['概览', '编码索引'],
      extraIndexColumnModes: { 概览: 'index_only', 编码索引: 'both' },
      extraIndexInjectionTemplate: '<已发生的事件概览>\n$1\n</已发生的事件概览>',
      entryPlacement: { position: 'at_depth_as_system', depth: 999, order: 10000 },
      extraIndexPlacement: { position: 'at_depth_as_system', depth: 1000, order: 10010 },
      fixedEntryPlacement: { position: 'at_depth_as_system', depth: 9999, order: 99987 },
      fixedIndexPlacement: { position: 'at_depth_as_system', depth: 9999, order: 99988 },
    },
    orderNo: 6,
  };
}

function buildTemplate(withDDL = true): TableDataObject_ACU {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_ji_yao_biao: buildChronicleSheet({ withDDL }),
  };
}

describe('appendRecallTagColumnToChronicleSheet_ACU（纯函数加列）', () => {
  it('不修改输入对象，正确追加表头、SQLite DDL、动态0基列号说明与导出配置', () => {
    const original = buildChronicleSheet({ withDDL: true });
    const snapshot = JSON.stringify(original);

    const updated = appendRecallTagColumnToChronicleSheet_ACU(original);

    expect(JSON.stringify(original)).toBe(snapshot);
    expect(updated.content[0]).toEqual(['row_id', '时间跨度', '地点', '纪要', '概览', '编码索引', HYBRID_ALGO_RECALL_COLUMN_NAME_ACU]);
    expect(updated.exportConfig.entryType).toBe('keyword');
    expect(updated.exportConfig.splitByRow).toBe(true);
    expect(updated.sourceData.note).toContain(
      '- 列5: 召回标签 - 【必填，严禁留空/省略或填「无」「-」「暂无」等占位符】4 段固定格式「实体:人物(别名)[主],地点 | 概念:主题词1,主题词2 | 重要度:milestone/high/normal/low | 伏笔:伏笔线索或无」；可选扩展「| 暗指:潜台词词」',
    );
    expect(updated.sourceData.note).toContain('值内禁止出现 |、; 或换行');
    expect(updated.sourceData.note).toContain('暗指:');
    expect(updated.sourceData.initNode).toContain('【必填】');
    expect(updated.sourceData.initNode).toContain('列5（召回标签 / recall_tags）');
    expect(updated.sourceData.initNode).toContain('严禁留空、省略或整栏填「无」「-」「暂无」等占位符');
    expect(updated.sourceData.note).not.toContain('线索线:');
    expect(updated.sourceData.note).not.toContain('前因:');
    expect(updated.sourceData.note).not.toContain('伏笔状态:');
    expect(updated.sourceData.note).not.toContain('AMxxxx');
    expect(updated.sourceData.note).not.toContain('已回收');
    expect(updated.sourceData.note).not.toContain('未闭合');
    expect(updated.sourceData.insertNode).toContain('【必填】');
    expect(updated.sourceData.insertNode).toContain('列5（召回标签 / recall_tags）');
    expect(updated.sourceData.insertNode).toContain('严禁留空、省略或整栏填「无」「-」「暂无」等占位符');
    expect(updated.sourceData.insertNode).toContain('[主]与「暗指:」为可选扩展');
    // 默认 updateNode 为禁止类提示时保持原样，不矛盾地注入更新提示
    expect(updated.sourceData.updateNode).toBe('禁止操作。');
    expect(updated.sourceData.insertNode).not.toContain('线索线:');
    expect(updated.sourceData.insertNode).not.toContain('前因:');
    expect(updated.sourceData.insertNode).not.toContain('伏笔状态:');
    expect(updated.sourceData.insertNode).not.toMatch(/\bAM\d{4}\b/);
    expect(updated.sourceData.insertNode).not.toContain('已回收');
    expect(updated.sourceData.insertNode).not.toContain('未闭合');

    const ddl = String(updated.sourceData.ddl || '');
    expect(ddl).toContain('recall_tags TEXT -- 召回标签');
    const cols = parseDDLColumnInfos_ACU(ddl);
    expect(cols.map((c) => c.sqlName)).toEqual([
      'row_id',
      'time_span',
      'location',
      'chronicle_text',
      'summary',
      'code_index',
      HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU,
    ]);
    expect(cols[cols.length - 1].comment).toBe(HYBRID_ALGO_RECALL_COLUMN_NAME_ACU);
    expect(() => validateDDLTextAgainstHeaders_ACU(ddl, updated.content[0] as string[])).not.toThrow();
  });

  it('原生无 DDL 表格仅加表头与说明且重复调用完全幂等', () => {
    const nativeSheet = buildChronicleSheet({ withDDL: false });
    const once = appendRecallTagColumnToChronicleSheet_ACU(nativeSheet);
    const twice = appendRecallTagColumnToChronicleSheet_ACU(once);

    expect(once.sourceData.ddl).toBeUndefined();
    expect(once.content[0]).toEqual(['row_id', '时间跨度', '地点', '纪要', '概览', '编码索引', '召回标签']);
    expect(twice).toEqual(once);
  });

  it('兼容单行 DDL、无分号 DDL 与表级约束', () => {
    const sheet = buildChronicleSheet({ withDDL: false });
    sheet.content = [['row_id', '纪要', '编码索引']];
    sheet.sourceData.ddl = 'CREATE TABLE sheet_ji_yao_biao (row_id INTEGER PRIMARY KEY, chronicle_text TEXT, code_index TEXT, UNIQUE(code_index))';

    const updated = appendRecallTagColumnToChronicleSheet_ACU(sheet);
    const cols = parseDDLColumnInfos_ACU(updated.sourceData.ddl!);
    expect(cols.map((c) => c.sqlName)).toEqual(['row_id', 'chronicle_text', 'code_index', 'recall_tags']);
    expect(updated.sourceData.ddl).toContain('UNIQUE(code_index)');
    expect(updated.sourceData.ddl!.indexOf('recall_tags TEXT')).toBeLessThan(updated.sourceData.ddl!.indexOf('UNIQUE(code_index)'));
    expect(updated.sourceData.note).toContain('- 列2: 召回标签 -');
  });

  it('将召回标签插入【列定义】小节末尾，并同步补齐 initNode 与 6 列 SQL示例且幂等', () => {
    const sheet = buildChronicleSheet({ withDDL: true });
    sheet.content = [['row_id', '编码索引', '时间跨度', '概览', '纪要', '重要对话']];
    sheet.sourceData.note = '轮次日志。\n\n【列定义】（0 基列号）\n- 列0: 编码索引 code_index\n- 列1: 时间跨度 time_span\n- 列2: 概览 summary\n- 列3: 纪要 chronicle_text\n- 列4: 重要对话 key_dialogue\n\n【纪要与对话规范】\n- 客观记录。';
    sheet.sourceData.initNode = '故事初始化时插入首条记录（AM0001）。';
    sheet.sourceData.insertNode = "每轮插入一条记录；code_index、time_span、summary、chronicle_text 必填。\nSQL示例: INSERT INTO chronicle (code_index, time_span, summary, chronicle_text, key_dialogue) VALUES ('AM0002', '2026-03-15 09:00 ~ 2026-03-15 09:30', '会面', '正文', NULL);";

    const once = appendRecallTagColumnToChronicleSheet_ACU(sheet);
    const twice = appendRecallTagColumnToChronicleSheet_ACU(once);

    expect(twice).toEqual(once);
    const note = once.sourceData.note;
    expect(note.indexOf('- 列5: 召回标签 -')).toBeGreaterThan(note.indexOf('- 列4: 重要对话'));
    expect(note.indexOf('- 列5: 召回标签 -')).toBeLessThan(note.indexOf('【纪要与对话规范】'));
    expect(once.sourceData.initNode).toContain('列5（召回标签 / recall_tags）');
    expect(once.sourceData.insertNode).toContain('chronicle_text、recall_tags 必填');
    expect(once.sourceData.insertNode).toContain('INSERT INTO chronicle (code_index, time_span, summary, chronicle_text, key_dialogue, recall_tags) VALUES');
    expect(once.sourceData.insertNode).toContain("重要度:high | 伏笔:药箱下落');");
  });

  it('自定义纪要表允许 updateNode 时同步追加召回标签必填提示且幂等', () => {
    const sheet = buildChronicleSheet({ withDDL: true });
    sheet.sourceData.updateNode = '仅在修正本轮纪要笔误时更新。';

    const once = appendRecallTagColumnToChronicleSheet_ACU(sheet);
    const twice = appendRecallTagColumnToChronicleSheet_ACU(once);

    expect(twice).toEqual(once);
    expect(once.sourceData.updateNode).toContain('【必填】更新纪要行时须同步保持或补全列5（召回标签 / recall_tags）');
    expect(once.sourceData.updateNode).toContain('严禁清空、省略或填「无」「-」「暂无」等占位符');
  });
});

describe('hybrid-algo-mode 守卫、启用、停用与崩溃恢复', () => {
  beforeEach(() => {
    h.chat = [{ is_user: false, mes: '开场白', swipe_id: 0 }];
    h.container = null;
    h.isolationKey = '';
    h.zeroLayerActive = false;
    const tpl = buildTemplate(true);
    h.template = { templateStr: JSON.stringify(tpl), presetName: '默认预设' };
    h.scopeState = null;
    h.tableData = JSON.parse(JSON.stringify(tpl));
    h.strictSave.mockReset().mockResolvedValue(undefined);
    h.setLock.mockReset();
    h.deleteLock.mockReset();
    h.commit.mockReset().mockImplementation(async (nextTemplate: any) => {
      h.scopeState = { templateStr: JSON.stringify(nextTemplate), presetName: '默认预设' };
      const storageMode = nextTemplate?.sheet_ji_yao_biao?.sourceData?.ddl ? 'sqlite' : 'native';
      const plan = await reconcileChatTemplate_ACU({
        baselineData: h.tableData,
        templateData: nextTemplate,
        destructiveChangeConfirmed: false,
        storageMode,
      });
      if (plan.blockers.length > 0) {
        return { saved: false, blockers: plan.blockers };
      }
      h.tableData = plan.candidateData;
      return { saved: true, mode: 'v2_commit' };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('启用守卫：零层激活 / 未加载 / 无纪要表 / 非空纪要表 均 fail-closed 拦截', () => {
    expect(canEnableHybridAlgoMode_ACU(h.tableData)).toEqual({
      canEnable: true,
      chronicleRowCount: 0,
      chronicleSheetKey: 'sheet_ji_yao_biao',
    });

    h.zeroLayerActive = true;
    expect(isZeroLayerActiveForHybridAlgoGuard_ACU()).toBe(true);
    expect(canEnableHybridAlgoMode_ACU(h.tableData)).toMatchObject({
      canEnable: false,
      reason: 'zero_layer_active_locked',
    });
    h.zeroLayerActive = false;

    expect(canEnableHybridAlgoMode_ACU(null)).toMatchObject({
      canEnable: false,
      reason: 'table_not_loaded',
    });

    expect(canEnableHybridAlgoMode_ACU({ sheet_other: { name: '角色表', content: [['row_id', '姓名']] } })).toMatchObject({
      canEnable: false,
      reason: 'chronicle_not_found',
    });

    h.tableData.sheet_ji_yao_biao.content.push(['1', '2024-01-01', '营地', '纪要正文', '概览', 'AM0001']);
    expect(countChronicleRowsForHybridAlgo_ACU(h.tableData)).toBe(1);
    expect(canEnableHybridAlgoMode_ACU(h.tableData)).toMatchObject({
      canEnable: false,
      chronicleRowCount: 1,
      reason: 'chronicle_not_empty',
    });
  });

  it('0 行切入加列并写入独立持久化字段，绝不污染 flightModeByIsolationKey', async () => {
    const res = await enableHybridAlgoMode_ACU();
    expect(res).toEqual({ ok: true, chronicleRowCount: 0 });
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.commit.mock.calls[0][1]).toMatchObject({ source: 'hybrid_algo_mode_enable' });

    expect(h.tableData.sheet_ji_yao_biao.content[0]).toContain('召回标签');
    expect(h.tableData.sheet_ji_yao_biao.sourceData.ddl).toContain('recall_tags TEXT');
    expect(h.tableData.sheet_ji_yao_biao.exportConfig).toMatchObject({ entryType: 'keyword', splitByRow: true });

    const state = getCurrentHybridAlgoModeState_ACU();
    expect(state.enabled).toBe(true);
    expect(state.chronicleSheetKey).toBe('sheet_ji_yao_biao');
    expect(state.recallColumnAdded).toBe(true);
    expect(state.archive?.enabledTemplateStr).toBe(h.scopeState.templateStr);
    expect(state.archive?.chronicleExportConfig).toMatchObject({ entryType: 'constant', splitByRow: false });

    expect(h.container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU]['']).toBeDefined();
    expect(h.container[HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU]).toBeUndefined();
    expect(h.container.flightModeByIsolationKey).toBeUndefined();
    expect(h.container.fillModeByIsolationKey[''].mode).toBe('hybrid_algo');
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'hybrid_algo', recordStatus: 'recorded' });
  });

  it('有纪要数据时严格禁止切入 hybrid_algo', async () => {
    h.tableData.sheet_ji_yao_biao.content.push(['1', '2024-01-01', '营地', '已有纪要', '概览', 'AM0001']);
    const res = await enableHybridAlgoMode_ACU();
    expect(res).toEqual({ ok: false, reason: 'chronicle_not_empty', chronicleRowCount: 1 });
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.container).toBeNull();
  });

  it('0 行切出无需二次确认，移除模板召回标签列并恢复原导出配置，且可再次切回', async () => {
    await expect(enableHybridAlgoMode_ACU()).resolves.toEqual({ ok: true, chronicleRowCount: 0 });

    const disableRes = await disableHybridAlgoMode_ACU({ fillMode: 'llm' });
    expect(disableRes).toEqual({ ok: true, chronicleRowCount: 0 });
    expect(getCurrentHybridAlgoModeState_ACU().enabled).toBe(false);
    expect(h.container.fillModeByIsolationKey[''].mode).toBe('llm');

    // 提交恢复模板中彻底不含召回标签列，且导出配置还原
    const [restoredTemplate, opts] = h.commit.mock.calls[1];
    expect(opts).toMatchObject({ source: 'hybrid_algo_mode_disable' });
    expect(opts.hardDeleteMissingSheets).toBeUndefined();
    expect(restoredTemplate.sheet_ji_yao_biao.content[0]).not.toContain('召回标签');
    expect(restoredTemplate.sheet_ji_yao_biao.sourceData.ddl).not.toContain('recall_tags');
    expect(restoredTemplate.sheet_ji_yao_biao.exportConfig).toMatchObject({ entryType: 'constant', splitByRow: false });

    // 可见投影不含召回标签列
    const projectionAfterDisable = getSheetColumnProjection_ACU(h.tableData.sheet_ji_yao_biao);
    expect(projectionAfterDisable.visibleColumns.map((c) => c.header)).not.toContain('召回标签');

    // 仍为 0 行，允许再次切回 hybrid_algo 且无 DDL 冲突
    const reEnableRes = await enableHybridAlgoMode_ACU();
    expect(reEnableRes).toEqual({ ok: true, chronicleRowCount: 0 });
    const projectionAfterReEnable = getSheetColumnProjection_ACU(h.tableData.sheet_ji_yao_biao);
    expect(projectionAfterReEnable.visibleColumns.map((c) => c.header)).toContain('召回标签');
    expect(projectionAfterReEnable.hiddenPhysicalColumns).not.toContain('recall_tags');
  });

  it('SQLite 模式有纪要数据切出：必须二次确认，确认后协调器自动收进 hiddenPhysicalColumns、数据无损且无法再切回', async () => {
    await expect(enableHybridAlgoMode_ACU()).resolves.toEqual({ ok: true, chronicleRowCount: 0 });

    // 写入 2 条带召回标签的纪要数据
    h.tableData.sheet_ji_yao_biao.content.push(
      ['1', '2024-03-01 10:00 ~ 11:00', '旧诊所', '林建国处理了外伤。', '诊所救治', 'AM0001', '实体:林建国(老林),旧诊所 | 概念:伤病救治 | 重要度:high | 伏笔:药箱下落'],
      ['2', '2024-03-02 12:00 ~ 13:00', '东门', '与守卫交涉物资。', '东门交涉', 'AM0002', '实体:东门 | 概念:交易承诺 | 重要度:normal | 伏笔:无'],
    );

    // 未二次确认：拒绝切出
    await expect(disableHybridAlgoMode_ACU({ fillMode: 'llm' })).resolves.toEqual({
      ok: false,
      reason: 'irreversible_confirmation_required',
      chronicleRowCount: 2,
    });
    expect(getCurrentHybridAlgoModeState_ACU().enabled).toBe(true);

    // 二次确认后切出
    await expect(disableHybridAlgoMode_ACU({ confirmIrreversibleChange: true, fillMode: 'llm' })).resolves.toEqual({
      ok: true,
      chronicleRowCount: 2,
    });

    // 验证真实 reconciler 已把 recall_tags 自动收进 hiddenPhysicalColumns
    const sheet = h.tableData.sheet_ji_yao_biao as Sheet_ACU;
    expect(sheet.sourceData.hiddenPhysicalColumns).toContain('recall_tags');
    const projection = getSheetColumnProjection_ACU(sheet);
    expect(projection.hiddenPhysicalColumns).toContain('recall_tags');
    expect(projection.visibleColumns.map((c) => c.header)).not.toContain('召回标签');

    // 验证历史行与标签内容 100% 无损保留，且原 sourceData/exportConfig 已恢复
    expect(sheet.content).toHaveLength(3);
    expect(sheet.content[1][sheet.content[0].indexOf('召回标签')]).toContain('林建国(老林)');
    expect(sheet.content[2][sheet.content[0].indexOf('召回标签')]).toContain('交易承诺');
    expect(sheet.sourceData.note).not.toContain('召回标签');
    expect(sheet.exportConfig).toMatchObject({ entryType: 'constant', splitByRow: false });

    // 切出后因已有纪要数据，不可再切回 hybrid_algo
    const retryEnable = await enableHybridAlgoMode_ACU();
    expect(retryEnable).toEqual({ ok: false, reason: 'chronicle_not_empty', chronicleRowCount: 2 });
  });

  it('Native 无 DDL 模式有纪要数据切出：协调器自动将「召回标签」收进 hiddenPhysicalColumns 且数据无损', async () => {
    const nativeTpl = buildTemplate(false);
    h.template = { templateStr: JSON.stringify(nativeTpl), presetName: '原生预设' };
    h.tableData = JSON.parse(JSON.stringify(nativeTpl));

    await expect(enableHybridAlgoMode_ACU()).resolves.toEqual({ ok: true, chronicleRowCount: 0 });
    h.tableData.sheet_ji_yao_biao.content.push(
      ['1', '第一天', '营地', '发生事件', '概要', 'AM0001', '实体:主角 | 概念:探索线索 | 重要度:high | 伏笔:旧钥匙'],
    );

    await expect(disableHybridAlgoMode_ACU({ confirmIrreversibleChange: true, fillMode: 'vector' })).resolves.toEqual({
      ok: true,
      chronicleRowCount: 1,
    });

    const sheet = h.tableData.sheet_ji_yao_biao as Sheet_ACU;
    expect(sheet.sourceData.hiddenPhysicalColumns).toContain('召回标签');
    const projection = getSheetColumnProjection_ACU(sheet);
    expect(projection.visibleColumns.map((c) => c.header)).not.toContain('召回标签');
    expect(sheet.content[1][sheet.content[0].indexOf('召回标签')]).toContain('旧钥匙');
  });

  it('零层激活时禁止切入与切出 hybrid_algo', async () => {
    h.zeroLayerActive = true;
    await expect(enableHybridAlgoMode_ACU()).resolves.toMatchObject({
      ok: false,
      reason: 'zero_layer_active_locked',
    });

    h.zeroLayerActive = false;
    await expect(enableHybridAlgoMode_ACU()).resolves.toEqual({ ok: true, chronicleRowCount: 0 });

    h.zeroLayerActive = true;
    await expect(disableHybridAlgoMode_ACU({ confirmIrreversibleChange: true })).resolves.toMatchObject({
      ok: false,
      reason: 'zero_layer_active_locked',
    });
    expect(getCurrentHybridAlgoModeState_ACU().enabled).toBe(true);
  });

  it('启用后模板被手动修改：停用先报 template_scope_changed，确认后才恢复归档', async () => {
    await expect(enableHybridAlgoMode_ACU()).resolves.toEqual({ ok: true, chronicleRowCount: 0 });

    // 模拟用户手动改了模板
    const edited = JSON.parse(h.scopeState.templateStr);
    edited.sheet_ji_yao_biao.sourceData.note += '\n用户自定义规则';
    h.scopeState = { templateStr: JSON.stringify(edited), presetName: '手动修改后' };

    await expect(disableHybridAlgoMode_ACU()).resolves.toMatchObject({
      ok: false,
      reason: 'template_scope_changed',
    });
    expect(getCurrentHybridAlgoModeState_ACU().enabled).toBe(true);

    await expect(disableHybridAlgoMode_ACU({ confirmTemplateScopeChange: true, fillMode: 'llm' })).resolves.toEqual({
      ok: true,
      chronicleRowCount: 0,
    });
    expect(getCurrentHybridAlgoModeState_ACU().enabled).toBe(false);
  });

  it('半完成启用崩溃恢复：模板已提交但状态保存失败时，重试按 pendingEnable 补完不重复提交模板', async () => {
    // 第 1 次 strictSave（写 pendingEnable）成功，第 2 次 strictSave（写正式状态）失败
    h.strictSave
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('宿主保存超时'))
      .mockResolvedValue(undefined);

    const first = await enableHybridAlgoMode_ACU();
    expect(first).toMatchObject({ ok: false, reason: 'state_persist_failed', error: expect.stringContaining('宿主保存超时') });
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(hasPendingHybridAlgoModeEnable_ACU()).toBe(true);
    expect(getCurrentHybridAlgoModeState_ACU().enabled).toBe(false);

    // 再次启用：命中崩溃恢复，不重复调用 commit
    const recovered = await enableHybridAlgoMode_ACU();
    expect(recovered).toEqual({ ok: true, reason: 'recovered_pending_enable', chronicleRowCount: 0 });
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(hasPendingHybridAlgoModeEnable_ACU()).toBe(false);
    expect(getCurrentHybridAlgoModeState_ACU().enabled).toBe(true);
    expect(h.container.fillModeByIsolationKey[''].mode).toBe('hybrid_algo');
  });
});

describe('setCurrentChatFillMode_ACU 5 模式切换矩阵（含 classic ↔ hybrid_algo 与剧情预设联动）', () => {
  beforeEach(() => {
    h.chat = [{ is_user: false, mes: '开场白', swipe_id: 0 }];
    h.container = null;
    h.isolationKey = '';
    h.zeroLayerActive = false;
    const tpl = buildTemplate(true);
    h.template = { templateStr: JSON.stringify(tpl), presetName: '默认预设' };
    h.scopeState = null;
    h.tableData = JSON.parse(JSON.stringify(tpl));
    h.strictSave.mockReset().mockResolvedValue(undefined);
    h.commit.mockReset().mockImplementation(async (nextTemplate: any, options?: any) => {
      h.scopeState = { templateStr: JSON.stringify(nextTemplate), presetName: options?.presetName || '默认预设' };
      const plan = await reconcileChatTemplate_ACU({
        baselineData: h.tableData,
        templateData: nextTemplate,
        destructiveChangeConfirmed: options?.destructiveChangeConfirmed === true,
        hardDeleteMissingSheets: options?.hardDeleteMissingSheets === true,
        storageMode: 'sqlite',
      });
      if (plan.blockers.length > 0) return { saved: false, blockers: plan.blockers };
      h.tableData = plan.candidateData;
      return { saved: true, mode: 'v2_commit' };
    });
  });

  it('classic -> hybrid_algo（有 2 条缺少召回标签的纪要）：未确认补充时先门控拦截，绝不提前停用 classic', async () => {
    await expect(setCurrentChatFillMode_ACU('classic')).resolves.toEqual({ ok: true, mode: 'classic', changed: true });
    expect(h.container.flightModeByIsolationKey[''].enabled).toBe(true);

    // 写入 2 条纪要（均无召回标签）
    h.tableData.sheet_ji_yao_biao.content.push(
      ['1', '2024-01-01', '营地', '纪要1', '概1', 'AM0001'],
      ['2', '2024-01-02', '营地', '纪要2', '概2', 'AM0002'],
    );
    const commitCallsBefore = h.commit.mock.calls.length;

    const result = await setCurrentChatFillMode_ACU('hybrid_algo');
    expect(result).toMatchObject({
      ok: false,
      reason: 'backfill_confirmation_required',
      currentMode: 'classic',
      targetMode: 'hybrid_algo',
      backfillInfo: {
        kind: 'hybrid_algo_recall_tags',
        missingCount: 2,
        totalChronicleRows: 2,
        batchCount: 1,
        concurrency: 1,
      },
    });
    // classic 未被停用、未发生任何模板提交
    expect(h.commit.mock.calls.length).toBe(commitCallsBefore);
    expect(h.container.flightModeByIsolationKey[''].enabled).toBe(true);
    expect(h.container.fillModeByIsolationKey[''].mode).toBe('classic');
  });

  it('classic ↔ hybrid_algo（0 行）互切全链路成功，状态完全隔离', async () => {
    await expect(setCurrentChatFillMode_ACU('classic')).resolves.toEqual({ ok: true, mode: 'classic', changed: true });
    expect(h.container.flightModeByIsolationKey[''].enabled).toBe(true);

    // classic -> hybrid_algo（0 行）
    await expect(setCurrentChatFillMode_ACU('hybrid_algo')).resolves.toEqual({ ok: true, mode: 'hybrid_algo', changed: true });
    expect(h.container.flightModeByIsolationKey[''].enabled).toBe(false);
    expect(h.container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU][''].enabled).toBe(true);
    expect(h.container.fillModeByIsolationKey[''].mode).toBe('hybrid_algo');
    expect(h.tableData.sheet_ji_yao_biao.content[0]).toContain('召回标签');

    // hybrid_algo -> classic（0 行）
    await expect(setCurrentChatFillMode_ACU('classic')).resolves.toEqual({ ok: true, mode: 'classic', changed: true });
    expect(h.container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU][''].enabled).toBe(false);
    expect(h.container.flightModeByIsolationKey[''].enabled).toBe(true);
    expect(h.container.fillModeByIsolationKey[''].mode).toBe('classic');
  });

  it('hybrid_algo -> classic（有 2 条带有效召回标签的纪要）：确认后隐藏列并启用 classic，历史标签完整保留且可直接切回 hybrid_algo', async () => {
    await expect(setCurrentChatFillMode_ACU('hybrid_algo')).resolves.toEqual({ ok: true, mode: 'hybrid_algo', changed: false });
    h.tableData.sheet_ji_yao_biao.content.push(
      ['1', '2024-01-01', '营地', '纪要1', '概1', 'AM0001', '实体:主角 | 概念:探索线索 | 重要度:normal | 伏笔:无'],
      ['2', '2024-01-02', '营地', '纪要2', '概2', 'AM0002', '实体:主角 | 概念:资源补给 | 重要度:normal | 伏笔:无'],
    );

    await expect(setCurrentChatFillMode_ACU('classic')).resolves.toEqual({
      ok: false,
      reason: 'irreversible_confirmation_required',
      currentMode: 'hybrid_algo',
    });

    await expect(setCurrentChatFillMode_ACU('classic', { confirmIrreversibleChange: true })).resolves.toEqual({
      ok: true,
      mode: 'classic',
      changed: true,
    });
    expect(h.container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU][''].enabled).toBe(false);
    expect(h.container.flightModeByIsolationKey[''].enabled).toBe(true);
    expect(h.tableData.sheet_ji_yao_biao.sourceData.hiddenPhysicalColumns).toContain('recall_tags');

    // 全部 2 条纪要在隐藏列中均保留了有效召回标签，无需 LLM 补充即可直接切回 hybrid_algo
    await expect(setCurrentChatFillMode_ACU('hybrid_algo')).resolves.toEqual({
      ok: true,
      mode: 'hybrid_algo',
      changed: true,
    });
    expect(h.container.flightModeByIsolationKey[''].enabled).toBe(false);
    expect(h.container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU][''].enabled).toBe(true);
    const projection = getSheetColumnProjection_ACU(h.tableData.sheet_ji_yao_biao);
    expect(projection.visibleColumns.map((c) => c.header)).toContain('召回标签');
    expect(projection.hiddenPhysicalColumns).not.toContain('recall_tags');
  });

  it('零层激活时 setCurrentChatFillMode_ACU 返回 hybrid_algo_zero_layer_locked', async () => {
    await expect(setCurrentChatFillMode_ACU('llm')).resolves.toEqual({ ok: true, mode: 'llm', changed: true });
    h.zeroLayerActive = true;
    await expect(setCurrentChatFillMode_ACU('hybrid_algo')).resolves.toMatchObject({
      ok: false,
      reason: 'hybrid_algo_zero_layer_locked',
      currentMode: 'llm',
    });
  });

  it('promoteCurrentChatFillModeForPlotPreset_ACU 在 hybrid_algo 下保留模式与召回标签列，仅开启 hybrid_algo 剧情推进开关', async () => {
    const saveMetaSpy = vi.spyOn(profileRepo_ACU, 'saveGlobalMeta_ACU').mockReturnValue(true);
    delete profileRepo_ACU.globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
    try {
      await expect(setCurrentChatFillMode_ACU('hybrid_algo')).resolves.toEqual({ ok: true, mode: 'hybrid_algo', changed: false });
      h.tableData.sheet_ji_yao_biao.content.push(
        ['1', '2024-01-01', '营地', '纪要1', '概1', 'AM0001', '实体:主角 | 概念:探索线索 | 重要度:normal | 伏笔:无'],
      );
      h.commit.mockClear();

      await expect(promoteCurrentChatFillModeForPlotPreset_ACU()).resolves.toEqual({
        ok: true,
        mode: 'hybrid_algo',
        changed: false,
      });
      expect(h.container.fillModeByIsolationKey[''].mode).toBe('hybrid_algo');
      expect(isPlotEnabledForFillMode_ACU('hybrid_algo')).toBe(true);
      expect(h.commit).not.toHaveBeenCalled();
    } finally {
      delete profileRepo_ACU.globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
      saveMetaSpy.mockRestore();
    }
  });

  it('prompt-preview-gate 与 fill-mode-copy 正确展示混合算法召回中文名与文案', async () => {
    await expect(setCurrentChatFillMode_ACU('hybrid_algo')).resolves.toEqual({ ok: true, mode: 'hybrid_algo', changed: false });

    const gate = evaluatePromptPreviewGate_ACU();
    expect(gate.tableFill.available).toBe(false);
    expect(gate.tableFill.blockers[0].reason).toContain('混合算法召回');
    expect(gate.tableFill.blockers[0].reason).not.toContain('实验');
    expect(gate.plot.available).toBe(false);
    expect(gate.plot.blockers[0].reason).toContain('混合算法召回');
    expect(gate.plot.blockers[0].reason).not.toContain('实验');

    expect(FILL_MODE_INTROS.hybrid_algo.label).toBe('混合算法召回');
    expect(fillModeCopy.reject.message('hybrid_algo_chronicle_not_empty', '经典表格模式')).toContain('纪要表已有数据');
    expect(fillModeCopy.reject.message('hybrid_algo_zero_layer_locked', '混合算法召回')).toContain('零层单楼模式');
    expect(fillModeCopy.leaveHybridAlgo.message('LLM模型逻辑召回模式')).toContain('召回标签');
    expect(fillModeCopy.hybridAlgoReadiness.failed('模板异常')).toContain('模板异常');
  });
});
