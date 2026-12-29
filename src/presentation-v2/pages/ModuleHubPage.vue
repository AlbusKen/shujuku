<template>
  <section class="acu-v2-module-hub">
    <AcuMessage v-if="modules.error" kind="error" role="alert">{{ modules.error }}</AcuMessage>
    <AcuMessage v-if="modules.configError" kind="error">
      {{ modules.configError }}
      <AcuButton :disabled="modules.busy" @click="modules.resetCorrupted">恢复默认</AcuButton>
    </AcuMessage>
    <template v-else>
      <AcuMessage v-for="item in hiddenEnabled" :key="item.id" kind="info">
        {{ item.title }}已开启，升到{{ ACU_UI_TIER_LABELS[item.minUiTier] }}可见。
      </AcuMessage>
      <AcuPanelGrid>
        <AcuPanel v-for="item in available" :key="item.id" :title="item.title" :description="item.description">
          <template #actions>
            <AcuToggle
              :aria-label="item.title" :data-module-id="item.moduleId"
              :model-value="item.enabled" :disabled="modules.busy"
              @update:model-value="modules.setModuleEnabled(item.moduleId, $event)"
            />
          </template>
          最低档位：{{ ACU_UI_TIER_LABELS[item.minUiTier] }}
        </AcuPanel>
      </AcuPanelGrid>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import AcuButton from '../components/_lib/AcuButton.vue';
import AcuMessage from '../components/_lib/AcuMessage.vue';
import AcuPanel from '../components/_lib/AcuPanel.vue';
import AcuPanelGrid from '../components/_lib/AcuPanelGrid.vue';
import AcuToggle from '../components/_lib/AcuToggle.vue';
import { useIndependentModulesStore } from '../stores/independent-modules-store';
import { useRouterStore } from '../stores/router-store';
import { ACU_UI_TIER_LABELS } from '../stores/ui-mode-store';

const modules = useIndependentModulesStore();
const router = useRouterStore();
const available = computed(() => router.moduleEntries.filter(item => item.available));
const hiddenEnabled = computed(() => router.moduleEntries.filter(item => !item.available && item.enabled));
</script>

<style scoped>
.acu-v2-module-hub {
  display: grid;
  gap: var(--acu-page-gap, 14px);
  padding: var(--acu-page-padding, 20px);
}
</style>
