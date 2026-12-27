/**
 * use-task-activity-fail-closed.test — 验证 useNoticeHubState().petEnabled 遵循 independentModules 损坏态 fail-closed
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: vi.fn(() => ({ saved: true })),
}));

import { settings_ACU } from '../../../src/service/runtime/state-manager';
import { __resetNoticeHubForTests_ACU, notifyNoticeSettingsChanged_ACU } from '../../../src/shared/notice-hub';
import { useNoticeHubState } from '../../../src/presentation-v2/composables/useTaskActivity';

describe('useNoticeHubState · petEnabled fail-closed', () => {
  it('independentModules 损坏时即使历史 desktopPetEnabled === true 也返回 false', () => {
    __resetNoticeHubForTests_ACU();
    const prevDesktopPet = settings_ACU.desktopPetEnabled;
    const prevModules = settings_ACU.independentModules;
    try {
      settings_ACU.desktopPetEnabled = true;
      (settings_ACU as any).independentModules = { schemaVersion: 99, enabled: 'broken' };
      const hubState = useNoticeHubState();
      expect(hubState.petEnabled.value).toBe(false);

      settings_ACU.independentModules = {
        schemaVersion: 1,
        migratedFromLegacy: true,
        enabled: {
          agent: false,
          continuation: false,
          worldSimulation: false,
          externalImport: false,
          contentReplace: false,
          deskPet: true,
          sqlConsole: false,
          developer: false,
        },
      };
      notifyNoticeSettingsChanged_ACU();
      expect(hubState.petEnabled.value).toBe(true);
    } finally {
      settings_ACU.desktopPetEnabled = prevDesktopPet;
      if (prevModules === undefined) delete settings_ACU.independentModules;
      else settings_ACU.independentModules = prevModules;
      __resetNoticeHubForTests_ACU();
    }
  });
});
