import { describe, expect, it } from 'vitest';
import {
  isHybridAlgoRecallTagColumn_ACU,
  HYBRID_ALGO_RECALL_COLUMN_NAME_ACU,
  HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU,
} from '../../../src/shared/models/hybrid-algo-mode-model';
import {
  inferGenericSalience_ACU,
  normalizeSalienceLevel_ACU,
  parseRecallTagText_ACU,
} from '../../../src/service/hybrid-algo-recall/recall-tag-parser';

describe('hybrid-algo-recall: recall-tag-parser & model helpers', () => {
  it('准确识别召回标签列的中文别名与 SQL 物理名', () => {
    expect(isHybridAlgoRecallTagColumn_ACU(HYBRID_ALGO_RECALL_COLUMN_NAME_ACU)).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU('召回锚点')).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU(undefined, HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU)).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU('  RECALL_TAGS  ')).toBe(true);
    expect(isHybridAlgoRecallTagColumn_ACU('概览', 'summary')).toBe(false);
    expect(isHybridAlgoRecallTagColumn_ACU(null, undefined)).toBe(false);
  });

  it('解析标准紧凑格式召回标签（实体含别名、概念、重要度、伏笔）', () => {
    const parsed = parseRecallTagText_ACU(
      '实体:林建国(老林,林叔),旧诊所 | 概念:伤病救治,医疗补给 | 重要度:high | 伏笔:药箱下落',
    );
    expect(parsed.hasStructuredFormat).toBe(true);
    expect(parsed.entities).toEqual([
      { canonical: '林建国', aliases: ['老林', '林叔'] },
      { canonical: '旧诊所', aliases: [] },
    ]);
    expect(parsed.concepts).toEqual(['伤病救治', '医疗补给']);
    expect(parsed.salience).toBe('high');
    expect(parsed.openHooks).toEqual(['药箱下落']);
    expect(parsed.freeTerms).toEqual([]);
  });

  it('强容错兼容全角分隔符、乱序字段、中英文键名与占位空值', () => {
    const parsed = parseRecallTagText_ACU(
      '伏笔：无 ｜ 重要度：里程碑 ｜ 主题：背叛猜忌、秘密真相 ｜ 人物：周明哲（老周、周队长），红杉营地',
    );
    expect(parsed.hasStructuredFormat).toBe(true);
    expect(parsed.salience).toBe('milestone');
    expect(parsed.openHooks).toEqual([]);
    expect(parsed.concepts).toEqual(['背叛猜忌', '秘密真相']);
    expect(parsed.entities).toEqual([
      { canonical: '周明哲', aliases: ['老周', '周队长'] },
      { canonical: '红杉营地', aliases: [] },
    ]);
  });

  it('缺字段、空值、异常输入与弱模型自由文本时永不抛错并优雅降级', () => {
    expect(parseRecallTagText_ACU('')).toEqual({
      entities: [],
      concepts: [],
      salience: null,
      openHooks: [],
      freeTerms: [],
      hasStructuredFormat: false,
    });
    expect(parseRecallTagText_ACU(null)).toMatchObject({ hasStructuredFormat: false, entities: [] });
    expect(parseRecallTagText_ACU(undefined)).toMatchObject({ hasStructuredFormat: false, entities: [] });
    expect(parseRecallTagText_ACU('无')).toMatchObject({ hasStructuredFormat: false, freeTerms: [] });

    const freeText = parseRecallTagText_ACU('北货运站 密钥卡 KEY-07B 韩烈 战利品');
    expect(freeText.hasStructuredFormat).toBe(false);
    expect(freeText.entities).toEqual([]);
    expect(freeText.freeTerms).toEqual(['北货运站', '密钥卡', 'KEY-07B', '韩烈', '战利品']);
  });

  it('支持多格式显著度归一化与跨题材通用显著度兜底推断', () => {
    expect(normalizeSalienceLevel_ACU('milestone')).toBe('milestone');
    expect(normalizeSalienceLevel_ACU('高')).toBe('high');
    expect(normalizeSalienceLevel_ACU('一般')).toBe('normal');
    expect(normalizeSalienceLevel_ACU('日常')).toBe('low');
    expect(normalizeSalienceLevel_ACU('unknown_token')).toBeNull();

    expect(inferGenericSalience_ACU('大长老阴谋败露，沈砚青揭晓身世真相大白')).toBe('milestone');
    expect(inferGenericSalience_ACU('守卫在暗道遭到刺客伏击身受重伤')).toBe('high');
    expect(inferGenericSalience_ACU('众人傍晚喝茶闲聊，平静度过无事发生')).toBe('low');
    expect(inferGenericSalience_ACU('商队抵达城门登记入城文书')).toBe('normal');
  });

  it('向后兼容解析 v3 一次性静态扩展字段：[主]/[次] 实体焦点标注与暗指，保持静态伏笔语义且不再解析线索线字段', () => {
    const parsed = parseRecallTagText_ACU(
      '实体:林建国(老林)[主],白鸦[次],主:旧诊所,辅:红杉营地 | 概念:伤病救治 | 重要度:milestone | 伏笔:失窃药箱 | 暗指:内鬼猜忌,信任裂痕',
    );
    expect(parsed.hasStructuredFormat).toBe(true);
    expect(parsed.entities).toEqual([
      { canonical: '林建国', aliases: ['老林'], role: 'focal' },
      { canonical: '白鸦', aliases: [], role: 'secondary' },
      { canonical: '旧诊所', aliases: [], role: 'focal' },
      { canonical: '红杉营地', aliases: [], role: 'secondary' },
    ]);
    expect(parsed.subtextCues).toEqual(['内鬼猜忌', '信任裂痕']);
    expect(parsed.openHooks).toEqual(['失窃药箱']);
    expect((parsed as Record<string, unknown>).arcThreads).toBeUndefined();

    const altKeys = parseRecallTagText_ACU(
      '实体:顾长明【主】 | 伏笔:密道钥匙 | 潜台词:忠心护主',
    );
    expect(altKeys.entities).toEqual([
      { canonical: '顾长明', aliases: [], role: 'focal' },
    ]);
    expect(altKeys.subtextCues).toEqual(['忠心护主']);
    expect(altKeys.openHooks).toEqual(['密道钥匙']);
  });

  it('顶层切分具备括号感知，括号内部的 | 与 ； 不会劈断实体别名', () => {
    const parsed = parseRecallTagText_ACU(
      '实体:林建国(老林|林叔),旧诊所（老医馆；北巷诊所） | 概念:伤病救治 | 重要度:high',
    );
    expect(parsed.hasStructuredFormat).toBe(true);
    expect(parsed.entities).toEqual([
      { canonical: '林建国', aliases: ['老林', '林叔'] },
      { canonical: '旧诊所', aliases: ['老医馆', '北巷诊所'] },
    ]);
    expect(parsed.concepts).toEqual(['伤病救治']);
    expect(parsed.salience).toBe('high');
    expect(parsed.freeTerms).toEqual([]);
  });

  it('行尾未闭合括号遇到换行符时重置深度，不吞掉下一行结构化字段', () => {
    const parsed = parseRecallTagText_ACU(
      '实体:林建国(老林\n概念:伤病救治 | 重要度:milestone',
    );
    expect(parsed.hasStructuredFormat).toBe(true);
    expect(parsed.concepts).toEqual(['伤病救治']);
    expect(parsed.salience).toBe('milestone');
  });
});
