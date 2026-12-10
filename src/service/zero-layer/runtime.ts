import { invokeZeroLayerHostGeneration_ACU, requireZeroLayerHostGeneration_ACU } from '../../data/gateways/zero-layer-generation-gateway';
import {
  assertResolvedPresetDirectTransport_ACU,
  callAIWithResolvedPreset_ACU,
  getApiConfigByPreset_ACU,
  requireResolvedApiPreset_ACU,
} from '../ai/api-call';
import type { ContinuationLogicalRef_ACU, TurnAttemptIdentity_ACU } from '../continuation/model';
import { installZeroLayerRequestForwarder_ACU } from './host-request-forwarder';
import { ZeroLayerError_ACU, type ZeroLayerEffectReceipt_ACU, type ZeroLayerEnvelope_ACU,
  type ZeroLayerDbAssistOptions_ACU, type ZeroLayerTurnPrompt_ACU } from './model';
import { ZeroLayerSession_ACU, type ZeroLayerResponseSettlement_ACU, type ZeroLayerPreparedInvocation_ACU } from './session';
import { ZeroLayerStore_ACU } from './store';
import { carryForwardZeroLayerTableSettlement_ACU, computeAnchoredTableBackfill_ACU, createZeroLayerTableSettlement_ACU } from './table-settlement';
import { getPublishedZeroLayerPath_ACU } from './timeline';
import { getWorldSimulationRuntime_ACU } from '../simulation/simulation-runtime';
import type { ZeroLayerBranchCommand_ACU } from './branch-command';
import { captureZeroLayerCarrier_ACU, assertZeroLayerCarrier_ACU, type ZeroLayerCarrierContext_ACU } from './carrier-context';
import type { ZeroLayerExitSelection_ACU } from './exit-model';
import { assertZeroLayerFeatureEnabled_ACU } from './feature-policy';
import { logWarn_ACU } from '../../shared/utils';

export type { ZeroLayerDbAssistOptions_ACU, ZeroLayerTurnPrompt_ACU } from './model';

export interface ZeroLayerConcurrentSubmitOptions_ACU {
  readonly markerId?: string;
  readonly previewOnly?: boolean;
  readonly skipTableBackfill?: boolean;
  readonly signal?: AbortSignal;
  readonly onPreview?: (text: string) => void;
  readonly dbAssist?: ZeroLayerDbAssistOptions_ACU;
  readonly turnPrompts?: ReadonlyArray<ZeroLayerTurnPrompt_ACU>;
}

export interface ZeroLayerConcurrentTaskSnapshot_ACU {
  readonly markerId: string;
  readonly status: 'capturing' | 'generating' | 'committing' | 'ready' | 'committed' | 'failed';
  readonly sessionId: string | null;
  readonly branchId: string | null;
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly previewLength: number;
  readonly turnId: string | null;
  readonly error: string | null;
}

export interface ZeroLayerConcurrentResult_ACU {
  readonly ok: true;
  readonly markerId: string;
  readonly sessionId: string;
  readonly branchId: string;
  readonly body: string;
  readonly committed: boolean;
  readonly turnId: string | null;
  readonly attemptId: string | null;
  readonly revision: number | null;
}

/** 页面拥有的装配；初始化只注册拦截器，不创建或启用聊天存档。 */
export class ZeroLayerRuntime_ACU {
  readonly store = new ZeroLayerStore_ACU();
  readonly session = new ZeroLayerSession_ACU(this.store, async (...args) => {
    if (!this.settlement) throw new ZeroLayerError_ACU('effects-pending', '零层结算适配器尚未就绪。');
    const [envelope, turnId, attemptId, signal] = args;
    const activeTurn = envelope.turns.find(item => item.turnId === turnId && item.attemptId === attemptId);
    if (this.carryForwardNextSettlement) {
      this.carryForwardNextSettlement = false;
      await carryForwardZeroLayerTableSettlement_ACU(this.store, envelope, turnId, attemptId, signal, {
        markPendingBackfill: false,
      });
    } else if (this.asyncTableBackfillEnabled && !activeTurn?.continuationIdentity) {
      // 异步锚点填表流水线：先以当前已确认表底快速落盘占位并标记 tableBackfillStatus='pending'，
      // 让本轮正文 <20ms 内无损发布、立刻解锁下一轮正文，后台队列随后凭 (turnId, floorId) 精确回填并前向同步！
      await carryForwardZeroLayerTableSettlement_ACU(this.store, envelope, turnId, attemptId, signal, {
        markPendingBackfill: true,
      });
    } else {
      await this.settlement(...args);
    }
    const current = await this.store.read();
    const turn = current?.turns.find(item => item.turnId === turnId && item.attemptId === attemptId);
    if (!current || current.sessionId !== envelope.sessionId || !turn) {
      throw new ZeroLayerError_ACU('revision-conflict', '正文结算身份已变化。');
    }
    await getWorldSimulationRuntime_ACU().handleLogicalCompletion(current, turnId, attemptId, signal);
    const settled = await this.store.read();
    if (turn.continuationIdentity) {
      if (!this.continuationSettlement) throw new ZeroLayerError_ACU('effects-pending', '续写确认端口尚未接通。');
      if (!settled || settled.sessionId !== current.sessionId || settled.activeBranchId !== current.activeBranchId) {
        throw new ZeroLayerError_ACU('scope-changed', '推演结算后续写作用域已变化。');
      }
      await this.continuationSettlement(settled, turnId, attemptId, signal);
    }
  });
  private settlement: ZeroLayerResponseSettlement_ACU | null = null;
  private carryForwardNextSettlement = false;
  private asyncTableBackfillEnabled = true;
  private backfillRunning = false;
  private backfillController: AbortController | null = null;
  private continuationSettlement: ZeroLayerResponseSettlement_ACU | null = null;
  private uninstall: (() => void) | null = null;
  private submitting = false;
  private operationSettled: Promise<void> | null = null;
  private exclusiveQueueTail: Promise<void> = Promise.resolve();
  private readonly concurrentTasks = new Map<string, {
    markerId: string;
    status: ZeroLayerConcurrentTaskSnapshot_ACU['status'];
    sessionId: string | null;
    branchId: string | null;
    startedAt: number;
    updatedAt: number;
    previewLength: number;
    turnId: string | null;
    error: string | null;
    controller: AbortController;
  }>();
  private closing = false;
  private readonly closeBlocks = new Map<string, { context: ZeroLayerCarrierContext_ACU; release: () => void }>();
  private readonly continuationStops = new Set<() => Promise<void>>();

  constructor() {
    this.setSettlement(createZeroLayerTableSettlement_ACU(this.store));
  }

  install(): void {
    assertZeroLayerFeatureEnabled_ACU();
    if (this.uninstall) return;
    this.uninstall = installZeroLayerRequestForwarder_ACU({
      isActive: () => this.session.hasActiveTurn(),
      claim: request => this.session.claim(request),
    });
  }

  setSettlement(settlement: ZeroLayerResponseSettlement_ACU): void {
    if (this.submitting) throw new ZeroLayerError_ACU('pending-turn', '在途请求不能替换结算适配器。');
    this.settlement = settlement;
  }

  registerContinuationSettlement(settlement: ZeroLayerResponseSettlement_ACU): () => void {
    if (this.submitting) throw new ZeroLayerError_ACU('pending-turn', '在途请求不能替换续写确认端口。');
    this.continuationSettlement = settlement;
    return () => { if (this.continuationSettlement === settlement) this.continuationSettlement = null; };
  }

  async submit(input: string, requiredEffects: ZeroLayerEffectReceipt_ACU['kind'][],
    continuationIdentity?: TurnAttemptIdentity_ACU,
    beforeSend?: (ref: ContinuationLogicalRef_ACU) => Promise<void>,
    options?: ZeroLayerConcurrentSubmitOptions_ACU,
  ): Promise<ZeroLayerEnvelope_ACU> {
    return this.submitPrepared(
      () => this.session.prepare(input,
        [...new Set<ZeroLayerEffectReceipt_ACU['kind']>([...requiredEffects, 'simulation'])],
        continuationIdentity, options),
      beforeSend,
      options,
    );
  }

  /** 仅恢复未发送正文且剧情候选已确认的回合；不重新调用剧情 API。 */
  async resumePrepared(turnId: string, attemptId: string,
    beforeSend?: (ref: ContinuationLogicalRef_ACU) => Promise<void>,
  ): Promise<ZeroLayerEnvelope_ACU> {
    return this.submitPrepared(() => this.session.recoverPrepared(turnId, attemptId), beforeSend);
  }

  private async submitPrepared(
    prepare: () => Promise<ZeroLayerPreparedInvocation_ACU>,
    beforeSend?: (ref: ContinuationLogicalRef_ACU) => Promise<void>,
    options?: ZeroLayerConcurrentSubmitOptions_ACU,
  ): Promise<ZeroLayerEnvelope_ACU> {
    if (!this.uninstall) throw new ZeroLayerError_ACU('mode-disabled', '零层请求拦截器尚未安装。');
    if (!this.settlement) throw new ZeroLayerError_ACU('effects-pending', '零层结算链尚未接通，禁止发送正文请求。');
    requireZeroLayerHostGeneration_ACU();
    const published = await this.runExclusive(async () => {
      const prepared = await prepare();
      const systemPrompts = prepared.systemPrompts?.length
        ? prepared.systemPrompts
        : options?.turnPrompts?.filter(item => item.position === 'system');
      let hostError: unknown;
      try {
        await beforeSend?.(prepared.logicalRef);
        await this.session.refreshPrepared(prepared.logicalRef);
        if (systemPrompts?.length) {
          await invokeZeroLayerHostGeneration_ACU(
            prepared.quietPrompt, prepared.signal, prepared.worldInfoScanText, systemPrompts,
          );
        } else {
          await invokeZeroLayerHostGeneration_ACU(
            prepared.quietPrompt, prepared.signal, prepared.worldInfoScanText,
          );
        }
      }
      catch (error) { hostError = error; }
      return await this.session.finish(hostError);
    });
    // 正文已发布并释放主互斥锁后，唤醒独立后台锚点填表队列（不阻塞下一层正文生成）
    this.scheduleTableBackfill();
    return published;
  }

  /**
   * 并发打标生成与自动回写：
   * 1. 短锁捕获宿主已装配提示词（<150ms），不落盘 pending 回合；
   * 2. 完全释放零层锁后并发直连大模型（多条事件/剧情可真正并行生成）；
   * 3. 返回后凭 markerId 进入 <20ms 串行写口原子落盘并发布，异步队列随后补齐填表。
   */
  async submitConcurrent(
    input: string,
    options: ZeroLayerConcurrentSubmitOptions_ACU = {},
  ): Promise<ZeroLayerConcurrentResult_ACU> {
    if (!this.uninstall) throw new ZeroLayerError_ACU('mode-disabled', '零层请求拦截器尚未安装。');
    if (!this.settlement) throw new ZeroLayerError_ACU('effects-pending', '零层结算链尚未接通，禁止发送正文请求。');
    if (typeof input !== 'string' || !input.trim()) {
      throw new ZeroLayerError_ACU('corrupt-data', '零层输入不能为空。');
    }
    requireZeroLayerHostGeneration_ACU();

    const markerId = String(options.markerId || '').trim() || `zl_mark_${crypto.randomUUID()}`;
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });
    if (options.signal?.aborted) controller.abort();

    const now = Date.now();
    const task = {
      markerId,
      status: 'capturing' as ZeroLayerConcurrentTaskSnapshot_ACU['status'],
      sessionId: null as string | null,
      branchId: null as string | null,
      startedAt: now,
      updatedAt: now,
      previewLength: 0,
      turnId: null as string | null,
      error: null as string | null,
      controller,
    };
    this.concurrentTasks.set(markerId, task);
    this.pruneConcurrentTasks();

    try {
      // Stage 1 (<150ms): 排队捕获酒馆已装配好的 messages + parameters 后立刻放锁
      const captureBundle = await this.runExclusiveQueued(async () => {
        if (controller.signal.aborted) throw new ZeroLayerError_ACU('scope-changed', '并发生成已在捕获前中止。');
        const inv = await this.session.beginConcurrentCapture(input, options);
        task.sessionId = inv.sessionId;
        task.branchId = inv.branchId;
        task.updatedAt = Date.now();
        const systemPrompts = inv.systemPrompts?.length
          ? inv.systemPrompts
          : options.turnPrompts?.filter(item => item.position === 'system');
        let hostError: unknown;
        try {
          if (systemPrompts?.length) {
            await invokeZeroLayerHostGeneration_ACU(
              inv.quietPrompt, inv.signal, inv.worldInfoScanText, systemPrompts,
            );
          } else {
            await invokeZeroLayerHostGeneration_ACU(inv.quietPrompt, inv.signal, inv.worldInfoScanText);
          }
        } catch (error) {
          hostError = error;
        }
        const captured = this.session.finishConcurrentCapture(hostError);
        const resolved = getApiConfigByPreset_ACU(captured.presetName);
        requireResolvedApiPreset_ACU(captured.presetName, resolved);
        const frozenPreset = { ...resolved, apiConfig: structuredClone(resolved.apiConfig) };
        assertResolvedPresetDirectTransport_ACU(frozenPreset);
        return {
          captured,
          preset: frozenPreset,
          sessionId: inv.sessionId,
          branchId: inv.branchId,
        };
      });

      // Stage 2 (完全无锁，支持真正多任务并发请求大模型！)
      task.status = 'generating';
      task.updatedAt = Date.now();
      const body = await callAIWithResolvedPreset_ACU(
        captureBundle.captured.messages,
        captureBundle.preset,
        controller.signal,
        undefined,
        {
          generationParameters: captureBundle.captured.parameters,
          streaming: captureBundle.captured.streaming,
          requireDirectTransport: true,
          onTextPreview: text => {
            task.previewLength = text.length;
            task.updatedAt = Date.now();
            try { options.onPreview?.(text); } catch { /* ignore */ }
          },
        },
      );
      if (controller.signal.aborted) {
        throw new ZeroLayerError_ACU('scope-changed', '并发生成已中止。');
      }
      if (typeof body !== 'string' || !body.trim()) {
        throw new ZeroLayerError_ACU('invalid-transition', '并发生成未返回有效正文。');
      }

      if (options.previewOnly) {
        task.status = 'ready';
        task.updatedAt = Date.now();
        return {
          ok: true,
          markerId,
          sessionId: captureBundle.sessionId,
          branchId: captureBundle.branchId,
          body,
          committed: false,
          turnId: null,
          attemptId: null,
          revision: null,
        };
      }

      // Stage 3 (<20ms): 排队原子回写到当前最新分支 headTurnId
      task.status = 'committing';
      task.updatedAt = Date.now();
      const committed = await this.commitPreparedTurn(input, body, {
        markerId,
        expectedSessionId: captureBundle.sessionId,
        expectedBranchId: captureBundle.branchId,
        skipTableBackfill: options.skipTableBackfill,
        signal: controller.signal,
      });
      task.status = 'committed';
      task.turnId = committed.turnId;
      task.updatedAt = Date.now();
      return {
        ok: true,
        markerId,
        sessionId: committed.sessionId,
        branchId: committed.branchId,
        body,
        committed: true,
        turnId: committed.turnId,
        attemptId: committed.attemptId,
        revision: committed.revision,
      };
    } catch (error) {
      task.status = 'failed';
      task.error = error instanceof Error ? error.message : String(error);
      task.updatedAt = Date.now();
      throw error;
    } finally {
      options.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  /** 将已在本地并发生成好的 { input, body } 按最新 headTurnId 原子写入零层历史并发布。 */
  async commitPreparedTurn(
    input: string,
    body: string,
    options: {
      markerId?: string;
      expectedSessionId?: string;
      expectedBranchId?: string;
      skipTableBackfill?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<{
    ok: true;
    markerId: string;
    turnId: string;
    attemptId: string;
    sessionId: string;
    branchId: string;
    revision: number;
  }> {
    if (!this.settlement) throw new ZeroLayerError_ACU('effects-pending', '零层结算链尚未接通，禁止写入回合。');
    const markerId = String(options.markerId || '').trim() || `zl_commit_${crypto.randomUUID()}`;
    const committed = await this.runExclusiveQueued(async () => {
      const prevCarryForward = this.carryForwardNextSettlement;
      if (options.skipTableBackfill) this.carryForwardNextSettlement = true;
      try {
        return await this.session.commitPreparedTurn(input, body, {
          requiredEffects: ['table'],
          expectedSessionId: options.expectedSessionId,
          expectedBranchId: options.expectedBranchId,
          signal: options.signal,
        });
      } finally {
        this.carryForwardNextSettlement = prevCarryForward;
      }
    });
    if (!options.skipTableBackfill) this.scheduleTableBackfill();
    return {
      ok: true,
      markerId,
      turnId: committed.turnId,
      attemptId: committed.attemptId,
      sessionId: committed.envelope.sessionId,
      branchId: committed.envelope.activeBranchId,
      revision: committed.envelope.revision,
    };
  }

  /** 按 FIFO 排队执行常规 submit，避免调用方并发提交直接撞上 pending-turn 报错。 */
  async submitQueued(
    input: string,
    requiredEffects: ZeroLayerEffectReceipt_ACU['kind'][],
    options?: ZeroLayerConcurrentSubmitOptions_ACU,
  ): Promise<ZeroLayerEnvelope_ACU> {
    if (!this.uninstall) throw new ZeroLayerError_ACU('mode-disabled', '零层请求拦截器尚未安装。');
    if (!this.settlement) throw new ZeroLayerError_ACU('effects-pending', '零层结算链尚未接通，禁止发送正文请求。');
    requireZeroLayerHostGeneration_ACU();
    const run = async (): Promise<ZeroLayerEnvelope_ACU> => {
      while (this.submitting && this.operationSettled) {
        await this.operationSettled;
      }
      return this.submit(input, requiredEffects, undefined, undefined, options);
    };
    const next = this.exclusiveQueueTail.then(run, run);
    this.exclusiveQueueTail = next.then(() => {}, () => {});
    return next;
  }

  listConcurrentTasks(): ZeroLayerConcurrentTaskSnapshot_ACU[] {
    return [...this.concurrentTasks.values()].map(task => ({
      markerId: task.markerId,
      status: task.status,
      sessionId: task.sessionId,
      branchId: task.branchId,
      startedAt: task.startedAt,
      updatedAt: task.updatedAt,
      previewLength: task.previewLength,
      turnId: task.turnId,
      error: task.error,
    }));
  }

  private pruneConcurrentTasks(): void {
    if (this.concurrentTasks.size <= 32) return;
    for (const [id, task] of this.concurrentTasks.entries()) {
      if (['committed', 'failed', 'ready'].includes(task.status) && this.concurrentTasks.size > 24) {
        this.concurrentTasks.delete(id);
      }
    }
  }

  private runExclusiveQueued<T>(work: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      while (this.submitting && this.operationSettled) {
        await this.operationSettled;
      }
      return this.runExclusive(work, 'normal');
    };
    const next = this.exclusiveQueueTail.then(run, run);
    this.exclusiveQueueTail = next.then(() => {}, () => {});
    return next;
  }

  /** 启动/唤醒后台 FIFO 锚点填表队列：独立于主正文锁运行，按 Turn N -> N+1 顺序回填精确锚点并前向同步。 */
  scheduleTableBackfill(): void {
    if (this.backfillRunning || this.closing || !this.asyncTableBackfillEnabled) return;
    this.backfillRunning = true;
    const controller = new AbortController();
    this.backfillController = controller;
    void (async () => {
      let cleanExit = false;
      let haltedOnPersistUnknown = false;
      try {
        while (!controller.signal.aborted && !this.closing) {
          let context: ZeroLayerCarrierContext_ACU;
          let envelope: ZeroLayerEnvelope_ACU | null;
          try {
            context = captureZeroLayerCarrier_ACU();
            envelope = this.store.readSnapshot();
          } catch (error) {
            if (error instanceof ZeroLayerError_ACU && error.code === 'persist-unknown') {
              haltedOnPersistUnknown = true;
              logWarn_ACU('[zero-layer][table-backfill] 检测到 persist-unknown，停止异步填表重试，等待显式 recover() 后重排。');
            }
            break;
          }
          if (!envelope?.enabled || envelope.exitManifest) break;
          let path;
          try {
            path = getPublishedZeroLayerPath_ACU(envelope);
          } catch {
            break;
          }
          const anchor = path.find(turn => turn.tableBackfillStatus === 'pending');
          if (!anchor) {
            cleanExit = true;
            break;
          }

          let outcome: Awaited<ReturnType<typeof computeAnchoredTableBackfill_ACU>>;
          try {
            outcome = await computeAnchoredTableBackfill_ACU(
              envelope,
              context.chat as Record<string, unknown>[],
              anchor.turnId,
              anchor.attemptId,
              controller.signal,
            );
          } catch {
            break;
          }
          if (controller.signal.aborted) break;
          if ('aborted' in outcome && outcome.aborted) break;
          const commitResult = 'result' in outcome ? outcome.result : outcome.fallbackResult;
          const commitStatus = 'result' in outcome ? 'settled' : 'skipped';

          try {
            const committed = await this.store.commitAnchoredTableBackfill(
              envelope.sessionId,
              envelope.activeBranchId,
              {
                turnId: anchor.turnId,
                attemptId: anchor.attemptId,
                floorId: anchor.assistantFloor.floorId,
                result: commitResult,
                status: commitStatus,
              },
            );
            if (!committed.applied) {
              if (committed.reason === 'persist-unknown') {
                haltedOnPersistUnknown = true;
                logWarn_ACU('[zero-layer][table-backfill] 回填提交遇到 persist-unknown，立即中止队列，等待显式 recover() 后重排。', {
                  sessionId: envelope.sessionId,
                  branchId: envelope.activeBranchId,
                  turnId: anchor.turnId,
                });
                break;
              }
              if (committed.reason === 'scope-changed') break;
            }
          } catch (error) {
            if (error instanceof ZeroLayerError_ACU && error.code === 'persist-unknown') {
              haltedOnPersistUnknown = true;
              logWarn_ACU('[zero-layer][table-backfill] 回填保存结果未知（persist-unknown），停止自动重试，等待显式 recover() 后重排。', {
                sessionId: envelope.sessionId,
                branchId: envelope.activeBranchId,
                turnId: anchor.turnId,
              });
            } else {
              logWarn_ACU('[zero-layer][table-backfill] 回填提交发生异常，中止本轮队列。', error);
            }
            break;
          }
        }
      } finally {
        if (this.backfillController === controller) this.backfillController = null;
        this.backfillRunning = false;
        if (cleanExit && !haltedOnPersistUnknown && !controller.signal.aborted && !this.closing) {
          try {
            const latest = this.store.readSnapshot();
            const hasMore = latest?.enabled && !latest.exitManifest
              && getPublishedZeroLayerPath_ACU(latest).some(t => t.tableBackfillStatus === 'pending');
            if (hasMore) this.scheduleTableBackfill();
          } catch (error) {
            if (error instanceof ZeroLayerError_ACU && error.code === 'persist-unknown') {
              logWarn_ACU('[zero-layer][table-backfill] 队列收尾检测到 persist-unknown，停止自动重排，等待显式 recover() 触发。');
            } else if (!(error instanceof ZeroLayerError_ACU
              && (error.code === 'chat-unavailable' || error.code === 'carrier-unavailable'
                || error.code === 'scope-changed' || error.code === 'source-changed'))) {
              logWarn_ACU('[zero-layer][table-backfill] 队列收尾检查 pending 回填时发生非预期异常。', error);
            }
          }
        }
      }
    })();
  }

  private abortTableBackfill(): void {
    this.backfillController?.abort();
    this.backfillController = null;
  }

  /** 只恢复指定持久化回合的效果；不要求宿主生成能力，不发送正文请求。 */
  async recoverSettlement(turnId: string, attemptId: string): Promise<ZeroLayerEnvelope_ACU> {
    if (!this.settlement) throw new ZeroLayerError_ACU('effects-pending', '零层结算适配器尚未就绪。');
    return this.runExclusive(() => this.session.recoverSettlement(turnId, attemptId));
  }

  /** 快速自愈恢复：沿用已持久化表格基底直接发布滞留的 response-durable 回合（不阻塞在失败的远程填表重试上）。 */
  async recoverSettlementCarryForward(turnId: string, attemptId: string): Promise<ZeroLayerEnvelope_ACU> {
    if (!this.settlement) throw new ZeroLayerError_ACU('effects-pending', '零层结算适配器尚未就绪。');
    return this.runExclusive(async () => {
      this.carryForwardNextSettlement = true;
      try {
        return await this.session.recoverSettlement(turnId, attemptId);
      } finally {
        this.carryForwardNextSettlement = false;
      }
    });
  }

  /** 用户显式放弃正文未保存的回合；属于恢复操作，关闭未确认时也可执行，不发送请求。 */
  async abandonTurn(turnId: string, attemptId: string): Promise<ZeroLayerEnvelope_ACU> {
    return this.runExclusive(() => this.session.abandonPending(turnId, attemptId), 'recover');
  }

  /** 恢复 carrier 内已保存的 checkpoint 阶段，不开放任何模型发送入口。 */
  async recoverCheckpoints(): Promise<ZeroLayerEnvelope_ACU> {
    return this.runExclusive(() => this.session.recoverCheckpoints());
  }

  /** 显式启停共用 session 写租约；首次启用先严格确认桥接首基线。 */
  async setEnabled(enabled: boolean, apiPresetName?: string): Promise<ZeroLayerEnvelope_ACU> {
    if (enabled) assertZeroLayerFeatureEnabled_ACU();
    if (enabled) return this.runExclusive(() => this.session.setEnabled(true, apiPresetName));
    if (this.closing) throw new ZeroLayerError_ACU('pending-turn', '零层关闭正在收尾。');
    const context = captureZeroLayerCarrier_ACU();
    const previous = this.closeBlocks.get(context.key);
    if (!previous || previous.context.carrier !== context.carrier) {
      previous?.release();
      this.closeBlocks.set(context.key, { context, release: this.store.blockOperations() });
    }
    this.closing = true;
    this.abortTableBackfill();
    const settled = this.operationSettled;
    this.session.cancel();
    try {
      // 停机端口撤销规划租约并等待收尾，不清除逻辑等待引用。
      const stops = [...this.continuationStops].map(stop => Promise.resolve().then(stop));
      const results = await Promise.allSettled([...stops, ...(settled ? [settled] : [])]);
      // 某个停机端口失败也必须等待其他端口与原操作退出，不能提前释放关闭锁。
      const failure = results.find(result => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
      assertZeroLayerCarrier_ACU(context);
      const source = await this.store.read();
      assertZeroLayerCarrier_ACU(context);
      if (source?.enabled) await getWorldSimulationRuntime_ACU().stop();
      assertZeroLayerCarrier_ACU(context);
      const disabled = await this.runExclusive(() => this.session.setEnabled(false, apiPresetName), 'close');
      assertZeroLayerCarrier_ACU(context);
      this.releaseCloseBlock(context, disabled);
      return disabled;
    } finally {
      // 只释放收尾互斥锁；失败后的 carrier 冻结必须保留。
      this.closing = false;
    }
  }

  /** 显式恢复只回读载体并续接迁移，不发送请求或自动启用。 */
  async recoverBridge(): Promise<ZeroLayerEnvelope_ACU> {
    const context = captureZeroLayerCarrier_ACU();
    return this.runExclusive(async () => {
      const envelope = await this.session.recoverBridge();
      assertZeroLayerCarrier_ACU(context);
      this.releaseCloseBlock(context, envelope);
      return envelope;
    }, 'recover');
  }

  private releaseCloseBlock(context: ZeroLayerCarrierContext_ACU, envelope: ZeroLayerEnvelope_ACU): void {
    const block = this.closeBlocks.get(context.key);
    if (!envelope.enabled && block?.context.carrier === context.carrier) {
      block.release();
      this.closeBlocks.delete(context.key);
    }
  }

  /** 已确认关闭后显式退出；与正文及分支操作共享互斥锁。 */
  async exitToOrdinary(selection: ZeroLayerExitSelection_ACU): Promise<ZeroLayerEnvelope_ACU> {
    return this.runExclusive(() => this.session.exitToOrdinary(selection));
  }

  /** 只从服务器恢复已保存退出意图，不重新发送任何请求。 */
  async recoverExit(): Promise<ZeroLayerEnvelope_ACU> {
    const context = captureZeroLayerCarrier_ACU();
    return this.runExclusive(async () => {
      const envelope = await this.session.recoverExit();
      assertZeroLayerCarrier_ACU(context);
      this.releaseCloseBlock(context, envelope);
      return envelope;
    }, 'recover');
  }

  /** 回退/分叉与分支选择共享正文操作锁，调用者传入原 FloorRef。 */
  async changeBranch(command: ZeroLayerBranchCommand_ACU): Promise<ZeroLayerEnvelope_ACU> {
    this.abortTableBackfill();
    const res = await this.runExclusive(() => this.session.changeBranch(command));
    this.scheduleTableBackfill();
    return res;
  }

  registerContinuationStop(stop: () => Promise<void>): () => void {
    if (this.closing) throw new ZeroLayerError_ACU('pending-turn', '关闭期间不能装配续写运行时。');
    this.continuationStops.add(stop);
    return () => { this.continuationStops.delete(stop); };
  }

  private async runExclusive<T>(work: () => Promise<T>, access: 'normal' | 'close' | 'recover' = 'normal'): Promise<T> {
    if (access !== 'close') assertZeroLayerFeatureEnabled_ACU();
    if (this.submitting || this.closing && access !== 'close') {
      throw new ZeroLayerError_ACU('pending-turn', '已有零层操作正在执行或关闭收尾。');
    }
    if (access === 'normal') this.store.assertCanOperate();
    this.submitting = true;
    let release!: () => void;
    const settled = new Promise<void>(resolve => { release = resolve; });
    this.operationSettled = settled;
    try { return await work(); }
    finally {
      this.submitting = false;
      if (this.operationSettled === settled) this.operationSettled = null;
      release();
    }
  }

  invalidate(): void {
    this.abortTableBackfill();
    for (const task of this.concurrentTasks.values()) {
      if (['capturing', 'generating', 'committing'].includes(task.status)) {
        task.controller.abort();
      }
    }
    this.concurrentTasks.clear();
    this.session.invalidate();
  }
  cancel(): void {
    for (const task of this.concurrentTasks.values()) {
      if (['capturing', 'generating', 'committing'].includes(task.status)) {
        task.controller.abort();
      }
    }
    this.session.cancel();
  }
  dispose(): void {
    this.invalidate();
    this.uninstall?.();
    this.uninstall = null;
  }
}

let runtime_ACU: ZeroLayerRuntime_ACU | null = null;
export function getZeroLayerRuntime_ACU(): ZeroLayerRuntime_ACU {
  return runtime_ACU ??= new ZeroLayerRuntime_ACU();
}
