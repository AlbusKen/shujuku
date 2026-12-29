/**
 * 复核项 1：挂载真实 DeskPetLayer.vue 验证桌宠恢复确认卡可见性与全生命周期结算
 *
 * 覆盖：
 * - startCatchUp 关闭菜单后触发 confirmV2Recovery 时，菜单自动重新打开且确认卡可见
 * - 确认、取消、通知任务「终止」、切换聊天、Esc 关菜单、打开仪表盘、关闭桌宠、组件卸载均结算 pendingRecoveryConfirm 并复位 busy / 通知任务
 * - 新确认请求先将旧确认结算为 false
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, ref, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const runtime = {
    settings_ACU: {
      independentModules: { enabled: { deskPet: true } },
      skipUpdateFloors: 0,
      autoUpdateEnabled: true,
      autoUpdateFrequency: 1,
      autoUpdateThreshold: 3,
      defaultApiPresetName: '',
      apiPresets: [],
      plotSettings: { enabled: false },
      worldbookConfig: { injectionTarget: 'character', source: 'character', manualSelection: [] },
      characterSettings: {},
    },
    currentChatFileIdentifier_ACU: 'chat-deskpet-a',
    currentJsonTableData_ACU: { sheet_0: { name: '背包', content: [['row_id', '名']] } },
    getCurrentIsolationKey_ACU: () => '',
  };
  const prepareManualCatchUpPlan_ACU = vi.fn();
  const orchestrateManualCatchUp_ACU = vi.fn();
  return { runtime, prepareManualCatchUpPlan_ACU, orchestrateManualCatchUp_ACU };
});

const petEnabledRef = ref(true);

vi.mock('../../../src/service/runtime/state-manager', () => h.runtime);
vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => [{ is_user: false, mes: 'AI 1' }],
}));
vi.mock('../../../src/service/table/update-orchestrator', () => ({
  prepareManualCatchUpPlan_ACU: (...args: any[]) => h.prepareManualCatchUpPlan_ACU(...args),
  orchestrateManualCatchUp_ACU: (...args: any[]) => h.orchestrateManualCatchUp_ACU(...args),
}));
vi.mock('../../../src/service/settings/settings-readers', () => ({
  getCurrentTableDisplayData_ACU: vi.fn(() => ({ sheet_0: { name: '背包' } })),
  hasRuntimeTableData_ACU: vi.fn(() => true),
}));
vi.mock('../../../src/service/template/chat-scope', () => ({
  getSortedSheetKeys_ACU: vi.fn(() => ['sheet_0']),
}));
vi.mock('../../../src/service/worldbook/pipeline', () => ({
  refreshMergedDataAndNotify_ACU: vi.fn(async () => ({ degraded: false })),
}));
vi.mock('../../../src/service/template/template-preset-service', () => ({
  getActiveTemplatePresetMeta_ACU: vi.fn(() => ({ presetName: '', scope: 'global', scopeLabel: '全局' })),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-chat-record', () => ({
  resolveCurrentChatFillMode_ACU: vi.fn(() => 'hybrid'),
}));
vi.mock('../../../src/service/hybrid-algo-recall/runtime', () => ({
  getLastHybridAlgoRecallDiagnostic_ACU: vi.fn(() => null),
  subscribeHybridAlgoRecallDiagnostic_ACU: vi.fn(() => () => {}),
}));
vi.mock('../../../src/service/vector/summary-vector-index-recall-status', () => ({
  getLastVectorTableRecallDiagnostic_ACU: vi.fn(() => null),
  subscribeVectorTableRecallDiagnostic_ACU: vi.fn(() => () => {}),
}));
vi.mock('../../../src/presentation-v2/bootstrap/mount', () => ({
  getAcuV2PiniaForBridge: vi.fn(() => null),
  openAcuV2App: vi.fn(async () => undefined),
}));
vi.mock('../../../src/presentation-v2/surfaces/visualizer/open-visualizer-surface', () => ({
  openVisualizerSurface_ACU: vi.fn(async () => true),
}));
vi.mock('../../../src/presentation-v2/composables/useTaskActivity', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/presentation-v2/composables/useTaskActivity')>();
  return {
    ...actual,
    useNoticeHubState: () => {
      const original = actual.useNoticeHubState();
      return {
        ...original,
        petEnabled: petEnabledRef,
      };
    },
  };
});

import DeskPetLayer from '../../../src/presentation-v2/components/DeskPetLayer.vue';
import { getNoticeHubSnapshot_ACU, notifyNoticeSettingsChanged_ACU, __resetNoticeHubForTests_ACU } from '../../../src/shared/notice-hub';
import { notifyChatRuntimeReloaded_ACU } from '../../../src/shared/chat-runtime-reload-signal';

async function flushTicks(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
    await nextTick();
  }
}

async function waitForCondition(predicate: () => boolean, label: string, maxTurns = 80): Promise<void> {
  for (let i = 0; i < maxTurns; i += 1) {
    if (predicate()) return;
    await Promise.resolve();
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw new Error(`等待条件超时：${label}`);
}

const makeRecoverySummary = () => ({
  planId: 'plan-backup-deskpet',
  status: 'recoverable_from_recovery_backup' as const,
  isolationKey: '',
  sourceMessageIndex: 0,
  affectedSheetKeys: ['sheet_0'],
  requiresConfirmation: false,
  message: '检测到旧恢复备份，确认后可重建修复根。',
});

const makePlan = () => ({
  targetAiFloor: 5,
  targetMessageIndex: 4,
  waves: [{
    waveIndex: 0,
    startAiFloor: 3,
    endAiFloor: 5,
    messageIndices: [2, 3, 4],
    sheetKeys: ['sheet_0'],
    buckets: [],
  }],
});

let mountedApp: App<Element> | null = null;
let mountEl: HTMLElement | null = null;

async function mountDeskPetLayer() {
  document.body.innerHTML = '';
  __resetNoticeHubForTests_ACU();
  petEnabledRef.value = true;
  h.runtime.settings_ACU.independentModules.enabled.deskPet = true;
  h.runtime.currentChatFileIdentifier_ACU = 'chat-deskpet-a';
  h.runtime.getCurrentIsolationKey_ACU = () => '';
  h.prepareManualCatchUpPlan_ACU.mockReset();
  h.prepareManualCatchUpPlan_ACU.mockResolvedValue({ success: true, plan: makePlan() });
  h.orchestrateManualCatchUp_ACU.mockReset();

  setActivePinia(createPinia());
  const onOpenDashboard = vi.fn();
  mountEl = document.createElement('div');
  document.body.appendChild(mountEl);
  mountedApp = createApp(DeskPetLayer, { onOpenDashboard });
  mountedApp.mount(mountEl);
  await flushTicks();

  const petBtn = document.querySelector<HTMLElement>('.acu-desk-pet');
  expect(petBtn).not.toBeNull();

  const openMenuAndTriggerCatchUp = async () => {
    petBtn!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitForCondition(() => document.querySelector('.acu-desk-pet-menu') !== null, '桌宠菜单打开');
    const catchUpBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu button'))
      .find(btn => btn.textContent?.includes('一键追平'));
    expect(catchUpBtn).toBeDefined();
    catchUpBtn!.click();
    await waitForCondition(() => document.querySelector('.acu-desk-pet-menu__confirm') !== null, '追平计划确认卡');
    const startBtn = document.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__confirm .acu-desk-pet-menu__button.is-danger');
    expect(startBtn).not.toBeNull();
    startBtn!.click();
    await flushTicks();
  };

  return {
    onOpenDashboard,
    openMenuAndTriggerCatchUp,
    unmount: () => {
      mountedApp?.unmount();
      mountedApp = null;
      mountEl?.remove();
      mountEl = null;
    },
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  if (mountedApp) {
    mountedApp.unmount();
    mountedApp = null;
  }
  if (mountEl) {
    mountEl.remove();
    mountEl = null;
  }
});

describe('DeskPetLayer 恢复确认卡可见性与全生命周期结算', () => {
  it('startCatchUp 关闭菜单后触发恢复确认时自动重新打开菜单并展示确认卡；确认后完成追平并复位状态', async () => {
    const ctx = await mountDeskPetLayer();
    let confirmResult: boolean | null = null;
    h.orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      confirmResult = await opts.confirmV2Recovery(makeRecoverySummary());
      return { success: true, outcome: 'complete', committedBucketCount: 1, dataCommitted: true };
    });

    await ctx.openMenuAndTriggerCatchUp();
    await waitForCondition(
      () => document.querySelector('.acu-desk-pet-menu__confirm-title')?.textContent?.includes('确认从旧备份还原') === true,
      '恢复确认卡自动重新打开菜单并可见',
    );

    const confirmBtn = document.querySelector<HTMLButtonElement>('.acu-desk-pet-menu__confirm .acu-desk-pet-menu__button.is-danger');
    expect(confirmBtn).not.toBeNull();
    confirmBtn!.click();

    await waitForCondition(() => confirmResult === true, '恢复确认返回 true');
    await waitForCondition(() => getNoticeHubSnapshot_ACU().tasks.length === 0, '追平任务结束');
    expect(document.querySelector('.acu-desk-pet-menu')).toBeNull();
    await waitForCondition(
      () => (document.body.textContent || '').includes('共写入 1 段')
        || getNoticeHubSnapshot_ACU().notices.some(n => n.text.includes('共写入 1 段')),
      '完成通知已播报',
    );
  });

  it('恢复确认卡点取消时返回 false，菜单清空确认卡并复位任务与忙碌态', async () => {
    const ctx = await mountDeskPetLayer();
    let confirmResult: boolean | null = null;
    h.orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      confirmResult = await opts.confirmV2Recovery(makeRecoverySummary());
      return { success: false, outcome: 'blocked', committedBucketCount: 0, dataCommitted: false, error: '已取消' };
    });

    await ctx.openMenuAndTriggerCatchUp();
    await waitForCondition(
      () => document.querySelector('.acu-desk-pet-menu__confirm-title')?.textContent?.includes('确认从旧备份还原') === true,
      '恢复确认卡可见',
    );
    const cancelBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('.acu-desk-pet-menu__confirm button'))
      .find(btn => !btn.classList.contains('is-danger'));
    expect(cancelBtn).toBeDefined();
    cancelBtn!.click();

    await waitForCondition(() => confirmResult === false, '取消返回 false');
    await waitForCondition(() => getNoticeHubSnapshot_ACU().tasks.length === 0, '任务复位');
    expect(document.querySelector('.acu-desk-pet-menu__confirm')).toBeNull();
  });

  it('点击通知任务「终止」立即将等待中的恢复确认结算为 false 并复位任务与忙碌态', async () => {
    const ctx = await mountDeskPetLayer();
    let confirmResult: boolean | null = null;
    h.orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      confirmResult = await opts.confirmV2Recovery(makeRecoverySummary());
      return { success: false, outcome: 'stopped', committedBucketCount: 0, dataCommitted: false };
    });

    await ctx.openMenuAndTriggerCatchUp();
    await waitForCondition(
      () => document.querySelector('.acu-desk-pet-menu__confirm-title')?.textContent?.includes('确认从旧备份还原') === true,
      '恢复确认卡可见',
    );
    const task = getNoticeHubSnapshot_ACU().tasks.find(t => t.feature === '手动追平');
    expect(task?.action?.label).toBe('终止');
    task!.action!.run();

    await waitForCondition(() => confirmResult === false, '终止结算确认返回 false');
    await waitForCondition(() => getNoticeHubSnapshot_ACU().tasks.length === 0, '终止后任务复位');
    expect(document.querySelector('.acu-desk-pet-menu__confirm')).toBeNull();
  });

  it('等待恢复确认期间切换聊天立即结算为 false，清空确认卡并复位任务', async () => {
    const ctx = await mountDeskPetLayer();
    let confirmResult: boolean | null = null;
    h.orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      confirmResult = await opts.confirmV2Recovery(makeRecoverySummary());
      return { success: false, outcome: 'blocked', committedBucketCount: 0, dataCommitted: false, error: '已切换聊天' };
    });

    await ctx.openMenuAndTriggerCatchUp();
    await waitForCondition(
      () => document.querySelector('.acu-desk-pet-menu__confirm-title')?.textContent?.includes('确认从旧备份还原') === true,
      '恢复确认卡可见',
    );
    h.runtime.currentChatFileIdentifier_ACU = 'chat-deskpet-b';
    notifyChatRuntimeReloaded_ACU();

    await waitForCondition(() => confirmResult === false, '切聊天结算返回 false');
    await waitForCondition(() => getNoticeHubSnapshot_ACU().tasks.length === 0, '切聊天后任务复位');
    expect(document.querySelector('.acu-desk-pet-menu__confirm')).toBeNull();
  });

  it('连续确认请求先结算旧确认；关闭桌宠结算为 false 并复位任务', async () => {
    const ctx = await mountDeskPetLayer();
    let firstResult: boolean | null = null;
    let secondResult: boolean | null = null;
    h.orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      const p1 = opts.confirmV2Recovery(makeRecoverySummary()).then((v: boolean) => { firstResult = v; });
      const p2 = opts.confirmV2Recovery(makeRecoverySummary()).then((v: boolean) => { secondResult = v; });
      await p1;
      await p2;
      return { success: false, outcome: 'blocked', committedBucketCount: 0, dataCommitted: false };
    });

    await ctx.openMenuAndTriggerCatchUp();
    await waitForCondition(() => firstResult === false, '新确认请求先结算旧确认');
    await waitForCondition(
      () => document.querySelector('.acu-desk-pet-menu__confirm-title')?.textContent?.includes('确认从旧备份还原') === true,
      '第二个恢复确认卡可见',
    );
    petEnabledRef.value = false;
    await waitForCondition(() => secondResult === false, '关闭桌宠结算确认返回 false');
    await waitForCondition(() => getNoticeHubSnapshot_ACU().tasks.length === 0, '任务复位');
  });

  it('按 Esc 关闭菜单、组件卸载均结算等待中的恢复确认并复位任务', async () => {
    const ctx = await mountDeskPetLayer();
    let escResult: boolean | null = null;
    h.orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      escResult = await opts.confirmV2Recovery(makeRecoverySummary());
      return { success: false, outcome: 'blocked', committedBucketCount: 0, dataCommitted: false };
    });

    await ctx.openMenuAndTriggerCatchUp();
    await waitForCondition(
      () => document.querySelector('.acu-desk-pet-menu__confirm-title')?.textContent?.includes('确认从旧备份还原') === true,
      '恢复确认卡可见',
    );
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitForCondition(() => escResult === false, 'Esc 关菜单结算确认返回 false');
    await waitForCondition(() => getNoticeHubSnapshot_ACU().tasks.length === 0, 'Esc 后任务复位');

    // 组件卸载
    let unmountResult: boolean | null = null;
    h.orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      unmountResult = await opts.confirmV2Recovery(makeRecoverySummary());
      return { success: false, outcome: 'blocked', committedBucketCount: 0, dataCommitted: false };
    });
    await ctx.openMenuAndTriggerCatchUp();
    await waitForCondition(
      () => document.querySelector('.acu-desk-pet-menu__confirm-title')?.textContent?.includes('确认从旧备份还原') === true,
      '卸载前恢复确认卡可见',
    );
    ctx.unmount();
    await waitForCondition(() => unmountResult === false, '组件卸载结算确认返回 false');
    await waitForCondition(() => getNoticeHubSnapshot_ACU().tasks.length === 0, '卸载后任务复位');
  });

  it('点击打开仪表盘（openDashboard）触发时结算等待中的确认、关闭菜单并触发事件', async () => {
    const ctx = await mountDeskPetLayer();
    // 1. 常规菜单点击「打开数据库仪表盘」
    const petBtn = document.querySelector<HTMLElement>('.acu-desk-pet')!;
    petBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitForCondition(() => document.querySelector('.acu-desk-pet-menu') !== null, '菜单打开');
    const dashBtn = document.querySelector<HTMLButtonElement>('.acu-desk-pet-menu button[title="打开数据库仪表盘"]');
    expect(dashBtn).not.toBeNull();
    dashBtn!.click();
    await flushTicks();
    expect(ctx.onOpenDashboard).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.acu-desk-pet-menu')).toBeNull();

    // 2. 处于恢复确认态时触发 open-dashboard：结算确认并关闭菜单
    let dashConfirmResult: boolean | null = null;
    h.orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      dashConfirmResult = await opts.confirmV2Recovery(makeRecoverySummary());
      return { success: false, outcome: 'blocked', committedBucketCount: 0, dataCommitted: false };
    });
    await ctx.openMenuAndTriggerCatchUp();
    await waitForCondition(
      () => document.querySelector('.acu-desk-pet-menu__confirm-title')?.textContent?.includes('确认从旧备份还原') === true,
      '恢复确认卡可见',
    );
    // 找到已挂载的 DeskPetActionMenu 子组件并发出 open-dashboard 事件，验证 DeskPetLayer.openDashboard 结算恢复确认
    const findChildByEmit = (node: any): any => {
      if (!node) return null;
      if (node.component?.props && 'configInspection' in node.component.props) return node.component;
      if (node.component?.subTree) {
        const hit = findChildByEmit(node.component.subTree);
        if (hit) return hit;
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          const hit = findChildByEmit(child);
          if (hit) return hit;
        }
      }
      return null;
    };
    const menuComp = findChildByEmit((mountedApp as any)?._instance?.subTree);
    expect(menuComp).not.toBeNull();
    menuComp.emit('open-dashboard');
    await waitForCondition(() => dashConfirmResult === false, 'openDashboard 结算确认返回 false');
    await waitForCondition(() => getNoticeHubSnapshot_ACU().tasks.length === 0, 'openDashboard 后任务复位');
    expect(ctx.onOpenDashboard).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.acu-desk-pet-menu')).toBeNull();
  });

  it('复核项 4a：通过设置切换隔离标识并触发 noticeHub 设置变更时，结算等待中的恢复确认并复位任务', async () => {
    const ctx = await mountDeskPetLayer();
    let confirmResult: boolean | null = null;
    h.orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      confirmResult = await opts.confirmV2Recovery(makeRecoverySummary());
      return { success: false, outcome: 'blocked', committedBucketCount: 0, dataCommitted: false };
    });

    await ctx.openMenuAndTriggerCatchUp();
    await waitForCondition(
      () => document.querySelector('.acu-desk-pet-menu__confirm-title')?.textContent?.includes('确认从旧备份还原') === true,
      '恢复确认卡可见',
    );

    // 模拟通过设置切换隔离标识（只发 notifyNoticeSettingsChanged_ACU，不发 chat-reload）
    h.runtime.getCurrentIsolationKey_ACU = () => 'iso-from-settings';
    notifyNoticeSettingsChanged_ACU();

    await waitForCondition(() => confirmResult === false, '设置切换隔离标识应结算确认返回 false');
    await waitForCondition(() => getNoticeHubSnapshot_ACU().tasks.length === 0, '任务复位');
  });

  it('复核项 4b：确认请求到达时桌宠已关闭，直接返回 false 且不留下看不见的等待', async () => {
    const ctx = await mountDeskPetLayer();
    let confirmResult: boolean | null = null;
    let triggerConfirm!: () => void;
    const readyToConfirm = new Promise<void>(resolve => { triggerConfirm = resolve; });
    h.orchestrateManualCatchUp_ACU.mockImplementationOnce(async (_keys: any, _refresh: any, opts: any) => {
      await readyToConfirm;
      confirmResult = await opts.confirmV2Recovery(makeRecoverySummary());
      return { success: false, outcome: 'blocked', committedBucketCount: 0, dataCommitted: false };
    });

    await ctx.openMenuAndTriggerCatchUp();
    // 在恢复确认请求到达前关闭桌宠
    h.runtime.settings_ACU.independentModules.enabled.deskPet = false;
    petEnabledRef.value = false;
    notifyNoticeSettingsChanged_ACU();
    await flushTicks();

    // 现在确认请求到达：必须立即返回 false，且不渲染确认卡、不悬挂任务
    triggerConfirm();
    await waitForCondition(() => confirmResult === false, '桌宠已关闭时确认请求直接返回 false');
    await waitForCondition(() => getNoticeHubSnapshot_ACU().tasks.length === 0, '任务复位');
    expect(document.querySelector('.acu-desk-pet-menu__confirm-title')).toBeNull();
  });
});
