/**
 * legacy-v147-snapshots.js — 1.4.7（T17 重构前）默认 8 表模板文案快照
 *
 * 仅用于 refreshDefaultTableTemplateOnce_ACU 精确识别「老用户从未修改过的默认模板」：
 * 若用户改过哪怕一句 note/initNode/insertNode/updateNode/deleteNode，则不命中快照并 100% 保留。
 */

const V147_GLOBAL_STATE_ROMANCE_ACU = {
  name: "全局数据表",
  headers: ["row_id", "全局状态", "当前详细地点", "当前次要地区", "当前主要地区", "上轮场景时间", "经过的时间", "当前时间"],
  sourceData: {
    note: "记录当前主角所在地点及时间相关参数。此表有且仅有一行。\n\n【列定义】（列号为 0 基，与表格数据中的列标一致）\n- 列0: 全局状态 story_state\n- 列1: 当前详细地点 current_location\n- 列2: 当前次要地区 current_minor_region\n- 列3: 当前主要地区 current_major_region\n- 列4: 上轮场景时间 prev_scene_time（初始化时为NULL）\n- 列5: 经过的时间 elapsed_time\n- 列6: 当前时间 cur_time\n\n【强制约束】\n全局状态为固定字符串`全局状态`，标题性质。\n\n地点层级从小到大：详细地点 < 次要地区 < 主要地区。\n每个字段只写本级名称，不拼上级前缀。\n√ 当前详细地点填 “御苑”\n× 当前详细地点填 “东京-新宿区-御苑”\n\n时间格式：\nprev_scene_time / cur_time: YYYY-MM-DD HH:MM\nelapsed_time: {数值}{单位}，多单位用空格连。\n单位集合：[纪元,千年,百年,年,月,周,天,小时,分]\n示例：\"3小时20分\" | \"2天\" | \"3年6月\"\n\n时间计算公式：cur_time = prev_scene_time + elapsed_time\n- 初始化时prev_scene_time为NULL，cur_time直接填写初始时间，无需计算\n- 每轮推进时，将上一轮的cur_time赋值给prev_scene_time，然后填写本次的elapsed_time，最后计算得到新的cur_time",
    initNode: "故事初始化时，插入唯一条目，记录用户开局初始时间与初始地点。禁止直接照搬示例中的地点和日期。\n\nSQL示例: INSERT INTO global_state (story_state, current_location, current_minor_region, current_major_region, prev_scene_time, elapsed_time, cur_time)\nVALUES ('全局状态', '御苑', '新宿区', '东京都', NULL, '0分', '2026-02-03 09:00');",
    deleteNode: "禁止。",
    updateNode: "每轮推进时更新 prev_scene_time、elapsed_time 和 cur_time；若地点变动则同步更新三级地点字段。\n\n【更新约束】\n除初始化时 prev_scene_time 可为 NULL 外，其余字段均不可写 NULL 或空串。\n\n【更新SQL示例（同日+跨日+位置变动综合覆盖）】\nSQL示例(同日推进): UPDATE global_state SET prev_scene_time = '2026-02-03 09:00', elapsed_time = '3小时', cur_time = '2026-02-03 12:00' WHERE row_id = 1;\n\nSQL示例(跨日推进): UPDATE global_state SET prev_scene_time = '2026-02-03 23:55', elapsed_time = '20分', cur_time = '2026-02-04 00:15' WHERE row_id = 1;\n\nSQL示例(含位置变动): UPDATE global_state SET current_location = '新宿车站', current_minor_region = '新宿区', current_major_region = '东京都', prev_scene_time = '2026-02-03 12:00', elapsed_time = '30分', cur_time = '2026-02-03 12:30' WHERE row_id = 1;",
    insertNode: "禁止。",
  },
};

const V147_PROTAGONIST_ROMANCE_ACU = {
  name: "主角信息表",
  headers: ["row_id", "姓名", "性别", "年龄", "外貌特征", "身份", "近况", "所在地点", "随身财物"],
  sourceData: {
    note: "记录主角的核心身份信息。此表有且仅有一行。\n\n【列定义】（列号为 0 基，与表格数据中的列标一致）\n- 列0: 姓名 name\n- 列1: 性别 gender\n- 列2: 年龄 age\n- 列3: 外貌特征 appearance（含日常穿衣风格，写出整体印象，避免罗列数据）\n- 列4: 身份 identity_text（逗号分隔）\n- 列5: 近况 current_condition\n- 列6: 所在地点 location_name\n- 列7: 随身财物 belongings（可留空）\n\n【强制约束】\n1. 所在地点只写地点名不带层级前缀。位置变化时同步更新。\n\n2. 近况用一句话描述主角当前的身体感觉、情绪状态或心头惦记的事。\n正常时期填\"一切如常\"，有异常时直接写具体感受，不用标签堆叠。\n√ 昨晚没睡好，脑子有点沉\n√ 刚从雨里跑回来，衣服还湿着\n\n3. 随身财物只写当前身上带着的有意义物品，不写游戏化资源。\n√ 钱包里夹着第一次看电影的票根\n√ 口袋里剩两颗橘子糖",
    initNode: "故事初始化时，插入主角的唯一条目。",
    deleteNode: "禁止。",
    updateNode: "已存在的这一行，字段值变化时更新：年龄、外貌、身份、近况、所在地点、随身财物。\n\n【更新SQL示例（近况+位置变化）】\n更新SQL示例(近况变化): UPDATE protagonist_info SET current_condition = '疲劳，左膝擦伤', location_name = '御苑' WHERE row_id = 1;\n\n更新SQL示例(随身财物变化): UPDATE protagonist_info SET belongings = '钱包里夹着第一次看电影的票根，口袋里剩两颗橘子糖' WHERE row_id = 1;",
    insertNode: "禁止。",
  },
};

const V147_IMPORTANT_CHARS_ROMANCE_ACU = {
  name: "重要角色表",
  headers: ["row_id", "姓名", "性别", "年龄", "一句话介绍", "外貌特征", "穿着打扮", "所在地点", "在场状态", "人际关系", "过往经历", "交互选项"],
  sourceData: {
    note: "记录所有对当前剧情产生作用的重要角色。\n\n【列定义】（列号为 0 基，与表格数据中的列标一致）\n- 列0: 姓名 name（不得与表中已有角色重名）\n- 列1: 性别 gender\n- 列2: 年龄 age\n- 列3: 一句话介绍 brief_intro\n- 列4: 外貌特征 appearance\n- 列5: 穿着打扮 outfit_text\n- 列6: 所在地点 location_name\n- 列7: 在场状态 presence_status（在场/离场）\n- 列8: 人际关系 relation_text\n- 列9: 过往经历 past_experience\n- 列10: 交互选项 interaction_options\n\n【强制约束】\nbrief_intro仅允许客观事实类内容，严禁出现任何性格标签概述，如\"开朗\"\"冷漠\"\"温柔\"等；客观内容范畴包括但不限于：角色核心身份、与剧情强相关的客观行为、与关键人物的客观关联、非性格类核心特征。\n√ 经营城南杂货铺 / 曾救过主角的性命 / 艾莉丝的亲生兄长\n× 性格孤僻的杂货铺老板 / 温柔且救过主角 / 偏执的艾莉丝兄长\n\noutfit_text仅写外在可见的服饰、饰品、妆容、持握物等可视元素，禁止写固有的长相特征、气质、气场等非视觉内容。\n√ 深灰立领风衣配黑皮手套 / 左手无名指戴着一枚银色蛇纹戒\n× 散发出高贵的气场、看起来像个军人\n\ninteraction_options必须同时遵循下述要求\n1.不使用第一人称\"我\"\n2.动作发起方为主角，接收方为角色\n3.必须是具体、有代入感的实际行动，避免干瘪的单词\n√ 向他打听失踪案线索 / 假装偶遇并搭话套取信息 / 故意打翻水杯制造冲突\n× 交谈 / 打听\n\n【relation_text 格式规则】（强制）\n1. 格式必须是：角色名:关系描述\n   - 必须显式写出\"角色名:\"前缀，禁止省略角色名直接写关系内容。\n   - 同一角色有多个关系标签/描述时，标签之间用英文逗号 , 分隔。\n   - 不同角色之间用英文分号 ; 分隔。\n   - 关系描述去除人称，使用简短陈述。\n2. 主要记录该角色与主角及其他重要角色之间的客观关联，至少包含与主角的关系。\n   √ 主角:曾帮其修过自行车,旧识\n   √ 主角:认识;艾莉丝:室友兼闺蜜\n   √ 主角:校长身份,从未直接交谈;艾莉丝:监护人\n   × 曾帮主角修过自行车                    ← 缺少角色名前缀\n   × 主角:认识;室友兼闺蜜                  ← 第二段缺少角色名\n   × 主角:旧识,艾莉丝:室友                 ← 不同角色错用逗号\n   × 主角:曾帮其修过自行车;旧识            ← 同一角色多标签错用分号",
    initNode: "故事开始时为当前已知的重要角色分别插入条目。\n\n【格式约束】\nrelation_text 必须写\"角色名:关系描述\"；同一角色多项描述用英文逗号 , 分隔；不同角色之间用英文分号 ; 分隔。\n\nSQL示例: INSERT INTO important_non_romance (name, gender, age, brief_intro, appearance, outfit_text, location_name, presence_status, relation_text, past_experience, interaction_options) VALUES ('校长', '男', 60, '学院校长', '白发，手持手杖，目光深邃', '深灰立领风衣配黑皮手套', '校长室', '离场', '主角:曾帮其修过自行车,旧识;艾莉丝:监护人', '据说知晓学院的许多秘密，很少露面。', '向他打听失踪案线索');",
    deleteNode: "默认禁止删除。已出场但暂时无剧情、暂时离场、关系状态变化、身份变化的角色，都必须保留在本表，只更新 presence_status、relation_text、past_experience、interaction_options 等字段。仅当角色明确永久离开当前剧情，且后续不再需要追踪时，才允许删除。\nSQL示例(永久离开且不再追踪):DELETE FROM important_non_romance WHERE name = '艾莉丝';",
    updateNode: "已存在的重要角色，字段变化时更新。\n\n【格式约束】\nrelation_text 必须写\"角色名:关系描述\"；同一角色多项描述用英文逗号 , 分隔；不同角色之间用英文分号 ; 分隔。\n\nSQL示例(普通字段更新): UPDATE important_non_romance SET presence_status = '离场', interaction_options = '向他打听失踪案线索' WHERE name = '校长';\nSQL示例(单角色多描述): UPDATE important_non_romance SET relation_text = '主角:曾帮其修过自行车,近期开始留意主角动向' WHERE name = '校长';\nSQL示例(多角色关系): UPDATE important_non_romance SET relation_text = '主角:旧识,旧情人;艾莉丝:监护人;神田:旧部下' WHERE name = '校长';",
    insertNode: "新重要角色登场时新增。\n\n【格式约束】\nrelation_text 必须写\"角色名:关系描述\"；同一角色多项描述用英文逗号 , 分隔；不同角色之间用英文分号 ; 分隔。至少包含与主角的关系。\n\nSQL示例: INSERT INTO important_non_romance (name, gender, age, brief_intro, appearance, outfit_text, location_name, presence_status, relation_text, past_experience, interaction_options) VALUES ('黑市商人', '男', 45, '经营城南杂货铺', '左眼带有刀疤', '深灰立领风衣配黑皮手套', '城南杂货铺', '在场', '主角:曾救过其性命,长期供货人', '长期在地下黑市进行交易。', '假装偶遇并搭话套取信息');",
  },
};

const V147_CHRONICLE_ROMANCE_ACU = {
  name: "纪要表",
  headers: ["row_id", "编码索引", "时间跨度", "概览", "纪要", "重要对话"],
  sourceData: {
    note: "轮次日志。每轮交互结束后立刻插入一条新记录。\n\n【列定义】（列号为 0 基，与表格数据中的列标一致）\n- 列0: 编码索引 code_index（AM0001起递增，不得与已有编号重复）\n- 列1: 时间跨度 time_span\n- 列2: 概览 summary（≤30字）\n- 列3: 纪要 chronicle_text（240-480字）\n- 列4: 重要对话 key_dialogue（可留空）\n\n【强制约束】\n1.编码索引格式 AMXXXX，从0001开始递增。\n2.时间跨度格式为 \"YYYY-MM-DD HH:MM ~ YYYY-MM-DD HH:MM\"，覆盖本轮事件的实际时间范围。\n3.概览一句话概括本轮纪要内容，≤30字。\n\n4.纪要规范：\n- 以第三方视角中立客观记录正文发生的一切，移除所有修辞与对话。不滥用环境描写、不进行动作细节分析、不加评论，不抒情，不升华。\n- 用词直白生活化，避免正式措辞（如“达成协议”“确立计划”）。\n- 结尾必须开放，在事件自然流动中结束，不得归纳状态或做出封闭式收束。\n违例：故事仍在继续 / 新的篇章开启 / 二人关系迈入新阶段 / 未来等待着他们。\n- 多轮交互整合为一条记录。\n- 禁止内容：极端情绪（崩溃、狂喜、绝望等）、夸张、比喻、升华、情绪总结、支配欲、掌控欲、总结性收尾。\n\n5.重要对话仅摘录直接推动剧情转折、揭示关键信息、改变人物关系/决策或构成承诺/誓约/约定的原文台词，标明说话人。排除寒暄、重复、情绪感叹。通常3句，最多5句，总token不超过150。",
    initNode: "故事初始化时，插入一条新记录用于记录剧情。",
    deleteNode: "禁止。",
    updateNode: "禁止。",
    insertNode: "每轮交互结束后插入一条新记录。\n\n【填写规范】\ncode_index、time_span、summary、chronicle_text 必须全部填写，不得留空或写 NULL。\ntime_span 格式必须为 YYYY-MM-DD HH:MM ~ YYYY-MM-DD HH:MM。\ncode_index 格式必须为 AM0001 这种四位编号，且不得与已有编号重复。\n\nSQL示例：INSERT INTO chronicle (code_index, time_span, summary, chronicle_text, key_dialogue) VALUES ('AM0036', '2026-02-04 08:00 ~ 2026-02-04 08:30', '一句话概括', '本轮纪要内容...', NULL);",
  },
};

const V147_GLOBAL_STATE_ORIG_ACU = {
  name: "全局数据表",
  headers: ["row_id", "主角当前所在地点", "当前时间", "上轮场景时间", "经过的时间"],
  sourceData: {
    note: "记录当前主角所在地点及时间相关参数。此表有且仅有一行。（列号为 0 基，与表格数据中的列标一致）\n- 列0: 主角当前所在地点 - 主角当前所在的具体场景名称。\n- 列1: 当前时间 - 游戏世界的当前时间。格式：\u201CYYYY-MM-DD HH:MM\u201D，初始化时如果剧情没有明确具体的日期和时间，则必须根据世界观和设定自行设定一个明确的日期时间。\n- 列2: 上轮场景时间 - 上一轮交互结束时的时间。\n- 列3: 经过的时间 - 根据当前与上轮时间计算得出的文本描述（如：\u201C几分钟\u201D）。",
    initNode: "插入一条关于当前世界状态的记录。",
    deleteNode: "禁止删除。",
    updateNode: "当主角从当前所在区域离开时，更新所在地点。每轮必须更新时间。\nSQL示例: UPDATE global_state SET current_location = '新地点', prev_scene_time = cur_time, cur_time = '2024-03-15 16:00', elapsed_time = '约1小时' WHERE row_id = 1;",
    insertNode: "禁止操作。",
  },
};

const V147_PROTAGONIST_ORIG_ACU = {
  name: "主角信息表",
  headers: ["row_id", "人物名称", "性别/年龄", "外貌特征", "职业/身份", "过往经历", "性格特点"],
  sourceData: {
    note: "记录主角的核心身份信息。此表有且仅有一行。（列号为 0 基，与表格数据中的列标一致）\n- 列0: 人物名称 - 主角的名字。\n- 列1: 性别/年龄 - 主角的生理性别和年龄。\n- 列2: 外貌特征 - 对主角外貌的客观文字描写。\n- 列3: 职业/身份 - 主角在社会中的主要角色。\n- 列4: 过往经历 - 记录主角的背景故事和后续的关键经历，随剧情增量更新，不超过300字，超过时需压缩。\n- 列5: 性格特点 - 对主角核心性格的概括。",
    initNode: "游戏初始化时，插入主角的唯一条目。",
    deleteNode: "禁止删除。",
    updateNode: "'过往经历'列会根据剧情发展持续增量更新，当主角各项状态发生改变时更新。\nSQL示例: UPDATE protagonist_info SET past_experience = '更新后的经历内容', occupation = '新职业' WHERE row_id = 1;",
    insertNode: "禁止操作。",
  },
};

const V147_IMPORTANT_CHARS_ORIG_ACU = {
  name: "重要角色表",
  headers: ["row_id", "姓名", "性别/年龄", "一句话介绍", "外貌特征", "持有的重要物品", "是否离场", "过往经历"],
  sourceData: {
    note: "记录所有关键NPC的详细信息和动态状态。（列号为 0 基，与表格数据中的列标一致）\n- 列0: 姓名 - NPC的名字，不得与表中已有角色重名。\n- 列1: 性别/年龄 - NPC的生理性别和年龄。\n- 列2: 一句话介绍 \u2013 用不超过15字概括角色身份背景，不含主观评价。\n- 列3: 外貌特征 - 对NPC外貌和当前衣着的详细描述，对女性角色可包含身材描写；对男性角色无需描写。\n- 列4: 持有的重要物品 - NPC拥有的关键重要物品列表，用分号分隔。\n- 列5: 是否离场 - 判断该角色是否能直接与主角互动，填写\u201C是\u201D或\u201C否\u201D。\n- 列6: 过往经历 - 记录角色背景与关键事件，随剧情增量更新，不超过300字，超过时需压缩。",
    initNode: "游戏初始化时为当前在场的重要人物分别插入一个条目。",
    deleteNode: "禁止删除。",
    updateNode: "已有角色的状态、关系、想法或经历变化时更新；若角色死亡需在姓名旁标注（已死亡）。\nSQL示例: UPDATE important_characters SET is_absent = '是', past_experience = '新增经历...' WHERE name = '角色名';",
    insertNode: "剧情中有未记录的重要人物登场时添加。\nSQL示例: INSERT INTO important_characters (name, gender_age, brief_intro, appearance, key_items, is_absent, past_experience) VALUES ('角色名', '女/20', '简介', '外貌描述', '物品', '否', '经历');",
  },
};

const V147_SKILLS_ACU = {
  name: "主角技能表",
  headers: ["row_id", "技能名称", "技能类型", "等级/阶段", "效果描述"],
  sourceData: {
    note: "记录主角获得的所有技能项目。（列号为 0 基，与表格数据中的列标一致）\n- 列0: 技能名称 - 技能的名称，不得与表中已有技能重名。\n- 列1: 技能类型 - 技能的类别（如：\u201C被动\u201D、\u201C主动\u201D）。\n- 列2: 等级/阶段 - 技能的当前等级或阶段。\n- 列3: 效果描述 - 技能在当前等级下的具体效果。",
    initNode: "游戏初始化时，根据设定为主角添加初始技能。",
    deleteNode: "技能因剧情被剥夺或替换时删除。\nSQL示例: DELETE FROM protagonist_skills WHERE skill_name = '被剥夺的技能';",
    updateNode: "已有技能被升级时更新其等级/阶段和效果描述。\nSQL示例: UPDATE protagonist_skills SET skill_level = 'Lv.3', effect_desc = '新效果描述' WHERE skill_name = '火球术';",
    insertNode: "主角获得新的技能时添加。\nSQL示例: INSERT INTO protagonist_skills (skill_name, skill_type, skill_level, effect_desc) VALUES ('新技能', '主动', 'Lv.1', '效果描述');",
  },
};

const V147_INVENTORY_ACU = {
  name: "背包物品表",
  headers: ["row_id", "物品名称", "数量", "描述/效果", "类别"],
  sourceData: {
    note: "记录主角拥有的所有物品、装备。（列号为 0 基，与表格数据中的列标一致）\n- 列0: 物品名称 - 物品的名称，不得与表中已有物品重名。\n- 列1: 数量 - 拥有的数量。\n- 列2: 描述/效果 - 物品的功能或背景描述。\n- 列3: 类别 - 物品的类别（如：\u201C武器\u201D、\u201C消耗品\u201D、\u201C杂物\u201D）。",
    initNode: "游戏初始化时，根据剧情与设定添加主角的初始携带物品。",
    deleteNode: "物品被完全消耗、丢弃或摧毁时删除。\nSQL示例: DELETE FROM inventory WHERE item_name = '已消耗物品';\nSQL示例(批量): DELETE FROM inventory WHERE quantity <= 0;",
    updateNode: "获得已有的物品，使其数量增加时更新，已有物品状态变化时更新。\nSQL示例: UPDATE inventory SET quantity = quantity + 3 WHERE item_name = '治疗药水';\nSQL示例(多列): UPDATE inventory SET quantity = quantity - 1, description = '已损坏' WHERE item_name = '铁剑';",
    insertNode: "主角获得背包中没有的全新物品时添加。\nSQL示例: INSERT INTO inventory (item_name, quantity, description, category) VALUES ('新物品', 1, '物品描述', '杂物');",
  },
};

const V147_QUESTS_ACU = {
  name: "任务与事件表",
  headers: ["row_id", "任务名称", "任务类型", "发布者", "详细描述", "当前进度", "任务时限", "奖励", "惩罚"],
  sourceData: {
    note: "记录所有当前正在进行的任务。（列号为 0 基，与表格数据中的列标一致）\n- 列0: 任务名称 - 任务的标题，不得与表中已有任务重名。\n- 列1: 任务类型 - \u201C主线任务\u201D或\u201C支线任务\u201D。\n- 列2: 发布者 - 发布该任务的角色或势力。\n- 列3: 详细描述 - 任务的目标和要求。\n- 列4: 当前进度 - 对任务完成度的简要描述。\n- 列5: 任务时限 - 完成任务的剩余时间。\n- 列6: 奖励 - 完成任务可获得的奖励。\n- 列7: 惩罚 - 任务失败的后果。",
    initNode: "游戏初始化时，根据剧情与设定添加一条主线剧情。",
    deleteNode: "任务完成、失败或过期时删除。\nSQL示例: DELETE FROM quests_events WHERE quest_name = '已完成的任务';",
    updateNode: "任务取得关键进展时进行更新。\nSQL示例: UPDATE quests_events SET current_progress = '已完成第一阶段', time_limit = '剩余3天' WHERE quest_name = '拯救公主';",
    insertNode: "主角接取或触发新的主线或支线任务时添加。\nSQL示例: INSERT INTO quests_events (quest_name, quest_type, issuer, detail_desc, current_progress, time_limit, reward, penalty) VALUES ('新任务', '支线任务', '村长', '任务描述', '刚接取', '7天', '金币100', '声望降低');",
  },
};

const V147_CHRONICLE_ORIG_ACU = {
  name: "纪要表",
  headers: ["row_id", "时间跨度", "地点", "纪要", "概览", "编码索引"],
  sourceData: {
    note: "轮次日志，每轮交互后必须立即插入一条新记录。（列号为 0 基，与表格数据中的列标一致）\n- 列0: 时间跨度 - 本轮事件发生的精确时间范围。\n- 列1: 地点 - 本轮事件发生的地点，从大到小描述。\n- 列2: 纪要 - 以第三方视角客观记录本轮事件，不得加入推测、情绪化语言、负面解读或主观判断。内容必须基于正文明确发生的事实，不得补充未出现的情节，不少于300字，结尾部分禁止进行总结或者升华。\n- 列3: 概要 - 30字以内，一句话概括纪要内容。\n- 列4: 编码索引 - 格式为 AMXXXX，XXXX从0001递增，不得与已有编号重复。\n",
    initNode: "故事初始化时，插入一条新记录用于记录初始化剧情。",
    deleteNode: "禁止删除。",
    updateNode: "禁止操作。",
    insertNode: "每轮交互结束后插入一条新记录。\n时间跨度格式必须为 YYYY-MM-DD HH:MM ~ YYYY-MM-DD HH:MM。\nSQL示例: INSERT INTO chronicle (time_span, location, chronicle_text, summary, code_index) VALUES ('2024-03-15 14:00 ~ 2024-03-15 15:00', '王城·中央广场', '本轮纪要内容...', '一句话概括', 'AM0002');",
  },
};

const V147_OPTIONS_ACU = {
  name: "选项表",
  headers: ["row_id", "选项一", "选项二", "选项三", "选项四"],
  sourceData: {
    note: "记录每轮主角可以进行的动作选项。此表有且仅有一行。（列号为 0 基，与表格数据中的列标一致）\n- 列0: 选项一 \u2013 以第三人称描述主角可采取的合理行动，偏向策略或推进剧情。\n- 列1: 选项二 \u2013 以第三人称描述主角可采取的中立行动，不偏向任何立场。\n- 列2: 选项三 \u2013 以第三人称描述主角可采取的善意行动，体现帮助、保护或安抚。\n- 列3: 选项四 \u2013 以第三人称描述主角可采取的 NSFW 相关行动，但必须符合剧情逻辑，不得代替主角说话。\n所有选项必须使用第三人称（如\u201C主角尝试\u2026\u201D，\u201C主角决定\u2026\u201D），不得代替主角发言；必须紧扣当前剧情；四个选项需风格明确、互不重复。",
    initNode: "游戏初始化时，生成四个初始选项。",
    deleteNode: "禁止删除。",
    updateNode: "每轮交互后必须更新此表，根据当前剧情生成新的四个选项覆盖原有内容。\nSQL示例: UPDATE options SET option_1 = '新选项一', option_2 = '新选项二', option_3 = '新选项三', option_4 = '新选项四' WHERE row_id = 1;",
    insertNode: "禁止操作。",
  },
};

export const LEGACY_TABLE_TEMPLATE_SNAPSHOTS_V147_ACU = Object.freeze([
  // 1.4.7 当前默认模板（原 8 表 + romance-overrides 覆盖）
  Object.freeze([
    V147_GLOBAL_STATE_ROMANCE_ACU,
    V147_PROTAGONIST_ROMANCE_ACU,
    V147_IMPORTANT_CHARS_ROMANCE_ACU,
    V147_SKILLS_ACU,
    V147_INVENTORY_ACU,
    V147_QUESTS_ACU,
    V147_CHRONICLE_ROMANCE_ACU,
    V147_OPTIONS_ACU,
  ]),
  // 1.4.7 原始 8 表默认模板
  Object.freeze([
    V147_GLOBAL_STATE_ORIG_ACU,
    V147_PROTAGONIST_ORIG_ACU,
    V147_IMPORTANT_CHARS_ORIG_ACU,
    V147_SKILLS_ACU,
    V147_INVENTORY_ACU,
    V147_QUESTS_ACU,
    V147_CHRONICLE_ORIG_ACU,
    V147_OPTIONS_ACU,
  ]),
]);
