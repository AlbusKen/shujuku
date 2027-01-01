import { getHostWindow } from '../../shared/runtime-env';
import type {
  ZeroLayerRuntime_ACU,
  ZeroLayerConcurrentSubmitOptions_ACU,
} from '../../service/zero-layer/runtime';
import type { ZeroLayerBranchCommand_ACU } from '../../service/zero-layer/branch-command';
import type { ZeroLayerExitSelection_ACU } from '../../service/zero-layer/exit-model';
import { zeroLayerHistoryReader_ACU } from '../../service/zero-layer/history-read';
import { ZeroLayerStableView_ACU } from '../components/zero-layer-stable-view';
import { subscribeZeroLayerChanges_ACU } from '../../service/zero-layer/notifications';
import { showToastr_ACU } from '../theme/toast';
import { bindOrdinaryZeroLayerContext_ACU, installOrdinaryZeroLayerRequestGate_ACU,
  invalidateOrdinaryZeroLayerRequests_ACU } from '../../service/zero-layer/ordinary-context';
import {
  installZeroLayerInputGate_ACU,
  type ZeroLayerInputTransform_ACU,
  type ZeroLayerInputTransformContext_ACU,
} from './zero-layer-input';
import {
  registerZeroLayerPromptInputTransform_ACU,
  type ZeroLayerPromptInputTransform_ACU,
} from '../../service/zero-layer/prompt-input-transform';
import { captureZeroLayerCarrier_ACU, assertZeroLayerCarrier_ACU, readZeroLayerCarrier_ACU,
  hasZeroLayerCarrierField_ACU } from '../../service/zero-layer/carrier-context';
import { ZeroLayerError_ACU, type ZeroLayerEnvelope_ACU, type ZeroLayerEnableGuard_ACU } from '../../service/zero-layer/model';
import { getZeroLayerHostContext_ACU, requireZeroLayerHostGeneration_ACU } from '../../service/zero-layer/host-generation';
import { registerZeroLayerPageOperations_ACU } from '../../service/zero-layer/page-operations';
import { assertZeroLayerFeatureEnabled_ACU, isZeroLayerFeatureEnabled_ACU } from '../../service/zero-layer/feature-policy';
import { installZeroLayerRetirement_ACU } from './zero-layer-retirement';
import { subscribeChatRuntimeReloaded_ACU } from '../../shared/chat-runtime-reload-signal';
import { runExclusiveWithFillModeReconcile_ACU } from '../../service/fill-mode/fill-mode-reconcile';
import { setCurrentChatFillMode_ACU } from '../../service/fill-mode/fill-mode-chat-switch';
import { resolveCurrentChatFillMode_ACU } from '../../service/fill-mode/fill-mode-chat-record';
import { inspectHybridAlgoRecallTagHealth_ACU } from '../../service/fill-mode/recall-tag-health';
import { isHybridAlgoModeActive_ACU } from '../../service/hybrid-algo-recall/hybrid-algo-mode-state';
import { currentJsonTableData_ACU } from '../../service/runtime/state-manager';

let runtime_ACU: ZeroLayerRuntime_ACU | null = null;
let releaseOrdinaryGate_ACU: (() => void) | null = null;
let loading_ACU: Promise<ZeroLayerRuntime_ACU> | null = null;
let installedSource_ACU: object | null = null;
let lifecycleEpoch_ACU = 0;
let autoActivatingEpoch_ACU = -1;
let autoActivateRetryTimer_ACU: ReturnType<typeof setTimeout> | null = null;
let autoInitializedCarrier_ACU: object | null = null;
let rejectedFillModeCarrier_ACU: object | null = null;
let autoActivateRetryCount_ACU = 0;
let autoRecoveringEpoch_ACU = -1;
let inFlightAutoRecover_ACU: { epoch: number; promise: Promise<any> } | null = null;
let releaseBootstrap_ACU: (() => void) | null = null;
let inputGate_ACU: ReturnType<typeof installZeroLayerInputGate_ACU> | null = null;
const inputTransforms_ACU: Array<{ fn: ZeroLayerInputTransform_ACU }> = [];
const stableView_ACU = new ZeroLayerStableView_ACU();
let mountingView_ACU: Promise<void> | null = null;

function isPromiseLike_ACU<T>(value: unknown): value is PromiseLike<T> {
  return value !== null && (typeof value === 'object' || typeof value === 'function')
    && typeof (value as PromiseLike<T>).then === 'function';
}

/** 仅作用于原生 #send_textarea 输入门禁，按注册顺序串联执行；严禁在 submitZeroLayerInput 内部复用。 */
function runZeroLayerInputTransforms_ACU(
  ctx: ZeroLayerInputTransformContext_ACU,
): Promise<string | null | undefined> | string | null | undefined {
  if (inputTransforms_ACU.length === 0) return undefined;
  const snapshot = [...inputTransforms_ACU];
  let currentText = ctx.raw;
  let changed = false;

  const applyResult = (res: string | null | undefined) => {
    if (typeof res === 'string' && res.trim().length > 0) {
      currentText = res;
      changed = true;
    }
  };

  const continueAsync = async (startIndex: number, pending: PromiseLike<string | null | undefined>) => {
    applyResult(await pending);
    for (let i = startIndex; i < snapshot.length; i += 1) {
      const next = await snapshot[i].fn({ ...ctx, raw: currentText });
      applyResult(next);
    }
    return changed ? currentText : undefined;
  };

  for (let i = 0; i < snapshot.length; i += 1) {
    const result = snapshot[i].fn({ ...ctx, raw: currentText });
    if (isPromiseLike_ACU<string | null | undefined>(result)) {
      return continueAsync(i + 1, result);
    }
    applyResult(result);
  }
  return changed ? currentText : undefined;
}

/** 注册原生输入框前置变换器（如把用户输入打包为结构化回合指令）；返回幂等注销函数。 */
export function registerZeroLayerInputTransformForPage_ACU(
  fn: ZeroLayerInputTransform_ACU,
): () => void {
  if (typeof fn !== 'function') {
    throw new TypeError('registerZeroLayerInputTransform 需要传入函数。');
  }
  const entry = { fn };
  inputTransforms_ACU.push(entry);
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    const idx = inputTransforms_ACU.indexOf(entry);
    if (idx >= 0) inputTransforms_ACU.splice(idx, 1);
  };
}

/** 注册零层发模前用户输入投影器（只影响发给 LLM 的消息，不改持久化原文）；返回幂等注销函数。 */
export function registerZeroLayerPromptInputTransformForPage_ACU(
  fn: ZeroLayerPromptInputTransform_ACU,
): () => void {
  return registerZeroLayerPromptInputTransform_ACU(fn);
}

/** 展示失败保留已发布数据；重同步只回读，不重新生成或重载 shell。 */
export async function resyncZeroLayerViewForPage_ACU(): Promise<void> {
  assertZeroLayerFeatureEnabled_ACU();
  if (stableView_ACU.isMounted) return stableView_ACU.resync();
  if (mountingView_ACU) return mountingView_ACU;
  const operation = stableView_ACU.mount();
  mountingView_ACU = operation;
  try { await operation; }
  finally { if (mountingView_ACU === operation) mountingView_ACU = null; }
}

/** 宿主显式授权载体内的游戏 iframe；只读装配不创建或启用存档。 */
export async function bindZeroLayerGameFrameForPage_ACU(frame: HTMLIFrameElement, origin: string) {
  installZeroLayerBootstrap_ACU();
  if (!installedSource_ACU) throw new Error('宿主缺少零层生命周期能力。');
  const epoch = lifecycleEpoch_ACU;
  await resyncZeroLayerViewForPage_ACU();
  if (epoch !== lifecycleEpoch_ACU) throw new Error('scope-changed');
  return stableView_ACU.bindGameFrame(frame, origin);
}

function invalidateZeroLayerView_ACU(): void {
  stableView_ACU.dispose();
  mountingView_ACU = null;
}

function readActiveCharacterCard_ACU(): Record<string, any> | null {
  const st = (getHostWindow() as Record<string, any>).SillyTavern;
  const ctx = typeof st?.getContext === 'function' ? st.getContext() : null;
  if (!ctx || !Array.isArray(ctx.characters)) return null;
  const idx = ctx.characterId;
  if (idx === undefined || idx === null || idx === '') return null;
  const card = ctx.characters[Number(idx)] ?? ctx.characters[idx];
  return card && typeof card === 'object' ? card : null;
}

function isZeroLayerRequiredCard_ACU(card: Record<string, any> | null): boolean {
  if (!card || typeof card !== 'object') return false;
  const dataExt = card.data?.extensions;
  const topExt = card.extensions;
  return dataExt?.zero_layer === true
    || Boolean(dataExt?.survival_config)
    || topExt?.zero_layer === true
    || Boolean(topExt?.survival_config);
}

function readZeroLayerBootstrapPayload_ACU(card: Record<string, any> | null): {
  tableTemplate?: Record<string, any>;
  plotPreset?: Record<string, any>;
  fillMode?: 'hybrid_algo';
} | null {
  const raw = card?.data?.extensions?.acu_zero_layer_bootstrap ?? card?.extensions?.acu_zero_layer_bootstrap;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw;
}

export function isIncompleteInitialZeroLayerAutoActivation_ACU(carrier: ZeroLayerEnvelope_ACU | null | undefined): boolean {
  // revision 和桥接进度不代表关闭意图。旧版 v1 没有标记，仍只续启无回合、未退出的首楼。
  return !!carrier && !carrier.enabled && carrier.disabledByUser !== true
    && !carrier.exitManifest && carrier.turns.length === 0;
}

function clearAutoActivateRetry_ACU(): void {
  if (autoActivateRetryTimer_ACU !== null) {
    clearTimeout(autoActivateRetryTimer_ACU);
    autoActivateRetryTimer_ACU = null;
  }
}

function handleAutoActivationFailure_ACU(error: unknown): void {
  const code = error instanceof ZeroLayerError_ACU ? error.code : '';
  const transient = code === 'chat-unavailable' || code === 'carrier-unavailable'
    || code === 'scope-changed' || code === 'revision-conflict' || code === 'pending-turn';
  if (transient && autoActivateRetryCount_ACU < 3) {
    autoActivateRetryCount_ACU += 1;
    clearAutoActivateRetry_ACU();
    autoActivateRetryTimer_ACU = setTimeout(() => {
      autoActivateRetryTimer_ACU = null;
      restoreZeroLayerView_ACU();
    }, 450);
    return;
  }
  const msg = error instanceof Error ? error.message : String(error);
  showToastr_ACU('warning', `零层初始化未完成：${msg}`, '零层');
}

/** 对显式声明需要零层的角色卡（新聊天尚无载体，或首次自动启用中途被打断时）自动注入模板/预设并切换为零层模式；切到普通卡时自然回落普通模式。 */
async function autoActivateZeroLayerIfCardRequires_ACU(): Promise<void> {
  const epoch = lifecycleEpoch_ACU;
  if (autoActivatingEpoch_ACU === epoch) return;
  autoActivatingEpoch_ACU = epoch;
  clearAutoActivateRetry_ACU();
  try {
    const card = readActiveCharacterCard_ACU();
    if (!isZeroLayerRequiredCard_ACU(card)) return;
    const context = captureZeroLayerCarrier_ACU();
    const boot = readZeroLayerBootstrapPayload_ACU(card);
    if (boot?.fillMode === 'hybrid_algo' && rejectedFillModeCarrier_ACU === context.carrier) return;
    // 仅对刚建立的新聊天（1 条物理开场楼）自动启用，避免误改存量多楼普通聊天
    if (context.chat.length !== 1) return;
    if (hasZeroLayerCarrierField_ACU()) {
      if (!isIncompleteInitialZeroLayerAutoActivation_ACU(readZeroLayerCarrier_ACU(context))) return;
    } else if (autoInitializedCarrier_ACU !== context.carrier) {
      const acuApi = (getHostWindow() as Record<string, any>)?.AutoCardUpdaterAPI;
      if (boot?.fillMode === 'hybrid_algo' && boot.tableTemplate && typeof acuApi?.initGameSession !== 'function') {
        throw new ZeroLayerError_ACU('chat-unavailable', '混合模式初始化尚未就绪：缺少 initGameSession。');
      }
      if (boot && acuApi && typeof acuApi.initGameSession === 'function') {
        const initOptions: Record<string, any> = {
          injectTemplate: Boolean(boot.tableTemplate),
          loadPreset: Boolean(boot.plotPreset),
        };
        if (boot.tableTemplate) initOptions.templateData = boot.tableTemplate;
        if (boot.plotPreset) {
          const presetObj = Array.isArray(boot.plotPreset) ? boot.plotPreset[0] : boot.plotPreset;
          if (presetObj) {
            initOptions.presetData = presetObj;
            initOptions.presetName = presetObj.name || `${card?.name || '零层卡'}-剧情推进预设`;
          }
        }
        const result = await acuApi.initGameSession(card, initOptions);
        if (epoch !== lifecycleEpoch_ACU) return;
        assertZeroLayerCarrier_ACU(context);
        if (!result.success) throw new Error(result.message);
        // 注入会重置聊天表格；后续启用失败时只重试启用，不重复覆盖已提交的模板。
        autoInitializedCarrier_ACU = context.carrier;
        if (result.runtimeReady === false) {
          throw new ZeroLayerError_ACU('chat-unavailable', result.warning);
        }
      }
      if (hasZeroLayerCarrierField_ACU()) {
        const afterInit = readZeroLayerCarrier_ACU(context);
        if (!isIncompleteInitialZeroLayerAutoActivation_ACU(afterInit)) return;
      }
    }
    const activated = await runExclusiveWithFillModeReconcile_ACU(context.scope.chatId, async () => {
      if (epoch !== lifecycleEpoch_ACU) return;
      assertZeroLayerCarrier_ACU(context);
      if (boot?.fillMode === 'hybrid_algo') {
        // 开局声明不代表用户已同意付费补标签或覆盖现有模板。
        if (!currentJsonTableData_ACU) {
          throw new ZeroLayerError_ACU('chat-unavailable', '混合模式初始化等待聊天表格加载。');
        }
        const result = await setCurrentChatFillMode_ACU('hybrid_algo');
        if (epoch !== lifecycleEpoch_ACU) return;
        assertZeroLayerCarrier_ACU(context);
        if (result.ok === false) {
          if (result.reason === 'no_active_chat') {
            throw new ZeroLayerError_ACU('chat-unavailable', '混合模式初始化等待聊天就绪。');
          }
          rejectedFillModeCarrier_ACU = context.carrier;
          throw new Error(`混合模式切换失败（${result.reason}）：${result.error || '请检查填表模式与初始纪要标签。'}`);
        }
        // 模板注入前可能已启用混合模式，此时切换会短路，必须核实新的实际表底。
        const health = inspectHybridAlgoRecallTagHealth_ACU(currentJsonTableData_ACU);
        if (resolveCurrentChatFillMode_ACU().mode !== 'hybrid_algo' || !isHybridAlgoModeActive_ACU()
          || !health.available || !health.hasRecallTagColumn || health.missingCount > 0) {
          rejectedFillModeCarrier_ACU = context.carrier;
          throw new Error('混合模式复核失败：请检查聊天模式、纪要表及召回标签列和初始行标签。');
        }
      }
      const activate = () => setZeroLayerEnabledForPage_ACU(true, undefined, isIncompleteInitialZeroLayerAutoActivation_ACU);
      try {
        return await activate();
      } catch (enableErr) {
        if (epoch === lifecycleEpoch_ACU && enableErr instanceof ZeroLayerError_ACU && enableErr.code === 'persist-unknown') {
          const recovered = await recoverZeroLayerBridgeForPage_ACU();
          if (epoch !== lifecycleEpoch_ACU || !isIncompleteInitialZeroLayerAutoActivation_ACU(recovered)) return;
          return activate();
        }
        throw enableErr;
      }
    });
    if (epoch !== lifecycleEpoch_ACU || !activated?.enabled) return;
    autoActivateRetryCount_ACU = 0;
    showToastr_ACU('info', `已为「${card?.name || '当前角色卡'}」自动切换至零层单楼模式`, '零层');
  } catch (error) {
    if (epoch === lifecycleEpoch_ACU) handleAutoActivationFailure_ACU(error);
  } finally {
    // 只互斥在途操作。即使短重试耗尽，后续就绪事件仍能重新判断首楼。
    if (autoActivatingEpoch_ACU === epoch) autoActivatingEpoch_ACU = -1;
  }
}

/** 聊天导航、重载或租约撤销后只读恢复正文槽；声明需要零层的新卡自动切换，普通/未启用聊天自动回落普通模式。 */
function restoreZeroLayerView_ACU(): void {
  if (stableView_ACU.isMounted || mountingView_ACU) return;
  let hasOrphanPending = false;
  let hasPendingBackfill = false;
  try {
    if (!hasZeroLayerCarrierField_ACU()) {
      void autoActivateZeroLayerIfCardRequires_ACU();
      return;
    }
    const carrier = readZeroLayerCarrier_ACU(captureZeroLayerCarrier_ACU());
    if (!carrier?.enabled) {
      if (isIncompleteInitialZeroLayerAutoActivation_ACU(carrier)) {
        void autoActivateZeroLayerIfCardRequires_ACU();
      }
      return;
    }
    hasOrphanPending = !runtime_ACU?.session.hasActiveTurn()
      && Array.isArray(carrier.turns)
      && carrier.turns.some(item => item.branchId === carrier.activeBranchId
        && !['published', 'failed', 'cancelled'].includes(item.phase)
        && !item.continuationIdentity);
    hasPendingBackfill = Array.isArray(carrier.turns)
      && carrier.turns.some(item => item.branchId === carrier.activeBranchId
        && item.phase === 'published'
        && item.tableBackfillStatus === 'pending');
  } catch (error) {
    handleAutoActivationFailure_ACU(error);
    return;
  }
  void resyncZeroLayerView_ACU_safe();
  if (hasOrphanPending && autoRecoveringEpoch_ACU !== lifecycleEpoch_ACU) {
    autoRecoveringEpoch_ACU = lifecycleEpoch_ACU;
    void recoverZeroLayerAutoForPage_ACU({ abandonUnpublished: true, carryForwardTable: true }).catch(() => {});
  } else if (hasPendingBackfill) {
    const epoch = lifecycleEpoch_ACU;
    void loadZeroLayerRuntimeForPage_ACU()
      .then(runtime => { if (epoch === lifecycleEpoch_ACU) runtime.scheduleTableBackfill(); })
      .catch(() => {});
  }
}

function resyncZeroLayerView_ACU_safe(): void {
  void resyncZeroLayerViewForPage_ACU().catch(() => { /* 载体未渲染或存档不可读时保持未挂载，由显式重同步报告。 */ });
}

const INPUT_NOTICES_ACU: Record<string, string> = {
  'zero-layer-busy': '零层回合仍在处理中；本次输入未发送，已保留在输入框。',
  'zero-layer-entry-not-supported': '零层只接管普通发送；重新生成、继续、滑动与代拟入口不受支持，原发送未执行。',
  'zero-layer-input-required': '零层发送需要本轮输入；原发送未执行。',
  'zero-layer-recovery-required': '当前聊天保留零层存档但未启用：请在数据库面板「零层卡模式」重新启用，或确认退出到普通模式后再发送；输入已保留。',
  'pending-turn': '零层仍有未闭合的回合或操作。请在数据库面板「零层卡模式」查看：正文已保存的可回读恢复，未保存的可确认放弃；输入已保留。',
};

function reportZeroLayerInputFailure_ACU(error?: unknown): void {
  const reason = error instanceof ZeroLayerError_ACU ? error.code : error instanceof Error ? error.message : '';
  try {
    if (INPUT_NOTICES_ACU[reason]) showToastr_ACU('warning', INPUT_NOTICES_ACU[reason]);
    else showToastr_ACU('error', `零层发送未完成${error instanceof ZeroLayerError_ACU ? `：${error.message.replace(/[。.]+$/, '')}` : ''}。输入已保留，请检查状态后显式恢复；不会退回普通发送。`);
  } catch { /* 提示失败不重新发送。 */ }
}

/** 存档操作已成功；展示错误不得伪装成保存失败或触发再次提交。 */
async function syncConfirmedZeroLayerView_ACU(): Promise<void> {
  const epoch = lifecycleEpoch_ACU;
  try { await resyncZeroLayerViewForPage_ACU(); }
  catch {
    if (epoch !== lifecycleEpoch_ACU) return;
    try {
      showToastr_ACU('warning', '零层存档已确认，但正文显示未同步。请使用数据重同步，不要重新生成或重载游戏。');
    } catch { /* 通知失败不改变已确认存档。 */ }
  }
}

/** 两种入口共用；能力缺失时不改变普通发送，不创建聊天存档。 */
export function installZeroLayerBootstrap_ACU(): void {
  if (!isZeroLayerFeatureEnabled_ACU()) {
    installZeroLayerRetirement_ACU();
    return;
  }
  const api = getZeroLayerHostContext_ACU();
  const source = api?.eventSource;
  const events = api?.eventTypes;
  if (!source || typeof source.emit !== 'function' || !events?.CHAT_COMPLETION_PROMPT_READY || !events.CHAT_COMPLETION_SETTINGS_READY
    || typeof getHostWindow().fetch !== 'function' || installedSource_ACU === source) return;
  releaseBootstrap_ACU?.();
  installedSource_ACU = source;
  releaseOrdinaryGate_ACU = installOrdinaryZeroLayerRequestGate_ACU(() => runtime_ACU?.session.hasActiveTurn() === true);
  let active = true;
  const releases: Array<() => void> = [];
  let restoreTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleRestore = () => {
    if (restoreTimer !== null) clearTimeout(restoreTimer);
    // 宿主在本次事件分发之后才完成重绘与聊天切换；下一任务再读取当前载体。
    restoreTimer = setTimeout(() => { restoreTimer = null; if (active) restoreZeroLayerView_ACU(); }, 0);
  };
  releases.push(() => { if (restoreTimer !== null) clearTimeout(restoreTimer); restoreTimer = null; });
  if (events.GENERATION_AFTER_COMMANDS) {
    inputGate_ACU = installZeroLayerInputGate_ACU(source, events.GENERATION_AFTER_COMMANDS,
      submitZeroLayerInputForPage_ACU, reportZeroLayerInputFailure_ACU,
      ['CHAT_CHANGED', 'MESSAGE_DELETED', 'MESSAGE_SWIPED', 'GENERATION_STOPPED']
        .map(name => (events as unknown as Record<string, string>)[name]).filter(Boolean),
      runZeroLayerInputTransforms_ACU);
    const gate = inputGate_ACU;
    releases.push(() => { gate(); if (inputGate_ACU === gate) inputGate_ACU = null; });
  }
  const listen = (event: string, listener: (...args: any[]) => void) => {
    const guarded = (...args: any[]) => { if (active) return listener(...args); };
    source.on(event as Parameters<typeof source.on>[0], guarded);
    releases.push(() => source.removeListener?.(event as Parameters<typeof source.removeListener>[0], guarded));
  };
  listen(events.CHAT_COMPLETION_PROMPT_READY, data => runtime_ACU?.session.bindPrompt(data));
  // makeLast 的数据库模板监听随后注册；先将本请求绑定到独立逻辑快照。
  listen(events.CHAT_COMPLETION_SETTINGS_READY, data => {
    if (runtime_ACU?.session.hasActiveTurn()) runtime_ACU.session.bindSettings(data);
    else bindOrdinaryZeroLayerContext_ACU(data);
  });
  const invalidate = () => {
    lifecycleEpoch_ACU += 1;
    clearAutoActivateRetry_ACU();
    autoActivateRetryCount_ACU = 0;
    autoInitializedCarrier_ACU = null;
    rejectedFillModeCarrier_ACU = null;
    inputGate_ACU?.cancel();
    invalidateZeroLayerView_ACU();
    zeroLayerHistoryReader_ACU.invalidate();
    invalidateOrdinaryZeroLayerRequests_ACU();
    runtime_ACU?.invalidate();
    scheduleRestore();
  };
  listen(events.MESSAGE_DELETED, invalidate);
  listen(events.MESSAGE_SWIPED, invalidate);
  // 同聊天重绘也会触发 CHAT_CHANGED；与编辑/更新事件一样，正文槽或在途租约确认物理源未变且均未失配时保留。
  const revalidate = () => {
    const viewCurrent = stableView_ACU.isSourceCurrent();
    const sessionCurrent = runtime_ACU?.session.isSourceCurrent() ?? null;
    if ((viewCurrent === true || sessionCurrent === true) && viewCurrent !== false && sessionCurrent !== false) return;
    invalidate();
  };
  listen(events.CHAT_CHANGED, revalidate);
  const editEvents = events as unknown as Record<string, string>;
  if (editEvents.MESSAGE_EDITED) listen(editEvents.MESSAGE_EDITED, revalidate);
  if (editEvents.MESSAGE_UPDATED) listen(editEvents.MESSAGE_UPDATED, revalidate);
  listen(events.GENERATION_STOPPED, () => {
    inputGate_ACU?.cancel();
    invalidateOrdinaryZeroLayerRequests_ACU();
    runtime_ACU?.cancel();
  });
  const onChatReady = () => {
    if (!active || stableView_ACU.isMounted) return;
    autoActivateRetryCount_ACU = 0;
    scheduleRestore();
  };
  if (events.APP_READY) listen(events.APP_READY, onChatReady);
  if (events.CHAT_CREATED) listen(events.CHAT_CREATED, onChatReady);
  if (events.CHARACTER_MESSAGE_RENDERED) listen(events.CHARACTER_MESSAGE_RENDERED, index => {
    if (index === 0) onChatReady();
  });
  releases.push(subscribeChatRuntimeReloaded_ACU(onChatReady));
  releases.push(subscribeZeroLayerChanges_ACU(change => {
    if (!active || change.kind !== 'stored' && change.kind !== 'snapshot') return;
    // 启用自身的桥接/回读也会发通知，不能让这些通知触发下一轮启用。
    if (!stableView_ACU.isMounted && autoActivatingEpoch_ACU !== lifecycleEpoch_ACU) scheduleRestore();
  }));
  const release = () => {
    if (!active) return;
    active = false;
    clearAutoActivateRetry_ACU();
    invalidate();
    runtime_ACU?.dispose();
    releaseOrdinaryGate_ACU?.();
    releaseOrdinaryGate_ACU = null;
    for (const remove of releases) {
      try { remove(); } catch { /* 已失效回调不会继续执行；仍清理其他监听。 */ }
    }
    window.removeEventListener('pagehide', release);
    if (installedSource_ACU === source) installedSource_ACU = null;
    if (releaseBootstrap_ACU === release) releaseBootstrap_ACU = null;
  };
  releaseBootstrap_ACU = release;
  window.addEventListener('pagehide', release, { once: true });
  // 插件晚于聊天加载时不会再收到 CHAT_CHANGED；安装后也从权威快照初始化一次。
  scheduleRestore();
}

/** 延迟装配避免启动时的 IO/默认值写回；未加载完成不能启动生成。 */
export async function loadZeroLayerRuntimeForPage_ACU(): Promise<ZeroLayerRuntime_ACU> {
  assertZeroLayerFeatureEnabled_ACU();
  installZeroLayerBootstrap_ACU();
  if (!installedSource_ACU) throw new Error('宿主缺少零层 bootstrap 所需的事件或 fetch 能力。');
  const epoch = lifecycleEpoch_ACU;
  loading_ACU ??= import('../../service/zero-layer/runtime').then(module => module.getZeroLayerRuntime_ACU());
  const runtime = await loading_ACU;
  if (epoch !== lifecycleEpoch_ACU) throw new Error('零层装配期间聊天已切换，请重新读取。');
  runtime.install();
  runtime_ACU = runtime;
  return runtime;
}

/** 两种页面入口共用显式操作；装配本身不创建或启用存档。 */
export async function setZeroLayerEnabledForPage_ACU(enabled: boolean, apiPresetName?: string,
  canEnable?: ZeroLayerEnableGuard_ACU) {
  void apiPresetName;
  if (typeof enabled !== 'boolean') throw new ZeroLayerError_ACU('invalid-transition', '开启意图必须为布尔值。');
  if (!enabled) inputGate_ACU?.cancel();
  else {
    const api = requireZeroLayerHostGeneration_ACU();
    if (!api.eventTypes.GENERATION_AFTER_COMMANDS) {
      throw new ZeroLayerError_ACU('invalid-transition', '宿主缺少入楼前输入分流事件，不能启用零层。');
    }
  }
  const context = captureZeroLayerCarrier_ACU();
  const epoch = lifecycleEpoch_ACU;
  const runtime = await loadZeroLayerRuntimeForPage_ACU();
  assertZeroLayerCarrier_ACU(context);
  if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '启停准备期间聊天已变化。');
  const envelope = await runtime.setEnabled(enabled, undefined, canEnable);
  assertZeroLayerCarrier_ACU(context);
  if (envelope.enabled) await syncConfirmedZeroLayerView_ACU();
  else invalidateZeroLayerView_ACU();
  return envelope;
}

/** 恢复完成后若当前活跃分支存在待异步回填的已发布回合，重新拉起后台回填队列。 */
function schedulePendingTableBackfillIfNeeded_ACU(
  runtime: ZeroLayerRuntime_ACU,
  envelope: ZeroLayerEnvelope_ACU | null | undefined,
  epoch: number,
): void {
  if (epoch !== lifecycleEpoch_ACU) return;
  if (!envelope?.enabled || envelope.exitManifest) return;
  const hasPendingBackfill = Array.isArray(envelope.turns)
    && envelope.turns.some(item => item.branchId === envelope.activeBranchId
      && item.phase === 'published'
      && item.tableBackfillStatus === 'pending');
  if (hasPendingBackfill) runtime.scheduleTableBackfill();
}

/** 未知保存仅由此显式回读，不在装配、聊天事件或错误处理里盲目重试。 */
export async function recoverZeroLayerBridgeForPage_ACU() {
  const context = captureZeroLayerCarrier_ACU();
  const epoch = lifecycleEpoch_ACU;
  const runtime = await loadZeroLayerRuntimeForPage_ACU();
  assertZeroLayerCarrier_ACU(context);
  if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '恢复准备期间聊天已变化。');
  const envelope = await runtime.recoverBridge();
  assertZeroLayerCarrier_ACU(context);
  if (envelope.enabled) await syncConfirmedZeroLayerView_ACU();
  schedulePendingTableBackfillIfNeeded_ACU(runtime, envelope, epoch);
  return envelope;
}

/** 页面显式选择逻辑切点；不接受物理下标换算成逻辑身份。 */
export async function changeZeroLayerBranchForPage_ACU(command: ZeroLayerBranchCommand_ACU) {
  const context = captureZeroLayerCarrier_ACU();
  const epoch = lifecycleEpoch_ACU;
  const selection = structuredClone(command);
  const runtime = await loadZeroLayerRuntimeForPage_ACU();
  assertZeroLayerCarrier_ACU(context);
  if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '分支准备期间聊天已变化。');
  const envelope = await runtime.changeBranch(selection);
  assertZeroLayerCarrier_ACU(context);
  if (envelope.enabled) await syncConfirmedZeroLayerView_ACU();
  return envelope;
}

/** 所选 head 和普通接入点必须由调用者传入原 FloorRef。 */
export async function exitZeroLayerForPage_ACU(selection: ZeroLayerExitSelection_ACU) {
  const context = captureZeroLayerCarrier_ACU();
  const epoch = lifecycleEpoch_ACU;
  const frozen = structuredClone(selection);
  const runtime = await loadZeroLayerRuntimeForPage_ACU();
  assertZeroLayerCarrier_ACU(context);
  if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '退出准备期间聊天已变化。');
  return runtime.exitToOrdinary(frozen);
}

export async function recoverZeroLayerExitForPage_ACU() {
  const context = captureZeroLayerCarrier_ACU();
  const epoch = lifecycleEpoch_ACU;
  const runtime = await loadZeroLayerRuntimeForPage_ACU();
  assertZeroLayerCarrier_ACU(context);
  if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '退出恢复准备期间聊天已变化。');
  return runtime.recoverExit();
}

/** 用户/程序正文共用此入口；支持传入 { concurrent: true, markerId } 走本地打标并发生成后原子回写，默认按 FIFO 排队不报 busy。 */
export async function submitZeroLayerInputForPage_ACU(
  input: string,
  options?: ZeroLayerConcurrentSubmitOptions_ACU & { concurrent?: boolean },
) {
  if (typeof input !== 'string' || !input.trim()) throw new ZeroLayerError_ACU('invalid-transition', '请输入本轮正文。');
  if (options?.concurrent || options?.previewOnly) {
    return submitZeroLayerConcurrentForPage_ACU(input, options);
  }
  const context = captureZeroLayerCarrier_ACU();
  const epoch = lifecycleEpoch_ACU;
  const runtime = await loadZeroLayerRuntimeForPage_ACU();
  assertZeroLayerCarrier_ACU(context);
  if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '发送准备期间聊天已变化。');
  // 若当前内存中无在途任务，但存档中残留上次刷新/中断遗留的未完成回合，先安全自动恢复（已落盘补结算、未落盘安全放弃）
  const ownsBusy = !runtime.session.hasActiveTurn();
  if (ownsBusy) {
    const snap = runtime.store?.readSnapshot?.();
    const stalePending = snap?.turns?.find(item => item.branchId === snap.activeBranchId
      && !['published', 'failed', 'cancelled'].includes(item.phase)
      && !item.continuationIdentity);
    if (stalePending) {
      await recoverZeroLayerAutoForPage_ACU({ abandonUnpublished: true });
      assertZeroLayerCarrier_ACU(context);
      if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '自动恢复期间聊天已变化。');
    }
  }
  // 剧情准备期间宿主尚未进入生成，聊天区只有自有正文槽能提示处理中；被排队等待的请求不覆写提示。
  if (ownsBusy) stableView_ACU.setBusy(context.key);
  let result: Awaited<ReturnType<typeof runtime.submit>>;
  try {
    try {
      result = options !== undefined
        ? await runtime.submitQueued(input, ['table'], options)
        : await runtime.submitQueued(input, ['table']);
    } catch (submitErr) {
      // 若正文已成功落盘（response-durable），仅因填表模型格式波动/超时导致结算失败，自动沿用上轮表底无损发布，把增量留给下轮补齐，绝不锁死会话
      if (epoch === lifecycleEpoch_ACU && !runtime.session.hasActiveTurn()) {
        const latest = runtime.store.readSnapshot();
        const durableTurn = latest?.turns?.find(item => item.branchId === latest.activeBranchId
          && item.phase === 'response-durable'
          && !item.continuationIdentity);
        if (durableTurn) {
          const recovered = await recoverZeroLayerAutoForPage_ACU({ abandonUnpublished: false, carryForwardTable: true });
          if (recovered?.ok && recovered.action === 'settled') {
            try {
              showToastr_ACU('warning', '本轮正文已发布，填表因模型格式波动已自动顺延至下轮补齐。', '零层自动恢复');
            } catch { /* ignore */ }
            const confirmed = runtime.store.readSnapshot() ?? latest;
            return {
              sessionId: confirmed.sessionId,
              branchId: confirmed.activeBranchId,
              revision: recovered.revision ?? confirmed.revision,
            };
          }
        }
      }
      throw submitErr;
    }
  } finally {
    if (ownsBusy) stableView_ACU.setBusy(null);
  }
  assertZeroLayerCarrier_ACU(context);
  if (epoch === lifecycleEpoch_ACU) await syncConfirmedZeroLayerView_ACU();
  return { sessionId: result.sessionId, branchId: result.activeBranchId, revision: result.revision };
}

/** 并发打标生成入口：多轮剧情/事件可并行生成，返回后自动按最新 headTurnId 原子落盘并同步视图。 */
export async function submitZeroLayerConcurrentForPage_ACU(
  input: string,
  options: ZeroLayerConcurrentSubmitOptions_ACU = {},
) {
  if (typeof input !== 'string' || !input.trim()) throw new ZeroLayerError_ACU('invalid-transition', '请输入本轮正文。');
  const context = captureZeroLayerCarrier_ACU();
  const epoch = lifecycleEpoch_ACU;
  const runtime = await loadZeroLayerRuntimeForPage_ACU();
  assertZeroLayerCarrier_ACU(context);
  if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '并发发送准备期间聊天已变化。');
  if (!runtime.session.hasActiveTurn()) {
    const snap = runtime.store?.readSnapshot?.();
    const stalePending = snap?.turns?.find(item => item.branchId === snap.activeBranchId
      && !['published', 'failed', 'cancelled'].includes(item.phase)
      && !item.continuationIdentity);
    if (stalePending) {
      await recoverZeroLayerAutoForPage_ACU({ abandonUnpublished: true });
      assertZeroLayerCarrier_ACU(context);
      if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '自动恢复期间聊天已变化。');
    }
  }
  const result = await runtime.submitConcurrent(input, options);
  assertZeroLayerCarrier_ACU(context);
  if (result.committed && epoch === lifecycleEpoch_ACU) {
    await syncConfirmedZeroLayerView_ACU();
  }
  return result;
}

/** 将外部/本地并发生成完毕的 { input, body } 直接按标记原子写入零层历史并触发后台填表。 */
export async function commitZeroLayerPreparedTurnForPage_ACU(payload: {
  input: string;
  body: string;
  markerId?: string;
  expectedSessionId?: string;
  expectedBranchId?: string;
  skipTableBackfill?: boolean;
}) {
  if (!payload || typeof payload.input !== 'string' || !payload.input.trim()) {
    throw new ZeroLayerError_ACU('invalid-transition', '回写回合缺少有效输入。');
  }
  if (typeof payload.body !== 'string' || !payload.body.trim()) {
    throw new ZeroLayerError_ACU('invalid-transition', '回写回合缺少有效正文。');
  }
  const context = captureZeroLayerCarrier_ACU();
  const epoch = lifecycleEpoch_ACU;
  const runtime = await loadZeroLayerRuntimeForPage_ACU();
  assertZeroLayerCarrier_ACU(context);
  if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '回写回合期间聊天已变化。');
  const committed = await runtime.commitPreparedTurn(payload.input, payload.body, {
    markerId: payload.markerId,
    expectedSessionId: payload.expectedSessionId,
    expectedBranchId: payload.expectedBranchId,
    skipTableBackfill: payload.skipTableBackfill,
  });
  assertZeroLayerCarrier_ACU(context);
  if (epoch === lifecycleEpoch_ACU) await syncConfirmedZeroLayerView_ACU();
  return committed;
}

export function getZeroLayerConcurrentTasksForPage_ACU() {
  return runtime_ACU ? runtime_ACU.listConcurrentTasks() : [];
}

/** 只由用户显式确认；调用者传入已读取的原回合身份，放弃后才能发送新回合。 */
export async function abandonZeroLayerTurnForPage_ACU(turnId: string, attemptId: string) {
  const context = captureZeroLayerCarrier_ACU();
  const epoch = lifecycleEpoch_ACU;
  const runtime = await loadZeroLayerRuntimeForPage_ACU();
  assertZeroLayerCarrier_ACU(context);
  if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '放弃准备期间聊天已变化。');
  const envelope = await runtime.abandonTurn(turnId, attemptId);
  assertZeroLayerCarrier_ACU(context);
  return envelope;
}

/** 停止不清理存档、不把未知发送升级为确定取消。 */
export function stopZeroLayerForPage_ACU(): void {
  inputGate_ACU?.cancel();
  runtime_ACU?.cancel();
}

/** 回读后按持久阶段恢复；正文已保存只补结算，未知发送绝不重发。 */
export async function recoverZeroLayerForPage_ACU() {
  const context = captureZeroLayerCarrier_ACU();
  const epoch = lifecycleEpoch_ACU;
  const assertCurrent = () => {
    assertZeroLayerCarrier_ACU(context);
    if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '恢复期间聊天租约已撤销。');
  };
  const runtime = await loadZeroLayerRuntimeForPage_ACU();
  assertCurrent();
  if (runtime.session.hasActiveTurn()) throw new ZeroLayerError_ACU('pending-turn', '请先停止在途任务，再显式恢复。');
  let source = await runtime.store.recover();
  assertCurrent();
  if (!source) throw new ZeroLayerError_ACU('carrier-unavailable', '没有可恢复的零层存档。');
  if (source.exitManifest?.phase === 'prepared') return runtime.recoverExit();
  source = await runtime.recoverBridge();
  assertCurrent();
  const branch = source.branches.find(item => item.branchId === source!.activeBranchId)!;
  if (source.enabled && (branch.checkpoints?.pending || branch.checkpoints?.cleanupPending)) {
    source = await runtime.recoverCheckpoints();
    assertCurrent();
  }
  const turn = source.turns.find(item => item.branchId === source!.activeBranchId
    && !['published', 'failed', 'cancelled'].includes(item.phase));
  if (turn) {
    if (turn.continuationIdentity) throw new ZeroLayerError_ACU('pending-turn', '此回合属于续写任务，请从续写面板继续恢复。');
    if (!['response-durable', 'effects-durable'].includes(turn.phase)) {
      throw new ZeroLayerError_ACU('pending-turn', '正文尚未保存或发送结果未知；本入口不会重新请求模型。核对后可确认放弃该回合再重新发送。');
    }
    source = await runtime.recoverSettlement(turn.turnId, turn.attemptId);
    assertCurrent();
  }
  if (source.enabled) await syncConfirmedZeroLayerView_ACU();
  schedulePendingTableBackfillIfNeeded_ACU(runtime, source, epoch);
  return source;
}

/**
 * 受控自动恢复入口：仅在无在途内存任务（!runtime.session.hasActiveTurn()）时运行。
 * - 同 epoch 并发调用复用同一个恢复 Promise，避免重复排队；
 * - 若残留回合为 effects-durable，直接补发发布；
 * - 若残留回合为 response-durable（正文已落盘、上次填表失败/中断）：
 *   默认沿用已持久化表格基底立即无损发布（未填桶前沿自动留给下一轮补齐），绝不阻塞在失败的远程填表重试上；
 * - 若残留回合正文未落盘（prepared / dispatching / delivery-unknown）且允许 abandonUnpublished，
 *   安全标记放弃并同步视图，避免后续交互被「待恢复」锁死。
 */
export async function recoverZeroLayerAutoForPage_ACU(options?: {
  abandonUnpublished?: boolean;
  carryForwardTable?: boolean;
}) {
  const epoch = lifecycleEpoch_ACU;
  if (inFlightAutoRecover_ACU && inFlightAutoRecover_ACU.epoch === epoch) {
    return inFlightAutoRecover_ACU.promise;
  }
  const abandonUnpublished = options?.abandonUnpublished !== false;
  const carryForwardTable = options?.carryForwardTable !== false;
  const run = async () => {
    const context = captureZeroLayerCarrier_ACU();
    const assertCurrent = () => {
      assertZeroLayerCarrier_ACU(context);
      if (epoch !== lifecycleEpoch_ACU) throw new ZeroLayerError_ACU('scope-changed', '恢复期间聊天租约已撤销。');
    };
    const runtime = await loadZeroLayerRuntimeForPage_ACU();
    assertCurrent();
    if (runtime.session.hasActiveTurn()) {
      return {
        ok: false as const,
        action: 'busy' as const,
        reason: 'active-turn-in-flight',
        message: '当前仍有在途零层任务正在执行。',
      };
    }
    let source = await runtime.store.recover();
    assertCurrent();
    if (!source) {
      return {
        ok: false as const,
        action: 'noop' as const,
        reason: 'carrier-unavailable',
        message: '没有可恢复的零层存档。',
      };
    }
    if (source.exitManifest?.phase === 'prepared') {
      const recovered = await runtime.recoverExit();
      return {
        ok: true as const,
        action: 'recovered-exit' as const,
        turnId: null as string | null,
        phase: null as string | null,
        revision: recovered.revision,
      };
    }
    source = await runtime.recoverBridge();
    assertCurrent();
    const branch = source.branches.find(item => item.branchId === source!.activeBranchId)!;
    if (source.enabled && (branch.checkpoints?.pending || branch.checkpoints?.cleanupPending)) {
      source = await runtime.recoverCheckpoints();
      assertCurrent();
    }
    const turn = source.turns.find(item => item.branchId === source!.activeBranchId
      && !['published', 'failed', 'cancelled'].includes(item.phase));
    let action: 'noop' | 'settled' | 'abandoned' = 'noop';
    let handledTurnId: string | null = null;
    let handledPhase: string | null = null;
    if (turn) {
      handledTurnId = turn.turnId;
      handledPhase = turn.phase;
      if (turn.continuationIdentity) {
        return {
          ok: false as const,
          action: 'blocked' as const,
          reason: 'continuation-turn',
          message: '此回合属于续写任务，请从续写面板继续恢复。',
        };
      }
      if (turn.phase === 'effects-durable') {
        source = await runtime.recoverSettlement(turn.turnId, turn.attemptId);
        assertCurrent();
        action = 'settled';
      } else if (turn.phase === 'response-durable') {
        source = carryForwardTable
          ? await runtime.recoverSettlementCarryForward(turn.turnId, turn.attemptId)
          : await runtime.recoverSettlement(turn.turnId, turn.attemptId);
        assertCurrent();
        action = 'settled';
      } else if (abandonUnpublished) {
        source = await runtime.abandonTurn(turn.turnId, turn.attemptId);
        assertCurrent();
        action = 'abandoned';
      } else {
        return {
          ok: false as const,
          action: 'blocked' as const,
          reason: 'unpublished-turn',
          message: '正文尚未保存或发送结果未知，未启用自动放弃。',
        };
      }
    }
    if (source.enabled) await syncConfirmedZeroLayerView_ACU();
    schedulePendingTableBackfillIfNeeded_ACU(runtime, source, epoch);
    return {
      ok: true as const,
      action,
      turnId: handledTurnId,
      phase: handledPhase,
      revision: source.revision,
    };
  };

  const promise = run().finally(() => {
    if (inFlightAutoRecover_ACU?.promise === promise) inFlightAutoRecover_ACU = null;
  });
  inFlightAutoRecover_ACU = { epoch, promise };
  return promise;
}

registerZeroLayerPageOperations_ACU({
  loadRuntime: loadZeroLayerRuntimeForPage_ACU,
  setEnabled: setZeroLayerEnabledForPage_ACU, submit: submitZeroLayerInputForPage_ACU,
  recover: recoverZeroLayerForPage_ACU, abandon: abandonZeroLayerTurnForPage_ACU,
  changeBranch: changeZeroLayerBranchForPage_ACU, exit: exitZeroLayerForPage_ACU,
  stop: stopZeroLayerForPage_ACU,
});