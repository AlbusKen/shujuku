import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { inspectTailSwipe_ACU, readTailSwipe_ACU } from '../../data/gateways/chat-message-snapshot';
import { NATIVE_SWIPE_TABLE_FIELD_ACU, readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import { peekChatScopedConfigContainer_ACU } from '../../data/storage/chat-history';
import {
  captureChatOperationScope_ACU,
  chatOperationScopeMatches_ACU,
  type ChatOperationScopeSnapshot_ACU,
} from '../runtime/chat-operation-scope';
import { isV2TagData_ACU } from './storage-strategy-resolver';
import { getFrameSheetCheckpointRecords_ACU } from './storage-frame-v2-sheet-events';
import type { TableCheckpointV2_ACU } from './storage-frame-v2-types';
import { getTableDataFingerprint_ACU } from './table-data-upgrade-audit';

export type SwipeTag_ACU = NonNullable<ReturnType<typeof readIsolatedTagData_ACU>>;
export type SwipeFrames_ACU = Record<number, SwipeTag_ACU | null>;

export interface SwipeCandidate_ACU {
  body: string;
  frames: SwipeFrames_ACU;
  hiddenRowIds?: string[];
}

export interface SwipeArchiveV2_ACU {
  version: 2;
  activeBody: string;
  activeFingerprint: string;
  /** Shared values where at least one candidate differs. */
  base: SwipeFrames_ACU;
  baseHiddenRowIds?: string[];
  entries: SwipeCandidate_ACU[];
}

export interface SwipeBindingV2_ACU {
  version: 2;
  slot: number;
  bodyFingerprint: string;
  head: string | null | undefined;
}

export interface SwipeFlightModeView_ACU {
  enabled: boolean;
  hiddenRowIds?: readonly string[];
}

export interface NativeSwipeStateFieldPatch_ACU {
  messageIndex: number;
  existed: boolean;
  previous: unknown;
  /** undefined 表示从消息对象上删除 NATIVE_SWIPE_TABLE_FIELD_ACU 字段。 */
  next: Record<string, any> | undefined;
  action: 'bound' | 'synced' | 'invalidated';
}

export interface NativeSwipeWriteReconcileOptions_ACU {
  mergedCheckpoint?: TableCheckpointV2_ACU;
  beforeChat: any[];
  afterChat: any[];
  isolationKey: string;
  /**
   * 'sync_or_invalidate'：仅改动末楼且未破坏回滚基底/结构时同步活跃候选，其余情况作废归档；
   * 'invalidate_only'：结构/模板/检查点/恢复类写入统一作废受影响楼层的归档。
   */
  policy: 'sync_or_invalidate' | 'invalidate_only';
  /** 可选来源标识；import / template_assistant / system 强制按 invalidate_only 处理。 */
  source?: string;
  /** 可选普通填表的末楼候选正文绑定（维持首次单候选绑定语义）。 */
  swipeBody?: string;
  /** 可选本次写入的主目标楼层。 */
  targetIndex?: number;
  beforeFlightMode?: SwipeFlightModeView_ACU;
  afterFlightMode?: SwipeFlightModeView_ACU;
}

export interface NativeSwipeBodyEditReconcileOptions_ACU {
  chat: any[];
  index: number;
  isolationKey: string;
  /** 可选已知改写前正文（如正文优化 replaceChatMessage 场景）。 */
  previousBody?: string;
  /** 'explicit_edit' 来自 MESSAGE_EDITED / replaceChatMessage；'passive_update' 来自 MESSAGE_UPDATED。 */
  trigger: 'explicit_edit' | 'passive_update';
  flightMode?: SwipeFlightModeView_ACU;
}

const INVALIDATE_ONLY_SOURCES_ACU = new Set(['import', 'template_assistant', 'system']);

export function swipeEqual_ACU(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function hasSwipeFrame_ACU(frames: SwipeFrames_ACU, index: string | number): boolean {
  return Object.prototype.hasOwnProperty.call(frames, index);
}

export function validSwipeHiddenRowIds_ACU(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

export function normalizeSwipeHiddenRowIds_ACU(value?: readonly string[]): string[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  for (const raw of value) {
    const id = String(raw ?? '').trim();
    if (id) ids.add(id);
  }
  return [...ids].sort();
}

export function validSwipeFrames_ACU(frames: unknown, lastIndex: number): frames is SwipeFrames_ACU {
  return !!frames && typeof frames === 'object' && !Array.isArray(frames)
    && Object.entries(frames).every(([key, tag]) => /^(0|[1-9]\d*)$/.test(key)
      && Number(key) <= lastIndex && (tag === null || isV2TagData_ACU(tag)));
}

export function stripSwipeVectorMirror_ACU(tag: SwipeTag_ACU | null | undefined): SwipeTag_ACU | null {
  if (!tag) return null;
  if (!isV2TagData_ACU(tag) || !tag.storageFrame.summaryVectorIndexFrame) return tag;
  const { summaryVectorIndexFrame: _mirror, ...frame } = tag.storageFrame;
  return { ...tag, storageFrame: frame };
}

export function swipeTagsEqualIgnoringVectorMirror_ACU(
  a: SwipeTag_ACU | null | undefined,
  b: SwipeTag_ACU | null | undefined,
): boolean {
  return swipeEqual_ACU(stripSwipeVectorMirror_ACU(a), stripSwipeVectorMirror_ACU(b));
}

export function readSwipeFrames_ACU(chat: any[], isolationKey: string): (SwipeTag_ACU | null)[] {
  return chat.map(message => readIsolatedTagData_ACU(message, isolationKey));
}

export function computeSwipeFingerprint_ACU(chat: any[], isolationKey: string): string {
  // Vector mirrors follow the selected tables and can be refreshed independently.
  return getTableDataFingerprint_ACU(readSwipeFrames_ACU(chat, isolationKey).map(tag => stripSwipeVectorMirror_ACU(tag)));
}

function isManualRebaseTimelineEvent_ACU(
  event: NonNullable<SwipeTag_ACU['storageFrame']['sheetTimelineEvents']>[number] | undefined,
): boolean {
  return event?.checkpoint?.kind === 'sheet_full'
    && event.checkpoint.reason === 'manual'
    && event.checkpoint.timeline?.kind === 'sheet_rebase';
}

function isArchiveMigratedHiddenTimelineEvents_ACU(tag: SwipeTag_ACU): boolean {
  const events = tag.storageFrame?.sheetTimelineEvents;
  if (!events || events.length === 0) return true;
  return events.every(event => (
    (event?.checkpoint?.reason === 'integrity_repair'
      && event?.checkpoint?.timeline?.kind === 'sheet_hide'
      && event?.checkpoint?.timeline?.afterSeq === 0)
    || isManualRebaseTimelineEvent_ACU(event)
  ));
}

/** 精确识别当前 storageFrame.checkpoint 本身是否由「以当前表格建立新存档」创建（不依赖 recoveryBackup 兜底）。 */
export function isCurrentTableArchiveTag_ACU(tag: SwipeTag_ACU | null | undefined): boolean {
  if (!tag || !isV2TagData_ACU(tag)) return false;
  const { checkpoint, perSheetCheckpoints, manualRefillProgress, newColumnProgress } = tag.storageFrame;
  if (manualRefillProgress || checkpoint?.manualRefillProgress || newColumnProgress
    || tag.compatTransitionCheckpoint || tag.spv79TransitionCheckpoint) return false;
  if (checkpoint?.kind !== 'full' || checkpoint.reason !== 'integrity_repair') return false;
  if (checkpoint.archiveProvenance?.kind !== 'current_table_archive') return false;
  if (Object.keys(perSheetCheckpoints || {}).length > 0) return false;
  return isArchiveMigratedHiddenTimelineEvents_ACU(tag);
}

/** Remove reply-local edits while keeping storage anchors needed by the normal fill path. */
export function rollTailTag_ACU(tag: SwipeTag_ACU | null): SwipeTag_ACU | null | undefined {
  if (!tag) return null;
  if (!isV2TagData_ACU(tag) || tag.storageFrame.checkpoint?.manualRefillProgress
    || tag.storageFrame.newColumnProgress
    || tag.compatTransitionCheckpoint || tag.spv79TransitionCheckpoint) return undefined;
  const remainingTimelineEvents = tag.storageFrame.sheetTimelineEvents?.filter(event => !isManualRebaseTimelineEvent_ACU(event));
  if (isCurrentTableArchiveTag_ACU(tag)) {
    const { checkpoint, logEntries } = tag.storageFrame;
    return {
      ...tag,
      storageFrame: {
        version: 2,
        logEntries: [],
        checkpoint,
        ...(remainingTimelineEvents?.length ? { sheetTimelineEvents: structuredClone(remainingTimelineEvents) } : {}),
        headRevision: logEntries[0] ? logEntries[0].parentRevision : tag.storageFrame.headRevision,
      },
    };
  }
  if (remainingTimelineEvents?.length) return undefined;
  const { checkpoint, perSheetCheckpoints, summaryVectorIndexFrame, logEntries } = tag.storageFrame;
  // 无锚点的批末帧随整批撤销；追平游标与同批日志一起退回，不能单独保留。
  const progress = tag.storageFrame.manualRefillProgress;
  if (progress && (checkpoint || Object.keys(perSheetCheckpoints || {}).length
    || progress.kind !== 'manual_refill' || progress.mode !== 'catch_up'
    || !logEntries.some(entry => entry.targetMessageIndex === progress.completedUntilMessageIndex))) return undefined;
  if (checkpoint?.kind === 'full' && checkpoint.reason === 'compaction') return undefined;
  const discardableFullCheckpoint = checkpoint?.kind === 'full' && (
    checkpoint.reason === 'manual'
    || (checkpoint.reason === 'init'
      && Boolean(checkpoint.event?.filledSheetKeys?.length || checkpoint.event?.groupKeys?.length))
  );
  if (discardableFullCheckpoint) return Object.keys(perSheetCheckpoints || {}).length ? undefined : null;
  if (!checkpoint && !Object.keys(perSheetCheckpoints || {}).length) return null;
  return {
    ...tag,
    storageFrame: {
      version: 2,
      logEntries: [],
      ...(checkpoint ? { checkpoint } : {}),
      ...(perSheetCheckpoints ? { perSheetCheckpoints } : {}),
      ...(summaryVectorIndexFrame?.checkpoint ? { summaryVectorIndexFrame: { ...summaryVectorIndexFrame, logEntries: [] } } : {}),
      headRevision: logEntries[0] ? logEntries[0].parentRevision : tag.storageFrame.headRevision,
    },
  };
}

export function readSwipeArchive_ACU(chat: any[], index: number, isolationKey: string): SwipeArchiveV2_ACU | null {
  const raw = chat[index]?.[NATIVE_SWIPE_TABLE_FIELD_ACU]?.[isolationKey];
  if (raw?.version === 2 && typeof raw.activeBody === 'string' && typeof raw.activeFingerprint === 'string'
    && validSwipeFrames_ACU(raw.base, index) && hasSwipeFrame_ACU(raw.base, index) && Array.isArray(raw.entries)
    && (raw.baseHiddenRowIds === undefined || validSwipeHiddenRowIds_ACU(raw.baseHiddenRowIds))
    && raw.entries.every((entry: SwipeCandidate_ACU) => typeof entry?.body === 'string' && validSwipeFrames_ACU(entry.frames, index)
      && (entry.hiddenRowIds === undefined || validSwipeHiddenRowIds_ACU(entry.hiddenRowIds))
      && Object.keys(entry.frames).every(key => hasSwipeFrame_ACU(raw.base, key)))
    && new Set(raw.entries.map((entry: SwipeCandidate_ACU) => entry.body)).size === raw.entries.length
    && raw.entries.some((entry: SwipeCandidate_ACU) => entry.body === raw.activeBody)) return raw;

  if (raw?.version !== 1 || !Array.isArray(raw.entries) || typeof raw.activeBody !== 'string'
    || !raw.entries.every((entry: { body: string; tag: SwipeTag_ACU }) => typeof entry?.body === 'string' && isV2TagData_ACU(entry.tag))
    || new Set(raw.entries.map((entry: { body: string }) => entry.body)).size !== raw.entries.length) return null;
  const active = raw.entries.find((entry: { body: string }) => entry.body === raw.activeBody);
  if (!active || !swipeEqual_ACU(active.tag, readIsolatedTagData_ACU(chat[index], isolationKey))
    || raw.prefixFingerprint !== getTableDataFingerprint_ACU(readSwipeFrames_ACU(chat.slice(0, index), isolationKey))) return null;
  const base = rollTailTag_ACU(active.tag);
  if (base === undefined) return null;
  return {
    version: 2,
    activeBody: raw.activeBody,
    activeFingerprint: computeSwipeFingerprint_ACU(chat, isolationKey),
    base: { [index]: base },
    entries: raw.entries.map((entry: { body: string; tag: SwipeTag_ACU }) => ({ body: entry.body, frames: { [index]: entry.tag } })),
  };
}

export function readSwipeBoundBody_ACU(message: any, isolationKey: string, swipes: string[]): string | undefined {
  const binding = message?.[NATIVE_SWIPE_TABLE_FIELD_ACU]?.[isolationKey];
  if (binding?.version !== 2 || binding.entries !== undefined || !Number.isInteger(binding.slot)) return;
  const tag = readIsolatedTagData_ACU(message, isolationKey);
  const body = swipes[binding.slot];
  if (isV2TagData_ACU(tag)
    && typeof binding.head === 'string' && binding.head === tag.storageFrame.headRevision
    && body && binding.bodyFingerprint === getTableDataFingerprint_ACU(body)) return body;
}

export function readFlightModeViewFromChat_ACU(chat: any[], isolationKey: string): SwipeFlightModeView_ACU {
  const container = peekChatScopedConfigContainer_ACU(chat);
  const states = container?.flightModeByIsolationKey;
  const raw = states && typeof states === 'object' && !Array.isArray(states)
    ? (states as Record<string, any>)[isolationKey]
    : null;
  if (!raw || typeof raw !== 'object' || raw.enabled !== true) {
    return { enabled: false, hiddenRowIds: [] };
  }
  return {
    enabled: true,
    hiddenRowIds: normalizeSwipeHiddenRowIds_ACU(raw.hiddenRowIds),
  };
}

function normalizeAnchorTagForCompare_ACU(tag: SwipeTag_ACU | null | undefined): SwipeTag_ACU | null {
  const stripped = stripSwipeVectorMirror_ACU(tag);
  if (!stripped || !isV2TagData_ACU(stripped)) return stripped;
  const { headRevision, ...restFrame } = stripped.storageFrame;
  return {
    ...stripped,
    storageFrame: {
      ...restFrame,
      ...(headRevision != null ? { headRevision } : {}),
    },
  };
}

function swipeAnchorTagsEqual_ACU(
  a: SwipeTag_ACU | null | undefined,
  b: SwipeTag_ACU | null | undefined,
): boolean {
  return swipeEqual_ACU(normalizeAnchorTagForCompare_ACU(a), normalizeAnchorTagForCompare_ACU(b));
}

function hasSchemaMigrateOperation_ACU(tag: SwipeTag_ACU | null | undefined): boolean {
  if (!isV2TagData_ACU(tag)) return false;
  return tag.storageFrame.logEntries.some(entry =>
    Array.isArray(entry?.operations)
    && entry.operations.some(op => op?.kind === 'sheet_schema_migrate'),
  );
}

function isRecognizedSwipeState_ACU(raw: unknown): raw is Record<string, any> {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw)
    && ((raw as any).version === 1 || (raw as any).version === 2);
}

function isSingleCandidateBinding_ACU(raw: Record<string, any>): raw is SwipeBindingV2_ACU {
  return raw.version === 2 && raw.entries === undefined && Number.isInteger(raw.slot);
}

function buildRemoveIsolationPatch_ACU(
  message: any,
  messageIndex: number,
  isolationKey: string,
): NativeSwipeStateFieldPatch_ACU | null {
  const previous = message?.[NATIVE_SWIPE_TABLE_FIELD_ACU];
  if (!previous || typeof previous !== 'object' || Array.isArray(previous)
    || !Object.prototype.hasOwnProperty.call(previous, isolationKey)) {
    return null;
  }
  const remaining = { ...previous };
  delete remaining[isolationKey];
  return {
    messageIndex,
    existed: Object.prototype.hasOwnProperty.call(message, NATIVE_SWIPE_TABLE_FIELD_ACU),
    previous,
    next: Object.keys(remaining).length > 0 ? remaining : undefined,
    action: 'invalidated',
  };
}

function buildSetIsolationPatch_ACU(
  message: any,
  messageIndex: number,
  isolationKey: string,
  nextValue: Record<string, any>,
  action: 'bound' | 'synced',
): NativeSwipeStateFieldPatch_ACU | null {
  const existed = Object.prototype.hasOwnProperty.call(message, NATIVE_SWIPE_TABLE_FIELD_ACU);
  const previous = message?.[NATIVE_SWIPE_TABLE_FIELD_ACU];
  if (previous && typeof previous === 'object' && !Array.isArray(previous)
    && swipeEqual_ACU(previous[isolationKey], nextValue)) {
    return null;
  }
  const baseContainer = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {};
  return {
    messageIndex,
    existed,
    previous,
    next: { ...baseContainer, [isolationKey]: nextValue },
    action,
  };
}

function collectChangedFrameIndices_ACU(beforeChat: any[], afterChat: any[], isolationKey: string): number[] {
  const length = Math.max(beforeChat.length, afterChat.length);
  const changed: number[] = [];
  for (let i = 0; i < length; i += 1) {
    const beforeTag = i < beforeChat.length ? readIsolatedTagData_ACU(beforeChat[i], isolationKey) : null;
    const afterTag = i < afterChat.length ? readIsolatedTagData_ACU(afterChat[i], isolationKey) : null;
    if (!swipeTagsEqualIgnoringVectorMirror_ACU(beforeTag, afterTag)) changed.push(i);
  }
  return changed;
}

/**
 * 规划一次非 Swipe 表格写入对应的 NATIVE_SWIPE_TABLE_FIELD_ACU 同步或作废补丁。
 * 纯规划函数，不修改输入 chat；由调用方在写入事务内原子落盘并在保存失败时回滚。
 */
export function planNativeSwipeStateReconcileForWrite_ACU(
  options: NativeSwipeWriteReconcileOptions_ACU,
): NativeSwipeStateFieldPatch_ACU[] {
  const { beforeChat, afterChat, isolationKey, policy, source, swipeBody, targetIndex } = options;
  if (!Array.isArray(beforeChat) || !Array.isArray(afterChat) || afterChat.length === 0) return [];
  const forceInvalidate = policy === 'invalidate_only' || (typeof source === 'string' && INVALIDATE_ONLY_SOURCES_ACU.has(source));
  const changedIndices = collectChangedFrameIndices_ACU(beforeChat, afterChat, isolationKey);
  const beforeFlight = options.beforeFlightMode ?? readFlightModeViewFromChat_ACU(beforeChat, isolationKey);
  const afterFlight = options.afterFlightMode ?? readFlightModeViewFromChat_ACU(afterChat, isolationKey);
  const beforeHidden = normalizeSwipeHiddenRowIds_ACU(beforeFlight.hiddenRowIds);
  const afterHidden = normalizeSwipeHiddenRowIds_ACU(afterFlight.hiddenRowIds);
  const flightChanged = beforeFlight.enabled !== afterFlight.enabled
    || (afterFlight.enabled && !swipeEqual_ACU(beforeHidden, afterHidden));
  const tailIndex = afterChat.length - 1;
  const patches: NativeSwipeStateFieldPatch_ACU[] = [];

  for (let m = 0; m < afterChat.length; m += 1) {
    const afterMessage = afterChat[m];
    if (!afterMessage || typeof afterMessage !== 'object') continue;
    const container = afterMessage[NATIVE_SWIPE_TABLE_FIELD_ACU];
    const hasEntry = !!container && typeof container === 'object' && !Array.isArray(container)
      && Object.prototype.hasOwnProperty.call(container, isolationKey);

    if (!hasEntry) {
      if (swipeBody && m === targetIndex && m === tailIndex && !forceInvalidate) {
        const selected = readTailSwipe_ACU(afterChat, m);
        const afterTag = readIsolatedTagData_ACU(afterMessage, isolationKey);
        if (selected && selected.body === swipeBody && isV2TagData_ACU(afterTag)) {
          const patch = buildSetIsolationPatch_ACU(afterMessage, m, isolationKey, {
            version: 2,
            slot: selected.slot,
            bodyFingerprint: getTableDataFingerprint_ACU(selected.body),
            head: afterTag.storageFrame.headRevision,
          }, 'bound');
          if (patch) patches.push(patch);
        }
      }
      continue;
    }

    const raw = container[isolationKey];
    if (!isRecognizedSwipeState_ACU(raw)) continue;

    const affectedByFrames = changedIndices.some(i => i <= m);
    const affectedByFlight = m === tailIndex && flightChanged;
    const affectedByTarget = m === targetIndex && (forceInvalidate || Boolean(swipeBody));
    if (!affectedByFrames && !affectedByFlight && !affectedByTarget) continue;

    // 非末楼承载的历史 Swipe 归档在前缀或自身被非 Swipe 改写后即失效，直接作废避免日后删楼暴露过期归档。
    if (m !== tailIndex) {
      const patch = buildRemoveIsolationPatch_ACU(afterMessage, m, isolationKey);
      if (patch) patches.push(patch);
      continue;
    }

    const selected = readTailSwipe_ACU(afterChat, m);
    const afterTag = readIsolatedTagData_ACU(afterMessage, isolationKey);

    if (isSingleCandidateBinding_ACU(raw)) {
      if (!forceInvalidate && swipeBody && selected && selected.body === swipeBody && isV2TagData_ACU(afterTag)) {
        const patch = buildSetIsolationPatch_ACU(afterMessage, m, isolationKey, {
          version: 2,
          slot: selected.slot,
          bodyFingerprint: getTableDataFingerprint_ACU(selected.body),
          head: afterTag.storageFrame.headRevision,
        }, 'bound');
        if (patch) patches.push(patch);
        continue;
      }
      const canSyncBinding = !forceInvalidate
        && !!selected?.body
        && selected.slot === raw.slot
        && getTableDataFingerprint_ACU(selected.body) === raw.bodyFingerprint
        && isV2TagData_ACU(afterTag)
        && typeof afterTag.storageFrame.headRevision === 'string'
        && !hasSchemaMigrateOperation_ACU(afterTag)
        && rollTailTag_ACU(afterTag) !== undefined;
      if (canSyncBinding) {
        const patch = buildSetIsolationPatch_ACU(afterMessage, m, isolationKey, {
          version: 2,
          slot: raw.slot,
          bodyFingerprint: raw.bodyFingerprint,
          head: afterTag.storageFrame.headRevision,
        }, 'synced');
        if (patch) patches.push(patch);
      } else {
        const patch = buildRemoveIsolationPatch_ACU(afterMessage, m, isolationKey);
        if (patch) patches.push(patch);
      }
      continue;
    }

    // 多候选 SwipeArchive（v2 或可升级的 v1）
    const archive = m < beforeChat.length ? readSwipeArchive_ACU(beforeChat, m, isolationKey) : null;
    const beforeFp = m < beforeChat.length ? computeSwipeFingerprint_ACU(beforeChat, isolationKey) : '';
    const afterFp = computeSwipeFingerprint_ACU(afterChat, isolationKey);
    const activeEntry = archive ? archive.entries.find(entry => entry.body === archive.activeBody) : undefined;
    const changed = targetIndex !== undefined && targetIndex >= 0 && targetIndex < m ? targetIndex : m;
    const changedTag = changed === m ? afterTag : readIsolatedTagData_ACU(afterChat[changed], isolationKey);
    const rolledAfterTail = changed === m ? rollTailTag_ACU(afterTag) : undefined;
    // 带追平进度的更正不能反推共同起点。新候选还没有自己的帧时，写前帧就是共同起点。
    const canSyncCandidateCheckpoint = () => {
      if (!archive || archive.entries.length < 2 || !selected || selected.swipes.length < 2 || targetIndex !== changed) return false;
      const beforeTag = stripSwipeVectorMirror_ACU(readIsolatedTagData_ACU(beforeChat[changed], isolationKey));
      const nextTag = stripSwipeVectorMirror_ACU(changedTag);
      if (!beforeTag || !nextTag || !isV2TagData_ACU(beforeTag) || !isV2TagData_ACU(nextTag)) return false;
      const before = beforeTag.storageFrame;
      const next = nextTag.storageFrame;
      if (before.checkpoint?.kind !== 'full' || next.checkpoint?.kind !== 'full') return false;
      // 只允许真实追加的存档更正改变前缀。普通前楼改写仍作废整个归档。
      if (changed !== m) {
        const last = next.logEntries[next.logEntries.length - 1];
        if (last?.ownerMessageIndex === undefined || last.targetMessageIndex !== changed
          || !Number.isInteger(last.ownerMessageIndex) || last.ownerMessageIndex < 0 || last.ownerMessageIndex >= changed
          || !beforeChat[last.ownerMessageIndex] || beforeChat[last.ownerMessageIndex].is_user
          || !last.operations.length || !last.operations.every(op => op.kind === 'row_upsert' || op.kind === 'row_delete')) return false;
      }
      const tagMatchesExceptFrameFields = (omitFrameFields: readonly (keyof SwipeTag_ACU['storageFrame'])[]) => {
        const project = (tag: SwipeTag_ACU) => {
          const frameCopy: Record<string, unknown> = { ...tag.storageFrame };
          for (const field of omitFrameFields) delete frameCopy[field];
          return { ...tag, storageFrame: frameCopy };
        };
        return swipeEqual_ACU(project(beforeTag), project(nextTag));
      };
      const isColumnProgressValid = (maxFloor?: number, allowedKeys?: ReadonlySet<string>) => {
        if (swipeEqual_ACU(before.newColumnProgress, next.newColumnProgress)) return true;
        if (!next.newColumnProgress || typeof next.newColumnProgress !== 'object' || Array.isArray(next.newColumnProgress)) return false;
        const beforeMap = before.newColumnProgress ?? {};
        if (before.newColumnProgress === undefined && Object.keys(next.newColumnProgress).length === 0) return false;
        if (Object.keys(beforeMap).some(key => !Object.prototype.hasOwnProperty.call(next.newColumnProgress, key))) return false;
        return Object.entries(next.newColumnProgress).every(([key, nextCols]) => {
          if (Object.prototype.hasOwnProperty.call(beforeMap, key) && swipeEqual_ACU(beforeMap[key], nextCols)) return true;
          if (allowedKeys && !allowedKeys.has(key)) return false;
          const prevCols = beforeMap[key] ?? before.checkpoint?.scheduleSummary?.[key]?.newColumns;
          if (!Array.isArray(prevCols) || !Array.isArray(nextCols) || prevCols.length !== nextCols.length) return false;
          return nextCols.every((curr, index) => {
            const prev = prevCols[index];
            return !!curr && !!prev
              && curr.header === prev.header
              && curr.addedAiFloor === prev.addedAiFloor
              && curr.targetAiFloor === prev.targetAiFloor
              && curr.completedAiFloor >= prev.completedAiFloor
              && curr.completedAiFloor <= prev.targetAiFloor
              && (maxFloor === undefined || curr.completedAiFloor <= Math.max(prev.completedAiFloor, maxFloor))
              && !(curr.autoPending && !prev.autoPending);
          });
        });
      };
      if (!next.logEntries.length) {
        if (options.mergedCheckpoint !== next.checkpoint || next.perSheetCheckpoints !== undefined) return false;
        let expectedHidden;
        try {
          expectedHidden = getFrameSheetCheckpointRecords_ACU(before)
            .map(record => record.checkpoint)
            .filter(cp => cp.timeline?.kind === 'sheet_hide' && !next.checkpoint!.data?.[cp.sheetKey]);
        } catch {
          return false;
        }
        const expectedTimelineEvents = expectedHidden.length
          ? expectedHidden.map((checkpoint, ordinal) => ({ ordinal, checkpoint }))
          : undefined;
        const refillProgressValid = swipeEqual_ACU(before.manualRefillProgress, next.manualRefillProgress)
          || (next.manualRefillProgress?.kind === 'manual_refill'
            && next.manualRefillProgress.completedUntilMessageIndex === m);
        return swipeEqual_ACU(next.sheetTimelineEvents, expectedTimelineEvents)
          && refillProgressValid
          && isColumnProgressValid()
          && tagMatchesExceptFrameFields([
            'checkpoint',
            'headRevision',
            'logEntries',
            'manualRefillProgress',
            'newColumnProgress',
            'perSheetCheckpoints',
            'sheetTimelineEvents',
          ]);
      }
      if (!swipeEqual_ACU(before.checkpoint, next.checkpoint)) return false;
      if (before.logEntries.length + 1 !== next.logEntries.length || !swipeEqual_ACU(before.logEntries, next.logEntries.slice(0, -1))) return false;
      const last = next.logEntries[next.logEntries.length - 1];
      if (last.entryId === before.logEntries[before.logEntries.length - 1]?.entryId) return false;
      if (last.ownerMessageIndex !== undefined) {
        // 新增更正：除本次更正日志、head 及同一次提交推进的追平/补列进度外，其余帧字段与顶层字段均不得变化。
        const refillProgressValid = swipeEqual_ACU(before.manualRefillProgress, next.manualRefillProgress)
          || (next.manualRefillProgress?.kind === 'manual_refill'
            && next.manualRefillProgress.completedUntilMessageIndex === last.ownerMessageIndex);
        const lastTouchedSheetKeys = new Set<string>([
          ...(Array.isArray(last.filledSheetKeys) ? last.filledSheetKeys : []),
          ...(Array.isArray(last.changedSheetKeys) ? last.changedSheetKeys : []),
          ...(Array.isArray(last.operations)
            ? last.operations
              .map(op => ('sheetKey' in op && typeof op.sheetKey === 'string' ? op.sheetKey : undefined))
              .filter((key): key is string => Boolean(key))
            : []),
        ]);
        return refillProgressValid
          && isColumnProgressValid(last.aiFloor, lastTouchedSheetKeys)
          && tagMatchesExceptFrameFields(['headRevision', 'logEntries', 'manualRefillProgress', 'newColumnProgress']);
      }
      // 普通行追加只接受当前候选已保存的帧；除 storageFrame 的日志及随之推进的 head 外，整个 tag 不允许任何变更。
      return swipeTagsEqualIgnoringVectorMirror_ACU(activeEntry?.frames[m], beforeTag)
        && !!last.operations?.length
        && last.operations.every(op => op.kind === 'row_upsert' || op.kind === 'row_delete')
        && tagMatchesExceptFrameFields(['headRevision', 'logEntries']);
    };

    const flightSyncValid = !afterFlight.enabled
      || (
        beforeFlight.enabled
        && !!archive
        && validSwipeHiddenRowIds_ACU(archive.baseHiddenRowIds)
        && archive.entries.every(entry => validSwipeHiddenRowIds_ACU(entry.hiddenRowIds))
        && !!activeEntry
        && swipeEqual_ACU(normalizeSwipeHiddenRowIds_ACU(activeEntry.hiddenRowIds), beforeHidden)
        && swipeEqual_ACU(beforeHidden, afterHidden)
      );

    const canSyncArchive = !forceInvalidate
      && !!archive
      && !!activeEntry
      && archive.activeFingerprint === beforeFp
      && !!selected?.body
      && selected.body === archive.activeBody
      && changedIndices.every(i => i === changed)
      && (changedTag === null || (isV2TagData_ACU(changedTag) && !hasSchemaMigrateOperation_ACU(changedTag)))
      && ((rolledAfterTail !== undefined && swipeAnchorTagsEqual_ACU(rolledAfterTail, archive.base[m]))
        || canSyncCandidateCheckpoint())
      && flightSyncValid;

    if (canSyncArchive) {
      const nextFrames: SwipeFrames_ACU = { ...activeEntry.frames };
      const base = hasSwipeFrame_ACU(archive.base, changed) ? archive.base : {
        ...archive.base, [changed]: structuredClone(readIsolatedTagData_ACU(beforeChat[changed], isolationKey)),
      };
      if (swipeTagsEqualIgnoringVectorMirror_ACU(changedTag, base[changed])) {
        delete nextFrames[changed];
      } else {
        nextFrames[changed] = changedTag ? structuredClone(changedTag) : null;
      }
      const nextArchive: SwipeArchiveV2_ACU = {
        ...archive,
        base,
        activeFingerprint: afterFp,
        entries: archive.entries.map(entry => (entry === activeEntry
          ? {
            body: entry.body,
            frames: nextFrames,
            ...(afterFlight.enabled ? { hiddenRowIds: [...afterHidden] } : {}),
          }
          : entry)),
      };
      const patch = buildSetIsolationPatch_ACU(afterMessage, m, isolationKey, nextArchive, 'synced');
      if (patch) patches.push(patch);
    } else {
      const patch = buildRemoveIsolationPatch_ACU(afterMessage, m, isolationKey);
      if (patch) patches.push(patch);
    }
  }

  return patches;
}

/**
 * 规划一次楼层正文改写（MESSAGE_EDITED / 正文优化 / MESSAGE_UPDATED）对应的归档同步或作废补丁。
 * 纯规划函数，不修改输入 chat；返回 null 表示无需变更。
 */
export function planNativeSwipeStateReconcileForBodyEdit_ACU(
  options: NativeSwipeBodyEditReconcileOptions_ACU,
): NativeSwipeStateFieldPatch_ACU | null {
  const { chat, index, isolationKey, previousBody, trigger } = options;
  if (!Array.isArray(chat) || !Number.isInteger(index) || index < 0 || index >= chat.length) return null;
  const message = chat[index];
  if (!message || typeof message !== 'object') return null;
  const container = message[NATIVE_SWIPE_TABLE_FIELD_ACU];
  if (!container || typeof container !== 'object' || Array.isArray(container)
    || !Object.prototype.hasOwnProperty.call(container, isolationKey)) {
    return null;
  }
  const raw = container[isolationKey];
  if (!isRecognizedSwipeState_ACU(raw)) return null;

  // 非末楼正文被改写：不再可作为末楼候选，若正文已偏离记录则直接作废归档。
  if (index !== chat.length - 1) {
    const currentBody = String(message.mes ?? message.message ?? '');
    if (isSingleCandidateBinding_ACU(raw)) {
      if (currentBody && getTableDataFingerprint_ACU(currentBody) === raw.bodyFingerprint) return null;
      return buildRemoveIsolationPatch_ACU(message, index, isolationKey);
    }
    if (typeof raw.activeBody === 'string' && raw.activeBody === currentBody) return null;
    return buildRemoveIsolationPatch_ACU(message, index, isolationKey);
  }

  const { selection: selected, issue } = inspectTailSwipe_ACU(chat, index);
  // 新候选正在生成（slot === swipes.length）或宿主冷 swipe（内存中候选不完整）时绝不误删归档。
  if (selected && selected.slot === selected.swipes.length) return null;
  if (issue === 'cold_swipe') return null;

  const flightMode = options.flightMode ?? readFlightModeViewFromChat_ACU(chat, isolationKey);
  const liveHidden = normalizeSwipeHiddenRowIds_ACU(flightMode.hiddenRowIds);

  if (isSingleCandidateBinding_ACU(raw)) {
    const tag = readIsolatedTagData_ACU(message, isolationKey);
    if (!selected?.body) {
      if (trigger === 'passive_update' && issue !== 'body_mismatch' && issue !== 'duplicate_body' && issue !== 'empty_candidate') {
        return null;
      }
      return buildRemoveIsolationPatch_ACU(message, index, isolationKey);
    }
    const currentFp = getTableDataFingerprint_ACU(selected.body);
    if (selected.slot === raw.slot && currentFp === raw.bodyFingerprint) {
      if (isV2TagData_ACU(tag) && typeof raw.head === 'string' && raw.head === tag.storageFrame.headRevision) return null;
      return trigger === 'explicit_edit' ? buildRemoveIsolationPatch_ACU(message, index, isolationKey) : null;
    }
    if (selected.slot !== raw.slot) {
      if (trigger === 'passive_update') return null;
      const boundCandidate = selected.swipes[raw.slot];
      if (typeof boundCandidate === 'string' && getTableDataFingerprint_ACU(boundCandidate) === raw.bodyFingerprint) {
        return null;
      }
      return buildRemoveIsolationPatch_ACU(message, index, isolationKey);
    }
    if (previousBody !== undefined && getTableDataFingerprint_ACU(previousBody) !== raw.bodyFingerprint) {
      return buildRemoveIsolationPatch_ACU(message, index, isolationKey);
    }
    if (isV2TagData_ACU(tag)
      && typeof raw.head === 'string'
      && raw.head === tag.storageFrame.headRevision
      && rollTailTag_ACU(tag) !== undefined) {
      return buildSetIsolationPatch_ACU(message, index, isolationKey, {
        ...raw,
        bodyFingerprint: currentFp,
      }, 'synced');
    }
    return buildRemoveIsolationPatch_ACU(message, index, isolationKey);
  }

  // 多候选 SwipeArchive
  const archive = readSwipeArchive_ACU(chat, index, isolationKey);
  if (!archive) {
    return trigger === 'explicit_edit' ? buildRemoveIsolationPatch_ACU(message, index, isolationKey) : null;
  }
  const liveFp = computeSwipeFingerprint_ACU(chat, isolationKey);
  const activeEntry = archive.entries.find(entry => entry.body === archive.activeBody);

  if (!selected?.body) {
    if (trigger === 'passive_update' && issue !== 'body_mismatch' && issue !== 'duplicate_body' && issue !== 'empty_candidate') {
      return null;
    }
    return buildRemoveIsolationPatch_ACU(message, index, isolationKey);
  }

  if (selected.body === archive.activeBody) {
    if (archive.activeFingerprint === liveFp) return null;
    return trigger === 'explicit_edit' ? buildRemoveIsolationPatch_ACU(message, index, isolationKey) : null;
  }

  // 正常切换已有候选（非正文改写）：activeBody 仍在候选列表中，且当前正文已是归档中的另一个候选。
  if (selected.swipes.includes(archive.activeBody) && archive.entries.some(entry => entry.body === selected.body)) {
    return null;
  }

  const flightSyncValid = !flightMode.enabled
    || (
      validSwipeHiddenRowIds_ACU(archive.baseHiddenRowIds)
      && !!activeEntry
      && validSwipeHiddenRowIds_ACU(activeEntry.hiddenRowIds)
      && swipeEqual_ACU(normalizeSwipeHiddenRowIds_ACU(activeEntry.hiddenRowIds), liveHidden)
    );

  // 情况 1：活跃候选的正文在候选列表中消失，且当前选中正文为唯一新正文 → 活跃候选被原地改写。
  if (!selected.swipes.includes(archive.activeBody)) {
    const canRenameActive = (previousBody === undefined || previousBody === archive.activeBody)
      && archive.activeFingerprint === liveFp
      && !archive.entries.some(entry => entry.body === selected.body)
      && flightSyncValid;
    if (canRenameActive) {
      const nextArchive: SwipeArchiveV2_ACU = {
        ...archive,
        activeBody: selected.body,
        entries: archive.entries
          .filter(entry => entry.body === archive.activeBody || selected.swipes.includes(entry.body))
          .map(entry => (entry.body === archive.activeBody ? { ...entry, body: selected.body! } : entry)),
      };
      return buildSetIsolationPatch_ACU(message, index, isolationKey, nextArchive, 'synced');
    }
    return buildRemoveIsolationPatch_ACU(message, index, isolationKey);
  }

  // 情况 2：activeBody 仍在候选列表中，说明改写的可能是非活跃候选或未登记候选。
  if (previousBody !== undefined) {
    const targetEntry = archive.entries.find(entry => entry.body === previousBody);
    if (targetEntry && !selected.swipes.includes(previousBody)
      && !archive.entries.some(entry => entry.body === selected.body)
      && archive.activeFingerprint === liveFp && flightSyncValid) {
      const nextArchive: SwipeArchiveV2_ACU = {
        ...archive,
        entries: archive.entries
          .filter(entry => entry === targetEntry || selected.swipes.includes(entry.body))
          .map(entry => (entry === targetEntry ? { ...entry, body: selected.body! } : entry)),
      };
      return buildSetIsolationPatch_ACU(message, index, isolationKey, nextArchive, 'synced');
    }
    return trigger === 'explicit_edit' && targetEntry
      ? buildRemoveIsolationPatch_ACU(message, index, isolationKey)
      : null;
  }

  if (trigger === 'passive_update') return null;

  const missingInactiveEntries = archive.entries.filter(
    entry => entry.body !== archive.activeBody && !selected.swipes.includes(entry.body),
  );
  if (missingInactiveEntries.length === 1
    && !archive.entries.some(entry => entry.body === selected.body)
    && archive.activeFingerprint === liveFp
    && flightSyncValid) {
    const renamed = missingInactiveEntries[0];
    const nextArchive: SwipeArchiveV2_ACU = {
      ...archive,
      entries: archive.entries.map(entry => (entry === renamed ? { ...entry, body: selected.body! } : entry)),
    };
    return buildSetIsolationPatch_ACU(message, index, isolationKey, nextArchive, 'synced');
  }
  if (missingInactiveEntries.length > 0 || archive.activeFingerprint !== liveFp) {
    return buildRemoveIsolationPatch_ACU(message, index, isolationKey);
  }
  return null;
}

/** 原地应用归档补丁，并返回带原聊天作用域核对与幂等保护的原子回滚闭包。 */
export function applyNativeSwipeStatePatches_ACU(
  chat: any[],
  patches: readonly NativeSwipeStateFieldPatch_ACU[],
  expectedScope?: ChatOperationScopeSnapshot_ACU,
): () => void {
  const boundToLiveChat = getChatArray_ACU() === chat;
  const scopeAtApply = expectedScope ?? (boundToLiveChat ? captureChatOperationScope_ACU(chat) : null);
  const appliedEntries: Array<{ patch: NativeSwipeStateFieldPatch_ACU; message: Record<string, any> }> = [];
  for (const patch of patches) {
    const message = chat[patch.messageIndex];
    if (!message || typeof message !== 'object') continue;
    appliedEntries.push({ patch, message });
    if (patch.next === undefined) delete message[NATIVE_SWIPE_TABLE_FIELD_ACU];
    else message[NATIVE_SWIPE_TABLE_FIELD_ACU] = patch.next;
  }
  let rolledBack = false;
  return () => {
    if (rolledBack) return;
    rolledBack = true;
    if (boundToLiveChat || expectedScope) {
      const liveChat = getChatArray_ACU();
      if (
        liveChat !== chat
        || !scopeAtApply
        || !chatOperationScopeMatches_ACU(scopeAtApply, liveChat, scopeAtApply.isolationKey)
      ) {
        return;
      }
    }
    for (const { patch, message: appliedMessage } of appliedEntries) {
      const message = chat[patch.messageIndex];
      if (!message || typeof message !== 'object') continue;
      if (!boundToLiveChat && !expectedScope && message !== appliedMessage) continue;
      if (patch.existed) message[NATIVE_SWIPE_TABLE_FIELD_ACU] = patch.previous;
      else delete message[NATIVE_SWIPE_TABLE_FIELD_ACU];
    }
  };
}
