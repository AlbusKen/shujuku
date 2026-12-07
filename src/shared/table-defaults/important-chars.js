/**
 * 重要角色表 — 默认表定义
 */
export const importantCharsSheet = {
  uid: "sheet_NcBlYRH5",
  name: "重要角色表",
  sourceData: {
    note: "记录对剧情产生作用的关键角色及其动态状态。\n\n【列定义】（0 基列号）\n- 列0: 姓名 name（必填，唯一，不可与表中已有角色重名）\n- 列1: 性别/年龄 gender_age\n- 列2: 一句话介绍 brief_intro（≤15字，仅写客观身份或事实，不含性格标签）\n- 列3: 外貌特征 appearance（客观描写外貌与当前着装）\n- 列4: 持有的重要物品 key_items（分号分隔，无则留空）\n- 列5: 是否离场 is_absent（枚举：是 / 否）\n- 列6: 过往经历 past_experience（随剧情增量更新，≤300字，超出时压缩）",
    initNode: "故事初始化时为当前已知的重要角色分别插入条目；若开局无重要角色可留空不插行。",
    deleteNode: "禁止。",
    updateNode: "已有角色的状态、物品或经历变化时按 name 更新；若角色死亡须在姓名旁标注（已死亡）。\nSQL示例: UPDATE important_characters SET is_absent = '是', past_experience = '协助主角脱险后暂离城东' WHERE name = '林默';",
    insertNode: "未记录的新重要角色登场时新增。\nSQL示例: INSERT INTO important_characters (name, gender_age, brief_intro, appearance, key_items, is_absent, past_experience) VALUES ('林默', '男/32', '城东诊所医师', '短发戴眼镜，穿浅灰外套', '旧药箱;诊所钥匙', '否', '长期在城东行医。');",
    ddl: `CREATE TABLE important_characters ( -- 重要角色表
  row_id INTEGER PRIMARY KEY, -- 行号
  name TEXT NOT NULL UNIQUE, -- 姓名
  gender_age TEXT, -- 性别/年龄
  brief_intro TEXT, -- 一句话介绍
  appearance TEXT, -- 外貌特征
  key_items TEXT, -- 持有的重要物品
  is_absent TEXT NOT NULL DEFAULT '否' CHECK(is_absent IN ('是', '否')), -- 是否离场
  past_experience TEXT -- 过往经历
);`
  },
  content: [
    [
      "row_id",
      "姓名",
      "性别/年龄",
      "一句话介绍",
      "外貌特征",
      "持有的重要物品",
      "是否离场",
      "过往经历"
    ]
  ],
  updateConfig: {
    uiSentinel: -1,
    contextDepth: -1,
    updateFrequency: -1,
    batchSize: -1,
    skipFloors: -1
  },
  exportConfig: {
    enabled: true,
    splitByRow: true,
    entryName: "重要人物表",
    entryType: "keyword",
    keywords: "姓名",
    preventRecursion: true,
    injectionTemplate: "",
    extraIndexEnabled: true,
    extraIndexEntryName: "重要人物表-索引",
    extraIndexColumns: [
      "姓名",
      "一句话介绍"
    ],
    extraIndexColumnModes: {
      "姓名": "both",
      "一句话介绍": "index_only"
    },
    extraIndexInjectionTemplate: "以下为已经登场过的角色：\n<已登场角色>\n$1\n</已登场角色>",
    entryPlacement: {
      position: "at_depth_as_system",
      depth: 10000,
      order: 10000
    },
    extraIndexPlacement: {
      position: "at_depth_as_system",
      depth: 10000,
      order: 8000
    },
    fixedEntryPlacement: {
      position: "at_depth_as_system",
      depth: 10000,
      order: 99983
    },
    fixedIndexPlacement: {
      position: "at_depth_as_system",
      depth: 10000,
      order: 99984
    }
  },
  orderNo: 2
};
