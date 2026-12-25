/**
 * error-enum-labels.ts — 集中式后端枚举中文映射词典
 *
 * 统一将服务层返回的英文枚举、诊断码、状态值与停止原因翻译为面向用户的中文文案，
 * 避免各页面 / composable 散落硬编码或直接把内部英文码暴露给用户。
 */

export const STORAGE_MODE_LABELS: Record<string, string> = {
  native: '原生 JSON',
  sqlite: 'SQLite',
};

export function formatStorageModeLabel(mode?: string | null): string {
  const key = String(mode || '').trim();
  if (!key) return '未知模式';
  return STORAGE_MODE_LABELS[key] ?? key;
}

export const MIXED_STORAGE_DECISION_KIND_LABELS: Record<string, string> = {
  blocked_replay_unavailable: 'V2 回放不可用，已阻止自动切换',
  blocked_checkpoint_convergence: 'V2 历史需先修复，已阻止自动切换',
  blocked_legacy_requires_confirmation: '旧版数据需要人工确认，已阻止自动切换',
  equivalent_provenance_verified: '旧版与 V2 数据一致（迁移来源已校验）',
  equivalent_projection_verified: '旧版与 V2 数据投影一致',
  v2_successor_verified: 'V2 已覆盖并领先于旧版数据',
  legacy_has_v2_missing_data: '旧版存在 V2 缺失的数据（可提交合并候选）',
  conflict_requires_user_choice: '旧版与 V2 存在数据冲突，需先导出备份后人工处理',
};

export const MIXED_STORAGE_DIAGNOSTIC_CODE_LABELS: Record<string, string> = {
  v2_replay_unavailable: 'V2 回放不可用',
  v2_anchor_missing_without_artifacts: '缺少 V2 基线锚点（无残留数据帧）',
  v2_anchor_missing_with_artifacts: '缺少 V2 基线锚点（存在孤立增量或数据帧）',
  v2_replay_failed: 'V2 严格回放失败',
  v2_slot_malformed: 'V2 存储槽格式损坏',
  v2_requires_checkpoint_convergence: 'V2 需要先执行检查点收敛',
  legacy_requires_confirmation: '旧版数据存在异常需确认',
  scope_isolation_mismatch: '当前聊天或隔离域已发生变化',
  provenance_missing_or_invalid: '缺少有效的迁移溯源记录',
  provenance_claim_mismatch: '迁移溯源声明与当前记录不匹配',
  v2_coverage_insufficient: 'V2 覆盖楼层落后于旧版数据',
  v2_successor_activity_missing: 'V2 锚点之后缺少后续写入记录',
  legacy_v2_fingerprints_equal: '旧版与 V2 数据指纹一致',
  legacy_v2_fingerprints_differ: '旧版与 V2 数据指纹存在差异',
  legacy_keys_normalized: '旧版表键已按当前结构归一化',
  merge_candidate_available: '已生成校验通过的保守合并候选',
  merge_candidate_conflict: '旧版与 V2 存在同键冲突，无法自动合并',
};

export const MIXED_STORAGE_ANCHOR_STATUS_LABELS: Record<string, string> = {
  anchored: '已建立基线锚点',
  missing_with_artifacts: '缺少基线锚点（存在孤立帧）',
  missing_without_artifacts: '无基线锚点',
};

export const MIXED_STORAGE_REPLAY_STATUS_LABELS: Record<string, string> = {
  not_present: '无 V2 数据',
  unavailable: '回放不可用',
  success: '回放正常',
  failed: '回放失败',
};

export function formatMixedStorageDecisionKind(kind?: string | null): string {
  const key = String(kind || '').trim();
  if (!key) return '未知状态';
  return MIXED_STORAGE_DECISION_KIND_LABELS[key] ?? '未知决议状态';
}

export function formatMixedStorageDiagnosticCode(code?: string | null): string {
  const key = String(code || '').trim();
  if (!key) return '未知诊断项';
  return MIXED_STORAGE_DIAGNOSTIC_CODE_LABELS[key] ?? key;
}

export function formatMixedStorageDiagnosticCodes(codes?: readonly string[] | null): string[] {
  if (!Array.isArray(codes)) return [];
  return codes.map(code => formatMixedStorageDiagnosticCode(code));
}

export function formatMixedStorageAnchorStatus(status?: string | null): string {
  const key = String(status || '').trim();
  if (!key) return '未知';
  return MIXED_STORAGE_ANCHOR_STATUS_LABELS[key] ?? key;
}

export function formatMixedStorageReplayStatus(status?: string | null): string {
  const key = String(status || '').trim();
  if (!key) return '未知';
  return MIXED_STORAGE_REPLAY_STATUS_LABELS[key] ?? key;
}

export interface ManualUpdateDiagnosticGuide {
  label: string;
  actionHint: string;
}

const GOTO_V2_RECOVERY_HINT = '请先到「数据管理」页导出原始数据帧备份，再重试当前操作或查看「高级工具 → 运行日志」。';
const RETRY_CATCH_UP_HINT = '请刷新确认后重新发起操作。';
const CHECK_LOGS_AND_RETRY_HINT = '可查看「高级工具 → 运行日志」定位原因后重试。';

export const MANUAL_UPDATE_DIAGNOSTIC_MAP: Record<string, ManualUpdateDiagnosticGuide> = {
  // ─── 19 个 orchestrator 诊断码 ───
  anchor_preflight_blocked: {
    label: '写入前锚点校验未通过',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  replay_anchor_missing: {
    label: '缺少可用的 V2 回放基线锚点',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  replay_missing_selected_sheet: {
    label: '回放结果缺少所选表格',
    actionHint: '请确认当前模板与所选表一致；必要时先到「数据管理」页导出原始数据帧备份后重试。',
  },
  replay_requires_checkpoint_convergence: {
    label: '当前 V2 历史需要先完成修复',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  replay_data_mismatch: {
    label: '写入后回放校验与预期数据不一致',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  replay_failed: {
    label: 'V2 历史回放失败',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  catch_up_migration_failed: {
    label: '追平前旧版数据迁移失败',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  catch_up_migration_reload_failed: {
    label: '迁移后 SQLite 存储重载降级或失败',
    actionHint: '请刷新聊天或切换存储模式后重试，详情见「高级工具 → 运行日志」。',
  },
  catch_up_migration_changed_topology: {
    label: '迁移后表格结构或范围发生变化',
    actionHint: '请重新发起一键追平以基于最新表格结构规划。',
  },
  catch_up_runtime_changed_after_confirmation: {
    label: '确认期间聊天或表格状态发生变化',
    actionHint: '直接重新发起一键追平即可。',
  },
  provisional_bridge_required: {
    label: '需要先建立临时桥接基线',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  provisional_baseline_unreconstructable: {
    label: '无法重建临时基线状态',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  provisional_bridge_conflict: {
    label: '临时桥接与已有历史冲突',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  bridge_finalize_failed: {
    label: '桥接基线定稿保存失败',
    actionHint: CHECK_LOGS_AND_RETRY_HINT,
  },
  bridge_replay_mismatch: {
    label: '桥接定稿后回放校验不一致',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  provisional_recovery_required: {
    label: '存在未完成的临时桥接状态，需要先恢复',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  stale_bucket_after_boundary_checkpoint: {
    label: '目标批次已落后于边界检查点',
    actionHint: '目标楼层已失效，请重新发起操作。',
  },
  staging_plan_failed: {
    label: '无法生成安全的边界写入计划',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  boundary_commit_failed: {
    label: '边界检查点提交失败',
    actionHint: CHECK_LOGS_AND_RETRY_HINT,
  },

  // ─── 14 个 TableFillBoundaryDiagnosticCode_ACU 诊断码（boundary_commit_failed 与上方共用） ───
  invalid_input: {
    label: '边界提交输入参数无效',
    actionHint: RETRY_CATCH_UP_HINT,
  },
  multiple_full_checkpoints: {
    label: '当前隔离域存在多个完整检查点',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  full_checkpoint_root_mismatch: {
    label: '完整检查点锚点位置与预期不一致',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  full_checkpoint_fingerprint_mismatch: {
    label: '完整检查点在执行期间被外部修改',
    actionHint: RETRY_CATCH_UP_HINT,
  },
  staging_scope_changed: {
    label: '执行期间聊天或隔离域已切换',
    actionHint: '请确认当前聊天后重新发起操作。',
  },
  staging_target_snapshot_missing: {
    label: '缺少目标楼层的暂存快照',
    actionHint: RETRY_CATCH_UP_HINT,
  },
  selected_sheet_boundary_mismatch: {
    label: '所选表格与边界检查点状态不匹配',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  non_target_boundary_mismatch: {
    label: '非目标表格在边界校验中出现偏差',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  non_target_head_mismatch: {
    label: '非目标表格最新状态在执行期间发生变化',
    actionHint: RETRY_CATCH_UP_HINT,
  },
  candidate_write_surface_violation: {
    label: '候选写入超出了允许修改的楼层或表格范围',
    actionHint: CHECK_LOGS_AND_RETRY_HINT,
  },
  candidate_replay_requires_repair: {
    label: '写入候选依赖兼容修复，未通过严格回放校验',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  boundary_strict_save_failed: {
    label: '边界检查点写入聊天记录失败',
    actionHint: '请确认酒馆可正常保存聊天记录后重试。',
  },
  runtime_publish_failed: {
    label: '边界检查点已保存，但运行时状态发布失败',
    actionHint: '请刷新当前聊天以重新加载最新表格数据。',
  },
  boundary_replay_mismatch: {
    label: '边界检查点提交后回放结果不一致',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },

  // ─── WriteTargetAdmissionDiagnosticCode_ACU ───
  table_fill_target_stale: {
    label: '目标楼层已失效或已被修改',
    actionHint: '请重新发起填表。',
  },
  write_target_before_replay_root: {
    label: '目标楼层早于当前回放基线',
    actionHint: GOTO_V2_RECOVERY_HINT,
  },
  staging_runner_unavailable: {
    label: '当前环境不支持跨基线边界暂存写入',
    actionHint: '请使用手动追平重试；若仍受阻，请先到「数据管理」页导出原始数据帧备份并查看「高级工具 → 运行日志」。',
  },
};

export function getManualUpdateDiagnosticGuide(code?: string | null): ManualUpdateDiagnosticGuide | null {
  const key = String(code || '').trim();
  if (!key) return null;
  return MANUAL_UPDATE_DIAGNOSTIC_MAP[key] ?? null;
}

export function formatManualUpdateDiagnosticMessage(
  code?: string | null,
  fallbackDetail?: string | null,
  prefix?: string,
): string {
  const guide = getManualUpdateDiagnosticGuide(code);
  const cleanDetail = String(fallbackDetail || '').trim();
  const cleanPrefix = String(prefix || '').trim();
  if (guide) {
    const core = `${guide.label}。${guide.actionHint}`;
    return cleanPrefix ? `${cleanPrefix}：${core}` : core;
  }
  if (cleanDetail) {
    return cleanPrefix ? `${cleanPrefix}：${cleanDetail}` : cleanDetail;
  }
  return cleanPrefix || '操作未完成，请稍后再试。';
}

// ─── 智能续写 & 格林推演 ───

export const CONTINUATION_TASK_STATUS_LABELS: Record<string, string> = {
  drafting: '起草中',
  awaiting_outline_review: '待审阅大纲',
  paused: '已暂停',
  running: '运行中',
  stopping_after_inflight: '正在停止',
  completed: '已完成',
  abandoned: '已中止',
  failed: '已失败',
};

export const CONTINUATION_STAGE_STATUS_LABELS: Record<string, string> = {
  planning: '规划中',
  awaiting_review: '待审阅',
  running: '进行中',
  completed: '已完成',
  abandoned: '已中止',
  failed: '已失败',
};

export const CONTINUATION_STOP_REASON_LABELS: Record<string, string> = {
  manual: '用户手动停止',
  duration_reached: '总时长已用完',
  stage_limit_reached: '自动阶段数已达上限',
  outline_validation_failed: '大纲校验失败',
  internal_ai_retry_exhausted: '内部 AI 重试次数用尽',
  generation_retry_exhausted: '正文生成重试次数用尽',
  host_input_unavailable: '酒馆输入框不可用',
  api_preset_missing: 'API 预设缺失',
  state_invalid: '正文归属失败或状态异常',
  chat_changed: '聊天已切换',
  completed: '任务完成',
};

export const CONTINUATION_REVISION_REASON_LABELS: Record<string, string> = {
  initial: '初始规划',
  auto_next_stage: '自动推进下一阶段',
  manual_replan: '手动重规划',
};

export const WORLD_SIMULATION_TASK_STATUS_LABELS: Record<string, string> = {
  drafting: '运行中',
  running: '运行中',
  stopping_after_inflight: '正在停止',
  paused: '已暂停',
  completed: '已完成',
  failed: '已失败',
  abandoned: '已中止',
};

export const WORLD_SIMULATION_STOP_REASON_LABELS: Record<string, string> = {
  manual: '用户手动停止',
  interrupted: '运行被中断（页面重载或事件丢失），可直接恢复',
  superseded: '已被更新楼层的推演取代',
  cancelled: '已取消',
  completed: '任务完成',
  chat_changed: '聊天已切换',
};

export function formatContinuationTaskStatus(status?: string | null): string {
  const key = String(status || '').trim();
  return CONTINUATION_TASK_STATUS_LABELS[key] ?? (key || '未知状态');
}

export function formatContinuationStageStatus(status?: string | null): string {
  const key = String(status || '').trim();
  return CONTINUATION_STAGE_STATUS_LABELS[key] ?? (key || '未知状态');
}

export function formatContinuationStopReason(reason?: string | null): string {
  const key = String(reason || '').trim();
  return CONTINUATION_STOP_REASON_LABELS[key] ?? (key || '未知原因');
}

export function formatContinuationRevisionReason(reason?: string | null): string {
  const key = String(reason || '').trim();
  return CONTINUATION_REVISION_REASON_LABELS[key] ?? (key || '其他修订');
}

export function formatWorldSimulationTaskStatus(status?: string | null): string {
  const key = String(status || '').trim();
  return WORLD_SIMULATION_TASK_STATUS_LABELS[key] ?? (key || '未知状态');
}

export function formatWorldSimulationStopReason(reason?: string | null): string {
  const key = String(reason || '').trim();
  return WORLD_SIMULATION_STOP_REASON_LABELS[key]
    ?? CONTINUATION_STOP_REASON_LABELS[key]
    ?? (key || '未知原因');
}

// ─── 向量索引原因 & 健康态 ───

export const VECTOR_INDEX_REASON_LABELS: Record<string, string> = {
  embedding_failed: '向量化（Embedding）接口调用失败',
  empty_query_embedding: '向量化接口返回空向量',
  vector_rerank_not_configured: '未配置重排（Rerank）接口或模型',
  vector_rerank_failed: '重排（Rerank）调用失败，向量表格模式不回退排序',
  rerank_failed: '重排（Rerank）调用失败且无可用回退结果',
  legacy_vector_scheme_rebuild_required: '旧版向量方案已升级，需要重建索引',
  embedding_identity_changed_rebuild_required: '向量化模型或配置已变更，需要重建索引',
  already_content_addressed: '当前索引已是新版结构，无需迁移',
  no_manifest: '当前聊天还没有旧索引记录',
  no_mirror: '当前聊天还没有已构建的向量索引',
  no_chunks: '当前没有可供检索的纪要分片',
  no_candidates: '未检索到符合阈值的候选纪要',
  no_selected_rows: '重排或筛选后没有可注入的纪要条目',
  below_min_rows: '纪要条数未达到启用检索的最小阈值',
  invalid_config: '向量服务配置不完整',
  summary_vector_index_config_invalid: '向量服务配置不完整',
  summary_vector_index_delayed_publish_unsupported: '不支持延迟保存向量索引',
  legacy_manifest_missing_rows_or_chunks: '旧索引缺少完整行状态，已拒绝半迁移',
  target_message_invalid: '目标楼层无效或不是 AI 楼层',
  target_message_not_found: '未找到可写入向量索引的 AI 楼层',
  archive_scope_not_active: '只能归档当前激活的隔离域',
  summary_table_not_found: '当前聊天未找到纪要表',
  legacy_manifest_migrated_non_destructive: '旧索引已非破坏迁移完成',
  runtime_stale_intersection: '索引与当前纪要行存在过期交集',
  unknown: '未知原因',
};

export const VECTOR_HEALTH_STATUS_LABELS: Record<string, string> = {
  healthy: '健康',
  ok: '正常',
  degraded: '降级',
  corrupted: '损坏',
  missing: '缺失',
  legacy: '待迁移旧版',
  empty: '暂无索引',
  none: '未建立',
  unknown: '未知',
};

export function formatVectorIndexReason(reason?: string | null): string {
  const key = String(reason || '').trim();
  if (!key) return '未知原因';
  if (VECTOR_INDEX_REASON_LABELS[key]) return VECTOR_INDEX_REASON_LABELS[key];
  if (key.startsWith('mirror_')) {
    const suffix = key.slice('mirror_'.length);
    return `索引镜像状态异常（${VECTOR_HEALTH_STATUS_LABELS[suffix] ?? suffix}）`;
  }
  return key;
}

export function formatVectorHealthStatus(status?: string | null): string {
  const key = String(status || '').trim();
  if (!key) return '未知';
  return VECTOR_HEALTH_STATUS_LABELS[key] ?? key;
}

// ─── Agent 世界书接管原因 ───

export const AGENT_WORLDBOOK_REASON_LABELS: Record<string, string> = {
  snapshot_state_write_failed: '接管快照状态写入世界书失败',
  no_config_host_book: '未找到可写的配置宿主世界书',
  scope_state_write_unconfirmed: '范围状态写入后未通过回读确认',
  scope_state_entry_missing: '未找到用于保存 Agent 状态的世界书条目',
  scope_state_write_failed: 'Agent 范围状态写入失败（已回滚）',
  scope_state_write_rollback_failed: 'Agent 范围状态写入及回滚均失败，请检查世界书条目状态',
  scope_restore_rollback_failed: '旧范围世界书恢复失败且回滚失败',
  scope_restore_signature_mismatch: '世界书范围签名已变更，已取消恢复',
  scope_restore_incomplete: '部分旧范围世界书条目恢复未完成',
  state_entry_uid_unresolved: '状态条目已创建但未能解析 UID',
  native_worldbook_trigger_disabled: '已关闭受管世界书条目的原生触发',
  native_worldbook_trigger_snapshot_reconciled: '已对账清理冗余的接管快照条目',
  native_worldbook_trigger_already_disabled: '受管世界书条目已处于接管状态',
  native_worldbook_trigger_restored: '已按快照恢复受管世界书条目状态',
  native_worldbook_trigger_restore_failed: '部分世界书条目恢复失败，已保留快照以防丢失',
  native_worldbook_trigger_restore_skipped: '部分世界书条目存在冲突跳过，已保留快照以防丢失',
  empty_candidates: '当前世界书范围内没有可接管的条目',
  empty_scope: '未选择任何世界书范围',
  no_card_agent_config: '当前角色卡未配置卡级 Agent 世界书状态',
  not_agent_mode: '当前未开启 Agent 接管模式',
  no_skill_data: '当前世界书条目没有 Skill 元数据',
  runtime_filter_only: '当前使用运行时过滤，无需恢复世界书条目',
  legacy_artifacts_cleaned: '已清理 Agent 内部条目与旧版残留状态',
  no_active_snapshot: '没有可恢复的 Agent 快照',
  worldbook_config_not_found: '世界书中未找到 Agent 配置条目',
  legacy_settings_fallback: '当前正使用旧版全局设置回退',
  unknown: '未知原因',
};

export function formatAgentWorldbookReason(reason?: string | null): string {
  const key = String(reason || '').trim();
  if (!key) return '未知原因';
  return AGENT_WORLDBOOK_REASON_LABELS[key] ?? key;
}

// ─── 恢复默认配置 step ───

export const RESET_DEFAULTS_STEP_LABELS: Record<string, string> = {
  selection: '恢复项目选择',
  settings_persist: '保存设置',
  chat_persist: '保存聊天数据',
  derived_refresh: '刷新界面与派生数据',
  reset: '执行重置',
};

export function formatResetDefaultsStep(step?: string | null): string {
  const key = String(step || '').trim();
  if (!key) return '执行重置';
  return RESET_DEFAULTS_STEP_LABELS[key] ?? key;
}

// ─── 模板助手 stopReason ───

export const TEMPLATE_ASSISTANT_STOP_REASON_LABELS: Record<string, string> = {
  empty_operations: 'AI 未生成任何修改（可继续重试）',
  repair_retry_capped: '修复重试已达上限',
  environment_failure: 'SQLite 引擎不可用',
  context_budget_failure: '上下文超出模型预算上限（请精简请求或切换更大上下文模型）',
  cancelled: '已取消本次生成',
  stale: '表格结构或选中表已变化，本次结果已失效',
  completed: '已完成',
  applied: '已应用修改',
};

export function formatTemplateAssistantStopReason(reason?: string | null): string {
  const key = String(reason || '').trim();
  if (!key) return '';
  return TEMPLATE_ASSISTANT_STOP_REASON_LABELS[key] ?? key;
}

// ─── SQLite 运行时状态快照 ───

export const SQLITE_RUNTIME_STATUS_LABELS: Record<string, string> = {
  idle: '空闲',
  loading: '加载中',
  ready: '就绪',
  degraded: '已降级',
  failed: '失败',
  disposed: '已释放',
};

export const SQLITE_RUNTIME_SOURCE_LABELS: Record<string, string> = {
  merged: '合并回放数据',
  initialized: '初始化空结构',
  empty: '空状态',
};

export const SQLITE_RUNTIME_FAILURE_CODE_LABELS: Record<string, string> = {
  provider_fallback: 'SQLite 异常，已降级为原生 JSON',
  provider_load_failed: '加载表格数据到 SQLite 失败',
  provider_init_failed: 'SQLite 引擎初始化失败',
  stale_load_discarded: '过期加载结果已丢弃',
};

export function formatSqliteRuntimeStatus(status?: string | null): string {
  const key = String(status || '').trim();
  return SQLITE_RUNTIME_STATUS_LABELS[key] ?? (key || '未知');
}

export function formatSqliteRuntimeSource(source?: string | null): string {
  const key = String(source || '').trim();
  return SQLITE_RUNTIME_SOURCE_LABELS[key] ?? (key || '无');
}

export function formatSqliteRuntimeFailureCode(code?: string | null): string {
  const key = String(code || '').trim();
  return SQLITE_RUNTIME_FAILURE_CODE_LABELS[key] ?? (key || '无');
}

// ─── 通用脱敏错误摘要 ───

export function formatErrorDetail(error: unknown, fallback = '请查看「高级工具 → 运行日志」'): string {
  const raw = error instanceof Error
    ? error.message
    : typeof error === 'string'
      ? error
      : (error && typeof error === 'object' && 'message' in error && typeof (error as any).message === 'string')
        ? (error as any).message
        : '';
  const compact = raw.replace(/\s+/g, ' ').trim();
  if (!compact) return fallback;
  return compact.length > 160 ? `${compact.slice(0, 157)}...` : compact;
}
