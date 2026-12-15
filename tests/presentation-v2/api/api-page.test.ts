/**
 * ApiPage 集成 — 页面结构、面板内预设管理
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const STORAGE_KEY = 'acu_v2_ui_state';

function createSettings() {
  return {
    apiMode: 'custom',
    apiConfig: { url: 'https://alpha.test', apiKey: '', model: 'ma', useMainApi: false, max_tokens: 1000, temperature: 0.7 },
    tavernProfile: '',
    streamingEnabled: false,
    apiPresets: [
      {
        name: 'alpha',
        apiMode: 'custom',
        apiConfig: { url: 'https://alpha.test', apiKey: '', model: 'ma', useMainApi: false, max_tokens: 1000, temperature: 0.7 },
        tavernProfile: '',
      },
      {
        name: 'beta',
        apiMode: 'custom',
        apiConfig: { url: '', apiKey: '', model: '', useMainApi: true, max_tokens: 60000, temperature: 1 },
        tavernProfile: '',
      },
    ],
    defaultApiPresetName: 'alpha',
    apiPresetBindingsByChat: { 'chat-page': { presetName: 'beta', updatedAt: 1 } },
    tableApiPresetOverridesByName: {},
    contentOptimizationSettings: { apiPreset: '' },
  };
}

async function mountApiPage(settings = createSettings()) {
  vi.resetModules();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ router: { activePageId: 'api' } }));
  vi.doMock('../../../src/service/runtime/state-manager', () => ({
    settings_ACU: settings,
    currentChatFileIdentifier_ACU: 'chat-page',
    getCurrentIsolationKey_ACU: () => '',
    coreApisAreReady_ACU: true,
  }));
  vi.doMock('../../../src/service/settings/settings-service', () => ({
    saveSettings_ACU: vi.fn(() => ({ saved: true, storageType: 'memory' })),
  }));
  vi.doMock('../../../src/service/ai/ai-service', () => ({
    getConnectionManagerProfiles_ACU: () => [],
    fetchAvailableModels_ACU: vi.fn(async () => ({ success: true, models: ['m1'] })),
  }));
  const mount = await import('../../../src/presentation-v2/bootstrap/mount');
  await mount.openAcuV2App();
  return { mount, settings };
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ApiPage', () => {
  it('PC 布局保持左右等宽分栏，不把单个面板拉满', () => {
    const source = readFileSync('src/presentation-v2/pages/ApiPage.vue', 'utf8');

    expect(source).toContain('<AcuPanelGrid class="acu-v2-api-page__grid">');
    expect(source).toContain('acu-v2-api-page__spacer');
    expect(source).toContain('<DanglingReferenceBanner scope="api" />');
  });

  it('悬挂填表预设时在页面标记失效引用，不隐式改写', async () => {
    const settings = createSettings() as any;
    settings.tableApiPreset = 'ghost';
    const { mount } = await mountApiPage(settings);
    const page = document.querySelector('.acu-v2-api-page');
    expect(page!.textContent).toContain('填表 API 预设「ghost」已不存在');
    expect(page!.textContent).toContain('不会自动改动原设置');
    expect(settings.tableApiPreset).toBe('ghost');
    mount.__resetAcuV2MountForTests();
  });

  it('渲染 API 预设面板，选择和编辑集中在同一面板', async () => {
    const { mount } = await mountApiPage();

    const page = document.querySelector('.acu-v2-api-page');
    expect(page).not.toBeNull();
    expect(page!.textContent).toContain('API 预设');
    expect(page!.querySelectorAll('.acu-panel')).toHaveLength(1);
    expect(page!.textContent).not.toContain('交火模式向量服务');
    expect(page!.textContent).not.toContain('Embedding Endpoint');
    expect(page!.textContent).not.toContain('去交火模式配置');
    expect(page!.querySelector('input[placeholder*="embeddings"]')).toBeNull();
    expect(page!.textContent).not.toContain('重载');

    // Active preset shown in preset panel and opened in config panel.
    expect(page!.textContent).toContain('beta');
    expect(page!.textContent).not.toContain('流式输出');
    expect(page!.textContent).toContain('配置数据库各功能使用的 API');
    expect(page!.textContent).not.toContain('当前配置状态');
    expect(page!.textContent).not.toContain('已保存预设');
    expect(page!.textContent).toContain('预设名称');
    expect(page!.textContent).toContain('连接方式');
    expect(page!.textContent).toContain('保存当前预设');
    expect(page!.querySelector('button[title="编辑当前预设"]')).toBeNull();

    const apiPanel = Array.from(page!.querySelectorAll<HTMLElement>('.acu-panel'))
      .find(panel => panel.querySelector('.acu-panel__title')?.textContent?.includes('API 预设'))!;
    expect(Array.from(page!.querySelectorAll<HTMLElement>('.acu-panel'))[0]).toBe(apiPanel);
    // 面板里唯一的开关是预设级「API工具调用」；旧预设缺少该字段时按开启显示。
    const panelToggles = apiPanel.querySelectorAll<HTMLButtonElement>('.acu-toggle');
    expect(panelToggles).toHaveLength(1);
    expect(panelToggles[0].dataset.acuApiContextToolToggle).toBe('1');
    expect(panelToggles[0].getAttribute('aria-label')).toBe('API工具调用');
    expect(panelToggles[0].getAttribute('aria-checked')).toBe('true');
    expect(apiPanel.querySelector('button[title="新建预设"]')).not.toBeNull();
    expect(apiPanel.querySelector('button[title="删除当前预设"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('管理 API 预设');

    // No import/export buttons (API presets are sensitive)
    expect(page!.textContent).not.toContain('导入');
    expect(page!.textContent).not.toContain('导出');

    mount.__resetAcuV2MountForTests();
  });

  it('酒馆渠道的提示词后处理只展示五个语义选项', async () => {
    const settings = createSettings();
    settings.apiPresetBindingsByChat['chat-page'].presetName = 'alpha';
    const { mount } = await mountApiPage(settings);

    const page = document.querySelector('.acu-v2-api-page') as HTMLElement;
    const row = Array.from(page.querySelectorAll('.acu-form-row'))
      .find(item => (item.textContent || '').includes('提示词后处理')) as HTMLElement;
    const trigger = row.querySelector('.acu-select__trigger') as HTMLButtonElement;
    expect(trigger.disabled).toBe(false);
    trigger.click();
    await Promise.resolve();

    const options = Array.from(document.querySelectorAll('.acu-select__item')) as HTMLElement[];
    expect(options.map(option => option.textContent?.trim())).toEqual([
      '未选择',
      '合并相同角色连续的发言',
      '半严格（强制对话角色交替）',
      '严格（强制对话角色交替、用户最先）',
      '单一用户消息',
    ]);

    mount.__resetAcuV2MountForTests();
  });

  it('当前 API 配置表单可直接保存活动预设并同步当前聊天绑定', async () => {
    const { mount, settings } = await mountApiPage();

    const page = document.querySelector('.acu-v2-api-page') as HTMLElement;
    const nameRow = Array.from(page.querySelectorAll('.acu-form-row'))
      .find(row => (row.textContent || '').includes('预设名称')) as HTMLElement;
    const nameInput = nameRow.querySelector('input') as HTMLInputElement;
    expect(nameInput.value).toBe('beta');

    nameInput.value = 'beta-renamed';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();

    const saveButton = Array.from(page.querySelectorAll('button'))
      .find(btn => btn.textContent?.includes('保存当前预设')) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);
    saveButton.click();
    await Promise.resolve();

    expect(settings.apiPresets.some((preset: any) => preset.name === 'beta-renamed')).toBe(true);
    expect(settings.apiPresetBindingsByChat['chat-page'].presetName).toBe('beta-renamed');
    expect(page.textContent || '').not.toContain('已保存当前 API 预设');
    expect(document.body.textContent || '').toContain('已保存当前 API 预设');

    mount.__resetAcuV2MountForTests();
  });

  it('API 预设下拉可切换当前聊天并设置全局默认', async () => {
    const { mount, settings } = await mountApiPage();

    const trigger = document.querySelector('.acu-v2-api-page .acu-preset-dd__trigger') as HTMLButtonElement | null;
    expect(trigger).not.toBeNull();
    expect(trigger!.textContent).toContain('beta');

    trigger!.click();
    await Promise.resolve();
    const items = Array.from(document.querySelectorAll('.acu-v2-api-page .acu-preset-dd__item')) as HTMLElement[];
    items.find(item => item.textContent?.includes('alpha'))!.click();
    await Promise.resolve();
    expect(settings.apiPresetBindingsByChat['chat-page'].presetName).toBe('alpha');

    trigger!.click();
    await Promise.resolve();
    const stars = Array.from(document.querySelectorAll('.acu-v2-api-page .acu-preset-dd__star')) as HTMLButtonElement[];
    stars.find(star => star.closest('.acu-preset-dd__item')?.textContent?.includes('beta'))!.click();
    await Promise.resolve();
    expect(settings.defaultApiPresetName).toBe('beta');

    mount.__resetAcuV2MountForTests();
  });

  it('无预设时提示并可通过图标新建，第一个预设保存后自动选中', async () => {
    const emptySettings = createSettings();
    emptySettings.apiPresets = [];
    emptySettings.defaultApiPresetName = '';
    emptySettings.apiPresetBindingsByChat = {};
    const { mount, settings } = await mountApiPage(emptySettings);

    const page = document.querySelector('.acu-v2-api-page') as HTMLElement;
    expect(page.querySelector('.acu-message')).not.toBeNull();

    const createButton = Array.from(page.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => btn.getAttribute('title') === '新建预设')!;
    createButton.click();
    await Promise.resolve();

    const nameRow = Array.from(page.querySelectorAll('.acu-form-row'))
      .find(row => (row.textContent || '').includes('预设名称')) as HTMLElement;
    const nameInput = nameRow.querySelector('input') as HTMLInputElement;
    nameInput.value = 'first-api';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();

    const saveButton = Array.from(page.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => btn.textContent?.includes('保存并选中预设'))!;
    saveButton.click();
    await Promise.resolve();

    expect(settings.apiPresets.some((preset: any) => preset.name === 'first-api')).toBe(true);
    expect(settings.apiPresetBindingsByChat['chat-page'].presetName).toBe('first-api');
    expect(page.textContent || '').not.toContain('已保存当前 API 预设');
    expect(document.body.textContent || '').toContain('已保存当前 API 预设');

    mount.__resetAcuV2MountForTests();
  });
  it('自定义标签默认启用酒馆渠道，手动关闭后超时和开关保存重开仍保持', async () => {
    const settings = createSettings();
    settings.apiPresetBindingsByChat['chat-page'].presetName = 'alpha';
    const { mount } = await mountApiPage(settings);
    const page = document.querySelector('.acu-v2-api-page') as HTMLElement;
    const toggle = page.querySelector('[aria-label="通过酒馆渠道发送"]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    const timeoutRow = Array.from(page.querySelectorAll('.acu-form-row')).find(row => row.textContent?.includes('请求超时（秒）'))!;
    const input = timeoutRow.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('300');
    input.value = '75';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    toggle.click();
    await Promise.resolve();
    const save = Array.from(page.querySelectorAll('button')).find(button => button.textContent?.includes('保存当前预设'))!;
    save.click();
    await Promise.resolve();
    expect(settings.apiPresets.find(preset => preset.name === 'alpha')!.apiConfig).toMatchObject({ requestTimeoutSeconds: 75, sendViaTavern: false });
    expect(settings.apiConfig).toMatchObject({ requestTimeoutSeconds: 75, sendViaTavern: false });
    mount.__resetAcuV2MountForTests();
    const reopened = await mountApiPage(settings);
    expect(document.querySelector('[aria-label="通过酒馆渠道发送"]')!.getAttribute('aria-checked')).toBe('false');
    const restoredRow = Array.from(document.querySelectorAll('.acu-form-row')).find(row => row.textContent?.includes('请求超时（秒）'))!;
    expect((restoredRow.querySelector('input') as HTMLInputElement).value).toBe('75');
    reopened.mount.__resetAcuV2MountForTests();
  });

  it('思维强度下拉框暴露 7 档选项，旧预设无字段默认 default 且不触发虚假 dirty，修改保存并重开保持', async () => {
    const settings = createSettings();
    settings.apiPresetBindingsByChat['chat-page'].presetName = 'alpha';
    const { mount } = await mountApiPage(settings);

    const page = document.querySelector('.acu-v2-api-page') as HTMLElement;
    const row = Array.from(page.querySelectorAll('.acu-form-row'))
      .find(item => (item.textContent || '').includes('思维强度')) as HTMLElement;
    expect(row).toBeDefined();
    const trigger = row.querySelector('.acu-select__trigger') as HTMLButtonElement;
    expect(trigger.textContent?.trim()).toBe('自动（default，默认）');

    const saveButton = Array.from(page.querySelectorAll('button'))
      .find(btn => btn.textContent?.includes('保存当前预设')) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    trigger.click();
    await Promise.resolve();
    const options = Array.from(document.querySelectorAll('.acu-select__item')) as HTMLElement[];
    expect(options.map(option => option.textContent?.trim())).toEqual([
      '自动（default，默认）',
      '关闭（none）',
      '极低（minimal）',
      '低（low）',
      '中（medium）',
      '高（high）',
      '极高（xhigh）',
    ]);

    options.find(option => option.textContent?.includes('高（high）'))!.click();
    await Promise.resolve();
    expect(saveButton.disabled).toBe(false);

    saveButton.click();
    await Promise.resolve();
    expect((settings.apiPresets.find(preset => preset.name === 'alpha')!.apiConfig as any).reasoningEffort).toBe('high');
    expect((settings.apiConfig as any).reasoningEffort).toBe('high');

    mount.__resetAcuV2MountForTests();
    const reopened = await mountApiPage(settings);
    const restoredRow = Array.from(document.querySelectorAll('.acu-v2-api-page .acu-form-row'))
      .find(item => (item.textContent || '').includes('思维强度')) as HTMLElement;
    expect((restoredRow.querySelector('.acu-select__trigger') as HTMLButtonElement).textContent?.trim()).toBe('高（high）');
    reopened.mount.__resetAcuV2MountForTests();
  });

  it('新建自定义预设时思维强度默认为 default 并持久化', async () => {
    const { mount, settings } = await mountApiPage();
    const page = document.querySelector('.acu-v2-api-page') as HTMLElement;

    const createButton = Array.from(page.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => btn.getAttribute('title') === '新建预设')!;
    createButton.click();
    await Promise.resolve();

    const customModeBtn = Array.from(page.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => btn.textContent?.trim() === '自定义')!;
    customModeBtn.click();
    await Promise.resolve();

    const effortRow = Array.from(page.querySelectorAll('.acu-form-row'))
      .find(item => (item.textContent || '').includes('思维强度')) as HTMLElement;
    expect((effortRow.querySelector('.acu-select__trigger') as HTMLButtonElement).textContent?.trim()).toBe('自动（default，默认）');

    const fillInput = (label: string, value: string) => {
      const row = Array.from(page.querySelectorAll('.acu-form-row')).find(
        item => item.querySelector('.acu-form-row__label')?.textContent?.trim() === label,
      ) as HTMLElement;
      const input = row.querySelector('input') as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    fillInput('预设名称', 'new-custom');
    fillInput('端点(基础URL)', 'https://new-custom.test/v1');
    fillInput('模型名', 'gpt-5-mini');
    await Promise.resolve();

    const saveButton = Array.from(page.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => btn.textContent?.includes('保存并选中预设'))!;
    saveButton.click();
    await Promise.resolve();

    const created = settings.apiPresets.find(preset => preset.name === 'new-custom');
    expect((created?.apiConfig as any)?.reasoningEffort).toBe('default');
    mount.__resetAcuV2MountForTests();
  });

});
