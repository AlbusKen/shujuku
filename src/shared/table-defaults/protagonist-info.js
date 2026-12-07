/**
 * 主角信息 — 默认表定义
 */
export const protagonistInfoSheet = {
  uid: "sheet_DpKcVGqg",
  name: "主角信息表",
  sourceData: {
    note: "记录主角的核心身份信息。此表有且仅有一行。\n\n【列定义】（0 基列号）\n- 列0: 人物名称 char_name（必填）\n- 列1: 性别/年龄 gender_age\n- 列2: 外貌特征 appearance（客观简明）\n- 列3: 职业/身份 occupation\n- 列4: 过往经历 past_experience（随剧情增量更新，≤300字，超出时压缩）\n- 列5: 性格特点 personality",
    initNode: "故事初始化时插入主角的唯一条目。",
    deleteNode: "禁止。",
    updateNode: "主角身份、外貌、性格或过往经历变化时更新。\nSQL示例: UPDATE protagonist_info SET past_experience = '在旧档案室找到失踪记录', occupation = '调查员' WHERE row_id = 1;",
    insertNode: "禁止。",
ddl: `CREATE TABLE protagonist_info ( -- 主角信息表
  row_id INTEGER PRIMARY KEY, -- 行号
  char_name TEXT NOT NULL, -- 人物名称
  gender_age TEXT, -- 性别/年龄
  appearance TEXT, -- 外貌特征
  occupation TEXT, -- 职业/身份
  past_experience TEXT, -- 过往经历
  personality TEXT -- 性格特点
);`
  },
  content: [
    [
      "row_id",
      "人物名称",
      "性别/年龄",
      "外貌特征",
      "职业/身份",
      "过往经历",
      "性格特点"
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
    enabled: false,
    splitByRow: false,
    entryName: "主角信息",
    entryType: "constant",
    keywords: "",
    preventRecursion: true,
    injectionTemplate: "",
    extraIndexEnabled: false,
    extraIndexEntryName: "主角信息-索引",
    extraIndexColumns: [],
    extraIndexColumnModes: {},
    extraIndexInjectionTemplate: "",
    entryPlacement: {
      position: "at_depth_as_system",
      depth: 2,
      order: 10000
    },
    extraIndexPlacement: {
      position: "at_depth_as_system",
      depth: 2,
      order: 10010
    },
    fixedEntryPlacement: {
      position: "at_depth_as_system",
      depth: 2,
      order: 99990
    },
    fixedIndexPlacement: {
      position: "at_depth_as_system",
      depth: 2,
      order: 99991
    }
  },
  orderNo: 1
};
