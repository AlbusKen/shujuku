/**
 * Wave 2-B 定向单测：静默失败修复、结构化错误码透传与失败消息保留
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('Wave 2-B 静默失败与错误码透传修复', () => {
  it('useFormFillSettings: scope=settings 失败与 saveSettings_ACU 失败均弹 toast.error 且回滚布尔开关', async () => {
    const settings: any = {
      tableApiPreset: '',
      autoUpdateThreshold: 3,
      autoUpdateFrequency: 1,
      updateBatchSize: 2,
      skipUpdateFloors: 0,
      autoUpdateTokenThreshold: 0,
      tableFillMinResponseLength: 0,
      tableMaxRetries: 3,
      maxConcurrentGroups: 1,
      tableEditLastPairOnly: true,
      tableFillNativeToolEnabled: false,
      discardUnauthorizedTableEditsEnabled: true,
      tableContextExtractRules: [],
      tableContextExcludeRules: [],
      charCardPrompt: [],
    };
    const saveSettingsMock = vi.fn(() => ({ saved: false, storageType: 'memory', error: '写锁未解除' }));
    const setFeaturePresetMock = vi.fn(() => ({ ok: false, message: '预设不存在' }));
    const setNumberFieldsMock = vi.fn(() => ({ ok: false, message: '数值超出范围' }));
    const setRulesMock = vi.fn(() => ({ ok: false, message: '规则写入失败' }));

    vi.doMock('../../../src/service/runtime/state-manager', () => ({ settings_ACU: settings }));
    vi.doMock('../../../src/service/settings/settings-service', () => ({ saveSettings_ACU: saveSettingsMock }));
    vi.doMock('../../../src/service/settings/feature-preset-reference-service', () => ({ setFeatureApiPreset_ACU: setFeaturePresetMock }));
    vi.doMock('../../../src/service/settings/settings-write-service', () => ({
      setUpdateNumberFields_ACU: setNumberFieldsMock,
      setTableContextRules_ACU: setRulesMock,
      setCharCardPrompt_ACU: vi.fn(() => ({ ok: true })),
    }));
    vi.doMock('../../../src/service/table/storage-mode', () => ({ getCurrentStorageMode: () => 'native' }));
    vi.doMock('../../../src/service/ai/prompt-builder/table-fill-tools', () => ({
      buildTableFillDefaultPromptSegments_ACU: () => [],
    }));

    setActivePinia(createPinia());
    const [{ useFormFillSettings }, { useToastStore }] = await Promise.all([
      import('../../../src/presentation-v2/composables/useFormFillSettings'),
      import('../../../src/presentation-v2/stores/toast-store'),
    ]);
    const toast = useToastStore();
    const toastError = vi.spyOn(toast, 'error').mockImplementation(() => 't1');

    const form = useFormFillSettings();
    form.setTableApiPreset('missing');
    expect(toastError).toHaveBeenCalledWith('预设不存在', { muteable: false });

    form.setNumber('updateBatchSize', 5);
    expect(toastError).toHaveBeenCalledWith('数值超出范围', { muteable: false });

    form.setExtractRules([{ start: '<a>', end: '</a>' }]);
    expect(toastError).toHaveBeenCalledWith('规则写入失败', { muteable: false });

    form.setTableEditLastPairOnly(false);
    expect(form.tableEditLastPairOnly.value).toBe(true);
    expect(settings.tableEditLastPairOnly).toBe(true);
    expect(toastError).toHaveBeenCalledWith('写锁未解除', { muteable: false });

    form.setDiscardUnauthorizedTableEditsEnabled(false);
    expect(form.discardUnauthorizedTableEditsEnabled.value).toBe(true);
    expect(settings.discardUnauthorizedTableEditsEnabled).toBe(true);
  });

  it('api-preset-store 保留后端失败 message（lastWriteError）并维持 boolean 契约', async () => {
    vi.doMock('../../../src/service/runtime/state-manager', () => ({
      settings_ACU: { apiPresets: [], defaultApiPresetName: '', apiMode: 'custom', apiConfig: { useMainApi: true }, streamingEnabled: false },
    }));
    vi.doMock('../../../src/service/settings/api-preset-service', () => ({
      ensureApiSettingsShape_ACU: vi.fn(),
      findPresetByName_ACU: vi.fn(() => null),
      getActiveApiPresetName_ACU: vi.fn(() => ''),
      getCurrentChatKey_ACU: vi.fn(() => 'chat-1'),
      normalizeApiMode_ACU: vi.fn(() => 'custom'),
      normalizeApiConfig_ACU: vi.fn(() => ({ useMainApi: true, url: '', model: '' })),
      saveApiPreset_ACU: vi.fn(() => ({ ok: false, message: '配置档已锁定，无法保存预设' })),
      saveCurrentConfigAsPreset_ACU: vi.fn(() => ({ ok: true })),
      deleteApiPreset_ACU: vi.fn(() => ({ ok: false, message: '预设正在使用中，无法删除' })),
      setActivePresetForCurrentChat_ACU: vi.fn(() => ({ ok: true })),
      setDefaultApiPreset_ACU: vi.fn(() => ({ ok: true })),
      setStreamingEnabled_ACU: vi.fn(() => ({ ok: true })),
    }));
    vi.doMock('../../../src/service/ai/ai-service', () => ({
      fetchAvailableModels_ACU: vi.fn(),
      getConnectionManagerProfiles_ACU: vi.fn(() => []),
    }));

    setActivePinia(createPinia());
    const { useApiPresetStore } = await import('../../../src/presentation-v2/stores/api-preset-store');
    const store = useApiPresetStore();

    expect(store.savePreset({ name: 'p1', apiMode: 'custom', apiConfig: { useMainApi: true } } as any)).toBe(false);
    expect(store.lastWriteError).toBe('配置档已锁定，无法保存预设');

    expect(store.deletePreset('p1')).toBe(false);
    expect(store.lastWriteError).toBe('预设正在使用中，无法删除');
  });

  it('useWorldSimulationRuntime 在全部失败路径透传结构化 code 给 toast.error', async () => {
    const { WorldSimulationValidationError_ACU } = await import('../../../src/service/simulation/model');
    const validationErr = new WorldSimulationValidationError_ACU({
      code: 'WORLD_SIMULATION_PERSIST_FAILED',
      phase: 'persist',
      message: '写入首楼失败',
      retryable: false,
    });
    const fakeRuntime = {
      initialize: vi.fn(async () => { throw validationErr; }),
      readUiSnapshot: vi.fn(() => ({
        envelope: { task: null, stages: [], settings: {}, lastError: null },
        anchor: null,
        session: { chatIdentity: 'c1', entries: [], running: false },
        conversation: { messages: [] },
      })),
      sendAgentMessage: vi.fn(async () => ({
        status: 'failed',
        error: { code: 'WORLD_SIMULATION_API_PRESET_MISSING', phase: 'agent_loop', message: '未配置 API 预设', retryable: false },
      })),
      stop: vi.fn(async () => { throw validationErr; }),
      resume: vi.fn(async () => null),
      isInFlight: vi.fn(() => false),
      saveSettings: vi.fn(async () => { throw validationErr; }),
      saveUserRequirements: vi.fn(async () => { throw validationErr; }),
      clearData: vi.fn(async () => { throw validationErr; }),
    };

    vi.doMock('../../../src/service/simulation/simulation-runtime', () => ({
      WORLD_SIMULATION_STOP_REASON_LABELS_ACU: {},
      getWorldSimulationRuntime_ACU: () => fakeRuntime,
    }));
    vi.doMock('../../../src/service/simulation/agent/agent-session-log', () => ({
      WORLD_SIMULATION_SESSION_EVENT_KINDS_ACU: [],
      clearWorldSimulationSessionLog_ACU: vi.fn(),
      hydrateWorldSimulationSessionLog_ACU: vi.fn(),
      isWorldSimulationSessionRunning_ACU: () => false,
      logWorldSimulationSession_ACU: vi.fn(),
      readWorldSimulationSessionLog_ACU: () => [],
      subscribeWorldSimulationSessionLog_ACU: () => () => {},
    }));
    vi.doMock('../../../src/service/zero-layer/notifications', () => ({
      subscribeZeroLayerChanges_ACU: () => () => {},
    }));

    setActivePinia(createPinia());
    const [{ useWorldSimulationRuntime }, { useToastStore }] = await Promise.all([
      import('../../../src/presentation-v2/composables/useWorldSimulationRuntime'),
      import('../../../src/presentation-v2/stores/toast-store'),
    ]);
    const toast = useToastStore();
    const toastError = vi.spyOn(toast, 'error').mockImplementation(() => 't1');

    const rt = useWorldSimulationRuntime();
    await rt.initialize();
    await rt.send('hello');
    await rt.stop();
    await rt.saveSettings({} as any);
    await rt.saveUserRequirements([]);
    await rt.clearData();

    expect(toastError).toHaveBeenCalledWith('写入首楼失败', { muteable: false, code: 'WORLD_SIMULATION_PERSIST_FAILED' });
    expect(toastError).toHaveBeenCalledWith('未配置 API 预设', { muteable: false, code: 'WORLD_SIMULATION_API_PRESET_MISSING' });
    const withCodeCount = toastError.mock.calls.filter(call => Boolean((call[1] as any)?.code)).length;
    expect(withCodeCount).toBe(6);
  });
});
