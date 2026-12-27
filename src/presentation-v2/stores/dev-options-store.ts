/**
 * dev-options-store — 仪表盘"启用开发者选项"总开关 + 各开发者 gated 字段的共享 store
 *
 * 字段：
 * - developerOptionsEnabled：仪表盘"高级设置"中的总开关。**仅**控制 sidebar 是否显示
 *   "开发者"一级页（plan §D24）。不联动任何 gated 字段的真假状态。
 * - plotAdvanced：编辑剧情推进预设抽屉中的"匹配替换"字段（sulv1-4 / zhaohui）
 *   是否显示。开关 UI 在开发者一级页内；与总开关相互独立。
 * - vectorIndexAdvanced：历史字段，仅保留持久化兼容；交火参数面板已并入填表工作台且不再受其控制。
 * - legacyUiMenuVisible：SillyTavern 扩展菜单中的旧 UI 入口是否显示，默认隐藏。
 * - warnLogEnabled：WARN 日志是否输出并写入运行日志，默认关闭。
 * - apiLogEnabled：API 请求与回复是否采集，与 Debug 独立，默认关闭。
 *
 * 新 UI 自有持久化，物理隔离于 settings_ACU。
 */
import { defineStore, getActivePinia } from 'pinia';
import { applyLegacyUiMenuVisibility } from '../../shared/legacy-ui-menu-entry';
import { setApiLogEnabled as applyApiLogEnabled, setWarnLogEnabled as applyWarnLogEnabled } from '../../shared/log-buffer';
import {
  readIndependentModulesState_ACU,
  registerDeveloperFlagMirror_ACU,
} from '../../service/settings/independent-modules-service';
import { readSection, writeSection } from './persistence';

const SECTION_KEY = 'devOptions';

export interface DevOptionsState {
  /** 总开关：仅控制 sidebar 是否显示"开发者"一级页（plan §D24）。 */
  developerOptionsEnabled: boolean;
  /** 编辑剧情推进预设抽屉中的"匹配替换"字段是否显示。与 developerOptionsEnabled 相互独立。 */
  plotAdvanced: boolean;
  /** 历史字段，仅保留持久化兼容；与 developerOptionsEnabled 相互独立。 */
  vectorIndexAdvanced: boolean;
  /** SillyTavern 扩展菜单中的旧 UI 入口是否显示。默认隐藏。 */
  legacyUiMenuVisible: boolean;
  /** WARN 日志是否输出并写入运行日志。默认关闭。 */
  warnLogEnabled: boolean;
  /** API 请求与回复是否采集。默认关闭，与 Debug 相互独立。 */
  apiLogEnabled: boolean;
}

interface PersistedShape {
  developerOptionsEnabled?: unknown;
  plotAdvanced?: unknown;
  vectorIndexAdvanced?: unknown;
  legacyUiMenuVisible?: unknown;
  warnLogEnabled?: unknown;
  apiLogEnabled?: unknown;
}

function loadFromStorage(): DevOptionsState {
  const raw = readSection<PersistedShape>(SECTION_KEY) ?? {};
  return {
    developerOptionsEnabled: raw.developerOptionsEnabled === true,
    plotAdvanced: raw.plotAdvanced === true,
    vectorIndexAdvanced: raw.vectorIndexAdvanced === true,
    legacyUiMenuVisible: raw.legacyUiMenuVisible === true,
    warnLogEnabled: raw.warnLogEnabled === true,
    apiLogEnabled: raw.apiLogEnabled === true,
  };
}

function persist(state: DevOptionsState): void {
  writeSection(SECTION_KEY, {
    developerOptionsEnabled: state.developerOptionsEnabled,
    plotAdvanced: state.plotAdvanced,
    vectorIndexAdvanced: state.vectorIndexAdvanced,
    legacyUiMenuVisible: state.legacyUiMenuVisible,
    warnLogEnabled: state.warnLogEnabled,
    apiLogEnabled: state.apiLogEnabled,
  });
}

function resolveAuthoritativeDeveloperFlag(fallback: boolean): { overridden: boolean; value: boolean } {
  const read = readIndependentModulesState_ACU();
  if (read.ok === false) {
    return { overridden: true, value: false };
  }
  if (read.exists) {
    return { overridden: true, value: read.config.enabled.developer };
  }
  return { overridden: false, value: fallback };
}

function syncDeveloperMirrorFromService(enabled: boolean): void {
  const next = Boolean(enabled);
  if (getActivePinia()) {
    const store = useDevOptionsStore();
    store.applyDeveloperOptionsMirror(next);
    return;
  }
  const current = loadFromStorage();
  if (current.developerOptionsEnabled !== next) {
    persist({ ...current, developerOptionsEnabled: next });
  }
}

registerDeveloperFlagMirror_ACU(syncDeveloperMirrorFromService);

export const useDevOptionsStore = defineStore('acu-v2-dev-options', {
  state: (): DevOptionsState => {
    registerDeveloperFlagMirror_ACU(syncDeveloperMirrorFromService);
    const state = loadFromStorage();
    const authoritative = resolveAuthoritativeDeveloperFlag(state.developerOptionsEnabled);
    if (authoritative.overridden && state.developerOptionsEnabled !== authoritative.value) {
      state.developerOptionsEnabled = authoritative.value;
      persist(state);
    }
    applyWarnLogEnabled(state.warnLogEnabled);
    applyApiLogEnabled(state.apiLogEnabled);
    return state;
  },
  actions: {
    applyDeveloperOptionsMirror(enabled: boolean): void {
      const next = !!enabled;
      if (this.developerOptionsEnabled !== next) {
        this.developerOptionsEnabled = next;
      }
      persist(this.$state);
    },
    setDeveloperOptionsEnabled(enabled: boolean): void {
      this.developerOptionsEnabled = !!enabled;
      persist(this.$state);
    },
    setPlotAdvanced(enabled: boolean): void {
      this.plotAdvanced = !!enabled;
      persist(this.$state);
    },
    setVectorIndexAdvanced(enabled: boolean): void {
      this.vectorIndexAdvanced = !!enabled;
      persist(this.$state);
    },
    setLegacyUiMenuVisible(enabled: boolean): void {
      this.legacyUiMenuVisible = !!enabled;
      persist(this.$state);
      applyLegacyUiMenuVisibility(this.legacyUiMenuVisible);
    },
    setWarnLogEnabled(enabled: boolean): void {
      this.warnLogEnabled = !!enabled;
      applyWarnLogEnabled(this.warnLogEnabled);
      persist(this.$state);
    },
    setApiLogEnabled(enabled: boolean): void {
      this.apiLogEnabled = !!enabled;
      applyApiLogEnabled(this.apiLogEnabled);
      persist(this.$state);
    },
    refresh(): void {
      const next = loadFromStorage();
      const authoritative = resolveAuthoritativeDeveloperFlag(next.developerOptionsEnabled);
      this.developerOptionsEnabled = authoritative.overridden
        ? authoritative.value
        : next.developerOptionsEnabled;
      this.plotAdvanced = next.plotAdvanced;
      this.vectorIndexAdvanced = next.vectorIndexAdvanced;
      this.legacyUiMenuVisible = next.legacyUiMenuVisible;
      this.warnLogEnabled = next.warnLogEnabled;
      this.apiLogEnabled = next.apiLogEnabled;
      if (authoritative.overridden && next.developerOptionsEnabled !== authoritative.value) {
        persist(this.$state);
      }
      applyLegacyUiMenuVisibility(this.legacyUiMenuVisible);
      applyWarnLogEnabled(this.warnLogEnabled);
      applyApiLogEnabled(this.apiLogEnabled);
    },
  },
});
