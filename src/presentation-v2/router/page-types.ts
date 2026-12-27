/**
 * page-types — 一级页注册项的类型契约
 *
 * - id：唯一标识，全局稳定，setActivePage(id) / 外部深链均使用它
 * - title：sidebar 显示文案
 * - group：两段式分组之一（'memory' | 'addons'）
 * - component：Vue 组件，在主区通过 <component :is> 渲染
 *
 * 可见性控制（按出现顺序短路求值）：
 * - moduleId：独立功能模块 ID；仅当对应模块在 independent-modules-store 中启用时可见
 * - visibleWhen：兜底自定义函数，true 才可见；不写视为 true
 */
import type { Component } from 'vue';
import type { IndependentModuleId_ACU } from '../../service/settings/independent-modules-service';

export type AcuV2PageGroup = 'memory' | 'addons';

export interface AcuV2Page {
  id: string;
  title: string;
  group: AcuV2PageGroup;
  component: Component;
  moduleId?: IndependentModuleId_ACU;
  visibleWhen?: () => boolean;
}

export interface AcuV2PageGroupMeta {
  id: AcuV2PageGroup;
  title: string;
}

export const ACU_V2_PAGE_GROUPS: readonly AcuV2PageGroupMeta[] = [
  { id: 'memory', title: '记忆模块' },
  { id: 'addons', title: '独立功能' },
];
