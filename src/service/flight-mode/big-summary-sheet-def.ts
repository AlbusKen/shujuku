import type { Sheet_ACU, SheetExportConfig_ACU, SheetUpdateConfig_ACU } from '../../shared/models/table-data';
import {
  FLIGHT_MODE_BIG_SUMMARY_SHEET_KEY_ACU,
  FLIGHT_MODE_BIG_SUMMARY_SHEET_NAME_ACU,
} from '../../shared/models/flight-mode-model';
import { RECENT_CHRONICLE_ROWS_PLACEHOLDER_ACU as N_ACU } from '../fill-mode/fill-mode-preferences';

const FLIGHT_MODE_BIG_SUMMARY_ENTRY_PLACEMENT_ACU = {
  position: 'at_depth_as_system',
  depth: 1000,
  order: 10010,
};

function cloneValue_ACU<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function nextOrderNo_ACU(template: Record<string, any>): number {
  const orderNumbers = Object.keys(template)
    .filter(key => key.startsWith('sheet_'))
    .map(key => Number(template[key]?.orderNo))
    .filter(Number.isFinite);
  return orderNumbers.length > 0 ? Math.max(...orderNumbers) + 1 : 0;
}

export function buildFlightModeBigSummarySheet_ACU(
  chronicleSheet: Sheet_ACU,
  template: Record<string, any>,
): Sheet_ACU {
  const updateConfig = cloneValue_ACU<SheetUpdateConfig_ACU>(chronicleSheet.updateConfig);
  const exportConfig: SheetExportConfig_ACU = {
    enabled: true,
    splitByRow: false,
    entryName: FLIGHT_MODE_BIG_SUMMARY_SHEET_NAME_ACU,
    entryType: 'constant',
    keywords: '',
    preventRecursion: true,
    injectionTemplate: '<大总结>\n$1\n</大总结>',
    extraIndexEnabled: false,
    extraIndexEntryName: `${FLIGHT_MODE_BIG_SUMMARY_SHEET_NAME_ACU}-索引`,
    extraIndexColumns: [],
    extraIndexColumnModes: {},
    extraIndexInjectionTemplate: '',
    entryPlacement: { ...FLIGHT_MODE_BIG_SUMMARY_ENTRY_PLACEMENT_ACU },
    extraIndexPlacement: { ...FLIGHT_MODE_BIG_SUMMARY_ENTRY_PLACEMENT_ACU },
    fixedEntryPlacement: { ...FLIGHT_MODE_BIG_SUMMARY_ENTRY_PLACEMENT_ACU },
    fixedIndexPlacement: { ...FLIGHT_MODE_BIG_SUMMARY_ENTRY_PLACEMENT_ACU },
  };

  return {
    uid: FLIGHT_MODE_BIG_SUMMARY_SHEET_KEY_ACU,
    name: FLIGHT_MODE_BIG_SUMMARY_SHEET_NAME_ACU,
    sourceData: {
      note: `按阶段追加的不可变历史大总结，已有行仅可读取承接上下文，禁止修改或删除。仅当当前可见纪要达到 ${N_ACU} 条（含超过）时才允许新增一行，完整归纳全部可见纪要并与已有大总结保持时间、因果与人物状态逻辑连贯；少于 ${N_ACU} 条时禁止新增。新增后系统自动隐藏已归纳纪要，无需填写纪要引用范围。`,
      initNode: `无需初始化；当前可见纪要未达到 ${N_ACU} 条时，不得以初始化为由插入首行。`,
      deleteNode: '禁止删除。',
      updateNode: '禁止修改。',
      insertNode: `仅当当前可见纪要达到 ${N_ACU} 条（含超过）时新增一行，完整归纳全部可见内容并与已有大总结逻辑连贯；少于 ${N_ACU} 条时禁止新增。`,
      ddl: `CREATE TABLE flight_big_summary ( -- ${FLIGHT_MODE_BIG_SUMMARY_SHEET_NAME_ACU}\n  row_id INTEGER PRIMARY KEY, -- 行号\n  summary_text TEXT NOT NULL -- 总结\n);`,
    },
    content: [['row_id', '总结']],
    updateConfig,
    exportConfig,
    orderNo: nextOrderNo_ACU(template),
  };
}
