/**
 * service/table/sheet-diff-operations.ts — 无损行级增量 V2 Operation 差分生成器。
 *
 * 将 beforeSheet → afterSheet 的变更最小化为 `row_delete` / `row_upsert` 操作，
 * 避免常规填表、自动编号、召回标签补齐、runtime-only 落盘每次写入整张 `Sheet_ACU`
 * （含全量历史行与 sourceData/updateConfig/exportConfig 元数据）造成聊天文件快速膨胀。
 *
 * 严格无损契约：
 * - 仅当元数据（除 content 外全部字段）完全一致、表头完全一致且首列为 `row_id`、
 *   前后每行均满足 canonical 行宽/唯一非空字符串 `row_id` 约束、且既有存活行相对顺序
 *   不变、新增行全部位于表尾时，才输出 `row_delete` / `row_upsert`；
 * - 任何不满足上述条件的情况（首次引入新表、列结构变化、元数据变化、行重排、中段插行、
 *   非标准单元格类型或编码体积不小于整表替换）自动无损回退为 `sheet_replace`。
 */

import type { Sheet_ACU } from '../../shared/models/table-data';
import type { TableMutationOperationV2_ACU, TableSheetReplaceOperationV2_ACU } from './storage-frame-v2-types';

type SheetDiffReason_ACU = TableSheetReplaceOperationV2_ACU['reason'];

interface ParsedCanonicalSheetRows_ACU {
  order: string[];
  byId: Map<string, { cells: (string | null)[]; serialized: string }>;
}

function deepCloneJson_ACU<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function isPlainRecord_ACU(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 严格比对除 `content` 之外的整表元数据是否完全一致（忽略值为 undefined 的键，与 JSON 序列化语义一致）。
 */
function hasIdenticalSheetMetadata_ACU(
  beforeSheet: Record<string, unknown>,
  afterSheet: Record<string, unknown>,
): boolean {
  const beforeKeys = Object.keys(beforeSheet)
    .filter(key => key !== 'content' && beforeSheet[key] !== undefined)
    .sort();
  const afterKeys = Object.keys(afterSheet)
    .filter(key => key !== 'content' && afterSheet[key] !== undefined)
    .sort();
  if (beforeKeys.length !== afterKeys.length) return false;
  for (let i = 0; i < beforeKeys.length; i += 1) {
    const key = beforeKeys[i];
    if (key !== afterKeys[i]) return false;
    if (JSON.stringify(beforeSheet[key]) !== JSON.stringify(afterSheet[key])) return false;
  }
  return true;
}

/**
 * 解析并校验 canonical 数据行；任一行不满足 V2 严格 `row_upsert` 回放前提则返回 null。
 */
function parseCanonicalRows_ACU(
  content: unknown[],
  expectedColumnCount: number,
): ParsedCanonicalSheetRows_ACU | null {
  const order: string[] = [];
  const byId = new Map<string, { cells: (string | null)[]; serialized: string }>();
  for (let rowIndex = 1; rowIndex < content.length; rowIndex += 1) {
    const row = content[rowIndex];
    if (!Array.isArray(row) || row.length !== expectedColumnCount) return null;
    const rawRowId = row[0];
    if (typeof rawRowId !== 'string' || rawRowId.length === 0 || rawRowId.trim() !== rawRowId) {
      return null;
    }
    if (byId.has(rawRowId)) return null;
    for (let colIndex = 0; colIndex < row.length; colIndex += 1) {
      const cell = row[colIndex];
      if (cell !== null && typeof cell !== 'string') return null;
    }
    const cells = row as (string | null)[];
    order.push(rawRowId);
    byId.set(rawRowId, { cells, serialized: JSON.stringify(cells) });
  }
  return { order, byId };
}

/**
 * 校验 `row_delete` + `row_upsert` 回放后的行顺序是否与 `afterOrder` 逐行一致：
 * - 所有存活的既有行必须保持原有相对顺序；
 * - 所有新增行必须全部追加在存活既有行之后（因为 `applyTablePatchV2_ACU` 对新行执行 push）。
 */
function isRowOrderPreservedByUpsertAndDelete_ACU(
  beforeRows: ParsedCanonicalSheetRows_ACU,
  afterRows: ParsedCanonicalSheetRows_ACU,
): boolean {
  const survivingBefore = beforeRows.order.filter(rowId => afterRows.byId.has(rowId));
  let survivingCursor = 0;
  let seenNewRow = false;
  for (const rowId of afterRows.order) {
    if (beforeRows.byId.has(rowId)) {
      if (seenNewRow) return false;
      if (survivingBefore[survivingCursor] !== rowId) return false;
      survivingCursor += 1;
    } else {
      seenNewRow = true;
    }
  }
  return survivingCursor === survivingBefore.length;
}

export function buildIncrementalOperationsForSheetDiff_ACU(
  sheetKey: string,
  beforeSheet: Sheet_ACU | Record<string, any> | null | undefined,
  afterSheet: Sheet_ACU | Record<string, any> | null | undefined,
  reason: SheetDiffReason_ACU = 'system',
): TableMutationOperationV2_ACU[] {
  if (!isPlainRecord_ACU(afterSheet)) return [];

  const fallback = (): TableMutationOperationV2_ACU[] => [{
    kind: 'sheet_replace',
    sheetKey,
    sheet: deepCloneJson_ACU(afterSheet) as unknown as Sheet_ACU,
    reason,
  }];

  if (!isPlainRecord_ACU(beforeSheet)) return fallback();
  if (!hasIdenticalSheetMetadata_ACU(beforeSheet, afterSheet)) return fallback();

  const beforeContent = beforeSheet.content;
  const afterContent = afterSheet.content;
  if (!Array.isArray(beforeContent) || beforeContent.length === 0) return fallback();
  if (!Array.isArray(afterContent) || afterContent.length === 0) return fallback();

  const beforeHeader = beforeContent[0];
  const afterHeader = afterContent[0];
  if (!Array.isArray(beforeHeader) || !Array.isArray(afterHeader)) return fallback();
  if (beforeHeader[0] !== 'row_id' || afterHeader[0] !== 'row_id') return fallback();
  if (JSON.stringify(beforeHeader) !== JSON.stringify(afterHeader)) return fallback();

  const expectedColumnCount = afterHeader.length;
  const beforeRows = parseCanonicalRows_ACU(beforeContent, expectedColumnCount);
  const afterRows = parseCanonicalRows_ACU(afterContent, expectedColumnCount);
  if (!beforeRows || !afterRows) return fallback();

  if (!isRowOrderPreservedByUpsertAndDelete_ACU(beforeRows, afterRows)) {
    return fallback();
  }

  const operations: TableMutationOperationV2_ACU[] = [];
  for (const rowId of beforeRows.order) {
    if (!afterRows.byId.has(rowId)) {
      operations.push({ kind: 'row_delete', sheetKey, rowId });
    }
  }
  for (const rowId of afterRows.order) {
    const afterEntry = afterRows.byId.get(rowId)!;
    const beforeEntry = beforeRows.byId.get(rowId);
    if (!beforeEntry || beforeEntry.serialized !== afterEntry.serialized) {
      operations.push({
        kind: 'row_upsert',
        sheetKey,
        rowId,
        cells: deepCloneJson_ACU(afterEntry.cells),
      });
    }
  }

  if (operations.length === 0) return [];

  const fallbackOps = fallback();
  if (JSON.stringify(operations).length >= JSON.stringify(fallbackOps).length) {
    return fallbackOps;
  }

  return operations;
}

export function buildIncrementalSheetOperationsFromDiff_ACU(
  beforeData: Record<string, any> | null | undefined,
  afterData: Record<string, any> | null | undefined,
  sheetKeys: readonly string[],
  reason: SheetDiffReason_ACU = 'system',
): TableMutationOperationV2_ACU[] {
  if (!afterData || typeof afterData !== 'object') return [];
  const operations: TableMutationOperationV2_ACU[] = [];
  const seen = new Set<string>();
  for (const sheetKey of sheetKeys) {
    if (typeof sheetKey !== 'string' || !sheetKey.startsWith('sheet_') || seen.has(sheetKey)) continue;
    seen.add(sheetKey);
    const afterSheet = afterData[sheetKey];
    if (!afterSheet) continue;
    const beforeSheet = beforeData && typeof beforeData === 'object' ? beforeData[sheetKey] : undefined;
    operations.push(...buildIncrementalOperationsForSheetDiff_ACU(sheetKey, beforeSheet, afterSheet, reason));
  }
  return operations;
}
