// ═══════════════════════════════════════════════════════════════
// service/settings/settings-template-loader.ts — 模板只读读取、校验与内存归一化
//
// 读写拆分：
// - 本模块只负责读取、严格校验、归一化已存储模板以及构建内存默认模板，
//   不执行任何持久化写回。
// - 存储读取失败或模板损坏时抛出结构化 ConfigStorageReadError_ACU，
//   严禁静默伪装为空状态或在读取期覆盖原文。
// ═══════════════════════════════════════════════════════════════

import { getProfileTemplateKey_ACU, normalizeIsolationCode_ACU } from '../../shared/data-constants';
import { DEFAULT_TABLE_TEMPLATE_ACU, ORIGINAL_DEFAULT_TABLE_TEMPLATE_ACU } from '../../shared/defaults-json.js';
import { ConfigStorageReadError_ACU } from '../../data/storage/config-read';
import { readProfileTemplateFromStorage_ACU } from '../../data/repositories/profile-repo';
import { safeJsonParse_ACU } from '../../shared/json-helpers';
import { ensureSheetOrderNumbers_ACU } from '../../shared/utils';
import { sanitizeChatSheetsObject_ACU } from '../template/chat-scope';

export type ProfileTemplateReadResult_ACU =
  | { status: 'missing'; raw: null; parsed: null }
  | { status: 'present'; raw: string; parsed: Record<string, any> };

function parseTableTemplateObjectFromString_ACU(templateStr: any): any {
  if (!templateStr) return null;
  const first = typeof templateStr === 'string' ? safeJsonParse_ACU(templateStr, null) : templateStr;
  return typeof first === 'string' ? safeJsonParse_ACU(first, null) : first;
}

function buildTemplateSignatureSet_ACU(templateObj: any): Set<string> {
  const signatures = new Set<string>();
  if (!templateObj || typeof templateObj !== 'object' || Array.isArray(templateObj)) return signatures;
  Object.keys(templateObj).forEach((key) => {
    const sheet = templateObj[key];
    if (!sheet?.name || !Array.isArray(sheet.content?.[0])) return;
    signatures.add(`${sheet.name}::${JSON.stringify(sheet.content[0])}`);
  });
  return signatures;
}

function setsEqual_ACU(left: Set<string>, right: Set<string>): boolean {
  if (left.size !== right.size) return false;
  for (const item of left) {
    if (!right.has(item)) return false;
  }
  return true;
}

export function isDefaultTableTemplateCandidate_ACU(templateStr: any): boolean {
  const templateObj = parseTableTemplateObjectFromString_ACU(templateStr);
  const candidateSignatures = buildTemplateSignatureSet_ACU(templateObj);
  if (candidateSignatures.size === 0) return false;
  const defaultCandidates = [DEFAULT_TABLE_TEMPLATE_ACU, ORIGINAL_DEFAULT_TABLE_TEMPLATE_ACU]
    .map(parseTableTemplateObjectFromString_ACU)
    .map(buildTemplateSignatureSet_ACU)
    .filter((signatures) => signatures.size > 0);
  return defaultCandidates.some((signatures) => setsEqual_ACU(candidateSignatures, signatures));
}

export function relaxStoredOriginalDefaultDdls_ACU(templateObj: any): boolean {
  if (!templateObj || typeof templateObj !== 'object' || Array.isArray(templateObj)) return false;
  const parseDefaultTemplate_ACU = () => {
    const first = safeJsonParse_ACU(ORIGINAL_DEFAULT_TABLE_TEMPLATE_ACU, null);
    return typeof first === 'string' ? safeJsonParse_ACU(first, null) : first;
  };
  const relaxedDefault = parseDefaultTemplate_ACU();
  if (!relaxedDefault || typeof relaxedDefault !== 'object') return false;

  const signatureToDdl = new Map<string, string>();
  Object.keys(relaxedDefault).forEach((key) => {
    const sheet = relaxedDefault[key];
    if (!sheet?.name || !Array.isArray(sheet.content?.[0]) || typeof sheet.sourceData?.ddl !== 'string') return;
    signatureToDdl.set(`${sheet.name}::${JSON.stringify(sheet.content[0])}`, sheet.sourceData.ddl);
  });

  let changed = false;
  Object.keys(templateObj).forEach((key) => {
    const sheet = templateObj[key];
    if (!sheet?.name || !Array.isArray(sheet.content?.[0]) || !sheet.sourceData || typeof sheet.sourceData !== 'object') return;
    const relaxedDdl = signatureToDdl.get(`${sheet.name}::${JSON.stringify(sheet.content[0])}`);
    if (!relaxedDdl || sheet.sourceData.ddl === relaxedDdl) return;
    sheet.sourceData.ddl = relaxedDdl;
    changed = true;
  });
  return changed;
}

/**
 * [更新参数哨兵迁移] 旧版本：0 表示"沿用UI"；新版本：-1 表示"沿用UI"，0 表示"禁用/不参与"（仅 updateFrequency 参与禁用语义）
 */
export function migrateTemplateUpdateConfigSentinel_ACU(templateObj: any): { changed: boolean; obj: any } {
  if (!templateObj || typeof templateObj !== 'object') return { changed: false, obj: templateObj };

  const mate = (templateObj.mate && typeof templateObj.mate === 'object') ? templateObj.mate : null;
  const alreadyMigrated = !!(mate && mate.updateConfigUiSentinel === -1);
  if (alreadyMigrated) return { changed: false, obj: templateObj };

  let changed = false;
  const sheetKeys = Object.keys(templateObj).filter((k) => k.startsWith('sheet_'));
  for (const k of sheetKeys) {
    const sheet = templateObj[k];
    if (!sheet || typeof sheet !== 'object') continue;
    const uc = sheet.updateConfig;
    if (!uc || typeof uc !== 'object') continue;
    if (uc.uiSentinel !== -1) { uc.uiSentinel = -1; changed = true; }
    for (const field of ['contextDepth', 'updateFrequency', 'batchSize', 'skipFloors']) {
      if (Object.prototype.hasOwnProperty.call(uc, field) && uc[field] === 0) {
        uc[field] = -1;
        changed = true;
      }
    }
  }

  if (!templateObj.mate || typeof templateObj.mate !== 'object') {
    templateObj.mate = { type: 'chatSheets', version: 1 };
    changed = true;
  } else {
    if (!templateObj.mate.type) templateObj.mate.type = 'chatSheets';
    if (!templateObj.mate.version) templateObj.mate.version = 1;
  }
  if (templateObj.mate.updateConfigUiSentinel !== -1) {
    templateObj.mate.updateConfigUiSentinel = -1;
    changed = true;
  }
  return { changed, obj: templateObj };
}

/** 严格解析并校验已存储的模板 JSON；解析失败或缺少 mate / sheet_* 时抛 corrupt 错误。 */
export function parseAndValidateStoredTemplate_ACU(raw: string, templateKey: string): Record<string, any> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConfigStorageReadError_ACU(templateKey, 'corrupt');
  }
  if (
    !parsed
    || typeof parsed !== 'object'
    || Array.isArray(parsed)
    || !(parsed as any).mate
    || typeof (parsed as any).mate !== 'object'
    || Array.isArray((parsed as any).mate)
    || !Object.keys(parsed).some((k) => k.startsWith('sheet_'))
  ) {
    throw new ConfigStorageReadError_ACU(templateKey, 'corrupt');
  }
  return parsed as Record<string, any>;
}

/**
 * 纯读取并校验指定配置档的模板。
 * - 存储缺失时返回 `{ status: 'missing', raw: null, parsed: null }`；
 * - 读取异常抛 `ConfigStorageReadError_ACU(key, 'read_failed')`；
 * - 内容损坏或结构非法抛 `ConfigStorageReadError_ACU(key, 'corrupt')`。
 */
export function readAndValidateProfileTemplate_ACU(codeRaw: string): ProfileTemplateReadResult_ACU {
  const code = normalizeIsolationCode_ACU(codeRaw || '');
  const templateKey = getProfileTemplateKey_ACU(code);
  let raw: string | null;
  try {
    raw = readProfileTemplateFromStorage_ACU(code);
  } catch (error) {
    if (error instanceof ConfigStorageReadError_ACU) throw error;
    throw new ConfigStorageReadError_ACU(templateKey, 'read_failed');
  }
  if (raw === null || typeof raw === 'undefined') {
    return { status: 'missing', raw: null, parsed: null };
  }
  if (typeof raw !== 'string') {
    throw new ConfigStorageReadError_ACU(templateKey, 'corrupt');
  }
  const parsed = parseAndValidateStoredTemplate_ACU(raw, templateKey);
  return { status: 'present', raw, parsed };
}

/** 对已校验的存储模板执行内存迁移与清洗，返回序列化字符串（不写回存储）。 */
export function normalizeLoadedTemplateObject_ACU(parsedTemplate: Record<string, any>): string {
  migrateTemplateUpdateConfigSentinel_ACU(parsedTemplate);
  relaxStoredOriginalDefaultDdls_ACU(parsedTemplate);
  const sheetKeys = Object.keys(parsedTemplate).filter((k) => k.startsWith('sheet_'));
  ensureSheetOrderNumbers_ACU(parsedTemplate, { baseOrderKeys: sheetKeys, forceRebuild: false });
  const sanitizedTemplate = sanitizeChatSheetsObject_ACU(parsedTemplate, { ensureMate: true });
  return JSON.stringify(sanitizedTemplate);
}

/** 构建内存默认模板（补齐哨兵标记与顺序编号，绝不写回存储）。 */
export function buildInMemoryDefaultTemplate_ACU(): string {
  let templateStr = DEFAULT_TABLE_TEMPLATE_ACU;
  try {
    const obj = JSON.parse(templateStr);
    try { migrateTemplateUpdateConfigSentinel_ACU(obj); } catch { /* ignore */ }
    const sheetKeys = Object.keys(obj).filter((k) => k.startsWith('sheet_'));
    if (ensureSheetOrderNumbers_ACU(obj, { baseOrderKeys: sheetKeys, forceRebuild: false })) {
      const sanitizedTemplate = sanitizeChatSheetsObject_ACU(obj, { ensureMate: true });
      templateStr = JSON.stringify(sanitizedTemplate);
    }
  } catch {
    // 默认常量无法解析时保持原字符串
  }
  return templateStr;
}
