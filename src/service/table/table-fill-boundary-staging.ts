import { getChatArray_ACU, saveChatToHostStrict_ACU } from '../../data/gateways/chat-gateway';
import { applyNativeSwipeStatePatches_ACU, planNativeSwipeStateReconcileForWrite_ACU } from './native-swipe-archive';
import type { TableFillChatView_ACU } from './table-fill-request-guard';
import { readIsolatedDataContainer_ACU, writeMessageIdentity_ACU } from '../../data/repositories/chat-message-data-repo';
import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { logDebug_ACU, logWarn_ACU, parseTableTemplateJson_ACU } from '../../shared/utils';
import { canonicalizeDisplayName_ACU } from '../../shared/sheet-identity';
import { parseDDLColumnInfos_ACU } from '../../shared/ddl-utils';
import { CHAT_SHEET_GUIDE_SEED_ROWS_FIELD_ACU } from '../../data/storage/chat-history';
import {
  ensureStableRowIdsForSheetContent_ACU,
  getChatSheetGuideDataForIsolationKey_ACU,
  getEffectiveSeedRowsForSheet_ACU,
} from '../template/chat-scope';
import { currentChatFileIdentifier_ACU, getCurrentIsolationKey_ACU, settings_ACU, _set_currentJsonTableData_ACU } from '../runtime/state-manager';
import {
  captureChatOperationScope_ACU,
  chatOperationScopeMatches_ACU,
  type ChatOperationScopeSnapshot_ACU,
} from '../runtime/chat-operation-scope';
import { createCanonicalSnapshotEnvelope_ACU } from './canonical-snapshot-envelope';
import { buildCanonicalSheetCheckpoint_ACU } from './canonical-checkpoint-builder';
import { getOriginalFullFrameFingerprint_ACU } from './manual-catch-up-provisional-bridge';
import { isSqliteMode } from './storage-mode';
import {
  loadTableStateFromFramesV2Detailed_ACU,
  loadTableStatesAtBoundariesFromFramesV2Detailed_ACU,
  type TableReplayResultV2_ACU,
} from './storage-frame-v2-replay';
import { isV2TagData_ACU } from './storage-strategy-resolver';
import type { ManualRefillSessionStateV1_ACU, TableStorageFrameV2_ACU } from './storage-frame-v2-types';
import { validateManualRefillSessionStateV1_ACU } from './storage-frame-v2-persist';
import { getTableDataFingerprint_ACU } from './table-data-upgrade-audit';
import { appendFrameSheetTimelineEvents_ACU, getFrameSheetCheckpointRecords_ACU } from './storage-frame-v2-sheet-events';
import { getRuntimeLifecycleEpoch_ACU, hydrateStorageProviderFromSnapshot_ACU } from './table-storage-strategy';
import { runTableWriteTransaction_ACU } from './table-write-transaction';

export type TableFillRunKind = 'manual_refill' | 'auto_fill' | 'manual_catch_up';

export type TableFillBoundaryDiagnosticCode_ACU =
  | 'invalid_input'
  | 'multiple_full_checkpoints'
  | 'full_checkpoint_root_mismatch'
  | 'full_checkpoint_fingerprint_mismatch'
  | 'staging_scope_changed'
  | 'staging_target_snapshot_missing'
  | 'selected_sheet_boundary_mismatch'
  | 'non_target_boundary_mismatch'
  | 'non_target_head_mismatch'
  | 'candidate_write_surface_violation'
  | 'candidate_replay_requires_repair'
  | 'boundary_strict_save_failed'
  | 'runtime_publish_failed'
  | 'boundary_replay_mismatch'
  | 'boundary_existing_rows_conflict'
  | 'staged_row_id_collision'
  | 'boundary_commit_failed';

export type TableFillBoundaryStagingPhase =
  | 'pre_boundary_staging'
  | 'boundary_committing'
  | 'post_boundary_persisting';

export class TableFillBoundaryPlanError_ACU extends Error {
  constructor(
    readonly code: 'invalid_input' | 'multiple_full_checkpoints',
    message: string,
  ) {
    super(message);
    this.name = 'TableFillBoundaryPlanError_ACU';
  }
}

export interface TableFillBoundaryStagingScope_ACU {
  readonly runKind: TableFillRunKind;
  readonly runId: string;
  readonly chatKey: string;
  readonly isolationKey: string;
  readonly originalFullIndex: number | null;
  readonly rangeStartMessageIndex: number | null;
  readonly rangeEndMessageIndex: number | null;
  readonly targetSheetKeys: readonly string[];
  readonly templateFingerprint: string;
}

export interface TableFillBoundaryStagingPlanInput_ACU {
  runKind: TableFillRunKind;
  runId: string;
  chatKey: string;
  isolationKey: string;
  targetSheetKeys: readonly string[];
  templateFingerprint: string;
  messageIndices: readonly number[];
  fullCheckpointIndices: readonly number[];
}

export interface TableFillBoundaryStagingPlan_ACU {
  readonly scope: TableFillBoundaryStagingScope_ACU;
  preBoundaryIndices: number[];
  postBoundaryIndices: number[];
  requiresStaging: boolean;
  phase: TableFillBoundaryStagingPhase;
  lastStagedTargetMessageIndex: number | null;
  stagedBucketCount: number;
  boundaryCommitted: boolean;
}

/**
 * 目标表 overlay：staging 的唯一权威状态。
 * sheets 只能包含 targetSheetKeys；非目标表、mate 和整库 runtime 不得进入。
 */
export interface TableFillTargetOverlay_ACU {
  readonly targetSheetKeys: readonly string[];
  /** 预检通过的存档表仅供起步和汇合复检；sheets 仍只收录实际暂存结果。 */
  readonly preBoundaryBaseBySheet?: Readonly<Record<string, Sheet_ACU | null>>;
  sheets: Record<string, Sheet_ACU>;
  lastTargetMessageIndex: number | null;
  lastLogicalTarget?: import('../zero-layer/timeline').ZeroLayerFloorRef_ACU & { kind: 'logical' };
  stagedBucketCount: number;
}

/**
 * 共享 stage-only runner 的运行时上下文。
 * overlay 是唯一权威 staging 状态；不再保存整库 stagedWorkingData/lastStagedSnapshot。
 */
export interface TableFillStagingRunContext_ACU {
  readonly runId: string;
  readonly chatKey: string;
  readonly isolationKey: string;
  readonly targetSheetKeys: readonly string[];
  readonly originalFullIndex: number | null;
  readonly originalFullFingerprint: string | null;
  readonly templateFingerprint: string;
  readonly logicalTarget?: import('../zero-layer/timeline').ZeroLayerFloorRef_ACU & { kind: 'logical' };
  readonly storageMode?: 'native' | 'sqlite';
  overlay: TableFillTargetOverlay_ACU;
}

export function createTableFillStagingRunContext_ACU(input: {
  runId: string;
  chatKey: string;
  isolationKey: string;
  targetSheetKeys: readonly string[];
  originalFullIndex: number | null;
  originalFullFingerprint?: string | null;
  templateFingerprint: string;
  logicalTarget?: import('../zero-layer/timeline').ZeroLayerFloorRef_ACU & { kind: 'logical' };
  storageMode?: 'native' | 'sqlite';
  preBoundaryBaseBySheet?: Readonly<Record<string, Sheet_ACU | null>>;
}): TableFillStagingRunContext_ACU {
  return {
    runId: input.runId,
    chatKey: input.chatKey,
    isolationKey: input.isolationKey,
    targetSheetKeys: Object.freeze([...input.targetSheetKeys]),
    originalFullIndex: input.originalFullIndex,
    originalFullFingerprint: input.originalFullFingerprint ?? null,
    templateFingerprint: input.templateFingerprint,
    ...(input.logicalTarget ? { logicalTarget: structuredClone(input.logicalTarget) } : {}),
    ...(input.storageMode ? { storageMode: input.storageMode } : {}),
    overlay: {
      ...createEmptyTargetOverlay_ACU(input.targetSheetKeys),
      ...(input.preBoundaryBaseBySheet ? { preBoundaryBaseBySheet: JSON.parse(JSON.stringify(input.preBoundaryBaseBySheet)) } : {}),
    },
  };
}

export function createEmptyTargetOverlay_ACU(targetSheetKeys: readonly string[]): TableFillTargetOverlay_ACU {
  return {
    targetSheetKeys: Object.freeze([...targetSheetKeys]),
    sheets: {},
    lastTargetMessageIndex: null,
    stagedBucketCount: 0,
  };
}

export function extractTargetOverlaySheets_ACU(
  data: Record<string, any> | null | undefined,
  targetSheetKeys: readonly string[],
): Record<string, Sheet_ACU> {
  const sheets: Record<string, Sheet_ACU> = {};
  if (!data || typeof data !== 'object') return sheets;
  for (const sheetKey of targetSheetKeys) {
    const sheet = data[sheetKey];
    if (sheet && typeof sheet === 'object' && !Array.isArray(sheet)) {
      sheets[sheetKey] = JSON.parse(JSON.stringify(sheet)) as Sheet_ACU;
    }
  }
  return sheets;
}

/**
 * 纯函数：historicalBase + target overlay → bucket working view。
 * 不写聊天、不写全局 runtime、不碰 provider。
 */
export function assembleBucketWorkingView_ACU(
  historicalBase: Record<string, any> | null | undefined,
  overlay: TableFillTargetOverlay_ACU | null | undefined,
): Record<string, any> {
  const base = historicalBase && typeof historicalBase === 'object'
    ? JSON.parse(JSON.stringify(historicalBase))
    : {};
  if (!overlay) return base;
  for (const sheetKey of overlay.targetSheetKeys) {
    const overlaySheet = overlay.sheets[sheetKey] ?? overlay.preBoundaryBaseBySheet?.[sheetKey];
    if (overlaySheet && typeof overlaySheet === 'object') {
      base[sheetKey] = JSON.parse(JSON.stringify(overlaySheet));
    }
  }
  return base;
}

export function mergeTargetOverlayFromBucket_ACU(
  overlay: TableFillTargetOverlay_ACU,
  data: Record<string, any> | null | undefined,
  targetMessageIndex: number | null,
  logicalTarget?: import('../zero-layer/timeline').ZeroLayerFloorRef_ACU & { kind: 'logical' },
  bucketTargetSheetKeys?: readonly string[],
): TableFillTargetOverlay_ACU {
  const effectiveSheetKeys = Array.isArray(bucketTargetSheetKeys)
    ? bucketTargetSheetKeys.filter(sheetKey => overlay.targetSheetKeys.includes(sheetKey))
    : overlay.targetSheetKeys;
  return {
    ...overlay,
    sheets: {
      ...overlay.sheets,
      ...extractTargetOverlaySheets_ACU(data, effectiveSheetKeys),
    },
    lastTargetMessageIndex: targetMessageIndex,
    ...(logicalTarget ? { lastLogicalTarget: structuredClone(logicalTarget) } : {}),
    stagedBucketCount: overlay.stagedBucketCount + 1,
  };
}

function extractCanonicalSheetDataRows_ACU(sheet: unknown): string[][] {
  if (!sheet || typeof sheet !== 'object') return [];
  const content = (sheet as { content?: unknown }).content;
  if (!Array.isArray(content) || content.length <= 1) return [];
  return content.slice(1).map(row => (
    Array.isArray(row)
      ? row.map(cell => (cell === null || cell === undefined ? '' : String(cell)))
      : []
  ));
}

interface BoundaryColumnDescriptor_ACU {
  index: number;
  header: string;
  canonical: string;
  physical: string | null;
  aliases: Set<string>;
}

interface BoundaryColumnAlignmentResult_ACU {
  reliable: boolean;
  matchedPairs: Array<{ preIndex: number; liveIndex: number }>;
  addedLiveColIndices: number[];
}

function extractBoundaryColumnDescriptors_ACU(sheet: unknown): BoundaryColumnDescriptor_ACU[] | null {
  if (!sheet || typeof sheet !== 'object') return null;
  const content = (sheet as any).content;
  if (!Array.isArray(content) || !Array.isArray(content[0])) return null;
  const headers = content[0].map((cell: unknown) => String(cell ?? '').trim());
  const ddlText = typeof (sheet as any).sourceData?.ddl === 'string' ? (sheet as any).sourceData.ddl : '';
  const ddlCols = ddlText ? parseDDLColumnInfos_ACU(ddlText) : [];
  const hasAlignedDdl = ddlCols.length === headers.length;
  const rawColumnAliases = (sheet as any).sourceData?.columnAliases;
  const aliasesByPhysical = new Map<string, Set<string>>();
  if (rawColumnAliases && typeof rawColumnAliases === 'object' && !Array.isArray(rawColumnAliases)) {
    for (const [phys, aliasList] of Object.entries(rawColumnAliases)) {
      if (!Array.isArray(aliasList)) continue;
      const set = new Set<string>();
      for (const alias of aliasList) {
        const canonical = canonicalizeDisplayName_ACU(String(alias ?? ''));
        if (canonical) set.add(canonical);
      }
      if (set.size > 0) aliasesByPhysical.set(phys.trim().toLowerCase(), set);
    }
  }
  const descriptors: BoundaryColumnDescriptor_ACU[] = [];
  for (let i = 1; i < headers.length; i += 1) {
    const header = headers[i];
    const canonical = canonicalizeDisplayName_ACU(header);
    if (!canonical) return null;
    const physical = hasAlignedDdl && ddlCols[i]?.sqlName ? ddlCols[i].sqlName.toLowerCase() : null;
    const aliases = physical && aliasesByPhysical.has(physical)
      ? new Set(aliasesByPhysical.get(physical)!)
      : new Set<string>();
    descriptors.push({ index: i, header, canonical, physical, aliases });
  }
  return descriptors;
}

/**
 * 按列身份（canonical 显示名 → physical SQL 列名 → columnAliases）将 preSheet 列对齐到 liveSheet 列。
 * - 任一侧存在空列头、重复列身份歧义、或 preSheet 列在 liveSheet 中找不到唯一对应（如删列或无别名未知改名），
 *   返回 reliable: false，由调用方按已有内容处理以避免覆盖。
 */
function alignSheetColumnsForBoundary_ACU(
  preSheet: unknown,
  liveSheet: unknown,
): BoundaryColumnAlignmentResult_ACU {
  const preCols = extractBoundaryColumnDescriptors_ACU(preSheet);
  const liveCols = extractBoundaryColumnDescriptors_ACU(liveSheet);
  if (!preCols || !liveCols) {
    return { reliable: false, matchedPairs: [], addedLiveColIndices: [] };
  }
  // 检查同一侧是否存在重复 canonical 且无唯一 physical 可消歧
  const hasAmbiguousDuplicates = (cols: BoundaryColumnDescriptor_ACU[]): boolean => {
    const seenCanonical = new Map<string, number>();
    const seenPhysical = new Set<string>();
    for (const col of cols) {
      seenCanonical.set(col.canonical, (seenCanonical.get(col.canonical) || 0) + 1);
      if (col.physical) {
        if (seenPhysical.has(col.physical)) return true;
        seenPhysical.add(col.physical);
      }
    }
    for (const col of cols) {
      if ((seenCanonical.get(col.canonical) || 0) > 1 && !col.physical) return true;
    }
    return false;
  };
  if (hasAmbiguousDuplicates(preCols) || hasAmbiguousDuplicates(liveCols)) {
    return { reliable: false, matchedPairs: [], addedLiveColIndices: [] };
  }

  const matchedPre = new Set<number>();
  const matchedLive = new Set<number>();
  const matchedPairs: Array<{ preIndex: number; liveIndex: number }> = [];

  const tryMatchByPredicate = (
    predicate: (preCol: BoundaryColumnDescriptor_ACU, liveCol: BoundaryColumnDescriptor_ACU) => boolean,
  ): boolean => {
    for (const preCol of preCols) {
      if (matchedPre.has(preCol.index)) continue;
      const candidates = liveCols.filter(liveCol => !matchedLive.has(liveCol.index) && predicate(preCol, liveCol));
      if (candidates.length > 1) return false;
      if (candidates.length === 1) {
        const chosen = candidates[0];
        // 同时确认不会与另一条未匹配 preCol 争抢同一个 chosen
        const competingPre = preCols.filter(other => !matchedPre.has(other.index) && predicate(other, chosen));
        if (competingPre.length > 1) return false;
        matchedPre.add(preCol.index);
        matchedLive.add(chosen.index);
        matchedPairs.push({ preIndex: preCol.index, liveIndex: chosen.index });
      }
    }
    return true;
  };

  // 1) canonical 显示名精确匹配
  if (!tryMatchByPredicate((p, l) => p.canonical === l.canonical)) {
    return { reliable: false, matchedPairs: [], addedLiveColIndices: [] };
  }
  // 2) physical SQL 列名匹配
  if (!tryMatchByPredicate((p, l) => Boolean(p.physical && l.physical && p.physical === l.physical))) {
    return { reliable: false, matchedPairs: [], addedLiveColIndices: [] };
  }
  // 3) 显式 columnAliases 匹配
  if (!tryMatchByPredicate((p, l) => l.aliases.has(p.canonical) || p.aliases.has(l.canonical))) {
    return { reliable: false, matchedPairs: [], addedLiveColIndices: [] };
  }

  // 若 preSheet 中存在无法在 liveSheet 中对齐的列（如删列或无别名改名），判定无法可靠对齐
  if (matchedPre.size !== preCols.length) {
    return { reliable: false, matchedPairs: [], addedLiveColIndices: [] };
  }

  matchedPairs.sort((a, b) => a.preIndex - b.preIndex);
  const addedLiveColIndices = liveCols
    .filter(col => !matchedLive.has(col.index))
    .map(col => col.index);
  return { reliable: true, matchedPairs, addedLiveColIndices };
}

function buildTemplateSeedSheetForBoundary_ACU(
  sheetKey: string,
  isolationKey: string,
): Sheet_ACU | null {
  try {
    const guideData = getChatSheetGuideDataForIsolationKey_ACU(isolationKey);
    const templateObj = parseTableTemplateJson_ACU({ stripSeedRows: false }) as Record<string, any> | null;
    let seedRows = getEffectiveSeedRowsForSheet_ACU(sheetKey, {
      guideData,
      allowTemplateFallback: true,
    });
    if (!Array.isArray(seedRows) || seedRows.length === 0) {
      const guideSeed = (guideData as any)?.[sheetKey]?.[CHAT_SHEET_GUIDE_SEED_ROWS_FIELD_ACU];
      if (Array.isArray(guideSeed) && guideSeed.length > 0) {
        seedRows = guideSeed;
      } else {
        const tplContent = templateObj?.[sheetKey]?.content;
        if (Array.isArray(tplContent) && tplContent.length > 1) {
          seedRows = tplContent.slice(1);
        }
      }
    }
    if (!Array.isArray(seedRows) || seedRows.length === 0) return null;
    const baseTemplateSheet = templateObj?.[sheetKey] || (guideData as any)?.[sheetKey];
    if (!baseTemplateSheet || typeof baseTemplateSheet !== 'object' || !Array.isArray(baseTemplateSheet.content) || !Array.isArray(baseTemplateSheet.content[0])) {
      return null;
    }
    const headers = baseTemplateSheet.content[0].slice();
    const normalizedContent = ensureStableRowIdsForSheetContent_ACU([
      headers,
      ...seedRows.map((row: any) => (Array.isArray(row) ? row.slice() : [])),
    ]);
    return {
      ...JSON.parse(JSON.stringify(baseTemplateSheet)),
      content: normalizedContent,
    } as Sheet_ACU;
  } catch {
    return null;
  }
}

function projectOverlaySheetOntoBoundarySchema_ACU(
  overlaySheet: Sheet_ACU,
  liveBoundarySheet: Sheet_ACU | undefined,
): { ok: true; sheet: Sheet_ACU } | { ok: false; error: string } {
  if (!liveBoundarySheet || typeof liveBoundarySheet !== 'object') {
    return { ok: true, sheet: overlaySheet };
  }
  const overlayHeaders = Array.isArray(overlaySheet.content?.[0]) ? overlaySheet.content[0].map(c => String(c ?? '')) : [];
  const liveHeaders = Array.isArray(liveBoundarySheet.content?.[0]) ? liveBoundarySheet.content[0].map(c => String(c ?? '')) : [];
  const overlayDdl = String(overlaySheet.sourceData?.ddl || '').trim();
  const liveDdl = String(liveBoundarySheet.sourceData?.ddl || '').trim();
  if (JSON.stringify(overlayHeaders) === JSON.stringify(liveHeaders) && overlayDdl === liveDdl) {
    return { ok: true, sheet: overlaySheet };
  }
  const alignment = alignSheetColumnsForBoundary_ACU(overlaySheet, liveBoundarySheet);
  if (!alignment.reliable) {
    return {
      ok: false,
      error: `无法将暂存表结构可靠对齐到完整存档的新表头结构（sheetKey=${overlaySheet.uid || ''}）。`,
    };
  }
  const projected = JSON.parse(JSON.stringify(liveBoundarySheet)) as Sheet_ACU;
  const colCount = liveHeaders.length;
  const overlayRows = Array.isArray(overlaySheet.content) ? overlaySheet.content.slice(1) : [];
  const projectedRows: (string | null)[][] = overlayRows.map(row => {
    const nextRow: (string | null)[] = new Array(colCount).fill('');
    if (Array.isArray(row)) {
      nextRow[0] = row[0] ?? '';
      for (const { preIndex, liveIndex } of alignment.matchedPairs) {
        if (liveIndex < colCount) {
          nextRow[liveIndex] = preIndex < row.length ? (row[preIndex] ?? '') : '';
        }
      }
    }
    return nextRow;
  });
  projected.content = [liveBoundarySheet.content[0].slice(), ...projectedRows];
  return { ok: true, sheet: projected };
}

/**
 * 判断完整存档点上的表是否包含「与边界前历史基底不同的已有内容（新增、改动或删除的行）」。
 * 用规范化字符串多集比对，避免 SQLite 的行序或数字/字符串类型差异产生误报：
 * - 若 preBaseSheet 为 null（存档前无持久化记录且无对应模板种子行，或存档前基底读不出），
 *   preRows 为空，仅当存档点已有数据行时返回 true；
 * - 若两侧表头不同，按列身份对齐后比对：新增列全为空不算新内容，新增列有值算新内容，
 *   无法可靠对齐时按已有内容处理（返回 true），避免覆盖；
 * - 若 preBaseSheet 为真实持久化基底或模板种子行基线，只要存档点出现新增/改动行，或删掉了基底里原有的行，
 *   都返回 true，避免跨存档暂存覆盖新增/改动行或把已删行补回来。
 */
export function hasBoundaryExistingRowsConflict_ACU(
  preBaseSheet: unknown,
  liveBoundarySheet: unknown,
): boolean {
  const liveRows = extractCanonicalSheetDataRows_ACU(liveBoundarySheet);
  if (!preBaseSheet || typeof preBaseSheet !== 'object') {
    return liveRows.length > 0;
  }
  const preRows = extractCanonicalSheetDataRows_ACU(preBaseSheet);
  if (liveRows.length !== preRows.length) return true;
  if (liveRows.length === 0) return false;

  // 相同表头直接比较整行，不要求空列名或重名列具有可推断的列身份。
  const preHeaders = (preBaseSheet as Sheet_ACU).content?.[0];
  const liveHeaders = (liveBoundarySheet as Sheet_ACU).content?.[0];
  const sameHeaders = Array.isArray(preHeaders) && Array.isArray(liveHeaders)
    && preHeaders.length === liveHeaders.length
    && preHeaders.every((header, index) => header === liveHeaders[index]);
  const alignment = sameHeaders ? null : alignSheetColumnsForBoundary_ACU(preBaseSheet, liveBoundarySheet);
  if (alignment && !alignment.reliable) return true;

  // 新增列只要任一行有非空值即视为已有新内容
  if (alignment && alignment.addedLiveColIndices.length > 0) {
    for (const row of liveRows) {
      for (const colIdx of alignment.addedLiveColIndices) {
        if (String(row[colIdx] ?? '').trim() !== '') return true;
      }
    }
  }

  const preCounts = new Map<string, number>();
  for (const row of preRows) {
    const projected = alignment ? [row[0] ?? '', ...alignment.matchedPairs.map(p => row[p.preIndex] ?? '')] : row;
    const key = JSON.stringify(projected);
    preCounts.set(key, (preCounts.get(key) || 0) + 1);
  }
  for (const row of liveRows) {
    const projected = alignment ? [row[0] ?? '', ...alignment.matchedPairs.map(p => row[p.liveIndex] ?? '')] : row;
    const key = JSON.stringify(projected);
    const remaining = preCounts.get(key) || 0;
    if (remaining <= 0) return true;
    preCounts.set(key, remaining - 1);
  }
  return false;
}

function hasPersistedSheetDataArtifactUpToIndex_ACU(
  chat: any[],
  isolationKey: string,
  maxIndex: number,
  sheetKey: string,
): boolean {
  if (!Array.isArray(chat) || maxIndex < 0) return false;
  const limit = Math.min(maxIndex, chat.length - 1);
  for (let index = 0; index <= limit; index += 1) {
    const message = chat[index];
    if (!message || message.is_user) continue;
    const container = readIsolatedDataContainer_ACU(message);
    const tagData = container?.[isolationKey];
    if (!isV2TagData_ACU(tagData)) continue;
    const frame = (tagData as any).storageFrame as TableStorageFrameV2_ACU | undefined;
    if (!frame) continue;
    if (frame.checkpoint?.kind === 'full' && frame.checkpoint.data?.[sheetKey]) {
      return true;
    }
    if (getFrameSheetCheckpointRecords_ACU(frame).some(record => record.checkpoint?.sheetKey === sheetKey)) {
      return true;
    }
    for (const entry of frame.logEntries || []) {
      if (!entry || typeof entry !== 'object') continue;
      const ops = Array.isArray((entry as any).operations) ? (entry as any).operations : [];
      if (ops.some((op: any) => (
        op && typeof op === 'object' && (
          op.sheetKey === sheetKey
          || (op.kind === 'data_replace' && Boolean(op.data?.[sheetKey]))
          || op.kind === 'sql_batch'
          || op.kind === 'table_edit_dsl'
        )
      ))) {
        return true;
      }
      const patches = Array.isArray((entry as any).patches) ? (entry as any).patches : [];
      if (patches.some((patch: any) => patch && typeof patch === 'object' && patch.sheetKey === sheetKey)) {
        return true;
      }
    }
  }
  return false;
}

export interface PreBoundaryCheckpointConflict_ACU {
  sheetKey: string;
  sheetName: string;
  firstPreMessageIndex: number;
  liveBoundaryRowCount: number;
  preBaseRowCount: number;
}

/**
 * 追平/自动填表跨完整存档前预检：
 * 核对每个「在完整存档之前确有待填楼层」的表，其完整存档点上是否已存在相对边界前基底的新增、改动或删除。
 * 注意模板种子行和临时模板垫底不得误判为删除；存档前基底读不出时，存档有行即按已有内容处理。
 */
export async function detectPreBoundaryCheckpointConflicts_ACU(params: {
  chat: any[];
  isolationKey: string;
  originalFullIndex: number;
  firstPreIndexBySheetKey: Readonly<Record<string, number>>;
}): Promise<{
  conflicts: PreBoundaryCheckpointConflict_ACU[];
  preBoundaryBaseBySheet?: Record<string, Sheet_ACU | null>;
}> {
  const sheetKeys = Object.keys(params.firstPreIndexBySheetKey).sort();
  if (!Array.isArray(params.chat) || sheetKeys.length === 0) {
    return { conflicts: [] };
  }
  const fullMessage = params.chat[params.originalFullIndex];
  const fullContainer = fullMessage ? readIsolatedDataContainer_ACU(fullMessage) : null;
  const fullTag = fullContainer?.[params.isolationKey];
  if (!isV2TagData_ACU(fullTag) || (fullTag as any).storageFrame?.checkpoint?.kind !== 'full') {
    // 非真实 V2 full 帧（例如单元测试中的 mock chat）：跳过预检，交由后续边界校验处理。
    return { conflicts: [] };
  }
  const liveStates = await loadTableStatesAtBoundariesFromFramesV2Detailed_ACU(
    params.chat,
    params.isolationKey,
    [params.originalFullIndex],
    { updateRuntimeState: false, compatibilityMode: 'disabled' },
  );
  const liveBoundary = liveStates.get(params.originalFullIndex);
  if (!liveBoundary || liveBoundary.baseKind !== 'full_checkpoint' || !liveBoundary.data) {
    return { conflicts: [] };
  }

  const preReplayByMaxIndex = new Map<number, TableReplayResultV2_ACU | null>();
  const distinctPreMaxIndices = [...new Set(
    sheetKeys.map(sheetKey => params.firstPreIndexBySheetKey[sheetKey] - 1),
  )];
  for (const preBaseMaxIndex of distinctPreMaxIndices) {
    if (preBaseMaxIndex < 0) {
      preReplayByMaxIndex.set(preBaseMaxIndex, null);
      continue;
    }
    try {
      const preReplay = await loadTableStateFromFramesV2Detailed_ACU(
        params.chat,
        params.isolationKey,
        {
          maxMessageIndex: preBaseMaxIndex,
          updateRuntimeState: false,
          allowTemporaryTemplateBaseline: true,
          backgroundFixation: 'skip',
        },
      );
      preReplayByMaxIndex.set(preBaseMaxIndex, preReplay || null);
    } catch {
      preReplayByMaxIndex.set(preBaseMaxIndex, null);
    }
  }

  const conflicts: PreBoundaryCheckpointConflict_ACU[] = [];
  const preBoundaryBaseBySheet: Record<string, Sheet_ACU | null> = {};
  for (const sheetKey of sheetKeys) {
    const firstPreMessageIndex = params.firstPreIndexBySheetKey[sheetKey];
    const preBaseMaxIndex = firstPreMessageIndex - 1;
    const preReplay = preReplayByMaxIndex.get(preBaseMaxIndex) || null;
    const preBaseData = (preReplay?.data as Record<string, any>) || null;
    const hasPersistedPreArtifact = hasPersistedSheetDataArtifactUpToIndex_ACU(
      params.chat,
      params.isolationKey,
      preBaseMaxIndex,
      sheetKey,
    );
    const isTemporaryTemplateFallback = Boolean(
      preReplay
      && (
        preReplay.baseKind === 'temporary_template_baseline'
        || preReplay.compatibilityRepairs?.some(
          repair => repair.sheetKey === sheetKey && repair.kind === 'temporary_sheet_anchor',
        )
      )
      && !hasPersistedPreArtifact,
    );
    const liveBoundarySheet = liveBoundary.data?.[sheetKey];
    let preBaseSheet: Sheet_ACU | null = (
      !isTemporaryTemplateFallback && preBaseData?.[sheetKey] && typeof preBaseData[sheetKey] === 'object'
    )
      ? (JSON.parse(JSON.stringify(preBaseData[sheetKey])) as Sheet_ACU)
      : null;
    // 存档前没有任何持久化记录时：
    // - 存档为空表时保持 preBaseSheet=null（不得把模板种子行误判为删除）；
    // - 存档非空时，以该表的模板种子行作为比对基线（仅含未改动模板种子行不算已有新内容，改动/增删则识别出来）。
    if (!hasPersistedPreArtifact && !preBaseSheet) {
      const liveRows = extractCanonicalSheetDataRows_ACU(liveBoundarySheet);
      if (liveRows.length > 0) {
        preBaseSheet = buildTemplateSeedSheetForBoundary_ACU(sheetKey, params.isolationKey);
      }
    }
    if (hasBoundaryExistingRowsConflict_ACU(preBaseSheet, liveBoundarySheet)) {
      conflicts.push({
        sheetKey,
        sheetName: String((liveBoundarySheet as any)?.name || sheetKey),
        firstPreMessageIndex,
        liveBoundaryRowCount: extractCanonicalSheetDataRows_ACU(liveBoundarySheet).length,
        preBaseRowCount: extractCanonicalSheetDataRows_ACU(preBaseSheet).length,
      });
    } else {
      // 行等价时直接以存档表起步，保留种子行、现有列序和元数据；缺表仍用历史工作视图。
      preBoundaryBaseBySheet[sheetKey] = (liveBoundarySheet as Sheet_ACU | undefined) ?? null;
    }
  }
  return { conflicts, preBoundaryBaseBySheet };
}

export function readOriginalFullFrameFingerprint_ACU(
  chat: any[],
  isolationKey: string,
  originalFullIndex: number,
): string | null {
  const message = chat[originalFullIndex];
  if (!message) return null;
  const container = readIsolatedDataContainer_ACU(message);
  const tagData = container?.[isolationKey];
  if (!isV2TagData_ACU(tagData)) return null;
  const frame = (tagData as any).storageFrame as TableStorageFrameV2_ACU | undefined;
  if (!frame || frame.checkpoint?.kind !== 'full') return null;
  return getOriginalFullFrameFingerprint_ACU(frame);
}

function canonicalSheetFingerprint_ACU(sheet: unknown): string {
  return getTableDataFingerprint_ACU(sheet ?? null);
}

function failBoundary_ACU(
  diagnosticCode: TableFillBoundaryDiagnosticCode_ACU,
  error: string,
): { ok: false; error: string; diagnosticCode: TableFillBoundaryDiagnosticCode_ACU } {
  return { ok: false, error, diagnosticCode };
}

function assertCandidateWriteSurface_ACU(
  liveChat: any[],
  candidateChat: any[],
  isolationKey: string,
  originalFullIndex: number,
  targetSheetKeys: readonly string[],
  manualRefillSessionV1?: ManualRefillSessionStateV1_ACU,
): string | null {
  if (!Array.isArray(liveChat) || !Array.isArray(candidateChat) || liveChat.length !== candidateChat.length) {
    return 'candidate 改变了消息数量';
  }
  const targetSet = new Set(targetSheetKeys);
  const hostReserved = new Set(['TavernDB_ACU_IsolatedData']);
  for (let index = 0; index < liveChat.length; index += 1) {
    const liveMessage = liveChat[index] || {};
    const candidateMessage = candidateChat[index] || {};
    const liveHost: Record<string, unknown> = {};
    const candidateHost: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(liveMessage)) {
      if (!hostReserved.has(key)) liveHost[key] = value;
    }
    for (const [key, value] of Object.entries(candidateMessage)) {
      if (!hostReserved.has(key)) candidateHost[key] = value;
    }
    if (getTableDataFingerprint_ACU(liveHost) !== getTableDataFingerprint_ACU(candidateHost)) {
      return `message[${index}] 宿主字段被改写`;
    }
    const liveIso = (liveMessage as any).TavernDB_ACU_IsolatedData && typeof (liveMessage as any).TavernDB_ACU_IsolatedData === 'object'
      ? (liveMessage as any).TavernDB_ACU_IsolatedData
      : {};
    const candidateIso = (candidateMessage as any).TavernDB_ACU_IsolatedData && typeof (candidateMessage as any).TavernDB_ACU_IsolatedData === 'object'
      ? (candidateMessage as any).TavernDB_ACU_IsolatedData
      : {};
    const isolationKeys = new Set([...Object.keys(liveIso), ...Object.keys(candidateIso)]);
    for (const key of isolationKeys) {
      if (key !== isolationKey) {
        if (getTableDataFingerprint_ACU(liveIso[key] ?? null) !== getTableDataFingerprint_ACU(candidateIso[key] ?? null)) {
          return `message[${index}] 非目标 isolationKey 被改写`;
        }
        continue;
      }
      if (index !== originalFullIndex) {
        if (getTableDataFingerprint_ACU(liveIso[key] ?? null) !== getTableDataFingerprint_ACU(candidateIso[key] ?? null)) {
          return `message[${index}] 目标 isolation 在非根楼层被改写`;
        }
        continue;
      }
      const liveTag = liveIso[key] && typeof liveIso[key] === 'object' ? liveIso[key] : {};
      const candidateTag = candidateIso[key] && typeof candidateIso[key] === 'object' ? candidateIso[key] : {};
      const liveFrame = (liveTag.storageFrame || {}) as TableStorageFrameV2_ACU;
      const candidateFrame = (candidateTag.storageFrame || {}) as TableStorageFrameV2_ACU;
      // 仅允许本次重填明确提交的进度；未传时仍须与原 tag 完全一致。
      const expectedTagRest = { ...liveTag, storageFrame: undefined,
        ...(manualRefillSessionV1 !== undefined ? { manualRefillSessionV1 } : {}) };
      const candidateTagRest = { ...candidateTag, storageFrame: undefined };
      if (getTableDataFingerprint_ACU(expectedTagRest) !== getTableDataFingerprint_ACU(candidateTagRest)) {
        return 'full checkpoint 宿主 tag 元数据被改写';
      }
      if (getTableDataFingerprint_ACU(liveFrame.checkpoint ?? null) !== getTableDataFingerprint_ACU(candidateFrame.checkpoint ?? null)) {
        return 'full checkpoint 本体被改写';
      }
      if (getTableDataFingerprint_ACU(liveFrame.logEntries ?? []) !== getTableDataFingerprint_ACU(candidateFrame.logEntries ?? [])) {
        return 'logEntries 被改写';
      }
      if (getTableDataFingerprint_ACU(liveFrame.headRevision ?? null) !== getTableDataFingerprint_ACU(candidateFrame.headRevision ?? null)) {
        return 'headRevision 被改写';
      }
      const liveFrameRest: Record<string, unknown> = { ...(liveFrame as any) };
      const candidateFrameRest: Record<string, unknown> = { ...(candidateFrame as any) };
      delete liveFrameRest.perSheetCheckpoints;
      delete candidateFrameRest.perSheetCheckpoints;
      delete liveFrameRest.sheetTimelineEvents;
      delete candidateFrameRest.sheetTimelineEvents;
      const nonTargetEvents = (frame: TableStorageFrameV2_ACU) => (frame.sheetTimelineEvents || [])
        .filter(event => !targetSet.has(event.checkpoint.sheetKey));
      if (getTableDataFingerprint_ACU(nonTargetEvents(liveFrame)) !== getTableDataFingerprint_ACU(nonTargetEvents(candidateFrame))) {
        return '非目标 sheetTimelineEvents 被改写';
      }
      delete liveFrameRest.checkpoint;
      delete candidateFrameRest.checkpoint;
      delete liveFrameRest.logEntries;
      delete candidateFrameRest.logEntries;
      delete liveFrameRest.headRevision;
      delete candidateFrameRest.headRevision;
      if (getTableDataFingerprint_ACU(liveFrameRest) !== getTableDataFingerprint_ACU(candidateFrameRest)) {
        return 'storageFrame 其他元数据被改写';
      }
      const livePer = liveFrame.perSheetCheckpoints || {};
      const candidatePer = candidateFrame.perSheetCheckpoints || {};
      const perKeys = new Set([...Object.keys(livePer), ...Object.keys(candidatePer)]);
      for (const sheetKey of perKeys) {
        if (targetSet.has(sheetKey)) continue;
        if (getTableDataFingerprint_ACU((livePer as any)[sheetKey] ?? null) !== getTableDataFingerprint_ACU((candidatePer as any)[sheetKey] ?? null)) {
          return `非目标 perSheetCheckpoints[${sheetKey}] 被改写`;
        }
      }
    }
  }
  return null;
}

function requireNonEmptyString_ACU(value: unknown, field: string): string {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) {
    throw new TableFillBoundaryPlanError_ACU('invalid_input', `跨 full checkpoint 填表规划缺少有效 ${field}。`);
  }
  return normalized;
}

function normalizeStrictlyIncreasingIndices_ACU(indices: readonly number[], field: string): number[] {
  if (!Array.isArray(indices)) {
    throw new TableFillBoundaryPlanError_ACU('invalid_input', `跨 full checkpoint 填表规划的 ${field} 必须是消息索引数组。`);
  }
  const normalized = [...indices];
  for (let index = 0; index < normalized.length; index += 1) {
    const value = normalized[index];
    if (!Number.isInteger(value) || value < 0 || (index > 0 && value <= normalized[index - 1])) {
      throw new TableFillBoundaryPlanError_ACU('invalid_input', `跨 full checkpoint 填表规划的 ${field} 必须为严格递增的非负整数。`);
    }
  }
  return normalized;
}

function normalizeTargetSheetKeys_ACU(targetSheetKeys: readonly string[]): string[] {
  if (!Array.isArray(targetSheetKeys)) {
    throw new TableFillBoundaryPlanError_ACU('invalid_input', '跨 full checkpoint 填表规划的目标表必须是数组。');
  }
  const normalized = [...new Set(targetSheetKeys.map(sheetKey => requireNonEmptyString_ACU(sheetKey, '目标表')))].sort();
  if (!normalized.length) {
    throw new TableFillBoundaryPlanError_ACU('invalid_input', '跨 full checkpoint 填表规划至少需要一个目标表。');
  }
  return normalized;
}

export function planTableFillBoundaryStaging_ACU(input: TableFillBoundaryStagingPlanInput_ACU): TableFillBoundaryStagingPlan_ACU {
  if (!input || typeof input !== 'object') {
    throw new TableFillBoundaryPlanError_ACU('invalid_input', '跨 full checkpoint 填表规划输入无效。');
  }
  if (!['manual_refill', 'auto_fill', 'manual_catch_up'].includes(input.runKind)) {
    throw new TableFillBoundaryPlanError_ACU('invalid_input', '跨 full checkpoint 填表规划的运行类型无效。');
  }

  const runId = requireNonEmptyString_ACU(input.runId, 'runId');
  const chatKey = requireNonEmptyString_ACU(input.chatKey, 'chatKey');
  const isolationKey = typeof input.isolationKey === 'string' ? input.isolationKey : '';
  if (typeof input.isolationKey !== 'string') {
    throw new TableFillBoundaryPlanError_ACU('invalid_input', '跨 full checkpoint 填表规划的 isolationKey 必须是字符串。');
  }
  const templateFingerprint = requireNonEmptyString_ACU(input.templateFingerprint, '模板指纹');
  const targetSheetKeys = normalizeTargetSheetKeys_ACU(input.targetSheetKeys);
  const messageIndices = normalizeStrictlyIncreasingIndices_ACU(input.messageIndices, '待填索引');
  const fullCheckpointIndices = normalizeStrictlyIncreasingIndices_ACU(input.fullCheckpointIndices, 'full checkpoint 索引');

  if (fullCheckpointIndices.length > 1) {
    throw new TableFillBoundaryPlanError_ACU(
      'multiple_full_checkpoints',
      `跨 full checkpoint 填表规划拒绝执行：同一 isolationKey 下存在 ${fullCheckpointIndices.length} 个 full checkpoint（${fullCheckpointIndices.join(', ')}）。`,
    );
  }

  const originalFullIndex = fullCheckpointIndices[0] ?? null;
  const preBoundaryIndices = originalFullIndex === null ? [] : messageIndices.filter(index => index < originalFullIndex);
  const postBoundaryIndices = originalFullIndex === null ? messageIndices : messageIndices.filter(index => index >= originalFullIndex);
  const requiresStaging = preBoundaryIndices.length > 0;
  const scope: TableFillBoundaryStagingScope_ACU = Object.freeze({
    runKind: input.runKind,
    runId,
    chatKey,
    isolationKey,
    originalFullIndex,
    rangeStartMessageIndex: messageIndices[0] ?? null,
    rangeEndMessageIndex: messageIndices.length > 0 ? messageIndices[messageIndices.length - 1] : null,
    targetSheetKeys: Object.freeze([...targetSheetKeys]),
    templateFingerprint,
  });

  return {
    scope,
    preBoundaryIndices,
    postBoundaryIndices,
    requiresStaging,
    phase: requiresStaging ? 'pre_boundary_staging' : 'post_boundary_persisting',
    lastStagedTargetMessageIndex: null,
    stagedBucketCount: 0,
    boundaryCommitted: false,
  };
}

/**
 * 计划 5.2：统一按边界拆分计划。
 *
 * 跨原 full 边界的原 batch（indices 同时含 < originalFullIndex 与 >= originalFullIndex）
 * 必须拆成两个新 batch，并重新计算 messageIndices / first-last / saveTargetIndex /
 * mergeBaseMaxMessageIndex / batch/progress 序号。
 *
 * 每段返回：
 * - indices：该段实际待填楼层（已滤除不在 messageIndices 内的楼层）；
 * - saveTargetIndex：段内最后实际楼层；
 * - mergeBaseMaxMessageIndex：段内首楼 - 1；若段首为原根，则取 max(首楼-1, originalFullIndex)
 *   以便基底覆盖原根；pre 段段首即 rangeStart 时允许 -1（无边界基底，落模板基线）。
 */
export interface BoundarySegment_ACU {
  readonly indices: readonly number[];
  readonly saveTargetIndex: number;
  readonly mergeBaseMaxMessageIndex: number;
  /** P3: when this segment starts at a schema timeline boundary, record the boundary kind. */
  readonly boundaryKind?: TableFillSchemaBoundaryKind_ACU;
}

/**
 * P3: schema timeline boundary kind collected from V2 per-sheet checkpoints
 * and logEntries schema-mutating operations (sheet_schema_migrate / sheet_replace).
 * These are the structural switch points that a catch-up run must isolate.
 */
export type TableFillSchemaBoundaryKind_ACU =
  | 'sheet_introduction'
  | 'sheet_rebase'
  | 'sheet_reveal'
  | 'sheet_hide'
  | 'sheet_schema_migrate'
  | 'sheet_replace';

export interface TableFillSchemaBoundary_ACU {
  readonly index: number;
  readonly kind: TableFillSchemaBoundaryKind_ACU;
}

/**
 * Collects the message indices at which any sheet's schema/visibility timeline
 * becomes active. The result is sorted by index; only one kind is kept per index.
 */
export function collectV2SchemaBoundaryIndices_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
): TableFillSchemaBoundary_ACU[] {
  if (!Array.isArray(chat) || chat.length === 0) return [];
  const knownKinds = new Set<TableFillSchemaBoundaryKind_ACU>([
    'sheet_introduction',
    'sheet_rebase',
    'sheet_reveal',
    'sheet_hide',
  ]);
  const seen = new Map<number, TableFillSchemaBoundaryKind_ACU>();
  for (let i = 0; i < chat.length; i += 1) {
    const container = readIsolatedDataContainer_ACU(chat[i]);
    const tagData = container?.[isolationKey];
    if (!isV2TagData_ACU(tagData)) continue;
    const frame = (tagData as any).storageFrame as TableStorageFrameV2_ACU | undefined;
    if (!frame) continue;
    for (const { checkpoint } of getFrameSheetCheckpointRecords_ACU(frame)) {
      const timeline = checkpoint?.timeline;
      if (!timeline) continue;
      const kind = timeline.kind;
      if (typeof kind !== 'string' || !knownKinds.has(kind as TableFillSchemaBoundaryKind_ACU)) continue;
      if (!seen.has(i)) {
        seen.set(i, kind as TableFillSchemaBoundaryKind_ACU);
      }
    }
    if (!seen.has(i) && Array.isArray(frame.logEntries)) {
      let detectedLogBoundary: TableFillSchemaBoundaryKind_ACU | null = null;
      for (const entry of frame.logEntries) {
        const operations = Array.isArray(entry?.operations) ? entry.operations : [];
        for (const op of operations) {
          if (op?.kind === 'sheet_schema_migrate') {
            detectedLogBoundary = 'sheet_schema_migrate';
            break;
          }
          if (op?.kind === 'sheet_replace' && !detectedLogBoundary) {
            detectedLogBoundary = 'sheet_replace';
          }
        }
        if (detectedLogBoundary === 'sheet_schema_migrate') break;
      }
      if (detectedLogBoundary) {
        seen.set(i, detectedLogBoundary);
      }
    }
  }
  return [...seen.entries()]
    .sort(([left], [right]) => left - right)
    .map(([index, kind]) => ({ index, kind }));
}

/**
 * P3: split a message-index batch at both the formal full checkpoint root and any
 * schema timeline boundary. The legacy splitMessageIndicesAtBoundary_ACU is kept
 * for callers that do not yet supply schema boundaries; this function is the
 * boundary-aware variant used by catch-up planning.
 *
 * Each segment returned by a schema boundary starts at that boundary's index and
 * carries the boundary kind, so later staging can freeze the active structure.
 */
export function splitMessageIndicesAtSchemaBoundaries_ACU(
  messageIndices: readonly number[],
  originalFullIndex: number | null,
  schemaBoundaries: readonly TableFillSchemaBoundary_ACU[] = [],
  fullMessageIndexSet: ReadonlySet<number> = new Set(),
): BoundarySegment_ACU[] {
  const normalized = normalizeStrictlyIncreasingIndices_ACU(messageIndices, '待拆索引');
  if (!normalized.length) return [];
  const normalizedBoundaries = [...schemaBoundaries]
    .filter(boundary => Number.isInteger(boundary.index) && (boundary.index as number) >= 0)
    .sort((left, right) => left.index - right.index);
  if (originalFullIndex === null && normalizedBoundaries.length === 0) {
    const first = normalized[0];
    const last = normalized[normalized.length - 1];
    return [{
      indices: [...normalized],
      saveTargetIndex: last,
      mergeBaseMaxMessageIndex: first - 1,
    }];
  }

  const cutPoints = [...new Set<number>(
    (originalFullIndex === null ? [] : [originalFullIndex])
      .concat(normalizedBoundaries.map(boundary => boundary.index)),
  )].sort((left, right) => left - right);
  const segments: BoundarySegment_ACU[] = [];
  let cursor = 0;
  for (let cutIndex = 0; cutIndex < cutPoints.length; cutIndex += 1) {
    const cut = cutPoints[cutIndex];
    let segmentIndices: number[] = [];
    while (cursor < normalized.length && normalized[cursor] < cut) {
      segmentIndices.push(normalized[cursor]);
      cursor += 1;
    }
    if (segmentIndices.length > 0) {
      const first = segmentIndices[0];
      const last = segmentIndices[segmentIndices.length - 1];
      segments.push({
        indices: segmentIndices,
        saveTargetIndex: last,
        mergeBaseMaxMessageIndex: first - 1,
      });
    }

    const nextCut = cutIndex + 1 < cutPoints.length ? cutPoints[cutIndex + 1] : Number.POSITIVE_INFINITY;
    segmentIndices = [];
    while (cursor < normalized.length && normalized[cursor] < nextCut) {
      segmentIndices.push(normalized[cursor]);
      cursor += 1;
    }
    if (segmentIndices.length > 0) {
      const first = segmentIndices[0];
      const last = segmentIndices[segmentIndices.length - 1];
      let mergeBaseMax = first - 1;
      if (originalFullIndex !== null && first === originalFullIndex && fullMessageIndexSet.has(originalFullIndex)) {
        mergeBaseMax = Math.max(mergeBaseMax, originalFullIndex);
      }
      const boundaryKind = normalizedBoundaries.find(boundary => boundary.index === cut)?.kind;
      // P3: schema timeline 的生效帧本身就是该段的结构源（introduction/rebase/reveal/hide
      // 均在对应楼层的 afterSeq 后改写 active state）。若填充段从边界帧开始，基底必须回放到
      // 该帧，才能带出当时结构，而不是用边界前的旧结构生成增量。
      if (boundaryKind && first === cut) {
        mergeBaseMax = Math.max(mergeBaseMax, cut);
      }
      const segment: BoundarySegment_ACU = {
        indices: segmentIndices,
        saveTargetIndex: last,
        mergeBaseMaxMessageIndex: mergeBaseMax,
        ...(boundaryKind ? { boundaryKind } : {}),
      };
      segments.push(segment);
    }
  }
  if (cursor < normalized.length) {
    const segmentIndices = normalized.slice(cursor);
    const first = segmentIndices[0];
    const last = segmentIndices[segmentIndices.length - 1];
    segments.push({
      indices: segmentIndices,
      saveTargetIndex: last,
      mergeBaseMaxMessageIndex: first - 1,
    });
  }
  return segments;
}

export function splitMessageIndicesAtBoundary_ACU(
  messageIndices: readonly number[],
  originalFullIndex: number | null,
  fullMessageIndexSet: ReadonlySet<number> = new Set(),
): BoundarySegment_ACU[] {
  const normalized = normalizeStrictlyIncreasingIndices_ACU(messageIndices, '待拆索引');
  if (!normalized.length) return [];
  if (originalFullIndex === null) {
    const first = normalized[0];
    const last = normalized[normalized.length - 1];
    return [{
      indices: [...normalized],
      saveTargetIndex: last,
      mergeBaseMaxMessageIndex: first - 1,
    }];
  }

  const segments: BoundarySegment_ACU[] = [];
  const pre = normalized.filter(index => index < originalFullIndex);
  const post = normalized.filter(index => index >= originalFullIndex);
  if (pre.length > 0) {
    segments.push({
      indices: [...pre],
      saveTargetIndex: pre[pre.length - 1],
      mergeBaseMaxMessageIndex: pre[0] - 1,
    });
  }
  if (post.length > 0) {
    const mergeBaseMax = post[0] - 1;
    // 若边界楼层本身在待填集合内且作为正式根，基底必须至少覆盖原根，
    // 防止用边界前空基底覆盖已确认的正式根数据。
    const effectiveMergeBaseMax = fullMessageIndexSet.has(originalFullIndex)
      ? Math.max(mergeBaseMax, originalFullIndex)
      : mergeBaseMax;
    segments.push({
      indices: [...post],
      saveTargetIndex: post[post.length - 1],
      mergeBaseMaxMessageIndex: effectiveMergeBaseMax,
    });
  }
  return segments;
}


export interface TableFillBoundaryCommitSuccess_ACU {
  ok: true;
  boundaryCommitSummary: { selectedSheetKeys: string[]; originalFullCheckpointIndex: number };
  verifiedHeadSnapshot: Record<string, any>;
}

export type TableFillBoundaryCommitResult_ACU =
  | TableFillBoundaryCommitSuccess_ACU
  | { ok: false; error: string; diagnosticCode?: TableFillBoundaryDiagnosticCode_ACU };

/**
 * 跨 full checkpoint 分阶段提交的边界汇合。
 *
 * live/candidate 在同一 cutoff 上比较：
 * - boundary 目标表 == target overlay；非目标表 == liveBoundary
 * - head 非目标表 == liveHead；目标表必须由 candidate 完整 replay 得到，允许原 suffix log 继续生效
 */
function isBoundaryOperationScopeCurrent_ACU(
  expectedChat: unknown[],
  operationScope: ChatOperationScopeSnapshot_ACU,
): boolean {
  const liveChat = getChatArray_ACU();
  return liveChat === expectedChat
    && chatOperationScopeMatches_ACU(operationScope, liveChat, getCurrentIsolationKey_ACU());
}

function isBoundaryOperationChatCurrent_ACU(
  expectedChat: unknown[],
  operationScope: ChatOperationScopeSnapshot_ACU,
): boolean {
  const liveChat = getChatArray_ACU();
  return liveChat === expectedChat
    && chatOperationScopeMatches_ACU(operationScope, liveChat, operationScope.isolationKey);
}

function extractCanonicalRowMapById_ACU(sheet: unknown): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const rows = extractCanonicalSheetDataRows_ACU(sheet);
  for (const row of rows) {
    const rowId = String(row[0] ?? '').trim();
    if (!rowId) continue;
    map.set(rowId, row);
  }
  return map;
}

function getSheetColumnIdentityKeys_ACU(sheet: unknown): string[] | null {
  if (!sheet || typeof sheet !== 'object') return null;
  const content = (sheet as any).content;
  if (!Array.isArray(content) || !Array.isArray(content[0])) return null;
  const headers = content[0].map((cell: unknown) => String(cell ?? '').trim());
  const rawColIds = Array.isArray((sheet as any).columnIds) ? (sheet as any).columnIds : null;
  const keys: string[] = [];
  for (let i = 1; i < headers.length; i += 1) {
    const colId = rawColIds && typeof rawColIds[i] === 'string' ? rawColIds[i].trim() : '';
    keys.push(colId ? `id:${colId}` : `name:${headers[i]}`);
  }
  return keys;
}

function isStagedNewRowPreservedInHead_ACU(
  stagedRow: string[],
  candidateRow: string[],
  overlaySheet: unknown,
  candidateHeadSheet: unknown,
): boolean {
  const overlayKeys = getSheetColumnIdentityKeys_ACU(overlaySheet);
  const headKeys = getSheetColumnIdentityKeys_ACU(candidateHeadSheet);
  if (!overlayKeys || !headKeys) {
    return JSON.stringify(stagedRow) === JSON.stringify(candidateRow);
  }
  if (overlayKeys.length === headKeys.length && overlayKeys.every((k, i) => k === headKeys[i])) {
    return JSON.stringify(stagedRow) === JSON.stringify(candidateRow);
  }
  // 后续楼层若发生加列/调列序等结构变更，按列身份比对共同列的值
  const headIndexByKey = new Map<string, number>();
  const duplicatedHeadKeys = new Set<string>();
  headKeys.forEach((key, idx) => {
    if (headIndexByKey.has(key)) duplicatedHeadKeys.add(key);
    else headIndexByKey.set(key, idx + 1);
  });
  for (let i = 0; i < overlayKeys.length; i += 1) {
    const key = overlayKeys[i];
    if (duplicatedHeadKeys.has(key)) continue;
    const headColIdx = headIndexByKey.get(key);
    if (headColIdx === undefined) continue;
    const stagedVal = stagedRow[i + 1] ?? '';
    const headVal = candidateRow[headColIdx] ?? '';
    if (stagedVal !== headVal) return false;
  }
  return true;
}

/**
 * 最后一道汇合保护：检查本次暂存新增的行（liveBoundary 中不存在的 row_id）
 * 在后续楼层回放后是否被同号新增行覆盖或丢失。
 * 既有行（liveBoundary 中已存在的 row_id）在后续楼层的正常修改和删除不在此检查范围，避免误报。
 */
function findOverwrittenStagedNewRowId_ACU(
  liveBoundarySheet: unknown,
  overlaySheet: unknown,
  liveHeadSheet: unknown,
  candidateHeadSheet: unknown,
): string | null {
  const liveBoundaryRows = extractCanonicalRowMapById_ACU(liveBoundarySheet);
  const overlayRows = extractCanonicalRowMapById_ACU(overlaySheet);
  const liveHeadRows = extractCanonicalRowMapById_ACU(liveHeadSheet);
  const candidateHeadRows = extractCanonicalRowMapById_ACU(candidateHeadSheet);

  for (const [rowId, stagedRow] of overlayRows) {
    if (liveBoundaryRows.has(rowId)) continue;
    // 该 row_id 在汇合前边界不存在，但 liveHead 已存在 -> 后续楼层同号新增，必发生覆盖/丢行
    if (liveHeadRows.has(rowId)) return rowId;
    const candidateRow = candidateHeadRows.get(rowId);
    if (!candidateRow) return rowId;
    if (!isStagedNewRowPreservedInHead_ACU(stagedRow, candidateRow, overlaySheet, candidateHeadSheet)) {
      return rowId;
    }
  }
  return null;
}

export async function commitStagedSheetsAtFullBoundaryAtomic_ACU(
  runId: string,
  options: {
    chatKey?: string;
    isolationKey?: string;
    originalFullIndex: number;
    originalFullFingerprint?: string | null;
    templateFingerprint?: string;
    /** 仅含目标表的 overlay 快照。 */
    stagedSnapshot: Record<string, any>;
    targetSheetKeys: readonly string[];
    manualRefillSessionV1?: ManualRefillSessionStateV1_ACU;
    /** 可选：边界前基底快照；传入时若完整存档点包含基底未见的新增/改动行，拒绝用 sheet_rebase 静默覆盖。 */
    preBoundaryBaseBySheet?: Readonly<Record<string, Sheet_ACU | null>>;
    signal?: AbortSignal;
    chatView?: TableFillChatView_ACU;
  },
): Promise<TableFillBoundaryCommitResult_ACU> {
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const chatKey = options.chatKey ?? currentChatFileIdentifier_ACU;
  const targetSheetKeys = [...options.targetSheetKeys];
  const initialChat = options.chatView?.chat ?? getChatArray_ACU();
  const operationScope = !options.chatView
    ? captureChatOperationScope_ACU(initialChat, isolationKey)
    : null;

  return runTableWriteTransaction_ACU({
    source: 'manual_fill',
    reason: 'commitStagedSheetsAtFullBoundaryAtomic',
    isolationKey,
    writeSet: targetSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey })),
    maintenanceMode: 'exclusive',
  }, async () => {
    if (options.signal?.aborted) throw new DOMException('填表任务已取消。', 'AbortError');
    if (String(currentChatFileIdentifier_ACU || '') !== String(chatKey || '')
      || String(getCurrentIsolationKey_ACU() || '') !== String(isolationKey || '')
      || (operationScope && !isBoundaryOperationScopeCurrent_ACU(initialChat, operationScope))) {
      return failBoundary_ACU('staging_scope_changed', 'boundary commit 复检失败：chatKey 或 isolationKey 已切换。');
    }

    options.chatView?.assertCurrent();
    const chat = options.chatView?.chat ?? getChatArray_ACU();
    const fullIndices: number[] = [];
    for (let index = 0; index < chat.length; index += 1) {
      const message = chat[index];
      const container = readIsolatedDataContainer_ACU(message);
      if (!container) continue;
      const tagData = container[isolationKey];
      if (!isV2TagData_ACU(tagData)) continue;
      const frame = (tagData as any).storageFrame as TableStorageFrameV2_ACU | undefined;
      if (frame?.checkpoint?.kind === 'full') fullIndices.push(index);
    }
    if (fullIndices.length !== 1) {
      return failBoundary_ACU(
        'multiple_full_checkpoints',
        `boundary commit 拒绝执行：同一 isolationKey 下存在 ${fullIndices.length} 个 full checkpoint（${fullIndices.join(', ')}），必须唯一。`,
      );
    }
    if (fullIndices[0] !== options.originalFullIndex) {
      return failBoundary_ACU(
        'full_checkpoint_root_mismatch',
        `boundary commit 原 full 根不匹配：expected=${options.originalFullIndex}, actual=${fullIndices[0]}；拒绝汇合。`,
      );
    }

    const originalMessage = chat[options.originalFullIndex];
    if (!originalMessage) {
      return failBoundary_ACU('full_checkpoint_root_mismatch', `原 full checkpoint 楼层 ${options.originalFullIndex} 不存在，无法汇合。`);
    }
    const originalContainer = readIsolatedDataContainer_ACU(originalMessage) || {};
    if (!isV2TagData_ACU(originalContainer[isolationKey])) {
      return failBoundary_ACU('full_checkpoint_root_mismatch', `原 full checkpoint 楼层 ${options.originalFullIndex} 缺少 V2 数据。`);
    }
    const liveFrame = (originalContainer[isolationKey] as any).storageFrame as TableStorageFrameV2_ACU;
    if (liveFrame?.checkpoint?.kind !== 'full') {
      return failBoundary_ACU('full_checkpoint_root_mismatch', `原 full checkpoint 楼层 ${options.originalFullIndex} 的 frame 缺少正式 full 根。`);
    }
    const liveFingerprint = getOriginalFullFrameFingerprint_ACU(liveFrame);
    if (options.originalFullFingerprint && options.originalFullFingerprint !== liveFingerprint) {
      return failBoundary_ACU(
        'full_checkpoint_fingerprint_mismatch',
        `boundary commit 原 full 根指纹不匹配：runId=${runId}, index=${options.originalFullIndex}。`,
      );
    }

    const overlaySheets = extractTargetOverlaySheets_ACU(options.stagedSnapshot, targetSheetKeys);
    for (const sheetKey of targetSheetKeys) {
      if (!overlaySheets[sheetKey]) {
        return failBoundary_ACU('staging_target_snapshot_missing', `boundary commit 缺少 selected sheet 的 staging 快照：${sheetKey}。`);
      }
    }

    const headIndex = Math.max(0, chat.length - 1);
    let liveBoundary: TableReplayResultV2_ACU | undefined;
    let liveHead: TableReplayResultV2_ACU | undefined;
    try {
      const liveStates = await loadTableStatesAtBoundariesFromFramesV2Detailed_ACU(
        chat,
        isolationKey,
        [options.originalFullIndex, headIndex],
        { updateRuntimeState: false, compatibilityMode: 'disabled' },
      );
      liveBoundary = liveStates.get(options.originalFullIndex);
      liveHead = liveStates.get(headIndex);
      if (!liveBoundary || liveBoundary.baseKind !== 'full_checkpoint' || !liveBoundary.data) {
        return failBoundary_ACU('boundary_replay_mismatch', `boundary commit live boundary replay 未建立正式基底：boundary=${options.originalFullIndex}。`);
      }
      if (liveBoundary.requiresCheckpointConvergence || liveBoundary.compatibilityRepairs?.length) {
        return failBoundary_ACU('candidate_replay_requires_repair', `boundary commit live boundary replay 依赖兼容修复：boundary=${options.originalFullIndex}。`);
      }
      if (!liveHead || liveHead.baseKind !== 'full_checkpoint' || !liveHead.data) {
        return failBoundary_ACU('boundary_replay_mismatch', `boundary commit live head replay 未建立正式基底：boundary=${headIndex}。`);
      }
      if (liveHead.requiresCheckpointConvergence || liveHead.compatibilityRepairs?.length) {
        return failBoundary_ACU('candidate_replay_requires_repair', `boundary commit live head replay 依赖兼容修复：boundary=${headIndex}。`);
      }
    } catch (error: any) {
      return failBoundary_ACU('boundary_replay_mismatch', `boundary commit live replay 验证异常：${error?.message || String(error)}`);
    }

    if (options.preBoundaryBaseBySheet) {
      const conflictingLabels: string[] = [];
      for (const sheetKey of targetSheetKeys) {
        if (!Object.prototype.hasOwnProperty.call(options.preBoundaryBaseBySheet, sheetKey)) continue;
        const preBaseSheet = options.preBoundaryBaseBySheet[sheetKey];
        const liveBoundarySheet = liveBoundary.data?.[sheetKey];
        if (hasBoundaryExistingRowsConflict_ACU(preBaseSheet, liveBoundarySheet)) {
          const sheetName = String((liveBoundarySheet as any)?.name || sheetKey);
          conflictingLabels.push(`「${sheetName}」（${sheetKey}）`);
        }
      }
      if (conflictingLabels.length > 0) {
        return failBoundary_ACU(
          'boundary_existing_rows_conflict',
          `跨完整存档汇合已中止：${conflictingLabels.join('、')}在完整存档楼层（消息 #${options.originalFullIndex}）已存在存档前基底未包含的行数据，直接汇合会覆盖既有行。原数据未改动。`,
        );
      }
    }

    // 手动重填（含续跑）不经过内容预检，仍从清理后的历史结构起步，必要时保留原来的列投影。
    for (const sheetKey of targetSheetKeys) {
      if (options.preBoundaryBaseBySheet?.[sheetKey]) continue;
      const projected = projectOverlaySheetOntoBoundarySchema_ACU(
        overlaySheets[sheetKey],
        liveBoundary.data?.[sheetKey] as Sheet_ACU | undefined,
      );
      if (projected.ok === false) {
        return failBoundary_ACU(
          'boundary_existing_rows_conflict',
          `跨完整存档汇合已取消：${projected.error} 原数据未改动。`,
        );
      }
      overlaySheets[sheetKey] = projected.sheet;
    }

    const originalTagData = JSON.parse(JSON.stringify(originalContainer[isolationKey]));
    if (options.manualRefillSessionV1 !== undefined) {
      const validation = validateManualRefillSessionStateV1_ACU(options.manualRefillSessionV1);
      if (validation.valid === false) return failBoundary_ACU('candidate_write_surface_violation', validation.error);
      originalTagData.manualRefillSessionV1 = JSON.parse(JSON.stringify(validation.session));
    }

    const frame = originalTagData.storageFrame as TableStorageFrameV2_ACU;
    let maxSeq = Math.max(0, ...(frame.logEntries || []).map(entry => Number((entry as any).seq) || 0));
    for (const record of getFrameSheetCheckpointRecords_ACU(frame)) {
      const afterSeq = record.checkpoint?.timeline?.afterSeq;
      if (Number.isInteger(afterSeq) && (afterSeq as number) > maxSeq) maxSeq = afterSeq as number;
    }
    const now = Date.now();
    for (const sheetKey of targetSheetKeys) {
      const sheetCheckpointResult = buildCanonicalSheetCheckpoint_ACU({
        createdAt: now,
        reason: 'manual',
        sheetKey,
        data: overlaySheets[sheetKey],
        event: { filledSheetKeys: [sheetKey], changedSheetKeys: [sheetKey], groupKeys: [] },
        context: { messageIndex: options.originalFullIndex, isolationKey, reason: 'manual' },
      });
      if (!sheetCheckpointResult.checkpoint) {
        return failBoundary_ACU('staging_target_snapshot_missing', `boundary commit 无法构建 selected sheet rebase：${sheetKey}：${sheetCheckpointResult.error}`);
      }
      appendFrameSheetTimelineEvents_ACU(frame, [{
        ...sheetCheckpointResult.checkpoint,
        timeline: {
          kind: 'sheet_rebase',
          activateAtMessageIndex: options.originalFullIndex,
          afterSeq: maxSeq,
        },
      }]);
    }

    const liveChatClone = JSON.parse(JSON.stringify(chat)) as any[];
    const candidateChat = JSON.parse(JSON.stringify(chat)) as any[];
    const candidateOriginalMessage = candidateChat[options.originalFullIndex];
    if (!candidateOriginalMessage) {
      return failBoundary_ACU('full_checkpoint_root_mismatch', `候选聊天缺少原 full 楼层 ${options.originalFullIndex}，无法汇合。`);
    }
    const candidateContainer = readIsolatedDataContainer_ACU(candidateOriginalMessage) || {};
    candidateContainer[isolationKey] = originalTagData;
    candidateOriginalMessage.TavernDB_ACU_IsolatedData = candidateContainer;

    const writeSurfaceError = assertCandidateWriteSurface_ACU(
      liveChatClone,
      candidateChat,
      isolationKey,
      options.originalFullIndex,
      targetSheetKeys,
      options.manualRefillSessionV1,
    );
    if (writeSurfaceError) {
      return failBoundary_ACU('candidate_write_surface_violation', `boundary commit 写入面越权：${writeSurfaceError}。`);
    }

    let candidateHeadData: Record<string, any> | null = null;
    try {
      const candidateStates = await loadTableStatesAtBoundariesFromFramesV2Detailed_ACU(
        candidateChat,
        isolationKey,
        [options.originalFullIndex, headIndex],
        { updateRuntimeState: false, compatibilityMode: 'disabled' },
      );
      const candidateBoundary = candidateStates.get(options.originalFullIndex);
      const candidateHead = candidateStates.get(headIndex);
      if (!candidateBoundary || candidateBoundary.baseKind !== 'full_checkpoint' || !candidateBoundary.data) {
        return failBoundary_ACU('boundary_replay_mismatch', `boundary commit 候选 boundary replay 未建立正式基底：boundary=${options.originalFullIndex}。`);
      }
      if (candidateBoundary.requiresCheckpointConvergence || candidateBoundary.compatibilityRepairs?.length) {
        return failBoundary_ACU('candidate_replay_requires_repair', `boundary commit 候选 boundary replay 依赖兼容修复：boundary=${options.originalFullIndex}。`);
      }
      if (!candidateHead || candidateHead.baseKind !== 'full_checkpoint' || !candidateHead.data) {
        return failBoundary_ACU('boundary_replay_mismatch', `boundary commit 候选 head replay 未建立正式基底：boundary=${headIndex}。`);
      }
      if (candidateHead.requiresCheckpointConvergence || candidateHead.compatibilityRepairs?.length) {
        return failBoundary_ACU('candidate_replay_requires_repair', `boundary commit 候选 head replay 依赖兼容修复：boundary=${headIndex}。`);
      }
      candidateHeadData = candidateHead.data as Record<string, any>;

      const sheetKeys = new Set<string>([
        ...Object.keys(liveBoundary.data || {}),
        ...Object.keys(liveHead.data || {}),
        ...Object.keys(candidateBoundary.data || {}),
        ...Object.keys(candidateHead.data || {}),
        ...targetSheetKeys,
      ].filter(key => key.startsWith('sheet_')));

      for (const sheetKey of sheetKeys) {
        const isTarget = targetSheetKeys.includes(sheetKey);
        if (isTarget) {
          const candidateFingerprint = canonicalSheetFingerprint_ACU(candidateBoundary.data?.[sheetKey]);
          const overlayFingerprint = canonicalSheetFingerprint_ACU(overlaySheets[sheetKey]);
          if (candidateFingerprint !== overlayFingerprint) {
            logWarn_ACU(`[TableFillBoundaryStaging] selected_sheet_boundary_mismatch: runId=${runId}, cutoff=${options.originalFullIndex}, sheetKey=${sheetKey}, overlay=${overlayFingerprint}, candidate=${candidateFingerprint}`);
            return failBoundary_ACU('selected_sheet_boundary_mismatch', `boundary commit 后 selected sheet 边界回放不一致：${sheetKey}。`);
          }
          if (!candidateHead.data?.[sheetKey] || typeof candidateHead.data[sheetKey] !== 'object') {
            return failBoundary_ACU('selected_sheet_boundary_mismatch', `boundary commit 候选 head 缺少目标表：${sheetKey}。`);
          }
          const collidedRowId = findOverwrittenStagedNewRowId_ACU(
            liveBoundary.data?.[sheetKey],
            overlaySheets[sheetKey],
            liveHead.data?.[sheetKey],
            candidateHead.data?.[sheetKey],
          );
          if (collidedRowId !== null) {
            logWarn_ACU(`[TableFillBoundaryStaging] staged_row_id_collision: runId=${runId}, cutoff=${options.originalFullIndex}, head=${headIndex}, sheetKey=${sheetKey}, rowId=${collidedRowId}`);
            return failBoundary_ACU(
              'staged_row_id_collision',
              `boundary commit 检测到暂存新增行与后续楼层撞号被覆盖：${sheetKey}（row_id=${collidedRowId}），已取消汇合，原数据未改动。`,
            );
          }
          continue;
        }
        if (canonicalSheetFingerprint_ACU(candidateBoundary.data?.[sheetKey]) !== canonicalSheetFingerprint_ACU(liveBoundary.data?.[sheetKey])) {
          logWarn_ACU(`[TableFillBoundaryStaging] non_target_boundary_mismatch: runId=${runId}, cutoff=${options.originalFullIndex}, sheetKey=${sheetKey}`);
          return failBoundary_ACU('non_target_boundary_mismatch', `boundary commit 后非目标表边界回放不一致：${sheetKey}。`);
        }
        if (canonicalSheetFingerprint_ACU(candidateHead.data?.[sheetKey]) !== canonicalSheetFingerprint_ACU(liveHead.data?.[sheetKey])) {
          logWarn_ACU(`[TableFillBoundaryStaging] non_target_head_mismatch: runId=${runId}, cutoff=${headIndex}, sheetKey=${sheetKey}`);
          return failBoundary_ACU('non_target_head_mismatch', `boundary commit 后非目标表 head 回放不一致：${sheetKey}。`);
        }
      }
    } catch (error: any) {
      return failBoundary_ACU('boundary_replay_mismatch', `boundary commit 候选 replay 验证异常：${error?.message || String(error)}`);
    }

    if (options.signal?.aborted) throw new DOMException('填表任务已取消。', 'AbortError');
    options.chatView?.assertCurrent();
    if (operationScope && !isBoundaryOperationScopeCurrent_ACU(initialChat, operationScope)) {
      return failBoundary_ACU('staging_scope_changed', 'boundary commit 写入前聊天已切换，已取消写入。');
    }
    const beforeRefs = chat.slice();
    const beforeSnapshot = JSON.parse(JSON.stringify(chat));
    const swipePatches = !options.chatView
      ? planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: beforeSnapshot,
        afterChat: candidateChat,
        isolationKey,
        policy: 'invalidate_only',
        targetIndex: options.originalFullIndex,
      })
      : [];
    try {
      chat.length = 0;
      chat.push(...candidateChat);
      if (swipePatches.length > 0) applyNativeSwipeStatePatches_ACU(chat, swipePatches, operationScope ?? undefined);
      writeMessageIdentity_ACU(candidateOriginalMessage, {
        enabled: settings_ACU.dataIsolationEnabled,
        code: settings_ACU.dataIsolationCode,
      });
      if (!options.chatView) await saveChatToHostStrict_ACU();
    } catch (error: any) {
      if (!operationScope || isBoundaryOperationChatCurrent_ACU(initialChat, operationScope)) {
        chat.length = 0;
        chat.push(...beforeRefs);
        return failBoundary_ACU('boundary_strict_save_failed', `boundary commit 严格保存失败：${error?.message || String(error)}`);
      }
      return failBoundary_ACU(
        'boundary_strict_save_failed',
        `boundary commit 严格保存失败，且期间聊天已切换，未改动当前聊天内存：${error?.message || String(error)}`,
      );
    }
    options.chatView?.onFramesPersisted?.(options.originalFullIndex, [options.originalFullIndex]);
    logDebug_ACU(`[TableFillBoundaryStaging] 已原子汇合：runId=${runId}, originalFull=${options.originalFullIndex}, sheets=${targetSheetKeys.join('、')}。`);
    return {
      ok: true,
      boundaryCommitSummary: {
        selectedSheetKeys: [...targetSheetKeys],
        originalFullCheckpointIndex: options.originalFullIndex,
      },
      verifiedHeadSnapshot: candidateHeadData ? JSON.parse(JSON.stringify(candidateHeadData)) : {},
    };
  });
}

export async function publishVerifiedBoundaryHead_ACU(input: {
  verifiedHeadSnapshot: Record<string, any>;
  chatKey: string;
  isolationKey: string;
}): Promise<{ ok: true } | { ok: false; error: string; diagnosticCode: 'runtime_publish_failed' }> {
  try {
    if (String(currentChatFileIdentifier_ACU || '') !== String(input.chatKey || '')
      || String(getCurrentIsolationKey_ACU() || '') !== String(input.isolationKey || '')) {
      return {
        ok: false,
        error: 'boundary runtime 发布复检失败：chatKey 或 isolationKey 已切换。',
        diagnosticCode: 'runtime_publish_failed',
      };
    }
    const snapshot = JSON.parse(JSON.stringify(input.verifiedHeadSnapshot || {})) as TableDataObject_ACU;
    if (isSqliteMode()) {
      const envelope = createCanonicalSnapshotEnvelope_ACU({
        data: snapshot,
        chatIdentity: String(input.chatKey || ''),
        isolationKey: String(input.isolationKey || ''),
        storageMode: 'sqlite',
        lifecycleEpoch: getRuntimeLifecycleEpoch_ACU(),
        source: 'boundary_commit_head',
      });
      if (!envelope) {
        return { ok: false, error: 'boundary runtime 发布失败：无法构造 verified head envelope。', diagnosticCode: 'runtime_publish_failed' };
      }
      const hydrated = await hydrateStorageProviderFromSnapshot_ACU(envelope);
      if (!hydrated.ok) {
        return {
          ok: false,
          error: `boundary runtime 发布失败：${hydrated.error || hydrated.failureCode || '重新加载未成功'}。持久化聊天仍是权威，请重新加载当前聊天。`,
          diagnosticCode: 'runtime_publish_failed',
        };
      }
    }
    _set_currentJsonTableData_ACU(snapshot);
    return { ok: true };
  } catch (error: any) {
    return {
      ok: false,
      error: `boundary runtime 发布异常：${error?.message || String(error)}。持久化聊天仍是权威，请重新加载当前聊天。`,
      diagnosticCode: 'runtime_publish_failed',
    };
  }
}
