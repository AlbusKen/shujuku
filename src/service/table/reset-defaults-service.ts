/**
 * reset-defaults-service — 恢复默认配置的业务编排。
 * UI 只负责选项、等待与结果展示；候选准备、保存顺序、补偿和部分失败分类在这里收敛。
 */
import { settings_ACU } from '../runtime/state-manager';
import { applyTemplateScopeForCurrentChat_ACU, checkSettingsWritableForOperation_ACU, saveSettings_ACU } from '../settings/settings-service';
import { resetAllPromptsToDefault_ACU, restoreSettingsFields_ACU, snapshotSettingsFields_ACU } from '../settings/settings-write-service';
import { applyTemplateSnapshotToScope_ACU, getDefaultTemplateSnapshot_ACU } from '../template/template-preset-service';
import { assertProfileTemplateWritable_ACU } from '../../data/repositories/profile-repo';
import { clearCurrentChatTemplateSnapshots_ACU } from '../template/chat-scope';
import { clearCurrentTableLocks_ACU } from '../runtime/helpers-table-lock';
import { clearCurrentChatPlotPresetOverride_ACU } from '../plot/plot-logic';
import { loadOrCreateJsonTableFromChatHistory_ACU } from './table-service';
import { refreshMergedDataAndNotify_ACU } from '../worldbook/pipeline';
import { getChatArray_ACU, saveChatToHost_ACU } from '../../data/gateways/chat-gateway';
import {
  CHAT_SCOPED_CONFIG_FIELD_ACU,
  CHAT_SHEET_GUIDE_FIELD_ACU,
  restoreChatMetadataFields_ACU,
  snapshotChatMetadataFields_ACU,
  type ChatMetadataFieldsSnapshot_ACU,
} from '../../data/storage/chat-history';
import { TABLE_TEMPLATE_ACU, _set_TABLE_TEMPLATE_ACU } from '../../shared/defaults-json.js';
import { logWarn_ACU } from '../../shared/utils';

export type ResetDefaultsCleanupKey =
  | 'restore-template-prompts'
  | 'clear-template-snapshots'
  | 'clear-plot-snapshots'
  | 'clear-table-locks'
  | 'clear-table-order';

export interface ResetDefaultsCleanupOptions {
  restoreTemplateAndPrompts?: boolean;
  clearTemplateSnapshots?: boolean;
  clearPlotSnapshots?: boolean;
  clearTableLocks?: boolean;
  clearTableOrder?: boolean;
}

const DEFAULT_RESET_DEFAULTS_OPTIONS: Required<ResetDefaultsCleanupOptions> = {
  restoreTemplateAndPrompts: true,
  clearTemplateSnapshots: true,
  clearPlotSnapshots: true,
  clearTableLocks: true,
  clearTableOrder: true,
};

export function normalizeResetDefaultsOptions(options: ResetDefaultsCleanupOptions = {}): Required<ResetDefaultsCleanupOptions> {
  return { ...DEFAULT_RESET_DEFAULTS_OPTIONS, ...options };
}

export function hasSelectedResetDefaultsOption(options: Required<ResetDefaultsCleanupOptions>): boolean {
  return Object.values(options).some(Boolean);
}

export interface ResetDefaultsFailure {
  step: string;
  error: string;
  compensated: boolean;
}

export interface ResetDefaultsOutcome {
  success: boolean;
  skipped: boolean;
  completedSteps: string[];
  failures: ResetDefaultsFailure[];
  warnings: string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const SETTINGS_SNAPSHOT_FIELDS = [
  'charCardPrompt',
  'mergeSummaryPrompt',
  'tableKeyOrder',
  'tableUpdateLocks',
  'specialIndexLocks',
  'plotSettings',
  'plotPresetBindings',
] as const;

const RESET_CHAT_METADATA_FIELDS = [
  CHAT_SCOPED_CONFIG_FIELD_ACU,
  CHAT_SHEET_GUIDE_FIELD_ACU,
] as const;

interface ChatResetSnapshot_ACU {
  firstMessage: {
    target: Record<string, any>;
    snapshot: Record<string, any>;
  } | null;
  metadata: ChatMetadataFieldsSnapshot_ACU;
}

function cloneSnapshotValue_ACU(value: unknown): unknown {
  if (value === undefined || value === null || typeof value !== 'object') return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function snapshotChatResetState_ACU(): ChatResetSnapshot_ACU | null {
  const chat = getChatArray_ACU();
  const first = Array.isArray(chat) && chat.length > 0 && chat[0] && typeof chat[0] === 'object'
    ? chat[0] as Record<string, any>
    : null;
  let firstMessage: ChatResetSnapshot_ACU['firstMessage'] = null;
  if (first) {
    try {
      firstMessage = { target: first, snapshot: JSON.parse(JSON.stringify(first)) };
    } catch {
      return null;
    }
  }
  const rawMetadata = snapshotChatMetadataFields_ACU(RESET_CHAT_METADATA_FIELDS);
  const metadata: ChatMetadataFieldsSnapshot_ACU = {
    metadata: rawMetadata.metadata,
    fields: rawMetadata.fields.map(entry => ({
      ...entry,
      fieldValue: entry.fieldExisted ? cloneSnapshotValue_ACU(entry.fieldValue) : entry.fieldValue,
      ownerValue: entry.ownerExisted ? cloneSnapshotValue_ACU(entry.ownerValue) : entry.ownerValue,
    })),
  };
  return { firstMessage, metadata };
}

function restoreChatResetState_ACU(entry: ChatResetSnapshot_ACU | null): boolean {
  if (!entry) return false;
  if (entry.firstMessage) {
    const { target, snapshot } = entry.firstMessage;
    for (const key of Object.keys(target)) {
      if (!Object.prototype.hasOwnProperty.call(snapshot, key)) {
        delete target[key];
      }
    }
    for (const [key, value] of Object.entries(snapshot)) {
      target[key] = value;
    }
  }
  restoreChatMetadataFields_ACU(entry.metadata);
  return true;
}

/**
 * 恢复默认配置的单一业务入口。
 * - 先检查设置和模板能否写入；不能写入时设置与聊天（含内存）均不改；
 * - 候选与快照在任何清理前准备；
 * - 设置字段与内存聊天改动在最终 saveSettings 失败时回滚，且不再保存聊天清理结果；
 * - 聊天清理统一在最后一次 saveChatToHost 提交；
 * - 派生刷新失败返回警告，不把成功步骤降级。
 */
export async function resetAllDefaults_ACU(options: ResetDefaultsCleanupOptions = {}): Promise<ResetDefaultsOutcome> {
  const cleanup = normalizeResetDefaultsOptions(options);
  if (!hasSelectedResetDefaultsOption(cleanup)) {
    return {
      success: false,
      skipped: true,
      completedSteps: [],
      failures: [{ step: 'selection', error: '未选择需要恢复或清理的项目。', compensated: false }],
      warnings: [],
    };
  }

  const completedSteps: string[] = [];
  const failures: ResetDefaultsFailure[] = [];
  const warnings: string[] = [];
  const settingsChanged = cleanup.restoreTemplateAndPrompts
    || cleanup.clearTableOrder
    || cleanup.clearTableLocks
    || cleanup.clearPlotSnapshots;

  // 前置写入门禁：在任何内存设置或聊天清理前确认设置与模板可写入。
  if (settingsChanged) {
    const blocked = checkSettingsWritableForOperation_ACU();
    if (blocked) {
      return {
        success: false,
        skipped: false,
        completedSteps: [],
        failures: [{
          step: 'settings_persist',
          error: blocked.error || blocked.warning || '设置当前不可写入。',
          compensated: true,
        }],
        warnings: [],
      };
    }
  }
  if (cleanup.restoreTemplateAndPrompts) {
    try {
      assertProfileTemplateWritable_ACU('');
    } catch (error) {
      return {
        success: false,
        skipped: false,
        completedSteps: [],
        failures: [{
          step: 'template',
          error: errorMessage(error),
          compensated: true,
        }],
        warnings: [],
      };
    }
  }

  const settingsSnapshot = settingsChanged
    ? snapshotSettingsFields_ACU([...SETTINGS_SNAPSHOT_FIELDS])
    : null;
  const chatDirty = cleanup.clearPlotSnapshots || cleanup.clearTemplateSnapshots;
  const chatResetSnapshot = chatDirty ? snapshotChatResetState_ACU() : null;
  const previousTableTemplate = TABLE_TEMPLATE_ACU;
  const shouldRefreshTableData = cleanup.restoreTemplateAndPrompts
    || cleanup.clearTemplateSnapshots
    || cleanup.clearTableOrder
    || cleanup.clearTableLocks;
  let templateSnapshot: ReturnType<typeof getDefaultTemplateSnapshot_ACU> = null;
  let persistedOutsideSettings = false;

  try {
    if (cleanup.restoreTemplateAndPrompts) {
      templateSnapshot = getDefaultTemplateSnapshot_ACU();
      if (!templateSnapshot?.templateStr) throw new Error('无法解析默认模板。');
      const promptReset = resetAllPromptsToDefault_ACU(undefined, { save: false });
      if (!promptReset.ok) throw new Error(promptReset.message || '恢复默认提示词失败。');
      completedSteps.push('prompts');
    }

    if (cleanup.clearTableOrder) {
      settings_ACU.tableKeyOrder = [];
      completedSteps.push('table_order');
    }

    if (cleanup.clearTableLocks) {
      clearCurrentTableLocks_ACU({ save: false });
      completedSteps.push('table_locks');
    }

    if (cleanup.clearPlotSnapshots) {
      await clearCurrentChatPlotPresetOverride_ACU({
        source: 'v2_reset_all_defaults',
        saveSettings: false,
        saveChat: false,
      });
      completedSteps.push('plot_snapshots');
    }

    if (cleanup.clearTemplateSnapshots) {
      await clearCurrentChatTemplateSnapshots_ACU({
        clearCurrentOverride: true,
        clearArchives: true,
        clearGuide: true,
        clearLegacyGuide: true,
        save: false,
      });
      completedSteps.push('template_snapshots');
    }

    if (cleanup.restoreTemplateAndPrompts) {
      const applied = await applyTemplateSnapshotToScope_ACU(templateSnapshot!.templateStr, {
        scope: 'global',
        source: 'v2_reset_all_defaults',
        presetName: '',
        save: false,
        persistChatScope: false,
      });
      if (!applied) throw new Error('默认模板应用失败。');
      if (typeof applied === 'object' && 'saved' in applied && applied.saved === false) {
        throw new Error((applied as any).error || '默认模板应用失败（当前聊天协调提交被拒绝）。');
      }
      persistedOutsideSettings = true;
      completedSteps.push('template');
    } else if (cleanup.clearTemplateSnapshots) {
      applyTemplateScopeForCurrentChat_ACU();
    }

    if (settingsChanged) {
      const saveResult = saveSettings_ACU();
      if (!saveResult.saved) {
        let compensated = false;
        if (!persistedOutsideSettings) {
          if (settingsSnapshot) restoreSettingsFields_ACU(settingsSnapshot);
          _set_TABLE_TEMPLATE_ACU(previousTableTemplate);
          const chatRestored = !chatDirty || restoreChatResetState_ACU(chatResetSnapshot);
          compensated = settingsSnapshot !== null && chatRestored;
          if (chatDirty && !chatRestored) {
            warnings.push('设置保存失败，已停止保存聊天清理结果；但未能完整还原内存中的聊天改动。');
          }
        } else if (chatDirty) {
          warnings.push('设置保存失败，已停止保存聊天清理结果；因模板已提交，内存中的聊天改动未能自动回滚。');
        }
        failures.push({
          step: 'settings_persist',
          error: saveResult.warning || saveResult.error || '设置保存失败。',
          compensated,
        });
        return {
          success: false,
          skipped: false,
          completedSteps,
          failures,
          warnings,
        };
      }
      completedSteps.push('settings_persist');
    }

    if (chatDirty) {
      try {
        await saveChatToHost_ACU();
        persistedOutsideSettings = true;
        completedSteps.push('chat_persist');
      } catch (error) {
        logWarn_ACU('[恢复默认] 保存当前聊天清理结果失败:', error);
        failures.push({
          step: 'chat_persist',
          error: errorMessage(error),
          compensated: false,
        });
        warnings.push('聊天保存失败：内存中的清理变更已生效，可能随下一次聊天保存落盘。');
      }
    }

    if (shouldRefreshTableData) {
      try {
        const loadResult = await loadOrCreateJsonTableFromChatHistory_ACU();
        if (loadResult?.scopeChanged) {
          warnings.push('期间聊天已切换，已跳过当前聊天视图刷新。');
        } else {
          const refreshResult = await refreshMergedDataAndNotify_ACU();
          if (refreshResult?.scopeChanged) {
            warnings.push('期间聊天已切换，已跳过当前聊天视图刷新。');
          } else {
            completedSteps.push('derived_refresh');
          }
        }
      } catch (error) {
        logWarn_ACU('[恢复默认] 表格合并视图刷新失败:', error);
        failures.push({
          step: 'derived_refresh',
          error: errorMessage(error),
          compensated: false,
        });
        warnings.push('表格合并视图刷新失败：核心恢复已完成，界面可能未同步最新数据。');
      }
    }

    return {
      success: failures.length === 0,
      skipped: false,
      completedSteps,
      failures,
      warnings,
    };
  } catch (error) {
    if (settingsSnapshot && !persistedOutsideSettings) {
      restoreSettingsFields_ACU(settingsSnapshot);
      _set_TABLE_TEMPLATE_ACU(previousTableTemplate);
    }
    const chatRestored = !chatDirty || (!persistedOutsideSettings && restoreChatResetState_ACU(chatResetSnapshot));
    const compensated = settingsSnapshot !== null && !persistedOutsideSettings && chatRestored;
    if (chatDirty && !persistedOutsideSettings && !chatRestored && !warnings.some(w => w.includes('聊天保存失败'))) {
      warnings.push('恢复失败时聊天清理变更尚未保存，可能随下一次聊天保存落盘。');
    }
    return {
      success: false,
      skipped: false,
      completedSteps,
      failures: [...failures, {
        step: 'reset',
        error: errorMessage(error),
        compensated,
      }],
      warnings,
    };
  }
}
