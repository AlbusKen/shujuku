import { beforeEach, describe, expect, it, vi } from 'vitest';
import { settings_ACU } from '../../../src/service/runtime/state-manager';
import { withSettingsWrite_ACU } from '../../../src/service/settings/settings-write-service';
import {
  INDEPENDENT_MODULE_IDS_ACU, isIndependentModuleEnabled_ACU, readIndependentModulesState_ACU,
  resetIndependentModulesToDefault_ACU, setIndependentModuleEnabled_ACU,
} from '../../../src/service/settings/independent-modules-service';

vi.mock('../../../src/service/runtime/state-manager', () => ({ settings_ACU: {} }));
vi.mock('../../../src/service/settings/settings-write-service', () => ({
  withSettingsWrite_ACU: vi.fn((_fields: string[], mutate: () => void) => {
    mutate();
    return { ok: true, code: 'ok', changed: true };
  }),
}));

describe('独立模块配置', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete settings_ACU.independentModules;
  });

  it.each(['native', 'sqlite'])('旧设置（%s）只读，旧开关不主动开启任何独立功能', storageMode => {
    Object.assign(settings_ACU, {
      storageMode, desktopPetEnabled: true, continuationPageEnabled: true,
      plotSettings: { enabled: true, agentWorldbookControl: { mode: 'agent' } },
    });
    expect(INDEPENDENT_MODULE_IDS_ACU).toHaveLength(8);
    for (const id of INDEPENDENT_MODULE_IDS_ACU) expect(isIndependentModuleEnabled_ACU(id)).toBe(false);
    expect(settings_ACU.independentModules).toBeUndefined();
    expect(settings_ACU.plotSettings.enabled).toBe(true);
    expect(withSettingsWrite_ACU).not.toHaveBeenCalled();
  });

  it('缺项补关闭，修改和重置均使用统一写事务；读结果与内存隔离', () => {
    settings_ACU.independentModules = { enabled: { developer: true } };
    expect(setIndependentModuleEnabled_ACU('agent', true).ok).toBe(true);
    expect(withSettingsWrite_ACU).toHaveBeenCalledWith(['independentModules'], expect.any(Function));
    const state = readIndependentModulesState_ACU();
    if (!state.ok) throw new Error('读取失败');
    expect(state.config.enabled).toMatchObject({ agent: true, developer: true, deskPet: false });
    state.config.enabled.agent = false;
    expect(isIndependentModuleEnabled_ACU('agent')).toBe(true);
    setIndependentModuleEnabled_ACU('agent', true);
    expect(withSettingsWrite_ACU).toHaveBeenCalledTimes(1);
    resetIndependentModulesToDefault_ACU();
    expect(withSettingsWrite_ACU).toHaveBeenCalledTimes(2);
    expect(isIndependentModuleEnabled_ACU('agent')).toBe(false);
  });

  it('保存失败直接返回事务结果，不绕过写门禁', () => {
    const failure = { ok: false, code: 'settings_loading', changed: false } as const;
    vi.mocked(withSettingsWrite_ACU).mockReturnValueOnce(failure);
    expect(setIndependentModuleEnabled_ACU('agent', true)).toBe(failure);
    expect(settings_ACU.independentModules).toBeUndefined();
  });

  it('损坏时关闭且禁止隐式改写，允许显式重置', () => {
    const damaged = { enabled: { agent: true, deskPet: 'true' } };
    settings_ACU.independentModules = damaged;
    expect(isIndependentModuleEnabled_ACU('agent')).toBe(false);
    expect(setIndependentModuleEnabled_ACU('developer', true).ok).toBe(false);
    expect(settings_ACU.independentModules).toBe(damaged);
    expect(withSettingsWrite_ACU).not.toHaveBeenCalled();
    expect(resetIndependentModulesToDefault_ACU().ok).toBe(true);
    expect(readIndependentModulesState_ACU().ok).toBe(true);
  });
});
