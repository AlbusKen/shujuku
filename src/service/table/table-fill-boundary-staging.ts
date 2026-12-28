import { readIsolatedDataContainer_ACU } from '../../data/repositories/chat-message-data-repo';
import type { Sheet_ACU } from '../../shared/models/table-data';
import { isV2TagData_ACU } from './storage-strategy-resolver';
import type { TableStorageFrameV2_ACU } from './storage-frame-v2-types';
import { getFrameSheetCheckpointRecords_ACU } from './storage-frame-v2-sheet-events';

export class TableFillBoundaryPlanError_ACU extends Error {
  constructor(
    readonly code: 'invalid_input' | 'multiple_full_checkpoints',
    message: string,
  ) {
    super(message);
    this.name = 'TableFillBoundaryPlanError_ACU';
  }
}

/**
 * 目标表 overlay：staging 的唯一权威状态。
 * sheets 只能包含 targetSheetKeys；非目标表、mate 和整库 runtime 不得进入。
 */
export interface TableFillTargetOverlay_ACU {
  readonly targetSheetKeys: readonly string[];
  readonly preBoundaryBaseBySheet?: Readonly<Record<string, Sheet_ACU | null>>;
  sheets: Record<string, Sheet_ACU>;
  lastTargetMessageIndex: number | null;
  lastLogicalTarget?: import('../zero-layer/timeline').ZeroLayerFloorRef_ACU & { kind: 'logical' };
  stagedBucketCount: number;
}

/**
 * 共享 stage-only runner 的运行时上下文。
 * overlay 是唯一权威 staging 状态。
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
