import { exitZeroLayerForPage_ACU, recoverZeroLayerExitForPage_ACU,
  recoverZeroLayerAutoForPage_ACU,
  resyncZeroLayerViewForPage_ACU, bindZeroLayerGameFrameForPage_ACU,
  submitZeroLayerInputForPage_ACU, submitZeroLayerConcurrentForPage_ACU,
  commitZeroLayerPreparedTurnForPage_ACU, getZeroLayerConcurrentTasksForPage_ACU,
  stopZeroLayerForPage_ACU, setZeroLayerEnabledForPage_ACU,
  registerZeroLayerInputTransformForPage_ACU,
  registerZeroLayerPromptInputTransformForPage_ACU } from '../zero-layer-bootstrap';
import type { ZeroLayerInputTransform_ACU } from '../zero-layer-input';
import type { ZeroLayerPromptInputTransform_ACU } from '../../../service/zero-layer/prompt-input-transform';
import type { ZeroLayerConcurrentSubmitOptions_ACU } from '../../../service/zero-layer/runtime';
import type { ZeroLayerExitSelection_ACU } from '../../../service/zero-layer/exit-model';
import { zeroLayerHistoryReader_ACU } from '../../../service/zero-layer/history-read';
import { recallZeroLayerChronicles_ACU, appendZeroLayerChronicle_ACU } from '../../../service/zero-layer/chronicle-api';
import type { ZeroLayerHistoryApi_ACU } from '../../../service/zero-layer/history-model';

/** 显式操作入口；调用者必须提供已读取的原 FloorRef 与 revision。 */
export function createZeroLayerExitApi_ACU() {
  return {
    zeroLayer: createZeroLayerHistoryApi_ACU(),
    recallZeroLayerChronicles: recallZeroLayerChronicles_ACU,
    appendZeroLayerChronicle: appendZeroLayerChronicle_ACU,
    setZeroLayerEnabled: (enabled: boolean, apiPresetName?: string) =>
      setZeroLayerEnabledForPage_ACU(enabled, apiPresetName),
    exitZeroLayerToOrdinary: (selection: ZeroLayerExitSelection_ACU) => exitZeroLayerForPage_ACU(selection),
    recoverZeroLayerExit: () => recoverZeroLayerExitForPage_ACU(),
    recoverZeroLayer: (options?: { abandonUnpublished?: boolean; carryForwardTable?: boolean }) => recoverZeroLayerAutoForPage_ACU(options),
    resyncZeroLayerView: () => resyncZeroLayerViewForPage_ACU(),
    bindZeroLayerGameFrame: (frame: HTMLIFrameElement, origin: string) =>
      bindZeroLayerGameFrameForPage_ACU(frame, origin),
    submitZeroLayerInput: (
      input: string,
      options?: ZeroLayerConcurrentSubmitOptions_ACU & { concurrent?: boolean },
    ) => submitZeroLayerInputForPage_ACU(input, options),
    submitZeroLayerConcurrent: (
      input: string,
      options?: ZeroLayerConcurrentSubmitOptions_ACU,
    ) => submitZeroLayerConcurrentForPage_ACU(input, options),
    commitZeroLayerPreparedTurn: (payload: {
      input: string;
      body: string;
      markerId?: string;
      expectedSessionId?: string;
      expectedBranchId?: string;
      skipTableBackfill?: boolean;
    }) => commitZeroLayerPreparedTurnForPage_ACU(payload),
    getZeroLayerConcurrentTasks: () => getZeroLayerConcurrentTasksForPage_ACU(),
    stopZeroLayer: () => stopZeroLayerForPage_ACU(),
    registerZeroLayerInputTransform: (fn: ZeroLayerInputTransform_ACU) =>
      registerZeroLayerInputTransformForPage_ACU(fn),
    registerZeroLayerPromptInputTransform: (fn: ZeroLayerPromptInputTransform_ACU) =>
      registerZeroLayerPromptInputTransformForPage_ACU(fn),
  };
}

/** 只暴露绑定方法，不把内部 reader、存储或撤销权限交给公开调用者。 */
export function createZeroLayerHistoryApi_ACU(): Readonly<ZeroLayerHistoryApi_ACU> {
  return Object.freeze({
    getSnapshot: query => zeroLayerHistoryReader_ACU.getSnapshot(query),
    readHistory: query => zeroLayerHistoryReader_ACU.readHistory(query),
    readTable: query => zeroLayerHistoryReader_ACU.readTable(query),
    subscribe: listener => zeroLayerHistoryReader_ACU.subscribe(listener),
  } satisfies ZeroLayerHistoryApi_ACU);
}
