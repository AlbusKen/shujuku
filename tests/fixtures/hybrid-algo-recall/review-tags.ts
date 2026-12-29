import { normalizeSalienceLevel_ACU, parseRecallTagText_ACU } from '../../../src/service/hybrid-algo-recall/recall-tag-parser.ts';
import type { ChronicleSalienceLevel_ACU, ParsedRecallTagEntity_ACU } from '../../../src/service/hybrid-algo-recall/types.ts';

// 5.9 未指定具体数量。仅限制单行的各段，不限制全量词典。
export const REVIEW_SECTION_LIMIT = 16;
export type ReviewEntity = ParsedRecallTagEntity_ACU & { category?: string };
export type ClueState = '开' | '进' | '收';
export interface ReviewTag {
  reviewed: boolean;
  entities: ReviewEntity[];
  anchors: string[];
  clues: Map<string, ClueState | undefined>; // 填表的「伏笔」没有状态
  keywords: Map<string, string[]>;
  states: Map<string, string>;
  themes: string[];
  concepts: string[];
  salience: ChronicleSalienceLevel_ACU | null;
}

function emptyTag(reviewed: boolean): ReviewTag {
  return { reviewed, entities: [], anchors: [], clues: new Map(), keywords: new Map(), states: new Map(),
    themes: [], concepts: [], salience: null };
}

/** 快速填表仍使用产品四段解析器，不套用审校证据门槛，不从自由文本猜字段。 */
export function parseFillTag(raw: string): ReviewTag | null {
  // 未审行也可能被「改类」或「结线」改写；保留这些字段，但仍不打校标记。
  const fields = readFields(raw);
  const categories = new Map(parseEntities(fields.get('实体') ?? '').map(e => [e.canonical, e.category]));
  // 产品解析器也把「线索」当作「伏笔」，不能把已结线的「谜#收」再解析成开放线索。
  const plain = raw.split('|').filter(s => !/^\s*线索词?\s*[:：]/.test(s)).join('|')
    .replace(/((?:^|\|)\s*实体\s*[:：])([^|]*)/g, (_, key: string, text: string) =>
      key + text.replace(/\[(?!(?:主|次|辅|核心|背景|focal|secondary)\])[^\]]+\]/gi, ''));
  const { entities, concepts, salience, openHooks } = parseRecallTagText_ACU(plain);
  const tag = emptyTag(false);
  tag.entities = entities.slice(0, REVIEW_SECTION_LIMIT);
  for (const e of tag.entities) if (categories.has(e.canonical)) e.category = categories.get(e.canonical);
  tag.concepts = concepts.slice(0, REVIEW_SECTION_LIMIT);
  tag.salience = salience;
  readClues(tag, fields);
  for (const name of openHooks.slice(0, REVIEW_SECTION_LIMIT)) if (!tag.clues.has(name)) tag.clues.set(name, undefined);
  return entities.length || concepts.length || salience || tag.clues.size || tag.keywords.size ? tag : null;
}

function splitList(text: string) {
  return text.split(/[,，、]/).map(s => s.trim()).filter(s => s && s !== '无');
}

function parseEntities(text: string, evidence?: (name: string) => boolean): ReviewEntity[] {
  const result: ReviewEntity[] = [];
  // 仅括号外的逗号分隔实体，别名按行保留，不把整个全局词典复制回来。
  for (const token of text.split(/[,，、](?![^()（）]*[)）])/)) {
    const match = /^([^()[\]（）]+?)(?:[（(]([^()（）]*)[）)])?\s*\[([^\[\]]+)\](?:\[(主|次)\])?$/.exec(token.trim());
    if (!match) continue;
    const canonical = match[1].trim();
    const category = match[3].trim();
    if (!canonical || !category || category === '主' || category === '次') continue;
    const aliases = [...new Set(splitList(match[2] ?? ''))].filter(a => a !== canonical).slice(0, REVIEW_SECTION_LIMIT);
    if (evidence && ![canonical, ...aliases].some(evidence)) continue;
    const entity: ReviewEntity = { canonical, category, aliases };
    if (match[4]) entity.role = match[4] === '主' ? 'focal' : 'secondary';
    result.push(entity);
    if (result.length === REVIEW_SECTION_LIMIT) break;
  }
  return result;
}

function readFields(raw: string) {
  const fields = new Map<string, string>();
  for (const part of raw.split('|')) {
    const pair = /^\s*([^:：]+?)\s*[:：]\s*(.*?)\s*$/.exec(part);
    if (pair && pair[2] && pair[2] !== '无' && !fields.has(pair[1])) fields.set(pair[1], pair[2]);
  }
  return fields;
}

function readClues(tag: ReviewTag, fields: Map<string, string>) {
  for (const item of splitList(fields.get('线索') ?? '')) {
    const m = /^([^#]+)#(开|进|收)$/.exec(item);
    if (m && m[1].trim()) tag.clues.set(m[1].trim(), m[2] as ClueState);
    if (tag.clues.size === REVIEW_SECTION_LIMIT) break;
  }

  // A=词1,词2,B=词3：只有新的等号才切换线索；同段所有词共享上限。
  let current = '';
  let count = 0;
  for (let word of splitList(fields.get('线索词') ?? '')) {
    const at = word.indexOf('=');
    if (at >= 0) {
      current = word.slice(0, at).trim();
      word = word.slice(at + 1).trim();
    }
    if (!current || !word || word === '无') continue;
    const words = tag.keywords.get(current) ?? [];
    words.push(word);
    tag.keywords.set(current, words);
    if (++count === REVIEW_SECTION_LIMIT) break;
  }
}

/** 只解析审校输出；缺校标记、空壳或跨行的输入不能作为已审样本。 */
export function parseReviewTag(raw: string, body: string, known: ReadonlySet<string> = new Set()): ReviewTag | null {
  if (/[;；\r\n]/.test(raw)) return null;
  const fields = readFields(raw);
  if (fields.get('校') !== '2') return null;
  const tag = emptyTag(true);
  tag.entities = parseEntities(fields.get('实体') ?? '', name => body.includes(name) || known.has(name));
  tag.anchors = splitList(fields.get('锚点') ?? '').filter(a => body.includes(a)).slice(0, REVIEW_SECTION_LIMIT);
  tag.themes = splitList(fields.get('主题') ?? '').slice(0, REVIEW_SECTION_LIMIT);
  tag.salience = normalizeSalienceLevel_ACU(fields.get('重要度'));
  readClues(tag, fields);
  for (const item of splitList(fields.get('状态') ?? '')) {
    const m = /^([^=]+)=(.+)$/.exec(item);
    if (m && m[1].trim()) tag.states.set(m[1].trim(), m[2].trim());
    if (tag.states.size === REVIEW_SECTION_LIMIT) break;
  }
  return tag.entities.length || tag.anchors.length || tag.clues.size || tag.keywords.size || tag.states.size ||
    tag.themes.length || tag.salience ? tag : null;
}

/** 维护结果写回召回标签列；不根据字段内容推断或补发校标记。 */
export function formatTag(tag: ReviewTag): string {
  const fields: string[] = [];
  function add(key: string, values: string[]) {
    if (values.length) fields.push(`${key}:${values.join(',')}`);
  }
  add('实体', tag.entities.map(e => {
    const aliases = e.aliases.length ? `(${e.aliases.join(',')})` : '';
    const role = e.role ? (e.role === 'focal' ? '[主]' : '[次]') : '';
    return e.canonical + aliases + (e.category ? `[${e.category}]` : '') + role;
  }));
  add('概念', tag.concepts);
  add('锚点', tag.anchors);
  add('线索', [...tag.clues].filter(([, state]) => state).map(([name, state]) => `${name}#${state}`));
  add('线索词', [...tag.keywords].map(([name, words]) => `${name}=${words.join(',')}`));
  add('状态', [...tag.states].map(([name, state]) => `${name}=${state}`));
  add('主题', tag.themes);
  if (tag.salience) fields.push(`重要度:${tag.salience}`);
  add('伏笔', [...tag.clues].filter(([, state]) => !state).map(([name]) => name));
  if (tag.reviewed) fields.push('校:2');
  return fields.join(' | ');
}
