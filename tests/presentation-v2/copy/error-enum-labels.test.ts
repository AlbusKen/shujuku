import { describe, expect, it } from 'vitest';
import {
  formatAgentWorldbookReason,
  formatContinuationRevisionReason,
  formatContinuationStageStatus,
  formatContinuationStopReason,
  formatContinuationTaskStatus,
  formatErrorDetail,
  formatManualUpdateDiagnosticMessage,
  formatMixedStorageAnchorStatus,
  formatMixedStorageDecisionKind,
  formatMixedStorageDiagnosticCode,
  formatMixedStorageDiagnosticCodes,
  formatMixedStorageReplayStatus,
  formatResetDefaultsStep,
  formatSqliteRuntimeFailureCode,
  formatSqliteRuntimeSource,
  formatSqliteRuntimeStatus,
  formatStorageModeLabel,
  formatTemplateAssistantStopReason,
  formatVectorHealthStatus,
  formatVectorIndexReason,
  formatWorldSimulationStopReason,
  formatWorldSimulationTaskStatus,
  getManualUpdateDiagnosticGuide,
} from '../../../src/presentation-v2/copy/error-enum-labels';

describe('error-enum-labels 集中式后端枚举中文映射', () => {
  it('覆盖全部 33 个 ManualUpdateResult.diagnosticCode 与准入诊断码', () => {
    const allCodes = [
      'anchor_preflight_blocked',
      'replay_anchor_missing',
      'replay_missing_selected_sheet',
      'replay_requires_checkpoint_convergence',
      'replay_data_mismatch',
      'replay_failed',
      'catch_up_migration_failed',
      'catch_up_migration_reload_failed',
      'catch_up_migration_changed_topology',
      'catch_up_runtime_changed_after_confirmation',
      'provisional_bridge_required',
      'provisional_baseline_unreconstructable',
      'provisional_bridge_conflict',
      'bridge_finalize_failed',
      'bridge_replay_mismatch',
      'provisional_recovery_required',
      'stale_bucket_after_boundary_checkpoint',
      'staging_plan_failed',
      'boundary_commit_failed',
      'invalid_input',
      'multiple_full_checkpoints',
      'full_checkpoint_root_mismatch',
      'full_checkpoint_fingerprint_mismatch',
      'staging_scope_changed',
      'staging_target_snapshot_missing',
      'selected_sheet_boundary_mismatch',
      'non_target_boundary_mismatch',
      'non_target_head_mismatch',
      'candidate_write_surface_violation',
      'candidate_replay_requires_repair',
      'boundary_strict_save_failed',
      'runtime_publish_failed',
      'boundary_replay_mismatch',
      'table_fill_target_stale',
      'write_target_before_replay_root',
      'staging_runner_unavailable',
    ];

    for (const code of allCodes) {
      const guide = getManualUpdateDiagnosticGuide(code);
      expect(guide, `diagnosticCode "${code}" 应有中文映射`).not.toBeNull();
      expect(guide!.label).not.toBe(code);
      expect(guide!.actionHint.length).toBeGreaterThan(0);
      const formatted = formatManualUpdateDiagnosticMessage(code, 'fallback', '追平失败');
      expect(formatted).toContain(guide!.label);
      expect(formatted).toContain(guide!.actionHint);
    }

    expect(formatManualUpdateDiagnosticMessage('replay_requires_checkpoint_convergence')).toContain('导出原始数据帧备份');
    expect(formatManualUpdateDiagnosticMessage('replay_requires_checkpoint_convergence')).not.toContain('诊断 V2 数据恢复');
    expect(formatManualUpdateDiagnosticMessage('catch_up_runtime_changed_after_confirmation')).toContain('重新发起一键追平');
  });

  it('映射混合存储枚举与存储模式标签', () => {
    expect(formatStorageModeLabel('native')).toBe('原生 JSON');
    expect(formatStorageModeLabel('sqlite')).toBe('SQLite');
    expect(formatMixedStorageDecisionKind('conflict_requires_user_choice')).toContain('冲突');
    expect(formatMixedStorageDiagnosticCode('v2_requires_checkpoint_convergence')).toContain('收敛');
    expect(formatMixedStorageDiagnosticCodes(['legacy_keys_normalized', 'merge_candidate_available'])).toEqual([
      '旧版表键已按当前结构归一化',
      '已生成校验通过的保守合并候选',
    ]);
    expect(formatMixedStorageAnchorStatus('missing_with_artifacts')).toContain('缺少基线锚点');
    expect(formatMixedStorageReplayStatus('failed')).toBe('回放失败');
  });

  it('映射智能续写与格林推演状态与停止原因', () => {
    expect(formatContinuationTaskStatus('paused')).toBe('已暂停');
    expect(formatContinuationStageStatus('running')).toBe('进行中');
    expect(formatContinuationStopReason('generation_retry_exhausted')).toBe('正文生成重试次数用尽');
    expect(formatContinuationRevisionReason('manual_replan')).toBe('手动重规划');
    expect(formatWorldSimulationTaskStatus('stopping_after_inflight')).toBe('正在停止');
    expect(formatWorldSimulationStopReason('interrupted')).toContain('中断');
  });

  it('映射向量索引、Agent 接管、恢复默认步骤、模板助手与 SQLite 运行时状态', () => {
    expect(formatVectorIndexReason('embedding_failed')).toContain('Embedding');
    expect(formatVectorIndexReason('vector_rerank_not_configured')).toContain('Rerank');
    expect(formatVectorIndexReason('legacy_vector_scheme_rebuild_required')).toContain('重建索引');
    expect(formatVectorIndexReason('already_content_addressed')).toContain('无需迁移');
    expect(formatVectorIndexReason('mirror_corrupted')).toContain('损坏');
    expect(formatVectorHealthStatus('healthy')).toBe('健康');

    expect(formatAgentWorldbookReason('snapshot_state_write_failed')).toContain('快照状态写入');
    expect(formatAgentWorldbookReason('no_config_host_book')).toContain('世界书');
    expect(formatAgentWorldbookReason('scope_state_write_unconfirmed')).toContain('回读确认');
    expect(formatAgentWorldbookReason('scope_state_entry_missing')).toContain('条目');

    expect(formatResetDefaultsStep('settings_persist')).toBe('保存设置');
    expect(formatResetDefaultsStep('chat_persist')).toBe('保存聊天数据');
    expect(formatResetDefaultsStep('derived_refresh')).toBe('刷新界面与派生数据');

    expect(formatTemplateAssistantStopReason('context_budget_failure')).toContain('上下文超出');
    expect(formatTemplateAssistantStopReason('cancelled')).toContain('取消');
    expect(formatTemplateAssistantStopReason('stale')).toContain('失效');

    expect(formatSqliteRuntimeStatus('degraded')).toBe('已降级');
    expect(formatSqliteRuntimeSource('merged')).toBe('合并回放数据');
    expect(formatSqliteRuntimeFailureCode('provider_fallback')).toContain('原生 JSON');
  });

  it('formatErrorDetail 保留脱敏摘要并截断过长错误文本', () => {
    expect(formatErrorDetail(new Error('  disk   full  '))).toBe('disk full');
    expect(formatErrorDetail(null, '兜底文案')).toBe('兜底文案');
    const longMsg = 'x'.repeat(200);
    expect(formatErrorDetail(longMsg).length).toBe(160);
    expect(formatErrorDetail(longMsg).endsWith('...')).toBe(true);
  });
});
