/**
 * 纪要表 — 默认表定义
 */
export const chronicleSheet = {
  uid: "sheet_3NoMc1wI",
  name: "纪要表",
  sourceData: {
    note: "轮次剧情日志，每轮交互结束后插入一条新记录（单次批量处理多轮时整合为一条）。\n\n【列定义】（0 基列号）\n- 列0: 时间跨度 time_span（必填，格式 YYYY-MM-DD HH:MM ~ YYYY-MM-DD HH:MM）\n- 列1: 地点 location（必填，由大到小简明描述）\n- 列2: 纪要 chronicle_text（必填，240-480字，第三方中立客观记录正文明确事实，去修辞对话与主观评论，开放收尾，禁止总结升华或过度解读）\n- 列3: 概览 summary（必填，≤30字，一句话概括本轮核心事件）\n- 列4: 编码索引 code_index（必填，唯一，AM0001 起四位递增，不可重号）",
    initNode: "故事初始化时插入首条记录（AM0001），记录开局事件。",
    deleteNode: "禁止。",
    updateNode: "禁止。",
    insertNode: "每轮交互结束后插入一条新记录；全部 5 列均须填写，编码索引按上一条递增。\nSQL示例: INSERT INTO chronicle (time_span, location, chronicle_text, summary, code_index) VALUES ('2026-03-15 09:00 ~ 2026-03-15 09:30', '老城区·老街茶馆', '本轮客观纪要正文...', '茶馆会面获取线索', 'AM0002');",
    ddl: `CREATE TABLE chronicle ( -- 纪要表
  row_id INTEGER PRIMARY KEY, -- 行号
  time_span TEXT NOT NULL CHECK(time_span GLOB '????-??-?? ??:?? ~ ????-??-?? ??:??'), -- 时间跨度
  location TEXT NOT NULL, -- 地点
  chronicle_text TEXT NOT NULL, -- 纪要
  summary TEXT, -- 概览
  code_index TEXT NOT NULL UNIQUE CHECK(code_index GLOB 'AM[0-9][0-9][0-9][0-9]') -- 编码索引
);`
  },
  content: [
    [
      "row_id",
      "时间跨度",
      "地点",
      "纪要",
      "概览",
      "编码索引"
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
    entryName: "纪要",
    entryType: "keyword",
    keywords: "编码索引",
    preventRecursion: true,
    injectionTemplate: "<记忆回溯>\n$1\n</记忆回溯>",
    extraIndexEnabled: true,
    extraIndexEntryName: "纪要索引",
    extraIndexColumns: [
      "编码索引",
      "时间跨度",
      "概览"
    ],
    extraIndexColumnModes: {
      "编码索引": "both",
      "时间跨度": "both",
      "概览": "index_only"
    },
    extraIndexInjectionTemplate: "<已发生的事件概览>\n$1\n</已发生的事件概览>",
    entryPlacement: {
      position: "at_depth_as_system",
      depth: 999,
      order: 10000
    },
    extraIndexPlacement: {
      position: "at_depth_as_system",
      depth: 1000,
      order: 10010
    },
    fixedEntryPlacement: {
      position: "at_depth_as_system",
      depth: 9999,
      order: 99987
    },
    fixedIndexPlacement: {
      position: "at_depth_as_system",
      depth: 9999,
      order: 99988
    }
  },
  orderNo: 6
};
