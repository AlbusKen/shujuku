import { isTakeoverEnabled_ACU, setTakeoverRuntimeEnabled_ACU } from '../../../src/shared/takeover-control';
/**
 * tests/data/repositories/profile-repo.test.ts
 * Profile 与 GlobalMeta 管理 单元测试
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockStore,
  mockLogWarn,
} = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    mockStore: {
      getItem: vi.fn((key: string) => store.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => { store.set(key, value); }),
      removeItem: vi.fn((key: string) => { store.delete(key); }),
      _clear: () => store.clear(),
      _store: store,
    },
    mockLogWarn: vi.fn(),
  };
});

vi.mock('../../../src/shared/json-helpers', () => ({
  safeJsonParse_ACU: (json: string, fallback: any) => { try { return JSON.parse(json); } catch { return fallback; } },
  safeJsonStringify_ACU: (obj: any, fallback: string) => { try { return JSON.stringify(obj); } catch { return fallback; } },
}));

vi.mock('../../../src/shared/utils', () => ({
  logWarn_ACU: mockLogWarn,
}));

vi.mock('../../../src/shared/data-constants', () => ({
  STORAGE_KEY_GLOBAL_META_ACU: 'acu_global_meta',
  STORAGE_KEY_PROFILE_PREFIX_ACU: 'acu_profile',
  DEFAULT_ISOLATION_SLOT_ACU: '__default__',
  normalizeIsolationCode_ACU: vi.fn((code: string) => String(code || '').trim()),
  getProfileSettingsKey_ACU: vi.fn((code: string) => `acu_settings_${code}`),
  getProfileTemplateKey_ACU: vi.fn((code: string) => `acu_template_${code}`),
}));

vi.mock('../../../src/data/storage/tavern-storage', () => ({
  getConfigStorage_ACU: () => mockStore,
}));

vi.mock('../../../src/shared/defaults-json.js', () => ({
  get TABLE_TEMPLATE_ACU() { return '{"sheet_0":{}}'; },
}));

import {
  globalMeta_ACU,
  buildDefaultGlobalMeta_ACU,
  loadGlobalMeta_ACU,
  saveGlobalMeta_ACU,
  readProfileSettingsFromStorage_ACU,
  writeProfileSettingsToStorage_ACU,
  readProfileTemplateFromStorage_ACU,
  writeProfileTemplateToStorage_ACU,
  saveCurrentProfileTemplate_ACU,
  sanitizeSettingsForProfileSave_ACU,
  wasGlobalMetaMissingOnLoad_ACU,
} from '../../../src/data/repositories/profile-repo';

import {
  _resetSettingsLoadReadinessForTests_ACU,
  setSettingsLoadedFromDefaults_ACU,
  setSettingsServerCheckState_ACU,
  setSettingsStorageReadyForSave_ACU,
} from '../../../src/shared/settings-load-readiness';

beforeEach(() => {
  vi.clearAllMocks();
  mockStore._clear();
  _resetSettingsLoadReadinessForTests_ACU();
  setSettingsStorageReadyForSave_ACU(true);
});

describe('格林推演总开关的 profile 保存兼容', () => {
  it('保留显式开启和关闭，缺失时不凭空写入开启', () => {
    expect(sanitizeSettingsForProfileSave_ACU({ worldSimulationPageEnabled: true }).worldSimulationPageEnabled).toBe(true);
    expect(sanitizeSettingsForProfileSave_ACU({ worldSimulationPageEnabled: false }).worldSimulationPageEnabled).toBe(false);
    expect(sanitizeSettingsForProfileSave_ACU({})).not.toHaveProperty('worldSimulationPageEnabled');
  });
});

// ═══ buildDefaultGlobalMeta_ACU ═══
describe('buildDefaultGlobalMeta_ACU', () => {
  it('返回默认结构', () => {
    const meta = buildDefaultGlobalMeta_ACU();
    expect(meta.version).toBe(1);
    expect(meta.activeIsolationCode).toBe('');
    expect(meta.isolationCodeList).toEqual([]);
    expect(meta.migratedLegacySingleStore).toBe(false);
    expect(meta.zeroTkOccupyModeGlobal).toBe(false);
  });

  it('每次调用返回新对象', () => {
    const a = buildDefaultGlobalMeta_ACU();
    const b = buildDefaultGlobalMeta_ACU();
    expect(a).not.toBe(b);
  });
});

// ═══ loadGlobalMeta_ACU ═══
describe('loadGlobalMeta_ACU', () => {
  it('存储为空时返回默认值', () => {
    const meta = loadGlobalMeta_ACU();
    expect(meta.version).toBe(1);
    expect(meta.activeIsolationCode).toBe('');
  });

  it('存储有有效数据时加载并忽略残留 activeIsolationCode', () => {
    mockStore._store.set('acu_global_meta', JSON.stringify({
      version: 1,
      activeIsolationCode: 'code_1',
      isolationCodeList: ['code_1', 'code_2'],
    }));
    const meta = loadGlobalMeta_ACU();
    expect(meta.activeIsolationCode).toBe('');
    expect(meta.isolationCodeList).toEqual(['code_1', 'code_2']);
  });

  it.each(['not valid json', '', 'null', '[]', '{"isolationCodeList":"not_array"}', '{"vectorMemoryConfigGlobal":[]}'])('损坏数据不覆盖原文或当前内存：%s', raw => {
    const before = globalMeta_ACU;
    mockStore._store.set('acu_global_meta', raw);
    expect(() => loadGlobalMeta_ACU()).toThrow(expect.objectContaining({
      code: 'CONFIG_STORAGE_READ_FAILED', reason: 'corrupt', key: 'acu_global_meta',
    }));
    expect(globalMeta_ACU).toBe(before);
    expect(saveGlobalMeta_ACU()).toBe(false);
    expect(mockStore.setItem).not.toHaveBeenCalled();
    expect(mockStore._store.get('acu_global_meta')).toBe(raw);
  });

  it('读取异常保留分类且不泄露原始错误内容', () => {
    mockStore.getItem.mockImplementationOnce(() => { throw new Error('secret-payload'); });
    let error: any;
    try { loadGlobalMeta_ACU(); } catch (caught) { error = caught; }
    expect(error).toMatchObject({ reason: 'read_failed', key: 'acu_global_meta' });
    expect(String(error)).not.toContain('secret-payload');
    expect(mockStore.setItem).not.toHaveBeenCalled();
  });
});

// ═══ saveGlobalMeta_ACU ═══
describe('saveGlobalMeta_ACU', () => {
  it('正常保存返回 true', () => {
    const result = saveGlobalMeta_ACU();
    expect(result).toBe(true);
    expect(mockStore.setItem).toHaveBeenCalledWith('acu_global_meta', expect.any(String));
  });

  it('未就绪或默认态未通过首写核对时阻止写入并返回 false，bypassWriteGate 仅用于内部受控写入', () => {
    setSettingsStorageReadyForSave_ACU(false);
    expect(saveGlobalMeta_ACU()).toBe(false);
    expect(mockStore.setItem).not.toHaveBeenCalled();

    setSettingsStorageReadyForSave_ACU(true);
    setSettingsLoadedFromDefaults_ACU(true);
    setSettingsServerCheckState_ACU('required');
    expect(saveGlobalMeta_ACU()).toBe(false);
    expect(mockStore.setItem).not.toHaveBeenCalled();

    setSettingsServerCheckState_ACU('verified');
    expect(saveGlobalMeta_ACU()).toBe(true);
    expect(mockStore.setItem).toHaveBeenCalledWith('acu_global_meta', expect.any(String));
  });

  it('存储抛错返回 false', () => {
    mockStore.setItem.mockImplementationOnce(() => { throw new Error('存储满了'); });
    const result = saveGlobalMeta_ACU();
    expect(result).toBe(false);
    expect(mockLogWarn).toHaveBeenCalled();
  });
});

// ═══ readProfileSettingsFromStorage_ACU ═══
describe('readProfileSettingsFromStorage_ACU', () => {
  it('无数据返回 null', () => {
    expect(readProfileSettingsFromStorage_ACU('code_1')).toBeNull();
  });

  it('有有效 JSON 返回对象', () => {
    mockStore._store.set('acu_settings_code_1', JSON.stringify({ theme: 'dark' }));
    const result = readProfileSettingsFromStorage_ACU('code_1');
    expect(result).not.toBeNull();
    expect(result.theme).toBe('dark');
  });

  it.each(['bad json', '', 'null', '[]', 'true'])('无效配置拒绝读取和覆盖：%s', raw => {
    mockStore._store.set('acu_settings_code_1', raw);
    expect(() => readProfileSettingsFromStorage_ACU('code_1')).toThrow(expect.objectContaining({
      reason: 'corrupt', key: 'acu_settings_code_1',
    }));
    expect(() => writeProfileSettingsToStorage_ACU('code_1', {})).toThrow();
    expect(mockStore.setItem).not.toHaveBeenCalled();
    expect(mockStore._store.get('acu_settings_code_1')).toBe(raw);
  });

  it('读取失败不同于缺失，恢复有效原文后可重新加载', () => {
    mockStore.getItem.mockImplementationOnce(() => { throw new Error('offline'); });
    expect(() => readProfileSettingsFromStorage_ACU('code_1')).toThrow(expect.objectContaining({ reason: 'read_failed' }));
    mockStore._store.set('acu_settings_code_1', '{"model":"restored"}');
    expect(readProfileSettingsFromStorage_ACU('code_1')).toEqual({ model: 'restored' });
  });
});

// ═══ writeProfileSettingsToStorage_ACU ═══
describe('writeProfileSettingsToStorage_ACU', () => {
  it('写入设置到存储', () => {
    writeProfileSettingsToStorage_ACU('code_1', { theme: 'dark' });
    expect(mockStore.setItem).toHaveBeenCalledWith('acu_settings_code_1', expect.any(String));
  });
});

// ═══ readProfileTemplateFromStorage_ACU ═══
describe('readProfileTemplateFromStorage_ACU', () => {
  it('无数据返回 null', () => {
    expect(readProfileTemplateFromStorage_ACU('code_1')).toBeNull();
  });

  it('有数据返回字符串', () => {
    mockStore._store.set('acu_template_code_1', '{"sheet_0":{}}');
    expect(readProfileTemplateFromStorage_ACU('code_1')).toBe('{"sheet_0":{}}');
  });

  it('空字符串返回 null', () => {
    mockStore._store.set('acu_template_code_1', '   ');
    expect(readProfileTemplateFromStorage_ACU('code_1')).toBeNull();
  });
});

// ═══ writeProfileTemplateToStorage_ACU ═══
describe('writeProfileTemplateToStorage_ACU', () => {
  it('写入模板到存储', () => {
    writeProfileTemplateToStorage_ACU('code_1', '{"sheet_0":{}}');
    expect(mockStore.setItem).toHaveBeenCalledWith('acu_template_code_1', '{"sheet_0":{}}');
  });
});

// ═══ saveCurrentProfileTemplate_ACU ═══
describe('saveCurrentProfileTemplate_ACU', () => {
  it('传入旧隔离码时仍固定写入默认配置档模板', () => {
    saveCurrentProfileTemplate_ACU('custom_template', { dataIsolationCode: 'code_1' });
    expect(mockStore.setItem).toHaveBeenCalledWith('acu_template_', 'custom_template');
  });

  it('不传 templateStr 时使用 TABLE_TEMPLATE_ACU', () => {
    saveCurrentProfileTemplate_ACU(undefined, {});
    expect(mockStore.setItem).toHaveBeenCalledWith('acu_template_', '{"sheet_0":{}}');
  });
});

// ═══ sanitizeSettingsForProfileSave_ACU ═══
describe('sanitizeSettingsForProfileSave_ACU', () => {
  it('删除 dataIsolationHistory 和 dataIsolationEnabled', () => {
    const input = {
      theme: 'dark',
      dataIsolationHistory: ['code_1'],
      dataIsolationEnabled: true,
      otherSetting: 42,
    };
    const result = sanitizeSettingsForProfileSave_ACU(input);
    expect(result.theme).toBe('dark');
    expect(result.otherSetting).toBe(42);
    expect(result.dataIsolationHistory).toBeUndefined();
    expect(result.dataIsolationEnabled).toBeUndefined();
  });

  it('返回深拷贝', () => {
    const input = { nested: { value: 1 } };
    const result = sanitizeSettingsForProfileSave_ACU(input);
    expect(result.nested.value).toBe(1);
    result.nested.value = 2;
    expect(input.nested.value).toBe(1);
  });
});


describe('接管暂停状态冷启动恢复', () => {
  it('缺失字段保持兼容开启，已保存的false跨重载仍暂停', () => {
    try {
      mockStore._store.set('acu_global_meta', JSON.stringify({ takeoverEnabledGlobal: false, plotEnabledGlobal: true }));
      loadGlobalMeta_ACU();
      expect(isTakeoverEnabled_ACU()).toBe(false);
      expect(globalMeta_ACU.plotEnabledGlobal).toBe(true);
      mockStore._store.set('acu_global_meta', JSON.stringify({ plotEnabledGlobal: true }));
      loadGlobalMeta_ACU();
      expect(isTakeoverEnabled_ACU()).toBe(true);
    } finally { setTakeoverRuntimeEnabled_ACU(true); }
  });
  it('损坏的暂停标记不能静默回落为开启', () => {
    mockStore._store.set('acu_global_meta', JSON.stringify({ takeoverEnabledGlobal: 'false' }));
    expect(() => loadGlobalMeta_ACU()).toThrow();
  });
});

describe('GlobalMeta 缺失标记', () => {
  it('记录本次加载 GlobalMeta 是否缺失', () => {
    loadGlobalMeta_ACU();
    expect(wasGlobalMetaMissingOnLoad_ACU()).toBe(true);
    mockStore._store.set('acu_global_meta', JSON.stringify({ activeIsolationCode: 'alpha' }));
    loadGlobalMeta_ACU();
    expect(wasGlobalMetaMissingOnLoad_ACU()).toBe(false);
  });

  it('校验 optionalPlotEnabledByModeGlobal 结构：合法布尔映射保留，损坏形态抛出结构化错误', () => {
    mockStore._store.set('acu_global_meta', JSON.stringify({
      optionalPlotEnabledByModeGlobal: { classic: false, vector: true, hybrid_algo: true },
    }));
    const loaded = loadGlobalMeta_ACU();
    expect(loaded.optionalPlotEnabledByModeGlobal).toEqual({ classic: false, vector: true, hybrid_algo: true });

    for (const bad of ['invalid', [true], { hybrid_algo: 'true' }]) {
      mockStore._store.set('acu_global_meta', JSON.stringify({ optionalPlotEnabledByModeGlobal: bad }));
      expect(() => loadGlobalMeta_ACU()).toThrow();
    }
  });
});
