<template>
  <section class="acu-v2-plot-page">
    <AcuMobilePanelNav :items="panelNavItems" />
    <AcuPanelGrid :columns="2">
      <AcuPanel id="plot-settings-panel" :title="plotCopy.controls.title" :description="plotCopy.controls.description">
        <AcuFormRow :label="plotCopy.controls.enableLabel" :hint="plotCopy.controls.enableHint">
          <AcuToggle :model-value="plotStore.enabled" :aria-label="plotCopy.controls.enableLabel"
            data-acu-plot-enabled-toggle="1" @update:model-value="onPlotEnabledChange($event)" />
        </AcuFormRow>
        <AcuFormRow :label="plotCopy.controls.disguiseDisabledLabel" :hint="plotCopy.controls.disguiseDisabledHint">
          <AcuToggle :model-value="plotStore.sendDisguiseDisabled" :aria-label="plotCopy.controls.disguiseDisabledLabel"
            data-acu-plot-disguise-disabled-toggle="1" @update:model-value="plotStore.setSendDisguiseDisabled($event)" />
        </AcuFormRow>
        <div class="acu-v2-plot-page__actions">
          <AcuButton
            :disabled="!promptPreview.plotAvailable.value"
            :title="promptPreview.plotAvailable.value ? undefined : promptPreview.plotBlockerText.value"
            @click="promptPreview.openPlotPreview()"
          >
            预览剧情提示词
          </AcuButton>
        </div>
      </AcuPanel>
      <PlotPresetPanel id="plot-preset-panel" />
    </AcuPanelGrid>
    <FormFillPlotPanels />

    <PromptPreviewDrawer
      :is-open="promptPreview.drawerOpen.value"
      :mode="promptPreview.mode.value"
      :loading="promptPreview.loading.value"
      :error="promptPreview.error.value"
      :scenario="promptPreview.scenario.value"
      :table-fill-preview="promptPreview.tableFillPreview.value"
      :plot-virtual-input="promptPreview.plotVirtualInput.value"
      :plot-preview="promptPreview.plotPreview.value"
      @close="promptPreview.closeDrawer"
      @update:scenario="promptPreview.selectScenario"
      @update:plot-virtual-input="promptPreview.setPlotVirtualInput"
      @generate-plot="promptPreview.generatePlotPreview"
    />
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue';
import { subscribeChatConfigurationChanges_ACU } from '../../shared/chat-configuration-change';
import AcuMobilePanelNav from '../components/_lib/AcuMobilePanelNav.vue';
import AcuPanelGrid from '../components/_lib/AcuPanelGrid.vue';
import AcuPanel from '../components/_lib/AcuPanel.vue';
import AcuButton from '../components/_lib/AcuButton.vue';
import AcuFormRow from '../components/_lib/AcuFormRow.vue';
import AcuToggle from '../components/_lib/AcuToggle.vue';
import PlotPresetPanel from '../components/PlotPresetPanel.vue';
import FormFillPlotPanels from '../components/FormFillPlotPanels.vue';
import PromptPreviewDrawer from '../components/PromptPreviewDrawer.vue';
import { useChatChangedTick, useChatMutationTick } from '../composables/useChatChangedListener';
import { usePromptPreview } from '../composables/usePromptPreview';
import { useFormFillModeStore } from '../stores/form-fill-mode-store';
import { usePlotPresetStore } from '../stores/plot-preset-store';
import { plotCopy } from '../copy/plot-copy';

const modeStore = useFormFillModeStore();
const plotStore = usePlotPresetStore();
const promptPreview = usePromptPreview();
const panelNavItems = [
  { id: 'plot-settings-panel', label: plotCopy.nav.settings },
  { id: 'plot-preset-panel', label: plotCopy.nav.preset },
  { id: 'fill-mode-plot-worldbook-panel', label: plotCopy.nav.worldbook },
];
function onPlotEnabledChange(enabled: boolean): void {
  plotStore.setEnabled(enabled);
  promptPreview.refreshGate();
}
function refresh(): void {
  modeStore.refresh();
  plotStore.refreshFromSettings();
  promptPreview.refreshGate();
}
onMounted(refresh);
watch([useChatChangedTick(), useChatMutationTick()], refresh);
onBeforeUnmount(subscribeChatConfigurationChanges_ACU(refresh));
</script>

<style scoped>
.acu-v2-plot-page {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--acu-page-gap, 14px);
}

.acu-v2-plot-page__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>