<template>
  <section class="acu-v2-desk-pet-page">
    <AcuPanel title="桌面宠物" :description="copy.description">
      <AcuToggle :label="copy.label" :model-value="jokesEnabled" @update:model-value="setJokes" />
    </AcuPanel>
  </section>
</template>

<script setup lang="ts">
import { settings_ACU } from '../../service/runtime/state-manager';
import { withSettingsWrite_ACU } from '../../service/settings/settings-write-service';
import { notifyNoticeSettingsChanged_ACU } from '../../shared/notice-hub';
import AcuPanel from '../components/_lib/AcuPanel.vue';
import AcuToggle from '../components/_lib/AcuToggle.vue';
import { useNoticeHubState } from '../composables/useTaskActivity';
import { dashboardCopy } from '../copy/dashboard-copy';
import { useToastStore } from '../stores/toast-store';

const { jokesEnabled } = useNoticeHubState();
const toast = useToastStore();
const copy = dashboardCopy.toggles.deskPetJokes;
function setJokes(enabled: boolean): void {
  const result = withSettingsWrite_ACU(['deskPetJokesEnabled'], () => {
    settings_ACU.deskPetJokesEnabled = enabled;
  });
  if (result.ok) notifyNoticeSettingsChanged_ACU();
  else toast.error(result.message || '桌宠设置保存失败。');
}
</script>

<style scoped>
.acu-v2-desk-pet-page { padding: var(--acu-page-padding, 20px); }
</style>
