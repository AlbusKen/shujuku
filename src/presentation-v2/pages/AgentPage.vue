<template>
  <section class="acu-v2-agent-page">
    <AcuPanelGrid class="acu-v2-agent-page__grid">
      <AcuPanel title="Agent 世界书" description="管理 Agent 可用的世界书范围、条目简介（Skill）和接管开关。">
        <div
          class="acu-v2-agent-page__mode-banner"
          :data-agent-run-mode="isCollaborativeMode ? 'collaborative' : 'standalone'"
          role="status"
        >
          <span class="acu-v2-agent-page__mode-badge">
            {{ isCollaborativeMode ? '协同模式' : '独立模式' }}
          </span>
          <span class="acu-v2-agent-page__mode-desc">{{ runModeDescription }}</span>
        </div>

        <WorldbookAgentControlBar
          :agent-control="agentControl"
          @current-worldbook-changed="refreshAll"
        />

        <WorldbookSourcePicker
          :source="agentControl.worldbookScope.value.source"
          :selected-names="agentControl.worldbookScope.value.manualSelection"
          :names="worldbook.names.value"
          :status="worldbook.status.value"
          :error="worldbook.error.value"
          @retry="worldbook.refresh()"
          @update:source="onScopeSourceChange"
          @toggle-book="onScopeBookToggle"
        />
        <p class="acu-v2-agent-page__hint">当前范围: <strong>{{ currentScopeLabel }}</strong></p>

        <WorldbookEntryToolbar
          :filter="entryFilter"
          :show-entry-selection-controls="false"
          :show-skillify-controls="true"
          @update:filter="entryFilter = $event"
          @skillify-select-all="entries.selectAllForSkillify()"
          @skillify-deselect-all="entries.deselectAllForSkillify()"
          @skillify-selected="onSkillifySelected"
        />
        <WorldbookEntryList
          :groups="entries.groups.value"
          :filter="entryFilter"
          :loading="entries.status.value === 'loading'"
          :status="entries.status.value"
          :error="entries.error.value"
          :empty-text="entryEmptyText"
          :show-entry-toggle="false"
          @toggle-skillify="(bookName: string, uid: number, checked: boolean) => entries.toggleSkillifyEntry(bookName, uid, checked)"
          @toggle-group="entries.toggleGroupExpanded($event)"
          @save-skill="onSaveSkill"
          @delete-skill="onDeleteSkill"
        />
      </AcuPanel>
      <div class="acu-v2-agent-page__spacer" aria-hidden="true"></div>
    </AcuPanelGrid>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import AcuPanel from '../components/_lib/AcuPanel.vue';
import AcuPanelGrid from '../components/_lib/AcuPanelGrid.vue';
import WorldbookAgentControlBar from '../components/WorldbookAgentControlBar.vue';
import WorldbookEntryList from '../components/WorldbookEntryList.vue';
import WorldbookEntryToolbar from '../components/WorldbookEntryToolbar.vue';
import WorldbookSourcePicker from '../components/WorldbookSourcePicker.vue';
import { useAgentWorldbookEntries } from '../composables/useAgentWorldbookEntries';
import { useChatChangedTick } from '../composables/useChatChangedListener';
import { usePlotWorldbookAgentControl } from '../composables/usePlotWorldbookAgentControl';
import { useWorldbookSelector } from '../composables/useWorldbookSelector';
import { FILL_MODE_INTROS } from '../copy/fill-mode-copy';
import { useFormFillModeStore } from '../stores/form-fill-mode-store';
import { useToastStore } from '../stores/toast-store';

type WorldbookSource = 'character' | 'manual';
type WorldbookSkillDraft = { description: string; triggerWhen: string };

const worldbook = useWorldbookSelector();
const agentControl = usePlotWorldbookAgentControl();
const fillModeStore = useFormFillModeStore();
const toast = useToastStore();

const isCollaborativeMode = computed(() => (
  fillModeStore.selectedMode === 'llm' || fillModeStore.selectedMode === 'crossfire'
));
const currentFillModeLabel = computed(() => (
  FILL_MODE_INTROS[fillModeStore.selectedMode]?.label || fillModeStore.selectedMode
));
const runModeDescription = computed(() => (
  isCollaborativeMode.value
    ? `当前填表模式「${currentFillModeLabel.value}」支持与剧情推进协同运行（单轮仅执行一次决策）；若剧情推进关闭则自动以独立模式运行。`
    : `当前填表模式「${currentFillModeLabel.value}」下 Agent 世界书以独立模式运行，发送前单独筛选世界书绿灯，不影响数据库纪要条目。`
));
const entries = useAgentWorldbookEntries({
  onSkillMetaChanged: agentControl.syncAgentWorldbookTakeoverAfterSkillChange,
});
const entryFilter = ref('');
const entryEmptyText = ref('当前 Agent 世界书范围内无可 Skill 化的条目。');

const currentScopeLabel = computed(() => {
  if (agentControl.worldbookScope.value.source === 'character') {
    return worldbook.charPrimary.value ? `角色卡所有世界书 · 主册 ${worldbook.charPrimary.value}` : '角色卡所有世界书';
  }
  const names = agentControl.worldbookScope.value.manualSelection;
  return names.length > 0 ? names.join('、') : '（未选择）';
});

async function refreshEntries(): Promise<void> {
  const names = await entries.loadEntries();
  if (names === null) return; // 本次加载已被更新的调用取代，状态归新调用管
  entryEmptyText.value = names.length === 0
    ? (agentControl.worldbookScope.value.source === 'manual' ? '尚未选择 Agent 世界书。' : '未解析到角色卡世界书。')
    : '当前 Agent 世界书范围内无可 Skill 化的条目。';
}

async function refreshAll(): Promise<void> {
  fillModeStore.refresh();
  await agentControl.refresh();
  await worldbook.refresh();
  await refreshEntries();
}

async function onScopeSourceChange(source: WorldbookSource): Promise<void> {
  if (await agentControl.setWorldbookScope(source)) await refreshEntries();
}

async function onScopeBookToggle(name: string, checked: boolean): Promise<void> {
  if (await agentControl.toggleWorldbookScopeBook(name, checked)) await refreshEntries();
}

async function onSkillifySelected(): Promise<void> {
  if (await agentControl.skillifySelected(entries.getSelectedSkillifyEntries())) await refreshEntries();
}

async function onSaveSkill(bookName: string, uid: number, draft: WorldbookSkillDraft): Promise<void> {
  try {
    await entries.saveEntrySkillMeta(bookName, uid, draft, 'manual');
  } catch (cause: any) {
    toast.error(`保存 Skill 失败：${cause?.message || '未知错误'}`, { muteable: false });
    return;
  }
  await refreshEntries();
}

async function onDeleteSkill(bookName: string, uid: number): Promise<void> {
  try {
    await entries.deleteEntrySkillMeta(bookName, uid);
  } catch (cause: any) {
    toast.error(`删除 Skill 失败：${cause?.message || '未知错误'}`, { muteable: false });
    return;
  }
  await refreshEntries();
}

onMounted(() => { void refreshAll(); });
watch(useChatChangedTick(), () => { void refreshAll(); });
</script>

<style scoped>
.acu-v2-agent-page { min-height: 100%; min-width: 0; padding: 20px; display: flex; flex-direction: column; gap: 18px; }
.acu-v2-agent-page__mode-banner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
  padding: 8px 10px;
  border: 1px solid var(--acu-border);
  border-radius: var(--acu-radius-sm, 6px);
  background: var(--acu-surface-muted, rgba(127, 127, 127, 0.06));
  font-size: var(--acu-font-size-caption, 11px);
  color: var(--acu-text-2, var(--acu-text-3));
}
.acu-v2-agent-page__mode-badge {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--acu-accent-soft, rgba(99, 102, 241, 0.14));
  color: var(--acu-accent, var(--acu-text-1));
  font-weight: 600;
}
.acu-v2-agent-page__mode-desc { min-width: 0; line-height: 1.45; }
.acu-v2-agent-page__hint { margin: 12px 0 0; color: var(--acu-text-3); font-size: var(--acu-font-size-caption, 11px); }
.acu-v2-agent-page__hint strong { color: var(--acu-text-1); font-weight: 500; }
@media (max-width: 860px) { .acu-v2-agent-page { padding: 14px; } }
</style>
