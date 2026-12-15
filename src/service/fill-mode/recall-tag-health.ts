/**
 * service/fill-mode/recall-tag-health.ts — 混合算法召回标签完整性检查与日常填表漏填提示
 *
 * 独立轻量模块（零循环依赖）：
 * - 供设置页实时展示纪要总数 / 有效标签数 / 缺失或无效标签数；
 * - 供 fill-mode-backfill.ts 复用单行标签校验与列定位；
 * - 供 table-update-commit.ts 在日常填表落盘后执行非阻塞漏填检查并给出提示。
 */
import {
  HYBRID_ALGO_RECALL_COLUMN_ALIASES_ACU,
  isHybridAlgoRecallTagColumn_ACU,
} from '../../shared/models/hybrid-algo-mode-model';
import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { notify_ACU } from '../../shared/notice-hub';
import { logWarn_ACU } from '../../shared/utils';
import { findChronicleSheetForHybridAlgo_ACU } from '../hybrid-algo-recall/hybrid-algo-mode-state';
import { parseRecallTagText_ACU } from '../hybrid-algo-recall/recall-tag-parser';
import { currentJsonTableData_ACU } from '../runtime/state-manager';
import { isHybridAlgoModeActiveForCurrentChat_ACU } from './fill-mode-chat-record';

export interface HybridAlgoRecallTagHealth_ACU {
  available: boolean;
  chronicleSheetKey: string;
  chronicleSheetName: string;
  hasRecallTagColumn: boolean;
  totalRows: number;
  validCount: number;
  missingCount: number;
  missingRowIds: string[];
}

const DAILY_FILL_CHECK_SOURCES_ACU = new Set(['auto_fill', 'manual_fill', 'group_fill']);

function normalizeCell_ACU(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeHeaderKey_ACU(value: unknown): string {
  return normalizeCell_ACU(value).replace(/\s+/g, '').toLowerCase();
}

export function resolveRecallTagColumnIndex_ACU(headerRow: unknown[]): number {
  for (let i = 0; i < headerRow.length; i += 1) {
    if (isHybridAlgoRecallTagColumn_ACU(headerRow[i], headerRow[i])) {
      return i;
    }
  }
  const normalizedAliases = HYBRID_ALGO_RECALL_COLUMN_ALIASES_ACU.map((alias) => normalizeHeaderKey_ACU(alias));
  for (let i = 0; i < headerRow.length; i += 1) {
    const key = normalizeHeaderKey_ACU(headerRow[i]);
    if (key && normalizedAliases.includes(key)) return i;
  }
  return -1;
}

/**
 * 校验单条召回标签文本是否符合结构化格式要求（禁止原始换行，且 parseRecallTagText_ACU 识别到有效结构化字段）。
 */
export function isValidRecallTagText_ACU(rawText: unknown): boolean {
  if (rawText === null || rawText === undefined) return false;
  const text = String(rawText).trim();
  if (!text) return false;
  if (/[\r\n]/.test(text)) return false;
  const parsed = parseRecallTagText_ACU(text);
  if (!parsed.hasStructuredFormat) return false;
  return (
    parsed.entities.length > 0
    || parsed.concepts.length > 0
    || parsed.salience !== null
    || parsed.openHooks.length > 0
  );
}

/**
 * 只读检查当前纪要表的召回标签完整性统计。
 */
export function inspectHybridAlgoRecallTagHealth_ACU(
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined = currentJsonTableData_ACU,
): HybridAlgoRecallTagHealth_ACU {
  if (!tableData || typeof tableData !== 'object' || Array.isArray(tableData)) {
    return {
      available: false,
      chronicleSheetKey: '',
      chronicleSheetName: '',
      hasRecallTagColumn: false,
      totalRows: 0,
      validCount: 0,
      missingCount: 0,
      missingRowIds: [],
    };
  }
  const chronicle = findChronicleSheetForHybridAlgo_ACU(tableData);
  if (!chronicle || !Array.isArray(chronicle.sheet?.content)) {
    return {
      available: false,
      chronicleSheetKey: '',
      chronicleSheetName: '',
      hasRecallTagColumn: false,
      totalRows: 0,
      validCount: 0,
      missingCount: 0,
      missingRowIds: [],
    };
  }

  const sheet = chronicle.sheet as Sheet_ACU;
  const content = Array.isArray(sheet.content) ? sheet.content : [];
  const headerRow = Array.isArray(content[0]) ? content[0] : [];
  const recallColIdx = resolveRecallTagColumnIndex_ACU(headerRow);
  const hasRecallTagColumn = recallColIdx >= 0;

  let totalRows = 0;
  let validCount = 0;
  const missingRowIds: string[] = [];

  for (let rowIndex = 1; rowIndex < content.length; rowIndex += 1) {
    const rawRow = content[rowIndex];
    if (!Array.isArray(rawRow)) continue;
    totalRows += 1;
    const rowId = normalizeCell_ACU(rawRow[0]) || String(rowIndex);
    const rawTag = hasRecallTagColumn ? normalizeCell_ACU(rawRow[recallColIdx]) : '';
    if (hasRecallTagColumn && isValidRecallTagText_ACU(rawTag)) {
      validCount += 1;
    } else {
      missingRowIds.push(rowId);
    }
  }

  return {
    available: true,
    chronicleSheetKey: chronicle.key,
    chronicleSheetName: String(sheet.name || '纪要表'),
    hasRecallTagColumn,
    totalRows,
    validCount,
    missingCount: missingRowIds.length,
    missingRowIds,
  };
}

/**
 * 日常填表落盘后的召回标签完整性检查（非阻塞提醒）：
 * 仅在当前对话启用混合算法召回模式、本次提交为日常填表且涉及纪要表时执行；
 * 发现召回标签缺失或格式无效时发出提示，引导用户前往填表模式页一键补齐。
 */
export function notifyHybridAlgoRecallTagCompletenessAfterFill_ACU(input: {
  source: string;
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined;
  targetSheetKeys?: string[] | null;
}): HybridAlgoRecallTagHealth_ACU | null {
  if (!DAILY_FILL_CHECK_SOURCES_ACU.has(String(input.source || ''))) return null;
  if (!isHybridAlgoModeActiveForCurrentChat_ACU()) return null;

  const health = inspectHybridAlgoRecallTagHealth_ACU(input.tableData);
  if (!health.available || !health.hasRecallTagColumn || health.totalRows === 0) return health;

  if (
    Array.isArray(input.targetSheetKeys)
    && input.targetSheetKeys.length > 0
    && !input.targetSheetKeys.includes(health.chronicleSheetKey)
  ) {
    return health;
  }

  if (health.missingCount > 0) {
    const sampleIds = health.missingRowIds.slice(0, 5).join(', ');
    const suffix = health.missingRowIds.length > 5 ? ' 等' : '';
    const text = `检测到「${health.chronicleSheetName}」有 ${health.missingCount}/${health.totalRows} 条纪要缺失或存在无效召回标签（row_id: ${sampleIds}${suffix}），可在「填表模式」页一键补齐。`;
    logWarn_ACU(`[召回标签完整性检查] ${text}`);
    notify_ACU('warning', text, { title: '召回标签完整性检查' });
  }

  return health;
}
