import {
  HYBRID_ALGO_RECALL_COLUMN_ALIASES_ACU,
  isHybridAlgoRecallTagColumn_ACU,
} from '../../shared/models/hybrid-algo-mode-model';
import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { parseRecallTagText_ACU } from './recall-tag-parser';
import type {
  ConfidencePoolEntityCategory_ACU,
  ExtractedChronicleRow_ACU,
  ExtractedHardEntity_ACU,
  ExtractedTableCorpus_ACU,
} from './types';

/** 与 summary-vector-index-archive-service.ts 对齐的纪要表表头别名（零宿主依赖本地定义） */
export const HYBRID_CHRONICLE_COLUMN_ALIASES_ACU = [
  '纪要',
  '纪要内容',
  '纪要正文',
  '事件纪要',
  '详细纪要',
  '正文',
] as const;

export const HYBRID_TIME_SPAN_COLUMN_ALIASES_ACU = [
  '时间跨度',
  '时间',
  '阶段',
  '时段',
  '日期',
] as const;

export const HYBRID_LOCATION_COLUMN_ALIASES_ACU = [
  '地点',
  '位置',
  '场景',
  '场所',
] as const;

export const HYBRID_SUMMARY_COLUMN_ALIASES_ACU = [
  '概要',
  '概览',
  '概述',
  '摘要',
  '标题',
] as const;

export const HYBRID_INDEX_CODE_COLUMN_ALIASES_ACU = [
  '编码索引',
  '索引',
  '编号',
] as const;

const PARTICIPANT_COLUMNS_ACU = ['参与人'] as const;

export const HYBRID_KEY_DIALOGUE_COLUMN_ALIASES_ACU = [
  '重要对话',
  '关键对话',
  '台词',
  '对话',
] as const;

const CHRONICLE_TABLE_NAMES = new Set(['纪要表', '总结表', '总体大纲']);
const BIG_SUMMARY_TABLE_NAMES = new Set(['大总结', '大总结表']);

const PRIMARY_NAME_HEADER_ALIASES = [
  '姓名',
  '名称',
  '名字',
  '角色名',
  '人物名',
  '地点名',
  '场所名',
  '势力名',
  '组织名',
  '物品名',
  '道具名',
  '装备名',
  '事件名',
  '任务名',
  '名称/代号',
  '姓名/称呼',
  'name',
];

const STRICT_ALIAS_HEADER_ALIASES = [
  '别名',
  '昵称',
  '外号',
  '称号',
  '称呼',
  '代号',
  '简称',
  '俗称',
  '别名/称呼',
  '外号/称号',
  'alias',
  'aliases',
  'nickname',
];

const SOFT_TITLE_HEADER_ALIASES = ['头衔', '身份', '职位', '职务', '角色定位'];

const SKIP_PRIMARY_HEADERS = new Set([
  '',
  'row_id',
  'rowid',
  'id',
  '序号',
  '编号',
  '索引',
  '编码索引',
]);

const GENERIC_NON_ENTITY_VALUES = new Set([
  '无',
  '暂无',
  '未知',
  '未命名',
  '无名',
  '无别名',
  '普通人',
  '居民',
  '平民',
  '路人',
  '成员',
  '人类',
  '男性',
  '女性',
  '男',
  '女',
  'none',
  'null',
  'n/a',
  '-',
  '--',
  '—',
]);

function normalizeCellText_ACU(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeHeaderKey_ACU(value: unknown): string {
  return normalizeCellText_ACU(value).replace(/\s+/g, '').toLowerCase();
}

function resolveColumnIndex_ACU(
  headerRow: unknown[],
  aliases: readonly string[],
  fallbackIndex = -1,
): number {
  const normalizedAliases = aliases.map((alias) => normalizeHeaderKey_ACU(alias));
  for (let i = 0; i < headerRow.length; i += 1) {
    const key = normalizeHeaderKey_ACU(headerRow[i]);
    if (key && normalizedAliases.includes(key)) {
      return i;
    }
  }
  return fallbackIndex;
}

/** 公开纪要读写共用表头定位，缺列不猜测物理位置。 */
export function resolveChronicleColumns_ACU(header: unknown[]) {
  return {
    indexCode: resolveColumnIndex_ACU(header, HYBRID_INDEX_CODE_COLUMN_ALIASES_ACU, -1),
    timeSpan: resolveColumnIndex_ACU(header, HYBRID_TIME_SPAN_COLUMN_ALIASES_ACU, -1),
    summary: resolveColumnIndex_ACU(header, HYBRID_SUMMARY_COLUMN_ALIASES_ACU, -1),
    chronicleText: resolveColumnIndex_ACU(header, HYBRID_CHRONICLE_COLUMN_ALIASES_ACU, -1),
    participants: resolveColumnIndex_ACU(header, PARTICIPANT_COLUMNS_ACU, -1),
    recallTags: resolveRecallTagColumnIndex_ACU(header),
  };
}

export function parseChronicleParticipants_ACU(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return [...new Set(value.split(/[、，,]/u).map(name => name.trim()).filter(Boolean))];
}

function resolveRecallTagColumnIndex_ACU(headerRow: unknown[]): number {
  for (let i = 0; i < headerRow.length; i += 1) {
    if (isHybridAlgoRecallTagColumn_ACU(headerRow[i], undefined)) {
      return i;
    }
  }
  return resolveColumnIndex_ACU(headerRow, HYBRID_ALGO_RECALL_COLUMN_ALIASES_ACU, -1);
}

/**
 * 判断表名是否为纪要/总结/总体大纲表（与 shared/utils isSummaryOrOutlineTable_ACU 对齐）。
 */
export function isChronicleSheetName_ACU(tableName: unknown): boolean {
  const name = normalizeCellText_ACU(tableName);
  return CHRONICLE_TABLE_NAMES.has(name);
}

/**
 * 判断表名是否为大总结表（不作为 L1 实体硬源）。
 */
export function isBigSummarySheetName_ACU(tableName: unknown): boolean {
  const name = normalizeCellText_ACU(tableName);
  return BIG_SUMMARY_TABLE_NAMES.has(name);
}

const CHINESE_NUMERAL_MAP: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function parseSimpleChineseNumber_ACU(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text);
  if (text === '十') return 10;
  let total = 0;
  let current = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '百') {
      total += (current || 1) * 100;
      current = 0;
    } else if (ch === '十') {
      total += (current || 1) * 10;
      current = 0;
    } else if (ch in CHINESE_NUMERAL_MAP) {
      current = CHINESE_NUMERAL_MAP[ch];
    } else {
      return null;
    }
  }
  return total + current;
}

/**
 * 从时间跨度文本中解析逻辑天数（严格独立于物理 rowOrder）：
 * - 支持 `第N天` / `第N日`（阿拉伯数字及中文数字）
 * - 支持 `Day N` / `D-N` / `D+N`
 * - 支持 `YYYY-MM-DD` / `YYYY/MM/DD` / `YYYY年M月D日`（返回 UTC 纪元天数，便于差值计算）
 */
export function parseLogicalDay_ACU(timeSpan: unknown): number | null {
  const text = normalizeCellText_ACU(timeSpan);
  if (!text) return null;

  // 1. 第N天 / 第N日
  const cnDayMatch = text.match(/第\s*([0-9零〇一二两三四五六七八九十百]+)\s*[天日]/);
  if (cnDayMatch) {
    const parsed = parseSimpleChineseNumber_ACU(cnDayMatch[1]);
    if (parsed !== null && Number.isFinite(parsed)) return parsed;
  }

  // 2. Day N / D12 / D-12 / D+12
  const enDayMatch = text.match(/\b(?:day|d)\s*[-+:]?\s*(\d+)\b/i);
  if (enDayMatch) {
    const num = Number(enDayMatch[1]);
    if (Number.isFinite(num)) return num;
  }

  // 3. YYYY-MM-DD 或 YYYY/MM/DD 或 YYYY年M月D日
  const isoDateMatch = text.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    if (year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
    }
  }

  return null;
}

function inferHardEntityCategory_ACU(sheetName: string): ConfidencePoolEntityCategory_ACU {
  if (/(角色|人物|NPC|同伴|伙伴|成员|人际|人员|关系)/i.test(sheetName)) return 'person';
  if (/(地点|场景|区域|地图|据点|营地|场所|城镇|建筑|设施)/.test(sheetName)) return 'location';
  if (/(势力|组织|帮派|阵营|公会|宗门|家族|派系|政府|团体)/.test(sheetName)) return 'faction';
  if (/(物品|装备|道具|背包|物资|武器|藏品|器物|药品|库存)/.test(sheetName)) return 'item';
  if (/(任务|委托|事件|契约|目标|悬赏|线索)/.test(sheetName)) return 'event';
  return 'other';
}

function isValidEntitySurface_ACU(value: string, maxLen = 16): boolean {
  const cleaned = value.trim();
  if (cleaned.length < 2 || cleaned.length > maxLen) return false;
  if (GENERIC_NON_ENTITY_VALUES.has(cleaned.toLowerCase())) return false;
  // 排除明显像整句描述的文本
  if (/[。！？!?；;]/.test(cleaned)) return false;
  return true;
}

function parseNameAndInlineAliases_ACU(rawName: string): { canonical: string; aliases: string[] } | null {
  const trimmed = normalizeCellText_ACU(rawName);
  if (!trimmed) return null;

  const aliases: string[] = [];
  let canonical = trimmed;
  const parenPattern = /[（(]([^）)]+)[）)]/g;
  let match: RegExpExecArray | null;
  const spans: string[] = [];

  while ((match = parenPattern.exec(trimmed)) !== null) {
    spans.push(match[0]);
    match[1]
      .split(/[,，、/|｜]+/)
      .map((item) => item.trim())
      .filter((item) => isValidEntitySurface_ACU(item, 12))
      .forEach((alias) => aliases.push(alias));
  }

  for (const span of spans) {
    canonical = canonical.replace(span, '');
  }
  canonical = canonical.trim();
  if (!isValidEntitySurface_ACU(canonical, 18)) return null;

  return {
    canonical,
    aliases: Array.from(new Set(aliases.filter((a) => a.toLowerCase() !== canonical.toLowerCase()))),
  };
}

function extractHardEntitiesFromSheet_ACU(sheet: Sheet_ACU): ExtractedHardEntity_ACU[] {
  const content = Array.isArray(sheet?.content) ? sheet.content : [];
  if (content.length <= 1) return [];
  const headerRow = Array.isArray(content[0]) ? content[0] : [];
  if (headerRow.length === 0) return [];

  const category = inferHardEntityCategory_ACU(String(sheet.name || ''));

  // 定位主键名称列
  let nameColIdx = resolveColumnIndex_ACU(headerRow, PRIMARY_NAME_HEADER_ALIASES, -1);
  if (nameColIdx < 0) {
    for (let i = 0; i < headerRow.length; i += 1) {
      const key = normalizeHeaderKey_ACU(headerRow[i]);
      if (i === 0 && (key === '' || SKIP_PRIMARY_HEADERS.has(key))) continue;
      if (!SKIP_PRIMARY_HEADERS.has(key)) {
        nameColIdx = i;
        break;
      }
    }
  }
  if (nameColIdx < 0) return [];

  // 定位别名列与短称号列
  const strictAliasCols: number[] = [];
  const softTitleCols: number[] = [];
  for (let i = 0; i < headerRow.length; i += 1) {
    if (i === nameColIdx) continue;
    const key = normalizeHeaderKey_ACU(headerRow[i]);
    if (!key) continue;
    if (STRICT_ALIAS_HEADER_ALIASES.some((alias) => normalizeHeaderKey_ACU(alias) === key)) {
      strictAliasCols.push(i);
    } else if (SOFT_TITLE_HEADER_ALIASES.some((alias) => normalizeHeaderKey_ACU(alias) === key)) {
      softTitleCols.push(i);
    }
  }

  const entities: ExtractedHardEntity_ACU[] = [];
  for (let r = 1; r < content.length; r += 1) {
    const row = content[r];
    if (!Array.isArray(row)) continue;
    const parsedName = parseNameAndInlineAliases_ACU(normalizeCellText_ACU(row[nameColIdx]));
    if (!parsedName) continue;

    const aliasSet = new Set<string>(parsedName.aliases);
    const canonicalLower = parsedName.canonical.toLowerCase();

    for (const colIdx of strictAliasCols) {
      const cell = normalizeCellText_ACU(row[colIdx]);
      if (!cell) continue;
      for (const token of cell.split(/[,，、/|｜;；()（）]+/)) {
        const cleaned = token.trim();
        if (cleaned.toLowerCase() !== canonicalLower && isValidEntitySurface_ACU(cleaned, 12)) {
          aliasSet.add(cleaned);
        }
      }
    }

    for (const colIdx of softTitleCols) {
      const cell = normalizeCellText_ACU(row[colIdx]);
      if (!cell) continue;
      for (const token of cell.split(/[,，、/|｜;；()（）]+/)) {
        const cleaned = token.trim();
        // 身份/头衔仅收取简短具体的称谓（2~6 字），避免引入长描述句
        if (cleaned.toLowerCase() !== canonicalLower && isValidEntitySurface_ACU(cleaned, 6)) {
          aliasSet.add(cleaned);
        }
      }
    }

    entities.push({
      canonical: parsedName.canonical,
      aliases: Array.from(aliasSet),
      category,
      sourceTableName: String(sheet.name || ''),
    });
  }

  return entities;
}

function extractChronicleRowsFromSheet_ACU(sheet: Sheet_ACU): {
  headerRow: string[];
  recallTagColIndex: number;
  rows: ExtractedChronicleRow_ACU[];
} {
  const content = Array.isArray(sheet?.content) ? sheet.content : [];
  const rawHeader = Array.isArray(content[0]) ? content[0] : [];
  const headerRow = rawHeader.map((col) => normalizeCellText_ACU(col));

  const timeSpanColIdx = resolveColumnIndex_ACU(rawHeader, HYBRID_TIME_SPAN_COLUMN_ALIASES_ACU, -1);
  const locationColIdx = resolveColumnIndex_ACU(rawHeader, HYBRID_LOCATION_COLUMN_ALIASES_ACU, -1);
  const summaryColIdx = resolveColumnIndex_ACU(rawHeader, HYBRID_SUMMARY_COLUMN_ALIASES_ACU, -1);
  const indexColIdx = resolveColumnIndex_ACU(rawHeader, HYBRID_INDEX_CODE_COLUMN_ALIASES_ACU, -1);
  const chronicleColIdx = resolveColumnIndex_ACU(rawHeader, HYBRID_CHRONICLE_COLUMN_ALIASES_ACU, -1);
  const keyDialogueColIdx = resolveColumnIndex_ACU(rawHeader, HYBRID_KEY_DIALOGUE_COLUMN_ALIASES_ACU, -1);
  const recallTagColIndex = resolveRecallTagColumnIndex_ACU(rawHeader);

  const rows: ExtractedChronicleRow_ACU[] = [];
  const seenRowIds = new Set<string>();

  for (let i = 1; i < content.length; i += 1) {
    const rawRow = content[i];
    if (!Array.isArray(rawRow)) continue;

    const timeSpan = timeSpanColIdx >= 0 ? normalizeCellText_ACU(rawRow[timeSpanColIdx]) : '';
    const location = locationColIdx >= 0 ? normalizeCellText_ACU(rawRow[locationColIdx]) : '';
    const summary = summaryColIdx >= 0 ? normalizeCellText_ACU(rawRow[summaryColIdx]) : '';
    const indexCode = indexColIdx >= 0 ? normalizeCellText_ACU(rawRow[indexColIdx]) : '';
    const chronicleText =
      chronicleColIdx >= 0 && chronicleColIdx !== summaryColIdx
        ? normalizeCellText_ACU(rawRow[chronicleColIdx])
        : '';
    const keyDialogue =
      keyDialogueColIdx >= 0 ? normalizeCellText_ACU(rawRow[keyDialogueColIdx]) : '';
    const rawRecallTags =
      recallTagColIndex >= 0 ? normalizeCellText_ACU(rawRow[recallTagColIndex]) : '';

    // 跳过全空行
    if (!summary && !chronicleText && !keyDialogue && !rawRecallTags) {
      continue;
    }

    const rowOrder = rows.length;
    const rawFirstCell = normalizeCellText_ACU(rawRow[0]);
    const baseRowId =
      (rawFirstCell && rawFirstCell !== timeSpan && rawFirstCell !== summary ? rawFirstCell : '') ||
      indexCode ||
      `row_${rowOrder}`;

    let rowId = baseRowId;
    if (seenRowIds.has(rowId)) {
      rowId = `${baseRowId}#${rowOrder}`;
    }
    seenRowIds.add(rowId);

    rows.push({
      rowId,
      rowOrder,
      indexCode: indexCode || rowId,
      timeSpan,
      parsedDay: parseLogicalDay_ACU(timeSpan),
      location,
      summary,
      chronicleText,
      keyDialogue,
      rawRecallTags,
      parsedRecallTags: parseRecallTagText_ACU(rawRecallTags),
      rawRow: rawRow.map((cell) => (cell === null || cell === undefined ? null : String(cell))),
    });
  }

  return {
    headerRow,
    recallTagColIndex,
    rows,
  };
}

/**
 * 从任意 TableDataObject_ACU 提取标准化纪要行与非纪要/非大总结表的 L1 硬源实体。
 * 纯函数、零宿主 API 依赖，兼容标准模板、《末日求生卡》等多模板表头别名与列序。
 */
export function extractTableCorpus_ACU(
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined,
): ExtractedTableCorpus_ACU {
  const empty: ExtractedTableCorpus_ACU = {
    chronicleSheetKey: null,
    chronicleSheetName: '',
    headerRow: [],
    recallTagColIndex: -1,
    rows: [],
    hardEntities: [],
  };

  if (!tableData || typeof tableData !== 'object') return empty;

  const sheetEntries = Object.keys(tableData)
    .filter((key) => key.startsWith('sheet_'))
    .map((key) => ({ key, sheet: tableData[key] as Sheet_ACU }))
    .filter((entry) => entry.sheet && typeof entry.sheet === 'object' && Array.isArray(entry.sheet.content));

  let chronicleEntry: { key: string; sheet: Sheet_ACU } | null = null;
  const hardEntities: ExtractedHardEntity_ACU[] = [];

  for (const entry of sheetEntries) {
    const sheetName = normalizeCellText_ACU(entry.sheet.name);
    if (!sheetName) continue;

    if (isChronicleSheetName_ACU(sheetName)) {
      // 优先选择名为「纪要表」的表，其余总结/总体大纲表作次选
      if (!chronicleEntry || sheetName === '纪要表') {
        chronicleEntry = entry;
      }
      continue;
    }

    if (isBigSummarySheetName_ACU(sheetName)) {
      continue;
    }

    const extracted = extractHardEntitiesFromSheet_ACU(entry.sheet);
    for (let i = 0; i < extracted.length; i += 1) {
      hardEntities.push(extracted[i]);
    }
  }

  if (!chronicleEntry) {
    return {
      ...empty,
      hardEntities,
    };
  }

  const chronicleExtracted = extractChronicleRowsFromSheet_ACU(chronicleEntry.sheet);

  return {
    chronicleSheetKey: chronicleEntry.key,
    chronicleSheetName: normalizeCellText_ACU(chronicleEntry.sheet.name),
    headerRow: chronicleExtracted.headerRow,
    recallTagColIndex: chronicleExtracted.recallTagColIndex,
    rows: chronicleExtracted.rows,
    hardEntities,
  };
}
