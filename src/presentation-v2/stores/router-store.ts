/**
 * router-store — 一级页路由（D18 / P0-3 / P0-6）
 *
 * 设计要点：
 * - 不引 vue-router；activePageId 直接驱动主区 <component :is>
 * - sidebar 数据驱动：`visiblePages` 按可见性过滤注册表
 * - P0-6：activePageId 持久化到 acu_v2_ui_state.router；关闭后再开保留页面
 *   抽屉 / 滚动是页面内部状态，不在路由层处理（关闭/重开不持久化）
 * - 崩溃哨兵：即将渲染一页时写入 bootPending=true；首帧绘制完成后清掉。
 *   下次启动若仍为 true，视为上次卡死，回退到默认可见页，避免重页死循环。
 */
import { defineStore } from 'pinia';
import { logWarn_ACU } from '../../shared/utils';
import {
  ACU_V2_FILL_MODE_PAGE_ID,
  ACU_V2_FORM_FILL_PAGE_ID,
  ACU_V2_DEFAULT_PAGE_ID,
  ACU_V2_PAGE_REGISTRY,
} from '../router/page-registry';
import type { AcuV2Page, AcuV2PageGroup } from '../router/page-types';
import { ACU_V2_PAGE_GROUPS } from '../router/page-types';
import { readSection, writeSection } from './persistence';
import { settings_ACU } from '../../service/runtime/state-manager';
import { ACU_UI_TIER_RANK, useUiModeStore } from './ui-mode-store';
import { useIndependentModulesStore } from './independent-modules-store';

const SECTION_KEY = 'router';
const LEGACY_PAGE_ID_ALIASES: Record<string, string> = {
  'basic-config': ACU_V2_FORM_FILL_PAGE_ID,
  // 交火模式独立页已退役，全部参数并入填表工作台的交火模式分支。
  'vector-index': ACU_V2_FILL_MODE_PAGE_ID,
  // 填表规则已并入填表工作台。
  'table': ACU_V2_FORM_FILL_PAGE_ID,
  'advanced-tools': 'logs',
  'log-viewer': 'logs',
};

interface PersistedRouter {
  activePageId: string;
  /** true 表示该页尚未完成一次事件循环切片上的绘制。 */
  bootPending?: boolean;
}

interface RouterState {
  activePageId: string;
  isSqliteMode: boolean;
  /** D7 / 4.1 中"默认隐藏 / 受控开启"feature gate 的开关表。 */
  /** 内存代次：过期的 rAF complete 不得清掉后一页的哨兵。 */
  bootGeneration: number;
}

function normalizePageId(id: unknown): string | null {
  if (typeof id !== 'string') return null;
  return LEGACY_PAGE_ID_ALIASES[id] || id;
}

function isKnownPage(id: unknown): id is string {
  const normalized = normalizePageId(id);
  return Boolean(normalized && ACU_V2_PAGE_REGISTRY.some(p => p.id === normalized));
}

function readInitialSqliteMode(): boolean {
  return settings_ACU?.storageMode === 'sqlite';
}

function readInitialActiveId(): string {
  const persisted = readSection<PersistedRouter>(SECTION_KEY);
  if (persisted?.bootPending === true) {
    logWarn_ACU('[ACU-V2] previous page paint did not complete; falling back to the default page.');
    return defaultVisiblePageId();
  }
  if (persisted && isKnownPage(persisted.activePageId)) {
    const activePageId = normalizePageId(persisted.activePageId) || persisted.activePageId;
    const page = ACU_V2_PAGE_REGISTRY.find(p => p.id === activePageId);
    if (page && isPageVisible(page)) return activePageId;
  }
  return defaultVisiblePageId();
}

function persistRouterArmed_ACU(activePageId: string): void {
  writeSection(SECTION_KEY, { activePageId, bootPending: true } satisfies PersistedRouter);
}

function tierAllows(page: AcuV2Page): boolean {
  return !page.minUiTier || ACU_UI_TIER_RANK[useUiModeStore().tier] >= ACU_UI_TIER_RANK[page.minUiTier];
}

function isPageVisible(page: AcuV2Page): boolean {
  return tierAllows(page) && (!page.moduleId || useIndependentModulesStore().isEnabled(page.moduleId));
}

function defaultVisiblePageId(): string {
  return useUiModeStore().isBasicMode ? ACU_V2_FORM_FILL_PAGE_ID : ACU_V2_DEFAULT_PAGE_ID;
}

export const useRouterStore = defineStore('acu-v2-router', {
  state: (): RouterState => {
    const isSqliteMode = readInitialSqliteMode();
    const activePageId = readInitialActiveId();
    persistRouterArmed_ACU(activePageId);
    return {
      activePageId,
      isSqliteMode,
      bootGeneration: 1,
    };
  },
  getters: {
    pageRegistry: (): readonly AcuV2Page[] => ACU_V2_PAGE_REGISTRY,
    groups: (): typeof ACU_V2_PAGE_GROUPS => ACU_V2_PAGE_GROUPS,
    moduleEntries() {
      const modules = useIndependentModulesStore();
      return ACU_V2_PAGE_REGISTRY.flatMap(page => page.moduleId && page.minUiTier ? [{
        ...page, moduleId: page.moduleId, minUiTier: page.minUiTier,
        available: tierAllows(page), enabled: modules.isEnabled(page.moduleId),
      }] : []);
    },
    visiblePages(): AcuV2Page[] {
      return ACU_V2_PAGE_REGISTRY.filter(isPageVisible);
    },
    visiblePagesByGroup(): Record<AcuV2PageGroup, AcuV2Page[]> {
      const out: Record<AcuV2PageGroup, AcuV2Page[]> = {
        memory: [], addons: [],
      };
      for (const page of this.visiblePages) {
        out[page.group].push(page);
      }
      return out;
    },
    activePage(state): AcuV2Page | null {
      return ACU_V2_PAGE_REGISTRY.find(p => p.id === state.activePageId) ?? null;
    },
  },
  actions: {
    setActivePage(id: string): void {
      const normalizedId = normalizePageId(id);
      if (!normalizedId) return;
      const target = ACU_V2_PAGE_REGISTRY.find(p => p.id === normalizedId);
      if (!target) return;
      // 切到当前不可见的页（如功能 gate 关闭后又试图回到对应页）
      // 时拒绝切换，让 sidebar 保持一致状态
      if (!isPageVisible(target)) return;
      if (this.activePageId === normalizedId) return;
      this.activePageId = normalizedId;
      this.armBootPending();
    },
    setSqliteMode(on: boolean): void {
      this.isSqliteMode = on;
      this.ensureActiveVisible();
    },
    ensureActiveVisible(): void {
      const current = this.activePage;
      if (current && isPageVisible(current)) return;
      this.activePageId = ACU_V2_DEFAULT_PAGE_ID;
      this.armBootPending();
    },
    /** 即将渲染当前页：武装哨兵并推进代次。 */
    armBootPending(): number {
      this.bootGeneration += 1;
      persistRouterArmed_ACU(this.activePageId);
      return this.bootGeneration;
    },
    /** 当前页已交出一次事件循环切片。代次不匹配时忽略。 */
    markBootComplete(generation: number): void {
      if (generation !== this.bootGeneration) return;
      writeSection(SECTION_KEY, { activePageId: this.activePageId, bootPending: false } satisfies PersistedRouter);
    },
  },
});

/** 双 rAF：setup/onMounted 卡死时回调不会执行，哨兵保持 true。 */
export function scheduleRouterBootComplete_ACU(onComplete: () => void): void {
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null;
  if (!raf) {
    onComplete();
    return;
  }
  raf(() => {
    raf(() => {
      onComplete();
    });
  });
}
