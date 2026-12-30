import { isTakeoverEnabled_ACU } from '../../shared/takeover-control';
/**
 * service/runtime/state-manager.ts — Re-export 门面
 * 
 * 此文件已拆分为三处：
 * - shared/host-api.ts        — 宿主 API 引用（SillyTavern_API、jQuery_API 等）
 * - presentation/state/ui-refs.ts — UI jQuery 元素引用（$popupInstance、$xxx 等）
 * - 本文件保留                — 业务状态 + 门控逻辑（settings、generationGate 等）
 * 
 * 为保持向后兼容，本文件 re-export 所有三处的符号。
 * 后续逐步将各文件的 import 路径改为直接引用新位置。
 */

// ═══ 宿主 API re-export 已移除 ═══
// 消费方应直接从 shared/host-api import 宿主 API 符号

// ═══ ui-refs re-export 已移除（P5）═══
// 消费方应直接从 presentation/state/ui-refs import $xxx 变量

// ═══ 业务状态 + 门控逻辑（保留在本文件） ═══

import { DEFAULT_CHAR_CARD_PROMPT_ACU, DEFAULT_PLOT_SETTINGS_ACU } from '../../shared/defaults-json.js';
import { DEFAULT_AUTO_UPDATE_FREQUENCY_ACU, DEFAULT_AUTO_UPDATE_THRESHOLD_ACU, DEFAULT_AUTO_UPDATE_TOKEN_THRESHOLD_ACU } from '../../shared/defaults';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { configureContextToolTransport_ACU } from '../../data/gateways/context-tool-transport';
import { logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { configureNoticeHub_ACU } from '../../shared/notice-hub';
import { getCurrentWorldbookConfig_ACU } from '../settings/settings-readers';
import { evaluatePlotPermissionForCurrentChat_ACU, isVectorPipelineEnabledForCurrentChat_ACU } from '../fill-mode/fill-mode-gate';

export const NEW_MESSAGE_DEBOUNCE_DELAY_ACU = 500;

// [触发修复] GENERATION_ENDED 后 AI 楼层有界物化等待参数。
// makeFirst 可能早于宿主把本轮 AI 回复追加进 chat；防抖回调发现尚未物化时，
// 最多重试 AI_MATERIALIZATION_MAX_RETRIES_ACU 次、每次间隔
// AI_MATERIALIZATION_RETRY_DELAY_MS_ACU，最大额外等待 300ms。
// 正常精确命中路径零等待，不影响既有响应。
export const AI_MATERIALIZATION_MAX_RETRIES_ACU = 3;
export const AI_MATERIALIZATION_RETRY_DELAY_MS_ACU = 100;

export let pendingBaseStatePlacement_ACU = false;
export let suppressWorldbookInjectionInGreeting_ACU = false;

export const loopState_ACU = {
  isLooping: false,
  isRetrying: false,
  timerId: null as ReturnType<typeof setTimeout> | null,
  retryCount: 0,
  startTime: 0,
  totalDuration: 0,
  tickInterval: null as ReturnType<typeof setInterval> | null,
  awaitingReply: false,
};

export const planningGuard_ACU = {
  inProgress: false,
  ignoreNextGenerationEndedCount: 0,
};

export let abortController_ACU: any = null;
// 剧情处理忙标志由所有权租约派生：只有持有者能清空，迟到或旁路的释放不能清掉别人的租约。
let plotProcessingOwner_ACU: symbol | null = null;
export let isProcessing_Plot_ACU = false;

/** 取得剧情处理租约；已被占用时返回 null。 */
export function acquirePlotProcessing_ACU(): symbol | null {
  if (plotProcessingOwner_ACU) return null;
  const lease = Symbol('plot-processing');
  plotProcessingOwner_ACU = lease;
  isProcessing_Plot_ACU = true;
  return lease;
}

/** 仅当 lease 仍是当前持有者时释放。 */
export function releasePlotProcessing_ACU(lease: symbol | null): void {
  if (!lease || plotProcessingOwner_ACU !== lease) return;
  plotProcessingOwner_ACU = null;
  isProcessing_Plot_ACU = false;
}
export let tempPlotToSave_ACU: any = null;
export let pendingFinalGenerationGreenlights_ACU: any[] = [];

export const USER_SEND_TRIGGER_TTL_MS_ACU = 12000;

export interface GenerationContext_ACU {
  seq: number;
  type: any;
  params: any;
  dryRun: any;
  at: number;
  /** 本次正文生成开始时绑定的用户发送意图（一次性消费 armed）。 */
  userSendIntent?: boolean;
}

export const generationGate_ACU = {
  lastUserMessageId: null as number | null,
  lastUserMessageText: '',
  lastUserMessageAt: 0,
  lastUserSendIntentAt: 0,
  // 用户点击发送后置位，由下一次正文生成开始时一次性消费；不按墙钟失效（主线程冻结不应让意图过期）。
  userSendIntentArmed: false,
  // 保留给旧调用方和诊断；自动填表不能再仅依赖这个可被其他插件覆写的单槽。
  lastGeneration: null as GenerationContext_ACU | null,
  generationSeq: 0,
  activeGenerations: [] as GenerationContext_ACU[],
};

// 仅在已有正文时短暂等待宿主确认这次点击；正常 armed 意图仍不按墙钟过期。
const SEND_RECOVERY_WINDOW_MS_ACU = 250;
let pendingSendRecoveryUntil_ACU = 0;

export function markUserSendIntent_ACU() {
  generationGate_ACU.lastUserSendIntentAt = Date.now();
  if (hasActiveContentGeneration_ACU()) {
    // 早退未发 ENDED 与真正的在途生成在点击时不可区分。此时不清栈、不置位。
    pendingSendRecoveryUntil_ACU = generationGate_ACU.lastUserSendIntentAt + SEND_RECOVERY_WINDOW_MS_ACU;
    return;
  }
  generationGate_ACU.userSendIntentArmed = true;
}

/** 发送意图：已绑定到本次生成上下文，或尚未被任何正文生成消费（TavernHelper 在 STARTED 前判定）。 */
export function isRecentUserSendIntent_ACU(context?: GenerationContext_ACU | null) {
  return context?.userSendIntent === true || generationGate_ACU.userSendIntentArmed;
}

/** 意图失效：清除未消费的 armed 与已绑定到 context 的意图。 */
export function clearUserSendIntent_ACU(context?: GenerationContext_ACU | null) {
  pendingSendRecoveryUntil_ACU = 0;
  generationGate_ACU.lastUserSendIntentAt = 0;
  generationGate_ACU.userSendIntentArmed = false;
  if (context) context.userSendIntent = false;
}

export function recordLastUserSend_ACU(messageId: any) {
  try {
    const chat = getChatArray_ACU();
    const msg = (chat && typeof messageId === 'number') ? chat[messageId] : null;
    if (!msg || !msg.is_user) return;
    generationGate_ACU.lastUserMessageId = messageId;
    generationGate_ACU.lastUserMessageText = String(msg.mes || '');
    generationGate_ACU.lastUserMessageAt = Date.now();
  } catch (e) {
    // ignore
  }
}

// 未结束上下文按宿主生命周期管理，不以生成耗时判定失效。
// 完成/停止消费最近一项，聊天切换清空；新开 quiet 等嵌套生成不能删除仍在途的正文。
export function recordGenerationContext_ACU(type: any, params: any, dryRun: any): GenerationContext_ACU {
  const context: GenerationContext_ACU = {
    seq: ++generationGate_ACU.generationSeq,
    type,
    params,
    dryRun,
    at: Date.now(),
  };
  // 只有会产生正文的生成消费发送意图；quiet/dryRun/自动触发保留给随后的正文生成。
  if (isContentGenerationContext_ACU(context)) {
    // 只有紧随点击的正文 STARTED 才兑现待恢复发送，保留插队的后台上下文。
    const recovered = context.at < pendingSendRecoveryUntil_ACU;
    pendingSendRecoveryUntil_ACU = 0;
    if (recovered) discardContentGenerations_ACU();
    context.userSendIntent = generationGate_ACU.userSendIntentArmed || recovered;
    generationGate_ACU.userSendIntentArmed = false;
  }
  // 宿主 dryRun 只通知开始，不派发 ENDED/STOPPED；不能占用配对栈。
  if (!dryRun) generationGate_ACU.activeGenerations.push(context);
  generationGate_ACU.lastGeneration = context;
  return context;
}

/** 宿主两次派发会重建 params，按生成类型和后台属性反查，不能盲取插队的后台请求。 */
export function getGenerationContextForCommands_ACU(type: any, params: any, dryRun: any): GenerationContext_ACU | undefined {
  const active = generationGate_ACU.activeGenerations;
  for (let i = active.length - 1; i >= 0; i--) {
    const item = active[i];
    if (item.type === type && Boolean(item.dryRun) === Boolean(dryRun)
      && Boolean(item.params?.automatic_trigger) === Boolean(params?.automatic_trigger)
      && isQuietLikeGeneration_ACU(type, item.params) === isQuietLikeGeneration_ACU(type, params)) return item;
  }
  return undefined;
}

function discardContentGenerations_ACU(): void {
  generationGate_ACU.activeGenerations = generationGate_ACU.activeGenerations.filter(
    item => !isContentGenerationContext_ACU(item),
  );
}

/**
 * 宿主的 GENERATION_STOPPED 不携带 generation id，只能关闭最近一个未结束生成。
 * 这比让陈旧上下文持续污染下一次 GENERATION_ENDED 更安全。
 * 若丢弃的是正文生成，按宿主单正文互斥语义一并清理更早残留的正文上下文（如工具调用递归重入），
 * 同时严格保留仍在途的 quiet/automatic_trigger 后台生成上下文。
 */
export function discardLatestGenerationContext_ACU(): GenerationContext_ACU | null {
  // ENDED / STOPPED 先于下一正文到达，说明在途期间的点击没有被接受。
  pendingSendRecoveryUntil_ACU = 0;
  const discarded = generationGate_ACU.activeGenerations.pop() || null;
  if (discarded && isContentGenerationContext_ACU(discarded)) {
    discardContentGenerations_ACU();
  }
  return discarded;
}

/**
 * 按序号精确丢弃一项未结束上下文。取消从 emit 外层传播时宿主不派发 ENDED/STOPPED，
 * 只能由解锁方按身份移除，不能 pop 最近一项（可能是其他在途生成）。
 */
export function discardGenerationContextBySeq_ACU(seq: number): GenerationContext_ACU | null {
  const index = generationGate_ACU.activeGenerations.findIndex(context => context.seq === seq);
  if (index < 0) return null;
  if (isContentGenerationContext_ACU(generationGate_ACU.activeGenerations[index])) pendingSendRecoveryUntil_ACU = 0;
  return generationGate_ACU.activeGenerations.splice(index, 1)[0];
}

export function isQuietLikeGeneration_ACU(type: any, params: any) {
  if (type === 'quiet') return true;
  if (params && typeof params.quiet_prompt === 'string' && params.quiet_prompt.trim().length > 0) return true;
  return false;
}

/** 判定一条生成上下文是否属于真实正文生成（排除 quiet/dryRun/automatic_trigger 后台请求）。 */
export function isContentGenerationContext_ACU(context: GenerationContext_ACU): boolean {
  return !context.dryRun
    && !isQuietLikeGeneration_ACU(context.type, context.params)
    && !context.params?.automatic_trigger;
}

/** 自动完成任务只等待真实正文生成；后台请求不占用正文完成门控。 */
export function hasActiveContentGeneration_ACU(): boolean {
  return generationGate_ACU.activeGenerations.some(isContentGenerationContext_ACU);
}

export function isRecentUserSend_ACU() {
  if (!generationGate_ACU.lastUserMessageAt) return false;
  return (Date.now() - generationGate_ACU.lastUserMessageAt) <= USER_SEND_TRIGGER_TTL_MS_ACU;
}

function hasFreshUserGenerationTrigger_ACU(context?: GenerationContext_ACU | null) {
  const chat = getChatArray_ACU();
  const id = generationGate_ACU.lastUserMessageId;
  const msg = (chat && typeof id === 'number') ? chat[id] : null;
  const isCurrentRecordedUserMessage = !!(msg && msg.is_user && id === (chat.length - 1));
  const hasFreshUserMessage = isCurrentRecordedUserMessage && isRecentUserSend_ACU();
  const hasFreshIntent = isRecentUserSendIntent_ACU(context);
  // 意图已被另一个仍在途的正文生成消费，未绑定到本次生成（残余情况，例如判定时取到的不是本轮上下文）。
  // 已结束或已失效的生成不在 activeGenerations 中，不会被误判。
  const hasStaleIntent = !hasFreshIntent && generationGate_ACU.activeGenerations
    .some(item => item !== context && item.userSendIntent === true);
  const lastFloorIsUser = !!(chat && chat.length > 0 && chat[chat.length - 1]?.is_user);
  return { hasFreshUserMessage, hasFreshIntent, hasStaleIntent, isCurrentRecordedUserMessage, lastFloorIsUser, result: hasFreshUserMessage || hasFreshIntent };
}

/**
 * 剧情推进门控原因：fresh_* 表示进入规划，其余为跳过原因。
 * plot_disabled：当前填表模式下剧情推进开关关闭（全模式可选，其中 classic / vector / hybrid_algo 默认关闭，llm / crossfire 默认开启）；fill_mode_no_plot：模式门控不允许或模式推导失败 fail-closed；
 * retrying：处于循环重试流程。
 * stale_user_message：最后一楼是已记录的用户发送，但已超出触发时间窗；
 * untracked_user_message：最后一楼是用户消息，但不是最近记录的那次发送。
 * stale_send_intent：记录过发送操作，但未能绑定到本次生成。
 */
export type PlotGenerationGateReason_ACU =
  | 'fresh_user_message'
  | 'fresh_send_intent'
  | 'takeover_paused'
  | 'dry_run'
  | 'plot_disabled'
  | 'fill_mode_no_plot'
  | 'retrying'
  | 'quiet_generation'
  | 'automatic_trigger'
  | 'stale_user_message'
  | 'untracked_user_message'
  | 'stale_send_intent'
  | 'no_user_trigger';

export interface PlotGenerationGateDecision_ACU { process: boolean; reason: PlotGenerationGateReason_ACU }

export function evaluatePlotForGeneration_ACU(type: any, params: any, dryRun: any, context?: GenerationContext_ACU | null): PlotGenerationGateDecision_ACU {
  const skip = (reason: PlotGenerationGateReason_ACU): PlotGenerationGateDecision_ACU => ({ process: false, reason });
  if (!isTakeoverEnabled_ACU()) return skip('takeover_paused');
  if (dryRun) return skip('dry_run');
  // 与规划内层和 TavernHelper 入口一致：只按当前对话的填表模式与剧情推进子开关判定。
  const permission = evaluatePlotPermissionForCurrentChat_ACU();
  const modeLog = `mode=${permission.behavior?.mode ?? 'unknown'}, source=${permission.behavior?.source ?? 'unknown'}, recordStatus=${permission.behavior?.recordStatus ?? 'unknown'}`;
  if (!permission.allowed) {
    logDebug_ACU(`[状态管理] shouldProcessPlot: type=${type}, ${modeLog}, result=false, reason=${permission.reason}`);
    return skip(permission.reason === 'plot_disabled' ? 'plot_disabled' : 'fill_mode_no_plot');
  }
  if (loopState_ACU.isRetrying) return skip('retrying');
  if (isQuietLikeGeneration_ACU(type, params)) return skip('quiet_generation');
  if (params?.automatic_trigger) return skip('automatic_trigger');
  const fresh = hasFreshUserGenerationTrigger_ACU(context);
  let decision: PlotGenerationGateDecision_ACU;
  if (fresh.hasFreshUserMessage) decision = { process: true, reason: 'fresh_user_message' };
  else if (fresh.hasFreshIntent) decision = { process: true, reason: 'fresh_send_intent' };
  else if (fresh.isCurrentRecordedUserMessage) decision = skip('stale_user_message');
  else if (fresh.lastFloorIsUser) decision = skip('untracked_user_message');
  else if (fresh.hasStaleIntent) decision = skip('stale_send_intent');
  else decision = skip('no_user_trigger');
  logDebug_ACU(`[状态管理] shouldProcessPlot: type=${type}, dryRun=${dryRun}, ${modeLog}, freshMsg=${fresh.hasFreshUserMessage}, freshIntent=${fresh.hasFreshIntent}, result=${decision.process}, reason=${decision.reason}`);
  return decision;
}

export function shouldProcessPlotForGeneration_ACU(type: any, params: any, dryRun: any, context?: GenerationContext_ACU | null) {
  return evaluatePlotForGeneration_ACU(type, params, dryRun, context).process;
}

export function shouldProcessSummaryVectorIndexForGeneration_ACU(type: any, params: any, dryRun: any, context?: GenerationContext_ACU | null) {
  if (!isTakeoverEnabled_ACU()) return false;
  if (dryRun) return false;
  if (type === 'regenerate') return false;
  if (isQuietLikeGeneration_ACU(type, params)) return false;
  if (params?.automatic_trigger) return false;
  const globalEnabled = isVectorPipelineEnabledForCurrentChat_ACU();
  if (!globalEnabled) {
    logDebug_ACU(`[状态管理] shouldProcessSummaryVectorIndex: type=${type}, dryRun=${dryRun}, vectorPipeline=false, result=false`);
    return false;
  }
  const fresh = hasFreshUserGenerationTrigger_ACU(context);
  logDebug_ACU(`[状态管理] shouldProcessSummaryVectorIndex: type=${type}, dryRun=${dryRun}, vectorPipeline=true, freshMsg=${fresh.hasFreshUserMessage}, freshIntent=${fresh.hasFreshIntent}, result=${fresh.result}`);
  return fresh.result;
}

/**
 * 消费与本次 GENERATION_ENDED 对应的最近生成上下文。
 * 事件 API 没有 generation id，因此按完成顺序（栈）配对；配合 makeFirst，避免其他插件在
 * 同一 ended 回调里新开 quiet 生成后覆盖当前正文生成的判定。
 * 宿主单正文互斥但工具调用递归重入等场景可能多次触发 GENERATION_STARTED 而仅配对一次 ENDED：
 * 当本次消费的是正文生成时，一并清理更早残留的正文上下文，严格保留仍在途的后台生成上下文。
 */
export function consumeGenerationContextForEnded_ACU(): GenerationContext_ACU | null {
  const activeContext = discardLatestGenerationContext_ACU();
  // lastGeneration 仅保留给旧调用方。已有受追踪生成全部消费后，不能重复使用最后一个
  // quiet 上下文，否则下一次无关 GENERATION_ENDED 会被持续误拦截。
  return activeContext || (generationGate_ACU.generationSeq === 0 ? generationGate_ACU.lastGeneration : null);
}


// ═══ 业务运行时状态 ═══
export let coreApisAreReady_ACU = false;
export let allChatMessages_ACU: any[] = [];
export let lastTotalAiMessages_ACU = 0;
export let currentChatFileIdentifier_ACU: any = 'unknown_chat_init';
export let currentJsonTableData_ACU: any = null;
export let independentTableStates_ACU: any = {};

export let settings_ACU: any = {
    apiConfig: { url: '', apiKey: '', model: '', useMainApi: true, sendViaTavern: true, max_tokens: 60000, temperature: 1.0, promptPostProcessing: 'merge_tools', customApiFormat: 'openai_compat' },
    apiMode: 'custom',
    streamingEnabled: false,
    tavernProfile: '',
    apiPresets: [],
    defaultApiPresetName: '',
    apiPresetBindingsByChat: {},
    tableApiPreset: '',
    plotApiPreset: '',
    // 默认关闭：部分渠道只要请求体带 tools 字段就直接报错，开启前需确认渠道支持工具调用。
    tableFillNativeToolEnabled: false,
    // 续写 / 推演的工具方案全局开关；关闭时请求不带 tools，提示词为纯 JSON 版。
    continuationNativeToolEnabled: false,
    worldSimulationNativeToolEnabled: false,
    discardUnauthorizedTableEditsEnabled: true,
    // [剧情推进] 按剧情任务ID保存的任务级 API 预设覆盖（key=taskId, value=presetName）
    // 不保存入聊天记录或剧情推进预设，只写进插件全局设置。
    plotTaskApiPresetOverridesById: {} as Record<string, string>,
    // [新增] 按表格名称保存的表级 API 预设覆盖（key=标准化表名, value=presetName）
    tableApiPresetOverridesByName: {} as Record<string, string>,
    charCardPrompt: DEFAULT_CHAR_CARD_PROMPT_ACU,
    // [AI 改表助手] 可编辑提示词卡片段（空数组 = 使用默认硬编码提示词）
    templateAssistantPromptSegments: [] as any[],
    autoUpdateThreshold: DEFAULT_AUTO_UPDATE_THRESHOLD_ACU,
    autoUpdateFrequency: DEFAULT_AUTO_UPDATE_FREQUENCY_ACU,
    autoUpdateTokenThreshold: DEFAULT_AUTO_UPDATE_TOKEN_THRESHOLD_ACU,
    tableFillMinResponseLength: 0,
    updateBatchSize: 3,
    maxConcurrentGroups: 1,
    autoUpdateEnabled: true,
    standardizedTableFillEnabled: true,
    toastMuteEnabled: false,
    silentModeEnabled: false,
    desktopPetEnabled: true,
    deskPetJokesEnabled: true,
    deskPetShowRealWork: false,
    plotSendDisguiseDisabled: false,
    zeroLayerWorldInfoScanRounds: 2,
    plotSettings: JSON.parse(JSON.stringify(DEFAULT_PLOT_SETTINGS_ACU)),
    plotPresetBindings: {},
    currentTemplatePresetName: '',
    tableTemplateDefaultsRefreshVersion: '',
    tableFillPromptForceDefaultVersion: '',
    tableFillToolPromptUpgradeVersion: '',
    tableFillToolDefaultOffVersion: '',
    apiPresetContextToolBackfillVersion: '',
    creativeIdentityPromptUpgradeVersion: '',
    templateAssistantPromptForceDefaultVersion: '',
    tableContextExtractTags: '',
    tableContextExtractRules: [],
    tableContextExcludeTags: '',
    tableContextExcludeRules: [],
    tableEditLastPairOnly: true,
    tableMaxRetries: 3,
    importSplitSize: 10000,
    skipUpdateFloors: 0,
    retainRecentLayers: 100,
    tableKeyOrder: [],
    manualSelectedTables: [],
    hasManualSelection: false,
    importSelectedTables: [],
    hasImportTableSelection: false,
    tableUpdateLocks: {},
    specialIndexLocks: {},
    importWorldbookTarget: '',
    importPromptExcludeImportedWorldbookEntries: true,
    zeroTkOccupyModeDefault: false,
    dataIsolationEnabled: false,
    dataIsolationCode: '',
    dataIsolationHistory: [],
    promptTemplateSettings: {
      enabled: true,
      maxNestingDepth: 10,
      debugMode: false
    },
    contentOptimizationSettings: {
      enabled: false,
      autoOptimize: true,
      rewriteMode: 'replace' as 'replace' | 'rewrite',
      apiPreset: '',
      seamlessMode: true,
      autoApply: true,
      showDiff: true,
      minLength: 100,
      maxOptimizations: 10,
      loopCount: 1,
      retryCount: 3,
      promptGroup: [],
      rewritePromptGroup: [],
    },
    characterSettings: {},
};

// 静默模式判定交给通知汇流口；读取 live binding，settings_ACU 被整体替换后仍生效。
configureNoticeHub_ACU({ isSilent: () => settings_ACU?.silentModeEnabled === true });
// 服务层装配上下文工具化；是否改写由每次请求所用 API 预设的开关决定（旧预设缺省开启）。
configureContextToolTransport_ACU(() => true);

/**
 * 当前聊天的隔离槽位键。
 *
 * 标签隔离已移除：恒返回 ''。空串是合法的默认槽，禁止 `if (!getCurrentIsolationKey_ACU())`
 * 当作“当前没有隔离键 / 跳过写入”。
 */
export function getCurrentIsolationKey_ACU() {
    return '';
}

// ═══ Setter 函数 ═══
export function _set_settings_ACU(v: any) { settings_ACU = v; }
export function _set_currentJsonTableData_ACU(v: any) { currentJsonTableData_ACU = v; }
export function _set_currentChatFileIdentifier_ACU(v: any) {
  logDebug_ACU(`[状态管理] 切换聊天标识: ${currentChatFileIdentifier_ACU} -> ${v}`);
  currentChatFileIdentifier_ACU = v;
}
export function _set_coreApisAreReady_ACU(v: any) {
  logDebug_ACU(`[状态管理] coreApisAreReady: ${v}`);
  coreApisAreReady_ACU = v;
}
export function _set_allChatMessages_ACU(v: any) { allChatMessages_ACU = v; }
export function _set_lastTotalAiMessages_ACU(v: any) { lastTotalAiMessages_ACU = v; }
export function _set_abortController_ACU(v: any) { abortController_ACU = v; }
export function _set_tempPlotToSave_ACU(v: any) { tempPlotToSave_ACU = v; }
export function _set_pendingFinalGenerationGreenlights_ACU(v: any) { pendingFinalGenerationGreenlights_ACU = Array.isArray(v) ? v : []; }
export function _set_pendingBaseStatePlacement_ACU(v: any) { pendingBaseStatePlacement_ACU = v; }
export function _set_suppressWorldbookInjectionInGreeting_ACU(v: any) { suppressWorldbookInjectionInGreeting_ACU = v; }
export function _set_independentTableStates_ACU(v: any) { independentTableStates_ACU = v; }

// ═══ 从 plot-editors.ts 迁移的业务状态 ═══
export let isAutoUpdatingCard_ACU = false;
export let autoFillSchedulingPendingCount_ACU = 0;
export let wasStoppedByUser_ACU = false;
export let contentOptimizationDebounceTimer_ACU: any = null;
export let chatMutationDebounceTimer_ACU: any = null;
export let currentAbortController_ACU: any = null;
export let activeAbortControllers_ACU = new Set<any>();
export let manualExtraHint_ACU = '';

export function trackAbortController_ACU(controller: any) {
    if (controller) activeAbortControllers_ACU.add(controller);
}
export function untrackAbortController_ACU(controller: any) {
    if (controller) activeAbortControllers_ACU.delete(controller);
}
export function abortAllActiveRequests_ACU() {
    logWarn_ACU(`[状态管理] abortAllActiveRequests: 中止 ${activeAbortControllers_ACU.size} 个活跃请求`);
    activeAbortControllers_ACU.forEach(controller => {
        try { controller.abort(); } catch (e) {}
    });
    activeAbortControllers_ACU.clear();
}

export function _set_currentAbortController_ACU(v: any) { currentAbortController_ACU = v; }
export function _set_isAutoUpdatingCard_ACU(v: any) { isAutoUpdatingCard_ACU = v; }
export function _begin_autoFillScheduling_ACU() { autoFillSchedulingPendingCount_ACU += 1; }
export function _end_autoFillScheduling_ACU() { autoFillSchedulingPendingCount_ACU = Math.max(0, autoFillSchedulingPendingCount_ACU - 1); }
export function _set_manualExtraHint_ACU(v: any) { manualExtraHint_ACU = v; }
export function _set_wasStoppedByUser_ACU(v: any) { wasStoppedByUser_ACU = v; }
export function _set_contentOptimizationDebounceTimer_ACU(v: any) { contentOptimizationDebounceTimer_ACU = v; }
export function _set_chatMutationDebounceTimer_ACU(v: any) { chatMutationDebounceTimer_ACU = v; }
