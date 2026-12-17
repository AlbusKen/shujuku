import { captureTakeoverLease_ACU } from '../../../shared/takeover-control';
/**
 * service/ai/prompt-builder/prompt-api-call.ts
 * AI API 调用 — prompt 组装 + API 调用 + 流式/非流式响应处理
 * 从 prompt-builder.ts 拆出（L195-L501 + L1519-L1604）
 */
import { currentAbortController_ACU, trackAbortController_ACU, untrackAbortController_ACU, _set_currentAbortController_ACU } from '../../runtime/state-manager';
import { getApiConfigByPreset_ACU, buildCustomApiRequestBody_ACU, requireResolvedApiPreset_ACU } from '../api-call';
import { currentJsonTableData_ACU, settings_ACU } from '../../runtime/state-manager';
import { getPersonaDescription_ACU, getCharDescription_ACU } from '../../../data/gateways/host-state-gateway';
import { isGenerateRawAvailable_ACU, generateRaw_ACU, sendConnectionManagerRequest_ACU, triggerSlash_ACU, triggerSlashBypassTakeover_ACU, getConnectionManagerProfiles_ACU, getHostRequestHeaders_ACU } from '../../../data/gateways/ai-gateway';
import { logDebug_ACU, logError_ACU, logWarn_ACU, normalizeExcludeRules_ACU } from '../../../shared/utils';
import { applyExcludeRulesToText_ACU, getLatestAIMessageContent_ACU, getPlotFromHistory_ACU, parseIfBlocksInContent_ACU, parseRandomTags_ACU, replaceRandomVariables_ACU } from '../../runtime/helpers-remaining';
import { replaceDbSqlVariables, withSqlTemplateReadContext_ACU } from '../../runtime/template-vars/sql-query-var';
import { isSqliteMode } from '../../table/storage-mode';
import { preserveNativeToolPostProcessing_ACU, callMainApiChatCompletionText_ACU } from '../api-call';
import { isConnectionProfileChatCompletion_ACU, isMainApiChatCompletionAvailable_ACU, readMainApiChatCompletionRouting_ACU, sendMainApiChatCompletionRequest_ACU, sendProfileChatCompletionRequest_ACU } from '../../../data/gateways/ai-gateway';
import { sendCustomApiRequest_ACU } from '../custom-api-transport';
import { presetContextToolArgs_ACU } from '../../../data/gateways/context-tool-transport';
import { withApiRequestTimeout_ACU } from '../api-request-timeout';
import { chatTurnFromJson_ACU, readFetchChatTurn_ACU, type AiChatTurn_ACU } from '../native-tool';
import { adaptTableFillPromptSegmentsToToolMode_ACU, buildTableFillNativeTools_ACU, resolveTableFillToolTurn_ACU } from './table-fill-tools';
import { isNativeToolChannelAvailable_ACU } from '../agent-tool-mode';
import { extractAutoFillErrorDetails_ACU, logAutoFillStage_ACU, logAutoFillSkip_ACU } from '../../../shared/trigger-diagnostics';
import { withTableFillRetryHistory_ACU } from './table-fill-retry';
import { getAbortReason_ACU, runWithAbortSignal_ACU, throwIfAborted_ACU } from '../../../shared/abort-signal';


/**
 * The request reached a provider successfully, but its body contained no
 * usable model output. This is retryable without treating configuration,
 * authentication, or transport failures as model-output failures.
 */
export class RetryableAiResponseError_ACU extends Error {
  readonly code = 'empty_or_invalid_api_response';

  constructor(message = 'API响应格式不正确或内容为空。', readonly rawResponse = '') {
    super(message);
    this.name = 'RetryableAiResponseError';
  }
}

  function normalizeRoleForApi_ACU(role: any) {
    const ru = String(role || '').toUpperCase();
    const rl = String(role || '').toLowerCase();
    if (ru === 'AI' || ru === 'ASSISTANT' || rl === 'assistant') return 'assistant';
    if (ru === 'SYSTEM' || rl === 'system') return 'system';
    if (ru === 'USER' || rl === 'user') return 'user';
    return 'user';
  }

  export interface RenderTableFillMessagesInput_ACU {
    sourcePromptSegments: Array<{ role: string; content: string }>;
    sqliteMode: boolean;
    tableFillToolOptIn: boolean;
    chatSnapshot?: any;
    tableData?: any;
    sqlReadContext?: any;
    tableFillRetryHistory?: any;
    assertCurrent?: () => void;
    abortSignal: AbortSignal;
  }

  /**
   * 填表提示词消息渲染（自 callCustomOpenAI_ACU 内部闭包 renderMessages 提取，行为保持一致）。
   * 纯渲染组装：占位符替换（$0/$1/$4/$6/$8/$9/$U/$C）、{{表名}} 世界书解析、
   * EJS 模板、随机标签/变量、SQL 变量与 <if> 块、重试历史注入。
   * 不发请求、不进入 callCustomOpenAI_ACU 的接管/中止控制器等全局副作用；
   * settings_ACU / currentJsonTableData_ACU 沿用原闭包语义直读。
   * callCustomOpenAI_ACU 与只读预览（service/preview）共用此函数。
   */
  export async function renderTableFillMessages_ACU(
    dynamicContent: any,
    toolChannelAvailable: boolean,
    input: RenderTableFillMessagesInput_ACU,
  ) {
    const messages: Array<{ role: string; content: string }> = [];
    // 默认主段按本次是否真的携带工具对齐：带工具用工具版默认，不带工具用正文 <tableEdit> 格式默认。
    const promptSegments = adaptTableFillPromptSegmentsToToolMode_ACU(input.sourcePromptSegments, input.sqliteMode, toolChannelAvailable);
    if (!toolChannelAvailable) {
        logDebug_ACU(input.tableFillToolOptIn
            ? '[填表] 当前通道无法携带原生工具，降级使用正文 <tableEdit> 格式提示词。'
            : '[填表] 填表工具调用未开启，使用正文 <tableEdit> 格式提示词。');
    }

    let userInfoContent_Table = '';
    try {
      userInfoContent_Table = getPersonaDescription_ACU();
      logDebug_ACU(`[填表] $U (persona_description) 获取结果: ${userInfoContent_Table ? '成功' : '为空'}`);
    } catch (e) {
      logWarn_ACU('[填表] 获取用户设定描述时出错:', e);
      userInfoContent_Table = '';
    }

    let charInfoContent_Table = '';
    try {
      charInfoContent_Table = getCharDescription_ACU();
      logDebug_ACU(`[填表] $C (char_description) 获取结果: ${charInfoContent_Table ? '成功，长度=' + charInfoContent_Table.length : '为空'}`);
    } catch (e) {
      logWarn_ACU('[填表] 获取角色描述时出错:', e);
      charInfoContent_Table = '';
    }

    const lastPlotContent = getPlotFromHistory_ACU({}, input.chatSnapshot);
    logDebug_ACU('[填表] $6 上轮规划数据:', lastPlotContent ? `长度=${lastPlotContent.length}` : '(空)');

    const tableExcludeTags = (settings_ACU.tableContextExcludeTags || '').trim();
    const tableExcludeRules = normalizeExcludeRules_ACU(settings_ACU.tableContextExcludeRules, tableExcludeTags);
    const filterTableInjectedContent = (value: any, placeholderKey = '') => {
        const text = value !== undefined && value !== null ? String(value) : '';
        if (!['$0', '$1', '$4', '$6', '$8', '$9', '$U', '$C'].includes(placeholderKey)) return text;
        return applyExcludeRulesToText_ACU(text, { excludeRules: tableExcludeRules, excludeTags: tableExcludeTags });
    };

    const placeholderMap: Record<string, string> = {
        '$0': filterTableInjectedContent(dynamicContent.tableDataText, '$0'),
        '$1': filterTableInjectedContent(dynamicContent.messagesText, '$1'),
        '$4': filterTableInjectedContent(dynamicContent.worldbookContent, '$4'),
        '$6': filterTableInjectedContent(lastPlotContent || '', '$6'),
        '$8': filterTableInjectedContent(dynamicContent.manualExtraHint || '', '$8'),
        '$9': filterTableInjectedContent(dynamicContent.worldbookDatabaseExcludedContent || '', '$9'),
        '$U': filterTableInjectedContent(userInfoContent_Table, '$U'),
        '$C': filterTableInjectedContent(charInfoContent_Table, '$C'),
    };

    for (const segment of promptSegments) {
        // 单遍回调替换：避免 $1 正文中的 $4/$6/$800 被二次展开，并避免 $&/$'/$` 等特殊替换符污染。
        let finalContent = segment.content.replace(
            /\$(?:([014689])(?!\d)|([UC]))/g,
            (match: string) => placeholderMap[match] ?? match,
        );

        if (typeof dynamicContent?.resolveTableWorldbookContent === 'function') {
          const tableTokens: Array<{ raw: string; tableName: string }> = [];
          const seenTableTokens = new Set<string>();
          for (const match of finalContent.matchAll(/\{\{([^{}]+)\}\}/g)) {
            const raw = String(match[0] || '');
            if (!raw || seenTableTokens.has(raw)) continue;
            seenTableTokens.add(raw);
            tableTokens.push({ raw, tableName: String(match[1] || '') });
          }
          for (const token of tableTokens) {
            try {
              const resolvedContent = await dynamicContent.resolveTableWorldbookContent(token.tableName);
              if (typeof resolvedContent === 'string') {
                finalContent = finalContent.split(token.raw).join(resolvedContent);
              }
            } catch (error) {
              logWarn_ACU(`[填表] 无法解析表名占位符 "${token.tableName}"，保留原 token。`, error);
            }
          }
        }

        if (typeof (globalThis as any).EjsTemplate?.evalTemplate === 'function') {
          try {
            // 插件未必支持物理取消；只停止本轮等待，迟到结果不得继续组装或发送请求。
            finalContent = await runWithAbortSignal_ACU(input.abortSignal, () =>
              (globalThis as any).EjsTemplate.evalTemplate(finalContent));
            logDebug_ACU('[填表] 已通过 st-prompt-template 处理提示词');
          } catch (e) {
            throwIfAborted_ACU(input.abortSignal);
            if ((e as { name?: string })?.name === 'AbortError') throw e;
            logWarn_ACU('[填表] st-prompt-template 处理失败，使用原始内容:', e);
          }
        }

        throwIfAborted_ACU(input.abortSignal);
        finalContent = parseRandomTags_ACU(finalContent);
        finalContent = replaceRandomVariables_ACU(finalContent);

        // [P4] {[db...]}/{[sql...]} 值替换（SQLite 模式下，在 <if> 之前执行）
        finalContent = withSqlTemplateReadContext_ACU(input.sqlReadContext, () => {
          let content = replaceDbSqlVariables(finalContent);
          if (settings_ACU.promptTemplateSettings?.enabled !== false) {
            // 条件与本次填表快照一致；SQL 变量和 if 必须共享同一同步作用域。
            const conditionalSeedContent = typeof dynamicContent?.conditionalSeedContent === 'string'
              ? dynamicContent.conditionalSeedContent
              : getLatestAIMessageContent_ACU(input.chatSnapshot);
            content = parseIfBlocksInContent_ACU(content, {
              seedContent: conditionalSeedContent,
              allTablesJson: input.tableData ?? currentJsonTableData_ACU,
              plotContent: lastPlotContent || ''
            }, 0);
          }
          return content;
        });
        
        input.assertCurrent?.();
        messages.push({ role: normalizeRoleForApi_ACU(segment.role), content: finalContent });
    }
    return withTableFillRetryHistory_ACU(messages, input.tableFillRetryHistory, {
        sqlite: input.sqliteMode,
        tools: toolChannelAvailable,
    });
  }

  export async function callCustomOpenAI_ACU(dynamicContent: any, abortController: AbortController | null = null, options: any = null) {
    const takeoverLease = captureTakeoverLease_ACU();
    takeoverLease.assertActive();
    const localAbortController = abortController || new AbortController();
    const pauseRequest = () => localAbortController.abort();
    takeoverLease.signal.addEventListener('abort', pauseRequest, { once: true });
    _set_currentAbortController_ACU(localAbortController);
    trackAbortController_ACU(localAbortController);
    const abortSignal = localAbortController.signal;
    const skipProfileSwitch = !!options?.skipProfileSwitch;
    const forceDirectApi = !!options?.forceDirectApi;

    try {
    throwIfAborted_ACU(abortSignal);
    options?.assertCurrent?.();
    if (options?.isolatedSnapshot && (!forceDirectApi || !skipProfileSwitch)) {
        throw new Error('隔离填表必须使用数据库独立 API，禁止宿主预设切换。');
    }
    const readPresetName = () => String(options?.tableApiPreset !== undefined
        ? String(options.tableApiPreset)
        : (settings_ACU.tableApiPreset || '')).trim();
    const readChannel = (name: string): ReturnType<typeof getApiConfigByPreset_ACU> => {
        const channel = options?.isolatedSnapshot && options?.apiPresetSnapshot
            ? structuredClone(options.apiPresetSnapshot)
            : getApiConfigByPreset_ACU(name);
        requireResolvedApiPreset_ACU(name, channel);
        if (options?.isolatedSnapshot && (channel.apiMode !== 'custom'
            || !channel.apiConfig.url || !channel.apiConfig.model)) {
            throw new Error('隔离填表缺少数据库独立 API 配置，禁止回退宿主生成。');
        }
        // 隔离填表不得走宿主主 API；残留的 url/model 不能让 useMainApi 预设被当作独立 API。
        if (options?.isolatedSnapshot && channel.apiConfig.useMainApi) {
            throw new Error('该 API 预设启用了主 API，无法用于隔离填表。');
        }
        return channel;
    };
    // 先用于提示词协议适配；普通请求在异步准备完成后重新读取。
    const initialPresetName = readPresetName();
    const initialChannel = readChannel(initialPresetName);
    const sqliteMode = isSqliteMode();
    const charCardPromptSetting = settings_ACU.charCardPrompt;

    let promptSegments = [];
    if (Array.isArray(charCardPromptSetting)) {
        promptSegments = charCardPromptSetting;
    } else if (typeof charCardPromptSetting === 'string') {
        promptSegments = [{ role: 'USER', content: charCardPromptSetting }];
    }

    // 填表原生工具默认关闭：部分渠道只要请求体出现 tools 字段就直接报错而不降级，需用户显式开启。
    const tableFillToolOptIn = settings_ACU.tableFillNativeToolEnabled === true;
    // 判定本次请求实际能否携带填表原生工具：Text Completion 连接与 generateRaw 回退取不回 tool_calls。
    const canUseTools = (channel: ReturnType<typeof getApiConfigByPreset_ACU>) =>
        tableFillToolOptIn && isNativeToolChannelAvailable_ACU(channel);
    const initialToolChannelAvailable = canUseTools(initialChannel);
    const sourcePromptSegments = promptSegments;
    // 提取为 renderTableFillMessages_ACU 后的薄委托：闭包捕获全部参数化传入，
    // 渲染行为与提取前完全一致（含 settings_ACU/currentJsonTableData_ACU 的直读语义）。
    const renderMessages = (toolChannelAvailable: boolean) => renderTableFillMessages_ACU(
        dynamicContent,
        toolChannelAvailable,
        {
            sourcePromptSegments,
            sqliteMode,
            tableFillToolOptIn,
            chatSnapshot: options?.chatSnapshot,
            tableData: options?.tableData,
            sqlReadContext: options?.sqlReadContext,
            tableFillRetryHistory: options?.tableFillRetryHistory,
            assertCurrent: options?.assertCurrent,
            abortSignal,
        },
    );
    let messages = await renderMessages(initialToolChannelAvailable);
    options?.assertCurrent?.();
    let effectiveTableApiPreset = options?.isolatedSnapshot ? initialPresetName : readPresetName();
    let apiPresetConfig = options?.isolatedSnapshot ? initialChannel : readChannel(effectiveTableApiPreset);
    let tableFillToolChannelAvailable = canUseTools(apiPresetConfig);
    if (tableFillToolChannelAvailable !== initialToolChannelAvailable) {
        messages = await renderMessages(tableFillToolChannelAvailable);
        options?.assertCurrent?.();
        // 协议重渲染也含异步操作，完成后必须再读当前选择，不能继续使用旧渠道。
        effectiveTableApiPreset = options?.isolatedSnapshot ? initialPresetName : readPresetName();
        apiPresetConfig = options?.isolatedSnapshot ? initialChannel : readChannel(effectiveTableApiPreset);
        if (canUseTools(apiPresetConfig) !== tableFillToolChannelAvailable) {
            throw Object.assign(new Error('填表准备期间 API 工具协议再次变化，请重新发起请求。'), {
                code: 'api_channel_changed_during_preparation',
            });
        }
    }
    // 异步准备完成后冻结本次请求；后续全局修改只影响下一次请求。
    apiPresetConfig = structuredClone(apiPresetConfig);
    const effectiveApiMode = apiPresetConfig.apiMode;
    const effectiveApiConfig = apiPresetConfig.apiConfig;
    const effectiveTavernProfile = apiPresetConfig.tavernProfile;
    const streaming = options?.streaming ?? (settings_ACU.streamingEnabled || false);

    // 自定义直连、Chat Completion 酒馆连接与 Chat Completion 主连接都挂工具；其余通道已降级为正文格式提示词。
    const tableFillTools = !tableFillToolChannelAvailable ? [] : buildTableFillNativeTools_ACU(sqliteMode);
    const finalizeTableFillTurn = (turn: AiChatTurn_ACU): string => {
        // 回灌可读的原回复和工具参数，不生成未配对的原生工具历史。
        const rawResponse = [turn.content, ...turn.toolCalls.map(call => `${call.name}(${call.arguments})`)]
            .filter(Boolean).join('\n');
        options?.onTableFillResponse?.(rawResponse);
        const resolved = resolveTableFillToolTurn_ACU(turn, sqliteMode);
        // 项目未开启 strictNullChecks 时布尔判别联合不收窄，显式取 error 分支。
        if (!resolved.ok) throw new RetryableAiResponseError_ACU((resolved as { ok: false; error: string }).error, rawResponse);
        if (resolved.viaTool) options?.onTableFillToolSubmitted?.();
        const text = resolved.text.trim();
        if (!text) throw new RetryableAiResponseError_ACU(undefined, rawResponse);
        return text;
    };


    if (options?.autoFillDiagnostics) logAutoFillStage_ACU('request', {
        runId: options.performanceRunId, batchNumber: options.batchNumber, attempt: options.attempt,
        apiMode: effectiveApiMode,
        apiSource: options?.isolatedSnapshot ? 'snapshot' : effectiveTableApiPreset ? 'fixed' : 'current',
    });
    logDebug_ACU('[填表] 请求已准备', { messageCount: messages.length, apiMode: effectiveApiMode });

        return await withApiRequestTimeout_ACU(effectiveApiConfig, abortSignal, async (abortSignal) => {
        if (effectiveApiMode === 'tavern') {
        const profileId = effectiveTavernProfile;
        if (!profileId) {
            throw new Error('未选择酒馆连接预设。');
        }
            if (skipProfileSwitch) {
                logDebug_ACU('ACU: 并发模式启用，跳过酒馆预设切换。');
            }

        let originalProfile = '';
        let responsePromise;
        let rawResult;
        let useTavernTools = false;
        let useTavernDirectText = false;


        try {
            if (!skipProfileSwitch) {
                originalProfile = await triggerSlash_ACU('/profile');
            }
            const targetProfile = getConnectionManagerProfiles_ACU().find(p => p.id === profileId);

            if (!targetProfile) {
                throw new Error(`无法找到ID为 "${profileId}" 的连接预设。`);
            }
            if (!targetProfile.api) {
                throw new Error(`预设 "${targetProfile.name || targetProfile.id}" 没有配置API。`);
            }
            if (!targetProfile.preset) {
                throw new Error(`预设 "${targetProfile.name || targetProfile.id}" 没有选择预设。`);
            }

            const targetProfileName = targetProfile.name || targetProfile.id;
            if (!skipProfileSwitch) {
                const currentProfile = await triggerSlash_ACU('/profile');

                if (currentProfile !== targetProfileName) {
                    const escapedProfileName = targetProfileName.replace(/"/g, '\\"');
                    await triggerSlash_ACU(`/profile await=true "${escapedProfileName}"`);
                }
            }
            
            logDebug_ACU(`ACU: 通过酒馆连接预设 (ID: ${profileId}, Name: ${targetProfileName}) 发送请求...`);

            const tavernMaxTokens = effectiveApiConfig.max_tokens ?? effectiveApiConfig.maxTokens ?? 4096;
            useTavernTools = tableFillTools.length > 0 && isConnectionProfileChatCompletion_ACU(targetProfile);
            if (useTavernTools) {
                // Chat Completion 酒馆连接由本插件组装请求体，经 pristineFetch 直发生成端点。
                // 带工具时使用 auto，保留模型选择工具或直接返回最终文本的能力。
                const overridePayload: Record<string, unknown> = {
                    tools: tableFillTools,
                    tool_choice: 'auto',
                };
                // strict/merge/semi/single 后处理会剥掉 tool_calls，与自定义通道同规则改用 *_tools 变体。
                const rawPostProcessing = String(targetProfile['prompt-post-processing'] ?? '');
                const toolPostProcessing = preserveNativeToolPostProcessing_ACU(rawPostProcessing, true);
                if (toolPostProcessing !== rawPostProcessing) overridePayload.custom_prompt_post_processing = toolPostProcessing;
                responsePromise = sendProfileChatCompletionRequest_ACU(targetProfile, messages, tavernMaxTokens, overridePayload, abortSignal, ...presetContextToolArgs_ACU(effectiveApiConfig));
            } else if (isConnectionProfileChatCompletion_ACU(targetProfile)) {
                // 不挂工具的 Chat Completion 预设同样直发生成端点，避开第三方脚本对宿主 fetch 的请求改写。
                useTavernDirectText = true;
                responsePromise = sendProfileChatCompletionRequest_ACU(targetProfile, messages, tavernMaxTokens, {}, abortSignal, ...presetContextToolArgs_ACU(effectiveApiConfig));
            } else {
                responsePromise = sendConnectionManagerRequest_ACU(profileId, messages, tavernMaxTokens);
            }


            rawResult = await responsePromise;

        } catch (error: any) {
            const isTimeoutOrAbort = Boolean(
                abortSignal?.aborted
                || error?.name === 'TimeoutError'
                || error?.name === 'AbortError',
            );
            if (!isTimeoutOrAbort) {
                logError_ACU(`ACU: 调用酒馆连接预设时出错:`, error);
            }
            try {
                if (originalProfile && !skipProfileSwitch) {
                    const currentProfileAfterCall = await triggerSlashBypassTakeover_ACU('/profile');
                    if (originalProfile !== currentProfileAfterCall) {
                        const escapedOriginalProfile = originalProfile.replace(/"/g, '\\"');
                        await triggerSlashBypassTakeover_ACU(`/profile await=true "${escapedOriginalProfile}"`);
                        logDebug_ACU(`ACU: 已恢复原酒馆连接预设: "${originalProfile}"`);
                    }
                }
            } catch (restoreError) {
                logError_ACU(`ACU: 恢复原预设时出错:`, restoreError);
            }
            if (abortSignal?.aborted) {
                throw getAbortReason_ACU(abortSignal);
            }
            if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
                throw error;
            }
            const wrapped = new Error(`API请求失败 (酒馆预设): ${error?.message || String(error)}`) as Error & {
                cause?: unknown;
                status?: number;
                httpStatus?: number;
                code?: string;
                providerBody?: string;
            };
            wrapped.cause = error;
            if (typeof error?.status === 'number') wrapped.status = error.status;
            if (typeof error?.httpStatus === 'number') wrapped.httpStatus = error.httpStatus;
            if (typeof error?.code === 'string') wrapped.code = error.code;
            if (typeof error?.providerBody === 'string') wrapped.providerBody = error.providerBody;
            throw wrapped;
        } finally {
            if (rawResult !== undefined) {
                try {
                    if (!skipProfileSwitch) {
                        const currentProfileAfterCall = await triggerSlashBypassTakeover_ACU('/profile');
                        if (originalProfile && originalProfile !== currentProfileAfterCall) {
                            const escapedOriginalProfile = originalProfile.replace(/"/g, '\\"');
                            await triggerSlashBypassTakeover_ACU(`/profile await=true "${escapedOriginalProfile}"`);
                            logDebug_ACU(`ACU: 已恢复原酒馆连接预设: "${originalProfile}"`);
                        }
                    }
                } catch (restoreError) {
                    logError_ACU(`ACU: 恢复原预设时出错:`, restoreError);
                }
            }
        }

        if (useTavernTools) {
            // extractData:false 返回宿主原始响应；兼容带 { ok, result } 包装的形态。
            return finalizeTableFillTurn(chatTurnFromJson_ACU(rawResult?.result ?? rawResult).turn);
        }
        if (useTavernDirectText) {
            const directContent = chatTurnFromJson_ACU(rawResult).turn.content;
            if (directContent && directContent.trim()) return directContent.trim();
            throw new RetryableAiResponseError_ACU();
        }

        if (rawResult && rawResult.ok && rawResult.result?.choices?.[0]?.message?.content) {
            return rawResult.result.choices[0].message.content.trim();
        } else if (rawResult && typeof rawResult.content === 'string') {
            return rawResult.content.trim();
        } else {
            const rawErr = rawResult?.error;
            let errorMsg = '';
            if (typeof rawErr === 'string') {
                errorMsg = rawErr;
            } else if (rawErr && typeof rawErr === 'object') {
                const meta: string[] = [];
                const errType = rawErr.type ?? rawErr.status;
                if (typeof errType === 'string' || typeof errType === 'number') meta.push(`type=${errType}`);
                if (typeof rawErr.code === 'string' || typeof rawErr.code === 'number') meta.push(`code=${rawErr.code}`);
                const msg = typeof rawErr.message === 'string' ? rawErr.message.trim() : '';
                errorMsg = `${meta.length ? `[${meta.join(', ')}] ` : ''}${msg}`.trim() || JSON.stringify(rawErr);
            } else {
                errorMsg = JSON.stringify(rawResult);
            }
            throw new Error(`酒馆预设API调用返回无效响应: ${errorMsg}`);
        }

    } else {
        if (effectiveApiConfig.useMainApi) {
            if (tableFillTools.length && isMainApiChatCompletionAvailable_ACU()) {
                // generateRaw 只返回文本、取不回 tool_calls；带工具时按主连接设置组装请求体直发生成端点。
                // 工具选择与后处理规则与酒馆连接路径一致：auto 保留模型选择。
                logDebug_ACU('ACU: 通过酒馆主连接（Chat Completion）发送带原生工具的填表请求...');
                const routing = readMainApiChatCompletionRouting_ACU();
                const mainOverridePayload: Record<string, unknown> = {
                    tools: tableFillTools,
                    tool_choice: 'auto',
                };
                const mainToolPostProcessing = preserveNativeToolPostProcessing_ACU(routing.postProcessing, true);
                if (mainToolPostProcessing !== routing.postProcessing) mainOverridePayload.custom_prompt_post_processing = mainToolPostProcessing;
                const rawMainResult = await sendMainApiChatCompletionRequest_ACU(messages, mainOverridePayload, abortSignal, ...presetContextToolArgs_ACU(effectiveApiConfig));
                return finalizeTableFillTurn(chatTurnFromJson_ACU(rawMainResult).turn);
            }
            logDebug_ACU('ACU: 通过酒馆主API发送请求（流式传输）...');
            if (isMainApiChatCompletionAvailable_ACU()) {
                // 不挂工具的 Chat Completion 主连接同样直发生成端点，避开 generateRaw 经过的第三方脚本 fetch 包装。
                const directMainText = await callMainApiChatCompletionText_ACU(messages, abortSignal, undefined, effectiveApiConfig);
                if (directMainText) return directMainText;
                throw new RetryableAiResponseError_ACU();
            }
            if (!isGenerateRawAvailable_ACU()) {
                throw new Error('TavernHelper.generateRaw 函数不存在。请检查酒馆版本。');
            }
            const response = await generateRaw_ACU({
                ordered_prompts: messages,
                should_stream: settings_ACU.streamingEnabled || false,
            });
            if (typeof response !== 'string') {
                throw new Error('主API调用未返回预期的文本响应。');
            }
            return response.trim();

        } else {
            if (!effectiveApiConfig.url || !effectiveApiConfig.model) {
                throw new Error('自定义API的URL或模型未配置。');
            }
            const generateUrl = `/api/backends/chat-completions/generate`;
            
            const headers = { ...getHostRequestHeaders_ACU(), 'Content-Type': 'application/json' };
            
            const body = buildCustomApiRequestBody_ACU(messages, effectiveApiConfig, {
                stripModelPrefix: false,
                streaming,
                ...(tableFillTools.length ? { tools: tableFillTools } : {}),
            });

            logDebug_ACU('ACU: 调用新的后端生成API:', generateUrl, 'Model:', effectiveApiConfig.model);
            // 填表内部请求绕过第三方脚本对生成端点的 fetch 包装（见 data/gateways/pristine-fetch.ts）。
            options?.assertCurrent?.();
            const response = await sendCustomApiRequest_ACU(effectiveApiConfig, body, abortSignal);

            if (!response.ok) {
              const errTxt = await response.text();
              throw new Error(`API请求失败: ${response.status} ${errTxt}`);
            }

            if (tableFillTools.length) {
                const { turn } = await readFetchChatTurn_ACU(response, streaming, abortSignal);
                return finalizeTableFillTurn(turn);
            }
            const content = await handleApiResponse_ACU(response, abortSignal, undefined, streaming);
            const trimmed = typeof content === 'string' ? content.trim() : '';
            if (trimmed) {
                return trimmed;
            }
            throw new RetryableAiResponseError_ACU();

        }
        }
        });
    } catch (error) {
        if (options?.autoFillDiagnostics) logAutoFillSkip_ACU('request_failed', {
            runId: options.performanceRunId, batchNumber: options.batchNumber, attempt: options.attempt,
            stage: 'request', diagnosticCode: error instanceof RetryableAiResponseError_ACU
                ? error.code : (error as { name?: string })?.name === 'ApiPresetUnresolvedError_ACU'
                    ? 'api_preset_unresolved' : (error as { code?: string })?.code === 'api_channel_changed_during_preparation'
                        ? 'api_channel_changed_during_preparation' : 'api_request_failed',
            ...extractAutoFillErrorDetails_ACU(error),
        });
        throw error;
    } finally {
        takeoverLease.signal.removeEventListener('abort', pauseRequest);
        untrackAbortController_ACU(localAbortController);
        if (currentAbortController_ACU === localAbortController) {
            _set_currentAbortController_ACU(null);
        }
    }
  }

  // ═══ 流式/非流式响应处理 ═══

  /**
   * 一次 AI 调用实际报告的 token 用量。
   * 字段缺失表示提供商未报告，明确的 0 表示提供商报告该项为 0。
   */
  export interface AiUsageMetadata_ACU {
    promptTokens?: number;
    completionTokens?: number;
    /** 命中厂商 prompt 缓存的输入 token 数，通常包含在 promptTokens 内。 */
    cachedTokens?: number;
    /** 厂商报告的缓存写入 token 数。 */
    cacheWriteTokens?: number;
  }

  function toUsageCount_ACU(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0
      ? value
      : undefined;
  }

  function firstUsageCount_ACU(...values: unknown[]): number | undefined {
    for (const value of values) {
      const count = toUsageCount_ACU(value);
      if (count !== undefined) return count;
    }
    return undefined;
  }

  /** 后出现的已定义字段覆盖先前值；缺失字段不得擦除已经报告的计数。 */
  function mergeAiUsageMetadata_ACU(
    current: AiUsageMetadata_ACU | null,
    incoming: AiUsageMetadata_ACU | null,
  ): AiUsageMetadata_ACU | null {
    if (!incoming) return current;
    const merged: AiUsageMetadata_ACU = current ? { ...current } : {};
    if (incoming.promptTokens !== undefined) merged.promptTokens = incoming.promptTokens;
    if (incoming.completionTokens !== undefined) merged.completionTokens = incoming.completionTokens;
    if (incoming.cachedTokens !== undefined) merged.cachedTokens = incoming.cachedTokens;
    if (incoming.cacheWriteTokens !== undefined) merged.cacheWriteTokens = incoming.cacheWriteTokens;
    return merged;
  }

  /** 同一响应中先合并 usage，再由 usageMetadata 的已定义字段覆盖。 */
  function extractResponseUsageMetadata_ACU(raw: any): AiUsageMetadata_ACU | null {
    return mergeAiUsageMetadata_ACU(
      extractAiUsageMetadata_ACU(raw?.usage),
      extractAiUsageMetadata_ACU(raw?.usageMetadata),
    );
  }

  /**
   * 从 OpenAI、Anthropic、DeepSeek 或 Gemini 兼容 usage 对象提取统一用量。
   * 只接受非负有限整数；字段缺失或非法时保持未报告，显式 0 会被保留。
   * @param raw 响应里的 usage 或 usageMetadata 对象
   * @returns 统一用量；raw 不含任何有效计数时返回 null
   */
  export function extractAiUsageMetadata_ACU(raw: any): AiUsageMetadata_ACU | null {
    if (!raw || typeof raw !== 'object') return null;
    const promptTokens = firstUsageCount_ACU(raw.prompt_tokens, raw.input_tokens, raw.promptTokenCount);
    const completionTokens = firstUsageCount_ACU(raw.completion_tokens, raw.output_tokens, raw.candidatesTokenCount);
    const cachedTokens = firstUsageCount_ACU(
      raw.prompt_tokens_details?.cached_tokens,
      raw.input_tokens_details?.cached_tokens,
      raw.cache_read_input_tokens,
      raw.prompt_cache_hit_tokens,
      raw.cachedContentTokenCount,
    );
    const cacheWriteTokens = firstUsageCount_ACU(
      raw.cache_creation_input_tokens,
      raw.cache_write_input_tokens,
      raw.cache_write_tokens,
    );

    const usage: AiUsageMetadata_ACU = {};
    if (promptTokens !== undefined) usage.promptTokens = promptTokens;
    if (completionTokens !== undefined) usage.completionTokens = completionTokens;
    if (cachedTokens !== undefined) usage.cachedTokens = cachedTokens;
    if (cacheWriteTokens !== undefined) usage.cacheWriteTokens = cacheWriteTokens;
    return Object.keys(usage).length ? usage : null;
  }

  async function streamToText_ACU(response: any, signal: AbortSignal | null = null, onUsage?: (usage: AiUsageMetadata_ACU) => void) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let fullContent = '';
    let buffer = '';
    // usage 出现在流末尾的独立 chunk（choices 为空数组），需开启 stream_options.include_usage 才会下发。
    let capturedUsage: AiUsageMetadata_ACU | null = null;
    let truncationReason: string | null = null;
    let stopReason: string | null = null;
    let blockReason: string | null = null;
    let sawReasoningOnly = false;

    const processSseLine = (rawLine: string) => {
        const trimmedLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        if (!trimmedLine.startsWith('data:')) return;
        const data = trimmedLine.slice(5).trimStart();
        if (!data || data === '[DONE]') return;

        let frameError: string | null = null;
        try {
            const json = JSON.parse(data);
            frameError = readUpstreamErrorMessage_ACU(json);
            const openAiDelta = json?.choices?.[0]?.delta;
            const content = openAiDelta?.content;
            if (typeof content === 'string' && content) {
                fullContent += content;
            }
            if (openAiDelta?.reasoning_content || openAiDelta?.reasoning) {
                sawReasoningOnly = true;
            }
            const openAiFinish = json?.choices?.[0]?.finish_reason;
            if (typeof openAiFinish === 'string' && openAiFinish) {
                stopReason = openAiFinish;
                if (openAiFinish === 'length') {
                    truncationReason = 'length';
                }
            }
            // Anthropic SSE 分支（接口协议=claude_messages 时后端原样透传 Anthropic 流，不归一化）：
            // content_block_delta(text_delta).delta.text 拼内容；message_stop 视为流结束（等价 [DONE]）。
            if (json?.type === 'content_block_delta' && json?.delta?.type === 'text_delta' && typeof json?.delta?.text === 'string') {
                fullContent += json.delta.text;
            }
            if (json?.type === 'content_block_delta' && json?.delta?.type === 'thinking_delta') {
                sawReasoningOnly = true;
            }
            const anthropicStop = json?.delta?.stop_reason ?? json?.stop_reason;
            if (typeof anthropicStop === 'string' && anthropicStop) {
                stopReason = anthropicStop;
                if (anthropicStop === 'max_tokens') {
                    truncationReason = 'max_tokens';
                }
            }
            // Gemini SSE 分支（接口协议=gemini_interactions 时后端原样透传 generateContent 流）：
            // candidates[0].content.parts[].text 拼接（跳过 thought 段）；流结束由连接关闭界定。
            const geminiParts = json?.candidates?.[0]?.content?.parts;
            if (Array.isArray(geminiParts)) {
                for (const part of geminiParts) {
                    if (part && part.thought === true) {
                        sawReasoningOnly = true;
                    } else if (part && typeof part.text === 'string') {
                        fullContent += part.text;
                    }
                }
            }
            const geminiFinish = json?.candidates?.[0]?.finishReason;
            if (typeof geminiFinish === 'string' && geminiFinish) {
                stopReason = geminiFinish;
                if (geminiFinish === 'MAX_TOKENS') {
                    truncationReason = 'MAX_TOKENS';
                }
            }
            const geminiBlock = json?.promptFeedback?.blockReason;
            if (typeof geminiBlock === 'string' && geminiBlock) {
                blockReason = geminiBlock;
            }
            const usage = extractResponseUsageMetadata_ACU(json);
            capturedUsage = mergeAiUsageMetadata_ACU(capturedUsage, usage);
        } catch (e) {
            // 忽略解析错误
        }
        // 上游在 HTTP 200 的 SSE 帧里下发 error：必须在 try/catch 之外抛出，否则会被上面的 catch 吞掉。
        if (frameError) throw new Error(`API请求失败: ${frameError}`);
    };

    try {
        while (true) {
            if (signal?.aborted) {
                throw new Error('Request aborted');
            }
            
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
                processSseLine(line);
            }
        }
        buffer += decoder.decode();
        if (buffer) {
            for (const line of buffer.split('\n')) {
                processSseLine(line);
            }
        }
    } finally {
        reader.releaseLock();
    }

    if (truncationReason) {
        logWarn_ACU(
            `[streamToText] 检测到模型输出因长度上限被截断 (reason=${truncationReason}, receivedLength=${fullContent.length}${fullContent.length === 0 && sawReasoningOnly ? ', reasoningOnly=true' : ''})，内容可能不完整。`,
        );
    } else if (fullContent.length === 0 && (blockReason || sawReasoningOnly || (stopReason && !['stop', 'end_turn', 'stop_sequence', 'STOP'].includes(stopReason)))) {
        logWarn_ACU(
            `[streamToText] 流式响应正文为空 (stopReason=${stopReason || 'none'}, blockReason=${blockReason || 'none'}, reasoningOnly=${sawReasoningOnly})。`,
        );
    }
    if (capturedUsage && onUsage) {
        try { onUsage(capturedUsage); } catch { /* 用量回调异常不允许影响响应主流程。 */ }
    }
    return fullContent;
  }

  /**
   * 识别上游在 HTTP 200 下返回的 {error: {message}} / {error: "..."}。
   * 无错误字段时返回 null；有则返回可读文本。
   */
  function readUpstreamErrorMessage_ACU(payload: any): string | null {
    const error = payload?.error;
    if (!error) return null;
    if (typeof error === 'string') return error;
    if (typeof error?.message === 'string' && error.message) return error.message;
    return JSON.stringify(error);
  }

  async function parseNonStreamResponse_ACU(response: any, onUsage?: (usage: AiUsageMetadata_ACU) => void) {
    let data: any;
    try {
        data = await response.json();
    } catch (e) {
        logError_ACU('[parseNonStreamResponse] Failed to parse response:', e);
        return null;
    }
    // 上游错误必须原样上抛，不能落入下面的"格式未知→null→可重试"路径。
    const upstreamError = readUpstreamErrorMessage_ACU(data);
    if (upstreamError) throw new Error(`API请求失败: ${upstreamError}`);
    const usage = extractResponseUsageMetadata_ACU(data);
    if (usage && onUsage) {
        try { onUsage(usage); } catch { /* 用量回调异常不允许影响响应主流程。 */ }
    }
    const detectNonStreamTruncation = (payload: any): string | null => {
        if (payload?.choices?.[0]?.finish_reason === 'length') return 'length';
        if (payload?.stop_reason === 'max_tokens') return 'max_tokens';
        if (payload?.candidates?.[0]?.finishReason === 'MAX_TOKENS') return 'MAX_TOKENS';
        return null;
    };
    const truncationReason = detectNonStreamTruncation(data);
    const hasReasoningPayload = Boolean(
        data?.choices?.[0]?.message?.reasoning_content
        || data?.choices?.[0]?.message?.reasoning
        || (Array.isArray(data?.content) && data.content.some((part: any) => part && (part.type === 'thinking' || part.type === 'redacted_thinking')))
        || (Array.isArray(data?.candidates?.[0]?.content?.parts) && data.candidates[0].content.parts.some((part: any) => part && part.thought === true)),
    );
    const warnIfTruncated = (text: string) => {
        if (truncationReason) {
            logWarn_ACU(
                `[parseNonStreamResponse] 检测到模型输出因长度上限被截断 (reason=${truncationReason}, receivedLength=${text.length}${text.length === 0 && hasReasoningPayload ? ', reasoningOnly=true' : ''})，内容可能不完整。`,
            );
        }
    };
    const warnIfEmptyNonStream = (stopReason: unknown, blockReason?: unknown) => {
        if (truncationReason) {
            warnIfTruncated('');
            return;
        }
        const normalizedStop = typeof stopReason === 'string' ? stopReason : '';
        const normalizedBlock = typeof blockReason === 'string' ? blockReason : '';
        if (hasReasoningPayload || normalizedBlock || (normalizedStop && !['stop', 'end_turn', 'stop_sequence', 'STOP'].includes(normalizedStop))) {
            logWarn_ACU(
                `[parseNonStreamResponse] 模型返回空正文 (stopReason=${normalizedStop || 'none'}, blockReason=${normalizedBlock || 'none'}, reasoningOnly=${hasReasoningPayload})。`,
            );
        }
    };

    const openAiChoice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
    const openAiContent = openAiChoice?.message?.content;
    if (typeof openAiContent === 'string' && openAiContent) {
        warnIfTruncated(openAiContent);
        return openAiContent;
    }
    if (Array.isArray(openAiContent)) {
        const text = openAiContent
            .filter((part: any) => part && part.type === 'text' && typeof part.text === 'string')
            .map((part: any) => part.text)
            .join('');
        if (text) {
            warnIfTruncated(text);
        } else {
            warnIfEmptyNonStream(openAiChoice?.finish_reason);
        }
        return text;
    }
    if (openAiChoice && (openAiContent === '' || openAiContent === null || openAiContent === undefined) && (openAiChoice?.message || openAiChoice?.finish_reason)) {
        warnIfEmptyNonStream(openAiChoice?.finish_reason);
        return null;
    }
    // Anthropic Messages 非流式响应：content 为内容块数组，仅拼接 type === 'text'，跳过 thinking 等非正文块。
    if (Array.isArray(data?.content)) {
        const text = data.content
            .filter((part: any) => part && part.type === 'text' && typeof part.text === 'string')
            .map((part: any) => part.text)
            .join('');
        if (text) {
            warnIfTruncated(text);
        } else {
            warnIfEmptyNonStream(data?.stop_reason);
        }
        return text;
    }
    if (typeof data?.content === 'string') {
        if (data.content) {
            warnIfTruncated(data.content);
        } else {
            warnIfEmptyNonStream(data?.stop_reason);
        }
        return data.content;
    }
    // Gemini generateContent 非流式响应：candidates[0].content.parts[] 拼接 text 并跳过 thought 块。
    const geminiCandidate = Array.isArray(data?.candidates) ? data.candidates[0] : undefined;
    const geminiParts = geminiCandidate?.content?.parts;
    if (Array.isArray(geminiParts)) {
        const text = geminiParts
            .filter((part: any) => part && typeof part.text === 'string' && part.thought !== true)
            .map((part: any) => part.text)
            .join('');
        if (text) {
            warnIfTruncated(text);
        } else {
            warnIfEmptyNonStream(geminiCandidate?.finishReason, data?.promptFeedback?.blockReason);
        }
        return text;
    }
    if (geminiCandidate || data?.promptFeedback?.blockReason) {
        warnIfEmptyNonStream(geminiCandidate?.finishReason, data?.promptFeedback?.blockReason);
        return null;
    }
    if (typeof data === 'string') {
        warnIfTruncated(data);
        return data;
    }
    logError_ACU('[parseNonStreamResponse] Unknown response format:', data);
    return null;
  }

  export async function handleApiResponse_ACU(response: any, signal: AbortSignal | null = null, onUsage?: (usage: AiUsageMetadata_ACU) => void, streaming = settings_ACU.streamingEnabled) {
    const rawContentType = typeof response?.headers?.get === 'function'
        ? String(response.headers.get('content-type') || '').toLowerCase()
        : '';
    const isEventStream = rawContentType.includes('text/event-stream');
    const isJsonResponse = rawContentType.includes('application/json') && !isEventStream;
    const hasReadableStreamBody = typeof response?.body?.getReader === 'function';
    const hasJsonReader = typeof response?.json === 'function';

    if (!streaming && isEventStream && hasReadableStreamBody) {
        logWarn_ACU('[handleApiResponse] 非流式请求收到 text/event-stream 响应，自动回退到 SSE 流式解析。');
        return await streamToText_ACU(response, signal, onUsage);
    }
    if (streaming && isJsonResponse && hasJsonReader) {
        logWarn_ACU('[handleApiResponse] 流式请求收到 application/json 响应，自动回退到非流式 JSON 解析。');
        return await parseNonStreamResponse_ACU(response, onUsage);
    }

    if (streaming) {
        return await streamToText_ACU(response, signal, onUsage);
    } else {
        return await parseNonStreamResponse_ACU(response, onUsage);
    }
  }
