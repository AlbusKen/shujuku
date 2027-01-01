import { describe, expect, it } from 'vitest';
import { protectProgramChronicles_ACU, validateProgramChronicles_ACU } from '../../../src/service/zero-layer/program-chronicles';

const record = { batchId: 'b1', anchorTurnId: null, rowId: '2', sheetKey: 'sheet_log',
  row: { indexCode: 'AM0002', timeSpan: '清晨', summary: '重建', chronicleText: '重建旧营地',
    participants: ['向南', '林野'], recallTags: '人物:向南,林野 | 主题:重建' } };
const header = ['row_id', '概要', '纪要正文', '时间', '参与人', '编号', 'recall_tags'];
const expected = ['2', '重建', '重建旧营地', '清晨', '向南、林野', 'AM0002', record.row.recallTags];
const data = (rows: string[][]) => ({ mate: {}, sheet_log: { name: '纪要表', content: [header, ...rows] } } as any);

describe('程序纪要共享保护', () => {
  it('未启用分支直接返回原引用', () => {
    const input = data([]);
    expect(protectProgramChronicles_ACU(input)).toBe(input);
  });
  it('恢复程序行，保留其他 AI 行，重复合并幂等且不写原表', () => {
    const ai = ['3', 'AI', '补建', '夜间', '林野', 'AM0003', '主题:重建'];
    const input = data([['2', '被覆盖', '', '', '', 'AM0002', ''], ai]);
    const merged = protectProgramChronicles_ACU(input, [record]);
    expect(merged.sheet_log.content).toEqual([header, expected, ai]);
    expect(input.sheet_log.content[1][1]).toBe('被覆盖');
    expect(protectProgramChronicles_ACU(merged, [record])).toEqual(merged);
    expect(protectProgramChronicles_ACU(data([]), [record]).sheet_log.content).toEqual([header, expected]);
  });
  it('冲突行和损坏记录 fail closed', () => {
    expect(() => protectProgramChronicles_ACU(data([['2', '', '', '', '', 'AM0003']]), [record])).toThrow(/冲突/);
    expect(() => validateProgramChronicles_ACU([record, record], new Set())).toThrow(/程序纪要/);
    expect(() => validateProgramChronicles_ACU(null as any, new Set())).toThrow(/程序纪要/);
  });
});
