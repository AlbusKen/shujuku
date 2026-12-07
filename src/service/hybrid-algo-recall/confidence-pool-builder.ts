import type { TableDataObject_ACU } from '../../shared/models/table-data';
import { BASE_CONCEPT_SLOTS_ACU } from './base-concepts';
import { extractTableCorpus_ACU } from './chronicle-extractor';
import { inferGenericSalience_ACU } from './recall-tag-parser';
import { matchPoolConcepts_ACU, matchPoolEntities_ACU, normalizeSurface_ACU } from './tokenizer';
import type {
  ChronicleRecallMeta_ACU,
  ConfidencePoolConcept_ACU,
  ConfidencePoolEdge_ACU,
  ConfidencePoolEntity_ACU,
  ConfidencePoolSnapshot_ACU,
  ExtractedChronicleRow_ACU,
  ExtractedTableCorpus_ACU,
  RecallTagEntityRole_ACU,
} from './types';

/** 指纹 LRU 缓存上限（严格有界，不跨分支污染） */
export const CONFIDENCE_POOL_CACHE_MAX_ACU = 8;

const TOP_COOCCURRENCE_EDGES_PER_ENTITY_ACU = 8;
const TOP_COOCCURRENCE_EDGES_PER_CONCEPT_ACU = 12;
const MIN_COOCCURRENCE_COUNT_ACU = 2;

interface ConfidencePoolCacheEntry_ACU {
  pool: ConfidencePoolSnapshot_ACU;
  corpus: ExtractedTableCorpus_ACU;
}

const confidencePoolLruCache_ACU = new Map<string, ConfidencePoolCacheEntry_ACU>();

/** 清空可置信池指纹缓存（供测试或显式内存释放使用）。 */
export function clearConfidencePoolCache_ACU(): void {
  confidencePoolLruCache_ACU.clear();
}

/** 读取当前可置信池指纹缓存条目数（便于验证 LRU 上限）。 */
export function getConfidencePoolCacheSize_ACU(): number {
  return confidencePoolLruCache_ACU.size;
}

/**
 * 为任意 TableDataObject_ACU 计算轻量内容指纹（双 32 位 FNV-1a）。
 * 任何 sheet 增删、行增删、单元格修改都会改变指纹，确保多分支与零层零串台。
 */
export function computeTableDataFingerprint_ACU(
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined,
): string {
  if (!tableData || typeof tableData !== 'object') return 'empty:0:0';

  let h1 = 2166136261 | 0;
  let h2 = 33554467 | 0;

  const sheetKeys = Object.keys(tableData)
    .filter((key) => key.startsWith('sheet_'))
    .sort();

  let totalRows = 0;
  for (let k = 0; k < sheetKeys.length; k += 1) {
    const key = sheetKeys[k];
    const sheet = tableData[key];
    if (!sheet || typeof sheet !== 'object' || !Array.isArray(sheet.content)) continue;

    for (let i = 0; i < key.length; i += 1) {
      const code = key.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 16777619);
      h2 = Math.imul(h2 ^ code, 2246822519);
    }
    h1 = Math.imul(h1 ^ 31, 16777619);
    h2 = Math.imul(h2 ^ 31, 2246822519);

    const sheetName = String(sheet.name ?? '');
    for (let i = 0; i < sheetName.length; i += 1) {
      const code = sheetName.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 16777619);
      h2 = Math.imul(h2 ^ code, 2246822519);
    }
    h1 = Math.imul(h1 ^ 31, 16777619);
    h2 = Math.imul(h2 ^ 31, 2246822519);

    const content = sheet.content as unknown[][];
    const rowLen = content.length;
    totalRows += rowLen;
    const lenCode = rowLen & 0xffff;
    h1 = Math.imul(h1 ^ lenCode, 16777619);
    h2 = Math.imul(h2 ^ lenCode, 2246822519);

    for (let r = 0; r < rowLen; r += 1) {
      const row = content[r];
      if (!Array.isArray(row)) continue;
      for (let c = 0; c < row.length; c += 1) {
        const cell = row[c];
        if (cell !== null && cell !== undefined) {
          const str = typeof cell === 'string' ? cell : String(cell);
          const len = str.length;
          let cellHash = 2166136261 | 0;
          for (let i = 0; i < len; i += 1) {
            cellHash = Math.imul(cellHash ^ str.charCodeAt(i), 16777619);
          }
          h1 = Math.imul(h1 ^ cellHash ^ len, 16777619);
          h2 = Math.imul(h2 ^ ((cellHash >>> 16) ^ (cellHash & 0xffff) ^ len), 2246822519);
        } else {
          h1 = Math.imul(h1 ^ 29, 16777619);
          h2 = Math.imul(h2 ^ 29, 2246822519);
        }
      }
      h1 = Math.imul(h1 ^ 30, 16777619);
      h2 = Math.imul(h2 ^ 30, 2246822519);
    }
  }

  return `fp_${sheetKeys.length}_${totalRows}_${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

function buildFirstCharIndex_ACU(sortedTerms: string[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (let i = 0; i < sortedTerms.length; i += 1) {
    const term = sortedTerms[i];
    if (!term) continue;
    const first = term[0];
    const bucket = index.get(first);
    if (bucket) bucket.push(term);
    else index.set(first, [term]);
  }
  return index;
}

function sortByLengthDesc_ACU(items: Iterable<string>): string[] {
  return Array.from(items).sort((a, b) => b.length - a.length || a.localeCompare(b));
}

function computeSmoothedIdf_ACU(docCount: number, df: number): number {
  const n = Math.max(1, docCount);
  const clampedDf = Math.max(0, Math.min(n, df));
  return Math.log(1 + (n - clampedDf + 0.5) / (clampedDf + 0.5));
}

function addTermToConceptIndex_ACU(
  termToConceptIds: Map<string, string[]>,
  rawTerm: string,
  conceptId: string,
): void {
  const norm = normalizeSurface_ACU(rawTerm);
  if (norm.length < 2) return;
  const list = termToConceptIds.get(norm);
  if (!list) {
    termToConceptIds.set(norm, [conceptId]);
  } else if (!list.includes(conceptId)) {
    list.push(conceptId);
  }
}

function rebuildSurfaceIndices_ACU(
  aliasToEntityId: Map<string, string>,
  termToConceptIds: Map<string, string[]>,
): {
  sortedEntitySurfaces: string[];
  entitySurfacesByFirstChar: Map<string, string[]>;
  sortedConceptTerms: string[];
  conceptTermsByFirstChar: Map<string, string[]>;
} {
  const sortedEntitySurfaces = sortByLengthDesc_ACU(
    Array.from(aliasToEntityId.keys()).filter((s) => s.length >= 2),
  );
  const sortedConceptTerms = sortByLengthDesc_ACU(
    Array.from(termToConceptIds.keys()).filter((t) => t.length >= 2),
  );
  return {
    sortedEntitySurfaces,
    entitySurfacesByFirstChar: buildFirstCharIndex_ACU(sortedEntitySurfaces),
    sortedConceptTerms,
    conceptTermsByFirstChar: buildFirstCharIndex_ACU(sortedConceptTerms),
  };
}

/**
 * 纯函数从提取后的语料确定性构建动态可置信池：
 * - L1 硬源（非纪要/非大总结表）：confidence = 1.0, tier = 'verified'
 * - 基础概念槽（10 组跨题材通用骨架）：初始 confidence = 0.65
 * - L2 软源折叠（纪要表「召回标签」列）：初始 0.55，命中 L1 或在 >=2 条独立纪要复现自动晋升 trusted (0.85~0.95)
 * - L3 统计源：实体/概念 DF/IDF + 1-hop 正向 PMI 共现图（cooc >= 2 且 PMI > 0，每实体 Top-8 边）
 */
export function buildConfidencePoolFromCorpus_ACU(
  corpus: ExtractedTableCorpus_ACU,
  fingerprint: string,
): ConfidencePoolSnapshot_ACU {
  const entitiesById = new Map<string, ConfidencePoolEntity_ACU>();
  const aliasToEntityId = new Map<string, string>();
  const conceptsById = new Map<string, ConfidencePoolConcept_ACU>();
  const termToConceptIds = new Map<string, string[]>();

  // 辅助：注册实体表层词（保留已有更高置信度的归属，避免被低置信度覆盖）
  const registerAlias = (surface: string, entityId: string, forceOverwrite = false) => {
    const norm = normalizeSurface_ACU(surface);
    if (norm.length < 2) return;
    if (forceOverwrite || !aliasToEntityId.has(norm)) {
      aliasToEntityId.set(norm, entityId);
    }
  };

  // =========================================================================
  // 1. L1 硬源同步（confidence = 1.0, verified）
  // =========================================================================
  for (const hard of corpus.hardEntities) {
    const normCanonical = normalizeSurface_ACU(hard.canonical);
    if (normCanonical.length < 2) continue;

    // 检查是否已有匹配实体（规范名或任一别名）
    let existingId = aliasToEntityId.get(normCanonical);
    if (!existingId) {
      for (const alias of hard.aliases) {
        const found = aliasToEntityId.get(normalizeSurface_ACU(alias));
        if (found) {
          existingId = found;
          break;
        }
      }
    }

    if (existingId) {
      const entity = entitiesById.get(existingId)!;
      const aliasSet = new Set(entity.aliases.map((a) => normalizeSurface_ACU(a)));
      const canonicalLower = normalizeSurface_ACU(entity.canonical);
      for (const surface of [hard.canonical, ...hard.aliases]) {
        const norm = normalizeSurface_ACU(surface);
        if (norm.length >= 2 && norm !== canonicalLower && !aliasSet.has(norm)) {
          aliasSet.add(norm);
          entity.aliases.push(surface);
        }
        registerAlias(surface, existingId, true);
      }
      if (hard.sourceTableName && !entity.sourceTables?.includes(hard.sourceTableName)) {
        entity.sourceTables = [...(entity.sourceTables || []), hard.sourceTableName];
      }
    } else {
      const entityId = `ent:${hard.canonical}`;
      const uniqueAliases = Array.from(
        new Set(
          hard.aliases.filter(
            (a) => normalizeSurface_ACU(a).length >= 2 && normalizeSurface_ACU(a) !== normCanonical,
          ),
        ),
      );
      const entity: ConfidencePoolEntity_ACU = {
        id: entityId,
        canonical: hard.canonical,
        category: hard.category,
        aliases: uniqueAliases,
        confidence: 1.0,
        tier: 'verified',
        source: 'table_hard',
        mentionCount: 0,
        df: 0,
        idf: 1.0,
        lastSeenRowOrder: -1,
        sourceTables: hard.sourceTableName ? [hard.sourceTableName] : [],
      };
      entitiesById.set(entityId, entity);
      registerAlias(hard.canonical, entityId, true);
      for (const alias of uniqueAliases) {
        registerAlias(alias, entityId, true);
      }
    }
  }

  // =========================================================================
  // 2. 10 组跨题材基础概念槽骨架（初始 confidence = 0.65）
  // =========================================================================
  const baseTermToConceptIds = new Map<string, string[]>();
  for (const slot of BASE_CONCEPT_SLOTS_ACU) {
    const concept: ConfidencePoolConcept_ACU = {
      id: slot.id,
      label: slot.label,
      terms: [...slot.terms],
      confidence: slot.initialConfidence,
      tier: 'provisional',
      isBaseSlot: true,
      mentionCount: 0,
      df: 0,
      idf: 1.0,
    };
    conceptsById.set(slot.id, concept);
    addTermToConceptIndex_ACU(termToConceptIds, slot.label, slot.id);
    addTermToConceptIndex_ACU(baseTermToConceptIds, slot.label, slot.id);
    for (const term of slot.terms) {
      addTermToConceptIndex_ACU(termToConceptIds, term, slot.id);
      addTermToConceptIndex_ACU(baseTermToConceptIds, term, slot.id);
    }
  }
  const sortedBaseTerms = sortByLengthDesc_ACU(baseTermToConceptIds.keys());

  // =========================================================================
  // 3. L2 软源折叠（按有效纪要行顺序折叠召回标签，独立行计数用于晋升）
  // =========================================================================
  const entityDistinctRows = new Map<string, Set<string>>();
  const conceptDistinctRows = new Map<string, Set<string>>();
  const explicitRowEntities = new Map<string, Set<string>>();
  const explicitRowConcepts = new Map<string, Set<string>>();
  const rowDiscoveredAliases = new Map<string, Record<string, string[]>>();
  const rowEntityRoles = new Map<string, Record<string, RecallTagEntityRole_ACU>>();

  // v3：预建编码索引 -> rowId 映射（用于校验显式前因编码、过滤幻觉与自指）
  const codeToRowId = new Map<string, string>();
  for (const row of corpus.rows) {
    const codeKey = row.indexCode.trim().toUpperCase();
    if (codeKey && !codeToRowId.has(codeKey)) {
      codeToRowId.set(codeKey, row.rowId);
    }
    const rowIdKey = row.rowId.trim().toUpperCase();
    if (rowIdKey && !codeToRowId.has(rowIdKey)) {
      codeToRowId.set(rowIdKey, row.rowId);
    }
  }

  const markEntityRow = (entityId: string, row: ExtractedChronicleRow_ACU) => {
    let set = entityDistinctRows.get(entityId);
    if (!set) {
      set = new Set<string>();
      entityDistinctRows.set(entityId, set);
    }
    set.add(row.rowId);
    const entity = entitiesById.get(entityId);
    if (entity) {
      entity.lastSeenRowOrder = Math.max(entity.lastSeenRowOrder, row.rowOrder);
    }
  };

  const markConceptRow = (conceptId: string, rowId: string) => {
    let set = conceptDistinctRows.get(conceptId);
    if (!set) {
      set = new Set<string>();
      conceptDistinctRows.set(conceptId, set);
    }
    set.add(rowId);
  };

  for (const row of corpus.rows) {
    const rowEntSet = new Set<string>();
    const rowConSet = new Set<string>();
    const aliasesMap: Record<string, string[]> = {};
    const rolesMap: Record<string, RecallTagEntityRole_ACU> = {};

    const recordEntityRole = (entityId: string, role?: RecallTagEntityRole_ACU) => {
      if (!role) return;
      if (role === 'focal' || !rolesMap[entityId]) {
        rolesMap[entityId] = role;
      }
    };

    // 3a. 折叠召回标签中的实体与别名
    for (const tagEntity of row.parsedRecallTags.entities) {
      const candidates = [tagEntity.canonical, ...tagEntity.aliases];
      let matchedEntityId: string | undefined;

      // 优先匹配已有的高置信实体（尤其是 L1 硬源实体）
      for (const candidate of candidates) {
        const found = aliasToEntityId.get(normalizeSurface_ACU(candidate));
        if (found) {
          matchedEntityId = found;
          break;
        }
      }

      if (matchedEntityId) {
        const entity = entitiesById.get(matchedEntityId)!;
        const canonicalNorm = normalizeSurface_ACU(entity.canonical);
        const existingAliasNorms = new Set(entity.aliases.map((a) => normalizeSurface_ACU(a)));
        const addedAliases: string[] = [];

        for (const surface of candidates) {
          const norm = normalizeSurface_ACU(surface);
          if (norm.length >= 2 && norm !== canonicalNorm && !existingAliasNorms.has(norm)) {
            existingAliasNorms.add(norm);
            entity.aliases.push(surface);
            addedAliases.push(surface);
            registerAlias(surface, matchedEntityId, false);
          }
        }
        if (entity.source === 'table_hard') {
          entity.source = 'merged';
        }
        if (addedAliases.length > 0) {
          aliasesMap[matchedEntityId] = Array.from(
            new Set([...(aliasesMap[matchedEntityId] || []), ...addedAliases]),
          );
        }
        rowEntSet.add(matchedEntityId);
        recordEntityRole(matchedEntityId, tagEntity.role);
        markEntityRow(matchedEntityId, row);
      } else {
        const normCanonical = normalizeSurface_ACU(tagEntity.canonical);
        if (normCanonical.length < 2) continue;
        const entityId = `ent:${tagEntity.canonical}`;
        const uniqueAliases = Array.from(
          new Set(
            tagEntity.aliases.filter(
              (a) =>
                normalizeSurface_ACU(a).length >= 2 && normalizeSurface_ACU(a) !== normCanonical,
            ),
          ),
        );
        const newEntity: ConfidencePoolEntity_ACU = {
          id: entityId,
          canonical: tagEntity.canonical,
          category: 'other',
          aliases: uniqueAliases,
          confidence: 0.55,
          tier: 'provisional',
          source: 'fill_ai',
          mentionCount: 0,
          df: 0,
          idf: 1.0,
          lastSeenRowOrder: row.rowOrder,
        };
        entitiesById.set(entityId, newEntity);
        registerAlias(tagEntity.canonical, entityId, false);
        for (const alias of uniqueAliases) {
          registerAlias(alias, entityId, false);
        }
        if (uniqueAliases.length > 0) {
          aliasesMap[entityId] = [...uniqueAliases];
        }
        rowEntSet.add(entityId);
        recordEntityRole(entityId, tagEntity.role);
        markEntityRow(entityId, row);
      }
    }

    // 3b. 折叠召回标签中的概念与暗指/潜台词（优先收敛至基础概念槽，新概念动态注册并与基础槽建立桥接）
    for (const rawConcept of row.parsedRecallTags.concepts) {
      const normConcept = normalizeSurface_ACU(rawConcept);
      if (normConcept.length < 2) continue;

      const exactMatchedConceptIds = termToConceptIds.get(normConcept);
      if (exactMatchedConceptIds && exactMatchedConceptIds.length > 0) {
        for (const conceptId of exactMatchedConceptIds) {
          rowConSet.add(conceptId);
          markConceptRow(conceptId, row.rowId);
        }
        continue;
      }

      // 动态概念节点
      const dynamicConceptId = `concept:${rawConcept}`;
      let dynamicConcept = conceptsById.get(dynamicConceptId);
      const isNewDynamicConcept = !dynamicConcept;
      if (!dynamicConcept) {
        dynamicConcept = {
          id: dynamicConceptId,
          label: rawConcept,
          terms: [rawConcept],
          confidence: 0.55,
          tier: 'provisional',
          isBaseSlot: false,
          mentionCount: 0,
          df: 0,
          idf: 1.0,
        };
        conceptsById.set(dynamicConceptId, dynamicConcept);
      }
      addTermToConceptIndex_ACU(termToConceptIds, rawConcept, dynamicConceptId);
      rowConSet.add(dynamicConceptId);
      markConceptRow(dynamicConceptId, row.rowId);

      // 若动态概念复合词包含基础概念槽核心触发词（例如“医疗补给”含“医疗”“补给”），同步收敛关联基础槽
      if (isNewDynamicConcept) {
        for (const baseTerm of sortedBaseTerms) {
          if (baseTerm.length >= 2 && normConcept.includes(baseTerm)) {
            const baseIds = baseTermToConceptIds.get(baseTerm) || [];
            for (const baseId of baseIds) {
              addTermToConceptIndex_ACU(termToConceptIds, rawConcept, baseId);
            }
          }
        }
      }
      const linkedIds = termToConceptIds.get(normConcept) || [];
      for (const linkedId of linkedIds) {
        if (linkedId !== dynamicConceptId) {
          rowConSet.add(linkedId);
          markConceptRow(linkedId, row.rowId);
        }
      }
    }

    // 3c. v3 暗指/潜台词词条注册为概念检索触发词（不强行向每行注入额外显式基础槽，避免稀释全库概念 IDF）
    for (const rawCue of row.parsedRecallTags.subtextCues || []) {
      const normCue = normalizeSurface_ACU(rawCue);
      if (normCue.length < 2) continue;
      if (termToConceptIds.has(normCue)) continue;
      for (const baseTerm of sortedBaseTerms) {
        if (baseTerm.length >= 2 && normCue.includes(baseTerm)) {
          const baseIds = baseTermToConceptIds.get(baseTerm) || [];
          for (const baseId of baseIds) {
            addTermToConceptIndex_ACU(termToConceptIds, rawCue, baseId);
          }
        }
      }
    }

    explicitRowEntities.set(row.rowId, rowEntSet);
    explicitRowConcepts.set(row.rowId, rowConSet);
    rowDiscoveredAliases.set(row.rowId, aliasesMap);
    rowEntityRoles.set(row.rowId, rolesMap);
  }

  // 构建表层词索引以支持正文扫描（确保弱模型无召回标签时同样可覆盖池实体与概念）
  const surfaceIndices = rebuildSurfaceIndices_ACU(aliasToEntityId, termToConceptIds);

  const interimPool: ConfidencePoolSnapshot_ACU = {
    fingerprint,
    chronicleRowCount: corpus.rows.length,
    entitiesById,
    aliasToEntityId,
    sortedEntitySurfaces: surfaceIndices.sortedEntitySurfaces,
    entitySurfacesByFirstChar: surfaceIndices.entitySurfacesByFirstChar,
    conceptsById,
    termToConceptIds,
    sortedConceptTerms: surfaceIndices.sortedConceptTerms,
    conceptTermsByFirstChar: surfaceIndices.conceptTermsByFirstChar,
    cooccurrenceEdges: new Map(),
    rowMetaByRowId: new Map(),
  };

  // =========================================================================
  // 4. 全行扫描（合并标签特征 + 正文/地点/对话特征，完成实体晋升、因果边与事件线元数据）
  // =========================================================================
  const rowMetaByRowId = new Map<string, ChronicleRecallMeta_ACU>();
  const arcThreadRowIds = new Map<string, string[]>();
  const causalPrevRowIdsByRowId = new Map<string, string[]>();
  const causalNextRowIdsByRowId = new Map<string, string[]>();

  for (const row of corpus.rows) {
    const expEntities = new Set<string>(explicitRowEntities.get(row.rowId) || []);
    const expConcepts = new Set<string>(explicitRowConcepts.get(row.rowId) || []);

    // 地点列命中也属于显式高权重实体
    if (row.location) {
      for (const m of matchPoolEntities_ACU(row.location, interimPool)) {
        expEntities.add(m.entityId);
      }
    }

    const allEntities = new Set<string>(expEntities);
    const allConcepts = new Set<string>(expConcepts);
    const subtextCues = [...(row.parsedRecallTags.subtextCues || [])];

    const fullText = [
      row.location,
      row.summary,
      row.keyDialogue,
      row.chronicleText,
      row.parsedRecallTags.freeTerms.join(' '),
      row.parsedRecallTags.openHooks.join(' '),
      subtextCues.join(' '),
    ]
      .filter(Boolean)
      .join(' ');

    for (const m of matchPoolEntities_ACU(fullText, interimPool)) {
      allEntities.add(m.entityId);
    }
    const matchedConcepts = matchPoolConcepts_ACU(fullText, interimPool);
    for (const conceptId of matchedConcepts.keys()) {
      allConcepts.add(conceptId);
    }

    for (const entityId of allEntities) {
      markEntityRow(entityId, row);
    }
    for (const conceptId of allConcepts) {
      markConceptRow(conceptId, row.rowId);
    }

    // v3：校验显式因果前驱编码（自动过滤语料中不存在的幻觉编码与自指）
    const validCausalPrevCodes: string[] = [];
    const validCausalPrevRowIds: string[] = [];
    const seenPrevRowIds = new Set<string>();
    for (const rawCode of row.parsedRecallTags.causalPrevCodes || []) {
      const upper = rawCode.trim().toUpperCase();
      if (!upper) continue;
      const targetRowId = codeToRowId.get(upper);
      if (!targetRowId || targetRowId === row.rowId || seenPrevRowIds.has(targetRowId)) {
        continue;
      }
      seenPrevRowIds.add(targetRowId);
      validCausalPrevCodes.push(upper);
      validCausalPrevRowIds.push(targetRowId);

      const nextList = causalNextRowIdsByRowId.get(targetRowId);
      if (nextList) {
        if (!nextList.includes(row.rowId)) nextList.push(row.rowId);
      } else {
        causalNextRowIdsByRowId.set(targetRowId, [row.rowId]);
      }
    }
    if (validCausalPrevRowIds.length > 0) {
      causalPrevRowIdsByRowId.set(row.rowId, validCausalPrevRowIds);
    }

    // v3：收集规范化事件线索线（arc:<name>）
    const rowArcThreads: string[] = [];
    const seenArcIds = new Set<string>();
    for (const rawThread of row.parsedRecallTags.arcThreads || []) {
      const normThread = normalizeSurface_ACU(rawThread);
      if (normThread.length < 2) continue;
      const arcId = `arc:${normThread}`;
      if (seenArcIds.has(arcId)) continue;
      seenArcIds.add(arcId);
      rowArcThreads.push(arcId);
      const list = arcThreadRowIds.get(arcId);
      if (list) list.push(row.rowId);
      else arcThreadRowIds.set(arcId, [row.rowId]);
    }

    const salience =
      row.parsedRecallTags.salience ||
      inferGenericSalience_ACU([row.summary, row.chronicleText, row.keyDialogue].filter(Boolean).join(' '));

    rowMetaByRowId.set(row.rowId, {
      rowId: row.rowId,
      indexCode: row.indexCode,
      entities: Array.from(allEntities),
      explicitEntities: Array.from(expEntities),
      entityRoles: rowEntityRoles.get(row.rowId) || {},
      aliases: rowDiscoveredAliases.get(row.rowId) || {},
      concepts: Array.from(allConcepts),
      explicitConcepts: Array.from(expConcepts),
      salience,
      openHooks: [...row.parsedRecallTags.openHooks],
      hookStatus: row.parsedRecallTags.hookStatus ?? null,
      causalPrevCodes: validCausalPrevCodes,
      arcThreads: rowArcThreads,
      subtextCues,
      hasRecallTag: row.parsedRecallTags.hasStructuredFormat,
      schemaVersion: 1,
    });
  }

  // =========================================================================
  // 5. L2 晋升与 L3 统计源派生（DF/IDF + 1-hop 正向 PMI 共现图）
  // =========================================================================
  const totalDocs = corpus.rows.length;

  for (const [entityId, entity] of entitiesById) {
    const distinctCount = entityDistinctRows.get(entityId)?.size || 0;
    entity.mentionCount = distinctCount;
    entity.df = distinctCount;
    entity.idf = computeSmoothedIdf_ACU(totalDocs, distinctCount);

    // 晋升规则：非 L1 硬源在 >= 2 条独立纪要复现时自动晋升为 trusted (0.85~0.95)
    if (entity.tier !== 'verified' && distinctCount >= 2) {
      entity.tier = 'trusted';
      entity.confidence = Math.min(0.95, Number((0.85 + 0.02 * (distinctCount - 2)).toFixed(4)));
    }
  }

  for (const [conceptId, concept] of conceptsById) {
    const distinctCount = conceptDistinctRows.get(conceptId)?.size || 0;
    concept.mentionCount = distinctCount;
    concept.df = distinctCount;
    concept.idf = computeSmoothedIdf_ACU(totalDocs, distinctCount);

    if (distinctCount >= 2) {
      concept.tier = 'trusted';
      const baseFloor = concept.isBaseSlot ? 0.85 : 0.82;
      concept.confidence = Math.min(
        0.95,
        Number((baseFloor + 0.015 * (distinctCount - 2)).toFixed(4)),
      );
    }
  }

  // 1-hop 正向 PMI 共现图（仅统计当前有效纪要行，严禁跨 2-hop）
  const cooccurrenceEdges = new Map<string, ConfidencePoolEdge_ACU[]>();
  if (totalDocs >= 2) {
    const pairCounts = new Map<string, number>();
    const entityEntityKey = (a: string, b: string) => (a < b ? `EE\u0000${a}\u0000${b}` : `EE\u0000${b}\u0000${a}`);
    const entityConceptKey = (e: string, c: string) => `EC\u0000${e}\u0000${c}`;
    const conceptConceptKey = (a: string, b: string) =>
      a < b ? `CC\u0000${a}\u0000${b}` : `CC\u0000${b}\u0000${a}`;

    // 过滤过高覆盖率（>75% 文档出现）的“主角/全剧通用节点”，避免共现图被泛化污染
    const maxEntityDfForGraph = Math.max(2, Math.floor(totalDocs * 0.75));
    const maxConceptDfForGraph = Math.max(2, Math.floor(totalDocs * 0.65));

    for (const meta of rowMetaByRowId.values()) {
      const ents = meta.entities.filter((id) => {
        const ent = entitiesById.get(id);
        return ent && ent.df >= MIN_COOCCURRENCE_COUNT_ACU && ent.df <= maxEntityDfForGraph;
      });
      const cons = meta.concepts.filter((id) => {
        const con = conceptsById.get(id);
        return con && con.df >= MIN_COOCCURRENCE_COUNT_ACU && con.df <= maxConceptDfForGraph;
      });

      // Entity <-> Entity 共现
      for (let i = 0; i < ents.length; i += 1) {
        for (let j = i + 1; j < ents.length; j += 1) {
          const key = entityEntityKey(ents[i], ents[j]);
          pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
        }
      }

      // Entity <-> Concept 双向共现
      for (let i = 0; i < ents.length; i += 1) {
        for (let j = 0; j < cons.length; j += 1) {
          const key = entityConceptKey(ents[i], cons[j]);
          pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
        }
      }

      // Concept <-> Concept 双向共现
      for (let i = 0; i < cons.length; i += 1) {
        for (let j = i + 1; j < cons.length; j += 1) {
          const key = conceptConceptKey(cons[i], cons[j]);
          pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
        }
      }
    }

    const pushEdge = (edge: ConfidencePoolEdge_ACU) => {
      const list = cooccurrenceEdges.get(edge.sourceId);
      if (list) list.push(edge);
      else cooccurrenceEdges.set(edge.sourceId, [edge]);
    };

    for (const [key, cooc] of pairCounts) {
      if (cooc < MIN_COOCCURRENCE_COUNT_ACU) continue;
      const [kind, firstId, secondId] = key.split('\u0000');

      if (kind === 'EE') {
        const dfA = entitiesById.get(firstId)?.df || 0;
        const dfB = entitiesById.get(secondId)?.df || 0;
        if (dfA <= 0 || dfB <= 0) continue;
        const pmi = Math.log((cooc * totalDocs) / (dfA * dfB));
        if (pmi <= 0) continue;
        const freqFactor = Math.min(1, Math.log2(1 + cooc) / 3);
        const weight = Number(((pmi / (pmi + 1.5)) * (0.55 + 0.45 * freqFactor)).toFixed(4));
        pushEdge({
          sourceId: firstId,
          targetId: secondId,
          targetKind: 'entity',
          cooccurrenceCount: cooc,
          pmi: Number(pmi.toFixed(4)),
          weight,
        });
        pushEdge({
          sourceId: secondId,
          targetId: firstId,
          targetKind: 'entity',
          cooccurrenceCount: cooc,
          pmi: Number(pmi.toFixed(4)),
          weight,
        });
      } else if (kind === 'EC') {
        const dfE = entitiesById.get(firstId)?.df || 0;
        const dfC = conceptsById.get(secondId)?.df || 0;
        if (dfE <= 0 || dfC <= 0) continue;
        const pmi = Math.log((cooc * totalDocs) / (dfE * dfC));
        if (pmi <= 0) continue;
        const freqFactor = Math.min(1, Math.log2(1 + cooc) / 3);
        // Entity<->Concept 边略微保守于 Entity<->Entity 边（×0.85），防止概念过度发散
        const weight = Number((0.85 * (pmi / (pmi + 1.5)) * (0.55 + 0.45 * freqFactor)).toFixed(4));
        pushEdge({
          sourceId: firstId,
          targetId: secondId,
          targetKind: 'concept',
          cooccurrenceCount: cooc,
          pmi: Number(pmi.toFixed(4)),
          weight,
        });
        pushEdge({
          sourceId: secondId,
          targetId: firstId,
          targetKind: 'entity',
          cooccurrenceCount: cooc,
          pmi: Number(pmi.toFixed(4)),
          weight,
        });
      } else if (kind === 'CC') {
        const dfA = conceptsById.get(firstId)?.df || 0;
        const dfB = conceptsById.get(secondId)?.df || 0;
        if (dfA <= 0 || dfB <= 0) continue;
        const pmi = Math.log((cooc * totalDocs) / (dfA * dfB));
        if (pmi <= 0) continue;
        const freqFactor = Math.min(1, Math.log2(1 + cooc) / 3);
        const weight = Number((0.8 * (pmi / (pmi + 1.5)) * (0.55 + 0.45 * freqFactor)).toFixed(4));
        pushEdge({
          sourceId: firstId,
          targetId: secondId,
          targetKind: 'concept',
          cooccurrenceCount: cooc,
          pmi: Number(pmi.toFixed(4)),
          weight,
        });
        pushEdge({
          sourceId: secondId,
          targetId: firstId,
          targetKind: 'concept',
          cooccurrenceCount: cooc,
          pmi: Number(pmi.toFixed(4)),
          weight,
        });
      }
    }

    // 实体节点保留 Top-8 邻接边，概念节点保留 Top-12 邻接边
    for (const [sourceId, edges] of cooccurrenceEdges) {
      edges.sort(
        (a, b) =>
          b.weight - a.weight ||
          b.cooccurrenceCount - a.cooccurrenceCount ||
          b.pmi - a.pmi ||
          a.targetId.localeCompare(b.targetId),
      );
      const maxEdges = sourceId.startsWith('concept:')
        ? TOP_COOCCURRENCE_EDGES_PER_CONCEPT_ACU
        : TOP_COOCCURRENCE_EDGES_PER_ENTITY_ACU;
      if (edges.length > maxEdges) {
        cooccurrenceEdges.set(sourceId, edges.slice(0, maxEdges));
      }
    }
  }

  return {
    ...interimPool,
    cooccurrenceEdges,
    rowMetaByRowId,
    codeToRowId,
    arcThreadRowIds,
    causalPrevRowIdsByRowId,
    causalNextRowIdsByRowId,
  };
}

export interface BuildConfidencePoolOptions_ACU {
  /** 为 true 时跳过 LRU 缓存强制重新计算 */
  bypassCache?: boolean;
  /** 可选预先提取的语料，避免外层重复扫描 tableData */
  preExtractedCorpus?: ExtractedTableCorpus_ACU;
}

/**
 * 同指纹原子返回可置信池与提取后的纪要语料，命中 LRU 时彻底避免重复解析表格。
 */
export function buildConfidencePoolWithCorpus_ACU(
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined,
  options: BuildConfidencePoolOptions_ACU = {},
): { pool: ConfidencePoolSnapshot_ACU; corpus: ExtractedTableCorpus_ACU } {
  const fingerprint = computeTableDataFingerprint_ACU(tableData);

  if (!options.bypassCache) {
    const cached = confidencePoolLruCache_ACU.get(fingerprint);
    if (cached) {
      confidencePoolLruCache_ACU.delete(fingerprint);
      confidencePoolLruCache_ACU.set(fingerprint, cached);
      return cached;
    }
  }

  const corpus = options.preExtractedCorpus || extractTableCorpus_ACU(tableData);
  const pool = buildConfidencePoolFromCorpus_ACU(corpus, fingerprint);
  const entry: ConfidencePoolCacheEntry_ACU = { pool, corpus };

  if (!options.bypassCache) {
    confidencePoolLruCache_ACU.set(fingerprint, entry);
    if (confidencePoolLruCache_ACU.size > CONFIDENCE_POOL_CACHE_MAX_ACU) {
      const oldestKey = confidencePoolLruCache_ACU.keys().next().value as string | undefined;
      if (oldestKey !== undefined) {
        confidencePoolLruCache_ACU.delete(oldestKey);
      }
    }
  }

  return entry;
}

/**
 * 纯函数构建动态可置信池（带按轻量指纹索引的 8 容量有界 LRU 缓存）。
 * 零全局可变状态池：每次缓存项均由输入 tableData 确定性派生，切分支/删行指纹立变。
 */
export function buildConfidencePool_ACU(
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined,
  options: BuildConfidencePoolOptions_ACU = {},
): ConfidencePoolSnapshot_ACU {
  return buildConfidencePoolWithCorpus_ACU(tableData, options).pool;
}
