import { getChatArray_ACU, saveChatToHostStrict_ACU } from '../../data/gateways/chat-gateway';
import { inspectTailSwipe_ACU, readTailSwipe_ACU, type TailSwipeIssue_ACU } from '../../data/gateways/chat-message-snapshot';
import { cloneIsolatedData_ACU, NATIVE_SWIPE_TABLE_FIELD_ACU, readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import type { FlightModeState_ACU } from '../../shared/models/flight-mode-model';
import { bumpTableReplayGeneration_ACU } from '../../shared/table-replay-generation';
import { logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { getActiveChatStorageIdentity_ACU } from '../chat/chat-service';
import {
  getCurrentFlightModeState_ACU,
  setDetachedFlightModeState_ACU,
  stageFlightModeHiddenRowIds_ACU,
} from '../flight-mode/flight-mode-state';
import { settings_ACU } from '../runtime/state-manager';
import { readActiveProvisionalBridge_ACU } from './manual-catch-up-provisional-bridge';
import {
  applyNativeSwipeStatePatches_ACU,
  computeSwipeFingerprint_ACU,
  hasSwipeFrame_ACU,
  isCurrentTableArchiveTag_ACU,
  normalizeSwipeHiddenRowIds_ACU,
  planNativeSwipeStateReconcileForBodyEdit_ACU,
  readSwipeArchive_ACU,
  readSwipeBoundBody_ACU,
  readSwipeFrames_ACU,
  rollTailTag_ACU,
  stripSwipeVectorMirror_ACU,
  swipeEqual_ACU,
  swipeTagsEqualIgnoringVectorMirror_ACU,
  validSwipeHiddenRowIds_ACU,
  type SwipeArchiveV2_ACU,
  type SwipeCandidate_ACU,
  type SwipeFrames_ACU,
  type SwipeTag_ACU,
} from './native-swipe-archive';
import { hasRuntimeOnlyPendingSheets_ACU } from './runtime-only-pending-state';
import { getCurrentStorageMode } from './storage-mode';
import { loadTableStateFromFramesV2Detailed_ACU } from './storage-frame-v2-replay';
import { appendFrameSheetTimelineEvents_ACU } from './storage-frame-v2-sheet-events';
import type { TableStorageFrameV2_ACU } from './storage-frame-v2-types';
import { buildCurrentTableArchivePreTailBaseFrame_ACU } from './table-v2-recovery-service';
import { resolveTableStorageStrategy_ACU } from './storage-strategy-resolver';
import type { TableFillChatView_ACU } from './table-fill-request-guard';
import { runTableWriteTransaction_ACU } from './table-write-transaction';

const TABLE_FIELD = 'TavernDB_ACU_IsolatedData';
const REPLAY_OPTIONS = { updateRuntimeState: false, compatibilityMode: 'disabled', backgroundFixation: 'skip' } as const;
type Tag = SwipeTag_ACU;
type Frames = SwipeFrames_ACU;
type Candidate = SwipeCandidate_ACU;
type SwipeArchive = SwipeArchiveV2_ACU;
interface SwipeScope { chatKey: string; isolationKey: string; isCurrent(): boolean }
export interface NativeSwipeTableIntent_ACU { index: number; message: any; slot: number; previousBody: string }
export interface DeletedReplyEarlierFloorRollback_ACU {
  messageIndex: number;
  expectedTag: Tag | null;
  baseTag: Tag | null;
}
export type DeletedReplySkippedEarlierFloorReason_ACU =
  | 'frame_changed'
  | 'pending_unsaved_changes'
  | 'flight_hidden_rows_changed'
  | 'provisional_bridge'
  | 'legacy_storage';
export interface DeletedReplySkippedEarlierFloor_ACU {
  messageIndex: number;
  reason: DeletedReplySkippedEarlierFloorReason_ACU;
}
export interface DeletedReplyRollbackPlan_ACU {
  /** 是否应按被删候选的 tailTag 替代常规末楼失锚嫁接。 */
  hasTailRollback: boolean;
  tailTag: Tag | null;
  /** 当前帧仍与被删候选写入帧一致的更早楼层，应回滚至 baseTag。 */
  earlierFloorRollbacks: DeletedReplyEarlierFloorRollback_ACU[];
  /** 当前帧已不再是被删候选写入帧（或受守卫阻断）的更早楼层，保留当前帧并提示用户。 */
  skippedEarlierFloors: DeletedReplySkippedEarlierFloor_ACU[];
  /** 存在 skippedEarlierFloors 时的可操作中文提示文案。 */
  notice?: string;
  isCurrent: () => boolean;
}
export type NativeSwipeBodySyncResult_ACU = 'unchanged' | 'synced' | 'invalidated';
/** 原生 Swipe 表格切换被拒绝的具体原因；值本身也作为诊断码写入日志。 */
export type NativeSwipeUnsupportedReason_ACU =
  | 'unsupported_flight_hidden_rows'
  | 'unsupported_flight_base'
  | 'unsupported_active_body_unknown'
  | 'unsupported_active_body_duplicate'
  | 'unsupported_active_body_missing'
  | 'unsupported_archive_stale'
  | 'unsupported_provisional_bridge'
  | 'unsupported_candidate_missing'
  | 'unsupported_candidate_not_registered'
  | 'unsupported_candidate_already_registered'
  | 'unsupported_checkpoint_unrollable'
  | 'unsupported_checkpoint_legacy'
  | 'unsupported_checkpoint_replay';
export type NativeSwipeTableResult_ACU = 'unchanged' | 'updated' | NativeSwipeUnsupportedReason_ACU;

const UNSUPPORTED_CAUSES_ACU: Record<NativeSwipeUnsupportedReason_ACU, string> = {
  unsupported_flight_hidden_rows: '经典表格模式的隐藏纪要与该楼 Swipe 归档记录不一致。',
  unsupported_flight_base: '经典表格模式下无法确认 Swipe 前的隐藏纪要基底（上一候选可能新增了大总结行，或表格回放未收敛）。',
  unsupported_active_body_unknown: '该楼已有多个候选，但没有记录现有表格属于哪个候选。',
  unsupported_active_body_duplicate: '该楼有多个候选正文完全相同，无法确定现有表格属于哪个候选。',
  unsupported_active_body_missing: '现有表格所属的候选正文已被编辑或删除。',
  unsupported_archive_stale: '该楼的 Swipe 表格归档已过期（在 Swipe 之外改动过表格，例如手动编辑、手动填表或模板覆盖最新层）。'
    + '目前只能删除最新 AI 楼后重新生成来恢复该楼的表格切换。',
  unsupported_provisional_bridge: '一键追平尚有未完成的临时锚点。',
  unsupported_candidate_missing: '当前候选没有对应的表格版本（例如停止生成后留下、未完成登记的候选）。',
  unsupported_candidate_not_registered: '当前候选尚未登记表格版本。',
  unsupported_candidate_already_registered: '新候选已被登记为当前表格版本。',
  unsupported_checkpoint_unrollable: '该楼承载了无法安全回滚的数据库检查点。',
  unsupported_checkpoint_legacy: '该聊天的表格仍为旧版存储格式。',
  unsupported_checkpoint_replay: '目标表格版本无法从完整检查点回放。',
};

export function isNativeSwipeUnsupportedResult_ACU(result: unknown): result is NativeSwipeUnsupportedReason_ACU {
  return typeof result === 'string' && Object.prototype.hasOwnProperty.call(UNSUPPORTED_CAUSES_ACU, result);
}

export function describeNativeSwipeUnsupported_ACU(reason: NativeSwipeUnsupportedReason_ACU): string {
  return UNSUPPORTED_CAUSES_ACU[reason];
}

/** 自动填表与 Swipe 切换共用的提示文案。 */
export function formatNativeSwipeUnsupportedNotice_ACU(reason: NativeSwipeUnsupportedReason_ACU): string {
  return `无法切换当前 Swipe 的表格版本：${UNSUPPORTED_CAUSES_ACU[reason]}已保留现有表格。`;
}

/** 普通异常的消息可能包含可操作的提示（如先保存表格改动），提示中原样附带。 */
export function formatNativeSwipeErrorNotice_ACU(summary: string, error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : '';
  return message ? `${summary}原因：${message}` : summary;
}

/** 删除末楼时，若部分更早楼层无法自动回滚，生成清晰可操作的提示文案。 */
export function formatDeletedReplyEarlierFloorSkipNotice_ACU(
  skipped: readonly DeletedReplySkippedEarlierFloor_ACU[],
): string {
  if (!skipped.length) return '';
  const floorList = (indices: readonly number[]) => `第 ${indices.join('、')} 楼`;
  const byReason = new Map<DeletedReplySkippedEarlierFloorReason_ACU, number[]>();
  for (const item of skipped) {
    const list = byReason.get(item.reason) ?? [];
    list.push(item.messageIndex);
    byReason.set(item.reason, list);
  }
  const parts: string[] = [];
  for (const [reason, indices] of byReason) {
    const floors = floorList(indices);
    switch (reason) {
      case 'frame_changed':
        parts.push(`删除最新楼层时，${floors}当前表格帧已不再是被删候选写入的版本（可能已被其他编辑或填表改动），已保留当前表格未自动回滚。如需撤销该楼改动，请在表格编辑器或数据管理中手动检查并调整。`);
        break;
      case 'pending_unsaved_changes':
        parts.push(`删除最新楼层时，检测到当前表格有未保存的改动，已保留${floors}当前表格未自动回滚。请先保存或放弃未保存改动，再手动检查该楼表格。`);
        break;
      case 'flight_hidden_rows_changed':
        parts.push(`删除最新楼层时，经典表格模式的隐藏纪要已变动，已保留${floors}当前表格未自动回滚。请在表格编辑器或数据管理中手动检查该楼表格与隐藏纪要状态。`);
        break;
      case 'provisional_bridge':
        parts.push(`删除最新楼层时，一键追平尚有未完成的临时锚点，已保留${floors}当前表格未自动回滚。请先完成或回滚一键追平，再检查该楼表格。`);
        break;
      case 'legacy_storage':
        parts.push(`删除最新楼层时，当前聊天仍为旧版表格存储格式，已保留${floors}当前表格未自动回滚。请先完成存储升级后再检查该楼表格。`);
        break;
    }
  }
  return parts.join(' ');
}

const TAIL_SWIPE_ISSUE_TEXT_ACU: Partial<Record<TailSwipeIssue_ACU, string>> = {
  cold_swipe: '宿主未加载该楼的全部候选（冷 swipe）',
  empty_candidate: '候选列表中有空正文',
  duplicate_body: '当前候选正文与其他候选重复',
  body_mismatch: '当前候选与楼层正文不一致',
};

export function captureNativeSwipeTableIntent_ACU(chat: any[], index: unknown): NativeSwipeTableIntent_ACU | null {
  const selected = readTailSwipe_ACU(chat, index);
  return selected && selected.slot === selected.swipes.length
    ? { index: selected.index, message: selected.message, slot: selected.slot, previousBody: selected.swipes[selected.slot - 1] }
    : null;
}

const readFrames = readSwipeFrames_ACU;
const fingerprint = computeSwipeFingerprint_ACU;
const equal = swipeEqual_ACU;
const hasFrame = hasSwipeFrame_ACU;
const validHiddenRowIds = validSwipeHiddenRowIds_ACU;
const normalizeHiddenRowIds = normalizeSwipeHiddenRowIds_ACU;
const rollTailTag = rollTailTag_ACU;
const readArchive = readSwipeArchive_ACU;
const readBoundBody = readSwipeBoundBody_ACU;

function collectSheetRowIds(tableData: Record<string, any> | null | undefined, sheetKey: string): Set<string> {
  const ids = new Set<string>();
  const content = tableData?.[sheetKey]?.content;
  if (!Array.isArray(content)) return ids;
  for (const row of content.slice(1)) {
    if (!Array.isArray(row)) continue;
    const id = String(row[0] ?? '').trim();
    if (id) ids.add(id);
  }
  return ids;
}
function hasBigSummaryRowIncrease(
  baseData: Record<string, any> | null | undefined,
  liveData: Record<string, any> | null | undefined,
  bigSummarySheetKey: string,
): boolean {
  const key = String(bigSummarySheetKey || '').trim();
  if (!key) return false;
  const baseIds = collectSheetRowIds(baseData, key);
  const liveIds = collectSheetRowIds(liveData, key);
  return [...liveIds].some(id => !baseIds.has(id));
}

/** 仅由 MESSAGE_SWIPED 调用，每次切换最多记录一条跳过原因。 */
export function hasNativeSwipeCandidateChange_ACU(chat: any[], index: unknown, isolationKey: string): boolean {
  const { selection: selected, issue } = inspectTailSwipe_ACU(chat, index);
  const issueText = issue && TAIL_SWIPE_ISSUE_TEXT_ACU[issue];
  if (issueText) logDebug_ACU(`[Swipe] 第 ${String(index)} 楼的原生 Swipe 表格切换已跳过：${issueText}。`, { index, issue });
  if (!selected?.body) return false;
  const archive = readArchive(chat, selected.index, isolationKey);
  if (archive) return archive.activeBody !== selected.body;
  const boundBody = readBoundBody(selected.message, isolationKey, selected.swipes);
  return Boolean(boundBody && boundBody !== selected.body);
}

function withFrames(chat: any[], isolationKey: string, frames: Frames): any[] {
  return chat.map((message, i) => {
    if (!message?.[TABLE_FIELD] && !hasFrame(frames, i)) return { ...message };
    const container = cloneIsolatedData_ACU(message);
    if (hasFrame(frames, i)) {
      if (frames[i]) container[isolationKey] = structuredClone(frames[i]!);
      else delete container[isolationKey];
    }
    return { ...message, [TABLE_FIELD]: container };
  });
}

function captureTarget(scope: SwipeScope, index: number, deliveredSlot?: number) {
  const chat = getChatArray_ACU();
  const selected = readTailSwipe_ACU(chat, index);
  if (!scope.isCurrent() || !selected) return null;
  const { message, swipes } = selected;
  const slot = deliveredSlot ?? selected.slot;
  const body = deliveredSlot === undefined ? selected.body : swipes[slot];
  if (!body || swipes.indexOf(body) !== swipes.lastIndexOf(body)) return null;
  const messages = [...chat];
  const prefixBodies = chat.slice(0, index).map(item => item?.mes ?? item?.message);
  const identity = getActiveChatStorageIdentity_ACU(chat);
  const mode = getCurrentStorageMode();
  const assertCurrent = () => {
    const current = readTailSwipe_ACU(chat, index);
    if (!scope.isCurrent() || getChatArray_ACU() !== chat || getActiveChatStorageIdentity_ACU(chat) !== identity || getCurrentStorageMode() !== mode
      || current?.message !== message || current.swipes[slot] !== body
      || (deliveredSlot === undefined && (current.slot !== slot || current.body !== body))
      || messages.some((item, i) => item !== chat[i] || (i < index && (item?.mes ?? item?.message) !== prefixBodies[i]))) {
      throw new DOMException('Swipe 候选已变更。', 'AbortError');
    }
    if (hasRuntimeOnlyPendingSheets_ACU(scope)) throw new Error('请先保存表格改动，再切换 Swipe。');
  };
  return { chat, index, message, body, slot, swipes, assertCurrent };
}

function storageMode(chat: any[], isolationKey: string) {
  return resolveTableStorageStrategy_ACU(chat, isolationKey, {
    enabled: settings_ACU.dataIsolationEnabled, code: settings_ACU.dataIsolationCode,
  }).mode;
}

function resolveRollView(
  chat: any[], index: number, isolationKey: string, swipes: string[], solePreviousCandidate?: string,
) {
  const message = chat[index];
  const previousArchive = message[NATIVE_SWIPE_TABLE_FIELD_ACU];
  const binding = previousArchive?.[isolationKey];
  const archive = readArchive(chat, index, isolationKey);
  const liveFingerprint = fingerprint(chat, isolationKey);
  const tag = readIsolatedTagData_ACU(message, isolationKey);
  const activeBody = archive?.activeBody ?? readBoundBody(message, isolationKey, swipes)
    ?? ((!binding || (binding.version === 2 && binding.entries === undefined)) ? solePreviousCandidate : undefined);
  const flightMode = getCurrentFlightModeState_ACU(chat, isolationKey);
  const liveHiddenRowIds = flightMode.enabled ? normalizeHiddenRowIds(flightMode.hiddenRowIds) : undefined;
  let flightBaseHiddenRowIds: string[] | undefined;
  if (flightMode.enabled) {
    if (archive) {
      const activeEntry = archive.entries.find(entry => entry.body === archive.activeBody);
      if (!validHiddenRowIds(archive.baseHiddenRowIds) || !validHiddenRowIds(activeEntry?.hiddenRowIds)
        || !equal(normalizeHiddenRowIds(activeEntry.hiddenRowIds), liveHiddenRowIds)) {
        return 'unsupported_flight_hidden_rows' as const;
      }
      flightBaseHiddenRowIds = normalizeHiddenRowIds(archive.baseHiddenRowIds);
    } else if (!tag) {
      flightBaseHiddenRowIds = [...(liveHiddenRowIds ?? [])];
    }
  }
  if (!activeBody) return 'unsupported_active_body_unknown' as const;
  const activeCount = swipes.filter(item => item === activeBody).length;
  if (activeCount > 1) return 'unsupported_active_body_duplicate' as const;
  if (activeCount === 0) return 'unsupported_active_body_missing' as const;
  if (archive && archive.activeFingerprint !== liveFingerprint) return 'unsupported_archive_stale' as const;
  if (readActiveProvisionalBridge_ACU(chat, isolationKey)) return 'unsupported_provisional_bridge' as const;
  const rollBase = archive ? archive.base[index] : rollTailTag(tag);
  if (rollBase === undefined) return 'unsupported_checkpoint_unrollable' as const;
  const base = { ...archive?.base, [index]: rollBase };
  const detached = withFrames(chat, isolationKey, base);
  const mode = storageMode(detached, isolationKey);
  if (mode === 'legacy-v1') return 'unsupported_checkpoint_legacy' as const;
  return {
    previousArchive, archive, liveFingerprint, tag, activeBody, base, detached, mode,
    flightMode, liveHiddenRowIds, flightBaseHiddenRowIds,
  };
}

/** Share the reply-local rollback with physical deletion, which preserves the surviving history. */
export function readDeletedReplyRollback_ACU(
  chat: any[], deleted: any, chatKey: string, isolationKey: string,
): DeletedReplyRollbackPlan_ACU | null {
  if (!deleted?.[NATIVE_SWIPE_TABLE_FIELD_ACU]?.[isolationKey]) return null;
  const before = [...chat, deleted];
  const index = chat.length;
  const selected = readTailSwipe_ACU(before, index);
  if (!selected?.body) return null;

  const archive = readArchive(before, index, isolationKey);
  const activeEntry = archive && archive.activeBody === selected.body
    ? archive.entries.find(entry => entry.body === archive.activeBody)
    : undefined;
  const earlierCandidates: DeletedReplyEarlierFloorRollback_ACU[] = activeEntry && archive
    ? Object.keys(activeEntry.frames)
      .map(Number)
      .filter(i => i >= 0 && i < index && hasFrame(archive.base, i))
      .sort((a, b) => a - b)
      .flatMap(i => {
        const expectedTag = activeEntry.frames[i];
        const baseTag = archive.base[i];
        if (swipeTagsEqualIgnoringVectorMirror_ACU(expectedTag, baseTag)) return [];
        return [{ messageIndex: i, expectedTag, baseTag }];
      })
    : [];

  const previousArchive = deleted[NATIVE_SWIPE_TABLE_FIELD_ACU];
  const makeBlockedEarlierPlan = (reason: DeletedReplySkippedEarlierFloorReason_ACU): DeletedReplyRollbackPlan_ACU | null => {
    if (!earlierCandidates.length) return null;
    const skippedEarlierFloors: DeletedReplySkippedEarlierFloor_ACU[] = earlierCandidates.map(item => ({
      messageIndex: item.messageIndex,
      reason,
    }));
    return {
      hasTailRollback: false,
      tailTag: null,
      earlierFloorRollbacks: [],
      skippedEarlierFloors,
      notice: formatDeletedReplyEarlierFloorSkipNotice_ACU(skippedEarlierFloors),
      isCurrent: () => getChatArray_ACU() === chat && chat.length === index
        && chat.every((message, i) => message === before[i])
        && deleted[NATIVE_SWIPE_TABLE_FIELD_ACU] === previousArchive,
    };
  };

  if (hasRuntimeOnlyPendingSheets_ACU({ chatKey, isolationKey })) {
    return makeBlockedEarlierPlan('pending_unsaved_changes');
  }
  if (readActiveProvisionalBridge_ACU(before, isolationKey)) {
    return makeBlockedEarlierPlan('provisional_bridge');
  }

  const flightMode = getCurrentFlightModeState_ACU(before, isolationKey);
  const liveHiddenRowIds = flightMode.enabled ? normalizeHiddenRowIds(flightMode.hiddenRowIds) : undefined;
  if (flightMode.enabled) {
    // 物理删楼链路不会回滚 chatMetadata.flightModeByIsolationKey.hiddenRowIds：
    // 仅当本楼明确未改变 hiddenRowIds（与基底一致）时才放行，否则保持 fail-closed。
    const flightAligned = archive && activeEntry
      ? validHiddenRowIds(archive.baseHiddenRowIds)
        && validHiddenRowIds(activeEntry.hiddenRowIds)
        && equal(normalizeHiddenRowIds(archive.baseHiddenRowIds), liveHiddenRowIds)
        && equal(normalizeHiddenRowIds(activeEntry.hiddenRowIds), liveHiddenRowIds)
      : (!archive && !readIsolatedTagData_ACU(deleted, isolationKey));
    if (!flightAligned) {
      return makeBlockedEarlierPlan('flight_hidden_rows_changed');
    }
  }

  // 非多候选归档（如单候选绑定）或 activeBody 不匹配时，沿用严格回滚视图判定。
  if (!archive || !activeEntry) {
    // 未切换过的「以当前表格建立新存档」末楼交由 checkpoint-delete-guard 实时重放幸存前缀，
    // 避免同步回滚路径保留末楼自身增量。
    if (isCurrentTableArchiveTag_ACU(readIsolatedTagData_ACU(deleted, isolationKey))) return null;
    const view = resolveRollView(before, index, isolationKey, selected.swipes);
    if (typeof view === 'string' || view.activeBody !== selected.body) return null;
    if (view.flightMode.enabled && (
      view.flightBaseHiddenRowIds === undefined
      || !equal(view.flightBaseHiddenRowIds, view.liveHiddenRowIds)
    )) return null;
    return {
      hasTailRollback: true,
      tailTag: view.base[index],
      earlierFloorRollbacks: [],
      skippedEarlierFloors: [],
      isCurrent: () => getChatArray_ACU() === chat && chat.length === index
        && chat.every((message, i) => message === before[i])
        && deleted[NATIVE_SWIPE_TABLE_FIELD_ACU] === view.previousArchive
        && fingerprint(before, isolationKey) === view.liveFingerprint
        && (!view.flightMode.enabled || equal(
          normalizeHiddenRowIds(getCurrentFlightModeState_ACU(chat, isolationKey).hiddenRowIds),
          view.liveHiddenRowIds,
        )),
    };
  }

  const detachedBase = withFrames(before, isolationKey, archive.base);
  if (storageMode(detachedBase, isolationKey) === 'legacy-v1' || storageMode(before, isolationKey) === 'legacy-v1') {
    return makeBlockedEarlierPlan('legacy_storage');
  }

  const liveFingerprint = fingerprint(before, isolationKey);
  const archiveFresh = archive.activeFingerprint === liveFingerprint;
  if (!archiveFresh && earlierCandidates.length === 0) return null;

  const expectedTailTag = hasFrame(activeEntry.frames, index) ? activeEntry.frames[index] : archive.base[index];
  const actualTailTag = readIsolatedTagData_ACU(deleted, isolationKey);
  const tailMatches = swipeTagsEqualIgnoringVectorMirror_ACU(actualTailTag, expectedTailTag);

  const earlierFloorRollbacks: DeletedReplyEarlierFloorRollback_ACU[] = [];
  const skippedEarlierFloors: DeletedReplySkippedEarlierFloor_ACU[] = [];
  for (const item of earlierCandidates) {
    const currentTag = readIsolatedTagData_ACU(chat[item.messageIndex], isolationKey);
    if (swipeTagsEqualIgnoringVectorMirror_ACU(currentTag, item.expectedTag)) {
      earlierFloorRollbacks.push(item);
    } else {
      skippedEarlierFloors.push({ messageIndex: item.messageIndex, reason: 'frame_changed' });
    }
  }

  const hasTailRollback = archiveFresh || tailMatches;
  if (!hasTailRollback && earlierFloorRollbacks.length === 0 && skippedEarlierFloors.length === 0) {
    return null;
  }

  const expectedEarlierSnapshots = earlierFloorRollbacks.map(item => ({
    messageIndex: item.messageIndex,
    tag: stripSwipeVectorMirror_ACU(readIsolatedTagData_ACU(chat[item.messageIndex], isolationKey)),
  }));
  const notice = skippedEarlierFloors.length > 0
    ? formatDeletedReplyEarlierFloorSkipNotice_ACU(skippedEarlierFloors)
    : undefined;

  return {
    hasTailRollback,
    tailTag: hasTailRollback ? archive.base[index] : null,
    earlierFloorRollbacks,
    skippedEarlierFloors,
    ...(notice ? { notice } : {}),
    isCurrent: () => getChatArray_ACU() === chat && chat.length === index
      && chat.every((message, i) => message === before[i])
      && deleted[NATIVE_SWIPE_TABLE_FIELD_ACU] === previousArchive
      && fingerprint(before, isolationKey) === liveFingerprint
      && expectedEarlierSnapshots.every(item =>
        swipeTagsEqualIgnoringVectorMirror_ACU(
          readIsolatedTagData_ACU(chat[item.messageIndex], isolationKey),
          item.tag,
        ),
      )
      && (!flightMode.enabled || equal(
        normalizeHiddenRowIds(getCurrentFlightModeState_ACU(chat, isolationKey).hiddenRowIds),
        liveHiddenRowIds,
      )),
  };
}

/**
 * 楼层正文改写（MESSAGE_EDITED / 正文优化 / MESSAGE_UPDATED）后，自动同步或作废该楼的 Swipe 归档。
 * 无需变更时直接返回 'unchanged'（零锁零保存）；需要变更时在表写事务内原子落盘并在失败时回滚。
 */
export async function syncNativeSwipeTableAfterBodyEdit_ACU(
  scope: SwipeScope,
  index: number,
  options: { previousBody?: string; trigger?: 'explicit_edit' | 'passive_update' } = {},
): Promise<NativeSwipeBodySyncResult_ACU> {
  if (!scope.isCurrent()) return 'unchanged';
  const chat = getChatArray_ACU();
  if (!Array.isArray(chat) || !Number.isInteger(index) || index < 0 || index >= chat.length) return 'unchanged';
  const { isolationKey } = scope;
  const trigger = options.trigger ?? 'explicit_edit';
  const prePlan = planNativeSwipeStateReconcileForBodyEdit_ACU({
    chat,
    index,
    isolationKey,
    previousBody: options.previousBody,
    trigger,
    flightMode: getCurrentFlightModeState_ACU(chat, isolationKey),
  });
  if (!prePlan) return 'unchanged';

  const message = chat[index];
  const identity = getActiveChatStorageIdentity_ACU(chat);
  const mode = getCurrentStorageMode();
  // 仅同步或作废派生 Swipe 归档元数据（NATIVE_SWIPE_TABLE_FIELD_ACU），不改写源表帧；
  // 保持写锁互斥，但不推进源表 allRevision，避免击穿在途自动填表的 tx.assertFresh()。
  return runTableWriteTransaction_ACU({
    source: 'auto_fill',
    reason: 'native_swipe_body_sync',
    chatKey: scope.chatKey,
    isolationKey,
    revisionImpact: 'derived_metadata',
    writeSet: [{ kind: 'all' as const }],
    workingDataMode: 'none',
  }, tx => tx.runCommit(async (): Promise<NativeSwipeBodySyncResult_ACU> => {
    if (!scope.isCurrent()
      || getChatArray_ACU() !== chat
      || getActiveChatStorageIdentity_ACU(chat) !== identity
      || getCurrentStorageMode() !== mode
      || chat[index] !== message) {
      throw new DOMException('Swipe 候选已变更。', 'AbortError');
    }
    tx.assertFresh?.('native_swipe_body_sync');
    const patch = planNativeSwipeStateReconcileForBodyEdit_ACU({
      chat,
      index,
      isolationKey,
      previousBody: options.previousBody,
      trigger,
      flightMode: getCurrentFlightModeState_ACU(chat, isolationKey),
    });
    if (!patch) return 'unchanged';
    const rollback = applyNativeSwipeStatePatches_ACU(chat, [patch]);
    try {
      await saveChatToHostStrict_ACU({
        verifyFields: [{ messageIndex: index, field: NATIVE_SWIPE_TABLE_FIELD_ACU }],
      });
      return patch.action === 'synced' ? 'synced' : 'invalidated';
    } catch (error) {
      rollback();
      throw error;
    }
  }));
}

async function resolveFlightBaseHiddenRowIds(
  chat: any[],
  view: Exclude<ReturnType<typeof resolveRollView>, string>,
  isolationKey: string,
  baseData: Record<string, any> | null,
): Promise<{ ok: true; baseHiddenRowIds?: string[] } | { ok: false }> {
  if (!view.flightMode.enabled) return { ok: true, baseHiddenRowIds: undefined };
  if (view.flightBaseHiddenRowIds !== undefined) return { ok: true, baseHiddenRowIds: view.flightBaseHiddenRowIds };
  const liveReplay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, REPLAY_OPTIONS);
  if (liveReplay?.baseKind !== 'full_checkpoint'
    || liveReplay.requiresCheckpointConvergence
    || liveReplay.compatibilityRepairs?.length
    || !liveReplay.data) {
    return { ok: false };
  }
  if (hasBigSummaryRowIncrease(baseData, liveReplay.data, view.flightMode.bigSummarySheetKey)) {
    return { ok: false };
  }
  return { ok: true, baseHiddenRowIds: [...(view.liveHiddenRowIds ?? [])] };
}

/**
 * 对「以当前表格建立新存档」产生的末楼存档，每次重新生成时根据当前幸存前缀 [0 .. index-1]
 * 实时重放构造上一楼基底帧；前缀可读时不写入任何“已回滚”标记，后续仍按实时前缀重放。
 * 只有前缀无法可信读出、被迫保留整份存档兜底时才写入独立标记 preTailFallbackRetained，
 * 避免本楼在同一不可读前缀上重复处理（且不污染旧候选，不写入其他楼层）。
 */
async function resolveRollViewWithLiveArchivePrefix_ACU(
  chat: any[], index: number, isolationKey: string, swipes: string[], solePreviousCandidate?: string,
) {
  const view = resolveRollView(chat, index, isolationKey, swipes, solePreviousCandidate);
  if (typeof view === 'string') return view;
  const baseCandidateTag = view.archive ? view.archive.base[index] : view.tag;
  if (!isCurrentTableArchiveTag_ACU(baseCandidateTag)) return view;
  if (baseCandidateTag.storageFrame.checkpoint?.archiveProvenance?.preTailFallbackRetained === true) return view;

  const preTail = await buildCurrentTableArchivePreTailBaseFrame_ACU(chat, isolationKey, index - 1, {
    activateAtMessageIndex: index,
  });
  let rollBaseTag: Tag;
  if (preTail.ok) {
    const rollBaseFrame: TableStorageFrameV2_ACU = {
      version: 2,
      checkpoint: preTail.fullCheckpoint,
      logEntries: [],
    };
    appendFrameSheetTimelineEvents_ACU(rollBaseFrame, preTail.hiddenCheckpoints);
    rollBaseTag = {
      ...baseCandidateTag,
      storageFrame: rollBaseFrame,
    };
  } else {
    const preTailReason = 'reason' in preTail ? preTail.reason : 'unknown';
    logWarn_ACU('[Swipe] 新存档上一楼状态无法可信读出，重新生成将保留当前存档基底以免丢失数据。', {
      reason: preTailReason,
    });
    const fallbackTag = structuredClone(view.base[index]!) as Tag;
    if (fallbackTag.storageFrame?.checkpoint?.archiveProvenance) {
      fallbackTag.storageFrame.checkpoint.archiveProvenance = {
        version: 1,
        kind: 'current_table_archive',
        preTailFallbackRetained: true,
      };
    }
    rollBaseTag = fallbackTag;
  }
  const base = { ...view.base, [index]: rollBaseTag };
  const detached = withFrames(chat, isolationKey, base);
  const mode = storageMode(detached, isolationKey);
  if (mode === 'legacy-v1') return 'unsupported_checkpoint_legacy' as const;
  return { ...view, base, detached, mode };
}

/** Read the same roll view before the new candidate body exists, including flight-mode hidden rows if enabled. */
export async function readNativeSwipeWorldbookProjection_ACU(
  intent: NativeSwipeTableIntent_ACU, chatKey: string, isolationKey: string, assertCurrent: () => void,
): Promise<{ data: Record<string, any>; flightModeOverride?: FlightModeState_ACU }> {
  assertCurrent();
  const chat = getChatArray_ACU();
  const selection = readTailSwipe_ACU(chat, intent.index);
  if (!selection || selection.message !== intent.message || selection.slot !== intent.slot
    || selection.slot !== selection.swipes.length) throw new DOMException('Swipe 候选已变更。', 'AbortError');
  if (hasRuntimeOnlyPendingSheets_ACU({ chatKey, isolationKey })) throw new Error('当前表格有未保存的改动。');
  const view = await resolveRollViewWithLiveArchivePrefix_ACU(chat, intent.index, isolationKey, selection.swipes, intent.slot === 1 ? intent.previousBody : undefined);
  assertCurrent();
  if (typeof view === 'string') throw new Error(`无法确认 Swipe 前的表格基底：${describeNativeSwipeUnsupported_ACU(view)}`);
  let baseData: Record<string, any> = {};
  if (view.mode !== 'empty') {
    const replay = await loadTableStateFromFramesV2Detailed_ACU(view.detached, isolationKey, REPLAY_OPTIONS);
    assertCurrent();
    if (view.liveFingerprint !== fingerprint(chat, isolationKey)
      || view.previousArchive !== intent.message[NATIVE_SWIPE_TABLE_FIELD_ACU]) {
      throw new Error('准备正文世界书期间，当前表格已变更。');
    }
    if (replay?.baseKind !== 'full_checkpoint' || replay.requiresCheckpointConvergence || replay.compatibilityRepairs?.length || !replay.data) {
      throw new Error('无法回放 Swipe 正文请求的表格基底。');
    }
    baseData = replay.data;
  }
  const flightResolved = await resolveFlightBaseHiddenRowIds(chat, view, isolationKey, baseData);
  assertCurrent();
  if (view.liveFingerprint !== fingerprint(chat, isolationKey)
    || view.previousArchive !== intent.message[NATIVE_SWIPE_TABLE_FIELD_ACU]
    || (view.flightMode.enabled && !equal(normalizeHiddenRowIds(getCurrentFlightModeState_ACU(chat, isolationKey).hiddenRowIds), view.liveHiddenRowIds))) {
    throw new Error('准备正文世界书期间，当前表格已变更。');
  }
  if (!flightResolved.ok) {
    throw new Error('无法确认经典表格模式在 Swipe 前的隐藏纪要基底。');
  }
  return view.flightMode.enabled
    ? { data: baseData, flightModeOverride: { ...view.flightMode, hiddenRowIds: flightResolved.baseHiddenRowIds ?? [] } }
    : { data: baseData };
}

/** Read the same roll view before the new candidate body exists. */
export async function readNativeSwipeWorldbookData_ACU(
  intent: NativeSwipeTableIntent_ACU, chatKey: string, isolationKey: string, assertCurrent: () => void,
): Promise<Record<string, any>> {
  const projection = await readNativeSwipeWorldbookProjection_ACU(intent, chatKey, isolationKey, assertCurrent);
  return projection.data;
}

async function publishCandidate(
  target: NonNullable<ReturnType<typeof captureTarget>>, scope: SwipeScope, projection: any[],
  archive: SwipeArchive, assertBase: () => void,
  indices: readonly number[] = Object.keys(archive.base).map(Number),
  targetHiddenRowIds?: string[],
): Promise<boolean> {
  const { chat, index, message } = target;
  const { isolationKey } = scope;
  const mode = storageMode(projection, isolationKey);
  if (mode === 'legacy-v1') return false;
  if (mode === 'v2') {
    const replay = await loadTableStateFromFramesV2Detailed_ACU(projection, isolationKey, REPLAY_OPTIONS);
    if (replay?.baseKind !== 'full_checkpoint' || replay.requiresCheckpointConvergence || replay.compatibilityRepairs?.length) return false;
  }

  const writeSet = [{ kind: 'all' as const }];
  return runTableWriteTransaction_ACU({
    source: 'auto_fill', reason: 'native_swipe', chatKey: scope.chatKey, isolationKey,
    writeSet, workingDataMode: 'none',
  }, tx => tx.runCommit(async () => {
    assertBase();
    tx.assertFresh?.('native_swipe_publish');
    const changes = indices.flatMap(i => {
      const tag = readIsolatedTagData_ACU(projection[i], isolationKey);
      if (equal(tag, readIsolatedTagData_ACU(chat[i], isolationKey))) return [];
      const item = chat[i];
      const replacement = cloneIsolatedData_ACU(item);
      if (tag) replacement[isolationKey] = structuredClone(tag);
      else delete replacement[isolationKey];
      return [{ i, item, previous: item[TABLE_FIELD], replacement }];
    });
    const previousArchive = message[NATIVE_SWIPE_TABLE_FIELD_ACU];
    const replacementArchive = { ...previousArchive, [isolationKey]: archive };
    const currentFlightMode = getCurrentFlightModeState_ACU(chat, isolationKey);
    const shouldStageHiddenRows = currentFlightMode.enabled && targetHiddenRowIds !== undefined
      && !equal(normalizeHiddenRowIds(currentFlightMode.hiddenRowIds), normalizeHiddenRowIds(targetHiddenRowIds));
    const rollbackHiddenRows = shouldStageHiddenRows
      ? stageFlightModeHiddenRowIds_ACU(normalizeHiddenRowIds(targetHiddenRowIds), chat, isolationKey)
      : null;
    for (const { item, replacement } of changes) item[TABLE_FIELD] = replacement;
    message[NATIVE_SWIPE_TABLE_FIELD_ACU] = replacementArchive;
    try {
      await saveChatToHostStrict_ACU({ verifyFields: [
        ...changes.map(({ i }) => ({ messageIndex: i, field: TABLE_FIELD })),
        { messageIndex: index, field: NATIVE_SWIPE_TABLE_FIELD_ACU },
      ] });
      bumpTableReplayGeneration_ACU();
      return true;
    } catch (error) {
      rollbackHiddenRows?.();
      for (const { item, previous, replacement } of changes) {
        if (item[TABLE_FIELD] !== replacement) continue;
        if (previous === undefined) delete item[TABLE_FIELD];
        else item[TABLE_FIELD] = previous;
      }
      if (message[NATIVE_SWIPE_TABLE_FIELD_ACU] === replacementArchive) {
        if (previousArchive === undefined) delete message[NATIVE_SWIPE_TABLE_FIELD_ACU];
        else message[NATIVE_SWIPE_TABLE_FIELD_ACU] = previousArchive;
      }
      throw error;
    }
  }));
}

function assertUnchanged(
  target: NonNullable<ReturnType<typeof captureTarget>>, isolationKey: string,
  previousArchive: unknown, activeFingerprint: string, expectedHiddenRowIds?: string[],
): void {
  target.assertCurrent();
  const flightMode = getCurrentFlightModeState_ACU(target.chat, isolationKey);
  if (target.message[NATIVE_SWIPE_TABLE_FIELD_ACU] !== previousArchive
    || fingerprint(target.chat, isolationKey) !== activeFingerprint
    || (expectedHiddenRowIds !== undefined && (!flightMode.enabled || !equal(normalizeHiddenRowIds(flightMode.hiddenRowIds), expectedHiddenRowIds)))) {
    throw new DOMException('Swipe 表格基底已变更。', 'AbortError');
  }
}

export async function restoreNativeSwipeTableCandidate_ACU(scope: SwipeScope, index: number): Promise<NativeSwipeTableResult_ACU> {
  const target = captureTarget(scope, index);
  if (!target) return 'unchanged';
  const { chat, body, message } = target;
  const { isolationKey } = scope;
  const archive = readArchive(chat, index, isolationKey);
  if (!archive || archive.activeBody === body) return 'unchanged';
  const candidate = archive.entries.find(entry => entry.body === body);
  if (!candidate) return 'unsupported_candidate_missing';
  const flightMode = getCurrentFlightModeState_ACU(chat, isolationKey);
  let liveHiddenRowIds: string[] | undefined;
  let candidateHiddenRowIds: string[] | undefined;
  if (flightMode.enabled) {
    liveHiddenRowIds = normalizeHiddenRowIds(flightMode.hiddenRowIds);
    const activeEntry = archive.entries.find(entry => entry.body === archive.activeBody);
    if (!validHiddenRowIds(archive.baseHiddenRowIds)
      || !validHiddenRowIds(activeEntry?.hiddenRowIds)
      || !validHiddenRowIds(candidate.hiddenRowIds)
      || !equal(normalizeHiddenRowIds(activeEntry.hiddenRowIds), liveHiddenRowIds)) {
      return 'unsupported_flight_hidden_rows';
    }
    candidateHiddenRowIds = normalizeHiddenRowIds(candidate.hiddenRowIds);
  }
  if (archive.activeFingerprint !== fingerprint(chat, isolationKey)) return 'unsupported_archive_stale';
  if (readActiveProvisionalBridge_ACU(chat, isolationKey)) return 'unsupported_provisional_bridge';
  const previousArchive = message[NATIVE_SWIPE_TABLE_FIELD_ACU];
  const next = withFrames(chat, isolationKey, { ...archive.base, ...candidate.frames });
  const saved = await publishCandidate(target, scope, next, {
    ...archive, activeBody: body, activeFingerprint: fingerprint(next, isolationKey),
  }, () => assertUnchanged(target, isolationKey, previousArchive, archive.activeFingerprint, liveHiddenRowIds), undefined, candidateHiddenRowIds);
  return saved ? 'updated' : 'unsupported_checkpoint_replay';
}

/** Persist the unfilled candidate before the host can start generating or selecting again. */
export async function registerNativeSwipeTableCandidate_ACU(
  scope: SwipeScope, intent: NativeSwipeTableIntent_ACU,
): Promise<NativeSwipeTableResult_ACU | 'registered'> {
  const { index } = intent;
  const target = captureTarget(scope, index, intent.slot);
  if (!target || target.message !== intent.message) return 'unchanged';
  const { body, swipes } = target;
  const { isolationKey } = scope;
  const view = await resolveRollViewWithLiveArchivePrefix_ACU(target.chat, index, isolationKey, swipes, intent.slot === 1 ? intent.previousBody : undefined);
  if (typeof view === 'string') return view;
  const {
    previousArchive, archive, liveFingerprint, tag, activeBody, base, detached,
    flightMode, liveHiddenRowIds,
  } = view;
  if (activeBody === body) return 'unsupported_candidate_already_registered';
  const assertBase = () => assertUnchanged(target, isolationKey, previousArchive, liveFingerprint, liveHiddenRowIds);
  assertBase();
  let baseHiddenRowIds: string[] | undefined;
  if (flightMode.enabled) {
    let baseData: Record<string, any> | null = {};
    if (view.flightBaseHiddenRowIds === undefined && view.mode !== 'empty') {
      const baseReplay = await loadTableStateFromFramesV2Detailed_ACU(detached, isolationKey, REPLAY_OPTIONS);
      assertBase();
      if (baseReplay?.baseKind !== 'full_checkpoint' || baseReplay.requiresCheckpointConvergence || baseReplay.compatibilityRepairs?.length || !baseReplay.data) {
        return 'unsupported_checkpoint_replay';
      }
      baseData = baseReplay.data;
    }
    const flightResolved = await resolveFlightBaseHiddenRowIds(target.chat, view, isolationKey, baseData);
    assertBase();
    if (!flightResolved.ok) return 'unsupported_flight_base';
    baseHiddenRowIds = flightResolved.baseHiddenRowIds;
  }

  const existingEntries: Candidate[] = archive?.entries ?? [{
    body: activeBody,
    frames: { [index]: tag },
    ...(flightMode.enabled ? { hiddenRowIds: [...(liveHiddenRowIds ?? [])] } : {}),
  }];
  const entries = existingEntries.filter(entry => entry.body !== body && swipes.includes(entry.body));
  const nextEntry: Candidate = {
    body,
    frames: {},
    ...(flightMode.enabled ? { hiddenRowIds: [...(baseHiddenRowIds ?? [])] } : {}),
  };
  const next: SwipeArchive = {
    version: 2, activeBody: body, activeFingerprint: fingerprint(detached, isolationKey),
    base,
    ...(flightMode.enabled ? { baseHiddenRowIds: [...(baseHiddenRowIds ?? [])] } : {}),
    entries: [...entries, nextEntry],
  };
  if (!await publishCandidate(target, scope, detached, next, assertBase, undefined, baseHiddenRowIds)) return 'unsupported_checkpoint_replay';
  const hiddenChanged = flightMode.enabled && !equal(liveHiddenRowIds ?? [], baseHiddenRowIds ?? []);
  return next.activeFingerprint === liveFingerprint && !hiddenChanged ? 'registered' : 'updated';
}

export async function refillNativeSwipeTableCandidate_ACU(
  scope: SwipeScope, intent: NativeSwipeTableIntent_ACU, fill: (view: TableFillChatView_ACU) => Promise<boolean>,
): Promise<NativeSwipeTableResult_ACU> {
  const target = captureTarget(scope, intent.index);
  if (!target || target.message !== intent.message || target.slot !== intent.slot) return 'unchanged';
  const { chat, index, message, body } = target;
  const { isolationKey } = scope;
  const archive = readArchive(chat, index, isolationKey);
  const liveFingerprint = fingerprint(chat, isolationKey);
  if (!archive || archive.activeBody !== body) return 'unsupported_candidate_not_registered';
  if (archive.activeFingerprint !== liveFingerprint) return 'unsupported_archive_stale';
  const active = archive.entries.find(entry => entry.body === body)!;
  const flightMode = getCurrentFlightModeState_ACU(chat, isolationKey);
  let liveHiddenRowIds: string[] | undefined;
  if (flightMode.enabled) {
    liveHiddenRowIds = normalizeHiddenRowIds(flightMode.hiddenRowIds);
    if (!validHiddenRowIds(archive.baseHiddenRowIds)
      || !validHiddenRowIds(active.hiddenRowIds)
      || !equal(normalizeHiddenRowIds(active.hiddenRowIds), liveHiddenRowIds)) {
      return 'unsupported_flight_hidden_rows';
    }
  }
  const previousArchive = message[NATIVE_SWIPE_TABLE_FIELD_ACU];
  const assertBase = () => assertUnchanged(target, isolationKey, previousArchive, liveFingerprint, liveHiddenRowIds);
  const detached = withFrames(chat, isolationKey, {});
  if (flightMode.enabled) {
    setDetachedFlightModeState_ACU(detached, isolationKey, {
      ...flightMode,
      hiddenRowIds: [...(liveHiddenRowIds ?? [])],
    });
  }
  const baseline = readFrames(detached, isolationKey);
  const base = { ...archive.base };
  const frames = { ...active.frames };
  const shared = new Map<number, Tag | null>();
  let sharedHiddenRowIds: string[] | undefined;
  const candidateIndices = new Set(archive.entries.flatMap(entry => Object.keys(entry.frames).map(Number)));
  let canShareHistory = Object.keys(active.frames).length === 0;
  if (!await fill({
    chat: detached,
    assertCurrent: assertBase,
    onFramesPersisted(batchEndIndex, indices) {
      // Earlier batches can share their writes while their input and affected frames are still common.
      if (!canShareHistory || batchEndIndex === undefined || batchEndIndex < 0 || batchEndIndex >= index
        || indices.some(i => i >= index || candidateIndices.has(i))) {
        canShareHistory = false;
        return;
      }
      for (const i of indices) shared.set(i, structuredClone(readIsolatedTagData_ACU(detached[i], isolationKey)));
      if (flightMode.enabled) {
        sharedHiddenRowIds = normalizeHiddenRowIds(getCurrentFlightModeState_ACU(detached, isolationKey).hiddenRowIds);
      }
    },
  })) return 'unchanged';
  assertBase();

  const changedIndices: number[] = [];
  for (const [i, value] of readFrames(detached, isolationKey).entries()) {
    const sharedFrame = shared.get(i);
    if (equal(value, baseline[i]) && (sharedFrame === undefined || equal(sharedFrame, baseline[i]))) continue;
    changedIndices.push(i);
    if (sharedFrame !== undefined && equal(value, sharedFrame)) {
      delete base[i];
      delete frames[i];
      continue;
    }
    if (sharedFrame !== undefined) base[i] = sharedFrame;
    else if (!hasFrame(base, i)) base[i] = baseline[i];
    if (equal(value, base[i])) delete frames[i];
    else frames[i] = value;
  }
  const candidateHiddenRowIds = flightMode.enabled
    ? normalizeHiddenRowIds(getCurrentFlightModeState_ACU(detached, isolationKey).hiddenRowIds)
    : undefined;
  const hiddenChanged = flightMode.enabled && !equal(candidateHiddenRowIds ?? [], liveHiddenRowIds ?? []);
  if (!changedIndices.length && !hiddenChanged) return 'unchanged';
  const nextBaseHiddenRowIds = flightMode.enabled
    ? (sharedHiddenRowIds !== undefined
      ? normalizeHiddenRowIds([...(archive.baseHiddenRowIds ?? []), ...sharedHiddenRowIds])
      : normalizeHiddenRowIds(archive.baseHiddenRowIds))
    : undefined;
  const next: SwipeArchive = {
    ...archive,
    activeFingerprint: fingerprint(detached, isolationKey),
    base,
    ...(flightMode.enabled ? { baseHiddenRowIds: nextBaseHiddenRowIds } : {}),
    entries: archive.entries.map(entry => {
      if (entry === active) {
        return {
          body,
          frames,
          ...(flightMode.enabled ? { hiddenRowIds: candidateHiddenRowIds ?? [] } : {}),
        };
      }
      if (flightMode.enabled && sharedHiddenRowIds !== undefined) {
        return {
          ...entry,
          hiddenRowIds: normalizeHiddenRowIds([...(entry.hiddenRowIds ?? []), ...sharedHiddenRowIds]),
        };
      }
      return entry;
    }),
  };
  return await publishCandidate(target, scope, detached, next, assertBase, changedIndices, candidateHiddenRowIds) ? 'updated' : 'unsupported_checkpoint_replay';
}
