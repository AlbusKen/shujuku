/**
 * router-store — 一级页路由（两段式导航 + 独立模块可见性）
 *
 * 设计要点：
 * - 不引 vue-router；activePageId 直接驱动主区 <component :is>
 * - sidebar 数据驱动：`visiblePages` 由 `useIndependentModulesStore().isEnabled(page.moduleId)` 决定
 * - 默认首页恒为 `'dashboard'`
 * - activePageId 持久化到 acu_v2_ui_state.router；关闭后再开保留页面
 * - 崩溃哨兵：即将渲染一页时写入 bootPending=true；首帧绘制完成后清掉。
 */
import { defineStore } from 'pinia';
import { logWarn_ACU } from '../../shared/utils';
import {
  ACU_V2_DEFAULT_PAGE_ID,
  ACU_V2_FILL_MODE_PAGE_ID,
  ACU_V2_FORM_FILL_PAGE_ID,
  ACU_V2_PAGE_REGISTRY,
} from '../router/page-registry';
import type { AcuV2Page, AcuV2PageGroup } from '../router/page-types';
import { ACU_V2_PAGE_GROUPS } from '../router/page-types';
import { useIndependentModulesStore } from './independent-modules-store';
import { readSection, writeSection } from './persistence';

const SECTION_KEY = 'router';
const LEGACY_PAGE_ID_ALIASES: Record<string, string> = {
  'basic-config': ACU_V2_FORM_FILL_PAGE_ID,
  // 填表规则已并入填表工作台。
  'table': ACU_V2_FORM_FILL_PAGE_ID,
  // 交火模式独立页已退役，全部参数并入填表与召回。
  'vector-index': ACU_V2_FILL_MODE_PAGE_ID,
  // 剧情推进已并入填表与召回。
  'plot': ACU_V2_FILL_MODE_PAGE_ID,
  // 高级工具与旧日志页统一映射到运行日志页。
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

function isPageVisible(page: AcuV2Page): boolean {
  if (page.moduleId && !useIndependentModulesStore().isEnabled(page.moduleId)) return false;
  if (page.visibleWhen && !page.visibleWhen()) return false;
  return true;
}

function defaultVisiblePageId(): string {
  return ACU_V2_DEFAULT_PAGE_ID;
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

export const useRouterStore = defineStore('acu-v2-router', {
  state: (): RouterState => {
    const activePageId = readInitialActiveId();
    persistRouterArmed_ACU(activePageId);
    return {
      activePageId,
      bootGeneration: 1,
    };
  },
  getters: {
    pageRegistry: (): readonly AcuV2Page[] => ACU_V2_PAGE_REGISTRY,
    groups: (): typeof ACU_V2_PAGE_GROUPS => ACU_V2_PAGE_GROUPS,
    visiblePages(): AcuV2Page[] {
      return ACU_V2_PAGE_REGISTRY.filter(p => isPageVisible(p));
    },
    visiblePagesByGroup(): Record<AcuV2PageGroup, AcuV2Page[]> {
      const out: Record<AcuV2PageGroup, AcuV2Page[]> = {
        memory: [],
        addons: [],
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
      if (!isPageVisible(target)) return;
      if (this.activePageId === normalizedId) return;
      this.activePageId = normalizedId;
      this.armBootPending();
    },
    /** 当前页变成不可见时回退到默认页。 */
    ensureActiveVisible(): void {
      const current = this.activePage;
      if (current && isPageVisible(current)) return;
      this.activePageId = defaultVisiblePageId();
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

/** 双 rAF：setup/onMounted 卡死时回调不会执行，哨兵保持 true。返回取消函数避免卸载后覆盖路由持久化。 */
export function scheduleRouterBootComplete_ACU(onComplete: () => void): () => void {
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null;
  const caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null;
  if (!raf) {
    onComplete();
    return () => {};
  }
  let cancelled = false;
  let outerId: number | null = null;
  let innerId: number | null = null;
  outerId = raf(() => {
    outerId = null;
    if (cancelled) return;
    innerId = raf(() => {
      innerId = null;
      if (cancelled) return;
      onComplete();
    });
  });
  return () => {
    cancelled = true;
    if (outerId !== null) {
      caf?.(outerId);
      outerId = null;
    }
    if (innerId !== null) {
      caf?.(innerId);
      innerId = null;
    }
  };
}
