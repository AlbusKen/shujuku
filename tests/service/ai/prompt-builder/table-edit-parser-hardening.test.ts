/**
 * tests/service/ai/prompt-builder/table-edit-parser-hardening.test.ts
 * T15: 思考块剥离、标签属性/空白、截断未闭合抢救、\n 与全角冒号保真、字符串花括号计数、templateScope 与隐藏列映射
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockLogWarn,
  mockLogError,
  mockResolveTemplateScope,
  mockFilterSheetKeysByTemplateScope,
  mockProjectSheetForTemplateScope,
} = vi.hoisted(() => ({
  mockLogWarn: vi.fn(),
  mockLogError: vi.fn(),
  mockResolveTemplateScope: vi.fn(() => null as any),
  mockFilterSheetKeysByTemplateScope: vi.fn((keys: string[], scope: any) =>
    scope ? keys.filter(k => scope.sheetKeys.has(k)) : [...keys]),
  mockProjectSheetForTemplateScope: vi.fn((sheet: any) => sheet),
}));

let mockSettings: any = { tableEditLastPairOnly: true };

vi.mock('../../../../src/service/runtime/state-manager', () => ({
  get settings_ACU() { return mockSettings; },
  currentJsonTableData_ACU: null,
}));

vi.mock('../../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: mockLogWarn,
  logError_ACU: mockLogError,
  isSummaryOrOutlineTable_ACU: vi.fn(() => false),
}));

vi.mock('../../../../src/service/table/storage-mode', () => ({
  isSqliteMode: vi.fn(() => false),
}));

vi.mock('../../../../src/service/template/chat-scope', () => ({
  ensureStableRowIdsForSeedRows_ACU: (rows: any[]) => rows,
  getEffectiveSeedRowsForSheet_ACU: vi.fn(() => []),
  getSortedSheetKeys_ACU: vi.fn((data: any) => (data ? Object.keys(data).filter(k => k.startsWith('sheet_')) : [])),
  resolveTemplateScope_ACU: (...args: any[]) => mockResolveTemplateScope(...args),
  filterSheetKeysByTemplateScope_ACU: (...args: any[]) => mockFilterSheetKeysByTemplateScope(...args),
  projectSheetForTemplateScope_ACU: (...args: any[]) => mockProjectSheetForTemplateScope(...args),
}));

vi.mock('../../../../src/service/runtime/helpers-remaining', () => ({
  applySummaryIndexSequenceToTable_ACU: vi.fn(),
  formatSummaryIndexCode_ACU: vi.fn(() => 'AM0001'),
  getSummaryIndexColumnIndex_ACU: vi.fn(() => -1),
  isSpecialIndexLockEnabled_ACU: vi.fn(() => false),
  getTableLocksForSheet_ACU: vi.fn(() => ({ rows: new Set(), cols: new Set(), cells: new Set() })),
}));

import {
  escapeControlCharsInsideJsonStrings_ACU,
  extractTableEditInner_ACU,
  extractTableEditTagContent_ACU,
  parseAndApplyTableEditsToData_ACU,
  repairMinorUnterminatedRowObjectJson_ACU,
  sanitizeInvalidJsonEscapesInStrings_ACU,
  stripThinkingBlocksForTableEdit_ACU,
} from '../../../../src/service/ai/prompt-builder/table-edit-parser';

describe('table-edit-parser T15 hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSettings = { tableEditLastPairOnly: true };
    mockResolveTemplateScope.mockReturnValue(null);
  });

  describe('思考块剥离与灵活标签匹配', () => {
    it('剥离 <think>/<thinking>/<thought> 内的草稿 <tableEdit>，仅提取正文真实块', () => {
      const aiResponse = [
        '<think>草稿：<tableEdit>insertRow(0, {"0":"错误草稿"})</tableEdit></think>',
        '<thinking attr="1">二次思考 <tableEdit>deleteRow(0, 0)</tableEdit></thinking>',
        '<thought>分析步骤 <tableEdit>updateRow(0, 0, {"0":"不应执行"})</tableEdit></thought>',
        '< tableEdit lang="dsl" >\ninsertRow(0, {"0": "真实物品", "1": "2"})\n</ tableEdit >',
      ].join('\n');

      const extracted = extractTableEditTagContent_ACU(aiResponse);
      expect(extracted).toBe('insertRow(0, {"0": "真实物品", "1": "2"})');

      const inner = extractTableEditInner_ACU(aiResponse);
      expect(inner?.inner.trim()).toBe('insertRow(0, {"0": "真实物品", "1": "2"})');
    });

    it('仅在思考块内存在 <tableEdit> 且正文无块时返回 null', () => {
      const draftOnly = '<think><tableEdit>insertRow(0, {"0":"草稿"})</tableEdit></think>\n本轮暂无修改。';
      expect(stripThinkingBlocksForTableEdit_ACU(draftOnly).trim()).toBe('本轮暂无修改。');
      expect(extractTableEditTagContent_ACU(draftOnly)).toBeNull();
      expect(extractTableEditInner_ACU(draftOnly)).toBeNull();
    });

    it('自闭合 <think /> 不吞掉后续 <tableEdit>，且嵌套思考块内草稿被完整剥离', () => {
      const withSelfClosing = '<think />\n<tableEdit>\ninsertRow(0, {"0":"保留行"})\n</tableEdit>';
      expect(extractTableEditTagContent_ACU(withSelfClosing)).toBe('insertRow(0, {"0":"保留行"})');

      const withNestedDraft = '<think>外层<think>内层</think>草稿<tableEdit>insertRow(0, {"0":"草稿"})</tableEdit></think>\n<tableEdit>insertRow(0, {"0":"正式"})</tableEdit>';
      expect(extractTableEditTagContent_ACU(withNestedDraft, { useLastPairOnly: false }))
        .toBe('insertRow(0, {"0":"正式"})');
    });
  });

  describe('未闭合 <tableEdit> 截断抢救', () => {
    it('抢救截断块中完整的 DSL 指令行并输出 logWarn 告警，丢弃末尾残缺行', () => {
      const truncated = [
        '<tableEdit>',
        'insertRow(0, {"0": "铁剑", "1": "3"})',
        'deleteRow(0, 1)',
        'insertRow(0, {"0": "被截断的物品", "1": "未完',
      ].join('\n');

      const tagContent = extractTableEditTagContent_ACU(truncated);
      expect(tagContent).toBe('insertRow(0, {"0": "铁剑", "1": "3"})\ndeleteRow(0, 1)');
      expect(mockLogWarn).toHaveBeenCalledWith(expect.stringContaining('未闭合的 <tableEdit> 截断块'));

      const inner = extractTableEditInner_ACU(truncated);
      expect(inner?.mode).toBe('truncated_salvage');
      expect(inner?.inner).toContain('insertRow(0, {"0": "铁剑", "1": "3"})');
      expect(inner?.inner).not.toContain('被截断的物品');
    });

    it('抢救截断块中完整的 SQL 语句并输出 logWarn 告警，丢弃末尾残缺语句', () => {
      const truncatedSql = [
        '<tableEdit>',
        '```sql',
        "INSERT INTO inventory (item_name, quantity) VALUES ('铁剑', 3);",
        "UPDATE inventory SET quantity = 5 WHERE item_name = '未完",
      ].join('\n');

      const tagContent = extractTableEditTagContent_ACU(truncatedSql);
      expect(tagContent).toBe("INSERT INTO inventory (item_name, quantity) VALUES ('铁剑', 3);");
      expect(mockLogWarn).toHaveBeenCalledWith(expect.stringContaining('SQL 语句'));
    });

    it('未闭合块为空或仅含纯废话时保持返回 null', () => {
      expect(extractTableEditTagContent_ACU('<tableEdit>   ')).toBeNull();
      expect(extractTableEditTagContent_ACU('<tableEdit>这是一段解释文字，没有任何指令')).toBeNull();
      expect(extractTableEditInner_ACU('<tableEdit>纯废话')).toBeNull();
    });
  });

  describe('\\n 与中文全角冒号保真、字符串内花括号计数', () => {
    it('合法 JSON 字符串中的 \\n 转义与中文全角冒号 `：` 完整保真（含单行 <tableEdit>）', () => {
      const tableData: any = {
        sheet_0: {
          uid: 'sheet_0',
          name: '纪要表',
          content: [['row_id', '正文', '备注']],
          updateConfig: {},
        },
      };

      const aiResponse = '<tableEdit>insertRow(0, {"0": "第一行\\n第二行", "1": "时间：14:00，状态：正常"})</tableEdit>';
      const result = parseAndApplyTableEditsToData_ACU(aiResponse, tableData, 'standard');

      expect(result).toMatchObject({ success: true, appliedEdits: 1 });
      expect(tableData.sheet_0.content[1][1]).toBe('第一行\n第二行');
      expect(tableData.sheet_0.content[1][2]).toBe('时间：14:00，状态：正常');
    });

    it('多行指令重组忽略 JSON 字符串内部的 { 和 }（含转义引号），不误截断或吞并下一条指令', () => {
      const tableData: any = {
        sheet_0: {
          uid: 'sheet_0',
          name: '测试表',
          content: [['row_id', '字段A', '字段B']],
          updateConfig: {},
        },
      };

      const aiResponse = [
        '<tableEdit>',
        'insertRow(0, {',
        '  "0": "带有 } 和 \\"引号\\" 的文本",',
        '  "1": "第二列"',
        '})',
        'insertRow(0, {"0": "含未配对 { 的单行", "1": "值2"})',
        'insertRow(0, {"0": "第三条指令", "1": "值3"})',
        '</tableEdit>',
      ].join('\n');

      const result = parseAndApplyTableEditsToData_ACU(aiResponse, tableData, 'standard');
      expect(result).toMatchObject({ success: true, appliedEdits: 3 });
      expect(tableData.sheet_0.content[1].slice(1)).toEqual(['带有 } 和 "引号" 的文本', '第二列']);
      expect(tableData.sheet_0.content[2].slice(1)).toEqual(['含未配对 { 的单行', '值2']);
      expect(tableData.sheet_0.content[3].slice(1)).toEqual(['第三条指令', '值3']);
    });
  });

  describe('templateScope 表索引对齐与 hiddenPhysicalColumns 隐藏列映射', () => {
    it('按 templateScope 过滤活跃表索引，且 insertRow / updateRow 将 0 基可见列精准映射回物理列下标', () => {
      const tableData: any = {
        sheet_dormant: {
          uid: 'sheet_dormant',
          name: '休眠表',
          content: [['row_id', '列A'], ['1', '原休眠值']],
          updateConfig: {},
        },
        sheet_active: {
          uid: 'sheet_active',
          name: '角色表',
          sourceData: {
            ddl: 'CREATE TABLE chars (row_id INTEGER PRIMARY KEY, name TEXT, legacy_secret TEXT, status TEXT);',
            hiddenPhysicalColumns: ['legacy_secret'],
          },
          content: [
            ['row_id', '姓名', '旧秘密', '状态'],
            ['1', '艾莉丝', '隐藏原值', '在场'],
          ],
          updateConfig: {},
        },
      };

      mockResolveTemplateScope.mockReturnValue({
        sheetKeys: new Set(['sheet_active']),
        sheets: { sheet_active: tableData.sheet_active },
      });

      const aiResponse = [
        '<tableEdit>',
        // tableIndex=0 指向过滤后的 sheet_active；列 0=姓名(sourceIndex=1)，列 1=状态(sourceIndex=3)
        'updateRow(0, 0, {"0": "艾莉丝·改", "1": "离场"})',
        'insertRow(0, {"0": "林默", "1": "在场"})',
        '</tableEdit>',
      ].join('\n');

      const result = parseAndApplyTableEditsToData_ACU(aiResponse, tableData, 'standard');
      expect(result).toMatchObject({ success: true, appliedEdits: 2, modifiedKeys: ['sheet_active'] });
      // 休眠表未被误改
      expect(tableData.sheet_dormant.content[1][1]).toBe('原休眠值');
      // updateRow 精准写回物理列 1 与 3，物理隐藏列 2 原值不被错位覆盖
      expect(tableData.sheet_active.content[1]).toEqual(['1', '艾莉丝·改', '隐藏原值', '离场']);
      // insertRow 精准写回物理列 1 与 3，物理隐藏列 2 留空串
      expect(tableData.sheet_active.content[2]).toEqual(['2', '林默', '', '在场']);
    });

    it('updateRow / deleteRow 越界行号与非数字列键记录 logWarn 告警', () => {
      const tableData: any = {
        sheet_0: {
          uid: 'sheet_0',
          name: '背包表',
          content: [['row_id', '名称'], ['1', '铁剑']],
          updateConfig: {},
        },
      };

      const aiResponse = [
        '<tableEdit>',
        'updateRow(0, 99, {"0": "越界行"})',
        'deleteRow(0, 99)',
        'updateRow(0, 0, {"item_name": "非数字键", "0": "钢剑"})',
        '</tableEdit>',
      ].join('\n');

      const result = parseAndApplyTableEditsToData_ACU(aiResponse, tableData, 'standard');
      expect(result).toMatchObject({ success: true, appliedEdits: 1 });
      expect(tableData.sheet_0.content[1][1]).toBe('钢剑');

      const warnMessages = mockLogWarn.mock.calls.map(call => String(call[0]));
      expect(warnMessages.some(msg => msg.includes('updateRow 行号越界'))).toBe(true);
      expect(warnMessages.some(msg => msg.includes('deleteRow 行号越界'))).toBe(true);
      expect(warnMessages.some(msg => msg.includes('非数字列键 "item_name"'))).toBe(true);
    });
  });

  describe('T21: JSON 非法转义容错与真机 AM0037 回归', () => {
    it('真机 AM0037 含 \\| 的 insertRow 成功解析且第 5 列写入干净的 |（无反斜杠）', () => {
      const tableData: any = {
        sheet_0: { uid: 'sheet_0', name: '全局数据表', content: [['row_id', 'v']], updateConfig: {} },
        sheet_1: { uid: 'sheet_1', name: '主角信息', content: [['row_id', 'v']], updateConfig: {} },
        sheet_2: { uid: 'sheet_2', name: '角色表', content: [['row_id', 'v']], updateConfig: {} },
        sheet_3: { uid: 'sheet_3', name: '技能表', content: [['row_id', 'v']], updateConfig: {} },
        sheet_4: { uid: 'sheet_4', name: '物品表', content: [['row_id', 'v']], updateConfig: {} },
        sheet_5: { uid: 'sheet_5', name: '任务表', content: [['row_id', 'v']], updateConfig: {} },
        sheet_6: {
          uid: 'sheet_6',
          name: '纪要表',
          content: [['row_id', '编码索引', '时间跨度', '摘要', '纪要正文', '关键对话', '召回标签']],
          updateConfig: {},
        },
      };

      const aiResponse = [
        '<tableEdit>',
        'insertRow(6, {"0":"AM0037","1":"2026-03-15 21:00 ~ 21:40","2":"复古旅馆密谈","3":"寒冬与莉莉交换线索。","4":"莉莉:小心五月花号","5":"实体:寒冬[主],莉莉,艾芙.aic,帕拉塞尔苏斯,五月花号,复古旅馆 \\| 概念:情报交易 \\| 重要度:milestone \\| 伏笔:旧日契约 \\| 暗指:黑潮前兆"})',
        '</tableEdit>',
      ].join('\n');

      const result = parseAndApplyTableEditsToData_ACU(aiResponse, tableData, 'standard');
      expect(result).toMatchObject({ success: true, appliedEdits: 1, modifiedKeys: ['sheet_6'] });
      expect(tableData.sheet_6.content).toHaveLength(2);
      expect(tableData.sheet_6.content[1][1]).toBe('AM0037');
      expect(tableData.sheet_6.content[1][6]).toBe(
        '实体:寒冬[主],莉莉,艾芙.aic,帕拉塞尔苏斯,五月花号,复古旅馆 | 概念:情报交易 | 重要度:milestone | 伏笔:旧日契约 | 暗指:黑潮前兆',
      );
      expect(tableData.sheet_6.content[1][6]).not.toContain('\\|');
    });

    it('混合合法转义与非法转义：精准保留 \\"、\\\\、\\\\|、\\n、\\r、\\t、\\/、\\u4e2d，安全还原 \\| 与 \\\' 等非法转义', () => {
      const rawJson = '{"0":"引\\"号\\"","1":"路径C:\\\\dir","2":"字面反斜杠+竖线:\\\\|保留","3":"行1\\n行2\\r\\t\\/\\u4e2d","4":"非法转义:a \\| b, it\\\'s ok, \\~wave, \\ space, bad\\u123g"}';
      const sanitized = sanitizeInvalidJsonEscapesInStrings_ACU(rawJson);
      const parsed = JSON.parse(sanitized);

      expect(parsed).toEqual({
        '0': '引"号"',
        '1': '路径C:\\dir',
        '2': '字面反斜杠+竖线:\\|保留',
        '3': '行1\n行2\r\t/中',
        '4': "非法转义:a | b, it's ok, ~wave,  space, badu123g",
      });

      // 末尾孤立反斜杠不抛异常且安全剥离
      expect(sanitizeInvalidJsonEscapesInStrings_ACU('{"0":"abc\\')).toBe('{"0":"abc');
      // 合法 JSON 100% 原样返回
      const validJson = '{"0":"a\\"b\\\\c\\\\|d\\n\\r\\t\\/\\b\\f\\u4e2d"}';
      expect(sanitizeInvalidJsonEscapesInStrings_ACU(validJson)).toBe(validJson);
    });

    it('updateRow 含非法转义以及截断抢救路径均正常解析不退化', () => {
      const tableData: any = {
        sheet_0: {
          uid: 'sheet_0',
          name: '纪要表',
          content: [
            ['row_id', '编码', '召回标签'],
            ['1', 'AM0036', '旧标签'],
          ],
          updateConfig: {},
        },
      };

      const truncatedWithInvalidEscapes = [
        '<tableEdit>',
        'updateRow(0, 0, {"1":"实体:寒冬[主] \\| 备注:it\\\'s updated \\\\| 保留反斜杠"})',
        'insertRow(0, {"0":"AM0037","1":"实体:莉莉 \\| 重要度:milestone"})',
        'insertRow(0, {"0":"AM0038","1":"截断未完',
      ].join('\n');

      // 截断抢救提取链路提前清洗非法转义并丢弃尾部残片
      const salvaged = extractTableEditTagContent_ACU(truncatedWithInvalidEscapes);
      expect(salvaged).toBe([
        'updateRow(0, 0, {"1":"实体:寒冬[主] | 备注:it\'s updated \\\\| 保留反斜杠"})',
        'insertRow(0, {"0":"AM0037","1":"实体:莉莉 | 重要度:milestone"})',
      ].join('\n'));

      // 主解析应用链路端到端写入正确
      const result = parseAndApplyTableEditsToData_ACU(truncatedWithInvalidEscapes, tableData, 'standard');
      expect(result).toMatchObject({ success: true, appliedEdits: 2, modifiedKeys: ['sheet_0'] });
      expect(tableData.sheet_0.content[1][2]).toBe("实体:寒冬[主] | 备注:it's updated \\| 保留反斜杠");
      expect(tableData.sheet_0.content[2].slice(1)).toEqual(['AM0037', '实体:莉莉 | 重要度:milestone']);
    });
  });

  describe('Phase 5A: 副表 insertRow/updateRow 未闭合字符串与裸换行容错解析加固', () => {
    const createSubTableData = () => ({
      sheet_0: { uid: 'sheet_0', name: '全局表', content: [['row_id', 'v']], updateConfig: {} },
      sheet_1: { uid: 'sheet_1', name: '主角表', content: [['row_id', 'v']], updateConfig: {} },
      sheet_2: { uid: 'sheet_2', name: '角色表', content: [['row_id', 'v']], updateConfig: {} },
      sheet_3: {
        uid: 'sheet_3',
        name: '纪要副表',
        content: [
          ['row_id', '编码', '摘要', '正文', '标签'],
          ['1', 'AM0001', '初始摘要', '初始正文', '初始标签'],
        ],
        updateConfig: {},
      },
    } as any);

    it('正常 insertRow / updateRow 零影响（不触发容错恢复或错误日志）', () => {
      const tableData = createSubTableData();
      const aiResponse = [
        '<tableEdit>',
        'insertRow(3, {"0":"AM0002","1":"正常摘要","2":"正文第一行\\n正文第二行","3":"标签:正常"})',
        'updateRow(3, 0, {"1":"已更新摘要","2":"包含\\"引号\\"与：冒号"})',
        '</tableEdit>',
      ].join('\n');

      const result = parseAndApplyTableEditsToData_ACU(aiResponse, tableData, 'standard');
      expect(result).toMatchObject({ success: true, appliedEdits: 2, modifiedKeys: ['sheet_3'] });
      expect(tableData.sheet_3.content).toHaveLength(3);
      expect(tableData.sheet_3.content[1].slice(1)).toEqual(['AM0001', '已更新摘要', '包含"引号"与：冒号', '初始标签']);
      expect(tableData.sheet_3.content[2].slice(1)).toEqual(['AM0002', '正常摘要', '正文第一行\n正文第二行', '标签:正常']);
      expect(mockLogError).not.toHaveBeenCalled();
      expect(mockLogWarn).not.toHaveBeenCalled();
    });

    it('字符串值内含未转义裸换行 \\n（含多行正文与 URL）时安全转义并保留真实换行', () => {
      const tableData = createSubTableData();
      const aiResponse = [
        '<tableEdit>',
        'insertRow(3, {"0":"AM0002","1":"长文记录","2":"第一段正文',
        'https://example.com/a//b',
        '第三段正文","3":"召回标签"})',
        'updateRow(3, 0, {"2":"更新第一行',
        '更新第二行"})',
        '</tableEdit>',
      ].join('\n');

      const result = parseAndApplyTableEditsToData_ACU(aiResponse, tableData, 'standard');
      expect(result).toMatchObject({ success: true, appliedEdits: 2, modifiedKeys: ['sheet_3'] });
      expect(tableData.sheet_3.content[1][3]).toBe('更新第一行\n更新第二行');
      expect(tableData.sheet_3.content[2].slice(1)).toEqual([
        'AM0002',
        '长文记录',
        '第一段正文\nhttps://example.com/a//b\n第三段正文',
        '召回标签',
      ]);
      expect(mockLogError).not.toHaveBeenCalled();
      expect(mockLogWarn).toHaveBeenCalledWith(expect.stringContaining('escapeControlChars'));
    });

    it('实机 AM0002 场景：尾部缺失闭合引号（位于 }) 之前）或缺失右花括号/右圆括号时确定性恢复', () => {
      const tableData = createSubTableData();
      const aiResponse = [
        '<tableEdit>',
        // 缺闭合引号，保留 })
        'insertRow(3, {"0":"AM0002","1":"漏引号","2":"正文末尾忘记闭合引号})',
        // 缺右圆括号 )，保留 "}
        'insertRow(3, {"0":"AM0003","1":"漏右圆括号","2":"正文完整"}',
        // 缺右花括号 }，保留 ")
        'insertRow(3, {"0":"AM0004","1":"漏右花括号","2":"正文完整")',
        // 缺闭合引号与右花括号，保留 )
        'insertRow(3, {"0":"AM0005","1":"漏引号与右花括号","2":"正文末尾缺引号和右花括号)',
        // 缺闭合引号且紧跟后续 updateRow，不吞并下一条指令；updateRow 同时含裸换行与漏引号
        'insertRow(3, {"0":"AM0006","1":"不吞并下一行","2":"正文含\\"转义引号\\"})',
        'updateRow(3, 0, {"1":"更新摘要","2":"第一行',
        '第二行缺引号与右圆括号}',
        '</tableEdit>',
      ].join('\n');

      const result = parseAndApplyTableEditsToData_ACU(aiResponse, tableData, 'standard');
      expect(result).toMatchObject({ success: true, appliedEdits: 6, modifiedKeys: ['sheet_3'] });
      expect(tableData.sheet_3.content).toHaveLength(7);
      expect(tableData.sheet_3.content[1].slice(1)).toEqual(['AM0001', '更新摘要', '第一行\n第二行缺引号与右圆括号', '初始标签']);
      expect(tableData.sheet_3.content[2].slice(1)).toEqual(['AM0002', '漏引号', '正文末尾忘记闭合引号', '']);
      expect(tableData.sheet_3.content[3].slice(1)).toEqual(['AM0003', '漏右圆括号', '正文完整', '']);
      expect(tableData.sheet_3.content[4].slice(1)).toEqual(['AM0004', '漏右花括号', '正文完整', '']);
      expect(tableData.sheet_3.content[5].slice(1)).toEqual(['AM0005', '漏引号与右花括号', '正文末尾缺引号和右花括号', '']);
      expect(tableData.sheet_3.content[6].slice(1)).toEqual(['AM0006', '不吞并下一行', '正文含"转义引号"', '']);
      expect(mockLogError).not.toHaveBeenCalled();
    });

    it('正文内含未转义引号后跟逗号引号或花括号，以及叠加尾部缺引号时可安全恢复', () => {
      const tableData = createSubTableData();
      const aiResponse = [
        '<tableEdit>',
        'insertRow(3, {"0":"AM0002","1":"对话","2":"她说"你好", "朋友"微笑并写下 {"k":"v"} 标记"})',
        'insertRow(3, {"0":"AM0003","1":"组合瑕疵","2":"她说"小心"后转身离开})',
        '</tableEdit>',
      ].join('\n');

      const result = parseAndApplyTableEditsToData_ACU(aiResponse, tableData, 'standard');
      expect(result).toMatchObject({ success: true, appliedEdits: 2, modifiedKeys: ['sheet_3'] });
      expect(tableData.sheet_3.content[2][3]).toBe('她说"你好", "朋友"微笑并写下 {"k":"v"} 标记');
      expect(tableData.sheet_3.content[3][3]).toBe('她说"小心"后转身离开');
      expect(mockLogError).not.toHaveBeenCalled();
    });

    it.each([
      ['完全缺失尾部全部定界符（半截截断）', '<tableEdit>insertRow(3, {"0":"AM0002","1":"严重截断到一半</tableEdit>'],
      ['残缺空对象 {)', '<tableEdit>insertRow(3, {)</tableEdit>'],
      ['残缺空对象 {', '<tableEdit>insertRow(3, {</tableEdit>'],
      ['在键名处截断', '<tableEdit>insertRow(3, {"0":"AM0002","1)</tableEdit>'],
      ['冒号后缺值直接闭合 }', '<tableEdit>insertRow(3, {"0":"AM0002","1":})</tableEdit>'],
      ['冒号后缺值直接闭合 )', '<tableEdit>insertRow(3, {"0":"AM0002","1":)</tableEdit>'],
      ['非合法 JSON 对象正文', '<tableEdit>insertRow(3, {not_valid_json_at_all})</tableEdit>'],
      ['畸形连续冒号', '<tableEdit>insertRow(3, {"0":::"损坏冒号"})</tableEdit>'],
      ['非法字面量片段', '<tableEdit>insertRow(3, {"0":"AM0002", 123abc})</tableEdit>'],
      ['命令尾部垃圾字符', '<tableEdit>insertRow(3, {"0":"AM0002","1":"值"}) trailing_garbage</tableEdit>'],
      ['嵌套数组未闭合', '<tableEdit>updateRow(3, 0, {"1":[1, 2)</tableEdit>'],
      ['字符串值内未配对 ( 对应 ) 不误判为命令闭合', '<tableEdit>insertRow(3, {"0":"AM0002","1":"被截断(未闭合)</tableEdit>'],
    ])('真正严重损坏指令仍按既有规范报错（logError），不静默吞错或伪造空行：%s', (_label, aiResponse) => {
      const tableData = createSubTableData();
      const beforeSnapshot = JSON.parse(JSON.stringify(tableData.sheet_3.content));

      const result = parseAndApplyTableEditsToData_ACU(aiResponse, tableData, 'standard');
      expect(result).toMatchObject({ success: true, appliedEdits: 0, modifiedKeys: [] });
      expect(tableData.sheet_3.content).toEqual(beforeSnapshot);
      expect(mockLogError).toHaveBeenCalledWith(
        expect.stringContaining('Failed to parse command line:'),
        expect.any(Error),
      );
    });

    it('deleteRow 缺失右括号保持严格拒收，不自动补全破坏性删除指令', () => {
      const tableData = createSubTableData();
      const beforeSnapshot = JSON.parse(JSON.stringify(tableData.sheet_3.content));

      const deleteResult = parseAndApplyTableEditsToData_ACU('<tableEdit>deleteRow(3, 0</tableEdit>', tableData, 'standard');
      expect(deleteResult).toMatchObject({ success: true, appliedEdits: 0, modifiedKeys: [] });
      expect(tableData.sheet_3.content).toEqual(beforeSnapshot);
    });

    it('纯函数单测：escapeControlCharsInsideJsonStrings_ACU 与 repairMinorUnterminatedRowObjectJson_ACU 精确守卫边界', () => {
      expect(escapeControlCharsInsideJsonStrings_ACU('{\n  "0": "a\nb\tc\rd"\n}')).toBe('{\n  "0": "a\\nb\\tc\\rd"\n}');
      expect(escapeControlCharsInsideJsonStrings_ACU('{"0": "a\\nb"}')).toBe('{"0": "a\\nb"}');

      expect(repairMinorUnterminatedRowObjectJson_ACU('{"0":"AM0002","1":"正文}')).toMatchObject({
        parsed: { '0': 'AM0002', '1': '正文' },
        repairs: ['closeMissingQuoteBeforeBrace'],
      });
      expect(repairMinorUnterminatedRowObjectJson_ACU('{"0":"AM0002","1":"正文",')).toMatchObject({
        parsed: { '0': 'AM0002', '1': '正文' },
        repairs: ['removeTrailingComma', 'closeMissingBrace'],
      });
      // 无任何尾部定界符且 missingClosingParen=true -> 必须返回 null
      expect(repairMinorUnterminatedRowObjectJson_ACU('{"0":"AM0002","1":"截断未完', { missingClosingParen: true })).toBeNull();
      // 空对象残片 / 单空值残片 -> 必须返回 null
      expect(repairMinorUnterminatedRowObjectJson_ACU('{')).toBeNull();
      expect(repairMinorUnterminatedRowObjectJson_ACU('{"0":"}')).toBeNull();
    });
  });
});
