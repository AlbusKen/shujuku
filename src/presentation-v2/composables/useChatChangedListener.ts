/**
 * useChatChangedListener — 订阅酒馆 CHAT_CHANGED 事件，驱动 v2 store/composable 刷新
 *
 * 根因：settings_ACU / currentChatFileIdentifier_ACU 是普通 JS 变量，
 * 被旧 init.ts 的 CHAT_CHANGED 回调更新后，Vue 无法感知变化。
 * 本 composable 在 CHAT_CHANGED 触发后，延迟调用各 store 的 refreshFromSettings()，
 * 使已挂载的页面组件能够拿到最新数据。
 *
 * 设计：
 * - 在 App.vue setup 中调用一次 `useChatChangedListener()`
 * - 内部通过 SillyTavern_API_ACU.eventSource 订阅
 * - onBeforeUnmount 时自动取消订阅
 * - 旧 init.ts 的 CHAT_CHANGED 链路完成派生数据重建后会发出显式完成信号
 *   （shared/chat-runtime-reload-signal），收到与最近一次 CHAT_CHANGED 同名的信号才刷新；
 *   旧链路异常未发信号时由兜底计时器刷新一次
 * - 同时递增全局 chatChangedTick，供非 Pinia 的页面级 composable watch
 */
import { getActivePinia } from 'pinia';
import { onBeforeUnmount, ref, type Ref } from 'vue';
import { inspectCurrentChatAgentTakeoverMismatch_ACU } from '../../service/agent/agent-standalone-runtime';
import { currentChatFileIdentifier_ACU } from '../../service/runtime/state-manager';
import { SillyTavern_API_ACU } from '../../shared/host-api';
import {
  subscribeChatMutationReloaded_ACU,
  subscribeChatRuntimeReloaded_ACU,
} from '../../shared/chat-runtime-reload-signal';
import { notify_ACU } from '../../shared/notice-hub';
import {
  isSettingsDeferredLoadPending_ACU,
  isSettingsStorageReadyForSave_ACU,
  subscribeSettingsDeferredLoadSettled_ACU,
  subscribeSettingsLoaded_ACU,
} from '../../shared/settings-load-readiness';
import { logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { useApiPresetStore } from '../stores/api-preset-store';
import { usePlotPresetStore } from '../stores/plot-preset-store';
import { useImportFlowStore } from '../stores/import-flow-store';
import { useFormFillModeStore } from '../stores/form-fill-mode-store';
import { useIndependentModulesStore } from '../stores/independent-modules-store';

/** 模块级响应式计数器，每次 CHAT_CHANGED 延迟刷新完成后 +1。 */
const chatChangedTick = ref(0);

/**
 * 当前聊天内楼层被删除 / 重新生成（swipe）后 +1。
 * 与聊天切换分开计数：切聊天要重建整套 store，楼层变动只需要按楼层锚定的数据重读一遍。
 */
const chatMutationTick = ref(0);

/** 楼层删除会连发事件（批量删除、regenerate 先删后生成），短窗口聚合成一次刷新。 */
const CHAT_MUTATION_DEBOUNCE_MS = 300;

/** 旧链路未发出完成信号时的兜底刷新延迟。 */
const CHAT_CHANGED_FALLBACK_REFRESH_MS = 10_000;

/** 页面级 composable 可 watch 此 ref 来响应聊天切换。 */
export function useChatChangedTick(): Ref<number> {
  return chatChangedTick;
}

/** 页面级 composable 可 watch 此 ref 来响应当前聊天内的楼层删除 / swipe。 */
export function useChatMutationTick(): Ref<number> {
  return chatMutationTick;
}

export function useChatChangedListener(): void {
  const eventSource = SillyTavern_API_ACU?.eventSource;
  const eventTypes = SillyTavern_API_ACU?.eventTypes;

  if (!eventSource || !eventTypes?.CHAT_CHANGED) {
    logWarn_ACU('[ACU-V2] useChatChangedListener: eventSource 不可用，跳过订阅');
    return;
  }

  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let mutationTimer: ReturnType<typeof setTimeout> | null = null;
  /** 最近一次 CHAT_CHANGED 的聊天名；null 表示没有待完成的切换。 */
  let pendingChatFileName: string | null = null;
  let mismatchCheckToken = 0;
  let lastNotifiedMismatchKey: string | null = null;
  let disposed = false;
  let initialMismatchCheckDone = false;
  let sawChatChanged = false;
  let unsubscribeInitialSettingsLoaded: (() => void) | null = null;
  let unsubscribeInitialDeferredSettled: (() => void) | null = null;

  function readInitialChatFileName(explicitChatFileName?: string): string {
    const explicit = String(explicitChatFileName ?? '').trim();
    if (explicit && explicit !== 'unknown_chat_init') return explicit;
    const fromState = String(currentChatFileIdentifier_ACU ?? '').trim();
    if (fromState && fromState !== 'unknown_chat_init') return fromState;
    return '';
  }

  function cleanupInitialMismatchSubscriptions(): void {
    unsubscribeInitialSettingsLoaded?.();
    unsubscribeInitialSettingsLoaded = null;
    unsubscribeInitialDeferredSettled?.();
    unsubscribeInitialDeferredSettled = null;
  }

  function tryRunInitialMismatchCheck(explicitChatFileName?: string): void {
    if (disposed || initialMismatchCheckDone || sawChatChanged) return;
    const initialChatFileName = readInitialChatFileName(explicitChatFileName);
    if (!initialChatFileName) return;
    if (!isSettingsStorageReadyForSave_ACU() || isSettingsDeferredLoadPending_ACU()) return;
    initialMismatchCheckDone = true;
    cleanupInitialMismatchSubscriptions();
    void checkAgentTakeoverMismatch(initialChatFileName);
  }

  async function checkAgentTakeoverMismatch(chatFileName: string): Promise<void> {
    if (!getActivePinia()) return;
    const token = ++mismatchCheckToken;
    try {
      const result = await inspectCurrentChatAgentTakeoverMismatch_ACU();
      if (disposed || token !== mismatchCheckToken || !getActivePinia()) return;
      if (result?.checkFailed) {
        logWarn_ACU('[ACU-V2] Agent 接管失配检测读取失败，保留已有告警状态:', result.error);
        return;
      }
      const modulesStore = useIndependentModulesStore();
      if (!result?.mismatch) {
        modulesStore.setAgentMismatch(null);
        lastNotifiedMismatchKey = null;
        return;
      }
      modulesStore.setAgentMismatch(result);
      const bookNames = Array.isArray(result.bookNames) ? [...result.bookNames] : [];
      const mismatchKey = `${chatFileName}::${result.reason || 'unknown'}::${[...bookNames].sort().join('|')}`;
      if (mismatchKey !== lastNotifiedMismatchKey) {
        lastNotifiedMismatchKey = mismatchKey;
        const booksText = bookNames.length > 0 ? `（涉及世界书：${bookNames.join('、')}）` : '';
        const reasonText = result.reason === 'active_snapshot'
          ? '仍存在未恢复的 Agent 接管快照'
          : '仍处于 Agent 接管模式（mode=agent）';
        notify_ACU(
          'warning',
          `当前 Agent 世界书模块已关闭，但当前角色卡世界书${reasonText}${booksText}。请前往「模块管理」启用模块或一键恢复原生状态。`,
          { title: 'Agent 世界书' },
        );
      }
    } catch (e) {
      logWarn_ACU('[ACU-V2] CHAT_CHANGED Agent 接管失配检测异常', e);
    }
  }

  function onChatMutated(): void {
    if (mutationTimer) clearTimeout(mutationTimer);
    mutationTimer = setTimeout(() => {
      mutationTimer = null;
      chatMutationTick.value++;
    }, CHAT_MUTATION_DEBOUNCE_MS);
  }

  const mutationEventNames = (['MESSAGE_DELETED', 'MESSAGE_SWIPED'] as const)
    .map(name => (eventTypes as Record<string, string | undefined>)[name])
    .filter((name): name is string => typeof name === 'string' && name.length > 0);

  function runChatChangedRefresh(): void {
    if (pendingTimer) clearTimeout(pendingTimer);
    pendingTimer = null;
    const targetChatFileName = pendingChatFileName ?? '';
    pendingChatFileName = null;
    logDebug_ACU('[ACU-V2] CHAT_CHANGED 刷新开始');
    try {
      usePlotPresetStore().refreshFromSettings();
      useApiPresetStore().refreshFromSettings();
      useImportFlowStore().refreshFromSettings();
      useFormFillModeStore().refresh();
      if (getActivePinia()) {
        useIndependentModulesStore().refresh();
      }
    } catch (e) {
      logWarn_ACU('[ACU-V2] CHAT_CHANGED 刷新 store 异常', e);
    }
    chatChangedTick.value++;
    void checkAgentTakeoverMismatch(targetChatFileName);
  }

  function onChatChanged(chatFileName: string): void {
    sawChatChanged = true;
    cleanupInitialMismatchSubscriptions();
    logDebug_ACU(`[ACU-V2] CHAT_CHANGED 收到: "${chatFileName}"，等待旧链路完成信号后刷新 v2 store`);
    pendingChatFileName = String(chatFileName ?? '');
    mismatchCheckToken++;
    if (getActivePinia()) {
      try {
        useIndependentModulesStore().setAgentMismatch(null);
      } catch (e) {
        logWarn_ACU('[ACU-V2] CHAT_CHANGED 清理 Agent 失配状态异常', e);
      }
    }
    if (pendingTimer) clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      logWarn_ACU('[ACU-V2] 未收到 CHAT_CHANGED 完成信号，按兜底超时刷新 v2 store');
      runChatChangedRefresh();
    }, CHAT_CHANGED_FALLBACK_REFRESH_MS);
  }

  function onChatRuntimeReloaded(chatFileName: string): void {
    // 初始加载完成但未收到 CHAT_CHANGED 时，也借此信号尝试首屏失配检测
    if (pendingChatFileName === null) {
      tryRunInitialMismatchCheck(chatFileName);
      return;
    }
    // 被后续切换取代的旧链路信号不触发刷新：只认最近一次 CHAT_CHANGED。
    if (chatFileName !== pendingChatFileName) return;
    runChatChangedRefresh();
  }

  function onChatMutationReloaded(): void {
    if (mutationTimer) {
      clearTimeout(mutationTimer);
      mutationTimer = null;
    }
    chatMutationTick.value++;
  }

  const unsubscribeReloaded = subscribeChatRuntimeReloaded_ACU(onChatRuntimeReloaded);
  const unsubscribeMutationReloaded = subscribeChatMutationReloaded_ACU(onChatMutationReloaded);
  unsubscribeInitialSettingsLoaded = subscribeSettingsLoaded_ACU(tryRunInitialMismatchCheck);
  unsubscribeInitialDeferredSettled = subscribeSettingsDeferredLoadSettled_ACU(tryRunInitialMismatchCheck);
  eventSource.on(eventTypes.CHAT_CHANGED, onChatChanged);
  for (const eventName of mutationEventNames) eventSource.on(eventName, onChatMutated);
  tryRunInitialMismatchCheck();

  onBeforeUnmount(() => {
    disposed = true;
    mismatchCheckToken++;
    cleanupInitialMismatchSubscriptions();
    if (pendingTimer) clearTimeout(pendingTimer);
    if (mutationTimer) clearTimeout(mutationTimer);
    unsubscribeReloaded();
    unsubscribeMutationReloaded();
    try {
      eventSource.removeListener(eventTypes.CHAT_CHANGED, onChatChanged);
      for (const eventName of mutationEventNames) eventSource.removeListener(eventName, onChatMutated);
    } catch { /* ignore */ }
  });
}
