import { describe, expect, it } from 'vitest';
import { SqliteEngine } from '../../../src/data/sqlite/sqlite-engine';
import { SyncBridge } from '../../../src/data/sqlite/sync-bridge';
import { generateParameterizedInserts } from '../../../src/data/sqlite/schema-mapper';
import { loadTableStateFromFramesV2Detailed_ACU, clearLiveReplayCache_ACU } from '../../../src/service/table/storage-frame-v2-replay';
import { previewSqliteTextHydrationUpgrade_ACU } from '../../../src/service/table/sqlite-text-hydration-upgrade';
import type { TableDataObject_ACU } from '../../../src/shared/models/table-data';

function makeInventorySnapshot(
  rows: (string | null)[][],
  options: { uniqueCode?: boolean; preserveText?: boolean } = {},
): TableDataObject_ACU {
  const codeType = options.uniqueCode ? 'TEXT UNIQUE' : 'TEXT';
  return {
    mate: {
      type: 'chatSheets',
      version: 1,
      updateConfigUiSentinel: -1,
      globalInjectionConfig: {
        readableEntryPlacement: { position: 'before_character_definition', depth: 2, order: 99981 },
        wrapperPlacement: { position: 'before_character_definition', depth: 2, order: 99980 },
      },
      ...(options.preserveText ? { sqliteTextHydrationMode: 'preserve_text' as const } : {}),
    },
    sheet_inventory: {
      uid: 'sheet_inventory',
      name: 'inventory',
      orderNo: 0,
      content: [
        ['row_id', '编号', '数量', '评分'],
        ...rows,
      ],
      sourceData: {
        ddl: `CREATE TABLE inventory (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  code ${codeType}, -- 编号\n  qty INTEGER, -- 数量\n  rating REAL -- 评分\n);`,
      },
      updateConfig: { uiSentinel: -1, contextDepth: 0, updateFrequency: 1, batchSize: 1, skipFloors: 0 },
      exportConfig: { enabled: false, splitByRow: false, entryName: '', entryType: 'constant', keywords: '', preventRecursion: true, injectionTemplate: '', extraIndexEnabled: false, extraIndexEntryName: '', extraIndexColumns: [], extraIndexColumnModes: {}, extraIndexInjectionTemplate: '' },
    },
  };
}

function makeChatWithFrame(checkpointData: TableDataObject_ACU, sqlPerMessage: Array<{ messageIndex: number; sql: string[]; params?: any[][] }>) {
  const chat: any[] = [];
  const maxIdx = Math.max(0, ...sqlPerMessage.map((item) => item.messageIndex));
  for (let i = 0; i <= maxIdx; i += 1) {
    const matched = sqlPerMessage.find((item) => item.messageIndex === i);
    const frame: any = {
      version: 2,
      logEntries: matched
        ? [
            {
              seq: 1,
              entryId: `e_${i}`,
              createdAt: 100 + i,
              source: 'auto_fill',
              targetMessageIndex: i,
              aiFloor: i + 1,
              filledSheetKeys: ['sheet_inventory'],
              changedSheetKeys: ['sheet_inventory'],
              groupKeys: [],
              operations: [
                {
                  kind: 'sql_sheet_batch',
                  sheetKey: 'sheet_inventory',
                  tableName: 'inventory',
                  statements: matched.sql,
                  ...(matched.params ? { params: matched.params } : {}),
                  reason: 'system',
                },
              ],
            },
          ]
        : [],
    };
    if (i === 0) {
      frame.checkpoint = {
        kind: 'full',
        createdAt: 10,
        reason: 'init',
        data: structuredClone(checkpointData),
      };
    }
    chat.push({
      is_user: false,
      mes: `msg-${i}`,
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: frame,
        },
      },
    });
  }
  return chat;
}

describe('Issue #95: SQLite 快照加载 TEXT 原文保留与旧档兼容', () => {
  it('generateParameterizedInserts 生成参数化绑定并保留前导/尾随零与 NULL', () => {
    const snap = makeInventorySnapshot([
      ['1', '010', '2', '1.20'],
      ['2', null, '5', '0.5'],
    ], { preserveText: true });
    const items = generateParameterizedInserts(snap.sheet_inventory as any, 'inventory');
    expect(items).toEqual([
      {
        sql: 'INSERT INTO inventory (row_id, code, qty, rating) VALUES (?, ?, ?, ?);',
        params: ['1', '010', '2', '1.20'],
      },
      {
        sql: 'INSERT INTO inventory (row_id, code, qty, rating) VALUES (?, ?, ?, ?);',
        params: ['2', null, '5', '0.5'],
      },
    ]);
  });

  it('新聊天（preserve_text）保留 TEXT 前导零，010 与 10 在 UNIQUE 约束下可共存，且 INTEGER/REAL 亲和性保持数值类型', async () => {
    const engine = new SqliteEngine();
    await engine.init();
    try {
      const bridge = new SyncBridge(engine);
      const snap = makeInventorySnapshot([
        ['1', '010', '2', '1.25'],
        ['2', '10', '5', '3.5'],
      ], { uniqueCode: true, preserveText: true });

      bridge.loadFromTableData(snap, { strict: true });

      const tableNames = engine.getTableNames();
      expect(tableNames).toEqual(['inventory']);
      const query = engine.query('SELECT row_id, typeof(row_id), code, typeof(code), qty, typeof(qty), rating, typeof(rating) FROM inventory ORDER BY row_id;');
      expect(query.values).toEqual([
        [1, 'integer', '010', 'text', 2, 'integer', 1.25, 'real'],
        [2, 'integer', '10', 'text', 5, 'integer', 3.5, 'real'],
      ]);

      // 真正重复的 '010' 仍被 UNIQUE 拒绝
      expect(() => engine.run("INSERT INTO inventory (row_id, code, qty, rating) VALUES (3, '010', 1, 1);")).toThrow(/UNIQUE/i);
    } finally {
      engine.dispose();
    }
  });

  it('新聊天（preserve_text）分两轮重装表写入与连续回放结果完全一致', async () => {
    const initial = makeInventorySnapshot([['1', '10', '2', '1.0']], { preserveText: true });
    // 第 1 轮：从快照加载并插入 '010'，再导出为第 1 轮快照
    const engine1 = new SqliteEngine();
    await engine1.init();
    let afterTurn1: TableDataObject_ACU;
    try {
      const bridge1 = new SyncBridge(engine1);
      bridge1.loadFromTableData(initial, { strict: true });
      engine1.run("INSERT INTO inventory (row_id, code, qty, rating) VALUES (2, '010', 9, 2.0);");
      afterTurn1 = bridge1.exportToTableData(initial.mate, { strict: true });
    } finally {
      engine1.dispose();
    }
    expect(afterTurn1.mate.sqliteTextHydrationMode).toBe('preserve_text');
    expect((afterTurn1.sheet_inventory as any).content[2][1]).toBe('010');

    // 第 2 轮：从第 1 轮快照重新加载并执行 WHERE code = '10'
    const engine2 = new SqliteEngine();
    await engine2.init();
    let afterTurn2: TableDataObject_ACU;
    try {
      const bridge2 = new SyncBridge(engine2);
      bridge2.loadFromTableData(afterTurn1, { strict: true });
      const res = engine2.run("UPDATE inventory SET qty = qty + 1 WHERE code = '10';");
      expect(res.changes).toBe(1);
      afterTurn2 = bridge2.exportToTableData(afterTurn1.mate, { strict: true });
    } finally {
      engine2.dispose();
    }
    expect((afterTurn2.sheet_inventory as any).content.slice(1).map((r: any[]) => [r[1], r[2]])).toEqual([
      ['10', '3'],
      ['010', '9'],
    ]);
  });

  it('旧聊天（无 sqliteTextHydrationMode）保持原版回放结果，且预检可精准报告差异并拒绝静默改写原档', async () => {
    clearLiveReplayCache_ACU();
    const legacySnap = makeInventorySnapshot([['1', '010', '2', '1.0']], { preserveText: false });
    const chat = makeChatWithFrame(legacySnap, [
      { messageIndex: 1, sql: ["UPDATE inventory SET qty = qty + 1 WHERE code = '10';"] },
    ]);
    const before = structuredClone(chat);

    // 旧聊天按原规则回放：'010' 装表后变成 '10'，旧 SQL 命中 qty=3
    const legacyReplay = await loadTableStateFromFramesV2Detailed_ACU(chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect((legacyReplay?.data.sheet_inventory as any).content[1][2]).toBe('3');

    // 预检在副本中对比 legacy vs preserve_text，精准发现差异且不修改原 chat
    const preview = await previewSqliteTextHydrationUpgrade_ACU(chat, '');
    expect(preview.status).toBe('diff_detected');
    expect(preview.currentMode).toBe('legacy_numeric_literal');
    expect(preview.canSafelyUpgrade).toBe(false);
    expect(preview.diffs.some((d) => d.columnName === '数量' && d.legacyValue === '3' && d.preserveValue === '2')).toBe(true);
    expect(preview.diffs.some((d) => d.columnName === '编号' && d.legacyValue === '10' && d.preserveValue === '010')).toBe(true);
    expect(chat).toEqual(before);
  });

  it('无差异的旧聊天预检返回 ready（canSafelyUpgrade=true）', async () => {
    clearLiveReplayCache_ACU();
    const legacySnap = makeInventorySnapshot([['1', '编号10', '2', '1.0']], { preserveText: false });
    const chat = makeChatWithFrame(legacySnap, [
      { messageIndex: 1, sql: ["UPDATE inventory SET qty = qty + 1 WHERE code = '编号10';"] },
    ]);

    const preview = await previewSqliteTextHydrationUpgrade_ACU(chat, '');
    expect(preview.status).toBe('ready');
    expect(preview.canSafelyUpgrade).toBe(true);
    expect(preview.diffs).toEqual([]);
  });

  it('已升级聊天预检返回 already_upgraded；遗留快照含 010/10 唯一冲突在 preserve_text 下不再报错且新旧对比清晰', async () => {
    clearLiveReplayCache_ACU();
    const alreadySnap = makeInventorySnapshot([['1', '010', '2', '1.0']], { uniqueCode: true, preserveText: true });
    const upgradedChat = makeChatWithFrame(alreadySnap, []);
    const upgradedPreview = await previewSqliteTextHydrationUpgrade_ACU(upgradedChat, '');
    expect(upgradedPreview.status).toBe('already_upgraded');
    expect(upgradedPreview.currentMode).toBe('preserve_text');
    expect(upgradedPreview.canSafelyUpgrade).toBe(false);
  });
});
