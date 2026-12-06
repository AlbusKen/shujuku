/** 请求内楼层锚点与启动正文快照；正文、对象引用不参与运行结果的定位。 */
export interface AiMessageSnapshot_ACU {
  readonly index: number;
  readonly message: any;
  readonly swipeId: number;
  readonly body: string;
}

export class TableFillTargetStaleError_ACU extends Error {
  readonly code = 'table_fill_target_stale';
  constructor() {
    super('填表目标楼层不存在或已不是 AI 楼层，已拒绝旧请求结果。请重新执行填表。');
    this.name = 'TableFillTargetStaleError';
  }
}

function body_ACU(message: any): string {
  return String(message?.mes ?? message?.message ?? '');
}

function swipeId_ACU(message: any): number {
  return typeof message?.swipe_id === 'number' ? message.swipe_id : 0;
}

/**
 * TauriTavern 冷 swipe：非当前槽在内存中为 null 并带 tt_swipe_cold 标记，
 * 服务器回读与落盘 JSONL 仍是完整正文（TT cold-swipes.js、docs/CurrentState/ChatPayload.md）。
 * 该楼层的物理历史在内存中不完整，不能用于比对或指纹。
 */
export function hasUnloadedHostSwipes_ACU(message: unknown): boolean {
  return !!message && typeof message === 'object' && !!(message as Record<string, unknown>).tt_swipe_cold;
}

export function captureAiMessageSnapshot_ACU(chat: any[], targetIndex: number): AiMessageSnapshot_ACU {
  let index = targetIndex;
  if (index < 0) {
    index = chat.length - 1;
    while (index >= 0 && (!chat[index] || chat[index].is_user)) index--;
  }
  const message = chat[index];
  if (!Number.isInteger(index) || !message || message.is_user) throw new TableFillTargetStaleError_ACU();
  return Object.freeze({ index, message, swipeId: swipeId_ACU(message), body: body_ACU(message) });
}

export function assertAiMessageSnapshotCurrent_ACU(
  chat: any[], snapshot: AiMessageSnapshot_ACU, targetIndex = snapshot.index,
): void {
  const message = chat[snapshot.index];
  if (targetIndex !== snapshot.index || !Number.isInteger(snapshot.index) || snapshot.index < 0 || !message || message.is_user) {
    throw new TableFillTargetStaleError_ACU();
  }
}

export interface TailSwipe_ACU {
  index: number;
  message: any;
  slot: number;
  swipes: string[];
  /** 当前槽正文与 mes 一致且在候选中唯一时才有值；新候选尚未交付时为 null。 */
  body: string | null;
}

/** 末楼 Swipe 不可用于表格切换的原因，仅供诊断日志使用。 */
export type TailSwipeIssue_ACU =
  | 'not_tail' | 'not_ai_message' | 'cold_swipe' | 'missing_swipes' | 'empty_candidate' | 'invalid_slot'
  | 'body_mismatch' | 'duplicate_body';

/** 与 readTailSwipe_ACU 同一判定，额外给出返回 null 或 body 为 null 的原因。 */
export function inspectTailSwipe_ACU(chat: any[], index: unknown): { selection: TailSwipe_ACU | null; issue?: TailSwipeIssue_ACU } {
  if (!Array.isArray(chat) || !Number.isInteger(index) || index !== chat.length - 1) return { selection: null, issue: 'not_tail' };
  const message = chat[index as number];
  if (!message || message.is_user !== false || message.is_system) return { selection: null, issue: 'not_ai_message' };
  if (hasUnloadedHostSwipes_ACU(message)) return { selection: null, issue: 'cold_swipe' };
  const { swipe_id: slot, swipes } = message;
  if (!Array.isArray(swipes) || !swipes.length) return { selection: null, issue: 'missing_swipes' };
  if (!swipes.every(value => typeof value === 'string' && value.trim())) return { selection: null, issue: 'empty_candidate' };
  if (!Number.isInteger(slot) || slot < 0 || slot > swipes.length) return { selection: null, issue: 'invalid_slot' };
  const candidate = swipes[slot];
  const body = typeof candidate === 'string' && candidate === body_ACU(message)
    && swipes.indexOf(candidate) === swipes.lastIndexOf(candidate) ? candidate : null;
  const selection: TailSwipe_ACU = {
    index: index as number,
    message,
    slot: slot as number,
    swipes: swipes as string[],
    body,
  };
  if (body !== null || slot === swipes.length) return { selection };
  return { selection, issue: candidate === body_ACU(message) ? 'duplicate_body' : 'body_mismatch' };
}

/** 酒馆原生 Swipe 先把下标指向末尾之外，正文交付后才有新候选。 */
export function readTailSwipe_ACU(chat: any[], index: unknown): TailSwipe_ACU | null {
  return inspectTailSwipe_ACU(chat, index).selection;
}
