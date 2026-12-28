import { appendDDLColumn_ACU, getSheetColumnProjection_ACU, parseDDLColumnInfos_ACU, parseDDLSafeDefaultLiteral_ACU } from '../../shared/ddl-utils';
import { matchSheetColumnsByName_ACU } from '../../shared/sheet-column-reuse';
import type { Sheet_ACU } from '../../shared/models/table-data';
import type { TableMutationOperationV2_ACU } from './storage-frame-v2-types';

/** 每列保留自己的追平区间，避免再次加列时重跑已提交的批次。 */
export interface NewColumnFill_ACU {
  header: string;
  addedAiFloor: number;
  completedAiFloor: number;
  targetAiFloor: number;
  autoPending?: boolean;
}
export type NewColumnProgress_ACU = Record<string, NewColumnFill_ACU[]>;

/** 只追加指定列。模板单纯加列时保留原定义；编辑器混合改名时沿用其新增 TEXT 列的规则。 */
export function appendCorrectionColumns_ACU(
  base: Sheet_ACU, source: Sheet_ACU, additions: string[],
): Sheet_ACU {
  const headers = [...base.content[0], ...additions];
  let ddl = source.sourceData?.ddl;
  if (headers.length !== source.content[0].length || headers.some((name, i) => name !== source.content[0][i])) {
    const definitions = parseDDLColumnInfos_ACU(ddl || '');
    ddl = base.sourceData?.ddl;
    for (const header of additions) {
      const column = definitions[source.content[0].indexOf(header)];
      if (!ddl) continue;
      if (!column || column.normalizedDefinition !== `${column.sqlName} TEXT`) {
        throw new Error(`无法安全前移列定义：${header}`);
      }
      ddl = appendDDLColumn_ACU(ddl, column.sqlName, header);
    }
  }
  return { ...base, content: [headers], sourceData: { ...base.sourceData, ddl } };
}

/** 后面的加列帧描述列集合，不得用初始进度覆盖同一次加列的历史补填。 */
export function mergeNewColumnProgress_ACU(previous: NewColumnFill_ACU[] | undefined, columns: NewColumnFill_ACU[]) {
  if (!previous?.length) return columns;
  return columns.map(column => {
    const old = previous.find(c => c.header === column.header && c.addedAiFloor === column.addedAiFloor);
    return old ? { ...column, completedAiFloor: Math.max(old.completedAiFloor, column.completedAiFloor),
      autoPending: old.autoPending && column.autoPending } : column;
  });
}

export interface NewColumnBatch_ACU {
  progress: NewColumnProgress_ACU;
  /** 追平时与本段 indices 对齐；自动补列没有追平前沿。 */
  floors?: number[];
}

export function reconcileNewColumns_ACU(
  before: Sheet_ACU, after: Sheet_ACU, sqlite: boolean, operations: TableMutationOperationV2_ACU[],
  previous: NewColumnFill_ACU[], addedAiFloor: number, start: number, end: number,
): NewColumnFill_ACU[] {
  const headers = after.content[0];
  const migration = operations.find(op => op.kind === 'sheet_schema_migrate');
  let sources: number[];
  if (migration?.kind === 'sheet_schema_migrate') {
    const added = new Set(migration.contractVersion === 1
      ? migration.columnChanges.filter(change => change.kind === 'add').map(change => change.physicalName)
      : Object.keys(migration.fills));
    const mappings = migration.contractVersion === 2 ? migration.physicalColumnMappings : [];
    sources = migration.targetSchema.columns.map(column => {
      if (added.has(column.physicalName)) return -1;
      const from = mappings.find(m => m.toPhysicalName === column.physicalName)?.fromPhysicalName ?? column.physicalName;
      return migration.beforeSchema.columns.findIndex(c => c.physicalName === from);
    });
  } else {
    // 模板 rebase 和 reveal 与协调器共用显示名、别名和物理列匹配规则。
    const physical = (sheet: Sheet_ACU) => sqlite
      ? parseDDLColumnInfos_ACU(sheet.sourceData?.ddl || '').map(c => c.sqlName)
      : sheet.content[0].map(String);
    sources = matchSheetColumnsByName_ACU(after, before, physical(after), physical(before), sqlite);
  }
  const result: NewColumnFill_ACU[] = [];
  for (let i = 1; i < headers.length; i++) {
    const header = String(headers[i]);
    if (sources[i] === -1) {
      result.push({ header, addedAiFloor, completedAiFloor: start, targetAiFloor: end, autoPending: true });
    } else {
      const old = previous.find(c => c.header === before.content[0][sources[i]]);
      if (old) result.push({ ...old, header });
    }
  }
  return result;
}

export function activeNewColumns_ACU(columns: NewColumnFill_ACU[], sheet: Sheet_ACU, floor?: number) {
  const visible = getSheetColumnProjection_ACU(sheet).visibleColumns;
  return columns.filter(c => (floor === undefined ? c.autoPending : c.completedAiFloor < floor && floor <= c.targetAiFloor)
    && visible.some(v => v.header === c.header));
}

/** 模型输出只作为候选值；行集合、行顺序、其他单元格均取自提交前快照。 */
export function copyNewColumnValues_ACU(
  sheet: Sheet_ACU, candidate: Sheet_ACU, columns: NewColumnFill_ACU[], sqlite: boolean,
): boolean {
  const ddl = sqlite ? parseDDLColumnInfos_ACU(sheet.sourceData?.ddl || '') : [];
  const candidates = new Map(candidate.content.slice(1).map(row => [String(row[0]), row]));
  let changed = false;
  for (const { header } of columns) {
    const index = sheet.content[0].indexOf(header);
    const literal = parseDDLSafeDefaultLiteral_ACU(ddl[index]?.defaultExpression);
    const defaultValue = literal?.kind === 'boolean' ? String(Number(literal.value)) : String(literal?.value ?? '');
    for (let i = 1; i < sheet.content.length; i++) {
      const row = sheet.content[i];
      const current = String(row[index] ?? '');
      if (current.trim() && current !== defaultValue) continue;
      const value = candidates.get(String(row[0]))?.[index];
      if (value == null || !String(value).trim() || String(value) === current) continue;
      row[index] = value;
      changed = true;
    }
  }
  return changed;
}
