import { getChatArray_ACU } from '../../../data/gateways/chat-gateway';
import { peekChatSheetGuideContainer_ACU, setChatSheetGuideContainer_ACU } from '../../../data/storage/chat-history';
import { getCurrentIsolationKey_ACU } from '../../runtime/state-manager';

export const FOLLOW_GLOBAL_REASON_ACU = 'template_scope_follow_global';
export const GLOBAL_SWITCH_REASON_ACU = 'template_scope_global_switch_reconcile';

// 旧版编辑器保存到全局也写 inherit_global，不能据此单独跳过旧历史迁移。
export function isExplicitGlobalGuide_ACU(slot: any): boolean {
    return slot?.templateScopeMode === 'inherit_global'
        && (slot.reason === FOLLOW_GLOBAL_REASON_ACU || slot.reason === GLOBAL_SWITCH_REASON_ACU);
}

export function peekExplicitGlobalGuide_ACU(chat = getChatArray_ACU(), isolationKey = getCurrentIsolationKey_ACU()) {
    if (!chat?.length) return null;
    const tags = peekChatSheetGuideContainer_ACU(chat)?.tags as Record<string, any> | undefined;
    const slot = tags?.[isolationKey];
    return isExplicitGlobalGuide_ACU(slot) ? slot : null;
}

export function markGuideFollowingGlobal_ACU(chat: any[], isolationKey: string, reason: string) {
    const container = peekChatSheetGuideContainer_ACU(chat);
    const tags = container?.tags as Record<string, any> | undefined;
    const slot = tags?.[isolationKey];
    if (!slot) return;
    setChatSheetGuideContainer_ACU(chat, {
        ...container, tags: { ...tags, [isolationKey]: { ...slot, templateScopeMode: 'inherit_global', reason } },
    });
}
