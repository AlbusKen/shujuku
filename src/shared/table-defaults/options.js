/**
 * 选项表 — 默认表定义
 */
export const optionsSheet = {
  uid: "sheet_OptionsNew",
  name: "选项表",
  sourceData: {
    note: "记录主角下一轮可采取的四个行动选项。此表有且仅有一行。\n\n【列定义】（0 基列号）\n- 列0: 选项一 option_1（策略、调查或推进主线）\n- 列1: 选项二 option_2（中立、谨慎或观察试探）\n- 列2: 选项三 option_3（善意、协助、保护或安抚）\n- 列3: 选项四 option_4（亲密/情感推进或高张力特别行动，严格贴合当前剧情氛围与尺度，不生硬强塞）\n\n【格式约束】\n四个选项均须使用第三人称（如「主角尝试…」「主角决定…」），不得代替主角发言，紧扣当前剧情且彼此不重复。",
    initNode: "故事初始化时生成四个初始行动选项。",
    deleteNode: "禁止。",
    updateNode: "每轮交互后覆盖更新此行，生成贴合当前剧情的四个新选项。\nSQL示例: UPDATE options SET option_1 = '主角向掌柜打听失踪货物线索', option_2 = '主角留在原地暗中观察来客', option_3 = '主角递出清水安抚受惊的同行者', option_4 = '主角借机凑近低声试探对方真实意图' WHERE row_id = 1;",
    insertNode: "禁止。",
    ddl: `CREATE TABLE options ( -- 选项表
  row_id INTEGER PRIMARY KEY, -- 行号
  option_1 TEXT NOT NULL, -- 选项一
  option_2 TEXT NOT NULL, -- 选项二
  option_3 TEXT NOT NULL, -- 选项三
  option_4 TEXT NOT NULL -- 选项四
);`
  },
  content: [
    [
      "row_id",
      "选项一",
      "选项二",
      "选项三",
      "选项四"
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
    entryName: "选项表",
    entryType: "constant",
    keywords: "",
    preventRecursion: true,
    injectionTemplate: "",
    extraIndexEnabled: false,
    extraIndexEntryName: "选项表-索引",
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
    },
    injectIntoWorldbook: false
  },
  orderNo: 7
};
