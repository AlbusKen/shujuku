/**
 * fill-mode-copy — 填表模式页文案。
 *
 * 五种模式的完整名称、简介与优缺点集中在此，供下拉菜单与说明面板共用。
 */
import type { FillMode_ACU } from '../../service/fill-mode/fill-mode-preferences';
import type { FillModeBackfillInfo_ACU } from '../../service/fill-mode/fill-mode-backfill';

export interface FillModeIntro {
  label: string;
  summary: string;
  pros: string;
  cons: string;
}

export const FILL_MODE_INTROS: Record<FillMode_ACU, FillModeIntro> = {
  classic: {
    label: '经典表格模式',
    summary: '稳定的经典模式，把纪要交给大总结逐步归纳。',
    pros: '快速且无感，无需额外配置，也不会增加请求次数。',
    cons: '大总结可能会压缩部分细节。',
  },
  vector: {
    label: '向量表格模式',
    summary: '用 Embedding 和 Rerank 直接挑出与当前剧情相关的纪要并转为蓝灯注入，不触发剧情推进。',
    pros: '快速且无感，写正文前不额外调用 AI。',
    cons: '需要单独配置向量参数；准确度不如 AI 逻辑召回。',
  },
  llm: {
    label: 'LLM模型逻辑召回模式',
    summary: '剧情推进 AI 先看纪要目录并输出关键词，用来触发对应的记忆条目给正文 AI。',
    pros: '无可比拟的精准。',
    cons: '每次写正文前需额外调用一次 AI 分析记忆。',
  },
  crossfire: {
    label: '交火模式',
    summary: '先用关键词和向量筛选并重排纪要，再交给 AI 做逻辑分析。',
    pros: '结合向量模式与 AI 召回两者的优点。',
    cons: '既要配置向量参数，写正文前也会额外调用一次 AI。',
  },
  hybrid_algo: {
    label: '混合算法召回（实验）',
    summary: '在纪要表新增「召回标签」列构建动态可置信池，以本地 5 路纯算法融合重排自动挑出相关纪要（支持普通与零层单楼模式）。',
    pros: '毫秒级（<5ms）本地确定性召回，无需 Embedding/Rerank 或额外 AI 请求，零额外 API 费用与耗时，支持普通与零层单楼模式。',
    cons: '已有纪要的对话切入时需确认后由 AI 分批补充缺失的「召回标签」；极端纯抽象隐喻推理略弱于大模型。',
  },
};

export const fillModeCopy = {
  pageTitle: '填表模式',
  nav: {
    mode: '填表模式',
    plot: '剧情推进',
  },
  reject: {
    title: '无法切换填表模式',
    message(reason: string, currentLabel: string, error?: string): string {
      if (reason === 'classic_locked') {
        return `当前聊天使用「${currentLabel}」，暂无法直接启用经典表格模式。${error ? `原因：${error}` : ''}`;
      }
      if (reason === 'record_invalid') {
        return '当前对话的填表模式记录无法识别，为避免模板与纪要状态错乱，已拒绝切换填表模式。';
      }
      if (reason === 'no_active_chat') {
        return '当前没有打开的对话，无法切换对话的填表模式。点击五角星可以设置新对话的偏好模式。';
      }
      if (reason === 'classic_enable_failed') {
        return `无法启用经典表格模式，当前对话仍使用「${currentLabel}」。${error ? `原因：${error}` : ''}`;
      }
      if (reason === 'classic_disable_failed') {
        return `无法退出经典表格模式，当前对话仍使用经典表格模式。${error ? `原因：${error}` : ''}`;
      }
      if (reason === 'hybrid_algo_chronicle_not_empty') {
        return `当前对话的纪要表已有数据，需确认补充缺失的「召回标签」后方可切入「混合算法召回（实验）」。${error ? `详情：${error}` : ''}`;
      }
      if (reason === 'hybrid_algo_zero_layer_locked') {
        return `当前对话已激活零层单楼模式，禁止切换入或切出「混合算法召回（实验）」。请在开启零层前选好模式，或设为新对话默认偏好后新开对话再启零层。${error ? `详情：${error}` : ''}`;
      }
      if (reason === 'hybrid_algo_enable_failed') {
        return `无法启用混合算法召回（实验），当前对话仍使用「${currentLabel}」。${error ? `原因：${error}` : ''}`;
      }
      if (reason === 'hybrid_algo_disable_failed') {
        return `无法退出混合算法召回（实验），当前对话仍使用混合算法召回（实验）。${error ? `原因：${error}` : ''}`;
      }
      if (reason === 'backfill_failed') {
        return `补充填表未完成，已取消本次切换，当前对话仍保持「${currentLabel}」且表格数据未改动。${error ? `原因：${error}` : ''}`;
      }
      if (reason === 'backfill_persist_failed') {
        return `补充内容已生成，但持久化写入表格失败。${error ? `原因：${error}` : ''}`;
      }
      return `填表模式保存失败，当前对话仍使用「${currentLabel}」。${error ? `原因：${error}` : ''}`;
    },
  },
  leaveClassic: {
    title: '退出经典表格模式',
    confirmLabel: '确认切换',
    message(targetLabel: string): string {
      return `即将切换为「${targetLabel}」。切换后会移除大总结表并恢复全部旧纪要可见；后续仍可随时切回经典模式，若纪要超出近期窗口将由 AI 重新生成大总结。`;
    },
  },
  leaveHybridAlgo: {
    title: '退出混合算法召回（实验）',
    confirmLabel: '确认隐藏列并切换',
    message(targetLabel: string): string {
      return `即将切换为「${targetLabel}」。当前纪要表已有数据，切出后系统将自动隐藏「召回标签」列，所有历史纪要与标签数据均完整保留；后续仍可随时切回「混合算法召回（实验）」，仅对新增缺失行补充标签。`;
    },
  },
  backfillHybridAlgo: {
    title: '补充「召回标签」并切换模式',
    confirmLabel: '确认补充并切换',
    message(info?: FillModeBackfillInfo_ACU): string {
      const total = info?.totalChronicleRows ?? 0;
      const missing = info?.missingCount ?? 0;
      const batches = info?.batchCount ?? 1;
      const concurrency = info?.concurrency ?? 1;
      return `当前纪要表共有 ${total} 条记录，其中 ${missing} 条缺少有效的「召回标签」。点击确认后，将调用数据库预设 AI 仅读取纪要表行数据（不携带聊天上下文、用户输入与世界书），按 ${batches} 批（最多 ${concurrency} 并发）低成本补充召回标签并完成切换；若补充失败将取消切换且不改动现有数据。`;
    },
  },
  backfillClassic: {
    title: '补充「大总结」并切换模式',
    confirmLabel: '确认补充并切换',
    message(info?: FillModeBackfillInfo_ACU): string {
      const total = info?.totalChronicleRows ?? 0;
      const missing = info?.missingCount ?? 0;
      const recentLimit = info?.recentLimit ?? 15;
      const batches = info?.batchCount ?? 1;
      const concurrency = info?.concurrency ?? 1;
      return `当前纪要表共有 ${total} 条记录，超出经典模式近期窗口（${recentLimit} 条）的较早 ${missing} 条纪要缺少对应「大总结」。点击确认后，将调用数据库预设 AI 仅读取这 ${missing} 条纪要行（不携带聊天上下文、用户输入与世界书），按 ${batches} 批（最多 ${concurrency} 并发）生成大总结并归档隐藏旧纪要；若生成失败将取消切换且不改动现有数据。`;
    },
  },
  templateChanged: {
    title: '表格模板已修改',
    confirmLabel: '恢复模板并切换',
    message: '启用当前模式后模板被改过，继续切换会恢复成切换前的模板，覆盖这些修改。',
  },
  classicReadiness: {
    label: '经典表格状态',
    retryLabel: '重新启用',
    pendingTitle: '未就绪',
    failedTitle: '启用失败',
    pending(reason: string): string {
      if (reason === 'table_not_loaded') return '表格数据还没加载完成，加载后重新打开聊天或点“重新启用”。';
      if (reason === 'chat_changed') return '启用过程中切换了聊天，请点“重新启用”。';
      return '经典表格尚未启用，已按经典模式跳过剧情推进和向量召回。';
    },
    failed(error: string): string {
      return `经典表格启用失败，已按经典模式跳过剧情推进和向量召回。原因：${error}`;
    },
  },
  hybridAlgoReadiness: {
    label: '混合算法召回状态',
    retryLabel: '重新启用',
    pendingTitle: '未就绪',
    failedTitle: '启用失败',
    pending(reason: string): string {
      if (reason === 'table_not_loaded') return '表格数据还没加载完成，加载后重新打开聊天或点“重新启用”。';
      if (reason === 'chat_changed') return '启用过程中切换了聊天，请点“重新启用”。';
      return '混合算法召回（实验）尚未完成纪要表加列，已跳过剧情推进与向量召回。';
    },
    failed(error: string): string {
      return `混合算法召回（实验）启用失败，已跳过剧情推进与向量召回。原因：${error}`;
    },
  },
  panels: {
    mode: {
      title: '填表模式',
      description: '选择当前聊天用哪种方式召回记忆。各模式参数独立保存，切换不会互相覆盖。',
      selectHint: '点星标设为新聊天的默认模式。普通对话支持五种模式任意互切；切入经典或混合算法模式若缺少对应内容，确认后会仅基于纪要表分批补充。',
      preferActiveTitle: '新对话偏好模式',
      preferInactiveTitle: '设为新对话偏好模式',
      nativeToolLabel: '填表使用工具调用',
      nativeToolHint:
        '默认关闭。开启后改用工具调用方式填表，默认提示词会同步切换；部分渠道不支持工具调用，开启后会直接报错。',
    },
    plot: {
      title: '剧情推进',
      description: 'AI 逻辑召回和交火模式依赖剧情推进在写正文前分析记忆。关闭后只保留表格召回，不再做剧情规划。',
      enableLabel: '启用剧情推进',
      enableHint: '关闭后写正文前不再额外调用 AI，其它记忆功能不变。',
      disguiseDisabledLabel: '解除发送伪装',
      disguiseDisabledHint: '默认关闭。开启后你发的话会留在输入框里等剧情推进跑完再发，不显示临时楼层；失败或手动终止则取消发送。',
    },
    worldbook: {
      title: '剧情推进世界书',
      description: '选择剧情推进分析时读取的世界书条目。',
    },
  },
};
