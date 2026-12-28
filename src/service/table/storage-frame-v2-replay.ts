import { getChatArray_ACU, saveChatToHostStrict_ACU } from '../../data/gateways/chat-gateway';
import { getCurrentIsolationKey_ACU, independentTableStates_ACU, settings_ACU } from '../runtime/state-manager';
import type { TableDataObject_ACU, Sheet_ACU, Mate_ACU, SqliteTextHydrationMode_ACU } from '../../shared/models/table-data';
import { logDebug_ACU, logError_ACU, logWarn_ACU, stripSeedRowsFromTemplate_ACU } from '../../shared/utils';
import { startRuntimePerformanceSpan_ACU } from '../../shared/runtime-performance';
import { SqliteEngine } from '../../data/sqlite/sqlite-engine';
import { SyncBridge } from '../../data/sqlite/sync-bridge';
import { normalizeSqlStructure, normalizeStatementValues } from '../../data/sqlite/sql-normalizer';
import type { TableCheckpointV2_ACU, TableMutationLogEntryV2_ACU, TableMutationOperationV2_ACU, TablePatchV2_ACU, TableSheetCheckpointV2_ACU, TableSheetLifecycleEntryV2_ACU, TableSheetLifecycleProjectionV2_ACU, TableStorageFrameV2_ACU } from './storage-frame-v2-types';
import { isV2TagData_ACU } from './storage-strategy-resolver';
import { writeMessageIdentity_ACU } from '../../data/repositories/chat-message-data-repo';
import { readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import { ensureStableRowIdsForSeedRows_ACU, getCurrentChatTemplateScopeState_ACU, getEffectiveSeedRowsForSheet_ACU, getGlobalTemplateSnapshotForCurrentProfile_ACU, getSortedSheetKeys_ACU, sanitizeTemplateSnapshotForChat_ACU } from '../template/chat-scope';
import { getEffectiveGlobalTemplateForChat_ACU } from '../template/chat-scope/chat-scope-global-template';
import { formatCanonicalRowIssues_ACU, isEmptyCanonicalRowId_ACU, normalizeCanonicalTableRows_ACU, restoreLegacyRowIdentity_ACU } from '../../shared/canonical-row-normalizer';
import { allocateStableRowId_ACU, createStableRowIdReservation_ACU } from '../../shared/stable-row-id-allocator';
import { appendCorrectionColumns_ACU, mergeNewColumnProgress_ACU } from './new-column-fill';
import { applySheetSchemaMigrationOperation_ACU } from './table-schema-migration';
import { canonicalizeDisplayName_ACU, getPhysicalTableNameFromResolvedMap_ACU, getPhysicalTableNameForSheet_ACU, resolvePhysicalTableNames_ACU } from '../../shared/sheet-identity';
import { getSheetColumnProjection_ACU, parseDDLColumnNames, parseDDLTableName, removeDDLColumnAtIndex_ACU } from '../../shared/ddl-utils';
import { isSqlActiveTemplateSheet_ACU } from '../../shared/sql-active-template';
import { decodeSqlIdentifier_ACU, rebindSqlMutationColumnReferences_ACU, rebindSqlMutationTableReferences_ACU } from '../../shared/sql-mutation-table-rebind';
import { buildSheetColumnAliasMap_ACU, buildSheetTableAliasMap_ACU, type SheetAliasMapResult_ACU, type SheetColumnAliasMapResult_ACU, type SheetColumnAliasEvidence_ACU } from '../../shared/sql-read-resolver';
import { auditTableDataForUpgrade_ACU, getTableDataFingerprint_ACU } from './table-data-upgrade-audit';
import { repairTableDataFromAudit_ACU } from './table-data-repair';
import { cloneSpv79TransitionData_ACU, compareTransitionCutoffs_ACU, dedupeCompatTransitionRowIdentities_ACU, findLatestTransitionCheckpoint_ACU, isAfterSpv79TransitionCutoff_ACU, isEntryAfterSpv79TransitionCutoff_ACU, isFrameArtifactAfterSpv79TransitionCutoff_ACU, type CompatTransitionRowIdentityRepair_ACU } from './compat-transition-checkpoint';
import type { CompatTransitionCheckpointV1_ACU } from './storage-frame-v2-types';
import { collectSheetIdentityCanonicals_ACU, mergeLegacySheetIdentities_ACU, reuseSheetDataByName_ACU, type SheetIdentityRemap_ACU } from '../../shared/sheet-identity-merge';
import { runTableWriteTransaction_ACU } from './table-write-transaction';
import { buildReplayOptionsFingerprint_ACU, computeReplayHeadRevisionDigest_ACU, validateV2ReplayEvidenceFresh_ACU } from './v2-replay-session';
import { getV2ImportBaselineAiFloor_ACU, introductionBaselineAiFloor_ACU, isJsonImportReplacement_ACU } from './table-import-baseline';
import { frameHasSheetTimelineArtifacts_ACU, frameHasTableStateMutationsV2_ACU, getOrderedFrameSheetCheckpointRecords_ACU } from './storage-frame-v2-sheet-events';
import {
  extractValidEventSheetKeys_ACU,
  getV2FrameRefs_ACU,
  isNonNegativeIntegerFloor_ACU,
  resolveV2ReplayRoot_ACU,
  sanitizeScheduleSummaryMapV2_ACU,
  sanitizeSheetScheduleSummaryV2_ACU,
  type V2FrameRef_ACU,
  type V2ReplayRootResolution_ACU,
} from './storage-frame-v2-root';
import { getTableReplayGeneration_ACU, registerOwnTableSaveListener_ACU } from '../../shared/table-replay-generation';


/**
 * 阶段 G2：in-flight replay 去重（只对并发/紧邻的相同纯只读调用生效）。
 *
 * 聊天加载、worldbook 处理、可视化刷新等路径可能在同一生命周期内紧邻触发
 * 对同一 chat + isolationKey + boundary 的全量 replay。若每次调用都重建
 * SQLite runtime 并从 checkpoint 全量回放，同一份 canonical 数据被重复计算。
 *
 * key 由「影响 replay 结果的全部 options 字段」构成：chat 引用、isolationKey、
 * maxMessageIndex、结构映射指纹、allowTemporaryTemplateBaseline、
 * compatibilityMode、enableAliasContext。缺任一字段都会导致共享错误结果
 * （例如临时基线 vs null、冷/热 alias metrics 不同、模板结构变化未失效）。
 *
 * 排除的调用：updateRuntimeState:true（副作用路径改写 schedule，不可共享）、
 * captureBoundaries/captureSink（阶段 H 多边界捕获，各自消费 sink）、
 * replayEvidence（自带 evidence 复用语义）、signal/yieldBudgetMs（取消与调度
 * 是调用方私有意图，共享会丢失取消语义与独立让出）。
 *
 * 生命周期：Promise settle（resolve/reject）后立即删除，只合并并发窗口内的
 * 重复调用，不缓存历史结果（与计划「有界 in-flight」一致，无跨调用泄漏）。
 */
const inflightV2Replays_ACU = new Map<string, Promise<TableReplayResultV2_ACU | null>>();

/**
 * chat 数组的对象身份标识。String(chat) 只会得到 "[object Object],..."，实际只区分长度，
 * 两份等长的不同聊天会在并发窗口内错误共享回放结果；WeakMap 按引用分配单调 ID，不阻止 GC。
 */
const chatReplayIdentities_ACU = new WeakMap<object, number>();
let nextChatReplayIdentity_ACU = 1;

function getChatReplayIdentity_ACU(chat: any[]): string {
  if (!chat || typeof chat !== 'object') return 'none';
  let identity = chatReplayIdentities_ACU.get(chat);
  if (identity === undefined) {
    identity = nextChatReplayIdentity_ACU;
    nextChatReplayIdentity_ACU += 1;
    chatReplayIdentities_ACU.set(chat, identity);
  }
  return String(identity);
}

function buildInflightReplayKey_ACU(
  chat: any[],
  isolationKey: string,
  options: LoadTableStateFromFramesV2Options_ACU,
  structureMappingDigest = '',
): string | null {
  if (options.updateRuntimeState) return null;
  if (Array.isArray(options.captureBoundaries) && options.captureBoundaries.length > 0) return null;
  // entry 观察回调是调用方私有副作用：共享 core 只会触发启动方的回调，不得去重。
  if (typeof options.onEntryApplied === 'function') return null;
  if (options.sqliteTextHydrationModeOverride) return null;
  if (options.templateSnapshotOverride !== undefined) return null;
  if (options.replayEvidence) return null;
  if (options.signal) return null;
  if (Number(options.yieldBudgetMs) > 0) return null;
  return [
    'chat-ref',
    // chat 引用（数组对象身份，WeakMap 分配）。同一数组内容原地变化时引用仍相同，但调用方
    // 若在两次调用间原地 mutate chat（fill run 每批提交），in-flight 窗口内
    // 引用相同而内容不同——由调用方保证 fill 提交不在并发 replay 窗口内发生
    // （commit lock 内串行），否则此处只合并同一时刻的请求，语义安全。
    getChatReplayIdentity_ACU(chat),
    // 长度作为附加防线：窗口内若有楼层增删，不再共享结果。
    'len', Array.isArray(chat) ? chat.length : -1,
    'iso', isolationKey,
    'max', options.maxMessageIndex ?? 'latest',
    'struct', structureMappingDigest || '',
    'tpl', options.allowTemporaryTemplateBaseline ? 1 : 0,
    'compat', options.compatibilityMode ?? 'default',
    'alias', options.enableAliasContext === false ? 0 : 1,
  ].join('|');
}
/**
 * 宿主当前聊天的回放结果缓存（仅内存，不持久化）。
 *
 * 只服务 `chat === getChatArray_ACU()` 的普通读取：候选聊天每次都是新数组，缓存只会浪费。
 * 失效不依赖 headRevision（删楼嫁接、降级、purge 等路径会原地改帧而不改 headRevision），
 * 而是对回放实际消费的输入做内容指纹：最后一个 full checkpoint 起的全部帧（含楼层位置与
 * aiFloor，排除回放不读取的纪要向量镜像）、过渡根、当前模板 header-only 结构映射。
 * 任一输入变化即视为未命中；回放前后指纹不一致则放弃写入，绝不缓存混合态。
 *
 * 只缓存严格 full_checkpoint、无 compatibility repair、无收敛要求的结果；含 table_edit_dsl
 * 的历史依赖运行时指导表/种子行等全局状态，不进入缓存。副作用调用的 schedule 写入在冷回放
 * 时逐条记录，命中时按同一覆盖语义重放。命中与写入都深克隆，不共享可变引用。
 */
interface LiveReplayCacheEntry_ACU {
  chatIdentity: string;
  inputFingerprint: string;
  data: TableDataObject_ACU;
  baseKind: TableReplayBaseKindV2_ACU;
  identityMerges?: SheetIdentityRemap_ACU[];
  scheduleWrites: ReplayScheduleWrites_ACU;
}

const LIVE_REPLAY_CACHE_MAX_ENTRIES_ACU = 4;
const liveReplayCache_ACU = new Map<string, LiveReplayCacheEntry_ACU>();

function buildLiveReplayCacheKey_ACU(
  chat: any[],
  isolationKey: string,
  options: LoadTableStateFromFramesV2Options_ACU,
): string | null {
  if (!Array.isArray(chat) || chat.length === 0) return null;
  if (chat !== getChatArray_ACU()) return null;
  if (options.replayEvidence) return null;
  if (Array.isArray(options.captureBoundaries) && options.captureBoundaries.length > 0) return null;
  if (options.captureSink) return null;
  if (typeof options.onEntryApplied === 'function') return null;
  if (options.sqliteTextHydrationModeOverride) return null;
  if (options.templateSnapshotOverride !== undefined) return null;
  if (options.skipSnapshotCache) return null;
  return [
    'live',
    getChatReplayIdentity_ACU(chat),
    'iso', isolationKey,
    'max', options.maxMessageIndex ?? 'latest',
    buildReplayOptionsFingerprint_ACU(options),
    'recovery', options.throwOnRecoveryRequired ? 1 : 0,
  ].join('|');
}

interface ReplayCacheHasher_ACU {
  update(text: string): void;
  digest(): string;
}

/** 两路独立 32 位乘法散列 + 总长度，增量喂入，避免拼接出整份大字符串。 */
function createReplayCacheHasher_ACU(): ReplayCacheHasher_ACU {
  let h1 = 0x811c9dc5;
  let h2 = 0x9747b28c;
  let length = 0;
  return {
    update(text: string): void {
      for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);
        h1 = Math.imul(h1 ^ code, 16777619);
        h2 = Math.imul(h2 ^ code, 2654435761);
        h2 = (h2 << 13) | (h2 >>> 19);
      }
      length += text.length;
    },
    digest(): string {
      return `${length.toString(36)}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
    },
  };
}

function omitVectorMirrorReplacer_ACU(key: string, value: unknown): unknown {
  return key === 'summaryVectorIndexFrame' ? undefined : value;
}

function hashReplayCacheText_ACU(text: string): string {
  const hasher = createReplayCacheHasher_ACU();
  hasher.update(text);
  return hasher.digest();
}

function frameHasTableEditDslOperation_ACU(frame: TableStorageFrameV2_ACU): boolean {
  const rawEntries = (frame as { logEntries?: unknown }).logEntries;
  const entries = Array.isArray(rawEntries)
    ? rawEntries
    : (rawEntries && typeof rawEntries === 'object' ? [rawEntries] : []);
  return entries.some((entry: any) => Array.isArray(entry?.operations)
    && entry.operations.some((operation: any) => operation?.kind === 'table_edit_dsl'));
}

function serializeReplayStructureMapping_ACU(snapshot: TableDataObject_ACU | null): string {
  return snapshot ? JSON.stringify(snapshot) : 'none';
}

/**
 * 回放输入指纹。根选择与过渡根判定与 loadTableStateFromFramesV2DetailedCore_ACU 一致；
 * 结果不会是严格 full_checkpoint 基（无 full 根、过渡根接管）或依赖全局 DSL 状态时返回 null。
 */
function buildLiveReplayCacheInputFingerprint_ACU(
  chat: any[],
  isolationKey: string,
  maxMessageIndex: number | undefined,
  structureSerialized: string,
): string | null {
  const frameRefs = getV2FrameRefs_ACU(chat, isolationKey)
    .filter(ref => maxMessageIndex === undefined || ref.messageIndex <= maxMessageIndex);
  let rootPosition = -1;
  for (let index = frameRefs.length - 1; index >= 0; index -= 1) {
    if (frameRefs[index].frame.checkpoint?.kind === 'full') {
      rootPosition = index;
      break;
    }
  }
  if (rootPosition < 0) return null;
  const root = frameRefs[rootPosition];
  const transition = findLatestTransitionCheckpoint_ACU(chat, isolationKey, maxMessageIndex);
  if (transition && root.messageIndex <= transition.checkpoint.cutoff.messageIndex) return null;
  const hasher = createReplayCacheHasher_ACU();
  hasher.update(`v1|max=${maxMessageIndex ?? 'latest'}|struct=`);
  hasher.update(structureSerialized);
  hasher.update('|transition=');
  hasher.update(transition ? JSON.stringify(transition) : 'none');
  for (let index = rootPosition; index < frameRefs.length; index += 1) {
    const ref = frameRefs[index];
    if (frameHasTableEditDslOperation_ACU(ref.frame)) return null;
    const serialized = JSON.stringify(ref.frame, omitVectorMirrorReplacer_ACU);
    if (typeof serialized !== 'string') return null;
    hasher.update(`|frame@${ref.messageIndex}/${ref.aiFloor}:`);
    hasher.update(serialized);
  }
  return hasher.digest();
}

function readLiveReplayCacheEntry_ACU(key: string, inputFingerprint: string): LiveReplayCacheEntry_ACU | null {
  const entry = liveReplayCache_ACU.get(key);
  if (!entry) return null;
  if (entry.inputFingerprint !== inputFingerprint) {
    liveReplayCache_ACU.delete(key);
    return null;
  }
  // LRU：命中后移到队尾。
  liveReplayCache_ACU.delete(key);
  liveReplayCache_ACU.set(key, entry);
  return entry;
}

function storeLiveReplayCacheEntry_ACU(
  key: string,
  chatIdentity: string,
  inputFingerprint: string,
  result: TableReplayResultV2_ACU,
  scheduleWrites: ReplayScheduleWrites_ACU,
): void {
  // 只保留当前聊天的条目：切换聊天后旧聊天的结果不再可能命中，立即释放。
  for (const [existingKey, entry] of liveReplayCache_ACU) {
    if (entry.chatIdentity !== chatIdentity) liveReplayCache_ACU.delete(existingKey);
  }
  liveReplayCache_ACU.delete(key);
  liveReplayCache_ACU.set(key, {
    chatIdentity,
    inputFingerprint,
    data: deepClone_ACU(result.data),
    baseKind: result.baseKind,
    ...(result.identityMerges?.length ? { identityMerges: deepClone_ACU(result.identityMerges) } : {}),
    scheduleWrites: new Map(scheduleWrites),
  });
  while (liveReplayCache_ACU.size > LIVE_REPLAY_CACHE_MAX_ENTRIES_ACU) {
    const oldestKey = liveReplayCache_ACU.keys().next().value;
    if (oldestKey === undefined) break;
    liveReplayCache_ACU.delete(oldestKey);
  }
}

/**
 * 最新回放快照（仅内存，不持久化）。
 *
 * 严格 full_checkpoint 回放在「目标范围内倒数第二个帧」处理完毕时截取完整 state，下一次回放
 * （含写前回放、写时严格探针、合并刷新）只需从该帧之后续放，不再从 checkpoint 整链回放。
 * 最后一个帧（通常是正在写入的楼层）始终整帧重放，不做帧内部分续放。
 *
 * 复用条件：隔离键、外部改动代次、模板结构指纹一致；回放根仍是同一个 full checkpoint 帧；
 * 根到快照边界之间的每一帧楼层位置、aiFloor、帧对象一致，且帧内容指纹（排除回放不读取的
 * 纪要向量镜像）与该帧被回放消费时一致，原地改帧即不命中。候选聊天与宿主聊天共享未改动的
 * 帧对象，因而写时严格探针也能命中。只截取无兼容修补、无同名表身份归并、无过渡根、
 * 前缀不含 table_edit_dsl 的严格结果；续放抛错时由调用方回退冷回放。
 */
interface ReplaySnapshotFrame_ACU {
  messageIndex: number;
  aiFloor: number;
  frame: TableStorageFrameV2_ACU;
  /** 帧被回放消费时的内容指纹；无法序列化时为 null，所在前缀不截取快照。 */
  contentDigest: string | null;
}

interface LatestReplaySnapshot_ACU {
  isolationKey: string;
  generation: number;
  templateFingerprint: string;
  aliasContextEnabled: boolean;
  rootMessageIndex: number;
  boundaryMessageIndex: number;
  prefix: ReplaySnapshotFrame_ACU[];
  data: TableDataObject_ACU;
  scheduleWrites: ReplayScheduleWrites_ACU;
}

interface ReplaySnapshotRun_ACU {
  allowContinue: boolean;
  /** 本次回放实际续放的快照；续放抛错时调用方据此丢弃快照并冷回放。 */
  continuedFrom: LatestReplaySnapshot_ACU | null;
}

const LATEST_REPLAY_SNAPSHOT_MAX_ENTRIES_ACU = 3;
let latestReplaySnapshots_ACU: LatestReplaySnapshot_ACU[] = [];

/** 帧内容指纹：与 live 缓存相同的序列化口径，排除回放不读取的纪要向量镜像。 */
function computeReplayFrameContentDigest_ACU(frame: TableStorageFrameV2_ACU): string | null {
  try {
    const serialized = JSON.stringify(frame, omitVectorMirrorReplacer_ACU);
    return typeof serialized === 'string' ? hashReplayCacheText_ACU(serialized) : null;
  } catch {
    return null;
  }
}

function captureReplaySnapshotFrame_ACU(ref: V2FrameRef_ACU): ReplaySnapshotFrame_ACU {
  return {
    messageIndex: ref.messageIndex,
    aiFloor: ref.aiFloor,
    frame: ref.frame,
    contentDigest: computeReplayFrameContentDigest_ACU(ref.frame),
  };
}

/** 先逐帧比对位置与帧对象（廉价），全部一致后才重算内容指纹；同一次匹配内按帧对象复用指纹。 */
function replaySnapshotPrefixMatches_ACU(
  prefix: ReplaySnapshotFrame_ACU[],
  frameRefs: V2FrameRef_ACU[],
  rootPosition: number,
  digestCache: Map<TableStorageFrameV2_ACU, string | null>,
): boolean {
  for (let offset = 0; offset < prefix.length; offset += 1) {
    const recorded = prefix[offset];
    const ref = frameRefs[rootPosition + offset];
    if (!ref || ref.messageIndex !== recorded.messageIndex || ref.aiFloor !== recorded.aiFloor
      || ref.frame !== recorded.frame || recorded.contentDigest === null) {
      return false;
    }
  }
  for (const recorded of prefix) {
    let digest = digestCache.get(recorded.frame);
    if (digest === undefined) {
      digest = computeReplayFrameContentDigest_ACU(recorded.frame);
      digestCache.set(recorded.frame, digest);
    }
    if (digest !== recorded.contentDigest) return false;
  }
  return true;
}

function matchLatestReplaySnapshot_ACU(
  frameRefs: V2FrameRef_ACU[],
  checkpointRef: V2FrameRef_ACU,
  isolationKey: string,
  templateFingerprint: string,
  generation: number,
  aliasContextEnabled: boolean,
): LatestReplaySnapshot_ACU | null {
  const rootPosition = frameRefs.indexOf(checkpointRef);
  if (rootPosition < 0) return null;
  const candidates = latestReplaySnapshots_ACU
    .filter(snapshot => snapshot.isolationKey === isolationKey
      && snapshot.generation === generation
      && snapshot.templateFingerprint === templateFingerprint
      && snapshot.aliasContextEnabled === aliasContextEnabled
      && snapshot.rootMessageIndex === checkpointRef.messageIndex)
    .sort((left, right) => right.boundaryMessageIndex - left.boundaryMessageIndex);
  const digestCache = new Map<TableStorageFrameV2_ACU, string | null>();
  return candidates.find(snapshot => replaySnapshotPrefixMatches_ACU(snapshot.prefix, frameRefs, rootPosition, digestCache))
    ?? null;
}

function storeLatestReplaySnapshot_ACU(snapshot: LatestReplaySnapshot_ACU): void {
  latestReplaySnapshots_ACU = latestReplaySnapshots_ACU.filter(existing => existing.isolationKey !== snapshot.isolationKey
    || (existing.generation === snapshot.generation && existing.boundaryMessageIndex !== snapshot.boundaryMessageIndex));
  latestReplaySnapshots_ACU.push(snapshot);
  while (latestReplaySnapshots_ACU.length > LATEST_REPLAY_SNAPSHOT_MAX_ENTRIES_ACU) latestReplaySnapshots_ACU.shift();
}

function discardLatestReplaySnapshot_ACU(snapshot: LatestReplaySnapshot_ACU): void {
  latestReplaySnapshots_ACU = latestReplaySnapshots_ACU.filter(existing => existing !== snapshot);
}

// 表格写入 / 向量镜像写入自身保存成功后：把保存前截取的快照改记到新代次。
// 帧对象与内容指纹仍逐帧校验，写入替换或原地改写过的帧不会命中。
registerOwnTableSaveListener_ACU((before, after) => {
  for (const snapshot of latestReplaySnapshots_ACU) {
    if (snapshot.generation === before) snapshot.generation = after;
  }
});

/** 清空宿主当前聊天回放缓存（测试隔离与诊断用；正确性不依赖主动清理）。 */
export function clearLiveReplayCache_ACU(): void {
  liveReplayCache_ACU.clear();
  progressIdentityBatch_ACU = undefined;
  latestReplaySnapshots_ACU = [];
}



export type TableScheduleSummaryV2_ACU = NonNullable<TableCheckpointV2_ACU['scheduleSummary']>;

export type TableReplayBaseKindV2_ACU =
  | 'full_checkpoint'
  | 'replacement_anchor'
  | 'temporary_template_baseline'
  | 'spv79_transition_checkpoint'
  /** 从持久化的通用兼容过渡根（compatTransitionCheckpoint）起算的严格回放。 */
  | 'compat_transition_checkpoint'
  /** 严格回放失败后由 Tier-1 宽容回放直接产出的可用结果（未固化）。 */
  | 'compat_tolerant_replay';

export interface TableReplayCompatibilityRepairV2_ACU {
  kind: 'temporary_sheet_anchor';
  /**
   * `provisional` means this replay reconstructed a usable state from an
   * external template and can be converged by a verified checkpoint. Missing
   * severity is deliberately interpreted as structural by consumers: old
   * persisted diagnostics must never become less strict merely by upgrading.
   */
  severity?: 'provisional' | 'structural';
  sheetKey: string;
  messageIndex: number;
  seq: number;
  operationIndex: number;
  templateFingerprint: string;
  reason: 'missing_at_operation';
}

export function hasStructuralReplayCompatibilityRepairs_ACU(
  repairs: readonly TableReplayCompatibilityRepairV2_ACU[] | null | undefined,
): boolean {
  return Boolean(repairs?.some(repair => repair.severity !== 'provisional'));
}

/**
 * 列身份重绑诊断（Phase 4b）。
 *
 * 刻意**不进** `compatibilityRepairs`：全仓约 18 处直接用
 * `compatibilityRepairs?.length` 作为「拒绝写入 / 拒绝切模板 / 拒绝追平锚点 /
 * blocked_checkpoint_convergence」的硬阻塞条件（storage-frame-v2-persist.ts:492、
 * :529、:634、:1277、:2011、:2041、:2590、:3535、:3914；chat-service.ts:886、:905、
 * :1572、:1625、:2542；mixed-storage-decision.ts:238、:247；
 * manual-catch-up-provisional-bridge.ts:566、:682、:768），这些点绕过了
 * `hasStructuralReplayCompatibilityRepairs_ACU` 的 provisional 过滤，因此
 * `severity: 'provisional'` 在那里不起作用。
 *
 * 列重绑同样是确定性映射：同一份 frame + 同一份 schema 每次回放结果相同，不依赖
 * 任何临时构造，也没有需要 checkpoint 固化的状态。它只写稳定日志，不驱动收敛，
 * 更不向 replay 结果暴露会被调用方误当作持久化状态的诊断字段。
 */
/**
 * Tier-1 兼容宽容回放结果的诊断载体（仅 baseKind='compat_tolerant_replay' 携带）。
 *
 * 与 compatibilityRepairs（temporary_sheet_anchor 模型，含 sheetKey/seq/
 * templateFingerprint 定位）不同，宽容态的容忍项是逐类计数/明细（见
 * LegacyToleranceReport_ACU），无法映射成单个补锚 repair；刻意不写入
 * compatibilityRepairs，避免既有 `compatibilityRepairs?.length` 门闸把宽容态
 * 误判为「可收敛的临时补锚」（Phase 4b 注释的同一约束）。
 */
export interface LegacyToleranceDiagnosis_ACU {
  tolerances: string[];
  strictError: string;
  /**
   * 严格回放失败的 operation 定位（仅 operation 级失败时存在）。兼容过渡根固化据此把
   * 根锚在失败楼层，让该楼层及其后的 bounded 回放都能从严格快路径起算。
   */
  strictFailure?: V2ReplayOperationFailurePoint_ACU;
  /**
   * 两代 sheetKey 身份归并明细（fromKey→toKey、覆盖/并入行数）。归并按 key 优先级
   * 选赢家、不做列身份转换，因此这里是「兼容读副本发生了什么」的证据，供恢复诊断
   * 与身份归一化恢复（F3）消费，不是可直接持久化的映射。
   */
  identityRemaps: SheetIdentityRemap_ACU[];
}

export interface TableReplayResultV2_ACU {
  data: TableDataObject_ACU;
  baseKind: TableReplayBaseKindV2_ACU;
  compatibilityRepairs?: TableReplayCompatibilityRepairV2_ACU[];
  /**
   * 原义「回放依赖临时补锚，需 checkpoint 收敛」；扩展后同时覆盖 Tier-1 兼容
   * 宽容回放结果（compat_tolerant_replay，此时无 compatibilityRepairs）。统一
   * 语义：「该结果不是严格可写历史的证据」。读路径仍可消费 data 做只读展示；
   * 全部写路径门闸（persist 单写/批量/模板提交、追平预检与终态验证、边界提交、
   * 可视化保存、模板切换）遇到 true 必须 fail-closed 或走显式收敛，不得把
   * data 当作严格回放基底。
   */
  requiresCheckpointConvergence?: boolean;
  /** 阶段 A 观测：单次回放的纯数值安全指标（可选，兼容既有调用方）。 */
  metrics?: TableReplayMetricsV2_ACU;
  /** 仅 compat_tolerant_replay 携带：容忍项明细与严格失败原因（诊断用，不落盘）。 */
  legacyToleranceDiagnosis?: LegacyToleranceDiagnosis_ACU;
  /**
   * 严格回放期间发生的同名 sheetKey 身份归并（模板演进：同一张表在旧历史与新模板
   * 中持有不同 key）。这是**正常严格语义**的一部分——结果仍是严格可写历史，不设
   * requiresCheckpointConvergence；字段仅供诊断/UI 展示归并明细与冲突行。
   */
  identityMerges?: SheetIdentityRemap_ACU[];
  /** 阶段 H：本次调用实际捕获到的 boundary 消息索引（前向捕获命中时设置）。 */
  capturedBoundary?: number;
}

/**
 * Tier-1 兼容回放的容忍命中报告。每一项对应 spv7.9 读取器语义中一个与
 * canonical 严格语义不同的行为；计数供日志与过渡根固化 provenance 使用。
 */
export interface LegacyToleranceReport_ACU {
  /** 帧内 logEntries 按 seq 重排且与物理顺序不同的帧数。 */
  outOfOrderSeqSorted: number;
  /** legacy meta_update.sourceData.ddl 按 7.9 Object.assign 语义应用的次数。 */
  legacyMetaUpdateDdlApplied: number;
  /** 被跳过的未知 operation kind（7.9 行为：跳过 + warn）。 */
  unknownOperationKindsSkipped: string[];
  /** row_upsert 宽松语义（找到即替换、找不到 push）命中的次数。 */
  lenientRowUpserts: number;
  /** table_edit_dsl insertRow 使用旧行号算法 String(content.length) 的次数。 */
  legacyDslRowIdAllocations: number;
  /** 两代 sheetKey 身份归并记录。 */
  identityRemaps: SheetIdentityRemap_ACU[];
}

export function createLegacyToleranceReport_ACU(): LegacyToleranceReport_ACU {
  return {
    outOfOrderSeqSorted: 0,
    legacyMetaUpdateDdlApplied: 0,
    unknownOperationKindsSkipped: [],
    lenientRowUpserts: 0,
    legacyDslRowIdAllocations: 0,
    identityRemaps: [],
  };
}

/** 报告 → 命中容忍项代码列表（去重），用于日志与 compat 过渡根的 tolerances 字段。 */
export function summarizeLegacyToleranceReport_ACU(report: LegacyToleranceReport_ACU): string[] {
  const codes: string[] = [];
  if (report.outOfOrderSeqSorted > 0) codes.push(`out_of_order_seq:${report.outOfOrderSeqSorted}`);
  if (report.legacyMetaUpdateDdlApplied > 0) codes.push(`legacy_meta_update_ddl:${report.legacyMetaUpdateDdlApplied}`);
  if (report.unknownOperationKindsSkipped.length > 0) {
    codes.push(`unknown_operation_kind_skipped:${report.unknownOperationKindsSkipped.length}`);
  }
  if (report.lenientRowUpserts > 0) codes.push(`lenient_row_upsert:${report.lenientRowUpserts}`);
  if (report.legacyDslRowIdAllocations > 0) codes.push(`legacy_dsl_row_id:${report.legacyDslRowIdAllocations}`);
  if (report.identityRemaps.length > 0) codes.push(`sheet_identity_remap:${report.identityRemaps.length}`);
  codes.push('legacy_duplicate_row_ids');
  return codes;
}

export interface LoadTableStateFromFramesV2Options_ACU {
  maxMessageIndex?: number;
  updateRuntimeState?: boolean;
  /** 保存前候选回放专用：跳过最新回放快照缓存与实时回放缓存的读写，避免污染真实聊天缓存。 */
  skipSnapshotCache?: boolean;
  /**
   * 仅内存的模板覆盖（仅供 updateRuntimeState:false 的保存前候选回放使用）：
   * 回放直接使用即将写入的新模板口径推导 headerOnlyTemplate，跳过所有缓存读写，
   * 绝不影响正常读取或写入聊天。
   */
  templateSnapshotOverride?: unknown;
  throwOnRecoveryRequired?: boolean;
  /**
   * 默认关闭，保留无锚点 artifacts 返回 null 的 fail-closed 契约。
   * 开启后只允许从有效模板建立 header-only 临时基线，且仍拒绝孤立 data_replace。
   * 写入编排器应同时开启 throwOnRecoveryRequired，避免把待确认恢复误当成空表。
   */
  allowTemporaryTemplateBaseline?: boolean;
  /** apply 仅在明确 sql_sheet_batch.sheetKey 缺失时使用同 key 模板表做内存临时补锚。 */
  compatibilityMode?: 'apply' | 'disabled';
  /**
   * 兼容宽容回放命中宿主当前聊天时是否调度后台固化（默认 'schedule'）。
   * 恢复诊断等纯读取诊断用 'skip'：诊断不得隐式改历史，也避免与自己随后生成的固化 plan 竞争。
   */
  backgroundFixation?: 'schedule' | 'skip';
  performanceRunId?: string;
  performanceParentSpanId?: string;
  /**
   * 阶段 B2：单轮 replay alias registry 复用（默认开启；显式 false 关闭，
   * 供冷基线测试与紧急回滚）。同一 stateEpoch 内的连续 DML SQL 复用表/列
   * alias registry，结构事件（data_replace / sheet checkpoint / schema migrate /
   * sheet_replace / meta_update / table_edit_dsl / temporary anchor / legacy patch
   * 的 sheet_replace/meta_update）使 epoch 递增并失效缓存。
   */
  enableAliasContext?: boolean;
  /**
   * 阶段 E：单次 v2-replay 的仅内存复用证据（可选）。传入时，本调用在满足
   * validateV2ReplayEvidenceFresh_ACU 全部条件后直接复用上次 replay 结果；
   * 不满足或未传入 = 照常冷 replay（fail-open）。只有满足严格条件（full_checkpoint
   * 基、无结构 repair、同 chat 引用、同 boundary、updateRuntimeState:false）的
   * 成功结果才会写入 evidence。绝不持久化。
   */
  replayEvidence?: import('./v2-replay-session').V2ReplayEvidence_ACU | null;
  /**
   * 阶段 I：只读 replay 的取消信号（可选）。
   *
   * 仅在 `updateRuntimeState === false` 时生效：副作用路径会改写全局 schedule
   * state，中途抛出会留下半完成的 mutation，因此不接受取消。取消只在 frame/entry
   * 边界、replay state 完整时检查，绝不在单条 SQLite batch 或事务半执行状态中断。
   *
   * 命中取消时抛 V2ReplayAbortedError_ACU，调用方须据此区分「用户取消/切聊天」与
   * 「回放真的失败」，并且不得让被取消的旧结果覆盖新聊天状态。
   */
  signal?: AbortSignal;
  /**
   * 阶段 I：受控主线程让步预算（毫秒，可选）。
   *
   * 仅在 `updateRuntimeState === false` 时生效：副作用路径（replayEventForState_ACU /
   * replayCheckpointSchedule_ACU）改写全局 schedule state，中途让出会引入重入窗口，
   * 比不让出更危险，因此不接受 yield。
   *
   * 语义：自上次让出起累计处理超过该预算后，在 frame/entry 边界（replay state 完整、
   * 未处于单条 SQLite batch 或事务半执行状态）让出事件循环一次。建议 8～16ms；
   * 未传 = 不让出（与基线行为完全一致）。恢复后由同一边界的取消检查复查 signal。
   */
  yieldBudgetMs?: number;
  /**
   * 阶段 H：多 boundary 前向捕获（可选）。
   *
   * 传入严格递增的消息索引数组时，本次调用在 frame 循环中按消息顺序推进，
   * 每当 frameRefs 的消息索引命中该数组就导出一份独立快照，连续 SQL 仍在同一运行时执行，
   * 返回 Map<boundary, TableReplayResultV2_ACU>。
   *
   * 只对「所有 boundary 共享同一起算 full checkpoint」的场景生效：此时从同一
   * checkpoint 起算、沿 frame 顺序推进到各 boundary，语义与「分别冷 replay 到
   * 每个 boundary」完全一致（同一 state/aliasContext/runtime 生命周期，alias
   * registry 推导不丢）。任何 boundary 起算 checkpoint 不同（跨 checkpoint 段）
   * 时，本选项被忽略，调用方应回退逐次冷 replay。
   *
   * 仅在 updateRuntimeState:false 的只读路径生效。
   */
  captureBoundaries?: number[];
  /**
   * 阶段 H：前向捕获结果写入的目标容器（可选）。
   *
   * 与 captureBoundaries 配合，core 在每个命中 boundary 处复制当前
   * 快照后写入此 Map（key=boundary 消息索引）。仅 updateRuntimeState:false 生效。
   * 未传入时 core 使用内部临时 Map（快照随调用结束丢弃，等价于无 capture 消费方，
   * 零额外成本）。外层多 boundary API 必须传入才能读回各 boundary 快照。
   */
  captureSink?: Map<number, TableReplayResultV2_ACU>;
  /**
   * entry 粒度只读观察回调（可选）。
   *
   * 每条 table entry 的 operations / patches 应用完毕、replay state 完整（未处于
   * 单条 SQLite batch 或事务半执行状态）时调用一次。回调通过 context.readSheet
   * 按 sheetKey 读取单表深克隆。同一回调只在首次读取时导出当前 SQL 状态，
   * 导出后仍在原运行时执行后续 SQL。
   *
   * 仅在 updateRuntimeState:false（只读路径）允许；副作用路径传入直接抛错。
   * 传入回调的调用与 replayEvidence 复用、in-flight 去重严格互斥：命中复用会跳过
   * core 导致回调一次都不触发；共享 core 只会触发启动方的回调。
   *
   * 被 transition cutoff / replacement anchor 整条跳过的 entry 不触发回调。
   */
  onEntryApplied?: (context: V2ReplayEntryAppliedContext_ACU) => void | Promise<void>;
  /**
   * 仅限只读预检（updateRuntimeState:false）：强制覆盖 SQLite 快照加载的 TEXT 保留策略，
   * 不改写原档且绕过缓存/快照续放，供升级前差异预检使用。
   */
  sqliteTextHydrationModeOverride?: SqliteTextHydrationMode_ACU;
}

/** onEntryApplied 回调上下文。 */
export interface V2ReplayEntryAppliedContext_ACU {
  messageIndex: number;
  aiFloor: number;
  entry: TableMutationLogEntryV2_ACU;
  /**
   * 读取当前 replay state 中的单表（经同名 sheetKey 身份重定向），返回深克隆；
   * 该表不存在返回 null。
   */
  readSheet: (sheetKey: string) => Promise<Sheet_ACU | null>;
}

/**
 * 阶段 I：只读 replay 被 AbortSignal 取消时抛出的专用错误。
 *
 * 独立类型而非裸 Error：调用方必须能把取消与真实失败区分开——前者不应触发 V2 恢复
 * 流程、不应记为回放故障。消息刻意不含 `duplicate_row_id`，因此不会被
 * loadTableStateFromFramesV2Detailed_ACU 的 SPv7.9 过渡 checkpoint 分支误捕
 * （那条分支会写持久化数据，绝不能由取消触发）。
 */
export class V2ReplayAbortedError_ACU extends Error {
  readonly code = 'v2_replay_aborted';
  constructor(message = '[V2 Replay] 回放已取消。') {
    super(message);
    this.name = 'V2ReplayAbortedError_ACU';
  }
}

/** 严格回放在某个 operation 上失败的定位信息（用于把兼容过渡根锚在失败楼层）。 */
export interface V2ReplayOperationFailurePoint_ACU {
  messageIndex: number;
  seq: number;
  operationIndex: number;
  kind: string;
}

/**
 * 回放 SQL 来自历史聊天，INSERT/UPDATE 的 VALUES 是用户剧情数据，不得进入错误文本（日志 / UI）。
 * 保留「第 N 条语句失败: <语句摘要> → <SQLite 错误>」结构，下游按该格式解析序号与错误的逻辑不受影响。
 */
export function redactReplaySqlFailureMessage_ACU(message: string): string {
  const failure = /^([\s\S]*?第 \d+ 条语句失败:\s*)([\s\S]*)\s→\s([\s\S]+)$/.exec(message);
  if (!failure) return message;
  const [, prefix, statement, sqliteError] = failure;
  const head = /^\s*(INSERT\s+(?:OR\s+[A-Za-z]+\s+)?INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+[A-Za-z]+)?|DELETE\s+FROM|CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?|ALTER\s+TABLE|DROP\s+TABLE(?:\s+IF\s+EXISTS)?)\s+("(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|[^\s(,;]+)/i.exec(statement);
  const summary = head
    ? `${head[1].replace(/\s+/g, ' ').toUpperCase()} ${head[2]}`
    : /^\s*WITH\b/i.test(statement) ? 'WITH …' : 'SQL 语句';
  return `${prefix}${summary} → ${sqliteError}`;
}

/**
 * log-buffer 与 console 会连同 cause 一起序列化；SQL 失败的 cause 携带完整 VALUES，
 * 必须换成同名、同 code 的脱敏副本。其他 cause（非 SQL 失败）保持原对象不变。
 */
function redactReplaySqlFailureCause_ACU(cause: unknown): unknown {
  if (!(cause instanceof Error)) return cause;
  const redacted = redactReplaySqlFailureMessage_ACU(cause.message);
  if (redacted === cause.message) return cause;
  const sanitized = new Error(redacted);
  sanitized.name = cause.name;
  const code = (cause as { code?: unknown }).code;
  if (code !== undefined) Object.defineProperty(sanitized, 'code', { value: code, enumerable: false });
  return sanitized;
}

const legacyPatchFailurePointByError_ACU = new WeakMap<object, V2ReplayOperationFailurePoint_ACU>();

export function getLegacyPatchReplayFailurePoint_ACU(error: unknown): V2ReplayOperationFailurePoint_ACU | null {
  if (!error || (typeof error !== 'object' && typeof error !== 'function')) return null;
  return legacyPatchFailurePointByError_ACU.get(error) ?? null;
}

/**
 * 严格回放 operation 级失败。message 与历史字符串格式完全一致（日志/测试/错误提示
 * 均按该格式匹配），额外携带结构化定位字段，供固化与恢复直接消费而不必解析字符串。
 */
export class V2ReplayOperationError_ACU extends Error implements V2ReplayOperationFailurePoint_ACU {
  readonly code = 'v2_replay_operation_failed';
  readonly messageIndex: number;
  readonly seq: number;
  readonly operationIndex: number;
  readonly kind: string;
  readonly cause: unknown;
  constructor(point: V2ReplayOperationFailurePoint_ACU, cause: unknown) {
    const causeMessage = cause instanceof Error ? cause.message : String(cause);
    super(`[V2 Replay] operation failed: messageIndex=${point.messageIndex}, seq=${point.seq}, operationIndex=${point.operationIndex}, kind=${point.kind}: ${redactReplaySqlFailureMessage_ACU(causeMessage)}`);
    this.name = 'V2ReplayOperationError_ACU';
    this.messageIndex = point.messageIndex;
    this.seq = point.seq;
    this.operationIndex = point.operationIndex;
    this.kind = point.kind;
    this.cause = redactReplaySqlFailureCause_ACU(cause);
  }
}

/**
 * 写路径拒绝「兼容只读态」历史时的统一关键短语。所有写门闸（persist 单写/批量、
 * merge base、追平预检/终态验证、runtime-only flush、模板提交）的拒绝文案都包含它；
 * isCompatReadonlyWriteRejection_ACU 据此识别该类失败以触发「先固化、再重试提交」。
 */
export const V2_COMPAT_READONLY_MARKER_ACU = '仅可经兼容宽容回放读出';

export function buildCompatReadonlyWriteRejectionMessage_ACU(
  scope: string,
  replay: Pick<TableReplayResultV2_ACU, 'legacyToleranceDiagnosis'> | null | undefined,
  extra?: string,
): string {
  const strictError = replay?.legacyToleranceDiagnosis?.strictError || '未知错误';
  const suffix = extra ? `；${extra}` : '';
  return `${scope}检测到聊天历史${V2_COMPAT_READONLY_MARKER_ACU}（严格回放失败：${strictError}），不能继续写入${suffix}；请通过手动追平或切换模板在当前操作处完成修复（自动填表不会自动改写历史），或先到「数据管理」页导出原始数据帧备份。`;
}

export function isCompatReadonlyWriteRejection_ACU(error: unknown): boolean {
  const message = error instanceof Error ? error.message : (typeof error === 'string' ? error : '');
  return message.includes(V2_COMPAT_READONLY_MARKER_ACU);
}

/**
 * 写时严格探针的拒绝标记：本次增量叠加到目标楼层历史上不能严格回放。
 * 与兼容只读门闸不同，这类拒绝是"这份增量"的问题（历史未被写坏），调用方可按模型错误重试。
 */
export const V2_WRITE_GUARD_MARKER_ACU = '写入时基底与回放基底不一致';

export function buildAppendedOperationsWriteRejectionMessage_ACU(detail: string): string {
  return `V2 写入被拒绝：本次增量与聊天历史回放状态不一致（${V2_WRITE_GUARD_MARKER_ACU}），已阻止写出不可严格回放的历史：${detail}`;
}

export function isAppendedOperationsWriteRejection_ACU(error: unknown): boolean {
  const message = error instanceof Error ? error.message : (typeof error === 'string' ? error : '');
  return message.includes(V2_WRITE_GUARD_MARKER_ACU);
}

/**
 * 检查聊天中是否存在位于 targetMessageIndex 之后的实质 V2 状态/结构变更帧。
 * 用于识别「向早期楼层写入」场景（例如追平/回填早于后续 schema 迁移或后续数据帧的楼层），
 * 避免拿最新楼层的 live SQLite runtime 基底/schema 去生成或执行早期楼层增量。
 */
export function hasV2StateMutationsAfterMessageIndex_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
  targetMessageIndex: number,
): boolean {
  if (!Array.isArray(chat) || !Number.isInteger(targetMessageIndex) || targetMessageIndex < 0) return false;
  for (let index = targetMessageIndex + 1; index < chat.length; index += 1) {
    const tagData = readIsolatedTagData_ACU(chat[index], isolationKey);
    if (!isV2TagData_ACU(tagData)) continue;
    const frame = (tagData as any).storageFrame as TableStorageFrameV2_ACU | undefined;
    if (frameHasTableStateMutationsV2_ACU(frame)) return true;
  }
  return false;
}

/**
 * 单次 v2-replay 的纯数值安全指标（阶段 A 观测）。
 *
 * 只允许有限整数计数，绝不记录 SQL 文本、表名、角色内容、单元格、DDL 原文或
 * 聊天标识。仅在同一调用链内存活，由 loadTableStateFromFramesV2DetailedCore_ACU
 * 创建并在 perf span 结束时上报，不写入模块全局或跨请求复用。
 */
export interface TableReplayMetricsV2_ACU {
  frameCount: number;
  logEntryCount: number;
  operationCount: number;
  sqlOperationCount: number;
  columnRebindCount: number;
  tableAliasBuildCount: number;
  columnAliasBuildCount: number;
  aliasInvalidateCount: number;
  /** 表/列 alias registry 命中已缓存 registry 的次数（与 build 次数互补）。 */
  aliasCacheHitCount: number;
  sqliteHydrateCount: number;
  sqliteMaterializeCount: number;
  /** evidence 复用命中次数（整轮冷回放被跳过）。单次调用最多 1。 */
  replayReuseCount: number;
  /** 传入了 evidence 但判定失配、回退冷回放的次数。单次调用最多 1。 */
  replayReuseFallbackCount: number;
  /** 阶段 G2：本次结果与并发/紧邻的同 key 调用共享（in-flight 去重命中）。单次调用最多 1。 */
  replayShareCount: number;
  /** 阶段 I：本调用实际让出事件循环的次数（时间预算耗尽才 +1）。 */
  yieldCount: number;
}

export function createReplayMetrics_ACU(): TableReplayMetricsV2_ACU {
  return {
    frameCount: 0,
    logEntryCount: 0,
    operationCount: 0,
    sqlOperationCount: 0,
    columnRebindCount: 0,
    tableAliasBuildCount: 0,
    columnAliasBuildCount: 0,
    aliasInvalidateCount: 0,
    aliasCacheHitCount: 0,
    sqliteHydrateCount: 0,
    sqliteMaterializeCount: 0,
    replayReuseCount: 0,
    replayReuseFallbackCount: 0,
    replayShareCount: 0,
    yieldCount: 0,
  };
}

/**
 * 阶段 B：单轮 replay 的 alias registry 复用上下文（纯计算，非缓存）。
 *
 * 只在一次 `loadTableStateFromFramesV2DetailedCore_ACU` 调用内存活，绝不写入
 * 模块全局或跨请求复用。`stateEpoch` 代表 JS authoritative state 的逻辑版本：
 * 任何会改变结构证据的事件（full/replacement base 切换、sheet checkpoint、
 * introduction/reveal/rebase/hide、temporary anchor、data_replace、
 * sheet_schema_migrate、sheet_replace、会改结构的 meta_update/table_edit_dsl、
 * materialize 后任何 JS state 修改、supplemental template 结构 fingerprint 变化）
 * 都必须递增 epoch 并清空缓存。
 *
 * 基础 Map/Set 视为只读。operation 特有的历史 tableName、short sheetKey 等
 * 兼容 alias 必须通过派生副本叠加，不能污染后续 operation（计划 3.1）。
 */
interface ReplayAliasContext_ACU {
  /** 当前 JS authoritative state 的逻辑版本。 */
  stateEpoch: number;
  /** 按 epoch 缓存的基础表 alias（不含 operation 特有的历史 tableName）。 */
  tableAliasRegistry: Map<string, string> | null;
  /** 按 epoch 缓存的基础表 alias 冲突集。 */
  tableConflictRegistry: Set<string> | null;
  /**
   * 按 epoch + supplementalFingerprint 缓存的列身份 registry，按 physicalName
   * 惰性构建：只包含本 epoch 内被 sql_sheet_batch 实际命中的表（阶段 D）。
   * 每表构建一次并缓存，结构事件经 invalidateReplayAliasContext_ACU 整体清空。
   */
  columnAliasRegistry: Map<string, import('../../shared/sql-read-resolver').SheetColumnAliasMapResult_ACU> | null;
  /** 观测计数引用（与 metrics 同一对象）。 */
  metrics: TableReplayMetricsV2_ACU;
  /** 测试和回滚开关。 */
  enabled: boolean;
}

function createReplayAliasContext_ACU(metrics: TableReplayMetricsV2_ACU): ReplayAliasContext_ACU {
  return {
    stateEpoch: 0,
    tableAliasRegistry: null,
    tableConflictRegistry: null,
    columnAliasRegistry: null,
    metrics,
    enabled: false,
  };
}

/** 结构事件使 epoch 递增并清空全部 registry 缓存。 */
function invalidateReplayAliasContext_ACU(context: ReplayAliasContext_ACU): void {
  context.stateEpoch += 1;
  context.tableAliasRegistry = null;
  context.tableConflictRegistry = null;
  context.columnAliasRegistry = null;
  if (context.metrics) context.metrics.aliasInvalidateCount += 1;
}

/**
 * 阶段 B1：集中失效判定——operation 是否改变表/列身份证据。
 *
 * 失效矩阵（与计划 4.1 一致）：
 * - 必须失效：full/replacement base 切换、per-sheet checkpoint/timeline introduction、
 *   temporary anchor、data_replace、sheet_schema_migrate、sheet_replace、meta_update、
 *   table_edit_dsl、legacy patch 中的 sheet_replace/meta_update；
 * - 不失效：row_upsert、row_delete 及仅数据行变化。
 *
 * 禁止继续在各分支散落凭感觉判断；所有调用点必须经此函数判定。
 */
function operationInvalidatesReplayAliasContext_ACU(
  operation: Pick<TableMutationOperationV2_ACU, 'kind'>,
): boolean {
  switch (operation.kind) {
    case 'data_replace':
    case 'sheet_schema_migrate':
    case 'sheet_replace':
    case 'meta_update':
    case 'table_edit_dsl':
      return true;
    case 'row_upsert':
    case 'row_delete':
    case 'sql_batch':
    case 'sql_sheet_batch':
      return false;
    default:
      // 未知 kind 由 applyTableOperationV2Core_ACU 末尾 fail closed，
      // 此处不提前抛错；按最保守语义视为结构事件。
      return true;
  }
}

/** 阶段 B1：legacy patch 是否改变表/列身份证据（与 operation 矩阵同源）。 */
function patchInvalidatesReplayAliasContext_ACU(patch: Pick<TablePatchV2_ACU, 'kind'>): boolean {
  return patch.kind === 'sheet_replace' || patch.kind === 'meta_update';
}

function deepClone_ACU<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/**
 * 只读派生：表级可见性生命周期（统一事实来源，不落盘）。
 *
 * 唯一持久化历史权威是 per-sheet timeline；本函数把各 frame 的 timeline 事件
 * 按楼层物理位置与 afterSeq 归并成一张表当前的可见性结论：
 * - active：最后可验证 timeline 是 introduction / rebase / reveal；
 * - hidden：最后可验证 timeline 是 hide（数据保留在 checkpoint.data）；
 * - never_seen：历史无目标相关 timeline / checkpoint / log；
 * - indeterminate：frame 容器、目标 checkpoint 或顺序无法判定。
 *
 * 该派生刻意不扫描业务 operation 内容；隐藏/显示状态完全由 timeline 表达，
 * 避免把普通 SQL 写入的归属歧义再次当作生命周期事实。
 */
export function deriveSheetLifecycleFromFramesV2_ACU(
  chatArg: any[] | null | undefined,
  isolationKey: string,
  options: { maxMessageIndex?: number } = {},
): TableSheetLifecycleProjectionV2_ACU {
  const chat = Array.isArray(chatArg) ? chatArg : [];
  const { frameRefs, transitionRef } = resolveV2ReplayRoot_ACU(chat, isolationKey, options.maxMessageIndex);
  const statusBySheetKey: Record<string, TableSheetLifecycleEntryV2_ACU> = {};
  const historicalNameBySheetKey = new Map<string, string>();
  const recordHistoricalName = (sheetKey: unknown, rawName: unknown): void => {
    if (typeof sheetKey !== 'string' || !sheetKey.startsWith('sheet_')) return;
    if (typeof rawName !== 'string') return;
    const trimmed = rawName.trim();
    if (!trimmed) return;
    historicalNameBySheetKey.set(sheetKey, trimmed);
  };
  const recordFrameHistoricalNames = (frame: any): void => {
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return;
    const checkpointData = frame.checkpoint?.data;
    if (checkpointData && typeof checkpointData === 'object' && !Array.isArray(checkpointData)) {
      for (const [k, v] of Object.entries(checkpointData)) {
        if (k.startsWith('sheet_') && v && typeof v === 'object') {
          recordHistoricalName(k, (v as any).name);
        }
      }
    }
    const perSheet = frame.perSheetCheckpoints;
    if (perSheet && typeof perSheet === 'object' && !Array.isArray(perSheet)) {
      for (const [k, cp] of Object.entries(perSheet)) {
        if (k.startsWith('sheet_') && cp && typeof cp === 'object') {
          recordHistoricalName(k, (cp as any).data?.name);
        }
      }
    }
    if (Array.isArray(frame.logEntries)) {
      for (const entry of frame.logEntries) {
        if (!entry || !Array.isArray(entry.operations)) continue;
        for (const op of entry.operations) {
          if (!op || typeof op !== 'object') continue;
          if (op.kind === 'meta_update') {
            recordHistoricalName(op.sheetKey, op.meta?.name);
          } else if (op.kind === 'sheet_replace') {
            recordHistoricalName(op.sheetKey, op.sheet?.name);
          } else if (op.kind === 'data_replace' && op.data && typeof op.data === 'object') {
            for (const [k, v] of Object.entries(op.data)) {
              if (k.startsWith('sheet_') && v && typeof v === 'object') {
                recordHistoricalName(k, (v as any).name);
              }
            }
          }
        }
      }
    }
    if (Array.isArray(frame.sheetTimelineEvents)) {
      for (const event of frame.sheetTimelineEvents) {
        const cp = event?.checkpoint;
        if (cp && typeof cp === 'object') {
          recordHistoricalName(cp.sheetKey, cp.data?.name);
        }
      }
    }
  };
  // 同名归并池只存放当前处于 active 状态的表：已隐藏表或被 full 快照淘汰的表立即移出，
  // 防止不同表键的同名活跃表覆盖隐藏条目，也防止迁移来的同名隐藏事件反杀活跃表。
  const activeLifecycleSheets = {} as TableDataObject_ACU;
  const identity = createReplayIdentityMergeContext_ACU(null);
  const resolveActiveLifecycleKey = (
    sheetKey: string,
    sheet: Sheet_ACU,
    batchContext?: CommitBatchIdentityContext_ACU | null,
  ): string => {
    const definition = deepClone_ACU(sheet);
    const redirectedKey = redirectReplaySheetKey_ACU(identity, sheetKey);
    const key = supersedeSameNameSheetForReplay_ACU(
      activeLifecycleSheets, redirectedKey, definition,
      identity, 'lifecycle', undefined, undefined, 'structure', batchContext,
    );
    activeLifecycleSheets[key] = definition;
    if (sheetKey !== key) registerReplayKeyRedirect_ACU(identity, sheetKey, key);
    for (const alias of identity.keyRedirects.keys()) {
      if (alias !== key && statusBySheetKey[alias]?.status !== 'hidden') {
        delete statusBySheetKey[alias];
      }
    }
    // 被激活的 sheetKey 本身若此前为 hidden 且此次并入既有活跃表，撤销其自身旧 hidden 条目。
    if (sheetKey !== key && statusBySheetKey[sheetKey]?.status === 'hidden') {
      delete statusBySheetKey[sheetKey];
    }
    return key;
  };
  let sawIndeterminateFrame = false;

  // 私有过渡根的语义是硬截断，而不是又一种可与旧 full checkpoint 合并的补丁。
  // 因此根之前的所有 lifecycle 证据（包括 hide checkpoint）都必须被忽略。
  if (transitionRef) {
    for (const sheetKey of Object.keys(transitionRef.checkpoint.data)) {
      if (!sheetKey.startsWith('sheet_')) continue;
      recordHistoricalName(sheetKey, (transitionRef.checkpoint.data[sheetKey] as Sheet_ACU)?.name);
      const key = resolveActiveLifecycleKey(sheetKey, transitionRef.checkpoint.data[sheetKey] as Sheet_ACU);
      statusBySheetKey[key] = {
        status: 'active',
        lastTimelineKind: 'sheet_introduction',
        lastTimelineMessageIndex: transitionRef.messageIndex,
      };
    }
  }
  for (const ref of frameRefs) {
    if (transitionRef && !isFrameArtifactAfterSpv79TransitionCutoff_ACU(ref.messageIndex, transitionRef.checkpoint)) continue;
    recordFrameHistoricalNames(ref.frame);
  }

  // 起算点必须与 replay 对齐：回放以最后一个 full checkpoint 为基底，更早帧的
  // per-sheet checkpoint 一律不再应用。若这里仍从全历史累积 active，早已被后续 full
  // 快照淘汰的表会永久停留在 active，与同一时点的 replay 基线互相矛盾，使模板协调层
  // 拿到「lifecycle=active 但基线不含该表」的不可自救状态。
  const fullCheckpointBaseIndex = findLastFullCheckpointFrameIndex_ACU(frameRefs);
  const transitionBaseIndex = transitionRef
    ? frameRefs.findIndex(ref => ref.messageIndex === transitionRef.messageIndex)
    : -1;
  const baseFrameIndex = transitionBaseIndex >= 0 ? transitionBaseIndex : fullCheckpointBaseIndex;
  const hideOrderCounter = { value: 0 };
  if (!transitionRef && baseFrameIndex > 0) {
    // full 快照对 active 集合权威，对 hidden 集合不权威：hide 的数据按设计只存在于
    // hide checkpoint，不进 full checkpoint.data。基底之前因此只回收 hide 证据
    // （含 restoreSourceData，compaction 迁移隐藏表依赖它），不参与活跃表同名归并。
    collectHiddenLifecycleEntriesBeforeBase_ACU(frameRefs, baseFrameIndex, statusBySheetKey, hideOrderCounter);
  }

  for (let frameIndex = Math.max(0, baseFrameIndex); frameIndex < frameRefs.length; frameIndex += 1) {
    const ref = frameRefs[frameIndex];
    const frame = ref.frame;
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
      sawIndeterminateFrame = true;
      continue;
    }
    // frame/checkpoint/timeline 没有 operationIndex；cutoff 消息及之前的 artifact
    // 都已被私有根吸收，不能仅跳过承载帧而让中间历史重新改变 lifecycle。
    if (transitionRef && !isFrameArtifactAfterSpv79TransitionCutoff_ACU(ref.messageIndex, transitionRef.checkpoint)) continue;

    // 全量 checkpoint = 该时点完整数据库快照：它列出的表为 active；它未列出的 active 表
    // 已被该快照淘汰，必须撤销结论（hidden 保留可恢复数据，indeterminate 保留 fail-closed）。
    const frameCheckpoint = frame.checkpoint as any;
    const checkpointData = frameCheckpoint?.data;
    if (checkpointData && typeof checkpointData === 'object' && !Array.isArray(checkpointData)) {
      const keys = new Map(Object.keys(checkpointData)
        .filter(key => key.startsWith('sheet_') && checkpointData[key] && typeof checkpointData[key] === 'object')
        .map(key => [key, resolveActiveLifecycleKey(key, checkpointData[key])]));
      const presentKeys = new Set(keys.values());
      if (frameCheckpoint.kind === 'full') {
        for (const [sheetKey, entry] of Object.entries(statusBySheetKey)) {
          if (entry.status !== 'active') continue;
          if (presentKeys.has(sheetKey)) continue;
          delete statusBySheetKey[sheetKey];
          delete activeLifecycleSheets[sheetKey];
        }
      }
      for (const sheetKey of presentKeys) {
        statusBySheetKey[sheetKey] = {
          status: 'active',
          lastTimelineKind: 'sheet_introduction',
          lastTimelineMessageIndex: ref.messageIndex,
        };
      }
    }

    // per-sheet checkpoint 使用与 replay 相同的校验路径归一化，避免两处语义分叉。
    let validatedCheckpoints: TableSheetCheckpointV2_ACU[];
    try {
      validatedCheckpoints = getValidatedSheetCheckpoints_ACU(frame, ref.messageIndex);
    } catch (error) {
      // frame 容器或 checkpoint 结构无法判定：该帧涉及的表全部 indeterminate（fail-closed）。
      const perSheetCheckpoints = (frame as any).perSheetCheckpoints;
      if (perSheetCheckpoints !== undefined && perSheetCheckpoints !== null
        && typeof perSheetCheckpoints === 'object' && !Array.isArray(perSheetCheckpoints)) {
        for (const sheetKey of Object.keys(perSheetCheckpoints)) {
          if (sheetKey.startsWith('sheet_')) {
            const targetKey = redirectReplaySheetKey_ACU(identity, sheetKey);
            delete activeLifecycleSheets[targetKey];
            statusBySheetKey[targetKey] = { status: 'indeterminate' };
          }
        }
      }
      if (Array.isArray(frame.sheetTimelineEvents)) {
        for (const event of frame.sheetTimelineEvents) {
          const key = event?.checkpoint?.sheetKey;
          if (typeof key === 'string' && key.startsWith('sheet_')) {
            const targetKey = redirectReplaySheetKey_ACU(identity, key);
            delete activeLifecycleSheets[targetKey];
            statusBySheetKey[targetKey] = { status: 'indeterminate' };
          }
        }
      }
      sawIndeterminateFrame = true;
      continue;
    }

    // 无 timeline 的 legacy checkpoint 在 replay 中于帧开头写回 active state；
    // 派生结论与 replay 保持一致：视为 active（保留为恢复候选）。
    for (const checkpoint of validatedCheckpoints) {
      const { sheetKey } = checkpoint;
      if (!sheetKey.startsWith('sheet_')) continue;
      if (checkpoint.timeline !== undefined) continue;
      statusBySheetKey[resolveActiveLifecycleKey(sheetKey, checkpoint.data)] = {
        status: 'active',
        lastTimelineKind: 'sheet_introduction',
        lastTimelineMessageIndex: ref.messageIndex,
      };
    }

    // timeline checkpoint 按 afterSeq 归并：hide → hidden，其余 → active。
    // 与 replay 的 applyDueIntroductions 一致：afterSeq 在对应 log seq 之后生效；
    // 同一帧多个 checkpoint 由 getValidatedSheetCheckpoints_ACU 归一并保序。
    const timelineCheckpoints = getValidatedTimelineCheckpointsForFrame_ACU(validatedCheckpoints);
    for (let index = 0; index < timelineCheckpoints.length; index += 1) {
      const checkpoint = timelineCheckpoints[index];
      const { sheetKey } = checkpoint;
      if (!sheetKey.startsWith('sheet_')) continue;
      const timeline = checkpoint.timeline!;
      if (timeline.afterSeq === undefined || !Number.isInteger(timeline.afterSeq) || timeline.afterSeq < 0) {
        delete activeLifecycleSheets[redirectReplaySheetKey_ACU(identity, sheetKey)];
        statusBySheetKey[sheetKey] = { status: 'indeterminate' };
        sawIndeterminateFrame = true;
        continue;
      }
      const kind = timeline.kind;
      const entry: TableSheetLifecycleEntryV2_ACU = {
        status: kind === 'sheet_hide' ? 'hidden' : 'active',
        lastTimelineKind: kind,
        lastTimelineMessageIndex: ref.messageIndex,
        lastTimelineAfterSeq: timeline.afterSeq,
      };
      if (kind === 'sheet_hide') {
        hideOrderCounter.value += 1;
        entry.lastHideOrder = hideOrderCounter.value;
        if (checkpoint.data && typeof checkpoint.data === 'object' && !Array.isArray(checkpoint.data)) {
          entry.restoreSourceData = deepClone_ACU(checkpoint.data);
          attachHideProvenance_ACU(entry, checkpoint);
        }
        // hide 只隐藏当前活跃表中对应表键（含已登记重定向）的表；若不对应任何当前活跃表
        // （如压缩/建档迁移来的同名旧表 hide），按自身表键单独记为 hidden，不并入同名活跃表。
        const redirectedKey = redirectReplaySheetKey_ACU(identity, sheetKey);
        const targetKey = Object.prototype.hasOwnProperty.call(activeLifecycleSheets, redirectedKey)
          || statusBySheetKey[redirectedKey]?.status === 'hidden'
          ? redirectedKey
          : sheetKey;
        delete activeLifecycleSheets[targetKey];
        statusBySheetKey[targetKey] = entry;
      } else {
        const batchContext = resolveCommitBatchIdentityContext_ACU(timelineCheckpoints, index, identity);
        statusBySheetKey[resolveActiveLifecycleKey(sheetKey, checkpoint.data, batchContext)] = entry;
      }
    }
  }

  const activeSheetKeys: string[] = [];
  const hiddenSheetKeys: string[] = [];
  const indeterminateSheetKeys: string[] = [];
  const neverSeenSheetKeys: string[] = [];
  for (const [sheetKey, entry] of Object.entries(statusBySheetKey)) {
    if (entry.status === 'active') activeSheetKeys.push(sheetKey);
    else if (entry.status === 'hidden') hiddenSheetKeys.push(sheetKey);
    else if (entry.status === 'indeterminate') indeterminateSheetKeys.push(sheetKey);
    else neverSeenSheetKeys.push(sheetKey);
  }
  activeSheetKeys.sort();
  hiddenSheetKeys.sort();
  indeterminateSheetKeys.sort();
  neverSeenSheetKeys.sort();

  for (const [alias] of identity.keyRedirects) {
    if (statusBySheetKey[alias]?.status === 'hidden') continue;
    const entry = statusBySheetKey[redirectReplaySheetKey_ACU(identity, alias)];
    if (entry) statusBySheetKey[alias] = entry;
  }
  for (const [sheetKey, entry] of Object.entries(statusBySheetKey)) {
    const historicalName = historicalNameBySheetKey.get(sheetKey);
    if (historicalName) entry.historicalName = historicalName;
  }
  return { statusBySheetKey, activeSheetKeys, hiddenSheetKeys, indeterminateSheetKeys, neverSeenSheetKeys };
}


/**
 * 从 hide checkpoint 上附带休眠溯源信息（S3-4 休眠可见性）：
 * createdAt（休眠时间）与可选的 hideSourcePresetName（休眠前活跃预设名，S3-4 起前向记录）。
 * 两者均为展示性字段，缺失时不填充、不报错——历史 checkpoint 天然没有它们。
 */
function attachHideProvenance_ACU(
  entry: TableSheetLifecycleEntryV2_ACU,
  checkpoint: TableSheetCheckpointV2_ACU,
): void {
  const createdAt = (checkpoint as any).createdAt;
  if (typeof createdAt === 'number' && Number.isFinite(createdAt)) {
    entry.lastTimelineCreatedAt = createdAt;
  }
  const sourcePresetName = (checkpoint as any).hideSourcePresetName;
  if (typeof sourcePresetName === 'string' && sourcePresetName.trim().length > 0) {
    entry.hideSourcePresetName = sourcePresetName;
  }
}

/** replay 的回放基底：最后一个 full checkpoint 所在帧在 frameRefs 中的下标（无则 -1）。 */
function findLastFullCheckpointFrameIndex_ACU(frameRefs: V2FrameRef_ACU[]): number {
  for (let index = frameRefs.length - 1; index >= 0; index -= 1) {
    if ((frameRefs[index].frame as any)?.checkpoint?.kind === 'full') return index;
  }
  return -1;
}

/**
 * 只回收回放基底之前的 hide 证据。hide 的表按设计不出现在 full checkpoint.data 中，
 * 其数据唯一存放处就是 hide checkpoint；compaction 迁移隐藏表（chat-service）与
 * reveal 恢复都依赖这份 restoreSourceData，所以它不能随基底之前的历史一起被丢弃。
 * 其余 timeline（introduction / rebase / reveal）的可见性结论已被基底 full 快照取代。
 */
function collectHiddenLifecycleEntriesBeforeBase_ACU(
  frameRefs: V2FrameRef_ACU[],
  baseFrameIndex: number,
  statusBySheetKey: Record<string, TableSheetLifecycleEntryV2_ACU>,
  hideOrderCounter: { value: number },
): void {
  for (let index = 0; index < baseFrameIndex; index += 1) {
    const ref = frameRefs[index];
    const frame = ref.frame;
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) continue;
    let validatedCheckpoints: TableSheetCheckpointV2_ACU[];
    try {
      validatedCheckpoints = getValidatedSheetCheckpoints_ACU(frame, ref.messageIndex);
    } catch {
      // 基底之前的帧在 replay 中本就不参与回放；结构不可判定时不产出 hide 证据，
      // 由 compaction / reveal 各自的 fail-closed 路径继续兜底。
      continue;
    }
    for (const checkpoint of getValidatedTimelineCheckpointsForFrame_ACU(validatedCheckpoints)) {
      if (!checkpoint.sheetKey.startsWith('sheet_')) continue;
      const sheetKey = checkpoint.sheetKey;
      const timeline = checkpoint.timeline!;
      if (timeline.kind !== 'sheet_hide') {
        delete statusBySheetKey[sheetKey];
        continue;
      }
      if (timeline.afterSeq === undefined || !Number.isInteger(timeline.afterSeq) || timeline.afterSeq < 0) continue;
      hideOrderCounter.value += 1;
      const entry: TableSheetLifecycleEntryV2_ACU = {
        status: 'hidden',
        lastTimelineKind: 'sheet_hide',
        lastTimelineMessageIndex: ref.messageIndex,
        lastTimelineAfterSeq: timeline.afterSeq,
        lastHideOrder: hideOrderCounter.value,
      };
      if (checkpoint.data && typeof checkpoint.data === 'object' && !Array.isArray(checkpoint.data)) {
        entry.restoreSourceData = deepClone_ACU(checkpoint.data);
        attachHideProvenance_ACU(entry, checkpoint);
      }
      statusBySheetKey[sheetKey] = entry;
    }
  }
}

/**
 * 隐藏表先后顺序的唯一共用比较规则（返回负数表示 left 更早隐藏，正数表示 left 更晚隐藏）。
 * 协调层、提交层与各迁移处均通过本函数或其薄封装判断顺序，避免各自实现分叉。
 *
 * 优先级：
 * 1. 同一份生命周期推导按实际回放遍历顺序生成的 `lastHideOrder`（可区分同楼、同 afterSeq、同毫秒）；
 * 2. 若缺 `lastHideOrder`（如手工构造或仅含时间线元数据的条目），依次按 `lastTimelineMessageIndex`、
 *    `lastTimelineAfterSeq`、`lastTimelineCreatedAt` 升序兜底；
 * 3. 仍无法区分时按表键字典序升序确定性兜底（旧聊天已压缩且先后丢失时，经 ordinal/表键稳定选一张，其余保持隐藏）。
 */
export function compareHiddenSheetLifecycleOrder_ACU(
  leftKey: string,
  leftEntry: TableSheetLifecycleEntryV2_ACU | undefined,
  rightKey: string,
  rightEntry: TableSheetLifecycleEntryV2_ACU | undefined,
): number {
  const leftOrder = leftEntry?.lastHideOrder;
  const rightOrder = rightEntry?.lastHideOrder;
  const hasLeftOrder = typeof leftOrder === 'number' && Number.isFinite(leftOrder);
  const hasRightOrder = typeof rightOrder === 'number' && Number.isFinite(rightOrder);
  if (hasLeftOrder && hasRightOrder && leftOrder !== rightOrder) {
    return leftOrder - rightOrder;
  }

  const compareOptionalFinite = (left: number | undefined, right: number | undefined): number => {
    const hasLeft = typeof left === 'number' && Number.isFinite(left);
    const hasRight = typeof right === 'number' && Number.isFinite(right);
    if (hasLeft && hasRight && left !== right) return left - right;
    if (hasLeft !== hasRight) return hasLeft ? 1 : -1;
    return 0;
  };

  const byMsg = compareOptionalFinite(leftEntry?.lastTimelineMessageIndex, rightEntry?.lastTimelineMessageIndex);
  if (byMsg !== 0) return byMsg;

  const bySeq = compareOptionalFinite(leftEntry?.lastTimelineAfterSeq, rightEntry?.lastTimelineAfterSeq);
  if (bySeq !== 0) return bySeq;

  const byCreatedAt = compareOptionalFinite(leftEntry?.lastTimelineCreatedAt, rightEntry?.lastTimelineCreatedAt);
  if (byCreatedAt !== 0) return byCreatedAt;

  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
}

/** 按隐藏先后（从最早到最近）排序隐藏表键；不修改输入数组。 */
export function sortHiddenSheetKeysByHideOrder_ACU(
  sheetKeys: readonly string[],
  statusBySheetKey: Readonly<Record<string, TableSheetLifecycleEntryV2_ACU | undefined>>,
): string[] {
  return [...sheetKeys].sort((leftKey, rightKey) => compareHiddenSheetLifecycleOrder_ACU(
    leftKey,
    statusBySheetKey[leftKey],
    rightKey,
    statusBySheetKey[rightKey],
  ));
}

/** 从候选隐藏表键中选出最近一次隐藏的表键（使用唯一共用比较规则）。 */
export function pickLatestHiddenSheetKey_ACU(
  sheetKeys: readonly string[],
  statusBySheetKey: Readonly<Record<string, TableSheetLifecycleEntryV2_ACU | undefined>>,
): string | undefined {
  if (sheetKeys.length === 0) return undefined;
  const ordered = sortHiddenSheetKeysByHideOrder_ACU(sheetKeys, statusBySheetKey);
  return ordered[ordered.length - 1];
}

/**
 * 将更早历史阶段（例如剥离旧过渡根后推导出的过渡根前隐藏表）并入当前生命周期推导结果，
 * 并统一重建连续的 `lastHideOrder`，避免把两次独立推导的顺序值直接混比。
 * 对外 `hiddenSheetKeys` 仍保持字典序。
 */
export function mergeEarlierHiddenLifecycleEntries_ACU(
  currentLifecycle: TableSheetLifecycleProjectionV2_ACU,
  earlierLifecycle: TableSheetLifecycleProjectionV2_ACU,
  activeData: Readonly<Record<string, unknown>>,
): TableSheetLifecycleProjectionV2_ACU {
  const extraHiddenKeys = earlierLifecycle.hiddenSheetKeys.filter(
    key => !Object.prototype.hasOwnProperty.call(activeData, key)
      && !currentLifecycle.hiddenSheetKeys.includes(key),
  );
  if (extraHiddenKeys.length === 0) return currentLifecycle;

  const orderedEarlier = sortHiddenSheetKeysByHideOrder_ACU(extraHiddenKeys, earlierLifecycle.statusBySheetKey);
  const orderedCurrent = sortHiddenSheetKeysByHideOrder_ACU(
    currentLifecycle.hiddenSheetKeys,
    currentLifecycle.statusBySheetKey,
  );
  const mergedStatusBySheetKey: Record<string, TableSheetLifecycleEntryV2_ACU> = {
    ...currentLifecycle.statusBySheetKey,
  };
  let nextHideOrder = 0;
  for (const key of orderedEarlier) {
    const entry = earlierLifecycle.statusBySheetKey[key];
    if (!entry) continue;
    nextHideOrder += 1;
    mergedStatusBySheetKey[key] = { ...entry, lastHideOrder: nextHideOrder };
  }
  for (const key of orderedCurrent) {
    const entry = currentLifecycle.statusBySheetKey[key];
    if (!entry) continue;
    nextHideOrder += 1;
    mergedStatusBySheetKey[key] = { ...entry, lastHideOrder: nextHideOrder };
  }
  return {
    ...currentLifecycle,
    hiddenSheetKeys: [...currentLifecycle.hiddenSheetKeys, ...extraHiddenKeys].sort(),
    statusBySheetKey: mergedStatusBySheetKey,
  };
}


/**
 * 判定 frameRefs 中是否存在「无锚点 replay artifacts」——服务于「回放能否开始」。
 *
 * **语义差异警告**：本函数与 persist 层的 `frameHasSuffixReplayArtifact_ACU`
 * （storage-frame-v2-persist.ts，chat-service 追平 preflight 也复用它）判定标准
 * **刻意不同**，不要把两者「统一」：
 *
 * - 本函数问的是「这些帧里有没有任何需要回放的证据」。此处把 intrinsic 证据
 *   （随根写入、无 timeline 的 per-sheet checkpoint；headRevision）也算作
 *   artifact 是**正确**的：调用方在没有 full checkpoint 时据此决定是否允许用
 *   模板临时基线回放，漏判会让本该恢复的历史被直接丢弃。
 * - `frameHasSuffixReplayArtifact_ACU` 问的是「这个 frame 有没有不属于它自身
 *   checkpoint 的后续增量」，用于判断某个 root 能否安全降级/前移，因此必须排除
 *   intrinsic，否则正常的 header-only root 会被误判为携带后缀 artifact。
 */
function hasUnanchoredReplayArtifacts_ACU(frameRefs: V2FrameRef_ACU[]): boolean {
  return frameRefs.some(({ frame }) => {
    const persistedFrame = frame as unknown as Record<string, unknown>;
    const perSheetCheckpoints = persistedFrame.perSheetCheckpoints;
    const hasPerSheetCheckpointArtifact = perSheetCheckpoints !== undefined
      && (perSheetCheckpoints === null
        || typeof perSheetCheckpoints !== 'object'
        || Array.isArray(perSheetCheckpoints)
        || Object.keys(perSheetCheckpoints).length > 0);
    const headRevision = persistedFrame.headRevision;
    const hasHeadRevisionArtifact = headRevision !== undefined
      && headRevision !== null
      && (typeof headRevision !== 'string' || headRevision.length > 0);

    const rawLogEntries = persistedFrame.logEntries;
    const hasLogEntryArtifact = Array.isArray(rawLogEntries)
      ? rawLogEntries.length > 0
      : rawLogEntries !== undefined && rawLogEntries !== null;
    return hasLogEntryArtifact
      || hasPerSheetCheckpointArtifact
      || frameHasSheetTimelineArtifacts_ACU(frame)
      || persistedFrame.manualRefillProgress !== undefined
      || hasHeadRevisionArtifact;
  });
}

export function hasUnanchoredReplayArtifactsForChatV2_ACU(
  chatArg: any[] | null | undefined,
  isolationKey: string,
  options: { maxMessageIndex?: number } = {},
): boolean {
  const chat = Array.isArray(chatArg) ? chatArg : [];
  const frameRefs = getV2FrameRefs_ACU(chat, isolationKey)
    .filter(ref => options.maxMessageIndex === undefined || ref.messageIndex <= options.maxMessageIndex);
  return hasUnanchoredReplayArtifacts_ACU(frameRefs);
}

export interface ReplacementAnchor_ACU {
  messageIndex: number;
  seq: number;
  operationIndex: number;
  data: TableDataObject_ACU;
}

/**
 * `data_replace` carries a complete post-state, so it is a self-sufficient
 * replay base: everything logged before it is superseded by definition. Older
 * histories that lost their full checkpoint can therefore still be replayed
 * exactly from their last replacement onward.
 *
 * Only a structurally complete payload qualifies. A truncated or non-object
 * `data` cannot be trusted as a base — adopting it would silently drop every
 * sheet it fails to carry — so such entries are skipped and an earlier
 * replacement is used instead.
 */
export function findLastUsableReplacementAnchor_ACU(frameRefs: V2FrameRef_ACU[]): ReplacementAnchor_ACU | null {
  let anchor: ReplacementAnchor_ACU | null = null;
  for (const { messageIndex, frame } of frameRefs) {
    // Anchor discovery must observe the same ordering the replay loop will use,
    // otherwise a legacy frame with missing or repeated `seq` yields an anchor
    // cursor that cannot be matched during replay and the truncation of
    // superseded operations silently misfires. Warnings are suppressed here
    // because the replay loop reports the same repair on the same frame.
    let entries: TableMutationLogEntryV2_ACU[];
    try {
      entries = getReplayOrderedFrameLogEntries_ACU(frame, { warnOnRepair: false });
    } catch {
      // An undecodable frame cannot contribute an anchor. If it is inside the
      // replayed range the main loop still fails loudly on it.
      continue;
    }
    for (const entry of entries) {
      if (!Array.isArray(entry.operations)) continue;
      for (const [operationIndex, operation] of entry.operations.entries()) {
        if (operation?.kind !== 'data_replace') continue;
        const data = (operation as { data?: unknown }).data;
        if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
        const sheetKeys = Object.keys(data as Record<string, unknown>).filter(key => key.startsWith('sheet_'));
        if (sheetKeys.length === 0) continue;
        anchor = { messageIndex, seq: entry.seq, operationIndex, data: data as TableDataObject_ACU };
      }
    }
  }
  return anchor;
}

function resolveHeaderOnlyTemplateFromSource_ACU(templateSource: unknown): TableDataObject_ACU | null {
  const snapshot = sanitizeTemplateSnapshotForChat_ACU(templateSource || null);
  if (!snapshot?.templateObj) return null;

  const headerOnly = stripSeedRowsFromTemplate_ACU(deepClone_ACU(snapshot.templateObj));
  if (!headerOnly || typeof headerOnly !== 'object' || Array.isArray(headerOnly)) return null;
  if (!Object.keys(headerOnly).some(key => key.startsWith('sheet_'))) return null;

  const state = headerOnly as TableDataObject_ACU;
  normalizeReplayState_ACU(state, 'temporary template baseline');
  return state;
}

export function resolveHeaderOnlyTemplateSnapshot_ACU(chat: any[], isolationKey: string): TableDataObject_ACU | null {
  const scopeState = getCurrentChatTemplateScopeState_ACU({ chat, isolationKey });
  const globalSnapshot = scopeState ? null : getEffectiveGlobalTemplateForChat_ACU(getGlobalTemplateSnapshotForCurrentProfile_ACU(), { chat, isolationKey });
  const effectiveTemplate = scopeState?.templateStr || scopeState?.templateObj
    || globalSnapshot?.templateObj || globalSnapshot?.templateStr;
  return resolveHeaderOnlyTemplateFromSource_ACU(effectiveTemplate || null);
}

function entryScheduleFloor_ACU(entry: TableMutationLogEntryV2_ACU, frameFloor: number): number {
  return entry.ownerMessageIndex === undefined ? frameFloor : entry.aiFloor;
}

function applyEventToScheduleSummary_ACU(
  summary: TableScheduleSummaryV2_ACU,
  event: Pick<TableMutationLogEntryV2_ACU, 'filledSheetKeys' | 'changedSheetKeys' | 'groupKeys'> | undefined,
  aiFloor: number,
): void {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return;
  if (!isNonNegativeIntegerFloor_ACU(aiFloor)) return;

  const filledKeys = [...new Set([
    ...extractValidEventSheetKeys_ACU((event as Record<string, unknown>).filledSheetKeys),
    ...extractValidEventSheetKeys_ACU((event as Record<string, unknown>).groupKeys),
  ])];
  for (const sheetKey of filledKeys) {
    if (!summary[sheetKey] || typeof summary[sheetKey] !== 'object' || Array.isArray(summary[sheetKey])) {
      summary[sheetKey] = {};
    }
    summary[sheetKey].lastFilledAiFloor = aiFloor;
  }

  for (const sheetKey of extractValidEventSheetKeys_ACU((event as Record<string, unknown>).changedSheetKeys)) {
    if (!summary[sheetKey] || typeof summary[sheetKey] !== 'object' || Array.isArray(summary[sheetKey])) {
      summary[sheetKey] = {};
    }
    summary[sheetKey].lastChangedAiFloor = aiFloor;
  }
}

/**
 * 一次回放对 independentTableStates_ACU 的 schedule 写入效果（sheetKey → lastUpdatedAiFloor）。
 * 每次写入都是覆盖式赋值，因此按顺序记录到 Map 后再整体应用，与逐条直接赋值的最终状态完全一致。
 */
type ReplayScheduleWrites_ACU = Map<string, number>;

function recordEventScheduleWrites_ACU(
  writes: ReplayScheduleWrites_ACU,
  event: Pick<TableMutationLogEntryV2_ACU, 'filledSheetKeys' | 'changedSheetKeys' | 'groupKeys'> | undefined,
  aiFloor: number,
): void {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return;
  if (!isNonNegativeIntegerFloor_ACU(aiFloor)) return;
  const filledKeys = [...new Set([
    ...extractValidEventSheetKeys_ACU((event as Record<string, unknown>).filledSheetKeys),
    ...extractValidEventSheetKeys_ACU((event as Record<string, unknown>).groupKeys),
  ])];
  for (const sheetKey of filledKeys) writes.set(sheetKey, aiFloor);
}

function recordCheckpointScheduleWrites_ACU(
  writes: ReplayScheduleWrites_ACU,
  checkpoint: TableCheckpointV2_ACU,
  fallbackAiFloor: number,
): void {
  if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) return;
  const summary = sanitizeScheduleSummaryMapV2_ACU(checkpoint.scheduleSummary);
  for (const [sheetKey, state] of Object.entries(summary)) {
    if (state.lastFilledAiFloor === undefined) continue;
    writes.set(sheetKey, state.lastFilledAiFloor);
  }
  recordEventScheduleWrites_ACU(writes, checkpoint.event, fallbackAiFloor);
}

function applyScheduleWrites_ACU(writes: ReadonlyMap<string, number>): void {
  for (const [sheetKey, aiFloor] of writes) {
    if (!independentTableStates_ACU[sheetKey]) independentTableStates_ACU[sheetKey] = {};
    independentTableStates_ACU[sheetKey].lastUpdatedAiFloor = aiFloor;
  }
}

function replayEventForState_ACU(event: Pick<TableMutationLogEntryV2_ACU, 'filledSheetKeys' | 'changedSheetKeys' | 'groupKeys'> | undefined, aiFloor: number): void {
  const writes: ReplayScheduleWrites_ACU = new Map();
  recordEventScheduleWrites_ACU(writes, event, aiFloor);
  applyScheduleWrites_ACU(writes);
}

function replayCheckpointSchedule_ACU(checkpoint: TableCheckpointV2_ACU, fallbackAiFloor: number): void {
  const writes: ReplayScheduleWrites_ACU = new Map();
  recordCheckpointScheduleWrites_ACU(writes, checkpoint, fallbackAiFloor);
  applyScheduleWrites_ACU(writes);
}

function replaceState_ACU(state: TableDataObject_ACU, next: TableDataObject_ACU): void {
  Object.keys(state).forEach(key => delete (state as any)[key]);
  Object.assign(state, deepClone_ACU(next));
}

/**
 * Repairs ordering metadata of a legacy timeline shard for this replay only.
 *
 * `activateAtMessageIndex` is no longer an addressing key (the physical frame
 * position is), so a missing or out-of-range value can be filled from the frame
 * itself. A missing `afterSeq` has no single safe default: applying a hide too
 * early makes the frame's own operations hit an already-deleted table, while
 * applying an introduction/rebase/reveal too late overwrites business writes
 * those operations performed. The checkpoint map does not record a position
 * relative to log entries, so that ordering remains fail-closed.
 */
export function normalizeSheetCheckpointTimelineForReplay_ACU(
  timeline: NonNullable<TableSheetCheckpointV2_ACU['timeline']>,
  context: { recordKey: string; frameMessageIndex: number; sheetKey: string },
): NonNullable<TableSheetCheckpointV2_ACU['timeline']> {
  if (!timeline || typeof timeline !== 'object' || Array.isArray(timeline)
    || (timeline.kind !== 'sheet_introduction' && timeline.kind !== 'sheet_rebase'
      && timeline.kind !== 'sheet_reveal' && timeline.kind !== 'sheet_hide')) {
    throw new Error(`perSheetCheckpoints.${context.recordKey} 包含非法 timeline`);
  }

  const repairs: string[] = [];
  let activateAtMessageIndex = timeline.activateAtMessageIndex;
  if (activateAtMessageIndex === undefined) {
    activateAtMessageIndex = context.frameMessageIndex;
    repairs.push(`activateAtMessageIndex→${activateAtMessageIndex}`);
  } else if (!Number.isInteger(activateAtMessageIndex) || activateAtMessageIndex < 0) {
    throw new Error(`perSheetCheckpoints.${context.recordKey} 包含非法 timeline`);
  }
  let afterSeq = timeline.afterSeq;
  if (afterSeq === undefined) {
    throw new Error(
      `perSheetCheckpoints.${context.recordKey} 缺少 afterSeq，无法确定相对日志顺序：`
      + `sheetKey=${context.sheetKey}, messageIndex=${context.frameMessageIndex}`,
    );
  } else if (!Number.isInteger(afterSeq) || afterSeq < 0) {
    throw new Error(`perSheetCheckpoints.${context.recordKey} 包含非法 timeline`);
  }
  if (repairs.length === 0) return timeline;

  logWarn_ACU(
    `[V2 Replay] perSheetCheckpoints.${context.recordKey} 的 timeline 缺少可用排序元数据，`
    + `已仅在内存回放中按 frame 物理位置修复：${repairs.join('、')}。原 storage frame 未修改。`,
  );
  return { ...timeline, activateAtMessageIndex, afterSeq } as NonNullable<TableSheetCheckpointV2_ACU['timeline']>;
}

/**
 * Normalizes per-sheet checkpoint metadata for replay without mutating the frame.
 *
 * Writers derive the map key from `checkpoint.sheetKey`, so both sides agree on
 * anything written by a current version. Old archives can disagree, and every
 * other reader in this codebase (purge, table history, mixed-storage evidence,
 * persist) addresses these records by map key. The map key is therefore the
 * effective identity when both sides are usable, and the usable side wins when
 * only one is. Two records collapsing onto the same effective key stays
 * rejected: adopting either would silently drop one sheet's checkpoint.
 */
function getValidatedSheetCheckpoints_ACU(
  frame: TableStorageFrameV2_ACU,
  frameMessageIndex: number,
): TableSheetCheckpointV2_ACU[] {
  const records = getOrderedFrameSheetCheckpointRecords_ACU(frame);
  const isSheetKey = (value: unknown): value is string => typeof value === 'string' && value.startsWith('sheet_');
  const normalized = records.map(({ recordKey, checkpoint, ordinal }) => {
    if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)
      || checkpoint.kind !== 'sheet_full') {
      throw new Error(`perSheetCheckpoints.${recordKey} 缺少有效的 sheet_full checkpoint`);
    }
    if (!checkpoint.data || typeof checkpoint.data !== 'object' || Array.isArray(checkpoint.data)) {
      throw new Error(`perSheetCheckpoints.${recordKey} 缺少有效的单表 data`);
    }
    const declaredKey = checkpoint.sheetKey;
    if (!isSheetKey(recordKey) && !isSheetKey(declaredKey)) {
      throw new Error(`perSheetCheckpoints 包含非法键: ${recordKey}`);
    }

    const sheetKey = isSheetKey(recordKey) ? recordKey : declaredKey;
    const repairs: string[] = [];
    if (sheetKey !== declaredKey) repairs.push(`sheetKey ${String(declaredKey)}→${sheetKey}`);
    if (repairs.length > 0) {
      logWarn_ACU(
        `[V2 Replay] perSheetCheckpoints.${recordKey} 的协议元数据不完整，`
        + `已仅在内存回放中按 map key 归一：${repairs.join('、')}。原 storage frame 未修改。`,
      );
    }

    if (ordinal !== undefined && checkpoint.timeline === undefined) {
      throw new Error(`sheetTimelineEvents.${ordinal} 缺少有效的 timeline`);
    }
    const timeline = checkpoint.timeline === undefined
      ? undefined
      : normalizeSheetCheckpointTimelineForReplay_ACU(checkpoint.timeline, {
        recordKey,
        frameMessageIndex,
        sheetKey,
      });
    return {
      ...checkpoint,
      kind: checkpoint.kind,
      sheetKey,
      ...(timeline === undefined ? {} : { timeline }),
    };
  });

  const legacy = normalized.filter((_, index) => records[index].ordinal === undefined);
  const duplicateKey = legacy.find(
    (checkpoint, index) => legacy.findIndex(other => other.sheetKey === checkpoint.sheetKey) !== index,
  );
  if (duplicateKey) {
    throw new Error(`perSheetCheckpoints 归一化后存在重复 sheetKey: ${duplicateKey.sheetKey}`);
  }
  return normalized;
}

/**
 * Normalizes legacy log ordering without mutating the persisted frame.
 *
 * Old writers could omit `seq`, or emit repeated / out-of-order values, but
 * JSON array order still unambiguously preserves the order in which those
 * entries were persisted. In that case we use the physical ordinal as an
 * ephemeral sequence for this replay. Both state replay and schedule summary
 * consume this function, so they cannot diverge on the same history.
 */
export function getReplayOrderedFrameLogEntries_ACU(
  frame: TableStorageFrameV2_ACU,
  options: { warnOnRepair?: boolean } = {},
): TableMutationLogEntryV2_ACU[] {
  const rawEntries = frame.logEntries;
  if (rawEntries === undefined) return [];
  const entries = Array.isArray(rawEntries)
    ? rawEntries
    : (rawEntries && typeof rawEntries === 'object' ? [rawEntries] : null);
  if (!entries) throw new Error('logEntries 必须是数组或旧版单条日志对象');

  const usesCanonicalOrder = entries.every((entry, index) => {
    const seq = (entry as any)?.seq;
    return Number.isInteger(seq) && seq >= 0 && (index === 0 || seq > (entries[index - 1] as any)?.seq);
  });
  if (usesCanonicalOrder) return entries as TableMutationLogEntryV2_ACU[];

  const normalized = entries.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`logEntries[${index}] 必须是对象，无法按物理顺序兼容。`);
    }
    return { ...(entry as TableMutationLogEntryV2_ACU), seq: index };
  });
  if (options.warnOnRepair !== false) {
    logWarn_ACU(
      `[V2 Replay] 检测到旧 logEntries 的 seq 缺失、重复或倒序，`
      + `已仅在内存回放中按数组物理顺序重建临时 seq：entries=${normalized.length}。原 storage frame 未修改。`,
    );
  }
  return normalized;
}

function getValidatedTimelineCheckpointsForFrame_ACU(
  checkpoints: TableSheetCheckpointV2_ACU[],
): TableSheetCheckpointV2_ACU[] {
  // shard 的物理承载 frame 是跨楼层回放位置；聊天插入、删除或导入会让旧的声明索引漂移。
  // activateAtMessageIndex 不再作为寻址键，缺失或越界时由 getValidatedSheetCheckpoints_ACU
  // 按 frame 物理位置补齐。同一 frame 内的真实生效顺序继续由 afterSeq 决定。
  return checkpoints.filter(checkpoint => checkpoint.timeline !== undefined);
}

function splitSqlStatementsForReplay_ACU(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inString = false;
  let stringChar = '';
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    if (inString) {
      current += char;
      if (char === stringChar) {
        if (i + 1 < sql.length && sql[i + 1] === stringChar) {
          current += sql[i + 1];
          i += 1;
        } else {
          inString = false;
        }
      }
    } else if (char === "'" || char === '"') {
      inString = true;
      stringChar = char;
      current += char;
    } else if (char === ';') {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
    } else {
      current += char;
    }
  }
  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

export function normalizeSqlStatementsForReplay_ACU(statements: string[]): string[] {
  return statements
    .flatMap(statement => splitSqlStatementsForReplay_ACU(String(statement || '').replace(/<!--|-->/g, '').trim()))
    .map(statement => normalizeStatementValues(normalizeSqlStructure(statement)))
    .filter(Boolean);
}

export interface SqlReplayRuntime_ACU {
  engine: SqliteEngine;
  syncBridge: SyncBridge;
  loaded: boolean;
  /**
   * replay 状态机当前权威状态：
   * - `sqlite_loaded`：SQLite 是当前权威状态；离开 SQL 段时须先 materialize 到 `state`。
   * - `js_materialized`：`state` 是当前权威状态；SQLite 已 dispose/未加载；连续
   *   JS-native operations 直接修改 candidate，不重复 hydrate。
   *
   * 单一转换入口：materializeSqlRuntimeToState_ACU（SQLite → JS）与
   * ensureSqlReplayRuntime_ACU（仅进入下一 SQL 段时 JS → SQLite）。
   */
  mode: 'sqlite_loaded' | 'js_materialized';
  /** 只读预检时强制覆盖快照加载的 TEXT 保留策略。 */
  preserveTextValuesOverride?: boolean;
}

function normalizeReplayState_ACU(state: TableDataObject_ACU, context: string): void {
  const candidate = deepClone_ACU(state);
  const normalization = normalizeCanonicalTableRows_ACU(candidate);
  const canonicalIssues = [...normalization.errors, ...normalization.removedRows];
  if (canonicalIssues.length > 0) {
    throw new Error(`[V2 Replay] ${context} 行标识不合法：${formatCanonicalRowIssues_ACU(canonicalIssues)}`);
  }
  replaceState_ACU(state, candidate);
}

/**
 * Normalizes a candidate built from already-persisted history.
 *
 * Legacy payloads predate the row_id identity contract, so identity is restored
 * first and only then handed to the strict canonical normalizer. Without this
 * order, rows whose identity column was empty or absent are classified as
 * deleted and the whole replay aborts — which is what made upgraded chats
 * unreadable even though their data was intact.
 *
 * Newly constructed candidates (template baselines, freshly built checkpoints)
 * must keep using normalizeReplayState_ACU so new writes stay strict.
 */
export function normalizeHistoricalReplayState_ACU(state: TableDataObject_ACU, context: string): void {
  const candidate = deepClone_ACU(state);
  const identity = restoreLegacyRowIdentity_ACU(candidate);

  // A repair that loses a row or a business cell is an implementation defect,
  // not a data defect. Fail loudly instead of persisting a lossy candidate.
  const { conservation } = identity;
  if (conservation.rowCountAfter !== conservation.rowCountBefore
    || conservation.businessCellCountAfter !== conservation.businessCellCountBefore) {
    throw new Error(
      `[V2 Replay] ${context} 历史行身份兼容破坏数据守恒：`
      + `rows ${conservation.rowCountBefore}→${conservation.rowCountAfter}, `
      + `cells ${conservation.businessCellCountBefore}→${conservation.businessCellCountAfter}。`,
    );
  }

  const normalization = normalizeCanonicalTableRows_ACU(candidate);
  const canonicalIssues = [...normalization.errors, ...normalization.removedRows];
  if (canonicalIssues.length > 0) {
    throw new Error(`[V2 Replay] ${context} 行标识不合法：${formatCanonicalRowIssues_ACU(canonicalIssues)}`);
  }

  if (identity.repairs.length > 0) {
    const assigned = identity.repairs.filter(repair => repair.code === 'assigned_row_id').length;
    const headerRepairs = identity.repairs.filter(repair => repair.code !== 'assigned_row_id');
    const affectedSheetKeys = [...new Set(identity.repairs.map(repair => repair.sheetKey))];
    logWarn_ACU(
      `[V2 Replay] ${context} 旧格式缺少行身份，已在内存副本中保留全部行`
      + `并补 ${assigned} 个 row_id、修正 ${headerRepairs.length} 个表头身份列：`
      + `${affectedSheetKeys.join(', ')}。原 storage frame 未修改。`,
    );
  }

  replaceState_ACU(state, candidate);
}

function formatLegacyDuplicateRepairDiagnostics_ACU(
  gate: 'canonical_precheck' | 'audit_gate' | 'repair_gate',
  options: {
    canonicalReasons?: string[];
    auditStatus?: string;
    auditCodes?: string[];
    auditLocations?: string[];
    requiresConfirmation?: boolean;
  } = {},
): string {
  const fields = [`gate=${gate}`];
  if (options.canonicalReasons?.length) fields.push(`canonical=${options.canonicalReasons.join(',')}`);
  if (options.auditStatus) fields.push(`audit_status=${options.auditStatus}`);
  if (options.auditCodes?.length) fields.push(`audit_codes=${options.auditCodes.join(',')}`);
  if (options.auditLocations?.length) fields.push(`audit_locations=${options.auditLocations.join(',')}`);
  if (options.requiresConfirmation !== undefined) fields.push(`requires_confirmation=${options.requiresConfirmation}`);
  return fields.join('; ');
}

function summarizeUpgradeIssueCodes_ACU(codes: string[]): string[] {
  const counts = new Map<string, number>();
  codes.forEach(code => counts.set(code, (counts.get(code) || 0) + 1));
  return [...counts].map(([code, count]) => `${code}:${count}`);
}

function summarizeUpgradeIssueLocations_ACU(issues: Array<{ code: string; sheetKey?: string; rowIndex?: number }>): string[] {
  return issues.map(issue => {
    const sheetKey = issue.sheetKey || 'unknown_sheet';
    const row = issue.rowIndex === undefined ? '' : `#${issue.rowIndex}`;
    return `${issue.code}@${sheetKey}${row}`;
  });
}

export function normalizeLegacyDuplicateCheckpointState_ACU(state: TableDataObject_ACU): void {
  // Restore legacy identity on the live state first: an empty or absent row_id
  // is a legacy format trait, not a duplicate, and leaving it here would send
  // the whole checkpoint down the strict reject path below.
  restoreLegacyRowIdentity_ACU(state);

  const probe = deepClone_ACU(state);
  const normalization = normalizeCanonicalTableRows_ACU(probe);
  const nonDuplicateErrors = normalization.errors.filter(issue => issue.reason !== 'duplicate_row_id');
  if (normalization.removedRows.length > 0 || nonDuplicateErrors.length > 0) {
    const diagnostics = formatLegacyDuplicateRepairDiagnostics_ACU('canonical_precheck', {
      canonicalReasons: [...normalization.removedRows, ...nonDuplicateErrors].map(issue => issue.reason),
    });
    logWarn_ACU(`[V2 Replay] 旧 full checkpoint 重复 row_id 兼容修复未执行：${diagnostics}。`);
    normalizeHistoricalReplayState_ACU(state, `full checkpoint（${diagnostics}）`);
    return;
  }

  const audit = auditTableDataForUpgrade_ACU(state);
  const duplicateIssues = audit.issues.filter(issue => (
    issue.code === 'upgrade_duplicate_row_id'
    || issue.code === 'upgrade_seed_pool_conflict'
  ));
  // These repair actions preserve every existing row and business cell. New
  // writes remain strict; this exception is only for persisted legacy frames.
  const losslessIssueCodes = new Set([
    'upgrade_duplicate_row_id',
    'upgrade_seed_pool_conflict',
    'upgrade_row_width_mismatch',
  ]);
  const unsupportedIssues = audit.issues.filter(issue => !losslessIssueCodes.has(issue.code));
  if (audit.status === 'clean' && normalization.errors.length === 0) {
    replaceState_ACU(state, probe);
    return;
  }
  if (audit.status !== 'repairable' || duplicateIssues.length === 0 || unsupportedIssues.length > 0) {
    const diagnostics = formatLegacyDuplicateRepairDiagnostics_ACU('audit_gate', {
      auditStatus: audit.status,
      auditCodes: summarizeUpgradeIssueCodes_ACU(audit.issues.map(issue => issue.code)),
      auditLocations: summarizeUpgradeIssueLocations_ACU(audit.issues),
    });
    logWarn_ACU(`[V2 Replay] 旧 full checkpoint 重复 row_id 兼容修复未执行：${diagnostics}。`
      + '该 checkpoint 不可无损自动修复，请先到「数据管理」页导出原始数据帧备份后再排查。');
    normalizeHistoricalReplayState_ACU(state, `full checkpoint（${diagnostics}）`);
    return;
  }
  const repair = repairTableDataFromAudit_ACU(audit);
  if (repair.requiresConfirmation || !repair.candidateData || typeof repair.candidateData !== 'object') {
    const diagnostics = formatLegacyDuplicateRepairDiagnostics_ACU('repair_gate', {
      auditStatus: audit.status,
      auditCodes: summarizeUpgradeIssueCodes_ACU(audit.issues.map(issue => issue.code)),
      auditLocations: summarizeUpgradeIssueLocations_ACU(audit.issues),
      requiresConfirmation: repair.requiresConfirmation,
    });
    logWarn_ACU(`[V2 Replay] 旧 full checkpoint 重复 row_id 兼容修复未执行：${diagnostics}。`);
    normalizeHistoricalReplayState_ACU(state, `full checkpoint（${diagnostics}）`);
    return;
  }
  const candidate = repair.candidateData as TableDataObject_ACU;
  normalizeHistoricalReplayState_ACU(candidate, 'legacy duplicate row_id repair');
  replaceState_ACU(state, candidate);
  const affectedSheetKeys = [...new Set(repair.idRemap.map(remap => remap.sheetKey))];
  logWarn_ACU(
    `[V2 Replay] 旧 full checkpoint 含重复 row_id，已在内存副本中保留全部行并重映射 ${repair.idRemap.length} 行：${affectedSheetKeys.join(', ')}。原 storage frame 未修改。`,
  );
}

/**
 * 幂等 dispose：统一维护 runtime 生命周期收尾。
 * 任何路径（materialize 成功后、operation 失败 finally、ownedRuntime 收尾）
 * 都经此收敛，避免底层 dispose 非幂等时出现双释放；loaded/mode 状态同步。
 */
export function disposeSqlReplayRuntime_ACU(runtime: SqlReplayRuntime_ACU): void {
  if (!runtime) return;
  try {
    runtime.engine.dispose();
  } finally {
    runtime.loaded = false;
    runtime.mode = 'js_materialized';
  }
}

/**
 * 严格回放的同名身份归并上下文：一次回放调用内共享。
 * - preferredKeys：当前模板/指导表侧 key，归并时优先保留（null = 无模板，退回稳定 key / 字典序）。
 * - merges：本次回放实际发生的归并记录（随结果 identityMerges 带出）。
 * - loserKeys：已被归并掉的 key，用于阻止后续「目标表缺失 → 从模板临时补锚」把同名表再补回来。
 */
export interface ReplayIdentityMergeContext_ACU {
  preferredKeys: readonly string[] | null;
  /** 当前模板中互不相同的表名：共享历史别名不得把它们并成一张表。 */
  distinctCurrentNames?: ReadonlySet<string>;
  merges: SheetIdentityRemap_ACU[];
  loserKeys: Set<string>;
  /** 被归并/接管掉的 key → 规范 key：后续 operation / checkpoint 引用旧 key 时自动改绑。 */
  keyRedirects: Map<string, string>;
}

export function createReplayIdentityMergeContext_ACU(headerOnlyTemplate: TableDataObject_ACU | null | undefined): ReplayIdentityMergeContext_ACU {
  const templateSheets = headerOnlyTemplate
    ? Object.entries(headerOnlyTemplate).filter(([key, sheet]) => key.startsWith('sheet_') && !!sheet && typeof sheet === 'object')
    : [];
  return {
    preferredKeys: headerOnlyTemplate ? templateSheets.map(([key]) => key) : null,
    distinctCurrentNames: new Set(templateSheets
      .map(([, sheet]) => canonicalizeDisplayName_ACU((sheet as Sheet_ACU).name))
      .filter(Boolean)),
    merges: [],
    loserKeys: new Set<string>(),
    keyRedirects: new Map<string, string>(),
  };
}

export function registerReplayKeyRedirect_ACU(identity: ReplayIdentityMergeContext_ACU, fromKey: string, toKey: string): void {
  if (fromKey === toKey) return;
  identity.loserKeys.add(fromKey);
  identity.keyRedirects.set(fromKey, toKey);
  // 已指向 fromKey 的旧重定向一并指向新的规范 key（链式接管）。
  for (const [key, target] of identity.keyRedirects) {
    if (target === fromKey) identity.keyRedirects.set(key, toKey);
  }
}

/** 解析规范 key：沿重定向链到底（链在登记时已压平，最多再跳一次）。 */
export function redirectReplaySheetKey_ACU(identity: ReplayIdentityMergeContext_ACU | null | undefined, sheetKey: string): string {
  if (!identity) return sheetKey;
  let current = sheetKey;
  for (let hop = 0; hop < 8; hop += 1) {
    const next = identity.keyRedirects.get(current);
    if (!next || next === current) break;
    current = next;
  }
  return current;
}

export interface CommitBatchIdentityContext_ACU {
  /** 同批位于当前记录之后的非隐藏记录写完后的最终身份（按 sheetKey / 重定向后 key 索引）。 */
  upcomingIdentities: ReadonlyMap<string, Sheet_ACU>;
  /** 同批其他不同当前名的非隐藏记录的最终当前名、表键与 uid，防止同批改名/清别名后被 reuseSheetDataByName_ACU 回灌旧别名。 */
  batchOtherIdentityNames: ReadonlySet<string>;
  /** 同批位于当前记录之后的 sheet_hide 表键（含重定向后 key）：同批含 operations 时 hide 的 afterSeq 大 1，先排除待隐藏表。 */
  upcomingHiddenKeys: ReadonlySet<string>;
}

/**
 * 同一次提交写入的一批模板结构记录（携带相同非空 commitBatchId、带 timeline、
 * reason 为 schema_change）：统一推导本批写完后的身份上下文。
 * 缺失 commitBatchId 的旧版记录一律返回 undefined，沿用旧版逐条归并语义；
 * 不再依赖 createdAt 判定批次，同一毫秒内的两次独立提交互不串批。
 * 回放、生命周期推导和坏记录扫描共用此函数。
 */
export function resolveCommitBatchIdentityContext_ACU(
  checkpoints: readonly TableSheetCheckpointV2_ACU[],
  currentIndex: number,
  identity?: ReplayIdentityMergeContext_ACU | null,
): CommitBatchIdentityContext_ACU | undefined {
  const current = checkpoints[currentIndex];
  const batchId = typeof current?.commitBatchId === 'string' ? current.commitBatchId.trim() : '';
  if (!current
    || !batchId
    || current.timeline === undefined
    || current.reason !== 'schema_change') {
    return undefined;
  }
  const isSameBatch = (cp: TableSheetCheckpointV2_ACU | undefined): boolean => Boolean(
    cp
    && cp.timeline !== undefined
    && cp.reason === 'schema_change'
    && typeof cp.commitBatchId === 'string'
    && cp.commitBatchId.trim() === batchId,
  );

  const currentCanonicalKey = identity ? redirectReplaySheetKey_ACU(identity, current.sheetKey) : current.sheetKey;
  const currentCanonicalName = canonicalizeDisplayName_ACU(current.data?.name);
  const upcomingIdentities = new Map<string, Sheet_ACU>();
  const batchOtherIdentityNames = new Set<string>();
  const upcomingHiddenKeys = new Set<string>();

  for (let index = 0; index < checkpoints.length; index += 1) {
    if (index === currentIndex) continue;
    const peer = checkpoints[index];
    if (!isSameBatch(peer)) continue;
    if (!peer) continue;
    const peerCanonicalKey = identity ? redirectReplaySheetKey_ACU(identity, peer.sheetKey) : peer.sheetKey;
    if (peer.timeline?.kind === 'sheet_hide') {
      if (index > currentIndex) {
        upcomingHiddenKeys.add(peer.sheetKey);
        if (peerCanonicalKey !== peer.sheetKey) upcomingHiddenKeys.add(peerCanonicalKey);
      }
      continue;
    }
    if (!peer.data || typeof peer.data !== 'object' || Array.isArray(peer.data)) continue;
    if (index > currentIndex) {
      upcomingIdentities.set(peer.sheetKey, peer.data);
      if (peerCanonicalKey !== peer.sheetKey) upcomingIdentities.set(peerCanonicalKey, peer.data);
    }
    if (peer.sheetKey === current.sheetKey || peerCanonicalKey === currentCanonicalKey) continue;
    const peerCanonicalName = canonicalizeDisplayName_ACU(peer.data.name);
    // 仅记录本批其他不同当前名的表身份；同批两条同名不同键的记录仍照旧归并。
    if (!peerCanonicalName || peerCanonicalName === currentCanonicalName) continue;
    batchOtherIdentityNames.add(peerCanonicalName);
    const peerKeyCanonical = canonicalizeDisplayName_ACU(peer.sheetKey);
    if (peerKeyCanonical) batchOtherIdentityNames.add(peerKeyCanonical);
    const peerUidCanonical = canonicalizeDisplayName_ACU(peer.data.uid);
    if (peerUidCanonical) batchOtherIdentityNames.add(peerUidCanonical);
  }
  if (upcomingIdentities.size === 0 && batchOtherIdentityNames.size === 0 && upcomingHiddenKeys.size === 0) return undefined;
  return { upcomingIdentities, batchOtherIdentityNames, upcomingHiddenKeys };
}

export function supersedeSameNameSheetForReplay_ACU(
  candidate: TableDataObject_ACU,
  incomingKey: string,
  incomingSheet: Sheet_ACU,
  identity: ReplayIdentityMergeContext_ACU | null | undefined,
  stage: string,
  aliasContext?: ReplayAliasContext_ACU | null,
  metrics?: TableReplayMetricsV2_ACU,
  mode: 'structure' | 'merge' | 'replace' = 'replace',
  batchContext?: CommitBatchIdentityContext_ACU | null,
): string {
  if (!identity) return incomingKey;
  const upcomingIdentities = batchContext?.upcomingIdentities;
  const incomingIdentities = new Set(collectSheetIdentityCanonicals_ACU(incomingSheet));
  if (incomingIdentities.size === 0) return incomingKey;
  const existing = candidate[incomingKey] as Sheet_ACU | undefined;
  const incomingName = canonicalizeDisplayName_ACU(incomingSheet.name);
  const sameNameKeys = Object.keys(candidate)
    .filter(key => key.startsWith('sheet_') && key !== incomingKey)
    .filter(key => {
      if (batchContext?.upcomingHiddenKeys?.has(key)) return false;
      const sheet = (candidate as Record<string, unknown>)[key];
      if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) return false;
      const identitySource = upcomingIdentities?.get(key) ?? (sheet as Sheet_ACU);
      // 两键已独立存在且本次未换名时，任何一侧的旧别名都不能接管另一张表。
      // 换名事件仍走逐事件匹配，保留无批次标识的旧存档语义。
      if (existing && incomingName === canonicalizeDisplayName_ACU(existing.name)) {
        return canonicalizeDisplayName_ACU(identitySource.name) === incomingName;
      }
      return collectSheetIdentityCanonicals_ACU(identitySource).some(name => incomingIdentities.has(name));
    })
    .sort();
  // 早期补表已把「旧甲改乙、新甲」一起落盘。随后旧甲的历史快照不能接管新甲。
  // 复用同批归并候选（已排除同批隐藏或即将让出名字的表），按已有持久键应用数据。
  // 无批次标识的旧模板仍须逐事件按名归并。
  if ((batchContext || stage.startsWith('sheet_replace'))
    && existing && incomingName && incomingName !== canonicalizeDisplayName_ACU(existing.name)
    && sameNameKeys.some(key => canonicalizeDisplayName_ACU((upcomingIdentities?.get(key) ?? candidate[key] as Sheet_ACU).name) === incomingName)) {
    incomingSheet.name = existing.name;
    incomingSheet.sourceData = { ...incomingSheet.sourceData, tableAliases: existing.sourceData?.tableAliases };
    sameNameKeys.length = 0;
  }
  const canonicalKey = candidate[incomingKey] ? incomingKey : sameNameKeys[0] ?? incomingKey;
  let before = candidate[canonicalKey] as Sheet_ACU | undefined;
  const canonicalName = canonicalizeDisplayName_ACU(incomingSheet.name);
  const rowCount = (sheet: Sheet_ACU | undefined): number => (Array.isArray(sheet?.content) ? Math.max(0, sheet!.content.length - 1) : 0);
  const canonicalRows = rowCount(before);
  for (const key of sameNameKeys) {
    if (key === canonicalKey) continue;
    const loser = candidate[key] as Sheet_ACU;
    const knownIds = new Set((before?.content || []).slice(1).filter(Array.isArray).map(row => String(row[0] ?? '').trim()));
    let overriddenRows = 0;
    let appendedRows = 0;
    for (const row of (loser?.content || []).slice(1)) {
      if (!Array.isArray(row)) continue;
      if (knownIds.has(String(row[0] ?? '').trim())) overriddenRows += 1;
      else appendedRows += 1;
    }
    before = before ? reuseSheetDataByName_ACU(before, loser, 'merge') : loser;
    delete candidate[key];
    registerReplayKeyRedirect_ACU(identity, key, canonicalKey);
    identity.merges.push({
      fromKey: key,
      toKey: canonicalKey,
      canonicalName,
      overriddenRows: mode === 'replace' ? 0 : overriddenRows,
      appendedRows: mode === 'replace' ? 0 : appendedRows,
      conflictingRowIds: [],
      droppedColumns: [],
      ...(mode === 'replace' ? { supersededRows: rowCount(loser) } : {}),
    });
  }
  if (before && mode !== 'replace') Object.assign(incomingSheet, reuseSheetDataByName_ACU(before, incomingSheet, mode));
  if (batchContext && batchContext.batchOtherIdentityNames.size > 0 && Array.isArray(incomingSheet.sourceData?.tableAliases)) {
    const filteredAliases = incomingSheet.sourceData.tableAliases.filter(alias => {
      const canonical = canonicalizeDisplayName_ACU(alias);
      return !canonical || !batchContext.batchOtherIdentityNames.has(canonical);
    });
    if (filteredAliases.length !== incomingSheet.sourceData.tableAliases.length) {
      incomingSheet.sourceData = { ...incomingSheet.sourceData };
      if (filteredAliases.length > 0) incomingSheet.sourceData.tableAliases = filteredAliases;
      else delete incomingSheet.sourceData.tableAliases;
    }
  }
  if (incomingKey !== canonicalKey) {
    incomingSheet.sourceData = { ...incomingSheet.sourceData };
    incomingSheet.sourceData.tableAliases = [...new Set([...(incomingSheet.sourceData.tableAliases || []), incomingKey])];
    registerReplayKeyRedirect_ACU(identity, incomingKey, canonicalKey);
    identity.merges.push({
      fromKey: incomingKey,
      toKey: canonicalKey,
      canonicalName,
      overriddenRows: 0,
      appendedRows: 0,
      conflictingRowIds: [],
      droppedColumns: [],
      ...(mode === 'replace' ? { supersededRows: canonicalRows } : {}),
    });
  }
  if (aliasContext?.enabled) invalidateReplayAliasContext_ACU(aliasContext);
  else if (metrics) metrics.aliasInvalidateCount += 1;
  logDebug_ACU(`[V2 Replay] 按名复用（${stage}）：${incomingKey}→${canonicalKey}, mode=${mode}。`);
  return canonicalKey;
}

/**
 * 严格回放中的同名 sheetKey 归并（正常语义，不是兼容修复）。
 *
 * 同一张逻辑表在旧历史与新模板中持有不同 key（模板导入/切换后的常见演进），
 * 若放任双 key 进入 SQL 段，物理表名解析必然冲突；用户期望的行为是"同名表直接合并
 * 到当前模板的表下"。归并只能在 JS state 为权威时执行（runtime 未加载 / 已 materialize），
 * 调用点：基底建立后、sheet checkpoint 应用后、进入 SQL 段 hydrate 前、回放结束时。
 * 幂等：无同名冲突时零改动。发生归并后 alias registry 必须失效（表身份证据已变化）。
 */
export function mergeSameNameSheetIdentitiesForReplay_ACU(
  state: TableDataObject_ACU,
  identity: ReplayIdentityMergeContext_ACU | null | undefined,
  stage: string,
  aliasContext?: ReplayAliasContext_ACU | null,
  metrics?: TableReplayMetricsV2_ACU,
): void {
  if (!identity) return;
  const merge = mergeLegacySheetIdentities_ACU(state, identity.preferredKeys, { distinctCurrentNames: identity.distinctCurrentNames });
  if (merge.remaps.length === 0) return;
  for (const remap of merge.remaps) {
    identity.merges.push(remap);
    registerReplayKeyRedirect_ACU(identity, remap.fromKey, remap.toKey);
  }
  if (aliasContext?.enabled) invalidateReplayAliasContext_ACU(aliasContext);
  else if (metrics) metrics.aliasInvalidateCount += 1;
  const detail = merge.remaps
    .map(remap => `${remap.fromKey}→${remap.toKey}「${remap.canonicalName}」（并入 ${remap.appendedRows} 行、同 id ${remap.overriddenRows} 行`
      + `${remap.conflictingRowIds.length > 0 ? `、冲突 ${remap.conflictingRowIds.length} 行` : ''}`
      + `${remap.droppedColumns.length > 0 ? `、丢弃列 ${remap.droppedColumns.join('/')}` : ''}）`)
    .join('；');
  const hasLoss = merge.remaps.some(remap => remap.conflictingRowIds.length > 0 || remap.droppedColumns.length > 0);
  const message = `[V2 Replay] 同名 sheetKey 身份归并（${stage}）：${detail}。原 storage frame 未修改；下次 checkpoint 固化后历史只保留归并后的 key。`;
  if (hasLoss) logWarn_ACU(message);
  else logDebug_ACU(message);
}

async function ensureSqlReplayRuntime_ACU(
  runtime: SqlReplayRuntime_ACU,
  state: TableDataObject_ACU,
  options: { legacyDuplicateRowIds?: boolean; metrics?: TableReplayMetricsV2_ACU; identity?: ReplayIdentityMergeContext_ACU | null } = {},
  context?: ReplayAliasContext_ACU | null,
): Promise<void> {
  // 惰性 hydrate：仅在进入下一 SQL 段时从最新 `state` 加载一次。
  // SQLite 已是当前权威状态时直接复用，禁止在每 operation 后重建。
  if (runtime.mode === 'sqlite_loaded') return;
  // 进入 SQL 段前 JS state 是权威：先归并同名 key，否则 hydrate 的物理表名解析必然冲突。
  mergeSameNameSheetIdentitiesForReplay_ACU(state, options.identity, 'sql hydrate', context, options.metrics);
  if (runtime.mode === 'js_materialized' && runtime.loaded) {
    // 状态机不变量：js_materialized 时 SQLite 必须已 dispose（见 materialize），
    // 因此这里的 loaded 只可能来自未 materialize 的初始构造，按未加载处理。
    disposeSqlReplayRuntime_ACU(runtime);
  }
  // The snapshot handed to SQLite comes from persisted history, so legacy
  // identity must be restored before strict hydrate. The export path below
  // stays strict: by then every row has an identity, and a defect there would
  // be ours, not the historical data's.
  if (!options.legacyDuplicateRowIds) normalizeHistoricalReplayState_ACU(state, 'snapshot');
  await runtime.engine.init();
  if (options.legacyDuplicateRowIds) runtime.syncBridge.loadSpv79LegacyDuplicateRowIdHistory(state);
  // 回放必须复现写入时的 runtime schema：运行时 provider 以 allowRuntimeDdlFallback 加载，
  // 显式 DDL 无法在 SQLite 执行时（如尾逗号）首条 CREATE TABLE 会回退为 fallback schema 并继续写入。
  // 回放若拒绝同一回退，写入基底与回放基底必然分叉，触发写入守卫且该聊天永久无法填表。
  // 回退仍只覆盖首条 CREATE TABLE 失败；行数据、约束与映射错误照旧 fail-closed，sourceData.ddl 不改写。
  else runtime.syncBridge.loadFromTableData(state, {
    strict: true,
    allowRuntimeDdlFallback: true,
    ...(runtime.preserveTextValuesOverride !== undefined ? { preserveTextValues: runtime.preserveTextValuesOverride } : {}),
  });
  if (options.metrics) {
    options.metrics.sqliteHydrateCount += 1;
  }
  runtime.loaded = true;
  runtime.mode = 'sqlite_loaded';
}

export function getExportedSqlReplayRuntimeState_ACU(
  runtime: SqlReplayRuntime_ACU,
  state: TableDataObject_ACU,
  options: { legacyDuplicateRowIds?: boolean } = {},
): TableDataObject_ACU {
  if (!runtime.loaded) return deepClone_ACU(state);
  const mate = (state.mate || { type: 'acu', version: 1 }) as Mate_ACU;
  const next = options.legacyDuplicateRowIds
    ? runtime.syncBridge.exportSpv79LegacyDuplicateRowIdHistory(mate)
    : runtime.syncBridge.exportToTableData(mate, { strict: true });
  if (!options.legacyDuplicateRowIds) normalizeReplayState_ACU(next, 'SQL 导出结果');
  return next;
}

function exportSqlReplayRuntime_ACU(
  runtime: SqlReplayRuntime_ACU,
  state: TableDataObject_ACU,
  options: { legacyDuplicateRowIds?: boolean } = {},
): void {
  if (!runtime.loaded) return;
  replaceState_ACU(state, getExportedSqlReplayRuntimeState_ACU(runtime, state, options));
}

/**
 * 单一转换入口（SQLite → JS）：严格导出 SQLite 到 `state`，成功后 dispose Database
 * 并将 runtime 标记为未加载。任何离开 SQL 段的路径（JS-native operation、sheet
 * checkpoint、replay 结束）都必须先经过这里，确保不再出现新旧双 Database 同时存活。
 */
export async function materializeSqlRuntimeToState_ACU(
  runtime: SqlReplayRuntime_ACU,
  state: TableDataObject_ACU,
  options: { legacyDuplicateRowIds?: boolean; metrics?: TableReplayMetricsV2_ACU } = {},
): Promise<void> {
  if (runtime.mode !== 'sqlite_loaded' || !runtime.loaded) return;
  const exported = getExportedSqlReplayRuntimeState_ACU(runtime, state, options);
  if (options.metrics) options.metrics.sqliteMaterializeCount += 1;
  // 先导出成功再 dispose：导出抛错时保持 SQLite 权威状态不变，由上层 finally 清理。
  replaceState_ACU(state, exported);
  disposeSqlReplayRuntime_ACU(runtime);
}

function buildReplayCandidate_ACU(
  runtime: SqlReplayRuntime_ACU | null,
  state: TableDataObject_ACU,
  options: { legacyDuplicateRowIds?: boolean } = {},
): TableDataObject_ACU {
  // SQLite 已加载时返回 SQLite 权威状态（不 dispose；dispose 由
  // materializeSqlRuntimeToState_ACU 在 JS 路径的提交前统一执行）。
  return runtime?.loaded
    ? getExportedSqlReplayRuntimeState_ACU(runtime, state, options)
    : deepClone_ACU(state);
}

function isReplayedColumnAddition_ACU(
  ref: V2FrameRef_ACU | undefined, key: string, previous: Sheet_ACU | undefined, headers: (string | null)[],
  inherited?: import('./new-column-fill').NewColumnFill_ACU[],
): boolean {
  // 结构事件携带的是变更前摘要。已在摘要中的同一列属于后来的替换，不是原加列。
  return !!previous && !!ref?.frame.newColumnProgress?.[key]?.some(column =>
    !inherited?.some(c => c.header === column.header)
    && headers.includes(column.header) && previous.content[0].includes(column.header));
}

type HiddenReplaySheets_ACU = Map<string, { preHide: Sheet_ACU; sameFrame: Set<string> }>;

// 仅看隐藏所在帧、屏障之前实际写过的行。日志已按回放顺序归一，同帧的后续写入不参与。
function sameFrameRowsBeforeHide_ACU(
  frame: TableStorageFrameV2_ACU,
  afterSeq: number,
  key: string,
  identity?: ReplayIdentityMergeContext_ACU | null,
): Set<string> {
  const rows = new Set<string>();
  for (const entry of getReplayOrderedFrameLogEntries_ACU(frame, { warnOnRepair: false })) {
    if (entry.seq > afterSeq) break;
    for (const op of entry.operations?.length ? entry.operations : entry.patches ?? []) {
      if ('sheetKey' in op && redirectReplaySheetKey_ACU(identity, op.sheetKey) !== key) continue;
      if (op.kind === 'row_upsert' || op.kind === 'row_delete') {
        rows.add(String(op.rowId).trim());
      } else if (op.kind === 'sheet_replace' || op.kind === 'data_replace') {
        const replacement = op.kind === 'sheet_replace' ? op.sheet : op.data[key] as Sheet_ACU | undefined;
        for (const row of replacement?.content.slice(1) ?? []) if (row[0]) rows.add(row[0]);
      }
    }
  }
  return rows;
}

async function applySheetCheckpointsForReplay_ACU(
  state: TableDataObject_ACU,
  checkpoints: TableSheetCheckpointV2_ACU[],
  runtime: SqlReplayRuntime_ACU | null,
  metrics?: TableReplayMetricsV2_ACU,
  context?: ReplayAliasContext_ACU | null,
  identity?: ReplayIdentityMergeContext_ACU | null,
  allFrameTimelineCheckpoints?: readonly TableSheetCheckpointV2_ACU[],
  ref?: V2FrameRef_ACU,
  hiddenSheets?: HiddenReplaySheets_ACU,
  pendingColumns?: ReadonlyMap<string, Set<string>>,
): Promise<void> {
  if (checkpoints.length === 0) return;
  if (context?.enabled) invalidateReplayAliasContext_ACU(context);
  else if (metrics) metrics.aliasInvalidateCount += checkpoints.length;
  // sheet checkpoint 属 JS 语义：离开 SQL 段先 materialize（导出并 dispose）。
  if (runtime) await materializeSqlRuntimeToState_ACU(runtime, state, { metrics });
  const candidate = deepClone_ACU(state);
  applyReplaySheetDefinitions_ACU(candidate, checkpoints, identity, allFrameTimelineCheckpoints, context, metrics, ref, hiddenSheets, pendingColumns);
  replaceState_ACU(state, candidate);
}

function applyReplaySheetDefinitions_ACU(
  candidate: TableDataObject_ACU,
  checkpoints: TableSheetCheckpointV2_ACU[],
  identity?: ReplayIdentityMergeContext_ACU | null,
  allFrameTimelineCheckpoints?: readonly TableSheetCheckpointV2_ACU[],
  context?: ReplayAliasContext_ACU | null,
  metrics?: TableReplayMetricsV2_ACU,
  ref?: V2FrameRef_ACU,
  hiddenSheets?: HiddenReplaySheets_ACU,
  pendingColumns?: ReadonlyMap<string, Set<string>>,
): void {
  for (let index = 0; index < checkpoints.length; index += 1) {
    const checkpoint = checkpoints[index];
    const key = redirectReplaySheetKey_ACU(identity, checkpoint.sheetKey);
    if (checkpoint.timeline?.kind === 'sheet_hide') {
      // 只按重定向后的表键保存本次回放的行，不跨键按表名恢复。
      if (Object.prototype.hasOwnProperty.call(candidate, key)) {
        if (hiddenSheets && ref) {
          const sameFrame = sameFrameRowsBeforeHide_ACU(ref.frame, checkpoint.timeline.afterSeq, key, identity);
          hiddenSheets.set(key, { preHide: candidate[key] as Sheet_ACU, sameFrame });
        }
        delete candidate[key];
      }
    } else {
      // 模板结构事件按名保留数据；普通单表快照仍保留显式数据替换语义。
      const sheet = deepClone_ACU(checkpoint.data);
      // 只有带行的恢复快照才消费隐藏前的回放结果；仅表头的写入锚点仍按原语义生效。
      const hidden = checkpoint.timeline?.kind === 'sheet_reveal' && sheet.content.length > 1
        ? hiddenSheets?.get(key) : undefined;
      if (hidden) hiddenSheets?.delete(key);
      const previous = hidden?.preHide ?? candidate[key] as Sheet_ACU | undefined;
      // 引入或恢复时的旧表头不代表删除了追平已前移、尚未到达原加列楼层的列。
      const pending = pendingColumns?.get(key);
      if (previous && pending?.size
        && (checkpoint.timeline?.kind === 'sheet_introduction' || checkpoint.timeline?.kind === 'sheet_reveal')) {
        const later = previous.content[0].filter((name): name is string => !!name && pending.has(name) && !sheet.content[0].includes(name));
        if (later.length) {
          const extended = appendCorrectionColumns_ACU(sheet, previous, later);
          sheet.sourceData = extended.sourceData;
          sheet.content[0] = extended.content[0];
          // 快照独有的行也要与扩展后的表头等宽。
          const padding = Array(later.length).fill(null);
          for (let i = 1; i < sheet.content.length; i++) sheet.content[i].push(...padding);
        }
      }
      if (previous && (hidden || (checkpoint.timeline?.kind === 'sheet_rebase' && checkpoint.reason === 'schema_change'
        && checkpoint.commitBatchId && isReplayedColumnAddition_ACU(ref, checkpoint.sheetKey, previous, sheet.content[0],
          checkpoint.scheduleSummary?.newColumns)))) {
        const defaults = new Map(sheet.content.slice(1).map(row => [row[0], row]));
        const indices = sheet.content[0].map(name => previous.content[0].indexOf(name));
        const added = ref?.frame.newColumnProgress?.[checkpoint.sheetKey];
        const project = (prior: (string | null)[]) => indices.map((index, i) =>
          index < 0 || (!hidden && prior[index] === null && added?.some(c => c.header === sheet.content[0][i]))
            ? defaults.get(prior[0])?.[i] ?? null : prior[index]);
        if (hidden) {
          // 恢复以快照为底，保留同帧写入及日志被清理后仅快照仍有的行。
          for (const prior of previous.content.slice(1)) {
            if (prior[0] && !hidden.sameFrame.has(prior[0])) defaults.set(prior[0], project(prior));
          }
          sheet.content = [sheet.content[0], ...defaults.values()];
        } else {
          // 加列以回放的行集合与顺序为准。
          sheet.content = [sheet.content[0], ...previous.content.slice(1).map(project)];
        }
      }
      const batchSource = allFrameTimelineCheckpoints ?? checkpoints;
      const batchIndex = allFrameTimelineCheckpoints ? allFrameTimelineCheckpoints.indexOf(checkpoint) : index;
      const batchContext = resolveCommitBatchIdentityContext_ACU(
        batchSource,
        batchIndex >= 0 ? batchIndex : index,
        identity,
      );
      const targetKey = supersedeSameNameSheetForReplay_ACU(
        candidate,
        redirectReplaySheetKey_ACU(identity, checkpoint.sheetKey),
        sheet,
        identity,
        `sheet checkpoint ${checkpoint.timeline?.kind ?? 'untimed'}@${checkpoint.sheetKey}`,
        context,
        metrics,
        checkpoint.timeline && checkpoint.reason === 'schema_change'
          ? sheet.content?.length > 1 ? 'merge' : 'structure'
          : candidate[checkpoint.sheetKey] ? 'replace' : 'merge',
        batchContext,
      );
      if (checkpoint.sheetKey !== targetKey) {
        sheet.sourceData = { ...sheet.sourceData, tableAliases: [...new Set([...(sheet.sourceData?.tableAliases || []), checkpoint.sheetKey])] };
      }
      candidate[targetKey] = sheet;
    }
  }
}

/**
 * 休眠表（非首列空业务表头）在 SQL 活动路径中不建表，其历史 sql_sheet_batch 写入已无保留价值。
 * 目标表在当前 replay state 中处于休眠，或缺失且当前模板同 key 表处于休眠时跳过（也不补锚）。
 * 含结构 SQL 的 operation、以及缺失且模板中也无法确认休眠的目标表，仍按原语义执行（fail-closed）。
 */
export function shouldSkipDormantSqlSheetBatchForReplay_ACU(
  state: TableDataObject_ACU,
  operation: TableMutationOperationV2_ACU,
  identity: ReplayIdentityMergeContext_ACU,
  template: TableDataObject_ACU | null | undefined,
): boolean {
  if (!operation || operation.kind !== 'sql_sheet_batch' || typeof operation.sheetKey !== 'string') return false;
  const statements = Array.isArray(operation.statements) ? operation.statements : [];
  if (statements.some(statement => /^\s*(CREATE|ALTER|DROP|RENAME)\b/i.test(String(statement || '')))) return false;
  const resolvedKey = redirectReplaySheetKey_ACU(identity, operation.sheetKey);
  const sheet = (state as Record<string, unknown>)[resolvedKey] as Sheet_ACU | undefined;
  if (sheet && typeof sheet === 'object' && !Array.isArray(sheet)) return !isSqlActiveTemplateSheet_ACU(sheet);
  // 被同名归并的 loser key：数据在 winner 表里，按原语义经别名回放。
  if (identity.loserKeys.has(operation.sheetKey)) return false;
  const templateSheet = (template as Record<string, unknown> | null | undefined)?.[operation.sheetKey] as Sheet_ACU | undefined;
  return !!templateSheet
    && typeof templateSheet === 'object'
    && !Array.isArray(templateSheet)
    && !isSqlActiveTemplateSheet_ACU(templateSheet);
}

function buildReplaySqlTableAliases_ACU(
  state: TableDataObject_ACU,
  operation: Extract<TableMutationOperationV2_ACU, { kind: 'sql_batch' | 'sql_sheet_batch' }>,
  metrics?: TableReplayMetricsV2_ACU,
  context?: ReplayAliasContext_ACU | null,
): { aliases: Map<string, string>; conflicts: Set<string>; physicalNames: ReadonlyMap<string, string> | null } {
  const isPlainSqlIdentifier = (value: unknown): value is string => (
    typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_$]*$/.test(value)
  );

  // 基础 registry（buildSheetTableAliasMap_ACU + 短 sheetKey 别名）在同一
  // stateEpoch 内不变，按 epoch 缓存；operation 特有的历史 tableName 是
  // per-operation 派生叠加（派生副本，不污染缓存）。
  const useCache = Boolean(context?.enabled);
  // 冷构建路径：整个 state 的物理表名只解析一次（O(S^2) → O(S) 拼音计算），
  // 短 key 循环与 sql_sheet_batch 分支全部查 Map；缓存命中路径不重解析。
  const resolvedPhysicalNames = useCache && context!.tableAliasRegistry
    ? null
    : resolvePhysicalTableNames_ACU(state);
  let sharedRegistry: SheetAliasMapResult_ACU;
  let baseConflicts: Set<string>;
  if (useCache && context!.tableAliasRegistry && context!.tableConflictRegistry) {
    sharedRegistry = { aliases: context!.tableAliasRegistry, conflicts: context!.tableConflictRegistry };
    baseConflicts = context!.tableConflictRegistry;
    if (metrics) metrics.aliasCacheHitCount += 1;
  } else {
    sharedRegistry = buildSheetTableAliasMap_ACU([state], {
      includeExtendedAliases: true,
      // 冷构建已解析一次：直接复用，避免 buildSheetTableAliasMap_ACU 内重解析。
      preResolvedPhysicalNames: resolvedPhysicalNames ? [resolvedPhysicalNames] : undefined,
    });
    baseConflicts = new Set(sharedRegistry.conflicts);
    // 短 sheetKey 别名也属基础不变部分，合并进基础 registry。
    const addBaseAlias = (alias: unknown, runtimeName: string): void => {
      const normalized = decodeSqlIdentifier_ACU(alias).normalize('NFKC').trim().toLocaleLowerCase('en-US');
      if (!normalized || baseConflicts.has(normalized) || sharedRegistry.conflicts.has(normalized)) return;
      const existing = sharedRegistry.aliases.get(normalized);
      if (existing && existing !== runtimeName) {
        sharedRegistry.aliases.delete(normalized);
        baseConflicts.add(normalized);
        return;
      }
      sharedRegistry.aliases.set(normalized, runtimeName);
    };
    for (const [sheetKey, value] of Object.entries(state)) {
      if (!sheetKey.startsWith('sheet_')) continue;
      const sheet = value as Sheet_ACU;
      const runtimeName = resolvedPhysicalNames
        ? getPhysicalTableNameFromResolvedMap_ACU(resolvedPhysicalNames, sheetKey)
        : getPhysicalTableNameForSheet_ACU(state, sheetKey);
      if (isPlainSqlIdentifier(sheetKey.slice('sheet_'.length))) addBaseAlias(sheetKey.slice('sheet_'.length), runtimeName);
    }
    if (useCache) {
      context!.tableAliasRegistry = sharedRegistry.aliases;
      context!.tableConflictRegistry = baseConflicts;
    }
    if (metrics) metrics.tableAliasBuildCount += 1;
  }

  // 派生副本：当前 operation 专属的历史 tableName 别名叠加。
  const aliases = new Map(sharedRegistry.aliases);
  const conflicts = new Set(baseConflicts);
  const addAlias = (alias: unknown, runtimeName: string): void => {
    const normalized = decodeSqlIdentifier_ACU(alias).normalize('NFKC').trim().toLocaleLowerCase('en-US');
    if (!normalized || conflicts.has(normalized) || baseConflicts.has(normalized)) return;
    const existing = aliases.get(normalized);
    if (existing && existing !== runtimeName) {
      aliases.delete(normalized);
      conflicts.add(normalized);
      return;
    }
    aliases.set(normalized, runtimeName);
  };
  if (operation.kind === 'sql_sheet_batch') {
    // operation.tableName 是写入当时的历史物理表名，属于历史事实。
    // 表可能已改名（原名/拼音名互换）或该 sheetKey 暂不在当前 replay state 中，
    // 但只要能确定目标运行时表，就必须为历史名注册别名，否则这条增量会以
    // no such table 让整次回放失败。
    let target: string | null = null;
    if (state[operation.sheetKey]) {
      target = resolvedPhysicalNames
        ? getPhysicalTableNameFromResolvedMap_ACU(resolvedPhysicalNames, operation.sheetKey)
        : getPhysicalTableNameForSheet_ACU(state, operation.sheetKey);
      const historical = decodeSqlIdentifier_ACU(operation.tableName).trim().toLowerCase();
      const existingTarget = aliases.get(historical);
      if (historical && existingTarget && existingTarget !== target) {
        throw new Error(
          `[V2 Replay] sql_sheet_batch 历史表名与其他 Sheet 冲突：sheetKey=${operation.sheetKey}, tableName=${operation.tableName}, target=${target}, occupiedBy=${existingTarget}。`,
        );
      }
    } else {
      // sheetKey 不在 state 中时，退而按历史表名在已注册别名里定位目标表。
      const historical = decodeSqlIdentifier_ACU(operation.tableName).trim().toLowerCase();
      target = aliases.get(historical) || null;
    }
    if (target) addAlias(operation.tableName, target);
  }
  return { aliases, conflicts, physicalNames: resolvedPhysicalNames };
}

// 重绑早于 runBatch，原错误没有 SQL 序号。只在失败时逐句复现重绑，
// 不执行 SQL，不包装原错误（扫描器依赖其类型、code 与文案）。
const failedRebindIndex_ACU = new WeakMap<Error, number>();

function rebindReplayBatch_ACU(statements: string[], rebind: (batch: string[]) => string[]): string[] {
  try {
    return rebind(statements);
  } catch (error) {
    if (error instanceof Error) {
      for (const [index, statement] of statements.entries()) {
        try {
          rebind([statement]);
        } catch {
          failedRebindIndex_ACU.set(error, index);
          break;
        }
      }
    }
    throw error;
  }
}

/** 返回 normalizeSqlStatementsForReplay_ACU 后的序号，裁剪时须映射回原 statements。 */
export function getFailedReplaySqlIndex_ACU(error: unknown): number | null {
  const cause = error instanceof V2ReplayOperationError_ACU ? error.cause : error;
  if (!(cause instanceof Error)) return null;
  const rebound = failedRebindIndex_ACU.get(cause);
  if (rebound !== undefined) return rebound;
  const match = /^第 (\d+) 条语句失败:/.exec(cause.message);
  return match ? Number(match[1]) - 1 : null;
}

async function applySqlBatchOperationV2_ACU(
  state: TableDataObject_ACU,
  operation: Extract<TableMutationOperationV2_ACU, { kind: 'sql_batch' | 'sql_sheet_batch' }>,
  runtime: SqlReplayRuntime_ACU,
  supplementalTemplate: TableDataObject_ACU | null | undefined,
  options: { legacyDuplicateRowIds?: boolean; metrics?: TableReplayMetricsV2_ACU; identity?: ReplayIdentityMergeContext_ACU | null } = {},
  context?: ReplayAliasContext_ACU | null,
): Promise<void> {
  const statements = normalizeSqlStatementsForReplay_ACU(operation.statements || []);
  if (statements.length === 0) return;
  if (options.metrics) options.metrics.sqlOperationCount += statements.length;
  await ensureSqlReplayRuntime_ACU(runtime, state, options, context);
  // 结构 SQL（CREATE/ALTER/DROP/RENAME）改变 runtime schema，无法证明与 JS
  // state 在连续语句间保持同步；首版对含结构 SQL 的 operation 强制走冷 registry
  // 路径（本次重建，不读取也不写入缓存），保证后续 DML 仍可用同 epoch 缓存。
  const hasStructuralSql = statements.some(statement => /^\s*(CREATE|ALTER|DROP|RENAME)\b/i.test(statement));
  const effectiveContext = hasStructuralSql ? null : context;
  const { aliases, conflicts, physicalNames } = buildReplaySqlTableAliases_ACU(state, operation, options.metrics, effectiveContext);
  const replayStatements = rebindReplayBatch_ACU(statements, batch => rebindSqlMutationTableReferences_ACU(batch, aliases, {
    lenient: true,
    ambiguousAliases: conflicts,
  }));
  // 列名重绑（计划 Phase 4）：仅 sql_sheet_batch 执行。sql_batch 是旧无归属类型，
  // 不做列重绑（计划 3.2）。表重绑已把目标表改写为当前物理名，故列别名以该
  // 物理名为 key 查询。列重绑抛错原样交给调用点的既有 wrapper 附加
  // messageIndex / seq / operationIndex 上下文；不提供 lenient（计划 4.1）。
  let columnReboundStatements = replayStatements;
  if (operation.kind === 'sql_sheet_batch'
    && typeof operation.sheetKey === 'string'
    && state[operation.sheetKey]) {
    const sheetKey = operation.sheetKey;
    const targetTableName = physicalNames
      ? getPhysicalTableNameFromResolvedMap_ACU(physicalNames, sheetKey)
      : getPhysicalTableNameForSheet_ACU(state, sheetKey);
    // 每个 operation 内构造：补锚经 commitReplayCandidate_ACU 更新 state 后，
    // 这里天然拿到补锚后的最新 state，无需额外重建（计划 4.3 确认项）。
    // target-first（计划 5.2）：target=state（checkpoint 权威），
    // supplemental=当前模板 header-only（只提供别名证据，绝不提供目标列）。
    // 列 registry 按 stateEpoch + supplementalFingerprint 缓存（阶段 B），
    // 并按 physicalName 惰性构建（阶段 D）：同一 epoch 内每张被 sql_sheet_batch
    // 命中的表只构建一次；结构 SQL 操作强制冷构建且不写入缓存（与表 alias 同策略）。
    // columnAliasBuildCount 语义 = 每 epoch 每命中表一次构建（与既有单表断言一致）。
    const useColumnCache = Boolean(context?.enabled) && !hasStructuralSql;
    const targetTableKey = targetTableName.toLowerCase();
    let columnResult: SheetColumnAliasMapResult_ACU | null = null;
    if (useColumnCache && context!.columnAliasRegistry) {
      // 命中本表已缓存的 registry（同一 epoch 内第二次及以后的 sql_sheet_batch）。
      columnResult = context!.columnAliasRegistry.get(targetTableKey) || null;
      // 命中即计数；未命中会走下方冷构建并累加 columnAliasBuildCount。
      if (columnResult && options.metrics) options.metrics.aliasCacheHitCount += 1;
    }
    if (!columnResult) {
      columnResult = buildSheetColumnAliasMap_ACU(state, {
        supplementalSources: [supplementalTemplate],
        skipInvalidSupplementalSources: true,
        // 惰性：只构建本 operation 命中的单张表（阶段 D）。等价性前提已由
        // resolvePhysicalTableNames_ACU fail-loud 冲突保证：无物理名冲突时单表
        // 构建与整库构建对该 physicalName 的 aliases/conflicts/evidence 逐字节一致。
        targetSheetKeys: new Set([sheetKey]),
      });
      if (useColumnCache) {
        if (!context!.columnAliasRegistry) context!.columnAliasRegistry = new Map();
        context!.columnAliasRegistry.set(targetTableKey, columnResult);
      }
      if (options.metrics) options.metrics.columnAliasBuildCount += 1;
    }
    const { aliases: columnAliases, conflicts: columnConflicts, sourceByAlias, conflictCandidates } = columnResult;
    const evidenceByAlias = sourceByAlias.get(targetTableName);
    const candidatesByAlias = conflictCandidates.get(targetTableName);
    let reboundCount = 0;
    columnReboundStatements = rebindReplayBatch_ACU(replayStatements, batch => rebindSqlMutationColumnReferences_ACU(
      batch,
      columnAliases,
      targetTableName,
      {
        ambiguousColumns: columnConflicts.get(targetTableName),
        // Phase 6：歧义拒绝时给出全部候选列与各自证据来源。
        resolveAmbiguity: candidatesByAlias
          ? alias => candidatesByAlias.get(alias.toLowerCase()) || []
          : undefined,
        onRebound: ({ from, to }) => {
          reboundCount += 1;
          // 阶段 B：列重绑日志聚合。历史长 SQL 段会产生大量重绑，逐条 warn
          // 会在主线程制造 console 开销并淹没真实告警；仅显式诊断开关下输出明细。
          if (settings_ACU.performanceDiagnosticsEnabled) {
            logWarn_ACU(
              `[V2 Replay][column-rebind] sheetKey=${sheetKey}, from=${from}, to=${to}, `
              + `evidence=${evidenceByAlias?.get(from.toLowerCase()) || 'unknown'}`,
            );
          }
        },
      },
    ));
    if (options.metrics) options.metrics.columnRebindCount += reboundCount;
  }
  const params = Array.isArray(operation.params) ? operation.params : undefined;
  runtime.engine.runBatch(columnReboundStatements, params);
}


function assertMetaUpdateDoesNotChangeDdl_ACU(patch: Extract<TablePatchV2_ACU, { kind: 'meta_update' }>): void {
  const sourceData = patch.meta?.sourceData;
  if (sourceData && typeof sourceData === 'object' && !Array.isArray(sourceData)
    && Object.prototype.hasOwnProperty.call(sourceData, 'ddl')) {
    throw new Error(
      '[V2 Replay] legacy meta_update.sourceData.ddl 无法安全回放；该结构变更需要迁移为 sheet_schema_migrate 或 sheet_replace。',
    );
  }
}

function applyTablePatchLegacyDuplicateRowIds_ACU(
  state: TableDataObject_ACU,
  patch: TablePatchV2_ACU,
  toleranceReport?: LegacyToleranceReport_ACU,
): void {
  if (patch.kind === 'sheet_replace') {
    state[patch.sheetKey] = deepClone_ACU(patch.sheet);
    return;
  }
  const sheet = state[patch.sheetKey] as Sheet_ACU | undefined;
  if (!sheet || !Array.isArray(sheet.content)) {
    logWarn_ACU(`[V2 Replay] SPv7.9 兼容回放跳过缺少表或 content 的 patch: ${patch.sheetKey}`);
    return;
  }
  if (patch.kind === 'row_upsert') {
    if (!Array.isArray(patch.cells)) throw new Error(`[V2 Replay] legacy row_upsert cells 必须是数组：sheetKey=${patch.sheetKey}。`);
    const rowId = String(patch.rowId ?? patch.cells[0] ?? '').trim();
    if (!rowId) throw new Error(`[V2 Replay] legacy row_upsert 缺少 row_id：sheetKey=${patch.sheetKey}。`);
    const rowIndex = sheet.content.findIndex((row, index) => index > 0 && Array.isArray(row) && String(row[0] ?? '').trim() === rowId);
    const row = deepClone_ACU(patch.cells);
    if (row.length > 0) row[0] = rowId;
    if (rowIndex >= 0) sheet.content[rowIndex] = row;
    else sheet.content.push(row);
    if (toleranceReport) toleranceReport.lenientRowUpserts += 1;
    return;
  }
  if (patch.kind === 'row_delete') {
    const rowId = String(patch.rowId ?? '').trim();
    sheet.content = sheet.content.filter((row, index) => index === 0 || !Array.isArray(row) || String(row[0] ?? '').trim() !== rowId);
    return;
  }
  if (toleranceReport) {
    const sourceData = patch.meta?.sourceData;
    if (sourceData && typeof sourceData === 'object' && !Array.isArray(sourceData)
      && Object.prototype.hasOwnProperty.call(sourceData, 'ddl')) {
      // spv7.9 语义：meta_update.sourceData（含 ddl）按 Object.assign 合并应用。
      toleranceReport.legacyMetaUpdateDdlApplied += 1;
      logWarn_ACU(`[V2 Compat Replay] legacy meta_update.sourceData.ddl 按 spv7.9 语义应用：sheetKey=${patch.sheetKey}。`);
    }
  } else {
    assertMetaUpdateDoesNotChangeDdl_ACU(patch);
  }
  const meta = deepClone_ACU(patch.meta || {});
  if (meta.name !== undefined) sheet.name = meta.name;
  if (meta.orderNo !== undefined) sheet.orderNo = meta.orderNo;
  if (meta.updateConfig !== undefined) sheet.updateConfig = meta.updateConfig;
  if (meta.exportConfig !== undefined) sheet.exportConfig = meta.exportConfig;
  if (meta.sourceData !== undefined) sheet.sourceData = { ...sheet.sourceData, ...(meta.sourceData as Record<string, unknown>) };
}

// 仅预看本条日志尚未回放的改名。互换和让位链按各键最后一次改名判断，不能把暂时重名当成占用。
function resolveEntryRenameTargets_ACU(
  state: TableDataObject_ACU, operations: readonly (TableMutationOperationV2_ACU | TablePatchV2_ACU)[],
  start: number, identity?: ReplayIdentityMergeContext_ACU,
): ReadonlyMap<string, string> {
  const targets = new Map<string, string>();
  for (let i = start; i < operations.length; i++) {
    const op = operations[i];
    if (op?.kind !== 'meta_update' || op.meta?.name === undefined) continue;
    targets.set(redirectReplaySheetKey_ACU(identity, op.sheetKey), canonicalizeDisplayName_ACU(op.meta.name));
  }
  if (!targets.size) return targets;
  // 链尾不能让位时，原名仍被占用，沿链回退；每轮至少撤销一个改名才继续。
  const keys = Object.keys(state).filter(key => key.startsWith('sheet_'));
  while (targets.size) {
    const occupied = new Set<string>();
    const conflicts = new Set<string>();
    for (const key of keys) {
      const name = targets.get(key) ?? canonicalizeDisplayName_ACU((state[key] as Sheet_ACU)?.name);
      if (name && occupied.has(name)) conflicts.add(name);
      occupied.add(name);
    }
    const before = targets.size;
    for (const [key, name] of targets) {
      if (conflicts.has(name)) targets.delete(key);
    }
    if (targets.size === before) break;
  }
  return targets;
}

export function applyTablePatchV2_ACU(
  state: TableDataObject_ACU, patch: TablePatchV2_ACU,
  pendingColumns?: ReadonlyMap<string, Set<string>>,
  entryNames?: ReadonlyMap<string, string>,
): void {
  if (patch.kind === 'sheet_replace') {
    state[patch.sheetKey] = deepClone_ACU(patch.sheet);
    return;
  }

  const sheet = state[patch.sheetKey] as Sheet_ACU | undefined;
  if (!sheet || !Array.isArray(sheet.content)) {
    const isLegacyRowUpsertDelete = patch.kind === 'row_upsert'
      && Array.isArray(patch.cells)
      && isEmptyCanonicalRowId_ACU(patch.cells[0]);
    if (isLegacyRowUpsertDelete) {
      throw new Error(
        `[V2 Replay] legacy row_upsert 删除目标 Sheet 缺失或 content 非法：sheetKey=${patch.sheetKey}。`,
      );
    }
    logWarn_ACU(`[V2 Replay] 跳过 patch，缺少表或 content: ${patch.sheetKey}`);
    return;
  }

  if (patch.kind === 'row_upsert') {
    if (!Array.isArray(patch.cells)) {
      throw new Error(`[V2 Replay] row_upsert cells 必须是数组：sheetKey=${patch.sheetKey}。`);
    }
    const nextCells = deepClone_ACU(patch.cells);
    const header = sheet.content[0];
    if (isEmptyCanonicalRowId_ACU(nextCells[0])) {
      const targetRowId = String(patch.rowId ?? '').trim();
      if (!targetRowId) {
        throw new Error(`[V2 Replay] legacy row_upsert 删除缺少 row_id：sheetKey=${patch.sheetKey}。`);
      }
      if (!Array.isArray(header) || header[0] !== 'row_id') {
        throw new Error(`[V2 Replay] legacy row_upsert 删除要求 row_id 表头：sheetKey=${patch.sheetKey}。`);
      }
      const matchingIndexes = sheet.content.reduce<number[]>((indexes, row, index) => {
        if (index > 0 && Array.isArray(row) && String(row[0] ?? '').trim() === targetRowId) indexes.push(index);
        return indexes;
      }, []);
      if (matchingIndexes.length === 0) {
        throw new Error(`[V2 Replay] legacy row_upsert 删除目标 row_id 不存在：sheetKey=${patch.sheetKey}。`);
      }
      if (matchingIndexes.length > 1) {
        throw new Error(`[V2 Replay] legacy row_upsert 删除遇到重复 row_id：sheetKey=${patch.sheetKey}。`);
      }
      sheet.content.splice(matchingIndexes[0], 1);
      return;
    }
    const rowId = String(patch.rowId ?? '').trim();
    const cellsRowId = String(nextCells[0]).trim();
    if (!rowId || rowId !== cellsRowId) {
      throw new Error(`[V2 Replay] row_upsert 身份不一致：sheetKey=${patch.sheetKey}。`);
    }
    if (!Array.isArray(header) || header[0] !== 'row_id') {
      throw new Error(`[V2 Replay] row_upsert 要求 row_id 表头：sheetKey=${patch.sheetKey}。`);
    }
    const matchingIndexes = sheet.content.reduce<number[]>((indexes, row, index) => {
      if (index > 0 && Array.isArray(row) && String(row[0] ?? '').trim() === rowId) indexes.push(index);
      return indexes;
    }, []);
    if (matchingIndexes.length > 1) {
      throw new Error(`[V2 Replay] row_upsert 遇到重复 row_id：sheetKey=${patch.sheetKey}。`);
    }
    nextCells[0] = rowId;
    if (nextCells.length !== header.length) {
      // 只允许存档中明确前移、在这条旧日志之后才添加的列缺席。原日志和原 cells 不改写。
      const added = pendingColumns?.get(patch.sheetKey);
      const prior = sheet.content[matchingIndexes[0]];
      let offset = 0;
      const aligned = header.map((name, index) => name && index > 0 && added?.has(name)
        ? prior?.[index] ?? null : nextCells[offset++]);
      if (offset !== nextCells.length) {
        throw new Error(`[V2 Replay] row_upsert 行宽不匹配：sheetKey=${patch.sheetKey}。`);
      }
      sheet.content[matchingIndexes[0] ?? sheet.content.length] = aligned;
      return;
    }
    if (matchingIndexes.length === 1) sheet.content[matchingIndexes[0]] = nextCells;
    else sheet.content.push(nextCells);
    return;
  }

  if (patch.kind === 'row_delete') {
    const targetRowId = String(patch.rowId ?? '').trim();
    sheet.content = sheet.content.filter((row, index) => {
      if (index === 0 || !Array.isArray(row)) return true;
      return String(row[0] ?? '').trim() !== targetRowId;
    });
    return;
  }

  if (patch.kind === 'meta_update') {
    const meta = deepClone_ACU(patch.meta || {});
    assertMetaUpdateDoesNotChangeDdl_ACU(patch);
    const sourceData = meta.sourceData;
    const names = entryNames ?? resolveEntryRenameTargets_ACU(state, [patch], 0);
    if (meta.name !== undefined && names.has(patch.sheetKey)) sheet.name = meta.name;
    // 追平前移的新表也可能只占用了历史别名，与本次目标名是否可用无关。
    if (Array.isArray(sourceData?.tableAliases) && sourceData.tableAliases.length) {
      const occupied = new Set<string>();
      for (const key of Object.keys(state)) {
        if (!key.startsWith('sheet_') || key === patch.sheetKey) continue;
        const name = names.get(key) ?? canonicalizeDisplayName_ACU((state[key] as Sheet_ACU)?.name);
        if (name) occupied.add(name);
        occupied.add(canonicalizeDisplayName_ACU(key));
      }
      sourceData.tableAliases = sourceData.tableAliases.filter(alias => !occupied.has(canonicalizeDisplayName_ACU(alias)));
    }
    if (meta.orderNo !== undefined) sheet.orderNo = meta.orderNo;
    if (meta.updateConfig !== undefined) sheet.updateConfig = meta.updateConfig;
    if (meta.exportConfig !== undefined) sheet.exportConfig = meta.exportConfig;
    if (sourceData !== undefined) {
      sheet.sourceData = { ...sheet.sourceData, ...(sourceData as Record<string, unknown>) };
    }
  }
}

export function parseDslArgs_ACU(argsString: string): any[] | null {
  try {
    const firstBracket = argsString.indexOf('{');
    if (firstBracket === -1) return JSON.parse(`[${argsString}]`);
    const paramsPart = argsString.substring(0, firstBracket).trim();
    const jsonPart = argsString.substring(firstBracket);
    const initialArgs = JSON.parse(`[${paramsPart.replace(/,$/, '')}]`);
    return [...initialArgs, JSON.parse(jsonPart)];
  } catch (_) {
    return null;
  }
}

export function extractTableEditDslCommands_ACU(text: string): string[] {
  const cleaned = String(text || '').replace(/<!--|-->/g, '');
  const commands: string[] = [];
  const commandPattern = /(?:insertRow|updateRow|deleteRow)\s*\(/g;
  let searchStart = 0;

  while (searchStart < cleaned.length) {
    commandPattern.lastIndex = searchStart;
    const match = commandPattern.exec(cleaned);
    if (!match) break;

    const commandStart = match.index;
    const openParenIndex = cleaned.indexOf('(', commandStart);
    if (openParenIndex === -1) break;

    let depth = 0;
    let inString = false;
    let stringChar = '';
    let escaped = false;
    let commandEnd = -1;

    for (let i = openParenIndex; i < cleaned.length; i += 1) {
      const char = cleaned[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (char === stringChar) {
          inString = false;
        }
        continue;
      }

      if (char === '"' || char === "'") {
        inString = true;
        stringChar = char;
        continue;
      }
      if (char === '(') {
        depth += 1;
      } else if (char === ')') {
        depth -= 1;
        if (depth === 0) {
          commandEnd = i + 1;
          break;
        }
      }
    }

    if (commandEnd === -1) break;
    const command = cleaned.slice(commandStart, commandEnd).trim().replace(/;$/, '');
    if (command) commands.push(command);
    searchStart = commandEnd;
  }

  return commands;
}

export function resolveDslReplaySheetKeys_ACU(state: TableDataObject_ACU): string[] {
  const sortedKeys = getSortedSheetKeys_ACU(state as any);
  if (Array.isArray(sortedKeys) && sortedKeys.length > 0) return sortedKeys;
  return Object.keys(state).filter(k => k.startsWith('sheet_'));
}

function materializeSeedRowsForDslReplay_ACU(sheet: Sheet_ACU): void {
  if (!Array.isArray(sheet.content) || sheet.content.length !== 1) return;
  let seedRows = Array.isArray(sheet.seedRows) && sheet.seedRows.length > 0 ? sheet.seedRows : null;
  if (!seedRows && sheet.uid && String(sheet.uid).startsWith('sheet_')) {
    seedRows = getEffectiveSeedRowsForSheet_ACU(String(sheet.uid), {
      guideData: null,
      allowTemplateFallback: true,
    });
    if (Array.isArray(seedRows) && seedRows.length > 0) sheet.seedRows = deepClone_ACU(seedRows);
  }
  if (!Array.isArray(seedRows) || seedRows.length === 0) return;
  const headerRow = Array.isArray(sheet.content[0]) ? deepClone_ACU(sheet.content[0]) : ['row_id'];
  // 与实时 DSL 路径保持同一身份契约：只有明确的 seedRows 新行能在物化时补 row_id。
  sheet.content = [headerRow, ...ensureStableRowIdsForSeedRows_ACU(seedRows)];
}

function applyTableEditDslOperationV2_ACU(
  state: TableDataObject_ACU,
  text: string,
  toleranceReport?: LegacyToleranceReport_ACU,
): void {
  const sheetKeys = resolveDslReplaySheetKeys_ACU(state);
  const commands = extractTableEditDslCommands_ACU(text);

  for (const commandLine of commands) {
    const match = commandLine.match(/^(insertRow|deleteRow|updateRow)\s*\((.*)\)$/);
    if (!match) continue;
    const command = match[1];
    const args = parseDslArgs_ACU(match[2]);
    if (!args) continue;
    const tableIndex = Number(args[0]);
    const sheetKey = sheetKeys[tableIndex];
    const sheet = sheetKey ? state[sheetKey] as Sheet_ACU : null;
    if (!sheet || !Array.isArray(sheet.content)) continue;

    materializeSeedRowsForDslReplay_ACU(sheet);

    if (command === 'insertRow') {
      const data = args[1] || {};
      const headers = Array.isArray(sheet.content[0]) ? sheet.content[0].slice(1) : [];
      let firstCell: string;
      if (toleranceReport) {
        // spv7.9 行号算法：row_id = 当前物理行数（含表头），与旧版可见状态一致。
        firstCell = String(sheet.content.length);
        toleranceReport.legacyDslRowIdAllocations += 1;
      } else {
        firstCell = allocateStableRowId_ACU(createStableRowIdReservation_ACU(sheet.content.slice(1)));
      }
      const row = [firstCell];
      headers.forEach((_, colIndex) => row.push(data[colIndex] ?? data[String(colIndex)] ?? ''));
      sheet.content.push(row);
    } else if (command === 'deleteRow') {
      const rowIndex = Number(args[1]);
      if (Number.isFinite(rowIndex) && sheet.content.length > rowIndex + 1) sheet.content.splice(rowIndex + 1, 1);
    } else if (command === 'updateRow') {
      const rowIndex = Number(args[1]);
      const data = args[2] || {};
      const row = Number.isFinite(rowIndex) ? sheet.content[rowIndex + 1] : null;
      if (!Array.isArray(row)) continue;
      Object.keys(data).forEach(colIndexStr => {
        const colIndex = Number.parseInt(colIndexStr, 10);
        if (!Number.isFinite(colIndex)) return;
        row[colIndex + 1] = data[colIndexStr];
      });
    }
  }
}

export async function applyTableOperationV2_ACU(
  state: TableDataObject_ACU,
  operation: TableMutationOperationV2_ACU,
  runtime?: SqlReplayRuntime_ACU,
  supplementalTemplate?: TableDataObject_ACU | null,
  metrics?: TableReplayMetricsV2_ACU,
  context?: ReplayAliasContext_ACU | null,
  identity?: ReplayIdentityMergeContext_ACU | null,
): Promise<void> {
  await applyTableOperationV2Core_ACU(state, operation, runtime, supplementalTemplate, { identity }, metrics, context);
}

async function applyTableOperationV2Core_ACU(
  state: TableDataObject_ACU,
  operation: TableMutationOperationV2_ACU,
  runtime?: SqlReplayRuntime_ACU,
  supplementalTemplate?: TableDataObject_ACU | null,
  options: {
    legacyDuplicateRowIds?: boolean;
    legacyTolerances?: LegacyToleranceReport_ACU;
    /** 严格回放的同名身份归并上下文（宽容路径自行归并，不传）。 */
    identity?: ReplayIdentityMergeContext_ACU | null;
    ref?: V2FrameRef_ACU;
    pendingColumns?: ReadonlyMap<string, Set<string>>;
  } = {},
  metrics?: TableReplayMetricsV2_ACU,
  context?: ReplayAliasContext_ACU | null,
  entryNames?: ReadonlyMap<string, string>,
): Promise<void> {
  if (!operation || typeof operation !== 'object' || typeof (operation as any).kind !== 'string') {
    if (options.legacyTolerances) {
      options.legacyTolerances.unknownOperationKindsSkipped.push('missing_kind');
      logWarn_ACU('[V2 Compat Replay] 跳过缺少有效 kind 的 operation（spv7.9 兼容语义）。');
      return;
    }
    throw new Error('[V2 Replay] operation 缺少有效 kind。');
  }
  // 同名接管 / 归并后的 key 重定向：引用被淘汰 key 的 operation 一律改绑到规范 key
  // （sheet_replace 自身的同名接管在其分支内再判定一次，这里先把已知重定向套上）。
  if (options.identity && typeof (operation as { sheetKey?: unknown }).sheetKey === 'string') {
    const originalKey = (operation as { sheetKey: string }).sheetKey;
    const redirectedKey = redirectReplaySheetKey_ACU(options.identity, originalKey);
    if (redirectedKey !== originalKey) {
      operation = { ...(operation as object), sheetKey: redirectedKey } as TableMutationOperationV2_ACU;
    }
  }
  const ownedRuntime = !runtime && (operation.kind === 'sql_batch' || operation.kind === 'sql_sheet_batch')
    ? { engine: new SqliteEngine(), syncBridge: null as unknown as SyncBridge, loaded: false, mode: 'js_materialized' as const }
    : null;
  if (ownedRuntime) ownedRuntime.syncBridge = new SyncBridge(ownedRuntime.engine);
  const effectiveRuntime = runtime || ownedRuntime || null;

  try {
    // 阶段 B1：集中失效判定。任何改变表/列身份证据的 operation 使 epoch 递增
    // 并清空 registry 缓存；仅数据行变化（row_upsert/row_delete）不失效。
    // 结构 SQL（CREATE/ALTER/DROP/RENAME）在 applySqlBatchOperationV2_ACU 内部
    // 按冷 registry 语义处理，不在此重复失效。
    if (operationInvalidatesReplayAliasContext_ACU(operation)) {
      if (context?.enabled) invalidateReplayAliasContext_ACU(context);
      else if (metrics) metrics.aliasInvalidateCount += 1;
    }
    if (operation.kind === 'data_replace') {
      // JS-native 提交：先退出 SQL 段（materialize + dispose），再以 JS state 提交全量替换。
      if (effectiveRuntime) await materializeSqlRuntimeToState_ACU(effectiveRuntime, state, { ...options, metrics });
      const candidate = deepClone_ACU(operation.data);
      if (options.legacyDuplicateRowIds) {
        // SPv7.9 过渡回放逐项保留旧状态，不做历史 normalize；由上层 finally dispose。
      } else normalizeHistoricalReplayState_ACU(candidate, 'data_replace');
      replaceState_ACU(state, candidate);
      return;
    }
    if (operation.kind === 'sql_batch' || operation.kind === 'sql_sheet_batch') {
      if (!effectiveRuntime) throw new Error(`${operation.kind} replay requires runtime`);
      await applySqlBatchOperationV2_ACU(state, operation, effectiveRuntime, supplementalTemplate, { ...options, metrics }, context);
      if (ownedRuntime) exportSqlReplayRuntime_ACU(ownedRuntime, state, options);
      return;
    }
    if (operation.kind === 'sheet_schema_migrate') {
      if (effectiveRuntime) await materializeSqlRuntimeToState_ACU(effectiveRuntime, state, { ...options, metrics });
      const sourceState = buildReplayCandidate_ACU(effectiveRuntime, state, options);
      const existing = sourceState[operation.sheetKey] as Sheet_ACU | undefined;
      const pending = options.pendingColumns?.get(operation.sheetKey);
      const before = operation.beforeSchema;
      const targetHeaders = operation.targetSchema?.headers;
      // 只消费这次迁移引入的列；原操作仍可能包含必须按时执行的改名。
      const corrected = existing && pending?.size && options.ref && (operation.contractVersion === 1 || operation.contractVersion === 2)
        && existing.uid === before.uid && existing.uid === operation.targetSchema.uid;
      const restore = corrected
        && existing.content[0].length > before.headers.length
        && existing.content[0].every((header, i) => i < before.headers.length
          ? header === before.headers[i] : !!header && pending.has(header));
      // 前移列使用最终显示名，原加列事件中它可能尚未改名。按 DDL 物理名定位迁移目标。
      const targets = restore ? parseDDLColumnNames(existing.sourceData?.ddl || '').map(name =>
        operation.targetSchema.columns.findIndex(column => column.physicalName === name)) : [];
      const additions = restore ? existing.content[0].filter((_, i) => i >= before.headers.length && targets[i] >= 0) : [];
      for (const header of additions) pending?.delete(header);
      if (restore && additions.length && before.headers.length < targetHeaders.length
        && targetHeaders.every((header, i) => targets[i] === i && existing.content[0][i] === header)) return;
      if (restore) {
        // 从实际 DDL 剥离前移列，不能直接拿日志声明的 beforeSchema 覆盖基底来绕开校验。
        let ddl = existing.sourceData?.ddl || '';
        for (let i = existing.content[0].length - 1; i >= before.headers.length; --i) ddl = removeDDLColumnAtIndex_ACU(ddl, i);
        sourceState[operation.sheetKey] = { ...existing,
          sourceData: { ...existing.sourceData, ddl },
          content: existing.content.map(row => row.slice(0, before.headers.length)) };
      }
      const candidate = await applySheetSchemaMigrationOperation_ACU(sourceState, operation);
      if (restore) {
        const migrated = candidate[operation.sheetKey] as Sheet_ACU;
        // 若先改名、后加列，本次迁移目标尚未包含后续前移列。
        const later = existing.content[0].slice(before.headers.length)
          .filter((header, i): header is string => !!header && targets[before.headers.length + i] < 0);
        if (later.length) {
          const extended = appendCorrectionColumns_ACU(migrated, existing, later);
          migrated.sourceData = extended.sourceData;
          migrated.content[0] = extended.content[0];
        }
        for (let i = before.headers.length; i < existing.content[0].length; ++i) {
          const target = targets[i] >= 0 ? targets[i] : migrated.content[0].indexOf(existing.content[0][i]);
          for (let r = 1; r < migrated.content.length; ++r) migrated.content[r][target] = existing.content[r][i];
        }
      }
      if (options.legacyDuplicateRowIds) {
        // SPv7.9 过渡回放逐项保留旧状态，不做历史 normalize。
      } else normalizeHistoricalReplayState_ACU(candidate, 'sheet_schema_migrate');
      replaceState_ACU(state, candidate);
      return;
    }
    if (operation.kind === 'sheet_replace') {
      if (effectiveRuntime) await materializeSqlRuntimeToState_ACU(effectiveRuntime, state, { ...options, metrics });
      const candidate = buildReplayCandidate_ACU(effectiveRuntime, state, options);
      const replacedSheet = deepClone_ACU(operation.sheet);
      // 整表替换引入同名新 key：接管同名旧表（不合并行），写入规范 key。
      const targetKey = supersedeSameNameSheetForReplay_ACU(
        candidate,
        operation.sheetKey,
        replacedSheet,
        options.identity,
        `sheet_replace@${operation.sheetKey}`,
        context,
        metrics,
      );
      // 填表差分可能退化为整表快照；它替换行，但不是原加列事件。只随同表的物理列保留前移登记。
      const pending = options.pendingColumns?.get(targetKey);
      if (pending?.size) {
        const previous = candidate[targetKey] as Sheet_ACU | undefined;
        const retained = operation.reason === 'system' && previous && previous.uid === replacedSheet.uid
          ? new Set(getSheetColumnProjection_ACU(previous).columns
            .filter(column => pending.has(column.header)).map(column => column.physicalName))
          : null;
        pending.clear();
        if (retained?.size) {
          for (const column of getSheetColumnProjection_ACU(replacedSheet).columns) {
            if (retained.has(column.physicalName)) pending.add(column.header);
          }
        }
      }
      candidate[targetKey] = replacedSheet;
      if (options.legacyDuplicateRowIds) {
        // SPv7.9 过渡回放逐项保留旧状态，不做历史 normalize。
      } else normalizeHistoricalReplayState_ACU(candidate, 'sheet_replace');
      replaceState_ACU(state, candidate);
      return;
    }
    if (operation.kind === 'row_upsert' || operation.kind === 'row_delete' || operation.kind === 'meta_update') {
      if (operation.kind === 'meta_update' && !options.legacyTolerances) {
        assertMetaUpdateDoesNotChangeDdl_ACU(operation);
      }
      if (effectiveRuntime) await materializeSqlRuntimeToState_ACU(effectiveRuntime, state, { ...options, metrics });
      const candidate = buildReplayCandidate_ACU(effectiveRuntime, state, options);
      if (options.legacyDuplicateRowIds) applyTablePatchLegacyDuplicateRowIds_ACU(candidate, operation, options.legacyTolerances);
      else applyTablePatchV2_ACU(candidate, operation, options.pendingColumns, entryNames);
      if (options.legacyDuplicateRowIds) {
        // SPv7.9 过渡回放逐项保留旧状态，不做历史 normalize。
      } else normalizeHistoricalReplayState_ACU(candidate, operation.kind);
      replaceState_ACU(state, candidate);
      return;
    }
    if (operation.kind === 'table_edit_dsl') {
      if (effectiveRuntime) await materializeSqlRuntimeToState_ACU(effectiveRuntime, state, { ...options, metrics });
      const candidate = buildReplayCandidate_ACU(effectiveRuntime, state, options);
      applyTableEditDslOperationV2_ACU(candidate, operation.text, options.legacyTolerances);
      if (options.legacyDuplicateRowIds) {
        // SPv7.9 过渡回放逐项保留旧状态，不做历史 normalize。
      } else normalizeHistoricalReplayState_ACU(candidate, 'table_edit_dsl');
      replaceState_ACU(state, candidate);
      return;
    }

    if (options.legacyTolerances) {
      // spv7.9 读取器行为：未知 operation kind 跳过并告警，不使整条历史不可读。
      options.legacyTolerances.unknownOperationKindsSkipped.push(String((operation as any).kind));
      logWarn_ACU(`[V2 Compat Replay] 跳过未知 operation kind: ${String((operation as any).kind)}（spv7.9 兼容语义）。`);
      return;
    }
    throw new Error(`[V2 Replay] 不支持的 operation kind: ${(operation as any).kind}`);
  } finally {
    if (ownedRuntime) disposeSqlReplayRuntime_ACU(ownedRuntime);
  }
}

// Dashboard、手动追平等仍在同一个同步循环中逐表查询。仅共享本轮同一组帧的
// 结构归并和首次引入楼层；不跨异步保存、切换聊天或替换帧沿用。
type ProgressIdentity_ACU = ReplayIdentityMergeContext_ACU & { introductionFloors?: Map<string, number> };
let progressIdentityBatch_ACU: {
  chat: any[];
  isolationKey: string;
  frames: V2FrameRef_ACU[];
  serialized: (string | undefined)[];
  transition: V2ReplayRootResolution_ACU['transitionRef'];
  identity: ProgressIdentity_ACU;
} | undefined;

export function resolveProgressIdentity_ACU(
  chat: any[], isolationKey: string, input: V2ReplayRootResolution_ACU | V2FrameRef_ACU[] = resolveV2ReplayRoot_ACU(chat, isolationKey),
): ProgressIdentity_ACU {
  const checkpointRef = Array.isArray(input) ? input[findLastFullCheckpointFrameIndex_ACU(input)] : input.checkpointRef;
  const root = Array.isArray(input)
    ? { frameRefs: input, checkpointRef, transitionRef: null, rootMessageIndex: checkpointRef?.messageIndex ?? 0 }
    : input;
  const batch = progressIdentityBatch_ACU;
  const serializedAt = (ref: V2FrameRef_ACU) => {
    const raw = chat[ref.messageIndex]?.TavernDB_ACU_IsolatedData;
    return typeof raw === 'string' ? raw : undefined;
  };
  if (batch && batch.chat === chat && batch.isolationKey === isolationKey
    && batch.transition?.checkpoint === root.transitionRef?.checkpoint
    && batch.frames.length === root.frameRefs.length
    && batch.frames.every((ref, i) => ref.messageIndex === root.frameRefs[i].messageIndex
      && (ref.frame === root.frameRefs[i].frame || (batch.serialized[i] !== undefined && batch.serialized[i] === serializedAt(ref))))) {
    return batch.identity;
  }
  const identity = projectReplayIdentity_ACU(chat, isolationKey, root);
  if (!batch) queueMicrotask(() => { progressIdentityBatch_ACU = undefined; });
  progressIdentityBatch_ACU = {
    chat, isolationKey, frames: root.frameRefs, serialized: root.frameRefs.map(serializedAt), transition: root.transitionRef, identity,
  };
  return identity;
}

function sheetHeader_ACU(sheet: Sheet_ACU): Sheet_ACU {
  return { ...sheet, sourceData: { ...sheet.sourceData }, content: [sheet.content?.[0] ?? []] };
}

// 生命周期投影逐张接管 full 中的表、且不消费日志中的身份变化，不能直接
// 用其 active 集合作键对应。这里只向严格回放的归并函数提供表头，不执行行操作或 SQL。
function projectReplayIdentity_ACU(
  chat: any[], isolationKey: string, { frameRefs, checkpointRef, transitionRef, rootMessageIndex }: V2ReplayRootResolution_ACU,
): ProgressIdentity_ACU {
  const base = transitionRef?.checkpoint.data ?? checkpointRef?.frame.checkpoint?.data;
  if (!base) return createReplayIdentityMergeContext_ACU(null);
  const headers = (data: TableDataObject_ACU) => Object.fromEntries(Object.entries(data)
    .filter(([key, sheet]) => key.startsWith('sheet_') && sheet && typeof sheet === 'object')
    .map(([key, sheet]) => [key, sheetHeader_ACU(sheet as Sheet_ACU)])) as TableDataObject_ACU;
  let state = headers(base);
  const introductionFloors = new Map<string, number>();
  const rootSummary = (transitionRef?.checkpoint ?? checkpointRef?.frame.checkpoint)?.scheduleSummary;
  for (const [key, summary] of Object.entries(rootSummary ?? {})) {
    const floor = summary?.introductionFloor;
    if (floor && Number.isInteger(floor) && floor > 0) introductionFloors.set(key, floor);
  }
  // 单表基底不需要模板优先级；单表 checkpoint 的接管也只依据现场活跃表。
  let template: TableDataObject_ACU | null | undefined;
  const identity = createReplayIdentityMergeContext_ACU(null);
  function merge(stage: string): void {
    if (Object.keys(state).length < 2) return;
    if (template === undefined) {
      const scope = getCurrentChatTemplateScopeState_ACU({ chat, isolationKey, readOnly: true });
      const snapshot = scope ?? getEffectiveGlobalTemplateForChat_ACU(getGlobalTemplateSnapshotForCurrentProfile_ACU({ readOnly: true }), { chat, isolationKey });
      template = resolveHeaderOnlyTemplateFromSource_ACU(scope?.templateStr || snapshot?.templateObj || snapshot?.templateStr);
      const preferences = createReplayIdentityMergeContext_ACU(template);
      identity.preferredKeys = preferences.preferredKeys;
      identity.distinctCurrentNames = preferences.distinctCurrentNames;
    }
    mergeSameNameSheetIdentitiesForReplay_ACU(state, identity, stage);
  }
  try {
    merge('base');
    let dirty = false;
    for (const ref of frameRefs) {
      if (ref.messageIndex < rootMessageIndex) continue;
      const checkpoints = !transitionRef || isFrameArtifactAfterSpv79TransitionCutoff_ACU(ref.messageIndex, transitionRef.checkpoint)
        ? getValidatedSheetCheckpoints_ACU(ref.frame, ref.messageIndex).map(cp => ({ ...cp, data: sheetHeader_ACU(cp.data) })) : [];
      const timeline = getValidatedTimelineCheckpointsForFrame_ACU(checkpoints);
      const untimed = checkpoints.filter(cp => !cp.timeline);
      applyReplaySheetDefinitions_ACU(state, untimed, identity);
      if (untimed.length) dirty = true;
      let cursor = 0;
      const applyDue = (seq: number) => {
        const start = cursor;
        while (cursor < timeline.length && timeline[cursor].timeline!.afterSeq < seq) cursor++;
        if (cursor === start) return;
        for (const cp of timeline.slice(start, cursor)) {
          const key = redirectReplaySheetKey_ACU(identity, cp.sheetKey);
          const existed = Boolean(state[key]);
          applyReplaySheetDefinitions_ACU(state, [cp], identity, timeline);
          // 重填先于原加入层写入时，保留的同批空引入只维护结构，不覆盖已重填的前沿。
          if (cp.timeline?.kind !== 'sheet_introduction' || existed || key !== cp.sheetKey
            || redirectReplaySheetKey_ACU(identity, key) !== key || introductionFloors.has(key)) continue;
          const floor = introductionBaselineAiFloor_ACU(ref.aiFloor, ref.messageIndex, rootMessageIndex, cp.scheduleSummary);
          if (floor) introductionFloors.set(key, floor);
        }
        dirty = true;
      };
      for (const entry of getReplayOrderedFrameLogEntries_ACU(ref.frame, { warnOnRepair: false })) {
        applyDue(entry.seq);
        const operations = entry.operations?.length ? entry.operations : entry.patches ?? [];
        let entryNames: ReadonlyMap<string, string> | undefined;
        for (const [index, op] of operations.entries()) {
          if (transitionRef && !isAfterSpv79TransitionCutoff_ACU(ref.messageIndex, entry.seq, index, transitionRef.checkpoint)) continue;
          if (op.kind === 'sql_batch' || op.kind === 'sql_sheet_batch') {
            if (dirty) merge('sql hydrate');
            dirty = false;
          } else if (op.kind === 'data_replace') {
            state = headers(op.data);
            // 同层先加表再导入时，仅导入数据中的表不再按新表追平。
            if (isJsonImportReplacement_ACU(entry.source, op)) {
              for (const key of Object.keys(state)) introductionFloors.delete(key);
            }
            dirty = true;
          } else if (op.kind === 'sheet_replace' || op.kind === 'meta_update') {
            const key = entry.operations?.length ? redirectReplaySheetKey_ACU(identity, op.sheetKey) : op.sheetKey;
            if (op.kind === 'sheet_replace') {
              const sheet = deepClone_ACU(sheetHeader_ACU(op.sheet));
              const target = entry.operations?.length
                ? supersedeSameNameSheetForReplay_ACU(state, key, sheet, identity, 'sheet_replace') : key;
              state[target] = sheet;
            } else {
              entryNames ??= resolveEntryRenameTargets_ACU(state, operations, index, entry.operations?.length ? identity : undefined);
              applyTablePatchV2_ACU(state, { ...op, sheetKey: key }, undefined, entryNames);
            }
            dirty = true;
          }
        }
      }
      applyDue(Infinity);
    }
    if (dirty) merge('final');
    return { ...identity, introductionFloors };
  } catch (error) {
    logWarn_ACU(`[V2 Replay] 无法确认结构归并，进度仍按原键读取：${String(error)}`);
    return createReplayIdentityMergeContext_ACU(null);
  }
}

export function collectScheduleSummaryFromFramesV2_ACU(
  chatArg: any[] | null | undefined,
  isolationKey: string,
  options: { maxMessageIndex?: number } = {},
): TableScheduleSummaryV2_ACU {
  const chat = chatArg || [];
  if (!Array.isArray(chat) || chat.length === 0) return {};

  const root = resolveV2ReplayRoot_ACU(chat, isolationKey, options.maxMessageIndex);
  return collectReplayRootSchedule_ACU(chat, isolationKey, root);
}

export function collectReplayRootSchedule_ACU(
  chat: any[], isolationKey: string, root: V2ReplayRootResolution_ACU,
): TableScheduleSummaryV2_ACU {
  const { frameRefs, checkpointRef, transitionRef } = root;
  const columnProgress: import('./new-column-fill').NewColumnProgress_ACU = {};
  const summary: TableScheduleSummaryV2_ACU = transitionRef
    ? sanitizeScheduleSummaryMapV2_ACU(transitionRef.checkpoint.scheduleSummary)
    : (checkpointRef?.frame.checkpoint
      ? sanitizeScheduleSummaryMapV2_ACU(checkpointRef.frame.checkpoint.scheduleSummary)
      : {});
  if (!transitionRef && checkpointRef?.frame.checkpoint) {
    for (const [key, state] of Object.entries(checkpointRef.frame.checkpoint.scheduleSummary ?? {})) {
      if (state?.newColumns) columnProgress[key] = state.newColumns;
    }
    for (const sheetKey of Object.keys(checkpointRef.frame.checkpoint.data || {})) {
      let baseline = 0;
      try {
        baseline = getV2ImportBaselineAiFloor_ACU(checkpointRef.frame, sheetKey, checkpointRef.aiFloor);
      } catch (error) {
        logWarn_ACU(
          `[V2 Replay] 收集导入起算基线遇到坏帧元数据，已回退读取 checkpoint.scheduleSummary：messageIndex=${checkpointRef.messageIndex}, sheetKey=${sheetKey}, error=${error instanceof Error ? error.message : String(error)}`,
        );
        const fallbackBaseline = summary[sheetKey]?.lastImportBaselineAiFloor;
        baseline = typeof fallbackBaseline === 'number' && Number.isInteger(fallbackBaseline) && fallbackBaseline > 0 && fallbackBaseline <= checkpointRef.aiFloor
          ? fallbackBaseline
          : 0;
      }
      if (baseline > 0 && isNonNegativeIntegerFloor_ACU(baseline)) {
        summary[sheetKey] = { ...(summary[sheetKey] || {}), lastImportBaselineAiFloor: baseline };
      }
    }
    applyEventToScheduleSummary_ACU(summary, checkpointRef.frame.checkpoint.event, checkpointRef.aiFloor);
  }

  for (const ref of frameRefs) {
    if (!transitionRef && checkpointRef && ref.messageIndex < checkpointRef.messageIndex) continue;
    if (ref.frame.newColumnProgress) {
      for (const [key, columns] of Object.entries(ref.frame.newColumnProgress)) {
        columnProgress[key] = mergeNewColumnProgress_ACU(columnProgress[key], columns);
      }
    }
    const frameArtifactsAfterCutoff = !transitionRef
      || isFrameArtifactAfterSpv79TransitionCutoff_ACU(ref.messageIndex, transitionRef.checkpoint);
    // per-sheet artifact 没有 operationIndex；cutoff 消息及之前均由私有根的 summary 覆盖。
    let checkpoints: TableSheetCheckpointV2_ACU[] = [];
    if (frameArtifactsAfterCutoff) {
      try {
        checkpoints = getValidatedSheetCheckpoints_ACU(ref.frame, ref.messageIndex);
      } catch (error) {
        logWarn_ACU(
          `[V2 Replay] collectScheduleSummaryFromFramesV2 跳过损坏的 perSheetCheckpoints/sheetTimelineEvents：messageIndex=${ref.messageIndex}, error=${error instanceof Error ? error.message : String(error)}`,
        );
        checkpoints = [];
      }
    }
    const introductions = getValidatedTimelineCheckpointsForFrame_ACU(checkpoints);
    for (const sheetCheckpoint of checkpoints.filter(checkpoint => checkpoint.timeline === undefined)) {
      const sanitized = sanitizeSheetScheduleSummaryV2_ACU(sheetCheckpoint.scheduleSummary);
      if (sanitized !== undefined) {
        summary[sheetCheckpoint.sheetKey] = sanitized;
      } else if (sheetCheckpoint.scheduleSummary === undefined) {
        summary[sheetCheckpoint.sheetKey] = {};
      }
      applyEventToScheduleSummary_ACU(
        summary,
        sheetCheckpoint.event,
        ref.aiFloor,
      );
    }
    let entries: TableMutationLogEntryV2_ACU[] = [];
    try {
      entries = getReplayOrderedFrameLogEntries_ACU(ref.frame);
    } catch (error) {
      logWarn_ACU(
        `[V2 Replay] collectScheduleSummaryFromFramesV2 跳过损坏的 logEntries 结构：messageIndex=${ref.messageIndex}, error=${error instanceof Error ? error.message : String(error)}`,
      );
      const rawEntries = (ref.frame as { logEntries?: unknown }).logEntries;
      if (Array.isArray(rawEntries)) {
        entries = rawEntries
          .filter((entry): entry is TableMutationLogEntryV2_ACU => !!entry && typeof entry === 'object' && !Array.isArray(entry))
          .map((entry, index) => ({
            ...entry,
            seq: Number.isInteger((entry as any).seq) && (entry as any).seq >= 0 ? (entry as any).seq : index,
          }));
      }
    }
    const pendingIntroductions = [...introductions];
    const applyDueIntroductions = (nextSeq: number): void => {
      const due = pendingIntroductions.filter(checkpoint => checkpoint.timeline!.afterSeq < nextSeq);
      for (const checkpoint of due) {
        const sanitized = sanitizeSheetScheduleSummaryV2_ACU(checkpoint.scheduleSummary);
        if (checkpoint.timeline?.kind === 'sheet_introduction' && summary[checkpoint.sheetKey]?.lastFilledAiFloor) {
          // 手动重填先写入了原加入楼层之前的批次。G 保留的同批空引入只用于身份，
          // 既不可抹掉已提交批次，也不可用旧加入基线跳过未重填的楼层。
          if (sanitized?.lastChangedAiFloor !== undefined) {
            mergeProgress_ACU(summary, checkpoint.sheetKey, { lastChangedAiFloor: sanitized.lastChangedAiFloor });
          }
        } else if (sanitized !== undefined) {
          summary[checkpoint.sheetKey] = sanitized;
        } else if (checkpoint.scheduleSummary === undefined
          && !(checkpoint.timeline?.kind === 'sheet_rebase' && checkpoint.reason === 'schema_change'
            && !checkpoint.event && checkpoint.data.content?.length === 1)) {
          summary[checkpoint.sheetKey] = {};
        }
        applyEventToScheduleSummary_ACU(summary, checkpoint.event, ref.aiFloor);
        pendingIntroductions.splice(pendingIntroductions.indexOf(checkpoint), 1);
      }
    };
    for (const entry of entries) {
      // schedule event 是 entry 级事实，没有 operationIndex；cutoff entry 及之前均已吸收。
      if (transitionRef && !isEntryAfterSpv79TransitionCutoff_ACU(
        ref.messageIndex, entry.seq, transitionRef.checkpoint,
      )) continue;
      applyDueIntroductions(entry.seq);
      const downgradedSchedule = sanitizeScheduleSummaryMapV2_ACU(
        (entry as { checkpointScheduleSummary?: unknown }).checkpointScheduleSummary,
        { maxAiFloor: ref.aiFloor, dropEmptyEntries: true },
      );
      for (const [sheetKey, state] of Object.entries(downgradedSchedule)) {
        mergeProgress_ACU(summary, sheetKey, state);
      }
      // 后续帧的 JSON 导入没有完整存档。按回放顺序只检查当前替换中的表，
      // 不重复扫描整帧，也不把过渡根已吸收的其他日志算进来。
      if (Array.isArray(entry.operations)) {
        for (const operation of entry.operations) {
          if (operation?.kind !== 'data_replace') continue;
          const importFrame: TableStorageFrameV2_ACU = { version: 2, logEntries: [{ ...entry, operations: [operation] }] };
          for (const sheetKey of Object.keys(operation.data ?? {})) {
            const baseline = getV2ImportBaselineAiFloor_ACU(importFrame, sheetKey, ref.aiFloor);
            if (baseline) mergeProgress_ACU(summary, sheetKey, { lastImportBaselineAiFloor: baseline });
          }
        }
      }
      applyEventToScheduleSummary_ACU(summary, entry, entryScheduleFloor_ACU(entry, ref.aiFloor));
    }
    applyDueIntroductions(Number.POSITIVE_INFINITY);
  }

  const identity = resolveProgressIdentity_ACU(chat, isolationKey, root);
  for (const [key, floor] of identity.introductionFloors ?? []) {
    mergeProgress_ACU(summary, key, { lastImportBaselineAiFloor: floor, introductionFloor: floor });
  }
  for (const oldKey of identity.keyRedirects.keys()) {
    const key = redirectReplaySheetKey_ACU(identity, oldKey);
    if (key === oldKey || !summary[oldKey]) continue;
    mergeProgress_ACU(summary, key, summary[oldKey]);
    delete summary[oldKey];
  }
  for (const [key, columns] of Object.entries(columnProgress)) {
    const target = redirectReplaySheetKey_ACU(identity, key);
    if (columns.length) (summary[target] ??= {}).newColumns = columns;
  }
  return summary;
}

function mergeProgress_ACU(summary: TableScheduleSummaryV2_ACU, key: string, state: TableScheduleSummaryV2_ACU[string]): void {
  const target = summary[key] ??= {};
  for (const field of ['lastFilledAiFloor', 'lastChangedAiFloor', 'lastImportBaselineAiFloor', 'introductionFloor'] as const) {
    if (state[field] !== undefined) target[field] = Math.max(target[field] ?? 0, state[field]);
  }
}

async function loadTableStateFromFramesV2DetailedCore_ACU(
  chatArg?: any[],
  isolationKeyArg?: string,
  options: LoadTableStateFromFramesV2Options_ACU = {},
  /**
   * 回放结果缓存用的 schedule 写入记录器（纯记录，不论 updateRuntimeState 都记录，
   * 以便只读调用写入的缓存条目也能被副作用调用命中并重放同一效果）。
   */
  scheduleRecorder?: ReplayScheduleWrites_ACU,
  /** 最新回放快照的续放与截取控制；未传时完全按冷回放执行。 */
  snapshotRun?: ReplaySnapshotRun_ACU,
): Promise<TableReplayResultV2_ACU | null> {
  if (typeof options.onEntryApplied === 'function' && options.updateRuntimeState !== false) {
    throw new Error('[V2 Replay] onEntryApplied 仅在 updateRuntimeState:false 的只读路径下允许。');
  }
  if (options.sqliteTextHydrationModeOverride && options.updateRuntimeState !== false) {
    throw new Error('[V2 Replay] sqliteTextHydrationModeOverride 仅在 updateRuntimeState:false 的只读路径下允许。');
  }
  const chat = chatArg || getChatArray_ACU();
  if (!Array.isArray(chat) || chat.length === 0) return null;

  const isolationKey = isolationKeyArg ?? getCurrentIsolationKey_ACU();
  const { frameRefs, checkpointRef, transitionRef } = resolveV2ReplayRoot_ACU(chat, isolationKey, options.maxMessageIndex);
  const hasUnanchoredArtifacts = hasUnanchoredReplayArtifacts_ACU(frameRefs);
  let baseKind: TableReplayBaseKindV2_ACU = 'full_checkpoint';
  let state: TableDataObject_ACU;
  let replayStartMessageIndex: number;
  let replacementAnchorCursor: ReplacementAnchor_ACU | null = null;
  const replayGeneration = getTableReplayGeneration_ACU();
  const snapshotScheduleWrites: ReplayScheduleWrites_ACU | null = snapshotRun ? new Map() : null;
  // 无缓存的副作用回放也只使用本次写入，不能从上轮运行状态回灌重填已清掉的楼层。
  if (!scheduleRecorder && !snapshotScheduleWrites && options.updateRuntimeState !== false) scheduleRecorder = new Map();

  if (transitionRef) {
    state = cloneSpv79TransitionData_ACU(transitionRef.checkpoint);
    baseKind = transitionRef.source === 'compat' ? 'compat_transition_checkpoint' : 'spv79_transition_checkpoint';
    replayStartMessageIndex = transitionRef.messageIndex;
  } else if (!checkpointRef?.frame.checkpoint) {
    if (!hasUnanchoredArtifacts) return null;
    // A replacement anchor supersedes everything before it, so it is a valid
    // base on its own and needs no template baseline or user confirmation.
    const replacementAnchor = findLastUsableReplacementAnchor_ACU(frameRefs);
    if (replacementAnchor) {
      state = deepClone_ACU(replacementAnchor.data);
      normalizeLegacyDuplicateCheckpointState_ACU(state);
      baseKind = 'replacement_anchor';
      replayStartMessageIndex = replacementAnchor.messageIndex;
      replacementAnchorCursor = replacementAnchor;
      logWarn_ACU(
        `[V2 Replay] 未找到 full checkpoint，已采用最后一个完整 data_replace 作为替换基底：`
        + `messageIndex=${replacementAnchor.messageIndex}, seq=${replacementAnchor.seq}, `
        + `operationIndex=${replacementAnchor.operationIndex}。该基底之前的日志按完整替换语义被覆盖。`,
      );
    } else {
    if (!options.allowTemporaryTemplateBaseline) {
      logWarn_ACU('[V2 Replay] 未找到 full checkpoint，检测到无锚点 V2 replay artifacts，拒绝恢复不完整 V2 表格数据。');
      return null;
    }
    const temporaryBaseline = options.templateSnapshotOverride !== undefined
      ? resolveHeaderOnlyTemplateFromSource_ACU(options.templateSnapshotOverride)
      : resolveHeaderOnlyTemplateSnapshot_ACU(chat, isolationKey);
    if (!temporaryBaseline) {
      logWarn_ACU('[V2 Replay] 无锚点 artifacts 缺少同聊天同隔离域的有效模板，拒绝建立临时基线。');
      return null;
    }
    state = temporaryBaseline;
    baseKind = 'temporary_template_baseline';
    replayStartMessageIndex = frameRefs[0]?.messageIndex ?? 0;
    logWarn_ACU('[V2 Replay] 未找到 full checkpoint，正使用当前聊天模板的 header-only 临时基线回放；该状态不是持久化锚点。');
    }
  } else {
    const checkpoint = checkpointRef.frame.checkpoint;
    state = deepClone_ACU(checkpoint.data);
    normalizeLegacyDuplicateCheckpointState_ACU(state);
    replayStartMessageIndex = checkpointRef.messageIndex;
    if (options.updateRuntimeState !== false) replayCheckpointSchedule_ACU(checkpoint, checkpointRef.aiFloor);
    if (scheduleRecorder) recordCheckpointScheduleWrites_ACU(scheduleRecorder, checkpoint, checkpointRef.aiFloor);
    if (snapshotScheduleWrites) recordCheckpointScheduleWrites_ACU(snapshotScheduleWrites, checkpoint, checkpointRef.aiFloor);
  }

  const runtime: SqlReplayRuntime_ACU = {
    engine: new SqliteEngine(),
    syncBridge: null as unknown as SyncBridge,
    loaded: false,
    mode: 'js_materialized',
    ...(options.sqliteTextHydrationModeOverride
      ? { preserveTextValuesOverride: options.sqliteTextHydrationModeOverride === 'preserve_text' }
      : {}),
  };
  const compatibilityRepairs: TableReplayCompatibilityRepairV2_ACU[] = [];
  let headerOnlyTemplate: TableDataObject_ACU | null | undefined;
  let headerOnlyTemplateFingerprint = '';
  runtime.syncBridge = new SyncBridge(runtime.engine);
  const metrics = createReplayMetrics_ACU();
  // 阶段 H：多 boundary 前向捕获状态。captureBoundarySet 是待捕获的 boundary
  // 集合（递增），capturedBoundaries 收集已捕获快照。仅当调用方传入
  // captureBoundaries 且当前是只读路径时才初始化；否则为空 Set/Map，捕获逻辑
  // 零开销（has/delete 对空 Set 恒 false）。
  //
  // 捕获结果写入调用方传入的 captureSink（外层多 boundary API 借此读回各 boundary
  // 快照）；未传则用内部临时 Map，快照随本次调用结束丢弃（等价于无消费方，零
  // 额外成本）。主结果不携带捕获 Map，避免在 result 上引入与现有契约不符的新字段。
  const captureBoundarySet = new Set<number>(
    options.updateRuntimeState === false
      ? (Array.isArray(options.captureBoundaries) ? options.captureBoundaries : [])
      : [],
  );
  const capturedBoundaries = options.captureSink
    ?? new Map<number, TableReplayResultV2_ACU>();

  // 读取中间结果不能切断连续 SQL。重新导入可能把文本 '010' 变成 '10'，
  // 改变后续 WHERE 的命中行。调用方只向外返回所需数据的副本。
  const readCurrentState = () => runtime.loaded
    ? getExportedSqlReplayRuntimeState_ACU(runtime, state)
    : state;

  try {
    // 阶段 B2：单次回放调用内复用的 alias registry 上下文。仅在此调用内
    // 存活（不写模块全局/跨请求复用），默认安全启用（options.enableAliasContext
    // !== false）；显式 false 作为测试与紧急回滚开关，保证关闭时与基线一致。
    const aliasContext = createReplayAliasContext_ACU(metrics);
    aliasContext.enabled = options.enableAliasContext !== false;
    // 列重绑 supplemental 与补锚共用同一份当前模板 header-only 快照：
    // 提前解析一次并缓存（惰性），避免每个 operation 重复解析。
    // 解析失败 → null，列重绑退化为无 supplemental（仍 target-first fail closed）。
    headerOnlyTemplate = options.templateSnapshotOverride !== undefined
      ? resolveHeaderOnlyTemplateFromSource_ACU(options.templateSnapshotOverride)
      : resolveHeaderOnlyTemplateSnapshot_ACU(chat, isolationKey);
    if (headerOnlyTemplate) headerOnlyTemplateFingerprint = getTableDataFingerprint_ACU(headerOnlyTemplate);
    // 最新回放快照：截取点固定为目标范围内倒数第二个帧；命中可复用快照时从其边界之后续放。
    // 模板键用完整 header-only 结构序列化（与 live 缓存一致），覆盖列重绑与休眠表判定的全部输入。
    const snapshotTemplateKey = snapshotRun
      ? hashReplayCacheText_ACU(serializeReplayStructureMapping_ACU(headerOnlyTemplate ?? null))
      : '';
    let snapshotPrefix: ReplaySnapshotFrame_ACU[] = [];
    let snapshotCaptureMessageIndex: number | null = null;
    const snapshotRootPosition = snapshotRun && !transitionRef && baseKind === 'full_checkpoint' && checkpointRef
      ? frameRefs.indexOf(checkpointRef) : -1;
    if (snapshotRun && checkpointRef && snapshotRootPosition >= 0) {
      const capturePosition = frameRefs.length - 2;
      if (capturePosition >= snapshotRootPosition) snapshotCaptureMessageIndex = frameRefs[capturePosition].messageIndex;
      const snapshot = snapshotRun.allowContinue
        ? matchLatestReplaySnapshot_ACU(frameRefs, checkpointRef, isolationKey, snapshotTemplateKey, replayGeneration, aliasContext.enabled)
        : null;
      if (snapshot) {
        replaceState_ACU(state, snapshot.data);
        replayStartMessageIndex = snapshot.boundaryMessageIndex + 1;
        if (options.updateRuntimeState !== false) applyScheduleWrites_ACU(snapshot.scheduleWrites);
        for (const [sheetKey, aiFloor] of snapshot.scheduleWrites) {
          scheduleRecorder?.set(sheetKey, aiFloor);
          snapshotScheduleWrites?.set(sheetKey, aiFloor);
        }
        snapshotPrefix = [...snapshot.prefix];
        snapshotRun.continuedFrom = snapshot;
        if (snapshotCaptureMessageIndex !== null && snapshotCaptureMessageIndex <= snapshot.boundaryMessageIndex) {
          snapshotCaptureMessageIndex = null;
        }
      }
    }
    // 同名 sheetKey 身份归并上下文（严格语义）：模板侧 key 优先保留。基底本身也可能
    // 已含两代 key（根内双身份），此时 runtime 尚未加载、JS state 权威，先归并。
    const identity = createReplayIdentityMergeContext_ACU(headerOnlyTemplate);
    mergeSameNameSheetIdentitiesForReplay_ACU(state, identity, 'base', aliasContext, metrics);
    // 阶段 I：只读 replay 的取消检查点。
    //
    // 只在 updateRuntimeState===false 时生效：副作用路径（replayEventForState_ACU /
    // replayCheckpointSchedule_ACU）会改写全局 schedule state，中途抛出会留下半完成
    // mutation，比让它跑完更危险，因此不接受取消。
    //
    // 只在 frame/entry 边界调用（replay state 完整、未处于单条 SQLite batch 或事务
    // 半执行状态）；runtime 由外层 finally 的 disposeSqlReplayRuntime_ACU 释放，
    // 因此在这两处抛出不会泄漏 Database。
    const throwIfReplayAborted_ACU = (): void => {
      if (options.updateRuntimeState === false && options.signal?.aborted) {
        throw new V2ReplayAbortedError_ACU();
      }
    };
    // 阶段 I：受控主线程让步。只在只读路径（updateRuntimeState:false）生效；
    // 只在 frame/entry 边界调用（replay state 完整、未处于单条 SQLite batch 或
    // 事务半执行状态）。基于时间预算：自上次让出起累计处理超过 yieldBudgetMs 才
    // 真正让出一次，未超时零开销（不产生额外宏任务）。metrics.yieldCount 记录
    // 实际让出次数，供「是否过度调度」观测。
    const yieldBudgetMs = options.updateRuntimeState === false
      ? (Number(options.yieldBudgetMs) > 0 ? Number(options.yieldBudgetMs) : 0)
      : 0;
    let lastYieldAt = Date.now();
    const yieldIfBudgetExceeded_ACU = async (): Promise<void> => {
      if (yieldBudgetMs <= 0) return;
      const now = Date.now();
      if (now - lastYieldAt < yieldBudgetMs) return;
      // 让出事件循环：setTimeout(0) 允许挂起的输入/渲染/其它任务先跑。
      // 恢复后由调用点（frame/entry 边界）的 throwIfReplayAborted_ACU 复查
      // signal——取消在 yield 窗口内到达时，下一个边界立即抛出。
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      lastYieldAt = Date.now();
      metrics.yieldCount += 1;
    };
    // 只有存档帧实际补过的列才可能早于原加列事件。逐事件消费，不依赖删楼后的物理楼号。
    const pendingColumns = new Map<string, Set<string>>();
    const rootFrame = !transitionRef && checkpointRef?.frame;
    if (rootFrame) {
      for (const [key, columns] of Object.entries(rootFrame.newColumnProgress ?? {})) {
        const merged = rootFrame.checkpoint?.scheduleSummary?.[key]?.newColumns;
        const added = columns.filter(c => merged?.some(m => m.header === c.header) || rootFrame.sheetTimelineEvents?.some(({ checkpoint: cp }) =>
          cp.sheetKey === key && cp.reason === 'schema_change'
          && (cp.timeline?.kind === 'sheet_introduction' || (!cp.commitBatchId && cp.timeline?.kind === 'sheet_rebase'))
          && cp.data.content[0].includes(c.header)));
        if (added.length) pendingColumns.set(key, new Set(added.map(c => c.header)));
      }
    }
    const hiddenSheets: HiddenReplaySheets_ACU = new Map();
    for (const ref of frameRefs) {
      if (ref.messageIndex < replayStartMessageIndex) continue;
      if (snapshotCaptureMessageIndex !== null && ref.messageIndex <= snapshotCaptureMessageIndex) {
        snapshotPrefix.push(captureReplaySnapshotFrame_ACU(ref));
      }
      throwIfReplayAborted_ACU();
      await yieldIfBudgetExceeded_ACU();
      metrics.frameCount += 1;
      const frameArtifactsAfterCutoff = !transitionRef
        || isFrameArtifactAfterSpv79TransitionCutoff_ACU(ref.messageIndex, transitionRef.checkpoint);
      const checkpoints = frameArtifactsAfterCutoff
        ? getValidatedSheetCheckpoints_ACU(ref.frame, ref.messageIndex) : [];
      const introductions = getValidatedTimelineCheckpointsForFrame_ACU(checkpoints);
      const isAnchorFrame = replacementAnchorCursor?.messageIndex === ref.messageIndex;
      await applySheetCheckpointsForReplay_ACU(
        state,
        // A replacement anchor is a complete state. Untimed checkpoints in
        // that same frame have no ordering marker proving they occurred after
        // it, so replaying them would resurrect superseded data. Timeline
        // checkpoints are retained below and only become due after anchor seq.
        checkpoints.filter(checkpoint => checkpoint.timeline === undefined && !isAnchorFrame),
        runtime,
        metrics,
        aliasContext,
        identity,
      );
      const entries = getReplayOrderedFrameLogEntries_ACU(ref.frame);
      metrics.logEntryCount += entries.length;
      const pendingIntroductions = isAnchorFrame
        ? introductions.filter(checkpoint => checkpoint.timeline!.afterSeq >= replacementAnchorCursor!.seq)
        : [...introductions];
      const applyDueIntroductions = async (nextSeq: number): Promise<void> => {
        const due = pendingIntroductions.filter(checkpoint => checkpoint.timeline!.afterSeq < nextSeq);
        if (due.length === 0) return;
        await applySheetCheckpointsForReplay_ACU(state, due, runtime, metrics, aliasContext, identity, introductions, ref, hiddenSheets, pendingColumns);
        for (const checkpoint of due) {
          if (checkpoint.commitBatchId && checkpoint.timeline?.kind === 'sheet_rebase') {
            for (const name of checkpoint.data.content[0]) if (name) pendingColumns.get(checkpoint.sheetKey)?.delete(name);
          }
          if (options.updateRuntimeState !== false) {
            replayEventForState_ACU(checkpoint.event, ref.aiFloor);
          }
          if (scheduleRecorder) recordEventScheduleWrites_ACU(scheduleRecorder, checkpoint.event, ref.aiFloor);
          if (snapshotScheduleWrites) recordEventScheduleWrites_ACU(snapshotScheduleWrites, checkpoint.event, ref.aiFloor);
          pendingIntroductions.splice(pendingIntroductions.indexOf(checkpoint), 1);
        }
      };
      const notifyEntryApplied_ACU = async (appliedEntry: TableMutationLogEntryV2_ACU): Promise<void> => {
        if (typeof options.onEntryApplied !== 'function') return;
        let entryState: TableDataObject_ACU | undefined;
        await options.onEntryApplied({
          messageIndex: ref.messageIndex,
          aiFloor: ref.aiFloor,
          entry: appliedEntry,
          readSheet: async (sheetKey: string) => {
            const key = String(sheetKey || '').trim();
            if (!key.startsWith('sheet_')) return null;
            entryState ??= readCurrentState();
            const resolved = redirectReplaySheetKey_ACU(identity, key);
            const sheet = entryState[resolved] ?? entryState[key];
            if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) return null;
            return deepClone_ACU(sheet as Sheet_ACU);
          },
        });
      };
      for (const entry of entries) {
        if (isAnchorFrame && entry.seq < replacementAnchorCursor!.seq) continue;
        // 取消检查放在 try 之前：try 的 catch 会把异常包装成「应用日志失败」并上报
        // logError_ACU，取消若落进去就会被误判为回放故障。
        throwIfReplayAborted_ACU();
        // entry 粒度让出：entry 数通常远大于 frame 数，大 fixture 下仅 frame 边界
        // 让出不足以维持响应性；此处与取消检查同点（state 完整、未在 SQL 半执行态）。
        await yieldIfBudgetExceeded_ACU();
        try {
          await applyDueIntroductions(entry.seq);
          let appliedAnyOperation = false;
          if (Array.isArray(entry.operations) && entry.operations.length > 0) {
            metrics.operationCount += entry.operations.length;
            let entryNames: ReadonlyMap<string, string> | undefined;
            for (const [operationIndex, operation] of entry.operations.entries()) {
              if (transitionRef && !isAfterSpv79TransitionCutoff_ACU(
                ref.messageIndex,
                entry.seq,
                operationIndex,
                transitionRef.checkpoint,
              )) continue;
              if (isAnchorFrame
                && entry.seq === replacementAnchorCursor!.seq
                && operationIndex <= replacementAnchorCursor!.operationIndex) {
                continue;
              }
              try {
                if (shouldSkipDormantSqlSheetBatchForReplay_ACU(state, operation, identity, headerOnlyTemplate)) {
                  const skippedSheetKey = String((operation as { sheetKey?: unknown }).sheetKey ?? '');
                  logWarn_ACU(`[V2 Replay] 跳过休眠表的历史 SQL 写入：sheetKey=${skippedSheetKey}, messageIndex=${ref.messageIndex}, seq=${entry.seq}, operationIndex=${operationIndex}。`);
                  continue;
                }
                // 目标 key 若已被同名归并掉（loser），它的数据就在 winner 表里，SQL 经
                // 历史 tableName / 别名直达 winner 物理表；此时绝不能再从模板补一个同名锚点。
                if (options.compatibilityMode !== 'disabled'
                  && operation?.kind === 'sql_sheet_batch'
                  && typeof operation.sheetKey === 'string'
                  && operation.sheetKey.startsWith('sheet_')
                  && !identity.loserKeys.has(operation.sheetKey)
                  && !Object.prototype.hasOwnProperty.call(state, redirectReplaySheetKey_ACU(identity, operation.sheetKey))) {
                  const templateSheet = headerOnlyTemplate?.[operation.sheetKey];
                  if (templateSheet && typeof templateSheet === 'object' && !Array.isArray(templateSheet)) {
                    // 补锚是 JS 语义（模板 header-only 快照），先退出 SQL 段再合并。
                    await materializeSqlRuntimeToState_ACU(runtime, state);
                    const candidate = deepClone_ACU(state);
                    candidate[operation.sheetKey] = deepClone_ACU(templateSheet) as Sheet_ACU;
                    normalizeHistoricalReplayState_ACU(candidate, 'temporary sheet anchor');
                    replaceState_ACU(state, candidate);
                    if (aliasContext.enabled) invalidateReplayAliasContext_ACU(aliasContext);
                    compatibilityRepairs.push({
                      kind: 'temporary_sheet_anchor',
                      severity: 'provisional',
                      sheetKey: operation.sheetKey,
                      messageIndex: ref.messageIndex,
                      seq: entry.seq,
                      operationIndex,
                      templateFingerprint: headerOnlyTemplateFingerprint,
                      reason: 'missing_at_operation',
                    });
                    logWarn_ACU(`[V2 Replay] operation 执行点缺少目标表，已从当前聊天模板临时补锚：sheetKey=${operation.sheetKey}, messageIndex=${ref.messageIndex}, seq=${entry.seq}, operationIndex=${operationIndex}。该状态需要由 recovery 或 compaction 固化。`);
                  }
                }
                if (operation?.kind === 'meta_update') {
                  entryNames ??= resolveEntryRenameTargets_ACU(state, entry.operations, operationIndex, identity);
                }
                await applyTableOperationV2Core_ACU(
                  state,
                  operation,
                  runtime,
                  headerOnlyTemplate,
                  { identity, ref, pendingColumns },
                  metrics,
                  aliasContext,
                  entryNames,
                );
                appliedAnyOperation = true;
              } catch (error) {
                if (error instanceof V2ReplayAbortedError_ACU) throw error;
                throw new V2ReplayOperationError_ACU({
                  messageIndex: ref.messageIndex,
                  seq: entry.seq,
                  operationIndex,
                  kind: String((operation as any)?.kind || 'unknown'),
                }, error);
              }
            }
          } else {
            if (transitionRef && !isEntryAfterSpv79TransitionCutoff_ACU(
              ref.messageIndex, entry.seq, transitionRef.checkpoint,
            )) continue;
            // legacy patches 是 JS 语义：先退出 SQL 段再应用补丁。
            await materializeSqlRuntimeToState_ACU(runtime, state, { metrics });
            // 阶段 B1：legacy patches 中 sheet_replace/meta_update 会改变表/列身份
            // 证据（物理表名、tableAliases、columnAliases、name 等），必须先失效
            // alias registry，否则后续 SQL 会用旧 registry 错误重绑并被持久化。
            // 同一 entry 多个结构 patch 只失效一次（不重复清空计数）。
            const invalidatesAliasContext = (entry.patches || []).some(patchInvalidatesReplayAliasContext_ACU);
            if (invalidatesAliasContext) {
              if (aliasContext.enabled) invalidateReplayAliasContext_ACU(aliasContext);
              else if (metrics) metrics.aliasInvalidateCount += 1;
            }
            const candidate = deepClone_ACU(state);
            // 兼容旧版 derived patch log；新 V2 不再写 patches。
            // 保留原始 Error 类型（不包装为 V2ReplayOperationError_ACU），避免改变既有扫描器对旧 patches 的归因契约；
            // 仅通过 WeakMap 附着精确定位点，供外科坏日志裁剪读取。
            let entryNames: ReadonlyMap<string, string> | undefined;
            for (const [patchIndex, patch] of (entry.patches || []).entries()) {
              try {
                // 部分旧帧把 sql_batch 放在 patches，JS patch 分支无法应用它。
                const operation = patch as TableMutationOperationV2_ACU;
                if (operation.kind === 'sql_batch') {
                  await applyTableOperationV2_ACU(candidate, operation);
                } else {
                  if (patch?.kind === 'meta_update') {
                    entryNames ??= resolveEntryRenameTargets_ACU(candidate, entry.patches!, patchIndex);
                  }
                  applyTablePatchV2_ACU(candidate, patch, pendingColumns, entryNames);
                }
              } catch (error) {
                if (error && (typeof error === 'object' || typeof error === 'function') && !(error instanceof V2ReplayAbortedError_ACU)) {
                  legacyPatchFailurePointByError_ACU.set(error, {
                    messageIndex: ref.messageIndex,
                    seq: entry.seq,
                    operationIndex: patchIndex,
                    kind: `patch:${String((patch as any)?.kind || 'unknown')}`,
                  });
                }
                throw error;
              }
            }
            normalizeHistoricalReplayState_ACU(candidate, 'legacy patches');
            replaceState_ACU(state, candidate);
          }
          const shouldReplayEntryEvent = !transitionRef || isEntryAfterSpv79TransitionCutoff_ACU(
            ref.messageIndex, entry.seq, transitionRef.checkpoint,
          );
          const eventFloor = entryScheduleFloor_ACU(entry, ref.aiFloor);
          if (shouldReplayEntryEvent && options.updateRuntimeState !== false) {
            replayEventForState_ACU(entry, eventFloor);
          }
          if (shouldReplayEntryEvent && scheduleRecorder) {
            recordEventScheduleWrites_ACU(scheduleRecorder, entry, eventFloor);
          }
          if (shouldReplayEntryEvent && snapshotScheduleWrites) {
            recordEventScheduleWrites_ACU(snapshotScheduleWrites, entry, eventFloor);
          }
          if (shouldReplayEntryEvent || appliedAnyOperation) {
            await notifyEntryApplied_ACU(entry);
          }
        } catch (error) {
          if (error instanceof V2ReplayAbortedError_ACU) throw error;
          if (options.compatibilityMode === 'disabled') {
            logError_ACU(`[V2 Replay] 严格回放应用日志失败: messageIndex=${ref.messageIndex}, seq=${entry.seq}`, error);
          } else {
            logWarn_ACU(`[V2 Replay] 严格回放单条日志失败，准备尝试兼容回放兜底: messageIndex=${ref.messageIndex}, seq=${entry.seq}`, error);
          }
          throw error;
        }
      }
      await applyDueIntroductions(Number.POSITIVE_INFINITY);
      // 阶段 H：在本帧结束时捕获与单独读到该楼一致的快照。
      if (captureBoundarySet.size > 0 && captureBoundarySet.has(ref.messageIndex)) {
        if (options.updateRuntimeState !== false) {
          throw new Error('[V2 Replay] captureBoundaries 仅在 updateRuntimeState:false 的只读路径下允许。');
        }
        // captureBoundaries 非空时 capturedBoundaries 恒为实际容器（传入的
        // captureSink 或内部临时 Map），此处直接写入。快照携带该 boundary 的
        // baseKind 与 repair 状态：外层 API 须据此校验（任一 boundary 依赖 repair
        // 即整体失败，不得返回不完整快照）。metrics 为该 boundary 捕获时的累计值
        // 浅拷贝（不共享同一引用，外层可安全持有各快照）。
        // 最后一帧可直接完成最终导出，避免同一结果重复导出。
        if (ref === frameRefs[frameRefs.length - 1]) await materializeSqlRuntimeToState_ACU(runtime, state, { metrics });
        const snapshotData = deepClone_ACU(readCurrentState());
        // 中间楼层的同名表归并只属于该快照，不应重定向后续操作的 sheetKey。
        const snapshotMerges = mergeLegacySheetIdentities_ACU(snapshotData, identity.preferredKeys, {
          distinctCurrentNames: identity.distinctCurrentNames,
        });
        const remaps = [...identity.merges, ...snapshotMerges.remaps];
        const snapshotBaseKind = baseKind;
        const snapshotRepairs = compatibilityRepairs.length > 0 ? [...compatibilityRepairs] : undefined;
        capturedBoundaries.set(ref.messageIndex, {
          data: snapshotData,
          baseKind: snapshotBaseKind,
          metrics: { ...metrics },
          capturedBoundary: ref.messageIndex,
          ...(snapshotRepairs ? { compatibilityRepairs: snapshotRepairs } : {}),
          ...(snapshotRepairs ? { requiresCheckpointConvergence: true } : {}),
          ...(remaps.length > 0 ? { identityMerges: deepClone_ACU(remaps) } : {}),
        });
        captureBoundarySet.delete(ref.messageIndex);
      }
      if (snapshotCaptureMessageIndex === ref.messageIndex && checkpointRef && snapshotScheduleWrites) {
        snapshotCaptureMessageIndex = null;
        // compatibilityMode:'disabled' 跳过补锚分支，前缀结果可能与常规模式不同，只续放不截取；
        // 常规模式无补锚时两者执行路径完全一致，其快照可供严格探针续放。
        if (options.compatibilityMode !== 'disabled'
          && compatibilityRepairs.length === 0
          // 前缀快照只含活跃表，不能截在隐藏与恢复之间，否则续放会漏掉跨帧行。
          && hiddenSheets.size === 0
          && identity.merges.length === 0
          && getTableReplayGeneration_ACU() === replayGeneration
          && !snapshotPrefix.some(recorded => frameHasTableEditDslOperation_ACU(recorded.frame))
          // 指纹在帧被消费前记录；回放期间若帧被原地改写，下次匹配重算指纹即不命中，
          // 因此此处只要求前缀每帧都有有效指纹。
          && snapshotPrefix.every(recorded => recorded.contentDigest !== null)) {
          // 只导出不 dispose：本次回放沿用 SQLite 继续，快照取与 materialize 相同的导出结果。
          const snapshotData = buildReplayCandidate_ACU(runtime, state);
          if (mergeLegacySheetIdentities_ACU(snapshotData, identity.preferredKeys, { distinctCurrentNames: identity.distinctCurrentNames }).remaps.length === 0) {
            storeLatestReplaySnapshot_ACU({
              isolationKey,
              generation: replayGeneration,
              templateFingerprint: snapshotTemplateKey,
              aliasContextEnabled: aliasContext.enabled,
              rootMessageIndex: checkpointRef.messageIndex,
              boundaryMessageIndex: ref.messageIndex,
              prefix: [...snapshotPrefix],
              data: snapshotData,
              scheduleWrites: new Map(snapshotScheduleWrites),
            });
          }
        }
      }
    }

    // replay 结束：SQLite 仍为权威状态时最后导出一次并 dispose，保持单 Database 峰值。
    await materializeSqlRuntimeToState_ACU(runtime, state, { metrics });
    // JS op（sheet_replace / data_replace）在最后一个 SQL 段之后引入的同名 key 在此收口，
    // 保证返回的 data 永远是单身份。
    mergeSameNameSheetIdentitiesForReplay_ACU(state, identity, 'final', aliasContext, metrics);
    const writes = scheduleRecorder ?? snapshotScheduleWrites;
    if (writes && identity.keyRedirects.size) {
      for (const oldKey of identity.keyRedirects.keys()) {
        const floor = writes.get(oldKey);
        const key = redirectReplaySheetKey_ACU(identity, oldKey);
        if (floor === undefined || oldKey === key) continue;
        writes.set(key, Math.max(writes.get(key) ?? 0, floor));
        writes.delete(oldKey);
      }
      if (options.updateRuntimeState !== false) applyScheduleWrites_ACU(writes);
    }
    // 阶段 H：捕获全部命中后，主结果 data 以最终 state 为准（与单边界语义一致）；
    // capturedBoundaries 由调用方通过 loadTableStatesAtBoundariesFromFramesV2Detailed_ACU
    // 读取。若捕获列表非空（部分 boundary 未命中——例如 boundary 早于起算 checkpoint
    // 或超出 frameRefs 范围），按失败处理：调用方应回退逐次冷 replay。
    return {
      data: state,
      baseKind,
      metrics,
      ...(compatibilityRepairs.length > 0 ? { compatibilityRepairs } : {}),
      ...(compatibilityRepairs.length > 0 ? { requiresCheckpointConvergence: true } : {}),
      ...(identity.merges.length > 0 ? { identityMerges: identity.merges } : {}),
    };
  } finally {
    disposeSqlReplayRuntime_ACU(runtime);
  }
}

function createReplaySnapshotRun_ACU(
  options: LoadTableStateFromFramesV2Options_ACU,
): ReplaySnapshotRun_ACU | null {
  if (options.skipSnapshotCache) return null;
  // 观察路径与预检覆盖路径必须逐条经过全部 entry，不能从快照中途续放。
  if (Array.isArray(options.captureBoundaries) && options.captureBoundaries.length > 0) return null;
  if (typeof options.onEntryApplied === 'function') return null;
  if (options.sqliteTextHydrationModeOverride) return null;
  if (options.templateSnapshotOverride !== undefined) return null;
  return { allowContinue: true, continuedFrom: null };
}

/** 带最新回放快照的核心回放：续放抛错时丢弃该快照并按冷回放重跑，错误以冷回放为准。 */
async function runReplayCoreWithSnapshot_ACU(
  chatArg: any[] | undefined,
  isolationKeyArg: string | undefined,
  options: LoadTableStateFromFramesV2Options_ACU,
  scheduleRecorder?: ReplayScheduleWrites_ACU,
): Promise<TableReplayResultV2_ACU | null> {
  const snapshotRun = createReplaySnapshotRun_ACU(options);
  try {
    return await loadTableStateFromFramesV2DetailedCore_ACU(chatArg, isolationKeyArg, options, scheduleRecorder, snapshotRun ?? undefined);
  } catch (error) {
    const continued = snapshotRun?.continuedFrom;
    if (!continued || error instanceof V2ReplayAbortedError_ACU) throw error;
    discardLatestReplaySnapshot_ACU(continued);
    logWarn_ACU('[V2 Replay] 从最新回放快照续放失败，已丢弃该快照并改为冷回放。');
    scheduleRecorder?.clear();
    return loadTableStateFromFramesV2DetailedCore_ACU(chatArg, isolationKeyArg, options, scheduleRecorder, { allowContinue: false, continuedFrom: null });
  }
}

/** Tier-1 兼容结果的 schedule 尽力应用：失败只告警，不阻塞数据可用。 */
function applyScheduleSummaryBestEffort_ACU(
  chat: any[],
  isolationKey: string,
  maxMessageIndex?: number,
): void {
  try {
    const summary = collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex });
    for (const [sheetKey, state] of Object.entries(summary)) {
      if (state.lastFilledAiFloor === undefined) continue;
      if (!independentTableStates_ACU[sheetKey]) independentTableStates_ACU[sheetKey] = {};
      independentTableStates_ACU[sheetKey].lastUpdatedAiFloor = state.lastFilledAiFloor;
    }
  } catch (error) {
    logWarn_ACU(
      `[V2 Compat Replay] 兼容读取后 schedule 汇总应用失败（不影响表格数据可用）：`
      + `${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * C3 自动降级链：严格回放抛出任何回放语义错误（用户取消除外）时，运行
 * Tier-1 兼容回放。成功 → 本次调用直接返回兼容结果（数据立即可用），
 * 宿主当前聊天则异步触发过渡根固化；Tier-1 也失败 → 原错误继续抛出
 * （进入加载失败可见化流程）。
 */
async function recoverWithLegacyTolerantReplay_ACU(
  chat: any[],
  isolationKey: string,
  options: LoadTableStateFromFramesV2Options_ACU,
  originalError: unknown,
): Promise<TableReplayResultV2_ACU> {
  if (originalError instanceof V2ReplayAbortedError_ACU) throw originalError;
  // compatibilityMode:'disabled' 的调用方全部是写路径校验探针（persist 候选校验、
  // 收敛/边界升级、恢复候选、追平锚点预检等），它们依赖"严格回放失败=候选不可
  // 提交"的失败信号。Tier-1 宽容回放也是一种兼容修复，纳入同一开关豁免，
  // 保证写门闸的失败信号不被降级链吞掉（读永远宽容，写才严格）。
  if (options.compatibilityMode === 'disabled') throw originalError;
  const originalMessage = redactReplaySqlFailureMessage_ACU(originalError instanceof Error ? originalError.message : String(originalError));
  let tolerant: LegacyTolerantReplayResult_ACU;
  try {
    tolerant = await replayWithLegacyTolerances_ACU(chat, isolationKey, {
      maxMessageIndex: options.maxMessageIndex,
      ...(options.templateSnapshotOverride !== undefined ? { templateSnapshotOverride: options.templateSnapshotOverride } : {}),
    });
  } catch (tolerantError) {
    logError_ACU(
      `[V2 Replay] 严格回放与 Tier-1 兼容回放均失败，保留原始错误。原错误=${originalMessage}；兼容回放错误：`
      + `${redactReplaySqlFailureMessage_ACU(tolerantError instanceof Error ? tolerantError.message : String(tolerantError))}`,
    );
    throw originalError;
  }
  const toleranceSummary = summarizeLegacyToleranceReport_ACU(tolerant.toleranceReport);
  logError_ACU(
    `[V2 Replay] 严格回放失败，已进入兼容只读降级态（按 spv7.9 兼容语义读出可用数据）。`
    + `原错误=${originalMessage}；容忍项=${toleranceSummary.join(', ')}。`,
  );
  if (options.updateRuntimeState !== false) {
    applyScheduleSummaryBestEffort_ACU(chat, isolationKey, options.maxMessageIndex);
  }
  const strictFailure = toReplayOperationFailurePoint_ACU(originalError);
  // 只有宿主当前聊天允许后台固化（候选回放、bounded 验证、导入诊断保持纯函数性质）；
  // 显式诊断路径以 backgroundFixation:'skip' 关闭它。
  if (chat === getChatArray_ACU() && options.backgroundFixation !== 'skip') {
    scheduleCompatTransitionFixation_ACU(chat, isolationKey, { strictFailure });
  }
  // 返回前尽力把行身份归一为新版契约（与固化根使用同一去重纯函数，保留既有 row_id）：
  // 成功则首次加载与固化后的后续加载看到完全一致的 row_id；失败则原样返回
  // 兼容结果（仍可用，只是该历史无法固化）。
  let resultData = tolerant.data;
  try {
    const deduped = dedupeCompatTransitionRowIdentities_ACU(tolerant.data).data;
    const normalization = normalizeCanonicalTableRows_ACU(deduped);
    if (normalization.errors.length === 0 && normalization.removedRows.length === 0) {
      resultData = deduped;
    }
  } catch (dedupeError) {
    logError_ACU(
      `[V2 Replay] 兼容结果行身份去重失败，按原始兼容结果返回：`
      + `${dedupeError instanceof Error ? dedupeError.message : String(dedupeError)}`,
    );
  }
  return {
    data: resultData,
    baseKind: 'compat_tolerant_replay',
    // F2 结果契约：宽容回放结果显式标记「非严格可写」，写路径门闸据此拒绝或交由
    // 受阻操作处就地修复，不再把兼容只读态误判为严格可写历史。toleranceSummary 已在上方
    // summarizeLegacyToleranceReport_ACU 计算完毕；strictError 保留原始失败原因。
    requiresCheckpointConvergence: true,
    legacyToleranceDiagnosis: {
      tolerances: toleranceSummary,
      strictError: originalMessage,
      ...(strictFailure ? { strictFailure } : {}),
      identityRemaps: tolerant.toleranceReport.identityRemaps.map(remap => ({ ...remap })),
    },
    metrics: createReplayMetrics_ACU(),
  };
}

function toReplayOperationFailurePoint_ACU(error: unknown): V2ReplayOperationFailurePoint_ACU | undefined {
  if (!(error instanceof V2ReplayOperationError_ACU)) return undefined;
  return {
    messageIndex: error.messageIndex,
    seq: error.seq,
    operationIndex: error.operationIndex,
    kind: error.kind,
  };
}

export async function loadTableStateFromFramesV2Detailed_ACU(
  chatArg?: any[],
  isolationKeyArg?: string,
  options: LoadTableStateFromFramesV2Options_ACU = {},
): Promise<TableReplayResultV2_ACU | null> {
  if (typeof options.onEntryApplied === 'function' && options.updateRuntimeState !== false) {
    throw new Error('[V2 Replay] onEntryApplied 仅在 updateRuntimeState:false 的只读路径下允许。');
  }
  if (options.sqliteTextHydrationModeOverride && options.updateRuntimeState !== false) {
    throw new Error('[V2 Replay] sqliteTextHydrationModeOverride 仅在 updateRuntimeState:false 的只读路径下允许。');
  }
  if (options.templateSnapshotOverride !== undefined && options.updateRuntimeState !== false) {
    throw new Error('[V2 Replay] templateSnapshotOverride 仅在 updateRuntimeState:false 的只读路径下允许。');
  }
  const chat = chatArg || getChatArray_ACU();
  const isolationKey = isolationKeyArg ?? getCurrentIsolationKey_ACU();
  // 阶段 E：仅内存 evidence 复用。同 chat 引用 + 同 isolationKey + 同 boundary +
  // full_checkpoint 基 + 无结构 repair 时直接复用上次结果（深克隆，不共享引用，
  // 保持纯函数性质）。不满足一律走冷 replay（fail-open）。
  const evidence = options.replayEvidence;
  const currentHeadRevisionDigest = computeReplayHeadRevisionDigest_ACU(chat, isolationKey);
  const currentStructureMapping = options.templateSnapshotOverride !== undefined
    ? resolveHeaderOnlyTemplateFromSource_ACU(options.templateSnapshotOverride)
    : resolveHeaderOnlyTemplateSnapshot_ACU(chat, isolationKey);
  const currentStructureMappingDigest = (() => {
    const structureMapping = currentStructureMapping;
    return structureMapping ? getTableDataFingerprint_ACU(structureMapping) : '';
  })();
  const currentReplayOptionsFingerprint = buildReplayOptionsFingerprint_ACU(options);
  // updateRuntimeState:true 时不得复用（需副作用）；此处证据仅由 false 路径写入，
  // 命中必然为 false，但防御性再确认一次。
  // 阶段 H：captureBoundaries 非空（多 boundary 前向捕获）时禁止 evidence 复用与
  // 写入——捕获路径必须真实跑完 core 才能把各 boundary 快照写入 captureSink，
  // 命中 evidence 直接 return 会绕过 core 导致 sink 为空（外层误判全部未命中而
  // 回退冷 replay）；且 capture 最终态（maxMessageIndex:undefined）若被写成
  // evidence，会命中普通加载的复用校验、污染语义。捕获路径与 evidence 严格互斥。
  // onEntryApplied 与 captureBoundaries 同属"必须真实跑完 core"的观察路径：命中 evidence
  // 直接 return 会让回调一次都不触发；观察路径的结果也不得写成普通加载的复用证据。
  const captureMode = (Array.isArray(options.captureBoundaries) && options.captureBoundaries.length > 0)
    || typeof options.onEntryApplied === 'function'
    || Boolean(options.sqliteTextHydrationModeOverride)
    || options.templateSnapshotOverride !== undefined;
  const evidenceReusable = !!evidence
  && !options.updateRuntimeState
    && !captureMode
    && validateV2ReplayEvidenceFresh_ACU(
      evidence, chat, isolationKey,
      { maxMessageIndex: options.maxMessageIndex },
      currentHeadRevisionDigest,
      currentStructureMappingDigest,
      currentReplayOptionsFingerprint,
    );
  if (evidence && evidenceReusable) {
    const data = deepClone_ACU(evidence.data);
    // 复用命中同样上报 span：命中路径直接 return，若不上报则「整轮冷回放被跳过」
    // 在生产中完全不可观测，无法验证快路径是否真的生效，也无法回答收益问题。
    const reuseMetrics = createReplayMetrics_ACU();
    reuseMetrics.replayReuseCount = 1;
    startRuntimePerformanceSpan_ACU('v2-replay', {
      runId: options.performanceRunId,
      parentSpanId: options.performanceParentSpanId,
      settings: settings_ACU,
      metrics: {
        messageCount: Array.isArray(chat) ? chat.length : 0,
        maxMessageIndex: options.maxMessageIndex ?? -1,
      },
    }).end({
      success: true,
      baseKind: evidence.baseKind,
      sheetCount: Object.keys(data || {}).filter(key => key.startsWith('sheet_')).length,
      replayReuseCount: 1,
      replayReuseFallbackCount: 0,
    });
    return {
      data,
      baseKind: evidence.baseKind,
      metrics: reuseMetrics,
    };
  }

  // 宿主当前聊天的回放结果缓存（见 LiveReplayCacheEntry_ACU）：输入指纹完全一致才命中，
  // 副作用调用按冷回放的同一覆盖语义重放 schedule 写入；任何异常都回退冷回放。
  const liveCacheKey = buildLiveReplayCacheKey_ACU(chat, isolationKey, options);
  let liveCacheInput: string | null = null;
  if (liveCacheKey) {
    try {
      liveCacheInput = buildLiveReplayCacheInputFingerprint_ACU(
        chat,
        isolationKey,
        options.maxMessageIndex,
        serializeReplayStructureMapping_ACU(currentStructureMapping),
      );
    } catch {
      liveCacheInput = null;
    }
    const cached = liveCacheInput ? readLiveReplayCacheEntry_ACU(liveCacheKey, liveCacheInput) : null;
    if (cached) {
      if (options.updateRuntimeState !== false) applyScheduleWrites_ACU(cached.scheduleWrites);
      const data = deepClone_ACU(cached.data);
      const cacheMetrics = createReplayMetrics_ACU();
      cacheMetrics.replayReuseCount = 1;
      startRuntimePerformanceSpan_ACU('v2-replay', {
        runId: options.performanceRunId,
        parentSpanId: options.performanceParentSpanId,
        settings: settings_ACU,
        metrics: {
          messageCount: chat.length,
          maxMessageIndex: options.maxMessageIndex ?? -1,
        },
      }).end({
        success: true,
        baseKind: cached.baseKind,
        sheetCount: Object.keys(data || {}).filter(key => key.startsWith('sheet_')).length,
        replayReuseCount: 1,
        replayReuseFallbackCount: 0,
      });
      return {
        data,
        baseKind: cached.baseKind,
        metrics: cacheMetrics,
        ...(cached.identityMerges ? { identityMerges: deepClone_ACU(cached.identityMerges) } : {}),
      };
    }
  }
  // 仅在需要写缓存时记录 schedule 写入；记录不改变冷回放自身的副作用执行。
  const liveScheduleWrites: ReplayScheduleWrites_ACU | undefined = liveCacheInput ? new Map() : undefined;

  // 阶段 G2：in-flight 去重（evidence 未命中后、core 调用前）。
  // 同 key 的并发/紧邻纯只读调用共享一次全量 replay：第一个调用方启动 core，
  // 后续调用方 await 同一 promise。共享结果深克隆 data（不共享引用，保持纯函数
  // 性质），metrics 标记 replayShareCount=1 以区分 evidence 复用（replayReuseCount）。
  // 仅合并并发窗口内的重复调用：promise settle 后从 Map 删除，不缓存历史。
  const inflightKey = buildInflightReplayKey_ACU(chat, isolationKey, options, currentStructureMappingDigest);
  if (inflightKey) {
    const existing = inflightV2Replays_ACU.get(inflightKey);
    if (existing) {
      try {
        const shared = await existing;
        if (!shared) return null;
        const sharedMetrics = createReplayMetrics_ACU();
        sharedMetrics.replayShareCount = 1;
        startRuntimePerformanceSpan_ACU('v2-replay', {
          runId: options.performanceRunId,
          parentSpanId: options.performanceParentSpanId,
          settings: settings_ACU,
          metrics: {
            messageCount: Array.isArray(chat) ? chat.length : 0,
            maxMessageIndex: options.maxMessageIndex ?? -1,
          },
        }).end({
          success: true,
          baseKind: shared.baseKind,
          sheetCount: Object.keys(shared.data || {}).filter(key => key.startsWith('sheet_')).length,
          replayShareCount: 1,
        });
        return {
          data: deepClone_ACU(shared.data),
          baseKind: shared.baseKind,
          metrics: sharedMetrics,
        };
      } finally {
        // 等待方不负责清理：清理由启动方在 settle 后执行（见下方 finally）。
      }
    }
  }

  const performanceSpan = startRuntimePerformanceSpan_ACU('v2-replay', {
    runId: options.performanceRunId,
    parentSpanId: options.performanceParentSpanId,
    settings: settings_ACU,
    metrics: {
      messageCount: Array.isArray(chat) ? chat.length : 0,
      maxMessageIndex: options.maxMessageIndex ?? -1,
    },
  });
  try {
    // 阶段 G2：in-flight 启动方。若 key 存在（且此前未被并发方占用），把 core 调用
    // 包成共享 promise 存入 Map，让同 key 的并发调用等待同一结果；settle 后清理。
    // 共享 promise 必须包含 Tier-1 兼容恢复逻辑（等待方不应拿到原始失败），
    // 因此把「core 调用 + 恢复」整体包入，任何路径 settle 后删除。
    const inflightStarted = inflightKey
      ? (() => {
        const sharedPromise = (async (): Promise<TableReplayResultV2_ACU | null> => {
          try {
            return await runReplayCoreWithSnapshot_ACU(chatArg, isolationKeyArg, options, liveScheduleWrites);
          } catch (error) {
            return await recoverWithLegacyTolerantReplay_ACU(chat, isolationKey, options, error);
          } finally {
            inflightV2Replays_ACU.delete(inflightKey);
          }
        })();
        inflightV2Replays_ACU.set(inflightKey, sharedPromise);
        return sharedPromise;
      })()
      : null;
    const result = inflightStarted
      ? await inflightStarted
      : await runReplayCoreWithSnapshot_ACU(chatArg, isolationKeyArg, options, liveScheduleWrites);
    // 传入了 evidence 却走到这里 = 判定失配并回退冷回放（fail-open）。
    // 首次调用（空 evidence 对象）同样计入失配，命中率才有分母意义。
    if (evidence && !evidenceReusable && result?.metrics) {
      result.metrics.replayReuseFallbackCount = 1;
    }
    performanceSpan.end({
      success: result !== null,
      baseKind: result?.baseKind || 'none',
      sheetCount: result?.data
        ? Object.keys(result.data).filter(key => key.startsWith('sheet_')).length
        : 0,
      ...(result?.metrics ? {
        frameCount: result.metrics.frameCount,
        logEntryCount: result.metrics.logEntryCount,
        operationCount: result.metrics.operationCount,
        sqlOperationCount: result.metrics.sqlOperationCount,
        columnRebindCount: result.metrics.columnRebindCount,
        tableAliasBuildCount: result.metrics.tableAliasBuildCount,
        columnAliasBuildCount: result.metrics.columnAliasBuildCount,
        aliasInvalidateCount: result.metrics.aliasInvalidateCount,
        aliasCacheHitCount: result.metrics.aliasCacheHitCount,
        sqliteHydrateCount: result.metrics.sqliteHydrateCount,
        sqliteMaterializeCount: result.metrics.sqliteMaterializeCount,
        replayReuseCount: result.metrics.replayReuseCount,
        replayReuseFallbackCount: result.metrics.replayReuseFallbackCount,
        yieldCount: result.metrics.yieldCount,
      } : {}),
    });
    // 阶段 E：只对满足严格条件的成功结果写 evidence（供后续同边界调用复用）。
    // 副作用路径（updateRuntimeState:true、mayCreateTransition、结构性 repair、
    // 非 full_checkpoint 基）一律不写，杜绝把带副作用的中间态当复用证据。
    if (evidence
      && result
      && !options.updateRuntimeState
      && !captureMode
      && result.baseKind === 'full_checkpoint'
      && !result.compatibilityRepairs?.length
      && !result.requiresCheckpointConvergence) {
      evidence.data = deepClone_ACU(result.data);
      evidence.chatIdentity = chat;
      evidence.isolationKey = isolationKey;
      evidence.maxMessageIndex = options.maxMessageIndex;
      evidence.baseKind = result.baseKind;
      evidence.compatibilityRepairs = null;
      evidence.requiresCheckpointConvergence = false;
      evidence.headRevisionDigest = currentHeadRevisionDigest;
      evidence.structureMappingDigest = currentStructureMappingDigest;
      evidence.replayOptionsFingerprint = currentReplayOptionsFingerprint;
      evidence.createdAt = Date.now();
    }
    // 宿主当前聊天的回放结果缓存：只收严格 full_checkpoint 结果，且回放前后输入指纹
    // 必须逐字一致（回放期间聊天或模板被改写则放弃写入，绝不缓存混合态）。
    if (liveCacheKey
      && liveCacheInput
      && result
      && result.baseKind === 'full_checkpoint'
      && !result.compatibilityRepairs?.length
      && !result.requiresCheckpointConvergence
      && !result.legacyToleranceDiagnosis) {
      try {
        const inputAfterReplay = buildLiveReplayCacheInputFingerprint_ACU(
          chat,
          isolationKey,
          options.maxMessageIndex,
          serializeReplayStructureMapping_ACU(resolveHeaderOnlyTemplateSnapshot_ACU(chat, isolationKey)),
        );
        if (inputAfterReplay === liveCacheInput && liveScheduleWrites) {
          storeLiveReplayCacheEntry_ACU(liveCacheKey, getChatReplayIdentity_ACU(chat), liveCacheInput, result, liveScheduleWrites);
        }
      } catch {
        // 缓存写入是纯优化：任何失败都只放弃缓存，不影响本次结果。
      }
    }
    return result;
  } catch (error) {
    // Tier-1 兼容恢复已在共享 promise 内处理（启动方与等待方一致拿到恢复结果）。
    // 非 in-flight 路径（inflightKey 为 null）的恢复仍由外层处理：保持与既有语义一致。
    if (!inflightKey) {
      try {
        const recovered = await recoverWithLegacyTolerantReplay_ACU(chat, isolationKey, options, error);
        performanceSpan.end({ success: true, baseKind: recovered.baseKind, recoveredWithLegacyTolerances: true });
        return recovered;
      } catch (finalError) {
        performanceSpan.end({ success: false, recoveredWithLegacyTolerances: false });
        throw finalError;
      }
    }
    performanceSpan.end({ success: false });
    throw error;
  }
}

/**
 * 阶段 H：多 boundary 一次前向 replay（简化版）。
 *
 * 对同一 candidateChat/isolationKey 上的多个递增 boundary 捕获 canonical 快照。
 * 仅当**所有 boundary 共享同一起算 full checkpoint**（从各自 frameRefs 反向查找
 * 的最后一个 full checkpoint 完全相同）时走前向捕获：从该 checkpoint 起算、沿
 * frame 顺序推进，在每个命中 boundary 处 materialize 并深克隆快照。此语义与
 * 「分别冷 replay 到每个 boundary」完全一致（同一 state/aliasContext/runtime
 * 生命周期，alias registry 推导不丢），但 frame 扫描与 SQL 执行只发生一次。
 *
 * 任一起算 checkpoint 不同（跨 checkpoint 段）时回退**逐次冷 replay**（与当前
 * 行为完全一致），不做部分前向捕获——避免在共享前缀不完整时产生错误快照。
 *
 * 仅支持 updateRuntimeState:false（只读路径）；副作用路径拒绝多 boundary 捕获。
 * 任一 boundary 的 replay 失败（baseKind 非 full_checkpoint / 依赖 repair /
 * 抛错）时整体失败并抛出，调用方保持原有逐边界校验语义。
 *
 * @returns Map<boundary, TableReplayResultV2_ACU>，key 严格递增，每个结果的
 *   capturedBoundary 标记对应 boundary。
 */
export interface LoadTableStatesAtBoundariesBatchOptions_ACU {
  /**
   * 无帧 boundary（用户消息、未落帧 AI 层、尾部无帧消息）按「≤ boundary 的最后一个帧」
   * 参与前向捕获。两者处理的帧集合相同，起算根、repair 与损坏帧语义与冷回放一致；
   * 结果仍按原 boundary 建 key。boundary 之前没有任何帧时保持原值，照旧回退并报错。
   * 仅只读读取调用方开启；写路径的候选校验维持逐边界原语义。
   */
  inheritFramelessBoundaries?: boolean;
}

export async function loadTableStatesAtBoundariesFromFramesV2Detailed_ACU(
  chatArg: any[] | null | undefined,
  isolationKeyArg: string,
  boundaries: readonly number[],
  options: Omit<LoadTableStateFromFramesV2Options_ACU, 'captureBoundaries' | 'maxMessageIndex'> = {},
  batchOptions: LoadTableStatesAtBoundariesBatchOptions_ACU = {},
): Promise<Map<number, TableReplayResultV2_ACU>> {
  const chat = chatArg || getChatArray_ACU();
  if (!Array.isArray(chat) || chat.length === 0) return new Map();
  if (options.updateRuntimeState !== false) {
    throw new Error('[V2 Replay] loadTableStatesAtBoundariesFromFramesV2Detailed_ACU 仅支持 updateRuntimeState:false 只读路径。');
  }
  if (!Array.isArray(boundaries) || boundaries.length === 0) return new Map();

  const isolationKey = isolationKeyArg ?? getCurrentIsolationKey_ACU();
  // 注意 boundary 语义：maxMessageIndex 是「处理 messageIndex ≤ boundary 的所有
  // 帧」的上界，而非「boundary 处必须有帧」。聊天末尾可能是无 storage frame 的
  // 消息（例如末尾 AI 楼层未落盘），boundary=chat.length-1 依然合法：replay 到
  // 不晚于它的最后一个帧。因此**不做**越界拒绝——超出最大帧的 boundary 等价于
  // 不设上限（处理全量），与既有 maxMessageIndex 语义完全一致。
  const allFrameRefs = getV2FrameRefs_ACU(chat, isolationKey);
  // 每个 boundary 的捕获目标：默认就是 boundary 本身；开启继承时取 ≤ boundary 的最后一个帧，
  // 否则无帧 boundary 永远不会被 core 捕获，整批会在一次前向回放后再退回逐次冷回放。
  const captureTargetOf = new Map<number, number>();
  for (const boundary of boundaries) {
    let target = boundary;
    if (batchOptions.inheritFramelessBoundaries === true) {
      for (const ref of allFrameRefs) {
        if (ref.messageIndex > boundary) break;
        target = ref.messageIndex;
      }
    }
    captureTargetOf.set(boundary, target);
  }
  // 每个 boundary 的起算 checkpoint：该 boundary 的 frameRefs 中最后一个 full checkpoint。
  // 全部相同才允许前向捕获；否则回退逐次冷 replay。
  const roots = new Map<number, number | null>();
  for (const boundary of boundaries) {
    const frameRefs = allFrameRefs
      .filter(ref => ref.messageIndex <= boundary);
    const checkpointRef = [...frameRefs].reverse().find(ref => ref.frame.checkpoint?.kind === 'full');
    roots.set(boundary, checkpointRef?.messageIndex ?? null);
  }
  const firstRoot = roots.values().next().value as number | null;
  const allShareRoot = [...roots.values()].every(root => root === firstRoot && root !== null);

  if (allShareRoot) {
    // 前向捕获：单次 replay，captureBoundaries 驱动中间快照。
    const sorted = [...new Set(captureTargetOf.values())].sort((a, b) => a - b);
    // 调用方传入的可写容器：core 在捕获时写入，此处读回各 boundary 快照。
    // 若不传容器，core 使用内部临时 Map（结果随调用结束丢弃），本函数将读不到
    // 中间快照——因此必须显式传入，杜绝「静默只返回最终态」的错误语义。
    const captureSink = new Map<number, TableReplayResultV2_ACU>();
    const result = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
      ...options,
      updateRuntimeState: false,
      captureBoundaries: sorted,
      captureSink,
    });
    if (!result || result.baseKind !== 'full_checkpoint') {
      throw new Error('[V2 Replay] 多 boundary 前向捕获未建立正式 full checkpoint 基底。');
    }
    // 主结果只反映最终 boundary 的 state；各 boundary 快照从 sink 读回。校验：
    // 1) 每个 boundary 都命中（sink 覆盖全部传入值）——部分未命中说明该 boundary
    //    早于起算 checkpoint 或超出 frameRefs 范围，返回不完整 Map 会误导调用方；
    // 2) 任一快照依赖 repair 或非 full_checkpoint 基——拒绝返回不完整快照。
    // 任一校验失败都回退逐次冷 replay（与既有逐边界语义一致，保证正确性优先）。
    const missing = sorted.filter(boundary => !captureSink.has(boundary));
    const invalid = [...captureSink.entries()].filter(
      ([, snap]) => snap.baseKind !== 'full_checkpoint'
        || snap.compatibilityRepairs?.length
        || snap.requiresCheckpointConvergence,
    );
    if (missing.length === 0 && invalid.length === 0) {
      const results = new Map<number, TableReplayResultV2_ACU>();
      for (const boundary of [...boundaries].sort((a, b) => a - b)) {
        const target = captureTargetOf.get(boundary)!;
        const snapshot = captureSink.get(target)!;
        results.set(boundary, target === boundary ? snapshot : { ...snapshot, capturedBoundary: boundary });
      }
      return results;
    }
    // 覆盖不全或有 repair：回退逐次冷 replay（下方共用回退路径）。
  }

  // 回退路径：逐次冷 replay（与既有逐边界语义完全一致）。
  const results = new Map<number, TableReplayResultV2_ACU>();
  for (const boundary of [...boundaries].sort((a, b) => a - b)) {
    const replay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
      ...options,
      updateRuntimeState: false,
      maxMessageIndex: boundary,
    });
    if (!replay || replay.baseKind !== 'full_checkpoint') {
      throw new Error(`[V2 Replay] 多 boundary 回退 replay 未建立正式基底：boundary=${boundary}。`);
    }
    if (replay.compatibilityRepairs?.length || replay.requiresCheckpointConvergence) {
      throw new Error(`[V2 Replay] 多 boundary 回退 replay 依赖兼容修复：boundary=${boundary}。`);
    }
    results.set(boundary, { ...replay, capturedBoundary: boundary });
  }
  return results;
}


export async function loadTableStateFromFramesV2_ACU(
  chatArg?: any[],
  isolationKeyArg?: string,
  options: LoadTableStateFromFramesV2Options_ACU = {},
): Promise<TableDataObject_ACU | null> {
  const result = await loadTableStateFromFramesV2Detailed_ACU(chatArg, isolationKeyArg, options);
  return result?.data ?? null;
}

export interface LegacyTolerantReplayResult_ACU {
  data: TableDataObject_ACU;
  cutoff: { messageIndex: number; seq: number; operationIndex: number };
  toleranceReport: LegacyToleranceReport_ACU;
}

/**
 * Tier-1 兼容回放的帧内日志排序：spv7.9 按 seq 排序回放（稳定排序，
 * seq 相等/缺失时保持物理顺序），与严格路径的"物理顺序重建临时 seq"不同。
 * 仅当全部 entry 都带整数 seq 时按 seq 排序；否则退回严格路径的物理顺序修复。
 */
function getLegacyTolerantOrderedEntries_ACU(
  frame: TableStorageFrameV2_ACU,
  report?: LegacyToleranceReport_ACU,
): TableMutationLogEntryV2_ACU[] {
  const rawEntries = frame.logEntries;
  if (rawEntries === undefined) return [];
  const list = Array.isArray(rawEntries)
    ? rawEntries
    : (rawEntries && typeof rawEntries === 'object' ? [rawEntries] : null);
  if (!list) throw new Error('logEntries 必须是数组或旧版单条日志对象');
  const allHaveSeq = list.every(entry => Number.isInteger((entry as any)?.seq) && (entry as any).seq >= 0);
  if (!allHaveSeq) return getReplayOrderedFrameLogEntries_ACU(frame, { warnOnRepair: false });
  const sorted = [...list].sort((left, right) => (left as any).seq - (right as any).seq);
  if (report && sorted.some((entry, index) => entry !== list[index])) {
    report.outOfOrderSeqSorted += 1;
    logWarn_ACU(`[V2 Compat Replay] 帧内 logEntries seq 乱序，已按 spv7.9 语义排序回放：entries=${list.length}。`);
  }
  return sorted as TableMutationLogEntryV2_ACU[];
}

function findLastUsableReplacementAnchorForLegacyTolerant_ACU(
  frameRefs: V2FrameRef_ACU[],
): ReplacementAnchor_ACU | null {
  let anchor: ReplacementAnchor_ACU | null = null;
  for (const { messageIndex, frame } of frameRefs) {
    let entries: TableMutationLogEntryV2_ACU[];
    try {
      entries = getLegacyTolerantOrderedEntries_ACU(frame);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!Array.isArray(entry.operations)) continue;
      for (const [operationIndex, operation] of entry.operations.entries()) {
        if (operation?.kind !== 'data_replace') continue;
        const data = (operation as { data?: unknown }).data;
        if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
        const sheetKeys = Object.keys(data as Record<string, unknown>).filter(key => key.startsWith('sheet_'));
        if (sheetKeys.length === 0) continue;
        anchor = { messageIndex, seq: entry.seq, operationIndex, data: data as TableDataObject_ACU };
      }
    }
  }
  return anchor;
}

/**
 * Tier-1 通用宽容回放器：以 spv7.9 读取器语义全集重建可见状态。
 *
 * 容忍集合一次性全开（行为 = spv7.9 读取器）：重复 row_id、乱序/重复 seq、
 * legacy meta_update（含 sourceData.ddl）、未知 operation kind 跳过、宽松
 * row_upsert、旧 DSL 行号算法、两代 sheetKey 身份归并。不修改 storageFrame，
 * 也不会成为新写入路径；返回结果供直接使用与（可选的）过渡根固化。
 */
export async function replayWithLegacyTolerances_ACU(
  chatArg: any[] | null | undefined,
  isolationKey: string,
  options: { maxMessageIndex?: number; templateSnapshotOverride?: unknown } = {},
): Promise<LegacyTolerantReplayResult_ACU> {
  const chat = Array.isArray(chatArg) ? chatArg : [];
  const toleranceReport = createLegacyToleranceReport_ACU();
  const frameRefs = getV2FrameRefs_ACU(chat, isolationKey)
    .filter(ref => options.maxMessageIndex === undefined || ref.messageIndex <= options.maxMessageIndex);
  if (frameRefs.length === 0) throw new Error('SPv7.9 兼容回放缺少 V2 storage frame。');

  const fullBaseIndex = findLastFullCheckpointFrameIndex_ACU(frameRefs);
  let startFrameIndex = fullBaseIndex;
  let replacementAnchor: ReplacementAnchor_ACU | null = null;
  let baseData: unknown;
  let cutoff: { messageIndex: number; seq: number; operationIndex: number };

  if (fullBaseIndex >= 0) {
    const baseRef = frameRefs[fullBaseIndex];
    const checkpoint = baseRef.frame.checkpoint;
    if (!checkpoint || checkpoint.kind !== 'full') throw new Error('SPv7.9 兼容回放基底不是有效 full checkpoint。');
    baseData = checkpoint.data;
    cutoff = { messageIndex: baseRef.messageIndex, seq: 0, operationIndex: -1 };
  } else {
    replacementAnchor = findLastUsableReplacementAnchorForLegacyTolerant_ACU(frameRefs);
    if (!replacementAnchor) {
      throw new Error('SPv7.9 兼容回放缺少 full checkpoint 或可用的替换锚点基底。');
    }
    startFrameIndex = frameRefs.findIndex(ref => ref.messageIndex === replacementAnchor!.messageIndex);
    if (startFrameIndex < 0) {
      throw new Error('SPv7.9 兼容回放替换锚点所在帧不存在。');
    }
    baseData = replacementAnchor.data;
    cutoff = {
      messageIndex: replacementAnchor.messageIndex,
      seq: replacementAnchor.seq,
      operationIndex: replacementAnchor.operationIndex,
    };
    logWarn_ACU(
      `[V2 Compat Replay] 未找到 full checkpoint，已采用最后一个完整 data_replace 作为兼容回放替换基底：`
      + `messageIndex=${replacementAnchor.messageIndex}, seq=${replacementAnchor.seq}, `
      + `operationIndex=${replacementAnchor.operationIndex}。`,
    );
  }

  // 基底结构校验：data 必须是承载表数据的 plain object（含 sheet_* 或 mate）。
  // 垃圾基底（字符串/数组/空对象等）若不拦截，后续 merge/normalize 对非对象
  // state 全部静默 no-op，会让 Tier-1"成功"返回不可用状态，绕过上游阻塞防线。
  const baseDataIsPlainObject = !!baseData && typeof baseData === 'object' && !Array.isArray(baseData);
  const baseDataHasTableShape = baseDataIsPlainObject
    && Object.keys(baseData as Record<string, unknown>).some(key => key.startsWith('sheet_') || key === 'mate');
  if (!baseDataHasTableShape) throw new Error('SPv7.9 兼容回放基底表数据对象结构非法。');

  // 身份归并 hint：当前模板/指导表侧的 key 优先保留。
  let headerOnlyTemplate: TableDataObject_ACU | null = null;
  try {
    headerOnlyTemplate = options.templateSnapshotOverride !== undefined
      ? resolveHeaderOnlyTemplateFromSource_ACU(options.templateSnapshotOverride)
      : resolveHeaderOnlyTemplateSnapshot_ACU(chat, isolationKey);
  } catch (_) {
    headerOnlyTemplate = null;
  }
  const preferredKeys = headerOnlyTemplate
    ? Object.keys(headerOnlyTemplate).filter(key => key.startsWith('sheet_'))
    : null;
  const state = deepClone_ACU(baseData as TableDataObject_ACU);
  const identity = createReplayIdentityMergeContext_ACU(headerOnlyTemplate);
  const mergeIdentities = (stage: string): void => {
    const merge = mergeLegacySheetIdentities_ACU(state, preferredKeys, { distinctCurrentNames: identity.distinctCurrentNames });
    if (merge.remaps.length === 0) return;
    for (const remap of merge.remaps) registerReplayKeyRedirect_ACU(identity, remap.fromKey, remap.toKey);
    toleranceReport.identityRemaps.push(...merge.remaps);
    logWarn_ACU(
      `[V2 Compat Replay] 两代 sheetKey 身份归并（${stage}）：`
      + merge.remaps.map(remap => `${remap.fromKey}→${remap.toKey}（覆盖 ${remap.overriddenRows} 行、并入 ${remap.appendedRows} 行）`).join('；')
      + '。原 storage frame 未修改。',
    );
  };
  mergeIdentities('base');

  for (let frameIndex = startFrameIndex; frameIndex < frameRefs.length; frameIndex += 1) {
    const ref = frameRefs[frameIndex];
    const isAnchorFrame = replacementAnchor !== null && ref.messageIndex === replacementAnchor.messageIndex;
    const checkpoints = getValidatedSheetCheckpoints_ACU(ref.frame, ref.messageIndex);
    // 根帧自身的 checkpoint 已作为 base；替换锚点同帧的无时间快照不早于锚点不可证明，跳过。
    await applySheetCheckpointsForReplay_ACU(
      state,
      checkpoints.filter(item => item.timeline === undefined && !isAnchorFrame),
      null,
      undefined,
      undefined,
      identity,
    );
    mergeIdentities(`sheet checkpoints@${ref.messageIndex}`);
    const entries = getLegacyTolerantOrderedEntries_ACU(ref.frame, toleranceReport);
    const allTimelineCheckpoints = checkpoints.filter(item => item.timeline !== undefined);
    const pendingTimelineCheckpoints = isAnchorFrame
      ? allTimelineCheckpoints.filter(item => item.timeline!.afterSeq >= replacementAnchor!.seq)
      : [...allTimelineCheckpoints];
    const applyDueTimelineCheckpoints = async (nextSeq: number): Promise<void> => {
      const due = pendingTimelineCheckpoints.filter(item => item.timeline!.afterSeq < nextSeq);
      await applySheetCheckpointsForReplay_ACU(state, due, null, undefined, undefined, identity, allTimelineCheckpoints, ref);
      for (const sheetCheckpoint of due) {
        pendingTimelineCheckpoints.splice(pendingTimelineCheckpoints.indexOf(sheetCheckpoint), 1);
      }
      if (due.length > 0) mergeIdentities(`timeline checkpoints@${nextSeq}`);
    };
    for (const entry of entries) {
      if (isAnchorFrame && entry.seq < replacementAnchor!.seq) continue;
      await applyDueTimelineCheckpoints(entry.seq);
      if (Array.isArray(entry.operations) && entry.operations.length > 0) {
        for (const [operationIndex, operation] of entry.operations.entries()) {
          if (isAnchorFrame
            && entry.seq === replacementAnchor!.seq
            && operationIndex <= replacementAnchor!.operationIndex) {
            continue;
          }
          // SQL 段物化前必须先归并身份，否则物理表名解析会因两代 key 同名冲突抛错。
          mergeIdentities(`operation@${ref.messageIndex}/${entry.seq}/${operationIndex}`);
          await applyTableOperationV2Core_ACU(state, operation, undefined, headerOnlyTemplate ?? undefined, {
            legacyDuplicateRowIds: true,
            legacyTolerances: toleranceReport,
            identity,
            ref,
          });
          cutoff = { messageIndex: ref.messageIndex, seq: entry.seq, operationIndex };
        }
      } else {
        if (isAnchorFrame && entry.seq === replacementAnchor!.seq) continue;
        for (const [operationIndex, patch] of (entry.patches || []).entries()) {
          const operation = patch as TableMutationOperationV2_ACU;
          if (operation.kind === 'sql_batch') {
            await applyTableOperationV2Core_ACU(state, operation, undefined, headerOnlyTemplate ?? undefined, {
              legacyDuplicateRowIds: true, legacyTolerances: toleranceReport, identity,
            });
          } else {
            applyTablePatchLegacyDuplicateRowIds_ACU(state, patch, toleranceReport);
          }
          cutoff = { messageIndex: ref.messageIndex, seq: entry.seq, operationIndex };
        }
        if (!entry.patches?.length) cutoff = { messageIndex: ref.messageIndex, seq: entry.seq, operationIndex: -1 };
      }
    }
    await applyDueTimelineCheckpoints(Number.POSITIVE_INFINITY);
  }
  mergeIdentities('final');
  toleranceReport.identityRemaps.push(...identity.merges);
  return { data: state, cutoff, toleranceReport };
}

/**
 * SPv7.9 的一次性恢复回放（兼容导出）。现在是 Tier-1 通用宽容回放器的
 * 薄包装：行为是其超集，仅丢弃 toleranceReport。
 */
export async function replaySpv79DuplicateRowIdHistory_ACU(
  chatArg: any[] | null | undefined,
  isolationKey: string,
): Promise<{ data: TableDataObject_ACU; cutoff: { messageIndex: number; seq: number; operationIndex: number } }> {
  const result = await replayWithLegacyTolerances_ACU(chatArg, isolationKey);
  return { data: result.data, cutoff: result.cutoff };
}

/** 一次兼容过渡根放置：写到 messageIndex 楼层 tagData.compatTransitionCheckpoint。 */
export interface CompatTransitionPlacement_ACU {
  messageIndex: number;
  checkpoint: CompatTransitionCheckpointV1_ACU;
}

export type CompatTransitionFixationRefusalCode_ACU =
  | 'no_ai_floor'
  | 'tolerant_replay_failed'
  | 'identity_remaps'
  | 'canonical_violation'
  | 'already_covered'
  | 'strict_probe_failed'
  | 'placement_limit';

export type CompatTransitionFixationPlan_ACU =
  | {
    ok: true;
    placements: CompatTransitionPlacement_ACU[];
    /** 全部放置生效后无界严格探针的回放结果（供恢复候选比对/展示）。 */
    strictProbeData: TableDataObject_ACU;
    tolerances: string[];
    identityRemaps: SheetIdentityRemap_ACU[];
    rowIdentityRepairs: CompatTransitionRowIdentityRepair_ACU[];
  }
  | { ok: false; code: CompatTransitionFixationRefusalCode_ACU; reason: string };

export interface CompatTransitionFixationOptions_ACU {
  /** 严格回放的 operation 级失败点；有则把首个过渡根锚在该楼层，无则锚在最后一个 AI 楼层。 */
  strictFailure?: V2ReplayOperationFailurePoint_ACU;
  /** 显式恢复（用户确认）允许含 sheetKey 身份归并的兼容结果；后台/写前自动固化必须为 false。 */
  allowIdentityRemaps: boolean;
}

/** 单次固化最多放置的过渡根数：每个放置都消除一个严格失败点，超过说明历史损坏面过大，交给人工。 */
const MAX_COMPAT_TRANSITION_PLACEMENTS_ACU = 8;

function findLastAiMessageIndex_ACU(chat: any[]): number {
  for (let index = chat.length - 1; index >= 0; index -= 1) {
    if (chat[index] && !chat[index].is_user) return index;
  }
  return -1;
}

function describeIdentityRemaps_ACU(remaps: SheetIdentityRemap_ACU[]): string {
  return remaps
    .map(remap => `${remap.fromKey}→${remap.toKey}（覆盖 ${remap.overriddenRows} 行、并入 ${remap.appendedRows} 行）`)
    .join('；');
}

export function hasTransitionCheckpointTagData_ACU(tagData: unknown): boolean {
  return !!tagData && typeof tagData === 'object' && !Array.isArray(tagData)
    && ('compatTransitionCheckpoint' in (tagData as object) || 'spv79TransitionCheckpoint' in (tagData as object));
}

/**
 * 放置过渡根会改动的全部楼层：放置目标本身 + 首个放置之后仍带旧过渡根的楼层
 * （旧根会被移除，见 applyCompatTransitionPlacementsToChat_ACU）。恢复服务据此做
 * 提交前的 tagData 指纹校验。
 */
export function collectCompatTransitionAffectedIndices_ACU(
  chat: any[],
  isolationKey: string,
  placements: CompatTransitionPlacement_ACU[],
): number[] {
  const affected = new Set<number>(placements.map(placement => placement.messageIndex));
  if (placements.length > 0) {
    const anchorIndex = Math.min(...placements.map(placement => placement.messageIndex));
    for (let index = anchorIndex + 1; index < chat.length; index += 1) {
      const message = chat[index];
      if (!message || message.is_user) continue;
      if (hasTransitionCheckpointTagData_ACU(readIsolatedTagData_ACU(message, isolationKey))) affected.add(index);
    }
  }
  return [...affected].sort((left, right) => left - right);
}

/**
 * 把过渡根放置写到 chat 上（原地修改），并移除首个放置之后既有的旧过渡根——
 * 严格探针就是在剔除了这些旧根的副本上通过的，落盘状态必须与被验证的状态一致；
 * 旧根只是历史兼容回放的派生缓存，被验证过的严格回放已能覆盖它们的区间。
 * 返回可精确回滚的快照，供事务失败时还原。
 * 恢复服务在候选 chat（深拷贝）上调用；后台固化在宿主 chat 上事务内调用。
 */
export function applyCompatTransitionPlacementsToChat_ACU(
  chat: any[],
  isolationKey: string,
  placements: CompatTransitionPlacement_ACU[],
): { rollback: () => void } {
  const affectedIndices = collectCompatTransitionAffectedIndices_ACU(chat, isolationKey, placements);
  const snapshots = affectedIndices.map(messageIndex => {
    const target = chat[messageIndex];
    return {
      target,
      hadIsolatedData: Object.prototype.hasOwnProperty.call(target, 'TavernDB_ACU_IsolatedData'),
      isolatedData: target.TavernDB_ACU_IsolatedData,
      hadIdentity: Object.prototype.hasOwnProperty.call(target, 'TavernDB_ACU_Identity'),
      identity: target.TavernDB_ACU_Identity,
    };
  });
  const rollback = (): void => {
    for (const snapshot of snapshots) {
      if (snapshot.hadIsolatedData) snapshot.target.TavernDB_ACU_IsolatedData = snapshot.isolatedData;
      else delete snapshot.target.TavernDB_ACU_IsolatedData;
      if (snapshot.hadIdentity) snapshot.target.TavernDB_ACU_Identity = snapshot.identity;
      else delete snapshot.target.TavernDB_ACU_Identity;
    }
  };
  const placementByIndex = new Map(placements.map(placement => [placement.messageIndex, placement]));
  try {
    for (const messageIndex of affectedIndices) {
      const target = chat[messageIndex];
      if (!target || target.is_user) throw new Error(`兼容过渡 checkpoint 的目标 AI 楼层已变化：messageIndex=${messageIndex}。`);
      const previousIsolatedData = target.TavernDB_ACU_IsolatedData;
      const isolatedData = previousIsolatedData && typeof previousIsolatedData === 'object' && !Array.isArray(previousIsolatedData)
        ? deepClone_ACU(previousIsolatedData)
        : {};
      const tagData = isolatedData[isolationKey] && typeof isolatedData[isolationKey] === 'object' && !Array.isArray(isolatedData[isolationKey])
        ? isolatedData[isolationKey]
        : {};
      delete tagData.compatTransitionCheckpoint;
      delete tagData.spv79TransitionCheckpoint;
      const placement = placementByIndex.get(messageIndex);
      if (placement) tagData.compatTransitionCheckpoint = deepClone_ACU(placement.checkpoint);
      isolatedData[isolationKey] = tagData;
      target.TavernDB_ACU_IsolatedData = isolatedData;
      writeMessageIdentity_ACU(target, {
        enabled: settings_ACU.dataIsolationEnabled,
        code: settings_ACU.dataIsolationCode,
      });
    }
  } catch (error) {
    rollback();
    throw error;
  }
  return { rollback };
}

/**
 * 探针副本：剔除 anchorIndex 之后既有的过渡根。它们会遮蔽 (anchor, root) 区间的
 * bounded 严格回放失败——无界探针会直接从后面的旧根起算而"通过"，但追平/写前的
 * bounded 回放看不到那个旧根。剔除后探针才真正验证「从新放置起每一段都严格可回放」；
 * applyCompatTransitionPlacementsToChat_ACU 落盘时做同样的剔除，保证验证态 == 落盘态。
 */
function buildCompatFixationProbeChat_ACU(chat: any[], isolationKey: string, anchorIndex: number): any[] {
  const probe = deepClone_ACU(chat);
  for (let index = anchorIndex + 1; index < probe.length; index += 1) {
    const message = probe[index];
    if (!message || message.is_user) continue;
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as any;
    if (!tagData) continue;
    if ('compatTransitionCheckpoint' in tagData) delete tagData.compatTransitionCheckpoint;
    if ('spv79TransitionCheckpoint' in tagData) delete tagData.spv79TransitionCheckpoint;
  }
  return probe;
}

/**
 * 分段严格探针：对 anchorIndex 之后的每个 full checkpoint 前一楼做 bounded 探测，
 * 再做无界探测。full 根会在无界回放中接管其后的历史，若只做无界探针，(anchor, full)
 * 区间的失败会被遮蔽；bounded 追平恰恰落在这个区间。
 */
async function runCompatFixationStrictProbe_ACU(
  probeChat: any[],
  isolationKey: string,
  anchorIndex: number,
): Promise<{ ok: true; data: TableDataObject_ACU } | { ok: false; error: unknown }> {
  const laterFullIndices = getV2FrameRefs_ACU(probeChat, isolationKey)
    .filter(ref => ref.messageIndex > anchorIndex && ref.frame.checkpoint?.kind === 'full')
    .map(ref => ref.messageIndex);
  const bounds: Array<number | undefined> = [
    ...laterFullIndices.map(index => index - 1).filter(bound => bound >= anchorIndex),
    undefined,
  ];
  let lastData: TableDataObject_ACU | null = null;
  for (const bound of bounds) {
    try {
      const replay = await loadTableStateFromFramesV2Detailed_ACU(probeChat, isolationKey, {
        ...(bound === undefined ? {} : { maxMessageIndex: bound }),
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      if (!replay) return { ok: false, error: new Error(`严格探针未产生回放结果（bound=${bound ?? 'latest'}）。`) };
      if (replay.baseKind === 'compat_tolerant_replay') {
        return { ok: false, error: new Error('严格探针仍返回兼容宽容回放结果。') };
      }
      lastData = replay.data;
    } catch (error) {
      return { ok: false, error };
    }
  }
  return { ok: true, data: lastData as TableDataObject_ACU };
}

/**
 * 构造兼容过渡根固化计划（纯函数：不修改传入 chat，不落盘）。
 *
 * 过渡根必须锚在严格失败点所在楼层而不是聊天末尾：findLatestTransitionCheckpoint_ACU
 * 受 maxMessageIndex 约束，末尾根对追平/写前的 bounded 回放不可见，历史会一直处于
 * 兼容只读态。算法：以失败楼层为锚点做 bounded 宽容回放 → 去重行身份（保留既有
 * row_id）→ canonical 校验 → 放置到探针副本 → 分段严格探针；探针在更后的楼层再次
 * 失败则在该楼层补放置，直到无界严格通过或达到放置上限。
 */
export async function buildCompatTransitionFixationPlan_ACU(
  chat: any[],
  isolationKey: string,
  options: CompatTransitionFixationOptions_ACU,
): Promise<CompatTransitionFixationPlan_ACU> {
  const lastAiIndex = findLastAiMessageIndex_ACU(chat);
  if (lastAiIndex < 0) {
    return { ok: false, code: 'no_ai_floor', reason: '缺少可写入的 AI 楼层。' };
  }
  const initialAnchor = options.strictFailure
    && Number.isInteger(options.strictFailure.messageIndex)
    && options.strictFailure.messageIndex >= 0
    && options.strictFailure.messageIndex <= lastAiIndex
    && chat[options.strictFailure.messageIndex]
    && !chat[options.strictFailure.messageIndex].is_user
    ? options.strictFailure.messageIndex
    : lastAiIndex;

  let probeChat: any[] | null = null;
  const placements: CompatTransitionPlacement_ACU[] = [];
  const tolerances = new Set<string>();
  const identityRemaps: SheetIdentityRemap_ACU[] = [];
  const rowIdentityRepairs: CompatTransitionRowIdentityRepair_ACU[] = [];
  let anchorIndex = initialAnchor;

  while (placements.length < MAX_COMPAT_TRANSITION_PLACEMENTS_ACU) {
    let tolerant: LegacyTolerantReplayResult_ACU;
    try {
      tolerant = await replayWithLegacyTolerances_ACU(chat, isolationKey, { maxMessageIndex: anchorIndex });
    } catch (error) {
      return {
        ok: false,
        code: 'tolerant_replay_failed',
        reason: `锚点楼层 ${anchorIndex} 的兼容宽容回放失败：${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (tolerant.toleranceReport.identityRemaps.length > 0 && !options.allowIdentityRemaps) {
      return {
        ok: false,
        code: 'identity_remaps',
        reason: `兼容结果含 sheetKey 身份归并（${describeIdentityRemaps_ACU(tolerant.toleranceReport.identityRemaps)}），按 key 优先级的归并不能作为持久权威根；需在手动追平或换模板时经人工确认后固化（身份归一化），或先到「数据管理」页导出原始数据帧备份。`,
      };
    }
    for (const remap of tolerant.toleranceReport.identityRemaps) {
      if (!identityRemaps.some(item => item.fromKey === remap.fromKey && item.toKey === remap.toKey)) {
        identityRemaps.push({ ...remap });
      }
    }
    const deduped = dedupeCompatTransitionRowIdentities_ACU(tolerant.data);
    const normalization = normalizeCanonicalTableRows_ACU(deduped.data);
    const issues = [...normalization.errors, ...normalization.removedRows];
    if (issues.length > 0) {
      return {
        ok: false,
        code: 'canonical_violation',
        reason: `去重结果不满足 canonical 行身份契约：${formatCanonicalRowIssues_ACU(issues)}。`,
      };
    }
    rowIdentityRepairs.push(...deduped.repairs);
    // 锚点帧本身没有 entries 时 tolerant.cutoff 停在更早的楼层；cutoff 必须提升到锚点楼层，
    // 否则 (cutoff, anchor] 内的 per-sheet 锚点会被回放当成"根之后的 artifact"重复应用。
    const cutoff = tolerant.cutoff.messageIndex >= anchorIndex
      ? tolerant.cutoff
      : { messageIndex: anchorIndex, seq: 0, operationIndex: -1 };
    const existing = readIsolatedTagData_ACU(chat[anchorIndex], isolationKey) as any;
    const existingCheckpoint = existing?.compatTransitionCheckpoint as CompatTransitionCheckpointV1_ACU | undefined;
    if (existingCheckpoint?.cutoff && compareTransitionCutoffs_ACU(existingCheckpoint.cutoff, cutoff) >= 0
      && !placements.some(placement => placement.messageIndex === anchorIndex)) {
      // 同一楼层已有覆盖同样历史的过渡根却仍严格失败：再放一次不会改变结果。
      return {
        ok: false,
        code: 'already_covered',
        reason: `楼层 ${anchorIndex} 已存在覆盖 cutoff=${JSON.stringify(existingCheckpoint.cutoff)} 的过渡根，但该楼层的严格回放仍失败；需要人工核对该楼层历史。`,
      };
    }
    let scheduleSummary: TableScheduleSummaryV2_ACU | undefined;
    try {
      scheduleSummary = collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: anchorIndex });
    } catch (_) {
      scheduleSummary = undefined;
    }
    const placementTolerances = summarizeLegacyToleranceReport_ACU(tolerant.toleranceReport);
    placementTolerances.forEach(code => tolerances.add(code));
    const placement: CompatTransitionPlacement_ACU = {
      messageIndex: anchorIndex,
      checkpoint: {
        version: 1,
        kind: 'compat_replay_transition',
        createdAt: Date.now(),
        data: deduped.data,
        cutoff,
        ...(scheduleSummary === undefined ? {} : { scheduleSummary }),
        tolerances: placementTolerances,
      },
    };
    placements.push(placement);
    if (!probeChat) probeChat = buildCompatFixationProbeChat_ACU(chat, isolationKey, initialAnchor);
    applyCompatTransitionPlacementsToChat_ACU(probeChat, isolationKey, [placement]);

    const probe = await runCompatFixationStrictProbe_ACU(probeChat, isolationKey, anchorIndex);
    if (probe.ok === true) {
      return {
        ok: true,
        placements,
        strictProbeData: probe.data,
        tolerances: [...tolerances],
        identityRemaps,
        rowIdentityRepairs,
      };
    }
    const nextFailure = toReplayOperationFailurePoint_ACU(probe.error);
    if (!nextFailure || nextFailure.messageIndex <= anchorIndex || nextFailure.messageIndex > lastAiIndex) {
      return {
        ok: false,
        code: 'strict_probe_failed',
        reason: `放置过渡根后严格探针仍失败：${probe.error instanceof Error ? probe.error.message : String(probe.error)}`,
      };
    }
    anchorIndex = nextFailure.messageIndex;
  }
  return {
    ok: false,
    code: 'placement_limit',
    reason: `严格失败点超过 ${MAX_COMPAT_TRANSITION_PLACEMENTS_ACU} 处，放弃自动固化；请先到「数据管理」页导出原始数据帧备份后人工处理。`,
  };
}

export interface CompatTransitionFixationOutcome_ACU {
  fixed: boolean;
  /** 未固化时的原因（含放弃固化的守卫原因）。 */
  reason?: string;
  code?: CompatTransitionFixationRefusalCode_ACU | 'save_failed';
  placements?: Array<{ messageIndex: number; cutoff: CompatTransitionCheckpointV1_ACU['cutoff'] }>;
}

/**
 * 把 Tier-1 兼容回放结果固化为通用兼容过渡根 compatTransitionCheckpoint。
 *
 * 固化是尽力而为的收敛：canonical 校验不过、缺少可写楼层、含身份归并、严格探针
 * 仍失败时**放弃固化并返回 fixed=false，不抛错**——本次兼容读取结果的可用性
 * 与固化是否成功完全解耦。固化成功后，后续加载与 bounded 回放从该根起算走严格快路径。
 * 宿主保存失败会抛出（调用方决定告警或返回原因）。
 */
export async function createCompatTransitionCheckpointFromTolerantReplay_ACU(
  chat: any[],
  isolationKey: string,
  options: { strictFailure?: V2ReplayOperationFailurePoint_ACU } = {},
): Promise<CompatTransitionFixationOutcome_ACU> {
  const plan = await buildCompatTransitionFixationPlan_ACU(chat, isolationKey, {
    strictFailure: options.strictFailure,
    allowIdentityRemaps: false,
  });
  if (plan.ok === false) {
    // 身份归并不是可自动固化的容忍项：mergeLegacySheetIdentities_ACU 按模板 key /
    // 稳定 key / 字典序选赢家，同 row_id 直接丢弃 loser 行，不做列身份转换。把这样的
    // 结果写成过渡根，等于让后续加载走严格快路径、写路径全部放行，用「读兼容」悄悄
    // 替换掉持久历史的身份权威（前序计划不变量：同名不是历史可合并的充分条件）。
    // 这类历史必须经受阻操作处的显式确认修复（身份归一化）处理；这里只放弃固化，数据仍可读。
    logWarn_ACU(
      `[V2 Compat Replay] 放弃固化兼容过渡根：${plan.reason}数据仍按兼容读取结果可用`
      + `${plan.code === 'canonical_violation' ? '，下次加载将继续走兼容回放' : ''}。`,
    );
    return { fixed: false, code: plan.code, reason: plan.reason };
  }

  const placementSummary = plan.placements.map(placement => ({ messageIndex: placement.messageIndex, cutoff: placement.checkpoint.cutoff }));
  await runTableWriteTransaction_ACU({
    source: 'system_cleanup',
    reason: 'createCompatTransitionCheckpointFromTolerantReplay',
    isolationKey,
    writeSet: [{ kind: 'all' }],
    maintenanceMode: 'exclusive',
    workingDataMode: 'none',
  }, async ctx => ctx.runCommit(async () => {
    const applied = applyCompatTransitionPlacementsToChat_ACU(chat, isolationKey, plan.placements);
    try {
      await saveChatToHostStrict_ACU();
    } catch (error) {
      applied.rollback();
      throw error;
    }
  }));
  logWarn_ACU(
    `[V2 Compat Replay] 已把兼容读取结果固化为过渡根：placements=${JSON.stringify(placementSummary)}, `
    + `tolerances=${plan.tolerances.join(', ')}, rowIdRepairs=${plan.rowIdentityRepairs.length}。后续加载将走严格快路径。`,
  );
  return { fixed: true, placements: placementSummary };
}

/** 后台固化的 in-flight 去重（isolationKey 维度）。固化失败只告警，不影响已返回的数据。 */
const pendingCompatTransitionFixations_ACU = new Map<string, Promise<CompatTransitionFixationOutcome_ACU>>();

function startCompatTransitionFixation_ACU(
  chat: any[],
  isolationKey: string,
  options: { strictFailure?: V2ReplayOperationFailurePoint_ACU },
): Promise<CompatTransitionFixationOutcome_ACU> {
  const pending = pendingCompatTransitionFixations_ACU.get(isolationKey);
  if (pending) return pending;
  const task = (async (): Promise<CompatTransitionFixationOutcome_ACU> => {
    try {
      return await createCompatTransitionCheckpointFromTolerantReplay_ACU(chat, isolationKey, options);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logError_ACU(`[V2 Replay] 兼容过渡根后台固化失败（不影响当前数据使用，下次加载重试）：${message}`);
      return { fixed: false, code: 'save_failed', reason: `兼容过渡根固化失败：${message}` };
    } finally {
      pendingCompatTransitionFixations_ACU.delete(isolationKey);
    }
  })();
  pendingCompatTransitionFixations_ACU.set(isolationKey, task);
  return task;
}

function scheduleCompatTransitionFixation_ACU(
  chat: any[],
  isolationKey: string,
  options: { strictFailure?: V2ReplayOperationFailurePoint_ACU } = {},
): void {
  void startCompatTransitionFixation_ACU(chat, isolationKey, options);
}

/** 测试辅助：等待所有后台固化任务完成（生产代码不调用）。 */
export async function flushPendingCompatTransitionFixations_ACU(): Promise<void> {
  while (pendingCompatTransitionFixations_ACU.size > 0) {
    await Promise.all([...pendingCompatTransitionFixations_ACU.values()]);
  }
}

/**
 * 检查聊天中（从 minMessageIndex 起）是否存在结构损坏的 V2 存储容器/帧。
 * 正常降级后仅剩 { version: 2, logEntries: [] } 的空壳帧与无表格历史的新聊天均返回 false。
 */
export function hasMalformedV2FrameInChat_ACU(
  chatArg: any[] | null | undefined,
  isolationKey: string,
  options: { minMessageIndex?: number } = {},
): boolean {
  if (!Array.isArray(chatArg) || chatArg.length === 0) return false;
  const startIndex = typeof options.minMessageIndex === 'number' && options.minMessageIndex > 0
    ? Math.floor(options.minMessageIndex)
    : 0;
  for (let i = startIndex; i < chatArg.length; i += 1) {
    const message = chatArg[i];
    if (!message || message.is_user) continue;
    const rawContainer = message.TavernDB_ACU_IsolatedData;
    let parsedContainer: Record<string, any> | null = null;
    if (rawContainer !== undefined && rawContainer !== null) {
      if (typeof rawContainer === 'string') {
        try {
          const parsed = JSON.parse(rawContainer);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return true;
          parsedContainer = parsed as Record<string, any>;
        } catch {
          return true;
        }
      } else if (typeof rawContainer !== 'object' || Array.isArray(rawContainer)) {
        return true;
      } else {
        parsedContainer = rawContainer as Record<string, any>;
      }
    }
    if (parsedContainer) {
      const rawTagValue = parsedContainer[isolationKey];
      if (rawTagValue !== undefined && rawTagValue !== null && (typeof rawTagValue !== 'object' || Array.isArray(rawTagValue))) {
        return true;
      }
    }
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
    if (!tagData || typeof tagData !== 'object') continue;
    if (tagData._acu_storage_version === 2 || tagData.storageFrame !== undefined) {
      const frame = tagData.storageFrame;
      if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return true;
      if (frame.version !== 2) return true;
      if (!Array.isArray(frame.logEntries)) return true;
      if (frame.checkpoint !== undefined && frame.checkpoint?.kind !== 'full') return true;
    }
  }
  return false;
}

export async function validateCurrentChatTableRecovery_ACU(
  options: { chat?: any[]; isolationKey?: string } = {},
): Promise<
  | { success: true }
  | { success: false; error: string; diagnosticCode?: 'replay_requires_checkpoint_convergence'; affectedSheetKeys?: string[] }
> {
  const chat = options.chat || getChatArray_ACU();
  if (!Array.isArray(chat) || chat.length === 0) return { success: true };
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  let hasV2Frames = false;
  let hasAnyCheckpoint = findLatestTransitionCheckpoint_ACU(chat, isolationKey) !== null;
  for (let messageIndex = 0; messageIndex < chat.length; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
    if (!isV2TagData_ACU(tagData)) continue;
    hasV2Frames = true;
    const frame = tagData.storageFrame as TableStorageFrameV2_ACU;
    if (frame.checkpoint?.kind === 'full') {
      hasAnyCheckpoint = true;
    }
  }
  // 零根畸形帧：isV2TagData_ACU 会跳过 logEntries 非数组或容器损坏的帧，
  // 无任何完整存档点时须用共享的 hasMalformedV2FrameInChat_ACU 检出，避免全部损坏且无存档点的聊天误判为通过。
  // 已有完整存档点时保留后续严格回放与 switchMode 的兼容判定（如旧版单对象 logEntries）；
  // 正常降级后的 { version: 2, logEntries: [] } 空壳帧与无表格历史的新聊天均不会被误判。
  if (!hasAnyCheckpoint && hasMalformedV2FrameInChat_ACU(chat, isolationKey)) {
    return {
      success: false,
      diagnosticCode: 'replay_requires_checkpoint_convergence',
      error: '当前 V2 历史存在结构损坏的零根存储帧或数据容器且缺少可用完整存档点，无法直接写入。',
    };
  }
  // 复核项 3：demoteTemplateOnlyRootToScopeOnly_ACU 正常降级后仅留 { version: 2, logEntries: [] }
  // 空壳帧，不是损坏；只有存在无锚点的实质回放内容时才判失败。
  // 复核项 6：commitCurrentFloorTemplateChanges_ACU 仅在 requiresCheckpointConvergence / compatibilityRepairs
  // 时要求单根，健康多根在换模板路径中不会被下游拒绝，故不在此处无条件拒绝多根。
  if (hasV2Frames && !hasAnyCheckpoint && hasUnanchoredReplayArtifactsForChatV2_ACU(chat, isolationKey)) {
    return {
      success: false,
      diagnosticCode: 'replay_requires_checkpoint_convergence',
      error: '当前 V2 历史存在无锚点的实质回放记录且缺少可用的检查点锚点，无法直接写入。',
    };
  }
  try {
    // 验证必须是纯读取：不调度后台固化，避免用户未确认前隐式改写历史。
    const replay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
      updateRuntimeState: false,
      backgroundFixation: 'skip',
    });
    // 回放宽容、写入严格：Tier-1 宽容回放结果可读但不是严格可写历史。
    if (replay?.baseKind === 'compat_tolerant_replay') {
      return {
        success: false,
        diagnosticCode: 'replay_requires_checkpoint_convergence',
        error: `当前 V2 历史${V2_COMPAT_READONLY_MARKER_ACU}（严格回放失败：${replay.legacyToleranceDiagnosis?.strictError || '未知错误'}），需先修复历史才能继续写入。`,
      };
    }
    if (replay?.requiresCheckpointConvergence || replay?.compatibilityRepairs?.length) {
      const affectedSheetKeys = [...new Set((replay.compatibilityRepairs || []).map(repair => repair.sheetKey))];
      return {
        success: false,
        diagnosticCode: 'replay_requires_checkpoint_convergence',
        affectedSheetKeys,
        error: `当前 V2 历史仍依赖临时 Sheet 补锚：${affectedSheetKeys.join('、') || '未知 Sheet'}，需先完成修复才能继续写入。`,
      };
    }
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error || '未知错误'),
    };
  }
}
