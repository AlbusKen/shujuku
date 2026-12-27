/**
 * independent-modules-store — 独立功能模块开关的 Pinia 状态层
 *
 * - 启动/首次初始化时执行损坏态校验与一次性老用户迁移；
 * - 权威持久化由 `independent-modules-service` 负责；
 * - 默认将 `agentDisableHandler` / `agentRestoreOnlyHandler` 绑定到
 *   `disableAgentModuleWithPhysicalRestore_ACU`（锁内 `full` 物理恢复并原地将卡级配置收敛为禁用，保留自定义配置与 Skill 元数据），
 *   同时保留注入覆写接口供测试替换；
 * - 关闭 `agent` 模块若物理恢复失败，回滚开关为开启、不写入 `false`，并暴露 `lastError`。
 */
import { defineStore, getActivePinia } from 'pinia';
import { disableAgentModuleWithPhysicalRestore_ACU } from '../../service/agent/agent-standalone-runtime';
import {
  ensureIndependentModulesMigrated_ACU,
  inferIndependentModulesConfig_ACU,
  readIndependentModulesState_ACU,
  resetIndependentModulesToDefault_ACU,
  setIndependentModuleEnabled_ACU,
  syncIndependentModuleMirrors_ACU,
  type IndependentModuleId_ACU,
} from '../../service/settings/independent-modules-service';
import {
  isSettingsDeferredLoadPending_ACU,
  subscribeSettingsDeferredLoadSettled_ACU,
  subscribeSettingsLoaded_ACU,
} from '../../shared/settings-load-readiness';
import { useDevOptionsStore } from './dev-options-store';
import { useRouterStore } from './router-store';
import { readLegacyUiTierForMigration_ACU } from './ui-mode-store';

export interface AgentWorldbookMismatchState {
  mismatch: boolean;
  bookNames: string[];
  reason?: string;
}

export interface AgentPhysicalRestoreResult {
  ok: boolean;
  error?: string;
}

export type AgentPhysicalRestoreHandler = () => Promise<AgentPhysicalRestoreResult>;

export interface ModuleToggleResult {
  ok: boolean;
  error?: string;
}

interface IndependentModulesStoreState {
  enabled: Record<IndependentModuleId_ACU, boolean>;
  corruptedError: string | null;
  lastError: string | null;
  busyModuleId: IndependentModuleId_ACU | null;
  agentMismatch: AgentWorldbookMismatchState | null;
}

const DEFAULT_AGENT_RESTORE_HANDLER: AgentPhysicalRestoreHandler = () =>
  disableAgentModuleWithPhysicalRestore_ACU();

let agentDisableHandler: AgentPhysicalRestoreHandler = DEFAULT_AGENT_RESTORE_HANDLER;
let agentRestoreOnlyHandler: AgentPhysicalRestoreHandler = DEFAULT_AGENT_RESTORE_HANDLER;

export function setAgentDisableHandler(handler: AgentPhysicalRestoreHandler | null): void {
  agentDisableHandler = handler ?? DEFAULT_AGENT_RESTORE_HANDLER;
}

export function setAgentRestoreOnlyHandler(handler: AgentPhysicalRestoreHandler | null): void {
  agentRestoreOnlyHandler = handler ?? DEFAULT_AGENT_RESTORE_HANDLER;
}

function createAllDisabledMap(): Record<IndependentModuleId_ACU, boolean> {
  return {
    agent: false,
    continuation: false,
    worldSimulation: false,
    externalImport: false,
    contentReplace: false,
    deskPet: false,
    sqlConsole: false,
    developer: false,
  };
}

let boundPinia: ReturnType<typeof getActivePinia> | null = null;
let unsubscribeDeferredLoad: (() => void) | null = null;
let unsubscribeSettingsLoaded: (() => void) | null = null;

function ensureSettingsSubscriptions(): void {
  const activePinia = getActivePinia();
  if (!activePinia) return;
  if (boundPinia === activePinia && unsubscribeDeferredLoad && unsubscribeSettingsLoaded) return;
  unsubscribeDeferredLoad?.();
  unsubscribeSettingsLoaded?.();
  boundPinia = activePinia;
  const onSettingsReady = () => {
    if (getActivePinia() !== activePinia) return;
    useIndependentModulesStore(activePinia).refresh();
  };
  unsubscribeDeferredLoad = subscribeSettingsDeferredLoadSettled_ACU(onSettingsReady);
  unsubscribeSettingsLoaded = subscribeSettingsLoaded_ACU(onSettingsReady);
}

function loadInitialState(): {
  enabled: Record<IndependentModuleId_ACU, boolean>;
  corruptedError: string | null;
  lastError: string | null;
} {
  const read = readIndependentModulesState_ACU();
  if (read.ok === false) {
    // 损坏态 fail-closed，不改写原始损坏数据
    syncIndependentModuleMirrors_ACU();
    return {
      enabled: createAllDisabledMap(),
      corruptedError: read.error,
      lastError: read.error,
    };
  }

  const migrationOptions = {
    legacyUiTier: readLegacyUiTierForMigration_ACU(),
    legacyDeveloperEnabled: useDevOptionsStore().developerOptionsEnabled,
  };

  if (isSettingsDeferredLoadPending_ACU()) {
    // 冷启动延迟加载门禁期：仅只读初始化视图状态，待设置就绪回调后重试迁移与同步
    const effectiveConfig = read.exists
      ? read.config
      : inferIndependentModulesConfig_ACU(migrationOptions);
    if (read.exists) {
      syncIndependentModuleMirrors_ACU();
    }
    return {
      enabled: { ...effectiveConfig.enabled },
      corruptedError: null,
      lastError: null,
    };
  }

  const migration = ensureIndependentModulesMigrated_ACU(migrationOptions);

  if (migration.ok === false) {
    const recheck = readIndependentModulesState_ACU();
    if (recheck.ok === false) {
      return {
        enabled: createAllDisabledMap(),
        corruptedError: recheck.error,
        lastError: recheck.error,
      };
    }
    const effectiveConfig = recheck.exists
      ? recheck.config
      : inferIndependentModulesConfig_ACU(migrationOptions);
    if (migration.code === 'settings_loading') {
      return {
        enabled: { ...effectiveConfig.enabled },
        corruptedError: null,
        lastError: null,
      };
    }
    return {
      enabled: { ...effectiveConfig.enabled },
      corruptedError: null,
      lastError: migration.error,
    };
  }

  return {
    enabled: { ...migration.config.enabled },
    corruptedError: null,
    lastError: null,
  };
}

function syncRouterVisibility(): void {
  if (!getActivePinia()) return;
  useRouterStore().ensureActiveVisible();
}

function formatErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err.trim()) return err;
  return fallback;
}

export const useIndependentModulesStore = defineStore('acu-v2-independent-modules', {
  state: (): IndependentModulesStoreState => {
    ensureSettingsSubscriptions();
    const initial = loadInitialState();
    return {
      enabled: initial.enabled,
      corruptedError: initial.corruptedError,
      lastError: initial.lastError,
      busyModuleId: null,
      agentMismatch: null,
    };
  },
  getters: {
    isEnabled: (state) => (id: IndependentModuleId_ACU): boolean => {
      if (state.corruptedError) return false;
      return state.enabled[id] === true;
    },
  },
  actions: {
    refresh(): void {
      const next = loadInitialState();
      this.enabled = next.enabled;
      this.corruptedError = next.corruptedError;
      this.lastError = next.lastError;
      syncRouterVisibility();
    },

    async setModuleEnabled(id: IndependentModuleId_ACU, enabled: boolean): Promise<ModuleToggleResult> {
      if (this.corruptedError) {
        const error = `独立模块配置已损坏，请先重置模块开关后再操作：${this.corruptedError}`;
        this.lastError = error;
        return { ok: false, error };
      }

      if (this.busyModuleId !== null) {
        const error = '当前已有模块状态变更正在处理中，请稍候。';
        return { ok: false, error };
      }

      const targetEnabled = Boolean(enabled);
      const ranAgentRestore = id === 'agent' && !targetEnabled && this.enabled.agent;
      this.busyModuleId = id;
      this.lastError = null;

      try {
        if (ranAgentRestore) {
          let restoreResult: AgentPhysicalRestoreResult;
          try {
            restoreResult = await agentDisableHandler();
          } catch (err) {
            const error = formatErrorMessage(err, 'Agent 世界书物理恢复失败，已回滚模块开关。');
            this.enabled = { ...this.enabled, agent: true };
            this.lastError = error;
            return { ok: false, error };
          }
          if (!restoreResult?.ok) {
            const error = restoreResult?.error || 'Agent 世界书物理恢复失败，已回滚模块开关。';
            this.enabled = { ...this.enabled, agent: true };
            this.lastError = error;
            return { ok: false, error };
          }
        }

        const saveResult = setIndependentModuleEnabled_ACU(id, targetEnabled);
        if (saveResult.ok === false) {
          const recheck = readIndependentModulesState_ACU();
          if (recheck.ok === false) {
            this.corruptedError = recheck.error;
            this.enabled = createAllDisabledMap();
          }
          const error = ranAgentRestore
            ? `当前角色卡世界书已恢复原生状态，但模块开关保存失败，请重试（原因：${saveResult.error}）`
            : saveResult.error;
          this.lastError = error;
          return { ok: false, error };
        }

        this.enabled = { ...saveResult.config.enabled };
        this.corruptedError = null;
        this.lastError = null;
        if (id === 'agent' && (targetEnabled || ranAgentRestore)) {
          this.agentMismatch = null;
        }
        syncRouterVisibility();
        return { ok: true };
      } finally {
        this.busyModuleId = null;
      }
    },

    resetCorrupted(): ModuleToggleResult {
      if (this.busyModuleId !== null) {
        return { ok: false, error: '当前已有模块状态变更正在处理中，请稍候。' };
      }
      const res = resetIndependentModulesToDefault_ACU();
      if (res.ok === false) {
        this.lastError = res.error;
        return { ok: false, error: res.error };
      }
      this.enabled = { ...res.config.enabled };
      this.corruptedError = null;
      this.lastError = null;
      syncRouterVisibility();
      return { ok: true };
    },

    setAgentMismatch(mismatch: AgentWorldbookMismatchState | null): void {
      if (!mismatch || !mismatch.mismatch) {
        this.agentMismatch = null;
        return;
      }
      this.agentMismatch = {
        mismatch: true,
        bookNames: [...mismatch.bookNames],
        ...(mismatch.reason ? { reason: mismatch.reason } : {}),
      };
    },

    async restoreMismatchedAgentWorldbook(): Promise<ModuleToggleResult> {
      if (this.busyModuleId !== null) {
        return { ok: false, error: '当前已有模块状态变更正在处理中，请稍候。' };
      }
      this.busyModuleId = 'agent';
      this.lastError = null;
      try {
        const res = await agentRestoreOnlyHandler();
        if (!res?.ok) {
          const error = res?.error || '恢复世界书原生状态失败。';
          this.lastError = error;
          return { ok: false, error };
        }
        this.agentMismatch = null;
        this.lastError = null;
        return { ok: true };
      } catch (err) {
        const error = formatErrorMessage(err, '恢复世界书原生状态失败。');
        this.lastError = error;
        return { ok: false, error };
      } finally {
        this.busyModuleId = null;
      }
    },
  },
});
