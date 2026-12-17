import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockLogDebug, mockLogWarn, mockLogError } = vi.hoisted(() => ({
  mockLogDebug: vi.fn(),
  mockLogWarn: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('../../src/shared/utils', () => ({
  logDebug_ACU: mockLogDebug,
  logWarn_ACU: mockLogWarn,
  logError_ACU: mockLogError,
}));

import { extractAutoFillErrorDetails_ACU, logAutoFillSkip_ACU } from '../../src/shared/trigger-diagnostics';
import { _resetForTesting, getAllLogs, setDebugLogEnabled, subscribe } from '../../src/shared/log-buffer';

describe('logAutoFillSkip_ACU', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('告警类 reason 对 [AutoFill] 不再被 Debug 短路，直接走 logWarn_ACU 且不记录正文', () => {
    logAutoFillSkip_ACU('ambiguous_generated_ai_message', {
      eventType: 'GENERATION_ENDED',
      messageId: 42,
      chatKey: 'chat-1',
      messageText: 'must never be logged',
    } as any);

    expect(mockLogWarn).toHaveBeenCalledOnce();
    const [prefix, detail] = mockLogWarn.mock.calls[0];
    expect(prefix).toBe('[AutoFill] Trigger skipped');
    expect(detail).toMatchObject({
      reason: 'ambiguous_generated_ai_message',
      eventType: 'GENERATION_ENDED',
      messageId: 42,
      chatKey: 'chat-1',
    });
    expect(JSON.stringify(detail)).not.toContain('must never be logged');
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it.each([
    'execution_failed',
    'request_failed',
    'input_preparation_failed',
    'commit_failed',
    'staging_runner_unavailable',
    'refresh_failed',
  ] as const)('明确失败类 reason (%s) 升级为 logError_ACU', (reason) => {
    logAutoFillSkip_ACU(reason, { stage: 'commit', diagnosticCode: 'diag_fail' });
    expect(mockLogError).toHaveBeenCalledOnce();
    expect(mockLogError.mock.calls[0][1]).toMatchObject({ reason, stage: 'commit', diagnosticCode: 'diag_fail' });
  });

  it('常规跳过遵从 Debug 开关，关闭后不再新增记录', () => {
    const received = vi.fn();
    subscribe(received);
    logAutoFillSkip_ACU('quiet_or_background_generation', {
      eventType: 'GENERATION_ENDED',
      lastGenerationType: 'quiet',
    });

    expect(mockLogWarn).not.toHaveBeenCalled();
    expect(mockLogDebug).not.toHaveBeenCalled();
    expect(mockLogError).not.toHaveBeenCalled();
    expect(getAllLogs()).toHaveLength(0);
    setDebugLogEnabled(true);
    logAutoFillSkip_ACU('quiet_or_background_generation', {
      eventType: 'GENERATION_ENDED', lastGenerationType: 'quiet',
    });
    expect(getAllLogs()).toHaveLength(1);
    expect(getAllLogs()[0].tag).toBe('AutoFill');
    expect(getAllLogs()[0].message).toContain('quiet_or_background_generation');
    expect(received).toHaveBeenCalledOnce();
    setDebugLogEnabled(false);
    logAutoFillSkip_ACU('no_tables_due');
    expect(getAllLogs()).toHaveLength(1);
  });

  it('Issue #99: 白名单保留脱敏后的 error / message / httpStatus，过滤正文并自动提取状态码', () => {
    const details = extractAutoFillErrorDetails_ACU(new Error('API请求失败: 429 rate limit exceeded Bearer secret-token-123456'));
    expect(details).toEqual({
      error: 'API请求失败: 429 rate limit exceeded Bearer [REDACTED]',
      httpStatus: 429,
    });

    logAutoFillSkip_ACU('request_failed', {
      stage: 'request',
      batchNumber: 2,
      diagnosticCode: 'api_request_failed',
      ...details,
      rawPrompt: 'must-not-leak',
    } as any);

    expect(mockLogError).toHaveBeenCalledOnce();
    const [, logged] = mockLogError.mock.calls[0];
    expect(logged).toMatchObject({
      reason: 'request_failed',
      stage: 'request',
      batchNumber: 2,
      diagnosticCode: 'api_request_failed',
      error: 'API请求失败: 429 rate limit exceeded Bearer [REDACTED]',
      httpStatus: 429,
    });
    expect(JSON.stringify(logged)).not.toContain('must-not-leak');
    expect(JSON.stringify(logged)).not.toContain('secret-token-123456');
  });
});
