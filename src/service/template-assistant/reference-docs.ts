export interface TemplateAssistantEmbeddedReferenceChunk_ACU {
    sourceFile: string;
    section: string;
    content: string;
}

const joinLines_ACU = (...lines: string[]) => lines.join('\n');

/**
 * 精简去重后的模板宏与 SQL/条件语法速查文档。
 * 保留全部运行模式差异、ORM/SQL 查询、变量、条件标签、Pipeline 顺序与 8 张真实内置表结构，
 * 消除历史两份文档重叠导致的冗余 token 占用。
 */
export const TEMPLATE_ASSISTANT_EMBEDDED_REFERENCE_CHUNKS_ACU: TemplateAssistantEmbeddedReferenceChunk_ACU[] = [
    {
        sourceFile: 'syntax-reference.md',
        section: '一、运行模式能力差异',
        content: joinLines_ACU(
            '## 一、运行模式能力差异',
            '',
            '| 语法 | 原生（DSL）模式 | SQLite 模式 |',
            '|------|:---------------:|:-----------:|',
            '| `<random>` / `$random:`、`<calc>` / `$calc:`、`<max>` / `<min>` | ✅ | ✅ |',
            '| `<if seed="...">`、`<if cell="...">` | ✅ | ✅ |',
            '| `<if cond="...">`（非 `db:`/`sql:`/`v:` 前缀） | ✅ | ✅ |',
            '| `{[db.表名.方法链]}`、`{[db.expr/rand/calc/max/min(...)]}` | ❌ | ✅ |',
            '| `{[sql "SELECT..."]}`、`{[... as 变量名]}` / `$v:变量名` | ❌ | ✅ |',
            '| `<if db="...">`、`<if sql="...">`、`<if cond="db:/sql:/v:...">` | ❌ | ✅ |',
            '',
            '> 原生模式下书写仅 SQLite 支持的语法不会报错，标签会原样保留发送给 AI。',
        ),
    },
    {
        sourceFile: 'syntax-reference.md',
        section: '二、SQLite 值替换与变量（ORM / SQL / $v:）',
        content: joinLines_ACU(
            '## 二、SQLite 值替换与变量（仅 SQLite 模式）',
            '',
            '### 2.1 ORM 查询：`{[db.表名.方法链]}`',
            '- 示例：`你身上有 {[db.背包物品表.where(\'物品名称\', \'铁剑\').get(\'数量\')]} 把铁剑。`（字符串参数须用英文单引号）。',
            '- 标识符重绑定：表名支持显示名、原始 DDL 表名、sheetKey、uid 或物理名；列名支持显示名、物理名与无歧义的原始 DDL 列名（冲突不猜测）。',
            '- 链式构建方法：`.where(col, val)` / `.where(col, op, val)`（`>` `>=` `<` `<=` `!=` `=`）、`.orWhere(col, val)`、`.whereIn(col, [vals])`（空数组恒假）、`.whereLike(col, pattern)`、`.orderBy(col, \'ASC\'|\'DESC\')`、`.limit(n)`、`.offset(n)`。',
            '- 终结方法：`.get(col)`、`.first()`、`.list(col)`、`.all()`、`.count()`、`.sum(col)` / `.avg(col)` / `.max(col)` / `.min(col)`、`.exists()`、`.value(sqlExpr)`、`.toSQL()`（仅调试）。',
            '',
            '### 2.2 原始 SQL 与 db 特殊方法',
            '- `{[sql "SELECT ..."]}`：执行只读 SELECT。',
            '- `{[db.expr("<SQL表达式>")]}` / `{[db.rand(min, max)]}` / `{[db.calc("...")]}` / `{[db.max(...)]}` / `{[db.min(...)]}`。',
            '',
            '### 2.3 消息内变量：`as` 与 `$v:`',
            '- 存值：`{[db.背包物品表.where(\'物品名称\',\'铁剑\').get(\'数量\') as sword_cnt]}`（带 `as` 的标签自身会消失）。',
            '- 取值：`$v:sword_cnt`。',
            '- 规则：变量名仅允许英文、数字、下划线且不能以数字开头（禁止中文）；变量仅在**当前单条消息**内有效，跨消息会清空。',
        ),
    },
    {
        sourceFile: 'syntax-reference.md',
        section: '三、<if> 条件标签与 <if cond>',
        content: joinLines_ACU(
            '## 三、`<if>` 条件标签',
            '',
            '- 通用形式：`<if ...>成立内容<else>不成立内容</if>`（`<else>` 可选，支持嵌套）。',
            '- `<if seed="关键词">`（双模式）：按关键词匹配。',
            '- `<if cell="表名/行标识/列名 运算符 比较值">`（双模式）：**必须使用三段式**（禁止两段式）。运算符支持 `>` `<` `>=` `<=` `==` `!=`（全角自动转半角）。匹配规则：按表名精确找表、按列名精确找表头、按行标识扫描每行任意单元格（未命中时再互换行/列兜底）。例：`<if cell="背包物品表/铁剑/数量 >= 3">充足</if>`。',
            '- `<if db="db.表名...">` / `<if sql="SELECT ...">`（仅 SQLite）：按查询布尔/数值结果判断。例：`<if db="db.背包物品表.where(\'物品名称\',\'铁剑\').exists()">有铁剑</if>`。',
            '- `<if cond="...">`（统一组合条件）：',
            '  - 前缀：`seed:`（无前缀默认等价 `seed:`）、`cell:`、`random:<变量或min-max>`、`calc:`、`max:`、`min:`；以下仅 SQLite：`db:`、`sql:`、`v:`。',
            '  - 逻辑运算符优先级（高→低）：`()` 括号 > `!` 取反 > `&` AND > `,` OR（递归下降解析）。',
            '  - 避坑：`cond` 内的 `seed:` 子表达式不要自带 `,` 或 `&`（会被外层拆开），应写成 `(seed:A, seed:B) & cell:...` 或拆到独立 `<if seed>`；使用 `v:x` 前须在同一消息前方先用 `{[... as x]}` 定义。',
        ),
    },
    {
        sourceFile: 'syntax-reference.md',
        section: '四、执行流水线（Pipeline）与常见踩坑',
        content: joinLines_ACU(
            '## 四、单条消息执行顺序（Pipeline）',
            '',
            '1. `<random>` → 2. `$random:` → 3. `<calc>` → 4. `<max>` → 5. `<min>` → 6. `$calc:` → 7. `$max:` → 8. `$min:` → 9. 仅 SQLite：`replaceDbSqlVariables`（`{[db...]}` → `{[sql "..."]}` → `$v:`）→ 10. 递归解析 `<if>`（选中分支后先替换 `$v:` 再递归）。',
            '',
            '**关键推论**：',
            '- `<calc expr="$v:xxx + 1" />` 不生效（第 3 步早于第 9 步 `$v:`）；需用 `$v:` 算术时改用 `{[db.calc("$v:xxx + 1") as y]}`。',
            '- `<if cond="calc:dice > 3">` 要求 `<calc id="dice">` 写在 `<if>` 之前。',
            '- 每条消息的变量池相互独立，入口处自动清空。',
        ),
    },
    {
        sourceFile: 'syntax-reference.md',
        section: '五、真实内置表速查',
        content: joinLines_ACU(
            '## 五、真实内置表速查（禁止虚构不存在的表名或列名）',
            '',
            '| 中文表名 | 英文表名 | 全部列（中文） | 业务主键 |',
            '|---------|---------|--------------|---------|',
            '| 全局数据表 | `global_state` | 主角当前所在地点、当前时间、上轮场景时间、经过的时间 | `row_id = 1`（单行） |',
            '| 主角信息表 | `protagonist_info` | 人物名称、性别/年龄、外貌特征、职业/身份、过往经历、性格特点 | `row_id = 1`（单行） |',
            '| 主角技能表 | `protagonist_skills` | 技能名称、技能类型、等级/阶段、效果描述 | 技能名称 UNIQUE |',
            '| 重要角色表 | `important_characters` | 姓名、性别/年龄、一句话介绍、外貌特征、持有的重要物品、是否离场、过往经历 | 姓名 UNIQUE |',
            '| 背包物品表 | `inventory` | 物品名称、数量、描述/效果、类别 | 物品名称 UNIQUE |',
            '| 任务与事件表 | `quests_events` | 任务名称、任务类型、发布者、详细描述、当前进度、任务时限、奖励、惩罚 | 任务名称 UNIQUE |',
            '| 纪要表 | `chronicle` | 时间跨度、地点、纪要、概览、编码索引 | 编码索引 UNIQUE |',
            '| 选项表 | `options` | 选项一、选项二、选项三、选项四 | `row_id = 1`（单行） |',
        ),
    },
];

export function buildTemplateAssistantEmbeddedReferenceText_ACU() {
    return TEMPLATE_ASSISTANT_EMBEDDED_REFERENCE_CHUNKS_ACU
        .map((chunk) => [
            `【参考文档 / ${chunk.sourceFile} / ${chunk.section}】`,
            chunk.content,
        ].join('\n'))
        .join('\n\n---\n\n');
}
