import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import {
  getChatScopedConfigContainer_ACU,
  getChatScopedConfigField_ACU,
  normalizeChatScopedConfigContainer_ACU,
  setChatScopedConfigContainer_ACU,
} from '../../data/storage/chat-history';
import { currentJsonTableData_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import {
  FLIGHT_MODE_BIG_SUMMARY_SHEET_KEY_ACU,
  type FlightModeEnableCheck_ACU,
  type FlightModeState_ACU,
} from '../../shared/models/flight-mode-model';
import { getClassicRecentChronicleRows_ACU } from '../fill-mode/fill-mode-preferences';

function normalizeHiddenRowIds_ACU(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  value.forEach((raw) => {
    const id = String(raw ?? '').trim();
    if (id) ids.add(id);
  });
  return [...ids];
}

export function normalizeFlightModeState_ACU(value: unknown): FlightModeState_ACU {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return {
    enabled: raw.enabled === true,
    enabledAt: Number.isFinite(raw.enabledAt) ? Math.max(0, Math.trunc(raw.enabledAt as number)) : 0,
    hiddenRowIds: normalizeHiddenRowIds_ACU(raw.hiddenRowIds),
    bigSummarySheetKey: String(raw.bigSummarySheetKey || FLIGHT_MODE_BIG_SUMMARY_SHEET_KEY_ACU),
    ...(raw.archive && typeof raw.archive === 'object' && !Array.isArray(raw.archive) ? { archive: raw.archive as FlightModeState_ACU['archive'] } : {}),
  };
}

const detachedFlightModeStates_ACU = new WeakMap<any[], Record<string, FlightModeState_ACU>>();

export function setDetachedFlightModeState_ACU(
  chat: any[],
  isolationKey: string,
  state: FlightModeState_ACU,
): void {
  const map = detachedFlightModeStates_ACU.get(chat) ?? {};
  map[String(isolationKey ?? '')] = normalizeFlightModeState_ACU(state);
  detachedFlightModeStates_ACU.set(chat, map);
}

export function getCurrentFlightModeState_ACU(
  chatOverride?: any[],
  isolationKeyOverride?: string,
): FlightModeState_ACU {
  const chat = chatOverride ?? getChatArray_ACU();
  const isolationKey = String(isolationKeyOverride ?? getCurrentIsolationKey_ACU() ?? '');
  const detached = detachedFlightModeStates_ACU.get(chat)?.[isolationKey];
  if (detached) return normalizeFlightModeState_ACU(detached);
  const states = getChatScopedConfigField_ACU(chat, 'flightModeByIsolationKey');
  if (states && typeof states === 'object' && !Array.isArray(states)) {
    return normalizeFlightModeState_ACU((states as Record<string, unknown>)[isolationKey]);
  }
  return normalizeFlightModeState_ACU(null);
}

/**
 * 将隐藏行状态暂存到当前聊天 scoped container，并返回可在同一提交失败时调用的回滚函数。
 * 调用方必须把此操作放在表格快照写入聊天前，不能在持久化成功后另起一次 saveChat。
 * 当传入 detached 聊天视图时仅更新内存态视图映射，绝不写入宿主 chatMetadata。
 */
export function stageFlightModeHiddenRowIds_ACU(
  hiddenRowIds: string[],
  chatOverride?: any[],
  isolationKeyOverride?: string,
): (() => void) | null {
  const liveChat = getChatArray_ACU();
  const chat = chatOverride ?? liveChat;
  const isolationKey = String(isolationKeyOverride ?? getCurrentIsolationKey_ACU() ?? '');
  const currentState = getCurrentFlightModeState_ACU(chat, isolationKey);
  if (!currentState.enabled) return null;

  if (chatOverride && chatOverride !== liveChat) {
    const previousDetached = detachedFlightModeStates_ACU.get(chatOverride)?.[isolationKey];
    const previousSnapshot = previousDetached ? normalizeFlightModeState_ACU(previousDetached) : null;
    setDetachedFlightModeState_ACU(chatOverride, isolationKey, { ...currentState, hiddenRowIds });
    return () => {
      const map = detachedFlightModeStates_ACU.get(chatOverride);
      if (!map) return;
      if (previousSnapshot) map[isolationKey] = previousSnapshot;
      else delete map[isolationKey];
    };
  }

  const previousContainer = getChatScopedConfigContainer_ACU(chat);
  const previousSnapshot = previousContainer ? JSON.parse(JSON.stringify(previousContainer)) : null;
  const nextContainer = normalizeChatScopedConfigContainer_ACU(previousContainer);
  const states = nextContainer.flightModeByIsolationKey;
  nextContainer.flightModeByIsolationKey = {
    ...(states && typeof states === 'object' && !Array.isArray(states) ? states : {}),
    [isolationKey]: normalizeFlightModeState_ACU({ ...currentState, hiddenRowIds }),
  };
  setChatScopedConfigContainer_ACU(chat, nextContainer);

  return () => setChatScopedConfigContainer_ACU(chat, previousSnapshot);
}

export function setCurrentFlightModeState_ACU(next: FlightModeState_ACU): FlightModeState_ACU {
  const chat = getChatArray_ACU();
  const container = normalizeChatScopedConfigContainer_ACU(getChatScopedConfigContainer_ACU(chat));
  const isolationKey = String(getCurrentIsolationKey_ACU() ?? '');
  const states = container.flightModeByIsolationKey;
  container.flightModeByIsolationKey = {
    ...(states && typeof states === 'object' && !Array.isArray(states) ? states : {}),
    [isolationKey]: normalizeFlightModeState_ACU(next),
  };
  setChatScopedConfigContainer_ACU(chat, container);
  return getCurrentFlightModeState_ACU();
}

export function isFlightModeActive_ACU(): boolean {
  return getCurrentFlightModeState_ACU().enabled;
}

function getChronicleSheet_ACU(tableData: any): any | null {
  if (!tableData || typeof tableData !== 'object') return null;
  return Object.values(tableData).find((sheet: any) => sheet?.name === '纪要表') || null;
}

/** 切换模式使用全部纪要（包括已被大总结隐藏的行），而不是可见窗口。 */
export function countChronicleRows_ACU(tableData: any = currentJsonTableData_ACU): number | null {
  if (!tableData || typeof tableData !== 'object') return null;
  const chronicle = getChronicleSheet_ACU(tableData);
  if (!chronicle) return 0;
  if (!Array.isArray(chronicle.content)) return null;
  return chronicle.content.slice(1).filter((row: any) => Array.isArray(row)).length;
}

export function isChronicleBelowClassicThreshold_ACU(): boolean {
  const count = countChronicleRows_ACU();
  return count !== null && count < getClassicRecentChronicleRows_ACU();
}

export function countVisibleChronicleRows_ACU(tableData: any = currentJsonTableData_ACU): number {
  const chronicle = getChronicleSheet_ACU(tableData);
  if (!Array.isArray(chronicle?.content)) return 0;
  const hidden = new Set(getCurrentFlightModeState_ACU().hiddenRowIds);
  return chronicle.content.slice(1).filter((row: any) => Array.isArray(row) && !hidden.has(String(row[0] ?? '').trim())).length;
}

export interface CanEnableFlightModeOptions_ACU {
  /** 允许在可见纪要超出近期窗口时启用（由模式切换流程配合大总结补充确认后开启）。默认 false。 */
  allowOverflowChronicle?: boolean;
}

/** 启用门槛与大总结提示词中的条数共用经典模式 recentChronicleRows。 */
export function canEnableFlightMode_ACU(
  tableData: any = currentJsonTableData_ACU,
  maxVisibleRows: number = getClassicRecentChronicleRows_ACU(),
  options: CanEnableFlightModeOptions_ACU = {},
): FlightModeEnableCheck_ACU {
  if (!getChronicleSheet_ACU(tableData)) {
    return { canEnable: false, visibleChronicleRowCount: 0, reason: 'chronicle_not_found' };
  }
  const visibleChronicleRowCount = countVisibleChronicleRows_ACU(tableData);
  if (visibleChronicleRowCount > maxVisibleRows && options.allowOverflowChronicle !== true) {
    return { canEnable: false, visibleChronicleRowCount, reason: 'too_many_visible_chronicle_rows' };
  }
  return { canEnable: true, visibleChronicleRowCount };
}
