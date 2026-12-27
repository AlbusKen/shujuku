<template>
  <section class="acu-v2-data-mgmt-page">
    <AcuMessage v-if="flow.message.value" :kind="flow.message.value.kind">
      {{ flow.message.value.text }}
    </AcuMessage>

    <AcuPanel
      data-testid="visualizer-entry-panel"
      class="acu-v2-data-mgmt-page__visualizer-panel"
      :title="dataMgmtCopy.panels.visualizer.title"
      :description="dataMgmtCopy.panels.visualizer.description"
    >
      <div class="acu-v2-data-mgmt-page__visualizer-actions">
        <AcuButton
          variant="primary"
          data-testid="open-visualizer-btn"
          :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value || openingVisualizer"
          :loading="openingVisualizer"
          @click="onOpenVisualizer"
        >
          <i class="fa-solid fa-table"></i>
          {{ dataMgmtCopy.panels.visualizer.actionLabel }}
        </AcuButton>
      </div>
    </AcuPanel>

    <AcuPanelGrid class="acu-v2-data-mgmt-page__layout">
      <div class="acu-v2-data-mgmt-page__panel-stack">
        <AcuPanel
          v-if="flow.profileRecoveryCodes.value.length > 0"
          data-testid="profile-recovery-panel"
          title="配置档找回"
          description="检测到全局配置索引缺失，但本地仍保留已有配置档。请选择一个配置档恢复，恢复后即可解除设置写入保护。"
        >
          <div class="acu-v2-data-mgmt-page__form-stack">
            <div
              v-for="code in flow.profileRecoveryCodes.value"
              :key="code || '__default__'"
              class="acu-v2-data-mgmt-page__history-item"
            >
              <span class="acu-v2-data-mgmt-page__history-code">{{ code || '默认配置档' }}</span>
              <AcuButton
                size="sm"
                variant="primary"
                :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value"
                :loading="flow.busyAction.value === 'recover-profile'"
                @click="onRecoverProfileCode(code)"
              >
                切换并恢复
              </AcuButton>
            </div>
          </div>
        </AcuPanel>

        <AcuPanel v-if="SHOW_LEGACY_DATA_MGMT_UI"
          :title="dataMgmtCopy.panels.isolation.title"
          :description="dataMgmtCopy.panels.isolation.description"
        >
          <div class="acu-v2-data-mgmt-page__form-stack">
            <AcuFormRow label="标识代码" :hint="isolationCodeHint">
              <AcuInput
                :model-value="flow.isolationCode.value"
                type="text"
                placeholder="输入标识代码"
                @update:model-value="flow.isolationCode.value = String($event)"
              />
            </AcuFormRow>

            <AcuDisclosureGroup
              class="acu-v2-data-mgmt-page__history"
              label="历史标识"
              :meta="historyMetaLabel"
              :expanded="historyExpanded"
              body-id="acu-data-isolation-history"
              body-mode="if"
              @toggle="historyExpanded = !historyExpanded"
            >
              <div
                v-if="flow.isolationHistory.value.length"
                class="acu-v2-data-mgmt-page__history-list"
              >
                <div
                  v-for="code in flow.isolationHistory.value"
                  :key="code"
                  class="acu-v2-data-mgmt-page__history-item"
                >
                  <AcuButton
                    class="acu-v2-data-mgmt-page__history-fill"
                    size="sm"
                    :title="`填入历史标识：${code}`"
                    :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value"
                    @click="selectHistory(code)"
                  >
                    <span class="acu-v2-data-mgmt-page__history-code">{{
                      code
                    }}</span>
                    <span
                      v-if="code === flow.currentIsolationLabel.value"
                      class="acu-v2-data-mgmt-page__history-current"
                    >
                      当前
                    </span>
                  </AcuButton>
                  <AcuIconButton
                    icon="fa-solid fa-trash-can"
                    variant="danger"
                    :title="`删除历史标识：${code}`"
                    :aria-label="`删除历史标识：${code}`"
                    :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value"
                    @click="onRemoveHistory(code)"
                  />
                </div>
              </div>
              <p v-else class="acu-v2-data-mgmt-page__history-empty">
                暂无历史标识。
              </p>
            </AcuDisclosureGroup>
          </div>

          <div class="acu-v2-data-mgmt-page__actions">
            <AcuButton
              :disabled="runtimeDiagnostic.busy.value"
              :loading="flow.busyAction.value === 'delete-isolation-entries'"
              @click="onDeleteCurrentIsolationEntries"
            >
              删除当前标识注入条目
            </AcuButton>
            <AcuButton
              variant="primary"
              :disabled="runtimeDiagnostic.busy.value"
              :loading="flow.busyAction.value === 'apply-isolation'"
              @click="onApplyIsolation"
            >
              保存并应用
            </AcuButton>
          </div>
        </AcuPanel>

        <AcuPanel
          :title="dataMgmtCopy.panels.backup.title"
          :description="dataMgmtCopy.panels.backup.description"
        >
          <div v-if="SHOW_LEGACY_DATA_MGMT_UI" class="acu-v2-data-mgmt-page__command-grid">
            <AcuFileButton
              variant="primary"
              block
              accept=".json,application/json"
              :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value"
              @file="flow.importCombinedSettings"
            >
              <i class="fa-solid fa-download"></i>
              合并导入（模板+指令）
            </AcuFileButton>
            <AcuButton
              block
              :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value"
              @click="flow.exportCombinedSettings"
            >
              <i class="fa-solid fa-upload"></i>
              合并导出（模板+指令）
            </AcuButton>
            <AcuButton
              block
              :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value"
              @click="flow.exportJsonData"
            >
              <i class="fa-solid fa-upload"></i>
              特殊导出
            </AcuButton>
            <AcuButton
              block
              :disabled="runtimeDiagnostic.busy.value"
              :loading="flow.busyAction.value === 'override-latest'"
              @click="onOverrideLatestLayer"
            >
              模板覆盖最新层数据
            </AcuButton>
          </div>
          <section class="acu-v2-data-mgmt-page__checkpoint-section" aria-labelledby="acu-checkpoint-title">
            <h3 id="acu-checkpoint-title" class="acu-v2-data-mgmt-page__section-title">当前聊天 Checkpoint</h3>
            <p class="acu-v2-data-mgmt-page__section-description">
              导出当前聊天的表格、模板和指导表。导入会清空当前聊天所有楼层的本地表格数据，在最新 AI 楼层重建并切换为文件里的模板；全局模板和聊天正文不变。
            </p>
            <div class="acu-v2-data-mgmt-page__checkpoint-actions">
              <AcuButton block :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value" @click="flow.exportTableCheckpoint">
                导出 Checkpoint
              </AcuButton>
              <AcuFileButton
                block
                accept=".json,application/json"
                :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value"
                @file="onImportTableCheckpoint"
              >
                导入 Checkpoint
              </AcuFileButton>
            </div>
          </section>
          <section
            v-if="flow.mixedStorageDecision.value"
            class="acu-v2-data-mgmt-page__checkpoint-section"
            aria-labelledby="acu-mixed-storage-title"
          >
            <h3 id="acu-mixed-storage-title" class="acu-v2-data-mgmt-page__section-title">混合存储决议</h3>
            <p class="acu-v2-data-mgmt-page__section-description">
              当前聊天同时存在旧版与新版数据。决议：<span :title="flow.mixedStorageDecision.value.kind">{{ formatMixedStorageDecisionKind(flow.mixedStorageDecision.value.kind) }}</span>。
              <template v-if="flow.mixedStorageDecision.value.diagnosticCodes.length">
                诊断：<span :title="flow.mixedStorageDecision.value.diagnosticCodes.join(', ')">{{ formatMixedStorageDiagnosticCodes(flow.mixedStorageDecision.value.diagnosticCodes).join('、') }}</span>。
              </template>
              <template v-if="flow.mixedStorageDecision.value.anchorStatus || flow.mixedStorageDecision.value.replayStatus">
                锚点：<span :title="flow.mixedStorageDecision.value.anchorStatus">{{ formatMixedStorageAnchorStatus(flow.mixedStorageDecision.value.anchorStatus) }}</span>；回放：<span :title="flow.mixedStorageDecision.value.replayStatus">{{ formatMixedStorageReplayStatus(flow.mixedStorageDecision.value.replayStatus) }}</span>；
                静态表数：{{ flow.mixedStorageDecision.value.staticSheetKeyCount }}。
              </template>
              建议先各自导出备份，再按当前方案确认提交。
            </p>
            <div class="acu-v2-data-mgmt-page__checkpoint-actions">
              <AcuButton block :disabled="runtimeDiagnostic.busy.value" :loading="flow.busyAction.value === 'export-mixed-storage-snapshots'" @click="flow.exportMixedStorageSnapshots">
                导出 legacy/V2 快照
              </AcuButton>
              <AcuButton
                v-if="flow.mixedStorageDecision.value.allowedActions.includes('keep_v2')"
                block
                :disabled="runtimeDiagnostic.busy.value"
                :loading="flow.busyAction.value === 'commit-mixed-storage-keep_v2'"
                @click="onCommitMixedStorageDecision('keep_v2')"
              >
                保留 V2 并清理 legacy
              </AcuButton>
              <AcuButton
                v-if="flow.mixedStorageDecision.value.allowedActions.includes('commit_merge_candidate')"
                block
                :disabled="runtimeDiagnostic.busy.value"
                :loading="flow.busyAction.value === 'commit-mixed-storage-commit_merge_candidate'"
                @click="onCommitMixedStorageDecision('commit_merge_candidate')"
              >
                提交受限合并候选
              </AcuButton>
            </div>
          </section>
          <section
            v-if="flow.v2RecoverySummary.value"
            class="acu-v2-data-mgmt-page__checkpoint-section"
            aria-labelledby="acu-v2-recovery-title"
          >
            <h3 id="acu-v2-recovery-title" class="acu-v2-data-mgmt-page__section-title">V2 数据恢复诊断</h3>
            <p class="acu-v2-data-mgmt-page__section-description">
              {{ flow.v2RecoverySummary.value.message }}
              恢复仅使用系统校验锁定的候选，不会从页面读取或提交可编辑表格数据。
            </p>
            <div class="acu-v2-data-mgmt-page__checkpoint-actions">
              <AcuButton block :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value" @click="flow.exportV2RecoveryBackups">
                导出原始数据帧备份
              </AcuButton>
              <AcuButton
                v-if="flow.v2RecoverySummary.value.status === 'recoverable_repaired_checkpoint' || flow.v2RecoverySummary.value.status === 'recoverable_temporary_sheet_anchor' || flow.v2RecoverySummary.value.status === 'recoverable_redundant_full_checkpoint' || flow.v2RecoverySummary.value.status === 'recoverable_from_recovery_backup'"
                block
                variant="danger"
                :disabled="runtimeDiagnostic.busy.value"
                :loading="flow.busyAction.value === 'commit-v2-recovery'"
                @click="onCommitV2Recovery('checkpoint')"
              >
                应用 Checkpoint 修复/收敛
              </AcuButton>
              <AcuButton
                v-if="flow.v2RecoverySummary.value.status === 'recoverable_orphan_data_replace'"
                block
                variant="danger"
                :disabled="runtimeDiagnostic.busy.value"
                :loading="flow.busyAction.value === 'commit-v2-recovery'"
                @click="onCommitV2Recovery('orphan-data-replace')"
              >
                确认无锚点 data_replace 恢复
              </AcuButton>
              <AcuButton
                v-if="flow.v2RecoverySummary.value.status === 'recoverable_compat_tolerant_replay' && flow.v2RecoverySummary.value.planId"
                block
                variant="danger"
                :disabled="runtimeDiagnostic.busy.value"
                :loading="flow.busyAction.value === 'commit-v2-recovery'"
                @click="onCommitV2Recovery('compat-fixation')"
              >
                {{ flow.v2RecoverySummary.value.requiresConfirmation ? '确认身份归并并固化兼容回放为过渡根' : '固化兼容回放为过渡根' }}
              </AcuButton>
            </div>
          </section>
          <section
            v-if="flow.v2IsolationDiagnostics.value.length"
            class="acu-v2-data-mgmt-page__checkpoint-section"
            aria-labelledby="acu-v2-isolation-diagnostics-title"
          >
            <h3 id="acu-v2-isolation-diagnostics-title" class="acu-v2-data-mgmt-page__section-title">V2 隔离域恢复诊断</h3>
            <div class="acu-v2-data-mgmt-page__form-stack">
              <div v-for="diagnostic in flow.v2IsolationDiagnostics.value" :key="diagnostic.isolationKey" class="acu-v2-data-mgmt-page__history-item">
                <strong>{{ diagnostic.isolationKey || '默认隔离域' }}</strong>
                <p>{{ diagnostic.message }}</p>
                <template v-if="!diagnostic.isCurrentIsolation">
                  <p>当前恢复提交不会跨隔离域执行；可先切换到该隔离域并重新诊断。</p>
                  <AcuButton
                    size="sm"
                    variant="primary"
                    data-testid="switch-isolation-diagnose-btn"
                    :disabled="!!flow.busyAction.value || runtimeDiagnostic.busy.value"
                    :loading="flow.busyAction.value === 'switch-and-prepare-v2-recovery'"
                    @click="onSwitchIsolationAndDiagnose(diagnostic.isolationKey)"
                  >
                    切换到该隔离域并诊断
                  </AcuButton>
                </template>
                <p v-else-if="diagnostic.status.startsWith('recoverable_')">当前隔离域存在可恢复候选，请点击下方「诊断 V2 数据恢复」生成可提交计划。</p>
              </div>
            </div>
          </section>
          <section
            v-if="SHOW_LEGACY_DATA_MGMT_UI"
            class="acu-v2-data-mgmt-page__checkpoint-section acu-v2-data-mgmt-page__sqlite-runtime-section"
            aria-labelledby="acu-sqlite-runtime-title"
          >
            <h3 id="acu-sqlite-runtime-title" class="acu-v2-data-mgmt-page__section-title">
              {{ dataMgmtCopy.panels.backup.sqliteRuntime.title }}
            </h3>
            <p class="acu-v2-data-mgmt-page__meta">{{ dataMgmtCopy.panels.backup.sqliteRuntime.description }}</p>
            <dl class="acu-v2-data-mgmt-page__runtime-health" data-testid="sqlite-runtime-health">
              <div><dt>{{ dataMgmtCopy.panels.backup.sqliteRuntime.healthSnapshot.status }}</dt><dd :title="runtimeDiagnostic.health.value.status">{{ formatSqliteRuntimeStatus(runtimeDiagnostic.health.value.status) }}</dd></div>
              <div><dt>{{ dataMgmtCopy.panels.backup.sqliteRuntime.healthSnapshot.expectedMode }}</dt><dd :title="runtimeDiagnostic.health.value.expectedMode">{{ formatStorageModeLabel(runtimeDiagnostic.health.value.expectedMode) }}</dd></div>
              <div><dt>{{ dataMgmtCopy.panels.backup.sqliteRuntime.healthSnapshot.activeMode }}</dt><dd :title="runtimeDiagnostic.health.value.activeMode || undefined">{{ runtimeDiagnostic.health.value.activeMode ? formatStorageModeLabel(runtimeDiagnostic.health.value.activeMode) : dataMgmtCopy.panels.backup.sqliteRuntime.healthSnapshot.unavailable }}</dd></div>
              <div><dt>{{ dataMgmtCopy.panels.backup.sqliteRuntime.healthSnapshot.source }}</dt><dd :title="runtimeDiagnostic.health.value.source">{{ runtimeDiagnostic.health.value.source ? formatSqliteRuntimeSource(runtimeDiagnostic.health.value.source) : dataMgmtCopy.panels.backup.sqliteRuntime.healthSnapshot.unavailable }}</dd></div>
              <div><dt>{{ dataMgmtCopy.panels.backup.sqliteRuntime.healthSnapshot.loadToken }}</dt><dd>{{ runtimeDiagnostic.health.value.loadToken }}</dd></div>
              <div><dt>{{ dataMgmtCopy.panels.backup.sqliteRuntime.healthSnapshot.failureCode }}</dt><dd :title="runtimeDiagnostic.health.value.failureCode">{{ runtimeDiagnostic.health.value.failureCode ? formatSqliteRuntimeFailureCode(runtimeDiagnostic.health.value.failureCode) : dataMgmtCopy.panels.backup.sqliteRuntime.healthSnapshot.unavailable }}</dd></div>
            </dl>
            <div v-if="runtimeDiagnostic.isVisible.value" class="acu-v2-data-mgmt-page__checkpoint-actions">
              <AcuButton
                block
                variant="primary"
                :disabled="!!flow.busyAction.value"
                :loading="runtimeDiagnostic.busy.value"
                @click="onReloadSqliteRuntime"
              >
                {{ dataMgmtCopy.panels.backup.sqliteRuntime.reloadLabel }}
              </AcuButton>
            </div>
          </section>
          <!-- 恢复入口不受 legacy UI 开关控制：写入门闸的错误提示会把用户引导到这里。 -->
          <div class="acu-v2-data-mgmt-page__checkpoint-actions" data-testid="v2-recovery-actions">
            <AcuButton block :disabled="runtimeDiagnostic.busy.value" :loading="flow.busyAction.value === 'scan-v2-isolation-diagnostics'" @click="flow.scanV2IsolationDiagnostics">
              扫描全部 V2 隔离域
            </AcuButton>
            <AcuButton block :disabled="runtimeDiagnostic.busy.value" :loading="flow.busyAction.value === 'prepare-v2-recovery'" @click="flow.prepareV2Recovery">
              诊断 V2 数据恢复
            </AcuButton>
          </div>
        </AcuPanel>
      </div>

      <div class="acu-v2-data-mgmt-page__panel-stack">
        <AcuPanel
          :title="dataMgmtCopy.panels.cleanup.title"
          :description="dataMgmtCopy.panels.cleanup.description"
        >
          <section
            class="acu-v2-data-mgmt-page__cleanup-section"
            aria-labelledby="acu-cleanup-auto-title"
          >
            <h3
              id="acu-cleanup-auto-title"
              class="acu-v2-data-mgmt-page__section-title"
            >
              自动清理
            </h3>
            <div class="acu-v2-data-mgmt-page__form-stack">
              <AcuFormRow
                label="保留数据层数"
                :hint="flow.retainRecentLayersHint.value"
              >
                <AcuInput
                  type="number"
                  :min="0"
                  :step="1"
                  :disabled="runtimeDiagnostic.busy.value"
                  :model-value="flow.retainRecentLayers.value"
                  @change="flow.setRetainRecentLayers($event)"
                />
              </AcuFormRow>
            </div>
          </section>

          <section
            class="acu-v2-data-mgmt-page__cleanup-section"
            aria-labelledby="acu-cleanup-manual-title"
          >
            <h3
              id="acu-cleanup-manual-title"
              class="acu-v2-data-mgmt-page__section-title"
            >
              手动删除
            </h3>
            <p class="acu-v2-data-mgmt-page__meta">
              当前聊天 {{ flow.aiMessageCount.value }} 个 AI 楼层 · 将处理：{{
                flow.rangeLabel.value
              }}
            </p>

            <div class="acu-v2-data-mgmt-page__form-grid">
              <AcuFormRow
                label="起始楼层"
                hint="从第 N 层 AI 回复开始，留空为第 1 层。"
              >
                <AcuInput
                  :model-value="flow.deleteRange.startFloor"
                  type="number"
                  :min="1"
                  :step="1"
                  @update:model-value="flow.deleteRange.startFloor = $event"
                />
              </AcuFormRow>
              <AcuFormRow label="终止楼层" hint="留空为最新楼层。">
                <AcuInput
                  :model-value="flow.deleteRange.endFloor"
                  type="number"
                  :min="1"
                  :step="1"
                  placeholder="到最后"
                  @update:model-value="flow.deleteRange.endFloor = $event"
                />
              </AcuFormRow>
            </div>

            <div
              v-if="flow.deletableSheetOptions.value.length > 0"
              class="acu-v2-data-mgmt-page__sheet-filter"
              role="group"
              aria-labelledby="acu-cleanup-sheet-filter-title"
            >
              <div class="acu-v2-data-mgmt-page__sheet-filter-head">
                <span id="acu-cleanup-sheet-filter-title" class="acu-v2-data-mgmt-page__sheet-filter-title">限定表格（可选）</span>
                <button
                  v-if="flow.hasDeleteSheetSelection.value"
                  type="button"
                  class="acu-v2-data-mgmt-page__sheet-filter-clear"
                  :disabled="runtimeDiagnostic.busy.value"
                  @click="flow.clearDeleteSheetSelection"
                >
                  清除选择
                </button>
              </div>
              <div class="acu-v2-data-mgmt-page__sheet-filter-list">
                <AcuCheckbox
                  v-for="option in flow.deletableSheetOptions.value"
                  :key="option.sheetKey"
                  :model-value="flow.deleteSheetKeys.value.includes(option.sheetKey)"
                  :label="option.name"
                  :disabled="runtimeDiagnostic.busy.value"
                  :data-sheet-key="option.sheetKey"
                  @update:model-value="flow.toggleDeleteSheetKey(option.sheetKey, $event)"
                />
              </div>
              <p class="acu-v2-data-mgmt-page__meta">
                勾选后只删除所选表在范围内的表格数据（含 Checkpoint 中的对应表），其它表和模板不受影响；不勾选则按整楼层删除。
              </p>
            </div>

          </section>


            <p class="acu-v2-data-mgmt-page__meta">
              {{ flow.hasDeleteSheetSelection.value
                ? `当前已限定 ${flow.deleteSheetKeys.value.length} 张表：${flow.selectedDeleteSheetNames.value.join('、')}。按表删除不会硬清空，即便范围覆盖全部楼层。`
                : (SHOW_LEGACY_DATA_MGMT_UI
                    ? '楼层范围同时作用于两个删除按钮。「删除所有本地数据」在范围覆盖全部 AI 楼层时执行硬清空，范围为局部时只删除对应楼层的填表数据。'
                    : '「删除所有本地数据」在范围覆盖全部 AI 楼层时执行硬清空，范围为局部时只删除对应楼层的填表数据。') }}
            </p>

          <div
            class="acu-v2-data-mgmt-page__command-grid acu-v2-data-mgmt-page__command-grid--cleanup"
          >
            <AcuButton v-if="SHOW_LEGACY_DATA_MGMT_UI"
              block
              :disabled="runtimeDiagnostic.busy.value"
              :loading="flow.busyAction.value === 'delete-current-local'"
              @click="onDeleteLocalData('current')"
            >
              删除当前标识本地数据
            </AcuButton>
            <AcuButton
              block
              variant="danger"
              :disabled="runtimeDiagnostic.busy.value"
              :loading="flow.busyAction.value === 'purge-all-local' || flow.busyAction.value === 'delete-all-local'"
              @click="onDeleteLocalData('all')"
            >
              {{ flow.hasDeleteSheetSelection.value ? `删除所选 ${flow.deleteSheetKeys.value.length} 张表的数据` : '删除所有本地数据' }}
            </AcuButton>
            <AcuButton
              block
              :disabled="runtimeDiagnostic.busy.value"
              :loading="flow.busyAction.value === 'reset-defaults'"
              @click="onResetAllDefaults"
            >
              恢复默认配置
            </AcuButton>
            <AcuButton
              block
              variant="danger"
              :disabled="runtimeDiagnostic.busy.value || !!flow.busyAction.value"
              :loading="flow.busyAction.value === 'cleanup-legacy-isolation'"
              @click="onCleanupLegacyIsolationProfiles"
            >
              全局旧隔离标签清理
            </AcuButton>
          </div>
          <p class="acu-v2-data-mgmt-page__meta">
            清理全部已停用的旧隔离标签及其设置并切回默认，不影响聊天正文和历史表格数据。当前发现 {{ flow.legacyIsolationCount.value }} 个旧隔离标签。
          </p>
        </AcuPanel>
      </div>
    </AcuPanelGrid>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import AcuButton from "../components/_lib/AcuButton.vue";
import AcuDisclosureGroup from "../components/_lib/AcuDisclosureGroup.vue";
import AcuFileButton from "../components/_lib/AcuFileButton.vue";
import AcuFormRow from "../components/_lib/AcuFormRow.vue";
import AcuIconButton from "../components/_lib/AcuIconButton.vue";
import AcuInput from "../components/_lib/AcuInput.vue";
import AcuMessage from "../components/_lib/AcuMessage.vue";
import AcuPanel from "../components/_lib/AcuPanel.vue";
import AcuPanelGrid from "../components/_lib/AcuPanelGrid.vue";
import AcuCheckbox from "../components/_lib/AcuCheckbox.vue";
import { useChatChangedTick } from "../composables/useChatChangedListener";
import { useSqliteRuntimeDiagnostic } from "../composables/useSqliteRuntimeDiagnostic";
import {
  useDataManagement,
  type ResetDefaultsCleanupKey,
  type ResetDefaultsCleanupOptions,
} from "../composables/useDataManagement";
import { dataMgmtCopy } from "../copy/data-mgmt-copy";
import {
  formatMixedStorageAnchorStatus,
  formatMixedStorageDecisionKind,
  formatMixedStorageDiagnosticCodes,
  formatMixedStorageReplayStatus,
  formatSqliteRuntimeFailureCode,
  formatSqliteRuntimeSource,
  formatSqliteRuntimeStatus,
  formatStorageModeLabel,
} from "../copy/error-enum-labels";
import { useDialogStore } from "../stores/dialog-store";
import { useToastStore } from "../stores/toast-store";
import { openVisualizerSurface_ACU } from "../surfaces/visualizer/open-visualizer-surface";
import type { MixedStorageCommitAction_ACU } from "../../shared/models/mixed-storage-commit-action";

/**
 * 旧数据管理入口的 UI 显示开关。
 *
 * 本次仅隐藏 UI，不改变业务逻辑：useDataManagement、SQLite 运行时诊断、
 * busy 联动和全部 service 链路仍会初始化并随聊天切换刷新。改为 true 即可
 * 恢复以下区块：数据隔离、备份四按钮、当前标识本地数据删除、SQLite 诊断和
 * V2 隔离域/恢复诊断触发按钮。
 *
 * 隐藏这些入口意味着隔离标识切换及手工 V2 恢复诊断不再能从页面触达；已持久化
 * 的隔离逻辑不受影响。
 */
const SHOW_LEGACY_DATA_MGMT_UI = false;

const resetDefaultsCleanupOptions: Array<{
  value: ResetDefaultsCleanupKey;
  label: string;
  description: string;
  defaultChecked: boolean;
}> = [
  {
    value: "restore-template-prompts",
    label: "默认表格模板与提示词",
    description: "恢复默认表格模板、填表提示词和合并总结提示词。",
    defaultChecked: true,
  },
  {
    value: "clear-template-snapshots",
    label: "当前聊天表格模板快照",
    description: "清理当前标识下由前端或角色卡导入的临时表格模板、预设快照和指导表。",
    defaultChecked: true,
  },
  {
    value: "clear-plot-snapshots",
    label: "当前聊天剧情推进预设快照",
    description: "清理当前聊天临时剧情推进覆盖，让它重新跟随全局设置。",
    defaultChecked: true,
  },
  {
    value: "clear-table-locks",
    label: "当前聊天表格锁",
    description: "清理当前聊天和当前标识下的表格行、列、单元格锁定状态。",
    defaultChecked: true,
  },
  {
    value: "clear-table-order",
    label: "表格顺序缓存",
    description: "清空旧的表格顺序缓存，后续按当前模板顺序重新显示。",
    defaultChecked: true,
  },
];

const dialogStore = useDialogStore();
const toastStore = useToastStore();
const flow = useDataManagement();
const runtimeDiagnostic = useSqliteRuntimeDiagnostic();
const historyExpanded = ref(false);
const openingVisualizer = ref(false);

async function onOpenVisualizer(): Promise<void> {
  if (openingVisualizer.value || !!flow.busyAction.value || runtimeDiagnostic.busy.value) return;
  openingVisualizer.value = true;
  try {
    const opened = await openVisualizerSurface_ACU({ source: 'v2-shell' });
    if (!opened) {
      toastStore.error(dataMgmtCopy.panels.visualizer.openFailed);
      return;
    }
    toastStore.success(dataMgmtCopy.panels.visualizer.openSuccess);
  } catch (error) {
    toastStore.error(error instanceof Error ? error.message : dataMgmtCopy.panels.visualizer.openFailed);
  } finally {
    openingVisualizer.value = false;
  }
}

const isolationCodeHint = computed(
  () =>
    `当前正在使用：${flow.currentIsolationLabel.value}。留空表示默认数据；修改后点击“保存并应用”才会切换。`,
);
const historyMetaLabel = computed(
  () => `${flow.isolationHistory.value.length} 个`,
);

function selectHistory(value: string): void {
  if (value && !runtimeDiagnostic.busy.value) flow.isolationCode.value = value;
}

async function onApplyIsolation(): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  await flow.applyIsolation();
}

async function onRecoverProfileCode(code: string): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  await flow.recoverProfileCode(code);
}

async function onSwitchIsolationAndDiagnose(isolationKey: string): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  await flow.switchIsolationAndPrepareV2Recovery(isolationKey);
}

async function onRemoveHistory(code: string): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  await flow.removeHistory(code);
}

async function onDeleteCurrentIsolationEntries(): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  const confirmed = await dialogStore.confirm({
    title: "删除注入条目",
    message:
      "删除当前标识的数据库注入条目？这不会删除聊天正文，但会移除世界书里的插件生成条目。",
    confirmLabel: "删除注入条目",
    confirmVariant: "danger",
  });
  if (!confirmed)
    return;
  if (runtimeDiagnostic.busy.value) return;
  void flow.deleteCurrentIsolationEntries();
}

async function onOverrideLatestLayer(): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  const confirmed = await dialogStore.confirm({
    title: "覆盖最新层数据",
    message:
      "用当前生效模板覆盖最新 AI 楼层的表格数据？这会清空模板内表格的数据行，只保留表头。",
    confirmLabel: "覆盖数据",
    confirmVariant: "danger",
  });
  if (!confirmed)
    return;
  if (runtimeDiagnostic.busy.value) return;
  void flow.overrideLatestLayerWithTemplate();
}

async function onImportTableCheckpoint(file: File): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  const checkpoint = await flow.parseTableCheckpoint(file);
  if (!checkpoint) return;
  const sourceStorageMode = formatStorageModeLabel(checkpoint.source.storageMode);
  const targetStorageMode = formatStorageModeLabel(flow.getCheckpointTargetStorageMode());
  const confirmed = await dialogStore.confirm({
    title: "恢复当前聊天 Checkpoint",
    message: `导入将清空当前聊天全部 AI 楼层、所有隔离标识的本地表格数据。
仅在当前激活隔离键的最新 AI 楼层重建文件中的表格数据。
当前聊天表格模板会切换为文件模板，后续更新将使用该模板。
全局模板和聊天正文不变。来源模式：${sourceStorageMode}；目标模式：${targetStorageMode}。确认继续？`,
    confirmLabel: "恢复 Checkpoint",
    confirmVariant: "danger",
  });
  if (!confirmed) return;
  if (runtimeDiagnostic.busy.value) return;
  void flow.restoreTableCheckpoint(checkpoint);
}

async function onDeleteLocalData(mode: "current" | "all"): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  const path = flow.resolveDeletionPath(mode);

  if (flow.hasDeleteSheetSelection.value) {
    const names = flow.selectedDeleteSheetNames.value;
    const confirmed = await dialogStore.confirm({
      title: "删除所选表格数据",
      message:
        `删除当前聊天中 ${flow.rangeLabel.value} 内表「${names.join("」「")}」的数据？\n` +
        "包括该范围内 full checkpoint、单表 checkpoint 与填表日志里属于这些表的部分；\n" +
        "其它表格的数据、聊天级模板 scope 与 guide 容器一律保留，不会执行硬清空。\n" +
        "仅作用于当前隔离标识。此操作不可恢复。",
      confirmLabel: "删除所选表格数据",
      confirmVariant: "danger",
    });
    if (!confirmed) return;
    if (runtimeDiagnostic.busy.value) return;
    void flow.deleteLocalData(mode);
    return;
  }

  if (path === "range") {
    const scopeText = mode === "current" ? "属于当前标识的" : "所有标识的";
    const confirmed = await dialogStore.confirm({
      title: mode === "current" ? "删除当前标识本地数据" : "删除指定楼层本地数据",
      message:
        `删除当前聊天中 ${flow.rangeLabel.value} ${scopeText}数据库数据？\n` +
        "仅清除该范围内楼层的填表数据；聊天级模板 scope 与 guide 容器保留，\n" +
        "未覆盖的楼层数据不受影响。此操作不可恢复。",
      confirmLabel: "删除数据",
      confirmVariant: "danger",
    });
    if (!confirmed) return;
    if (runtimeDiagnostic.busy.value) return;
    void flow.deleteLocalData(mode);
    return;
  }

  // path === 'purge'：范围覆盖全部 AI 楼层，将执行硬清空，保留两级确认。
  const confirmed = await dialogStore.confirm({
    title: "删除所有本地数据",
    message:
      "当前删除范围覆盖全部 AI 楼层，将硬清空当前聊天的全部本地数据库状态：\n" +
      "· 清除所有隔离标识的本地数据（不只当前标识）；\n" +
      "· 含用户首条消息上的字段；\n" +
      "· 清除聊天级模板 scope 与 guide 容器（模板选择回到继承全局）；\n" +
      "· 不保留 init 锚点，重新填表时 sheetKey 会重新分配；\n" +
      "· 结果等价于全新会话，不可恢复。\n" +
      "若只想删除部分楼层，请先在上方设置起止楼层范围。\n" +
      "全局模板、提示词与聊天正文不受影响。确认继续？",
    confirmLabel: "删除所有本地数据",
    confirmVariant: "danger",
  });
  if (!confirmed) return;
  if (!(await dialogStore.confirm({
    title: "再次确认删除",
    message: "再次确认：将当前聊天恢复到从未填表的全新状态？此操作不可撤销。",
    confirmLabel: "确认硬清空",
    confirmVariant: "danger",
  }))) return;
  if (runtimeDiagnostic.busy.value) return;
  void flow.deleteLocalData("all");
}

async function onCleanupLegacyIsolationProfiles(): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  const codes = flow.legacyIsolationCodes.value;
  const codeText = codes.length > 0 ? `：${codes.join("、")}` : "";
  const confirmed = await dialogStore.confirm({
    title: "全局旧隔离标签清理",
    message:
      `将清理全部 ${codes.length} 个旧隔离标签${codeText}。\n` +
      "· 如有当前激活标识，会切回默认数据；\n" +
      "· 删除这些标签对应的全局设置与表格模板；\n" +
      "· 不会删除聊天正文，也不会改写各聊天里已保存的历史表格数据；\n" +
      "· 若单个标签删除失败，会保留登记供重试。\n" +
      "此操作不可恢复。确认继续？",
    confirmLabel: "清理旧隔离标签",
    confirmVariant: "danger",
  });
  if (!confirmed) return;
  if (runtimeDiagnostic.busy.value) return;
  await flow.cleanupLegacyIsolationProfiles();
}


async function onCommitMixedStorageDecision(action: MixedStorageCommitAction_ACU): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  const isMerge = action === 'commit_merge_candidate';
  const confirmed = await dialogStore.confirm({
    title: isMerge ? '提交混合存储合并候选' : '保留 V2 数据并清理 legacy',
    message: isMerge
      ? '将只提交系统校验锁定且已审计通过的合并候选。页面不会提交任何可编辑表格数据。确认继续？'
      : '将保留已验证的 V2 数据并清理冗余 legacy-v1 数据。确认继续？',
    confirmLabel: isMerge ? '继续提交候选' : '保留 V2',
    confirmVariant: 'danger',
  });
  if (!confirmed) return;
  if (isMerge) {
    const secondConfirmed = await dialogStore.confirm({
      title: '再次确认合并候选',
      message: '候选内容以系统校验锁定的决议为准；提交后不会用 legacy 数据覆盖 V2。确认提交？',
      confirmLabel: '确认提交候选',
      confirmVariant: 'danger',
    });
    if (!secondConfirmed) return;
  }
  if (runtimeDiagnostic.busy.value) return;
  void flow.commitMixedStorageDecision(action);
}

type V2RecoveryCommitMode = 'checkpoint' | 'orphan-data-replace' | 'compat-fixation';

async function onCommitV2Recovery(mode: V2RecoveryCommitMode): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  const isOrphan = mode === 'orphan-data-replace';
  const isCompatFixation = mode === 'compat-fixation';
  const compatRequiresIdentityConfirmation = isCompatFixation && !!flow.v2RecoverySummary.value?.requiresConfirmation;
  const confirmed = await dialogStore.confirm({
    title: isOrphan
      ? '确认无锚点 data_replace 恢复'
      : isCompatFixation
        ? '固化兼容回放为过渡根'
        : '应用 V2 Checkpoint 修复',
    message: isOrphan
      ? '将只提交系统校验锁定的无锚点 data_replace 候选。原始 frame 会保留为隔离备份，页面不会提交任何可编辑表格数据。确认继续？'
      : isCompatFixation
        ? '将把当前兼容宽容回放的读取结果写成严格可回放的过渡根（写在消息 tagData，不改写任何 storage frame）。固化后写入与追平恢复正常；原始历史仍完整保留。确认继续？'
        : '将只提交系统校验锁定且已审计通过的 Checkpoint 修复候选。原始 frame 会保留为隔离备份。确认继续？',
    confirmLabel: isOrphan ? '继续恢复' : isCompatFixation ? '固化' : '应用修复',
    confirmVariant: 'danger',
  });
  if (!confirmed) return;
  if (isOrphan) {
    const secondConfirmed = await dialogStore.confirm({
      title: '再次确认无锚点恢复',
      message: '无锚点 data_replace 会被提升为新的 full checkpoint。恢复内容完全以系统校验锁定的候选为准。确认提交？',
      confirmLabel: '确认提交恢复',
      confirmVariant: 'danger',
    });
    if (!secondConfirmed) return;
  }
  if (compatRequiresIdentityConfirmation) {
    const secondConfirmed = await dialogStore.confirm({
      title: '再次确认 sheetKey 身份归并',
      message: '合并旧数据时有重名表格，冲突行会按优先级覆盖且无法恢复。确认提交？',
      confirmLabel: '确认归并并固化',
      confirmVariant: 'danger',
    });
    if (!secondConfirmed) return;
  }
  if (runtimeDiagnostic.busy.value) return;
  void flow.commitV2Recovery({
    confirmOrphanDataReplace: isOrphan,
    confirmCompatTolerantFixation: compatRequiresIdentityConfirmation,
  });
}

async function onReloadSqliteRuntime(): Promise<void> {
  if (runtimeDiagnostic.busy.value || flow.busyAction.value) return;
  const confirmed = await dialogStore.confirm({
    title: "重新初始化当前聊天 SQLite 运行时",
    message:
      "这只会重建当前聊天的 SQLite 内存数据库，不会修改聊天正文、Checkpoint、模板或世界书。确认继续？",
    confirmLabel: "重新初始化运行时",
    confirmVariant: "primary",
  });
  if (!confirmed) return;
  if (runtimeDiagnostic.busy.value || flow.busyAction.value) return;
  await runtimeDiagnostic.reload();
}

async function onResetAllDefaults(): Promise<void> {
  if (runtimeDiagnostic.busy.value) return;
  const selected = await dialogStore.selectMany<ResetDefaultsCleanupKey>({
    title: "恢复默认配置",
    message:
      "勾选要恢复或清理的项目，取消勾选则保留。不会删除聊天正文、表格数据、API 配置或全局预设库。",
    options: resetDefaultsCleanupOptions,
    confirmLabel: "按所选项目恢复",
    confirmVariant: "danger",
    requireNonEmpty: true,
  });
  if (!selected) return;
  if (runtimeDiagnostic.busy.value) return;

  const selectedSet = new Set(selected);
  const cleanup: ResetDefaultsCleanupOptions = {
    restoreTemplateAndPrompts: selectedSet.has("restore-template-prompts"),
    clearTemplateSnapshots: selectedSet.has("clear-template-snapshots"),
    clearPlotSnapshots: selectedSet.has("clear-plot-snapshots"),
    clearTableLocks: selectedSet.has("clear-table-locks"),
    clearTableOrder: selectedSet.has("clear-table-order"),
  };
  void flow.resetAllDefaults(cleanup);
}

function refreshAll(): void {
  flow.refresh();
  runtimeDiagnostic.refresh();
  historyExpanded.value = false;
}

onMounted(refreshAll);
watch(useChatChangedTick(), refreshAll);
</script>

<style scoped>
.acu-v2-data-mgmt-page {
  min-height: 100%;
  min-width: 0;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.acu-v2-data-mgmt-page__visualizer-panel {
  min-width: 0;
}

.acu-v2-data-mgmt-page__visualizer-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.acu-v2-data-mgmt-page__panel-stack {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.acu-v2-data-mgmt-page__form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.acu-v2-data-mgmt-page__form-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.acu-v2-data-mgmt-page__meta {
  margin: 0;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-body, 12px);
  line-height: 1.55;
}

.acu-v2-data-mgmt-page__cleanup-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.acu-v2-data-mgmt-page__sheet-filter {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--acu-border);
  border-radius: var(--acu-radius-md, 8px);
  background: var(--acu-bg-1);
}

.acu-v2-data-mgmt-page__sheet-filter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.acu-v2-data-mgmt-page__sheet-filter-title {
  color: var(--acu-text-2);
  font-size: var(--acu-font-size-body, 12px);
  font-weight: 600;
}

.acu-v2-data-mgmt-page__sheet-filter-clear {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--acu-accent);
  font: inherit;
  font-size: var(--acu-font-size-body, 12px);
  cursor: pointer;
}

.acu-v2-data-mgmt-page__sheet-filter-clear:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.acu-v2-data-mgmt-page__sheet-filter-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 6px 12px;
}

.acu-v2-data-mgmt-page__cleanup-section
  + .acu-v2-data-mgmt-page__cleanup-section {
  margin-top: 4px;
  padding-top: 14px;
  border-top: 1px solid var(--acu-border);
}

.acu-v2-data-mgmt-page__section-title {
  margin: 0;
  color: var(--acu-text-1);
  font-size: var(--acu-font-size-body-lg, 13px);
  font-weight: 600;
  line-height: 1.35;
}

.acu-v2-data-mgmt-page__history {
  border: 1px solid var(--acu-border);
  border-radius: var(--acu-radius-sm);
  background: color-mix(in srgb, var(--acu-bg-2) 72%, transparent);
}

.acu-v2-data-mgmt-page__history :deep(.acu-disclosure-group__header) {
  border-radius: var(--acu-radius-sm);
}

.acu-v2-data-mgmt-page__history-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.acu-v2-data-mgmt-page__history-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
}

.acu-v2-data-mgmt-page__history-fill {
  width: 100%;
  min-width: 0;
  justify-content: flex-start;
}

.acu-v2-data-mgmt-page__history-code {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--acu-font-mono, Consolas, Menlo, monospace);
}

.acu-v2-data-mgmt-page__history-current {
  flex-shrink: 0;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-caption, 11px);
}

.acu-v2-data-mgmt-page__history-empty {
  margin: 0;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-caption, 11px);
  line-height: 1.5;
}

.acu-v2-data-mgmt-page__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.acu-v2-data-mgmt-page__actions,
.acu-v2-data-mgmt-page__command-grid {
  padding-top: 12px;
  margin-top: 4px;
}

.acu-v2-data-mgmt-page__command-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.acu-v2-data-mgmt-page__command-grid--cleanup {
  margin-top: 12px;
}

.acu-v2-data-mgmt-page__checkpoint-section {
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--acu-border, rgba(255, 255, 255, 0.12));
}

.acu-v2-data-mgmt-page__runtime-health {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 12px 0 0;
}

.acu-v2-data-mgmt-page__runtime-health > div {
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--acu-border);
  border-radius: var(--acu-radius-sm);
  background: color-mix(in srgb, var(--acu-bg-2) 72%, transparent);
}

.acu-v2-data-mgmt-page__runtime-health dt {
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-caption, 11px);
}

.acu-v2-data-mgmt-page__runtime-health dd {
  margin: 4px 0 0;
  overflow-wrap: anywhere;
  color: var(--acu-text-1);
  font-family: var(--acu-font-mono, Consolas, Menlo, monospace);
}

.acu-v2-data-mgmt-page__checkpoint-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 10px;
}

.acu-v2-data-mgmt-page__checkpoint-actions :deep(.acu-file-button),
.acu-v2-data-mgmt-page__checkpoint-actions :deep(.acu-btn) { width: 100%; min-width: 0; }

.acu-v2-data-mgmt-page__command-grid :deep(.acu-file-button),
.acu-v2-data-mgmt-page__command-grid :deep(.acu-btn) {
  width: 100%;
  min-width: 0;
}

@media (max-width: 860px) {
  .acu-v2-data-mgmt-page {
    padding: 14px;
  }

  .acu-v2-data-mgmt-page__form-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 560px) {
  .acu-v2-data-mgmt-page__command-grid {
    grid-template-columns: 1fr;
  }
  .acu-v2-data-mgmt-page__checkpoint-actions {
    grid-template-columns: 1fr;
  }
  .acu-v2-data-mgmt-page__runtime-health {
    grid-template-columns: 1fr;
  }
}
</style>
