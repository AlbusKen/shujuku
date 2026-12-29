/** Node 26: node tests/fixtures/hybrid-algo-recall/tianqi-replay.ts <天启预报.jsonl> */
import { createReadStream } from 'node:fs';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import initSqlJs from 'sql.js';

const SHEET = 'sheet_ji_yao_biao';
type Sheet = { name: string; content: string[][] };
type Operation =
  | { kind: 'data_replace'; data: Record<string, Sheet> }
  | { kind: 'sql_sheet_batch'; sheetKey: string; statements: string[]; params?: string[][] };
interface Frame {
  logEntries: { operations: Operation[] }[];
  perSheetCheckpoints?: Record<string, { data: Sheet }>;
  checkpoint?: { data: Record<string, Sheet> };
}
interface Message {
  is_user: boolean;
  mes: string;
  TavernDB_ACU_IsolatedData?: Record<string, { storageFrame?: Frame }>;
}

export interface TianqiFloor_ACU {
  floor: number;
  /** 可直接传给 formatChronicleIndexForLlmRecall_ACU；由它投影时间跨度、概览、编码。 */
  $5: Record<string, Sheet>;
  $7: string;
  /** AI 楼层没有当前用户输入。 */
  $8: string;
}

function cleanStory(text: string): string {
  return text
    .replace(/<(thinking|UpdateVariable|roleplay_options)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    // 有两楼在正文中另有孤立的 </thinking>，不能从开头贪婪删到最后一个闭合符。
    .replace(/<\/?Interleaving\b[^>]*>|<\/(?:thinking|UpdateVariable|roleplay_options)>/gi, '')
    .trim();
}

function checkCells(floor: number, kind: string, actual: Sheet, expected: Sheet) {
  if (actual.content.length !== expected.content.length) throw new Error(`${floor} ${kind}: 行数不一致`);
  let cells = 0;
  expected.content.forEach((row, i) => {
    if (actual.content[i].length !== row.length) throw new Error(`${floor} ${kind}: 第 ${i} 行列数不一致`);
    row.forEach((value, j) => {
      if (actual.content[i][j] !== value) throw new Error(`${floor} ${kind}: [${i},${j}] 不一致`);
      cells++;
    });
  });
  console.log(`${kind} ${floor}: ${expected.content.length - 1} 行，含表头 ${cells}/${cells} 格一致`);
}

type ReplayFloor = TianqiFloor_ACU & { latestLayer: string[] };

function changedCodes(before: Sheet | undefined, after: Sheet | undefined): string[] {
  if (!after || before === after) return [];
  const previous = new Map(before?.content.slice(1).map(row => [row[5], row]));
  return after.content.slice(1).filter(row => {
    const old = previous.get(row[5]);
    // row_id 是存储标识，不属于纪要内容。
    return !old || row.some((cell, i) => i > 0 && cell !== old[i]);
  }).map(row => row[5]);
}

/** 按楼号索引；相邻未变的表共享只读快照。仅适用于本存档的单隔离域、旧版 SQL 增量。 */
export async function replayTianqi_ACU(path: string): Promise<ReplayFloor[]> {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  const floors: ReplayFloor[] = [];
  let story = '';
  let latestLayer: string[] = [];
  let tables: Record<string, Sheet> = {};
  let checkpoints = 0;
  let statements = 0;
  const stream = createReadStream(path, { encoding: 'utf8' });
  try {
    // 日志用运行时表名 jiyaobiao，并非 sourceData.ddl 中的 chronicle。
    db.run(`CREATE TABLE jiyaobiao (row_id INTEGER PRIMARY KEY, time_span TEXT, location TEXT,
      chronicle_text TEXT, summary TEXT, code_index TEXT UNIQUE)`);
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      const message: Message = JSON.parse(line);
      if ('chat_metadata' in message) continue;
      const floor = floors.length;
      const input = message.is_user ? /<本轮用户输入>([\s\S]*?)<\/本轮用户输入>/.exec(message.mes)?.[1].trim() : '';
      if (message.is_user && !input) throw new Error(`${floor}: 用户输入未解包`);
      // 不按 is_system 过滤，不读 qrf_plot、历史 recall 或候选 swipe。
      floors.push({ floor, $5: tables, $7: story, $8: input, latestLayer });
      const before = tables[SHEET];

      for (const { storageFrame: frame } of Object.values(message.TavernDB_ACU_IsolatedData ?? {})) {
        if (!frame) continue;
        let sheet = tables[SHEET];
        let changed = false;
        for (const entry of frame.logEntries) {
          for (const op of entry.operations) {
            if (op.kind === 'data_replace') {
              // 降级的整库替换是写操作，可能带来无独立 SQL 日志的新增行。
              sheet = op.data[SHEET];
              db.run('DELETE FROM jiyaobiao');
              for (const row of sheet.content.slice(1)) db.run('INSERT INTO jiyaobiao VALUES (?,?,?,?,?,?)', row);
            } else if (op.sheetKey === SHEET) {
              if (op.kind !== 'sql_sheet_batch') throw new Error(`${floor}: 未知纪要增量`);
              op.statements.forEach((sql, j) => {
                db.run(sql, op.params?.[j] ?? []);
                statements++;
              });
            } else continue;
            changed = true;
          }
        }
        if (changed) {
          const rows = db.exec('SELECT * FROM jiyaobiao ORDER BY row_id')[0]?.values ?? [];
          const content = [sheet.content[0], ...rows.map(row => row.map(String))];
          tables = { [SHEET]: { name: sheet.name, content } };
        }
        // 检查点只作独立断言，不覆盖 SQL 回放结果。
        const perSheet = frame.perSheetCheckpoints?.[SHEET];
        if (perSheet) {
          checkCells(floor, '单表', tables[SHEET], perSheet.data);
          checkpoints++;
        }
        if (frame.checkpoint) checkCells(floor, '全库', tables[SHEET], frame.checkpoint.data[SHEET]);
      }
      // 与 $7 同步推进；该 AI 消息未写纪要时必须清空，不能沿用上次提交。
      if (!message.is_user) {
        story = cleanStory(message.mes);
        latestLayer = changedCodes(before, tables[SHEET]);
      }
    }
  } finally {
    stream.destroy();
    db.close();
  }
  if (floors.length !== 615 || checkpoints !== 5) throw new Error(`存档不完整：${floors.length} 楼、${checkpoints} 个单表检查点`);
  console.log(`回放 0~${floors.length - 1}，SQL ${statements} 条，单表 ${checkpoints} 个检查点通过`);
  return floors;
}

function rowCount(item: TianqiFloor_ACU) {
  return item.$5[SHEET].content.length - 1;
}

// 远期候选：当前输入或前文提及至少 20 行前的四字片段，且近 20 行中未再出现。
function distantScore(item: TianqiFloor_ACU) {
  const rows = item.$5[SHEET].content.slice(1);
  const grams = (text: string) => new Set(Array.from(text.matchAll(/(?=([\p{Script=Han}]{4}))/gu), m => m[1]));
  const query = grams(`${item.$8}\n${item.$7}`);
  let score = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    for (const gram of grams(rows[i][3])) {
      if (query.delete(gram) && rows.length - i > 20) score += item.$8.includes(gram) ? 3 : 1;
    }
  }
  return score;
}

/** 固定口径抽样，不用历史召回结果筛题；分组是抽样代理，不是参照答案。 */
export function sampleTianqi_ACU(floors: TianqiFloor_ACU[], groups?: Map<number, string>) {
  const candidates = floors.filter(item => item.$8 && item.floor !== 512 && rowCount(item) >= 20);
  const old = candidates.filter(item => /想起|记得|还记|回忆|往事|当年|当初|上次|那次|那天|说过|提过/.test(item.$8));
  const distant = candidates.filter(item => !old.includes(item) && rowCount(item) > 20)
    .map(item => ({ item, score: distantScore(item) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.item.floor - b.item.floor)
    .slice(0, 20).map(({ item }) => item);
  const selected = new Set([...old, ...distant]);
  const late = candidates.filter(item => !selected.has(item) && rowCount(item) >= 50);
  const count = 80 - selected.size;
  for (let i = 0; i < count; i++) selected.add(late[Math.floor((i + 0.5) * late.length / count)]);
  const sample = [...selected].sort((a, b) => a.floor - b.floor);
  if (groups) for (const item of sample) groups.set(item.floor, old.includes(item) ? '旧事' : distant.includes(item) ? '远期' : '补足');
  console.log(`旧事线索 ${old.length}，另选远期 ${distant.length}，按时间均匀补足 ${count}，合计 ${sample.length}，其中 ≥50 行 ${sample.filter(item => rowCount(item) >= 50).length}`);
  console.log('楼号:', sample.map(item => item.floor).join(','));
  return sample;
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path) throw new Error('请指定天启预报 jsonl 路径');
  const floors = await replayTianqi_ACU(path);
  const groups = new Map<number, string>();
  const sample = sampleTianqi_ACU(floors, groups);
  const dir = new URL('../../../.limcode/tmp/', import.meta.url);
  await mkdir(dir, { recursive: true });
  const sampleFile = new URL('tianqi-sample.json', dir);
  const frozen = JSON.stringify(sample.map(({ floor, $5, $7, $8 }) => ({ floor, $5, $7, $8 })), null, 2);
  if (!existsSync(sampleFile)) await writeFile(sampleFile, frozen, { flag: 'wx' });
  else if (await readFile(sampleFile, 'utf8') !== frozen) throw Error('回放与冻结样本不一致');
  const layers = Object.fromEntries(sample.map(({ floor }) => [floor, floors[floor].latestLayer]));
  await writeFile(new URL('tianqi-latest-layer.json', dir), JSON.stringify(layers, null, 2));
  await writeFile(new URL('tianqi-groups.json', dir), JSON.stringify(Object.fromEntries(groups)));
  const batch = floors[614].$5[SHEET].content.slice(1).map(row => ({ code: row[5], body: row[3] }));
  await writeFile(new URL('tianqi-614.json', dir), JSON.stringify(batch));
}
