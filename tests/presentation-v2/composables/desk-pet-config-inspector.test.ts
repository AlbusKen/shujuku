/**
 * desk-pet-config-inspector 单元测试（v2 排障明细版）：
 * 1. 基础开关（接管/存储与DDL/自动填表/流式/0TK/填表提示词默认或自定义/模板）
 * 2. 五种填表模式与填表使用工具调用派生矩阵
 * 3. API 链路绑定（含「剧情推进 API」全称）与去重预设参数明细（连接方式/渠道/协议/模型/API工具调用/思维强度/后处理/附加配置有或无）
 * 4. 三层防泄露（密钥/URL/请求头/bodyParams/聊天文件名/隔离标签/世界书名/提示词正文零泄露 + 名称兜底脱敏）
 * 5. 纯同步只读（不改写 settings_ACU）
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FillMode_ACU } from '../../../src/service/fill-mode/fill-mode-preferences';
import type { DeskPetMenuConfigView } from '../../../src/presentation-v2/components/desk-pet-action-menu';

interface MockEnv {
  takeoverEnabled: boolean;
  storageMode: 'native' | 'sqlite';
  hasRuntimeTable: boolean;
  displayData: Record<string, any>;
  templateMeta: { displayName: string; scopeLabel: string };
  fillMode: FillMode_ACU;
  fillModeSource: 'chat' | 'legacy' | 'preferred';
  fillModeRecordStatus: 'recorded' | 'absent' | 'invalid' | 'no_chat';
  classicReadiness: { status: 'ready' | 'pending' | 'failed' | 'not_classic'; reason?: string; error?: string };
  hybridReadiness: { status: 'ready' | 'pending' | 'failed' | 'not_hybrid_algo'; reason?: string; error?: string };
  hybridTagHealth: {
    available: boolean;
    chronicleSheetName: string;
    hasRecallTagColumn: boolean;
    totalRows: number;
    validCount: number;
    missingCount: number;
  };
  vectorConfig: Record<string, any>;
  agentEnabled: boolean;
  agentNativeFallback: boolean;
  agentControl: { agentApiPreset: string; agentSkillApiPreset: string } | null;
  contentReplaceEnabled: boolean;
  activePlotPresetName: string;
  chatFileIdentifier: string;
  chat: any[];
  globalMeta: Record<string, any>;
  settings: Record<string, any>;
}

const DEFAULT_PROMPT_STUB = [{ role: 'SYSTEM', content: 'DEFAULT_TABLE_PROMPT_CONTENT', deletable: false, mainSlot: 'A', isMain: true, isMain2: false }];

function createDefaultEnv(): MockEnv {
  return {
    takeoverEnabled: true,
    storageMode: 'native',
    hasRuntimeTable: true,
    displayData: {
      sheet_0: {
        name: '纪要表',
        content: [['row_id', '事件']],
        sourceData: { ddl: 'CREATE TABLE summary (row_id INTEGER PRIMARY KEY, event TEXT);' },
      },
      sheet_1: {
        name: '角色表',
        content: [['row_id', '姓名']],
        sourceData: { ddl: 'CREATE TABLE chars (row_id INTEGER PRIMARY KEY, name TEXT);' },
      },
    },
    templateMeta: { displayName: '默认模板', scopeLabel: '全局' },
    fillMode: 'hybrid_algo',
    fillModeSource: 'chat',
    fillModeRecordStatus: 'recorded',
    classicReadiness: { status: 'not_classic' },
    hybridReadiness: { status: 'ready' },
    hybridTagHealth: {
      available: true,
      chronicleSheetName: '纪要表',
      hasRecallTagColumn: true,
      totalRows: 12,
      validCount: 12,
      missingCount: 0,
    },
    vectorConfig: {
      embeddingEndpoint: '',
      embeddingApiKey: '',
      embeddingModel: '',
      rerankEndpoint: '',
      rerankApiKey: '',
      rerankModel: '',
      keywordGenerationEnabled: true,
      keywordApiPreset: '',
    },
    agentEnabled: false,
    agentNativeFallback: false,
    agentControl: null,
    contentReplaceEnabled: false,
    activePlotPresetName: '主线推进预设',
    chatFileIdentifier: 'SecretRole_2026.jsonl',
    chat: [{}],
    globalMeta: { zeroTkOccupyModeGlobal: true },
    settings: {
      autoUpdateEnabled: true,
      streamingEnabled: false,
      tableFillNativeToolEnabled: false,
      charCardPrompt: JSON.parse(JSON.stringify(DEFAULT_PROMPT_STUB)),
      defaultApiPresetName: '主力预设',
      apiPresetBindingsByChat: {},
      apiMode: 'custom',
      tavernProfile: '',
      apiConfig: {
        url: 'https://api.example.com/v1',
        apiKey: 'sk-root-secret-key-999999',
        model: 'gpt-4.1',
        useMainApi: false,
        sendViaTavern: true,
      },
      apiPresets: [
        {
          name: '主力预设',
          apiMode: 'custom',
          tavernProfile: '',
          apiConfig: {
            url: 'https://relay.private.local:8443/v1?key=topsecret',
            apiKey: 'sk-proj-secret1234567890abcdef',
            model: 'claude-sonnet-4',
            useMainApi: false,
            sendViaTavern: false,
            customApiFormat: 'claude_messages',
            reasoningEffort: 'high',
            contextToolTransportEnabled: false,
            promptPostProcessing: 'strict',
            requestHeaders: '{"Authorization":"Bearer eyJhbGciOiJIUzI1NiJ9.supersecret"}',
            bodyParams: '{"private_token":"tok_99887766"}',
            excludeBodyParams: 'top_p',
          },
        },
        {
          name: '填表快模型',
          apiMode: 'custom',
          tavernProfile: '',
          apiConfig: {
            url: 'https://fast.internal/v1',
            apiKey: 'AIzaSyD1234567890abcdefghijkLMNOPQ',
            model: 'gemini-2.5-flash',
            useMainApi: false,
            sendViaTavern: true,
            customApiFormat: 'gemini_interactions',
            reasoningEffort: 'default',
            contextToolTransportEnabled: true,
            promptPostProcessing: 'merge_tools',
            requestHeaders: '',
            bodyParams: '',
            excludeBodyParams: '',
          },
        },
        {
          name: '酒馆主通道',
          apiMode: 'custom',
          tavernProfile: '',
          apiConfig: {
            url: '',
            apiKey: '',
            model: '',
            useMainApi: true,
            contextToolTransportEnabled: true,
          },
        },
        {
          name: '酒馆连接通道',
          apiMode: 'tavern',
          tavernProfile: 'ST-Profile-A',
          apiConfig: {
            url: '',
            apiKey: '',
            model: '',
            useMainApi: false,
            contextToolTransportEnabled: false,
          },
        },
      ],
      tableApiPreset: '填表快模型',
      tableApiPresetOverridesByName: {},
      plotSettings: { enabled: false },
      plotApiPreset: '',
      plotTaskApiPresetOverridesById: {},
      contentOptimizationSettings: { apiPreset: '' },
      independentModules: { enabled: { continuation: true, worldSimulation: false } },
      continuationNativeToolEnabled: false,
      worldSimulationPageEnabled: false,
      worldSimulationNativeToolEnabled: true,
      worldbookConfig: {
        injectionTarget: 'character',
        source: 'character',
        manualSelection: [],
      },
      characterSettings: {},
    },
  };
}

async function loadInspector(env: MockEnv) {
  vi.resetModules();
  vi.doMock('../../../src/shared/product-brand', () => ({
    ACU_PRODUCT_VERSION_ACU: '2.1.7',
  }));
  vi.doMock('../../../src/shared/takeover-control', () => ({
    isTakeoverEnabled_ACU: () => env.takeoverEnabled,
  }));
  vi.doMock('../../../src/data/repositories/profile-repo', () => ({
    globalMeta_ACU: env.globalMeta,
  }));
  vi.doMock('../../../src/data/gateways/chat-gateway', () => ({
    getChatArray_ACU: () => env.chat,
  }));
  vi.doMock('../../../src/service/runtime/state-manager', () => ({
    settings_ACU: env.settings,
    currentChatFileIdentifier_ACU: env.chatFileIdentifier,
  }));
  vi.doMock('../../../src/service/table/storage-mode', () => ({
    getCurrentStorageMode: () => env.storageMode,
  }));
  vi.doMock('../../../src/service/ai/prompt-builder/table-fill-tools', () => ({
    buildTableFillDefaultPromptSegments_ACU: () => JSON.parse(JSON.stringify(DEFAULT_PROMPT_STUB)),
  }));
  vi.doMock('../../../src/service/settings/settings-readers', () => ({
    hasRuntimeTableData_ACU: () => env.hasRuntimeTable,
    getCurrentTableDisplayData_ACU: () => env.displayData,
  }));
  vi.doMock('../../../src/service/template/chat-scope', () => ({
    getSortedSheetKeys_ACU: (data: Record<string, unknown>) => Object.keys(data || {}),
  }));
  vi.doMock('../../../src/service/template/template-preset-service', () => ({
    getActiveTemplatePresetMeta_ACU: () => env.templateMeta,
  }));
  vi.doMock('../../../src/service/settings/character-scope', () => ({
    getCurrentCharacterScopeKey_ACU: () => 'char:secret-card.png',
    getLegacyChatScopeKey_ACU: () => env.chatFileIdentifier,
  }));
  vi.doMock('../../../src/service/fill-mode/fill-mode-chat-record', () => ({
    resolveCurrentChatFillMode_ACU: () => ({
      mode: env.fillMode,
      source: env.fillModeSource,
      recordStatus: env.fillModeRecordStatus,
    }),
  }));
  vi.doMock('../../../src/service/fill-mode/fill-mode-gate', () => ({
    evaluatePlotPermissionForCurrentChat_ACU: () => {
      const optionalEnabled = (env as any).optionalPlotEnabled === true;
      const enabled = env.fillMode === 'llm' || env.fillMode === 'crossfire'
        ? env.settings.plotSettings?.enabled === true
        : optionalEnabled;
      if (!enabled) return { allowed: false, reason: 'plot_disabled', behavior: null };
      return { allowed: true, reason: 'allowed', behavior: null };
    },
  }));
  vi.doMock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({
    getClassicReadinessForCurrentChat_ACU: () => env.classicReadiness,
    getHybridAlgoReadinessForCurrentChat_ACU: () => env.hybridReadiness,
  }));
  vi.doMock('../../../src/service/fill-mode/recall-tag-health', () => ({
    inspectHybridAlgoRecallTagHealth_ACU: () => env.hybridTagHealth,
  }));
  vi.doMock('../../../src/service/vector/vector-memory-config', () => ({
    getCurrentVectorMemoryConfig_ACU: () => env.vectorConfig,
  }));
  vi.doMock('../../../src/service/agent/agent-worldbook-runtime-state', () => ({
    isAgentWorldbookRuntimeEnabled_ACU: () => env.agentEnabled,
    getLoadedAgentWorldbookControl_ACU: () => env.agentControl,
    isAgentWorldbookNativeFallback_ACU: () => env.agentNativeFallback,
  }));
  vi.doMock('../../../src/service/optimization/content-replace-gate', () => ({
    isContentReplaceEnabledBySettings: () => env.contentReplaceEnabled,
  }));
  vi.doMock('../../../src/service/plot/plot-logic', () => ({
    getCurrentRuntimePlotPresetName_ACU: () => env.activePlotPresetName,
  }));

  return await import('../../../src/presentation-v2/composables/desk-pet-config-inspector');
}

function findField(view: DeskPetMenuConfigView, id: string) {
  for (const section of [view.coreSection, view.fillModeSection, view.worldbookSection]) {
    const found = section.fields.find((field) => field.id === id);
    if (found) return found;
  }
  return undefined;
}

describe('desk-pet-config-inspector (v2)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('sanitizeDiagnosticText 兜底清洗误填在名称中的密钥、Bearer、URL 与 IP', async () => {
    const env = createDefaultEnv();
    const { sanitizeDiagnosticText } = await loadInspector(env);

    expect(sanitizeDiagnosticText('我的预设 sk-proj-1234567890abcdef')).toBe('我的预设 [已脱敏]');
    expect(sanitizeDiagnosticText('中转 https://relay.example.com:8443/v1?key=abc 通道')).toBe('中转 [已脱敏] 通道');
    expect(sanitizeDiagnosticText('Bearer eyJhbGciOiJIUzI1NiJ9.payload')).toBe('[已脱敏]');
    expect(sanitizeDiagnosticText('本地 192.168.1.25:3000 接口')).toBe('本地 [已脱敏] 接口');
    expect(sanitizeDiagnosticText('api_key=my_secret_value')).toBe('[已脱敏]');
    expect(sanitizeDiagnosticText('主力预设')).toBe('主力预设');
  });

  it('严格三层脱敏：视图与导出报告均不泄露密钥、URL、请求头/body/提示词原文、聊天文件名与世界书名', async () => {
    const env = createDefaultEnv();
    env.fillMode = 'crossfire';
    env.settings.plotSettings.enabled = true;
    env.settings.charCardPrompt = [{ role: 'SYSTEM', content: 'MY_SUPER_PRIVATE_CUSTOM_PROMPT_XYZ', deletable: false, mainSlot: 'A' }];
    env.vectorConfig = {
      embeddingEndpoint: 'https://emb.secret.local:9000/embeddings?auth=embkey',
      embeddingApiKey: 'sk-emb-secret-9876543210',
      embeddingModel: 'bge-m3',
      rerankEndpoint: 'https://rerank.secret.local:9001/rerank',
      rerankApiKey: 'sk-rerank-secret-1122334455',
      rerankModel: 'bge-reranker-v2',
      keywordGenerationEnabled: true,
      keywordApiPreset: '主力预设',
    };
    env.settings.characterSettings = {
      'char:secret-card.png': {
        worldbookConfig: {
          injectionTarget: 'MyPrivateCharacterLorebook',
          source: 'manual',
          manualSelection: ['SecretBookA', 'SecretBookB'],
        },
      },
    };
    env.settings.apiPresets.push({
      name: '误填Key预设 sk-proj-leakme1234567890',
      apiMode: 'custom',
      tavernProfile: '',
      apiConfig: {
        url: 'https://hidden.proxy.io/v1',
        apiKey: 'sk-never-show-0000000000',
        model: 'gpt-5',
        useMainApi: false,
        sendViaTavern: false,
        bodyParams: 'secret_body_param: 123',
        excludeBodyParams: 'top_p',
        requestHeaders: 'X-Secret: abc',
      },
    });
    env.settings.tableApiPreset = '误填Key预设 sk-proj-leakme1234567890';

    const { buildDeskPetConfigInspection, formatDeskPetConfigReport } = await loadInspector(env);
    const view = buildDeskPetConfigInspection(Date.UTC(2026, 11, 16, 8, 30, 0));
    const report = formatDeskPetConfigReport(view);
    const combined = `${JSON.stringify(view)}\n${report}`;

    const forbiddenSecrets = [
      'sk-root-secret-key-999999',
      'sk-proj-secret1234567890abcdef',
      'sk-proj-leakme1234567890',
      'sk-never-show-0000000000',
      'sk-emb-secret-9876543210',
      'sk-rerank-secret-1122334455',
      'AIzaSyD1234567890abcdefghijkLMNOPQ',
      'eyJhbGciOiJIUzI1NiJ9',
      'tok_99887766',
      'secret_body_param',
      'X-Secret',
      'MY_SUPER_PRIVATE_CUSTOM_PROMPT_XYZ',
      'relay.private.local',
      'emb.secret.local',
      'rerank.secret.local',
      'hidden.proxy.io',
      'SecretRole_2026.jsonl',
      'MyPrivateCharacterLorebook',
      'SecretBookA',
      'SecretBookB',
    ];
    for (const secret of forbiddenSecrets) {
      expect(combined).not.toContain(secret);
    }

    expect(findField(view, 'table-prompt-mode')?.value).toBe('自定义');
    expect(findField(view, 'wb-target')?.value).toBe('指定独立世界书');
    expect(findField(view, 'wb-source')?.value).toBe('手动指定 2 本');
    expect(view.apiBindings.find((b) => b.id === 'api-table')?.value).toBe('误填Key预设 [已脱敏]');
    expect(view.apiBindings.find((b) => b.id === 'api-plot')?.label).toBe('剧情推进 API');
    expect(report).toContain('附加主体参数：已填写 | 排除主体参数：已填写 | 附加请求标头：已填写');
    // 明确不含超时/max_tokens/温度
    expect(report).not.toContain('max_tokens');
    expect(report).not.toContain('温度');
    expect(report).not.toContain('超时');
  });

  it('API 预设明细完整输出行为参数并在多功共用同预设时去重', async () => {
    const env = createDefaultEnv();
    env.fillMode = 'crossfire';
    env.settings.plotSettings.enabled = true;
    env.settings.tableApiPreset = ''; // 跟随默认（主力预设）
    env.settings.plotApiPreset = ''; // 也跟随默认（主力预设）
    env.vectorConfig = {
      embeddingEndpoint: 'https://emb.local/v1',
      embeddingModel: 'bge-m3',
      keywordGenerationEnabled: true,
      keywordApiPreset: '填表快模型',
    };

    const { buildDeskPetConfigInspection } = await loadInspector(env);
    const view = buildDeskPetConfigInspection();

    // 主力预设被「填表」和「剧情推进」共用，只应出现 1 张去重预设卡
    expect(view.apiPresets).toHaveLength(2);
    const mainPreset = view.apiPresets.find((p) => p.name === '主力预设')!;
    expect(mainPreset.roles).toEqual(['填表', '剧情推进']);
    expect(mainPreset.connectionType).toBe('自定义 API');
    expect(mainPreset.sendViaLabel).toBe('直连');
    expect(mainPreset.customApiFormatLabel).toBe('Claude Messages');
    expect(mainPreset.modelLabel).toBe('claude-sonnet-4');
    expect(mainPreset.apiToolEnabledLabel).toBe('关');
    expect(mainPreset.reasoningEffortLabel).toBe('high');
    // 直连不显示提示词后处理
    expect(mainPreset.promptPostProcessingLabel).toBeNull();
    expect(mainPreset.hasBodyParams).toBe(true);
    expect(mainPreset.hasExcludeBodyParams).toBe(true);
    expect(mainPreset.hasRequestHeaders).toBe(true);
    // 个人偏好开关中性呈现，不标 warning
    expect(mainPreset.tone).toBe('neutral');

    const fastPreset = view.apiPresets.find((p) => p.name === '填表快模型')!;
    expect(fastPreset.roles).toEqual(['交火关键词']);
    expect(fastPreset.sendViaLabel).toBe('酒馆转发');
    expect(fastPreset.customApiFormatLabel).toBe('Gemini Interactions');
    expect(fastPreset.apiToolEnabledLabel).toBe('开');
    expect(fastPreset.reasoningEffortLabel).toBe('自动');
    expect(fastPreset.promptPostProcessingLabel).toBe('合并同角色(含工具)');
    expect(fastPreset.hasBodyParams).toBe(false);
  });

  it('五种填表模式精确派生，含填表使用工具调用归属「填表模式」组', async () => {
    // 1. classic
    const classicEnv = createDefaultEnv();
    classicEnv.fillMode = 'classic';
    classicEnv.classicReadiness = { status: 'pending', reason: 'table_not_loaded' };
    classicEnv.settings.tableFillNativeToolEnabled = true;
    classicEnv.settings.plotSettings.enabled = true;
    const classicView = (await loadInspector(classicEnv)).buildDeskPetConfigInspection();
    expect(findField(classicView, 'table-fill-native-tool')?.value).toBe('开');
    expect(classicView.fillModeSection.fields.some((f) => f.id === 'table-fill-native-tool')).toBe(true);
    expect(findField(classicView, 'fill-mode-derived')?.value).toBe('未就绪');
    expect(classicView.apiBindings.find((b) => b.id === 'api-plot')).toBeUndefined();

    // 2. hybrid_algo
    const hybridEnv = createDefaultEnv();
    hybridEnv.fillMode = 'hybrid_algo';
    hybridEnv.hybridTagHealth = {
      available: true,
      chronicleSheetName: '纪要表',
      hasRecallTagColumn: true,
      totalRows: 20,
      validCount: 16,
      missingCount: 4,
    };
    const hybridView = (await loadInspector(hybridEnv)).buildDeskPetConfigInspection();
    expect(findField(hybridView, 'fill-mode-derived')?.value).toBe('缺失 4/20 条标签');
    expect(findField(hybridView, 'fill-mode-derived')?.tone).toBe('warning');
    expect(findField(hybridView, 'fill-mode-plot')?.value).toBe('关');
    expect(hybridView.apiBindings.find((b) => b.id === 'api-plot')).toBeUndefined();

    (hybridEnv as any).optionalPlotEnabled = true;
    const hybridPlotOnView = (await loadInspector(hybridEnv)).buildDeskPetConfigInspection();
    expect(findField(hybridPlotOnView, 'fill-mode-plot')?.value).toBe('开 · 主线推进预设');
    expect(hybridPlotOnView.apiBindings.find((b) => b.id === 'api-plot')?.label).toBe('剧情推进 API');

    // 3. vector（Embedding + Rerank 均必填）
    const vectorEnv = createDefaultEnv();
    vectorEnv.fillMode = 'vector';
    vectorEnv.vectorConfig = { embeddingEndpoint: 'https://emb.local/v1', embeddingModel: 'bge-m3', rerankEndpoint: '', rerankModel: '' };
    const vectorView = (await loadInspector(vectorEnv)).buildDeskPetConfigInspection();
    expect(findField(vectorView, 'fill-mode-derived')?.value).toBe('Rerank 未配齐');
    expect(findField(vectorView, 'fill-mode-derived')?.tone).toBe('error');

    // 4. llm
    const llmEnv = createDefaultEnv();
    llmEnv.fillMode = 'llm';
    llmEnv.settings.plotSettings.enabled = true;
    llmEnv.settings.plotApiPreset = '酒馆连接通道';
    const llmView = (await loadInspector(llmEnv)).buildDeskPetConfigInspection();
    expect(findField(llmView, 'fill-mode-derived')?.value).toBe('开 · 主线推进预设');
    expect(llmView.apiBindings.find((b) => b.id === 'api-plot')?.label).toBe('剧情推进 API');
    expect(llmView.apiPresets.find((p) => p.name === '酒馆连接通道')?.tavernProfile).toBe('ST-Profile-A');
  });

  it('基础开关包含流式输出与填表提示词默认态，不含静默模式与数据隔离；SQLite DDL 与按需扩展派生正确', async () => {
    const env = createDefaultEnv();
    env.takeoverEnabled = false;
    env.storageMode = 'sqlite';
    env.settings.streamingEnabled = true;
    env.displayData = {
      sheet_0: { name: '表A', content: [['row_id', '名称']], sourceData: { ddl: '' } },
    };
    env.agentEnabled = true;
    env.agentNativeFallback = true;
    env.agentControl = { agentApiPreset: '主力预设', agentSkillApiPreset: '填表快模型' };
    env.contentReplaceEnabled = true;
    env.settings.contentOptimizationSettings = { apiPreset: '失效优化预设' };
    env.settings.independentModules.enabled.worldSimulation = true;
    env.chat = [{
      _qrf_continuation: {
        settings: { apiPresetMode: 'fixed', fixedApiPresetName: '酒馆主通道', agentApiPresets: {} },
      },
      _qrf_world_simulation: {
        settings: { apiPresetMode: 'current', fixedApiPresetName: '', agentApiPresets: { director: { mode: 'fixed', presetName: '主力预设' } } },
      },
    }];

    const { buildDeskPetConfigInspection } = await loadInspector(env);
    const view = buildDeskPetConfigInspection();

    expect(view.paused).toBe(true);
    expect(view.menuHint).toBe('已暂停');
    expect(findField(view, 'streaming')?.value).toBe('开');
    expect(findField(view, 'streaming')?.tone).toBe('neutral');
    expect(findField(view, 'auto-update')?.value).toBe('开');
    expect(findField(view, 'table-prompt-mode')?.value).toBe('默认');
    expect(findField(view, 'storage-mode')?.badge).toBe('缺 DDL 1/1');
    expect(findField(view, 'storage-mode')?.tone).toBe('warning');
    expect(view.coreSection.fields.map((f) => f.label)).not.toContain('静默模式');
    expect(view.coreSection.fields.map((f) => f.label)).not.toContain('数据隔离');

    expect(view.apiBindings.find((b) => b.id === 'api-agent')?.label).toBe('前置控制 Agent API');
    expect(view.apiBindings.find((b) => b.id === 'api-agent')?.value).toContain('原生降级');
    expect(view.apiBindings.find((b) => b.id === 'api-content-replace')?.tone).toBe('error');
    expect(view.apiBindings.find((b) => b.id === 'api-continuation')?.value).toContain('纯工具关');
    expect(view.apiBindings.find((b) => b.id === 'api-simulation')?.value).toContain('纯工具开');
  });

  it('纯只读读取不改写 settings_ACU.characterSettings', async () => {
    const env = createDefaultEnv();
    env.settings.characterSettings = {};
    const { buildDeskPetConfigInspection } = await loadInspector(env);
    buildDeskPetConfigInspection();
    expect(Object.keys(env.settings.characterSettings)).toEqual([]);
  });

  it('SQLite 表首列为 null 占位表头时保留 null 传给 DDL 校验，不误报 DDL 异常', async () => {
    const env = createDefaultEnv();
    env.storageMode = 'sqlite';
    env.displayData = {
      sheet_0: {
        name: '角色表',
        content: [[null, '名称']],
        sourceData: {
          ddl: 'CREATE TABLE roles (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT -- 名称\n);',
        },
      },
    };
    const { buildDeskPetConfigInspection } = await loadInspector(env);
    const view = buildDeskPetConfigInspection();
    expect(findField(view, 'storage-mode')?.badge).toBe('DDL 已适配');
    expect(findField(view, 'storage-mode')?.tone).toBe('neutral');
  });
});
