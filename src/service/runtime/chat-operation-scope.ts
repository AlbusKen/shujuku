/**
 * service/runtime/chat-operation-scope.ts — 跨异步操作（模板切换、手动追平、V2 恢复、桌宠确认）
 * 共用的聊天与隔离作用域快照及一致性校验。
 *
 * 设计要点：
 * 1. 同时记录 getActiveChatStorageIdentity_ACU(chat)（同步读取宿主，无 init.ts 1200ms 延迟）、
 *    currentChatFileIdentifier_ACU 与 getCurrentIsolationKey_ACU()。
 * 2. 不比较 chat[0] 对象引用：commitPreparedV2Recovery_ACU 会用克隆对象替换整个聊天数组元素，
 *    重载也可能更换对象引用，比较引用会误判同一聊天为已切换。
 * 3. 当存储标识从空（''）首次变为有效值时，仅在原先已有首楼消息且首楼固有身份指纹
 *    （is_user / name / send_date / mes，忽略对象引用与 TavernDB_ACU_* 字段）完全一致时
 *    认定为同一新聊天首次落盘获得标识，否则按真正切换聊天拦截。
 */
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { getActiveChatStorageIdentity_ACU } from '../../data/storage/chat-history';
import { currentChatFileIdentifier_ACU, getCurrentIsolationKey_ACU } from './state-manager';

export interface ChatOperationScopeSnapshot_ACU {
  storageIdentity: string;
  chatKey: string;
  isolationKey: string;
  hadFirstMessage: boolean;
  firstMessageFingerprint: string;
}

export function normalizeChatIdentityForMatch_ACU(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (!text || text === 'null' || text === 'unknown_chat_init' || text === 'unknown_chat_source') {
    return '';
  }
  const lastSegment = text.includes('/') || text.includes('\\')
    ? text.split(/[\\/]/).pop() || ''
    : text;
  return lastSegment.replace(/\.jsonl$/, '').replace(/\.json$/, '').trim();
}

function buildFirstMessageFingerprint_ACU(chat: unknown[] | null | undefined): {
  hadFirstMessage: boolean;
  firstMessageFingerprint: string;
} {
  if (!Array.isArray(chat) || chat.length === 0 || !chat[0] || typeof chat[0] !== 'object') {
    return { hadFirstMessage: false, firstMessageFingerprint: '' };
  }
  const first = chat[0] as Record<string, unknown>;
  const fingerprint = [
    first.is_user ? 'u' : 'a',
    String(first.name ?? ''),
    String(first.send_date ?? ''),
    String(first.mes ?? ''),
  ].join('\u0000');
  return { hadFirstMessage: true, firstMessageFingerprint: fingerprint };
}

export function captureChatOperationScope_ACU(
  chatArg?: unknown[] | null,
  isolationKeyArg?: string,
): ChatOperationScopeSnapshot_ACU {
  const rawChat = chatArg !== undefined ? chatArg : getChatArray_ACU();
  const safeChat = Array.isArray(rawChat) ? rawChat : [];
  const { hadFirstMessage, firstMessageFingerprint } = buildFirstMessageFingerprint_ACU(safeChat);
  return {
    storageIdentity: getActiveChatStorageIdentity_ACU(safeChat),
    chatKey: String(currentChatFileIdentifier_ACU || '').trim(),
    isolationKey: isolationKeyArg !== undefined ? isolationKeyArg : getCurrentIsolationKey_ACU(),
    hadFirstMessage,
    firstMessageFingerprint,
  };
}

export function chatOperationScopeMatches_ACU(
  expected: ChatOperationScopeSnapshot_ACU,
  chatArg?: unknown[] | null,
  isolationKeyArg?: string,
): boolean {
  const current = captureChatOperationScope_ACU(chatArg, isolationKeyArg);
  if (current.isolationKey !== expected.isolationKey) return false;

  if (expected.storageIdentity) {
    // 原先已有有效存储标识：任何变化（含变为空）都视为已切换聊天。
    if (current.storageIdentity !== expected.storageIdentity) return false;
    // 无 chatId 宿主（'__host_without_chat_id__'）下仅靠 storageIdentity 无法区分不同聊天，
    // 补比首楼固有指纹（不比较 chat[0] 对象引用），防止 chatKey 延迟窗口内原地复用数组切聊天被漏判。
    if (expected.storageIdentity === '__host_without_chat_id__') {
      if (expected.hadFirstMessage !== current.hadFirstMessage) return false;
      if (expected.hadFirstMessage && current.firstMessageFingerprint !== expected.firstMessageFingerprint) {
        return false;
      }
    }
  } else if (current.storageIdentity) {
    // 原先存储标识为空，当前首次出现有效存储标识（'' -> firstValidId）：
    // 只有原先已存在首楼且首楼固有指纹完全一致，才认定为同一新聊天首次获得有效标识；
    // 否则（空聊天切到已有聊天、或切到首楼不同的其他聊天）全部拦截。
    if (!expected.hadFirstMessage || !current.hadFirstMessage) return false;
    if (current.firstMessageFingerprint !== expected.firstMessageFingerprint) return false;
  } else {
    // 两侧存储标识均为空：首楼存在性与首楼固有指纹必须一致。
    if (expected.hadFirstMessage !== current.hadFirstMessage) return false;
    if (expected.hadFirstMessage && current.firstMessageFingerprint !== expected.firstMessageFingerprint) {
      return false;
    }
  }

  // 文件标识（currentChatFileIdentifier_ACU）：
  // - 原先非空时必须保持一致；
  // - 原先为空、当前首次获得时：仅当宿主提供了 chatId（非 '__host_without_chat_id__'）
  //   且上方已确认属于同一聊天（storageIdentity 一致或 '' -> 首次有效值且首楼指纹一致）才放行；
  //   无 chatId 的宿主环境（'__host_without_chat_id__'）下文件标识从空变非空仍视为切换。
  if (expected.chatKey && current.chatKey !== expected.chatKey) return false;
  if (!expected.chatKey && current.chatKey && expected.storageIdentity === '__host_without_chat_id__') {
    return false;
  }

  return true;
}

/**
 * 判断当前是否仍在同一个聊天中，仅隔离标识发生了变化。
 * 用于在仅切换隔离标识（宿主不触发 CHAT_CHANGED）导致旧加载提前停止后，决定是否需要补一次面向新标识的加载。
 */
export function isSameChatWithChangedIsolation_ACU(
  expected: ChatOperationScopeSnapshot_ACU,
  chatArg?: unknown[] | null,
  isolationKeyArg?: string,
): boolean {
  const current = captureChatOperationScope_ACU(chatArg, isolationKeyArg);
  if (current.isolationKey === expected.isolationKey) return false;
  return chatOperationScopeMatches_ACU(expected, chatArg, expected.isolationKey);
}
