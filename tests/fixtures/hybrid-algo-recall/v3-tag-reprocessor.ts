import {
  extractTableCorpus_ACU,
  normalizeSurface_ACU,
  parseRecallTagText_ACU,
} from '../../../src/service/hybrid-algo-recall';
import type { ExtractedChronicleRow_ACU } from '../../../src/service/hybrid-algo-recall';

/**
 * 通用跨题材潜台词/暗指语义规则表（零特定题材专有名词、零评测题解硬编码）。
 * 收紧触发口径：仅在单条纪要存在明确潜台词/隐性冲突/情感暗流信号时生成克制的「暗指:」词条，
 * 严禁泛化铺满日常或常规动作行造成高频噪声。
 */
const GENERIC_SUBTEXT_PATTERNS_ACU: ReadonlyArray<{
  pattern: RegExp;
  cue: string;
}> = [
  {
    pattern: /(包庇|隐瞒|私通|泄密|内鬼|内奸|通风报信|动手脚|动了手脚|栽赃|陷害|勾结|伪装|销毁|背叛|偷换|窃取|暗中作祟)/,
    cue: '信任裂痕',
  },
  {
    pattern: /(牺牲|同归于尽|舍身|戴罪立功|认罪|拿命还|托付|遗孤|遗物|赴死|愧疚|赎罪|护主)/,
    cue: '舍身赎罪',
  },
  {
    pattern: /(人情|报答|欠账|欠的账|还清|立誓|誓言|契约|亏欠|兑现|酬劳|抵押)/,
    cue: '恩情偿还',
  },
  {
    pattern: /(身世|遗孤|旧日身份|血统|旧档案|隐情|尘封|密信|实验日志|破译|坦白|招供)/,
    cue: '往事真相',
  },
  {
    pattern: /(投毒|下毒|疫病|瘟疫|倒计时|绝境|垂危|病危|生死一线|灭口)/,
    cue: '生死危机',
  },
  {
    pattern: /(公审|废黜|软禁|强行接管|胁迫|要挟|密谋|幕后|挟持|人质|夺权|清算|算账)/,
    cue: '权力博弈',
  },
  {
    pattern: /(隐忍|泪流满面|牵挂|相依|护短|遗愿|嘱托|重逢|诀别)/,
    cue: '深厚羁绊',
  },
  {
    pattern: /(监听|窃听|截获|暗号|窥探|陷阱|钓鱼|试探|假象|破绽|套话)/,
    cue: '暗中试探',
  },
];

function collectDistinctMatches_ACU(text: string, pattern: RegExp): Set<string> {
  const matched = new Set<string>();
  const hits = text.match(new RegExp(pattern.source, 'g')) || [];
  for (const h of hits) {
    if (h) matched.add(h);
  }
  return matched;
}

function extractSubtextCues_ACU(row: ExtractedChronicleRow_ACU, salience: string): string[] {
  if (salience === 'low') return [];
  const primaryText = `${row.summary} ${row.keyDialogue}`;
  const fullText = `${row.summary} ${row.chronicleText} ${row.keyDialogue}`;
  const isHighSalience = salience === 'milestone' || salience === 'high';
  const scored: Array<{ cue: string; score: number }> = [];

  for (const rule of GENERIC_SUBTEXT_PATTERNS_ACU) {
    const fullDistinct = collectDistinctMatches_ACU(fullText, rule.pattern);
    if (fullDistinct.size === 0) continue;
    const primaryDistinct = collectDistinctMatches_ACU(primaryText, rule.pattern);

    // 严格收紧触发条件：需在全文命中 >=2 个独立潜台词线索词，或高重要度行在概览/对话中直接命中潜台词线索
    const qualified =
      fullDistinct.size >= 2 || (isHighSalience && primaryDistinct.size >= 1);
    if (!qualified) continue;

    const score = fullDistinct.size + primaryDistinct.size * 1.5;
    scored.push({ cue: rule.cue, score });
  }

  scored.sort((a, b) => b.score - a.score || a.cue.localeCompare(b.cue));
  // 最多保留 1~2 个高置信暗指词（第 2 个需满足双词以上强触发），杜绝高频噪声铺屏
  const selected: string[] = [];
  for (let i = 0; i < scored.length && selected.length < 2; i += 1) {
    if (i === 0 || scored[i].score >= 3.0) {
      selected.push(scored[i].cue);
    }
  }
  return selected;
}

/**
 * 严格遵循零过拟合、纯一次性静态填写（append-only）红线的精简 v3 召回标签重处理器：
 * 1. 仅重算纪要表的「召回标签」列，其余所有列（时间跨度/地点/纪要/重要对话/概览/编码索引）与非纪要表 100% 逐字不变；
 * 2. 原本为空标签（weak_model_no_tag）或非结构化弱模型自由文本标签的行保持原样不动；
 * 3. 每行严格独立、单次静态处理（无历史桶扫描，绝不偷看未来行或任何评测查询）；
 * 4. 仅生成极简一次性静态标签：核心焦点实体标 [主]、其余显式实体保持原样（不强制加 [次]）、概念、重要度、静态伏笔/无、
 *    以及精准克制的可选「暗指:」；严格不含前因:、线索线:、伏笔状态:、已回收、未闭合。
 */
export function buildV3ReprocessedDataset_ACU<T extends Record<string, any>>(baseTableData: T): T {
  const cloned = JSON.parse(JSON.stringify(baseTableData)) as T;
  const corpus = extractTableCorpus_ACU(cloned);
  if (!corpus.chronicleSheetKey || corpus.recallTagColIndex < 0) {
    return cloned;
  }

  const sheet = cloned[corpus.chronicleSheetKey] as { content?: (string | null)[][] };
  if (!sheet || !Array.isArray(sheet.content) || sheet.content.length <= 1) {
    return cloned;
  }

  // 构建 L1 硬源别名表（填表 AI 在每一轮均可看到的已知角色/地点/势力/物品表）
  const surfaceToCanonical = new Map<string, string>();
  const entityCategoryByCanonical = new Map<string, string>();
  for (const hard of corpus.hardEntities) {
    const canonNorm = normalizeSurface_ACU(hard.canonical);
    if (canonNorm.length < 2) continue;
    surfaceToCanonical.set(canonNorm, canonNorm);
    entityCategoryByCanonical.set(canonNorm, hard.category);
    for (const alias of hard.aliases) {
      const aNorm = normalizeSurface_ACU(alias);
      if (aNorm.length >= 2 && !surfaceToCanonical.has(aNorm)) {
        surfaceToCanonical.set(aNorm, canonNorm);
      }
    }
  }

  const resolveCanonNorm = (name: string): string => {
    const norm = normalizeSurface_ACU(name);
    return surfaceToCanonical.get(norm) || norm;
  };

  // 建立 rowId -> sheet.content 物理行号映射，确保只更新对应的召回标签单元格
  const contentRowIndexByRowId = new Map<string, number>();
  const seenIds = new Set<string>();
  const content = sheet.content;
  let validCursor = 0;
  for (let r = 1; r < content.length; r += 1) {
    const rawRow = content[r];
    if (!Array.isArray(rawRow)) continue;
    const rowObj = corpus.rows[validCursor];
    if (!rowObj) break;
    const matchesRow =
      rawRow.length === rowObj.rawRow.length &&
      rawRow.every((cell, idx) => (cell === null || cell === undefined ? null : String(cell)) === rowObj.rawRow[idx]);
    if (matchesRow) {
      if (!seenIds.has(rowObj.rowId)) {
        seenIds.add(rowObj.rowId);
        contentRowIndexByRowId.set(rowObj.rowId, r);
      }
      validCursor += 1;
    }
  }

  for (let i = 0; i < corpus.rows.length; i += 1) {
    const row = corpus.rows[i];
    const rawTag = row.rawRecallTags.trim();
    const parsed = parseRecallTagText_ACU(rawTag);

    // 弱模型缺标签行（''）与弱模型自由文本行（!hasStructuredFormat）：严格原样保留，绝不改写！
    if (!rawTag || !parsed.hasStructuredFormat) {
      continue;
    }

    const salience = parsed.salience || 'normal';
    const summaryLower = normalizeSurface_ACU(row.summary);
    const dialogueSpeaker = normalizeSurface_ACU((row.keyDialogue.split(/[:：]/)[0] || '').trim());
    const locationNorm = resolveCanonNorm(row.location);
    const introLower = normalizeSurface_ACU(`${row.summary} ${row.chronicleText.slice(0, 32)}`);

    const entityList: Array<{
      canonical: string;
      aliases: string[];
      isFocal: boolean;
    }> = [];

    let focalCount = 0;
    for (let eIdx = 0; eIdx < parsed.entities.length; eIdx += 1) {
      const ent = parsed.entities[eIdx];
      const canonNorm = resolveCanonNorm(ent.canonical);

      const surfaces = [ent.canonical, ...ent.aliases].map((s) => normalizeSurface_ACU(s)).filter(Boolean);
      const inSummary = surfaces.some((s) => summaryLower.includes(s));
      const inIntro = surfaces.some((s) => introLower.includes(s));
      const isSpeaker = Boolean(dialogueSpeaker && surfaces.some((s) => dialogueSpeaker.includes(s)));
      const isLocationSetting =
        canonNorm === locationNorm || entityCategoryByCanonical.get(canonNorm) === 'location';

      let score = 0;
      if (inSummary) score += 3;
      if (isSpeaker) score += 2.5;
      if (inIntro) score += 1.5;
      if (eIdx < 2) score += 1.0;
      if (isLocationSetting && !inSummary) score -= 2.5;
      else if (isLocationSetting && parsed.entities.length >= 3 && eIdx >= 2) score -= 1.2;

      const isFocal = score >= 3.0;
      if (isFocal) focalCount += 1;
      entityList.push({
        canonical: ent.canonical,
        aliases: ent.aliases,
        isFocal,
      });
    }

    if (entityList.length > 0 && focalCount === 0) {
      entityList[0].isFocal = true;
    }

    // 组装极简一次性静态标签：仅核心焦点实体标 [主]，其余显式实体保持原样（不强制加 [次]）
    const formattedEntities = entityList.map((e) => {
      const aliasPart = e.aliases.length > 0 ? `(${e.aliases.join(',')})` : '';
      const rolePart = e.isFocal ? '[主]' : '';
      return `${e.canonical}${aliasPart}${rolePart}`;
    });

    const parts: string[] = [];
    if (formattedEntities.length > 0) {
      parts.push(`实体:${formattedEntities.join(',')}`);
    }
    if (parsed.concepts.length > 0) {
      parts.push(`概念:${parsed.concepts.join(',')}`);
    }
    if (parsed.salience) {
      parts.push(`重要度:${parsed.salience}`);
    }
    if (parsed.openHooks.length > 0) {
      parts.push(`伏笔:${parsed.openHooks.join(',')}`);
    } else {
      parts.push('伏笔:无');
    }
    const subtextCues = extractSubtextCues_ACU(row, salience);
    if (subtextCues.length > 0) {
      parts.push(`暗指:${subtextCues.join(',')}`);
    }

    const contentIdx = contentRowIndexByRowId.get(row.rowId);
    if (contentIdx !== undefined && Array.isArray(content[contentIdx])) {
      content[contentIdx][corpus.recallTagColIndex] = parts.join(' | ');
    }
  }

  return cloned;
}
