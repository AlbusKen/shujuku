import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { peekChatScopedConfigField_ACU } from '../../data/storage/chat-history';
import {
  HYBRID_ALGO_MODE_SCOPED_FIELD_ACU,
  HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU,
  type HybridAlgoModeEnableCheck_ACU,
  type HybridAlgoModeState_ACU,
} from '../../shared/models/hybrid-algo-mode-model';
import type { Sheet_ACU } from '../../shared/models/table-data';
import { currentJsonTableData_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import { readOrdinaryZeroLayerState_ACU } from '../zero-layer/ordinary-state';
import { isChronicleSheetName_ACU } from './chronicle-extractor';

function isPlainObject_ACU(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeHybridAlgoModeState_ACU(value: unknown): HybridAlgoModeState_ACU {
  const raw = isPlainObject_ACU(value) ? value : {};
  return {
    enabled: raw.enabled === true,
    enabledAt: Number.isFinite(raw.enabledAt) ? Math.max(0, Math.trunc(raw.enabledAt as number)) : 0,
    chronicleSheetKey: String(raw.chronicleSheetKey || ''),
    recallColumnAdded: raw.recallColumnAdded === true,
    ...(isPlainObject_ACU(raw.archive)
      ? { archive: raw.archive as HybridAlgoModeState_ACU['archive'] }
      : {}),
  };
}

export function getCurrentHybridAlgoModeState_ACU(
  chatOverride?: any[],
  isolationKeyOverride?: string,
): HybridAlgoModeState_ACU {
  const chat = chatOverride ?? getChatArray_ACU();
  const isolationKey = String(isolationKeyOverride ?? getCurrentIsolationKey_ACU() ?? '');
  const states = peekChatScopedConfigField_ACU(chat, HYBRID_ALGO_MODE_SCOPED_FIELD_ACU);
  if (isPlainObject_ACU(states)) {
    return normalizeHybridAlgoModeState_ACU(states[isolationKey]);
  }
  return normalizeHybridAlgoModeState_ACU(null);
}

export function isHybridAlgoModeActive_ACU(
  chatOverride?: any[],
  isolationKeyOverride?: string,
): boolean {
  return getCurrentHybridAlgoModeState_ACU(chatOverride, isolationKeyOverride).enabled;
}

/** 当前对话是否存在「模板已提交、开关状态未落盘」的混合算法模式半完成启用。 */
export function hasPendingHybridAlgoModeEnable_ACU(
  chatOverride?: any[],
  isolationKeyOverride?: string,
): boolean {
  try {
    const chat = chatOverride ?? getChatArray_ACU();
    const isolationKey = String(isolationKeyOverride ?? getCurrentIsolationKey_ACU() ?? '');
    const slots = peekChatScopedConfigField_ACU(chat, HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU);
    if (!isPlainObject_ACU(slots)) return false;
    const raw = slots[isolationKey];
    return isPlainObject_ACU(raw) && isPlainObject_ACU(raw.archive);
  } catch (_) {
    return false;
  }
}

/**
 * 零层守卫（fail-closed）：
 * - 普通对话（无零层载体）或已显式完成退出桥接（exitManifest.phase === 'committed'）返回 false；
 * - 零层已激活、退出未完成、保存状态未知或载体损坏均返回 true，禁止切换入/出 hybrid_algo。
 */
export function isZeroLayerActiveForHybridAlgoGuard_ACU(): boolean {
  try {
    readOrdinaryZeroLayerState_ACU();
    return false;
  } catch (_) {
    return true;
  }
}

export function findChronicleSheetForHybridAlgo_ACU(
  tableData: Record<string, any> | null | undefined,
): { key: string; sheet: Sheet_ACU } | null {
  if (!tableData || typeof tableData !== 'object' || Array.isArray(tableData)) return null;
  let fallback: { key: string; sheet: Sheet_ACU } | null = null;
  for (const [key, sheet] of Object.entries(tableData)) {
    if (!key.startsWith('sheet_') || !sheet || typeof sheet !== 'object') continue;
    const name = String((sheet as any).name || '').trim();
    if (name === '纪要表') return { key, sheet: sheet as Sheet_ACU };
    if (!fallback && isChronicleSheetName_ACU(name)) {
      fallback = { key, sheet: sheet as Sheet_ACU };
    }
  }
  return fallback;
}

/** 统计纪要表有效数据行数；表格未加载或内容结构非法返回 null。 */
export function countChronicleRowsForHybridAlgo_ACU(
  tableData: any = currentJsonTableData_ACU,
): number | null {
  if (!tableData || typeof tableData !== 'object' || Array.isArray(tableData)) return null;
  const chronicle = findChronicleSheetForHybridAlgo_ACU(tableData);
  if (!chronicle) return 0;
  if (!Array.isArray(chronicle.sheet?.content)) return null;
  return chronicle.sheet.content.slice(1).filter((row: any) => Array.isArray(row)).length;
}

export interface CanEnableHybridAlgoOptions_ACU {
  /** 允许在已有纪要行时启用（由模式切换流程配合补充填表确认后开启）。默认 false 保持 fail-closed。 */
  allowNonEmptyChronicle?: boolean;
}

/** 切入混合算法召回模式前的完整 fail-closed 守卫检查。 */
export function canEnableHybridAlgoMode_ACU(
  tableData: any = currentJsonTableData_ACU,
  options: CanEnableHybridAlgoOptions_ACU = {},
): HybridAlgoModeEnableCheck_ACU {
  const rowCount = countChronicleRowsForHybridAlgo_ACU(tableData);
  if (isZeroLayerActiveForHybridAlgoGuard_ACU()) {
    return {
      canEnable: false,
      chronicleRowCount: rowCount ?? 0,
      reason: 'zero_layer_active_locked',
    };
  }
  if (!tableData || typeof tableData !== 'object' || Array.isArray(tableData)) {
    return { canEnable: false, chronicleRowCount: 0, reason: 'table_not_loaded' };
  }
  const chronicle = findChronicleSheetForHybridAlgo_ACU(tableData);
  if (!chronicle) {
    return { canEnable: false, chronicleRowCount: 0, reason: 'chronicle_not_found' };
  }
  if (!Array.isArray(chronicle.sheet?.content)) {
    return {
      canEnable: false,
      chronicleRowCount: 0,
      chronicleSheetKey: chronicle.key,
      reason: 'table_not_loaded',
    };
  }
  const chronicleRowCount = chronicle.sheet.content.slice(1).filter((row: any) => Array.isArray(row)).length;
  if (chronicleRowCount > 0 && options.allowNonEmptyChronicle !== true) {
    return {
      canEnable: false,
      chronicleRowCount,
      chronicleSheetKey: chronicle.key,
      reason: 'chronicle_not_empty',
    };
  }
  return {
    canEnable: true,
    chronicleRowCount,
    chronicleSheetKey: chronicle.key,
  };
}
