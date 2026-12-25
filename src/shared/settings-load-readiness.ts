/**
 * 全局设置延迟加载与首写服务器核对状态。
 *
 * - IndexedDB 缓存 / 酒馆设置桥接尚未落定，或首次写入前向服务器核对进行中时，
 *   `isSettingsDeferredLoadPending_ACU()` 为 true，防止填表模式对账等流程在真实配置
 *   落定前把默认偏好误固化进对话。
 * - 当加载期因配置缺失回落到内存默认值时，记录 `loadedFromDefaults` 与 `serverCheckState`，
 *   供写入边界在首次写入前向服务器核对并暴露可读状态。
 */
export type SettingsFirstWriteServerCheckState_ACU =
  | 'not_required'
  | 'required'
  | 'checking'
  | 'verified'
  | 'conflict'
  | 'error';

export interface SettingsLoadReadinessSnapshot_ACU {
  storageReadyForSave: boolean;
  deferredLoadPending: boolean;
  loadedFromDefaults: boolean;
  serverCheckState: SettingsFirstWriteServerCheckState_ACU;
  serverCheckError: string | null;
  templateReadFailedCodes: string[];
}

export type ProfileTemplateReadFailureReason_ACU = 'corrupt' | 'read_failed';

let settingsStorageReadyForSaveState_ACU = false;
let settingsDeferredLoadPending_ACU = false;
let settingsLoadedFromDefaults_ACU = false;
let settingsServerCheckState_ACU: SettingsFirstWriteServerCheckState_ACU = 'not_required';
let settingsServerCheckError_ACU: string | null = null;
const templateReadFailedCodes_ACU = new Map<string, ProfileTemplateReadFailureReason_ACU>();

const settledSubscribers_ACU = new Set<() => void>();
const readinessSubscribers_ACU = new Set<(snapshot: SettingsLoadReadinessSnapshot_ACU) => void>();

export type GlobalMetaWriteGateHandler_ACU = () => boolean;
let globalMetaWriteGateHandler_ACU: GlobalMetaWriteGateHandler_ACU | null = null;

/** 由 service 层单向注册全局元信息写入门禁（避免 data 层反向依赖 service 层）。 */
export function setGlobalMetaWriteGateHandler_ACU(handler: GlobalMetaWriteGateHandler_ACU | null): void {
  globalMetaWriteGateHandler_ACU = handler;
}

export function getGlobalMetaWriteGateHandler_ACU(): GlobalMetaWriteGateHandler_ACU | null {
  return globalMetaWriteGateHandler_ACU;
}

function normalizeTemplateCode_ACU(code?: string): string {
  return typeof code === 'string' ? code.trim() : '';
}

function emitReadinessSnapshot_ACU(): void {
  const snapshot = getSettingsLoadReadinessSnapshot_ACU();
  for (const subscriber of [...readinessSubscribers_ACU]) {
    try { subscriber(snapshot); } catch { /* 订阅者故障彼此隔离。 */ }
  }
}

export function getSettingsLoadReadinessSnapshot_ACU(): SettingsLoadReadinessSnapshot_ACU {
  return {
    storageReadyForSave: settingsStorageReadyForSaveState_ACU,
    deferredLoadPending: settingsDeferredLoadPending_ACU,
    loadedFromDefaults: settingsLoadedFromDefaults_ACU,
    serverCheckState: settingsServerCheckState_ACU,
    serverCheckError: settingsServerCheckError_ACU,
    templateReadFailedCodes: [...templateReadFailedCodes_ACU.keys()].sort(),
  };
}

export function setSettingsStorageReadyForSave_ACU(ready: boolean): void {
  const next = !!ready;
  if (settingsStorageReadyForSaveState_ACU === next) return;
  settingsStorageReadyForSaveState_ACU = next;
  emitReadinessSnapshot_ACU();
}

export function isSettingsStorageReadyForSave_ACU(): boolean {
  return settingsStorageReadyForSaveState_ACU;
}

export function markProfileTemplateReadFailed_ACU(
  code: string = '',
  reason: ProfileTemplateReadFailureReason_ACU = 'corrupt',
): void {
  const normalized = normalizeTemplateCode_ACU(code);
  if (templateReadFailedCodes_ACU.get(normalized) === reason) return;
  templateReadFailedCodes_ACU.set(normalized, reason);
  emitReadinessSnapshot_ACU();
}

export function clearProfileTemplateReadFailed_ACU(code?: string): void {
  if (code === undefined) {
    if (templateReadFailedCodes_ACU.size === 0) return;
    templateReadFailedCodes_ACU.clear();
    emitReadinessSnapshot_ACU();
    return;
  }
  const normalized = normalizeTemplateCode_ACU(code);
  if (!templateReadFailedCodes_ACU.delete(normalized)) return;
  emitReadinessSnapshot_ACU();
}

export function isProfileTemplateReadFailed_ACU(code?: string): boolean {
  if (code === undefined) return templateReadFailedCodes_ACU.size > 0;
  return templateReadFailedCodes_ACU.has(normalizeTemplateCode_ACU(code));
}

export function getProfileTemplateReadFailureReason_ACU(
  code: string = '',
): ProfileTemplateReadFailureReason_ACU | null {
  return templateReadFailedCodes_ACU.get(normalizeTemplateCode_ACU(code)) ?? null;
}

/** 仅当配置档因存储读取失败（无法证明模板不存在）被隔离时返回 true，重试成功前禁止一切写入。 */
export function isProfileTemplateReadUnreadable_ACU(code: string = ''): boolean {
  return getProfileTemplateReadFailureReason_ACU(code) === 'read_failed';
}

/**
 * 旁路写入统一门禁：设置已可靠加载、无延迟加载/在飞核对、且不处于未核实默认态时才允许写宿主设置。
 */
export function canPersistSettingsNow_ACU(): boolean {
  if (!settingsStorageReadyForSaveState_ACU) return false;
  if (isSettingsDeferredLoadPending_ACU()) return false;
  if (settingsLoadedFromDefaults_ACU && settingsServerCheckState_ACU !== 'verified') return false;
  return true;
}

/**
 * 模板写回门禁：除满足设置可持久化条件外，当前配置档不得处于“模板损坏读取失败”隔离态。
 */
export function canPersistProfileTemplateNow_ACU(code: string = ''): boolean {
  return canPersistSettingsNow_ACU() && !isProfileTemplateReadFailed_ACU(code);
}

export function setSettingsDeferredLoadPending_ACU(pending: boolean): void {
  const next = !!pending;
  if (settingsDeferredLoadPending_ACU === next) return;
  settingsDeferredLoadPending_ACU = next;
  emitReadinessSnapshot_ACU();
}

export function setSettingsLoadedFromDefaults_ACU(loadedFromDefaults: boolean): void {
  const next = !!loadedFromDefaults;
  if (settingsLoadedFromDefaults_ACU === next) return;
  settingsLoadedFromDefaults_ACU = next;
  emitReadinessSnapshot_ACU();
}

export function isSettingsLoadedFromDefaults_ACU(): boolean {
  return settingsLoadedFromDefaults_ACU;
}

export function setSettingsServerCheckState_ACU(
  state: SettingsFirstWriteServerCheckState_ACU,
  error: string | null = null,
): void {
  const nextError = state === 'error' || state === 'conflict' ? (error ?? null) : null;
  if (settingsServerCheckState_ACU === state && settingsServerCheckError_ACU === nextError) return;
  settingsServerCheckState_ACU = state;
  settingsServerCheckError_ACU = nextError;
  emitReadinessSnapshot_ACU();
}

export function isSettingsDeferredLoadPending_ACU(): boolean {
  return settingsDeferredLoadPending_ACU || settingsServerCheckState_ACU === 'checking';
}

export function notifySettingsDeferredLoadSettled_ACU(): void {
  const changed = settingsDeferredLoadPending_ACU !== false;
  settingsDeferredLoadPending_ACU = false;
  if (changed) emitReadinessSnapshot_ACU();
  for (const subscriber of [...settledSubscribers_ACU]) {
    try { subscriber(); } catch { /* 订阅者故障彼此隔离。 */ }
  }
}

export function subscribeSettingsDeferredLoadSettled_ACU(subscriber: () => void): () => void {
  settledSubscribers_ACU.add(subscriber);
  return () => { settledSubscribers_ACU.delete(subscriber); };
}

export function subscribeSettingsLoadReadiness_ACU(
  subscriber: (snapshot: SettingsLoadReadinessSnapshot_ACU) => void,
): () => void {
  readinessSubscribers_ACU.add(subscriber);
  return () => { readinessSubscribers_ACU.delete(subscriber); };
}

/** 测试用：重置模块级就绪状态。 */
export function _resetSettingsLoadReadinessForTests_ACU(): void {
  settingsStorageReadyForSaveState_ACU = false;
  settingsDeferredLoadPending_ACU = false;
  settingsLoadedFromDefaults_ACU = false;
  settingsServerCheckState_ACU = 'not_required';
  settingsServerCheckError_ACU = null;
  templateReadFailedCodes_ACU.clear();
}
