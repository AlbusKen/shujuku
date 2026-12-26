import { rebindCreateTableName_ACU } from '../../../shared/ddl-utils';
import type { TableDataObject_ACU } from '../../../shared/models/table-data';
import { allocateStableSheetKeys_ACU, canonicalizeDisplayName_ACU } from '../../../shared/sheet-identity';
import { findExplicitTableAliasMatches_ACU, indexSheetsByName_ACU, stripConflictingTableAliasesForTemplate_ACU } from '../chat-template-reconciler';
import type { getGlobalTemplateSnapshotForCurrentProfile_ACU } from './chat-scope-template';
import { peekExplicitGlobalGuide_ACU } from './chat-scope-global';

// 只借用协调后指引的身份；结构、参数、种子行始终来自本次读取的全局快照。
// 仅复制匹配会改动的别名容器，不复制表内容，也不回放聊天。
function matchingSheets(data: Record<string, any>) {
    const sheets: TableDataObject_ACU = { mate: data.mate };
    for (const [key, sheet] of Object.entries(data)) {
        if (!key.startsWith('sheet_') || !sheet || typeof sheet !== 'object') continue;
        sheets[key] = { ...sheet, sourceData: { ...sheet.sourceData } };
    }
    stripConflictingTableAliasesForTemplate_ACU(sheets);
    return sheets;
}

export function getEffectiveGlobalTemplateForChat_ACU(
    snapshot: ReturnType<typeof getGlobalTemplateSnapshotForCurrentProfile_ACU>,
    { chat, isolationKey }: { chat?: any[]; isolationKey?: string } = {},
) {
    if (!snapshot?.templateObj) return snapshot;
    const guide = peekExplicitGlobalGuide_ACU(chat, isolationKey)?.data;
    if (!guide || typeof guide !== 'object') return snapshot;
    const baseline = matchingSheets(guide);
    const occupied = new Set(Object.keys(baseline).filter(key => key.startsWith('sheet_')));
    if (!occupied.size) return snapshot;
    const source = snapshot.templateObj;
    const incoming = matchingSheets(source);
    const blockers: string[] = [];
    const current = indexSheetsByName_ACU(baseline, '聊天', blockers);
    const target = indexSheetsByName_ACU(incoming, '模板', blockers);
    if (blockers.length) return snapshot;
    if ([...target].every(([name, entry]) => current.get(name)?.key === entry.key)) return snapshot;

    // 同键同名或唯一当前名先认领；历史别名不能抢走当前名已认领的表。
    const matches = new Map<string, string>();
    const claimed = new Set<string>();
    for (const [name, { key }] of target) {
        const original = current.get(name);
        if (!original) continue;
        // 模板键被另一张表占用时，仅允许协调器支持的交换（占用者也按当前名被认领）。
        if (original.key !== key && occupied.has(key)
            && !target.has(canonicalizeDisplayName_ACU(guide[key].name))) {
            matches.set(key, key);
            claimed.add(key);
            continue;
        }
        matches.set(key, original.key);
        claimed.add(original.key);
    }
    const aliases = new Map<string, string[]>();
    for (const [name, { key, sheet }] of target) {
        if (current.has(name)) continue;
        const candidates = findExplicitTableAliasMatches_ACU(sheet, baseline, claimed);
        if (candidates.some(candidate => candidate.key === key)) {
            matches.set(key, key);
            claimed.add(key);
            continue;
        }
        if (candidates.length !== 1) continue;
        const original = candidates[0].key;
        const owners = aliases.get(original) ?? [];
        owners.push(key);
        aliases.set(original, owners);
    }
    for (const [original, owners] of aliases) {
        if (owners.length === 1 && !claimed.has(original)) matches.set(owners[0], original);
    }

    // 未匹配的新表保留模板键，除非该键已属于聊天中的另一张表。
    const reserved = new Set([...occupied, ...Object.keys(incoming)]);
    const templateObj: TableDataObject_ACU = { mate: source.mate };
    for (const key of Object.keys(source)) {
        const sheet = source[key];
        let resolved = matches.get(key);
        if (!resolved && occupied.has(key)) {
            const allocation = allocateStableSheetKeys_ACU([sheet.name], {
                existing: [...reserved].map(sheetKey => ({ canonicalName: '', sheetKey })),
            });
            if (allocation.diagnostics.length || !allocation.keys[0]) return snapshot;
            resolved = allocation.keys[0];
            reserved.add(resolved);
        }
        if (key.startsWith('sheet_') && Object.prototype.hasOwnProperty.call(templateObj, resolved || key)) return snapshot;
        if (!resolved || resolved === key) {
            templateObj[key] = incoming[key] ?? sheet;
            continue;
        }
        const sourceData = { ...sheet.sourceData };
        if (typeof sourceData.ddl === 'string' && sourceData.ddl.trim()) {
            sourceData.ddl = rebindCreateTableName_ACU(sourceData.ddl, resolved);
        }
        const declared = Array.isArray(sourceData.tableAliases) ? sourceData.tableAliases : [];
        sourceData.tableAliases = [...new Set([...declared, key])].filter(alias => alias !== resolved);
        templateObj[resolved] = { ...sheet, uid: resolved, sourceData };
    }
    stripConflictingTableAliasesForTemplate_ACU(templateObj);
    return { templateObj, templateStr: JSON.stringify(templateObj) };
}
