import { markRaw } from 'vue';
import type { AcuV2Page } from './page-types';


import DashboardPage from '../pages/DashboardPage.vue';
import FillModePage from '../pages/FillModePage.vue';
import FormFillPage from '../pages/FormFillPage.vue';
import PlotPage from '../pages/PlotPage.vue';
import ApiPage from '../pages/ApiPage.vue';
import AgentPage from '../pages/AgentPage.vue';
import ContinuationPage from '../pages/ContinuationPage.vue';
import WorldSimulationPage from '../pages/WorldSimulationPage.vue';
import ImportPage from '../pages/ImportPage.vue';
import DataMgmtPage from '../pages/DataMgmtPage.vue';
import ContentReplacePage from '../pages/ContentReplacePage.vue';
import AdvancedToolsPage from '../pages/AdvancedToolsPage.vue';
import DeveloperPage from '../pages/DeveloperPage.vue';
import { dashboardCopy } from '../copy/dashboard-copy';
import { fillModeCopy } from '../copy/fill-mode-copy';
import ModuleHubPage from '../pages/ModuleHubPage.vue';
import DeskPetPage from '../pages/DeskPetPage.vue';
import SqlConsolePage from '../pages/SqlConsolePage.vue';
import { plotCopy } from '../copy/plot-copy';

export const ACU_V2_FORM_FILL_PAGE_ID = 'form-fill';
export const ACU_V2_FILL_MODE_PAGE_ID = 'fill-mode';

export const ACU_V2_PLOT_PAGE_ID = 'plot';
export const ACU_V2_PAGE_REGISTRY: readonly AcuV2Page[] = Object.freeze([

  { id: 'dashboard', title: dashboardCopy.pageTitle, group: 'memory', component: markRaw(DashboardPage) },
  { id: ACU_V2_FILL_MODE_PAGE_ID, title: fillModeCopy.pageTitle, group: 'memory', component: markRaw(FillModePage) },
  { id: ACU_V2_FORM_FILL_PAGE_ID, title: '填表工作台', group: 'memory', component: markRaw(FormFillPage) },
  { id: ACU_V2_PLOT_PAGE_ID, title: plotCopy.pageTitle, group: 'memory', component: markRaw(PlotPage) },
  { id: 'api', title: 'API', group: 'memory', component: markRaw(ApiPage) },
  { id: 'data-mgmt', title: '数据管理', group: 'memory', component: markRaw(DataMgmtPage) },
  { id: 'logs', title: '运行日志', group: 'memory', component: markRaw(AdvancedToolsPage) },
  { id: 'modules', title: '模块中心', group: 'addons', component: markRaw(ModuleHubPage), minUiTier: 'medium' },
  { id: 'agent', title: 'Agent 世界书', group: 'addons', component: markRaw(AgentPage),
    moduleId: 'agent', minUiTier: 'medium', description: '为当前角色卡配置世界书接管，发送前由 Agent 筛选条目。' },
  { id: 'continuation', title: '智能续写', group: 'addons', component: markRaw(ContinuationPage),
    moduleId: 'continuation', minUiTier: 'medium', description: '按目标和大纲继续创作当前聊天。' },
  { id: 'import', title: '外部导入', group: 'addons', component: markRaw(ImportPage),
    moduleId: 'externalImport', minUiTier: 'medium', description: '将外部文本导入聊天与表格。' },
  { id: 'desk-pet', title: '桌面宠物', group: 'addons', component: markRaw(DeskPetPage),
    moduleId: 'deskPet', minUiTier: 'medium', description: '显示桌宠、通知气泡与快捷操作。' },
  { id: 'world-simulation', title: '格林推演', group: 'addons', component: markRaw(WorldSimulationPage),
    moduleId: 'worldSimulation', minUiTier: 'high', description: '根据聊天内容持续推演世界变化。' },
  { id: 'content-replace', title: '正文替换', group: 'addons', component: markRaw(ContentReplacePage),
    moduleId: 'contentReplace', minUiTier: 'high', description: '按规则替换或重写 AI 回复。' },
  { id: 'sql-console', title: 'SQL 控制台', group: 'addons', component: markRaw(SqlConsolePage),
    moduleId: 'sqlConsole', minUiTier: 'high', description: '查看表结构或执行 SQL，写操作会修改聊天数据库。' },
  { id: 'developer', title: '开发者选项', group: 'addons', component: markRaw(DeveloperPage),
    moduleId: 'developer', minUiTier: 'high', description: '配置高级调试和开发工具。' },
]);

export const ACU_V2_DEFAULT_PAGE_ID = 'dashboard';
