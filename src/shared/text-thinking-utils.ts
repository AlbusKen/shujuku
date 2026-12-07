/**
 * shared/text-thinking-utils.ts
 * 统一的思考块剥离、UI 噪声块清理与安全 JSON 对象提取纯函数。
 * 供剧情推进标签提取、交火/向量召回关键词解析、Agent 决策与 Skillify 等全召回通道复用。
 */

const THINKING_TAG_TOKEN_REGEX_ACU = /<(?:(\/)\s*(thinking|thought|think)\s*|(thinking|thought|think)(?:\s[^>]*)?\/?)>/gi;

const UI_NOISE_BLOCK_PATTERNS_ACU: RegExp[] = [
  /<StatusPlaceHolderImpl(?:\s[^>]*)?>[\s\S]*?<\/\s*StatusPlaceHolderImpl\s*>/gi,
  /<StatusPlaceHolderImpl(?:\s[^>]*)?\/?>/gi,
  /<JSONPatch(?:\s[^>]*)?>[\s\S]*?<\/\s*JSONPatch\s*>/gi,
  /<JSONPatch(?:\s[^>]*)?\/?>/gi,
];

/**
 * 剥离文本中的所有思考块（<think> / <thinking> / <thought>）：
 * - 大小写不敏感，容忍开标签属性、自闭合标签与闭合标签内多余空白；
 * - 使用线性时间栈扫描器，准确剥离同标签/跨标签嵌套思考块与连续思考块；
 * - 正确处理未闭合尾部思考块（保留前置正文；整段均在未闭合思考块内时返回空串）；
 * - 清理孤立闭合思考标签，不误杀正常正文。
 */
export function stripThinkingBlocks_ACU(text: string): string {
  if (!text) return '';
  const source = String(text);
  const stack: string[] = [];
  let out = '';
  let cursor = 0;

  THINKING_TAG_TOKEN_REGEX_ACU.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = THINKING_TAG_TOKEN_REGEX_ACU.exec(source)) !== null) {
    const token = match[0];
    const tokenStart = match.index;
    const tokenEnd = tokenStart + token.length;
    const isClose = match[1] === '/';

    if (isClose) {
      const closeTag = String(match[2] || '').toLowerCase();
      if (stack.length === 0) {
        // 顶层孤立闭合标签：保留前面正文并跳过该闭合标签
        out += source.slice(cursor, tokenStart);
        cursor = tokenEnd;
        continue;
      }
      const matchIdx = stack.lastIndexOf(closeTag);
      if (matchIdx >= 0) {
        stack.length = matchIdx;
        if (stack.length === 0) {
          cursor = tokenEnd;
        }
      }
      continue;
    }

    const isSelfClosing = /\/\s*>$/.test(token);
    if (isSelfClosing) {
      if (stack.length === 0) {
        out += source.slice(cursor, tokenStart);
        cursor = tokenEnd;
      }
      continue;
    }

    const openTag = String(match[3] || '').toLowerCase();
    if (stack.length === 0) {
      out += source.slice(cursor, tokenStart);
    }
    stack.push(openTag);
  }

  if (stack.length === 0) {
    out += source.slice(cursor);
  }

  return out.trim();
}

/**
 * 剥离思考块及已知 UI/状态占位块（<StatusPlaceHolderImpl> / <JSONPatch>），
 * 用于上下文构造（剧情推进 $7、交火关键词最近上下文等），防止噪声污染召回判断。
 */
export function stripThinkingAndUiBlocks_ACU(text: string): string {
  let current = stripThinkingBlocks_ACU(text);
  if (!current) return '';
  for (const pattern of UI_NOISE_BLOCK_PATTERNS_ACU) {
    current = current.replace(pattern, '');
  }
  return current.trim();
}

function isParsableJsonObject_ACU(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
  try {
    const parsed = JSON.parse(trimmed);
    return !!parsed && typeof parsed === 'object' && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

/**
 * 从指定 '{' 下标出发，执行字符串感知的括号平衡扫描，返回首个完整闭合的 `{...}` 片段。
 */
function findBalancedBracesSlice_ACU(source: string, startIdx: number): string | null {
  if (source[startIdx] !== '{') return null;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIdx; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startIdx, i + 1);
      }
    }
  }

  return null;
}

/**
 * 在文本中提取最后一个可解析的顶层 JSON 对象文本（字符串感知 + 括号平衡）。
 * - 遇到顶层合法对象后会整体跳过，不会误取其内部嵌套子对象；
 * - 前置散文中的未闭合 '{' 或非 JSON 花括号不会阻塞后续合法 JSON 对象的识别。
 */
function extractLastBalancedJsonObject_ACU(source: string): string | null {
  const trimmed = source.trim();
  if (!trimmed) return null;
  if (isParsableJsonObject_ACU(trimmed)) return trimmed;

  const lastCloseIdx = source.lastIndexOf('}');
  if (lastCloseIdx <= 0) return null;

  let lastValidObject: string | null = null;
  for (let i = 0; i < lastCloseIdx; i += 1) {
    if (source[i] !== '{') continue;
    const slice = findBalancedBracesSlice_ACU(source, i);
    if (slice && isParsableJsonObject_ACU(slice)) {
      lastValidObject = slice.trim();
      i += slice.length - 1;
    }
  }
  return lastValidObject;
}

/**
 * 安全提取模型回复中的 JSON 对象文本：
 * 1. 先调用 stripThinkingBlocks_ACU 剥离思考块；
 * 2. 优先从正文内最后一个 ```json ... ``` 围栏块中提取可解析 JSON 对象，
 *    若无则尝试最后一个普通 ``` ... ``` 围栏块；
 * 3. 若均未命中，则在正文中执行字符串感知的括号平衡扫描，取最后一个顶层可解析 JSON 对象。
 */
export function extractJsonObjectTextSafe_ACU(text: string): string | null {
  const cleaned = stripThinkingBlocks_ACU(text);
  if (!cleaned) return null;

  const jsonFenceBlocks: string[] = [];
  const otherFenceBlocks: string[] = [];
  const fenceRegex = /```([^\r\n`]*)\r?\n?([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(cleaned)) !== null) {
    const lang = String(match[1] || '').trim().toLowerCase();
    const body = String(match[2] || '').trim();
    if (!body) continue;
    if (lang === 'json') {
      jsonFenceBlocks.push(body);
    } else {
      otherFenceBlocks.push(body);
    }
  }

  for (let i = jsonFenceBlocks.length - 1; i >= 0; i -= 1) {
    const extracted = extractLastBalancedJsonObject_ACU(jsonFenceBlocks[i]);
    if (extracted) return extracted;
  }

  for (let i = otherFenceBlocks.length - 1; i >= 0; i -= 1) {
    const extracted = extractLastBalancedJsonObject_ACU(otherFenceBlocks[i]);
    if (extracted) return extracted;
  }

  return extractLastBalancedJsonObject_ACU(cleaned);
}
