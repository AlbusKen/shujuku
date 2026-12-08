/**
 * tests/unit/worldbook-auto-select.test.ts — T2 新角色卡世界书选择智能优化单测
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';

// ── 可变测试夹具状态 ──
let mockSettings: any;
let mockChat: any[];
let mockScope: { key: string; reliable: boolean };
let mockDeferredLoading = false;
let mockSaveResult: any = { saved: true, storageType: 'tavern' };
let mockCharBinding: { primary: string | null; additional: string[]; orderedNames: string[] };
let mockEntriesByBook: Record<string, any[]>;

const mockSaveSettings = vi.fn(() => mockSaveResult);
const mockApplyPlotSelection = vi.fn(() => {
  const store = mockSettings.plotWorldbookConfigByCharacter;
  if (store && store[mockScope.key]) {
    mockSettings.plotSettings.plotWorldbookConfig = JSON.parse(JSON.stringify(store[mockScope.key]));
  }
  return { scopeKey: mockScope.key, outcome: 'restored' as const };
});
const mockGetCharBinding = vi.fn(async () => mockCharBinding);
const mockGetEntriesByNames = vi.fn(async (names: string[]) => {
  const out: Record<string, any[]> = {};
  for (const name of names) {
    out[name] = Array.isArray(mockEntriesByBook[name]) ? mockEntriesByBook[name] : [];
  }
  return out;
});
const mockSetLorebookEntries = vi.fn();
const mockCreateLorebookEntries = vi.fn();
const mockDeleteLorebookEntries = vi.fn();
const mockResolveApiPreset = vi.fn((presetName: string) => ({
  apiMode: 'custom' as const,
  apiConfig: { url: 'https://api.example.com', apiKey: 'test', model: 'test-model' },
  tavernProfile: '',
  resolved: Boolean(presetName),
}));
const mockCallAi = vi.fn();

function resetFixtures(): void {
  mockSettings = {
    tableApiPreset: 'DB-Preset',
    apiMode: 'custom',
    apiConfig: { url: 'https://api.example.com', apiKey: 'test', model: 'test-model' },
    tavernProfile: '',
    characterSettings: {},
    plotSettings: {
      plotWorldbookConfig: {
        source: 'character',
        manualSelection: [],
        enabledEntries: {},
      },
    },
    plotWorldbookConfigByCharacter: {},
    worldbookAutoSelectByCharacter: {},
  };
  mockChat = [
    { is_user: false, mes: '你好，冒险者！欢迎来到艾尔兰大陆。' },
  ];
  mockScope = { key: 'char:alice.png', reliable: true };
  mockDeferredLoading = false;
  mockSaveResult = { saved: true, storageType: 'tavern' };
  mockCharBinding = {
    primary: 'BookA',
    additional: ['BookB'],
    orderedNames: ['BookA', 'BookB'],
  };
  mockEntriesByBook = {
    BookA: [
      { uid: 101, comment: '世界观设定：艾尔兰大陆', content: 'SECRET_CONTENT_WORLDVIEW_XYZ', keys: ['大陆'], enabled: true },
      { uid: 'str-102', comment: '主要人物：艾莉丝档案', content: 'SECRET_CONTENT_ALICE_XYZ', keys: ['艾莉丝'], enabled: true },
      { uid: 103, comment: '正文文风与HTML状态栏格式规则', content: 'SECRET_CONTENT_STYLE_XYZ', keys: ['文风'], enabled: true },
      { uid: 104, comment: '思维链CoT与破限指令', content: 'SECRET_CONTENT_COT_XYZ', keys: ['cot'], enabled: true },
      { uid: 105, comment: 'TavernDB-ACU-OutlineTable', content: 'DB_GEN_OUTLINE', enabled: true },
      { uid: 106, comment: '重要人物条目-自动生成', content: 'DB_GEN_CHAR', enabled: true },
      { uid: 107, comment: '总结条目-第1章', content: 'DB_GEN_SUMMARY', enabled: true },
      { uid: 108, comment: '小总结条目-第1轮', content: 'DB_GEN_SMALL_SUMMARY', enabled: true },
      { uid: 109, comment: '宿主已关闭的旧设定', content: 'SECRET_DISABLED', enabled: false },
    ],
    BookB: [
      { uid: 201, comment: '正文输出字数与排版格式', content: 'SECRET_CONTENT_FORMAT_BOOKB', enabled: true },
    ],
  };

  mockSaveSettings.mockReset();
  mockSaveSettings.mockImplementation(() => mockSaveResult);
  mockApplyPlotSelection.mockClear();
  mockGetCharBinding.mockClear();
  mockGetEntriesByNames.mockClear();
  mockSetLorebookEntries.mockClear();
  mockCreateLorebookEntries.mockClear();
  mockDeleteLorebookEntries.mockClear();
  mockResolveApiPreset.mockClear();
  mockCallAi.mockReset();
}

async function importServiceModule() {
  vi.resetModules();

  vi.doMock('../../src/service/runtime/state-manager', () => ({
    get settings_ACU() { return mockSettings; },
    getCurrentIsolationKey_ACU: () => '',
  }));
  vi.doMock('../../src/data/gateways/chat-gateway', () => ({
    getChatArray_ACU: () => mockChat,
  }));
  vi.doMock('../../src/data/gateways/worldbook-gateway', () => ({
    getCurrentCharacterWorldbookBinding_ACU: mockGetCharBinding,
    setLorebookEntries_ACU: mockSetLorebookEntries,
    createLorebookEntries_ACU: mockCreateLorebookEntries,
    deleteLorebookEntries_ACU: mockDeleteLorebookEntries,
  }));
  vi.doMock('../../src/service/worldbook/pipeline', () => ({
    getLorebookEntriesByNames_ACU: mockGetEntriesByNames,
  }));
  vi.doMock('../../src/service/settings/character-scope', () => ({
    resolveCurrentCharacterScope_ACU: () => mockScope,
    getCurrentCharacterScopeKey_ACU: () => mockScope.key,
  }));
  vi.doMock('../../src/service/settings/settings-service', () => ({
    saveSettings_ACU: mockSaveSettings,
    applyPlotWorldbookSelectionForCurrentCharacter_ACU: mockApplyPlotSelection,
  }));
  vi.doMock('../../src/service/settings/api-preset-service', () => ({
    resolveApiConfigByPreset_ACU: mockResolveApiPreset,
  }));
  vi.doMock('../../src/service/ai/api-call', () => ({
    callAIWithResolvedPreset_ACU: mockCallAi,
    requireResolvedApiPreset_ACU: (presetName: string, cfg: { resolved?: boolean }) => {
      if (String(presetName || '').trim() && cfg.resolved === false) {
        throw new Error(`预设 "${presetName}" 不存在`);
      }
    },
  }));
  vi.doMock('../../src/shared/settings-load-readiness', () => ({
    isSettingsDeferredLoadPending_ACU: () => mockDeferredLoading,
    subscribeSettingsDeferredLoadSettled_ACU: () => () => {},
  }));

  return await import('../../src/service/worldbook/worldbook-auto-select');
}

beforeEach(() => {
  resetFixtures();
});

describe('worldbook-auto-select 触发条件与资格判定', () => {
  it('新角色卡 + 仅开场白新对话 + 存在可选世界书条目时返回 eligible=true，并保留原黑名单词条目供 AI 判定', async () => {
    const mod = await importServiceModule();
    const res = await mod.evaluateWorldbookAutoSelectEligibility_ACU();

    expect(res.eligible).toBe(true);
    expect(res.reason).toBe('eligible');
    expect(res.charKey).toBe('char:alice.png');
    // BookA 中 101, str-102, 103(含文风/格式/规则), 104(含思维链) + BookB 201(含格式) 均应纳入候选；
    // 数据库自生成条目(105~108)和宿主关闭条目(109)应排除。
    expect(res.fillPlan.candidates.map(c => c.uid)).toEqual([101, 'str-102', 103, 104, 201]);
    expect(res.plotPlan.candidates.map(c => c.uid)).toEqual([101, 'str-102', 103, 104, 201]);
  });

  it('0 楼空对话同样视为新对话并满足触发条件', async () => {
    mockChat = [];
    const mod = await importServiceModule();
    const res = await mod.evaluateWorldbookAutoSelectEligibility_ACU();
    expect(res.eligible).toBe(true);
  });

  it('新对话仅含 init checkpoint 时不误判为旧填表历史', async () => {
    mockChat = [
      {
        is_user: false,
        mes: '开场白',
        TavernDB_ACU_IsolatedData: {
          '': {
            storageFrame: {
              checkpoint: { reason: 'init', data: {} },
              logEntries: [],
            },
          },
        },
      },
    ];
    const mod = await importServiceModule();
    const res = await mod.evaluateWorldbookAutoSelectEligibility_ACU();
    expect(res.eligible).toBe(true);
  });

  it('已存在用户消息时不触发', async () => {
    mockChat = [
      { is_user: false, mes: '开场白' },
      { is_user: true, mes: '你好' },
    ];
    const mod = await importServiceModule();
    const res = await mod.evaluateWorldbookAutoSelectEligibility_ACU();
    expect(res.eligible).toBe(false);
    expect(res.reason).toBe('not_new_chat');
  });

  it('存在旧填表历史数据时不触发', async () => {
    mockChat = [
      {
        is_user: false,
        mes: '开场白',
        TavernDB_ACU_Data: { sheet_0: { content: [['row_id', '名称'], ['r1', '旧数据']] } },
      },
    ];
    const mod = await importServiceModule();
    const res = await mod.evaluateWorldbookAutoSelectEligibility_ACU();
    expect(res.eligible).toBe(false);
    expect(res.reason).toBe('has_table_history');
  });

  it('已优化（optimized）或已拒绝（declined）的角色卡不再触发', async () => {
    const mod = await importServiceModule();

    mockSettings.worldbookAutoSelectByCharacter['char:alice.png'] = {
      status: 'optimized',
      updatedAt: 1000,
    };
    expect((await mod.evaluateWorldbookAutoSelectEligibility_ACU()).reason).toBe('already_recorded');

    mockSettings.worldbookAutoSelectByCharacter['char:alice.png'] = {
      status: 'declined',
      updatedAt: 2000,
    };
    expect((await mod.evaluateWorldbookAutoSelectEligibility_ACU()).reason).toBe('already_recorded');
  });

  it('不可靠的角色卡作用域（scope.reliable=false）不触发', async () => {
    mockScope = { key: 'fallback_chat.jsonl', reliable: false };
    const mod = await importServiceModule();
    const res = await mod.evaluateWorldbookAutoSelectEligibility_ACU();
    expect(res.eligible).toBe(false);
    expect(res.reason).toBe('unreliable_scope');
  });

  it('设置延迟加载未完成时不触发', async () => {
    mockDeferredLoading = true;
    const mod = await importServiceModule();
    const res = await mod.evaluateWorldbookAutoSelectEligibility_ACU();
    expect(res.eligible).toBe(false);
    expect(res.reason).toBe('settings_deferred_loading');
  });

  it('无绑定世界书或全部条目均为数据库生成/宿主关闭时不触发', async () => {
    const mod = await importServiceModule();

    mockCharBinding = { primary: null, additional: [], orderedNames: [] };
    expect((await mod.evaluateWorldbookAutoSelectEligibility_ACU()).reason).toBe('no_selectable_entries');

    mockCharBinding = { primary: 'BookA', additional: [], orderedNames: ['BookA'] };
    mockEntriesByBook = {
      BookA: [
        { uid: 1, comment: 'TavernDB-ACU-Main', content: 'x', enabled: true },
        { uid: 2, comment: '重要人物条目-1', content: 'x', enabled: true },
        { uid: 3, comment: '总结条目-1', content: 'x', enabled: true },
        { uid: 4, comment: '小总结条目-1', content: 'x', enabled: true },
        { uid: 5, comment: '已关闭设定', content: 'x', enabled: false },
      ],
    };
    expect((await mod.evaluateWorldbookAutoSelectEligibility_ACU()).reason).toBe('no_selectable_entries');
  });
});

describe('worldbook-auto-select 仅发送条目名称与双目标内部写回', () => {
  it('发送给 AI 的 messages 严格只包含条目名称与编号，绝对不包含条目 content 正文，且分别筛选填表与推进世界书并保留 UID 类型与空数组', async () => {
    const mod = await importServiceModule();

    mockCallAi.mockImplementation(async (messages: Array<{ role: string; content: string }>) => {
      const joined = messages.map(m => m.content).join('\n');
      // 严禁包含任何条目正文 content！
      expect(joined).not.toContain('SECRET_CONTENT_WORLDVIEW_XYZ');
      expect(joined).not.toContain('SECRET_CONTENT_ALICE_XYZ');
      expect(joined).not.toContain('SECRET_CONTENT_STYLE_XYZ');
      expect(joined).not.toContain('SECRET_CONTENT_COT_XYZ');
      expect(joined).not.toContain('SECRET_CONTENT_FORMAT_BOOKB');
      expect(joined).not.toContain('SECRET_DISABLED');

      // 必须包含条目名称与编号
      expect(joined).toContain('1. 世界观设定：艾尔兰大陆');
      expect(joined).toContain('2. 主要人物：艾莉丝档案');

      if (joined.includes('填表世界书')) {
        // 填表保留 1(uid=101) 和 2(uid='str-102')，BookB 全部排除 -> 应写 []
        return '```json\n{"selectedIds": [1, 2]}\n```';
      }
      // 推进仅保留 1(uid=101)，BookB 全部排除 -> 应写 []
      return '<think>只保留世界观</think>{"selectedIds": [1]}';
    });

    const result = await mod.runWorldbookAutoSelectForCurrentCharacter_ACU();

    expect(result.ok).toBe(true);
    expect(mockResolveApiPreset).toHaveBeenCalledWith('DB-Preset');
    expect(mockCallAi).toHaveBeenCalledTimes(2);
    // 确认使用非流式调用
    expect(mockCallAi.mock.calls[0][4]).toEqual({ streaming: false });
    expect(mockCallAi.mock.calls[1][4]).toEqual({ streaming: false });

    // 填表世界书内部选择写回：保留 number 与 string UID 原始类型，全不选的 BookB 显式写 []
    expect(mockSettings.characterSettings['char:alice.png'].worldbookConfig.enabledEntries).toEqual({
      BookA: [101, 'str-102'],
      BookB: [],
    });

    // 推进世界书同时写回按角色卡权威副本与运行时投影
    expect(mockSettings.plotWorldbookConfigByCharacter['char:alice.png'].enabledEntries).toEqual({
      BookA: [101],
      BookB: [],
    });
    expect(mockSettings.plotSettings.plotWorldbookConfig.enabledEntries).toEqual({
      BookA: [101],
      BookB: [],
    });

    // 独立持久化字段记录优化状态与统计，不污染其他字段
    expect(mockSettings.worldbookAutoSelectByCharacter['char:alice.png']).toMatchObject({
      status: 'optimized',
      fillKeptCount: 2,
      fillTotalCount: 5,
      plotKeptCount: 1,
      plotTotalCount: 5,
    });
    expect(typeof mockSettings.worldbookAutoSelectByCharacter['char:alice.png'].updatedAt).toBe('number');

    // 绝对不调用任何宿主世界书写入 API
    expect(mockSetLorebookEntries).not.toHaveBeenCalled();
    expect(mockCreateLorebookEntries).not.toHaveBeenCalled();
    expect(mockDeleteLorebookEntries).not.toHaveBeenCalled();
  });

  it('AI 失败或返回非法 JSON 时绝不覆盖原有配置，也不标记为 optimized', async () => {
    const mod = await importServiceModule();
    mockSettings.characterSettings['char:alice.png'] = {
      worldbookConfig: {
        source: 'character',
        manualSelection: [],
        enabledEntries: { BookA: [101, 'str-102', 103] },
      },
    };
    mockSettings.plotSettings.plotWorldbookConfig.enabledEntries = { BookA: [101, 103] };

    // Case 1: 非法 JSON
    mockCallAi.mockResolvedValue('抱歉，我无法按 JSON 格式输出');
    const badJsonRes = await mod.runWorldbookAutoSelectForCurrentCharacter_ACU();
    expect(badJsonRes.ok).toBe(false);
    expect(badJsonRes.code).toBe('invalid_ai_response');
    expect(mockSettings.characterSettings['char:alice.png'].worldbookConfig.enabledEntries).toEqual({
      BookA: [101, 'str-102', 103],
    });
    expect(mockSettings.plotSettings.plotWorldbookConfig.enabledEntries).toEqual({ BookA: [101, 103] });
    expect(mockSettings.worldbookAutoSelectByCharacter['char:alice.png']).toBeUndefined();
    expect(mockSaveSettings).not.toHaveBeenCalled();

    // Case 2: API 抛错
    mockCallAi.mockRejectedValue(new Error('Network timeout'));
    const errorRes = await mod.runWorldbookAutoSelectForCurrentCharacter_ACU();
    expect(errorRes.ok).toBe(false);
    expect(errorRes.code).toBe('ai_call_failed');
    expect(mockSettings.worldbookAutoSelectByCharacter['char:alice.png']).toBeUndefined();
    expect(mockSaveSettings).not.toHaveBeenCalled();
  });

  it('持久化保存失败时完整回滚 enabledEntries 与 optimized 状态', async () => {
    const mod = await importServiceModule();
    mockSaveResult = { saved: false, storageType: 'memory', code: 'storage_error', error: '磁盘写入失败' };
    mockCallAi.mockResolvedValue('{"selectedIds": [1]}');

    const res = await mod.runWorldbookAutoSelectForCurrentCharacter_ACU();
    expect(res.ok).toBe(false);
    expect(res.code).toBe('save_failed');
    expect(mockSettings.characterSettings['char:alice.png']).toBeUndefined();
    expect(mockSettings.plotWorldbookConfigByCharacter['char:alice.png']).toBeUndefined();
    expect(mockSettings.worldbookAutoSelectByCharacter['char:alice.png']).toBeUndefined();
  });

  it('用户选择暂不需要时记录 declined 并持久化', async () => {
    const mod = await importServiceModule();
    const res = mod.recordWorldbookAutoSelectDeclined_ACU('char:alice.png');

    expect(res.ok).toBe(true);
    expect(mockSettings.worldbookAutoSelectByCharacter['char:alice.png']).toMatchObject({
      status: 'declined',
    });
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
    expect((await mod.evaluateWorldbookAutoSelectEligibility_ACU()).reason).toBe('already_recorded');
  });

  it('手动单目标优化：填表与推进互不干扰且支持已有用户消息的对话', async () => {
    const mod = await importServiceModule();
    mockChat = [
      { is_user: false, mes: '开场白' },
      { is_user: true, mes: '继续冒险' },
    ];
    mockSettings.plotSettings.plotWorldbookConfig.enabledEntries = { BookA: [101, 103] };
    mockSettings.plotWorldbookConfigByCharacter['char:alice.png'] = {
      source: 'character',
      manualSelection: [],
      enabledEntries: { BookA: [101, 103] },
    };

    // 手动仅优化填表世界书
    mockCallAi.mockResolvedValueOnce('{"selectedIds": [2]}');
    const fillRes = await mod.runWorldbookAutoSelectForTarget_ACU('fill');
    expect(fillRes.ok).toBe(true);
    expect(fillRes.result?.keptCount).toBe(1);
    expect(mockSettings.characterSettings['char:alice.png'].worldbookConfig.enabledEntries).toEqual({
      BookA: ['str-102'],
      BookB: [],
    });
    // 推进世界书不受影响
    expect(mockSettings.plotSettings.plotWorldbookConfig.enabledEntries).toEqual({ BookA: [101, 103] });

    // 手动仅优化推进世界书
    mockCallAi.mockResolvedValueOnce('{"selectedIds": [1]}');
    const plotRes = await mod.runWorldbookAutoSelectForTarget_ACU('plot');
    expect(plotRes.ok).toBe(true);
    expect(plotRes.result?.keptCount).toBe(1);
    expect(mockSettings.plotSettings.plotWorldbookConfig.enabledEntries).toEqual({
      BookA: [101],
      BookB: [],
    });
    expect(mockSettings.plotWorldbookConfigByCharacter['char:alice.png'].enabledEntries).toEqual({
      BookA: [101],
      BookB: [],
    });
    // 填表世界书不受影响
    expect(mockSettings.characterSettings['char:alice.png'].worldbookConfig.enabledEntries).toEqual({
      BookA: ['str-102'],
      BookB: [],
    });
  });
});

describe('UI 交互：WorldbookEntryToolbar 手动按钮与 useWorldbookAutoSelectPrompt 弹窗联动', () => {
  const mountedApps: Array<{ app: App<Element>; el: HTMLElement }> = [];

  afterEach(() => {
    while (mountedApps.length > 0) {
      const item = mountedApps.pop()!;
      item.app.unmount();
      item.el.remove();
    }
    document.body.innerHTML = '';
  });

  it('WorldbookEntryToolbar 开启 showAutoOptimizeControl 时渲染「AI 智能选择」按钮并触发事件', async () => {
    vi.resetModules();
    const { default: WorldbookEntryToolbar } = await import('../../src/presentation-v2/components/WorldbookEntryToolbar.vue');
    const onAutoOptimize = vi.fn();

    const wrapper = defineComponent({
      setup() {
        const filter = ref('');
        return () => h(WorldbookEntryToolbar, {
          filter: filter.value,
          showEntrySelectionControls: true,
          showAutoOptimizeControl: true,
          onAutoOptimize,
        });
      },
    });

    const el = document.createElement('div');
    document.body.appendChild(el);
    const app = createApp(wrapper);
    app.mount(el);
    mountedApps.push({ app, el });

    const btn = el.querySelector<HTMLButtonElement>('[data-acu-wb-auto-optimize="1"]');
    expect(btn).not.toBeNull();
    expect(btn?.textContent?.trim()).toBe('AI 智能选择');
    btn?.click();
    await nextTick();
    expect(onAutoOptimize).toHaveBeenCalledTimes(1);
  });

  it('useWorldbookAutoSelectPrompt 在 chatRuntimeReloaded 后弹出确认框：选取消记录 declined，选确认执行优化并去重', async () => {
    vi.resetModules();
    const pinia = createPinia();
    setActivePinia(pinia);

    const mockRunAutoSelect = vi.fn(async () => ({
      ok: true,
      charKey: 'char:alice.png',
      fill: { target: 'fill' as const, bookNames: ['BookA'], totalCount: 5, keptCount: 2, enabledEntriesByBook: { BookA: [101, 'str-102'] } },
      plot: { target: 'plot' as const, bookNames: ['BookA'], totalCount: 5, keptCount: 1, enabledEntriesByBook: { BookA: [101] } },
    }));
    const mockRecordDeclined = vi.fn(() => ({ ok: true, code: 'ok' as const, changed: true }));
    const mockEvaluate = vi.fn(async () => ({
      eligible: true,
      reason: 'eligible' as const,
      charKey: 'char:alice.png',
      fillPlan: { target: 'fill' as const, bookNames: ['BookA'], candidates: [{ id: 1, bookName: 'BookA', uid: 101, name: '世界观' }] },
      plotPlan: { target: 'plot' as const, bookNames: ['BookA'], candidates: [{ id: 1, bookName: 'BookA', uid: 101, name: '世界观' }] },
    }));

    vi.doMock('../../src/service/worldbook/worldbook-auto-select', () => ({
      evaluateWorldbookAutoSelectEligibility_ACU: mockEvaluate,
      recordWorldbookAutoSelectDeclined_ACU: mockRecordDeclined,
      runWorldbookAutoSelectForCurrentCharacter_ACU: mockRunAutoSelect,
    }));

    const { notifyChatRuntimeReloaded_ACU } = await import('../../src/shared/chat-runtime-reload-signal');
    const { useDialogStore } = await import('../../src/presentation-v2/stores/dialog-store');
    const { useWorldbookAutoSelectPrompt } = await import('../../src/presentation-v2/composables/useWorldbookAutoSelectPrompt');

    const Host = defineComponent({
      setup() {
        useWorldbookAutoSelectPrompt();
        return () => h('div');
      },
    });

    const el = document.createElement('div');
    document.body.appendChild(el);
    const app = createApp(Host);
    app.use(pinia);
    app.mount(el);
    mountedApps.push({ app, el });

    const dialogStore = useDialogStore(pinia);

    // 触发首次新对话加载 -> 弹出确认框
    notifyChatRuntimeReloaded_ACU('new-chat-1.jsonl');
    await vi.waitFor(() => {
      expect(dialogStore.active?.title).toBe('优化当前角色卡的世界书选择');
    });

    // 同一个 (charKey, chatFileName) 重复触发时不重复入队
    notifyChatRuntimeReloaded_ACU('new-chat-1.jsonl');
    await Promise.resolve();
    expect(dialogStore.queue).toHaveLength(0);

    // 用户点击「确认优化」
    dialogStore.submitActive();
    await vi.waitFor(() => {
      expect(mockRunAutoSelect).toHaveBeenCalledTimes(1);
    });

    // 换一个新对话名测试用户点击「暂不需要」
    notifyChatRuntimeReloaded_ACU('new-chat-2.jsonl');
    await vi.waitFor(() => {
      expect(dialogStore.active?.title).toBe('优化当前角色卡的世界书选择');
    });
    dialogStore.cancelActive();
    await vi.waitFor(() => {
      expect(mockRecordDeclined).toHaveBeenCalledWith('char:alice.png');
    });
  });

  it('sanitizeSettingsForProfileSave_ACU 完整保留独立字段 worldbookAutoSelectByCharacter', async () => {
    vi.resetModules();
    const { sanitizeSettingsForProfileSave_ACU } = await import('../../src/data/repositories/profile-repo');
    const payload = sanitizeSettingsForProfileSave_ACU({
      characterSettings: {},
      worldbookAutoSelectByCharacter: {
        'char:alice.png': {
          status: 'optimized',
          updatedAt: 123456,
          fillKeptCount: 2,
          fillTotalCount: 5,
          plotKeptCount: 1,
          plotTotalCount: 5,
        },
      },
    });
    expect(payload.worldbookAutoSelectByCharacter).toEqual({
      'char:alice.png': {
        status: 'optimized',
        updatedAt: 123456,
        fillKeptCount: 2,
        fillTotalCount: 5,
        plotKeptCount: 1,
        plotTotalCount: 5,
      },
    });
  });

  it('面板关闭（rootShell.isOpen=false）时弹出确认框仍能将 #acu-app-v2 显露并交互，关闭后恢复隐藏', async () => {
    vi.doUnmock('../../src/service/runtime/state-manager');
    vi.doUnmock('../../src/data/gateways/chat-gateway');
    vi.doUnmock('../../src/data/gateways/worldbook-gateway');
    vi.doUnmock('../../src/service/worldbook/pipeline');
    vi.doUnmock('../../src/service/settings/character-scope');
    vi.doUnmock('../../src/service/settings/settings-service');
    vi.doUnmock('../../src/service/settings/api-preset-service');
    vi.doUnmock('../../src/service/ai/api-call');
    vi.doUnmock('../../src/shared/settings-load-readiness');
    vi.doUnmock('../../src/service/worldbook/worldbook-auto-select');
    vi.resetModules();
    vi.useFakeTimers();
    try {
      const mount = await import('../../src/presentation-v2/bootstrap/mount');
      const { useDialogStore } = await import('../../src/presentation-v2/stores/dialog-store');
      const { useRootShellStore } = await import('../../src/presentation-v2/stores/root-shell-store');

      mount.ensureAcuV2AppMounted();
      const root = document.getElementById('acu-app-v2')!;
      const pinia = mount.getAcuV2PiniaForBridge()!;
      const rootShell = useRootShellStore(pinia);
      const dialogStore = useDialogStore(pinia);

      expect(rootShell.isOpen).toBe(false);
      expect(root.style.display).toBe('none');

      const confirmPromise = dialogStore.confirm({
        title: '优化当前角色卡的世界书选择',
        message: '测试面板关闭态弹窗可见性',
        confirmLabel: '确认优化',
        cancelLabel: '暂不需要',
      });
      await nextTick();

      // 面板外壳仍保持关闭，但根容器已临时显露使 AcuDialogHost 完整可见且可交互
      expect(rootShell.isOpen).toBe(false);
      expect(root.style.display).toBe('');
      const dialogEl = root.querySelector('.acu-dialog');
      expect(dialogEl).not.toBeNull();
      expect(dialogEl?.textContent).toContain('优化当前角色卡的世界书选择');

      dialogStore.cancelActive();
      expect(await confirmPromise).toBe(false);
      await nextTick();
      vi.advanceTimersByTime(200);
      expect(root.style.display).toBe('none');

      mount.__resetAcuV2MountForTests();
    } finally {
      vi.useRealTimers();
    }
  });
});
