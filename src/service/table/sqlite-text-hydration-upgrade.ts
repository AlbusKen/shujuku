/**
 * service/table/sqlite-text-hydration-upgrade.ts — 旧聊天 SQLite TEXT 原文保留规则的预检与显式升级
 *
 * 背景（Issue #95）：
 * - 旧版快照加载经 escapeValue 将纯数字形文本（如 '010' / '1.20'）输出为无引号 SQL 字面量，
 *   导致 SQLite 写入 TEXT 列时丢失前导/尾随零。
 * - 新聊天通过 mate.sqliteTextHydrationMode = 'preserve_text' 启用参数化绑定保留原文。
 * - 旧聊天若直接切换规则，可能改变旧 SQL（如 WHERE code = '10'）的回放命中行或触发 UNIQUE 冲突。
 * - 本模块提供只读副本预检（不改写原档、不自动补零）和显式 checkpoint 升级入口。
 */
import { getChatArray_ACU, getLastMessageIndex_ACU } from '../../data/gateways/chat-gateway';
import type { Mate_ACU, Sheet_ACU, SqliteTextHydrationMode_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { logWarn_ACU } from '../../shared/utils';
import { currentJsonTableData_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import { isSqliteMode } from './storage-mode';
import { loadTableStateFromFramesV2Detailed_ACU } from './storage-frame-v2-replay';
import { getLatestAiMessageIndexFromChat_ACU } from './table-history';
import { reloadStorageProvider } from './table-storage-strategy';
import { runTableUpdateCommit_ACU } from './table-update-commit';

export interface SqliteTextHydrationDiffItem_ACU {
  sheetKey: string;
  sheetName: string;
  rowId: string;
  columnName: string;
  legacyValue: string | null;
  preserveValue: string | null;
}

export interface SqliteTextHydrationUpgradePreview_ACU {
  status: 'already_upgraded' | 'no_v2_history' | 'baseline_error' | 'upgrade_error' | 'diff_detected' | 'ready';
  currentMode: SqliteTextHydrationMode_ACU;
  canSafelyUpgrade: boolean;
  diffs: SqliteTextHydrationDiffItem_ACU[];
  baselineError?: string;
  upgradeError?: string;
}

export interface SqliteTextHydrationUpgradeResult_ACU {
  ok: boolean;
  upgraded: boolean;
  preview: SqliteTextHydrationUpgradePreview_ACU;
  error?: string;
}

function cloneJson_ACU<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function resolveHydrationModeFromData_ACU(data: TableDataObject_ACU | null | undefined): SqliteTextHydrationMode_ACU {
  return data?.mate?.sqliteTextHydrationMode === 'preserve_text'
    ? 'preserve_text'
    : 'legacy_numeric_literal';
}

function collectSheetRowDiffs_ACU(
  legacyData: TableDataObject_ACU,
  preserveData: TableDataObject_ACU,
): SqliteTextHydrationDiffItem_ACU[] {
  const diffs: SqliteTextHydrationDiffItem_ACU[] = [];
  const sheetKeys = new Set<string>([
    ...Object.keys(legacyData || {}).filter((key) => key.startsWith('sheet_')),
    ...Object.keys(preserveData || {}).filter((key) => key.startsWith('sheet_')),
  ]);

  for (const sheetKey of [...sheetKeys].sort()) {
    const legacySheet = legacyData?.[sheetKey] as Sheet_ACU | undefined;
    const preserveSheet = preserveData?.[sheetKey] as Sheet_ACU | undefined;
    const sheetName = String(preserveSheet?.name || legacySheet?.name || sheetKey);
    const legacyContent = Array.isArray(legacySheet?.content) ? legacySheet.content : [];
    const preserveContent = Array.isArray(preserveSheet?.content) ? preserveSheet.content : [];
    const headers = (preserveContent[0] || legacyContent[0] || []) as (string | null)[];

    const toRowMap = (content: (string | null)[][]): Map<string, (string | null)[]> => {
      const map = new Map<string, (string | null)[]>();
      for (let i = 1; i < content.length; i += 1) {
        const row = content[i];
        if (!Array.isArray(row)) continue;
        const rowId = String(row[0] ?? i);
        map.set(rowId, row);
      }
      return map;
    };

    const legacyRows = toRowMap(legacyContent);
    const preserveRows = toRowMap(preserveContent);
    const allRowIds = new Set<string>([...legacyRows.keys(), ...preserveRows.keys()]);

    for (const rowId of allRowIds) {
      const lRow = legacyRows.get(rowId);
      const pRow = preserveRows.get(rowId);
      const maxCols = Math.max(headers.length, lRow?.length ?? 0, pRow?.length ?? 0);
      for (let col = 0; col < maxCols; col += 1) {
        const lVal = lRow && col < lRow.length ? (lRow[col] ?? null) : null;
        const pVal = pRow && col < pRow.length ? (pRow[col] ?? null) : null;
        if (lVal !== pVal) {
          diffs.push({
            sheetKey,
            sheetName,
            rowId,
            columnName: String(headers[col] || `col_${col}`),
            legacyValue: lVal,
            preserveValue: pVal,
          });
        }
      }
    }
  }

  return diffs;
}

/**
 * 在只读副本中预检当前聊天切换到 'preserve_text' 后的约束与历史 SQL 回放结果差异。
 * 绝不修改传入的 chat 或运行时状态，也不会自动补零。
 */
export async function previewSqliteTextHydrationUpgrade_ACU(
  chatArg?: any[],
  isolationKeyArg?: string,
): Promise<SqliteTextHydrationUpgradePreview_ACU> {
  const sourceChat = chatArg || getChatArray_ACU();
  const isolationKey = isolationKeyArg ?? String(getCurrentIsolationKey_ACU() ?? '');
  if (!Array.isArray(sourceChat) || sourceChat.length === 0) {
    return {
      status: 'no_v2_history',
      currentMode: resolveHydrationModeFromData_ACU(currentJsonTableData_ACU),
      canSafelyUpgrade: false,
      diffs: [],
    };
  }

  const chatCopy = cloneJson_ACU(sourceChat);
  let baselineResult;
  try {
    baselineResult = await loadTableStateFromFramesV2Detailed_ACU(chatCopy, isolationKey, {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
  } catch (error: any) {
    return {
      status: 'baseline_error',
      currentMode: 'legacy_numeric_literal',
      canSafelyUpgrade: false,
      diffs: [],
      baselineError: String(error?.message || error || '基线回放失败'),
    };
  }

  if (!baselineResult?.data) {
    return {
      status: 'no_v2_history',
      currentMode: resolveHydrationModeFromData_ACU(currentJsonTableData_ACU),
      canSafelyUpgrade: false,
      diffs: [],
    };
  }

  const currentMode = resolveHydrationModeFromData_ACU(baselineResult.data);
  if (currentMode === 'preserve_text') {
    return {
      status: 'already_upgraded',
      currentMode: 'preserve_text',
      canSafelyUpgrade: false,
      diffs: [],
    };
  }

  let preserveResult;
  try {
    preserveResult = await loadTableStateFromFramesV2Detailed_ACU(cloneJson_ACU(sourceChat), isolationKey, {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
      sqliteTextHydrationModeOverride: 'preserve_text',
    });
  } catch (error: any) {
    return {
      status: 'upgrade_error',
      currentMode: 'legacy_numeric_literal',
      canSafelyUpgrade: false,
      diffs: [],
      upgradeError: String(error?.message || error || 'preserve_text 预检回放失败'),
    };
  }

  if (!preserveResult?.data) {
    return {
      status: 'upgrade_error',
      currentMode: 'legacy_numeric_literal',
      canSafelyUpgrade: false,
      diffs: [],
      upgradeError: 'preserve_text 预检未返回有效状态',
    };
  }

  const diffs = collectSheetRowDiffs_ACU(baselineResult.data, preserveResult.data);
  if (diffs.length > 0) {
    return {
      status: 'diff_detected',
      currentMode: 'legacy_numeric_literal',
      canSafelyUpgrade: false,
      diffs,
    };
  }

  return {
    status: 'ready',
    currentMode: 'legacy_numeric_literal',
    canSafelyUpgrade: true,
    diffs: [],
  };
}

/**
 * 显式将当前聊天升级为 'preserve_text'：
 * 1. 先执行副本预检；遇到错误或未确认差异时拒绝升级，绝不静默改写原档。
 * 2. 通过新 full checkpoint 固化 mate.sqliteTextHydrationMode = 'preserve_text'，
 *    保持既有单元格原值不变（不自动补零），随后重载 SQLite 运行时。
 */
export async function upgradeSqliteTextHydrationForChat_ACU(
  options: { allowWithDiffs?: boolean } = {},
): Promise<SqliteTextHydrationUpgradeResult_ACU> {
  const isolationKey = String(getCurrentIsolationKey_ACU() ?? '');
  const preview = await previewSqliteTextHydrationUpgrade_ACU(undefined, isolationKey);
  if (preview.status === 'already_upgraded') {
    return { ok: true, upgraded: false, preview };
  }
  if (preview.status === 'no_v2_history' || preview.status === 'baseline_error' || preview.status === 'upgrade_error') {
    return {
      ok: false,
      upgraded: false,
      preview,
      error: preview.upgradeError || preview.baselineError || '当前聊天暂无可升级的 V2 表格历史。',
    };
  }
  if (preview.status === 'diff_detected' && options.allowWithDiffs !== true) {
    return {
      ok: false,
      upgraded: false,
      preview,
      error: `预检发现 ${preview.diffs.length} 处历史回放差异，未执行升级；请先核对差异并显式确认。`,
    };
  }

  const chat = getChatArray_ACU();
  const latestAi = getLatestAiMessageIndexFromChat_ACU(chat);
  const targetMessageIndex = latestAi >= 0 ? latestAi : getLastMessageIndex_ACU();
  const currentData = currentJsonTableData_ACU as TableDataObject_ACU | null;
  const sheetKeys = currentData ? Object.keys(currentData).filter((key) => key.startsWith('sheet_')) : [];
  if (!currentData || sheetKeys.length === 0) {
    return { ok: false, upgraded: false, preview, error: '当前对话表格数据未加载，无法执行升级。' };
  }

  const writeSet = sheetKeys.map((sheetKey) => ({ kind: 'sheet' as const, sheetKey }));
  const commitResult = await runTableUpdateCommit_ACU<boolean>({
    source: 'system',
    reason: 'sqlite_text_hydration_upgrade',
    isolationKey,
    writeSet,
    revisionWriteSet: writeSet,
    targetMessageIndex,
    targetSheetKeys: sheetKeys,
    updateGroupKeys: null,
    trackingSheetKeys: [],
    trackAsUpdate: false,
    strictSave: true,
  }, ({ workingData }) => {
    const data = workingData as TableDataObject_ACU | null;
    if (!data || typeof data !== 'object') {
      return { success: false, error: '升级目标表格数据无效。' };
    }
    const existingMate = (data.mate && typeof data.mate === 'object' ? data.mate : {}) as Partial<Mate_ACU>;
    data.mate = {
      type: existingMate.type || 'chatSheets',
      version: existingMate.version ?? 1,
      updateConfigUiSentinel: existingMate.updateConfigUiSentinel ?? -1,
      globalInjectionConfig: existingMate.globalInjectionConfig || {
        readableEntryPlacement: { position: '', depth: 0, order: 0 },
        wrapperPlacement: { position: '', depth: 0, order: 0 },
      },
      ...existingMate,
      sqliteTextHydrationMode: 'preserve_text',
    };
    return {
      success: true,
      value: true,
      tableData: data,
      mutationResult: { changes: 0, errors: [] },
      persist: {
        forceCheckpoint: true,
        checkpointReason: 'migration',
        operations: [{ kind: 'data_replace', data, reason: 'system' }],
      },
    };
  });

  if (!commitResult.success) {
    return { ok: false, upgraded: false, preview, error: commitResult.error || '升级检查点持久化失败。' };
  }

  if (isSqliteMode()) {
    try {
      await reloadStorageProvider();
    } catch (error) {
      logWarn_ACU('[SQLite TEXT 升级] 升级后 SQLite 运行时重载异常:', error);
    }
  }

  return {
    ok: true,
    upgraded: true,
    preview: {
      ...preview,
      status: 'already_upgraded',
      currentMode: 'preserve_text',
      canSafelyUpgrade: false,
    },
  };
}
