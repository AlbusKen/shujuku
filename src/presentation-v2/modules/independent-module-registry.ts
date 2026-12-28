/**
 * independent-module-registry — 独立功能模块静态注册表
 *
 * 驱动「模块管理」页卡片列表与开启前轻量确认文案；
 * 仅声明静态元信息，启停权威状态由 `independent-modules-service` 与
 * `useIndependentModulesStore` 管理。
 */
import type { IndependentModuleId_ACU } from '../../service/settings/independent-modules-service';

export type IndependentModuleCategory = 'addon' | 'advanced';

export interface IndependentModuleMeta {
  id: IndependentModuleId_ACU;
  title: string;
  description: string;
  category: IndependentModuleCategory;
  pageId?: string;
  requiresEnableConfirm?: boolean;
  confirmTitle?: string;
  confirmMessage?: string;
}

export const INDEPENDENT_MODULE_REGISTRY: readonly IndependentModuleMeta[] = Object.freeze([
  {
    id: 'agent',
    title: 'Agent 世界书',
    description: '由 Agent 按条目 Skill 动态决策放行哪些世界书绿灯，与记忆填表模式完全独立。',
    category: 'addon',
    pageId: 'agent',
  },
  {
    id: 'continuation',
    title: '智能续写',
    description: '多轮 Agent 规划大纲并驱动自动续写。',
    category: 'addon',
    pageId: 'continuation',
  },
  {
    id: 'worldSimulation',
    title: '格林推演',
    description: '幕后推演主角视野外的世界变化并生成场外信号。',
    category: 'addon',
    pageId: 'world-simulation',
  },
  {
    id: 'externalImport',
    title: '外部导入',
    description: '将 TXT 文本转换为世界书条目。',
    category: 'addon',
    pageId: 'import',
  },
  {
    id: 'contentReplace',
    title: '正文替换',
    description: '正文生成完成后自动检查并执行局部替换或全文优化。',
    category: 'addon',
    pageId: 'content-replace',
  },
  {
    id: 'deskPet',
    title: '桌面宠物',
    description: '在酒馆界面展示悬浮桌宠、快捷操作菜单与气泡通知。',
    category: 'addon',
  },
  {
    id: 'sqlConsole',
    title: '存储模式',
    description: '切换原生 JSON / SQLite 存储引擎，并在 SQLite 模式下直接执行 SQL 查询或修改。',
    category: 'advanced',
    pageId: 'sql-console',
    requiresEnableConfirm: true,
    confirmTitle: '开启存储模式',
    confirmMessage: '存储模式可切换原生 JSON / SQLite 存储引擎并直接执行 SQL 语句，仅显示入口，不会自动执行危险操作。',
  },
  {
    id: 'developer',
    title: '开发者选项',
    description: '开放剧情匹配替换高级字段、扩展菜单备用入口与并发填表组数。',
    category: 'advanced',
    pageId: 'developer',
    requiresEnableConfirm: true,
    confirmTitle: '开启开发者选项',
    confirmMessage: '开发者选项会开放高级调试与底层参数入口，仅适合排查问题或高级配置使用。',
  },
]);

export function getIndependentModuleMeta(
  id: IndependentModuleId_ACU,
): IndependentModuleMeta | undefined {
  return INDEPENDENT_MODULE_REGISTRY.find((item) => item.id === id);
}
