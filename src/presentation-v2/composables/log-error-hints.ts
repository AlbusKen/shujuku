/**
 * log-error-hints — 把运行日志与错误气泡里的报错翻译成「大概是什么问题 + 可以怎么处理」。
 *
 * 匹配策略：
 * 1. 先经 stripLogStackTrace_ACU 剥离 JS/V8 堆栈帧，避免函数名跨模块劫持规则；
 * 2. 若有显式传入或文本内的强约束结构化业务码（如 CONFIG_STORAGE_*、API_PRESET_UNRESOLVED），直接映射；
 * 3. 按优先级匹配具体根因规则（配置保护、中止、浏览器配额、向量网关、世界书读错、连接层网络、语义根因、HTTP、V2 回放、SQLite/表结构等）；
 * 4. 未命中具体根因时，若存在结构化业务码（如 CONTINUATION_* / WORLD_SIMULATION_*），优先按业务码归类对应模块；
 * 5. 最后按功能模块正则兜底，末尾以 generic 兜底，保证每条 error 都有可操作建议。
 *
 * 只做字符串匹配，不依赖 DOM 与 Vue，方便单测。
 */
import { type LogEntry, stripLogStackTrace_ACU } from '../../shared/log-buffer';

export interface LogErrorHint {
  /** 规则 ID，便于测试与后续针对性调整文案。 */
  id: string;
  /** 面向用户展示的错误代码（规则 ID 的大写形式，如 NETWORK_DNS、HTTP_429）。 */
  code: string;
  /** 从报错文本中识别出的 HTTP 状态码；仅 HTTP / 网络 / API 类规则附带。 */
  httpStatus?: number;
  /** 一句话说明这条报错大致意味着什么。 */
  summary: string;
  /** 用户可以直接照做的处理步骤，按先后顺序排列。 */
  steps: string[];
}

type HintRuleTier = 'root' | 'module' | 'generic';

interface HintContext {
  /** 剥离堆栈并小写化后的文本。 */
  text: string;
  /** 可信的 HTTP 状态码（4xx / 5xx）；没有时为 null。 */
  status: number | null;
  /** 归一化为大写的业务错误码（调用方传入优先，其次从文本提取）。 */
  businessCode: string;
}

interface HintRule {
  id: string;
  tier?: HintRuleTier;
  /** 仅 HTTP / 网络 / API 类规则为 true，允许在 hint 上附带 httpStatus。 */
  attachHttpStatus?: boolean;
  /** 正则在小写化后的去堆栈文本上匹配；函数可同时使用 HTTP 状态码与业务错误码。 */
  test: RegExp | ((context: HintContext) => boolean);
  summary: string;
  steps: string[];
}

/** 有可信状态码时只按状态码判定；没有状态码时才用关键词兜底，避免正文里的词把状态码盖掉。 */
function httpRule(statusTest: (status: number) => boolean, fallback?: RegExp): (context: HintContext) => boolean {
  return ({ status, text }) => (status !== null ? statusTest(status) : !!fallback && fallback.test(text));
}

const RETRY_LATER = '稍等片刻后重试一次，很多问题是服务商偶发抖动。';
const SEE_PREVIOUS_LOG = '查看紧邻的上一条日志，通常会给出更具体的原因（HTTP 状态码、解析失败的内容等）。';
const EXPORT_LOGS = '如果反复出现，到「运行日志」页点「导出」，把日志连同复现步骤反馈给作者。';

/** 内部流程中止/回放保护的负向排除词：绝不能被当作「用户主动中止」。 */
const ABORT_EXCLUSION_RE = /v2 replay|checkpoint|compaction|避免写出冲突|避免恢复链断裂|回放失败|事务已中止|已终止本轮召回|召回已终止/;
const ABORT_MATCH_RE = /request aborted|\baborterror\b|the user aborted|taskabortedbyuser|用户(?:主动)?(?:取消|中止|停止|终止)|手动(?:取消|中止|停止)|请求已(?:中止|取消)|abort signal|signal is aborted/;

/** 连接层 / fetch 网络异常特征：存在时不让 tavern-profile / world-simulation / agent-decision 抢占。 */
const CONNECTION_LAYER_RE = /err_internet_disconnected|err_network_changed|err_blocked_by_client|mixed content|\bcors\b|cross-origin|enotfound|eai_again|getaddrinfo|err_name_not_resolved|econnrefused|err_connection_refused|connection refused|econnreset|err_connection_reset|err_connection_closed|socket hang up|etimedout|err_connection_timed_out|err_timed_out|err_cert|err_ssl|err_proxy|err_tunnel|failed to fetch|network ?error|fetch failed|load failed|net::err/;

/** 超时 / fetch 断连特征：用于避免模块规则覆盖明确的超时或网络根因。 */
const TIMEOUT_OR_NETWORK_RE = new RegExp(
  `${CONNECTION_LAYER_RE.source}|timeouterror|timed out|\\btimeout\\b|gateway time-?out|请求超时|响应超时|读取超时`,
);

/** 从文本中提取显式结构化业务码（大写下划线形态）。 */
const EMBEDDED_STRUCTURED_CODE_RE = /\b((?:CONFIG_STORAGE|CONFIG_PROFILE|WORLD_SIMULATION|CONTINUATION|MANUAL_UPDATE|TABLE_UPDATE|API_PRESET|SCHEMA_MISSING|WORLDBOOK|VECTOR)_[A-Z0-9_]+)\b/;

const RULES: HintRule[] = [
  // ─── 配置读取失败（区别于内容损坏：常见于浏览器本地副本 IndexedDB 暂不可用）───
  {
    id: 'config-storage-read-failed',
    test: ({ text }) => !/发现损坏|内容损坏|\bcorrupt\b/.test(text)
      && /(?:配置读取失败|本地配置副本[^\n]{0,20}不可用|indexeddb[^\n]{0,20}配置缓存加载失败|模板预设库读取受阻|禁止写入全局模板)/.test(text),
    summary: '配置存储暂时读取失败（不代表配置内容已损坏）；为避免默认值覆盖原配置，插件已暂停相关覆盖写入。',
    steps: [
      '这通常是浏览器本地副本（IndexedDB）暂时不可用或存储读取异常所致，不要因此清空或重置原配置。',
      '请点击本地配置副本提示中的「处理」，查看哪些内容能保留，再决定是否重建。聊天里的表格不受影响。',
      '也可以再次点击保存或触发重试；若酒馆设置本身完整，普通设置可直接保存到酒馆。',
      '若反复出现，检查浏览器隐私/无痕模式、存储权限或磁盘空间，必要时导出日志排查具体阶段（stage）与原因（cause）。',
    ],
  },
  // ─── 配置损坏 / 写保护 / 未落盘（排在 aborted、storage-quota、export 之前）───
  {
    id: 'config-storage',
    test: /configstoragereaderror|configstoragewriteblockederror|config_storage_(?:read_failed|write_blocked|unsaved)|config_profile_recovery_required|配置读取发现损坏|配置读取失败|已阻止写入|配置未写入磁盘|未落盘|配置保存(?:失败|异常|未写入)|未找到全局配置记录[^\n]{0,40}配置档/,
    summary: '检测到配置内容损坏、写保护拦截或尚未写入磁盘；为防止覆盖丢失，插件已暂停自动覆盖写入。',
    steps: [
      '切勿在未备份前直接刷新页面：先点击气泡上的「导出当前配置」保留当前内存配置。',
      '若提示「配置读取发现损坏」或「已阻止写入」，说明检测到配置内容损坏或本地副本与酒馆设置不一致，请先确认酒馆设置正常并等待重新加载，或用先前导出的配置备份恢复。',
      '若提示「未找到全局配置记录，存储中仍有配置档」，请到「数据管理」页选择要恢复的配置档（选择前不会覆盖全局配置）。',
      '确认酒馆服务端运行正常且具备配置文件写入权限；待磁盘写入确认后再刷新页面。',
    ],
  },

  // ─── 主动中止（严禁匹配裸词 已中止/已取消，并排除 V2 回放/清理/召回保护）───
  {
    id: 'aborted',
    test: ({ text }) => !ABORT_EXCLUSION_RE.test(text) && ABORT_MATCH_RE.test(text),
    summary: '请求被主动中止（通常是你点了停止、切换了聊天，或关闭了面板）。',
    steps: [
      '如果是你主动停止的，这条记录可以忽略。',
      '如果没有手动停止却出现中止，检查网络是否在请求途中断开，然后重试。',
    ],
  },

  // ─── 浏览器存储配额（仅在无 HTTP 状态码时匹配，避免劫持 API 429 quota）───
  {
    id: 'storage-quota',
    test: ({ status, text }) => status === null
      && /quotaexceeded|(?:storage|browser|indexeddb|localstorage|cache|disk)[^\n.]{0,40}exceeded the quota|exceeded the quota[^\n.]{0,30}(?:storage|indexeddb|localstorage|browser)|storage[^\n.]{0,30}full(?!\s+checkpoint)|out of storage|存储空间不足|localstorage[^\n.]{0,40}(?:full|quota|已满|空间不足)/.test(text),
    summary: '浏览器本地存储空间不足，设置或缓存写不进去。',
    steps: [
      '如需清理外部导入缓存，请在「模块中心」开启外部导入（进阶模式及以上）后，到「外部导入」页点击「清空缓存」。',
      '清理浏览器里其他站点或扩展占用的存储空间。',
      '隐私 / 无痕模式下存储配额会被大幅限制，请改用普通窗口。',
    ],
  },

  // ─── 启动 / 宿主 / 界面就绪 ───
  {
    id: 'startup',
    test: /等待 ?sillytavern|core apis not available|getcontext\(\)|not ready after|jquery|#extensionsmenu|failed to initialize\. core|插件启动|插件无法启动|host doc|failed to load one or more critical apis/,
    summary: '插件初始化失败：没有等到酒馆核心接口就绪。',
    steps: [
      '刷新页面（Ctrl+F5）。',
      '确认酒馆版本不过旧，并在扩展管理里启用了本插件。',
      '同时安装了很多扩展时加载会变慢，稍等加载完成再打开插件；仍失败请检查浏览器控制台里其他扩展的报错。',
    ],
  },
  {
    id: 'ui-not-ready',
    test: /ui元素未初始化|cannot find .*dom|popup dom|ui surface is not registered|界面未初始化/,
    summary: '界面还没加载完成就触发了操作。',
    steps: [
      '关闭并重新打开插件面板。',
      '仍出现时刷新页面。',
    ],
  },

  // ─── 模板变量 / 表达式（排在 HTTP 状态码之前，防止表达式里的 status=500 等字样被误判）───
  {
    id: 'template-vars',
    test: /\[条件模板\]|\[db\.(?:expr|rand|calc|max|min)\]|\[orm\]|模板变量|evaluatecondexpression|表达式执行失败|随机数生成失败/,
    summary: '世界书 / 提示词里的模板变量表达式（{{db.xxx}} 或条件模板）解析失败。',
    steps: [
      '打开对应的世界书条目或提示词，核对变量名、表名、列名是否与当前表格表头完全一致，并检查括号与引号是否成对闭合。',
      '确认函数名、运算符与参数格式正确（例如随机数范围上下限、算术表达式两侧操作数是否完整）。',
      '先把表达式替换成一个最简单的例子确认能跑通，再逐步加复杂度。',
    ],
  },

  // ─── 向量 Embedding / Rerank 专属规则（排在 HTTP / Timeout / 网络通用规则之前）───
  {
    id: 'vector-rerank-required',
    attachHttpStatus: true,
    test: /向量表格模式依赖\s*rerank|撤回纪要条目|向量表格模式不回退\s*embedding|vector_rerank_failed/,
    summary: '向量表格模式的 Rerank 重排序失败，本轮召回已终止并撤回纪要条目（向量表格模式不会回退为 Embedding 排序）。',
    steps: [
      '向量表格模式必须配置可用的 Rerank 服务，不能通过清空 Rerank 地址来跳过。',
      '到「填表模式」页的「Embedding / Rerank」面板（需选择向量表格模式或交火模式）核对 Rerank 完整地址（到 /rerank 这一级）、API Key 与模型名。',
      'Rerank 网关超时固定为 30 秒，调大「API」页的主 API 请求超时无效；若频繁超时或网络失败，请换用更稳定且支持 CORS 的服务或反向代理。',
      '暂时没有可用的 Rerank 服务时，请到「填表模式」页改用「交火模式」或「经典表格模式」。',
    ],
  },
  {
    id: 'vector-rerank-fallback',
    attachHttpStatus: true,
    test: /rerank 调用失败|rerank 响应没有任何可用的评分/,
    summary: 'Rerank 重排序没有生效，本轮交火已回退为仅按 Embedding 相似度排序。',
    steps: [
      '到「填表模式」页的「Embedding / Rerank」面板（需选择向量表格模式或交火模式）核对 Rerank 的完整接口地址（要填到 /rerank 这一级）、API Key 与模型名。',
      '报错含「网络失败 / Failed to fetch」时多半是服务商不允许浏览器跨域直连，换用支持 CORS 的 Rerank 服务或反向代理地址。',
      '报错含「超时」时说明超过了 Rerank 网关固定的 30 秒上限（调「API」页主超时无效）；报错含「没有任何可用的评分」时请换用兼容 Jina / Cohere 格式（results[].index / relevance_score）的服务商。',
      '在交火模式下不想用重排序，可把 Rerank 地址与模型都清空，日志就不会再出现这条报错。',
    ],
  },
  {
    id: 'vector-api-error',
    attachHttpStatus: true,
    test: ({ status, text }) => /\b(?:embedding|rerank)\b/.test(text)
      && (
        (status !== null && status >= 400 && status <= 599)
        || /超时|timed out|\btimeout\b|网络失败|failed to fetch|network ?error|fetch failed|enotfound|econnrefused|econnreset|etimedout|err_|cors|请求失败|request failed|不是合法 json|unauthorized|invalid[ _-]?api[ _-]?key|rate[ _-]?limit|model[^\n]{0,30}not found|not found/.test(text)
      ),
    summary: 'Embedding / Rerank 向量服务请求失败（鉴权、地址、限流、超时或网络问题）。',
    steps: [
      '到「填表模式」页的「Embedding / Rerank」面板（需选择向量表格模式或交火模式）检查对应接口地址、API Key 与模型名（注意不是在「API」页配置）。',
      '401 / 403 请检查密钥与模型权限；404 请检查接口路径与模型名拼写；429 请稍后重试或降低调用频率。',
      '超时说明：Embedding 网关超时固定为 45 秒、Rerank 网关超时固定为 30 秒，调大「API」页的主 API 请求超时无效；持续超时或网络失败请更换稳定且支持 CORS 的服务或反向代理。',
      '暂时无法修复时，可在「填表模式」页切到「经典表格模式」或「LLM 模型逻辑召回模式」。',
    ],
  },

  // ─── 世界书读错专属规则（排在 HTTP / Timeout 之前）───
  {
    id: 'worldbook-api-unavailable',
    test: /worldbookhostapiunavailableerror|strictlorebookread:api_unavailable|(?:worldbookreaderror|strictlorebookread|worldbook|lorebook|世界书)[^\n]{0,120}\bapi_unavailable\b/,
    summary: '宿主世界书模块不可用，当前无法读取或写入世界书。',
    steps: [
      '刷新酒馆页面（Ctrl+F5），确认酒馆完整加载且已启用「酒馆助手（JS-Slash-Runner）」或兼容宿主世界书接口。',
      '打开酒馆自带的世界书面板确认能正常加载条目；若仍异常请检查浏览器控制台报错。',
    ],
  },
  {
    id: 'worldbook-scope-changed',
    test: /strictlorebookread:scope_changed|(?:worldbookreaderror|strictlorebookread|worldbook|lorebook|世界书)[^\n]{0,120}\bscope_changed\b/,
    summary: '读取世界书期间切换了聊天或角色，本轮读取已作废以避免串台。',
    steps: [
      '这是防串台保护，原有数据未被写坏。',
      '等当前聊天稳定加载后重新执行一次即可；操作期间不要频繁切换聊天或角色。',
    ],
  },
  {
    id: 'worldbook-not-found',
    test: /strictlorebookread:lorebook_not_found|(?:worldbookreaderror|strictlorebookread|worldbook|lorebook|世界书)[^\n]{0,120}\blorebook_not_found\b|\b(?:worldbook|lorebook)\b(?:\s+['"`][^'"`\r\n]+['"`])?\s+(?:not found|does not exist|(?:is\s+)?missing)\b|世界书(?!\s*条目)\s*(?:[“"'`][^”"'`\r\n]+[”"'`])?\s*(?:未能找到|无法找到|找不到|不存在)|(?:未能找到|无法找到|找不到)\s*世界书(?!\s*条目)/,
    summary: '绑定的世界书缺失：目标世界书不存在、已重命名或被删除。',
    steps: [
      '打开酒馆自带的世界书面板，确认目标世界书仍然存在。',
      '确认当前角色卡已绑定正确的世界书，或到对应功能页重新选择目标世界书并保存。',
    ],
  },
  {
    id: 'worldbook-read',
    test: /worldbookreaderror_acu|strictlorebookreaderror_acu|strictlorebookread:/,
    summary: '严格读取世界书失败（宿主接口异常、绑定世界书缺失或聊天上下文已变更）。',
    steps: [
      '根据报错分类排查：api_unavailable 检查宿主世界书接口与酒馆助手；scope_changed 切回目标聊天后重试；lorebook_not_found 检查绑定世界书是否存在。',
      '打开酒馆自带的世界书面板确认目标世界书可读后，重试本次操作。',
    ],
  },

  // ─── 酒馆侧 API 配置 ───
  {
    id: 'tavern-profile',
    test: ({ status, text }) => status === null
      && !CONNECTION_LAYER_RE.test(text)
      && /未选择(?:酒馆)?连接预设|无法找到\s*id\s*为|没有配置\s*api|没有选择预设|无法读取该代理配置|不是\s*chat\s*completion|需要有效的\s*chat\s*completion\s*连接预设|连接预设[^\n]{0,20}(?:不存在|无效)|connection profile[^\n]{0,30}(?:not found|invalid|missing|not configured)/.test(text),
    summary: '所选的酒馆「连接预设」不可用：被删除、改名、不是 Chat Completion，或里面没有配置 API。',
    steps: [
      '打开酒馆左上角「API 连接」→「连接配置」，确认该预设存在、类型为 Chat Completion 且已绑定 API 与预设。',
      '回到本插件「API」页重新选择一次连接预设并保存。',
      '也可以改用「自定义」模式，直接填写接口地址、密钥和模型。',
    ],
  },
  {
    id: 'tavern-helper-missing',
    test: /tavernhelper\.generateraw|未检测到酒馆助手|主api生成不可用|connectionmanagerrequestservice 不可用|请检查酒馆版本|js-slash-runner/,
    summary: '缺少「酒馆助手（TavernHelper）」扩展，或酒馆版本过旧，无法调用酒馆主 API。',
    steps: [
      '在酒馆扩展管理里安装并启用「酒馆助手（JS-Slash-Runner）」。',
      '把酒馆更新到最新版本后刷新页面。',
      '临时方案：到「API」页改用「自定义」模式，不依赖酒馆主 API。',
    ],
  },
  {
    id: 'api-config-incomplete',
    test: /url\s*或模型未配置|缺少\s*embedding\s*endpoint|缺少\s*embedding\s*model|rerank\s*endpoint\s*为空|rerank\s*model\s*为空|api\s*端点必须是\s*http\s*或\s*https|缺少数据库独立\s*api\s*配置|(?:自定义|独立)?\s*api\s*(?:配置|地址|url|模型|密钥)?\s*(?:未配置|未填写|不完整)|endpoint\s*(?:为空|missing|未配置)|未配置\s*api/,
    summary: 'API 配置不完整或格式无效：接口地址、密钥或模型名未填正确。',
    steps: [
      '到「API」页补全该预设的接口地址（须以 http:// 或 https:// 开头）、API Key 和模型名，然后保存预设。',
      '向量相关报错请到「填表模式」页的「Embedding / Rerank」面板（需选择向量表格模式或交火模式）检查 Embedding / Rerank 的地址与模型。',
      '确认对应功能（填表 / 剧情推进 / 智能续写 / 格林推演）选择的是这个已补全的预设。',
    ],
  },

  // ─── 网络：带明确错误码的连接层故障（排在 HTTP 状态码之前）───
  {
    id: 'network-offline',
    attachHttpStatus: true,
    test: /err_internet_disconnected|err_network_changed|网络已断开|网络连接已断开|设备离线/,
    summary: '本机网络已断开，或请求途中网络发生了切换。',
    steps: [
      '确认电脑 / 手机已经连上网络。',
      '切换过 Wi-Fi、有线或 VPN 后，刷新酒馆页面再重试。',
    ],
  },
  {
    id: 'network-blocked-by-client',
    attachHttpStatus: true,
    test: /err_blocked_by_client|blocked by client|被扩展拦截/,
    summary: '请求被浏览器扩展（广告拦截 / 隐私保护类）拦截，没有发出去。',
    steps: [
      '把酒馆所在网址加入广告拦截扩展的白名单，或临时停用该扩展后刷新页面。',
      '也可以开启该 API 预设的「通过酒馆渠道发送」，由酒馆后端代发请求。',
    ],
  },
  {
    id: 'network-mixed-content',
    attachHttpStatus: true,
    test: /mixed content|混合内容/,
    summary: '酒馆页面是 https，而接口地址是 http，浏览器按「混合内容」规则拦截了请求。',
    steps: [
      '把接口地址改成 https 开头的地址。',
      '或者开启该 API 预设的「通过酒馆渠道发送」，由酒馆后端转发。',
    ],
  },
  {
    id: 'network-cors',
    attachHttpStatus: true,
    test: /\bcors\b|cross-origin|access-control-allow-origin|preflight/,
    summary: '浏览器跨域被拦截（CORS）：该服务商不允许网页直接调用。',
    steps: [
      '开启该 API 预设的「通过酒馆渠道发送」，由酒馆后端代为转发（推荐）。',
      '或者改用明确支持浏览器直连（返回 Access-Control-Allow-Origin）的中转服务。',
    ],
  },
  {
    id: 'network-dns',
    attachHttpStatus: true,
    test: /enotfound|eai_again|getaddrinfo|err_name_not_resolved|name not resolved|\bdns\b|域名解析/,
    summary: '域名解析失败：接口地址里的域名找不到对应的服务器。',
    steps: [
      '检查接口地址里的域名有没有拼错、是否多了空格或少了字母。',
      '把地址复制到浏览器打开；打不开时更换 DNS 或检查代理 / VPN。',
      '开启了「通过酒馆渠道发送」时，是酒馆所在的服务器解析不了该域名，需要在那台服务器上检查网络与 DNS。',
    ],
  },
  {
    id: 'network-refused',
    attachHttpStatus: true,
    test: /econnrefused|err_connection_refused|connection refused|连接被拒绝|拒绝连接/,
    summary: '目标地址拒绝连接：该地址和端口上没有服务在运行。',
    steps: [
      '本地模型（Ollama、KoboldCpp、LM Studio 等）：确认程序已经启动，端口号与接口地址里的一致。',
      '检查地址开头的 http / https 是否与服务实际协议一致。',
      '酒馆部署在远程服务器或 Docker 中时，地址里的 127.0.0.1 / localhost 指的是那台服务器自己，需要改成它能访问到的地址。',
    ],
  },
  {
    id: 'network-reset',
    attachHttpStatus: true,
    test: /econnreset|err_connection_reset|err_connection_closed|err_empty_response|socket hang up|connection reset|other side closed|typeerror: terminated|连接被重置|连接中断/,
    summary: '连接建立后被中途断开（连接被重置），通常是代理、中转站或服务商主动断开。',
    steps: [
      RETRY_LATER,
      '长时间没有数据的流式请求容易被中间代理掐断：可到「仪表盘」→「开关」关闭「开启流式输出」，或换一条更稳定的线路。',
      '持续出现时换一条 API 渠道，或联系中转站确认服务是否稳定。',
    ],
  },
  {
    id: 'network-connect-timeout',
    attachHttpStatus: true,
    test: /etimedout|err_connection_timed_out|err_timed_out|connect ?timeout|und_err_connect_timeout|连接超时/,
    summary: '连接目标服务器超时：服务器一直没有应答，多为网络不通、被防火墙或地区网络封锁。',
    steps: [
      '把接口地址复制到浏览器打开，确认当前网络能访问；访问海外服务通常需要代理。',
      '开启了「通过酒馆渠道发送」时，是酒馆所在的服务器连不上该地址，需要给服务器配置网络代理。',
      '这不是模型回复慢：调大「请求超时」不能解决连接超时。',
    ],
  },
  {
    id: 'network-ssl',
    attachHttpStatus: true,
    test: /err_cert|err_ssl|certificate|self[ _-]signed|unable_to_verify|\bssl\b|\btls\b|证书/,
    summary: 'HTTPS 证书校验失败：服务器证书过期、自签名或与域名不匹配。',
    steps: [
      '把接口地址复制到浏览器打开，看是否出现证书警告。',
      '检查电脑系统时间是否正确，时间错误也会导致证书失效。',
      '自建服务请换用有效证书；中转站证书问题请联系站方。',
    ],
  },
  {
    id: 'network-proxy',
    attachHttpStatus: true,
    test: ({ status, text }) => status === 407 || /err_proxy|err_tunnel|proxy connection|tunneling socket|proxy authentication|代理服务器/.test(text),
    summary: '代理服务器连接失败，或代理要求身份认证（407）。',
    steps: [
      '检查系统 / 浏览器的代理设置：代理软件是否在运行、端口是否正确。',
      '开启了「通过酒馆渠道发送」时，检查酒馆服务器 config.yaml 里的代理配置。',
      '临时关闭代理重试，确认问题是否出在代理上。',
    ],
  },

  // ─── 语义根因层（排在 http-403 / http-400 / http-5xx 之前，高置信语义词穿透状态码）───
  {
    id: 'api-region-blocked',
    attachHttpStatus: true,
    test: /unsupported_country|country, region,? or territory|location is not supported|user location|地区不支持|所在地区/,
    summary: '服务商不对当前所在地区提供服务（按发出请求的出口 IP 判断）。',
    steps: [
      '换用支持当前地区的中转线路，或通过代理从受支持地区发出请求。',
      '开启了「通过酒馆渠道发送」时，判断依据是酒馆服务器的出口 IP，而不是你本机。',
    ],
  },
  {
    id: 'api-quota',
    attachHttpStatus: true,
    // 429 + 「quota exceeded」在 Gemini 等服务商是「每分钟配额」限流，归 http-429；
    // Anthropic `credit balance is too low`（常伴 HTTP 400）等明确余额措辞穿透状态码归额度耗尽。
    test: ({ status, text }) => status === 402
      || /insufficient[ _]quota|exceeded your current quota|credit balance is too low|insufficient[ _](?:balance|funds|credits?)|billing[ _](?:hard[ _])?limit|billing_not_active|余额不足|额度不足|额度已用完|欠费|账户余额/.test(text)
      || (status !== 429 && /quota (?:exceeded|exhausted)/.test(text)),
    summary: '账户额度或余额已用完（与请求频率无关，等待不会自动恢复）。',
    steps: [
      '登录服务商 / 中转站后台查看余额与账单，充值或更换有余额的 API Key。',
      '免费额度通常按日或按月重置，可等待重置后再用。',
      '确认当前预设填的是你以为的那个 Key（多个预设时容易用错）。',
    ],
  },
  {
    id: 'content-filter',
    attachHttpStatus: true,
    test: /content[ _-]?filter|content_policy|safety (?:setting|filter|system)|safety_ratings|blocked by[^\n]{0,30}(?:safety|policy|filter|moderation|content)|finish_reason["'\s:=]+(?:safety|content_filter|prohibited_content|recitation)|(?:flagged as|flagged by)[^\n]{0,30}(?:unsafe|inappropriate|harmful|moderation|policy)|prohibited_content|\brecitation\b|内容审查|违规内容|敏感内容|安全策略|触发安全过滤/,
    summary: '内容被服务商的安全审查拦截，模型拒绝或截断了输出。',
    steps: [
      '换用审查宽松的模型或渠道，官方渠道对成人 / 暴力内容通常很严格。',
      '调整提示词或世界书里触发审查的表述。',
      '如果是填表被拦截，可先到「填表工作台」手动填表或跳过这一层。',
    ],
  },
  {
    id: 'proxy-html-response',
    attachHttpStatus: true,
    test: ({ status, text }) =>
      /<!doctype\s+html|<html\b|返回了\s*html|returned\s+html|expected json[^\n]{0,40}html|unexpected token\s*['"`]?<['"`]?/.test(text)
      || (status !== null && /\bhtml:\s/.test(text)),
    summary: '接口返回了 HTML 网页而不是 API JSON，通常是接口地址填错、反代路径不对，或被 Cloudflare / 登录页拦截。',
    steps: [
      '到「API」页核对接口地址（注意末尾路径是否多了或少了 /v1，不要填成中转站网页后台地址）。',
      '把接口地址复制到浏览器新标签页打开，确认不是登录页、维护公告页或 Cloudflare 人机验证页。',
      '如果使用中转站，尝试开启或切换「通过酒馆渠道发送」，或换用其他可用线路。',
    ],
  },
  {
    id: 'http-401',
    attachHttpStatus: true,
    // Gemini 常返回 HTTP 400 + API_KEY_INVALID / API key not valid，允许高置信密钥无效词穿透状态码。
    test: ({ status, text }) => status === 401
      || /api_key_invalid|api key not valid|invalid[ _-]?api[ _-]?key|incorrect api key|invalid x-api-key/.test(text)
      || (status === null && /unauthorized|authentication[ _-]?error|no auth credentials|令牌无效|密钥无效|api key 无效/.test(text)),
    summary: 'API 拒绝了请求：密钥无效、填错或已过期（401）。',
    steps: [
      '到「API」页打开当前使用的预设，检查 API Key 是否完整、有没有多余空格。',
      '确认这个 Key 对应的服务商与接口地址、「接口协议」一致（比如 OpenAI 的 Key 不能填到 Claude 地址）。',
      '如果是中转站，登录站点确认 Key 仍然有效、没有被禁用。',
    ],
  },
  {
    id: 'context-length',
    attachHttpStatus: true,
    test: ({ status, text }) => status !== 429
      && /context[ _-]?length|maximum context|context window|too many tokens|token count exceeds|tokens? (?:exceed|limit|too long)|prompt is too long|input is too long|max_tokens.*(?:exceed|invalid)|超出.*(?:上下文|长度)|上下文.*(?:超限|过长)|token.*超/.test(text),
    summary: '发送给模型的内容太长，超出了模型的上下文上限。',
    steps: [
      '填表：到「填表工作台」→「自动更新设置」→ 展开「高级参数」，把「批处理层数」或「填表上下文层数」调小一些。',
      '智能续写（进阶模式）：调小「正文可读窗口楼数」「会话自动总结阈值」与各项读取预算。',
      '换用上下文更大的模型，或精简过长的自定义提示词与世界书条目。',
    ],
  },

  // ─── 格林推演（世界推演）与世界书智能决策（排在 http-403 与 continuation 之前）───
  {
    id: 'world-simulation',
    test: ({ status, text }) => status === null
      && !TIMEOUT_OR_NETWORK_RE.test(text)
      && /格林推演|world_simulation|world-simulation/.test(text),
    summary: '格林推演（世界推演）执行受阻或状态校验未通过。',
    steps: [
      '在「模块中心」确认已开启格林推演（高级模式）后，打开「格林推演」页，查看时间线与运行状态中的具体错误说明。',
      '若提示账本 / 锚点过期（LEDGER_STALE / ANCHOR_STALE / REVISION_CONFLICT）或权限拦截（FORBIDDEN / UNAUTHORIZED），说明聊天楼层或账本状态已更新，刷新状态后重新发起即可。',
      '若提示协议或子代理异常（AGENT_*），检查「格林推演」页各 Agent 渠道绑定的 API 预设是否可用，优先选用指令遵循更稳定的模型。',
    ],
  },
  {
    id: 'agent-decision',
    test: ({ status, text }) => status === null
      && !TIMEOUT_OR_NETWORK_RE.test(text)
      && /agent_decision_shard_|agent_request_error|\[agent决策\]|getagentpromptconfig|agent世界书/.test(text),
    summary: 'Agent 世界书智能决策失败（分片请求或决策结果解析异常）。',
    steps: [
      '在「模块中心」确认已开启 Agent 世界书（进阶模式及以上）后，到「Agent 世界书」页，确认所选 API 预设可用且接管的世界书配置正确。',
      '若日志含 agent_request_error，查看括号内或紧邻的上一条日志排查密钥、网络或限流原因。',
      '频繁出现分片解析失败时，换用指令遵循更稳定的模型，或调小候选条目上限与并发数。',
    ],
  },

  // ─── HTTP 状态码（识别到状态码时按状态码判定）───
  {
    id: 'http-403',
    attachHttpStatus: true,
    // 词边界并排除 `[a-z0-9_]+_forbidden`，避免业务错误码（如 WORLD_SIMULATION_*_FORBIDDEN）误判 403。
    test: httpRule(
      status => status === 403,
      /(?<![a-z0-9_])forbidden\b|permission[ _-]?denied|not allowed to|access denied|无权访问|权限不足/,
    ),
    summary: '服务商拒绝访问（403）：Key 没有该模型的权限，或请求来源被限制。',
    steps: [
      '确认该 Key 有权使用所选模型（部分模型需要单独开通或更高的账户等级）。',
      '一些服务商会拒绝来自浏览器的直连请求：开启该预设的「通过酒馆渠道发送」。',
      '如果是中转站，联系站方确认账号或 IP 是否被限制。',
    ],
  },
  {
    id: 'http-404',
    attachHttpStatus: true,
    test: httpRule(status => status === 404 || status === 405, /not[ _]found.*(?:model|endpoint|route)|model.*(?:not found|does not exist|not exist)|no such model|unknown model|invalid model|模型不存在|找不到模型/),
    summary: '接口地址或模型名不存在（404 / 405）。',
    steps: [
      '到「API」页检查接口地址：不同服务商对结尾是否带 /v1 要求不同，不要手动加上 /chat/completions 等具体路径，按服务商文档填写。',
      '点击「加载模型」重新选择模型，避免手写模型名拼错。',
      '确认服务商仍然提供该模型，旧模型可能已下线。',
    ],
  },
  {
    id: 'api-timeout',
    attachHttpStatus: true,
    test: httpRule(status => status === 408 || status === 504 || status === 524, /timeouterror|timed out|\btimeout\b|gateway time-?out|请求超时|响应超时|读取超时/),
    summary: '等待回复超时：服务器已经连上，但在期限内没有返回完整回复（插件请求超时，或网关 408 / 504 / 524）。',
    steps: [
      '到「API」页调大该预设的「请求超时（秒）」（默认 300 秒），推理模型和长输出需要更久。',
      '调小输出长度，或到「填表工作台」→「自动更新设置」→ 展开「高级参数」调小「批处理层数」，让单次回复更快结束。',
      '504 / 524 是中转站或 Cloudflare 等网关先等不及了，插件这边调大超时无效：换一条线路或联系站方。',
    ],
  },
  {
    id: 'http-413',
    attachHttpStatus: true,
    test: httpRule(status => status === 413, /payload too large|request entity too large|请求体过大/),
    summary: '请求体太大，被服务商或中间代理拒收（413）。',
    steps: [
      '到「填表工作台」→「自动更新设置」→ 展开「高级参数」，调小「批处理层数」或「填表上下文层数」，让单次请求更小。',
      '自建反向代理（如 nginx）时调大 client_max_body_size；中转站限制请联系站方。',
    ],
  },
  {
    id: 'http-429',
    attachHttpStatus: true,
    test: httpRule(status => status === 429, /rate[ _-]?limit|too many requests|\bquota\b|resource[ _-]?exhausted|请求过于频繁|限流|配额/),
    summary: '请求过于频繁被限流（429）：短时间内的请求数或 Token 用量超过了服务商上限。',
    steps: [
      '先等 1–2 分钟再重试；短时间内连续重试只会让限流更久。',
      '在对应功能的设置里调大「重试延迟」/「轮次延迟」或调小并发数；填表可到「填表工作台」→「自动更新设置」→ 展开「高级参数」调小「批处理层数」。',
      '智能续写（进阶模式）会连续发起大量请求，请使用支持高 RPM 的 API，不要用公益站。',
      '如果报错写的是额度（quota）用完而不是频率，登录服务商后台确认余额。',
    ],
  },
  {
    id: 'http-5xx',
    attachHttpStatus: true,
    test: httpRule(status => status >= 500 && status <= 599, /bad gateway|service unavailable|internal server error|overloaded|server error|服务器错误|服务不可用/),
    summary: '服务商服务器出错或过载（5xx），不是本地配置问题。',
    steps: [
      RETRY_LATER,
      '持续出现时换一个模型或换一条 API 渠道；中转站请查看站方公告确认是否在维护。',
      '开启了「通过酒馆渠道发送」时，500 也可能是酒馆后端转发出错：到酒馆服务器的控制台窗口查看具体报错。',
    ],
  },
  {
    id: 'http-400',
    attachHttpStatus: true,
    test: httpRule(status => status === 400, /bad request|invalid_request_error|unsupported parameter|invalid parameter|unrecognized request argument|unknown parameter|参数错误|请求参数无效/),
    summary: '服务商认为请求内容有问题（400）：通常是模型名或某个参数不被支持。',
    steps: [
      '到「API」页确认模型名拼写正确，最好通过「加载模型」选择。',
      '如果调整过 temperature / top_p 等高级参数，先恢复默认再试。',
      '换一个模型试试：部分模型不支持 system 角色或某些字段。',
    ],
  },
  {
    id: 'http-4xx',
    attachHttpStatus: true,
    test: httpRule(status => status >= 400 && status <= 499),
    summary: '服务商拒绝了这次请求（4xx），具体原因写在报错正文里。',
    steps: [
      '阅读报错里服务商返回的 message / code 字段，按提示修改模型名、参数或接口地址。',
      '确认「API」页的「接口协议」与服务商一致，模型名通过「加载模型」选择。',
      SEE_PREVIOUS_LOG,
    ],
  },
  {
    id: 'api-upstream-error',
    attachHttpStatus: true,
    test: /返回上游错误/,
    summary: '服务商在响应里返回了错误对象（HTTP 状态码正常，但内容是错误而不是回复）。',
    steps: [
      '看报错里附带的 type / code / message，按含义处理（额度、模型、参数等）。',
      '确认「API」页的「接口协议」与服务商一致：协议选错时服务商常会返回错误对象。',
      RETRY_LATER,
    ],
  },

  // ─── 网络（无状态码的兜底）───
  {
    id: 'network-fetch-failed',
    attachHttpStatus: true,
    test: /failed to fetch|network ?error|load failed|fetch failed|net::err|网络错误|网络失败|网络不可达|无法连接/,
    summary: '请求没能发出去或没收到任何回应（Failed to fetch）。浏览器出于安全不给出具体原因，最常见是跨域被拦、地址打不开或被扩展拦截。',
    steps: [
      '直连时（关闭了「通过酒馆渠道发送」）最常见的原因是跨域被拦：开启该预设的「通过酒馆渠道发送」再试。',
      '把接口地址复制到浏览器新标签页打开，确认能访问、没有证书警告。',
      '检查代理 / VPN 与广告拦截扩展；按 F12 打开控制台，红色报错里的 net::ERR_… 就是具体原因。',
    ],
  },

  // ─── V2 历史回放 / 恢复（全部排在表结构 / 行列 / SQL 规则之前）───
  {
    id: 'v2-write-guard-schema-mismatch',
    test: /(?:写入时基底与回放基底不一致|不可严格回放的历史)[\s\S]*(?:has no column named|no such table|no such column)|(?:has no column named|no such table|no such column)[\s\S]*(?:写入时基底与回放基底不一致|不可严格回放的历史)/,
    summary: '本次写入引用的表或列在目标楼层的历史结构中不存在（运行时的表结构与该楼层的历史 checkpoint 结构分叉），插件已在落盘前拦住，聊天历史没有被写坏。',
    steps: [
      '这不是 AI 输出格式错误，重试生成无法解决结构差异，所以插件已停止自动重试。',
      '请先刷新页面重新加载当前聊天，让 SQLite 运行时与聊天历史结构重新对齐；如果近期切换或修改过模板，请先在「填表工作台」的模板设置中重新同步模板。',
      '如果是手动追平早期楼层且该楼层之后做过改表/切模板，建议从变更后的楼层继续追平，或先导出原始数据帧备份后再排查。',
      EXPORT_LOGS,
    ],
  },
  {
    id: 'v2-write-guard-suffix-conflict',
    test: /(?:写入时基底与回放基底不一致|不可严格回放的历史)[\s\S]*导致后续楼层\s*#\d+\s*无法严格回放/,
    summary: '往早期楼层追加的表格增量与更晚楼层已有的历史记录冲突（会导致后续楼层回放失败），插件已在落盘前拦住，聊天历史没有被写坏。',
    steps: [
      '这不是本次 AI 输出格式错误，重试生成无法消除与后续楼层已有记录的冲突，所以插件已停止自动重试。',
      '如果更晚楼层已经填过同一张表，建议改用「手动重填」覆盖连续范围，或从最新未填楼层开始追平。',
      EXPORT_LOGS,
    ],
  },
  {
    id: 'v2-write-guard',
    test: /写入时基底与回放基底不一致|不可严格回放的历史/,
    summary: '本次表格增量与聊天历史回放状态不一致，插件在写入前拦住了它（历史没有被写坏）。',
    steps: [
      '这通常是模型重复填行：它生成的 INSERT 在按楼层回放时与已有行的 row_id 冲突。填表 / 追平会把这条错误反馈给模型自动重试，一般无需处理。',
      '如果同一楼层反复失败，说明模型看到的表内容与该楼层的历史状态不一致（多见于手动追平早期楼层）；换一个追平起点或缩小选表范围再试。',
      EXPORT_LOGS,
    ],
  },
  {
    id: 'v2-compat-readonly',
    test: /兼容宽容(?:回放|模式)读出|仅可经兼容|compat_tolerant_replay|固化为过渡根|兼容过渡根|历史需要先完成修复|历史需先修复/,
    summary: '聊天里的表格历史只能以兼容（宽容）模式读出：某条历史增量在严格回放时失败（常见是重复插入同一 row_id）。读取仍然正常，但写入、追平和模板提交会被拒绝。',
    steps: [
      '这不是本次 AI 输出的问题，重试生成不会修复历史，所以插件不会自动重试（自动填表也不会自动改写历史）。',
      '重新发起一次手动追平或切换模板：若满足免确认条件会在当前操作处自动备份并修复；若涉及身份归并或从旧备份还原，会在当前操作处弹窗，确认后再写入。',
      '修复前可先到「数据管理」页点击「导出原始数据帧备份」留档；原始历史记录不会被删除，便于人工核对。',
    ],
  },
  {
    id: 'checkpoint-replay',
    test: /\[v2 replay\]|v2replayoperationerror|v2 replay|checkpoint|snapshot hydrate|数据库重建|回放|增量更新流程失败|merge base|compaction|staging|provisional|临时根|恢复计划|恢复源 frame|过渡根放置/,
    summary: '表格历史回放 / 检查点处理失败，当前显示的数据可能不是最新。',
    steps: [
      '先刷新页面，或切出去再切回这个聊天，让插件重新加载。',
      '到「数据管理」页点击「导出 Checkpoint」或「导出原始数据帧备份」保留数据备份，避免后续操作覆盖。',
      '重试手动追平或切换模板时会在当前操作处按规则尝试安全修复；仍不行请到「运行日志」页点「导出」反馈。',
    ],
  },

  // ─── SQLite DDL / 结构 / 身份冲突 / 存储模式切换（全部排在 sqlite-init 之前）───
  {
    id: 'sqlite-ddl-exec',
    test: /ddl[^\n]{0,30}(?:执行|apply|run|fail|失败|error)|(?:执行|apply)[^\n]{0,20}ddl|建表失败|创建表失败|\bcreate table\b[^\n]{0,120}(?:失败|fail|error|错误|duplicate|syntax|constraint)|(?:失败|fail|error|错误|syncbridge)[^\n]{0,60}\bcreate table\b|syncbridge[^\n]{0,40}加载表[^\n]{0,20}失败|duplicate column name|alter table[^\n]{0,40}(?:失败|fail)|drop table[^\n]{0,40}(?:失败|fail)|完整 candidate sqlite hydrate 失败|candidate[^\n]{0,30}hydrate 失败/,
    summary: 'SQLite 建表 / 改表（DDL）执行失败，模板结构无法在 SQLite 中落成。',
    steps: [
      '通常是模板中存在重复列名、约束冲突或与历史物理表不兼容。',
      '先到「填表工作台」核对模板表头是否存在重名列，必要时到「数据管理」页导出 Checkpoint 或原始数据帧备份留档。',
      '如果刚切换过模板，先刷新页面再重试；仍失败请到「运行日志」页点「导出」反馈。',
    ],
  },
  {
    id: 'schema-mismatch',
    test: /schema_missing|未在 sqlite runtime 中创建|未在 sqlite 运行时|缺列|缺少列|runtime 中不存在|结构不一致|schema 不一致|表结构[^\n]{0,20}(?:不一致|缺失|不匹配)|hydrate 失败[^\n]{0,30}(?:schema|列)|schema[^\n]{0,30}(?:fail|mismatch|不一致)/,
    summary: '表格结构（列 / 物理表）与 SQLite 实际建表结果不一致，属于数据或模板结构问题，不是引擎加载失败。',
    steps: [
      '这不是 wasm 或引擎加载问题，不需要检查下载拦截。',
      '先到「数据管理」页导出 Checkpoint 或原始数据帧备份留档，并在「填表工作台」核对模板表头。',
      '如果刚切换过模板，先刷新页面并重新加载当前聊天；仍失败请到「运行日志」页点「导出」反馈。',
    ],
  },
  {
    id: 'identity-missing',
    test: /该楼层还没有表「|当前(?:表格数据(?:或模板)?|模板)里找不到表「|无法证明其在当前基底中的对应表|表身份重绑定失败：无法解析别名/,
    summary: '当前表格数据或模板里没有这张表，也可能是选中的楼层还没有这张表。',
    steps: [
      '如果是在重填，请从已经有这张表的楼层开始。',
      '否则请核对当前聊天使用的模板和本次选择的表，再重试。',
    ],
  },
  {
    id: 'identity-unreadable',
    test: /读不出当前表格数据|表身份重绑定失败：当前基底不可用|对应的物理表不在当前基底中/,
    summary: '读不出当前表格记录，暂时无法确认要操作的是哪张表。',
    steps: [
      '先到「数据管理」页点击「导出原始数据帧备份」，保留原记录。',
      '重新打开当前聊天后再试。如果仍然读不出，请导出运行日志并附上操作步骤。',
    ],
  },
  {
    id: 'identity-conflict',
    test: /无法区分「|无法唯一协调|表别?名规范化重复|表身份[^\n]{0,20}(?:失败|冲突|歧义)|身份冲突|identity conflict|多对一冲突|同时指向|同名[^\n]{0,20}(?:冲突|重复)|物理表名冲突|sheetkey[^\n]{0,20}(?:冲突|歧义)|表名[^\n]{0,20}(?:冲突|歧义)|schema 身份/,
    summary: '有多张表可能对应同一个名称，无法区分要使用哪一张。',
    steps: [
      '对照提示中的表名，检查模板里是否有重名、同音或曾经用过相同名称的表。',
      '请把不同的表改成容易区分的名称，或换回原模板后重试。不要删除历史表。',
    ],
  },
  {
    id: 'storage-mode-switch',
    test: /存储模式[^\n]{0,20}(?:切换|回滚)|storage mode (?:switch|rollback)/,
    summary: '存储模式切换失败，已尝试回滚到切换前的状态。',
    steps: [
      '确认当前没有正在进行的填表或续写任务，等它们结束后再切换。',
      '刷新页面后再试一次。',
      '切换前建议先到「数据管理」页点击「导出 Checkpoint」保留备份。',
    ],
  },
  {
    id: 'sqlite-init',
    test: /sql\.js|\bwasm\b|webassembly|sqlite[^\n]{0,30}(?:初始化|\binit\b|加载|\bload\b)[^\n]{0,20}(?:失败|fail|异常|error)|sqlite runtime unavailable|fallback 到原生|sqlite[^\n]{0,30}回退[^\n]{0,20}原生|sqlite mode expected|exported no table data|sqlite 不可用/,
    summary: 'SQLite 引擎初始化失败，已自动回退到原生（JSON）存储模式。',
    steps: [
      '刷新酒馆页面（Ctrl+F5）后重试。',
      '确认浏览器支持 WebAssembly，且未开启禁止执行 WebAssembly 的安全扩展或策略限制。',
      '如果脚本文件不完整，请重新安装本插件；回退期间表格仍可正常使用，仅 SQL 相关功能受限。',
    ],
  },

  // ─── 表格结构 / 行列 / SQL 执行 ───
  {
    id: 'column-not-found',
    test: /column [^\n]{0,60} not found|no such column|column mapping is unavailable|absent from canonical headers|cannot find [^\n]{0,40} column|column index [^\n]{0,20} out of bounds|不存在列\s*[^\s，。]+|找不到[^\n]{0,20}(?<![队序排阵])列(?!表)|(?<![队序排阵])列(?!表)[^\n]{0,20}(?:不存在|未找到)|列名[^\n]{0,20}(?:无效|不存在)/,
    summary: '找不到指定的列：列名与当前表头不一致。',
    steps: [
      '在「模块中心」开启 SQL 控制台（高级模式）后，到「SQL 控制台」页点「查看表结构」，核对准确的列名。',
      '提示词或模板中的列名要与表格表头完全一致（包含空格、括号）。',
      '如果刚改过模板，打开表格编辑器重新保存一次，让结构同步到数据库。',
    ],
  },
  {
    id: 'table-not-found',
    test: /table "[^"]*" not found|no such table|table\s+[^\n]{0,60}\s+has no content|表\s*\S+\s*在运行时不存在|表格?\s*[「"“]?[^\s」"”]{0,40}[」"”]?\s*(?:不存在|未找到)|找不到表(?!达式)|表不存在/,
    summary: '找不到指定的表格（或表格是空的）。',
    steps: [
      '检查表名是否拼写正确；中文表名和英文表名不能混用。',
      '确认当前聊天已经加载了表格模板（在「填表工作台」页能看到表格列表）。',
      '在「模块中心」开启 SQL 控制台（高级模式）后，到「SQL 控制台」页点「查看所有表」，用列出的表名重试。',
    ],
  },
  {
    id: 'row-out-of-bounds',
    test: /row index [^\n]{0,20} out of bounds|row_id not found|cannot (?:modify|delete) header row|行号[^\n]{0,20}(?:越界|不存在|无效)|(?:第?\s*\d+\s*行|目标行|表头行|数据行)[^\n]{0,20}(?:不存在|越界|未找到)|找不到(?:第?\s*\d+\s*行|目标行|表头行|该行|对应行|数据行)/,
    summary: '行号越界，或找不到对应的行。',
    steps: [
      '行号从 1 开始计数，0 是表头不能修改或删除。',
      '打开表格编辑器确认目标行确实存在。',
      '如果是 AI 生成的编辑指令，多为模型幻觉，重试即可。',
    ],
  },
  {
    id: 'sql-constraint',
    test: /unique constraint|constraint failed|not null constraint|foreign key constraint|datatype mismatch|主键冲突|唯一约束/,
    summary: 'SQL 写入违反了表约束（重复主键 / 空值 / 类型不匹配）。',
    steps: [
      '插入的行与已有行 row_id 重复：改用 UPDATE，或让系统自动分配 row_id。',
      '如果是 AI 生成的语句，重试一次让模型重新生成。',
      '手写 SQL 时确认列类型与填入值一致。',
    ],
  },
  {
    id: 'sql-syntax',
    test: /syntax error|near "|sql[^\n]{0,30}(?:执行失败|failed|error)|sqlite_error|(?:sql|sqlite|query|mutation|statement|语句)[^\n]{0,40}(?:execute failed|批量执行失败)|(?:execute failed|批量执行失败)[^\n]{0,40}(?:sql|sqlite|query|select|insert|update|delete)|快照 sql/,
    summary: 'SQL 语句执行失败：语法有误，或引用了不存在的表 / 列。',
    steps: [
      '如果是在「SQL 控制台」页（需先在高级模式的「模块中心」开启）手写的语句，检查拼写、引号是否配对以及语句末尾分号。',
      '如果是 AI 生成的语句，多为模型输出错误，重试即可。',
      '在「SQL 控制台」用「查看所有表」「查看表结构」核对表名与列名。',
    ],
  },

  // ─── 表格数据状态 ───
  {
    id: 'table-data-not-loaded',
    test: /tabledata is not loaded|currentjsontabledata_acu is (?:null|not (?:loaded|available))|chat history is empty|表格数据[^\n]{0,20}(?:未加载|不可用)|聊天记录为空|获取聊天记录失败|save aborted/,
    summary: '表格数据尚未加载，或当前聊天里还没有消息。',
    steps: [
      '确认当前聊天里至少有一条 AI 回复；全新的聊天需要先发一条消息。',
      '切换一次聊天或刷新页面，让表格重新加载。',
      '如果反复出现，到「填表工作台」页检查当前聊天的表格状态。',
    ],
  },
  {
    id: 'table-persist-model',
    test: /table persistence requires|direct unsafe writes/,
    summary: '有脚本尝试绕过安全写入通道直接改表，被插件拒绝。',
    steps: [
      '这通常来自第三方脚本或旧版角色卡脚本；本插件数据未受影响。',
      '请脚本作者改用本插件公开的表格 API（updateCell / updateRow / executeSql 等）。',
    ],
  },

  // ─── 设置持久化 ───
  {
    id: 'settings-persist',
    test: /failed to (?:save|persist|load)[^\n]{0,30}settings|settings[^\n]{0,30}(?:save|load|persist)[^\n]{0,20}fail|保存[^\n]{0,20}(?:设置|预设|配置|阈值|次数|频率|大小|并发|楼层|保留数)[^\n]{0,10}失败|设置[^\n]{0,15}(?:保存|读取)[^\n]{0,10}失败|failed to load or parse settings/,
    summary: '设置保存或读取失败。',
    steps: [
      '如当前配置尚未备份，请先保留当前修改或导出备份，再刷新页面重试保存。',
      '如果读取失败并已回落到默认值，请使用先前导出的配置备份文件恢复，或检查「数据管理」中的配置档设置。',
      '检查浏览器存储是否已满或被隐私模式限制，并确认酒馆服务端写入权限正常。',
    ],
  },

  // ─── JSON / 解析 / 空响应 ───
  {
    id: 'json-import',
    test: ({ text }) =>
      !/导出|\bexport\b|importtableasjson|importedjsondata/.test(text)
      && /(?:json\s*(?:解析|parse)\s*(?:失败|错误|出错|异常|error)|unexpected token|unexpected end of json|is not valid json|不是合法\s*json|解析(?:失败|错误|出错|异常))/.test(text)
      && /(?:导入|import\s+(?:file|json|template|preset|theme)|模板文件|template (?:file|json)|导入[^\n]{0,20}(?:预设|preset|主题|theme|合并配置|模板))/.test(text),
    summary: '导入的文件不是合法 JSON，或结构与本插件要求的不一致。',
    steps: [
      '确认导入的是本插件「导出」功能生成的 JSON 文件，而不是别的插件或手改过的文件。',
      '用记事本打开文件，检查是否被截断、开头结尾的大括号是否完整。',
      '如果是从聊天 / 网页复制的内容，先粘贴到编辑器里检查再另存为 .json。',
    ],
  },
  {
    id: 'json-ai-output',
    test: /json[^\n]{0,20}(?:解析|parse|sanitiz)|parse[^\n]{0,20}json|unexpected token|unexpected end of json|is not valid json|sanitization|loose row object|failed to parse (?:command|or apply)|解析\/应用失败|解析失败|解析出错|解析异常/,
    summary: 'AI 输出的 JSON / 指令格式不正确，插件解析不了。',
    steps: [
      '这通常是模型偶发抖动，直接重试一次。',
      '频繁出现时换用指令遵循更好的模型（更大参数、或官方渠道）。',
      '填表可尝试降低 temperature；检查自定义提示词是否要求了额外的输出格式。',
    ],
  },
  {
    id: 'empty-response',
    test: /未返回预期的文本响应|返回无效响应|unknown response format|failed to parse response|empty response|响应为空|返回为空|空响应|返回内容为空|内容为空|api\s*响应格式不正确或内容为空|已返回 null/,
    summary: 'AI 返回了空内容或无法识别的格式。',
    steps: [
      RETRY_LATER,
      '可能触发了服务商的内容审查（部分模型被拦截时会静默返回空），换个模型或调整内容再试。',
      '如果开启了流式输出，请到「仪表盘」→「开关」关闭「开启流式输出」后再试。',
    ],
  },

  // ─── 向量 / 世界书兜底 ───
  {
    id: 'vector',
    test: /\bembedding\b|\brerank\b|向量|\bvector\b/,
    summary: '向量索引（向量表格模式 / 交火模式）相关操作失败。',
    steps: [
      '到「填表模式」页的「Embedding / Rerank」面板（需选择向量表格模式或交火模式）检查接口地址、密钥和模型名，确认服务商支持该接口。',
      SEE_PREVIOUS_LOG,
      '可先在「填表模式」页切到「经典表格模式」或「LLM 模型逻辑召回模式」，不影响填表等基础功能。',
    ],
  },
  {
    id: 'worldbook',
    test: /world ?book|lorebook|世界书/,
    summary: '世界书读取或写入失败。',
    steps: [
      '确认当前角色已绑定世界书，且目标世界书没有被删除或重命名。',
      '打开酒馆自带的世界书面板，确认该世界书能正常打开。',
      '如果刚改过绑定，到对应功能页重新选择一次目标世界书。',
    ],
  },

  // ─── 外部脚本调用 ───
  {
    id: 'deprecated-api',
    test: /已弃用|deprecated/,
    summary: '有其他脚本调用了本插件已弃用的接口。',
    steps: [
      '不影响本插件正常运行，可以忽略。',
      '如果是你自己写的脚本，按日志提示改用新接口；如果是角色卡或第三方扩展，联系其作者更新。',
    ],
  },
  {
    id: 'invalid-params',
    test: /must be (?:an? )?(?:array|object|non-empty|integer)|(?:tablename|sheetname|sheetkey|rowindex|colindex|columnname|presetname|param|parameter|argument|input|payload)\s+is required\.?|invalid (?:params|input|rowindex|preset name|context settings)|received invalid input|参数无效|参数不合法/,
    summary: '外部脚本调用本插件接口时传入的参数不合法。',
    steps: [
      '这类调用通常来自角色卡脚本或其他扩展，本插件数据不受影响。',
      '如果是你写的脚本，按提示修正参数类型（例如 rowIndex 必须是从 1 开始的整数）。',
      '否则联系脚本作者处理。',
    ],
  },
  {
    id: 'preset-not-found',
    test: /api_preset_unresolved|preset [^\n]{0,40} not found|api\s*预设[^\n]{0,30}不存在|预设[^\n]{0,20}(?:不存在|未找到|找不到)|无法找到[^\n]{0,20}预设|找不到[^\n]{0,20}预设/,
    summary: '找不到指定名称的预设。',
    steps: [
      '检查预设名是否拼写正确，注意大小写和空格。',
      '到对应功能页（API / 填表工作台 / 剧情推进）确认该预设仍然存在，可能已被删除或改名。',
      '重新选择一次预设并保存。',
    ],
  },
  {
    id: 'callback',
    test: /\[回调管理\]|error executing[^\n]{0,30}callback|table update callback|回调(?:函数)?(?:执行)?(?:出错|失败|异常)/,
    summary: '第三方脚本注册到本插件的回调函数执行出错。',
    steps: [
      '错误来自其他脚本内部，不影响本插件的填表结果。',
      '联系该脚本 / 角色卡作者排查。',
    ],
  },

  // ─── 按功能模块兜底 ───
  {
    id: 'template',
    tier: 'module',
    test: /模板|template/,
    summary: '表格模板处理失败。',
    steps: [
      '确认导入的是本插件导出的模板 JSON，且每张表都有表头行。',
      '到「填表工作台」页重新选择模板，或恢复默认模板后再导入自定义模板。',
      SEE_PREVIOUS_LOG,
    ],
  },
  {
    id: 'content-optimization',
    tier: 'module',
    test: /正文优化|正文替换|content replace|reoptimize|重新优化/,
    summary: '正文替换 / 重新优化执行失败。',
    steps: [
      SEE_PREVIOUS_LOG,
      '在「模块中心」确认已开启正文替换（高级模式）后，到「正文替换」页确认规则与所选 API 预设是否正常。',
      '可先在「模块中心」临时关闭该功能验证问题是否消失。',
    ],
  },
  {
    id: 'plot',
    tier: 'module',
    test: /剧情推进|\bplot\b/,
    summary: '剧情推进任务执行失败。',
    steps: [
      '到「剧情推进」页检查所选 API 预设与世界书配置。',
      '如果刚编辑过任务提示词，检查占位符（$ 开头）是否拼写正确。',
      SEE_PREVIOUS_LOG,
    ],
  },
  {
    id: 'import',
    tier: 'module',
    test: /外部导入|importedjsondata|import-executor|分块[^\n]{0,20}导入/,
    summary: '外部导入流程失败。',
    steps: [
      '确认导入文件为 UTF-8 编码，且分块大小设置不要过大。',
      '导入前确认已选择目标世界书。',
      '在「模块中心」开启外部导入（进阶模式及以上）后，到「外部导入」页先点击「清空缓存」再重试。',
    ],
  },
  {
    id: 'api-request-failed',
    tier: 'module',
    attachHttpStatus: true,
    test: /"reason"\s*:\s*"request_failed"|"diagnosticcode"\s*:\s*"api_request_failed"|reason\s*[:=]\s*request_failed|\bapi_request_failed\b/,
    summary: '自动填表调用 AI 接口失败（未返回具体状态码，通常是网络抖动、中转异常或模型配置问题）。',
    steps: [
      '先检查本条日志里的 error / httpStatus 字段，或核对「API」页当前填表预设的接口地址、密钥、模型名与通道设置。',
      '如果使用直连容易被跨域或代理拦截，可尝试开启「通过酒馆渠道发送」；反之可切换直连排查。',
      RETRY_LATER,
    ],
  },
  {
    id: 'fill',
    tier: 'module',
    test: ({ text }) =>
      !/合并配置导出|导出合并配置/.test(text)
      && /manual (?:refill|update)|重填|填表|update process|\bbatch(?:number)?\b|merge|合并|fillfirstlayer|数据加载|triggerupdate|manualupdate|trigger skipped|\[autofill\]|execution_failed|commit_failed|input_preparation_failed|staging_runner_unavailable/.test(text),
    summary: '填表 / 数据合并流程失败。',
    steps: [
      SEE_PREVIOUS_LOG,
      '到「填表工作台」→「自动更新设置」→ 展开「高级参数」，把「批处理层数」调小后重试。',
      '也可在「填表工作台」使用手动填表 / 重填。',
    ],
  },
  {
    id: 'continuation',
    tier: 'module',
    test: /continuation|续写|agent[^\n]{0,20}续写|续写[^\n]{0,20}agent/,
    summary: '智能续写相关操作出错。',
    steps: [
      '在「模块中心」确认已开启智能续写（进阶模式及以上）后，查看「智能续写」页会话流里的错误提示，并展开「各 Agent 渠道」确认每个渠道的 API 预设仍然存在。',
      '如果是超预算或超时，调大对应的预算或延迟；实在卡住可「一键清空」后重新开始任务。',
      '如涉及 Agent 世界书配置，请到「Agent 世界书」页（进阶模式及以上）确认接管模式与目标世界书。',
    ],
  },
  {
    id: 'export',
    tier: 'module',
    test: /(?:导出|export)[^。\n]{0,20}(?:失败|出错|异常|failed|error)/,
    summary: '导出失败。',
    steps: [
      '检查浏览器是否拦截了文件下载（地址栏右侧通常有提示）。',
      '刷新页面后重试；仍失败请到「运行日志」页点「导出」反馈。',
    ],
  },

  // ─── 通用兜底 ───
  {
    id: 'generic',
    tier: 'generic',
    test: () => true,
    summary: '插件内部操作失败。',
    steps: [
      '先重试一次；如果和 API 相关，稍等片刻再试。',
      '刷新页面后再做一次同样的操作。',
      EXPORT_LOGS,
    ],
  },
];

const RULE_BY_ID = new Map<string, HintRule>(RULES.map(rule => [rule.id, rule]));
const ROOT_RULES = RULES.filter(rule => (rule.tier ?? 'root') === 'root');
const MODULE_RULES = RULES.filter(rule => rule.tier === 'module');
const GENERIC_RULE = RULES[RULES.length - 1];

/**
 * 数字后的负向前瞻：排除小数、算术/范围表达式（400-500、500 +）以及数量/单位（404 条、500ms、500 tokens）。
 * 允许 `401 - Unauthorized`（连字符后非数字）与 `401.`（句末句点后非数字）。
 */
const NON_HTTP_NUMBER_SUFFIX = '(?!(?:\\.\\d|\\s*[+*/%]|\\s*-\\s*\\d|\\s*(?:条|行|字|个|次|层|楼|秒|毫秒)|\\s*(?:ms|px|kb|mb|bytes?|tokens?|entries|rows?|items?|chars?)(?![a-z0-9_])))';

/**
 * 从报错文本中取出 HTTP 状态码，按置信度从高到低排列：
 * 1. 显式 HTTP / HTTP/1.1 / HTTP/2 状态行或 HTTP 状态码；
 * 2. 显式 status / status_code / httpStatus 字段；
 * 3. 中文「状态码」；
 * 4. 具备 API / 请求 / 响应 / 代理等 HTTP 上下文的「失败/错误 + 状态码」。
 */
const HTTP_STATUS_PATTERNS: readonly RegExp[] = [
  new RegExp(`\\bhttp(?:/\\d(?:\\.\\d)?)?(?:\\s*状态码?)?\\s*[:：=/]?\\s*([1-5]\\d\\d)\\b${NON_HTTP_NUMBER_SUFFIX}`, 'g'),
  new RegExp(`\\b(?:http[ _]?)?status(?:[ _]?code)?["'\\s]*[:：=]\\s*([1-5]\\d\\d)\\b${NON_HTTP_NUMBER_SUFFIX}`, 'g'),
  new RegExp(`状态码[\\s:：=]*([1-5]\\d\\d)\\b${NON_HTTP_NUMBER_SUFFIX}`, 'g'),
  new RegExp(`(?:\\b(?:api|fetch|request|response|embedding|rerank|proxy|gateway|upstream|http)\\b|请求|响应|调用|拉取|接口|中转)[^\\n]{0,40}?(?:失败|错误|error|failed)\\s*(?:[（(][^）)\\n]{0,80}[）)])?\\s*[:：]?\\s*([1-5]\\d\\d)\\b${NON_HTTP_NUMBER_SUFFIX}`, 'g'),
];

/** 代理外层 500 包装上游具体错误时，优先透出的内层上游状态码。 */
const INNER_UPSTREAM_PRIORITY_STATUSES = new Set([401, 402, 403, 429]);

/** 返回文本里最可信的 4xx / 5xx 状态码（置信度优先于字符位置）；没有可信状态码时返回 null。 */
export function extractLogHttpStatus(text: string): number | null {
  const haystack = stripLogStackTrace_ACU(String(text ?? '')).toLowerCase();
  const matches: Array<{ tier: number; index: number; status: number }> = [];

  for (let tier = 0; tier < HTTP_STATUS_PATTERNS.length; tier += 1) {
    const pattern = HTTP_STATUS_PATTERNS[tier];
    for (const match of haystack.matchAll(pattern)) {
      const status = Number(match[1]);
      if (status < 400 || status > 599) continue;
      matches.push({ tier, index: match.index ?? 0, status });
    }
  }

  if (matches.length === 0) return null;

  matches.sort((a, b) => (a.tier - b.tier) || (a.index - b.index));
  const primary = matches[0];

  if (primary.status === 500) {
    const innerUpstream = matches
      .filter(candidate => candidate.index > primary.index && INNER_UPSTREAM_PRIORITY_STATUSES.has(candidate.status))
      .sort((a, b) => (a.tier - b.tier) || (a.index - b.index))[0];
    if (innerUpstream) return innerUpstream.status;
  }

  return primary.status;
}

/** 强约束业务码：直接对应精确根因规则，防止被其他宽泛词劫持。 */
function resolveBusinessCodeOverride(businessCode: string, text = ''): HintRule | null {
  if (!businessCode) return null;
  if (businessCode === 'CONFIG_STORAGE_READ_FAILED') {
    if (/发现损坏|内容损坏|\bcorrupt\b/.test(text)) {
      return RULE_BY_ID.get('config-storage') ?? null;
    }
    return RULE_BY_ID.get('config-storage-read-failed') ?? null;
  }
  if (
    businessCode === 'CONFIG_STORAGE_UNSAVED'
    || businessCode === 'CONFIG_STORAGE_WRITE_BLOCKED'
    || businessCode === 'CONFIG_PROFILE_RECOVERY_REQUIRED'
    || businessCode.startsWith('CONFIG_STORAGE_')
  ) {
    return RULE_BY_ID.get('config-storage') ?? null;
  }
  if (
    businessCode === 'API_PRESET_UNRESOLVED'
    || businessCode === 'CONTINUATION_API_PRESET_MISSING'
    || businessCode === 'WORLD_SIMULATION_API_PRESET_MISSING'
  ) {
    return RULE_BY_ID.get('preset-not-found') ?? null;
  }
  if (businessCode === 'WORLD_SIMULATION_REQUEST_ABORTED') {
    return RULE_BY_ID.get('aborted') ?? null;
  }
  if (businessCode.startsWith('SCHEMA_MISSING')) {
    return RULE_BY_ID.get('schema-mismatch') ?? null;
  }
  return null;
}

/** 模块级业务码：仅在文本未命中更具体的网络 / HTTP / 配额 / 超时 / 存储根因时生效。 */
function resolveBusinessCodeModuleFallback(businessCode: string): HintRule | null {
  if (!businessCode) return null;
  if (businessCode.startsWith('WORLD_SIMULATION_')) return RULE_BY_ID.get('world-simulation') ?? null;
  if (businessCode.startsWith('CONTINUATION_')) return RULE_BY_ID.get('continuation') ?? null;
  if (businessCode.startsWith('MANUAL_UPDATE_') || businessCode.startsWith('TABLE_UPDATE_')) {
    return RULE_BY_ID.get('fill') ?? null;
  }
  if (businessCode.startsWith('PLOT_')) return RULE_BY_ID.get('plot') ?? null;
  if (businessCode.startsWith('WORLDBOOK_')) return RULE_BY_ID.get('worldbook') ?? null;
  if (businessCode.startsWith('VECTOR_')) return RULE_BY_ID.get('vector') ?? null;
  if (businessCode.startsWith('IMPORT_')) return RULE_BY_ID.get('import') ?? null;
  if (businessCode.startsWith('EXPORT_')) return RULE_BY_ID.get('export') ?? null;
  return null;
}

function toHint(rule: HintRule, status: number | null): LogErrorHint {
  const hint: LogErrorHint = {
    id: rule.id,
    code: rule.id.toUpperCase().replace(/-/g, '_'),
    summary: rule.summary,
    steps: rule.steps,
  };
  if (rule.attachHttpStatus && status !== null) hint.httpStatus = status;
  return hint;
}

function matchRule(rule: HintRule, context: HintContext): boolean {
  return typeof rule.test === 'function' ? rule.test(context) : rule.test.test(context.text);
}

/**
 * 为任意一段报错文本匹配处理建议；桌宠错误气泡等非日志入口使用。
 * 支持传入可选的结构化业务错误码（如 CONTINUATION_* / WORLD_SIMULATION_* / CONFIG_STORAGE_*）。
 * 总会返回一条建议，未命中任何具体规则时返回通用兜底（id = generic）。
 */
export function resolveErrorTextHint(text: string, businessCode?: string): LogErrorHint {
  const stripped = stripLogStackTrace_ACU(String(text ?? ''));
  const haystack = stripped.toLowerCase();
  const status = extractLogHttpStatus(stripped);
  const explicitCode = typeof businessCode === 'string' ? businessCode.trim().toUpperCase() : '';
  const embeddedMatch = explicitCode ? null : stripped.match(EMBEDDED_STRUCTURED_CODE_RE);
  const resolvedBusinessCode = explicitCode || (embeddedMatch ? embeddedMatch[1].toUpperCase() : '');

  const overrideRule = resolveBusinessCodeOverride(resolvedBusinessCode, haystack);
  if (overrideRule) return toHint(overrideRule, status);

  const context: HintContext = { text: haystack, status, businessCode: resolvedBusinessCode };

  for (const rule of ROOT_RULES) {
    if (matchRule(rule, context)) return toHint(rule, status);
  }

  const moduleFallbackRule = resolveBusinessCodeModuleFallback(resolvedBusinessCode);
  if (moduleFallbackRule) return toHint(moduleFallbackRule, status);

  for (const rule of MODULE_RULES) {
    if (matchRule(rule, context)) return toHint(rule, status);
  }

  return toHint(GENERIC_RULE, status);
}

/**
 * 为一条日志匹配处理建议。只对 error 级日志给建议；warn / debug 返回 null。
 */
export function resolveLogErrorHint(entry: Pick<LogEntry, 'level' | 'tag' | 'message'>): LogErrorHint | null {
  if (entry.level !== 'error') return null;
  const cleanedMessage = stripLogStackTrace_ACU(entry.message);
  return resolveErrorTextHint(`${entry.tag} ${cleanedMessage}`);
}

/** 供测试与调试使用：规则 ID 列表（按匹配优先级排序）。 */
export const LOG_ERROR_HINT_RULE_IDS: readonly string[] = RULES.map(rule => rule.id);
