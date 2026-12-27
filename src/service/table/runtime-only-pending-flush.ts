/**
 * service/table/runtime-only-pending-flush.ts — 把 runtime-only 变更物化进聊天 V2 帧。
 *
 * 触发时机（见 runtime-only-pending-state 的问题描述）：
 * - 任何普通（非 skipChatSave）持久化提交之前——兑现文档承诺「随后一次落盘写入即持久化」；
 * - 任何填表构建基底之前——填表基底来自聊天回放，必须先让聊天追上 live runtime，
 *   否则 AI 会把 runtime 里已有的行当作不存在重新 INSERT；
 * - 首楼 seed checkpoint 建立之前——seed 会重载运行时，未落盘的行会被直接丢弃。
 *
 * 对登记表按显示基底与聊天回放差分，表集合变化时写 data_replace，其余沿用行/表增量。
 * 与聊天回放内容完全一致的表跳过（避免无意义的日志条目）。
 * 不推进 runtime revision（runtime 本身没有变化），不作为填表记录（不推进调度）。
 */

import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import type { TableMutationOperationV2_ACU } from './storage-frame-v2-types';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { getActiveChatStorageIdentity_ACU } from '../../data/storage/chat-history';
import { cleanChatName_ACU, logDebug_ACU, logError_ACU } from '../../shared/utils';
import { currentChatFileIdentifier_ACU, currentJsonTableData_ACU, getCurrentIsolationKey_ACU, settings_ACU } from '../runtime/state-manager';
import { isSqliteMode } from './storage-mode';
import { loadTableStateFromFramesV2Detailed_ACU } from './storage-frame-v2-replay';
import { getLatestTableAppendMessageIndexFromChat_ACU } from './table-history';
import { ensureStorageProviderReady_ACU } from './table-storage-strategy';
import { runTableUpdateCommit_ACU } from './table-update-commit';
import { buildIncrementalSheetOperationsFromDiff_ACU } from './sheet-diff-operations';
import {
  clearRuntimeOnlyPendingSheets_ACU,
  readRuntimeOnlyPendingSheets_ACU,
  registerRuntimeOnlyPendingFlusher_ACU,
  type RuntimeOnlyPendingFlushResult_ACU,
} from './runtime-only-pending-state';

function cloneJson_ACU<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function currentScope_ACU(): { chatKey: string; isolationKey: string } {
  return {
    chatKey: String(currentChatFileIdentifier_ACU || ''),
    isolationKey: String(getCurrentIsolationKey_ACU() || ''),
  };
}

async function readRuntimeSnapshot_ACU(): Promise<TableDataObject_ACU | null> {
  if (isSqliteMode()) {
    const provider = await ensureStorageProviderReady_ACU();
    const data = provider.getSqlDisplayData_ACU ? provider.getSqlDisplayData_ACU() : provider.getCurrentData();
    return data ? cloneJson_ACU(data as TableDataObject_ACU) : null;
  }
  return currentJsonTableData_ACU ? cloneJson_ACU(currentJsonTableData_ACU as TableDataObject_ACU) : null;
}

function serializeSheetContent_ACU(sheet: unknown): string {
  const value = sheet as Sheet_ACU | undefined;
  return JSON.stringify([value?.content, value?.sourceData?.ddl]);
}

/**
 * 回放到目标楼层，找出运行时内容与聊天不一致的表。回放抛错时保守地返回全部候选表：
 * 多写一条与既有状态相同的 sheet_replace 是幂等的，漏写才会丢数据。
 * 返回 null 表示「回放结果不是严格可写历史的证据」（F2：Tier-1 兼容宽容回放态或
 * 依赖临时补锚的严格回放态）：把兼容数据当回放真值与 runtime 比对会得出错误等价
 * 判定；调用方必须保留登记并放弃本次落盘，不得走「全部落盘」的保守路径——那会把
 * 兼容态数据持久化为权威快照，掩盖恢复需求。
 */
async function resolveDivergedSheetKeys_ACU(
  chat: any[],
  isolationKey: string,
  targetMessageIndex: number,
  runtimeData: TableDataObject_ACU,
  candidateSheetKeys: string[],
  all: boolean,
): Promise<{ divergedSheetKeys: string[]; replayedData: Record<string, unknown> | null } | null> {
  try {
    const replay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
      maxMessageIndex: targetMessageIndex,
      updateRuntimeState: false,
      allowTemporaryTemplateBaseline: true,
    });
    // F2：宽容回放结果（或依赖临时补锚的严格回放）不能作为「runtime 是否需要写回」
    // 的比对真值——兼容数据可能含身份归并副作用与临时锚点状态，比对结果不可信。
    if (replay?.baseKind === 'compat_tolerant_replay'
      || replay?.requiresCheckpointConvergence
      || replay?.compatibilityRepairs?.length) {
      logError_ACU('[RuntimeOnlyFlush] 回放处于兼容只读态（严格回放不可用），本次跳过落盘并保留登记。');
      return null;
    }
    const replayed = replay?.data as Record<string, unknown> | undefined;
    if (!replayed) return { divergedSheetKeys: candidateSheetKeys, replayedData: null };
    const keys = all
      ? [...new Set([...candidateSheetKeys, ...Object.keys(replayed).filter(key => key.startsWith('sheet_'))])]
      : candidateSheetKeys;
    return {
      divergedSheetKeys: keys.filter(sheetKey => (
        serializeSheetContent_ACU(replayed[sheetKey]) !== serializeSheetContent_ACU((runtimeData as Record<string, unknown>)[sheetKey])
      )),
      replayedData: replayed,
    };
  } catch (error) {
    logError_ACU('[RuntimeOnlyFlush] 回放比对失败，按全部登记表落盘。', error);
    return { divergedSheetKeys: candidateSheetKeys, replayedData: null };
  }
}

export async function flushRuntimeOnlyPendingChanges_ACU(reason: string): Promise<RuntimeOnlyPendingFlushResult_ACU> {
  const scope = currentScope_ACU();
  const pending = readRuntimeOnlyPendingSheets_ACU(scope);
  if (!pending) return { flushed: false, sheetKeys: [] };

  // CHAT_CHANGED 可能尚未更新内部 chatKey，写回或清除登记前以宿主当前聊天为准。
  const ownsTargetChat = () => {
    const id = getActiveChatStorageIdentity_ACU(getChatArray_ACU());
    return !!id && id !== '__host_without_chat_id__' && cleanChatName_ACU(id) === scope.chatKey;
  };
  const wrongChat: RuntimeOnlyPendingFlushResult_ACU = {
    flushed: false, sheetKeys: [], error: '当前聊天与未落盘改动所属聊天不一致，请切回原聊天后重试保存。',
  };
  if (!ownsTargetChat()) return wrongChat;

  let runtimeData: TableDataObject_ACU | null;
  try {
    runtimeData = await readRuntimeSnapshot_ACU();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logError_ACU(`[RuntimeOnlyFlush] ${reason}: 无法读取运行时快照，保留待落盘登记。`, error);
    return { flushed: false, sheetKeys: [], error: message };
  }
  if (!runtimeData) return { flushed: false, sheetKeys: [], error: 'runtime snapshot unavailable' };
  if (!ownsTargetChat()) return wrongChat;

  const runtimeSheetKeys = Object.keys(runtimeData).filter(key => key.startsWith('sheet_'));
  const candidateSheetKeys = pending.all
    ? runtimeSheetKeys
    : pending.sheetKeys.filter(sheetKey => runtimeSheetKeys.includes(sheetKey));
  if (!pending.all && candidateSheetKeys.length === 0) {
    // 登记的表已不在运行时（被删除/重载），没有可落盘的内容。
    clearRuntimeOnlyPendingSheets_ACU(scope);
    return { flushed: false, sheetKeys: [] };
  }

  const chat = getChatArray_ACU();
  const targetMessageIndex = getLatestTableAppendMessageIndexFromChat_ACU(chat, scope.isolationKey, settings_ACU);
  if (targetMessageIndex < 0) {
    return { flushed: false, sheetKeys: [], error: 'no AI message to persist runtime-only changes' };
  }

  const diverged = await resolveDivergedSheetKeys_ACU(chat, scope.isolationKey, targetMessageIndex, runtimeData, candidateSheetKeys, pending.all);
  if (!ownsTargetChat()) return wrongChat;
  if (diverged === null) {
    // 保留登记：历史修复完成后，下次提交或构建基底前的 flush 会重试。
    return { flushed: false, sheetKeys: [], error: '聊天历史仅可经兼容宽容回放读出（严格回放失败），已跳过 runtime-only 落盘；请通过手动追平或切换模板完成历史修复，或先到「数据管理」页导出原始数据帧备份。' };
  }
  const { divergedSheetKeys, replayedData } = diverged;
  if (divergedSheetKeys.length === 0) {
    clearRuntimeOnlyPendingSheets_ACU(scope);
    logDebug_ACU(`[RuntimeOnlyFlush] ${reason}: 运行时与聊天回放一致，无需落盘（${candidateSheetKeys.join('、')}）。`);
    return { flushed: false, sheetKeys: [] };
  }

  const replace = pending.all && divergedSheetKeys.some(key => !runtimeData[key] || !replayedData?.[key]);
  const operations: TableMutationOperationV2_ACU[] = replace
    ? [{ kind: 'data_replace', data: runtimeData, reason: 'system' }]
    : buildIncrementalSheetOperationsFromDiff_ACU(replayedData, runtimeData, divergedSheetKeys, 'system');
  if (operations.length === 0) {
    clearRuntimeOnlyPendingSheets_ACU(scope);
    logDebug_ACU(`[RuntimeOnlyFlush] ${reason}: 差分结果为空，无需落盘（${divergedSheetKeys.join('、')}）。`);
    return { flushed: false, sheetKeys: [] };
  }
  const writeSet = replace
    ? [{ kind: 'all' as const }]
    : divergedSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }));

  const commitResult = await runTableUpdateCommit_ACU<null>({
    source: 'system',
    reason: `runtime_only_flush:${reason}`,
    isolationKey: scope.isolationKey,
    writeSet,
    // 运行时本身没有变化，只是把它写回聊天：不推进 runtime revision，
    // 否则会让并发填表已捕获的 baseRevision 误判为冲突。
    revisionWriteSet: [],
    workingDataMode: 'none',
    initialData: runtimeData,
    targetMessageIndex,
    targetSheetKeys: divergedSheetKeys,
    updateGroupKeys: null,
    trackingSheetKeys: [],
    trackAsUpdate: false,
    operations,
    skipRuntimeOnlyPendingFlush: true,
  }, () => ({
    success: true,
    value: null,
    tableData: runtimeData as TableDataObject_ACU,
    persist: { operations, revisionWriteSet: [] },
  }));

  if (!commitResult.success) {
    logError_ACU(`[RuntimeOnlyFlush] ${reason}: 运行时未落盘变更写回聊天失败，保留登记待下次重试：${commitResult.error || 'unknown error'}`);
    return { flushed: false, sheetKeys: divergedSheetKeys, error: commitResult.error };
  }

  clearRuntimeOnlyPendingSheets_ACU(scope);
  logDebug_ACU(`[RuntimeOnlyFlush] ${reason}: 已把运行时未落盘变更写回 AI 楼层 #${commitResult.messageIndex ?? targetMessageIndex}：${divergedSheetKeys.join('、')}。`);
  return { flushed: true, sheetKeys: divergedSheetKeys, messageIndex: commitResult.messageIndex ?? targetMessageIndex };
}

registerRuntimeOnlyPendingFlusher_ACU(flushRuntimeOnlyPendingChanges_ACU);
