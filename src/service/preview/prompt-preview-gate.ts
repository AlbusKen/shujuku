/**
 * service/preview/prompt-preview-gate.ts — 提示词预览门控（纯读、同步）
 *
 * 三个入口管线共享同一组互斥开关；任一开启即视为对应场景不可预览：
 *  1. agent 世界书接管（运行时优先，静态配置兼容字符串/对象双形态）
 *  2. 智能续写（页面开关 + 全局设置）
 *  3. 正文优化
 *  4. 格林推演
 * 填表场景额外要求当前聊天填表模式为 classic/llm；
 * 剧情场景额外要求 llm 且剧情任务总开关开启。
 */
import { settings_ACU } from '../runtime/state-manager';
import { isIndependentModuleEnabled_ACU } from '../settings/independent-modules-service';
import { resolveCurrentChatFillMode_ACU } from '../fill-mode/fill-mode-chat-record';
import { isAgentWorldbookRuntimeEnabled_ACU } from '../agent/agent-worldbook-runtime-state';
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

/** agent 世界书接管判定：运行时快照优先；未装载时回退 settings 静态配置。 */
function isAgentWorldbookTakeoverActive_ACU(): boolean {
  if (isAgentWorldbookRuntimeEnabled_ACU()) return true;
  const control: any = (settings_ACU as any)?.plotSettings?.agentWorldbookControl;
  if (typeof control === 'string') return control !== 'disabled';
  if (control && typeof control === 'object') {
    return control.enabled === true && String(control.mode || '') !== 'disabled';
  }
  return false;
}

function isContinuationActive_ACU(): boolean {
  // 统一走 independentModules 权威源（损坏态 fail-closed 返回 false）。
  return isIndependentModuleEnabled_ACU('continuation');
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
  if (isAgentWorldbookTakeoverActive_ACU()) {
    blockers.push({
      feature: 'agent_worldbook',
      reason: 'Agent 世界书接管已开启，提示词由接管管线组装，与只读预览互斥',
    });
  }
  if (isContinuationActive_ACU()) {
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
  if (fillMode !== 'llm') {
    plotBlockers.push({
      feature: 'fill_mode',
      reason: `剧情任务预览要求 LLM 填表模式，当前为「${fillModeLabel}」`,
    });
  }
  if ((settings_ACU as any)?.plotSettings?.enabled !== true) {
    plotBlockers.push({
      feature: 'plot_tasks_disabled',
      reason: '剧情任务总开关未开启',
    });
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
