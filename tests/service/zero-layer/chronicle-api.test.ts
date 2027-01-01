import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as carrier from '../../../src/service/zero-layer/carrier-context';
import * as mode from '../../../src/service/fill-mode/fill-mode-chat-record';
import * as table from '../../../src/service/zero-layer/table-state';
import { settings_ACU } from '../../../src/service/runtime/state-manager';
import { ZeroLayerError_ACU, type ZeroLayerEnvelope_ACU } from '../../../src/service/zero-layer/model';
import { ZeroLayerSession_ACU } from '../../../src/service/zero-layer/session';
import { ZeroLayerStore_ACU } from '../../../src/service/zero-layer/store';
import { getLastHybridAlgoRecallDiagnostic_ACU } from '../../../src/service/hybrid-algo-recall/runtime';
import { getZeroLayerPromptContext_ACU } from '../../../src/service/zero-layer/request-context';
import { createZeroLayerExitApi_ACU } from '../../../src/presentation/bootstrap/api-groups/zero-layer-api';
import { registerZeroLayerPromptInputTransform_ACU, clearZeroLayerPromptInputTransformsForTest_ACU } from '../../../src/service/zero-layer/prompt-input-transform';

const { recallZeroLayerChronicles: recall } = createZeroLayerExitApi_ACU();
const originalSettings = settings_ACU.plotSettings;
const content = [
  ['row_id', '编码索引', '概览', '纪要', '参与人', '召回标签'],
  ['1', 'AM0001', '北门', '北门守卫换班', '老林、阿青，阿青, 老陶', '人物:老林 | 主题:守卫'],
  ['2', 'AM0002', '水井', '不在场的秘密', '老林子', '人物:老林 | 主题:水井'],
  ['3', 'AM0003', '诊所', '寻找药品', '阿青,老林', '人物:阿青 | 主题:药品'],
];
const query = '寻找药品';
let envelope: ZeroLayerEnvelope_ACU;
let rows: string[][];

beforeEach(() => {
  settings_ACU.plotSettings = { ...originalSettings, contextTurnCount: 2 };
  rows = structuredClone(content);
  envelope = {
    schemaVersion: 1, sessionId: 's', carrierId: 'c', carrierSwipeId: 0, scope: { chatId: 'chat', characterKey: 'card' },
    activationFingerprint: 'f', activationMessageCount: 1, seedBody: '开场', apiPresetName: 'preset', enabled: true,
    activeBranchId: 'b', revision: 3, branches: [{ branchId: 'b', headTurnId: 't2' }],
    turns: [1, 2].map(n => ({ turnId: `t${n}`, attemptId: `a${n}`, branchId: 'b', parentTurnId: n === 1 ? null : 't1',
      phase: 'published', input: `行动${n}`, body: n === 1 ? '北门换班' : '前往诊所', createdAt: n, updatedAt: n,
      requiredEffects: [], effectReceipts: [], errorCode: null,
      userFloor: { floorId: `u${n}`, role: 'user', data: {} }, assistantFloor: { floorId: `f${n}`, role: 'assistant', data: {} } })),
  };
  vi.spyOn(ZeroLayerStore_ACU.prototype, 'read').mockResolvedValue(envelope);
  vi.spyOn(carrier, 'readZeroLayerCarrier_ACU').mockReturnValue(envelope);
  vi.spyOn(carrier, 'captureZeroLayerCarrier_ACU').mockReturnValue({ chat: [{ mes: '开场' }] } as any);
  vi.spyOn(carrier, 'assertZeroLayerCarrier_ACU').mockReturnValue(undefined);
  vi.spyOn(mode, 'resolveCurrentChatFillMode_ACU').mockReturnValue({ mode: 'hybrid_algo', recordStatus: 'recorded',
    preferences: { preferences: { hybridAlgo: { resultCount: 2, recentFixedCount: 0 } } } } as any);
  vi.spyOn(table, 'captureZeroLayerTableInput_ACU').mockImplementation(() => ({ storageMode: 'native',
    tableData: { mate: {}, sheet_test: { name: '纪要表', uid: 'sheet_test', sourceData: {}, exportConfig: {},
      updateConfig: {}, orderNo: 1, content: structuredClone(rows) } } } as any));
});
afterEach(() => {
  settings_ACU.plotSettings = originalSettings;
  clearZeroLayerPromptInputTransformsForTest_ACU();
  vi.restoreAllMocks();
});

describe('公开零层纪要召回', () => {
  it('与主回合捕获使用相同投影和选中行，不覆盖主回合诊断', async () => {
    const transform = vi.fn(({ raw }) => `投影${raw}`);
    registerZeroLayerPromptInputTransform_ACU(transform);
    const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
    const invocation = await session.beginConcurrentCapture(query, { dbAssist: { hybridRecallCount: 2 } });
    const request = { messages: [{ role: 'user', content: invocation.quietPrompt }] };
    session.bindPrompt({ chat: request.messages });
    session.bindSettings(request);
    const text = getZeroLayerPromptContext_ACU(request)?.hybridAlgoRecallPrompts?.[0].content;
    expect(text).toContain('AM');
    const diagnostic = getLastHybridAlgoRecallDiagnostic_ACU();
    session.invalidate();
    transform.mockClear();
    const result = await recall({ query, count: 2 });
    expect(result.ok && result.value.text).toBe(text);
    expect(result.ok && result.value.rows.map(row => row.indexCode)).toEqual(text!.match(/AM\d+/g));
    expect(transform).toHaveBeenCalledWith(expect.objectContaining({ phase: 'history', turnId: 't1' }));
    await recall({ query: '另一次副请求', recentTurns: 0 });
    expect(getLastHybridAlgoRecallDiagnostic_ACU()).toEqual(diagnostic);
  });

  it('先按参与人精确过滤，再取近期窗口或全量，返回只有文本和行信息', async () => {
    const result = await recall({ query, participants: ['老林'], count: 30 });
    expect(result).toEqual({ ok: true, value: { text: expect.stringContaining('北门守卫'), rows: [
      { indexCode: 'AM0001', participants: ['老林', '阿青', '老陶'] },
      { indexCode: 'AM0003', participants: ['阿青', '老林'] },
    ] } });
    expect(result.ok && result.value.text).not.toContain('秘密');
    expect(await recall({ query, participants: ['旁观者'] })).toEqual({ ok: true, value: { text: '', rows: [] } });
    rows[0][4] = '人物';
    expect(await recall({ query, participants: ['老林'] })).toMatchObject({ ok: false, error: { code: 'participant-column-missing' } });
    expect((await recall({ query })).ok).toBe(true);
  });

  it('区分非法输入、非混合模式、非零层和损坏存档', async () => {
    expect(await recall({ query, participants: [] })).toMatchObject({ error: { code: 'invalid-query' } });
    vi.mocked(mode.resolveCurrentChatFillMode_ACU).mockReturnValue({ mode: 'llm' } as any);
    expect(await recall({ query })).toMatchObject({ error: { code: 'hybrid-mode-required' } });
    envelope.enabled = false;
    expect(await recall({ query })).toMatchObject({ error: { code: 'mode-disabled' } });
    vi.mocked(ZeroLayerStore_ACU.prototype.read).mockRejectedValue(new ZeroLayerError_ACU('corrupt-data', 'broken'));
    expect(await recall({ query })).toMatchObject({ error: { code: 'corrupt-data' } });
  });
});
