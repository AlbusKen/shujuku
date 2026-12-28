<template>
  <section class="acu-v2-sql-console-page">
    <AcuPanelGrid class="acu-v2-sql-console-page__grid" :columns="1">
      <AcuPanel
        id="sql-console-storage-panel"
        class="acu-v2-sql-console-page__storage-panel"
        :title="dashboardCopy.storage.sectionLabel"
        :description="dashboardCopy.storage.description"
      >
        <DashboardStorageModeSection
          :model-value="sqlFlow.storageMode.value"
          :options="sqlFlow.storageOptions"
          :hide-header="true"
          :disabled="!!sqlFlow.busyAction.value"
          @update:model-value="handleStorageModeChange"
        />
        <AcuMessage
          v-if="sqlFlow.storageMessage.value"
          :kind="sqlFlow.storageMessage.value.kind"
        >
          {{ sqlFlow.storageMessage.value.text }}
        </AcuMessage>
      </AcuPanel>

      <AcuPanel
        id="sql-console-panel"
        class="acu-v2-sql-console-page__sql-panel"
        :title="advancedToolsCopy.panels.sql.title"
        :description="advancedToolsCopy.panels.sql.description"
      >
        <template #actions>
          <AcuBadge :variant="sqlFlow.isSqliteAvailable.value ? 'success' : 'warning'">
            {{ sqlFlow.isSqliteAvailable.value ? 'SQLite 模式' : 'SQL 不可用' }}
          </AcuBadge>
        </template>

        <div class="acu-v2-sql-console-page__quick-actions" aria-label="SQL 快捷操作">
          <AcuButton size="sm" :disabled="!!sqlFlow.busyAction.value" @click="sqlFlow.showTables">
            <i class="fa-solid fa-list"></i>
            查看所有表
          </AcuButton>
          <AcuButton size="sm" :disabled="!!sqlFlow.busyAction.value" @click="sqlFlow.showSchema">
            <i class="fa-solid fa-sitemap"></i>
            查看表结构
          </AcuButton>
        </div>

        <AcuFormRow label="SQL 语句" hint="按 Ctrl / Command + Enter 执行；多条写入语句在同一事务中原子执行，任一失败会整体回滚。">
          <AcuTextarea
            :model-value="sqlFlow.sqlText.value"
            :rows="10"
            placeholder="SELECT * FROM 表名;&#10;&#10;UPDATE 表名 SET 列名 = '新值' WHERE row_id = 1;"
            class="acu-v2-sql-console-page__sql-textarea"
            aria-label="SQL 语句"
            @update:model-value="sqlFlow.sqlText.value = $event"
            @keydown="onSqlEditorKeydown"
          />
        </AcuFormRow>

        <div class="acu-v2-sql-console-page__sql-actions">
          <AcuButton
            variant="primary"
            :loading="sqlFlow.busyAction.value === 'execute'"
            :disabled="!sqlFlow.hasSqlText.value || !!sqlFlow.busyAction.value"
            @click="sqlFlow.executeCurrent"
          >
            <i class="fa-solid fa-play"></i>
            执行
          </AcuButton>
          <AcuButton :disabled="!sqlFlow.hasSqlText.value || !!sqlFlow.busyAction.value" @click="sqlFlow.clearSql">
            <i class="fa-solid fa-eraser"></i>
            清空
          </AcuButton>
          <span class="acu-v2-sql-console-page__sql-status" :class="`acu-v2-sql-console-page__sql-status--${sqlFlow.statusKind.value}`">
            {{ sqlFlow.statusLabel.value }}
          </span>
        </div>

        <section class="acu-v2-sql-console-page__sql-result-section" aria-label="SQL 执行结果">
          <h4 class="acu-v2-sql-console-page__section-title">结果</h4>
          <div v-if="sqlFlow.result.value.kind === 'idle'" class="acu-v2-sql-console-page__empty">
            执行 SQL 后结果会显示在这里
          </div>

          <AcuMessage v-else-if="sqlFlow.result.value.kind === 'mutation'" kind="success">
            执行成功，{{ sqlFlow.result.value.changes }} 行受影响，耗时 {{ sqlFlow.result.value.elapsedMs }}ms。
          </AcuMessage>

          <pre v-else-if="sqlFlow.result.value.kind === 'error'" class="acu-v2-sql-console-page__sql-error">{{ sqlFlow.result.value.error }}</pre>

          <template v-else>
            <div class="acu-v2-sql-console-page__sql-table-wrap">
              <table class="acu-v2-sql-console-page__sql-result-table">
                <thead>
                  <tr>
                    <th v-for="column in sqlFlow.result.value.columns" :key="column">{{ column }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="!sqlFlow.result.value.values.length">
                    <td :colspan="Math.max(sqlFlow.result.value.columns.length, 1)" class="acu-v2-sql-console-page__empty-cell">
                      查询成功，没有返回行
                    </td>
                  </tr>
                  <tr v-for="(row, rowIndex) in sqlFlow.result.value.values" :key="rowIndex">
                    <td v-for="(cell, cellIndex) in row" :key="cellIndex" :class="{ 'acu-v2-sql-console-page__cell-null': cell === null }">
                      {{ formatSqlCell(cell) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p class="acu-v2-sql-console-page__sql-result-meta">
              {{ sqlFlow.result.value.rowCount }} 行 · {{ sqlFlow.result.value.elapsedMs }}ms
            </p>
          </template>
        </section>

        <section class="acu-v2-sql-console-page__sql-history-section" aria-label="SQL 执行历史">
          <h4 class="acu-v2-sql-console-page__section-title">执行历史</h4>
          <div v-if="!sqlFlow.history.value.length" class="acu-v2-sql-console-page__empty acu-v2-sql-console-page__empty--compact">
            暂无执行历史
          </div>
          <div v-else class="acu-v2-sql-console-page__sql-history-list">
            <AcuButton
              v-for="(item, index) in sqlFlow.history.value"
              :key="`${item.timestamp}-${index}`"
              class="acu-v2-sql-console-page__sql-history-item"
              :class="item.success ? 'acu-v2-sql-console-page__sql-history-item--success' : 'acu-v2-sql-console-page__sql-history-item--failure'"
              title="填入编辑器"
              @click="sqlFlow.useHistoryItem(item)"
            >
              <div class="acu-v2-sql-console-page__history-meta">
                <span class="acu-v2-sql-console-page__history-time">{{ formatTime(item.timestamp) }}</span>
                <AcuBadge :variant="item.success ? 'success' : 'danger'">
                  {{ item.success ? '成功' : '失败' }}
                </AcuBadge>
              </div>
              <code class="acu-v2-sql-console-page__history-sql">{{ item.sql }}</code>
            </AcuButton>
          </div>
        </section>
      </AcuPanel>
    </AcuPanelGrid>
  </section>
</template>

<script setup lang="ts">
import { onMounted, watch } from 'vue';
import AcuBadge from '../components/_lib/AcuBadge.vue';
import AcuButton from '../components/_lib/AcuButton.vue';
import AcuFormRow from '../components/_lib/AcuFormRow.vue';
import AcuMessage from '../components/_lib/AcuMessage.vue';
import AcuPanel from '../components/_lib/AcuPanel.vue';
import AcuPanelGrid from '../components/_lib/AcuPanelGrid.vue';
import AcuTextarea from '../components/_lib/AcuTextarea.vue';
import DashboardStorageModeSection from '../components/DashboardStorageModeSection.vue';
import { useChatChangedTick } from '../composables/useChatChangedListener';
import { useSqlConsole } from '../composables/useSqlConsole';
import { advancedToolsCopy } from '../copy/advanced-tools-copy';
import { dashboardCopy } from '../copy/dashboard-copy';

// 关闭 sql-console 模块时仅隐藏本页，绝不在卸载或任何生命周期里自动切回原生 JSON。
const sqlFlow = useSqlConsole();

async function handleStorageModeChange(value: string): Promise<void> {
  await sqlFlow.setStorageMode(value);
}

function onSqlEditorKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    void sqlFlow.executeCurrent();
  }
}

function formatTime(timestamp: number): string {
  const time = new Date(timestamp).toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return `${time}.${String(timestamp % 1000).padStart(3, '0')}`;
}

function formatSqlCell(value: string | number | Uint8Array | null): string {
  if (value === null) return 'NULL';
  if (value instanceof Uint8Array) return `BLOB(${value.byteLength})`;
  return String(value);
}

onMounted(sqlFlow.refresh);
watch(useChatChangedTick(), sqlFlow.refresh);
</script>

<style scoped>
.acu-v2-sql-console-page {
  min-height: 100%;
  min-width: 0;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.acu-v2-sql-console-page__storage-panel,
.acu-v2-sql-console-page__sql-panel {
  min-width: 0;
}

.acu-v2-sql-console-page__quick-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.acu-v2-sql-console-page__sql-textarea {
  font-family: var(--acu-font-mono);
  min-height: 210px;
  white-space: pre;
}

.acu-v2-sql-console-page__sql-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
  padding-top: 12px;
  margin-top: 4px;
}

.acu-v2-sql-console-page__sql-status {
  margin-left: auto;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-body, 12px);
  line-height: 1.5;
}

.acu-v2-sql-console-page__sql-status--success {
  color: var(--acu-success);
}

.acu-v2-sql-console-page__sql-status--warning {
  color: var(--acu-warning);
}

.acu-v2-sql-console-page__sql-status--error {
  color: var(--acu-danger);
}

.acu-v2-sql-console-page__sql-result-section,
.acu-v2-sql-console-page__sql-history-section {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.acu-v2-sql-console-page__sql-history-section {
  padding-top: 12px;
  border-top: 1px solid color-mix(in srgb, var(--acu-text-3) 14%, transparent);
}

.acu-v2-sql-console-page__section-title {
  margin: 0;
  color: var(--acu-text-1);
  font-size: var(--acu-font-size-body-lg, 13px);
  font-weight: 600;
  line-height: 1.35;
}

.acu-v2-sql-console-page__empty {
  min-height: 96px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-body, 12px);
  text-align: center;
  border: 0;
  border-top: 1px solid color-mix(in srgb, var(--acu-text-3) 14%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--acu-text-3) 14%, transparent);
  border-radius: 0;
  background: transparent;
}

.acu-v2-sql-console-page__empty--compact {
  min-height: 72px;
}

.acu-v2-sql-console-page__sql-table-wrap {
  max-height: 330px;
  overflow: auto;
  border: 1px solid color-mix(in srgb, var(--acu-text-3) 14%, transparent);
  border-radius: var(--acu-radius-sm);
  background: transparent;
}

.acu-v2-sql-console-page__sql-result-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--acu-font-mono);
  font-size: var(--acu-font-size-body, 12px);
}

.acu-v2-sql-console-page__sql-result-table th,
.acu-v2-sql-console-page__sql-result-table td {
  max-width: 300px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--acu-border-2);
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.acu-v2-sql-console-page__sql-result-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--acu-bg-1);
  color: var(--acu-text-1);
  font-weight: 600;
}

.acu-v2-sql-console-page__sql-result-table tbody tr:nth-child(even) {
  background: color-mix(in srgb, var(--acu-text-3) 5%, transparent);
}

.acu-v2-sql-console-page__cell-null,
.acu-v2-sql-console-page__empty-cell {
  color: var(--acu-text-3);
  font-style: italic;
}

.acu-v2-sql-console-page__sql-result-meta {
  margin: 0;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-body, 12px);
  text-align: right;
}

.acu-v2-sql-console-page__sql-error {
  margin: 0;
  min-height: 96px;
  padding: 12px;
  border: 0;
  border-radius: var(--acu-radius-sm);
  background: color-mix(in srgb, var(--acu-danger) 8%, transparent);
  color: var(--acu-danger);
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--acu-font-mono);
  font-size: var(--acu-font-size-body, 12px);
  line-height: 1.55;
}

.acu-v2-sql-console-page__sql-history-list {
  max-height: 230px;
  overflow: auto;
  border: 1px solid color-mix(in srgb, var(--acu-text-3) 14%, transparent);
  border-radius: var(--acu-radius-sm);
  background: transparent;
}

.acu-v2-sql-console-page__sql-history-item {
  min-width: 0;
  display: grid;
  gap: 8px;
  align-items: baseline;
  padding: 7px 10px;
  border-bottom: 1px solid var(--acu-border-2);
  font-size: var(--acu-font-size-body, 12px);
  line-height: 1.55;
}

.acu-v2-sql-console-page__sql-history-item.acu-btn {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  padding-block: 9px;
  border: 0;
  border-bottom: 1px solid var(--acu-border-2);
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
  text-align: left;
  transition: background 0.15s ease, box-shadow 0.15s ease;
}

.acu-v2-sql-console-page__sql-history-item:last-child {
  border-bottom: 0;
}

.acu-v2-sql-console-page__sql-history-item--failure {
  background: color-mix(in srgb, var(--acu-danger) 7%, transparent);
}

.acu-v2-sql-console-page__sql-history-item.acu-btn:hover {
  background: linear-gradient(var(--acu-hover-overlay), var(--acu-hover-overlay)), transparent;
}

.acu-v2-sql-console-page__sql-history-item.acu-btn:focus-visible {
  background: linear-gradient(var(--acu-hover-overlay), var(--acu-hover-overlay)), transparent;
  box-shadow: inset 0 0 0 2px var(--acu-accent-glow);
  outline: none;
}

.acu-v2-sql-console-page__history-meta {
  min-width: 0;
  display: flex;
  flex-wrap: nowrap;
  gap: 6px 8px;
  align-items: center;
}

.acu-v2-sql-console-page__history-time,
.acu-v2-sql-console-page__history-sql {
  min-width: 0;
  font-family: var(--acu-font-mono);
}

.acu-v2-sql-console-page__history-time {
  color: var(--acu-text-3);
  white-space: nowrap;
}

.acu-v2-sql-console-page__history-sql {
  display: block;
  width: 100%;
  margin: 0;
  color: var(--acu-text-1);
  white-space: pre-wrap;
  word-break: break-word;
  background: transparent;
}

@media (max-width: 1080px) {
  .acu-v2-sql-console-page {
    padding: 14px;
  }

  .acu-v2-sql-console-page__sql-actions {
    justify-content: stretch;
  }

  .acu-v2-sql-console-page__sql-status {
    width: 100%;
    margin-left: 0;
    text-align: right;
  }

  .acu-v2-sql-console-page__sql-history-item {
    padding-inline: 9px;
  }
}
</style>
