<template>
  <section class="acu-v2-dashboard-page">
    <AcuPanelGrid class="acu-v2-dashboard-page__grid">
      <AcuPanel
        :title="dashboardCopy.panels.healthTitle"
        :description="dashboardCopy.panels.healthDescription"
      >
        <div class="acu-v2-dashboard-page__health-list">
          <article
            v-for="item in dashboard.healthItems.value"
            :key="item.key"
            class="acu-v2-dashboard-page__health-item"
            :class="`acu-v2-dashboard-page__health-item--${item.kind}`"
          >
            <div class="acu-v2-dashboard-page__health-icon" aria-hidden="true">
              <i :class="item.iconClass"></i>
            </div>
            <div class="acu-v2-dashboard-page__health-body">
              <div class="acu-v2-dashboard-page__health-heading">
                <strong>{{ item.title }}</strong>
              </div>
              <p>{{ item.summary }}</p>
            </div>
            <div class="acu-v2-dashboard-page__health-side">
              <AcuBadge :variant="item.badgeVariant">{{
                item.badge
              }}</AcuBadge>
              <AcuButton
                v-if="item.action"
                class="acu-v2-dashboard-page__health-action"
                size="sm"
                @click="goToHealthAction(item.action.pageId)"
              >
                <i class="fa-solid fa-arrow-right"></i>
                {{ item.action.label }}
              </AcuButton>
            </div>
          </article>
        </div>
      </AcuPanel>

      <AcuPanel
        :title="dashboardCopy.panels.togglesTitle"
        :description="dashboardCopy.panels.togglesDescription"
      >
        <div class="acu-v2-dashboard-page__toggle-list">
          <ToggleRow
            v-for="item in dashboard.basicToggles.value"
            :key="item.key"
            :item="item"
            @change="handleToggleChange(item.key, $event)"
          />
        </div>
      </AcuPanel>
    </AcuPanelGrid>
  </section>
</template>

<script setup lang="ts">
import { onMounted, watch } from "vue";
import AcuBadge from "../components/_lib/AcuBadge.vue";
import AcuButton from "../components/_lib/AcuButton.vue";
import AcuPanel from "../components/_lib/AcuPanel.vue";
import AcuPanelGrid from "../components/_lib/AcuPanelGrid.vue";
import ToggleRow from "../components/DashboardToggleRow.vue";
import { useChatChangedTick, useChatMutationTick } from "../composables/useChatChangedListener";
import { useTemplateRuntimeChangeTick } from "../composables/useTemplateRuntimeChangeListener";
import { useDashboardPage } from "../composables/useDashboardPage";
import { dashboardCopy } from "../copy/dashboard-copy";
import { useRouterStore } from "../stores/router-store";

const dashboard = useDashboardPage();
const routerStore = useRouterStore();

async function refreshAll(): Promise<void> {
  await dashboard.refresh();
}

function goToHealthAction(pageId: string): void {
  routerStore.setActivePage(pageId);
}

function handleToggleChange(key: string, value: boolean): void {
  dashboard.setToggle(key, value);
}

onMounted(() => {
  void refreshAll();
});
watch(useChatChangedTick(), () => {
  void refreshAll();
});
watch(useChatMutationTick(), () => {
  void refreshAll();
});
watch(useTemplateRuntimeChangeTick(), () => {
  void refreshAll();
});
</script>

<style scoped>
.acu-v2-dashboard-page {
  min-height: 100%;
  min-width: 0;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.acu-v2-dashboard-page__toggle-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.acu-v2-dashboard-page__health-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.acu-v2-dashboard-page__health-item {
  min-width: 0;
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr) max-content;
  column-gap: 10px;
  row-gap: 8px;
  align-items: center;
  padding: 10px;
  border: 1px solid var(--acu-border);
  border-radius: var(--acu-radius-md);
  background: var(--acu-bg-1);
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.acu-v2-dashboard-page__health-item--error {
  border-color: color-mix(in srgb, var(--acu-danger) 38%, var(--acu-border));
}

.acu-v2-dashboard-page__health-icon {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--acu-radius-sm);
  background: var(--acu-bg-2);
  color: var(--acu-text-2);
}

.acu-v2-dashboard-page__health-item--ok .acu-v2-dashboard-page__health-icon {
  color: var(--acu-success);
  background: color-mix(in srgb, var(--acu-success) 10%, transparent);
}

.acu-v2-dashboard-page__health-item--warning
  .acu-v2-dashboard-page__health-icon {
  color: var(--acu-warning);
  background: color-mix(in srgb, var(--acu-warning) 12%, transparent);
}

.acu-v2-dashboard-page__health-item--error .acu-v2-dashboard-page__health-icon {
  color: var(--acu-danger);
  background: color-mix(in srgb, var(--acu-danger) 12%, transparent);
}

.acu-v2-dashboard-page__health-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.acu-v2-dashboard-page__health-heading {
  min-width: 0;
}

.acu-v2-dashboard-page__health-heading strong {
  min-width: 0;
  color: var(--acu-text-1);
  font-size: var(--acu-font-size-body-lg, 13px);
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.acu-v2-dashboard-page__health-body p {
  margin: 0;
  color: var(--acu-text-2);
  font-size: var(--acu-font-size-body, 12px);
  line-height: 1.55;
}

.acu-v2-dashboard-page__health-side {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  justify-self: end;
}

.acu-v2-dashboard-page__health-action {
  white-space: nowrap;
}

@media (max-width: 860px) {
  .acu-v2-dashboard-page {
    padding: 14px;
  }

  .acu-v2-dashboard-page__health-item {
    grid-template-columns: 30px minmax(0, 1fr);
    align-items: center;
  }

  .acu-v2-dashboard-page__health-side {
    grid-column: 2;
    align-items: flex-start;
    justify-self: start;
    flex-direction: row;
    flex-wrap: wrap;
  }

  .acu-v2-dashboard-page__health-action {
    justify-self: start;
  }
}
</style>
