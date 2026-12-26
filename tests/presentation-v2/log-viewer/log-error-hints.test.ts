/**
 * log-error-hints — 报错文本与结构化业务码到「原因 + 处理建议」的规则匹配及真实日志防误判矩阵。
 */
import { describe, expect, it } from 'vitest';
import {
  LOG_ERROR_HINT_RULE_IDS,
  extractLogHttpStatus,
  resolveErrorTextHint,
  resolveLogErrorHint,
} from '../../../src/presentation-v2/composables/log-error-hints';

function hintIdFor(message: string, tag = '未分类'): string | undefined {
  return resolveLogErrorHint({ level: 'error', tag, message })?.id;
}

describe('resolveLogErrorHint', () => {
  it.each([
    ['当前表格数据里找不到表「角色」。', 'identity-missing'],
    ['当前模板里找不到表「角色」。', 'identity-missing'],
    ['该楼层还没有表「角色」。', 'identity-missing'],
    ['无法区分「角色」对应的多张表：「甲」、「乙」。', 'identity-conflict'],
    ['读不出当前表格数据中的表「角色」。', 'identity-unreadable'],
    ['表身份重绑定失败：别名「sheet_x」无法证明其在当前基底中的对应表。', 'identity-missing'],
    ['表身份重绑定失败：无法解析别名「sheet_x」。', 'identity-missing'],
    ['表身份重绑定失败：当前基底不可用。', 'identity-unreadable'],
    ['表身份重绑定失败：别名「x」对应的物理表不在当前基底中。', 'identity-unreadable'],
    ['表身份重绑定失败：别名「x」多个别名证据指向不同物理表。', 'identity-conflict'],
    ['表「角色」的显式历史别名同时匹配多张当前聊天表，无法唯一协调。', 'identity-conflict'],
    ['当前聊天表别名规范化重复：两张表都声明了「角色」。', 'identity-conflict'],
    ['导入模板表名规范化重复：规范化后同名「角色」。', 'identity-conflict'],
  ])('新旧表格提示：%s', (message, id) => {
    const hint = resolveErrorTextHint(`填表失败：${message}`);
    expect(hint.id).toBe(id);
    expect([hint.summary, ...hint.steps].join('')).not.toMatch(/key|恢复页|重绑定|物理表|基底|终止/i);
    if (id === 'identity-missing') expect(hint.summary).not.toMatch(/冲突|损坏/);
  });

  it('历史楼层跳过缺表仍为警告，不给错误提示', () => {
    expect(resolveLogErrorHint({ level: 'warn', tag: '填表', message: '该楼层还没有表「角色」，本批跳过。' })).toBeNull();
  });
  it('只对 error 级日志给建议', () => {
    expect(resolveLogErrorHint({ level: 'warn', tag: 'SQL', message: 'API请求失败: 429' })).toBeNull();
    expect(resolveLogErrorHint({ level: 'debug', tag: 'SQL', message: 'API请求失败: 429' })).toBeNull();
    expect(resolveLogErrorHint({ level: 'error', tag: 'SQL', message: 'API请求失败: 429' })).not.toBeNull();
  });

  it('每条 error 日志都有兜底建议，且建议包含摘要与至少一步操作', () => {
    const hint = resolveLogErrorHint({ level: 'error', tag: '未分类', message: 'something totally unexpected happened' });
    expect(hint?.id).toBe('generic');
    expect(hint?.summary).toBeTruthy();
    expect(hint?.steps.length).toBeGreaterThan(0);
    expect(LOG_ERROR_HINT_RULE_IDS.at(-1)).toBe('generic');
  });

  it.each([
    // HTTP 状态码 / API
    ['[ACU] API请求失败: 401 {"error":{"message":"Incorrect API key provided"}}', 'http-401'],
    ['[正文优化] API调用失败 (尝试 1/3): Error: API请求失败: 403 Forbidden', 'http-403'],
    ['API请求失败: 404 {"error":"model gpt-99 does not exist"}', 'http-404'],
    ['[交火模式纪要索引] Rerank 调用失败（endpoint=https://x/rerank, model=m），本轮回退到 Embedding 排序：Rerank 请求网络失败：Failed to fetch', 'vector-rerank-fallback'],
    ['[交火模式纪要索引] Rerank 响应没有任何可用的评分（endpoint=https://x/rerank, model=m），本轮回退到 Embedding 排序。', 'vector-rerank-fallback'],
    ['[剧情推进] 执行失败: Error: API请求失败: 503 Service Unavailable', 'http-5xx'],
    ["API请求失败: 400 This model's maximum context length is 128000 tokens", 'context-length'],
    ['API请求失败: 400 {"error":{"type":"invalid_request_error","message":"Unsupported parameter: top_k"}}', 'http-400'],
    // 网络
    ['ACU: 调用酒馆连接预设时出错: TypeError: Failed to fetch', 'network-fetch-failed'],
    ['Access to fetch has been blocked by CORS policy', 'network-cors'],
    // 酒馆侧配置
    ['ACU: 调用酒馆连接预设时出错: Error: 未选择酒馆连接预设。', 'tavern-profile'],
    ['主API生成不可用：未检测到酒馆助手（TavernHelper.generateRaw）。', 'tavern-helper-missing'],
    ['Error: 自定义API的URL或模型未配置。', 'api-config-incomplete'],
    ['[parseNonStreamResponse] Unknown response format: {}', 'empty-response'],
    ['API响应格式不正确或内容为空', 'empty-response'],
    // 中止
    ['[正文优化] API调用失败: Error: Request aborted', 'aborted'],
    // JSON
    ['导入提示词模板失败：JSON解析错误。 SyntaxError: Unexpected token', 'json-import'],
    ['Primary JSON parse failed for: "{...". Attempting sanitization pipeline...', 'json-ai-output'],
    ['[TemplateAssistant] draft 解析失败', 'json-ai-output'],
    // 修正原 L51：模板解析失败属于 template 而非外部文件 json-import
    ['[模板解析] 所有解析方案均失败，模板长度: 12', 'template'],
    // 表格 / SQL
    ['updateCell: Table "角色表" not found.', 'table-not-found'],
    ['updateCell: Column "年龄" not found in table "角色表".', 'column-not-found'],
    ['deleteRow: Row index 12 out of bounds.', 'row-out-of-bounds'],
    ['[SQLite引擎] query 执行失败: SELECT * FROM x | 错误: no such table: x', 'table-not-found'],
    ['[SQLite引擎] run 执行失败: INSERT ... | 错误: UNIQUE constraint failed: t.row_id', 'sql-constraint'],
    // V2 历史回放 / 恢复：正文带 UNIQUE constraint failed，但根因是历史只能宽容回放，必须先于 sql-constraint 命中。
    ['[TableUpdateCommit] applyUnifiedGroupFillResponses:snapshot failed: TableUpdateCommitError: V2 写入前检测到聊天历史仅可经兼容宽容回放读出（严格回放失败：[V2 Replay] operation failed: messageIndex=20, seq=2, operationIndex=0, kind=sql_sheet_batch: 第 1 条语句失败: INSERT INTO zhujuexinxi (row_id, character_name) VALUES (1, \'李长风\') → UNIQUE constraint failed: zhujuexinxi.row_id），不能继续写入；请通过手动追平或切换模板在当前操作处完成修复（自动填表不会自动改写历史），或先到「数据管理」页导出原始数据帧备份。', 'v2-compat-readonly'],
    ['V2 replay 仅可经兼容宽容回放读出（严格回放失败：x），不能作为填表基底', 'v2-compat-readonly'],
    ['[TableUpdateCommit] fill failed: V2 写入被拒绝：本次增量与聊天历史回放状态不一致（写入时基底与回放基底不一致），已阻止写出不可严格回放的历史：第 1 条语句失败: INSERT INTO t (row_id) VALUES (1) → UNIQUE constraint failed: t.row_id', 'v2-write-guard'],
    ['[TableUpdateCommit] applyUnifiedGroupFillResponses:runtime_sql failed: V2 写入被拒绝：本次增量与聊天历史回放状态不一致（写入时基底与回放基底不一致），已阻止写出不可严格回放的历史：第 1 条语句失败: INSERT INTO zhujuexinxibiao (row_id, location_name) VALUES (1, \'王城\') → table zhujuexinxibiao has no column named location_name', 'v2-write-guard-schema-mismatch'],
    ['[TableUpdateCommit] applyUnifiedGroupFillResponses:runtime_sql failed: V2 写入被拒绝：本次增量与聊天历史回放状态不一致（写入时基底与回放基底不一致），已阻止写出不可严格回放的历史：早期楼层增量导致后续楼层 #8 无法严格回放：UNIQUE constraint failed: t.row_id', 'v2-write-guard-suffix-conflict'],
    ['[SQL Console] 执行失败: near "SELEC": syntax error', 'sql-syntax'],
    ['[SQLite引擎] sql.js 初始化失败: WebAssembly.instantiate failed', 'sqlite-init'],
    ['[StorageStrategy] SQLite 加载失败，自动 fallback 到原生模式: wasm not found', 'sqlite-init'],
    ['[SQLite] schema_missing_column: sheet_a (physical_a).col 未在 SQLite runtime 中创建。', 'schema-mismatch'],
    ['[SQLite] schema_missing_table: sheet_a (physical_a) 未在 SQLite runtime 中创建。', 'schema-mismatch'],
    ['[SQLite] schema_missing_runtime_descriptor: sheet_a 缺少 SyncBridge 实际执行 schema。', 'schema-mismatch'],
    ['[SQLite] DDL 执行失败: Error: duplicate column', 'sqlite-ddl-exec'],
    ['[SQLite] candidate SQLite hydrate 失败: Error: no such table', 'sqlite-ddl-exec'],
    ['表身份解析失败：Error: boom', 'identity-conflict'],
    ['表身份重绑定存在歧义：别名「x」同时指向多张物理表。', 'identity-conflict'],
    ['SQLite 物理表名冲突：相同规范表名被保留为多个 key', 'identity-conflict'],
    ['Cannot apply edits, tableData is not loaded.', 'table-data-not-loaded'],
    ['Save failed: Chat history is empty.', 'table-data-not-loaded'],
    ['Table persistence requires table update commit model; direct unsafe writes are not allowed.', 'table-persist-model'],
    ['[db.expr] 表达式执行失败: a + → Unexpected end of input', 'template-vars'],
    ['[条件模板] evaluateCondExpression_ACU 解析出错: SyntaxError expression: x >', 'template-vars'],
    // 存储 / 检查点
    ['存储模式切换失败: Error: busy', 'storage-mode-switch'],
    ['[SQLite] CHAT_CHANGED: snapshot hydrate 失败: unknown', 'checkpoint-replay'],
    ['[V2 Replay] 应用日志失败: messageIndex=3, seq=2', 'checkpoint-replay'],
    ['V2 storage contains frames but no full checkpoint anchor; refusing to create an implicit migration checkpoint at the current write target. Retry from manual catch-up or template switch to run in-place recovery, or export raw data frames backup first.', 'checkpoint-replay'],
    ['恢复计划作用域已变化，请重新发起当前操作。', 'checkpoint-replay'],
    ['Failed to persist settings to storage: QuotaExceededError', 'storage-quota'],
    ['Browser storage is full, cannot save settings', 'storage-quota'],
    ['Failed to load or parse settings, using defaults: SyntaxError', 'settings-persist'],
    // 世界书
    ['Failed to populate worldbook list: TypeError: Cannot read properties of undefined', 'worldbook'],
    ['[剧情推进] 获取角色世界书失败', 'worldbook'],
    // 启动 / 界面
    ['[插件启动] 等待 SillyTavern 超时（30000ms），TH=false,ST=true,GC=false', 'startup'],
    ['ACU: Failed to initialize. Core APIs not available on DOM ready. 宿主能力: {}', 'startup'],
    ['保存阈值失败：UI元素未初始化。', 'ui-not-ready'],
    ['openVisualizer failed: V2 UI surface is not registered.', 'ui-not-ready'],
    // 外部脚本
    ['getApiPresets: 已弃用，公开 API 不再暴露预设内容，请使用 callAI', 'deprecated-api'],
    ['updateRow: data must be an object.', 'invalid-params'],
    ['updateCell: tableName is required.', 'invalid-params'],
    ['switchPlotPreset: Preset "夜行" not found.', 'preset-not-found'],
    ['[回调管理] Error executing a table update callback:', 'callback'],
    // 模块兜底
    ['[游戏初始化] 模板注入失败: Error: boom', 'template'],
    ['[正文优化] 替换消息失败: Error: boom', 'content-optimization'],
    ['[剧情推进] [阶段:plan] [任务:t1] 执行失败: Error: boom', 'plot'],
    ['[外部导入] Failed to split TXT text into temp storage.', 'import'],
    ['[Manual Refill] 分组执行或同步聊天失败: Error: boom', 'fill'],
    ['[Continuation][Agent] 世界书快照预取失败', 'worldbook'],
    // 修正原 L105：getAgentPromptConfig 属于 Agent 世界书而非智能续写 continuation
    ['getAgentPromptConfig failed: Error: boom', 'agent-decision'],
    ['导出JSON数据失败: Error: boom', 'export'],
  ])('%s → %s', (message, expectedId) => {
    expect(hintIdFor(message)).toBe(expectedId);
  });

  it.each([
    // 连接层：带明确错误码，即使被酒馆后端包成 500 也按连接层原因归类
    ['API请求失败: 500 {"error":"connect ECONNREFUSED 127.0.0.1:5001"}', 'network-refused'],
    ['API请求失败: 502 {"error":"socket hang up"}', 'network-reset'],
    ['FetchError: connect ETIMEDOUT 203.0.113.1:443', 'network-connect-timeout'],
    ['GET https://api.example.com net::ERR_CERT_DATE_INVALID', 'network-ssl'],
    ['POST https://api.example.com net::ERR_BLOCKED_BY_CLIENT', 'network-blocked-by-client'],
    ['POST https://api.example.com net::ERR_INTERNET_DISCONNECTED', 'network-offline'],
    ['Mixed Content: The page was loaded over HTTPS, but requested an insecure resource http://10.0.0.2:5000/v1', 'network-mixed-content'],
    ['API请求失败: 407 Proxy Authentication Required', 'network-proxy'],
    // 超时：主 API 读取超时与网关超时归 api-timeout，不与连接超时混淆
    ['[API超时] TimeoutError: API 请求超时（300 秒），本次按错误处理并交由调用方重试。', 'api-timeout'],
    ['API请求失败: 504 Gateway Timeout', 'api-timeout'],
    ['API 请求失败: HTTP 524 A timeout occurred', 'api-timeout'],
    // 额度与限流分开
    ['API请求失败: 429 {"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}', 'api-quota'],
    ['API请求失败: 402 Payment Required', 'api-quota'],
    ['API请求失败: 429 {"error":{"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded for metric"}}', 'http-429'],
    // 其他状态码
    ['API请求失败: 400 {"error":{"code":"unsupported_country_region_territory"}}', 'api-region-blocked'],
    ['API请求失败: 413 Payload Too Large', 'http-413'],
    ['API请求失败: 405 Method Not Allowed', 'http-404'],
    ['API请求失败: 422 {"error":"unprocessable entity"}', 'http-4xx'],
    ['API 请求失败: HTTP 503', 'http-5xx'],
    ['Error: 直连 API 返回上游错误（type=server_error）：boom', 'api-upstream-error'],
  ])('网络 / HTTP 错误分类：%s → %s', (message, expectedId) => {
    expect(hintIdFor(message)).toBe(expectedId);
  });

  it('content-filter 规则覆盖常见审查拦截且优先于 HTTP 403 / 5xx', () => {
    expect(hintIdFor('API请求失败: 403 {"error":{"code":"content_policy_violation","message":"Blocked by safety filter"}}')).toBe('content-filter');
    expect(hintIdFor('API请求失败: 500 {"error":"finish_reason: PROHIBITED_CONTENT"}')).toBe('content-filter');
    expect(hintIdFor('响应触发内容审查或安全策略，模型拒绝输出')).toBe('content-filter');
    expect(resolveErrorTextHint('API请求失败: 403 content_filter triggered')).toMatchObject({
      id: 'content-filter',
      code: 'CONTENT_FILTER',
      httpStatus: 403,
    });
  });

  it('状态码提取防业务数字误抓、支持 HTTP/1.1 & HTTP/2、置信度与上游内层优先', () => {
    // 正常 HTTP 状态行与字段
    expect(extractLogHttpStatus('API请求失败: 429 rate limit')).toBe(429);
    expect(extractLogHttpStatus('{"status": 503, "message": "x"}')).toBe(503);
    expect(extractLogHttpStatus('HTTP/1.1 502 Bad Gateway')).toBe(502);
    expect(extractLogHttpStatus('HTTP/2 429 Too Many Requests')).toBe(429);
    expect(extractLogHttpStatus('HTTP/2.0 503 Service Unavailable')).toBe(503);
    expect(extractLogHttpStatus('API 请求失败: 401 - Unauthorized')).toBe(401);

    // 业务数字绝不误抓
    expect(extractLogHttpStatus('something broke at bundle.js:500:12')).toBeNull();
    expect(extractLogHttpStatus('第 404 楼读取失败')).toBeNull();
    expect(extractLogHttpStatus('[db.rand] 随机数生成失败: 400-500')).toBeNull();
    expect(extractLogHttpStatus('[db.expr] 表达式执行失败: 500 +')).toBeNull();
    expect(extractLogHttpStatus('读取失败 404 条')).toBeNull();
    expect(extractLogHttpStatus('error: 503.12')).toBeNull();
    expect(extractLogHttpStatus('请求失败: 500ms 超时')).toBeNull();

    // 置信度优先于字符位置；外层代理 500 包装内层上游 429/401/403 时优先内层
    expect(extractLogHttpStatus('API请求失败: 500 {"error":{"status":429,"message":"Too Many Requests"}}')).toBe(429);
    expect(extractLogHttpStatus('HTTP/1.1 500 Internal Server Error: upstream HTTP/2 403 Forbidden')).toBe(403);
    expect(extractLogHttpStatus('API请求失败: 500 — upstream request failed: 401')).toBe(401);

    expect(hintIdFor('something broke at bundle.js:500:12')).toBe('generic');
    expect(hintIdFor('[V2 Replay] 应用日志失败: messageIndex=404, seq=2')).toBe('checkpoint-replay');
  });

  it('toHint 仅对 HTTP / 网络 / API 类规则附带 httpStatus，非 HTTP 规则不挂状态码', () => {
    const httpHint = resolveErrorTextHint('API请求失败: 401 {"error":{"message":"Incorrect API key provided"}}');
    expect(httpHint).toMatchObject({ id: 'http-401', code: 'HTTP_401', httpStatus: 401 });

    const networkHint = resolveErrorTextHint('TypeError: Failed to fetch');
    expect(networkHint.code).toBe('NETWORK_FETCH_FAILED');
    expect('httpStatus' in networkHint).toBe(false);

    // 即使文本同时混入 status=500，非 HTTP 规则也绝不挂载 httpStatus
    const configHint = resolveErrorTextHint('配置未写入磁盘 status=500', 'CONFIG_STORAGE_UNSAVED');
    expect(configHint.id).toBe('config-storage');
    expect('httpStatus' in configHint).toBe(false);

    const templateVarsHint = resolveErrorTextHint('[db.expr] 表达式执行失败 status=500');
    expect(templateVarsHint.id).toBe('template-vars');
    expect('httpStatus' in templateVarsHint).toBe(false);

    expect(resolveErrorTextHint('').id).toBe('generic');
  });

  it('tag 也参与匹配：仅凭 tag 就能落到对应模块的建议', () => {
    expect(hintIdFor('boom', '剧情推进')).toBe('plot');
    expect(hintIdFor('boom', '外部导入')).toBe('import');
    expect(hintIdFor('boom', 'Worldbook')).toBe('worldbook');
  });

  it('SQLite 标签下的普通查询失败不会被误判为引擎加载失败', () => {
    expect(hintIdFor('query 执行失败: SELECT 1 | 错误: boom', 'SQLite引擎')).toBe('sql-syntax');
  });

  it('缺列 / schema 不一致不再提示下载 wasm（不命中 sqlite-init）', () => {
    const hint = resolveLogErrorHint({
      level: 'error',
      tag: 'SQLite',
      message: 'schema_missing_column: sheet_a (physical_a).name 未在 SQLite runtime 中创建。',
    });
    expect(hint?.id).toBe('schema-mismatch');
    expect(hint?.steps.join(' ')).toContain('不需要检查下载拦截');
    expect(hint?.steps.join(' ')).not.toContain('.wasm 文件下载');
  });

  it('sqlite-init 已移除过时的「检查广告拦截是否拦截 .wasm 文件下载」建议', () => {
    const hint = resolveErrorTextHint('[SQLite引擎] sql.js 初始化失败: WebAssembly.instantiate failed');
    expect(hint.id).toBe('sqlite-init');
    expect(hint.steps.join(' ')).not.toContain('.wasm 文件下载');
  });

  it('规则 ID 唯一', () => {
    expect(new Set(LOG_ERROR_HINT_RULE_IDS).size).toBe(LOG_ERROR_HINT_RULE_IDS.length);
  });

  it('不把堆栈函数名里的 Vector 或中转站 quota_error:false 当成交火/额度故障', () => {
    expect(hintIdFor('手动重填被回放根准入阻断：collectManualRefillSummaryVectorCleanup_ACU')).toBe('checkpoint-replay');
    expect(hintIdFor('API请求失败: 400 {"error":{"type":"invalid_request_error","quota_error":false,"message":"bad request"}}')).toBe('http-400');
    expect(hintIdFor('vector index rebuild failed: boom')).toBe('vector');
    expect(hintIdFor('API请求失败: 429 quota exceeded')).toBe('http-429');
  });
});

describe('真实生产日志误判防护矩阵', () => {
  it('配置未落盘 / 写保护 / 损坏读取绝不被 export 或 storage-quota 劫持', () => {
    const unsaved = resolveErrorTextHint('配置保存 配置未写入磁盘。请先导出当前配置，再重载页面。');
    expect(unsaved.id).toBe('config-storage');
    expect(unsaved.steps.join(' ')).toContain('导出当前配置');
    expect(unsaved.steps.join(' ')).toContain('切勿在未备份前直接刷新');

    const withCode = resolveErrorTextHint('配置未写入磁盘。请先导出当前配置，再重载页面。', 'CONFIG_STORAGE_UNSAVED');
    expect(withCode.id).toBe('config-storage');

    expect(hintIdFor('ConfigStorageReadError_ACU: 配置读取发现损坏，已停止覆盖写入，请恢复原始配置后重新加载。')).toBe('config-storage');
    expect(hintIdFor('ConfigStorageReadError_ACU: 配置读取失败，已停止覆盖写入，请重试或重新加载。（stage=idb_open, cause=InvalidStateError）')).toBe('config-storage-read-failed');
    expect(resolveErrorTextHint('配置读取失败（stage=idb_cursor）', 'CONFIG_STORAGE_READ_FAILED').id).toBe('config-storage-read-failed');
    expect(resolveErrorTextHint('配置读取发现损坏（stage=config_parse）', 'CONFIG_STORAGE_READ_FAILED').id).toBe('config-storage');
    expect(hintIdFor('ConfigStorageWriteBlockedError_ACU: 已连接酒馆设置，但当前配置来自本浏览器的本地副本，已阻止写入以免覆盖酒馆中的配置')).toBe('config-storage');
    expect(resolveErrorTextHint('未找到全局配置记录，存储中仍有配置档：alpha。', 'CONFIG_PROFILE_RECOVERY_REQUIRED').id).toBe('config-storage');
  });

  it('V2 回放/清理/墓碑/召回中止绝不误判为 aborted（用户主动中止）', () => {
    expect(hintIdFor('[V2 Replay] 回放失败，事务已中止，避免恢复链断裂')).toBe('checkpoint-replay');
    expect(hintIdFor('[TableUpdateCommit] compaction 写入检查失败，已中止本轮提交以避免写出冲突')).toBe('checkpoint-replay');
    expect(hintIdFor('[向量表格] Rerank 调用失败，向量表格模式依赖 Rerank 重排序，本轮召回已终止并撤回纪要条目')).toBe('vector-rerank-required');
    expect(hintIdFor('未知内部流程已取消，没有更多信息')).toBe('generic');
    expect(hintIdFor('用户主动中止了当前请求')).toBe('aborted');
  });

  it('酒馆连接预设 401/429 命中 HTTP 规则，带空格的预设真错命中 tavern-profile', () => {
    expect(hintIdFor('调用酒馆连接预设失败: 401 Unauthorized')).toBe('http-401');
    expect(hintIdFor('调用酒馆连接预设失败: 429 Too Many Requests')).toBe('http-429');
    expect(hintIdFor('Error: 无法找到 ID 为 "profile-abc" 的连接预设。')).toBe('tavern-profile');
    expect(hintIdFor('Error: 预设 "Claude-3.7" 没有配置 API。')).toBe('tavern-profile');
    expect(hintIdFor('Error: 无法读取该代理配置，无法直发请求。')).toBe('tavern-profile');
    expect(hintIdFor('Error: 所选预设不是 Chat Completion 类型。')).toBe('tavern-profile');
  });

  it('API 429 exceeded the quota 不被 storage-quota 劫持', () => {
    expect(hintIdFor('API请求失败: 429 You have exceeded the quota for this model')).toBe('http-429');
    expect(hintIdFor('Failed to clear localStorage temp key: permission error')).not.toBe('storage-quota');
    expect(hintIdFor('localStorage 空间不足，无法写入')).toBe('storage-quota');
  });

  it('语义根因穿透 HTTP 状态码：Anthropic 余额、Gemini 密钥/超长、反代返回 HTML 200', () => {
    expect(hintIdFor('API请求失败: 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}')).toBe('api-quota');
    expect(hintIdFor('API请求失败: 400 {"error":{"status":"INVALID_ARGUMENT","message":"API key not valid. Please pass a valid API key.","details":[{"reason":"API_KEY_INVALID"}]}}')).toBe('http-401');
    expect(hintIdFor('API请求失败: 400 {"error":{"message":"The input token count exceeds the maximum number of tokens allowed"}}')).toBe('context-length');
    expect(hintIdFor('API 返回了 HTML 页面：<!DOCTYPE html><html><title>Just a moment...</title></html>')).toBe('proxy-html-response');
    expect(hintIdFor('SyntaxError: Unexpected token \'<\', "<!DOCTYPE "... is not valid JSON')).toBe('proxy-html-response');
  });

  it('Embedding / Rerank 专属规则区分向量表格模式、交火回退与网关 401/429/超时/网络失败', () => {
    const vectorRequired = resolveErrorTextHint(
      '[向量表格] Rerank 调用失败（endpoint=https://x/rerank, model=m），向量表格模式依赖 Rerank 重排序，本轮召回已终止并撤回纪要条目，不会回退：Rerank 请求超时（30000ms）',
    );
    expect(vectorRequired.id).toBe('vector-rerank-required');
    expect(vectorRequired.steps.join(' ')).toContain('不能通过清空 Rerank');
    expect(vectorRequired.steps.join(' ')).toContain('填表模式');

    const embedding401 = resolveErrorTextHint('Embedding 请求失败 401: Invalid API key');
    expect(embedding401).toMatchObject({ id: 'vector-api-error', code: 'VECTOR_API_ERROR', httpStatus: 401 });
    expect(embedding401.steps.join(' ')).toContain('填表模式');
    expect(embedding401.steps.join(' ')).toContain('45 秒');

    const rerank429 = resolveErrorTextHint('Rerank 请求失败: 429 rate limit exceeded');
    expect(rerank429).toMatchObject({ id: 'vector-api-error', httpStatus: 429 });

    const embeddingTimeout = resolveErrorTextHint('Embedding 请求超时（45000ms），已中断。');
    expect(embeddingTimeout.id).toBe('vector-api-error');
    expect(embeddingTimeout.steps.join(' ')).toContain('调大「API」页的主 API 请求超时无效');

    expect(hintIdFor('Embedding 请求网络失败：getaddrinfo ENOTFOUND api.example.com')).toBe('vector-api-error');
    expect(hintIdFor('Rerank 请求网络失败（batch 1）：TypeError: Failed to fetch')).toBe('vector-api-error');
    expect(hintIdFor('Embedding request failed: model not found')).toBe('vector-api-error');
  });

  it('SQLite SyncBridge CREATE TABLE / schema_missing 与 [V2 Replay] SQL 错误准确归类', () => {
    expect(hintIdFor('[SQLite] SyncBridge CREATE TABLE failed: duplicate column name: age')).toBe('sqlite-ddl-exec');
    expect(hintIdFor('[SQLite] SyncBridge 加载表「角色表」失败: Error: boom')).toBe('sqlite-ddl-exec');
    expect(hintIdFor('[V2 Replay] operation failed: messageIndex=5, seq=1: no such column: rank')).toBe('checkpoint-replay');
    expect(hintIdFor('V2ReplayOperationError: no such table: sheet_roles')).toBe('checkpoint-replay');
  });

  it('行列与表结构正则不发生交叉误判', () => {
    expect(hintIdFor('表「角色表」不存在列 战力')).toBe('column-not-found');
    expect(hintIdFor('任务队列不存在，无法调度')).not.toBe('column-not-found');
    expect(hintIdFor('下拉列表不存在该选项')).not.toBe('column-not-found');
    expect(hintIdFor('编号序列不存在')).not.toBe('column-not-found');
    expect(hintIdFor('排列规则不存在')).not.toBe('column-not-found');
    expect(hintIdFor('阵列配置不存在')).not.toBe('column-not-found');

    expect(hintIdFor('执行失败：目标文件不存在')).not.toBe('row-out-of-bounds');
    expect(hintIdFor('运行环境不存在')).not.toBe('row-out-of-bounds');
    expect(hintIdFor('命令行工具不存在')).not.toBe('row-out-of-bounds');
    expect(hintIdFor('进行中的任务不存在')).not.toBe('row-out-of-bounds');
    expect(hintIdFor('更新失败：第 5 行不存在')).toBe('row-out-of-bounds');

    expect(hintIdFor('表 role_sheet 在运行时不存在')).toBe('table-not-found');
    expect(hintIdFor('table "背包表" has no content')).toBe('table-not-found');
    expect(hintIdFor('message item has no content')).not.toBe('table-not-found');
  });

  it('格林推演与世界书智能决策不被 http-403 或 continuation 劫持', () => {
    expect(hintIdFor('[WorldSimulation] WORLD_SIMULATION_EVIDENCE_FORBIDDEN: 无权访问证据')).toBe('world-simulation');
    expect(hintIdFor('WORLD_SIMULATION_AGENT_PROTOCOL_INVALID: invalid tool call')).toBe('world-simulation');
    expect(hintIdFor('WORLD_SIMULATION_LEDGER_STALE: 账本版本已过期')).toBe('world-simulation');
    expect(hintIdFor('agent_decision_shard_1_failed:invalid_agent_response')).toBe('agent-decision');
    expect(hintIdFor('[Agent决策] 分片 1/2 终态失败：agent_request_error')).toBe('agent-decision');
    // 当格林推演 / Agent 决策携带真实 HTTP 429 时，优先返回精准根因 HTTP_429
    expect(hintIdFor('[Agent决策] 分片 1/2 终态失败：agent_request_error (API请求失败: 429 rate limit)')).toBe('http-429');
  });

  it('世界书读错专属规则准确区分 api_unavailable / scope_changed / lorebook_not_found', () => {
    expect(hintIdFor('WorldbookHostApiUnavailableError_ACU: getLorebookEntries unavailable')).toBe('worldbook-api-unavailable');
    expect(hintIdFor('WorldbookReadError_ACU: StrictLorebookRead:api_unavailable')).toBe('worldbook-api-unavailable');
    expect(hintIdFor('WorldbookReadError_ACU: StrictLorebookRead:scope_changed')).toBe('worldbook-scope-changed');
    expect(hintIdFor('WorldbookReadError_ACU: StrictLorebookRead:lorebook_not_found')).toBe('worldbook-not-found');
    expect(hintIdFor('世界书 "主设定集" 不存在')).toBe('worldbook-not-found');
  });

  it('V8 堆栈中的函数名（clearImportLocalStorage_ACU / callback / agent）被剥离，不跨模块劫持规则', () => {
    const raw = [
      'Error: 发生未预期内部错误',
      '    at clearImportLocalStorage_ACU (https://localhost:8000/index.js:500:12)',
      '    at invokeUserCallback (https://localhost:8000/index.js:612:8)',
      '    at runAgentStep (https://localhost:8000/index.js:733:4)',
    ].join('\n');
    expect(hintIdFor(raw)).toBe('generic');
    expect(extractLogHttpStatus(raw)).toBeNull();
  });

  it('结构化 businessCode 优先映射，且在存在更具体网络/HTTP 根因时给出精准根因', () => {
    expect(resolveErrorTextHint('操作失败', 'CONTINUATION_PERSIST_FAILED').id).toBe('continuation');
    expect(resolveErrorTextHint('续写保存失败：TypeError: Failed to fetch', 'CONTINUATION_PERSIST_FAILED').id).toBe('network-fetch-failed');
    expect(resolveErrorTextHint('请求异常', 'API_PRESET_UNRESOLVED').id).toBe('preset-not-found');
    expect(resolveErrorTextHint('任务失败', 'WORLD_SIMULATION_LEDGER_STALE').id).toBe('world-simulation');
    expect(resolveErrorTextHint('更新失败', 'MANUAL_UPDATE_FAILED').id).toBe('fill');
    expect(resolveErrorTextHint('合并配置导出失败: Error: boom').id).toBe('export');
    expect(resolveErrorTextHint('API 端点必须是 http 或 https').id).toBe('api-config-incomplete');
    expect(resolveErrorTextHint('缺少数据库独立 API 配置').id).toBe('api-config-incomplete');
  });

  it('全部规则文案对齐现行 V2 UI 真值表（不含已退役页面名或错误入口）', () => {
    const sampleInputs = [
      '配置未写入磁盘',
      'QuotaExceededError',
      '未选择酒馆连接预设',
      'TavernHelper.generateRaw',
      '自定义API的URL或模型未配置',
      'API请求失败: 401',
      'API请求失败: 404',
      'API请求失败: 400 bad request',
      'API请求失败: 422',
      'API 请求超时',
      'maximum context length',
      'API请求失败: 413',
      'API请求失败: 429',
      'socket hang up',
      '返回上游错误',
      'empty response',
      '[db.expr] 表达式执行失败',
      'updateCell: Column "a" not found',
      'updateCell: Table "a" not found',
      'sql.js 初始化失败',
      'schema_missing_column',
      'DDL 执行失败',
      'tableData is not loaded',
      'Failed to load or parse settings',
      'vector index rebuild failed',
      'Rerank 调用失败',
      '向量表格模式依赖 Rerank',
      'Embedding 请求超时（45000ms）',
      'Preset "x" not found',
      '[模板解析] 所有解析方案均失败',
      '[正文优化] 替换消息失败',
      '[外部导入] Failed to split TXT',
      '[Manual Refill] 分组执行失败',
      'continuation failed',
      'something unknown',
    ];
    for (const input of sampleInputs) {
      const joined = resolveErrorTextHint(input).steps.join('\n');
      expect(joined).not.toContain('填表规则');
      expect(joined).not.toContain('API 格式');
      expect(joined).not.toContain('拉取模型列表');
      expect(joined).not.toContain('syntax-reference');
      expect(joined).not.toContain('.wasm 文件下载');
      expect(joined).not.toContain('到「API」页关闭该预设的流式');
      expect(joined).not.toContain('清空导入缓存');
    }
    expect(resolveErrorTextHint('empty response').steps.join('\n')).toContain('仪表盘');
    expect(resolveErrorTextHint('empty response').steps.join('\n')).toContain('开启流式输出');
    expect(resolveErrorTextHint('tableData is not loaded').steps.join('\n')).toContain('填表工作台');
  });

  it('Issue #99: AutoFill Trigger skipped 携带根因或字段时精确归类，不误落 generic', () => {
    // 带真实 HTTP 429 错误上下文时优先命中 http-429
    const withHttp429 = resolveLogErrorHint({
      level: 'error',
      tag: 'AutoFill',
      message:
        '[AutoFill] Trigger skipped {"reason":"request_failed","batchNumber":1,"stage":"request","diagnosticCode":"api_request_failed","error":"API请求失败: 429 rate limit exceeded","httpStatus":429}',
    });
    expect(withHttp429?.id).toBe('http-429');

    // 仅带 reason=request_failed / diagnosticCode=api_request_failed 无具体错误文本时命中 api-request-failed
    const bareRequestFailed = resolveLogErrorHint({
      level: 'error',
      tag: 'AutoFill',
      message:
        '[AutoFill] Trigger skipped {"reason":"request_failed","batchNumber":1,"stage":"request","diagnosticCode":"api_request_failed"}',
    });
    expect(bareRequestFailed?.id).toBe('api-request-failed');

    // 非 request_failed 的 AutoFill Trigger skipped（带 batchNumber / execution_failed）命中 fill
    const executionFailed = resolveLogErrorHint({
      level: 'error',
      tag: 'AutoFill',
      message:
        '[AutoFill] Trigger skipped {"reason":"execution_failed","batchNumber":2,"stage":"execute"}',
    });
    expect(executionFailed?.id).toBe('fill');
  });
});
