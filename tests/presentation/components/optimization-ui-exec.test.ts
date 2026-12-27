/**
 * tests/presentation/components/optimization-ui-exec.test.ts
 * 验证手动确认流程 executeContentOptimizationWithConfirm_ACU 正确透传 mode 到 performContentOptimization_ACU 与 replaceChatMessage_ACU
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  settings: {
    contentOptimizationSettings: {
      enabled: true,
      autoOptimize: true,
      rewriteMode: 'rewrite',
      seamlessMode: false,
      autoApply: false,
      showDiff: true,
      minLength: 5,
      loopCount: 1,
      extractTags: '',
      extractRules: [],
      excludeTags: '',
      excludeRules: [],
    },
  } as any,
  chat: [
    { is_user: true, mes: '用户发言' },
    { is_user: false, mes: '这是一段需要手动确认重写的正文内容。', message_id: 1 },
  ] as any[],
  performOptimization: vi.fn(),
  replaceChatMessage: vi.fn(async () => true),
  showDiffDialogForLoop: vi.fn(),
  showToastr: vi.fn(),
  abortRequested: false,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: h.settings,
  currentChatFileIdentifier_ACU: 'chat-exec-test',
}));

vi.mock('../../../src/service/chat/chat-service', () => ({
  getChatArray_ACU: () => h.chat,
  saveChatToHost_ACU: vi.fn(async () => undefined),
  setChatMessages_ACU: vi.fn(async () => true),
  emitMessageUpdated_ACU: vi.fn(async () => undefined),
  replaceChatMessage_ACU: (...args: any[]) => h.replaceChatMessage(...args),
  getOriginalContent_ACU: vi.fn(() => '这是一段需要手动确认重写的正文内容。'),
}));

vi.mock('../../../src/service/optimization/content-optimization', () => ({
  performContentOptimization_ACU: (...args: any[]) => h.performOptimization(...args),
  setLastOptimizationBase_ACU: vi.fn(),
  getLastOptimizationBase_ACU: vi.fn(() => null),
  cancelContentOptimization_ACU: vi.fn(),
  ensureOptimizationNotCancelled_ACU: vi.fn(),
  optimizationProgressToast_ACU: null,
  _set_optimizationProgressToast_ACU: vi.fn(),
  _set_contentOptimizationAbortRequested_ACU: (v: boolean) => { h.abortRequested = v; },
  get contentOptimizationAbortRequested_ACU() { return h.abortRequested; },
}));

vi.mock('../../../src/service/runtime/helpers-remaining', () => ({
  applyContextTagFilters_ACU: (content: string) => content,
}));

vi.mock('../../../src/presentation/components/optimization-ui/optimization-ui-overlay', () => ({
  showOptimizationOverlay_ACU: vi.fn(),
  hideOptimizationOverlay_ACU: vi.fn(),
  showOptimizationProgressToast_ACU: vi.fn(),
  hideOptimizationProgressToast_ACU: vi.fn(),
}));

vi.mock('../../../src/presentation/components/optimization-ui/optimization-ui-diff', () => ({
  showOptimizationDiffDialogForLoop_ACU: (...args: any[]) => h.showDiffDialogForLoop(...args),
  showOptimizationDiff_ACU: vi.fn(),
}));

vi.mock('../../../src/presentation/theme/toast', () => ({
  showToastr_ACU: (...args: any[]) => h.showToastr(...args),
}));

import { executeContentOptimization_ACU } from '../../../src/presentation/components/optimization-ui/optimization-ui-exec';

describe('executeContentOptimization_ACU / executeContentOptimizationWithConfirm_ACU', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.abortRequested = false;
    h.settings.contentOptimizationSettings = {
      enabled: true,
      autoOptimize: true,
      rewriteMode: 'rewrite',
      seamlessMode: false,
      autoApply: false,
      showDiff: true,
      minLength: 5,
      loopCount: 2,
      extractTags: '',
      extractRules: [],
      excludeTags: '',
      excludeRules: [],
    };
  });

  it('[P1-3] 手动确认模式完整透传 rewriteMode 到 performContentOptimization_ACU 与 replaceChatMessage_ACU', async () => {
    h.performOptimization.mockResolvedValueOnce({
      success: true,
      mode: 'rewrite',
      optimizations: [{ type: 'rewrite', original: '原正文', plan: '重写', optimized: '重写后的正文' }],
      summary: '已完成全文重写',
      optimizedContent: '重写后的正文',
    });
    h.showDiffDialogForLoop.mockImplementationOnce((_idx: number, _payload: any, onAction: (action: string) => Promise<void>) => {
      void onAction('apply');
    });

    const ok = await executeContentOptimization_ACU(1);
    expect(ok).toBe(true);
    expect(h.performOptimization).toHaveBeenCalledWith(
      '这是一段需要手动确认重写的正文内容。',
      expect.objectContaining({ mode: 'rewrite', currentLoop: 1, userMessage: '用户发言' }),
    );
    expect(h.replaceChatMessage).toHaveBeenCalledWith(
      1,
      '重写后的正文',
      expect.objectContaining({
        originalContent: '这是一段需要手动确认重写的正文内容。',
        mode: 'rewrite',
      }),
    );
  });

  it('autoOptimize=false 时 executeContentOptimization_ACU 跳过自动执行', async () => {
    h.settings.contentOptimizationSettings.autoOptimize = false;
    const ok = await executeContentOptimization_ACU(1);
    expect(ok).toBe(false);
    expect(h.performOptimization).not.toHaveBeenCalled();
  });

  it('independentModules 损坏时即使历史 contentOptimizationSettings.enabled=true 也不执行（fail-closed）', async () => {
    h.settings.contentOptimizationSettings.enabled = true;
    h.settings.independentModules = { schemaVersion: 99, enabled: 'broken' };
    try {
      const ok = await executeContentOptimization_ACU(1);
      expect(ok).toBe(false);
      expect(h.performOptimization).not.toHaveBeenCalled();
    } finally {
      delete h.settings.independentModules;
    }
  });
});
