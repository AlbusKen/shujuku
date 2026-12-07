/**
 * tests/service/worldbook/chronicle-blue-light-and-hide-col.test.ts
 * 共享纪要蓝灯切换（applyChronicleTableBlueLights_ACU）与世界书导出隐藏召回标签列 单元测试
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  worldbookApiAvailable: true,
  targetLorebook: 'test-lorebook' as string | null,
  isolationPrefix: '',
  summaryTable: {
    summaryKey: 'sheet_chronicle',
    table: {
      name: '纪要表',
      exportConfig: {
        entryName: '纪要',
        entryType: 'keyword',
      },
    },
  } as any,
  entries: [] as any[],
  getEntries: vi.fn(async () => h.entries),
  setEntries: vi.fn(async (_book: string, _updates: any[]) => {}),
  createEntries: vi.fn(async (_book: string, _entries: any[]) => {}),
  deleteEntries: vi.fn(async (_book: string, _uids: any[]) => {}),
  saveSettings: vi.fn(),
  settings: {
    dataIsolationEnabled: false,
    dataIsolationCode: '',
    knownCustomEntryNames: [] as string[],
  } as any,
  flightModeState: { enabled: false, hiddenRowIds: [] as string[], bigSummarySheetKey: '' },
}));

vi.mock('../../../src/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/utils')>();
  return {
    ...actual,
    logDebug_ACU: vi.fn(),
    logWarn_ACU: vi.fn(),
    logError_ACU: vi.fn(),
  };
});

vi.mock('../../../src/service/settings/settings-readers', () => ({
  getCurrentWorldbookConfig_ACU: () => ({ zeroTkOccupyMode: false }),
}));

vi.mock('../../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: (...args: any[]) => h.saveSettings(...args),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get settings_ACU() { return h.settings; },
  currentChatFileIdentifier_ACU: 'chat-test',
  getCurrentIsolationKey_ACU: () => 'iso-test',
}));

vi.mock('../../../src/service/template/chat-scope', () => ({
  getSortedSheetKeys_ACU: (data: Record<string, any>) => Object.keys(data || {}).filter((key) => key.startsWith('sheet_')),
}));

vi.mock('../../../src/service/flight-mode/flight-mode-state', () => ({
  getCurrentFlightModeState_ACU: () => h.flightModeState,
}));

vi.mock('../../../src/service/fill-mode/fill-mode-gate', () => ({
  isVectorPipelineEnabledForCurrentChat_ACU: () => false,
}));

vi.mock('../../../src/service/worldbook/injection-engine-state', () => ({
  getInjectionTargetLorebook_ACU: async () => h.targetLorebook,
  getIsolationPrefix_ACU: () => h.isolationPrefix,
}));

vi.mock('../../../src/service/worldbook/injection-engine', () => ({
  getInjectionTargetLorebook_ACU: async () => h.targetLorebook,
  getIsolationPrefix_ACU: () => h.isolationPrefix,
}));

vi.mock('../../../src/data/gateways/worldbook-gateway', () => ({
  isWorldbookApiAvailable_ACU: () => h.worldbookApiAvailable,
  getLorebookEntries_ACU: (...args: any[]) => h.getEntries(...args),
  setLorebookEntries_ACU: (...args: any[]) => h.setEntries(...args),
  createLorebookEntries_ACU: (...args: any[]) => h.createEntries(...args),
  deleteLorebookEntries_ACU: (...args: any[]) => h.deleteEntries(...args),
  WorldbookHostApiUnavailableError_ACU: class WorldbookHostApiUnavailableError_ACU extends Error {},
}));

vi.mock('../../../src/service/worldbook/worldbook-service', () => ({
  isWorldbookApiAvailable_ACU: () => h.worldbookApiAvailable,
  getLorebookEntries_ACU: (...args: any[]) => h.getEntries(...args),
  setLorebookEntries_ACU: (...args: any[]) => h.setEntries(...args),
  createLorebookEntries_ACU: (...args: any[]) => h.createEntries(...args),
  deleteLorebookEntries_ACU: (...args: any[]) => h.deleteEntries(...args),
}));

vi.mock('../../../src/service/vector/summary-vector-index-archive-service', () => ({
  findSummaryTable_ACU: () => h.summaryTable,
}));

import {
  applyChronicleTableBlueLights_ACU,
  isHybridAlgoRecallTagColumn_ACU,
} from '../../../src/service/worldbook/chronicle-blue-light';
import {
  __resetCustomTableExportStateForTests_ACU,
  updateCustomTableExports_ACU,
} from '../../../src/service/worldbook/injection-engine-custom';
import {
  projectWorldbookTable_ACU,
  updateImportantPersonsRelatedEntries_ACU,
  updateOutlineTableEntry_ACU,
  updateSummaryTableEntries_ACU,
} from '../../../src/service/worldbook/injection-engine-entries';
import { getSheetColumnProjection_ACU } from '../../../src/shared/ddl-utils';

beforeEach(() => {
  vi.clearAllMocks();
  __resetCustomTableExportStateForTests_ACU();
  h.worldbookApiAvailable = true;
  h.targetLorebook = 'test-lorebook';
  h.isolationPrefix = '';
  h.summaryTable = {
    summaryKey: 'sheet_chronicle',
    table: {
      name: '纪要表',
      exportConfig: {
        entryName: '纪要',
        entryType: 'keyword',
      },
    },
  };
  h.entries = [];
  h.getEntries.mockImplementation(async () => h.entries);
  h.setEntries.mockImplementation(async () => {});
  h.createEntries.mockImplementation(async () => {});
  h.deleteEntries.mockImplementation(async () => {});
  h.settings.knownCustomEntryNames = [];
  h.flightModeState = { enabled: false, hiddenRowIds: [], bigSummarySheetKey: '' };
});

describe('isHybridAlgoRecallTagColumn_ACU', () => {
  it('识别召回标签、召回锚点与 recall_tags（忽略前后空白与大小写）', () => {
    expect(isHybridAlgoRecallTagColumn_ACU('召回标签')).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU('  召回标签  ')).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU('召回锚点')).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU(' recall_tags ')).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU('RECALL_TAGS')).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU('自定义展示名', 'recall_tags')).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU('自定义展示名', '  RECALL_TAGS  ')).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU(undefined, '召回锚点')).toBe(true);
  });

  it('普通列与空值返回 false', () => {
    expect(isHybridAlgoRecallTagColumn_ACU('概要', 'summary')).toBe(false);
    expect(isHybridAlgoRecallTagColumn_ACU('编码索引', 'index_code')).toBe(false);
    expect(isHybridAlgoRecallTagColumn_ACU('标签', 'tags')).toBe(false);
    expect(isHybridAlgoRecallTagColumn_ACU('recall_tag', 'recall_tag')).toBe(false);
    expect(isHybridAlgoRecallTagColumn_ACU('', '')).toBe(false);
    expect(isHybridAlgoRecallTagColumn_ACU(null, undefined)).toBe(false);
  });
});

describe('applyChronicleTableBlueLights_ACU', () => {
  beforeEach(() => {
    h.entries = [
      { uid: 1, comment: 'TavernDB-ACU-CustomExport-纪要-1', keys: ['AM0001'], type: 'constant' },
      { uid: 2, comment: 'TavernDB-ACU-CustomExport-纪要-2', keys: ['AM0002'], type: 'keyword' },
      { uid: 3, comment: 'TavernDB-ACU-CustomExport-纪要-3', keys: ['AM0003'], type: 'keyword' },
      { uid: 4, comment: 'TavernDB-ACU-CustomExport-纪要索引', keys: [], type: 'constant' },
      { uid: 5, comment: 'TavernDB-ACU-CustomExport-人物-1', keys: ['AM0002'], type: 'keyword' },
    ];
  });

  it('选中指定 indexCode 切为蓝灯，其余纪要行恢复绿灯，且不影响纪要索引与其他条目', async () => {
    const applied = vi.fn();
    const count = await applyChronicleTableBlueLights_ACU(['AM0002'], {
      onEntriesApplied: applied,
    });

    expect(count).toBe(1);
    expect(h.setEntries).toHaveBeenCalledTimes(1);
    expect(h.setEntries).toHaveBeenCalledWith('test-lorebook', [
      { uid: 1, type: 'keyword' },
      { uid: 2, type: 'constant' },
    ]);
    expect(applied).toHaveBeenCalledTimes(1);
    expect(applied).toHaveBeenCalledWith('test-lorebook', [
      { uid: 1, type: 'keyword' },
      { uid: 2, type: 'constant' },
      { uid: 3, type: 'keyword' },
    ]);
  });

  it('{ all: true } 时将全部纪要行切为蓝灯并返回总数', async () => {
    const applied = vi.fn();
    const count = await applyChronicleTableBlueLights_ACU([], {
      all: true,
      onEntriesApplied: applied,
    });

    expect(count).toBe(3);
    expect(h.setEntries).toHaveBeenCalledWith('test-lorebook', [
      { uid: 2, type: 'constant' },
      { uid: 3, type: 'constant' },
    ]);
    expect(applied).toHaveBeenCalledWith('test-lorebook', [
      { uid: 1, type: 'constant' },
      { uid: 2, type: 'constant' },
      { uid: 3, type: 'constant' },
    ]);
  });

  it('空选中撤回全部蓝灯并恢复模板绿灯', async () => {
    const applied = vi.fn();
    const count = await applyChronicleTableBlueLights_ACU([], {
      onEntriesApplied: applied,
    });

    expect(count).toBe(0);
    expect(h.setEntries).toHaveBeenCalledWith('test-lorebook', [
      { uid: 1, type: 'keyword' },
    ]);
    expect(applied).toHaveBeenCalledWith('test-lorebook', [
      { uid: 1, type: 'keyword' },
      { uid: 2, type: 'keyword' },
      { uid: 3, type: 'keyword' },
    ]);
  });

  it('onEntriesApplied 仅在 setLorebookEntries 完成后触发，且 assertActive 中断时阻止写入与回调', async () => {
    let finishWrite!: () => void;
    let writeStarted!: () => void;
    const writing = new Promise<void>((resolve) => { writeStarted = resolve; });
    h.setEntries.mockImplementationOnce(() => {
      writeStarted();
      return new Promise<void>((resolve) => { finishWrite = resolve; });
    });

    const applied = vi.fn();
    const pending = applyChronicleTableBlueLights_ACU(['AM0003'], { onEntriesApplied: applied });
    await writing;
    expect(applied).not.toHaveBeenCalled();
    finishWrite();
    await expect(pending).resolves.toBe(1);
    expect(applied).toHaveBeenCalledTimes(1);

    // assertActive 抛出时立即中止，不写世界书、不触发回调
    const appliedAborted = vi.fn();
    h.setEntries.mockClear();
    await expect(applyChronicleTableBlueLights_ACU(['AM0002'], {
      assertActive: () => { throw new DOMException('已取消', 'AbortError'); },
      onEntriesApplied: appliedAborted,
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(h.setEntries).not.toHaveBeenCalled();
    expect(appliedAborted).not.toHaveBeenCalled();
  });

  it('支持隔离前缀并在 API 不可用或无目标世界书时安全返回 0', async () => {
    h.isolationPrefix = 'ACU-[slotA]-';
    h.entries = [
      { uid: 10, comment: 'ACU-[slotA]-TavernDB-ACU-CustomExport-纪要-1', keys: ['AM0009'], type: 'keyword' },
      { uid: 11, comment: 'ACU-[slotB]-TavernDB-ACU-CustomExport-纪要-1', keys: ['AM0009'], type: 'keyword' },
    ];
    const count = await applyChronicleTableBlueLights_ACU(['AM0009']);
    expect(count).toBe(1);
    expect(h.setEntries).toHaveBeenCalledWith('test-lorebook', [{ uid: 10, type: 'constant' }]);

    h.setEntries.mockClear();
    h.worldbookApiAvailable = false;
    await expect(applyChronicleTableBlueLights_ACU(['AM0009'])).resolves.toBe(0);
    expect(h.setEntries).not.toHaveBeenCalled();

    h.worldbookApiAvailable = true;
    h.targetLorebook = null;
    await expect(applyChronicleTableBlueLights_ACU(['AM0009'])).resolves.toBe(0);
    expect(h.setEntries).not.toHaveBeenCalled();
  });
});

describe('世界书导出隐藏纪要表「召回标签」列', () => {
  it('updateCustomTableExports_ACU 按行拆分+附加索引导出纪要表时隐藏「召回标签」列且不修改 table.content 与填表投影', async () => {
    const chronicleTable: any = {
      name: '纪要表',
      sourceData: {
        ddl: 'CREATE TABLE chronicle (row_id INTEGER PRIMARY KEY, time_span TEXT, location TEXT, summary TEXT, index_code TEXT, recall_tags TEXT);',
      },
      content: [
        ['row_id', '时间跨度', '地点', '概要', '编码索引', '召回标签'],
        ['1', '第1天', '旧诊所', '林建国清理药箱', 'AM0001', '实体:林建国(老林),旧诊所 | 概念:伤病救治 | 重要度:high'],
        ['2', '第2天', '北门哨所', '哨兵拦截陌生商队', 'AM0002', '实体:北门哨所,商队 | 概念:交易承诺 | 重要度:normal'],
      ],
      exportConfig: {
        enabled: true,
        splitByRow: true,
        entryName: '纪要',
        entryType: 'keyword',
        keywords: '编码索引',
        extraIndexEnabled: true,
        extraIndexEntryName: '纪要索引',
        extraIndexColumns: ['时间跨度', '地点', '概要', '编码索引', '召回标签'],
        extraIndexColumnModes: {},
      },
    };
    const originalContentSnapshot = JSON.parse(JSON.stringify(chronicleTable.content));

    await updateCustomTableExports_ACU({ sheet_chronicle: chronicleTable });

    expect(h.createEntries).toHaveBeenCalledTimes(1);
    const createdEntries = h.createEntries.mock.calls[0][1] as any[];
    const allExportedText = createdEntries.map((entry) => String(entry.content || '')).join('\n');

    expect(allExportedText).not.toContain('召回标签');
    expect(allExportedText).not.toContain('recall_tags');
    expect(allExportedText).not.toContain('实体:林建国(老林)');
    expect(allExportedText).not.toContain('概念:交易承诺');

    const headerEntry = createdEntries.find((entry) => String(entry.comment).endsWith('纪要-表头'));
    expect(headerEntry?.content).toContain('| 时间跨度 | 地点 | 概要 | 编码索引 |');

    const row1 = createdEntries.find((entry) => String(entry.comment).endsWith('纪要-1'));
    expect(row1).toMatchObject({
      keys: ['AM0001'],
      type: 'selective',
      content: '| 第1天 | 旧诊所 | 林建国清理药箱 | AM0001 |\n',
    });

    const indexEntry = createdEntries.find((entry) => String(entry.comment).endsWith('纪要索引'));
    expect(indexEntry?.content).toContain('| 时间跨度 | 地点 | 概要 | 编码索引 |');
    expect(indexEntry?.content).toContain('| 第1天 | 旧诊所 | 林建国清理药箱 | AM0001 |');

    // 不原地修改 table.content，且 getSheetColumnProjection_ACU 填表可见性保持不变
    expect(chronicleTable.content).toEqual(originalContentSnapshot);
    const projectionHeaders = getSheetColumnProjection_ACU(chronicleTable).visibleColumns.map((col) => col.header);
    expect(projectionHeaders).toContain('召回标签');
  });

  it('updateCustomTableExports_ACU 整表导出纪要表时按 SQL 物理名 recall_tags 同样隐藏该列，非纪要表含同名列时不误隐藏', async () => {
    const mergedData: Record<string, any> = {
      sheet_chronicle: {
        name: '纪要表',
        sourceData: {
          ddl: 'CREATE TABLE chronicle (row_id INTEGER PRIMARY KEY, summary TEXT, recall_tags TEXT, index_code TEXT);',
        },
        content: [
          ['row_id', '概要', '检索辅助', '编码索引'],
          ['1', '地堡发现旧地图', '实体:地堡 | 概念:探索线索', 'AM0010'],
        ],
        exportConfig: {
          enabled: true,
          splitByRow: false,
          entryName: '纪要整表',
          entryType: 'constant',
        },
      },
      sheet_items: {
        name: '物品表',
        sourceData: {
          ddl: 'CREATE TABLE items (row_id INTEGER PRIMARY KEY, name TEXT, recall_tags TEXT);',
        },
        content: [
          ['row_id', '物品名', '召回标签'],
          ['1', '急救包', '医疗物资标记'],
        ],
        exportConfig: {
          enabled: true,
          splitByRow: false,
          entryName: '物品表',
          entryType: 'constant',
        },
      },
    };
    const chronicleContentBefore = JSON.parse(JSON.stringify(mergedData.sheet_chronicle.content));
    const itemsContentBefore = JSON.parse(JSON.stringify(mergedData.sheet_items.content));

    await updateCustomTableExports_ACU(mergedData);

    const createdEntries = h.createEntries.mock.calls[0][1] as any[];
    const chronicleText = createdEntries
      .filter((entry) => String(entry.comment).startsWith('纪要整表'))
      .map((entry) => String(entry.content || ''))
      .join('\n');
    const itemsText = createdEntries
      .filter((entry) => String(entry.comment).startsWith('物品表'))
      .map((entry) => String(entry.content || ''))
      .join('\n');

    expect(chronicleText).toContain('| 概要 | 编码索引 |');
    expect(chronicleText).toContain('| 地堡发现旧地图 | AM0010 |');
    expect(chronicleText).not.toContain('检索辅助');
    expect(chronicleText).not.toContain('实体:地堡');

    expect(itemsText).toContain('| 物品名 | 召回标签 |');
    expect(itemsText).toContain('| 急救包 | 医疗物资标记 |');

    expect(mergedData.sheet_chronicle.content).toEqual(chronicleContentBefore);
    expect(mergedData.sheet_items.content).toEqual(itemsContentBefore);
  });

  it('projectWorldbookTable_ACU 与固定条目导出函数对纪要/总结/大纲表隐藏召回标签列，对非纪要表完整保留', async () => {
    const summaryTable: any = {
      name: '总结表',
      sourceData: {
        ddl: 'CREATE TABLE summary (row_id INTEGER PRIMARY KEY, index_code TEXT, recall_tags TEXT, detail TEXT);',
      },
      content: [
        ['row_id', '编码索引', '召回标签', '内容'],
        ['1', 'AM0001', '实体:主角 | 概念:转折', '第一章总结正文'],
      ],
    };
    const outlineTable: any = {
      name: '总体大纲',
      content: [
        ['row_id', '章节', 'recall_tags', '事件'],
        ['1', '第一幕', '实体:城邦 | 重要度:milestone', '城门开启'],
      ],
    };
    const personsTable: any = {
      name: '重要人物表',
      sourceData: {
        ddl: 'CREATE TABLE persons (row_id INTEGER PRIMARY KEY, name TEXT, recall_tags TEXT, note TEXT);',
      },
      content: [
        ['row_id', '姓名', '召回标签', '备注'],
        ['1', '林建国', '医生标签', '旧诊所负责人'],
      ],
    };
    const summaryBefore = JSON.parse(JSON.stringify(summaryTable.content));
    const outlineBefore = JSON.parse(JSON.stringify(outlineTable.content));
    const personsBefore = JSON.parse(JSON.stringify(personsTable.content));

    // 直接验证 projectWorldbookTable_ACU
    expect(projectWorldbookTable_ACU(summaryTable)).toEqual({
      headers: ['编码索引', '内容'],
      rows: [['AM0001', '第一章总结正文']],
    });
    expect(projectWorldbookTable_ACU(outlineTable)).toEqual({
      headers: ['章节', '事件'],
      rows: [['第一幕', '城门开启']],
    });
    expect(projectWorldbookTable_ACU(personsTable)).toEqual({
      headers: ['姓名', '召回标签', '备注'],
      rows: [['林建国', '医生标签', '旧诊所负责人']],
    });

    // 验证通过固定导出入口写入的内容同样隐藏/保留正确
    await updateSummaryTableEntries_ACU(summaryTable);
    const summaryEntry = h.createEntries.mock.calls[0][1][0];
    expect(summaryEntry.keys).toEqual(['AM0001']);
    expect(summaryEntry.content).toBe('| AM0001 | 第一章总结正文 |\n');
    expect(summaryEntry.content).not.toContain('实体:主角');

    h.createEntries.mockClear();
    await updateOutlineTableEntry_ACU(outlineTable);
    const outlineEntry = h.createEntries.mock.calls[0][1][0];
    expect(outlineEntry.content).toContain('| 章节 | 事件 |');
    expect(outlineEntry.content).toContain('| 第一幕 | 城门开启 |');
    expect(outlineEntry.content).not.toContain('recall_tags');
    expect(outlineEntry.content).not.toContain('实体:城邦');

    h.createEntries.mockClear();
    await updateImportantPersonsRelatedEntries_ACU(personsTable);
    const personsText = h.createEntries.mock.calls[0][1].map((entry: any) => String(entry.content || '')).join('\n');
    expect(personsText).toContain('| 姓名 | 召回标签 | 备注 |');
    expect(personsText).toContain('| 林建国 | 医生标签 | 旧诊所负责人 |');

    // 原表内容与填表投影均未被修改
    expect(summaryTable.content).toEqual(summaryBefore);
    expect(outlineTable.content).toEqual(outlineBefore);
    expect(personsTable.content).toEqual(personsBefore);
    expect(getSheetColumnProjection_ACU(summaryTable).visibleColumns.map((col) => col.header)).toContain('召回标签');
  });
});
