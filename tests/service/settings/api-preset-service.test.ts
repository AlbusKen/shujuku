/**
 * tests/service/settings/api-preset-service.test.ts
 * API 预设归一化、思维强度默认值/旧预设兼容与活动预设匹配单元测试
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSettings, mockSaveSettings } = vi.hoisted(() => ({
  mockSettings: {} as Record<string, any>,
  mockSaveSettings: vi.fn(() => ({ saved: true, storageType: 'memory' })),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: mockSettings,
  currentChatFileIdentifier_ACU: 'chat-reasoning-test',
}));

vi.mock('../../../src/service/settings/settings-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/settings/settings-service')>();
  return {
    ...actual,
    saveSettings_ACU: mockSaveSettings,
  };
});

import {
  API_REASONING_EFFORT_DEFAULT_ACU,
  API_REASONING_EFFORT_VALUES_ACU,
  getActiveApiPresetName_ACU,
  normalizeApiConfig_ACU,
  normalizePresetList_ACU,
  normalizeReasoningEffort_ACU,
} from '../../../src/service/settings/api-preset-service';
import { buildDefaultSettings_ACU } from '../../../src/service/settings/settings-service';

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(mockSettings)) delete mockSettings[key];
});

describe('API 预设思维强度（reasoningEffort）归一化与兼容', () => {
  it('暴露自动（default）+ OpenAI 标准 6 档白名单与默认 default', () => {
    expect(API_REASONING_EFFORT_VALUES_ACU).toEqual(['default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
    expect(API_REASONING_EFFORT_DEFAULT_ACU).toBe('default');
  });

  it('normalizeReasoningEffort_ACU 支持 7 档大小写/空白归一化，缺失与非法值一律回退 default', () => {
    for (const level of API_REASONING_EFFORT_VALUES_ACU) {
      expect(normalizeReasoningEffort_ACU(level)).toBe(level);
      expect(normalizeReasoningEffort_ACU(`  ${level.toUpperCase()}  `)).toBe(level);
    }

    for (const invalid of [undefined, null, '', '   ', 123, true, {}, [], 'auto', 'max', 'ultra', 'toString', '__proto__']) {
      expect(normalizeReasoningEffort_ACU(invalid)).toBe('default');
    }
  });

  it('normalizeApiConfig_ACU 为旧配置补齐默认 default，兼容 legacy reasoning_effort 且不残留蛇形副本', () => {
    const legacyMissing = normalizeApiConfig_ACU({ url: 'https://old.test', model: 'm', useMainApi: false });
    expect(legacyMissing.reasoningEffort).toBe('default');
    expect(legacyMissing).not.toHaveProperty('reasoning_effort');

    const legacySnake = normalizeApiConfig_ACU({
      url: 'https://old.test',
      model: 'm',
      useMainApi: false,
      reasoning_effort: ' HIGH ',
      top_p: 0.9,
    });
    expect(legacySnake.reasoningEffort).toBe('high');
    expect(legacySnake).not.toHaveProperty('reasoning_effort');
    expect((legacySnake as any).top_p).toBe(0.9);

    const camelWins = normalizeApiConfig_ACU({
      url: 'https://old.test',
      model: 'm',
      useMainApi: false,
      reasoningEffort: 'none',
      reasoning_effort: 'xhigh',
    });
    expect(camelWins.reasoningEffort).toBe('none');
    expect(camelWins).not.toHaveProperty('reasoning_effort');

    const invalidValue = normalizeApiConfig_ACU({
      url: 'https://old.test',
      model: 'm',
      reasoningEffort: 'invalid-level',
    });
    expect(invalidValue.reasoningEffort).toBe('default');
  });

  it('normalizePresetList_ACU 保持旧预设兼容并默认 default', () => {
    const presets = normalizePresetList_ACU([
      {
        name: 'legacy-preset',
        apiMode: 'custom',
        apiConfig: { url: 'https://legacy.test', apiKey: '', model: 'm1', useMainApi: false, max_tokens: 4096, temperature: 1 },
        tavernProfile: '',
      },
      {
        name: 'custom-effort',
        apiMode: 'custom',
        apiConfig: { url: 'https://new.test', apiKey: '', model: 'm2', useMainApi: false, max_tokens: 4096, temperature: 1, reasoningEffort: 'xhigh' },
        tavernProfile: '',
      },
    ]);

    expect(presets[0].apiConfig.reasoningEffort).toBe('default');
    expect(presets[1].apiConfig.reasoningEffort).toBe('xhigh');
  });

  it('getActiveApiPresetName_ACU 纳入 reasoningEffort 比对且兼容旧预设默认 default', () => {
    Object.assign(mockSettings, {
      apiMode: 'custom',
      tavernProfile: '',
      defaultApiPresetName: '',
      apiPresetBindingsByChat: {},
      apiConfig: { url: 'https://match.test', apiKey: 'k', model: 'm', useMainApi: false, max_tokens: 4096, temperature: 1, reasoningEffort: 'default' },
      apiPresets: [
        {
          name: 'legacy-default',
          apiMode: 'custom',
          tavernProfile: '',
          apiConfig: { url: 'https://match.test', apiKey: 'k', model: 'm', useMainApi: false, max_tokens: 4096, temperature: 1 },
        },
        {
          name: 'high-effort',
          apiMode: 'custom',
          tavernProfile: '',
          apiConfig: { url: 'https://match.test', apiKey: 'k', model: 'm', useMainApi: false, max_tokens: 4096, temperature: 1, reasoningEffort: 'high' },
        },
      ],
    });

    expect(getActiveApiPresetName_ACU()).toBe('legacy-default');

    mockSettings.apiConfig.reasoningEffort = 'high';
    expect(getActiveApiPresetName_ACU()).toBe('high-effort');

    mockSettings.apiConfig.reasoningEffort = 'xhigh';
    expect(getActiveApiPresetName_ACU()).toBe('');
  });

  it('buildDefaultSettings_ACU 的默认 apiConfig 包含 reasoningEffort=default', () => {
    const defaults = buildDefaultSettings_ACU();
    expect(defaults.apiConfig.reasoningEffort).toBe('default');
  });
});
