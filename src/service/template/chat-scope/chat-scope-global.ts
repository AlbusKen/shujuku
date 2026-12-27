import { peekChatSheetGuideContainer_ACU, setChatSheetGuideContainer_ACU } from '../../../data/storage/chat-history';

export const FOLLOW_GLOBAL_REASON_ACU = 'template_scope_follow_global';
export const GLOBAL_SWITCH_REASON_ACU = 'template_scope_global_switch_reconcile';

// 旧版编辑器保存到全局也写 inherit_global，不能据此单独跳过旧历史迁移。
export function isExplicitGlobalGuide_ACU(slot: any): boolean {
    return slot?.templateScopeMode === 'inherit_global'
        && (slot.reason === FOLLOW_GLOBAL_REASON_ACU || slot.reason === GLOBAL_SWITCH_REASON_ACU || slot.reason === 'first_fill');
}

export function markGuideFollowingGlobal_ACU(chat: any[], isolationKey: string, reason: string) {
    const container = peekChatSheetGuideContainer_ACU(chat);
    const tags = container?.tags as Record<string, any> | undefined;
    const slot = tags?.[isolationKey];
    if (!slot) return;
    // 纯开场白的协调只产生临时覆盖，没有表记录；解除覆盖后仍从最新全局首次建表。
    if (slot.reason === 'chat_template_pristine_switch') {
        const remaining = { ...tags };
        delete remaining[isolationKey];
        setChatSheetGuideContainer_ACU(chat, Object.keys(remaining).length ? { ...container, tags: remaining } : null);
        return;
    }
    setChatSheetGuideContainer_ACU(chat, {
        ...container, tags: { ...tags, [isolationKey]: { ...slot, templateScopeMode: 'inherit_global', reason } },
    });
}
