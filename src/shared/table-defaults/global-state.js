/**
 * 全局数据表 — 默认表定义
 */
export const globalStateSheet = {
  uid: "sheet_dCudvUnH",
  name: "全局数据表",
  sourceData: {
    note: "记录当前主角所在地点与时间状态。此表有且仅有一行。\n\n【列定义】（0 基列号）\n- 列0: 主角当前所在地点 current_location（仅写本级场景名，不拼上级前缀）\n- 列1: 当前时间 cur_time（YYYY-MM-DD HH:MM，开局无明确时间时按设定自拟）\n- 列2: 上轮场景时间 prev_scene_time（YYYY-MM-DD HH:MM，初始化时原生填 '' / SQL 填 NULL）\n- 列3: 经过的时间 elapsed_time（{数值}{单位}紧连无空格，如「3小时20分」「2天」）",
    initNode: "故事初始化时插入唯一条目，记录开局时间与地点，禁止照搬示例。\nSQL示例: INSERT INTO global_state (current_location, cur_time, prev_scene_time, elapsed_time) VALUES ('老街茶馆', '2026-03-15 09:00', NULL, '0分');",
    deleteNode: "禁止。",
    updateNode: "每轮更新上轮场景时间、经过的时间与当前时间；地点变化时同步更新所在地点。\nSQL示例: UPDATE global_state SET current_location = '城东集市', prev_scene_time = cur_time, cur_time = '2026-03-15 10:30', elapsed_time = '1小时30分' WHERE row_id = 1;",
    insertNode: "禁止。",
    ddl: `CREATE TABLE global_state ( -- 全局数据表
  row_id INTEGER PRIMARY KEY, -- 行号
  current_location TEXT NOT NULL, -- 主角当前所在地点
  cur_time TEXT NOT NULL CHECK(cur_time GLOB '????-??-?? ??:??'), -- 当前时间
  prev_scene_time TEXT CHECK(prev_scene_time IS NULL OR prev_scene_time GLOB '????-??-?? ??:??'), -- 上轮场景时间
  elapsed_time TEXT -- 经过的时间
);`
  },
  content: [
    [
      "row_id",
      "主角当前所在地点",
      "当前时间",
      "上轮场景时间",
      "经过的时间"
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
    entryName: "全局数据表",
    entryType: "constant",
    keywords: "",
    preventRecursion: true,
    injectionTemplate: "",
    extraIndexEnabled: false,
    extraIndexEntryName: "全局数据表-索引",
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
      position: "before_character_definition",
      depth: 2,
      order: 99981
    },
    fixedIndexPlacement: {
      position: "before_character_definition",
      depth: 2,
      order: 99980
    }
  },
  orderNo: 0
};
