import type {
  ChronicleSalienceLevel_ACU,
  ParsedRecallTag_ACU,
  ParsedRecallTagEntity_ACU,
  RecallTagEntityRole_ACU,
} from './types';

const ENTITY_FIELD_KEYS = new Set([
  '实体',
  '人物',
  '角色',
  '主体',
  '对象',
  'entities',
  'entity',
]);

const CONCEPT_FIELD_KEYS = new Set([
  '概念',
  '主题',
  '标签',
  '分类',
  '类型',
  'concepts',
  'concept',
  'tags',
  'tag',
]);

const SALIENCE_FIELD_KEYS = new Set([
  '重要度',
  '显著度',
  '重要性',
  '权重',
  '等级',
  'salience',
  'importance',
  'priority',
]);

const HOOK_FIELD_KEYS = new Set([
  '伏笔',
  '线索',
  '悬念',
  '承诺',
  '未解',
  'hooks',
  'hook',
  'open_hooks',
  'openhooks',
]);

const SUBTEXT_FIELD_KEYS = new Set([
  '暗指',
  '潜台词',
  '隐喻',
  '隐含',
  '言外之意',
  'subtext',
  'subtext_cues',
  'metaphor',
  'cues',
]);

const EMPTY_PLACEHOLDER_VALUES = new Set([
  '无',
  '暂无',
  '没有',
  '无伏笔',
  '无线索',
  '空',
  'none',
  'null',
  'nil',
  'n/a',
  'na',
  '-',
  '--',
  '—',
  '——',
]);

const MILESTONE_SALIENCE_PATTERN =
  /(死亡|阵亡|牺牲|殒命|身亡|遇害|决裂|背叛曝光|身世揭晓|真相大白|立誓|血誓|结盟|订婚|成婚|加冕|毁灭|坍塌|沦陷|覆灭|封印解除|觉醒|生死抉择|重大转折|首领更迭|彻底翻脸|永久离开|逃离成功)/;

const HIGH_SALIENCE_PATTERN =
  /(重伤|受伤|枪伤|刀伤|负伤|中毒|昏迷|袭击|伏击|冲突|交战|暗杀|刺杀|失踪|被捕|俘虏|获救|营救|救治|手术|包扎|交易|契约|委托|约定|承诺|密室|线索|证据|暗道|秘密|疑点|潜入|对峙|审讯|危机|夺取|抢劫|被盗|遗失|背叛|怀疑|内鬼|胁迫|爆炸|失火|决斗)/;

const LOW_SALIENCE_PATTERN =
  /(日常|闲聊|散步|用餐|吃晚饭|吃早饭|睡前|休息|例行|整理房间|打扫|无事发生|平静度过|寒暄|喝茶|洗漱|小憩|发呆|晒太阳|巡逻无异常|一切如常)/;

function cleanToken_ACU(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^[「」『』【】《》"'`]+|[「」『』【】《》"'`]+$/g, '')
    .trim();
}

function isEmptyPlaceholder_ACU(value: string): boolean {
  const normalized = cleanToken_ACU(value).toLowerCase();
  return !normalized || EMPTY_PLACEHOLDER_VALUES.has(normalized);
}

/**
 * 将文本形式的重要度/显著度归一化为四档之一，无法识别时返回 null。
 */
export function normalizeSalienceLevel_ACU(raw: unknown): ChronicleSalienceLevel_ACU | null {
  if (typeof raw !== 'string') return null;
  const cleaned = cleanToken_ACU(raw).toLowerCase().replace(/\s+/g, '');
  if (!cleaned || isEmptyPlaceholder_ACU(cleaned)) return null;

  if (
    cleaned === 'milestone' ||
    cleaned === 'critical' ||
    cleaned === 's' ||
    cleaned.includes('里程碑') ||
    cleaned.includes('极高') ||
    cleaned.includes('核心转折') ||
    cleaned.includes('重大转折')
  ) {
    return 'milestone';
  }
  if (
    cleaned === 'high' ||
    cleaned === 'a' ||
    cleaned === '高' ||
    cleaned.includes('重要') ||
    cleaned.includes('较高')
  ) {
    return 'high';
  }
  if (
    cleaned === 'normal' ||
    cleaned === 'medium' ||
    cleaned === 'mid' ||
    cleaned === 'b' ||
    cleaned === '中' ||
    cleaned.includes('普通') ||
    cleaned.includes('一般') ||
    cleaned.includes('常规')
  ) {
    return 'normal';
  }
  if (
    cleaned === 'low' ||
    cleaned === 'c' ||
    cleaned === '低' ||
    cleaned.includes('日常') ||
    cleaned.includes('次要') ||
    cleaned.includes('琐碎')
  ) {
    return 'low';
  }
  return null;
}

/**
 * 跨题材通用显著度兜底推断（无任何特定题材硬编码）。
 * 用于召回标签缺失、字段缺省或弱模型未输出重要度时的降级计算。
 */
export function inferGenericSalience_ACU(text: unknown): ChronicleSalienceLevel_ACU {
  const content = String(text ?? '').trim();
  if (!content) return 'normal';
  if (MILESTONE_SALIENCE_PATTERN.test(content)) return 'milestone';
  if (HIGH_SALIENCE_PATTERN.test(content)) return 'high';
  if (LOW_SALIENCE_PATTERN.test(content)) return 'low';
  return 'normal';
}

/**
 * 顶层字段切分：按 `|` / `｜` / `;` / `；` / 换行切分，
 * 但忽略 `(...)` / `（...）` / `[...]` / `【...】` 内部的 `|` / `｜` / `;` / `；`
 * （如 `林建国(老林|林叔)`、`旧诊所（老医馆；北巷诊所）` 不会被从括号中间劈断）。
 * 遇到换行符时强制切分并重置括号深度，避免某行未闭合括号吞掉后续字段。
 */
function splitTopLevelSegmentsOutsideParentheses_ACU(raw: string): string[] {
  const segments: string[] = [];
  let current = '';
  let depth = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\r' || ch === '\n') {
      const trimmed = current.trim();
      if (trimmed) segments.push(trimmed);
      current = '';
      depth = 0;
      continue;
    }
    if (ch === '(' || ch === '（' || ch === '[' || ch === '【') {
      depth += 1;
      current += ch;
    } else if (ch === ')' || ch === '）' || ch === ']' || ch === '】') {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (depth === 0 && (ch === '|' || ch === '｜' || ch === ';' || ch === '；')) {
      const trimmed = current.trim();
      if (trimmed) segments.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }
  const tail = current.trim();
  if (tail) segments.push(tail);
  return segments;
}

/**
 * 按逗号/顿号分割实体列表，但保留括号内部的逗号（如 `林建国(老林,林叔),旧诊所`）。
 */
function splitOutsideParentheses_ACU(raw: string): string[] {
  const items: string[] = [];
  let current = '';
  let depth = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '(' || ch === '（' || ch === '[' || ch === '【') {
      depth += 1;
      current += ch;
    } else if (ch === ')' || ch === '）' || ch === ']' || ch === '】') {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (depth === 0 && (ch === ',' || ch === '，' || ch === '、')) {
      const trimmed = current.trim();
      if (trimmed) items.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }
  const tail = current.trim();
  if (tail) items.push(tail);
  return items;
}

function parseEntityItem_ACU(rawItem: string): ParsedRecallTagEntity_ACU | null {
  let working = String(rawItem || '').trim();
  if (!working) return null;

  // 提取 v3 主/次焦点标注（必须在 cleanToken_ACU 剥离【】前完成）
  let role: RecallTagEntityRole_ACU | undefined;
  const prefixMatch = working.match(/^(主|核心|次|辅|背景)\s*[:：]\s*(.+)$/);
  if (prefixMatch) {
    const marker = prefixMatch[1];
    role = marker === '主' || marker === '核心' ? 'focal' : 'secondary';
    working = prefixMatch[2].trim();
  }

  const focalTagRegex = /\s*[\[【]\s*(?:主|核心|focal)\s*[\]】]\s*/gi;
  const secondaryTagRegex = /\s*[\[【]\s*(?:次|辅|背景|secondary)\s*[\]】]\s*/gi;
  if (focalTagRegex.test(working)) {
    role = 'focal';
    working = working.replace(focalTagRegex, ' ').trim();
  }
  if (secondaryTagRegex.test(working)) {
    if (!role) role = 'secondary';
    working = working.replace(secondaryTagRegex, ' ').trim();
  }

  const trimmed = cleanToken_ACU(working);
  if (isEmptyPlaceholder_ACU(trimmed)) return null;

  // 支持 `林建国(老林,林叔)`、`林建国（老林）` 以及多组括号
  const aliases: string[] = [];
  let canonical = trimmed;
  const parenPattern = /[（(]([^）)]+)[）)]/g;
  let match: RegExpExecArray | null;
  const matchedSpans: string[] = [];

  while ((match = parenPattern.exec(trimmed)) !== null) {
    matchedSpans.push(match[0]);
    const inside = match[1];
    inside
      .split(/[,，、/|｜;；]+/)
      .map((part) => cleanToken_ACU(part))
      .filter((part) => !isEmptyPlaceholder_ACU(part))
      .forEach((alias) => aliases.push(alias));
  }

  for (const span of matchedSpans) {
    canonical = canonical.replace(span, '');
  }
  canonical = cleanToken_ACU(canonical);

  // 如果整串被括号包裹导致 canonical 为空，回退取第一个别名
  if (!canonical && aliases.length > 0) {
    canonical = aliases.shift()!;
  }
  if (isEmptyPlaceholder_ACU(canonical)) return null;

  const uniqueAliases = Array.from(
    new Set(aliases.filter((alias) => alias.toLowerCase() !== canonical.toLowerCase())),
  );

  return {
    canonical,
    aliases: uniqueAliases,
    ...(role ? { role } : {}),
  };
}

function splitSimpleList_ACU(raw: string): string[] {
  return raw
    .split(/[,，、/]+/)
    .map((part) => cleanToken_ACU(part))
    .filter((part) => !isEmptyPlaceholder_ACU(part));
}

function mergeEntityIntoList_ACU(
  target: ParsedRecallTagEntity_ACU[],
  incoming: ParsedRecallTagEntity_ACU,
): void {
  const key = incoming.canonical.toLowerCase();
  const existing = target.find((item) => item.canonical.toLowerCase() === key);
  if (!existing) {
    target.push({
      canonical: incoming.canonical,
      aliases: [...incoming.aliases],
      ...(incoming.role ? { role: incoming.role } : {}),
    });
    return;
  }
  if (incoming.role === 'focal') {
    existing.role = 'focal';
  } else if (incoming.role === 'secondary' && !existing.role) {
    existing.role = 'secondary';
  }
  const aliasSet = new Set(existing.aliases.map((a) => a.toLowerCase()));
  for (const alias of incoming.aliases) {
    if (alias.toLowerCase() !== key && !aliasSet.has(alias.toLowerCase())) {
      aliasSet.add(alias.toLowerCase());
      existing.aliases.push(alias);
    }
  }
}

/**
 * 解析纪要表「召回标签」列文本。
 * 推荐紧凑格式：
 *   实体:林建国(老林),旧诊所 | 概念:伤病救治,医疗补给 | 重要度:high | 伏笔:药箱下落
 *
 * 强容错设计：
 * - 兼容全角/半角分隔符（`|`/`｜`/`;`/`；`/换行、`:`/`：`、`,`/`，`/`、`、`()`/`（）`）；
 * - 兼容字段乱序、缺字段、重复字段、空值；
 * - 弱模型输出自由文本时保留至 freeTerms 并置 hasStructuredFormat = false；
 * - 永不抛错。
 */
export function parseRecallTagText_ACU(rawText: unknown): ParsedRecallTag_ACU {
  const emptyResult: ParsedRecallTag_ACU = {
    entities: [],
    concepts: [],
    salience: null,
    openHooks: [],
    freeTerms: [],
    hasStructuredFormat: false,
  };

  if (rawText === null || rawText === undefined) return emptyResult;
  const text = String(rawText).trim();
  if (!text || isEmptyPlaceholder_ACU(text)) return emptyResult;

  try {
    const entities: ParsedRecallTagEntity_ACU[] = [];
    const conceptsSet = new Set<string>();
    const openHooksSet = new Set<string>();
    const freeTermsSet = new Set<string>();
    const subtextCuesSet = new Set<string>();
    let salience: ChronicleSalienceLevel_ACU | null = null;
    let structuredFieldCount = 0;

    // 顶层按括号感知的 `|` / `｜` / `;` / `；` / 换行切分
    const segments = splitTopLevelSegmentsOutsideParentheses_ACU(text);

    for (const segment of segments) {
      const colonIdx = segment.search(/[:：]/);
      if (colonIdx > 0) {
        const rawKey = cleanToken_ACU(segment.slice(0, colonIdx)).toLowerCase().replace(/\s+/g, '');
        const rawValue = segment.slice(colonIdx + 1).trim();

        if (ENTITY_FIELD_KEYS.has(rawKey)) {
          structuredFieldCount += 1;
          if (!isEmptyPlaceholder_ACU(rawValue)) {
            for (const item of splitOutsideParentheses_ACU(rawValue)) {
              const parsedEntity = parseEntityItem_ACU(item);
              if (parsedEntity) mergeEntityIntoList_ACU(entities, parsedEntity);
            }
          }
          continue;
        }

        if (CONCEPT_FIELD_KEYS.has(rawKey)) {
          structuredFieldCount += 1;
          if (!isEmptyPlaceholder_ACU(rawValue)) {
            for (const concept of splitSimpleList_ACU(rawValue)) {
              conceptsSet.add(concept);
            }
          }
          continue;
        }

        if (SALIENCE_FIELD_KEYS.has(rawKey)) {
          structuredFieldCount += 1;
          const parsedSalience = normalizeSalienceLevel_ACU(rawValue);
          if (parsedSalience) salience = parsedSalience;
          continue;
        }

        if (HOOK_FIELD_KEYS.has(rawKey)) {
          structuredFieldCount += 1;
          if (!isEmptyPlaceholder_ACU(rawValue)) {
            for (const hook of splitSimpleList_ACU(rawValue)) {
              openHooksSet.add(hook);
            }
          }
          continue;
        }

        if (SUBTEXT_FIELD_KEYS.has(rawKey)) {
          structuredFieldCount += 1;
          if (!isEmptyPlaceholder_ACU(rawValue)) {
            for (const cue of splitSimpleList_ACU(rawValue)) {
              if (cue.length >= 2) subtextCuesSet.add(cue);
            }
          }
          continue;
        }
      }

      // 未识别为已知结构化字段时，作为自由文本词条兜底保留
      const tokens = segment
        .split(/[,，、/\s]+/)
        .map((part) => cleanToken_ACU(part))
        .filter((part) => !isEmptyPlaceholder_ACU(part) && part.length >= 2);
      for (const token of tokens) {
        freeTermsSet.add(token);
      }
    }

    const subtextCues = Array.from(subtextCuesSet);

    return {
      entities,
      concepts: Array.from(conceptsSet),
      salience,
      openHooks: Array.from(openHooksSet),
      freeTerms: Array.from(freeTermsSet),
      hasStructuredFormat: structuredFieldCount > 0,
      ...(subtextCues.length > 0 ? { subtextCues } : {}),
    };
  } catch {
    return emptyResult;
  }
}
