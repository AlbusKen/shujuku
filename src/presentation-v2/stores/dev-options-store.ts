import { defineStore } from 'pinia';
import { applyLegacyUiMenuVisibility } from '../../shared/legacy-ui-menu-entry';
import { setApiLogEnabled as applyApiLogEnabled, setWarnLogEnabled as applyWarnLogEnabled } from '../../shared/log-buffer';
import { readSection, writeSection } from './persistence';

const SECTION_KEY = 'devOptions';

export interface DevOptionsState {
  /** 总开关：仅控制 sidebar 是否显示"开发者"一级页（plan §D24）。 */
  plotAdvanced: boolean;
  vectorIndexAdvanced: boolean;
  /** SillyTavern 扩展菜单中的旧 UI 入口是否显示。默认隐藏。 */
  legacyUiMenuVisible: boolean;
  /** WARN 日志是否输出并写入运行日志。默认关闭。 */
  warnLogEnabled: boolean;
  /** API 请求与回复是否采集。默认关闭，与 Debug 相互独立。 */
  apiLogEnabled: boolean;
}

interface PersistedShape {
  plotAdvanced?: unknown;
  vectorIndexAdvanced?: unknown;
  legacyUiMenuVisible?: unknown;
  warnLogEnabled?: unknown;
  apiLogEnabled?: unknown;
}

function loadFromStorage(): DevOptionsState {
  const raw = readSection<PersistedShape>(SECTION_KEY) ?? {};
  return {
    plotAdvanced: raw.plotAdvanced === true,
    vectorIndexAdvanced: raw.vectorIndexAdvanced === true,
    legacyUiMenuVisible: raw.legacyUiMenuVisible === true,
    warnLogEnabled: raw.warnLogEnabled === true,
    apiLogEnabled: raw.apiLogEnabled === true,
  };
}

function persist(state: DevOptionsState): void {
  writeSection(SECTION_KEY, {
    plotAdvanced: state.plotAdvanced,
    vectorIndexAdvanced: state.vectorIndexAdvanced,
    legacyUiMenuVisible: state.legacyUiMenuVisible,
    warnLogEnabled: state.warnLogEnabled,
    apiLogEnabled: state.apiLogEnabled,
  });
}

export const useDevOptionsStore = defineStore('acu-v2-dev-options', {
  state: (): DevOptionsState => {
    const state = loadFromStorage();
    applyWarnLogEnabled(state.warnLogEnabled);
    applyApiLogEnabled(state.apiLogEnabled);
    return state;
  },
  actions: {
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
      this.plotAdvanced = next.plotAdvanced;
      this.vectorIndexAdvanced = next.vectorIndexAdvanced;
      this.legacyUiMenuVisible = next.legacyUiMenuVisible;
      this.warnLogEnabled = next.warnLogEnabled;
      this.apiLogEnabled = next.apiLogEnabled;
      applyLegacyUiMenuVisibility(this.legacyUiMenuVisible);
      applyWarnLogEnabled(this.warnLogEnabled);
      applyApiLogEnabled(this.apiLogEnabled);
    },
  },
});
