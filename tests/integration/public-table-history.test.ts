import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTableHistoryApi } from '../../src/presentation/bootstrap/api-groups/table-history-api';
import { loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { _set_SillyTavern_API_ACU, SillyTavern_API_ACU } from '../../src/shared/host-api';
import {
    _set_currentJsonTableData_ACU, currentJsonTableData_ACU,
    _set_independentTableStates_ACU, independentTableStates_ACU,
    _set_settings_ACU, settings_ACU,
} from '../../src/service/runtime/state-manager';

const original = {
    host: SillyTavern_API_ACU, tables: currentJsonTableData_ACU,
    independent: independentTableStates_ACU, settings: settings_ACU,
};
const read = (indices: number[]) => createTableHistoryApi().exportTableSnapshotsAtMessages(indices);
const checkpoint = () => ({
    mate: { type: 'acu', version: 1 },
    sheet_inventory: {
        uid: 'inventory', name: 'inventory', orderNo: 0,
        content: [['row_id', 'name', 'rating', 'detail'], ['1', '初始', 1.25, '{"value":1,"$cache":"甲"}']],
        sourceData: { ddl: 'CREATE TABLE inventory (row_id INTEGER PRIMARY KEY, name TEXT, rating REAL CHECK(rating BETWEEN 0 AND 5), detail TEXT);' },
        updateConfig: {}, exportConfig: {},
    },
});
function entry(messageIndex: number, statements: string[]) {
    return {
        seq: 1, entryId: 'public_history_' + messageIndex, createdAt: messageIndex + 2,
        source: 'manual_crud', targetMessageIndex: messageIndex, aiFloor: messageIndex + 1,
        filledSheetKeys: ['sheet_inventory'], changedSheetKeys: ['sheet_inventory'], groupKeys: [],
        operations: [{ kind: 'sql_sheet_batch', sheetKey: 'sheet_inventory', tableName: 'inventory', statements, reason: 'system' }],
    };
}
let chat: any[], saveChat: ReturnType<typeof vi.fn>;
beforeEach(() => {
    chat = [
        { is_user: false, swipe_id: 0, TavernDB_ACU_IsolatedData: { '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: '1:opening',
                checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: checkpoint(),
                    event: { filledSheetKeys: [], changedSheetKeys: [], groupKeys: [] } },
                logEntries: [entry(0, ['UPDATE inventory SET rating = 1.75 WHERE row_id = 1'])],
            },
        } } },
        { is_user: true, mes: 'a message with no frame' },
        { is_user: false, TavernDB_ACU_IsolatedData: { '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: '1:later', logEntries: [entry(2,
                ['UPDATE inventory SET rating = 2.5, detail = json_set(detail,\'$.value\',2) WHERE row_id = 1'])] },
        } } },
    ];
    saveChat = vi.fn();
    _set_SillyTavern_API_ACU({ chat, chatId: 'public-history', characterId: 0, saveChat } as any);
    _set_settings_ACU({ ...original.settings, dataIsolationEnabled: false });
    const current = checkpoint(); current.sheet_inventory.content[1][2] = 4.5;
    _set_currentJsonTableData_ACU(current as any);
    _set_independentTableStates_ACU({ sentinel: { lastUpdatedAiFloor: 99 } });
});
afterEach(() => {
    _set_SillyTavern_API_ACU(original.host);
    _set_currentJsonTableData_ACU(original.tables);
    _set_independentTableStates_ACU(original.independent);
    _set_settings_ACU(original.settings);
});

describe('public history API using real SQLite replay', () => {
    function twoSqlEntries(name: string, key: string, unique: boolean) {
        const opening = chat[0].TavernDB_ACU_IsolatedData[''].storageFrame;
        const sheet = opening.checkpoint.data.sheet_inventory;
        if (unique) sheet.sourceData.ddl = sheet.sourceData.ddl.replace('name TEXT', 'name TEXT UNIQUE');
        sheet.content[1][1] = key;
        opening.logEntries = [entry(0, [`INSERT INTO inventory (row_id, name, rating) VALUES (2, '${name}', 2)`])];
        chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries =
            [entry(2, [`UPDATE inventory SET rating = rating + 1 WHERE name = '${key}'`])];
    }

    it.each([
        ['010', '10', true],
        ['010', '10', false],
        ['1.20', '1.2', false],
        ['A10', '10', true],
    ] as const)('批量读取不改变后续 SQL 的命中行，%s 与 %s，唯一约束=%s', async (name, key, unique) => {
        twoSqlEntries(name, key, unique);
        const before = structuredClone(chat);
        const single = await read([2]);
        expect(single.success).toBe(true);
        const expected = single.snapshots[0].data;
        expect(expected.sheet_inventory.content.slice(1).map((r: any[]) => [r[1], Number(r[2])]))
            .toEqual([[key, 2.25], [name, 2]]);
        for (const indices of [[0, 2], [2, 1, 0]]) {
            const batch = await read(indices);
            expect(batch.success, batch.error).toBe(true);
            expect(batch.snapshots.find((s: any) => s.messageIndex === 2).data).toEqual(expected);
            const first = batch.snapshots.find((s: any) => s.messageIndex === 0);
            expect(Number(first.data.sheet_inventory.content[1][2])).toBe(1.25);
        }
        expect(chat).toEqual(before);
        expect(saveChat).not.toHaveBeenCalled();
    });

    it('观察同楼两笔连续 SQL 时不重新导入，回调多次取得的单表互相独立', async () => {
        twoSqlEntries('010', '10', true);
        const first = chat[0].TavernDB_ACU_IsolatedData[''].storageFrame;
        const later = chat[2].TavernDB_ACU_IsolatedData[''].storageFrame;
        first.logEntries.push({ ...later.logEntries[0], seq: 2, targetMessageIndex: 0, aiFloor: 1 });
        const before = structuredClone(chat);
        const observed: number[] = [];
        const result = await loadTableStateFromFramesV2Detailed_ACU(chat, '', {
            maxMessageIndex: 0, updateRuntimeState: false, compatibilityMode: 'disabled',
            onEntryApplied: async ({ readSheet }) => {
                const copy = await readSheet('sheet_inventory');
                copy!.content[1][1] = 'edited';
                const next = await readSheet('sheet_inventory');
                expect(next!.content[1][1]).toBe('10');
                expect(next!.content[2][1]).toBe('010');
                observed.push(Number(next!.content[1][2]));
            },
        });
        expect(observed).toEqual([1.25, 2.25]);
        expect(result?.metrics).toMatchObject({ sqliteHydrateCount: 1, sqliteMaterializeCount: 1 });
        expect(chat).toEqual(before);
        expect(saveChat).not.toHaveBeenCalled();
    });

    it('同名表只在所读楼层的副本内归并，后面仍能按原键重命名其中一张', async () => {
        const originalData = checkpoint();
        const other = structuredClone(originalData.sheet_inventory);
        other.uid = 'other';
        other.content[1][0] = '2';
        other.sourceData.ddl = other.sourceData.ddl.replace('TABLE inventory', 'TABLE other');
        chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations = [
            { kind: 'data_replace', data: { ...originalData, sheet_other: other } },
        ];
        chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations = [
            { kind: 'meta_update', sheetKey: 'sheet_other', meta: { name: 'other' } },
        ];
        const before = structuredClone(chat);
        const early = await read([0]);
        const late = await read([2]);
        const batch = await read([0, 2]);
        expect(early.snapshots[0].data.sheet_inventory.content).toHaveLength(3);
        expect(late.snapshots[0].data.sheet_inventory.content).toHaveLength(2);
        expect(late.snapshots[0].data.sheet_other.name).toBe('other');
        expect(batch.snapshots).toEqual([early.snapshots[0], late.snapshots[0]]);
        expect(chat).toEqual(before);
        expect(saveChat).not.toHaveBeenCalled();
    });

    it('includes opening SQL, inherits frameless messages, and returns distinct historical states without publishing or saving', async () => {
        const beforeChat = structuredClone(chat), beforeCurrent = structuredClone(currentJsonTableData_ACU);
        const result = await read([2, 0, 1]);
        expect(result.success).toBe(true);
        expect(result.snapshots.map((snapshot: any) => snapshot.messageIndex)).toEqual([2, 0, 1]);
        const rows = result.snapshots.map((snapshot: any) => snapshot.data.sheet_inventory.content[1]);
        expect(rows.map((row: any[]) => Number(row[2]))).toEqual([2.5, 1.75, 1.75]);
        expect(JSON.parse(rows[0][3])).toEqual({ value: 2, $cache: '甲' });
        expect(JSON.parse(rows[1][3])).toEqual({ value: 1, $cache: '甲' });
        expect(chat).toEqual(beforeChat);
        expect(currentJsonTableData_ACU).toEqual(beforeCurrent);
        expect(independentTableStates_ACU).toEqual({ sentinel: { lastUpdatedAiFloor: 99 } });
        expect(saveChat).not.toHaveBeenCalled();
    });

    it('通过生产读取口读取序列化存储，不改写原字段或当前表格', async () => {
        chat[0].TavernDB_ACU_IsolatedData = JSON.stringify(chat[0].TavernDB_ACU_IsolatedData);
        const beforeChat = structuredClone(chat), beforeCurrent = structuredClone(currentJsonTableData_ACU);
        const result = await read([0, 1]);
        expect(result.success).toBe(true);
        expect(result.snapshots.map((snapshot: any) => Number(snapshot.data.sheet_inventory.content[1][2])))
            .toEqual([1.75, 1.75]);
        expect(chat).toEqual(beforeChat);
        expect(currentJsonTableData_ACU).toEqual(beforeCurrent);
        expect(saveChat).not.toHaveBeenCalled();
    });

    it('can read a valid older state even when later SQL is invalid, and preserves failure details when that floor is requested', async () => {
        chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].statements = ['UPDATE inventory SET missing_column = 5'];
        const earlier = await read([0]);
        expect(earlier.success).toBe(true);
        expect(Number(earlier.snapshots[0].data.sheet_inventory.content[1][2])).toBe(1.75);
        const later = await read([2]);
        expect(later).toMatchObject({ success: false, code: 'replay_failed',
            failurePoint: { messageIndex: 2, seq: 1, operationIndex: 0, kind: 'sql_sheet_batch' } });
        expect(saveChat).not.toHaveBeenCalled();
    });

    it('reports an absent V2 checkpoint instead of returning current tables or a fabricated empty snapshot', async () => {
        chat.splice(0, chat.length, { is_user: false });
        expect(await read([0])).toMatchObject({ success: false, code: 'replay_failed' });
        expect(saveChat).not.toHaveBeenCalled();
    });
});
