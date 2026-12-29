import { notifyNoticeSettingsChanged_ACU } from '../../shared/notice-hub';
import { settings_ACU } from '../runtime/state-manager';
import { withSettingsWrite_ACU, type SettingsWriteResult_ACU } from './settings-write-service';

export const INDEPENDENT_MODULE_IDS_ACU = [
  'agent', 'continuation', 'worldSimulation', 'externalImport',
  'contentReplace', 'deskPet', 'sqlConsole', 'developer',
] as const;

export type IndependentModuleId_ACU = typeof INDEPENDENT_MODULE_IDS_ACU[number];
export interface IndependentModulesConfig_ACU {
  enabled: Record<IndependentModuleId_ACU, boolean>;
}

export function createDefaultIndependentModulesConfig_ACU(): IndependentModulesConfig_ACU {
  return {
    enabled: {
      agent: false, continuation: false, worldSimulation: false, externalImport: false,
      contentReplace: false, deskPet: false, sqlConsole: false, developer: false,
    },
  };
}

type ReadResult =
  | { ok: true; config: IndependentModulesConfig_ACU }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 缺项按关闭处理。只读，不按界面档位、旧页面偏好或存储模式推断启用状态。 */
export function readIndependentModulesState_ACU(): ReadResult {
  const config = createDefaultIndependentModulesConfig_ACU();
  const raw: unknown = settings_ACU?.independentModules;
  if (raw === undefined) return { ok: true, config };
  if (!isRecord(raw) || !isRecord(raw.enabled)) {
    return { ok: false, error: '独立模块配置格式错误。' };
  }
  for (const id of INDEPENDENT_MODULE_IDS_ACU) {
    const value = raw.enabled[id];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') return { ok: false, error: `独立模块 ${id} 的启用值必须为布尔值。` };
    config.enabled[id] = value;
  }
  return { ok: true, config };
}

export function isIndependentModuleEnabled_ACU(id: IndependentModuleId_ACU): boolean {
  const state = readIndependentModulesState_ACU();
  return state.ok && state.config.enabled[id] === true;
}

function writeConfig(config: IndependentModulesConfig_ACU): SettingsWriteResult_ACU {
  const result = withSettingsWrite_ACU(['independentModules'], () => {
    settings_ACU.independentModules = config;
  });
  if (result.ok) notifyNoticeSettingsChanged_ACU();
  return result;
}

export function setIndependentModuleEnabled_ACU(id: IndependentModuleId_ACU, enabled: boolean): SettingsWriteResult_ACU {
  const state = readIndependentModulesState_ACU();
  if (!state.ok || !INDEPENDENT_MODULE_IDS_ACU.includes(id) || typeof enabled !== 'boolean') {
    return { ok: false, code: 'invalid_input', changed: false, message: state.ok === false ? state.error : '独立模块参数无效。' };
  }
  if (state.config.enabled[id] === enabled) return { ok: true, code: 'ok', changed: false };
  state.config.enabled[id] = enabled;
  return writeConfig(state.config);
}

export function resetIndependentModulesToDefault_ACU(): SettingsWriteResult_ACU {
  return writeConfig(createDefaultIndependentModulesConfig_ACU());
}
