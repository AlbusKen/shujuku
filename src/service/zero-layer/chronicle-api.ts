import { resolveCurrentChatFillMode_ACU } from '../fill-mode/fill-mode-chat-record';
import { resolveFillPlan_ACU } from '../fill-mode/fill-mode-resolver';
import { parseChronicleParticipants_ACU, resolveChronicleColumns_ACU } from '../hybrid-algo-recall/chronicle-extractor';
import { buildZeroLayerHybridAlgoRecallInjection_ACU, findChronicleSheetInTableData_ACU,
  type BuildZeroLayerHybridAlgoRecallInjectionInput_ACU } from '../hybrid-algo-recall/runtime';
import { assertZeroLayerCarrier_ACU, captureZeroLayerCarrier_ACU } from './carrier-context';
import { assertZeroLayerFeatureEnabled_ACU } from './feature-policy';
import { ZeroLayerError_ACU, type ZeroLayerErrorCode_ACU, type AppendZeroLayerChronicleInput_ACU } from './model';
import { isProgramChronicleRow_ACU } from './program-chronicles';
import { projectZeroLayerPromptInput_ACU } from './prompt-input-transform';
import { ZeroLayerStore_ACU } from './store';
import { captureZeroLayerTableInput_ACU } from './table-state';
import { buildZeroLayerTimeline_ACU, projectZeroLayerPromptHistory_ACU } from './timeline';
import { isHybridRecallCount_ACU } from './validation';

export interface RecallZeroLayerChroniclesInput_ACU {
  query: string;
  entities?: string[];
  participants?: string[];
  recentTurns?: number;
  count?: number;
}

type ChronicleResult_ACU<T> = { ok: true; value: T } | { ok: false; error: {
  code: ZeroLayerErrorCode_ACU; message: string; retryable: boolean;
} };

type RecallValue_ACU = { text: string; rows: { indexCode: string; participants: string[] }[] };

function failure_ACU(error: unknown): Extract<ChronicleResult_ACU<never>, { ok: false }> {
  const { code, message } = error instanceof ZeroLayerError_ACU ? error
    : new ZeroLayerError_ACU('chronicle-failed', '零层纪要操作失败。');
  return { ok: false, error: { code, message, retryable: ['chat-unavailable', 'carrier-unavailable',
    'pending-turn', 'effects-pending', 'revision-conflict', 'persist-failed'].includes(code) } };
}

/** 主回合保留非混合模式跳过策略；副请求必须明确说明不可用原因。 */
export function resolveZeroLayerRecall_ACU(count?: number, secondary?: BuildZeroLayerHybridAlgoRecallInjectionInput_ACU['secondary']) {
  const resolved = resolveCurrentChatFillMode_ACU();
  if (secondary && resolved.recordStatus === 'invalid') {
    throw new ZeroLayerError_ACU('corrupt-data', '聊天填表模式记录无效。');
  }
  if (resolved.mode !== 'hybrid_algo') return null;
  const plan = resolveFillPlan_ACU(resolved.preferences.preferences, resolved.mode).hybridAlgoRecall;
  return (input: Pick<BuildZeroLayerHybridAlgoRecallInjectionInput_ACU, 'tableData' | 'history' | 'currentInput'>) =>
    buildZeroLayerHybridAlgoRecallInjection_ACU({ ...input, ...(secondary ? { secondary } : {}),
      plan: count === undefined || !plan ? plan : { ...plan, resultCount: count } });
}

function text_ACU(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function names_ACU(value: unknown): value is string[] {
  return Array.isArray(value) && Array.from(value).every(text_ACU);
}

export async function recallZeroLayerChronicles_ACU(input: RecallZeroLayerChroniclesInput_ACU): Promise<ChronicleResult_ACU<RecallValue_ACU>> {
  try {
    assertZeroLayerFeatureEnabled_ACU();
    if (!text_ACU(input?.query) || (input.count !== undefined && !isHybridRecallCount_ACU(input.count))
      || (input.recentTurns !== undefined && (!Number.isSafeInteger(input.recentTurns) || input.recentTurns < 0))
      || (input.entities !== undefined && !names_ACU(input.entities))
      || (input.participants !== undefined && (!names_ACU(input.participants) || !input.participants.length))) {
      throw new ZeroLayerError_ACU('invalid-query', '查询文本、实体、参与人或召回数量无效。');
    }
    const { query, count, recentTurns = 2 } = input;
    const participants = input.participants && new Set(input.participants.map(name => name.trim()));
    const entities = input.entities && [...new Set(input.entities.map(name => name.trim()))];
    const context = captureZeroLayerCarrier_ACU();
    const envelope = await new ZeroLayerStore_ACU().read();
    assertZeroLayerCarrier_ACU(context);
    if (!envelope?.enabled) throw new ZeroLayerError_ACU('mode-disabled', '零层模式未启用。');
    const assemble = resolveZeroLayerRecall_ACU(count, { entities, contextTurnCount: recentTurns });
    if (!assemble) throw new ZeroLayerError_ACU('hybrid-mode-required', '当前聊天未使用混合算法召回。');
    const { tableData } = captureZeroLayerTableInput_ACU(envelope, context.chat);
    const sheet = findChronicleSheetInTableData_ACU(tableData);
    if (!sheet) throw new ZeroLayerError_ACU('chronicle-not-found', '当前分支没有纪要表。');
    const columns = resolveChronicleColumns_ACU(sheet.content[0]);
    if (participants) {
      if (columns.participants < 0) throw new ZeroLayerError_ACU('participant-column-missing', '纪要表缺少参与人列。');
      // tableInput 是本次捕获的副本，过滤在建池和近期固定窗口之前生效。
      sheet.content = sheet.content.filter((row, index) => index === 0
        || parseChronicleParticipants_ACU(row[columns.participants]).some(name => participants.has(name)));
    }
    const timeline = buildZeroLayerTimeline_ACU(envelope, context.chat as Record<string, unknown>[]);
    const history = projectZeroLayerPromptHistory_ACU(timeline, query);
    const currentInput = projectZeroLayerPromptInput_ACU(query, {
      sessionId: envelope.sessionId, branchId: envelope.activeBranchId, phase: 'current',
    });
    const injection = assemble({ tableData, history, currentInput });
    return { ok: true, value: {
      text: injection.prompts.map(prompt => prompt.content).join('\n'),
      rows: injection.recallResult.selectedRows.map(row => ({ indexCode: row.indexCode,
        participants: parseChronicleParticipants_ACU(row.rawRow[columns.participants]) })),
    } };
  } catch (error) {
    return failure_ACU(error);
  }
}

type AppendValue_ACU = { indexCode: string; revision: number; duplicate: boolean };

/** 保存确认只针对零层载体；账本游标由调用方在成功后自行推进。 */
export async function appendZeroLayerChronicle_ACU(input: AppendZeroLayerChronicleInput_ACU): Promise<ChronicleResult_ACU<AppendValue_ACU>> {
  try {
    if (!text_ACU(input?.expectedSessionId) || !text_ACU(input.expectedBranchId)
      || (input.expectedHeadTurnId !== null && !text_ACU(input.expectedHeadTurnId))
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
      || !text_ACU(input.batchId) || !isProgramChronicleRow_ACU(input.row)) {
      throw new ZeroLayerError_ACU('invalid-chronicle', '纪要、标签、批次或预期快照参数无效。');
    }
    const { expectedSessionId, expectedBranchId, expectedHeadTurnId, expectedRevision, batchId, row } = input;
    const indexCode = row.indexCode.trim();
    const result = await new ZeroLayerStore_ACU().commit({
      type: 'append-chronicle', expectedSessionId, expectedBranchId, expectedHeadTurnId, batchId: batchId.trim(),
      row: { indexCode, timeSpan: row.timeSpan.trim(), summary: row.summary.trim(),
        chronicleText: row.chronicleText.trim(), recallTags: row.recallTags.trim(),
        participants: [...new Set(row.participants.map(name => name.trim()))] },
    }, expectedRevision);
    return { ok: true, value: { indexCode, ...result } };
  } catch (error) {
    return failure_ACU(error);
  }
}
