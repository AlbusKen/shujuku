import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref } from 'vue';
import { disableAgentModuleWithPhysicalRestore_ACU } from '../../service/agent/agent-standalone-runtime';
import {
  isIndependentModuleEnabled_ACU, readIndependentModulesState_ACU,
  resetIndependentModulesToDefault_ACU, setIndependentModuleEnabled_ACU,
  type IndependentModuleId_ACU,
} from '../../service/settings/independent-modules-service';
import { getNoticeHubSnapshot_ACU, subscribeNoticeHub_ACU } from '../../shared/notice-hub';

export const useIndependentModulesStore = defineStore('acu-v2-independent-modules', () => {
  // 设置加载与模块事务提交均通知 notice hub。只跟踪设置变化，不另存开关副本。
  const revision = ref(getNoticeHubSnapshot_ACU().settingsVersion);
  onScopeDispose(subscribeNoticeHub_ACU(() => {
    revision.value = getNoticeHubSnapshot_ACU().settingsVersion;
  }));
  const busy = ref(false);
  const error = ref('');
  const configError = computed(() => {
    void revision.value;
    const state = readIndependentModulesState_ACU();
    return state.ok === false ? state.error : '';
  });

  function isEnabled(id: IndependentModuleId_ACU): boolean {
    void revision.value;
    return isIndependentModuleEnabled_ACU(id);
  }

  async function setModuleEnabled(id: IndependentModuleId_ACU, enabled: boolean): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      // 物理恢复完成前不提交，失败时 UI 与持久化开关都保持开启。
      if (id === 'agent' && !enabled && isEnabled(id)) {
        const restored = await disableAgentModuleWithPhysicalRestore_ACU();
        if (restored.ok === false) {
          error.value = restored.error || 'Agent 世界书恢复失败，已保留开启状态。';
          return;
        }
      }
      const result = setIndependentModuleEnabled_ACU(id, enabled);
      if (!result.ok) error.value = result.message || '模块设置保存失败。';
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy.value = false;
    }
  }

  function resetCorrupted(): void {
    if (busy.value || !configError.value) return;
    const result = resetIndependentModulesToDefault_ACU();
    error.value = result.ok ? '' : result.message || '恢复默认设置失败。';
  }

  return { busy, error, configError, isEnabled, setModuleEnabled, resetCorrupted };
});
