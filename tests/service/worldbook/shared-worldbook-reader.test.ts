/**
 * tests/service/worldbook/shared-worldbook-reader.test.ts
 * 脱离 plotSettings / plot abortController 的公共世界书与纪要索引读取器单元测试
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockState,
  mockGetCharBinding,
  mockGetChatArray,
  mockGetCharId,
  mockBuildCombined,
  mockGetEntriesStrict,
  mockCreateStrictError,
  mockGetIsolationPrefix,
  mockIsEntryBlocked,
  mockLogDebug,
  mockLogWarn,
} = vi.hoisted(() => ({
  mockState: {
    chatId: 'chat-shared-1',
    isolationKey: '',
    abortController: null as AbortController | null,
  },
  mockGetCharBinding: vi.fn(async () => ({
    primary: 'CharBookPrimary',
    additional: ['CharBookExtra'],
    orderedNames: ['CharBookPrimary', 'CharBookExtra'],
    apiSource: 'getCharWorldbookNames' as const,
  })),
  mockGetChatArray: vi.fn(() => [] as any[]),
  mockGetCharId: vi.fn(() => 'char-42'),
  mockBuildCombined: vi.fn(async (_options: any) => 'COMBINED'),
  mockGetEntriesStrict: vi.fn(async (_bookNames: string[], _options: any) => ({
    status: 'success',
    source: 'shared_worldbook_reader',
    validationPolicy: 'trusted_direct',
    runId: 'run-1',
    entriesByBook: {} as Record<string, any[]>,
    invalidBookNames: [] as string[],
    failedBookNames: [] as string[],
    failedBooks: [] as any[],
    staleBookNames: [] as string[],
  })),
  mockCreateStrictError: vi.fn((result: any) => Object.assign(new Error(`StrictLorebookRead:${result.status}`), {
    name: 'StrictLorebookReadError_ACU',
    status: result.status,
  })),
  mockGetIsolationPrefix: vi.fn(() => ''),
  mockIsEntryBlocked: vi.fn((entry: any) => Boolean(entry?.blocked)),
  mockLogDebug: vi.fn(),
  mockLogWarn: vi.fn(),
}));

vi.mock('../../../src/data/gateways/character-gateway', () => ({
  getCurrentCharacterWorldbookBinding_ACU: mockGetCharBinding,
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: mockGetChatArray,
}));

vi.mock('../../../src/data/gateways/host-state-gateway', () => ({
  getCurrentCharacterId_ACU: mockGetCharId,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentChatFileIdentifier_ACU() { return mockState.chatId; },
  get abortController_ACU() { return mockState.abortController; },
  getCurrentIsolationKey_ACU: () => mockState.isolationKey,
}));

vi.mock('../../../src/service/worldbook/injection-engine', () => ({
  getIsolationPrefix_ACU: mockGetIsolationPrefix,
}));

vi.mock('../../../src/service/worldbook/pipeline', () => ({
  buildCombinedWorldbookContentByStrategy_ACU: mockBuildCombined,
  getLorebookEntriesStrict_ACU: mockGetEntriesStrict,
  createStrictLorebookReadError_ACU: mockCreateStrictError,
}));

vi.mock('../../../src/shared/utils', () => ({
  isEntryBlocked_ACU: mockIsEntryBlocked,
  logDebug_ACU: mockLogDebug,
  logWarn_ACU: mockLogWarn,
}));

import {
  normalizeSharedWorldbookConfig_ACU,
  readSharedSummaryIndexContent_ACU,
  readSharedWorldbookContent_ACU,
} from '../../../src/service/worldbook/shared-worldbook-reader';

beforeEach(() => {
  vi.clearAllMocks();
  mockState.chatId = 'chat-shared-1';
  mockState.isolationKey = '';
  mockState.abortController = null;
  mockGetCharId.mockReturnValue('char-42');
  mockGetIsolationPrefix.mockReturnValue('');
  mockGetChatArray.mockReturnValue([]);
  mockGetCharBinding.mockResolvedValue({
    primary: 'CharBookPrimary',
    additional: ['CharBookExtra'],
    orderedNames: ['CharBookPrimary', 'CharBookExtra'],
    apiSource: 'getCharWorldbookNames',
  });
  mockBuildCombined.mockResolvedValue('COMBINED');
  mockGetEntriesStrict.mockResolvedValue({
    status: 'success',
    source: 'shared_worldbook_reader',
    validationPolicy: 'trusted_direct',
    runId: 'run-1',
    entriesByBook: {},
    invalidBookNames: [],
    failedBookNames: [],
    failedBooks: [],
    staleBookNames: [],
  });
});

describe('shared-worldbook-reader', () => {
  it('normalizeSharedWorldbookConfig_ACU 规范化默认值、去重与空白项过滤', () => {
    expect(normalizeSharedWorldbookConfig_ACU(null)).toEqual({ source: 'character', manualSelection: [] });
    expect(normalizeSharedWorldbookConfig_ACU([])).toEqual({ source: 'character', manualSelection: [] });
    expect(normalizeSharedWorldbookConfig_ACU({
      source: 'manual',
      manualSelection: ['BookA', '  ', '', 'BookA', 'BookB', 123, null],
    })).toEqual({
      source: 'manual',
      manualSelection: ['BookA', 'BookB'],
    });
    expect(normalizeSharedWorldbookConfig_ACU({
      source: 'unknown',
      manualSelection: ['BookA'],
    })).toEqual({
      source: 'character',
      manualSelection: ['BookA'],
    });
  });

  it('readSharedWorldbookContent_ACU 固定使用 live 视图并过滤大纲、纪要索引及被屏蔽的非数据库条目', async () => {
    mockGetChatArray.mockReturnValue([
      { is_user: true, mes: '旧消息1' },
      { is_user: false, mes: '占位消息', _qrf_plot_pending_placeholder: true },
      { is_user: false, mes: '最近AI' },
    ]);

    const out = await readSharedWorldbookContent_ACU({
      source: 'manual',
      manualSelection: ['BookA', '   ', 'BookA', 'BookB'],
      userMessage: '当前输入',
      contextTurnCount: 2,
    });

    expect(out).toBe('COMBINED');
    expect(mockGetCharBinding).not.toHaveBeenCalled();
    expect(mockBuildCombined).toHaveBeenCalledTimes(1);

    const callOptions = mockBuildCombined.mock.calls[0][0];
    expect(callOptions.bookNames).toEqual(['BookA', 'BookB']);
    expect(callOptions.entryStateView).toBe('live');
    expect(callOptions.includeConstantEntriesInBaseScan).toBe(true);
    expect(callOptions.baseScanText).toContain('旧消息1');
    expect(callOptions.baseScanText).toContain('最近AI');
    expect(callOptions.baseScanText).toContain('当前输入');
    expect(callOptions.baseScanText).not.toContain('占位消息');

    const includeEntry = callOptions.includeEntry as (entry: any) => boolean;
    expect(includeEntry({ normalizedComment: 'TavernDB-ACU-OutlineTable', blocked: false })).toBe(false);
    expect(includeEntry({ normalizedComment: 'TavernDB-ACU-CustomExport-纪要索引', blocked: false })).toBe(false);
    expect(includeEntry({ normalizedComment: '普通设定', blocked: true })).toBe(false);
    expect(includeEntry({ normalizedComment: '普通设定', blocked: false })).toBe(true);
    // 数据库生成条目（非大纲/纪要索引）不受普通屏蔽拦截影响
    expect(includeEntry({ normalizedComment: '总结条目-1', blocked: true })).toBe(true);
    expect(includeEntry({ normalizedComment: '小总结条目-2', blocked: true })).toBe(true);
    expect(includeEntry({ normalizedComment: '重要人物条目-3', blocked: true })).toBe(true);
    expect(includeEntry({ normalizedComment: 'TavernDB-ACU-ReadableDataTable', blocked: true })).toBe(true);
  });

  it('剧情 abortController_ACU 已处于中止态时，共享读取仍正常解析角色世界书', async () => {
    const plotAbort = new AbortController();
    plotAbort.abort(new Error('TaskAbortedByUser'));
    mockState.abortController = plotAbort;

    mockGetEntriesStrict.mockResolvedValue({
      status: 'success',
      source: 'shared_worldbook_reader',
      validationPolicy: 'trusted_direct',
      runId: 'run-abort',
      entriesByBook: {
        CharBookPrimary: [
          { comment: 'TavernDB-ACU-CustomExport-纪要索引', content: '<已发生的事件概览>\n核心纪要内容\n</已发生的事件概览>', enabled: true },
        ],
      },
      invalidBookNames: [],
      failedBookNames: [],
      failedBooks: [],
      staleBookNames: [],
    });

    const wb = await readSharedWorldbookContent_ACU({ source: 'character', userMessage: '测试' });
    const summary = await readSharedSummaryIndexContent_ACU();

    expect(wb).toBe('COMBINED');
    expect(summary).toBe('核心纪要内容');
    expect(mockBuildCombined.mock.calls[0][0].bookNames).toEqual(['CharBookPrimary', 'CharBookExtra']);
  });

  it('readSharedSummaryIndexContent_ACU manual 模式启用 isolate_stale 并在存在过期书时记录告警，非 success 抛结构化错误', async () => {
    mockGetIsolationPrefix.mockReturnValue('ACU-[iso]-');
    mockGetEntriesStrict.mockResolvedValueOnce({
      status: 'success',
      source: 'shared_worldbook_reader',
      validationPolicy: 'validate_list',
      runId: 'run-stale',
      entriesByBook: {
        ValidBook: [
          { comment: 'ACU-[iso]-TavernDB-ACU-CustomExport-纪要索引', content: '<已发生的事件概览><已发生的事件概览>双层外壳内容</已发生的事件概览></已发生的事件概览>', enabled: false },
        ],
      },
      invalidBookNames: [],
      failedBookNames: [],
      failedBooks: [],
      staleBookNames: ['MissingBook'],
    });

    const content = await readSharedSummaryIndexContent_ACU({
      source: 'manual',
      manualSelection: ['ValidBook', '', 'ValidBook', 'MissingBook'],
    });

    expect(mockGetEntriesStrict).toHaveBeenCalledWith(
      ['ValidBook', 'MissingBook'],
      expect.objectContaining({
        source: 'shared_worldbook_reader',
        validationPolicy: 'validate_list',
        notFoundPolicy: 'isolate_stale',
      }),
    );
    expect(content).toBe('双层外壳内容');
    expect(mockLogWarn).toHaveBeenCalledWith(
      expect.stringContaining('已忽略不存在的世界书'),
      ['MissingBook'],
    );

    mockGetEntriesStrict.mockResolvedValueOnce({
      status: 'read_failed',
      source: 'shared_worldbook_reader',
      validationPolicy: 'validate_list',
      runId: 'run-fail',
      entriesByBook: {},
      invalidBookNames: [],
      failedBookNames: ['ValidBook'],
      failedBooks: [{ bookName: 'ValidBook', errorCategory: 'unknown' }],
      staleBookNames: [],
    });

    await expect(readSharedSummaryIndexContent_ACU({
      source: 'manual',
      manualSelection: ['ValidBook'],
    })).rejects.toThrow('StrictLorebookRead:read_failed');
  });

  it('manualSelection 为空时直接返回空串/null 且不发起读取', async () => {
    expect(await readSharedWorldbookContent_ACU({
      source: 'manual',
      manualSelection: ['  ', ''],
      userMessage: '测试',
    })).toBe('');
    expect(await readSharedSummaryIndexContent_ACU({
      source: 'manual',
      manualSelection: [''],
    })).toBeNull();
    expect(mockBuildCombined).not.toHaveBeenCalled();
    expect(mockGetEntriesStrict).not.toHaveBeenCalled();
  });

  it('M5：readSharedWorldbookContent_ACU 同样走 strict 路径，报告 staleBookNames 并在读取失败时抛出结构化错误', async () => {
    mockGetEntriesStrict.mockResolvedValueOnce({
      status: 'success',
      source: 'shared_worldbook_reader',
      validationPolicy: 'validate_list',
      runId: 'run-stale-1',
      entriesByBook: { ValidBook: [{ uid: 1, content: 'ok' }] },
      invalidBookNames: [],
      failedBookNames: [],
      failedBooks: [],
      staleBookNames: ['DeletedBook'],
    });

    await readSharedWorldbookContent_ACU({
      source: 'manual',
      manualSelection: ['ValidBook', 'DeletedBook'],
      userMessage: '测试 $1 strict',
    });

    expect(mockGetEntriesStrict).toHaveBeenCalledWith(
      ['ValidBook', 'DeletedBook'],
      expect.objectContaining({
        source: 'shared_worldbook_reader',
        validationPolicy: 'validate_list',
        notFoundPolicy: 'isolate_stale',
      }),
    );
    expect(mockLogWarn).toHaveBeenCalledWith(
      expect.stringContaining('已忽略不存在的世界书'),
      ['DeletedBook'],
    );
    expect(mockBuildCombined).toHaveBeenCalledWith(expect.objectContaining({
      entriesByBook: { ValidBook: [{ uid: 1, content: 'ok' }] },
    }));

    mockGetEntriesStrict.mockResolvedValueOnce({
      status: 'read_failed',
      source: 'shared_worldbook_reader',
      validationPolicy: 'validate_list',
      runId: 'run-fail-1',
      entriesByBook: {},
      invalidBookNames: [],
      failedBookNames: ['ValidBook'],
      failedBooks: [{ bookName: 'ValidBook', errorCategory: 'unknown' }],
      staleBookNames: [],
    });

    await expect(readSharedWorldbookContent_ACU({
      source: 'manual',
      manualSelection: ['ValidBook'],
      userMessage: '测试失败抛错',
    })).rejects.toThrow('StrictLorebookRead:read_failed');
  });
});
