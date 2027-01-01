// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installZeroLayerBootstrap_ACU, isIncompleteInitialZeroLayerAutoActivation_ACU } from '../../../src/presentation/bootstrap/zero-layer-bootstrap';
import * as host from '../../../src/service/zero-layer/host-generation';
import * as carrier from '../../../src/service/zero-layer/carrier-context';
import * as env from '../../../src/shared/runtime-env';
import * as mode from '../../../src/service/fill-mode/fill-mode-chat-switch';
import * as record from '../../../src/service/fill-mode/fill-mode-chat-record';
import * as state from '../../../src/service/hybrid-algo-recall/hybrid-algo-mode-state';
import * as toast from '../../../src/presentation/theme/toast';
import { _set_currentJsonTableData_ACU } from '../../../src/service/runtime/state-manager';
import { getZeroLayerRuntime_ACU } from '../../../src/service/zero-layer/runtime';

vi.mock('../../../src/presentation/bootstrap/zero-layer-input', () => ({
  installZeroLayerInputGate_ACU: () => Object.assign(() => {}, { cancel: () => {} }),
}));
vi.mock('../../../src/service/zero-layer/ordinary-context', () => ({
  installOrdinaryZeroLayerRequestGate_ACU: () => () => {}, invalidateOrdinaryZeroLayerRequests_ACU: () => {},
}));
import type { ZeroLayerEnvelope_ACU } from '../../../src/service/zero-layer/model';

function makeEnvelope(overrides: Partial<ZeroLayerEnvelope_ACU> = {}, bridgePhase?: string): ZeroLayerEnvelope_ACU {
  const branchId = 'branch-1';
  return {
    schemaVersion: 1,
    sessionId: 'sess-1',
    scope: { chatId: 'chat-new-1', characterKey: 'char:末日求生卡.png' },
    carrierId: 'carrier-1',
    carrierSwipeId: 0,
    seedBody: '<start>开场白</start>',
    activationFingerprint: 'sha256:abc',
    activationMessageCount: 1,
    enabled: false,
    apiPresetName: 'Minimax',
    revision: 5,
    activeBranchId: branchId,
    branches: [{
      branchId,
      headTurnId: null,
      ...(bridgePhase ? { bridge: { phase: bridgePhase } as any } : {}),
    }],
    turns: [],
    ...overrides,
  };
}

describe('isIncompleteInitialZeroLayerAutoActivation_ACU', () => {
  it('returns true when initial bridge activation was interrupted at activated (rev 5, enabled:false, 0 turns)', () => {
    expect(isIncompleteInitialZeroLayerAutoActivation_ACU(makeEnvelope({ enabled: false, revision: 5 }, 'activated'))).toBe(true);
    expect(isIncompleteInitialZeroLayerAutoActivation_ACU(makeEnvelope({ enabled: false, revision: 0 }, undefined))).toBe(true);
    expect(isIncompleteInitialZeroLayerAutoActivation_ACU(makeEnvelope({ enabled: false, revision: 6 }, 'reconciled'))).toBe(true);
  });

  it('returns false when already enabled, explicitly disabled, has turns, or has exitManifest', () => {
    expect(isIncompleteInitialZeroLayerAutoActivation_ACU(makeEnvelope({ enabled: true, revision: 7 }, 'reconciled'))).toBe(false);
    expect(isIncompleteInitialZeroLayerAutoActivation_ACU(makeEnvelope({ enabled: false, disabledByUser: true, revision: 8 }, 'reconciled'))).toBe(false);
    expect(isIncompleteInitialZeroLayerAutoActivation_ACU(makeEnvelope({ enabled: false, revision: 5, turns: [{} as any] }, 'activated'))).toBe(false);
    expect(isIncompleteInitialZeroLayerAutoActivation_ACU(makeEnvelope({ enabled: false, revision: 5, exitManifest: { phase: 'prepared' } as any }, 'activated'))).toBe(false);
    expect(isIncompleteInitialZeroLayerAutoActivation_ACU(null)).toBe(false);
  });
});

describe('声明混合模式的自动接管', () => {
  const init = vi.fn();
  const boot: { tableTemplate: object; fillMode?: string } = { tableTemplate: {} };
  const listeners = new Map<string, () => void>();
  const runtime = getZeroLayerRuntime_ACU();
  const table = { sheet_0: { name: '纪要表', content: [['row_id', '纪要', '召回标签']] } };
  beforeEach(() => {
    vi.useFakeTimers();
    boot.fillMode = 'hybrid_algo';
    const ctx = { scope: { chatId: 'test' }, carrier: {}, chat: [{}] };
    const api = { eventSource: { emit: vi.fn(), on: (name: string, cb: () => void) => listeners.set(name, cb) },
      eventTypes: { CHAT_COMPLETION_PROMPT_READY: 'prompt', CHAT_COMPLETION_SETTINGS_READY: 'settings',
        GENERATION_AFTER_COMMANDS: 'after', APP_READY: 'ready' } };
    const card = { extensions: { zero_layer: true, acu_zero_layer_bootstrap: boot } };
    vi.spyOn(env, 'getHostWindow').mockReturnValue({ fetch: vi.fn(), AutoCardUpdaterAPI: { initGameSession: init },
      SillyTavern: { getContext: () => ({ characters: [card], characterId: 0 }) } } as any);
    vi.spyOn(host, 'getZeroLayerHostContext_ACU').mockReturnValue(api as any);
    vi.spyOn(host, 'requireZeroLayerHostGeneration_ACU').mockReturnValue(api as any);
    vi.spyOn(carrier, 'hasZeroLayerCarrierField_ACU').mockReturnValue(false);
    vi.spyOn(carrier, 'captureZeroLayerCarrier_ACU').mockReturnValue(ctx as any);
    vi.spyOn(carrier, 'assertZeroLayerCarrier_ACU').mockReturnValue(undefined);
    vi.spyOn(toast, 'showToastr_ACU').mockImplementation(() => undefined);
    vi.spyOn(runtime, 'install').mockReturnValue(undefined);
    vi.spyOn(runtime, 'setEnabled').mockResolvedValue(makeEnvelope({ enabled: true }));
    vi.spyOn(record, 'resolveCurrentChatFillMode_ACU').mockReturnValue({ mode: 'hybrid_algo' } as any);
    vi.spyOn(state, 'isHybridAlgoModeActive_ACU').mockReturnValue(true);
    vi.spyOn(mode, 'setCurrentChatFillMode_ACU').mockResolvedValue({ ok: true, changed: true, mode: 'hybrid_algo' });
    _set_currentJsonTableData_ACU(structuredClone(table) as any);
    init.mockReset().mockResolvedValue({ success: true });
    installZeroLayerBootstrap_ACU();
  });
  afterEach(() => {
    window.dispatchEvent(new Event('pagehide'));
    vi.useRealTimers();
    vi.restoreAllMocks();
    _set_currentJsonTableData_ACU(null);
  });

  it('模板注入后切换，随后启用，不代为确认补标签', async () => {
    await vi.advanceTimersByTimeAsync(0);
    expect(init).toHaveBeenCalledBefore(vi.mocked(mode.setCurrentChatFillMode_ACU));
    expect(mode.setCurrentChatFillMode_ACU).toHaveBeenCalledWith('hybrid_algo');
    expect(mode.setCurrentChatFillMode_ACU).toHaveBeenCalledBefore(vi.mocked(runtime.setEnabled));
  });
  it('没有声明时不切换', async () => {
    delete boot.fillMode;
    await vi.advanceTimersByTimeAsync(0);
    expect(mode.setCurrentChatFillMode_ACU).not.toHaveBeenCalled();
    expect(runtime.setEnabled).toHaveBeenCalledOnce();
  });
  it('确认门禁失败不启用、不因就绪事件反复重试', async () => {
    vi.mocked(mode.setCurrentChatFillMode_ACU).mockResolvedValue({ ok: false, reason: 'backfill_confirmation_required', currentMode: 'llm' });
    await vi.advanceTimersByTimeAsync(0);
    listeners.get('ready')!();
    await vi.advanceTimersByTimeAsync(2000);
    expect(mode.setCurrentChatFillMode_ACU).toHaveBeenCalledOnce();
    expect(runtime.setEnabled).not.toHaveBeenCalled();
    expect(toast.showToastr_ACU).toHaveBeenCalledWith('warning', expect.stringContaining('backfill_confirmation_required'), '零层');
  });
  it('实际缺列即使切换成功也拒绝接管', async () => {
    _set_currentJsonTableData_ACU({ sheet_0: { name: '纪要表', content: [['row_id', '纪要']] } } as any);
    await vi.advanceTimersByTimeAsync(2000);
    expect(runtime.setEnabled).not.toHaveBeenCalled();
    expect(toast.showToastr_ACU).toHaveBeenCalledWith('warning', expect.stringContaining('复核失败'), '零层');
  });
  it('瞬时失败只重试三次且不重置已注入模板', async () => {
    vi.mocked(mode.setCurrentChatFillMode_ACU).mockResolvedValue({ ok: false, reason: 'no_active_chat', currentMode: 'llm' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(init).toHaveBeenCalledOnce();
    expect(mode.setCurrentChatFillMode_ACU).toHaveBeenCalledTimes(4);
    expect(runtime.setEnabled).not.toHaveBeenCalled();
  });
});
