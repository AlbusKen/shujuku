<template>
  <section
    class="acu-dashboard-storage-mode"
    :aria-label="dashboardCopy.storage.sectionLabel"
  >
    <div
      class="acu-dashboard-storage-mode__head"
      :class="{ 'acu-dashboard-storage-mode__head--controls-only': hideHeader }"
    >
      <span v-if="!hideHeader" class="acu-dashboard-storage-mode__label">{{
        dashboardCopy.storage.sectionLabel
      }}</span>
      <AcuSegmentedControl
        class="acu-dashboard-storage-mode__switch"
        :aria-label="dashboardCopy.storage.sectionLabel"
        :options="switchOptions"
        :model-value="modelValue"
        :disabled="disabled"
        size="sm"
        @update:model-value="select"
      />
    </div>
    <p v-if="!hideHeader" class="acu-dashboard-storage-mode__desc-main">
      {{ dashboardCopy.storage.description }}
    </p>

    <div class="acu-dashboard-storage-mode__cards">
      <article
        v-for="option in decoratedOptions"
        :key="option.value"
        class="acu-dashboard-storage-mode__card"
        :class="{
          'acu-dashboard-storage-mode__card--active':
            option.value === modelValue,
        }"
      >
        <span class="acu-dashboard-storage-mode__icon" aria-hidden="true">
          <i :class="option.iconClass"></i>
        </span>
        <span class="acu-dashboard-storage-mode__body">
          <span class="acu-dashboard-storage-mode__card-head">
            <span class="acu-dashboard-storage-mode__name">{{
              option.label
            }}</span>
            <span class="acu-dashboard-storage-mode__badge">{{
              option.badge
            }}</span>
          </span>
          <span class="acu-dashboard-storage-mode__desc">{{
            option.description
          }}</span>
        </span>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import AcuSegmentedControl, {
  type AcuSegmentedOption,
} from "./_lib/AcuSegmentedControl.vue";
import type { DashboardStorageOption } from "../composables/useSqlConsole";
import { dashboardCopy } from "../copy/dashboard-copy";

const props = withDefaults(defineProps<{
  options: DashboardStorageOption[];
  modelValue: string;
  hideHeader?: boolean;
  disabled?: boolean;
}>(), {
  hideHeader: false,
  disabled: false,
});

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
}>();

const switchOptions = computed<AcuSegmentedOption[]>(() =>
  props.options.map((option) => ({
    value: option.value,
    label: dashboardCopy.storage.switchLabel(option.value),
  })),
);

const decoratedOptions = computed(() =>
  props.options.map((option) => ({
    ...option,
    iconClass:
      option.value === "sqlite"
        ? "fa-solid fa-database"
        : "fa-regular fa-file-lines",
    badge: dashboardCopy.storage.badge(option.value),
  })),
);

function select(value: string): void {
  if (props.disabled || value === props.modelValue) return;
  emit("update:modelValue", value);
}
</script>

<style scoped>
.acu-dashboard-storage-mode {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.acu-dashboard-storage-mode__head {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.acu-dashboard-storage-mode__head--controls-only {
  justify-content: flex-end;
}

.acu-dashboard-storage-mode__label {
  min-width: 0;
  color: var(--acu-text-1);
  font-size: var(--acu-font-size-body-lg, 13px);
  font-weight: 500;
}

.acu-dashboard-storage-mode__desc-main {
  margin: 0;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-caption, 11px);
  line-height: 1.5;
}

.acu-dashboard-storage-mode__switch {
  flex: 0 0 auto;
  width: 92px;
}

.acu-dashboard-storage-mode__cards {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 4px;
}

.acu-dashboard-storage-mode__card {
  position: relative;
  min-width: 0;
  padding: 5px 0 5px 8px;
  border: 0;
  border-radius: var(--acu-radius-sm);
  background: transparent;
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  transition:
    background 0.15s ease,
    box-shadow 0.15s ease;
}

.acu-dashboard-storage-mode__card--active {
  background: color-mix(in srgb, var(--acu-accent) 8%, transparent);
  box-shadow:
    inset 0 0 0 1px
    color-mix(in srgb, var(--acu-accent) 30%, transparent);
}

.acu-dashboard-storage-mode__icon {
  width: 26px;
  height: 26px;
  border-radius: var(--acu-radius-sm);
  background: transparent;
  color: var(--acu-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
}

.acu-dashboard-storage-mode__card--active .acu-dashboard-storage-mode__icon {
  color: var(--acu-accent);
  background: transparent;
}

.acu-dashboard-storage-mode__body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.acu-dashboard-storage-mode__card-head {
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.acu-dashboard-storage-mode__name {
  min-width: 0;
  color: var(--acu-text-1);
  font-size: var(--acu-font-size-body, 12px);
  font-weight: 600;
  line-height: 1.25;
}

.acu-dashboard-storage-mode__badge {
  display: inline-flex;
  align-items: center;
  min-height: 18px;
  padding: 1px 6px;
  border-radius: var(--acu-radius-sm);
  background: color-mix(in srgb, var(--acu-text-3) 16%, transparent);
  color: var(--acu-text-2);
  font-size: var(--acu-font-size-micro, 10px);
  line-height: 1.2;
  white-space: nowrap;
}

.acu-dashboard-storage-mode__card--active .acu-dashboard-storage-mode__badge {
  background: color-mix(in srgb, var(--acu-accent) 16%, transparent);
  color: var(--acu-accent);
}

.acu-dashboard-storage-mode__desc {
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-caption, 11px);
  line-height: 1.5;
}

@media (max-width: 640px) {
  .acu-dashboard-storage-mode__head {
    align-items: center;
  }

  .acu-dashboard-storage-mode__switch {
    width: 88px;
  }

  .acu-dashboard-storage-mode__card {
    grid-template-columns: minmax(0, 1fr);
  }

  .acu-dashboard-storage-mode__icon {
    display: none;
  }
}
</style>
