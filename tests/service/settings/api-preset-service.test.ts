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
  it('暴露 OpenAI 标准 6 档白名单与默认 low', () => {
    expect(API_REASONING_EFFORT_VALUES_ACU).toEqual(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
    expect(API_REASONING_EFFORT_DEFAULT_ACU).toBe('low');
  });

  it('normalizeReasoningEffort_ACU 支持 6 档大小写/空白归一化，缺失与非法值一律回退 low', () => {
    for (const level of API_REASONING_EFFORT_VALUES_ACU) {
      expect(normalizeReasoningEffort_ACU(level)).toBe(level);
      expect(normalizeReasoningEffort_ACU(`  ${level.toUpperCase()}  `)).toBe(level);
    }

    for (const invalid of [undefined, null, '', '   ', 123, true, {}, [], 'auto', 'max', 'ultra', 'toString', '__proto__']) {
      expect(normalizeReasoningEffort_ACU(invalid)).toBe('low');
    }
  });

  it('normalizeApiConfig_ACU 为旧配置补齐默认 low，兼容 legacy reasoning_effort 且不残留蛇形副本', () => {
    const legacyMissing = normalizeApiConfig_ACU({ url: 'https://old.test', model: 'm', useMainApi: false });
    expect(legacyMissing.reasoningEffort).toBe('low');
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
    expect(invalidValue.reasoningEffort).toBe('low');
  });

  it('normalizePresetList_ACU 保持旧预设兼容并默认 low', () => {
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

    expect(presets[0].apiConfig.reasoningEffort).toBe('low');
    expect(presets[1].apiConfig.reasoningEffort).toBe('xhigh');
  });

  it('getActiveApiPresetName_ACU 纳入 reasoningEffort 比对且兼容旧预设默认 low', () => {
    Object.assign(mockSettings, {
      apiMode: 'custom',
      tavernProfile: '',
      defaultApiPresetName: '',
      apiPresetBindingsByChat: {},
      apiConfig: { url: 'https://match.test', apiKey: 'k', model: 'm', useMainApi: false, max_tokens: 4096, temperature: 1, reasoningEffort: 'low' },
      apiPresets: [
        {
          name: 'legacy-low',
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

    expect(getActiveApiPresetName_ACU()).toBe('legacy-low');

    mockSettings.apiConfig.reasoningEffort = 'high';
    expect(getActiveApiPresetName_ACU()).toBe('high-effort');

    mockSettings.apiConfig.reasoningEffort = 'xhigh';
    expect(getActiveApiPresetName_ACU()).toBe('');
  });

  it('buildDefaultSettings_ACU 的默认 apiConfig 包含 reasoningEffort=low', () => {
    const defaults = buildDefaultSettings_ACU();
    expect(defaults.apiConfig.reasoningEffort).toBe('low');
  });
});
