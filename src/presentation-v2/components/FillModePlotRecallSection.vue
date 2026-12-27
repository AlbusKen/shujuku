<template>
  <section class="acu-v2-fill-mode-plot-recall" data-acu-plot-recall-section="1">
    <AcuPanelGrid :columns="2">
      <AcuPanel
        id="plot-settings-panel"
        :title="plotCopy.controls.title"
        :description="plotCopy.controls.description"
      >
        <AcuFormRow
          :label="plotCopy.controls.enableLabel"
          :hint="plotCopy.controls.enableHint"
        >
          <AcuToggle
            :model-value="plotStore.enabled"
            :aria-label="plotCopy.controls.enableLabel"
            data-acu-plot-enabled-toggle="1"
            @update:model-value="plotStore.setEnabled($event)"
          />
        </AcuFormRow>
        <AcuFormRow
          :label="plotCopy.controls.disguiseDisabledLabel"
          :hint="plotCopy.controls.disguiseDisabledHint"
        >
          <AcuToggle
            :model-value="plotStore.sendDisguiseDisabled"
            :aria-label="plotCopy.controls.disguiseDisabledLabel"
            data-acu-plot-disguise-disabled-toggle="1"
            @update:model-value="plotStore.setSendDisguiseDisabled($event)"
          />
        </AcuFormRow>
        <div class="acu-v2-fill-mode-plot-recall__actions">
          <AcuButton
            :disabled="!promptPreview.plotAvailable.value"
            :title="
              promptPreview.plotAvailable.value
                ? undefined
                : promptPreview.plotBlockerText.value
            "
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
import { onBeforeUnmount, onMounted, watch } from "vue";
import { subscribeChatConfigurationChanges_ACU } from "../../shared/chat-configuration-change";
import AcuButton from "./_lib/AcuButton.vue";
import AcuFormRow from "./_lib/AcuFormRow.vue";
import AcuPanel from "./_lib/AcuPanel.vue";
import AcuPanelGrid from "./_lib/AcuPanelGrid.vue";
import AcuToggle from "./_lib/AcuToggle.vue";
import FormFillPlotPanels from "./FormFillPlotPanels.vue";
import PlotPresetPanel from "./PlotPresetPanel.vue";
import PromptPreviewDrawer from "./PromptPreviewDrawer.vue";
import {
  useChatChangedTick,
  useChatMutationTick,
} from "../composables/useChatChangedListener";
import { usePromptPreview } from "../composables/usePromptPreview";
import { plotCopy } from "../copy/plot-copy";
import { usePlotPresetStore } from "../stores/plot-preset-store";

const plotStore = usePlotPresetStore();
const promptPreview = usePromptPreview();

function refresh(): void {
  plotStore.refreshFromSettings();
  promptPreview.refreshGate();
}

onMounted(refresh);
watch([useChatChangedTick(), useChatMutationTick()], refresh);
onBeforeUnmount(subscribeChatConfigurationChanges_ACU(refresh));
</script>

<style scoped>
.acu-v2-fill-mode-plot-recall {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--acu-page-gap, 14px);
}

.acu-v2-fill-mode-plot-recall__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
