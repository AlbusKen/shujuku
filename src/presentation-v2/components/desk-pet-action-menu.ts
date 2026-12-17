/**
 * 桌宠动作菜单与快捷动作共用的展示类型。
 * 单独成文件：`<script setup>` 不允许 ES 模块导出，类型必须放在模块里。
 */

/** 配置检测单条状态级别：仅明确阻断/异常态标 warning/error，个人自定义开关保持 neutral。 */
export type DeskPetConfigTone = 'neutral' | 'warning' | 'error';

/** 配置检测基础格位（用于 2 列紧凑键值网格）。 */
export interface DeskPetMenuConfigField {
  id: string;
  label: string;
  value: string;
  tone: DeskPetConfigTone;
  badge?: string;
  /** 占据整行（例如表格模板、当前模式）。 */
  fullWidth?: boolean;
}

/** 功能 → API 预设绑定映射行。 */
export interface DeskPetMenuApiBinding {
  id: string;
  label: string;
  value: string;
  tone: DeskPetConfigTone;
  note?: string;
}

/** 去重后的生效 API 预设参数明细卡（不含密钥/URL/超时/max_tokens/温度）。 */
export interface DeskPetMenuApiPresetDetail {
  id: string;
  name: string;
  /** 引用该预设的功能标签列表，例如 ['填表', '剧情推进']。 */
  roles: string[];
  connectionType: '自定义 API' | '酒馆连接预设' | '酒馆主 API';
  apiToolEnabledLabel: '开' | '关';
  /** 仅酒馆连接预设模式有值。 */
  tavernProfile?: string;
  /** 仅自定义 API 且非主 API 时为 true。 */
  isCustomChannel: boolean;
  sendViaLabel?: '酒馆转发' | '直连';
  customApiFormatLabel?: string;
  modelLabel?: string;
  modelMissing?: boolean;
  endpointMissing?: boolean;
  reasoningEffortLabel?: string;
  /** 仅酒馆转发开启时有值。 */
  promptPostProcessingLabel?: string | null;
  hasBodyParams?: boolean;
  hasExcludeBodyParams?: boolean;
  hasRequestHeaders?: boolean;
  tone: DeskPetConfigTone;
  issueBadge?: string;
}

/** 配置检测常规卡片分组（基础与开关 / 填表模式 / 世界书读写）。 */
export interface DeskPetMenuConfigSection {
  id: string;
  title: string;
  fields: DeskPetMenuConfigField[];
}

/** 桌宠菜单「检测当前配置」子视图模型（纯同步只读、已脱敏）。 */
export interface DeskPetMenuConfigView {
  version: string;
  /** 主菜单按钮右侧简短提示，例如 "查看" / "已暂停"。 */
  menuHint: string;
  paused: boolean;
  checkedAtText: string;
  coreSection: DeskPetMenuConfigSection;
  fillModeSection: DeskPetMenuConfigSection;
  apiBindings: DeskPetMenuApiBinding[];
  apiPresets: DeskPetMenuApiPresetDetail[];
  worldbookSection: DeskPetMenuConfigSection;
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
