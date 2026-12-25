/**
 * tests/service/settings/settings-server-sync.test.ts
 * 首次写入前服务器设置核对、冲突检测与加载就绪态 单元测试
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const {
  mockTopLevelWindow,
  mockGetHostRequestHeaders,
  mockGetTavernNamespace,
  mockGetLoadedWrittenAt,
  mockPersistTavernSettings,
} = vi.hoisted(() => ({
  mockTopLevelWindow: {} as Record<string, any>,
  mockGetHostRequestHeaders: vi.fn((): Record<string, string> => ({ 'X-CSRF-Token': 'csrf-123' })),
  mockGetTavernNamespace: vi.fn((): Record<string, unknown> | null => null),
  mockGetLoadedWrittenAt: vi.fn((): number | null => null),
  mockPersistTavernSettings: vi.fn(),
}));

vi.mock('../../../src/shared/env', () => ({
  topLevelWindow_ACU: mockTopLevelWindow,
}));

vi.mock('../../../src/data/gateways/ai-gateway', () => ({
  getHostRequestHeaders_ACU: mockGetHostRequestHeaders,
}));

vi.mock('../../../src/data/storage/tavern-storage', () => ({
  TAVERN_SETTINGS_NAMESPACE_ACU: 'ACU__userscript_settings_v1',
  TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU: '__acuSettingsWrittenAt',
  getTavernSettingsNamespace_ACU: mockGetTavernNamespace,
  getLoadedTavernSettingsWrittenAt_ACU: mockGetLoadedWrittenAt,
  persistTavernSettings_ACU: mockPersistTavernSettings,
  readSettingsWrittenAt_ACU: (entries: any) => {
    const raw = entries && typeof entries === 'object' ? entries.__acuSettingsWrittenAt : undefined;
    const val = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(val) && val > 0 ? val : 0;
  },
}));

vi.mock('../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  logError_ACU: vi.fn(),
}));

import {
  STORAGE_KEY_GLOBAL_META_ACU,
  STORAGE_KEY_ALL_SETTINGS_ACU,
  STORAGE_KEY_CUSTOM_TEMPLATE_ACU,
  STORAGE_KEY_TEMPLATE_PRESETS_ACU,
  getProfileSettingsKey_ACU,
  getProfileTemplateKey_ACU,
} from '../../../src/shared/data-constants';
import {
  __resetNoticeHubForTests_ACU,
  getNoticeHubSnapshot_ACU,
} from '../../../src/shared/notice-hub';
import {
  _resetSettingsLoadReadinessForTests_ACU,
  getSettingsLoadReadinessSnapshot_ACU,
  isSettingsDeferredLoadPending_ACU,
  subscribeSettingsLoadReadiness_ACU,
} from '../../../src/shared/settings-load-readiness';
import {
  SERVER_CONFLICT_NOTICE_TEXT_ACU,
  _setServerSettingsFetcherForTests_ACU,
  evaluateFirstWriteServerGate_ACU,
  fetchServerAcuSettingsNamespace_ACU,
  getCurrentSettingsLoadBaseline_ACU,
  hydrateLocalTavernNamespaceFromServer_ACU,
  inspectServerNamespaceConflict_ACU,
  recordSettingsLoadBaseline_ACU,
  resetServerWriteVerificationState_ACU,
  verifyServerSettingsBeforeFirstWrite_ACU,
} from '../../../src/service/settings/settings-server-sync';

function makeJsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function makeMockStore(entries: Record<string, string> = {}, options: { withKeys?: boolean } = {}) {
  const map = new Map<string, string>(Object.entries(entries));
  const store: any = {
    _isTavern: true,
    getItem: vi.fn((key: string) => (map.has(key) ? map.get(key)! : null)),
  };
  if (options.withKeys !== false) {
    store.keys = vi.fn(() => [...map.keys()]);
  }
  return store;
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.keys(mockTopLevelWindow).forEach((k) => delete mockTopLevelWindow[k]);
  mockGetHostRequestHeaders.mockReset().mockReturnValue({ 'X-CSRF-Token': 'csrf-123' });
  mockGetTavernNamespace.mockReset().mockReturnValue(null);
  mockGetLoadedWrittenAt.mockReset().mockReturnValue(null);
  mockPersistTavernSettings.mockReset();
  _setServerSettingsFetcherForTests_ACU(null);
  resetServerWriteVerificationState_ACU();
  _resetSettingsLoadReadinessForTests_ACU();
});

afterEach(() => {
  _setServerSettingsFetcherForTests_ACU(null);
  resetServerWriteVerificationState_ACU();
  _resetSettingsLoadReadinessForTests_ACU();
});

describe('fetchServerAcuSettingsNamespace_ACU', () => {
  it('使用 POST /api/settings/get、no-cache 与宿主请求头提取插件命名空间', async () => {
    const ns = {
      [STORAGE_KEY_GLOBAL_META_ACU]: '{"activeIsolationCode":""}',
      __acuSettingsWrittenAt: 1700000001234,
    };
    const fetchSpy = vi.fn().mockResolvedValue(makeJsonResponse({
      settings: JSON.stringify({
        extension_settings: {
          __userscripts: {
            ACU__userscript_settings_v1: ns,
          },
        },
      }),
    }));
    mockTopLevelWindow.fetch = fetchSpy;

    const result = await fetchServerAcuSettingsNamespace_ACU();

    expect(fetchSpy).toHaveBeenCalledWith('/api/settings/get', {
      method: 'POST',
      headers: { 'X-CSRF-Token': 'csrf-123', 'Content-Type': 'application/json' },
      body: '{}',
      cache: 'no-cache',
    });
    expect(result).toEqual({ status: 'present', namespace: ns });
  });

  it('服务器返回 file not find 或无插件命名空间时判定为空', async () => {
    mockTopLevelWindow.fetch = vi.fn().mockResolvedValue(makeJsonResponse({ result: 'file not find' }));
    await expect(fetchServerAcuSettingsNamespace_ACU()).resolves.toEqual({ status: 'empty', namespace: null });

    mockTopLevelWindow.fetch = vi.fn().mockResolvedValue(makeJsonResponse({
      settings: JSON.stringify({ extension_settings: {} }),
    }));
    await expect(fetchServerAcuSettingsNamespace_ACU()).resolves.toEqual({ status: 'empty', namespace: null });
  });

  it.each([
    ['HTTP 500', () => Promise.resolve(makeJsonResponse({}, false, 500))],
    ['网络异常', () => Promise.reject(new Error('Failed to fetch'))],
    ['外层 JSON 损坏', () => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('bad')) })],
    ['settings JSON 损坏', () => Promise.resolve(makeJsonResponse({ settings: '{corrupt' }))],
    ['命名空间非对象', () => Promise.resolve(makeJsonResponse({
      settings: JSON.stringify({ extension_settings: { __userscripts: { ACU__userscript_settings_v1: 'corrupt' } } }),
    }))],
  ])('服务器核对异常（%s）严格抛错 fail-closed', async (_label, fetchImpl) => {
    mockTopLevelWindow.fetch = vi.fn(fetchImpl as any);
    await expect(fetchServerAcuSettingsNamespace_ACU()).rejects.toThrow();
  });
});

describe('inspectServerNamespaceConflict_ACU', () => {
  it('globalMeta 缺失时，服务器存在已初始化插件键判为冲突；仅存在 __acuSettingsWrittenAt 不算已初始化证据', () => {
    const baseline = recordSettingsLoadBaseline_ACU({
      store: makeMockStore(),
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: true,
      profileTemplateMissing: true,
    });

    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: { [STORAGE_KEY_GLOBAL_META_ACU]: '' },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_has_settings' });

    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: { [getProfileSettingsKey_ACU('')]: '{}' },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_has_settings' });

    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: { [STORAGE_KEY_ALL_SETTINGS_ACU]: '{}' },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_has_settings' });

    // 规格第 2 条：仅存在 __acuSettingsWrittenAt 不构成已有配置证据
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: { __acuSettingsWrittenAt: 10 },
    }, baseline)).toEqual({ conflict: false });
  });

  it('globalMeta 已存在且与服务器一致、当前新配置档在服务器也确实缺失时，不误报冲突', () => {
    const metaRaw = JSON.stringify({ activeIsolationCode: 'fresh-profile' });
    const store = makeMockStore({ [STORAGE_KEY_GLOBAL_META_ACU]: metaRaw });
    const baseline = recordSettingsLoadBaseline_ACU({
      store,
      backend: 'tavern',
      activeCode: 'fresh-profile',
      globalMetaMissing: false,
      profileSettingsMissing: true,
      profileTemplateMissing: true,
    });

    const result = inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: { [STORAGE_KEY_GLOBAL_META_ACU]: metaRaw },
    }, baseline);

    expect(result).toEqual({ conflict: false });
  });

  it('服务器写入标记或正文新于加载基线时判定为 server_newer_settings 冲突', () => {
    const metaRaw = JSON.stringify({ activeIsolationCode: '' });
    const settingsKey = getProfileSettingsKey_ACU('');
    const templateKey = getProfileTemplateKey_ACU('');
    const store = makeMockStore({
      [STORAGE_KEY_GLOBAL_META_ACU]: metaRaw,
      [settingsKey]: '{"autoUpdateEnabled":true}',
      [templateKey]: '{"mate":{"type":"chatSheets"},"sheet_0":{}}',
    });
    mockGetLoadedWrittenAt.mockReturnValue(100);
    const baseline = recordSettingsLoadBaseline_ACU({
      store,
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: false,
      profileSettingsMissing: false,
      profileTemplateMissing: false,
    });

    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [STORAGE_KEY_GLOBAL_META_ACU]: metaRaw,
        [settingsKey]: '{"autoUpdateEnabled":true}',
        [templateKey]: '{"mate":{"type":"chatSheets"},"sheet_0":{}}',
        __acuSettingsWrittenAt: 200,
      },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_newer_settings' });

    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [STORAGE_KEY_GLOBAL_META_ACU]: metaRaw,
        [settingsKey]: '{"autoUpdateEnabled":false}',
        [templateKey]: '{"mate":{"type":"chatSheets"},"sheet_0":{}}',
        __acuSettingsWrittenAt: 100,
      },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_newer_settings' });
  });

  it('globalMeta 缺失且 loadedWrittenAt 为 null 时：严格按各插件键加载原文比对，多出或内容不同均判冲突，完全一致才放行', () => {
    const settingsKey = getProfileSettingsKey_ACU('');
    const templateKey = getProfileTemplateKey_ACU('');
    const legacyProfileKey = getProfileSettingsKey_ACU('old_tag');
    const defaultSettingsRaw = '{"autoUpdateEnabled":true}';
    const defaultTemplateRaw = '{"mate":{"type":"chatSheets"},"sheet_0":{}}';
    const presetsRaw = '{"version":1,"presets":{"A":{}}}';
    const legacyProfileRaw = '{"autoUpdateEnabled":false}';

    mockGetLoadedWrittenAt.mockReturnValue(null);
    const store = makeMockStore({
      [settingsKey]: defaultSettingsRaw,
      [templateKey]: defaultTemplateRaw,
      [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: presetsRaw,
      [legacyProfileKey]: legacyProfileRaw,
    });
    const baseline = recordSettingsLoadBaseline_ACU({
      store,
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: false,
      profileTemplateMissing: false,
    });

    // 1) 内容完全一致 -> 放行
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [settingsKey]: defaultSettingsRaw,
        [templateKey]: defaultTemplateRaw,
        [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: presetsRaw,
        [legacyProfileKey]: legacyProfileRaw,
      },
    }, baseline)).toEqual({ conflict: false });

    // 2) 模板预设内容不同 -> 判冲突
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [settingsKey]: defaultSettingsRaw,
        [templateKey]: defaultTemplateRaw,
        [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: '{"version":1,"presets":{"B":{}}}',
        [legacyProfileKey]: legacyProfileRaw,
      },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_newer_settings' });

    // 3) 服务器多出旧版 allSettings / customTemplate -> 判冲突
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [settingsKey]: defaultSettingsRaw,
        [templateKey]: defaultTemplateRaw,
        [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: presetsRaw,
        [STORAGE_KEY_ALL_SETTINGS_ACU]: '{"autoUpdateEnabled":false}',
      },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_has_settings' });

    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [settingsKey]: defaultSettingsRaw,
        [templateKey]: defaultTemplateRaw,
        [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: presetsRaw,
        [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: '{"mate":{"type":"chatSheets"},"sheet_1":{}}',
      },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_has_settings' });

    // 4) 已知旧标识配置档内容在服务器不同 -> 判冲突
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [settingsKey]: defaultSettingsRaw,
        [templateKey]: defaultTemplateRaw,
        [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: presetsRaw,
        [legacyProfileKey]: '{"autoUpdateEnabled":true}',
      },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_newer_settings' });

    // 5) 存储不支持枚举键时，服务器存在非默认未知配置档 -> 仍拦住
    const noKeysStore = makeMockStore({
      [settingsKey]: defaultSettingsRaw,
      [templateKey]: defaultTemplateRaw,
    }, { withKeys: false });
    const noKeysBaseline = recordSettingsLoadBaseline_ACU({
      store: noKeysStore,
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: false,
      profileTemplateMissing: false,
    });
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [settingsKey]: defaultSettingsRaw,
        [templateKey]: defaultTemplateRaw,
        [legacyProfileKey]: legacyProfileRaw,
      },
    }, noKeysBaseline)).toMatchObject({ conflict: true, reason: 'server_has_settings' });
  });

  it('本地与服务器两侧采用统一等价比较：字符串与等价对象视为相同，不等对象判冲突', () => {
    const settingsKey = getProfileSettingsKey_ACU('');
    const templateKey = getProfileTemplateKey_ACU('');
    const presetsKey = STORAGE_KEY_TEMPLATE_PRESETS_ACU;
    mockGetLoadedWrittenAt.mockReturnValue(null);
    const store = makeMockStore({
      [settingsKey]: '{"b":2,"a":1}',
      [templateKey]: '{"mate":{"version":1,"type":"chatSheets"},"sheet_0":{"name":"表"}}',
      [presetsKey]: '{"presets":{"P":{"updatedAt":1}},"version":1}',
    });
    const baseline = recordSettingsLoadBaseline_ACU({
      store,
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: false,
      profileTemplateMissing: false,
    });

    // 等价对象（键顺序不同、类型为 object 而非 string）视为相同，不误报冲突
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [settingsKey]: { a: 1, b: 2 },
        [templateKey]: { sheet_0: { name: '表' }, mate: { type: 'chatSheets', version: 1 } },
        [presetsKey]: { version: 1, presets: { P: { updatedAt: 1 } } },
      },
    }, baseline)).toEqual({ conflict: false });

    // 内容不同对象立即判冲突
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [settingsKey]: { a: 1, b: 99 },
        [templateKey]: { sheet_0: { name: '表' }, mate: { type: 'chatSheets', version: 1 } },
        [presetsKey]: { version: 1, presets: { P: { updatedAt: 1 } } },
      },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_newer_settings' });
  });

  it('globalMeta 存在但缺默认设置时，其他设备改过模板预设（本地时间更晚或相同）均判冲突且不覆盖', () => {
    const globalMetaKey = STORAGE_KEY_GLOBAL_META_ACU;
    const presetsKey = STORAGE_KEY_TEMPLATE_PRESETS_ACU;
    const metaRaw = '{"version":1,"activeIsolationCode":""}';
    const localPresets = '{"version":1,"presets":{"A":{"v":1}}}';
    const serverPresets = '{"version":1,"presets":{"A":{"v":2}}}';

    mockGetLoadedWrittenAt.mockReturnValue(2000);
    const store = makeMockStore({
      [globalMetaKey]: metaRaw,
      [presetsKey]: localPresets,
    });
    const baseline = recordSettingsLoadBaseline_ACU({
      store,
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: false,
      profileSettingsMissing: true,
      profileTemplateMissing: true,
    });

    // 服务器时间更早（本地时间更晚）
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [globalMetaKey]: metaRaw,
        [presetsKey]: serverPresets,
        __acuSettingsWrittenAt: 1000,
      },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_newer_settings' });

    // 服务器时间与本地相同
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: {
        [globalMetaKey]: metaRaw,
        [presetsKey]: serverPresets,
        __acuSettingsWrittenAt: 2000,
      },
    }, baseline)).toMatchObject({ conflict: true, reason: 'server_newer_settings' });
  });

  it('基线任一键或键列表读取失败时不放行；持续失败不死循环；重试通过完整重载更新代次且并发共用一次请求', async () => {
    const settingsKey = getProfileSettingsKey_ACU('');
    const templateKey = getProfileTemplateKey_ACU('');
    const presetsKey = STORAGE_KEY_TEMPLATE_PRESETS_ACU;
    const rawSettings = '{"autoUpdateEnabled":true}';
    const rawTemplate = '{"mate":{"type":"chatSheets"},"sheet_0":{}}';
    const rawPresets = '{"version":1,"presets":{"A":{}}}';

    let failPresetsRead = true;
    let failKeysEnum = false;
    const map = new Map<string, string>([
      [settingsKey, rawSettings],
      [templateKey, rawTemplate],
      [presetsKey, rawPresets],
    ]);
    const flakyStore: any = {
      _isTavern: true,
      getItem: vi.fn((key: string) => {
        if (failPresetsRead && key === presetsKey) throw new Error('idb-read-error');
        return map.has(key) ? map.get(key)! : null;
      }),
      keys: vi.fn(() => {
        if (failKeysEnum) throw new Error('keys-enum-error');
        return [...map.keys()];
      }),
    };

    const reloadBaseline = vi.fn(() => {
      recordSettingsLoadBaseline_ACU({
        store: flakyStore,
        backend: 'tavern',
        activeCode: '',
        globalMetaMissing: true,
        profileSettingsMissing: false,
        profileTemplateMissing: false,
      });
    });

    const baseline1 = recordSettingsLoadBaseline_ACU({
      store: flakyStore,
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: false,
      profileTemplateMissing: false,
    });

    const serverNs = {
      [settingsKey]: rawSettings,
      [templateKey]: rawTemplate,
      [presetsKey]: rawPresets,
    };
    let resolveServerFetch: ((v: { status: 'present'; namespace: Record<string, unknown> }) => void) | null = null;
    const fetcher = vi.fn(() => new Promise<{ status: 'present'; namespace: Record<string, unknown> }>((resolve) => {
      resolveServerFetch = resolve;
    }));
    _setServerSettingsFetcherForTests_ACU(fetcher);

    // 1) 单键读取失败：未提供重载回调时拦截；提供重载回调但持续失败时仅重载一次即返回 error、不发网络请求、不死循环
    expect(inspectServerNamespaceConflict_ACU({ status: 'present', namespace: serverNs }, baseline1)).toMatchObject({
      conflict: true,
    });
    expect((await verifyServerSettingsBeforeFirstWrite_ACU()).status).toBe('error');
    const blockedRes = await verifyServerSettingsBeforeFirstWrite_ACU({ onBaselineReload: reloadBaseline });
    expect(blockedRes.status).toBe('error');
    expect(reloadBaseline).toHaveBeenCalledTimes(1);
    expect(fetcher).not.toHaveBeenCalled();
    expect(evaluateFirstWriteServerGate_ACU(flakyStore)).toMatchObject({
      allow: false,
      code: 'server_check_failed',
      shouldStartCheck: true,
    });

    // 2) 存储恢复后并发两次重试：只重载一次、只发一次服务器请求、使用新代次核对通过并放行
    failPresetsRead = false;
    reloadBaseline.mockClear();
    const epochBefore = getCurrentSettingsLoadBaseline_ACU()!.loadEpoch;
    const p1 = verifyServerSettingsBeforeFirstWrite_ACU({ onBaselineReload: reloadBaseline });
    const p2 = verifyServerSettingsBeforeFirstWrite_ACU({ onBaselineReload: reloadBaseline });
    expect(p1).toBe(p2);
    expect(reloadBaseline).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(getCurrentSettingsLoadBaseline_ACU()!.loadEpoch).toBeGreaterThan(epochBefore);

    resolveServerFetch!({ status: 'present', namespace: serverNs });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ status: 'verified', serverEmpty: false });
    expect(r2).toEqual({ status: 'verified', serverEmpty: false });
    expect(evaluateFirstWriteServerGate_ACU(flakyStore)).toEqual({ allow: true });

    // 3) 键列表读取失败：同样不放行；不传回调即使底层恢复也不静默只重采基线；传回调完整重载后放行
    failKeysEnum = true;
    const baseline2 = recordSettingsLoadBaseline_ACU({
      store: flakyStore,
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: false,
      profileTemplateMissing: false,
    });
    expect(inspectServerNamespaceConflict_ACU({ status: 'present', namespace: serverNs }, baseline2)).toMatchObject({
      conflict: true,
    });
    failKeysEnum = false;
    // 未提供完整重载回调时，不得通过旧的“仅重采基线”偷偷放行
    expect((await verifyServerSettingsBeforeFirstWrite_ACU()).status).toBe('error');

    fetcher.mockClear();
    reloadBaseline.mockClear();
    const p3 = verifyServerSettingsBeforeFirstWrite_ACU({ onBaselineReload: reloadBaseline });
    expect(reloadBaseline).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveServerFetch!({ status: 'present', namespace: serverNs });
    expect(await p3).toEqual({ status: 'verified', serverEmpty: false });
    expect(evaluateFirstWriteServerGate_ACU(flakyStore)).toEqual({ allow: true });
  });
});

describe('verifyServerSettingsBeforeFirstWrite_ACU 与就绪状态机', () => {
  it('并发核对共享同一次请求，核对进行中 isSettingsDeferredLoadPending_ACU 为 true，结束后恢复', async () => {
    recordSettingsLoadBaseline_ACU({
      store: makeMockStore(),
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: true,
      profileTemplateMissing: true,
    });

    let resolveFetch!: (value: { status: 'empty'; namespace: null }) => void;
    const fetcher = vi.fn(() => new Promise<{ status: 'empty'; namespace: null }>((resolve) => {
      resolveFetch = resolve;
    }));
    _setServerSettingsFetcherForTests_ACU(fetcher);

    const states: string[] = [];
    const unsubscribe = subscribeSettingsLoadReadiness_ACU((snap) => {
      states.push(snap.serverCheckState);
    });
    const onSettled = vi.fn();

    try {
      const p1 = verifyServerSettingsBeforeFirstWrite_ACU({ onSettled });
      const p2 = verifyServerSettingsBeforeFirstWrite_ACU({ onSettled });

      expect(p1).toBe(p2);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(isSettingsDeferredLoadPending_ACU()).toBe(true);

      resolveFetch({ status: 'empty', namespace: null });
      const res = await p1;

      expect(res).toEqual({ status: 'verified', serverEmpty: true });
      expect(isSettingsDeferredLoadPending_ACU()).toBe(false);
      expect(onSettled).toHaveBeenCalledTimes(1);
      expect(states).toEqual(['checking', 'verified']);
      expect(evaluateFirstWriteServerGate_ACU({ _isTavern: true })).toEqual({ allow: true });
    } finally {
      unsubscribe();
    }
  });

  it('在核对在飞期间发生新一次加载（loadEpoch 变更）时，丢弃陈旧核对结果', async () => {
    recordSettingsLoadBaseline_ACU({
      store: makeMockStore(),
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: true,
      profileTemplateMissing: true,
    });

    let resolveFetch!: (value: { status: 'empty'; namespace: null }) => void;
    _setServerSettingsFetcherForTests_ACU(() => new Promise((resolve) => { resolveFetch = resolve; }));

    const pending = verifyServerSettingsBeforeFirstWrite_ACU();

    // 核对尚未返回时，发生新一次加载
    recordSettingsLoadBaseline_ACU({
      store: makeMockStore(),
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: true,
      profileTemplateMissing: true,
    });

    resolveFetch({ status: 'empty', namespace: null });
    await expect(pending).resolves.toEqual({ status: 'stale' });
    // 新代次仍要求重新核对，不会被旧代次误放行
    expect(getSettingsLoadReadinessSnapshot_ACU().serverCheckState).toBe('required');
    expect(evaluateFirstWriteServerGate_ACU({ _isTavern: true, getItem: () => null })).toMatchObject({
      allow: false,
      code: 'settings_loading',
    });
  });

  it('冲突时只读回填本地命名空间不调用 persistTavernSettings_ACU，并发出可见冲突提示；命名空间不可用时不触发误重载并保持冲突拦截', async () => {
    __resetNoticeHubForTests_ACU();
    recordSettingsLoadBaseline_ACU({
      store: makeMockStore(),
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: true,
      profileTemplateMissing: true,
    });
    const serverNs = { [STORAGE_KEY_GLOBAL_META_ACU]: '{"activeIsolationCode":"device-a"}' };
    _setServerSettingsFetcherForTests_ACU(vi.fn().mockResolvedValue({ status: 'present', namespace: serverNs }));

    // 1) 本地命名空间不可用 -> hydrated=false，不误调 onConflictReload，保持 conflict 阻断并发出可见提示
    const onConflictReload = vi.fn();
    mockGetTavernNamespace.mockReturnValue(null);
    const blocked = await verifyServerSettingsBeforeFirstWrite_ACU({ onConflictReload });
    expect(blocked).toMatchObject({ status: 'conflict', hydrated: false, reloaded: false });
    expect(onConflictReload).not.toHaveBeenCalled();
    expect(getNoticeHubSnapshot_ACU().notices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'warning', text: SERVER_CONFLICT_NOTICE_TEXT_ACU }),
      ]),
    );
    expect(evaluateFirstWriteServerGate_ACU({ _isTavern: true, getItem: () => null })).toMatchObject({
      allow: false,
      code: 'server_conflict',
    });

    // 2) 本地命名空间可用 -> 只读回填且不触发 persistTavernSettings_ACU
    const localNs: Record<string, unknown> = {};
    mockGetTavernNamespace.mockReturnValue(localNs);
    expect(hydrateLocalTavernNamespaceFromServer_ACU(serverNs)).toBe(true);
    expect(localNs[STORAGE_KEY_GLOBAL_META_ACU]).toBe(serverNs[STORAGE_KEY_GLOBAL_META_ACU]);
    expect(mockPersistTavernSettings).not.toHaveBeenCalled();
  });
});
