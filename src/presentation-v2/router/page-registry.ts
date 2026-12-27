/**
 * page-registry — 一级页静态注册表（两段式：记忆模块 6 项 + 模块管理 1 项 + 独立功能 7 项）
 *
 * 页面 id 保持稳定；退役/合并页面通过 router-store 的 LEGACY_PAGE_ID_ALIASES 兼容。
 * 独立功能子页通过 `moduleId` 与 `useIndependentModulesStore` 绑定可见性。
 */
import { markRaw } from 'vue';
import type { AcuV2Page } from './page-types';

import DashboardPage from '../pages/DashboardPage.vue';
import ApiPage from '../pages/ApiPage.vue';
import FillModePage from '../pages/FillModePage.vue';
import FormFillPage from '../pages/FormFillPage.vue';
import DataMgmtPage from '../pages/DataMgmtPage.vue';
import LogViewerPage from '../pages/LogViewerPage.vue';
import ModuleHubPage from '../pages/ModuleHubPage.vue';
import AgentPage from '../pages/AgentPage.vue';
import ContinuationPage from '../pages/ContinuationPage.vue';
import WorldSimulationPage from '../pages/WorldSimulationPage.vue';
import ImportPage from '../pages/ImportPage.vue';
import ContentReplacePage from '../pages/ContentReplacePage.vue';
import SqlConsolePage from '../pages/SqlConsolePage.vue';
import DeveloperPage from '../pages/DeveloperPage.vue';
import { dashboardCopy } from '../copy/dashboard-copy';

/** 暂保留供 DashboardPage.vue 瘦身前编译引用；任务 4 统一清理。 */
export const FEATURE_GATE_CONTENT_REPLACE = 'content-replace';
export const FEATURE_GATE_CONTINUATION = 'continuation';
export const FEATURE_GATE_WORLD_SIMULATION = 'world-simulation';
export const FEATURE_GATE_IMPORT = 'import';

export const ACU_V2_FORM_FILL_PAGE_ID = 'form-fill';
export const ACU_V2_FILL_MODE_PAGE_ID = 'fill-mode';

export const ACU_V2_PAGE_REGISTRY: readonly AcuV2Page[] = Object.freeze([
  // 记忆模块（6 项）
  { id: 'dashboard', title: dashboardCopy.pageTitle, group: 'memory', component: markRaw(DashboardPage) },
  { id: 'api', title: 'API 配置', group: 'memory', component: markRaw(ApiPage) },
  { id: ACU_V2_FILL_MODE_PAGE_ID, title: '填表与召回', group: 'memory', component: markRaw(FillModePage) },
  { id: ACU_V2_FORM_FILL_PAGE_ID, title: '填表工作台', group: 'memory', component: markRaw(FormFillPage) },
  { id: 'data-mgmt', title: '数据管理', group: 'memory', component: markRaw(DataMgmtPage) },
  { id: 'logs', title: '运行日志', group: 'memory', component: markRaw(LogViewerPage) },

  // 独立功能（1 常驻 + 7 按模块开关挂载）
  { id: 'modules', title: '模块管理', group: 'addons', component: markRaw(ModuleHubPage) },
  { id: 'agent', title: 'Agent 世界书', group: 'addons', component: markRaw(AgentPage), moduleId: 'agent' },
  { id: 'continuation', title: '智能续写', group: 'addons', component: markRaw(ContinuationPage), moduleId: 'continuation' },
  { id: 'world-simulation', title: '格林推演', group: 'addons', component: markRaw(WorldSimulationPage), moduleId: 'worldSimulation' },
  { id: 'import', title: '外部导入', group: 'addons', component: markRaw(ImportPage), moduleId: 'externalImport' },
  { id: 'content-replace', title: '正文替换', group: 'addons', component: markRaw(ContentReplacePage), moduleId: 'contentReplace' },
  { id: 'sql-console', title: 'SQL 控制台', group: 'addons', component: markRaw(SqlConsolePage), moduleId: 'sqlConsole' },
  { id: 'developer', title: '开发者选项', group: 'addons', component: markRaw(DeveloperPage), moduleId: 'developer' },
]);

export const ACU_V2_DEFAULT_PAGE_ID = 'dashboard';
