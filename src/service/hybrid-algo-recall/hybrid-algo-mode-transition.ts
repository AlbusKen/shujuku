import { getChatArray_ACU, saveChatToHostStrict_ACU } from '../../data/gateways/chat-gateway';
import {
  getActiveChatStorageIdentity_ACU,
  getChatScopedConfigContainer_ACU,
  getChatScopedConfigField_ACU,
  normalizeChatScopedConfigContainer_ACU,
  peekChatScopedConfigContainer_ACU,
  setChatScopedConfigContainer_ACU,
} from '../../data/storage/chat-history';
import { notifyChatConfigurationChanged_ACU } from '../../shared/chat-configuration-change';
import {
  parseDDLChineseName,
  parseDDLColumnInfos_ACU,
  parseDDLTableConstraints_ACU,
  parseDDLTableName,
  parseDDLTableSuffix_ACU,
} from '../../shared/ddl-utils';
import {
  HYBRID_ALGO_MODE_SCOPED_FIELD_ACU,
  HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU,
  HYBRID_ALGO_RECALL_COLUMN_NAME_ACU,
  HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU,
  isHybridAlgoRecallTagColumn_ACU,
  type HybridAlgoModeArchive_ACU,
  type HybridAlgoModeState_ACU,
} from '../../shared/models/hybrid-algo-mode-model';
import type { Sheet_ACU } from '../../shared/models/table-data';
import { stageChatFillModeRecord_ACU } from '../fill-mode/fill-mode-chat-record-fields';
import type { FillMode_ACU } from '../fill-mode/fill-mode-preferences';
import { currentJsonTableData_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import {
  getCurrentChatTemplateScopeState_ACU,
  getGlobalTemplateSnapshotForCurrentProfile_ACU,
} from '../template/chat-scope/chat-scope-template';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../template/template-preset-service';
import {
  canEnableHybridAlgoMode_ACU,
  countChronicleRowsForHybridAlgo_ACU,
  findChronicleSheetForHybridAlgo_ACU,
  getCurrentHybridAlgoModeState_ACU,
  hasPendingHybridAlgoModeEnable_ACU,
  isZeroLayerActiveForHybridAlgoGuard_ACU,
  normalizeHybridAlgoModeState_ACU,
} from './hybrid-algo-mode-state';

export { hasPendingHybridAlgoModeEnable_ACU };

export type HybridAlgoModeTransitionResult_ACU = {
  ok: boolean;
  reason?:
    | 'already_enabled'
    | 'already_disabled'
    | 'recovered_pending_enable'
    | 'zero_layer_active_locked'
    | 'table_not_loaded'
    | 'chronicle_not_found'
    | 'chronicle_not_empty'
    | 'template_unavailable'
    | 'restore_archive_missing'
    | 'irreversible_confirmation_required'
    | 'template_scope_changed'
    | 'commit_failed'
    | 'chronicle_sheet_unresolved'
    | 'state_persist_failed';
  chronicleRowCount?: number;
  /** 提交层或持久化层的原始拒绝原因，透传给调用方与 UI。 */
  error?: string;
  blockers?: string[];
};

export interface EnableHybridAlgoModeOptions_ACU {
  /** 允许在已有纪要行时启用（由模式切换流程确认或补充后传入）。默认 false 保持原有 fail-closed 行为。 */
  allowNonEmptyChronicle?: boolean;
}

export interface DisableHybridAlgoModeOptions_ACU {
  /** 纪要表已有数据时必须显式二次确认：切出后将隐藏「召回标签」列且保留历史标签数据。 */
  confirmIrreversibleChange?: boolean;
  /** 用户已明确确认：停用将按 archive 恢复模板，并覆盖启用后对该会话模板的修改。 */
  confirmTemplateScopeChange?: boolean;
  /** 外部（如角色卡）已用不含「召回标签」的新模板替换当前会话模板时，仅关闭状态并保留当前模板。 */
  preserveReplacedTemplate?: boolean;
  /** 与混合算法状态同次保存的目标填表模式；直接停用默认回到 llm。 */
  fillMode?: Exclude<FillMode_ACU, 'hybrid_algo'>;
}

interface HybridAlgoPendingEnable_ACU {
  archive: HybridAlgoModeArchive_ACU;
  recallColumnAdded: boolean;
  startedAt: number;
}

function cloneValue_ACU<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isPlainObject_ACU(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function describeError_ACU(error: any): string {
  return String(error?.message || error || '未知错误');
}

export function sheetHasRecallTagColumn_ACU(sheet: Sheet_ACU | null | undefined): boolean {
  const headers = Array.isArray(sheet?.content?.[0]) ? sheet.content[0] : [];
  return headers.some((header) => isHybridAlgoRecallTagColumn_ACU(header, header));
}

function ddlHasRecallTagColumn_ACU(ddl: string): boolean {
  const columns = parseDDLColumnInfos_ACU(ddl);
  if (columns.some((col) => isHybridAlgoRecallTagColumn_ACU(col.comment, col.sqlName))) {
    return true;
  }
  return /\brecall_tags\b/i.test(ddl);
}

/**
 * 在 SQLite CREATE TABLE DDL 的列定义末尾（且在表级约束之前）规范追加 `recall_tags TEXT -- 召回标签`。
 * 兼容单行/多行 DDL、行尾注释、表级约束、表后缀与末尾分号。
 */
function appendRecallTagColumnToDDL_ACU(ddl: string): string {
  const trimmed = String(ddl || '').trim();
  if (!trimmed || ddlHasRecallTagColumn_ACU(trimmed)) return ddl;

  const tableName = parseDDLTableName(trimmed);
  const columns = parseDDLColumnInfos_ACU(trimmed);
  if (tableName && columns.length > 0) {
    const chineseName = parseDDLChineseName(trimmed);
    const hasIfNotExists = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\b/i.test(trimmed);
    const constraints = parseDDLTableConstraints_ACU(trimmed);
    const suffix = parseDDLTableSuffix_ACU(trimmed);
    const hasSemicolon = /;\s*$/.test(trimmed);

    const entries: Array<{ definition: string; comment: string }> = [
      ...columns.map((column) => ({
        definition: column.normalizedDefinition,
        comment: column.comment ? ` -- ${column.comment}` : '',
      })),
      {
        definition: `${HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU} TEXT`,
        comment: ` -- ${HYBRID_ALGO_RECALL_COLUMN_NAME_ACU}`,
      },
      ...constraints.map((constraint) => ({ definition: constraint, comment: '' })),
    ];

    const headerLine = `CREATE TABLE ${hasIfNotExists ? 'IF NOT EXISTS ' : ''}${tableName} (${chineseName ? ` -- ${chineseName}` : ''}`;
    const bodyLines = entries.map(
      (entry, index) => `  ${entry.definition}${index < entries.length - 1 ? ',' : ''}${entry.comment}`,
    );
    return `${headerLine}\n${bodyLines.join('\n')}\n)${suffix ? ` ${suffix}` : ''}${hasSemicolon ? ';' : ''}`;
  }

  // 兜底：无法按标准 CREATE TABLE 结构解析时，在最后一个外层右括号前安全插入换行与列定义
  const closeIdx = trimmed.lastIndexOf(')');
  if (closeIdx <= 0) return ddl;
  const before = trimmed.slice(0, closeIdx).replace(/\s+$/, '');
  const after = trimmed.slice(closeIdx);
  const needsComma = before.length > 0 && !before.endsWith('(') && !before.endsWith(',');
  return `${before}${needsComma ? ',' : ''}\n  ${HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU} TEXT -- ${HYBRID_ALGO_RECALL_COLUMN_NAME_ACU}\n${after}`;
}

function removeRecallTagColumnFromDDL_ACU(ddl: string): string {
  const trimmed = String(ddl || '').trim();
  if (!trimmed || !ddlHasRecallTagColumn_ACU(trimmed)) return ddl;
  const tableName = parseDDLTableName(trimmed);
  const columns = parseDDLColumnInfos_ACU(trimmed);
  if (!tableName || columns.length === 0) return ddl;

  const remaining = columns.filter((col) => !isHybridAlgoRecallTagColumn_ACU(col.comment, col.sqlName));
  if (remaining.length === columns.length || remaining.length === 0) return ddl;

  const chineseName = parseDDLChineseName(trimmed);
  const hasIfNotExists = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\b/i.test(trimmed);
  const constraints = parseDDLTableConstraints_ACU(trimmed);
  const suffix = parseDDLTableSuffix_ACU(trimmed);
  const hasSemicolon = /;\s*$/.test(trimmed);
  const entries = [
    ...remaining.map((column) => ({
      definition: column.normalizedDefinition,
      comment: column.comment ? ` -- ${column.comment}` : '',
    })),
    ...constraints.map((constraint) => ({ definition: constraint, comment: '' })),
  ];
  const headerLine = `CREATE TABLE ${hasIfNotExists ? 'IF NOT EXISTS ' : ''}${tableName} (${chineseName ? ` -- ${chineseName}` : ''}`;
  const bodyLines = entries.map(
    (entry, index) => `  ${entry.definition}${index < entries.length - 1 ? ',' : ''}${entry.comment}`,
  );
  return `${headerLine}\n${bodyLines.join('\n')}\n)${suffix ? ` ${suffix}` : ''}${hasSemicolon ? ';' : ''}`;
}

function textMentionsRecallTagColumn_ACU(text: string): boolean {
  return text.includes(HYBRID_ALGO_RECALL_COLUMN_NAME_ACU)
    || /\brecall_tags\b/i.test(text);
}

const RECALL_TAG_SQL_EXAMPLE_VALUE_ACU = '实体:林建国(老林)[主],旧诊所 | 概念:伤病救治,医疗补给 | 重要度:high | 伏笔:药箱下落';

/**
 * 将「召回标签」列定义插入 note 的【列定义】小节末尾；若不存在该小节则追加至 note 末尾。
 */
function insertRecallTagNoteLine_ACU(existingNote: string, noteLine: string): string {
  const trimmed = existingNote.replace(/\s+$/, '');
  if (!trimmed) return noteLine;
  const lines = trimmed.split('\n');
  const sectionIdx = lines.findIndex((line) => line.includes('【列定义】'));
  if (sectionIdx < 0) {
    return `${trimmed}\n${noteLine}`;
  }
  let insertAt = sectionIdx + 1;
  while (insertAt < lines.length) {
    const line = lines[insertAt].trim();
    if (!line || /^【[^】]+】/.test(line)) break;
    insertAt += 1;
  }
  lines.splice(insertAt, 0, noteLine);
  return lines.join('\n');
}

function isProhibitedTriggerText_ACU(text: string): boolean {
  const trimmed = String(text || '').trim();
  return !trimmed || /^(?:禁止|严禁)(?:操作|更新|修改|编辑)?[。.]?$/.test(trimmed);
}

/**
 * 若文本中已有不含 recall_tags 的 INSERT INTO SQL 示例，同步补齐第 6 列 recall_tags 及单行示例值，
 * 并顺带更新必填列说明，避免 SQLite 模式照抄旧 5 列示例而漏填 recall_tags。
 */
function upgradeChronicleTriggerTextForRecallTag_ACU(text: string): string {
  if (!text) return '';
  let upgraded = text
    .replace(/(chronicle_text)(\s*(?:必填|必须全部填写))/g, `$1、${HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU}$2`)
    .replace(/全部\s*5\s*列均须填写/g, '全部 6 列均须填写');
  upgraded = upgraded.replace(
    /(INSERT\s+INTO\s+[A-Za-z0-9_"]+\s*\(([^)]+)\)\s*VALUES\s*\(([^;]+)\)\s*;)/gi,
    (fullMatch, _stmt, cols, vals) => {
      if (/\brecall_tags\b/i.test(cols)) return fullMatch;
      return fullMatch
        .replace(`(${cols})`, `(${cols.trimEnd()}, ${HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU})`)
        .replace(`(${vals})`, `(${vals.trimEnd()}, '${RECALL_TAG_SQL_EXAMPLE_VALUE_ACU}')`);
    },
  );
  return upgraded;
}

/**
 * 纯函数：为纪要表模板追加「召回标签」列、SQLite DDL 物理列、sourceData 填表说明与导出配置。
 * 绝不原地修改传入的 sheet；已存在「召回标签」/「recall_tags」时幂等跳过重复追加。
 */
export function appendRecallTagColumnToChronicleSheet_ACU(sheet: Sheet_ACU): Sheet_ACU {
  const next = cloneValue_ACU(sheet);

  if (!Array.isArray(next.content)) {
    next.content = [['row_id', HYBRID_ALGO_RECALL_COLUMN_NAME_ACU]];
  } else if (!Array.isArray(next.content[0])) {
    next.content[0] = ['row_id', HYBRID_ALGO_RECALL_COLUMN_NAME_ACU];
  }

  const headers = next.content[0];
  let recallHeaderIndex = headers.findIndex((header) => isHybridAlgoRecallTagColumn_ACU(header, header));
  if (recallHeaderIndex < 0) {
    headers.push(HYBRID_ALGO_RECALL_COLUMN_NAME_ACU);
    recallHeaderIndex = headers.length - 1;
    for (let rowIndex = 1; rowIndex < next.content.length; rowIndex += 1) {
      const row = next.content[rowIndex];
      if (!Array.isArray(row)) continue;
      while (row.length < headers.length) row.push(null);
    }
  }

  // ACU 表格 content[0][0] 为 row_id，列号规范以数据列 0 基编号（列N = headerIndex - 1）。
  const zeroBasedColNum = Math.max(0, recallHeaderIndex - 1);

  if (!isPlainObject_ACU(next.sourceData)) {
    next.sourceData = {
      note: '',
      initNode: '',
      deleteNode: '',
      updateNode: '',
      insertNode: '',
    };
  }

  if (typeof next.sourceData.ddl === 'string' && next.sourceData.ddl.trim()) {
    next.sourceData.ddl = appendRecallTagColumnToDDL_ACU(next.sourceData.ddl);
  }

  const noteLine = `- 列${zeroBasedColNum}: ${HYBRID_ALGO_RECALL_COLUMN_NAME_ACU} - 【必填，严禁留空/省略或填「无」「-」「暂无」等占位符】4 段固定格式「实体:人物(别名)[主],地点 | 概念:主题词1,主题词2 | 重要度:milestone/high/normal/low | 伏笔:伏笔线索或无」；可选扩展「| 暗指:潜台词词」（对应列 ${HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU}，同段多值用英文逗号 , 分隔，值内禁止出现 |、; 或换行；每条新增或更新纪要均须一次性静态填写，[主]与「暗指:」为可选扩展）`;
  const existingNote = typeof next.sourceData.note === 'string' ? next.sourceData.note : '';
  if (!textMentionsRecallTagColumn_ACU(existingNote)) {
    next.sourceData.note = insertRecallTagNoteLine_ACU(existingNote, noteLine);
  }

  const initHint = `【必填】首条记录须同步填写列${zeroBasedColNum}（${HYBRID_ALGO_RECALL_COLUMN_NAME_ACU} / ${HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU}），严禁留空、省略或整栏填「无」「-」「暂无」等占位符；按 Note 固定 4 段格式静态填写，多值用英文逗号 , 分隔、值内禁用 |、; 与换行，仅当本行无伏笔时该段填「伏笔:无」。`;
  const existingInitNode = typeof next.sourceData.initNode === 'string' ? next.sourceData.initNode : '';
  if (!textMentionsRecallTagColumn_ACU(existingInitNode)) {
    const upgradedInit = upgradeChronicleTriggerTextForRecallTag_ACU(existingInitNode).replace(/\s+$/, '');
    next.sourceData.initNode = upgradedInit ? `${upgradedInit}\n${initHint}` : initHint;
  }

  const insertHint = `【必填】每条新增纪要都必须填写列${zeroBasedColNum}（${HYBRID_ALGO_RECALL_COLUMN_NAME_ACU} / ${HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU}），严禁留空、省略或整栏填「无」「-」「暂无」等占位符；按固定 4 段格式一次性静态填写，例如「${RECALL_TAG_SQL_EXAMPLE_VALUE_ACU} | 暗指:内鬼猜忌」，多值用英文逗号 , 分隔，值内禁用 |、; 与换行，仅当本行无伏笔时该段填「伏笔:无」；[主]与「暗指:」为可选扩展。`;
  const existingInsertNode = typeof next.sourceData.insertNode === 'string' ? next.sourceData.insertNode : '';
  if (!textMentionsRecallTagColumn_ACU(existingInsertNode)) {
    const upgradedInsert = upgradeChronicleTriggerTextForRecallTag_ACU(existingInsertNode).replace(/\s+$/, '');
    next.sourceData.insertNode = upgradedInsert ? `${upgradedInsert}\n${insertHint}` : insertHint;
  }

  const updateHint = `【必填】更新纪要行时须同步保持或补全列${zeroBasedColNum}（${HYBRID_ALGO_RECALL_COLUMN_NAME_ACU} / ${HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU}）为有效 4 段固定格式，严禁清空、省略或填「无」「-」「暂无」等占位符。`;
  const existingUpdateNode = typeof next.sourceData.updateNode === 'string' ? next.sourceData.updateNode : '';
  if (!isProhibitedTriggerText_ACU(existingUpdateNode) && !textMentionsRecallTagColumn_ACU(existingUpdateNode)) {
    const upgradedUpdate = upgradeChronicleTriggerTextForRecallTag_ACU(existingUpdateNode).replace(/\s+$/, '');
    next.sourceData.updateNode = upgradedUpdate ? `${upgradedUpdate}\n${updateHint}` : updateHint;
  }

  if (Array.isArray(next.sourceData.hiddenPhysicalColumns)) {
    const filtered = next.sourceData.hiddenPhysicalColumns.filter(
      (col) => !isHybridAlgoRecallTagColumn_ACU(col, col),
    );
    if (filtered.length > 0) next.sourceData.hiddenPhysicalColumns = filtered;
    else delete next.sourceData.hiddenPhysicalColumns;
  }

  next.exportConfig = {
    ...(isPlainObject_ACU(next.exportConfig) ? next.exportConfig : {}),
    entryType: 'keyword',
    splitByRow: true,
  } as Sheet_ACU['exportConfig'];

  return next;
}

function stripRecallTagColumnFromChronicleSheet_ACU(sheet: Sheet_ACU): Sheet_ACU {
  const next = cloneValue_ACU(sheet);
  if (Array.isArray(next.content) && Array.isArray(next.content[0])) {
    const headers = next.content[0];
    const removeIndices = new Set<number>();
    headers.forEach((header, idx) => {
      if (idx > 0 && isHybridAlgoRecallTagColumn_ACU(header, header)) {
        removeIndices.add(idx);
      }
    });
    if (removeIndices.size > 0) {
      next.content = next.content.map((row) =>
        Array.isArray(row) ? row.filter((_, idx) => !removeIndices.has(idx)) : row,
      );
    }
  }
  if (isPlainObject_ACU(next.sourceData)) {
    if (typeof next.sourceData.ddl === 'string' && next.sourceData.ddl.trim()) {
      next.sourceData.ddl = removeRecallTagColumnFromDDL_ACU(next.sourceData.ddl);
    }
    if (typeof next.sourceData.note === 'string') {
      next.sourceData.note = next.sourceData.note
        .split('\n')
        .filter((line) => !line.includes(HYBRID_ALGO_RECALL_COLUMN_NAME_ACU) && !/\brecall_tags\b/i.test(line))
        .join('\n');
    }
    if (typeof next.sourceData.initNode === 'string') {
      next.sourceData.initNode = next.sourceData.initNode
        .split('\n')
        .filter((line) => !line.includes(HYBRID_ALGO_RECALL_COLUMN_NAME_ACU) && !/\brecall_tags\b/i.test(line))
        .join('\n');
    }
    if (typeof next.sourceData.insertNode === 'string') {
      next.sourceData.insertNode = next.sourceData.insertNode
        .split('\n')
        .filter((line) => !line.includes(HYBRID_ALGO_RECALL_COLUMN_NAME_ACU) && !/\brecall_tags\b/i.test(line))
        .join('\n');
    }
    if (typeof next.sourceData.updateNode === 'string') {
      next.sourceData.updateNode = next.sourceData.updateNode
        .split('\n')
        .filter((line) => !line.includes(HYBRID_ALGO_RECALL_COLUMN_NAME_ACU) && !/\brecall_tags\b/i.test(line))
        .join('\n');
    }
  }
  return next;
}

function getEffectiveTemplateScope_ACU() {
  return getCurrentChatTemplateScopeState_ACU({ isolationKey: getCurrentIsolationKey_ACU() })
    || getGlobalTemplateSnapshotForCurrentProfile_ACU();
}

function parseTemplateScope_ACU(scope: { templateStr?: string } | null | undefined): Record<string, any> | null {
  if (!scope?.templateStr) return null;
  try {
    const parsed = JSON.parse(scope.templateStr);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

function parseEffectiveTemplate_ACU(): Record<string, any> | null {
  return parseTemplateScope_ACU(getEffectiveTemplateScope_ACU());
}

function getCurrentEffectiveTemplateText_ACU(): string | null {
  return getEffectiveTemplateScope_ACU()?.templateStr || null;
}

function recoverRestoreTemplateFromEnabledScope_ACU(
  currentState: HybridAlgoModeState_ACU,
): { template: Record<string, any>; presetName: string } | null {
  const archive = currentState.archive;
  if (!archive?.templateScopeWasAbsent || !archive.chronicleExportConfig) return null;
  const effectiveScope = getEffectiveTemplateScope_ACU();
  const template = parseTemplateScope_ACU(effectiveScope);
  if (!template) return null;

  const chronicle = findChronicleSheetForHybridAlgo_ACU(template);
  if (!chronicle) return null;
  const restored = currentState.recallColumnAdded
    ? stripRecallTagColumnFromChronicleSheet_ACU(chronicle.sheet)
    : cloneValue_ACU(chronicle.sheet);
  restored.exportConfig = cloneValue_ACU(archive.chronicleExportConfig);
  template[chronicle.key] = restored;
  return { template, presetName: String((effectiveScope as any)?.presetName || '') };
}

function readPendingEnable_ACU(): HybridAlgoPendingEnable_ACU | null {
  const slots = getChatScopedConfigField_ACU(getChatArray_ACU(), HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU);
  if (!isPlainObject_ACU(slots)) return null;
  const raw = slots[String(getCurrentIsolationKey_ACU() ?? '')];
  if (!isPlainObject_ACU(raw) || !isPlainObject_ACU(raw.archive)) return null;
  return {
    archive: raw.archive as HybridAlgoModeArchive_ACU,
    recallColumnAdded: raw.recallColumnAdded !== false,
    startedAt: Number.isFinite(raw.startedAt) ? Number(raw.startedAt) : 0,
  };
}

function setPendingEnableSlot_ACU(
  container: Record<string, any>,
  value: HybridAlgoPendingEnable_ACU | null,
): void {
  const isolationKey = String(getCurrentIsolationKey_ACU() ?? '');
  const slots: Record<string, any> = isPlainObject_ACU(container[HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU])
    ? { ...container[HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU] }
    : {};
  if (value) slots[isolationKey] = value;
  else delete slots[isolationKey];
  if (Object.keys(slots).length > 0) container[HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU] = slots;
  else delete container[HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU];
}

function updateScopedContainer_ACU(mutate: (container: Record<string, any>) => void): void {
  const chat = getChatArray_ACU();
  const container = normalizeChatScopedConfigContainer_ACU(getChatScopedConfigContainer_ACU(chat));
  mutate(container);
  setChatScopedConfigContainer_ACU(chat, container);
}

async function persistHybridAlgoModeState_ACU(
  next: HybridAlgoModeState_ACU,
  mode: FillMode_ACU = next.enabled ? 'hybrid_algo' : 'llm',
): Promise<void> {
  const chat = getChatArray_ACU();
  const identity = getActiveChatStorageIdentity_ACU(chat);
  const previous = peekChatScopedConfigContainer_ACU(chat);
  const snapshot = previous ? cloneValue_ACU(previous) : null;
  updateScopedContainer_ACU((container) => {
    const isolationKey = String(getCurrentIsolationKey_ACU() ?? '');
    const states = container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU];
    container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU] = {
      ...(isPlainObject_ACU(states) ? states : {}),
      [isolationKey]: normalizeHybridAlgoModeState_ACU(next),
    };
    stageChatFillModeRecord_ACU(container, isolationKey, mode);
    setPendingEnableSlot_ACU(container, null);
  });
  try {
    await saveChatToHostStrict_ACU();
  } catch (error) {
    if (getActiveChatStorageIdentity_ACU(getChatArray_ACU()) === identity) {
      setChatScopedConfigContainer_ACU(chat, snapshot);
    }
    throw error;
  }
  notifyChatConfigurationChanged_ACU('fill-mode');
}

async function clearPendingEnableBestEffort_ACU(): Promise<void> {
  if (!readPendingEnable_ACU()) return;
  updateScopedContainer_ACU((container) => setPendingEnableSlot_ACU(container, null));
  try {
    await saveChatToHostStrict_ACU();
  } catch (_) {
    // 残留的待完成归档只在「召回标签」列已写入模板和运行时后才会被恢复使用，保存失败无害。
  }
}

export async function enableHybridAlgoMode_ACU(
  options: EnableHybridAlgoModeOptions_ACU = {},
): Promise<HybridAlgoModeTransitionResult_ACU> {
  const currentState = getCurrentHybridAlgoModeState_ACU();
  if (currentState.enabled) return { ok: true, reason: 'already_enabled' };

  if (isZeroLayerActiveForHybridAlgoGuard_ACU()) {
    return {
      ok: false,
      reason: 'zero_layer_active_locked',
      chronicleRowCount: countChronicleRowsForHybridAlgo_ACU(currentJsonTableData_ACU) ?? 0,
    };
  }

  const template = parseEffectiveTemplate_ACU();
  const templateChronicle = findChronicleSheetForHybridAlgo_ACU(template);
  const runtimeChronicle = findChronicleSheetForHybridAlgo_ACU(currentJsonTableData_ACU);

  // 上次启用已提交加列模板、但开关状态没能落盘：按待完成归档补完，不重复提交模板。
  const pending = readPendingEnable_ACU();
  if (
    pending
    && templateChronicle
    && runtimeChronicle
    && sheetHasRecallTagColumn_ACU(templateChronicle.sheet)
    && sheetHasRecallTagColumn_ACU(runtimeChronicle.sheet)
  ) {
    const rowCount = countChronicleRowsForHybridAlgo_ACU(currentJsonTableData_ACU) ?? 0;
    try {
      await persistHybridAlgoModeState_ACU({
        enabled: true,
        enabledAt: Date.now(),
        chronicleSheetKey: runtimeChronicle.key,
        recallColumnAdded: pending.recallColumnAdded,
        archive: {
          ...pending.archive,
          enabledTemplateStr: getCurrentEffectiveTemplateText_ACU() || undefined,
        },
      }, 'hybrid_algo');
    } catch (error: any) {
      return {
        ok: false,
        reason: 'state_persist_failed',
        chronicleRowCount: rowCount,
        error: `混合算法召回模式开关状态保存失败：${describeError_ACU(error)}`,
      };
    }
    return { ok: true, reason: 'recovered_pending_enable', chronicleRowCount: rowCount };
  }

  const check = canEnableHybridAlgoMode_ACU(currentJsonTableData_ACU, {
    allowNonEmptyChronicle: options.allowNonEmptyChronicle === true,
  });
  if (!check.canEnable) {
    return { ok: false, reason: check.reason, chronicleRowCount: check.chronicleRowCount };
  }
  if (!template) {
    return { ok: false, reason: 'template_unavailable', chronicleRowCount: check.chronicleRowCount };
  }
  if (!templateChronicle) {
    return { ok: false, reason: 'chronicle_not_found', chronicleRowCount: check.chronicleRowCount };
  }

  const nextTemplate = cloneValue_ACU(template);
  const originalChronicle = nextTemplate[templateChronicle.key] as Sheet_ACU;
  const recallColumnAdded = !sheetHasRecallTagColumn_ACU(originalChronicle);
  const originalExportConfig = originalChronicle.exportConfig
    ? cloneValue_ACU(originalChronicle.exportConfig)
    : undefined;
  nextTemplate[templateChronicle.key] = appendRecallTagColumnToChronicleSheet_ACU(originalChronicle);

  const scopeBeforeEnable = getCurrentChatTemplateScopeState_ACU({
    isolationKey: getCurrentIsolationKey_ACU(),
  });
  const effectiveScopeBeforeEnable = getEffectiveTemplateScope_ACU();
  const archive: HybridAlgoModeArchive_ACU = {
    ...(originalExportConfig ? { chronicleExportConfig: originalExportConfig } : {}),
    templateScope: effectiveScopeBeforeEnable === null ? undefined : cloneValue_ACU(effectiveScopeBeforeEnable),
    templateScopeWasAbsent: scopeBeforeEnable === null,
  };

  const chat = getChatArray_ACU();
  const identity = getActiveChatStorageIdentity_ACU(chat);
  const previousPendingSnapshot = peekChatScopedConfigContainer_ACU(chat);
  const rollbackSnapshot = previousPendingSnapshot ? cloneValue_ACU(previousPendingSnapshot) : null;
  try {
    updateScopedContainer_ACU((container) =>
      setPendingEnableSlot_ACU(container, {
        archive: cloneValue_ACU(archive),
        recallColumnAdded,
        startedAt: Date.now(),
      }),
    );
    await saveChatToHostStrict_ACU();
  } catch (error: any) {
    if (getActiveChatStorageIdentity_ACU(getChatArray_ACU()) === identity) {
      setChatScopedConfigContainer_ACU(chat, rollbackSnapshot);
    }
    return {
      ok: false,
      reason: 'commit_failed',
      chronicleRowCount: check.chronicleRowCount,
      error: `启用前归档保存失败：${describeError_ACU(error)}`,
    };
  }

  const committed: any = await applyChatTemplateSnapshotWithReconciliation_ACU(nextTemplate, {
    source: 'hybrid_algo_mode_enable',
    presetName: effectiveScopeBeforeEnable?.presetName || '',
  });
  if (!committed?.saved) {
    await clearPendingEnableBestEffort_ACU();
    return {
      ok: false,
      reason: 'commit_failed',
      chronicleRowCount: check.chronicleRowCount,
      ...(committed?.error ? { error: committed.error } : {}),
      ...(committed?.blockers?.length ? { blockers: committed.blockers } : {}),
    };
  }

  const resolved = findChronicleSheetForHybridAlgo_ACU(currentJsonTableData_ACU);
  if (!resolved) {
    return {
      ok: false,
      reason: 'chronicle_sheet_unresolved',
      chronicleRowCount: check.chronicleRowCount,
    };
  }

  try {
    await persistHybridAlgoModeState_ACU({
      enabled: true,
      enabledAt: Date.now(),
      chronicleSheetKey: resolved.key,
      recallColumnAdded,
      archive: {
        ...archive,
        enabledTemplateStr: getCurrentEffectiveTemplateText_ACU() || undefined,
      },
    }, 'hybrid_algo');
  } catch (error: any) {
    return {
      ok: false,
      reason: 'state_persist_failed',
      chronicleRowCount: check.chronicleRowCount,
      error: `「召回标签」列已写入模板，但混合算法召回模式开关状态保存失败：${describeError_ACU(error)}。下次打开对话会自动补完。`,
    };
  }

  return { ok: true, chronicleRowCount: check.chronicleRowCount };
}

/** 预判停用混合算法模式时是否需要 template_scope_changed 确认（供切换前门控避免浪费 LLM 补充调用）。 */
export function needsTemplateScopeConfirmationToDisableHybridAlgo_ACU(
  options: Pick<DisableHybridAlgoModeOptions_ACU, 'preserveReplacedTemplate'> = {},
): boolean {
  const currentState = getCurrentHybridAlgoModeState_ACU();
  if (!currentState.enabled) return false;
  const archive = currentState.archive;
  const enabledTemplateStr = String(archive?.enabledTemplateStr || '');
  const currentTemplateStr = getCurrentEffectiveTemplateText_ACU();
  const templateChanged = !!(enabledTemplateStr && currentTemplateStr && enabledTemplateStr !== currentTemplateStr);
  if (!templateChanged) return false;
  if (options.preserveReplacedTemplate) {
    const currentTemplate = parseEffectiveTemplate_ACU();
    const templateChronicle = findChronicleSheetForHybridAlgo_ACU(currentTemplate);
    const runtimeChronicle = findChronicleSheetForHybridAlgo_ACU(currentJsonTableData_ACU);
    const hasRecallInTemplate = !!(templateChronicle && sheetHasRecallTagColumn_ACU(templateChronicle.sheet));
    const hasRecallInData = !!(runtimeChronicle && sheetHasRecallTagColumn_ACU(runtimeChronicle.sheet));
    if (currentTemplate && !hasRecallInTemplate && !hasRecallInData) return false;
  }
  return true;
}

export async function disableHybridAlgoMode_ACU(
  options: DisableHybridAlgoModeOptions_ACU = {},
): Promise<HybridAlgoModeTransitionResult_ACU> {
  const currentState = getCurrentHybridAlgoModeState_ACU();
  if (!currentState.enabled) return { ok: true, reason: 'already_disabled' };

  if (isZeroLayerActiveForHybridAlgoGuard_ACU()) {
    return {
      ok: false,
      reason: 'zero_layer_active_locked',
      chronicleRowCount: countChronicleRowsForHybridAlgo_ACU(currentJsonTableData_ACU) ?? 0,
    };
  }

  const rowCount = countChronicleRowsForHybridAlgo_ACU(currentJsonTableData_ACU);
  if (rowCount === null) {
    return { ok: false, reason: 'table_not_loaded' };
  }
  if (rowCount > 0 && !options.confirmIrreversibleChange) {
    return {
      ok: false,
      reason: 'irreversible_confirmation_required',
      chronicleRowCount: rowCount,
    };
  }

  const archive = currentState.archive;
  const enabledTemplateStr = String(archive?.enabledTemplateStr || '');
  const currentTemplateStr = getCurrentEffectiveTemplateText_ACU();
  const templateChanged = !!(enabledTemplateStr && currentTemplateStr && enabledTemplateStr !== currentTemplateStr);

  // 外部（如角色卡）已用不含「召回标签」的新模板替换当前会话模板时，仅关闭状态并写入目标模式，不回滚覆盖新模板。
  if (options.preserveReplacedTemplate && templateChanged) {
    const currentTemplate = parseEffectiveTemplate_ACU();
    const templateChronicle = findChronicleSheetForHybridAlgo_ACU(currentTemplate);
    const runtimeChronicle = findChronicleSheetForHybridAlgo_ACU(currentJsonTableData_ACU);
    const hasRecallInTemplate = !!(templateChronicle && sheetHasRecallTagColumn_ACU(templateChronicle.sheet));
    const hasRecallInData = !!(runtimeChronicle && sheetHasRecallTagColumn_ACU(runtimeChronicle.sheet));
    if (currentTemplate && !hasRecallInTemplate && !hasRecallInData) {
      try {
        await persistHybridAlgoModeState_ACU({
          enabled: false,
          enabledAt: 0,
          chronicleSheetKey: currentState.chronicleSheetKey,
          recallColumnAdded: false,
        }, options.fillMode || 'llm');
      } catch (error: any) {
        return {
          ok: false,
          reason: 'state_persist_failed',
          chronicleRowCount: rowCount,
          error: `混合算法召回模式开关状态保存失败：${describeError_ACU(error)}`,
        };
      }
      return { ok: true, chronicleRowCount: rowCount };
    }
  }

  const archivedScope = archive?.templateScope as { templateStr?: string; presetName?: string } | undefined;
  let restoreTemplate = parseTemplateScope_ACU(archivedScope);
  let restorePresetName = String(archivedScope?.presetName || '');
  if (!restoreTemplate) {
    const recovered = recoverRestoreTemplateFromEnabledScope_ACU(currentState);
    restoreTemplate = recovered?.template || null;
    restorePresetName = recovered?.presetName || '';
  }
  if (!restoreTemplate) {
    return {
      ok: false,
      reason: 'restore_archive_missing',
      chronicleRowCount: rowCount,
      error: '混合算法召回模式缺少可验证的启用前模板归档，无法安全恢复纪要表模板。',
    };
  }

  if (templateChanged && !options.confirmTemplateScopeChange) {
    return { ok: false, reason: 'template_scope_changed', chronicleRowCount: rowCount };
  }

  // 通过标准协调链路恢复启用前模板：
  // - 0 行时：模板与可见投影彻底移除「召回标签」列；
  // - 有数据时：协调器自动将「召回标签」/「recall_tags」收进 sourceData.hiddenPhysicalColumns，
  //   保留全部历史行数据与 SQL 回放日志，同时恢复原 sourceData 与 exportConfig。
  const committed: any = await applyChatTemplateSnapshotWithReconciliation_ACU(restoreTemplate, {
    source: 'hybrid_algo_mode_disable',
    presetName: restorePresetName,
  });
  if (!committed?.saved) {
    return {
      ok: false,
      reason: 'commit_failed',
      chronicleRowCount: rowCount,
      ...(committed?.error ? { error: committed.error } : {}),
      ...(committed?.blockers?.length ? { blockers: committed.blockers } : {}),
    };
  }

  try {
    await persistHybridAlgoModeState_ACU({
      enabled: false,
      enabledAt: 0,
      chronicleSheetKey: currentState.chronicleSheetKey,
      recallColumnAdded: false,
    }, options.fillMode || 'llm');
  } catch (error: any) {
    return {
      ok: false,
      reason: 'state_persist_failed',
      chronicleRowCount: rowCount,
      error: `模板已恢复，但混合算法召回模式开关状态保存失败：${describeError_ACU(error)}`,
    };
  }

  return { ok: true, chronicleRowCount: rowCount };
}
