import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  currentChatFileIdentifier: 'chat-hybrid-1',
  currentIsolationKey: 'iso-a',
  isHybridAlgoEnabled: true,
  lastDiagnostic: null as any,
}));

vi.mock('../../../../src/service/runtime/state-manager', () => ({
  get currentChatFileIdentifier_ACU() {
    return mocks.currentChatFileIdentifier;
  },
  getCurrentIsolationKey_ACU: () => mocks.currentIsolationKey,
}));

vi.mock('../../../../src/service/fill-mode/fill-mode-gate', () => ({
  isHybridAlgoRecallEnabledForCurrentChat_ACU: () => mocks.isHybridAlgoEnabled,
}));

vi.mock('../../../../src/service/hybrid-algo-recall/runtime', () => ({
  getLastHybridAlgoRecallDiagnostic_ACU: () => mocks.lastDiagnostic,
}));

import {
  renderAgentStoryOverview_ACU,
  resolveAgentRecallCodesForCurrentChat_ACU,
} from '../../../../src/service/continuation/agent/agent-placeholder-resolver';

const chronicleTableData = {
  sheet_chronicle: {
    name: '纪要表',
    content: [
      ['编码索引', '概览', '纪要'],
      ['AM0001', '第一轮概览', '第一轮完整纪要细节'],
      ['AM0002', '第二轮概览', '第二轮完整纪要细节'],
      ['AM0003', '第三轮概览', '第三轮完整纪要细节'],
    ],
  },
};

describe('智能续写 $STORY_OVERVIEW 复用 hybrid_algo 算法召回结果', () => {
  beforeEach(() => {
    mocks.currentChatFileIdentifier = 'chat-hybrid-1';
    mocks.currentIsolationKey = 'iso-a';
    mocks.isHybridAlgoEnabled = true;
    mocks.lastDiagnostic = {
      timestamp: Date.now(),
      mode: 'normal',
      belowThreshold: false,
      totalRowCount: 3,
      selectedCount: 2,
      elapsedMs: 12,
      chatFileIdentifier: 'chat-hybrid-1',
      isolationKey: 'iso-a',
      selectedIndexCodes: ['am0001', 'AM0003', 'AM0001'],
      selectedRowIds: ['1', '3'],
      recentFixedRowIds: [],
      rankedRowIds: ['1', '3'],
      topCandidates: [],
    };
  });

  it('hybrid_algo 模式下用户楼无 AM 码且聊天+隔离键匹配时，回退复用诊断快照中的 selectedIndexCodes 并展开纪要全文', () => {
    const chat = [
      { is_user: false, mes: '开场白' },
      { is_user: true, mes: '普通用户输入，没有剧情推进召回标签' },
    ];

    const codes = resolveAgentRecallCodesForCurrentChat_ACU(chat);
    expect(codes).toEqual(['AM0001', 'AM0003']);

    const overview = renderAgentStoryOverview_ACU({ tableData: chronicleTableData, recallCodes: codes });
    expect(overview).toContain('- AM0001｜【纪要全文】第一轮完整纪要细节');
    expect(overview).toContain('- AM0002｜第二轮概览');
    expect(overview).toContain('- AM0003｜【纪要全文】第三轮完整纪要细节');
  });

  it('用户楼已存在 AM 码时优先使用用户楼召回码，不覆盖为诊断快照', () => {
    const chat = [
      { is_user: true, mes: '用户输入\n<recall>AM0002</recall>' },
    ];

    expect(resolveAgentRecallCodesForCurrentChat_ACU(chat)).toEqual(['AM0002']);
  });

  it('非 hybrid_algo 模式时不误复用算法召回诊断快照', () => {
    mocks.isHybridAlgoEnabled = false;
    const chat = [{ is_user: true, mes: '没有 AM 码的用户输入' }];

    expect(resolveAgentRecallCodesForCurrentChat_ACU(chat)).toEqual([]);
  });

  it('跨聊天或跨隔离标识时严格隔离，不跨聊串数据', () => {
    const chat = [{ is_user: true, mes: '没有 AM 码的用户输入' }];

    mocks.currentChatFileIdentifier = 'chat-other-2';
    expect(resolveAgentRecallCodesForCurrentChat_ACU(chat)).toEqual([]);

    mocks.currentChatFileIdentifier = 'chat-hybrid-1';
    mocks.currentIsolationKey = 'iso-b';
    expect(resolveAgentRecallCodesForCurrentChat_ACU(chat)).toEqual([]);

    // 当前聊天标识为空时 fail-closed，不复用空标识诊断
    mocks.currentChatFileIdentifier = '';
    mocks.lastDiagnostic.chatFileIdentifier = '';
    mocks.lastDiagnostic.isolationKey = '';
    mocks.currentIsolationKey = '';
    expect(resolveAgentRecallCodesForCurrentChat_ACU(chat)).toEqual([]);
  });
});
