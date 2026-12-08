/**
 * tests/service/ai/prompt-builder/prompt-prepare-hardening.test.ts
 * T15: 原生模式与 SQLite 模式 $0 渲染加固单测
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockGetTableLockIdentities,
  mockGetCurrentFlightModeState,
} = vi.hoisted(() => ({
  mockGetTableLockIdentities: vi.fn(() => ({
    rowIds: new Set<string>(),
    colNames: new Set<string>(),
    cellPairs: [] as [string, string][],
    hasAny: false,
  })),
  mockGetCurrentFlightModeState: vi.fn(() => ({
    enabled: false,
    hiddenRowIds: [] as string[],
    bigSummarySheetKey: '',
  })),
}));

let mockIsSqliteMode = false;
let mockCurrentJsonTableData: any = null;
let mockSettings: any = {};

vi.mock('../../../../src/service/template/chat-scope', () => ({
  getEffectiveSeedRowsForSheet_ACU: vi.fn(() => []),
  ensureChatSheetGuideSeeded_ACU: vi.fn().mockResolvedValue(null),
  attachSeedRowsToCurrentDataFromGuide_ACU: vi.fn(),
  getSortedSheetKeys_ACU: vi.fn((data: any) => (data ? Object.keys(data).filter(k => k.startsWith('sheet_')) : [])),
  resolveTemplateScope_ACU: vi.fn(() => null),
  filterSheetKeysByTemplateScope_ACU: vi.fn((keys: string[]) => [...keys]),
  projectSheetForTemplateScope_ACU: vi.fn((sheet: any) => sheet),
}));

vi.mock('../../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  logError_ACU: vi.fn(),
  isSummaryOrOutlineTable_ACU: vi.fn(() => false),
  normalizeExtractRules_ACU: vi.fn(() => []),
  normalizeExcludeRules_ACU: vi.fn(() => []),
}));

vi.mock('../../../../src/service/runtime/state-manager', () => ({
  get manualExtraHint_ACU() { return ''; },
  get currentChatFileIdentifier_ACU() { return null; },
  get currentJsonTableData_ACU() { return mockCurrentJsonTableData; },
  get settings_ACU() { return mockSettings; },
}));

vi.mock('../../../../src/service/runtime/helpers-table-lock', () => ({
  getTableLockIdentitiesForSheet_ACU: (...args: any[]) => mockGetTableLockIdentities(...args),
}));

vi.mock('../../../../src/data/gateways/worldbook-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/data/gateways/worldbook-gateway')>();
  return {
    ...actual,
    createLorebookReadGuard_ACU: vi.fn(async () => async () => {}),
    listLorebooks_ACU: vi.fn(async () => []),
    getLorebookEntries_ACU: vi.fn(async () => []),
  };
});

vi.mock('../../../../src/service/worldbook/injection-engine', () => ({
  getInjectionTargetLorebook_ACU: vi.fn(async () => null),
}));

vi.mock('../../../../src/data/gateways/character-gateway', () => ({
  getCurrentCharacterWorldbookBinding_ACU: vi.fn(async () => ({ primary: null, additional: [], orderedNames: [] })),
}));

vi.mock('../../../../src/data/gateways/host-state-gateway', () => ({
  getUserName_ACU: vi.fn(() => '用户'),
  getCurrentCharacterCardKey_ACU: vi.fn(() => null),
}));

vi.mock('../../../../src/service/worldbook/pipeline', () => ({
  getCombinedWorldbookContent_ACU: vi.fn().mockResolvedValue(''),
}));

vi.mock('../../../../src/service/agent/agent-worldbook-takeover', () => ({
  resolvePreTakeoverWorldbookSnapshot_ACU: vi.fn(async () => ({
    snapshot: { active: false, selectionSignature: '', createdAt: 0, books: {} },
    expectedSignature: '',
  })),
}));

vi.mock('../../../../src/service/runtime/helpers-remaining', () => ({
  applyContextTagFilters_ACU: vi.fn((content: string) => content),
}));

vi.mock('../../../../src/service/runtime/template-vars/sql-query-var', () => ({
  replaceDbSqlVariables: vi.fn((content: string) => content),
}));

vi.mock('../../../../src/service/table/storage-mode', () => ({
  isSqliteMode: vi.fn(() => mockIsSqliteMode),
}));

vi.mock('../../../../src/service/table/table-storage-strategy', () => ({
  ensureStorageProviderReady_ACU: vi.fn(async () => ({
    mode: 'sqlite',
    isReady: () => true,
    getCurrentData: () => mockCurrentJsonTableData,
  })),
  getStorageRuntimeHealth_ACU: vi.fn(() => ({
    status: 'ready', expectedMode: 'sqlite', activeMode: 'sqlite', loadToken: 1,
  })),
}));

vi.mock('../../../../src/service/flight-mode/flight-mode-state', () => ({
  getCurrentFlightModeState_ACU: (...args: any[]) => mockGetCurrentFlightModeState(...args),
}));

vi.mock('../../../../src/service/flight-mode/flight-mode-hidden-rows', async () =>
  await vi.importActual('../../../../src/service/flight-mode/flight-mode-hidden-rows')
);

import {
  formatTableForSqliteMode,
  prepareAIInput_ACU,
} from '../../../../src/service/ai/prompt-builder/prompt-prepare';
import { DEFAULT_TABLE_TEMPLATE_ACU } from '../../../../src/shared/defaults-json.js';
import { appendRecallTagColumnToChronicleSheet_ACU } from '../../../../src/service/hybrid-algo-recall/hybrid-algo-mode-transition';

describe('prompt-prepare T15 hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSqliteMode = false;
    mockCurrentJsonTableData = null;
    mockSettings = {
      tableContextExtractTags: '',
      tableContextExcludeTags: '',
      tableContextExtractRules: '',
      tableContextExcludeRules: '',
    };
    mockGetTableLockIdentities.mockReturnValue({
      rowIds: new Set(),
      colNames: new Set(),
      cellPairs: [],
      hasAny: false,
    });
    mockGetCurrentFlightModeState.mockReturnValue({
      enabled: false,
      hiddenRowIds: [],
      bigSummarySheetKey: '',
    });
  });

  describe('原生模式 $0 渲染加固', () => {
    it('剥离 SQL示例/更新SQL示例/多行 VALUES，使用 0 基紧凑 JSON 对象渲染行且绝不产生 \\|，且非空表 Insert Trigger 不回退 initNode', async () => {
      const tableData = {
        sheet_0: {
          uid: 'sheet_0',
          name: '全局数据表',
          sourceData: {
            note: '记录当前状态。\nSQL示例: SELECT * FROM global_state;',
            initNode: '初始化唯一条目。',
            insertNode: '',
            updateNode: '每轮更新时间。\n【更新SQL示例（同日推进）】\n更新SQL示例(同日): UPDATE global_state SET cur_time = \'2026-02-03 12:00\' WHERE row_id = 1;\nINSERT INTO global_state (a)\nVALUES (\'x\');',
            deleteNode: '禁止删除。\nSQL示例: DELETE FROM global_state WHERE row_id = 1;',
          },
          content: [
            ['row_id', '地点', '标签', '说明'],
            ['1', '王城,北门', '主线|关键', '第一行\n第二行'],
          ],
          updateConfig: {},
        },
      };

      const result = await prepareAIInput_ACU([], 'standard', null, { tableData });
      const text = result!.tableDataText;

      expect(text).not.toContain('SQL示例');
      expect(text).not.toContain('WHERE row_id = 1');
      expect(text).not.toContain('INSERT INTO global_state');
      expect(text).not.toContain('VALUES (\'x\')');
      expect(text).toContain('- Note: 记录当前状态。');
      expect(text).toContain('- Insert Trigger: N/A');
      expect(text).not.toContain('初始化唯一条目');
      expect(text).toContain('- Update Trigger: 每轮更新时间。');
      expect(text).toContain('  [0] {"0":"王城,北门","1":"主线|关键","2":"第一行\\n第二行"}');
      expect(text).not.toContain('\\|');
    });

    it('T21: 原生模式 $0 渲染含 |、,、"、\\n 的 recall_tags 纪要行时输出合法 JSON 且绝不出现 \\|', async () => {
      const tableData = JSON.parse(JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU));
      const chronicleKey = Object.keys(tableData).find((k) => tableData[k]?.name === '纪要表')!;
      tableData[chronicleKey] = appendRecallTagColumnToChronicleSheet_ACU(tableData[chronicleKey]);
      const recallTags = '实体:寒冬[主],莉莉,艾芙.aic,帕拉塞尔苏斯,五月花号,复古旅馆 | 概念:情报交易,"双引号"测试 | 重要度:milestone | 伏笔:旧日契约';
      tableData[chronicleKey].content.push([
        '37',
        'AM0037',
        '2026-03-15 21:00 ~ 2026-03-15 21:40',
        '复古旅馆密谈,交换底牌',
        '第一段："确认线索"\n第二段：约定次日会合',
        '莉莉:"小心五月花号"',
        recallTags,
      ]);

      const result = await prepareAIInput_ACU([], 'full', [chronicleKey], { tableData });
      const text = result!.tableDataText;

      expect(text).not.toContain('\\|');
      const rowLine = text.split('\n').find((line) => line.trim().startsWith('[0] '));
      expect(rowLine).toBeDefined();
      const jsonPart = rowLine!.trim().slice('[0] '.length);
      const parsed = JSON.parse(jsonPart);
      expect(parsed).toEqual({
        '0': 'AM0037',
        '1': '2026-03-15 21:00 ~ 2026-03-15 21:40',
        '2': '复古旅馆密谈,交换底牌',
        '3': '第一段："确认线索"\n第二段：约定次日会合',
        '4': '莉莉:"小心五月花号"',
        '5': recallTags,
      });
    });

    it('补齐原生模式锁定软提示（映射为 0 基行号与可见列标）', async () => {
      mockGetTableLockIdentities.mockReturnValue({
        rowIds: new Set(['r1']),
        colNames: new Set(['状态']),
        cellPairs: [['r2', '姓名']],
        hasAny: true,
      });

      const tableData = {
        sheet_0: {
          uid: 'sheet_0',
          name: '角色表',
          sourceData: {
            ddl: 'CREATE TABLE chars (row_id INTEGER PRIMARY KEY, name TEXT, legacy TEXT, status TEXT);',
            hiddenPhysicalColumns: ['legacy'],
          },
          content: [
            ['row_id', '姓名', '旧备注', '状态'],
            ['r1', '艾莉丝', '隐藏1', '在场'],
            ['r2', '林默', '隐藏2', '离场'],
          ],
          updateConfig: {},
        },
      };

      const result = await prepareAIInput_ACU([], 'standard', null, { tableData });
      const text = result!.tableDataText;

      expect(text).toContain('[锁定]');
      expect(text).toContain('锁定行（禁止 updateRow/deleteRow）：行[0]');
      expect(text).toContain('锁定列（禁止修改该列任何值）：[1:状态]');
      expect(text).toContain('锁定单元格（禁止修改）：(行[1], [0:姓名])');
    });

    it('原生模式空表含「无需初始化」或「不得以初始化为由」时输出中性提示', async () => {
      const tableData = {
        sheet_0: {
          uid: 'sheet_0',
          name: '大总结表',
          sourceData: {
            note: '仅达到阈值后汇总。',
            initNode: '开局无需初始化，不得以初始化为由写入空总结。',
          },
          content: [['row_id', '总结']],
          updateConfig: {},
        },
      };

      const result = await prepareAIInput_ACU([], 'standard', null, { tableData });
      expect(result!.tableDataText).toContain('该表格当前为空，请严格按上方 Init Trigger 规则决定是否写入。');
      expect(result!.tableDataText).not.toContain('请进行初始化');
    });

    it('flight_mode 隐藏全部纪要行后注入下一编码递增提示，防止从 AM0001 重编', async () => {
      mockGetCurrentFlightModeState.mockReturnValue({
        enabled: true,
        hiddenRowIds: ['1', '2', '3'],
        bigSummarySheetKey: 'sheet_summary',
      });
      const tableData = {
        sheet_chronicle: {
          uid: 'sheet_chronicle',
          name: '纪要表',
          sourceData: { note: '轮次日志', initNode: '插入记录' },
          content: [
            ['row_id', '时间跨度', '纪要', '编码索引'],
            ['1', 't1', '事件1', 'AM0001'],
            ['2', 't2', '事件2', 'AM0002'],
            ['3', 't3', '事件3', 'AM0007'],
          ],
          updateConfig: {},
        },
      };

      const result = await prepareAIInput_ACU([], 'standard', null, { tableData });
      expect(result!.tableDataText).toContain('已有隐藏纪要 3 条，新增编码须从 AM0008 递增');
      expect(result!.tableDataText).not.toContain('该表格为空，请进行初始化');
    });
  });

  describe('SQLite 模式 $0 渲染加固', () => {
    beforeEach(() => {
      mockIsSqliteMode = true;
    });

    it('多行 INSERT/UPDATE/DELETE Trigger 每行补齐 -- 注释前缀，并转义单元格竖线与换行', () => {
      const table = {
        name: '背包物品表',
        sourceData: {
          ddl: 'CREATE TABLE inventory (row_id INTEGER PRIMARY KEY, item_name TEXT, recall_tags TEXT);',
          note: '备注1\n备注2',
          insertNode: '获得新物品时插入。\nSQL示例: INSERT INTO inventory (item_name, recall_tags) VALUES (\'剑\', \'武器\');',
          updateNode: '数量变化时更新。\n第二行更新说明',
          deleteNode: '耗尽时删除。\n第二行删除说明',
        },
        content: [
          ['row_id', 'item_name', 'recall_tags'],
          ['1', '长剑\n精钢', '武器|主力|近战'],
        ],
        updateConfig: {},
      };

      const result = formatTableForSqliteMode(table, 0, 'sheet_0', null);
      expect(result).toContain('-- Note: 备注1\n-- 备注2');
      expect(result).toContain('-- INSERT: 获得新物品时插入。\n-- SQL示例: INSERT INTO inventory');
      expect(result).toContain('-- UPDATE: 数量变化时更新。\n-- 第二行更新说明');
      expect(result).toContain('-- DELETE: 耗尽时删除。\n-- 第二行删除说明');
      expect(result).toContain('-- | 1 | 长剑\\n精钢 | 武器\\|主力\\|近战 |');
    });

    it('空表分支仅输出 Note + INIT，绝不输出 INSERT: 禁止 / UPDATE / DELETE', () => {
      const table = {
        name: '全局状态表',
        sourceData: {
          ddl: 'CREATE TABLE global_state (row_id INTEGER PRIMARY KEY, location TEXT);',
          note: '全局状态仅保留一行。',
          initNode: '开局插入唯一条目。',
          insertNode: '禁止。',
          updateNode: '每轮更新。',
          deleteNode: '禁止删除。',
        },
        content: [['row_id', 'location']],
        updateConfig: {},
      };

      const result = formatTableForSqliteMode(table, 0, 'sheet_0', null);
      expect(result).toContain('-- Note: 全局状态仅保留一行。');
      expect(result).toContain('-- INIT: 开局插入唯一条目。');
      expect(result).not.toContain('-- INSERT:');
      expect(result).not.toContain('-- UPDATE:');
      expect(result).not.toContain('-- DELETE:');
    });

    it('空表 INIT 含「无需初始化」或「不得以初始化为由」时输出中性提示', () => {
      const table = {
        name: '大总结表',
        sourceData: {
          ddl: 'CREATE TABLE big_summary (row_id INTEGER PRIMARY KEY, summary TEXT);',
          initNode: '开局无需初始化，不得以初始化为由强行写入。',
        },
        content: [['row_id', 'summary']],
        updateConfig: {},
      };

      const result = formatTableForSqliteMode(table, 0, 'sheet_0', null);
      expect(result).toContain('-- (该表格当前为空，请严格按上方 INIT 规则决定是否写入。)');
      expect(result).not.toContain('请进行初始化');
    });

    it('多表渲染时免责声明上提为 $0 全局单次声明，且尾部说明中性兼容工具与正文模式', async () => {
      const tableData = {
        sheet_0: {
          uid: 't0',
          name: '表一',
          sourceData: { ddl: 'CREATE TABLE table_one (row_id INTEGER PRIMARY KEY, v TEXT);' },
          content: [['row_id', 'v'], ['1', 'a']],
          updateConfig: {},
        },
        sheet_1: {
          uid: 't1',
          name: '表二',
          sourceData: { ddl: 'CREATE TABLE table_two (row_id INTEGER PRIMARY KEY, v TEXT);' },
          content: [['row_id', 'v'], ['1', 'b']],
          updateConfig: {},
        },
        sheet_2: {
          uid: 't2',
          name: '表三',
          sourceData: { ddl: 'CREATE TABLE table_three (row_id INTEGER PRIMARY KEY, v TEXT);' },
          content: [['row_id', 'v'], ['1', 'c']],
          updateConfig: {},
        },
      };

      const result = await prepareAIInput_ACU([], 'standard', null, { tableData });
      const text = result!.tableDataText;

      // 全局单次声明仅出现 1 次，而不是每表重复 3 次
      expect(text.match(/\[SQL 写入契约\]/g)).toHaveLength(1);
      expect(text.match(/Note\/Trigger 中与其不一致的示例不得照抄/g)).toHaveLength(1);
      // 尾部说明中性表述，与 table_sql 工具模式无冲突
      expect(text).toContain('若通过工具提交则写入 sql 参数，否则写入 <tableEdit> 标签内');
      expect(text).not.toContain('请在 <tableEdit> 标签内仅使用');
    });
  });

  describe('T17 新版默认 8 表模板渲染验证（Native 与 SQLite 模式）', () => {
    function buildPopulatedDefaultTemplateData() {
      const tpl = JSON.parse(JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU));
      // 给各表补一行示例数据以同时覆盖非空表的 Insert/Update/Delete Trigger 渲染
      for (const key of Object.keys(tpl).filter((k) => k.startsWith('sheet_'))) {
        const headers = tpl[key].content[0];
        tpl[key].content.push(headers.map((_: unknown, idx: number) => (idx === 0 ? '1' : `值${idx}`)));
      }
      return tpl;
    }

    it('原生模式渲染新版默认 8 表模板时干净剥离全部 SQL 示例噪音，无残留 WHERE row_id / INSERT INTO', async () => {
      mockIsSqliteMode = false;
      const tableData = buildPopulatedDefaultTemplateData();

      const result = await prepareAIInput_ACU([], 'full', null, { tableData });
      const text = result!.tableDataText;

      expect(text).toContain('[0:全局数据表]');
      expect(text).toContain('[6:纪要表]');
      expect(text).toContain('[7:选项表]');
      expect(text).not.toContain('SQL示例');
      expect(text).not.toContain('WHERE row_id');
      expect(text).not.toContain('INSERT INTO');
      expect(text).not.toContain('UPDATE ');
      expect(text).not.toContain('DELETE FROM');
    });

    it('SQLite 模式渲染新版默认 8 表模板（含 hybrid_algo 6 列纪要表）时所有多行注释均有 -- 前缀且含 recall_tags 6 列示例', async () => {
      mockIsSqliteMode = true;
      const tableData = buildPopulatedDefaultTemplateData();
      const chronicleKey = Object.keys(tableData).find((k) => tableData[k]?.name === '纪要表')!;
      tableData[chronicleKey] = appendRecallTagColumnToChronicleSheet_ACU(tableData[chronicleKey]);

      const result = await prepareAIInput_ACU([], 'full', null, { tableData });
      const text = result!.tableDataText;

      expect(text).toContain('CREATE TABLE global_state');
      expect(text).toContain('CREATE TABLE chronicle');
      expect(text).toContain('recall_tags TEXT -- 召回标签');
      expect(text).toContain('INSERT INTO chronicle (code_index, time_span, summary, chronicle_text, key_dialogue, recall_tags) VALUES');
      // 校验除 CREATE TABLE 定义体、空行外，没有任何漏加 -- 前缀的裸说明行
      let insideCreateTable = false;
      for (const line of text.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (/^CREATE\s+TABLE\b/i.test(trimmed)) {
          insideCreateTable = true;
          continue;
        }
        if (insideCreateTable) {
          if (/^\)\s*;/.test(trimmed)) insideCreateTable = false;
          continue;
        }
        expect(trimmed.startsWith('--')).toBe(true);
      }
    });

    it('空表状态下：原生与 SQLite 模式对 T17「留空不插行」可选表输出中性提示、对必选表保留初始化提示，且 SQLite 空表不输出 INSERT: 禁止', async () => {
      const emptyTplNative = JSON.parse(JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU));
      mockIsSqliteMode = false;
      const nativeRes = await prepareAIInput_ACU([], 'full', null, { tableData: emptyTplNative });
      const nativeText = nativeRes!.tableDataText;
      expect(nativeText).not.toContain('SQL示例');
      expect(nativeText).not.toContain('WHERE row_id');
      expect(nativeText).toContain('[3:主角技能表]');
      expect(nativeText).toContain('留空不插行');
      expect(nativeText).toContain('(该表格当前为空，请严格按上方 Init Trigger 规则决定是否写入。)');
      expect(nativeText).toContain('(该表格为空，请进行初始化。)');

      const emptyTplSql = JSON.parse(JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU));
      mockIsSqliteMode = true;
      const sqlRes = await prepareAIInput_ACU([], 'full', null, { tableData: emptyTplSql });
      const sqlText = sqlRes!.tableDataText;
      expect(sqlText).not.toContain('-- INSERT: 禁止');
      expect(sqlText).not.toContain('-- UPDATE:');
      expect(sqlText).not.toContain('-- DELETE:');
      expect(sqlText).toContain('-- (该表格当前为空，请严格按上方 INIT 规则决定是否写入。)');
      expect(sqlText).toContain('-- (该表格为空，请进行初始化。)');
    });

    it('SQLite 模式渲染 hybrid_algo 纪要表数据行时正确转义 recall_tags 中的竖线 |', async () => {
      mockIsSqliteMode = true;
      const tableData = JSON.parse(JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU));
      const chronicleKey = Object.keys(tableData).find((k) => tableData[k]?.name === '纪要表')!;
      tableData[chronicleKey] = appendRecallTagColumnToChronicleSheet_ACU(tableData[chronicleKey]);
      tableData[chronicleKey].content.push([
        '1',
        'AM0001',
        '2026-03-15 09:00 ~ 2026-03-15 09:30',
        '茶馆会面',
        '本轮纪要正文',
        '林默:货单异常',
        '实体:林默[主],老街茶馆 | 概念:线索调查 | 重要度:high | 伏笔:货单去向',
      ]);

      const result = await prepareAIInput_ACU([], 'full', [chronicleKey], { tableData });
      expect(result!.tableDataText).toContain('实体:林默[主],老街茶馆 \\| 概念:线索调查 \\| 重要度:high \\| 伏笔:货单去向');
    });

    it('原生（JSON）与 SQLite 模式渲染含可见召回标签列的纪要表时均输出必填列约束，隐藏该列时不输出', async () => {
      const baseData = JSON.parse(JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU));
      const chronicleKey = Object.keys(baseData).find((k) => baseData[k]?.name === '纪要表')!;
      baseData[chronicleKey] = appendRecallTagColumnToChronicleSheet_ACU(baseData[chronicleKey]);

      mockIsSqliteMode = false;
      const nativeRes = await prepareAIInput_ACU([], 'full', [chronicleKey], { tableData: JSON.parse(JSON.stringify(baseData)) });
      expect(nativeRes!.tableDataText).toContain('[必填列约束]');
      expect(nativeRes!.tableDataText).toContain('「召回标签」为【必填项】');
      expect(nativeRes!.tableDataText).toContain('严禁留空、省略或整栏填「无」「-」「暂无」等占位符');
      expect(nativeRes!.tableDataText).not.toContain('INSERT INTO');

      mockIsSqliteMode = true;
      const sqlRes = await prepareAIInput_ACU([], 'full', [chronicleKey], { tableData: JSON.parse(JSON.stringify(baseData)) });
      expect(sqlRes!.tableDataText).toContain('-- [必填列约束]');
      expect(sqlRes!.tableDataText).toContain('「recall_tags（召回标签）」为【必填项】');
      expect(sqlRes!.tableDataText).toContain('严禁省略该列、写 NULL、留空或整栏填「无」「-」「暂无」等占位符');

      // 隐藏 recall_tags 列（例如从 hybrid_algo 切出后）不应再提示必填
      const hiddenData = JSON.parse(JSON.stringify(baseData));
      hiddenData[chronicleKey].sourceData.hiddenPhysicalColumns = ['recall_tags'];
      mockIsSqliteMode = true;
      const hiddenSqlRes = await prepareAIInput_ACU([], 'full', [chronicleKey], { tableData: hiddenData });
      expect(hiddenSqlRes!.tableDataText).not.toContain('[必填列约束]');

      mockIsSqliteMode = false;
      const hiddenNativeData = JSON.parse(JSON.stringify(baseData));
      delete hiddenNativeData[chronicleKey].sourceData.ddl;
      hiddenNativeData[chronicleKey].sourceData.hiddenPhysicalColumns = ['召回标签'];
      const hiddenNativeRes = await prepareAIInput_ACU([], 'full', [chronicleKey], { tableData: hiddenNativeData });
      expect(hiddenNativeRes!.tableDataText).not.toContain('[必填列约束]');
    });
  });
});
