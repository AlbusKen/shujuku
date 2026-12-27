<template>
  <section class="acu-v2-module-hub-page">
    <AcuInfoBanner
      v-if="isCorrupted"
      class="acu-v2-module-hub-page__banner acu-v2-module-hub-page__banner--danger"
      tone="warning"
      icon="fa-solid fa-triangle-exclamation"
      data-corrupted-banner
      role="alert"
    >
      <div class="acu-v2-module-hub-page__banner-body">
        <div class="acu-v2-module-hub-page__banner-text">
          <strong class="acu-v2-module-hub-page__banner-title">
            {{ modulesCopy.corruptedBanner.title }}
          </strong>
          <p class="acu-v2-module-hub-page__banner-desc">
            {{ modulesCopy.corruptedBanner.guidance }}
          </p>
          <p class="acu-v2-module-hub-page__banner-detail">
            {{ modulesStore.corruptedError }}
          </p>
        </div>
        <div class="acu-v2-module-hub-page__banner-actions">
          <AcuButton
            variant="danger"
            size="sm"
            :disabled="isBusy"
            @click="onResetCorrupted"
          >
            {{ modulesCopy.actions.resetCorrupted }}
          </AcuButton>
        </div>
      </div>
    </AcuInfoBanner>

    <AcuMessage
      v-if="visibleErrorMessage"
      kind="error"
      role="alert"
      data-module-error-banner
    >
      {{ visibleErrorMessage }}
    </AcuMessage>

    <AcuInfoBanner
      v-if="modulesStore.agentMismatch?.mismatch"
      class="acu-v2-module-hub-page__banner"
      tone="warning"
      icon="fa-solid fa-circle-exclamation"
      data-agent-mismatch-banner
      role="status"
    >
      <div class="acu-v2-module-hub-page__banner-body">
        <div class="acu-v2-module-hub-page__banner-text">
          <strong class="acu-v2-module-hub-page__banner-title">
            {{ modulesCopy.agentMismatchBanner.title }}
          </strong>
          <p class="acu-v2-module-hub-page__banner-desc">
            {{ modulesCopy.agentMismatchBanner.summary }}
          </p>
          <p
            v-if="modulesStore.agentMismatch.bookNames.length > 0"
            class="acu-v2-module-hub-page__banner-detail"
          >
            {{ modulesCopy.agentMismatchBanner.booksLabel }}{{ modulesStore.agentMismatch.bookNames.join('、') }}
          </p>
          <p
            v-if="agentMismatchReasonText"
            class="acu-v2-module-hub-page__banner-detail"
          >
            {{ agentMismatchReasonText }}
          </p>
        </div>
        <div class="acu-v2-module-hub-page__banner-actions">
          <AcuButton
            variant="primary"
            size="sm"
            :disabled="isCorrupted || isBusy"
            :loading="isModuleBusy('agent')"
            @click="onEnableAgentFromMismatch"
          >
            {{ modulesCopy.actions.enableAgent }}
          </AcuButton>
          <AcuButton
            size="sm"
            :disabled="isCorrupted || isBusy"
            :loading="isModuleBusy('agent')"
            @click="onRestoreMismatchedWorldbook"
          >
            {{ modulesCopy.actions.restoreAgentWorldbook }}
          </AcuButton>
        </div>
      </div>
    </AcuInfoBanner>

    <AcuPanel
      :title="modulesCopy.sections.addons.title"
      :description="modulesCopy.sections.addons.description"
      data-module-section="addon"
    >
      <AcuPanelGrid :columns="2" class="acu-v2-module-hub-page__cards">
        <article
          v-for="meta in addonModules"
          :key="meta.id"
          class="acu-v2-module-card"
          :class="{
            'acu-v2-module-card--enabled': isModuleEnabled(meta.id),
            'acu-v2-module-card--mismatch': isModuleMismatch(meta.id),
            'acu-v2-module-card--locked': isCorrupted,
          }"
          :data-module-id="meta.id"
        >
          <header class="acu-v2-module-card__header">
            <div class="acu-v2-module-card__title-group">
              <h4 class="acu-v2-module-card__title">{{ meta.title }}</h4>
              <AcuBadge :variant="badgeVariant(meta)">
                {{ badgeText(meta) }}
              </AcuBadge>
            </div>
            <AcuToggle
              :model-value="isModuleEnabled(meta.id)"
              :disabled="isCorrupted || isBusy"
              :data-acu-module-toggle="meta.id"
              :aria-label="`切换${meta.title}`"
              @update:model-value="onToggleModule(meta, $event)"
            />
          </header>

          <p class="acu-v2-module-card__description">{{ meta.description }}</p>

          <p
            v-if="meta.id === 'agent' && isModuleBusy('agent')"
            class="acu-v2-module-card__busy-hint"
            role="status"
          >
            <i class="fa-solid fa-spinner fa-spin" aria-hidden="true" />
            <span>{{ modulesCopy.agentBusyHint }}</span>
          </p>

          <div
            v-if="meta.id === 'deskPet' && isModuleEnabled('deskPet')"
            class="acu-v2-module-card__sub-options"
            data-desk-pet-sub-options
          >
            <div class="acu-v2-module-card__sub-row">
              <div class="acu-v2-module-card__sub-text">
                <span class="acu-v2-module-card__sub-label">
                  {{ modulesCopy.deskPetSubOption.label }}
                </span>
                <span class="acu-v2-module-card__sub-desc">
                  {{ modulesCopy.deskPetSubOption.description }}
                </span>
              </div>
              <AcuToggle
                :model-value="deskPetJokesEnabled"
                :disabled="isCorrupted || isBusy"
                data-acu-toggle-key="deskPetJokesEnabled"
                :aria-label="modulesCopy.deskPetSubOption.label"
                @update:model-value="onToggleDeskPetJokes"
              />
            </div>
          </div>

          <footer
            v-if="meta.pageId && isModuleEnabled(meta.id)"
            class="acu-v2-module-card__footer"
          >
            <AcuButton
              size="sm"
              :disabled="isBusy"
              @click="goToModulePage(meta.pageId)"
            >
              {{ modulesCopy.actions.configure }}
            </AcuButton>
          </footer>
        </article>
      </AcuPanelGrid>
    </AcuPanel>

    <AcuPanel
      :title="modulesCopy.sections.advanced.title"
      :description="modulesCopy.sections.advanced.description"
      data-module-section="advanced"
    >
      <AcuPanelGrid :columns="2" class="acu-v2-module-hub-page__cards">
        <article
          v-for="meta in advancedModules"
          :key="meta.id"
          class="acu-v2-module-card"
          :class="{
            'acu-v2-module-card--enabled': isModuleEnabled(meta.id),
            'acu-v2-module-card--locked': isCorrupted,
          }"
          :data-module-id="meta.id"
        >
          <header class="acu-v2-module-card__header">
            <div class="acu-v2-module-card__title-group">
              <h4 class="acu-v2-module-card__title">{{ meta.title }}</h4>
              <AcuBadge :variant="badgeVariant(meta)">
                {{ badgeText(meta) }}
              </AcuBadge>
            </div>
            <AcuToggle
              :model-value="isModuleEnabled(meta.id)"
              :disabled="isCorrupted || isBusy"
              :data-acu-module-toggle="meta.id"
              :aria-label="`切换${meta.title}`"
              @update:model-value="onToggleModule(meta, $event)"
            />
          </header>

          <p class="acu-v2-module-card__description">{{ meta.description }}</p>

          <footer
            v-if="meta.pageId && isModuleEnabled(meta.id)"
            class="acu-v2-module-card__footer"
          >
            <AcuButton
              size="sm"
              :disabled="isBusy"
              @click="goToModulePage(meta.pageId)"
            >
              {{ modulesCopy.actions.configure }}
            </AcuButton>
          </footer>
        </article>
      </AcuPanelGrid>
    </AcuPanel>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { IndependentModuleId_ACU } from '../../service/settings/independent-modules-service';
import { settings_ACU } from '../../service/runtime/state-manager';
import { saveSettings_ACU } from '../../service/settings/settings-service';
import { notifyNoticeSettingsChanged_ACU } from '../../shared/notice-hub';
import AcuBadge, { type AcuBadgeVariant } from '../components/_lib/AcuBadge.vue';
import AcuButton from '../components/_lib/AcuButton.vue';
import AcuInfoBanner from '../components/_lib/AcuInfoBanner.vue';
import AcuMessage from '../components/_lib/AcuMessage.vue';
import AcuPanel from '../components/_lib/AcuPanel.vue';
import AcuPanelGrid from '../components/_lib/AcuPanelGrid.vue';
import AcuToggle from '../components/_lib/AcuToggle.vue';
import { useChatChangedTick } from '../composables/useChatChangedListener';
import { modulesCopy } from '../copy/modules-copy';
import {
  INDEPENDENT_MODULE_REGISTRY,
  type IndependentModuleMeta,
} from '../modules/independent-module-registry';
import { useDialogStore } from '../stores/dialog-store';
import { useIndependentModulesStore } from '../stores/independent-modules-store';
import { useRouterStore } from '../stores/router-store';

const modulesStore = useIndependentModulesStore();
const routerStore = useRouterStore();
const dialogStore = useDialogStore();

const settingsTick = ref(0);
const confirmingModuleId = ref<IndependentModuleId_ACU | null>(null);
const localError = ref<string | null>(null);

const addonModules = computed(() =>
  INDEPENDENT_MODULE_REGISTRY.filter((item) => item.category === 'addon'),
);
const advancedModules = computed(() =>
  INDEPENDENT_MODULE_REGISTRY.filter((item) => item.category === 'advanced'),
);

const isCorrupted = computed(() => Boolean(modulesStore.corruptedError));
const isBusy = computed(() => modulesStore.busyModuleId !== null);

const visibleErrorMessage = computed(() => {
  if (localError.value) return localError.value;
  if (
    modulesStore.lastError &&
    modulesStore.lastError !== modulesStore.corruptedError
  ) {
    return modulesStore.lastError;
  }
  return null;
});

const agentMismatchReasonText = computed(() => {
  const reason = modulesStore.agentMismatch?.reason;
  if (!reason) return '';
  return modulesCopy.agentMismatchBanner.reasonLabels[reason] || reason;
});

const deskPetJokesEnabled = computed(() => {
  void settingsTick.value;
  return settings_ACU?.deskPetJokesEnabled !== false;
});

function isModuleEnabled(id: IndependentModuleId_ACU): boolean {
  return modulesStore.isEnabled(id);
}

function isModuleBusy(id: IndependentModuleId_ACU): boolean {
  return modulesStore.busyModuleId === id;
}

function isModuleMismatch(id: IndependentModuleId_ACU): boolean {
  return (
    id === 'agent' &&
    Boolean(modulesStore.agentMismatch?.mismatch) &&
    !modulesStore.isEnabled('agent')
  );
}

function badgeVariant(meta: IndependentModuleMeta): AcuBadgeVariant {
  if (isModuleBusy(meta.id)) return 'warning';
  if (isCorrupted.value) return 'danger';
  if (isModuleMismatch(meta.id)) return 'warning';
  if (isModuleEnabled(meta.id)) return 'success';
  return 'neutral';
}

function badgeText(meta: IndependentModuleMeta): string {
  if (isModuleBusy(meta.id)) return modulesCopy.status.busy;
  if (isCorrupted.value) return modulesCopy.status.corrupted;
  if (isModuleMismatch(meta.id)) return modulesCopy.status.mismatch;
  if (isModuleEnabled(meta.id)) return modulesCopy.status.enabled;
  return modulesCopy.status.disabled;
}

async function onToggleModule(
  meta: IndependentModuleMeta,
  nextEnabled: boolean,
): Promise<void> {
  if (isCorrupted.value || isBusy.value || confirmingModuleId.value !== null) return;

  if (nextEnabled && meta.requiresEnableConfirm) {
    confirmingModuleId.value = meta.id;
    try {
      const confirmed = await dialogStore.confirm({
        title: meta.confirmTitle || `开启 ${meta.title}`,
        message: meta.confirmMessage || meta.description,
        confirmLabel: modulesCopy.confirm.enableAction,
        cancelLabel: modulesCopy.confirm.cancelAction,
        confirmVariant: 'primary',
      });
      if (!confirmed) return;
    } finally {
      confirmingModuleId.value = null;
    }
  }

  localError.value = null;
  await modulesStore.setModuleEnabled(meta.id, nextEnabled);
}

function goToModulePage(pageId: string): void {
  routerStore.setActivePage(pageId);
}

function onToggleDeskPetJokes(nextEnabled: boolean): void {
  if (isCorrupted.value || isBusy.value) return;
  if (!settings_ACU) return;

  const target = settings_ACU as Record<string, unknown>;
  const hadField = Object.prototype.hasOwnProperty.call(
    target,
    'deskPetJokesEnabled',
  );
  const prevValue = target.deskPetJokesEnabled;

  localError.value = null;
  target.deskPetJokesEnabled = Boolean(nextEnabled);
  const saveResult = saveSettings_ACU();
  if (saveResult?.saved === false) {
    if (hadField) {
      target.deskPetJokesEnabled = prevValue;
    } else {
      delete target.deskPetJokesEnabled;
    }
    localError.value =
      saveResult.warning ||
      saveResult.error ||
      modulesCopy.deskPetSubOption.saveFailed;
    settingsTick.value += 1;
    return;
  }

  notifyNoticeSettingsChanged_ACU();
  settingsTick.value += 1;
}

function onResetCorrupted(): void {
  if (isBusy.value) return;
  localError.value = null;
  const res = modulesStore.resetCorrupted();
  if (!res.ok && res.error && res.error === modulesStore.corruptedError) {
    localError.value = res.error;
  }
  settingsTick.value += 1;
}

async function onEnableAgentFromMismatch(): Promise<void> {
  if (isCorrupted.value || isBusy.value) return;
  localError.value = null;
  await modulesStore.setModuleEnabled('agent', true);
}

async function onRestoreMismatchedWorldbook(): Promise<void> {
  if (isCorrupted.value || isBusy.value) return;
  localError.value = null;
  await modulesStore.restoreMismatchedAgentWorldbook();
}

onMounted(() => {
  modulesStore.refresh();
  settingsTick.value += 1;
});

watch(useChatChangedTick(), () => {
  settingsTick.value += 1;
});
</script>

<style scoped>
.acu-v2-module-hub-page {
  min-height: 100%;
  min-width: 0;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.acu-v2-module-hub-page__banner--danger {
  background: color-mix(in srgb, var(--acu-danger) 10%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--acu-danger) 28%, transparent);
}

.acu-v2-module-hub-page__banner-body {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.acu-v2-module-hub-page__banner-text {
  min-width: 0;
  flex: 1 1 280px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.acu-v2-module-hub-page__banner-title {
  color: var(--acu-text-1);
  font-size: var(--acu-font-size-body-lg, 13px);
}

.acu-v2-module-hub-page__banner-desc,
.acu-v2-module-hub-page__banner-detail {
  margin: 0;
  color: var(--acu-text-2);
  font-size: var(--acu-font-size-body, 12px);
  line-height: 1.5;
}

.acu-v2-module-hub-page__banner-detail {
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-caption, 11px);
  word-break: break-word;
}

.acu-v2-module-hub-page__banner-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  flex-shrink: 0;
}

.acu-v2-module-card {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border-radius: var(--acu-radius-sm, 6px);
  background: var(--acu-bg-2);
  border: 1px solid var(--acu-border);
  transition: border-color 0.15s ease, background 0.15s ease, opacity 0.15s ease;
}

.acu-v2-module-card--enabled {
  border-color: color-mix(in srgb, var(--acu-accent) 42%, var(--acu-border));
}

.acu-v2-module-card--mismatch {
  border-color: color-mix(in srgb, var(--acu-warning) 55%, var(--acu-border));
  background: color-mix(in srgb, var(--acu-warning) 6%, var(--acu-bg-2));
}

.acu-v2-module-card--locked {
  opacity: 0.78;
}

.acu-v2-module-card__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.acu-v2-module-card__title-group {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.acu-v2-module-card__title {
  margin: 0;
  color: var(--acu-text-1);
  font-size: var(--acu-font-size-body-lg, 13px);
  font-weight: 600;
  line-height: 1.35;
}

.acu-v2-module-card__description {
  margin: 0;
  color: var(--acu-text-2);
  font-size: var(--acu-font-size-body, 12px);
  line-height: 1.55;
}

.acu-v2-module-card__busy-hint {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--acu-warning);
  font-size: var(--acu-font-size-caption, 11px);
  line-height: 1.45;
}

.acu-v2-module-card__sub-options {
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--acu-text-3) 16%, transparent);
}

.acu-v2-module-card__sub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.acu-v2-module-card__sub-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.acu-v2-module-card__sub-label {
  color: var(--acu-text-1);
  font-size: var(--acu-font-size-body, 12px);
  font-weight: 500;
}

.acu-v2-module-card__sub-desc {
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-caption, 11px);
  line-height: 1.45;
}

.acu-v2-module-card__footer {
  margin-top: auto;
  padding-top: 4px;
  display: flex;
  justify-content: flex-end;
}

@media (max-width: 860px) {
  .acu-v2-module-hub-page {
    padding: 14px;
  }
}
</style>
