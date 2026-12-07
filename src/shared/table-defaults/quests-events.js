/**
 * 任务与事件表 — 默认表定义
 */
export const questsEventsSheet = {
  uid: "sheet_etak47Ve",
  name: "任务与事件表",
  sourceData: {
    note: "记录当前进行中的主线、支线任务或明确待办事件。\n\n【列定义】（0 基列号）\n- 列0: 任务名称 quest_name（必填，唯一，不可重名）\n- 列1: 任务类型 quest_type（枚举：主线任务 / 支线任务）\n- 列2: 发布者 issuer（委托人、势力或「自发」）\n- 列3: 详细描述 detail_desc（目标与要求）\n- 列4: 当前进度 current_progress\n- 列5: 任务时限 time_limit（无明确时限时原生填 '' / SQL 填 NULL）\n- 列6: 奖励 reward（无明确奖励时原生填 '' / SQL 填 NULL）\n- 列7: 惩罚 penalty（无明确惩罚时原生填 '' / SQL 填 NULL）",
    initNode: "故事初始化时根据剧情与设定添加初始主线或明确待办事项；若当前世界观或开局无对应设定，留空不插行，切勿编造。",
    deleteNode: "任务完成、失败或取消时按 quest_name 删除。\nSQL示例: DELETE FROM quests_events WHERE quest_name = '核查仓库失窃案';",
    updateNode: "任务取得关键进展或时限变化时按 quest_name 更新。\nSQL示例: UPDATE quests_events SET current_progress = '已取得值班记录', time_limit = '剩余2天' WHERE quest_name = '核查仓库失窃案';",
    insertNode: "主角接取或触发新的主线/支线任务时新增。\nSQL示例: INSERT INTO quests_events (quest_name, quest_type, issuer, detail_desc, current_progress, time_limit, reward, penalty) VALUES ('核查仓库失窃案', '主线任务', '老周', '查明城东仓库物资去向', '刚接手', '3天', NULL, NULL);",
    ddl: `CREATE TABLE quests_events ( -- 任务与事件表
  row_id INTEGER PRIMARY KEY, -- 行号
  quest_name TEXT NOT NULL UNIQUE, -- 任务名称
  quest_type TEXT NOT NULL CHECK(quest_type IN ('主线任务', '支线任务')), -- 任务类型
  issuer TEXT, -- 发布者
  detail_desc TEXT, -- 详细描述
  current_progress TEXT, -- 当前进度
  time_limit TEXT, -- 任务时限
  reward TEXT, -- 奖励
  penalty TEXT -- 惩罚
);`
  },
  content: [
    [
      "row_id",
      "任务名称",
      "任务类型",
      "发布者",
      "详细描述",
      "当前进度",
      "任务时限",
      "奖励",
      "惩罚"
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
    entryName: "任务与事件表",
    entryType: "constant",
    keywords: "",
    preventRecursion: true,
    injectionTemplate: "",
    extraIndexEnabled: false,
    extraIndexEntryName: "任务与事件表-索引",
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
  orderNo: 5
};
