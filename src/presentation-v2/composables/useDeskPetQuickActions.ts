import { isIndependentModuleEnabled_ACU } from '../../service/settings/independent-modules-service';
/**
 * useDeskPetQuickActions — 桌宠动作菜单的快捷动作实现。
 *
 * 只做编排，不改既有 service：
 * - 跳转日志 / 打开表格编辑器复用现成入口；
 * - 一键追平复用 prepareManualCatchUpPlan_ACU + orchestrateManualCatchUp_ACU；
 * - 结果与进度全部走 notice-hub 气泡（app shell 关闭时 toast / dialog 不可见，
 *   因此确认放在菜单里的内联卡片，不依赖 dialog host）。
 */
import { computed, onScopeDispose, ref, type ComputedRef, type Ref } from 'vue';
import { topLevelWindow_ACU } from '../../shared/env';
import { beginNoticeTask_ACU, getNoticeHubSnapshot_ACU, notify_ACU, subscribeNoticeHub_ACU } from '../../shared/notice-hub';
import { notifyTableDataUpdated_ACU, subscribeTableDataUpdated_ACU } from '../../shared/table-data-update-signal';
import { subscribeChatConfigurationChanges_ACU } from '../../shared/chat-configuration-change';
import { subscribeChatRuntimeReloaded_ACU } from '../../shared/chat-runtime-reload-signal';
import { subscribeTakeoverControl_ACU } from '../../shared/takeover-control';
import { logError_ACU } from '../../shared/utils';
import { formatErrorDetail, formatManualUpdateDiagnosticMessage } from '../copy/error-enum-labels';
import {
  orchestrateManualCatchUp_ACU,
  prepareManualCatchUpPlan_ACU,
  type CardUpdateProgressEvent,
} from '../../service/table/update-orchestrator';
import type { ManualCatchUpPlan_ACU } from '../../service/table/manual-fill-planner';
import {
  getCurrentTableDisplayData_ACU,
  hasRuntimeTableData_ACU,
} from '../../service/settings/settings-readers';
import { getSortedSheetKeys_ACU } from '../../service/template/chat-scope';
import { refreshMergedDataAndNotify_ACU } from '../../service/worldbook/pipeline';
import { currentChatFileIdentifier_ACU, getCurrentIsolationKey_ACU, settings_ACU } from '../../service/runtime/state-manager';
import {
  captureChatOperationScope_ACU,
  chatOperationScopeMatches_ACU,
  type ChatOperationScopeSnapshot_ACU,
} from '../../service/runtime/chat-operation-scope';
import { resolveCurrentChatFillMode_ACU } from '../../service/fill-mode/fill-mode-chat-record';
import {
  getLastHybridAlgoRecallDiagnostic_ACU,
  subscribeHybridAlgoRecallDiagnostic_ACU,
  type HybridAlgoRecallDiagnosticSnapshot_ACU,
} from '../../service/hybrid-algo-recall/runtime';
import {
  getLastVectorTableRecallDiagnostic_ACU,
  subscribeVectorTableRecallDiagnostic_ACU,
  type VectorTableRecallDiagnosticSnapshot_ACU,
} from '../../service/vector/summary-vector-index-recall-status';
import { getAcuV2PiniaForBridge, openAcuV2App } from '../bootstrap/mount';
import { getAcuHostDocument, getAcuHostWindow } from '../bootstrap/host-document';
import { useDialogStore } from '../stores/dialog-store';
import { useRouterStore } from '../stores/router-store';
import { useToastStore } from '../stores/toast-store';
import { openVisualizerSurface_ACU } from '../surfaces/visualizer/open-visualizer-surface';
import {
  buildDeskPetConfigInspection,
  formatDeskPetConfigReport,
} from './desk-pet-config-inspector';
import { buildInPlaceV2RecoveryConfirmDialogOptions_ACU } from './useTemplateRecoveryGuard';
import { runUnreadableRecoveryChoiceFlow_ACU } from './useUnreadableRecoveryChoiceFlow';
import type { V2RecoverySummary_ACU } from '../../service/table/table-v2-recovery-service';
import type {
  DeskPetMenuConfigView,
  DeskPetMenuConfirm,
  DeskPetMenuRecallItem,
  DeskPetMenuRecallView,
} from '../components/desk-pet-action-menu';

const CATCH_UP_TITLE = '一键追平';
/** 与填表工作台一致的任务特征名，用于阻止并发追平。 */
const MANUAL_CATCH_UP_FEATURE = '手动追平';
const LOG_PAGE_ID = 'advanced-tools';

/** 执行用表键：只认 runtime 真实表，模板表绝不作为追平目标。 */
function runtimeSheetKeys(): string[] {
  try {
    if (!hasRuntimeTableData_ACU()) return [];
    return getSortedSheetKeys_ACU(getCurrentTableDisplayData_ACU() || {}) || [];
  } catch {
    return [];
  }
}

function sameKeySet(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((key) => rightSet.has(key));
}

function formatReplyRange(startAiFloor: number, endAiFloor: number): string {
  return startAiFloor === endAiFloor
    ? `第 ${startAiFloor} 条 AI 回复`
    : `第 ${startAiFloor}~${endAiFloor} 条 AI 回复`;
}

function progressLabel(event: CardUpdateProgressEvent): string {
  const prefix = event.currentBatch && event.totalBatches
    ? `第 ${event.currentBatch}/${event.totalBatches} 批 · `
    : '';
  switch (event.phase) {
    case 'preparing': return `${prefix}正在准备聊天内容`;
    case 'calling_ai': return `${prefix}正在让 AI 填写`;
    case 'parsing': return `${prefix}正在整理 AI 的回复`;
    case 'saving': return `${prefix}正在保存表格`;
    case 'chunk_done': return `${prefix}这一批完成了`;
    case 'complete': return `${prefix}完成`;
    case 'retry': return `${prefix}遇到问题，正在重试`;
    case 'error': return `${prefix}出错了`;
    default: return prefix || '处理中';
  }
}

interface PendingCatchUp {
  snapshotKeys: string[];
  scope: ChatOperationScopeSnapshot_ACU;
  plan: ManualCatchUpPlan_ACU;
}

function formatRecallTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatRecallElapsed(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return '';
  if (elapsedMs < 1) return '<1ms';
  return `${Math.round(elapsedMs)}ms`;
}

function buildRecallBadge(
  selectionReason: string,
  finalScore: number,
  belowThreshold: boolean,
): Pick<DeskPetMenuRecallItem, 'badgeLabel' | 'badgeTone'> {
  if (belowThreshold || selectionReason === 'below_threshold_all') {
    return { badgeLabel: '全量保留', badgeTone: 'all' };
  }
  if (selectionReason === 'recent_fixed') {
    return { badgeLabel: '近期保底', badgeTone: 'fixed' };
  }
  const scoreText = Number.isFinite(finalScore) && finalScore > 0 ? ` ${finalScore.toFixed(2)}` : '';
  return { badgeLabel: `算法${scoreText}`, badgeTone: 'ranked' };
}

function normalizeRecallItemRowId(rowId: string, indexCode: string, fallbackIndex: number): string {
  const trimmedRowId = String(rowId || '').trim();
  if (trimmedRowId) return trimmedRowId;
  const trimmedCode = String(indexCode || '').trim();
  if (trimmedCode) return `code-${trimmedCode}-${fallbackIndex + 1}`;
  return `row-${fallbackIndex + 1}`;
}

function formatRecallIndexCode(indexCode: string, rowId: string, fallbackIndex: number): string {
  const trimmedCode = String(indexCode || '').trim();
  if (trimmedCode) return trimmedCode;
  const trimmedRowId = String(rowId || '').trim();
  if (trimmedRowId) return `#${trimmedRowId}`;
  return `#${fallbackIndex + 1}`;
}

function matchesRecallScope(
  snapshot: { chatFileIdentifier?: string; isolationKey?: string } | null,
  activeChatId: string,
  activeIsolationKey: string,
): boolean {
  if (!snapshot) return false;
  const normalizedActiveChatId = String(activeChatId || '').trim();
  const normalizedSnapshotChatId = String(snapshot.chatFileIdentifier ?? '').trim();
  if (!normalizedActiveChatId || !normalizedSnapshotChatId) return false;
  if (normalizedSnapshotChatId !== normalizedActiveChatId) return false;
  const snapshotIsolationKey = String(snapshot.isolationKey ?? '');
  if (snapshot.isolationKey !== undefined && snapshotIsolationKey !== activeIsolationKey) return false;
  return true;
}

function buildHybridDeskPetRecallView(
  snapshot: HybridAlgoRecallDiagnosticSnapshot_ACU,
): DeskPetMenuRecallView {
  const modeLabel = snapshot.mode === 'zero-layer' ? '零层模式' : '普通模式';
  const elapsedLabel = formatRecallElapsed(snapshot.elapsedMs);
  const timeLabel = formatRecallTimestamp(snapshot.timestamp);

  if (snapshot.error) {
    const parts = ['混合算法', modeLabel, timeLabel].filter(Boolean);
    return {
      status: 'error',
      hint: '异常',
      metaLine: parts.join(' · '),
      queryText: String(snapshot.queryText || '').trim(),
      emptyMessage: '',
      errorMessage: snapshot.error,
      items: [],
    };
  }

  const rawItems: DeskPetMenuRecallItem[] = Array.isArray(snapshot.selectedItems)
    ? snapshot.selectedItems.map((item, index) => {
        const badge = buildRecallBadge(item.selectionReason, item.finalScore, snapshot.belowThreshold);
        const rowId = normalizeRecallItemRowId(item.rowId, item.indexCode, index);
        return {
          rowId,
          indexCode: formatRecallIndexCode(item.indexCode, item.rowId, index),
          timeSpan: item.timeSpan || '',
          location: item.location || '',
          summary: item.summary || '',
          chronicleText: item.chronicleText || '',
          ...badge,
        };
      })
    : snapshot.topCandidates
        .filter((candidate) => candidate.selected)
        .map((candidate, index) => {
          const badge = buildRecallBadge(candidate.selectionReason, candidate.finalScore, snapshot.belowThreshold);
          const rowId = normalizeRecallItemRowId(candidate.rowId, candidate.indexCode, index);
          return {
            rowId,
            indexCode: formatRecallIndexCode(candidate.indexCode, candidate.rowId, index),
            timeSpan: '',
            location: '',
            summary: candidate.summary || '',
            chronicleText: '',
            ...badge,
          };
        });

  const countText = snapshot.belowThreshold
    ? `全量 ${snapshot.selectedCount}/${snapshot.totalRowCount} 条`
    : `命中 ${snapshot.selectedCount}/${snapshot.totalRowCount} 条`;
  const parts = ['混合算法', countText, modeLabel, elapsedLabel, timeLabel].filter(Boolean);

  return {
    status: 'ready',
    hint: `${snapshot.selectedCount} 条`,
    metaLine: parts.join(' · '),
    queryText: String(snapshot.queryText || '').trim(),
    emptyMessage:
      snapshot.totalRowCount === 0
        ? '本次召回时纪要表为空，未注入任何纪要。'
        : '本次没有达到相关性门槛的纪要条目。',
    errorMessage: '',
    items: rawItems,
  };
}

function buildVectorRecallBadge(
  item: VectorTableRecallDiagnosticSnapshot_ACU['selectedItems'][number],
  belowThreshold: boolean,
): Pick<DeskPetMenuRecallItem, 'badgeLabel' | 'badgeTone'> {
  if (belowThreshold || item.selectionReason === 'below_threshold_all') {
    return { badgeLabel: '全量保留', badgeTone: 'all' };
  }
  if (typeof item.rerankScore === 'number' && Number.isFinite(item.rerankScore)) {
    return { badgeLabel: `重排 ${item.rerankScore.toFixed(2)}`, badgeTone: 'ranked' };
  }
  if (typeof item.score === 'number' && Number.isFinite(item.score)) {
    return { badgeLabel: `向量 ${item.score.toFixed(2)}`, badgeTone: 'ranked' };
  }
  return { badgeLabel: '向量命中', badgeTone: 'ranked' };
}

function buildVectorDeskPetRecallView(
  snapshot: VectorTableRecallDiagnosticSnapshot_ACU,
): DeskPetMenuRecallView {
  const elapsedLabel = formatRecallElapsed(snapshot.elapsedMs);
  const timeLabel = formatRecallTimestamp(snapshot.timestamp);
  const rankLabel = snapshot.rerankStatus === 'applied' ? 'Rerank' : '';

  if (snapshot.error) {
    const parts = ['向量表格', timeLabel].filter(Boolean);
    return {
      status: 'error',
      hint: '异常',
      metaLine: parts.join(' · '),
      queryText: String(snapshot.queryText || '').trim(),
      emptyMessage: '',
      errorMessage: snapshot.error,
      items: [],
    };
  }

  const rawItems: DeskPetMenuRecallItem[] = snapshot.selectedItems.map((item, index) => {
    const badge = buildVectorRecallBadge(item, snapshot.belowThreshold);
    const rowId = normalizeRecallItemRowId(item.rowId, item.indexCode, index);
    return {
      rowId,
      indexCode: formatRecallIndexCode(item.indexCode, item.rowId, index),
      timeSpan: item.timeSpan || '',
      location: item.location || '',
      summary: item.summary || '',
      chronicleText: item.chronicleText || '',
      ...badge,
    };
  });

  const countText = snapshot.belowThreshold
    ? `全量 ${snapshot.selectedCount}/${snapshot.totalRowCount} 条`
    : `命中 ${snapshot.selectedCount}/${snapshot.totalRowCount} 条`;
  const parts = ['向量表格', countText, rankLabel, elapsedLabel, timeLabel].filter(Boolean);

  return {
    status: 'ready',
    hint: `${snapshot.selectedCount} 条`,
    metaLine: parts.join(' · '),
    queryText: String(snapshot.queryText || '').trim(),
    emptyMessage:
      snapshot.totalRowCount === 0
        ? '本次召回时纪要表为空，未注入任何纪要。'
        : '本次向量检索未命中达到最低分门槛的纪要条目。',
    errorMessage: '',
    items: rawItems,
  };
}

function resolveActiveRecallMode(): 'hybrid_algo' | 'vector' | null {
  try {
    const mode = resolveCurrentChatFillMode_ACU().mode;
    return mode === 'hybrid_algo' || mode === 'vector' ? mode : null;
  } catch {
    return null;
  }
}

function buildDeskPetRecallView(
  activeMode: 'hybrid_algo' | 'vector' | null,
  hybridSnapshot: HybridAlgoRecallDiagnosticSnapshot_ACU | null,
  vectorSnapshot: VectorTableRecallDiagnosticSnapshot_ACU | null,
  activeChatId: string,
  activeIsolationKey: string,
): DeskPetMenuRecallView | null {
  if (!activeMode) return null;

  if (activeMode === 'hybrid_algo') {
    if (matchesRecallScope(hybridSnapshot, activeChatId, activeIsolationKey)) {
      return buildHybridDeskPetRecallView(hybridSnapshot!);
    }
    return {
      status: 'empty',
      hint: '暂无',
      metaLine: '',
      queryText: '',
      emptyMessage: hybridSnapshot
        ? '当前对话在「混合算法召回」模式下还没有召回记录（上一条记录来自其他对话或隔离作用域）。发送消息后会自动更新。'
        : '当前「混合算法召回」模式下还没有召回记录，发送一条消息后即可在这里查看最新一次召回的纪要内容。',
      errorMessage: '',
      items: [],
    };
  }

  if (matchesRecallScope(vectorSnapshot, activeChatId, activeIsolationKey)) {
    return buildVectorDeskPetRecallView(vectorSnapshot!);
  }
  return {
    status: 'empty',
    hint: '暂无',
    metaLine: '',
    queryText: '',
    emptyMessage: vectorSnapshot
      ? '当前对话在「向量表格模式」下还没有召回记录（上一条记录来自其他对话或隔离作用域）。发送消息后会自动更新。'
      : '当前「向量表格模式」下还没有召回记录，发送一条消息后即可在这里查看最新一次召回的纪要内容。',
    errorMessage: '',
    items: [],
  };
}

export interface DeskPetQuickActions {
  /** 「检测当前配置」的视图数据（纯同步只读、已脱敏），随设置变化实时重算。 */
  configInspection: ComputedRef<DeskPetMenuConfigView>;
  /** 「最近召回记录」的展示数据；仅在混合算法召回或向量表格模式下非空。 */
  latestRecall: ComputedRef<DeskPetMenuRecallView | null>;
  /** 追平规划或执行中：菜单按钮置灰，避免重复触发。 */
  busy: ComputedRef<boolean>;
  /** 非空时菜单切换为内联确认卡片。 */
  confirm: Ref<DeskPetMenuConfirm | null>;
  openLogs: () => void;
  openVisualizer: () => void;
  detect: () => void;
  copyConfigReport: () => Promise<boolean>;
  refreshRecall: () => void;
  requestCatchUp: () => Promise<void>;
  acceptCatchUp: () => void;
  cancelCatchUp: () => void;
}

async function writeTextToClipboard(text: string): Promise<boolean> {
  try {
    const hostWin = getAcuHostWindow();
    const clipboard = hostWin?.navigator?.clipboard ?? globalThis.navigator?.clipboard;
    if (clipboard && typeof clipboard.writeText === 'function') {
      await clipboard.writeText(text);
      return true;
    }
  } catch {
    // 移动端部分浏览器或非安全上下文下回退到 textarea + execCommand
  }

  try {
    const doc = getAcuHostDocument();
    if (!doc?.body || typeof doc.execCommand !== 'function') return false;
    const textarea = doc.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    doc.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = doc.execCommand('copy');
    textarea.remove();
    return ok === true;
  } catch {
    return false;
  }
}

export function useDeskPetQuickActions(): DeskPetQuickActions {
  const planningBusy = ref(false);
  const catchUpBusy = ref(false);
  const confirm = ref<DeskPetMenuConfirm | null>(null);
  const detectVersion = ref(0);
  const recallVersion = ref(0);
  const unsubscribeHybridRecall = subscribeHybridAlgoRecallDiagnostic_ACU(() => {
    recallVersion.value += 1;
  });
  const unsubscribeVectorRecall = subscribeVectorTableRecallDiagnostic_ACU(() => {
    recallVersion.value += 1;
  });
  const captureScope = () => captureChatOperationScope_ACU();
  let pending: PendingCatchUp | null = null;
  let pendingRecoveryConfirm: {
    resolve: (confirmed: boolean) => void;
    scope: ChatOperationScopeSnapshot_ACU;
    cleanupAbort?: () => void;
  } | null = null;
  let abortController: AbortController | null = null;
  let planningGeneration = 0;
  let disposed = false;

  function settlePendingRecoveryConfirm(confirmed: boolean): void {
    if (!pendingRecoveryConfirm) return;
    const currentRecovery = pendingRecoveryConfirm;
    pendingRecoveryConfirm = null;
    currentRecovery.cleanupAbort?.();
    confirm.value = null;
    currentRecovery.resolve(confirmed);
  }

  function cancelPendingIfScopeChanged(): void {
    if (pending && !chatOperationScopeMatches_ACU(pending.scope)) {
      pending = null;
      confirm.value = null;
    }
    if (pendingRecoveryConfirm && !chatOperationScopeMatches_ACU(pendingRecoveryConfirm.scope)) {
      settlePendingRecoveryConfirm(false);
    }
  }

  const unsubscribeChatConfig = subscribeChatConfigurationChanges_ACU(() => {
    recallVersion.value += 1;
    detectVersion.value += 1;
    cancelPendingIfScopeChanged();
  });
  const unsubscribeChatReload = subscribeChatRuntimeReloaded_ACU(() => {
    recallVersion.value += 1;
    detectVersion.value += 1;
    cancelPendingIfScopeChanged();
  });
  const unsubscribeTableDataUpdated = subscribeTableDataUpdated_ACU(() => {
    recallVersion.value += 1;
    detectVersion.value += 1;
  });
  const unsubscribeTakeover = subscribeTakeoverControl_ACU(() => {
    detectVersion.value += 1;
  });
  let lastSettingsVersion = getNoticeHubSnapshot_ACU().settingsVersion;
  const unsubscribeNoticeHub = subscribeNoticeHub_ACU(() => {
    const nextSettingsVersion = getNoticeHubSnapshot_ACU().settingsVersion;
    if (nextSettingsVersion !== lastSettingsVersion) {
      lastSettingsVersion = nextSettingsVersion;
      recallVersion.value += 1;
      detectVersion.value += 1;
      cancelPendingIfScopeChanged();
      if (!isIndependentModuleEnabled_ACU('deskPet')) {
        pending = null;
        confirm.value = null;
        settlePendingRecoveryConfirm(false);
      }
    }
  });
  const runningElsewhere = () => getNoticeHubSnapshot_ACU().tasks.some(
    task => task.busy && task.feature === MANUAL_CATCH_UP_FEATURE,
  );

  const busy = computed(() => planningBusy.value || catchUpBusy.value);

  const configInspection = computed<DeskPetMenuConfigView>(() => {
    void detectVersion.value;
    return buildDeskPetConfigInspection();
  });

  const latestRecall = computed<DeskPetMenuRecallView | null>(() => {
    void recallVersion.value;
    const activeMode = resolveActiveRecallMode();
    if (!activeMode) return null;
    let hybridSnapshot: HybridAlgoRecallDiagnosticSnapshot_ACU | null = null;
    if (activeMode === 'hybrid_algo') {
      try {
        hybridSnapshot = getLastHybridAlgoRecallDiagnostic_ACU();
      } catch {
        hybridSnapshot = null;
      }
    }
    let vectorSnapshot: VectorTableRecallDiagnosticSnapshot_ACU | null = null;
    if (activeMode === 'vector') {
      try {
        vectorSnapshot = getLastVectorTableRecallDiagnostic_ACU();
      } catch {
        vectorSnapshot = null;
      }
    }
    return buildDeskPetRecallView(
      activeMode,
      hybridSnapshot,
      vectorSnapshot,
      String(currentChatFileIdentifier_ACU || ''),
      String(getCurrentIsolationKey_ACU() || ''),
    );
  });

  function detect(): void {
    detectVersion.value += 1;
  }

  async function copyConfigReport(): Promise<boolean> {
    detectVersion.value += 1;
    const report = formatDeskPetConfigReport(configInspection.value);
    const copied = await writeTextToClipboard(report);
    if (!copied) {
      notify_ACU('warning', '复制失败，当前浏览器未允许访问剪贴板。', { title: '检测当前配置' });
    }
    return copied;
  }

  function refreshRecall(): void {
    recallVersion.value += 1;
  }

  function openLogs(): void {
    void (async () => {
      try {
        await openAcuV2App();
        const pinia = getAcuV2PiniaForBridge();
        if (!pinia) throw new Error('v2 app was not mounted.');
        useRouterStore(pinia).setActivePage(LOG_PAGE_ID);
      } catch {
        notify_ACU('warning', '运行日志打开失败，请在仪表盘里手动进入高级工具页。', { title: '打开日志' });
      }
    })();
  }

  function openVisualizer(): void {
    void (async () => {
      try {
        const opened = await openVisualizerSurface_ACU({ source: 'v2-shell' });
        if (opened) return;
      } catch { /* 与返回 false 使用同一可见失败提示。 */ }
      notify_ACU('warning', '表格编辑器打开失败，请稍后重试。', { title: '表格编辑器' });
    })();
  }

  function cancelCatchUp(): void {
    planningGeneration += 1;
    planningBusy.value = false;
    pending = null;
    confirm.value = null;
    settlePendingRecoveryConfirm(false);
  }

  async function requestCatchUp(): Promise<void> {
    if (disposed || busy.value || confirm.value) return;
    if (runningElsewhere()) {
      notify_ACU('warning', '已经有一次补填在进行中，等它结束再试。', { title: CATCH_UP_TITLE });
      return;
    }
    const targetKeys = runtimeSheetKeys();
    if (!targetKeys.length) {
      notify_ACU('warning', '表格还没加载好，暂时不能补填；等聊天里的表格出现后再试。', { title: CATCH_UP_TITLE });
      return;
    }
    planningBusy.value = true;
    const generation = ++planningGeneration;
    const planningScope = captureScope();
    try {
      const planning = await prepareManualCatchUpPlan_ACU(targetKeys);
      if (disposed || generation !== planningGeneration) return;
      if (!chatOperationScopeMatches_ACU(planningScope) || !sameKeySet(runtimeSheetKeys(), targetKeys)) {
        finishCatchUp('warning', '规划期间聊天或表格有变化，请重新发起补填。');
        return;
      }
      if (!planning.success || !planning.plan) {
        const planError = planning.error ? `没法生成补填计划：${planning.error}` : '没法生成补填计划，请稍后再试。';
        notify_ACU('error', planError, { title: CATCH_UP_TITLE });
        return;
      }
      const plan = planning.plan;
      if (!plan.waves.length) {
        notify_ACU('info', '所有表都已经是最新的，不用再补了。', { title: CATCH_UP_TITLE });
        return;
      }
      const waveSummary = plan.waves.slice(0, 3).map((wave, index) =>
        `第 ${index + 1} 批：${formatReplyRange(wave.startAiFloor, wave.endAiFloor)}`
      ).join('\n') + (plan.waves.length > 3 ? `\n…共 ${plan.waves.length} 批` : '');
      const skipFloors = Number(settings_ACU.skipUpdateFloors) || 0;
      const skipLine = skipFloors > 0 ? `· 跳过最新 ${skipFloors} 条 AI 回复（最新的先不补）\n` : '';
      pending = { snapshotKeys: targetKeys.slice(), scope: planningScope, plan };
      confirm.value = {
        title: '补齐还没填的内容',
        message: `准备补齐 ${targetKeys.length} 张表还没填的内容。\n· 范围：${formatReplyRange(plan.waves[0].startAiFloor, plan.waves[plan.waves.length - 1].endAiFloor)}，分 ${plan.waves.length} 批处理\n${skipLine}· 只补上次填完之后的新内容，已经填好的部分不会重填\n\n${waveSummary}\n\n开始前会再核对一次表格状态；如果发现表格有变化、可能影响已填内容，会在开始前停下，不会改动任何数据。`,
        confirmLabel: '开始追平',
        cancelLabel: '取消',
      };
    } catch (error) {
      if (disposed || generation !== planningGeneration) return;
      logError_ACU('[ACU-V2] deskPet requestCatchUp failed', error);
      notify_ACU('error', `补填计划生成出错了：${formatErrorDetail(error)}`, { title: CATCH_UP_TITLE });
    } finally {
      if (generation === planningGeneration) planningBusy.value = false;
    }
  }

  function finishCatchUp(kind: 'info' | 'success' | 'warning' | 'error', text: string, code?: string): void {
    notify_ACU(kind, text, code ? { title: CATCH_UP_TITLE, code } : { title: CATCH_UP_TITLE });
  }

  function requestInlineV2RecoveryConfirm(
    summary: V2RecoverySummary_ACU,
    signal?: AbortSignal,
  ): Promise<boolean> {
    // 新的确认请求到来前，先将旧的等待确认结算为 false，避免悬挂。
    settlePendingRecoveryConfirm(false);
    if (disposed || signal?.aborted || !isIndependentModuleEnabled_ACU('deskPet')) {
      return Promise.resolve(false);
    }
    const dialogOptions = buildInPlaceV2RecoveryConfirmDialogOptions_ACU(summary, 'manual-catch-up');
    const confirmScope = captureScope();
    return new Promise<boolean>((resolve) => {
      const onAbort = () => settlePendingRecoveryConfirm(false);
      let cleanupAbort: (() => void) | undefined;
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
        cleanupAbort = () => signal.removeEventListener('abort', onAbort);
      }
      pendingRecoveryConfirm = { resolve, scope: confirmScope, cleanupAbort };
      confirm.value = {
        title: dialogOptions.title,
        message: `${dialogOptions.message}\n\n${dialogOptions.dangerMessage}`,
        confirmLabel: dialogOptions.confirmLabel,
        cancelLabel: dialogOptions.cancelLabel,
      };
    });
  }

  function acceptCatchUp(): void {
    if (pendingRecoveryConfirm) {
      const canConfirm = !disposed && chatOperationScopeMatches_ACU(pendingRecoveryConfirm.scope);
      settlePendingRecoveryConfirm(canConfirm);
      return;
    }
    const current = pending;
    if (disposed || !current || catchUpBusy.value) return;
    confirm.value = null;
    pending = null;
    if (!chatOperationScopeMatches_ACU(current.scope)) {
      finishCatchUp('warning', '确认期间已切换聊天，请重新发起补填。');
      return;
    }
    if (runningElsewhere()) {
      finishCatchUp('warning', '已经有一次补填在进行中，等它结束再试。');
      return;
    }
    // TOCTOU 复检：确认期间 runtime 可能被 purge / 删表 / 新增表。
    const targetKeys = runtimeSheetKeys();
    if (!sameKeySet(targetKeys, current.snapshotKeys)) {
      finishCatchUp('warning', '确认期间表格有变化，这次补填已取消，请重新确认。');
      return;
    }
    catchUpBusy.value = true;
    abortController = new AbortController();
    const controller = abortController;
    const task = beginNoticeTask_ACU(MANUAL_CATCH_UP_FEATURE, {
      detail: '正在准备补填…',
      kind: 'info',
      busy: true,
      action: {
        label: '终止',
        variant: 'danger',
        run: () => {
          settlePendingRecoveryConfirm(false);
          if (!controller.signal.aborted) controller.abort();
        },
      },
    });
    void (async () => {
      try {
        const result = await orchestrateManualCatchUp_ACU(
          targetKeys,
          refreshMergedDataAndNotify_ACU,
          {
            abortController: controller,
            onProgress: event => task.update(progressLabel(event)),
            executionSnapshot: { sheetKeys: current.snapshotKeys },
            confirmedPlan: current.plan,
            confirmV2Recovery: summary => requestInlineV2RecoveryConfirm(summary, controller.signal),
            resolveUnreadableRecoveryChoice: async (request) => {
              if (disposed || controller.signal.aborted) {
                return {
                  status: 'stopped',
                  outcome: 'aborted',
                  committedToOriginalChat: false,
                  error: '追平已停止，未改动数据。',
                };
              }
              // 桌宠内联确认卡无法承载多选项，打开主弹窗宿主并复用统一选择流程。
              try {
                await openAcuV2App();
              } catch { /* 忽略宿主打开异常，继续尝试当前可用 pinia */ }
              if (disposed || controller.signal.aborted) {
                return {
                  status: 'stopped',
                  outcome: 'aborted',
                  committedToOriginalChat: false,
                  error: '追平已停止，未改动数据。',
                };
              }
              const pinia = getAcuV2PiniaForBridge();
              const dialogStore = pinia ? useDialogStore(pinia) : useDialogStore();
              const toastStore = pinia ? useToastStore(pinia) : useToastStore();
              return runUnreadableRecoveryChoiceFlow_ACU({
                actionText: request.actionText,
                isolationKey: request.isolationKey,
                scopeBefore: request.scopeBefore,
                rewriteState: request.rewriteState,
                runtimeTableData: request.runtimeTableData,
                abortSignal: controller.signal,
                shouldAbortBeforeCommit: () => disposed || controller.signal.aborted,
                showOutcomeFeedback: true,
                dialogStore,
                toastStore,
              });
            },
          },
        );
        if (result.dataCommitted === true) {
          try { (topLevelWindow_ACU as any).AutoCardUpdaterAPI?._notifyTableUpdate?.(); } catch { /* 忽略宿主通知失败 */ }
        }
        if (result.dataCommitted === true || (result.success && (result.committedBucketCount ?? 0) > 0)) {
          notifyTableDataUpdated_ACU({ reason: 'desk_pet_catch_up_complete', persisted: true });
        }
        const ended = result.outcome === 'complete' || result.outcome === 'no_work' || result.success;
        if (result.cancelled) {
          finishCatchUp('info', '已取消，未改动数据。');
        } else if (result.outcome === 'sync_pending') {
          finishCatchUp('warning', '内容已经写入，但世界书同步未完成；可以到「世界书」页或「填表工作台」刷新重试同步。');
        } else if (result.outcome === 'no_work') {
          finishCatchUp('info', '所有表都已经是最新的，不用再补了。');
        } else if (result.outcome === 'progress_metadata_failed') {
          finishCatchUp('warning', '内容已经写入表格，但进度记录没保存成功。这不影响已填的内容，下次补填时会先把进度补记上，不会重填这次写好的部分。');
        } else if (result.outcome === 'integrity_failed') {
          const msg = result.diagnosticCode
            ? formatManualUpdateDiagnosticMessage(result.diagnosticCode, result.error, '写入后校验未通过')
            : (result.error
                ? `写入后发现数据不一致（${result.error}），已经恢复成聊天里上次保存的内容。请先到「数据管理」页导出原始数据帧备份后再排查。`
                : '写入后发现数据不一致，已经恢复成聊天里上次保存的内容。请先到「数据管理」页导出原始数据帧备份后再排查。');
          finishCatchUp('error', msg, result.diagnosticCode);
        } else if (result.outcome === 'blocked') {
          const msg = result.diagnosticCode
            ? formatManualUpdateDiagnosticMessage(result.diagnosticCode, result.error, '这次补填在开始前停下了')
            : (result.error
                ? `为了不覆盖已有内容，这次补填在开始前停下了：${result.error}`
                : '为了不覆盖已有内容，这次补填在开始前停下了。请先到「数据管理」页导出原始数据帧备份后再排查。');
          finishCatchUp('error', msg, result.diagnosticCode);
        } else if (result.outcome === 'stopped' || controller.signal.aborted) {
          finishCatchUp('warning', `已停止；已经写好的 ${result.committedBucketCount || 0} 段保留了。`);
        } else if (ended) {
          finishCatchUp('success', `补填完成，共写入 ${result.committedBucketCount || 0} 段。`);
        } else {
          const msg = result.diagnosticCode
            ? formatManualUpdateDiagnosticMessage(result.diagnosticCode, result.error, '补填没有完成')
            : (result.error ? `补填没有完成：${result.error}` : '补填没有完成，请稍后再试。');
          finishCatchUp('error', msg, result.diagnosticCode);
        }
        if ((ended || result.outcome === 'sync_pending' || result.outcome === 'progress_metadata_failed') && result.currentTableArchiveNotice) {
          notify_ACU('info', result.currentTableArchiveNotice, { title: CATCH_UP_TITLE, alwaysShowContent: true });
        }
      } catch (error) {
        logError_ACU('[ACU-V2] deskPet acceptCatchUp failed', error);
        finishCatchUp('error', `补填过程中出错了：${formatErrorDetail(error)}`);
      } finally {
        settlePendingRecoveryConfirm(false);
        task.end();
        abortController = null;
        catchUpBusy.value = false;
      }
    })();
  }

  onScopeDispose(() => {
    disposed = true;
    unsubscribeHybridRecall();
    unsubscribeVectorRecall();
    unsubscribeChatConfig();
    unsubscribeChatReload();
    unsubscribeTableDataUpdated();
    unsubscribeTakeover();
    unsubscribeNoticeHub();
    cancelCatchUp();
    if (abortController && !abortController.signal.aborted) abortController.abort();
    abortController = null;
  });

  return {
    configInspection,
    latestRecall,
    busy,
    confirm,
    openLogs,
    openVisualizer,
    detect,
    copyConfigReport,
    refreshRecall,
    requestCatchUp,
    acceptCatchUp,
    cancelCatchUp,
  };
}
