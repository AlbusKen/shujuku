import { CHAT_SHEET_GUIDE_SEED_ROWS_FIELD_ACU, peekChatSheetGuideContainer_ACU } from '../../../data/storage/chat-history';
import { getChatArray_ACU } from '../../../data/gateways/chat-gateway';
import { getCurrentIsolationKey_ACU } from '../../runtime/state-manager';
import type { getGlobalTemplateSnapshotForCurrentProfile_ACU } from './chat-scope-template';

// peek 已返回与聊天隔离的容器副本。指导表只有表头；模板消费者从 content 取种子行。
export function getEffectiveGlobalTemplateForChat_ACU(
    snapshot: ReturnType<typeof getGlobalTemplateSnapshotForCurrentProfile_ACU>,
    { chat = getChatArray_ACU(), isolationKey = getCurrentIsolationKey_ACU() }: { chat?: any[]; isolationKey?: string } = {},
) {
    if (!chat?.length) return snapshot;
    const tags = peekChatSheetGuideContainer_ACU(chat)?.tags as Record<string, any> | undefined;
    const templateObj = tags?.[isolationKey]?.data;
    if (!templateObj || !Object.keys(templateObj).some(key => key.startsWith('sheet_'))) return snapshot;
    for (const key of Object.keys(templateObj)) {
        if (!key.startsWith('sheet_')) continue;
        const sheet = templateObj[key];
        const seeds = sheet[CHAT_SHEET_GUIDE_SEED_ROWS_FIELD_ACU] ?? sheet._seedRows;
        if (Array.isArray(seeds)) sheet.content = [sheet.content[0], ...seeds];
    }
    return { templateObj, templateStr: JSON.stringify(templateObj) };
}
