/**
 * romance-overrides.js — 恋爱特化默认表覆盖片段
 *
 * 只包含与原默认模板同名的表。
 * 组装新默认模板时会保留原默认表的 key/uid/orderNo，
 * 仅用这里的表结构、提示词、导出配置等内容覆盖。
 */
export const romanceDefaultSheetOverrides = {
  "sheet_global_data": {
    "uid": "sheet_global_data",
    "name": "全局数据表",
    "sourceData": {
      "note": "记录主角当前所在地点与时间状态。此表有且仅有一行。\n\n【列定义】（0 基列号）\n- 列0: 全局状态 story_state（固定填「全局状态」）\n- 列1: 当前详细地点 current_location（仅写本级场景名，不拼上级前缀，如「老街茶馆」）\n- 列2: 当前次要地区 current_minor_region（仅写本级区县/片区名，如「城东区」）\n- 列3: 当前主要地区 current_major_region（仅写本级城市/大区名，如「青州城」）\n- 列4: 上轮场景时间 prev_scene_time（YYYY-MM-DD HH:MM；初始化时原生填 '' / SQL 填 NULL）\n- 列5: 经过的时间 elapsed_time（{数值}{单位}紧连无空格；单位：纪元/千年/百年/年/月/周/天/小时/分，如「3小时20分」「2天」「3年6月」）\n- 列6: 当前时间 cur_time（YYYY-MM-DD HH:MM；每轮按 prev_scene_time + elapsed_time 推进，初始化时直接填开局时间）",
      "initNode": "故事初始化时插入唯一条目，记录开局地点与时间，禁止照搬示例。\nSQL示例: INSERT INTO global_state (story_state, current_location, current_minor_region, current_major_region, prev_scene_time, elapsed_time, cur_time) VALUES ('全局状态', '老街茶馆', '城东区', '青州城', NULL, '0分', '2026-03-15 09:00');",
      "deleteNode": "禁止。",
      "updateNode": "每轮推进时将上轮 cur_time 写入 prev_scene_time，更新 elapsed_time 与 cur_time；地点变化时同步更新三级地点，均不得留空。\nSQL示例: UPDATE global_state SET current_location = '城东车站', prev_scene_time = '2026-03-15 09:00', elapsed_time = '30分', cur_time = '2026-03-15 09:30' WHERE row_id = 1;",
      "insertNode": "禁止。",
      "ddl": "CREATE TABLE global_state ( -- 全局数据表\n  row_id INTEGER PRIMARY KEY, -- 行号\n  story_state TEXT NOT NULL CHECK(story_state = '全局状态'), -- 全局状态\n  current_location TEXT NOT NULL, -- 当前详细地点\n  current_minor_region TEXT NOT NULL, -- 当前次要地区\n  current_major_region TEXT NOT NULL, -- 当前主要地区\n  prev_scene_time TEXT CHECK(prev_scene_time IS NULL OR prev_scene_time GLOB '????-??-?? ??:??'), -- 上轮场景时间\n  elapsed_time TEXT NOT NULL, -- 经过的时间\n  cur_time TEXT NOT NULL CHECK(cur_time GLOB '????-??-?? ??:??') -- 当前时间\n);"
    },
    "content": [
      [
        "row_id",
        "全局状态",
        "当前详细地点",
        "当前次要地区",
        "当前主要地区",
        "上轮场景时间",
        "经过的时间",
        "当前时间"
      ]
    ],
    "updateConfig": {
      "uiSentinel": -1,
      "contextDepth": -1,
      "updateFrequency": -1,
      "batchSize": -1,
      "skipFloors": -1,
      "groupId": -1
    },
    "exportConfig": {
      "enabled": false,
      "splitByRow": false,
      "entryName": "全局数据表",
      "entryType": "constant",
      "keywords": "",
      "preventRecursion": true,
      "injectionTemplate": "",
      "extraIndexEnabled": false,
      "extraIndexEntryName": "全局数据表-索引",
      "extraIndexColumns": [],
      "extraIndexColumnModes": {},
      "extraIndexInjectionTemplate": "",
      "entryPlacement": {
        "position": "at_depth_as_system",
        "depth": 2,
        "order": 10000
      },
      "extraIndexPlacement": {
        "position": "at_depth_as_system",
        "depth": 2,
        "order": 10010
      },
      "fixedEntryPlacement": {
        "position": "before_character_definition",
        "depth": 2,
        "order": 99981
      },
      "fixedIndexPlacement": {
        "position": "before_character_definition",
        "depth": 2,
        "order": 99982
      }
    },
    "orderNo": 0
  },
  "sheet_protagonist": {
    "uid": "sheet_protagonist",
    "name": "主角信息表",
    "sourceData": {
      "note": "记录主角的核心身份与实时状态。此表有且仅有一行。\n\n【列定义】（0 基列号）\n- 列0: 姓名 name（必填）\n- 列1: 性别 gender\n- 列2: 年龄 age（填纯数字，不带单位）\n- 列3: 外貌特征 appearance（含日常着装风格，写整体印象，避免罗列数据）\n- 列4: 身份 identity_text（多项用逗号分隔）\n- 列5: 近况 current_condition（用一句自然话描述身体感受或当前心境，正常填「一切如常」，不堆叠标签）\n- 列6: 所在地点 location_name（仅写地点名不带上级前缀，与「全局数据表」同步更新）\n- 列7: 随身财物 belongings（可留空；仅写当前随身携带的简明个人小物/常备物，重要道具、消耗品、装备、关键任务物品请记入「背包物品表」，避免重复记录）",
      "initNode": "故事初始化时插入主角的唯一条目。",
      "deleteNode": "禁止。",
      "updateNode": "主角的年龄、外貌、身份、近况、所在地点或随身财物变化时更新。\nSQL示例: UPDATE protagonist_info SET current_condition = '昨晚没睡好，左膝还有些发酸', location_name = '老街茶馆' WHERE row_id = 1;",
      "insertNode": "禁止。",
      "ddl": "CREATE TABLE protagonist_info ( -- 主角信息\n  row_id INTEGER PRIMARY KEY CHECK(row_id = 1), -- 行号，仅允许为 1\n  name TEXT NOT NULL, -- 姓名\n  gender TEXT NOT NULL, -- 性别\n  age INTEGER CHECK(age IS NULL OR age >= 0), -- 年龄\n  appearance TEXT NOT NULL, -- 外貌特征\n  identity_text TEXT NOT NULL, -- 身份\n  current_condition TEXT NOT NULL DEFAULT '一切如常', -- 近况\n  location_name TEXT NOT NULL, -- 所在地点\n  belongings TEXT -- 随身财物\n);"
    },
    "content": [
      [
        "row_id",
        "姓名",
        "性别",
        "年龄",
        "外貌特征",
        "身份",
        "近况",
        "所在地点",
        "随身财物"
      ]
    ],
    "updateConfig": {
      "uiSentinel": -1,
      "contextDepth": -1,
      "updateFrequency": -1,
      "batchSize": -1,
      "skipFloors": -1,
      "groupId": -1
    },
    "exportConfig": {
      "enabled": false,
      "splitByRow": false,
      "entryName": "主角信息",
      "entryType": "constant",
      "keywords": "",
      "preventRecursion": true,
      "injectionTemplate": "",
      "extraIndexEnabled": false,
      "extraIndexEntryName": "主角信息-索引",
      "extraIndexColumns": [],
      "extraIndexColumnModes": {},
      "extraIndexInjectionTemplate": "",
      "entryPlacement": {
        "position": "at_depth_as_system",
        "depth": 2,
        "order": 10000
      },
      "extraIndexPlacement": {
        "position": "at_depth_as_system",
        "depth": 2,
        "order": 10010
      },
      "fixedEntryPlacement": {
        "position": "at_depth_as_system",
        "depth": 2,
        "order": 99990
      },
      "fixedIndexPlacement": {
        "position": "at_depth_as_system",
        "depth": 2,
        "order": 99991
      }
    },
    "orderNo": 2
  },
  "sheet_important_non_romance": {
    "uid": "sheet_important_non_romance",
    "name": "重要角色表",
    "sourceData": {
      "note": "记录所有对剧情产生作用的重要角色。\n\n【列定义】（0 基列号）\n- 列0: 姓名 name（必填，唯一，不可重名）\n- 列1: 性别 gender\n- 列2: 年龄 age（填纯数字，不带单位）\n- 列3: 一句话介绍 brief_intro（仅写客观身份/事实关联，严禁出现性格标签如「开朗」「冷漠」）\n- 列4: 外貌特征 appearance（固有相貌与身形特征）\n- 列5: 穿着打扮 outfit_text（仅写服饰、饰品、妆容、手持物等可见元素，不写气场气质）\n- 列6: 所在地点 location_name\n- 列7: 在场状态 presence_status（枚举：在场 / 离场）\n- 列8: 人际关系 relation_text（必填，至少含与主角关系；固定格式「角色名:关系1,关系2;另一角色:关系」，同角色多描述用英文逗号 ,，不同角色用英文分号 ;，不可省略「角色名:」前缀）\n- 列9: 过往经历 past_experience（随剧情增量更新，≤300字，超出时压缩）\n- 列10: 交互选项 interaction_options（不用「我」，动作发起方为主角、接收方为该角色，写具体行动而非空泛动词）",
      "initNode": "故事初始化时为当前已知的重要角色分别插入条目，按 Note 规范填写 relation_text；若开局无重要角色可留空不插行。\nSQL示例: INSERT INTO important_non_romance (name, gender, age, brief_intro, appearance, outfit_text, location_name, presence_status, relation_text, past_experience, interaction_options) VALUES ('林默', '男', 32, '城东诊所医师', '短发戴圆框眼镜', '浅灰针织衫配白大褂', '城东诊所', '离场', '主角:曾帮其包扎伤口,旧识;周明:同乡', '长期在城东行医，熟悉本地消息。', '向他打听失踪货物线索');",
      "deleteNode": "默认禁止。暂时离场或状态变化的角色须保留并仅更新字段；仅当角色明确永久退出剧情且不再追踪时才允许按 name 删除。\nSQL示例: DELETE FROM important_non_romance WHERE name = '林默';",
      "updateNode": "已有重要角色状态、位置、关系、经历或交互选项变化时按 name 更新（relation_text 严格遵守 Note 格式）。\nSQL示例: UPDATE important_non_romance SET presence_status = '离场', relation_text = '主角:旧识,近期暗中协助调查;周明:同乡' WHERE name = '林默';",
      "insertNode": "新重要角色登场时新增（relation_text 严格遵守 Note 格式，至少含与主角关系）。\nSQL示例: INSERT INTO important_non_romance (name, gender, age, brief_intro, appearance, outfit_text, location_name, presence_status, relation_text, past_experience, interaction_options) VALUES ('陈掌柜', '男', 45, '经营城南杂货铺', '左眼角带浅疤', '深灰夹克配黑皮手套', '城南杂货铺', '在场', '主角:曾借宿其店铺,消息来源', '常年经手城南商队货流。', '以采购名义套问近期异常货单');",
      "ddl": "CREATE TABLE important_non_romance ( -- 重要角色表\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT NOT NULL UNIQUE, -- 姓名\n  gender TEXT, -- 性别\n  age INTEGER CHECK(age IS NULL OR age >= 0), -- 年龄\n  brief_intro TEXT NOT NULL, -- 一句话介绍\n  appearance TEXT, -- 外貌特征\n  outfit_text TEXT, -- 穿着打扮\n  location_name TEXT, -- 所在地点\n  presence_status TEXT NOT NULL DEFAULT '在场' CHECK(presence_status IN ('在场', '离场')), -- 在场状态\n  relation_text TEXT NOT NULL, -- 人际关系\n  past_experience TEXT, -- 过往经历\n  interaction_options TEXT -- 交互选项\n);"
    },
    "content": [
      [
        "row_id",
        "姓名",
        "性别",
        "年龄",
        "一句话介绍",
        "外貌特征",
        "穿着打扮",
        "所在地点",
        "在场状态",
        "人际关系",
        "过往经历",
        "交互选项"
      ]
    ],
    "updateConfig": {
      "uiSentinel": -1,
      "contextDepth": -1,
      "updateFrequency": -1,
      "batchSize": -1,
      "skipFloors": -1,
      "groupId": -1
    },
    "exportConfig": {
      "enabled": true,
      "splitByRow": true,
      "entryName": "重要角色表",
      "entryType": "keyword",
      "keywords": "姓名",
      "preventRecursion": true,
      "injectionTemplate": "",
      "extraIndexEnabled": true,
      "extraIndexEntryName": "重要角色表-索引",
      "extraIndexColumns": [
        "姓名",
        "一句话介绍"
      ],
      "extraIndexColumnModes": {
        "姓名": "both",
        "一句话介绍": "index_only"
      },
      "extraIndexInjectionTemplate": "以下为已经登场过的重要角色：\n<重要角色索引>\n$1\n</重要角色索引>",
      "entryPlacement": {
        "position": "at_depth_as_system",
        "depth": 10000,
        "order": 10000
      },
      "extraIndexPlacement": {
        "position": "at_depth_as_system",
        "depth": 10000,
        "order": 8010
      },
      "fixedEntryPlacement": {
        "position": "at_depth_as_system",
        "depth": 10000,
        "order": 99985
      },
      "fixedIndexPlacement": {
        "position": "at_depth_as_system",
        "depth": 10000,
        "order": 99986
      }
    },
    "orderNo": 5
  },
  "sheet_summary": {
    "uid": "sheet_summary",
    "name": "纪要表",
    "sourceData": {
      "note": "轮次剧情日志，每轮交互结束后插入一条新记录（单次批量处理多轮对话时整合为一条）。\n\n【列定义】（0 基列号）\n- 列0: 编码索引 code_index（必填，唯一，AM0001 起四位递增，不可重号）\n- 列1: 时间跨度 time_span（必填，格式 YYYY-MM-DD HH:MM ~ YYYY-MM-DD HH:MM）\n- 列2: 概览 summary（必填，≤30字，一句话概括本轮核心事件）\n- 列3: 纪要 chronicle_text（必填，240-480字）\n- 列4: 重要对话 key_dialogue（可留空；单行无换行无半角双引号，格式「甲:台词 / 乙:台词」）\n\n【纪要与对话规范】\n- 纪要以第三方视角中立直白记录正文明确事实，去修辞、去对话、不评论不升华，结尾保持开放（禁止「故事仍在继续」「关系迈入新阶段」等封闭收束，禁止极端情绪渲染或单向压迫解读）。\n- 重要对话仅摘录推动转折、揭示关键信息或构成约定的原文台词（通常 3 句、最多 5 句，总计 ≤150 字，排除寒暄感叹）。",
      "initNode": "故事初始化时插入首条记录（AM0001），记录开局事件。",
      "deleteNode": "禁止。",
      "updateNode": "禁止。",
      "insertNode": "每轮交互结束后插入一条新记录（单次批量处理多轮时整合为一条）；code_index、time_span、summary、chronicle_text 必填，key_dialogue 无关键台词可留空。\nSQL示例: INSERT INTO chronicle (code_index, time_span, summary, chronicle_text, key_dialogue) VALUES ('AM0002', '2026-03-15 09:00 ~ 2026-03-15 09:30', '茶馆会面确认失踪线索', '本轮客观纪要正文...', '林默:货单昨晚被人动过 / 主角:今晚去仓库核对');",
      "ddl": "CREATE TABLE chronicle ( -- 纪要表\n  row_id INTEGER PRIMARY KEY, -- 行号\n  code_index TEXT NOT NULL UNIQUE CHECK(code_index GLOB 'AM[0-9][0-9][0-9][0-9]'), -- 编码索引\n  time_span TEXT NOT NULL CHECK(time_span GLOB '????-??-?? ??:?? ~ ????-??-?? ??:??'), -- 时间跨度\n  summary TEXT NOT NULL, -- 概览\n  chronicle_text TEXT NOT NULL, -- 纪要\n  key_dialogue TEXT -- 重要对话\n);"
    },
    "content": [
      [
        "row_id",
        "编码索引",
        "时间跨度",
        "概览",
        "纪要",
        "重要对话"
      ]
    ],
    "updateConfig": {
      "uiSentinel": -1,
      "contextDepth": -1,
      "updateFrequency": -1,
      "batchSize": -1,
      "skipFloors": -1,
      "groupId": -1
    },
    "exportConfig": {
      "enabled": true,
      "splitByRow": true,
      "entryName": "纪要",
      "entryType": "keyword",
      "keywords": "编码索引",
      "preventRecursion": true,
      "injectionTemplate": "<记忆回溯>\n$1\n</记忆回溯>",
      "extraIndexEnabled": true,
      "extraIndexEntryName": "纪要索引",
      "extraIndexColumns": [
        "编码索引",
        "时间跨度",
        "概览"
      ],
      "extraIndexColumnModes": {
        "编码索引": "both",
        "时间跨度": "both",
        "概览": "index_only"
      },
      "extraIndexInjectionTemplate": "<已发生的事件概览>\n$1\n</已发生的事件概览>",
      "entryPlacement": {
        "position": "at_depth_as_system",
        "depth": 999,
        "order": 10000
      },
      "extraIndexPlacement": {
        "position": "at_depth_as_system",
        "depth": 1000,
        "order": 10010
      },
      "fixedEntryPlacement": {
        "position": "at_depth_as_system",
        "depth": 9999,
        "order": 99987
      },
      "fixedIndexPlacement": {
        "position": "at_depth_as_system",
        "depth": 9999,
        "order": 99988
      }
    },
    "orderNo": 10
  }
};
