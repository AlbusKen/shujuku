/**
 * 主角技能表 — 默认表定义
 */
export const protagonistSkillsSheet = {
  uid: "sheet_lEARaBa8",
  name: "主角技能表",
  sourceData: {
    note: "记录主角掌握的技能、专长或特殊能力。\n\n【列定义】（0 基列号）\n- 列0: 技能名称 skill_name（必填，唯一，不可重名）\n- 列1: 技能类型 skill_type（枚举：主动 / 被动）\n- 列2: 等级/阶段 skill_level（如「入门」「熟练」「精通」或等级标识）\n- 列3: 效果描述 effect_desc（简明写当前阶段效果）",
    initNode: "故事初始化时根据设定为主角添加初始技能或专长；若当前世界观或开局无对应设定，留空不插行，切勿编造。",
    deleteNode: "技能因剧情失去或被替换时按 skill_name 删除。\nSQL示例: DELETE FROM protagonist_skills WHERE skill_name = '旧技能';",
    updateNode: "已有技能熟练度、阶段或效果变化时按 skill_name 更新。\nSQL示例: UPDATE protagonist_skills SET skill_level = '精通', effect_desc = '可在低光环境下快速完成止血包扎' WHERE skill_name = '野外急救';",
    insertNode: "主角习得新技能或专长时新增。\nSQL示例: INSERT INTO protagonist_skills (skill_name, skill_type, skill_level, effect_desc) VALUES ('野外急救', '主动', '熟练', '使用基础医疗用品处理外伤');",
    ddl: `CREATE TABLE protagonist_skills ( -- 主角技能表
  row_id INTEGER PRIMARY KEY, -- 行号
  skill_name TEXT NOT NULL UNIQUE, -- 技能名称
  skill_type TEXT NOT NULL CHECK(skill_type IN ('被动', '主动')), -- 技能类型
  skill_level TEXT, -- 等级/阶段
  effect_desc TEXT -- 效果描述
);`
  },
  content: [
    [
      "row_id",
      "技能名称",
      "技能类型",
      "等级/阶段",
      "效果描述"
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
    entryName: "主角技能表",
    entryType: "constant",
    keywords: "",
    preventRecursion: true,
    injectionTemplate: "",
    extraIndexEnabled: false,
    extraIndexEntryName: "主角技能表-索引",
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
  orderNo: 3
};
