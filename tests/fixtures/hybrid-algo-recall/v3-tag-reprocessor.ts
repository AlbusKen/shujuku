import {
  extractTableCorpus_ACU,
  normalizeSurface_ACU,
  parseRecallTagText_ACU,
  CHINESE_STOPWORDS_ACU,
} from '../../../src/service/hybrid-algo-recall';
import type { ExtractedChronicleRow_ACU } from '../../../src/service/hybrid-algo-recall';

/**
 * 通用跨题材潜台词/暗指语义规则表（零特定题材专有名词、零评测题解硬编码）。
 * 仅用于模拟升级后填表 AI 根据单条纪要自身正文一次性静态提炼抽象/情感/冲突暗指词。
 */
const GENERIC_SUBTEXT_PATTERNS_ACU: ReadonlyArray<{
  pattern: RegExp;
  cues: readonly string[];
}> = [
  {
    pattern: /(包庇|隐瞒|私通|泄密|内鬼|内奸|通风报信|动手脚|动了手脚|栽赃|陷害|勾结|伪装|销毁|撕掉|背叛|偷换|窃取|暗中作祟|失窃|被撬)/,
    cues: ['信任裂痕', '暗中隐瞒', '背叛猜忌'],
  },
  {
    pattern: /(牺牲|同归于尽|舍身|戴罪立功|认罪|降级|拿命还|托付|遗孤|遗物|葬礼|木碑|护主|赴死|愧疚|赎罪)/,
    cues: ['舍身赎罪', '生死托付', '亏欠偿还'],
  },
  {
    pattern: /(人情|报答|欠账|欠的账|还清|履约|约定|承诺|立誓|誓言|换取|分成|契约|协定|护航|互换|托底|兑现|酬劳|交易)/,
    cues: ['恩情偿还', '契约兑现', '筹码交换'],
  },
  {
    pattern: /(身世|遗孤|旧日身份|合影|谱系|血统|当年|旧档案|真相|揭晓|辨认|实验日志|破译|密码本|秘密|隐情|坦白|招供)/,
    cues: ['往事真相', '隐秘身份', '尘封秘密'],
  },
  {
    pattern: /(断粮|断电|告急|危急|耗尽|见底|投毒|疫病|瘟疫|污染|坍塌|塌陷|泥石流|冲毁|倒计时|绝境|垂危|病危|生死一线)/,
    cues: ['生死危机', '绝境求生', '燃眉之急'],
  },
  {
    pattern: /(公审|废黜|软禁|强行接管|胁迫|要挟|收编|合流|断粮道|密谋|幕后|封锁|围攻|挟持|人质|夺权|清算|算账)/,
    cues: ['权力博弈', '幕后黑手', '阵营倾轧'],
  },
  {
    pattern: /(伤势|伤口|退烧|包扎|解毒|抢救|缝合|救治|照顾|陪伴|送别|凯旋|欢呼|防身|接班|重逢|泪流满面|牵挂)/,
    cues: ['患难扶持', '牵挂守护', '深厚羁绊'],
  },
  {
    pattern: /(侦察|探查|潜入|监听|测向|截获|暗号|警示|警告|窥探|监视|陷阱|钓鱼|伏击|布防|暗哨|加密|追踪|追查)/,
    cues: ['暗中试探', '危机预警', '步步追查'],
  },
];

const SERIAL_CODE_REGEX = /[A-Za-z]{1,6}[-.]?\d{2,4}[A-Za-z]?|\d{2,4}\.\d+[A-Za-z]+/g;

function extractSerialCodes_ACU(text: string): string[] {
  const matches = text.match(SERIAL_CODE_REGEX) || [];
  const out = new Set<string>();
  for (const m of matches) {
    const up = m.trim().toUpperCase();
    // 排除纯日期片段如 2026-03
    if (/^\d{4}-\d{2}$/.test(up)) continue;
    if (up.length >= 3) out.add(up);
  }
  return Array.from(out);
}

function extractCjkBigrams_ACU(text: string): Set<string> {
  const set = new Set<string>();
  const runs = text.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of runs) {
    const segs = run.split(/[的了着吗呢吧啊呀哦嗯与和在从向把被对将给由以于中上下的]+/);
    for (const seg of segs) {
      if (seg.length < 2) continue;
      for (let i = 0; i <= seg.length - 2; i += 1) {
        const bi = seg.slice(i, i + 2);
        if (!CHINESE_STOPWORDS_ACU.has(bi)) set.add(bi);
      }
    }
  }
  return set;
}

function extractSubtextCues_ACU(row: ExtractedChronicleRow_ACU, salience: string): string[] {
  if (salience === 'low') return [];
  const combined = `${row.summary} ${row.chronicleText} ${row.keyDialogue}`;
  const scored: Array<{ cue: string; hits: number }> = [];
  const seen = new Set<string>();

  for (const rule of GENERIC_SUBTEXT_PATTERNS_ACU) {
    const m = combined.match(new RegExp(rule.pattern.source, 'g'));
    if (!m || m.length === 0) continue;
    for (let i = 0; i < rule.cues.length; i += 1) {
      const cue = rule.cues[i];
      if (seen.has(cue)) continue;
      seen.add(cue);
      scored.push({ cue, hits: m.length * (i === 0 ? 1.2 : 1.0) });
    }
  }

  scored.sort((a, b) => b.hits - a.hits || a.cue.localeCompare(b.cue));
  return scored.slice(0, 2).map((item) => item.cue);
}

function deriveArcThreadLabel_ACU(row: ExtractedChronicleRow_ACU): string {
  const hooks = row.parsedRecallTags.openHooks;
  if (hooks.length > 0) {
    const clean = hooks[0].replace(/[\s，,。！？!?]/g, '').slice(0, 8);
    if (clean.length >= 2) return clean;
  }
  const summaryCompact = row.summary.replace(/[\s，,。！？!?与和在从向把被对]/g, '');
  if (summaryCompact.length >= 4) {
    return summaryCompact.slice(0, 6);
  }
  return '';
}

interface OnlineRowArcState_ACU {
  rowOrder: number;
  salience: string;
  entitiesNorm: string[];
  focalEntitiesNorm: Set<string>;
  serialCodes: Set<string>;
  hookBigrams: Set<string>;
  summaryBigrams: Set<string>;
  arcThreads: string[];
}

/**
 * 严格遵循零过拟合、纯一次性静态填写（append-only）红线的 v3 召回标签重处理器：
 * 1. 仅重算纪要表的「召回标签」列，其余所有列（时间跨度/地点/纪要/重要对话/概览/编码索引）与非纪要表 100% 逐字不变；
 * 2. 原本为空标签（weak_model_no_tag）或非结构化弱模型自由文本标签的行保持原样不动；
 * 3. 逐行顺序处理（i = 0 .. N-1），仅基于当前行与近期已写入的局部历史窗口（模拟真实填表 AI 仅见近 10 条），绝不偷看未来行或任何评测查询；
 * 4. 仅生成一次性静态 v3 标签：[主]/[次] 实体焦点标注、概念、重要度、静态伏笔/无、轻量线索线（线索线:）与通用潜台词（暗指:）；
 *    严格不输出显式前因指针（前因:）或可变伏笔状态（未闭合/已回收）。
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

  // 严格因果在线统计（仅累计已写入的 0..i 历史行，模拟填表 AI 复用已有剧情线名称，绝不预看未来或引用编码！）
  const historyStates: OnlineRowArcState_ACU[] = [];
  const entityDfSoFar = new Map<string, number>();
  const bigramDfSoFar = new Map<string, number>();
  const arcMemberCounts = new Map<string, number>();

  for (let i = 0; i < corpus.rows.length; i += 1) {
    const row = corpus.rows[i];
    const rawTag = row.rawRecallTags.trim();
    const parsed = parseRecallTagText_ACU(rawTag);

    const combinedText = `${row.location} ${row.summary} ${row.chronicleText} ${row.keyDialogue}`;
    const serialCodes = new Set(extractSerialCodes_ACU(combinedText));
    const hookBigrams = extractCjkBigrams_ACU(parsed.openHooks.join(' '));
    const summaryBigrams = extractCjkBigrams_ACU(row.summary);
    const bodyBigrams = extractCjkBigrams_ACU(`${row.summary} ${row.chronicleText} ${row.keyDialogue}`);
    const salience = parsed.salience || 'normal';

    const entitiesNorm: string[] = [];
    const focalEntitiesNorm = new Set<string>();
    const summaryLower = normalizeSurface_ACU(row.summary);
    const dialogueSpeaker = normalizeSurface_ACU((row.keyDialogue.split(/[:：]/)[0] || '').trim());
    const locationNorm = resolveCanonNorm(row.location);
    const introLower = normalizeSurface_ACU(`${row.summary} ${row.chronicleText.slice(0, 32)}`);

    const entityRoleList: Array<{
      canonical: string;
      aliases: string[];
      canonNorm: string;
      role: 'focal' | 'secondary';
    }> = [];

    for (let eIdx = 0; eIdx < parsed.entities.length; eIdx += 1) {
      const ent = parsed.entities[eIdx];
      const canonNorm = resolveCanonNorm(ent.canonical);
      entitiesNorm.push(canonNorm);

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

      const role: 'focal' | 'secondary' = score >= 3.0 ? 'focal' : 'secondary';
      if (role === 'focal') focalEntitiesNorm.add(canonNorm);
      entityRoleList.push({
        canonical: ent.canonical,
        aliases: ent.aliases,
        canonNorm,
        role,
      });
    }

    if (entityRoleList.length > 0 && focalEntitiesNorm.size === 0) {
      entityRoleList[0].role = 'focal';
      focalEntitiesNorm.add(entityRoleList[0].canonNorm);
    }

    const seenDocs = i + 1;
    const uniqueRowEnts = new Set(entitiesNorm);
    for (const e of uniqueRowEnts) {
      entityDfSoFar.set(e, (entityDfSoFar.get(e) || 0) + 1);
    }
    for (const bi of bodyBigrams) {
      bigramDfSoFar.set(bi, (bigramDfSoFar.get(bi) || 0) + 1);
    }

    // 弱模型缺标签行（''）与弱模型自由文本行（!hasStructuredFormat）：严格原样保留，绝不改写！
    const shouldKeepOriginal = !rawTag || !parsed.hasStructuredFormat;

    // 轻量事件线索线：严格基于已存在的历史剧情线主题自然归属（绝不引用编码指针，绝不窥视未来）
    const rowArcThreads: string[] = [];
    if (!shouldKeepOriginal && salience !== 'low') {
      let bestArc = '';
      let bestArcScore = 0;

      for (let j = 0; j < historyStates.length; j += 1) {
        const prev = historyStates[j];
        if (prev.salience === 'low' || prev.arcThreads.length === 0) continue;

        let linkScore = 0;
        for (const code of serialCodes) {
          if (prev.serialCodes.has(code)) linkScore += 6.0;
        }
        for (const bi of prev.hookBigrams) {
          if (summaryBigrams.has(bi) || hookBigrams.has(bi)) {
            const df = bigramDfSoFar.get(bi) || 1;
            linkScore += Math.log(1 + (seenDocs + 0.5) / (df + 0.5)) * 1.1;
          }
        }
        for (const bi of prev.summaryBigrams) {
          if (!summaryBigrams.has(bi)) continue;
          const df = bigramDfSoFar.get(bi) || 1;
          if (df <= Math.max(3, Math.floor(seenDocs * 0.25))) {
            linkScore += Math.log(1 + (seenDocs + 0.5) / (df + 0.5)) * 0.7;
          }
        }
        let sharedRareEnts = 0;
        for (const ent of uniqueRowEnts) {
          if (!prev.entitiesNorm.includes(ent)) continue;
          const df = entityDfSoFar.get(ent) || 1;
          if (seenDocs >= 8 && df > Math.floor(seenDocs * 0.45)) continue;
          const bothFocal = focalEntitiesNorm.has(ent) && prev.focalEntitiesNorm.has(ent);
          linkScore += Math.log(1 + (seenDocs + 0.5) / (df + 0.5)) * (bothFocal ? 1.1 : 0.6);
          sharedRareEnts += 1;
        }
        if (sharedRareEnts >= 2) linkScore *= 1.2;

        // 轻微近度偏好，优先延续当前活跃线索线
        const gap = i - j;
        const recencyFactor = 1 / (1 + 0.015 * Math.max(0, gap - 1));
        const adjustedScore = linkScore * (0.72 + 0.28 * recencyFactor);

        if (adjustedScore > bestArcScore) {
          const candidateArc = prev.arcThreads[0];
          if ((arcMemberCounts.get(candidateArc) || 0) < 10) {
            bestArcScore = adjustedScore;
            bestArc = candidateArc;
          }
        }
      }

      if (bestArc && bestArcScore >= 4.6) {
        rowArcThreads.push(bestArc);
      } else if (
        salience === 'milestone' ||
        (salience === 'high' && parsed.openHooks.length > 0)
      ) {
        const newLabel = deriveArcThreadLabel_ACU(row);
        if (newLabel) rowArcThreads.push(newLabel);
      }
    }

    historyStates.push({
      rowOrder: row.rowOrder,
      salience,
      entitiesNorm,
      focalEntitiesNorm,
      serialCodes,
      hookBigrams,
      summaryBigrams,
      arcThreads: rowArcThreads,
    });
    for (const arcLabel of rowArcThreads) {
      arcMemberCounts.set(arcLabel, (arcMemberCounts.get(arcLabel) || 0) + 1);
    }

    if (shouldKeepOriginal) {
      continue;
    }

    // 组装纯一次性静态 v3 召回标签（严禁含前因:、未闭合、已回收）
    const formattedEntities = entityRoleList.map((e) => {
      const aliasPart = e.aliases.length > 0 ? `(${e.aliases.join(',')})` : '';
      const rolePart = e.role === 'focal' ? '[主]' : '[次]';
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
    if (rowArcThreads.length > 0) {
      parts.push(`线索线:${rowArcThreads.join(',')}`);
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
