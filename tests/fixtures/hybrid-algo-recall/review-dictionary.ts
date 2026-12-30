import { formatTag, type ClueState, type ReviewTag } from './review-tags.ts';

/** 按纪要表顺序传入；只改 tag，绝不改正文或把内存预测写回。 */
export interface ReviewRow {
  code: string;
  tag: ReviewTag | null;
  prediction?: ReviewTag;
}

type Kind = 'E' | 'L';
interface Entry {
  codes: Set<string>;
  terms: Set<string>;
  category?: string;
  state?: string;
}

function add(map: Map<string, Entry>, name: string, code: string): Entry {
  let entry = map.get(name);
  if (!entry) {
    entry = { codes: new Set(), terms: new Set() };
    map.set(name, entry);
  }
  entry.codes.add(code);
  return entry;
}

/** 全量视图与维护校验共享同一批输入。待审条目不抬高已审行数，也不覆盖已审状态。 */
export function buildReviewDictionary(rows: readonly ReviewRow[]) {
  const entities = new Map<string, Entry>();
  const clues = new Map<string, Entry>();
  const anchors = new Set<string>();
  const pending: string[] = [];
  const known = new Set<string>();
  const kinds = new Map<string, Set<Kind>>();
  const aliases = new Map<string, Set<string>>();
  function register(name: string, kind: Kind) {
    const kindsForName = kinds.get(name) ?? new Set<Kind>();
    kindsForName.add(kind);
    kinds.set(name, kindsForName);
  }
  for (const { code, tag, prediction } of rows) {
    if (!tag?.reviewed) {
      if (tag) pending.push(`填表 ${code} ${formatTag(tag)}`);
      if (prediction) pending.push(`预测 ${code} ${formatTag(prediction)}`);
    }
    if (!tag) continue;
    for (const entity of tag.entities) {
      const { canonical, category } = entity;
      register(canonical, 'E');
      known.add(canonical);
      const all = aliases.get(canonical) ?? new Set<string>();
      for (const alias of entity.aliases) {
        all.add(alias);
        known.add(alias);
      }
      aliases.set(canonical, all);
      if (!tag.reviewed) continue;
      const entry = add(entities, canonical, code);
      if (category) entry.category = category;
      for (const alias of entity.aliases) entry.terms.add(alias);
    }
    for (const [name, state] of tag.clues) {
      register(name, 'L');
      if (tag.reviewed) add(clues, name, code).state = state;
    }
    if (!tag.reviewed) continue;
    for (const anchor of tag.anchors) anchors.add(anchor);
    for (const [name, state] of tag.states) {
      register(name, 'E');
      known.add(name);
      add(entities, name, code).state = state;
    }
    for (const [name, words] of tag.keywords) {
      register(name, 'L');
      const entry = add(clues, name, code);
      for (const word of words) entry.terms.add(word);
    }
  }
  function range(entry: Entry) {
    const codes = [...entry.codes];
    return `${codes.length}行 ${codes[0]}~${codes[codes.length - 1]}`;
  }
  const lines: string[] = [];
  for (const [name, e] of entities) {
    lines.push(`E ${name}${e.category ? ` [${e.category}]` : ''}` +
      (e.terms.size ? ` 别名:${[...e.terms].join(',')}` : '') + ` | ${range(e)}` +
      (e.state ? ` | 状态:${e.state}` : ''));
  }
  for (const [name, l] of clues) {
    lines.push(`L ${name}${l.state ? ` #${l.state}` : ''}` +
      (l.terms.size ? ` | 线词:${[...l.terms].join(',')}` : '') + ` | ${range(l)}`);
  }
  if (pending.length) lines.push('待审条目', ...pending);
  return { text: lines.join('\n'), known, anchors, kinds, aliases, entities, clues };
}

type Dictionary = ReturnType<typeof buildReviewDictionary>;
type Command = { kind: Kind; name: string } & (
  | { op: '合并' | '改名'; to: string }
  | { op: '改类' | '删别名'; value: string }
  | { op: '删除' | '结线' }
);

function parseCommand(line: string, dictionary: Dictionary): Command | string {
  // 指令没有命名空间：同名实体和线索不能凭猜测改写。
  const pair = /^(合并|改名)\s+([^>]+?)\s*>\s*([^>]+)$/.exec(line);
  const alias = /^删别名\s+(.+?)\s*[:：]\s*(.+)$/.exec(line);
  const category = /^改类\s+(.+?)\s*\[([^\[\]]+)\]$/.exec(line);
  const single = /^(删除|结线)\s+(.+)$/.exec(line);
  const name = pair?.[2] ?? alias?.[1] ?? category?.[1] ?? single?.[2];
  if (!name) return '指令格式无效';
  const kinds = dictionary.kinds.get(name);
  if (kinds?.size !== 1) return kinds ? '源名歧义' : '源不在词典';
  const [kind] = kinds;
  if (pair) {
    const to = pair[3].trim();
    if (name === to) return '源目标同名';
    if (!to || /[|;；,，、#=()[\]]/.test(to)) return '目标格式无效';
    const target = dictionary.kinds.get(to);
    if (pair[1] === '合并') {
      if (target?.size !== 1 || !target.has(kind)) return target ? '目标歧义或跨类' : '合并目标不在词典';
      return { kind, name, op: '合并', to };
    }
    // 新名字是定义，不是对既有条目的引用；已有目标须显式合并。
    return target ? '改名目标已存在' : { kind, name, op: '改名', to };
  }
  if (alias && kind === 'E' && dictionary.aliases.get(name)?.has(alias[2])) {
    return { kind, name, op: '删别名', value: alias[2] };
  }
  if (category && kind === 'E' && category[2].trim() && !/[|;；,，、]|^(主|次)$/.test(category[2].trim())) {
    return { kind, name, op: '改类', value: category[2].trim() };
  }
  if (single?.[1] === '删除') return { kind, name, op: '删除' };
  if (single?.[1] === '结线' && kind === 'L') return { kind, name, op: '结线' };
  return alias ? '非实体或别名不存在' : '类别或指令类型不匹配';
}

function changeEntity(tag: ReviewTag, from: string, to?: string, category?: string) {
  const sources = tag.entities.filter(e => e.canonical === from);
  tag.entities = tag.entities.filter(e => e.canonical !== from);
  if (to) for (const source of sources) {
    let target = tag.entities.find(e => e.canonical === to);
    if (!target) {
      target = { ...source, canonical: to };
      if (category) target.category = category;
      tag.entities.push(target);
    }
    target.aliases = [...new Set([...target.aliases, from, ...source.aliases])].filter(a => a !== to);
    if (source.role === 'focal') target.role = 'focal';
  }
  const state = tag.states.get(from);
  tag.states.delete(from);
  if (to && state && !tag.states.has(to)) tag.states.set(to, state);
}

function changeClue(tag: ReviewTag, from: string, to?: string) {
  if (to && tag.clues.has(from)) {
    const order: (ClueState | undefined)[] = [undefined, '开', '进', '收'];
    const latest = Math.max(order.indexOf(tag.clues.get(from)), order.indexOf(tag.clues.get(to)));
    tag.clues.set(to, order[latest]);
  }
  if (to && tag.keywords.has(from)) {
    tag.keywords.set(to, [...new Set([...(tag.keywords.get(to) ?? []), ...tag.keywords.get(from)!])]);
  }
  tag.clues.delete(from);
  tag.keywords.delete(from);
}

function apply(command: Command, tags: ReviewTag[], dictionary: Dictionary) {
  const { name } = command;
  if (command.op === '结线') {
    const last = tags.findLast(tag => tag.clues.has(name));
    last!.clues.set(name, '收');
    return;
  }
  if (command.kind === 'L' && 'to' in command) {
    // 线索没有独立的别名字段，旧短名是该线索可能再次被提及的说法，仅记录一次。
    const first = tags.find(tag => tag.clues.has(name) || tag.keywords.has(name))!;
    first.keywords.set(name, [...new Set([...(first.keywords.get(name) ?? []), name])]);
  }
  for (const tag of tags) {
    if (command.op === '删别名' || command.op === '改类') {
      for (const e of tag.entities) {
        if (e.canonical !== name) continue;
        if (command.op === '改类') e.category = command.value;
        else e.aliases = e.aliases.filter(a => a !== command.value);
      }
    } else {
      const to = 'to' in command ? command.to : undefined;
      if (command.kind === 'E') changeEntity(tag, name, to, to && dictionary.entities.get(to)?.category);
      else changeClue(tag, name, to);
    }
  }
}

/** 每批维护指令上限；超过上限时只取前 20 条，其余计入拒绝。 */
export const REVIEW_MAINTENANCE_LIMIT = 20;
export type StrictBodies = readonly string[] | ReadonlyMap<string, string>;

/** 先在原词典上判定整批指令，再原位改写行。每个源只保留首条有效指令；环上所有边都拒绝。 */
export function hasIdentityEvidence(a: string, b: string, evidence: string, bodies: StrictBodies) {
  if (!a || !b) return false;
  const trimmed = evidence.trim();
  const isMap = 'get' in bodies;
  const cited = /^(AM\d+)\s*「(.+)」$/.exec(trimmed);
  if (cited) {
    const [, code, snippet] = cited;
    if (!snippet || !snippet.includes(a) || !snippet.includes(b)) return false;
    if (isMap) {
      const body = bodies.get(code);
      return !!body && body.includes(snippet);
    }
    return bodies.some(body => body.includes(snippet));
  }
  if (isMap) return false;
  return trimmed.includes(a) && trimmed.includes(b) && bodies.some(body => body.includes(trimmed));
}

export function maintainReviewDictionary(rows: readonly ReviewRow[], input: string,
  reject?: (line: string, reason: string) => void,
  strictBodies?: StrictBodies,
  maxCommands = REVIEW_MAINTENANCE_LIMIT,
) {
  const dictionary = buildReviewDictionary(rows);
  const commands = new Map<string, Command>();
  const lines = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const newNames = new Set<string>();
  const sources = new Map<string, string>();
  for (const [i, line] of lines.entries()) {
    if (i >= maxCommands) { reject?.(line, '超过维护上限'); continue; }
    let instruction = line;
    if (strictBodies) {
      if (/^(合并|改名)/.test(line)) {
        const pair = /^(合并|改名)\s+([^>|]+?)\s*>\s*([^>|]+?)(?:\s*\|\s*|\s+)证据[:：]\s*(.+)$/.exec(line);
        if (!pair || !hasIdentityEvidence(pair[2].trim(), pair[3].trim(), pair[4].trim(), strictBodies)) {
          reject?.(line, '同一性证据不足');
          continue;
        }
        instruction = `${pair[1]} ${pair[2].trim()} > ${pair[3].trim()}`;
      }
    }
    const command = parseCommand(instruction, dictionary);
    if (typeof command === 'string') { reject?.(line, command); continue; }
    if (commands.has(command.name)) { reject?.(line, '重复源'); continue; }
    if (command.op === '改名') {
      if (newNames.has(command.to)) { reject?.(line, '重名'); continue; }
      newNames.add(command.to);
    }
    sources.set(command.name, line);
    commands.set(command.name, command);
  }
  const tags = rows.flatMap(row => row.tag ? [row.tag] : []);
  // 拓扑序保证先合并 A > B 再执行 B > C；环上节点不会入队。
  const incoming = new Map<string, number>();
  for (const cmd of commands.values()) {
    if (cmd.op === '结线' && !tags.some(tag => tag.clues.has(cmd.name))) {
      reject?.(sources.get(cmd.name)!, '没有可结线的行');
      commands.delete(cmd.name);
    }
    if (cmd.op !== '合并') continue;
    if (commands.get(cmd.to)?.op === '删除') {
      reject?.(sources.get(cmd.name)!, '合并目标被删除');
      commands.delete(cmd.name);
    } else incoming.set(cmd.to, (incoming.get(cmd.to) ?? 0) + 1);
  }
  const ordered = [...commands.values()].filter(cmd => !incoming.has(cmd.name));
  for (const cmd of ordered) {
    if (cmd.op !== '合并') continue;
    const left = incoming.get(cmd.to)! - 1;
    incoming.set(cmd.to, left);
    const next = commands.get(cmd.to);
    if (!left && next) ordered.push(next);
  }
  for (const cmd of ordered) apply(cmd, tags, dictionary);
  if (reject) for (const name of commands.keys()) if (incoming.get(name)) reject(sources.get(name)!, '合并成环');
  return { accepted: ordered.length, rejected: lines.length - ordered.length };
}
