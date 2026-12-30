import { isIndependentModuleEnabled_ACU } from '../settings/independent-modules-service';
/**
 * service/preview/prompt-preview-gate.ts — 提示词预览门控（纯读、同步）
 *
 * 三个入口管线共享同一组互斥开关；任一开启即视为对应场景不可预览：
 *  1. agent 世界书接管（运行时优先，静态配置兼容字符串/对象双形态）
 *  2. 智能续写（页面开关 + 全局设置）
 *  3. 正文优化
 *  4. 格林推演
 * 填表场景额外要求当前聊天填表模式为 classic/llm；
 * 剧情场景支持全部 5 种填表模式，只要求当前模式的剧情推进开关已开启。
 */
import { resolveCurrentChatFillMode_ACU } from '../fill-mode/fill-mode-chat-record';
import { evaluatePlotPermissionForCurrentChat_ACU } from '../fill-mode/fill-mode-gate';
import { readOrdinaryZeroLayerState_ACU } from '../zero-layer/ordinary-state';
import type { PromptPreviewBlocker_ACU, PromptPreviewGateResult_ACU } from './prompt-preview-types';

// UI 组合层（usePromptPreview.ts）直接从本文件取类型：对外 re-export 契约类型。
export type { PromptPreviewGateResult_ACU, PromptPreviewScenarioGate_ACU, PromptPreviewBlocker_ACU } from './prompt-preview-types';

function readCurrentFillMode_ACU(): string {
  try {
    return String(resolveCurrentChatFillMode_ACU()?.mode || '');
  } catch (_) {
    return '';
  }
}

function collectSharedBlockers_ACU(): PromptPreviewBlocker_ACU[] {
  const blockers: PromptPreviewBlocker_ACU[] = [];
  try {
    readOrdinaryZeroLayerState_ACU();
  } catch (error) {
    blockers.push({
      feature: 'zero_layer',
      reason: (error as { code?: string })?.code === 'mode-disabled'
        ? '零层聊天暂不支持预览'
        : `零层状态读取失败，已阻止预览：${error instanceof Error ? error.message : String(error)}`,
    });
  }
  if (isIndependentModuleEnabled_ACU('agent')) {
    blockers.push({
      feature: 'agent_worldbook',
      reason: 'Agent 世界书接管已开启，提示词由接管管线组装，与只读预览互斥',
    });
  }
  if (isIndependentModuleEnabled_ACU('continuation')) {
    blockers.push({
      feature: 'continuation',
      reason: '智能续写已开启，与只读预览互斥',
    });
  }
  if (isIndependentModuleEnabled_ACU('contentReplace')) {
    blockers.push({
      feature: 'content_optimization',
      reason: '正文优化已开启，与只读预览互斥',
    });
  }
  if (isIndependentModuleEnabled_ACU('worldSimulation')) {
    blockers.push({
      feature: 'world_simulation',
      reason: '格林推演已开启，与只读预览互斥',
    });
  }
  return blockers;
}

const FILL_MODE_DISPLAY_LABELS_ACU: Record<string, string> = {
  classic: '经典表格模式',
  vector: '向量表格模式',
  llm: 'LLM模型逻辑召回模式',
  crossfire: '交火模式',
  hybrid_algo: '混合算法召回',
};

function formatFillModeLabel_ACU(fillMode: string): string {
  if (!fillMode) return '未知';
  return FILL_MODE_DISPLAY_LABELS_ACU[fillMode] || fillMode;
}

export function evaluatePromptPreviewGate_ACU(): PromptPreviewGateResult_ACU {
  const fillMode = readCurrentFillMode_ACU();
  const fillModeLabel = formatFillModeLabel_ACU(fillMode);
  const sharedBlockers = collectSharedBlockers_ACU();

  const tableFillBlockers = [...sharedBlockers];
  if (fillMode !== 'classic' && fillMode !== 'llm') {
    tableFillBlockers.push({
      feature: 'fill_mode',
      reason: `当前聊天填表模式为「${fillModeLabel}」，仅经典表格/LLM 填表模式支持预览`,
    });
  }

  const plotBlockers = [...sharedBlockers];
  const plotPermission = evaluatePlotPermissionForCurrentChat_ACU();
  if (!plotPermission.allowed) {
    if (plotPermission.reason === 'plot_disabled') {
      plotBlockers.push({
        feature: 'plot_tasks_disabled',
        reason: `当前「${fillModeLabel}」下的剧情推进开关未开启`,
      });
    } else {
      plotBlockers.push({
        feature: 'fill_mode',
        reason: `当前聊天填表模式状态异常（${fillModeLabel}），暂不支持剧情提示词预览`,
      });
    }
  }

  return {
    tableFill: {
      available: tableFillBlockers.length === 0,
      blockers: tableFillBlockers,
    },
    plot: {
      available: plotBlockers.length === 0,
      blockers: plotBlockers,
    },
  };
}
