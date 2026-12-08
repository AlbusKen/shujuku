/**
 * 桌宠动作菜单与快捷动作共用的展示类型。
 * 单独成文件：`<script setup>` 不允许 ES 模块导出，类型必须放在模块里。
 */

/** 「检测当前配置」展开后的单行结果。 */
export interface DeskPetMenuConfigRow {
  label: string;
  value: string;
}

/** 菜单内联的二次确认卡片内容（不依赖 app shell 里的 dialog host）。 */
export interface DeskPetMenuConfirm {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

/** 最新一次混合算法 / 向量表格召回的单条纪要展示项。 */
export interface DeskPetMenuRecallItem {
  rowId: string;
  indexCode: string;
  timeSpan: string;
  location: string;
  summary: string;
  chronicleText: string;
  badgeLabel: string;
  badgeTone: 'fixed' | 'ranked' | 'all';
}

/** 桌宠菜单「最近召回记录」视图状态（兼容混合算法召回与向量表格模式）。 */
export interface DeskPetMenuRecallView {
  status: 'ready' | 'empty' | 'error';
  /** 主菜单按钮右侧角标，例如 "12 条" / "暂无" / "异常"。 */
  hint: string;
  /** 顶部概览行，例如 "共 12/40 条 · 普通模式 · 3ms · 15:42:08"。 */
  metaLine: string;
  /** 触发该次召回的用户输入摘要（可为空）。 */
  queryText: string;
  emptyMessage: string;
  errorMessage: string;
  items: DeskPetMenuRecallItem[];
}
