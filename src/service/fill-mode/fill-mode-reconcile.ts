/**
 * 打开对话时的填表模式协调：补记模式 → 经典模式补完飞行开关 / 混合算法模式补完加列 → 登记就绪状态。
 * 就绪状态按 chatKey + isolationKey 存于内存，不持久化，下次打开对话重新评估。
 * 启用失败不改写模式记录：记录仍保持原模式，剧情与向量门禁照常按模式跳过。
 */
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { getActiveChatStorageIdentity_ACU } from '../../data/storage/chat-history';
import { logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { notifyChatConfigurationChanged_ACU } from '../../shared/chat-configuration-change';
import { isSettingsDeferredLoadPending_ACU } from '../../shared/settings-load-readiness';
import { currentChatFileIdentifier_ACU, currentJsonTableData_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import { runTableUpdateApplyWithScopeLock_ACU } from '../table/table-update-queue';
import {
  enableFlightMode_ACU,
  hasPendingFlightModeEnable_ACU,
  type FlightModeTransitionResult_ACU,
} from '../flight-mode/flight-mode-transition';
import {
  enableHybridAlgoMode_ACU,
  hasPendingHybridAlgoModeEnable_ACU,
  type HybridAlgoModeTransitionResult_ACU,
} from '../hybrid-algo-recall/hybrid-algo-mode-transition';
import {
  isClassicModeActiveForCurrentChat_ACU,
  isHybridAlgoModeActiveForCurrentChat_ACU,
  resolveCurrentChatFillMode_ACU,
} from './fill-mode-chat-record';
import { hasLegacyFillModeTableData_ACU } from './fill-mode-chat-evidence';
import {
  describeClassicTransitionFailure_ACU,
  describeHybridAlgoTransitionFailure_ACU,
  ensureCurrentChatFillModeRecorded_ACU,
  type EnsureChatFillModeResult_ACU,
} from './fill-mode-chat-switch';

export type ClassicReadinessFailure_ACU =
  | NonNullable<FlightModeTransitionResult_ACU['reason']>
  | 'record_invalid'
  | 'enable_exception';

export type ClassicReadiness_ACU =
  | { status: 'not_classic' }
  | { status: 'ready' }
  | { status: 'pending'; reason: 'table_not_loaded' | 'not_reconciled' | 'chat_changed' }
  | { status: 'failed'; reason: ClassicReadinessFailure_ACU; error: string };

export type HybridAlgoReadinessFailure_ACU =
  | NonNullable<HybridAlgoModeTransitionResult_ACU['reason']>
  | 'record_invalid'
  | 'enable_exception';

export type HybridAlgoReadiness_ACU =
  | { status: 'not_hybrid_algo' }
  | { status: 'ready' }
  | { status: 'pending'; reason: 'table_not_loaded' | 'not_reconciled' | 'chat_changed' }
  | { status: 'failed'; reason: HybridAlgoReadinessFailure_ACU; error: string };

export interface ReconcileFillModeOptions_ACU {
  /** 表格数据已可靠加载（刷新未降级）。未加载时不补记也不补完。 */
  tableLoaded: boolean;
}

export interface ReconcileFillModeResult_ACU {
  record: EnsureChatFillModeResult_ACU | null;
  readiness: ClassicReadiness_ACU;
  hybridAlgoReadiness?: HybridAlgoReadiness_ACU;
}

const readinessByScope_ACU = new Map<string, ClassicReadiness_ACU>();
const hybridAlgoReadinessByScope_ACU = new Map<string, HybridAlgoReadiness_ACU>();
const inFlightByScope_ACU = new Map<string, {
  chatId: string; first: unknown; task: Promise<ReconcileFillModeResult_ACU>;
}>();

function currentScopeKey_ACU(): string {
  return `${String(currentChatFileIdentifier_ACU || '')}\u0000${String(getCurrentIsolationKey_ACU() ?? '')}`;
}

function isClassicReady_ACU(): boolean {
  return isClassicModeActiveForCurrentChat_ACU() && !hasPendingFlightModeEnable_ACU();
}

function isHybridAlgoReady_ACU(): boolean {
  return isHybridAlgoModeActiveForCurrentChat_ACU() && !hasPendingHybridAlgoModeEnable_ACU();
}

function setReadiness_ACU(scopeKey: string, readiness: ClassicReadiness_ACU): void {
  const previous = readinessByScope_ACU.get(scopeKey);
  readinessByScope_ACU.set(scopeKey, readiness);
  if (JSON.stringify(previous) !== JSON.stringify(readiness)) notifyChatConfigurationChanged_ACU('fill-mode');
}

function setHybridAlgoReadiness_ACU(scopeKey: string, readiness: HybridAlgoReadiness_ACU): void {
  const previous = hybridAlgoReadinessByScope_ACU.get(scopeKey);
  hybridAlgoReadinessByScope_ACU.set(scopeKey, readiness);
  if (JSON.stringify(previous) !== JSON.stringify(readiness)) notifyChatConfigurationChanged_ACU('fill-mode');
}

/** 当前对话的经典就绪状态；非经典模式返回 not_classic。 */
export function getClassicReadinessForCurrentChat_ACU(): ClassicReadiness_ACU {
  const current = resolveCurrentChatFillMode_ACU();
  if (current.recordStatus === 'no_chat' || current.mode !== 'classic') return { status: 'not_classic' };
  if (isClassicReady_ACU()) return { status: 'ready' };
  const stored = readinessByScope_ACU.get(currentScopeKey_ACU());
  if (!stored || stored.status === 'ready' || stored.status === 'not_classic') return { status: 'pending', reason: 'not_reconciled' };
  return stored;
}

/** 当前对话的混合算法召回模式就绪状态；非混合算法模式返回 not_hybrid_algo。 */
export function getHybridAlgoReadinessForCurrentChat_ACU(): HybridAlgoReadiness_ACU {
  const current = resolveCurrentChatFillMode_ACU();
  if (current.recordStatus === 'no_chat' || current.mode !== 'hybrid_algo') return { status: 'not_hybrid_algo' };
  if (isHybridAlgoReady_ACU()) return { status: 'ready' };
  const stored = hybridAlgoReadinessByScope_ACU.get(currentScopeKey_ACU());
  if (!stored || stored.status === 'ready' || stored.status === 'not_hybrid_algo') return { status: 'pending', reason: 'not_reconciled' };
  return stored;
}

async function runReconcile_ACU(scopeKey: string, options: ReconcileFillModeOptions_ACU): Promise<ReconcileFillModeResult_ACU> {
  if (resolveCurrentChatFillMode_ACU().recordStatus === 'no_chat') {
    return { record: null, readiness: { status: 'not_classic' }, hybridAlgoReadiness: { status: 'not_hybrid_algo' } };
  }
  if (isSettingsDeferredLoadPending_ACU()) {
    return {
      record: null,
      readiness: getClassicReadinessForCurrentChat_ACU(),
      hybridAlgoReadiness: getHybridAlgoReadinessForCurrentChat_ACU(),
    };
  }
  if (!options.tableLoaded) {
    setReadiness_ACU(scopeKey, { status: 'pending', reason: 'table_not_loaded' });
    setHybridAlgoReadiness_ACU(scopeKey, { status: 'pending', reason: 'table_not_loaded' });
    return {
      record: null,
      readiness: getClassicReadinessForCurrentChat_ACU(),
      hybridAlgoReadiness: getHybridAlgoReadinessForCurrentChat_ACU(),
    };
  }

  let record: EnsureChatFillModeResult_ACU | null = null;
  try {
    record = await ensureCurrentChatFillModeRecorded_ACU();
  } catch (error) {
    logWarn_ACU('[填表模式] 对话填表模式补记异常:', error);
  }
  if (currentScopeKey_ACU() !== scopeKey) {
    return {
      record,
      readiness: { status: 'pending', reason: 'chat_changed' },
      hybridAlgoReadiness: { status: 'pending', reason: 'chat_changed' },
    };
  }

  const current = resolveCurrentChatFillMode_ACU();
  if (current.mode === 'hybrid_algo') {
    readinessByScope_ACU.delete(scopeKey);
    if (isHybridAlgoReady_ACU()) {
      setHybridAlgoReadiness_ACU(scopeKey, { status: 'ready' });
      return { record, readiness: { status: 'not_classic' }, hybridAlgoReadiness: { status: 'ready' } };
    }
    if (current.recordStatus === 'invalid') {
      const hybridAlgoReadiness: HybridAlgoReadiness_ACU = {
        status: 'failed',
        reason: 'record_invalid',
        error: '对话填表模式记录无法识别，未启用混合算法召回模式。',
      };
      setHybridAlgoReadiness_ACU(scopeKey, hybridAlgoReadiness);
      return { record, readiness: { status: 'not_classic' }, hybridAlgoReadiness };
    }

    let hybridAlgoReadiness: HybridAlgoReadiness_ACU;
    try {
      const result = await enableHybridAlgoMode_ACU();
      if (result.ok) {
        hybridAlgoReadiness = { status: 'ready' };
        logDebug_ACU(`[填表模式] 混合算法召回模式已启用：scope=${scopeKey.replace('\u0000', '/')}, reason=${result.reason || 'enabled'}`);
      } else {
        hybridAlgoReadiness = {
          status: 'failed',
          reason: result.reason || 'commit_failed',
          error: describeHybridAlgoTransitionFailure_ACU(result),
        };
        logWarn_ACU(`[填表模式] 混合算法召回模式启用失败：scope=${scopeKey.replace('\u0000', '/')}, reason=${hybridAlgoReadiness.reason}, error=${hybridAlgoReadiness.error}`);
      }
    } catch (error: any) {
      hybridAlgoReadiness = { status: 'failed', reason: 'enable_exception', error: String(error?.message || error || '未知错误') };
      logWarn_ACU('[填表模式] 混合算法召回模式启用异常:', error);
    }
    setHybridAlgoReadiness_ACU(scopeKey, hybridAlgoReadiness);
    return { record, readiness: { status: 'not_classic' }, hybridAlgoReadiness };
  }

  hybridAlgoReadinessByScope_ACU.delete(scopeKey);

  if (current.mode !== 'classic') {
    readinessByScope_ACU.delete(scopeKey);
    return { record, readiness: { status: 'not_classic' }, hybridAlgoReadiness: { status: 'not_hybrid_algo' } };
  }
  if (isClassicReady_ACU()) {
    setReadiness_ACU(scopeKey, { status: 'ready' });
    return { record, readiness: { status: 'ready' }, hybridAlgoReadiness: { status: 'not_hybrid_algo' } };
  }
  if (current.recordStatus === 'invalid') {
    const readiness: ClassicReadiness_ACU = { status: 'failed', reason: 'record_invalid', error: '对话填表模式记录无法识别，未启用经典表格。' };
    setReadiness_ACU(scopeKey, readiness);
    return { record, readiness, hybridAlgoReadiness: { status: 'not_hybrid_algo' } };
  }

  let readiness: ClassicReadiness_ACU;
  try {
    const result = await enableFlightMode_ACU();
    if (result.ok) {
      readiness = { status: 'ready' };
      logDebug_ACU(`[填表模式] 经典表格已启用：scope=${scopeKey.replace('\u0000', '/')}, reason=${result.reason || 'enabled'}`);
    } else {
      readiness = { status: 'failed', reason: result.reason || 'commit_failed', error: describeClassicTransitionFailure_ACU(result) };
      logWarn_ACU(`[填表模式] 经典表格启用失败：scope=${scopeKey.replace('\u0000', '/')}, reason=${readiness.reason}, error=${readiness.error}`);
    }
  } catch (error: any) {
    readiness = { status: 'failed', reason: 'enable_exception', error: String(error?.message || error || '未知错误') };
    logWarn_ACU('[填表模式] 经典表格启用异常:', error);
  }
  setReadiness_ACU(scopeKey, readiness);
  return { record, readiness, hybridAlgoReadiness: { status: 'not_hybrid_algo' } };
}

/** 补记会改首楼；零层从 Inventory 到 Reconcile 冻结整段聊天，不能在两次保存之间插入补记。 */
export function runExclusiveWithFillModeReconcile_ACU<T>(chatId: string, task: () => Promise<T>): Promise<T> {
  return runTableUpdateApplyWithScopeLock_ACU(`chat-open:${chatId}`, task);
}

/** 同一首楼并发调用复用同一次执行；宿主重载同名聊天时，不能复用还在排队的旧任务。 */
export function reconcileCurrentChatFillModeOnOpen_ACU(options: ReconcileFillModeOptions_ACU): Promise<ReconcileFillModeResult_ACU> {
  const scopeKey = currentScopeKey_ACU();
  const chat = getChatArray_ACU();
  const first = chat[0];
  const chatId = getActiveChatStorageIdentity_ACU(chat);
  const existing = inFlightByScope_ACU.get(scopeKey);
  if (existing && existing.first === first && existing.chatId === chatId) return existing.task;
  const task = runExclusiveWithFillModeReconcile_ACU(chatId, async (): Promise<ReconcileFillModeResult_ACU> => {
    const active = getChatArray_ACU();
    if (active[0] !== first || getActiveChatStorageIdentity_ACU(active) !== chatId || currentScopeKey_ACU() !== scopeKey) {
      return {
        record: null,
        readiness: { status: 'pending', reason: 'chat_changed' },
        hybridAlgoReadiness: { status: 'pending', reason: 'chat_changed' },
      };
    }
    return runReconcile_ACU(scopeKey, options);
  }).finally(() => {
    if (inFlightByScope_ACU.get(scopeKey)?.task === task) inFlightByScope_ACU.delete(scopeKey);
  });
  inFlightByScope_ACU.set(scopeKey, { chatId, first, task });
  return task;
}

/**
 * 手动填表 / 追平执行前的前置填表模式对账守卫：
 * 仅在表格数据已加载、全局设置已落定、当前对话尚无模式记录（absent）且不存在旧表格数据行时
 * 触发一次对账（例如为混合算法召回模式补齐「召回标签」列或为经典模式补齐大总结表），
 * 避免无列写表并在首次落盘后被误判为旧会话而静默降级。
 * 抛错只记录告警，不中断本次填表流程。
 */
export async function ensureChatFillModeReconciledBeforeFill_ACU(
  contextLabel: string,
): Promise<ReconcileFillModeResult_ACU | null> {
  if (!currentJsonTableData_ACU || typeof currentJsonTableData_ACU !== 'object' || Array.isArray(currentJsonTableData_ACU)) {
    return null;
  }
  if (isSettingsDeferredLoadPending_ACU()) return null;
  if (resolveCurrentChatFillMode_ACU().recordStatus !== 'absent') return null;
  if (hasLegacyFillModeTableData_ACU()) return null;
  try {
    return await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
  } catch (reconcileError) {
    logWarn_ACU(`[填表模式] ${contextLabel}前自动对账填表模式异常:`, reconcileError);
    return null;
  }
}

/** 手动重新启用经典表格：经同一协调入口补记与补完。 */
export async function retryClassicEnableForCurrentChat_ACU(): Promise<ClassicReadiness_ACU> {
  const tableLoaded = !!currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object';
  return (await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded })).readiness;
}

/** 手动重新启用混合算法召回模式：经同一协调入口补记与补完加列。 */
export async function retryHybridAlgoEnableForCurrentChat_ACU(): Promise<HybridAlgoReadiness_ACU> {
  const tableLoaded = !!currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object';
  const result = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded });
  return result.hybridAlgoReadiness ?? getHybridAlgoReadinessForCurrentChat_ACU();
}

/** 仅供测试：清空就绪状态与并发标记。 */
export function __resetFillModeReconcileForTests_ACU(): void {
  readinessByScope_ACU.clear();
  hybridAlgoReadinessByScope_ACU.clear();
  inFlightByScope_ACU.clear();
}
