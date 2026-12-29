import { describe, expect, it } from 'vitest';
import type { PlotGenerationGateReason_ACU } from '../../../src/service/runtime/state-manager';
import { planPreGenerationStages_ACU, plotSkippedDueToBlock } from '../../../src/service/agent/agent-standalone-runtime';

const reasons = {
  fresh_user_message: false,
  fresh_send_intent: false,
  takeover_paused: true,
  dry_run: true,
  plot_disabled: false,
  fill_mode_no_plot: false,
  retrying: true,
  quiet_generation: true,
  automatic_trigger: true,
  stale_user_message: true,
  untracked_user_message: true,
  stale_send_intent: true,
  no_user_trigger: true,
} satisfies Record<PlotGenerationGateReason_ACU, boolean>;

const normal = {
  plotGate: null, plotEligible: true, vectorRecall: false, hybridAlgoRecall: false,
  agentEnabled: true, freshIntent: true, generationType: 'normal', background: false, zeroLayer: false,
};

describe('独立 Agent 与记忆管线', () => {
  it.each(Object.keys(reasons) as PlotGenerationGateReason_ACU[])('分类 %s，阻断原因不得回退独立决策', reason => {
    expect(plotSkippedDueToBlock(reason)).toBe(reasons[reason]);
    const plotGate = { process: reason.startsWith('fresh_'), reason };
    const plan = planPreGenerationStages_ACU({ ...normal, plotGate });
    expect(plan.runPlot).toBe(plotGate.process);
    expect(plan.runStandaloneAgent).toBe(!plotGate.process && !reasons[reason]);
    expect(planPreGenerationStages_ACU({ ...normal, plotGate, freshIntent: false }).runStandaloneAgent).toBe(false);
  });

  it.each(['classic', 'vector', 'hybrid_algo', 'llm', 'crossfire'])('%s：无意图不运行，有意图且剧情未启用时运行，召回不变', mode => {
    const input = {
      ...normal, vectorRecall: mode === 'vector' || mode === 'crossfire', hybridAlgoRecall: mode === 'hybrid_algo',
      plotGate: mode === 'llm' || mode === 'crossfire' ? { process: false, reason: 'plot_disabled' as const } : null,
    };
    for (const freshIntent of [true, false]) {
      expect(planPreGenerationStages_ACU({ ...input, freshIntent })).toEqual({
        runPlot: false, runVectorRecall: input.vectorRecall, runHybridAlgoRecall: input.hybridAlgoRecall,
        runStandaloneAgent: freshIntent,
      });
    }
  });

  it('流式跳过剧情仍需发送意图，后台、零层、非发送类型均不得进入独立决策', () => {
    const stream = { ...normal, plotEligible: false, plotGate: { process: true, reason: 'fresh_send_intent' as const } };
    expect(planPreGenerationStages_ACU(stream).runStandaloneAgent).toBe(true);
    for (const patch of [{ freshIntent: false }, { agentEnabled: false }, { background: true }, { zeroLayer: true },
      ...['swipe', 'continue', 'impersonate', 'quiet'].map(generationType => ({ generationType }))]) {
      expect(planPreGenerationStages_ACU({ ...stream, ...patch }).runStandaloneAgent).toBe(false);
    }
  });
});
