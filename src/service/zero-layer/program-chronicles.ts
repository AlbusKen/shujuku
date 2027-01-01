import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { isValidRecallTagText_ACU } from '../fill-mode/recall-tag-health';
import { isChronicleSheetName_ACU, resolveChronicleColumns_ACU } from '../hybrid-algo-recall/chronicle-extractor';
import { ZeroLayerError_ACU, type ZeroLayerChronicleRow_ACU, type ZeroLayerProgramChronicle_ACU } from './model';

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isProgramChronicleRow_ACU(row: ZeroLayerChronicleRow_ACU): boolean {
  return !!row && nonempty(row.indexCode) && nonempty(row.timeSpan) && nonempty(row.summary)
    && nonempty(row.chronicleText) && nonempty(row.recallTags) && isValidRecallTagText_ACU(row.recallTags)
    && Array.isArray(row.participants) && Array.from(row.participants).every(name => nonempty(name) && !/[、，,]/u.test(name));
}

/** 存档读取只检查结构、唯一性与切点，不从当前表格补造程序行。 */
export function validateProgramChronicles_ACU(records: ZeroLayerProgramChronicle_ACU[], reachable: Set<string>): void {
  if (!Array.isArray(records)) throw new ZeroLayerError_ACU('corrupt-data', '程序纪要集合无效。');
  const batches = new Set<string>();
  const codes = new Set<string>();
  const ids = new Set<string>();
  for (const entry of records) {
    if (!entry || !nonempty(entry.batchId) || !nonempty(entry.sheetKey) || !entry.sheetKey.startsWith('sheet_')
      || entry.sheetKey !== records[0].sheetKey || !nonempty(entry.rowId) || !/^[1-9]\d*$/.test(entry.rowId)
      || !Number.isSafeInteger(Number(entry.rowId)) || !isProgramChronicleRow_ACU(entry.row)
      || (entry.anchorTurnId !== null && !reachable.has(entry.anchorTurnId))
      || batches.has(entry.batchId) || ids.has(entry.rowId) || codes.has(entry.row.indexCode)) {
      throw new ZeroLayerError_ACU('corrupt-data', '程序纪要损坏、身份重复或锚点不可达。');
    }
    batches.add(entry.batchId);
    ids.add(entry.rowId);
    codes.add(entry.row.indexCode);
  }
}

export function programChroniclesThrough_ACU(records: ZeroLayerProgramChronicle_ACU[], prefix: readonly { turnId: string }[]) {
  const visible = new Set(prefix.map(turn => turn.turnId));
  return records.filter(entry => entry.anchorTurnId === null || visible.has(entry.anchorTurnId));
}

export function programChronicleColumns_ACU(sheet: Sheet_ACU) {
  if (!sheet || !isChronicleSheetName_ACU(sheet.name) || sheet.content?.[0]?.[0] !== 'row_id') {
    throw new ZeroLayerError_ACU('chronicle-not-found', '当前分支纪要表或 row_id 不可用。');
  }
  const columns = resolveChronicleColumns_ACU(sheet.content[0]);
  if (columns.participants < 0) throw new ZeroLayerError_ACU('participant-column-missing', '纪要表缺少参与人列。');
  if (Object.values(columns).some(index => index <= 0)) {
    throw new ZeroLayerError_ACU('invalid-chronicle', '当前模板缺少程序纪要必需列。');
  }
  return columns;
}

/** 唯一程序行保护入口。仅复制被保护的表和行，不重排其它行，不改写原始结算或桥接快照。 */
export function protectProgramChronicles_ACU(data: TableDataObject_ACU,
  records?: readonly ZeroLayerProgramChronicle_ACU[]): TableDataObject_ACU {
  if (!records?.length) return data;
  const key = records[0].sheetKey;
  const sheet = data[key] as Sheet_ACU;
  const columns = programChronicleColumns_ACU(sheet);
  const byId = new Map(records.map(entry => [entry.rowId, entry]));
  const byCode = new Map(records.map(entry => [entry.row.indexCode, entry]));
  const seen = new Set<string>();
  const content = sheet.content.slice();
  const render = (entry: ZeroLayerProgramChronicle_ACU, base?: (string | null)[]) => {
    const cells: (string | null)[] = base ? [...base] : new Array(content[0].length).fill('');
    cells[0] = entry.rowId;
    for (const name of Object.keys(columns) as (keyof ZeroLayerChronicleRow_ACU)[]) {
      const value = entry.row[name];
      cells[columns[name]] = Array.isArray(value) ? value.join('、') : value;
    }
    return cells;
  };
  for (let i = 1; i < content.length; i++) {
    const row = content[i];
    const entry = byId.get(row[0]?.trim() ?? '');
    const code = byCode.get(row[columns.indexCode]?.trim() ?? '');
    if (!entry && !code) continue;
    if (!entry || entry !== code || seen.has(entry.rowId)) {
      throw new ZeroLayerError_ACU('index-conflict', '候选表与受保护的程序纪要行身份冲突。');
    }
    seen.add(entry.rowId);
    content[i] = render(entry, row);
  }
  for (const entry of records) {
    if (!seen.has(entry.rowId)) content.push(render(entry));
  }
  return { ...data, [key]: { ...sheet, content } };
}
