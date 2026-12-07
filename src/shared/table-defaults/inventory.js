/**
 * 背包物品表 — 默认表定义
 */
export const inventorySheet = {
  uid: "sheet_in05z9vz",
  name: "背包物品表",
  sourceData: {
    note: "记录主角持有的重要道具、消耗品、装备及关键任务物品台账（日常随身小物记在「主角信息表·随身财物」，避免与表1重复记录）。\n\n【列定义】（0 基列号）\n- 列0: 物品名称 item_name（必填，唯一，不可重名）\n- 列1: 数量 quantity（填纯数字，不带单位）\n- 列2: 描述/效果 description（功能、状态或来源说明）\n- 列3: 类别 category（如「装备」「工具」「消耗品」「关键物品」）",
    initNode: "故事初始化时根据剧情与设定添加主角初始重要物品；若当前世界观或开局无对应设定，留空不插行，切勿编造。",
    deleteNode: "物品耗尽、丢弃或损毁时按 item_name 或 quantity<=0 删除。\nSQL示例: DELETE FROM inventory WHERE item_name = '急救绷带';",
    updateNode: "已有物品数量或状态变化时按 item_name 更新。\nSQL示例: UPDATE inventory SET quantity = quantity + 2 WHERE item_name = '急救绷带';",
    insertNode: "主角获得背包中尚未记录的新重要物品时新增。\nSQL示例: INSERT INTO inventory (item_name, quantity, description, category) VALUES ('铜钥匙', 1, '旧档案室侧门钥匙', '关键物品');",
    ddl: `CREATE TABLE inventory ( -- 背包物品表
  row_id INTEGER PRIMARY KEY, -- 行号
  item_name TEXT NOT NULL UNIQUE, -- 物品名称
  quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity > 0), -- 数量
  description TEXT, -- 描述/效果
  category TEXT -- 类别
);`
  },
  content: [
    [
      "row_id",
      "物品名称",
      "数量",
      "描述/效果",
      "类别"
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
    entryName: "背包物品表",
    entryType: "constant",
    keywords: "",
    preventRecursion: true,
    injectionTemplate: "",
    extraIndexEnabled: false,
    extraIndexEntryName: "背包物品表-索引",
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
  orderNo: 4
};
