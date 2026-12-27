/**
 * service/ai/prompt-builder/table-edit-parser.ts
 * AI 响应表格编辑解析 — <tableEdit> 块提取 + 指令解析 + 编辑应用
 * 从 prompt-builder.ts 拆出（L502-L1519）
 * JSON 清洗管线已提取到 json-sanitizer.ts
 */
import { currentJsonTableData_ACU, settings_ACU } from '../../runtime/state-manager';
import * as chatScope_ACU from '../../template/chat-scope';
import type { TemplateScope_ACU } from '../../template/chat-scope';
import { getSheetColumnProjection_ACU } from '../../../shared/ddl-utils';
import { isSummaryOrOutlineTable_ACU, logDebug_ACU, logError_ACU, logWarn_ACU } from '../../../shared/utils';
import { applySummaryIndexSequenceToTable_ACU, formatSummaryIndexCode_ACU, getSummaryIndexColumnIndex_ACU, getTableLocksForSheet_ACU, isSpecialIndexLockEnabled_ACU } from '../../runtime/helpers-remaining';
import { sanitizeJsonPipeline_ACU, coerceLooseRowObject_ACU } from './json-sanitizer';
import { isSqliteMode } from '../../table/storage-mode';
import { stripJsonCommentsPreservingStrings_ACU } from '../../../shared/json-helpers';
import { allocateStableRowId_ACU, createStableRowIdReservation_ACU } from '../../../shared/stable-row-id-allocator';
import { stripThinkingBlocks_ACU } from '../../../shared/text-thinking-utils';

  /**
   * 剥离模型思考块（<think> / <thinking> / <thought>），避免草稿中提及的 <tableEdit> 污染提取。
   * 复用 shared/text-thinking-utils.ts 的统一剥离器，正确处理自闭合思考标签、嵌套思考块与尾部未闭合思考块。
   */
  export function stripThinkingBlocksForTableEdit_ACU(text: string): string {
    if (typeof text !== 'string' || !text) return '';
    return stripThinkingBlocks_ACU(text);
  }

  function normalizeAiResponseForTableEditParsing_ACU(text: string) {
    if (typeof text !== 'string') return '';
    let cleaned = text.trim();
    // 仅清理 JS 字符串拼接残留与外层单引号包裹，禁止对正文做全局 \\n / ： 替换，
    // 否则会破坏合法 JSON 字符串中的 \n 转义与中文全角冒号。
    cleaned = cleaned.replace(/'\s*\+\s*'/g, '');
    if (cleaned.startsWith("'") && cleaned.endsWith("'")) cleaned = cleaned.slice(1, -1);
    return cleaned;
  }

  /** 仅在双引号/单引号字符串字面量之外将字面量 `\n` 还原为真实换行，绝不破坏 JSON/SQL 字符串内部转义。 */
  function replaceEscapedNewlinesOutsideStrings_ACU(text: string): string {
    let result = '';
    let quote: '"' | "'" | null = null;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (quote === '"') {
        result += ch;
        if (ch === '\\' && i + 1 < text.length) {
          result += text[i + 1];
          i += 1;
        } else if (ch === '"') {
          quote = null;
        }
        continue;
      }
      if (quote === "'") {
        result += ch;
        if (ch === '\\' && i + 1 < text.length) {
          result += text[i + 1];
          i += 1;
        } else if (ch === "'") {
          if (text[i + 1] === "'") {
            result += text[i + 1];
            i += 1;
          } else {
            quote = null;
          }
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        result += ch;
        continue;
      }
      if (ch === '\\' && text[i + 1] === 'n') {
        result += '\n';
        i += 1;
        continue;
      }
      result += ch;
    }
    return result;
  }

  const VALID_JSON_SIMPLE_ESCAPES_ACU = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't']);
  const HEX_4_RE_ACU = /^[0-9a-fA-F]{4}$/;

  /**
   * 字符串字面量感知的 JSON 非法转义清洗器：
   * 仅在 JSON 双引号字符串内部扫描反斜杠 `\`：
   * - 合法 JSON 转义（\" \\ \/ \b \f \n \r \t 与 \uXXXX）原样完整保留并正确步进；
   * - 非法转义（如 \|、\'、\~、\ 空格、不完整 \u 或末尾孤立反斜杠）剥离多余的 `\`，保留原字符。
   * 对合法 JSON 100% 等价无副作用。
   */
  export function sanitizeInvalidJsonEscapesInStrings_ACU(jsonText: string): string {
    if (typeof jsonText !== 'string' || !jsonText || !jsonText.includes('\\')) return jsonText;
    let result = '';
    let inString = false;
    for (let i = 0; i < jsonText.length; i += 1) {
      const ch = jsonText[i];
      if (!inString) {
        if (ch === '"') inString = true;
        result += ch;
        continue;
      }
      if (ch === '"') {
        inString = false;
        result += ch;
        continue;
      }
      if (ch === '\\') {
        if (i + 1 >= jsonText.length) {
          // 字符串末尾孤立反斜杠：剥离多余的 \
          continue;
        }
        const next = jsonText[i + 1];
        if (VALID_JSON_SIMPLE_ESCAPES_ACU.has(next)) {
          result += '\\' + next;
          i += 1;
          continue;
        }
        if (next === 'u' && i + 5 < jsonText.length && HEX_4_RE_ACU.test(jsonText.slice(i + 2, i + 6))) {
          result += jsonText.slice(i, i + 6);
          i += 5;
          continue;
        }
        // 非法转义：剥离多余的 \，保留原字符
        result += next;
        i += 1;
        continue;
      }
      result += ch;
    }
    return result;
  }

  /**
   * 仅在 JSON 双引号字符串字面量内部转义未转义的裸控制字符（`\n`、`\r`、`\t` 及 0x00-0x1F）。
   * 对字符串外部与已合法转义的序列零副作用。
   */
  export function escapeControlCharsInsideJsonStrings_ACU(jsonText: string): string {
    if (typeof jsonText !== 'string' || !jsonText) return jsonText;
    let result = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < jsonText.length; i += 1) {
      const ch = jsonText[i];
      if (!inString) {
        if (ch === '"') inString = true;
        result += ch;
        continue;
      }
      if (escaped) {
        result += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        result += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        result += ch;
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        if (ch === '\n') result += '\\n';
        else if (ch === '\r') result += '\\r';
        else if (ch === '\t') result += '\\t';
        else if (ch === '\b') result += '\\b';
        else if (ch === '\f') result += '\\f';
        else result += `\\u${code.toString(16).padStart(4, '0')}`;
        continue;
      }
      result += ch;
    }
    return result;
  }

  const JSON_NUMBER_LITERAL_PREFIX_RE_ACU = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;
  const EXPLICIT_DSL_COMMAND_LINE_RE_ACU = /^(?:insertRow\s*\(\s*\d+\s*,|updateRow\s*\(\s*\d+\s*,\s*\d+\s*,|deleteRow\s*\(\s*\d+\s*,\s*\d+\s*\))/;

  /**
   * 确定性恢复单行行对象 JSON 的轻微语法瑕疵：
   * - 字符串值内裸换行 `\n` / `\r` / `\t` 等控制字符转义；
   * - 顶层行对象尾部缺失闭合引号 `"`（位于 `}` 之前，或在完整闭合 `)` 之前与 `}` 一并缺失）；
   * - 顶层行对象全部键值已闭合但缺失尾部右花括号 `}`（可伴随尾逗号）。
   *
   * 安全边界：
   * - 存在结构语法错误、未闭合嵌套容器、在键名/冒号后截断、完全缺失全部尾部定界符（`"`, `}`, `)` 均缺失）
   *   或会产出空对象 `{}` 时一律返回 null，严禁静默吞掉损坏数据或伪造空行。
   */
  export function repairMinorUnterminatedRowObjectJson_ACU(
    jsonText: string,
    options: { missingClosingParen?: boolean } = {},
  ): { repaired: string; parsed: Record<string, any>; repairs: string[] } | null {
    if (typeof jsonText !== 'string') return null;
    const trimmed = jsonText.trim();
    if (!trimmed.startsWith('{')) return null;

    const repairs: string[] = [];
    const working = escapeControlCharsInsideJsonStrings_ACU(trimmed);
    if (working !== trimmed) {
      repairs.push('escapeControlChars');
      try {
        const directParsed = JSON.parse(working);
        if (directParsed && typeof directParsed === 'object' && !Array.isArray(directParsed)) {
          if (options.missingClosingParen) repairs.push('closeMissingParen');
          return { repaired: working, parsed: directParsed, repairs };
        }
      } catch {
        // 继续尝试确定性尾部闭合恢复
      }
    }

    type ContainerState = {
      type: 'object' | 'array';
      expecting: 'keyOrEnd' | 'key' | 'colon' | 'value' | 'valueOrEnd' | 'commaOrEnd';
      entryCount: number;
    };

    const containerStack: ContainerState[] = [];
    let inString = false;
    let escapeNext = false;
    let stringKind: 'key' | 'value' | null = null;
    let stringStartIndex = -1;
    let rootClosed = false;
    let structuralError = false;

    for (let i = 0; i < working.length; i += 1) {
      const ch = working[i];
      if (rootClosed) {
        if (!/\s/.test(ch)) {
          structuralError = true;
          break;
        }
        continue;
      }

      if (inString) {
        if (escapeNext) {
          escapeNext = false;
          continue;
        }
        if (ch === '\\') {
          escapeNext = true;
          continue;
        }
        if (ch === '"') {
          inString = false;
          const top = containerStack[containerStack.length - 1];
          if (stringKind === 'key') {
            if (top && top.type === 'object') top.expecting = 'colon';
          } else if (top) {
            top.expecting = 'commaOrEnd';
            top.entryCount += 1;
          }
          stringKind = null;
        }
        continue;
      }

      if (/\s/.test(ch)) continue;

      const top = containerStack[containerStack.length - 1];
      if (ch === '{') {
        if (containerStack.length === 0 || (top && (top.expecting === 'value' || top.expecting === 'valueOrEnd'))) {
          containerStack.push({ type: 'object', expecting: 'keyOrEnd', entryCount: 0 });
        } else {
          structuralError = true;
          break;
        }
        continue;
      }
      if (ch === '[') {
        if (top && (top.expecting === 'value' || top.expecting === 'valueOrEnd')) {
          containerStack.push({ type: 'array', expecting: 'valueOrEnd', entryCount: 0 });
        } else {
          structuralError = true;
          break;
        }
        continue;
      }
      if (ch === '"') {
        if (!top) {
          structuralError = true;
          break;
        }
        if (top.type === 'object' && (top.expecting === 'keyOrEnd' || top.expecting === 'key')) {
          inString = true;
          stringKind = 'key';
          stringStartIndex = i;
        } else if (top.expecting === 'value' || top.expecting === 'valueOrEnd') {
          inString = true;
          stringKind = 'value';
          stringStartIndex = i;
        } else {
          structuralError = true;
          break;
        }
        continue;
      }
      if (ch === ':') {
        if (top && top.type === 'object' && top.expecting === 'colon') {
          top.expecting = 'value';
        } else {
          structuralError = true;
          break;
        }
        continue;
      }
      if (ch === ',') {
        if (top && top.expecting === 'commaOrEnd') {
          top.expecting = top.type === 'object' ? 'key' : 'value';
        } else {
          structuralError = true;
          break;
        }
        continue;
      }
      if (ch === '}') {
        if (top && top.type === 'object' && (top.expecting === 'keyOrEnd' || top.expecting === 'commaOrEnd')) {
          containerStack.pop();
          if (containerStack.length === 0) {
            rootClosed = true;
          } else {
            const parent = containerStack[containerStack.length - 1];
            parent.expecting = 'commaOrEnd';
            parent.entryCount += 1;
          }
        } else {
          structuralError = true;
          break;
        }
        continue;
      }
      if (ch === ']') {
        if (top && top.type === 'array' && (top.expecting === 'valueOrEnd' || top.expecting === 'commaOrEnd')) {
          containerStack.pop();
          if (containerStack.length > 0) {
            const parent = containerStack[containerStack.length - 1];
            parent.expecting = 'commaOrEnd';
            parent.entryCount += 1;
          } else {
            structuralError = true;
            break;
          }
        } else {
          structuralError = true;
          break;
        }
        continue;
      }
      if (top && (top.expecting === 'value' || top.expecting === 'valueOrEnd')) {
        const rest = working.slice(i);
        let tokenLen = 0;
        if (rest.startsWith('true')) tokenLen = 4;
        else if (rest.startsWith('false')) tokenLen = 5;
        else if (rest.startsWith('null')) tokenLen = 4;
        else {
          const numMatch = JSON_NUMBER_LITERAL_PREFIX_RE_ACU.exec(rest);
          if (numMatch) tokenLen = numMatch[0].length;
        }
        const nextAfterToken = working[i + tokenLen] || '';
        if (tokenLen > 0 && (!nextAfterToken || /[\s,}\]]/.test(nextAfterToken))) {
          i += tokenLen - 1;
          top.expecting = 'commaOrEnd';
          top.entryCount += 1;
          continue;
        }
      }

      structuralError = true;
      break;
    }

    if (structuralError) return null;

    let repaired: string | null = null;
    if (rootClosed) {
      if (repairs.length === 0 && !options.missingClosingParen) return null;
      repaired = working;
    } else if (containerStack.length === 1 && containerStack[0].type === 'object') {
      const root = containerStack[0];
      if (!inString) {
        if (root.expecting === 'commaOrEnd' && root.entryCount > 0) {
          repaired = `${working}}`;
          repairs.push('closeMissingBrace');
        } else if (root.expecting === 'key' && root.entryCount > 0) {
          repaired = `${working.replace(/,\s*$/, '')}}`;
          repairs.push('removeTrailingComma', 'closeMissingBrace');
        }
      } else if (stringKind === 'value' && stringStartIndex >= 0) {
        const rawUnclosedBody = working.slice(stringStartIndex + 1);
        if (/\}\s*$/.test(working)) {
          const lastBraceIdx = working.lastIndexOf('}');
          const valueBeforeBrace = working.slice(stringStartIndex + 1, lastBraceIdx);
          if (root.entryCount === 0 && valueBeforeBrace.trim().length === 0) {
            return null;
          }
          repaired = `${working.slice(0, lastBraceIdx)}"${working.slice(lastBraceIdx)}`;
          repairs.push('closeMissingQuoteBeforeBrace');
        } else if (!options.missingClosingParen) {
          const valueBody = escapeNext ? rawUnclosedBody.slice(0, -1) : rawUnclosedBody;
          if (root.entryCount === 0 && valueBody.trim().length === 0) {
            return null;
          }
          // 防止将字符串值内部未配对的 `(` 对应的 `)` 误判为命令闭合右括号
          let openParensInValue = 0;
          let closeParensInValue = 0;
          for (let j = 0; j < valueBody.length; j += 1) {
            if (valueBody[j] === '(') openParensInValue += 1;
            else if (valueBody[j] === ')') closeParensInValue += 1;
          }
          if (openParensInValue > closeParensInValue) {
            return null;
          }
          const base = escapeNext ? working.slice(0, -1) : working;
          repaired = `${base}"}`;
          repairs.push('closeMissingQuoteAndBrace');
        }
      }
    }

    if (!repaired) return null;
    if (options.missingClosingParen) {
      repairs.push('closeMissingParen');
    }

    try {
      const parsed = JSON.parse(repaired);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const keys = Object.keys(parsed);
      if (keys.length === 0 || keys.some(k => !k.trim())) return null;
      return { repaired, parsed, repairs };
    } catch {
      return null;
    }
  }

  /** 仅在 JSON 双引号字符串外部将误写的中文全角冒号 `：` 规范为 ASCII `:`。 */
  function normalizeFullWidthColonsOutsideJsonStrings_ACU(text: string): string {
    let result = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        result += ch;
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        result += ch;
        continue;
      }
      result += ch === '：' ? ':' : ch;
    }
    return result;
  }

  /** 统计 JSON 双引号字符串外部的花括号与圆括号计数，防止单元格值含 `{`/`}` 干扰指令边界。 */
  function countDelimitersOutsideJsonStrings_ACU(text: string): {
    openBrace: number;
    closeBrace: number;
    openParen: number;
    closeParen: number;
    inString: boolean;
  } {
    let openBrace = 0;
    let closeBrace = 0;
    let openParen = 0;
    let closeParen = 0;
    let inString = false;
    let escaped = false;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') openBrace += 1;
      else if (ch === '}') closeBrace += 1;
      else if (ch === '(') openParen += 1;
      else if (ch === ')') closeParen += 1;
    }
    return { openBrace, closeBrace, openParen, closeParen, inString };
  }

  /** 仅在 JSON 双引号字符串外部定位一行内拼接的多条 DSL 指令起始位置。 */
  function splitSingleLineMultiDslCommands_ACU(line: string): string[] {
    const positions: number[] = [];
    const cmdStartRe = /^(?:insertRow|deleteRow|updateRow)\s*\(/;
    let inString = false;
    let escaped = false;
    let expectStart = true;

    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        expectStart = false;
        continue;
      }
      if (expectStart) {
        if (/\s/.test(ch)) continue;
        if (cmdStartRe.test(line.slice(i))) {
          positions.push(i);
        }
        expectStart = false;
        continue;
      }
      if (ch === ';') {
        expectStart = true;
      }
    }

    if (positions.length <= 1) {
      return [line.replace(/;\s*$/, '')];
    }
    const result: string[] = [];
    for (let i = 0; i < positions.length; i += 1) {
      const start = positions[i];
      const end = i + 1 < positions.length ? positions[i + 1] : line.length;
      const subCommand = line.substring(start, end).replace(/;\s*$/, '').trim();
      if (subCommand) result.push(subCommand);
    }
    return result;
  }

  function stripOuterMarkdownCodeFence_ACU(text: string): string {
    const trimmed = String(text || '').trim();
    const fenceMatch = trimmed.match(/^```[a-zA-Z0-9_-]*\s*\r?\n([\s\S]*?)\r?\n```$/);
    return fenceMatch ? fenceMatch[1].trim() : trimmed;
  }

  /**
   * 规范化 <tableEdit> 块内部文本（不改写中文冒号等 SQL/DSL 字符串字面量）。
   * 供 collect 阶段与 parseAndApplyTableEditsToData_ACU 共享，避免 SQL/非 SQL 分类分裂。
   */
  export function normalizeTableEditContent_ACU(inner: string): string {
    let cleaned = String(inner || '').replace(/<!--|-->/g, '').trim();
    if (cleaned && !cleaned.includes('\n') && /\\n/.test(cleaned)) {
      cleaned = replaceEscapedNewlinesOutsideStrings_ACU(cleaned).trim();
    }
    return stripOuterMarkdownCodeFence_ACU(cleaned);
  }

  const SQL_SALVAGE_DML_RE_ACU = /^(?:INSERT(?:\s+OR\s+[A-Z]+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+[A-Z]+)?|DELETE\s+FROM)\b/i;

  /** 从未闭合截断 SQL 文本中提取所有以分号完整结束的合法 DML 语句。 */
  function extractCompleteSqlStatementsForSalvage_ACU(text: string): string[] {
    const statements: string[] = [];
    let start = 0;
    let quote: "'" | '"' | null = null;
    let inLineComment = false;
    let inBlockComment = false;

    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      const next = text[i + 1];
      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i += 1;
        }
        continue;
      }
      if (quote) {
        if (ch === quote) {
          if (next === quote) {
            i += 1;
          } else {
            quote = null;
          }
        }
        continue;
      }
      if (ch === '-' && next === '-') {
        inLineComment = true;
        i += 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i += 1;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        continue;
      }
      if (ch === ';') {
        const rawStmt = text.slice(start, i + 1).trim();
        start = i + 1;
        if (!rawStmt) continue;
        // 去掉前导注释行后判断是否为合法 DML 语句
        const effective = rawStmt
          .split('\n')
          .map(l => l.trim())
          .filter(l => l && !l.startsWith('--'))
          .join('\n')
          .trim();
        if (SQL_SALVAGE_DML_RE_ACU.test(effective)) {
          statements.push(rawStmt);
        }
      }
    }
    return statements;
  }

  /** 重组并过滤出完整闭合的 DSL 指令行（丢弃尾部截断残片）。 */
  function extractCompleteDslCommandsForSalvage_ACU(text: string): string[] {
    const rawLines = text.split('\n');
    const reconstructed: string[] = [];
    let current = '';
    let isInJsonBlock = false;

    for (const line of rawLines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let lineContent = trimmed;
      if (!isInJsonBlock && lineContent.includes('//')) {
        lineContent = stripJsonCommentsPreservingStrings_ACU(lineContent).trim();
      }
      if (!lineContent) continue;
      if (/^(?:insertRow|updateRow|deleteRow)\s*\(/.test(lineContent) && !isInJsonBlock) {
        if (current) reconstructed.push(current);
        current = lineContent;
      } else if (current) {
        current += ' ' + lineContent;
      }
      if (current) {
        const counts = countDelimitersOutsideJsonStrings_ACU(current);
        isInJsonBlock = counts.inString || counts.openBrace > counts.closeBrace;
      }
    }
    if (current) reconstructed.push(current);

    const complete: string[] = [];
    for (const candidate of reconstructed) {
      for (const sub of splitSingleLineMultiDslCommands_ACU(candidate)) {
        const stripped = stripJsonCommentsPreservingStrings_ACU(sub).trim();
        if (!stripped) continue;
        const match = /^(insertRow|updateRow|deleteRow)\s*\(([\s\S]*)\)\s*;?$/.exec(stripped);
        if (!match) continue;
        const counts = countDelimitersOutsideJsonStrings_ACU(stripped);
        if (counts.inString || counts.openParen === 0 || counts.openParen !== counts.closeParen) continue;
        if (counts.openBrace !== counts.closeBrace) continue;
        const cmd = match[1];
        if (cmd === 'deleteRow') {
          if (!/^\s*\d+\s*,\s*\d+\s*$/.test(match[2])) continue;
          complete.push(stripped);
          continue;
        }
        if (counts.openBrace === 0) {
          continue;
        }
        const firstBrace = stripped.indexOf('{');
        const sanitized = firstBrace >= 0
          ? `${stripped.slice(0, firstBrace)}${sanitizeInvalidJsonEscapesInStrings_ACU(stripped.slice(firstBrace))}`
          : stripped;
        complete.push(sanitized);
      }
    }
    return complete;
  }

  /**
   * 抢救缺少 `</tableEdit>` 闭合标签的截断块：仅提取其中完整合法的 DSL 或 SQL 指令行，
   * 丢弃末尾残缺片段，并明确输出截断告警；空内容或无合法指令时返回 null。
   */
  function salvageTruncatedTableEditContent_ACU(tailRaw: string): string | null {
    let cleaned = String(tailRaw || '').replace(/<!--|-->/g, '').trim();
    if (!cleaned) return null;
    if (!cleaned.includes('\n') && /\\n/.test(cleaned)) {
      cleaned = replaceEscapedNewlinesOutsideStrings_ACU(cleaned).trim();
    }
    // 剥离可能残留在开头的未闭合代码围栏（如 ```sql）与末尾闭合围栏
    cleaned = cleaned.replace(/^```[a-zA-Z0-9_-]*\s*\r?\n?/, '').replace(/\r?\n?```\s*$/, '').trim();
    if (!cleaned) return null;

    if (isSqlContent(cleaned)) {
      const statements = extractCompleteSqlStatementsForSalvage_ACU(cleaned);
      if (statements.length === 0) return null;
      logWarn_ACU(`[tableEdit] 检测到未闭合的 <tableEdit> 截断块，已抢救 ${statements.length} 条完整 SQL 语句（末尾截断部分已丢弃）。`);
      return statements.join('\n');
    }

    const commands = extractCompleteDslCommandsForSalvage_ACU(cleaned);
    if (commands.length === 0) return null;
    logWarn_ACU(`[tableEdit] 检测到未闭合的 <tableEdit> 截断块，已抢救 ${commands.length} 条完整 DSL 指令（末尾截断部分已丢弃）。`);
    return commands.join('\n');
  }

  /** 查找所有 <tableEdit ...> 开标签的位置（兼容空白与属性）。 */
  function findTableEditOpenTagMatches_ACU(text: string): Array<{ index: number; end: number }> {
    const matches: Array<{ index: number; end: number }> = [];
    const openRe = /<\s*tableEdit(?:\s[^>]*)?>/ig;
    let m: RegExpExecArray | null;
    while ((m = openRe.exec(text)) !== null) {
      matches.push({ index: m.index, end: openRe.lastIndex });
    }
    return matches;
  }

  /**
   * 从完整闭合的 <tableEdit>...</tableEdit> 标签提取编辑文本（大小写不敏感，兼容标签内空白与属性）。
   * 提取前先剥离 <think>/<thinking>/<thought> 块；若开标签存在但尾部截断缺失闭标签且包含完整合法指令行，
   * 抢救完整指令并记录截断告警。
   * 与 extractTableEditInner_ACU 共享 tableEditLastPairOnly 规则（默认取最后一对），
   * 避免 collect 阶段取首对而解析阶段取末对导致 SQL 落入快照解析器报错。
   */
  export function extractTableEditTagContent_ACU(
    text: string,
    options: { useLastPairOnly?: boolean } = {},
  ): string | null {
    if (typeof text !== 'string' || !text.trim()) return null;
    const withoutThinking = stripThinkingBlocksForTableEdit_ACU(text);
    if (!withoutThinking.trim()) return null;
    const useLastPairOnly = options.useLastPairOnly ?? (settings_ACU?.tableEditLastPairOnly !== false);
    let inner: string | null = null;
    if (useLastPairOnly) {
      const fullRe = /<\s*tableEdit(?:\s[^>]*)?>([\s\S]*?)<\/\s*tableEdit\s*>/ig;
      let lastMatch: RegExpExecArray | null = null;
      let match: RegExpExecArray | null;
      while ((match = fullRe.exec(withoutThinking)) !== null) {
        lastMatch = match;
      }
      if (lastMatch && typeof lastMatch[1] === 'string') {
        inner = lastMatch[1];
      }
    } else {
      const fullMatch = withoutThinking.match(/<\s*tableEdit(?:\s[^>]*)?>([\s\S]*?)<\/\s*tableEdit\s*>/i);
      if (fullMatch && typeof fullMatch[1] === 'string') {
        inner = fullMatch[1];
      }
    }
    if (inner !== null) {
      return normalizeTableEditContent_ACU(inner);
    }

    // 截断未闭合抢救：开标签存在且之后无闭合标签时，抢救其中完整合法指令行
    const openMatches = findTableEditOpenTagMatches_ACU(withoutThinking);
    if (openMatches.length === 0) return null;
    const targetOpen = useLastPairOnly ? openMatches[openMatches.length - 1] : openMatches[0];
    const tailAfterOpen = withoutThinking.slice(targetOpen.end);
    if (/<\/\s*tableEdit\s*>/i.test(tailAfterOpen)) return null;
    return salvageTruncatedTableEditContent_ACU(tailAfterOpen);
  }

  export function extractTableEditInner_ACU(text: string, options: any = {}) {
    const { allowNoTableEditTags = true, useLastPairOnly = (settings_ACU?.tableEditLastPairOnly !== false) } = options;
    const normalized = normalizeAiResponseForTableEditParsing_ACU(text);
    const cleaned = stripThinkingBlocksForTableEdit_ACU(normalized).trim();
    if (!cleaned) return null;

    if (useLastPairOnly) {
      const fullRe = /<\s*tableEdit(?:\s[^>]*)?>([\s\S]*?)<\/\s*tableEdit\s*>/ig;
      let lastMatch = null;
      let m;
      while ((m = fullRe.exec(cleaned)) !== null) {
        lastMatch = m;
      }
      if (lastMatch && typeof lastMatch[1] === 'string') {
        return { inner: lastMatch[1], cleaned, mode: 'full_last' };
      }
    } else {
      const fullMatch = cleaned.match(/<\s*tableEdit(?:\s[^>]*)?>([\s\S]*?)<\/\s*tableEdit\s*>/i);
      if (fullMatch && typeof fullMatch[1] === 'string') {
        return { inner: fullMatch[1], cleaned, mode: 'full' };
      }
    }

    const openMatches = findTableEditOpenTagMatches_ACU(cleaned);
    const closeMatches: Array<{ index: number; end: number }> = [];
    const closeRe = /<\/\s*tableEdit\s*>/ig;
    let closeM: RegExpExecArray | null;
    while ((closeM = closeRe.exec(cleaned)) !== null) {
      closeMatches.push({ index: closeM.index, end: closeRe.lastIndex });
    }
    const hasOpen = openMatches.length > 0;
    const hasClose = closeMatches.length > 0;
    const hasAnyTag = hasOpen || hasClose;

    const commentRe = /<!--([\s\S]*?)-->/g;
    const commentBlocks = [];
    let m;
    while ((m = commentRe.exec(cleaned)) !== null) {
      commentBlocks.push({
        start: m.index,
        end: commentRe.lastIndex,
        raw: m[0],
        content: m[1] || ''
      });
    }

    const hasCommands = (s: string) => /(insertRow|updateRow|deleteRow)\s*\(/.test(s);
    const candidates = commentBlocks.filter(b => hasCommands(b.content));
    if (candidates.length) {
      let chosen = null;
      if (hasOpen && !hasClose) {
        const openIdx = useLastPairOnly ? openMatches[openMatches.length - 1].index : openMatches[0].index;
        chosen = candidates.find(b => b.start > openIdx) || (useLastPairOnly ? candidates[candidates.length - 1] : candidates[0]);
      } else if (!hasOpen && hasClose) {
        const closeIdx = useLastPairOnly ? closeMatches[closeMatches.length - 1].index : closeMatches[0].index;
        for (let i = candidates.length - 1; i >= 0; i--) {
          if (candidates[i].end < closeIdx) { chosen = candidates[i]; break; }
        }
        chosen = chosen || candidates[candidates.length - 1];
      } else if (hasAnyTag) {
        const lastOpenIdx = hasOpen ? openMatches[openMatches.length - 1].index : -1;
        const lastCloseIdx = hasClose ? closeMatches[closeMatches.length - 1].index : -1;
        const tagIdx = useLastPairOnly
          ? (lastCloseIdx !== -1 ? lastCloseIdx : lastOpenIdx)
          : (hasOpen ? openMatches[0].index : closeMatches[0].index);
        let bestDist = Infinity;
        candidates.forEach(b => {
          const dist = Math.min(Math.abs(b.start - tagIdx), Math.abs(b.end - tagIdx));
          if (dist < bestDist) { bestDist = dist; chosen = b; }
        });
      } else if (allowNoTableEditTags) {
        chosen = useLastPairOnly ? candidates[candidates.length - 1] : candidates[0];
      }

      if (chosen) {
        return { inner: chosen.raw, cleaned, mode: 'comment_fallback', hasOpen, hasClose };
      }
    }

    // 截断未闭合抢救：开标签存在但无对应闭标签（且无 <!-- --> 包裹）时，抢救完整合法指令行
    if (hasOpen) {
      const targetOpen = useLastPairOnly ? openMatches[openMatches.length - 1] : openMatches[0];
      const tailAfterOpen = cleaned.slice(targetOpen.end);
      if (!/<\/\s*tableEdit\s*>/i.test(tailAfterOpen)) {
        const salvaged = salvageTruncatedTableEditContent_ACU(tailAfterOpen);
        if (salvaged) {
          return { inner: salvaged, cleaned, mode: 'truncated_salvage', hasOpen: true, hasClose: false };
        }
      }
    }

    return null;
  }

  export function parseAndApplyTableEditsToData_ACU(
    aiResponse: string,
    tableData: any,
    updateMode = 'standard',
    isImportMode = false,
    options: { templateScope?: TemplateScope_ACU; isolationKey?: string } = {},
  ) {
    if (!tableData) {
        logError_ACU('Cannot apply edits, tableData is not loaded.');
        return false;
    }

    const extracted = extractTableEditInner_ACU(aiResponse, { allowNoTableEditTags: true });
    if (!extracted || !extracted.inner) {
        logWarn_ACU('No recognizable table edit block found (missing <tableEdit> boundary and/or incomplete <!-- --> wrapper).');
        return true;
    }

    const editsString = normalizeTableEditContent_ACU(extracted.inner);
    if (!editsString) {
        logDebug_ACU('Empty <tableEdit> block. No edits to apply.');
        return true;
    }

    // SQLite SQL 写入必须由 table-update-commit 公共提交模型执行；解析器不得直接改运行时 DB。
    if (isSqliteMode() && isSqlContent(editsString)) {
        const message = 'SQLite SQL tableEdit must be applied through table update commit model.';
        logError_ACU(`[SQL Mode] ${message}`);
        throw new Error(message);
    }
    
    // 指令重组：处理 AI 生成的多行指令
    const originalLines = editsString.split('\n');
    const commandLines = [];
    let commandReconstructor = '';
    let isInJsonBlock = false;
    let isInString = false;

    originalLines.forEach(line => {
        const rawLineNoCr = line.replace(/\r$/, '');
        const trimmedLine = rawLineNoCr.trim();
        if (trimmedLine === '') return;

        const isExplicitNewCommand = EXPLICIT_DSL_COMMAND_LINE_RE_ACU.test(trimmedLine);
        let lineContent = isInString && !isExplicitNewCommand ? rawLineNoCr : trimmedLine;
        if ((!isInJsonBlock || isExplicitNewCommand) && lineContent.includes('//')) {
            lineContent = stripJsonCommentsPreservingStrings_ACU(lineContent).trim();
        }
        if (lineContent.trim() === '') return;

        const startsNewCommand = (
            !isInJsonBlock && /^(?:insertRow|deleteRow|updateRow)\s*\(/.test(lineContent)
        ) || (
            isInJsonBlock && isExplicitNewCommand
        );

        if (startsNewCommand) {
            if (commandReconstructor) {
                commandLines.push(commandReconstructor);
            }
            commandReconstructor = lineContent;
        } else if (commandReconstructor) {
            // 字符串字面量内跨行保留真实换行，交由后续 JSON 容错转义为 \n，不丢失换行语义
            commandReconstructor += (isInString ? '\n' : ' ') + lineContent;
        } else {
            commandReconstructor = lineContent;
        }

        if (commandReconstructor) {
            const counts = countDelimitersOutsideJsonStrings_ACU(commandReconstructor);
            isInString = counts.inString;
            isInJsonBlock = counts.inString || counts.openBrace > counts.closeBrace;
        }
    });

    if (commandReconstructor) {
        commandLines.push(commandReconstructor);
    }
    
    // 二次处理：拆分挤在一行里的多条指令（跳过字符串字面量内部的分号）
    const finalCommandLines: string[] = [];
    commandLines.forEach(line => {
        finalCommandLines.push(...splitSingleLineMultiDslCommands_ACU(line));
    });

    const readOptionalChatScopeFn_ACU = <K extends keyof typeof chatScope_ACU>(name: K): ((...args: any[]) => any) | null => {
        try {
            if (!Object.prototype.hasOwnProperty.call(chatScope_ACU, name)) return null;
            const fn = (chatScope_ACU as Record<string, unknown>)[name as string];
            return typeof fn === 'function' ? (fn as (...args: any[]) => any) : null;
        } catch {
            return null;
        }
    };

    // 与 prompt-prepare.ts L221 对齐表索引：按 templateScope 过滤 sheetKeys；
    // 若运行于无 chatScope 的纯单测环境（或非空全局模板与独立测试数据无交集），平滑回退到全部表键。
    const allSortedSheetKeys = chatScope_ACU.getSortedSheetKeys_ACU(tableData);
    const hasExplicitTemplateScope = Boolean(options && Object.prototype.hasOwnProperty.call(options, 'templateScope'));
    let resolvedTemplateScope: TemplateScope_ACU = hasExplicitTemplateScope ? (options.templateScope ?? null) : null;
    const resolveTemplateScopeFn = readOptionalChatScopeFn_ACU('resolveTemplateScope_ACU');
    if (!hasExplicitTemplateScope && resolveTemplateScopeFn) {
        try {
            resolvedTemplateScope = resolveTemplateScopeFn(options?.isolationKey);
        } catch (e) {
            logWarn_ACU('[表格编辑] 解析 templateScope 失败，已回退到全部表键:', e);
            resolvedTemplateScope = null;
        }
    }
    let sheetKeysForIndexing = allSortedSheetKeys;
    const filterSheetKeysFn = readOptionalChatScopeFn_ACU('filterSheetKeysByTemplateScope_ACU');
    if (resolvedTemplateScope && filterSheetKeysFn) {
        const filteredKeys = filterSheetKeysFn(allSortedSheetKeys, resolvedTemplateScope);
        if (hasExplicitTemplateScope || filteredKeys.length > 0 || resolvedTemplateScope.sheetKeys.size === 0) {
            sheetKeysForIndexing = filteredKeys;
        }
    }
    const sheets = sheetKeysForIndexing.map(key => tableData[key]);

    // 计算表可见业务列（0 基可见列号 -> 物理列 sourceIndex），与 prompt-prepare.ts 隐藏列投影严格对齐。
    const projectSheetFn = readOptionalChatScopeFn_ACU('projectSheetForTemplateScope_ACU');
    const resolveVisibleDataColumnsForTable_ACU = (table: any, sheetKey?: string): Array<{ sourceIndex: number; header: string }> => {
        const headerRow = Array.isArray(table?.content?.[0]) ? table.content[0] : [];
        const fallbackColumns = headerRow.slice(1).map((header: any, idx: number) => ({
            sourceIndex: idx + 1,
            header: String(header ?? ''),
        }));
        try {
            const projectedTable = (resolvedTemplateScope && sheetKey && projectSheetFn)
                ? projectSheetFn(table, resolvedTemplateScope, sheetKey)
                : table;
            return getSheetColumnProjection_ACU(projectedTable).visibleColumns
                .filter(column => column.sourceIndex > 0)
                .map(column => ({ sourceIndex: column.sourceIndex, header: column.header }));
        } catch (e) {
            logWarn_ACU(`[表格编辑] 解析表 ${table?.name || sheetKey || '(unknown)'} 的可见列投影失败，回退为物理列序:`, e);
            return fallbackColumns;
        }
    };
    let appliedEdits = 0;
    const editCountsByTable: Record<string, number> = {};

    // 指令解析函数
    const parseTableEditCommandLine_ACU = (rawLine: string) => {
        try {
            let commandLineWithoutComment = stripJsonCommentsPreservingStrings_ACU(rawLine).trim();
            if (!commandLineWithoutComment) return null;
            let missingClosingParen = false;
            let match = commandLineWithoutComment.match(/^(insertRow|deleteRow|updateRow)\s*\(([\s\S]*)\)\s*;?$/);
            if (!match) {
                // 仅对 insertRow / updateRow 尝试补全尾部缺失右括号，deleteRow 保持严格完整匹配
                const unclosedMatch = commandLineWithoutComment.match(/^(insertRow|updateRow)\s*\(([\s\S]*?)\s*;?$/);
                if (!unclosedMatch) return null;
                match = unclosedMatch;
                missingClosingParen = true;
            }
            const command = match[1];
            const argsString = match[2];
            let args;
            const firstBracket = argsString.indexOf('{');
            if (firstBracket === -1) {
                if (missingClosingParen) {
                    throw new SyntaxError('Unterminated command missing row object and closing parenthesis');
                }
                args = JSON.parse(`[${argsString}]`);
            } else {
                const paramsPart = argsString.substring(0, firstBracket).trim();
                const rawJsonPart = argsString.substring(firstBracket);
                const jsonPart = sanitizeInvalidJsonEscapesInStrings_ACU(rawJsonPart);
                if (jsonPart !== rawJsonPart) {
                    logDebug_ACU('[JSON Sanitization] Sanitized invalid escape sequences inside JSON string literals.');
                }
                const initialArgs = JSON.parse(`[${paramsPart.replace(/,$/, '')}]`);
                if (missingClosingParen) {
                    const expectedPrefixCount = command === 'updateRow' ? 2 : 1;
                    const hasValidPrefix = Array.isArray(initialArgs)
                        && initialArgs.length === expectedPrefixCount
                        && initialArgs.every((arg: unknown) => typeof arg === 'number' && Number.isInteger(arg) && arg >= 0);
                    if (!hasValidPrefix) {
                        throw new SyntaxError(`Invalid prefix arguments for unterminated ${command} command`);
                    }
                }
                try {
                    const jsonData = JSON.parse(jsonPart);
                    args = [...initialArgs, jsonData];
                    if (missingClosingParen) {
                        logWarn_ACU(`[JSON Recovery] Deterministically recovered ${command} command missing trailing closing parenthesis.`);
                    }
                } catch (jsonError) {
                    logDebug_ACU(`Primary JSON parse failed for: "${jsonPart}". Attempting sanitization pipeline...`, jsonError);
                    // 仅对 JSON 字符串外部的误写中文冒号做安全规范化，绝不破坏字符串内部的中文冒号。
                    const normalizedJsonPart = normalizeFullWidthColonsOutsideJsonStrings_ACU(jsonPart);
                    let recovered = false;
                    if (normalizedJsonPart !== jsonPart) {
                        try {
                            const jsonData = JSON.parse(normalizedJsonPart);
                            args = [...initialArgs, jsonData];
                            recovered = true;
                            if (missingClosingParen) {
                                logWarn_ACU(`[JSON Recovery] Deterministically recovered ${command} command (normalizeFullWidthColon, closeMissingParen).`);
                            }
                        } catch { /* 继续进入容错恢复与清洗管线 */ }
                    }
                    if (!recovered) {
                        const minorRepair = repairMinorUnterminatedRowObjectJson_ACU(normalizedJsonPart, { missingClosingParen });
                        if (minorRepair) {
                            args = [...initialArgs, minorRepair.parsed];
                            recovered = true;
                            logWarn_ACU(`[JSON Recovery] Deterministically recovered minor malformed ${command} row object (${minorRepair.repairs.join(', ')}).`);
                        }
                    }
                    if (!recovered) {
                        const sanitizeResult = sanitizeJsonPipeline_ACU(normalizedJsonPart);
                        let sanitizedPayload = '';
                        let sanitizedJsonError: unknown = null;

                        if (sanitizeResult.success) {
                            sanitizedPayload = sanitizeInvalidJsonEscapesInStrings_ACU(sanitizeResult.result);
                            try {
                                const jsonData = JSON.parse(sanitizedPayload);
                                args = [...initialArgs, jsonData];
                                recovered = true;
                                if (sanitizeResult.layersApplied.length > 0 || missingClosingParen) {
                                    logWarn_ACU(`[JSON Sanitization] Applied layers: ${sanitizeResult.layersApplied.join(', ') || 'none'}${missingClosingParen ? '; closeMissingParen' : ''}`);
                                }
                            } catch (err) {
                                sanitizedJsonError = err;
                                // 仅当原始负载本身存在未闭合字符串/未闭合花括号时，才允许对清洗结果补全尾部定界符；
                                // 禁止对清洗层因非法语法字面量（如 `123abc`）误转义产生的伪未闭合字符串强行闭合。
                                const originalDelimiters = countDelimitersOutsideJsonStrings_ACU(normalizedJsonPart);
                                if (originalDelimiters.inString || originalDelimiters.openBrace > originalDelimiters.closeBrace) {
                                    const repairedAfterSanitize = repairMinorUnterminatedRowObjectJson_ACU(sanitizedPayload, { missingClosingParen });
                                    if (repairedAfterSanitize) {
                                        args = [...initialArgs, repairedAfterSanitize.parsed];
                                        recovered = true;
                                        logWarn_ACU(`[JSON Recovery] Deterministically recovered ${command} row object after sanitization (layers: ${sanitizeResult.layersApplied.join(', ') || 'none'}; repairs: ${repairedAfterSanitize.repairs.join(', ')}).`);
                                    }
                                }
                            }
                        } else {
                            logWarn_ACU(`JSON sanitization pipeline failed for: "${jsonPart}"`, new Error(sanitizeResult.error || 'Unknown sanitization error'));
                        }

                        if (!recovered) {
                            const originalLooseObjectResult = coerceLooseRowObject_ACU(normalizedJsonPart);
                            if (originalLooseObjectResult.success) {
                                args = [...initialArgs, originalLooseObjectResult.result];
                                logWarn_ACU(`[JSON Sanitization] Recovered malformed row object from original payload via loose parsing. Keys: ${originalLooseObjectResult.recoveredKeys.join(', ')}`);
                            } else {
                                const looseObjectResult = sanitizedPayload
                                    ? coerceLooseRowObject_ACU(sanitizedPayload)
                                    : { success: false, result: null, recoveredKeys: [] as string[], error: sanitizeResult.error || 'Sanitization skipped' };
                                if (looseObjectResult.success) {
                                    args = [...initialArgs, looseObjectResult.result];
                                    logWarn_ACU(`[JSON Sanitization] Recovered malformed row object from sanitized payload via loose parsing. Keys: ${looseObjectResult.recoveredKeys.join(', ')}`);
                                } else {
                                    if (sanitizedPayload) {
                                        const sanitizedPreview = sanitizedPayload.length > 400
                                            ? `${sanitizedPayload.slice(0, 400)}...`
                                            : sanitizedPayload;
                                        logWarn_ACU(`Sanitized JSON parse failed after layers [${sanitizeResult.layersApplied.join(', ') || 'none'}]: "${sanitizedPreview}"`, sanitizedJsonError);
                                    }
                                    logWarn_ACU(`[JSON Sanitization] Loose row object recovery failed. Original: ${originalLooseObjectResult.error || 'Unknown'}; Sanitized: ${looseObjectResult.error || 'Unknown'}`);
                                    throw sanitizedJsonError || jsonError;
                                }
                            }
                        }
                    }
                }
            }
            return { command, args, line: commandLineWithoutComment };
        } catch (e) {
            logError_ACU(`Failed to parse command line: "${rawLine}"`, e);
            return null;
        }
    };

    const parsedCommandEntries = finalCommandLines.map((line) => ({
        line,
        parsed: parseTableEditCommandLine_ACU(line),
    }));

    // 总结表/总体大纲同步新增检查
    let summaryInsertCount = 0;
    let outlineInsertCount = 0;
    const standardizedFillEnabled = settings_ACU?.standardizedTableFillEnabled !== false;
    if (standardizedFillEnabled) {
        parsedCommandEntries.forEach(({ parsed }) => {
            try {
                if (!parsed || parsed.command !== 'insertRow') return;
                const tableIndex = parsed.args?.[0];
                const table = sheets[tableIndex];
                if (!table || !table.name) return;
                if (!isSummaryOrOutlineTable_ACU(table.name)) return;
                if (table.name === '总结表') summaryInsertCount++;
                if (table.name === '总体大纲') outlineInsertCount++;
            } catch (e) {}
        });
    }
    const allowSummaryOutlineInsert = !standardizedFillEnabled ||
        (summaryInsertCount === 1 && outlineInsertCount === 1) ||
        (summaryInsertCount === 0 && outlineInsertCount === 0);
    if (standardizedFillEnabled && !allowSummaryOutlineInsert && (summaryInsertCount > 0 || outlineInsertCount > 0)) {
        logWarn_ACU(`[屏蔽] 总结表/总体大纲新增不同步：总结=${summaryInsertCount}, 大纲=${outlineInsertCount}，本轮两表均不写入。`);
    }

    // seedRows 物化
    const materializeSeedRowsIfNeeded_ACU = (table: any) => {
        try {
            if (!table || typeof table !== 'object') return;
            if (!Array.isArray(table.content) || table.content.length !== 1) return;
            let sr = (Array.isArray(table.seedRows) && table.seedRows.length > 0) ? table.seedRows : null;
            if (!sr && table.uid && String(table.uid).startsWith('sheet_')) {
                sr = chatScope_ACU.getEffectiveSeedRowsForSheet_ACU(String(table.uid), { guideData: null, allowTemplateFallback: true });
                if (Array.isArray(sr) && sr.length > 0) {
                    try { table.seedRows = JSON.parse(JSON.stringify(sr)); } catch (e) {}
                }
            }
            if (!Array.isArray(sr) || sr.length === 0) return;
            const headerRow = Array.isArray(table.content[0]) ? JSON.parse(JSON.stringify(table.content[0])) : ["row_id"];
            // seedRows 是明确的新行来源；在物化时分配身份，不能把空 row_id 留给 V2 persist 拒绝。
            const seed = chatScope_ACU.ensureStableRowIdsForSeedRows_ACU(sr);
            table.content = [headerRow, ...seed];
        } catch (e) { logWarn_ACU('[表格编辑] restoreSeedRows 失败:', e); }
    };

    // 逐条应用编辑指令
    parsedCommandEntries.forEach(({ line, parsed }) => {
        if (!parsed) {
            logWarn_ACU(`Skipping malformed or truncated command line: "${line}"`);
            return;
        }
        const { command, args } = parsed;
        if (updateMode === 'new_columns' && command !== 'updateRow') return;

        try {
            switch (command) {
                case 'insertRow': {
                    const [tableIndex, data] = args;
                    const table = sheets[tableIndex];
                    if (!table || !table.name) {
                        logWarn_ACU(`Table at index ${tableIndex} not found or has no name. Skipping insertRow.`);
                        break;
                    }
                    materializeSeedRowsIfNeeded_ACU(table);
                    const sheetKey = sheetKeysForIndexing[tableIndex];
                    const isSummaryTable = isSummaryOrOutlineTable_ACU(table.name);
                    const isUnifiedMode = (updateMode === 'full' || updateMode === 'manual_unified' || updateMode === 'auto_unified');
                    const isStandardMode = (updateMode === 'standard' || updateMode === 'auto_standard' || updateMode === 'manual_standard');
                    const isSummaryMode = (updateMode === 'summary' || updateMode === 'auto_summary' || updateMode === 'auto_summary_silent' || updateMode === 'manual_summary');
                    const isManualMode = (updateMode && updateMode.startsWith('manual'));

                    if (isUnifiedMode) {
                        // 允许所有操作
                    } else if (isStandardMode && isSummaryTable) {
                        if (isManualMode) {
                            logDebug_ACU(`[屏蔽] 标准表更新模式(手动)：忽略总结表/总体大纲的insertRow操作 (tableIndex: ${tableIndex}, tableName: ${table.name})`);
                            break;
                        }
                    } else if (isSummaryMode && !isSummaryTable) {
                        if (isManualMode) {
                            logDebug_ACU(`[屏蔽] 总结表更新模式(手动)：忽略标准表的insertRow操作 (tableIndex: ${tableIndex}, tableName: ${table.name})`);
                            break;
                        }
                    }
                    if (isSummaryTable && !allowSummaryOutlineInsert) {
                        logDebug_ACU(`[屏蔽] 总结表/总体大纲新增不同步：忽略 insertRow (tableIndex: ${tableIndex}, tableName: ${table.name})`);
                        break;
                    }
                    if (table && table.content && data && typeof data === 'object') {
                        const reservedRowIds = createStableRowIdReservation_ACU(table.content.slice(1));
                        const physicalColumnCount = Array.isArray(table.content[0]) ? table.content[0].length : 1;
                        const newRow: any[] = [
                            allocateStableRowId_ACU(reservedRowIds),
                            ...new Array(Math.max(0, physicalColumnCount - 1)).fill(''),
                        ];
                        const visibleDataColumns = resolveVisibleDataColumnsForTable_ACU(table, sheetKey);
                        Object.keys(data).forEach(rawKey => {
                            if (!/^\d+$/.test(rawKey.trim())) {
                                logWarn_ACU(`[表格编辑] insertRow 忽略非数字列键 "${rawKey}" (tableIndex: ${tableIndex}, tableName: ${table.name})。`);
                            } else {
                                const visibleIdx = Number.parseInt(rawKey, 10);
                                if (visibleIdx >= visibleDataColumns.length) {
                                    logWarn_ACU(`[表格编辑] insertRow 可见列号越界 "${rawKey}" (tableIndex: ${tableIndex}, tableName: ${table.name}, visibleColumns: ${visibleDataColumns.length})。`);
                                }
                            }
                        });
                        visibleDataColumns.forEach((column, visibleColIndex) => {
                            const nextVal = data[visibleColIndex] ?? data[String(visibleColIndex)] ?? '';
                            if (column.sourceIndex > 0 && column.sourceIndex < newRow.length) {
                                newRow[column.sourceIndex] = nextVal;
                            }
                        });
                        const specialIndexCol = (isSummaryTable && sheetKey && isSpecialIndexLockEnabled_ACU(sheetKey))
                            ? getSummaryIndexColumnIndex_ACU(table)
                            : -1;
                        if (specialIndexCol >= 0 && specialIndexCol + 1 < newRow.length) {
                            newRow[specialIndexCol + 1] = formatSummaryIndexCode_ACU(table.content.length);
                        }
                        table.content.push(newRow);
                        if (isSummaryTable && specialIndexCol >= 0) {
                            applySummaryIndexSequenceToTable_ACU(table, specialIndexCol);
                        }
                        logDebug_ACU(`Applied insertRow to table ${tableIndex} (${table.name}) with data:`, data);
                        appliedEdits++;
                        editCountsByTable[table.name] = (editCountsByTable[table.name] || 0) + 1;
                    }
                    break;
                }
                case 'deleteRow': {
                    const [tableIndex, rowIndex] = args;
                    const table = sheets[tableIndex];
                    if (!table || !table.name) {
                        logWarn_ACU(`Table at index ${tableIndex} not found or has no name. Skipping deleteRow.`);
                        break;
                    }
                    materializeSeedRowsIfNeeded_ACU(table);
                    const sheetKey = sheetKeysForIndexing[tableIndex];
                    const isSummaryTable = isSummaryOrOutlineTable_ACU(table.name);

                    if (isSummaryTable) {
                        logDebug_ACU(`[屏蔽] 总结表/总体大纲忽略 deleteRow 操作 (tableIndex: ${tableIndex}, tableName: ${table.name})`);
                        break;
                    }

                    const isUnifiedMode = (updateMode === 'full' || updateMode === 'manual_unified' || updateMode === 'auto_unified');
                    const isStandardMode = (updateMode === 'standard' || updateMode === 'auto_standard' || updateMode === 'manual_standard');
                    const isSummaryMode = (updateMode === 'summary' || updateMode === 'auto_summary' || updateMode === 'auto_summary_silent' || updateMode === 'manual_summary');
                    const isManualMode = (updateMode && updateMode.startsWith('manual'));

                    if (isUnifiedMode) {
                        // 允许所有操作
                    } else if (isStandardMode && isSummaryTable) {
                        if (isManualMode) {
                            logDebug_ACU(`[屏蔽] 标准表更新模式(手动)：忽略总结表/总体大纲的deleteRow操作 (tableIndex: ${tableIndex}, tableName: ${table.name})`);
                            break;
                        }
                    } else if (isSummaryMode && !isSummaryTable) {
                        if (isManualMode) {
                            logDebug_ACU(`[屏蔽] 总结表更新模式(手动)：忽略标准表的deleteRow操作 (tableIndex: ${tableIndex}, tableName: ${table.name})`);
                            break;
                        }
                    }
                    if (!table || !table.content || !Number.isInteger(rowIndex) || rowIndex < 0 || table.content.length <= rowIndex + 1) {
                        logWarn_ACU(`[表格编辑] deleteRow 行号越界或无效 (tableIndex: ${tableIndex}, tableName: ${table.name}, rowIndex: ${rowIndex}, totalRows: ${Math.max(0, (table?.content?.length || 1) - 1)})，已跳过。`);
                        break;
                    }
                    // 行锁与 SQL 模式差异回滚语义对齐：锁定行不可被删除。
                    // 传入工作副本 content：身份锁按当前副本解析，插行/删行后不错位。
                    const deleteLockState = sheetKey ? getTableLocksForSheet_ACU(sheetKey, table.content) : { rows: new Set(), cols: new Set(), cells: new Set() };
                    if (deleteLockState.rows.has(rowIndex)) {
                        logDebug_ACU(`[锁定] 行锁定阻止 deleteRow (tableIndex: ${tableIndex}, rowIndex: ${rowIndex})`);
                        break;
                    }
                    table.content.splice(rowIndex + 1, 1);
                    logDebug_ACU(`Applied deleteRow to table ${tableIndex} (${table.name}) at index ${rowIndex}`);
                    appliedEdits++;
                    editCountsByTable[table.name] = (editCountsByTable[table.name] || 0) + 1;
                    break;
                }
                case 'updateRow': {
                    const [tableIndex, rowIndex, data] = args;
                    const table = sheets[tableIndex];
                    if (!table || !table.name) {
                        logWarn_ACU(`Table at index ${tableIndex} not found or has no name. Skipping updateRow.`);
                        break;
                    }
                    materializeSeedRowsIfNeeded_ACU(table);
                    const sheetKey = sheetKeysForIndexing[tableIndex];
                    const isSummaryTable = isSummaryOrOutlineTable_ACU(table.name);

                    if (isSummaryTable) {
                        logDebug_ACU(`[屏蔽] 总结表/总体大纲忽略 updateRow 操作 (tableIndex: ${tableIndex}, tableName: ${table.name})`);
                        break;
                    }

                    const isUnifiedMode = (updateMode === 'full' || updateMode === 'manual_unified' || updateMode === 'auto_unified');
                    const isStandardMode = (updateMode === 'standard' || updateMode === 'auto_standard' || updateMode === 'manual_standard');
                    const isSummaryMode = (updateMode === 'summary' || updateMode === 'auto_summary' || updateMode === 'auto_summary_silent' || updateMode === 'manual_summary');
                    const isManualMode = (updateMode && updateMode.startsWith('manual'));

                    if (isUnifiedMode) {
                        // 允许所有操作
                    } else if (isStandardMode && isSummaryTable) {
                        if (isManualMode) {
                            logDebug_ACU(`[屏蔽] 标准表更新模式(手动)：忽略总结表/总体大纲的updateRow操作 (tableIndex: ${tableIndex}, tableName: ${table.name})`);
                            break;
                        }
                    } else if (isSummaryMode && !isSummaryTable) {
                        if (isManualMode) {
                            logDebug_ACU(`[屏蔽] 总结表更新模式(手动)：忽略标准表的updateRow操作 (tableIndex: ${tableIndex}, tableName: ${table.name})`);
                            break;
                        }
                    }
                    if (!table || !table.content || !Number.isInteger(rowIndex) || rowIndex < 0 || table.content.length <= rowIndex + 1) {
                        logWarn_ACU(`[表格编辑] updateRow 行号越界或无效 (tableIndex: ${tableIndex}, tableName: ${table.name}, rowIndex: ${rowIndex}, totalRows: ${Math.max(0, (table?.content?.length || 1) - 1)})，已跳过。`);
                        break;
                    }
                    if (data && typeof data === 'object') {
                        // 传入工作副本 content：身份锁按当前副本解析索引，前序 insertRow/deleteRow 不会造成锁错位。
                        const lockState = sheetKey ? getTableLocksForSheet_ACU(sheetKey, table.content) : { rows: new Set(), cols: new Set(), cells: new Set() };
                        if (lockState.rows.has(rowIndex)) {
                            logDebug_ACU(`[锁定] 行锁定阻止 updateRow (tableIndex: ${tableIndex}, rowIndex: ${rowIndex})`);
                            break;
                        }
                        const visibleDataColumns = resolveVisibleDataColumnsForTable_ACU(table, sheetKey);
                        Object.keys(data).forEach(colIndexStr => {
                            if (!/^\d+$/.test(colIndexStr.trim())) {
                                logWarn_ACU(`[表格编辑] updateRow 忽略非数字列键 "${colIndexStr}" (tableIndex: ${tableIndex}, tableName: ${table.name}, rowIndex: ${rowIndex})。`);
                                return;
                            }
                            const visibleColIndex = Number.parseInt(colIndexStr, 10);
                            const targetCol = visibleDataColumns[visibleColIndex];
                            if (!targetCol) {
                                logWarn_ACU(`[表格编辑] updateRow 可见列号越界 "${colIndexStr}" (tableIndex: ${tableIndex}, tableName: ${table.name}, rowIndex: ${rowIndex}, visibleColumns: ${visibleDataColumns.length})，已跳过。`);
                                return;
                            }
                            const physicalDataColIndex = targetCol.sourceIndex - 1;
                            if (lockState.cols.has(physicalDataColIndex)) return;
                            if (lockState.cells.has(`${rowIndex}:${physicalDataColIndex}`)) return;
                            if (table.content[rowIndex + 1].length > targetCol.sourceIndex) {
                                table.content[rowIndex + 1][targetCol.sourceIndex] = data[colIndexStr];
                            }
                        });
                        if (isSummaryTable && sheetKey && isSpecialIndexLockEnabled_ACU(sheetKey)) {
                            const specialIndexCol = getSummaryIndexColumnIndex_ACU(table);
                            if (specialIndexCol >= 0) applySummaryIndexSequenceToTable_ACU(table, specialIndexCol);
                        }
                        logDebug_ACU(`Applied updateRow to table ${tableIndex} (${table.name}) at index ${rowIndex} with data:`, data);
                        appliedEdits++;
                        editCountsByTable[table.name] = (editCountsByTable[table.name] || 0) + 1;
                    }
                    break;
                }
            }
        } catch (e) {
            logError_ACU(`Failed to parse or apply command: "${line}"`, e);
        }
    });

    // 将统计信息写入表格对象
    Object.keys(editCountsByTable).forEach(tableName => {
        const sheetKey = Object.keys(tableData).find(k => tableData[k].name === tableName);
        if (sheetKey) {
            if (!tableData[sheetKey]._lastUpdateStats) {
                tableData[sheetKey]._lastUpdateStats = {};
            }
            tableData[sheetKey]._lastUpdateStats.changes = editCountsByTable[tableName];
        }
    });
    
    // 收集所有被修改的表格 key
    const modifiedSheetKeys: string[] = [];
    Object.keys(editCountsByTable).forEach(tableName => {
        if (editCountsByTable[tableName] > 0) {
            const sheetKey = Object.keys(tableData).find(k => tableData[k].name === tableName);
            if (sheetKey) modifiedSheetKeys.push(sheetKey);
        }
    });
    
    return { success: true, modifiedKeys: modifiedSheetKeys, appliedEdits };
  }

  export function parseAndApplyTableEdits_ACU(aiResponse: string, updateMode = 'standard', isImportMode = false) {
    if (!currentJsonTableData_ACU) {
        logError_ACU('Cannot apply edits, currentJsonTableData_ACU is not loaded.');
        return false;
    }
    return parseAndApplyTableEditsToData_ACU(aiResponse, currentJsonTableData_ACU, updateMode, isImportMode);
  }

  const SQL_CONTENT_KEYWORD_RE_ACU = /^(INSERT|UPDATE|DELETE|ALTER|BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE|CREATE|DROP|REPLACE|SELECT|WITH|PRAGMA|VACUUM|REINDEX|ANALYZE|ATTACH|DETACH)\b/i;

  /**
   * 检测 <tableEdit> 内容是否为 SQL 语句
   * 跳过空行、SQL 注释行与纯 HTML 注释行后，检查第一条有效内容是否以 SQL 关键字开头；
   * 兼容单行 HTML 注释包裹（<!-- INSERT INTO ... -->）及外层 Markdown 代码围栏。
   */
  export function isSqlContent(content: string): boolean {
    const cleaned = stripOuterMarkdownCodeFence_ACU(String(content || ''));
    const lines = cleaned.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      // 跳过 SQL 注释
      if (trimmed.startsWith('--')) continue;
      // 剥离单行/残留 HTML 注释边界
      const unwrapped = trimmed.replace(/^<!--\s*/, '').replace(/\s*-->$/, '').trim();
      if (!unwrapped) continue;
      // 仅含说明文案的 HTML 注释行跳过，若内部本身就是 SQL 则放行检测
      if (trimmed.startsWith('<!--') && !SQL_CONTENT_KEYWORD_RE_ACU.test(unwrapped)) continue;
      return SQL_CONTENT_KEYWORD_RE_ACU.test(unwrapped);
    }
    return false;
  }

  /**
   * 判断规范化后的 <tableEdit> 内容是否为空或仅包含 SQL 行注释（无任何语句/DSL）。
   * 用于 SQLite 严格模式下多分组同批提交时，允许无变更分组返回空块或纯 `--` 注释，
   * 不将其误判为混合非 SQL 格式。
   */
  export function isEmptyOrSqlCommentOnlyTableEdit_ACU(content: string): boolean {
    const cleaned = normalizeTableEditContent_ACU(content);
    if (!cleaned) return true;
    const lines = cleaned.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('--')) continue;
      return false;
    }
    return true;
  }
