<template>
  <section class="acu-v2-fill-mode-page">
    <AcuMobilePanelNav :items="panelNavItems" />

    <AcuPanelGrid class="acu-v2-fill-mode-page__grid" :columns="1">
      <AcuPanel
        id="fill-mode-select-panel"
        :title="fillModeCopy.panels.mode.title"
        :description="fillModeCopy.panels.mode.description"
      >
        <AcuFormRow label="当前对话填表模式" :hint="currentModeHint">
          <AcuPresetDropdown
            :items="modeItems"
            :model-value="formFillMode.selectedMode"
            :default-name="formFillMode.preferredMode"
            :disabled="formFillMode.switching"
            :default-active-title="fillModeCopy.panels.mode.preferActiveTitle"
            :default-inactive-title="fillModeCopy.panels.mode.preferInactiveTitle"
            data-acu-fill-mode-select="1"
            @update:model-value="selectFillMode"
            @set-default="setPreferredMode"
          />
        </AcuFormRow>

        <AcuFormRow
          v-if="classicNotReady"
          :label="fillModeCopy.classicReadiness.label"
          :hint="classicReadinessHint"
        >
          <div class="acu-v2-fill-mode-page__readiness" :data-acu-classic-readiness="formFillMode.classicReadiness.status">
            <span
              class="acu-v2-fill-mode-page__readiness-status"
              :class="{ 'acu-v2-fill-mode-page__readiness-status--failed': formFillMode.classicReadiness.status === 'failed' }"
            >{{ classicReadinessTitle }}</span>
            <AcuButton
              size="sm"
              :loading="formFillMode.retryingClassic"
              :disabled="formFillMode.switching"
              data-acu-classic-retry="1"
              @click="formFillMode.retryClassicEnable()"
            >{{ fillModeCopy.classicReadiness.retryLabel }}</AcuButton>
          </div>
        </AcuFormRow>

        <AcuFormRow
          v-if="hybridAlgoNotReady"
          :label="fillModeCopy.hybridAlgoReadiness.label"
          :hint="hybridAlgoReadinessHint"
        >
          <div class="acu-v2-fill-mode-page__readiness" :data-acu-hybrid-algo-readiness="formFillMode.hybridAlgoReadiness.status">
            <span
              class="acu-v2-fill-mode-page__readiness-status"
              :class="{ 'acu-v2-fill-mode-page__readiness-status--failed': formFillMode.hybridAlgoReadiness.status === 'failed' }"
            >{{ hybridAlgoReadinessTitle }}</span>
            <AcuButton
              size="sm"
              :loading="formFillMode.retryingHybridAlgo"
              :disabled="formFillMode.switching"
              data-acu-hybrid-algo-retry="1"
              @click="formFillMode.retryHybridAlgoEnable()"
            >{{ fillModeCopy.hybridAlgoReadiness.retryLabel }}</AcuButton>
          </div>
        </AcuFormRow>

        <div class="acu-v2-fill-mode-page__intro" :data-acu-fill-mode-intro="formFillMode.selectedMode">
          <p class="acu-v2-fill-mode-page__intro-summary">{{ currentIntro.summary }}</p>
          <p class="acu-v2-fill-mode-page__intro-line">
            <span class="acu-v2-fill-mode-page__intro-tag acu-v2-fill-mode-page__intro-tag--pro">优点</span>
            {{ currentIntro.pros }}
          </p>
          <p class="acu-v2-fill-mode-page__intro-line">
            <span class="acu-v2-fill-mode-page__intro-tag acu-v2-fill-mode-page__intro-tag--con">缺点</span>
            {{ currentIntro.cons }}
          </p>
        </div>

        <AcuMessage v-if="formFillMode.backfillProgressText" kind="info" data-acu-fill-mode-backfill-progress="1">
          {{ formFillMode.backfillProgressText }}
        </AcuMessage>

        <AcuMessage v-if="formFillMode.saveError" kind="error">
          {{ formFillMode.saveError }}
        </AcuMessage>

        <template v-if="formFillMode.selectedMode === 'classic'">
          <AcuFormRow label="最近纪要表条数" hint="控制界面和经典模式里保留的近期纪要条数，默认 15 条。">
            <AcuInput
              type="number"
              :min="1"
              :max="200"
              :step="1"
              :model-value="formFillMode.profiles.classic.recentChronicleRows"
              @change="formFillMode.setClassicRecentChronicleRows($event)"
            />
          </AcuFormRow>
        </template>

        <template v-if="formFillMode.selectedMode === 'vector'">
          <AcuFormRow label="保留相关纪要条数" hint="每次最多挑出多少条相关纪要（默认 30 条），选中的本轮转为蓝灯注入；总条数不足时不筛选，全部转为蓝灯。在下方「Embedding / Rerank」面板配置。">
            <AcuInput
              type="number"
              :min="1"
              :max="1000"
              :step="1"
              :model-value="formFillMode.profiles.vector.resultCount"
              @change="formFillMode.setVectorResultCount($event)"
            />
          </AcuFormRow>
          <AcuFormRow label="预筛最低分" hint="相关度最低门槛，低于此分直接淘汰，默认 0.35（与交火模式独立）。">
            <AcuInput
              type="number"
              :min="0"
              :max="1"
              :step="0.01"
              :model-value="formFillMode.profiles.vector.minScore"
              @change="formFillMode.setVectorMinScore($event)"
            />
          </AcuFormRow>
          <AcuFormRow label="候选上限" hint="送去 Rerank 精选的候选条数上限，不能小于上面保留的纪要条数（与交火模式独立）。">
            <AcuInput
              type="number"
              :min="1"
              :max="5000"
              :step="1"
              :model-value="formFillMode.profiles.vector.candidateLimit"
              @change="formFillMode.setVectorCandidateLimit($event)"
            />
          </AcuFormRow>
        </template>

        <template v-if="formFillMode.selectedMode === 'hybrid_algo'">
          <AcuFormRow
            label="保留相关纪要条数"
            :hint="`每轮最多召回并保留多少条相关纪要（默认 ${HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU} 条，范围 1~200）；有效纪要总条数不超过此值时全量保留，无需外部向量或 AI 请求。`"
          >
            <AcuInput
              type="number"
              :min="1"
              :max="200"
              :step="1"
              :model-value="formFillMode.profiles.hybridAlgo.resultCount"
              data-acu-hybrid-algo-field="resultCount"
              @change="formFillMode.setHybridAlgoResultCount($event)"
            />
          </AcuFormRow>
          <AcuFormRow
            label="近期固定保留条数"
            hint="默认跳过最新 1 条（已有对话上下文，仍参与正常打分竞争），保底保留其前方的近期纪要条数不参与淘汰（默认 2 条，即倒数第 2、3 条，范围 0~50），防止刚发生的剧情断档。"
          >
            <AcuInput
              type="number"
              :min="0"
              :max="50"
              :step="1"
              :model-value="formFillMode.profiles.hybridAlgo.recentFixedCount"
              data-acu-hybrid-algo-field="recentFixedCount"
              @change="formFillMode.setHybridAlgoRecentFixedCount($event)"
            />
          </AcuFormRow>
          <AcuFormRow
            label="相关性最低门槛"
            hint="本地多路融合得分低于此门槛的纪要将被过滤（默认 0.18，范围 0~1），适当调高可减少闲聊误召回。"
          >
            <AcuInput
              type="number"
              :min="0"
              :max="1"
              :step="0.02"
              :model-value="formFillMode.profiles.hybridAlgo.minRelevance"
              data-acu-hybrid-algo-field="minRelevance"
              @change="formFillMode.setHybridAlgoMinRelevance($event)"
            />
          </AcuFormRow>
          <AcuFormRow
            label="同质去重惩罚系数"
            hint="MMR 多样性重排的软惩罚系数（默认 0.78，范围 0.3~1.0）；越小越偏向过滤高度相似的日常纪要，1.0 表示不惩罚。"
          >
            <AcuInput
              type="number"
              :min="0.3"
              :max="1"
              :step="0.02"
              :model-value="formFillMode.profiles.hybridAlgo.mmrPenalty"
              data-acu-hybrid-algo-field="mmrPenalty"
              @change="formFillMode.setHybridAlgoMmrPenalty($event)"
            />
          </AcuFormRow>
          <AcuFormRow
            label="标签补齐自动重试次数"
            hint="召回标签分批补齐单批失败时的自动重试次数（默认 2 次，范围 0~10）；网络或 API 较不稳定时可适当调高。"
          >
            <AcuInput
              type="number"
              :min="0"
              :max="10"
              :step="1"
              :model-value="formFillMode.profiles.hybridAlgo.backfillMaxRetries ?? 2"
              data-acu-hybrid-algo-field="backfillMaxRetries"
              @change="formFillMode.setHybridAlgoBackfillMaxRetries($event)"
            />
          </AcuFormRow>
          <AcuFormRow
            label="召回标签完整性维护"
            hint="无需切换填表模式，直接检查并补齐缺失或格式无效的召回标签；已成功批次会分批保存，中途失败后可继续补齐剩余行，绝不修改已有有效标签与纪要正文。"
          >
            <div class="acu-v2-fill-mode-page__tag-maintenance" data-acu-hybrid-algo-tag-maintenance="1">
              <div class="acu-v2-fill-mode-page__tag-stats" data-acu-hybrid-algo-tag-stats="1">
                <template v-if="!formFillMode.hybridAlgoTagHealth.available">
                  <span>当前会话尚未加载纪要表</span>
                </template>
                <template v-else-if="!formFillMode.hybridAlgoTagHealth.hasRecallTagColumn">
                  <span>纪要总数 {{ formFillMode.hybridAlgoTagHealth.totalRows }} 条｜尚未添加「召回标签」列</span>
                </template>
                <template v-else>
                  <span>纪要总数 {{ formFillMode.hybridAlgoTagHealth.totalRows }} 条</span>
                  <span>有效标签 {{ formFillMode.hybridAlgoTagHealth.validCount }} 条</span>
                  <span
                    :class="{ 'acu-v2-fill-mode-page__tag-missing': formFillMode.hybridAlgoTagHealth.missingCount > 0 }"
                  >缺失/无效 {{ formFillMode.hybridAlgoTagHealth.missingCount }} 条</span>
                </template>
              </div>
              <div class="acu-v2-fill-mode-page__tag-actions">
                <AcuButton
                  size="sm"
                  :disabled="formFillMode.switching || formFillMode.backfillingRecallTags"
                  data-acu-hybrid-algo-check-tags="1"
                  @click="formFillMode.checkHybridAlgoRecallTagHealth()"
                >检查完整性</AcuButton>
                <AcuButton
                  size="sm"
                  variant="primary"
                  :loading="formFillMode.backfillingRecallTags"
                  :disabled="
                    formFillMode.switching
                    || formFillMode.backfillingRecallTags
                    || !formFillMode.hybridAlgoTagHealth.available
                    || !formFillMode.hybridAlgoTagHealth.hasRecallTagColumn
                    || formFillMode.hybridAlgoTagHealth.missingCount === 0
                  "
                  data-acu-hybrid-algo-backfill-tags="1"
                  @click="formFillMode.runHybridAlgoRecallTagMaintenance()"
                >{{ recallTagBackfillButtonLabel }}</AcuButton>
              </div>
            </div>
          </AcuFormRow>
          <AcuMessage
            v-if="formFillMode.recallTagMaintenanceMessage"
            :kind="formFillMode.recallTagMaintenanceKind"
            data-acu-hybrid-algo-tag-message="1"
          >
            {{ formFillMode.recallTagMaintenanceMessage }}
          </AcuMessage>
          <AcuFormRow
            label="决策模型评分（Gemini Decisions，实验性）"
            hint="默认关闭。开启后在普通模式发送/Swipe 召回时改用 Decisions API 评分：有效纪要不超过粗排阈值（默认 120 条）时直接精排，超过时先用概要和紧凑标签粗排，再对入选纪要独立精排（原文每批最多 40 条）；纯寒暄零命中会撤回全部蓝灯，失败或超时将显式告警并回退本轮本地混合算法召回。"
          >
            <AcuToggle
              :model-value="formFillMode.decisionScoring.enabled"
              aria-label="决策模型评分（Gemini Decisions，实验性）"
              data-acu-hybrid-algo-decision-toggle="1"
              @update:model-value="formFillMode.setHybridAlgoDecisionEnabled($event)"
            />
          </AcuFormRow>
          <template v-if="formFillMode.decisionScoring.enabled">
            <AcuMessage kind="warning" data-acu-hybrid-algo-decision-privacy="1">
              隐私与外部请求提示：启用后，每轮发送前会将当前输入、近期对话上下文、候选历史纪要原文及粗筛紧凑标签发送至下方配置的 Decisions API 端点；若不希望发送给外部模型，请保持关闭以使用纯本地算法。
            </AcuMessage>
            <AcuFormRow
              label="决策模型 API 协议"
              hint="默认 Google Gemini Decisions；可切换为 OpenAI-compatible Decisions（POST /v1/decisions，兼容 OpenAI 官方与 Nace Drex 系列）。"
            >
              <AcuSelect
                :options="decisionProtocolOptions"
                :model-value="formFillMode.decisionScoring.protocol"
                data-acu-hybrid-algo-decision-field="protocol"
                @update:model-value="formFillMode.setHybridAlgoDecisionProtocol($event)"
              />
            </AcuFormRow>
            <AcuFormRow
              label="请求方式"
              :hint="decisionTransportHint"
            >
              <AcuSelect
                :options="decisionTransportOptions"
                :model-value="formFillMode.decisionScoring.transportMode"
                data-acu-hybrid-algo-decision-field="transportMode"
                @update:model-value="formFillMode.setHybridAlgoDecisionTransportMode($event)"
              />
            </AcuFormRow>
            <AcuFormRow
              label="Decisions API 端点"
              :hint="decisionEndpointHint"
            >
              <AcuInput
                type="text"
                :placeholder="decisionEndpointPlaceholder"
                :model-value="formFillMode.decisionScoring.endpoint"
                data-acu-hybrid-algo-decision-field="endpoint"
                @change="formFillMode.setHybridAlgoDecisionEndpoint($event)"
              />
            </AcuFormRow>
            <AcuFormRow
              :label="decisionApiKeyLabel"
              :hint="decisionApiKeyHint"
            >
              <AcuInput
                type="password"
                autocomplete="off"
                :placeholder="decisionApiKeyPlaceholder"
                :model-value="formFillMode.decisionScoring.apiKey"
                data-acu-hybrid-algo-decision-field="apiKey"
                @change="formFillMode.setHybridAlgoDecisionApiKey($event)"
              />
            </AcuFormRow>
            <AcuFormRow
              label="决策模型名称"
              :hint="decisionModelHint"
            >
              <AcuInput
                type="text"
                :placeholder="decisionModelPlaceholder"
                :model-value="formFillMode.decisionScoring.model"
                data-acu-hybrid-algo-decision-field="model"
                @change="formFillMode.setHybridAlgoDecisionModel($event)"
              />
            </AcuFormRow>
            <AcuFormRow
              label="粗排启动阈值"
              hint="有效纪要条数不超过此值时跳过概要粗排，直接对全部有效纪要执行正文精排（默认 120 条，范围 10~500）。"
            >
              <AcuInput
                type="number"
                :min="10"
                :max="500"
                :step="1"
                :model-value="formFillMode.decisionScoring.coarseThreshold"
                data-acu-hybrid-algo-decision-field="coarseThreshold"
                @change="formFillMode.setHybridAlgoDecisionCoarseThreshold($event)"
              />
            </AcuFormRow>
            <AcuFormRow
              label="精排候选数量"
              hint="超过粗排启动阈值后，从粗排结果中选取送入完整正文独立精排的候选条数（默认 40 条，范围 5~200）。"
            >
              <AcuInput
                type="number"
                :min="5"
                :max="200"
                :step="1"
                :model-value="formFillMode.decisionScoring.fineTopK"
                data-acu-hybrid-algo-decision-field="fineTopK"
                @change="formFillMode.setHybridAlgoDecisionFineTopK($event)"
              />
            </AcuFormRow>
            <AcuFormRow
              label="决策命中最低分"
              hint="0~3 分连续量表的命中门槛（默认 2.0，范围 0.1~3.0）；所有候选低于门槛时零命中并清空上一轮蓝灯。"
            >
              <AcuInput
                type="number"
                :min="0.1"
                :max="3"
                :step="0.1"
                :model-value="formFillMode.decisionScoring.minScore"
                data-acu-hybrid-algo-decision-field="minScore"
                @change="formFillMode.setHybridAlgoDecisionMinScore($event)"
              />
            </AcuFormRow>
            <AcuFormRow
              label="评分批次并发数"
              hint="同一阶段最多同时请求的批数（默认 3），不减少总批数。遇到限流可设为 1，改为串行。"
            >
              <AcuInput
                type="number"
                :min="HYBRID_ALGO_DECISION_MIN_BATCH_CONCURRENCY_ACU"
                :max="HYBRID_ALGO_DECISION_MAX_BATCH_CONCURRENCY_ACU"
                :step="1"
                :model-value="formFillMode.decisionScoring.batchConcurrency"
                data-acu-hybrid-algo-decision-field="batchConcurrency"
                @change="formFillMode.setHybridAlgoDecisionBatchConcurrency($event)"
              />
            </AcuFormRow>
            <AcuFormRow
              label="决策评分总超时（秒）"
              hint="单轮粗筛+细评共享的总超时上限（默认 15 秒，范围 3~60 秒）；超时后显式告警并回退本轮本地召回。"
            >
              <AcuInput
                type="number"
                :min="3"
                :max="60"
                :step="1"
                :model-value="Math.round(formFillMode.decisionScoring.timeoutMs / 1000)"
                data-acu-hybrid-algo-decision-field="timeoutSec"
                @change="formFillMode.setHybridAlgoDecisionTimeoutSec($event)"
              />
            </AcuFormRow>
          </template>
        </template>

        <!-- 填表工具调用对所有模式都生效，始终显示。 -->
        <AcuFormRow
          :label="fillModeCopy.panels.mode.nativeToolLabel"
          :hint="fillModeCopy.panels.mode.nativeToolHint"
        >
          <AcuToggle
            :model-value="formFillSettings.tableFillNativeToolEnabled.value"
            :aria-label="fillModeCopy.panels.mode.nativeToolLabel"
            data-acu-table-fill-native-tool-toggle="1"
            @update:model-value="formFillSettings.setTableFillNativeToolEnabled($event)"
          />
        </AcuFormRow>
      </AcuPanel>
    </AcuPanelGrid>

    <FormFillVectorPanels v-if="vectorPanelMode" :mode="vectorPanelMode" />
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from "vue";
import type { SetChatFillModeOptions_ACU } from "../../service/fill-mode/fill-mode-chat-switch";
import {
  HYBRID_ALGO_DECISION_MAX_BATCH_CONCURRENCY_ACU,
  HYBRID_ALGO_DECISION_MIN_BATCH_CONCURRENCY_ACU,
} from "../../service/hybrid-algo-recall/decision-model-config";
import { subscribeChatConfigurationChanges_ACU } from "../../shared/chat-configuration-change";
import { HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU } from "../../shared/models/hybrid-algo-mode-model";
import { subscribeTableDataUpdated_ACU } from "../../shared/table-data-update-signal";
import AcuButton from "../components/_lib/AcuButton.vue";
import AcuFormRow from "../components/_lib/AcuFormRow.vue";
import AcuInput from "../components/_lib/AcuInput.vue";
import AcuMessage from "../components/_lib/AcuMessage.vue";
import AcuMobilePanelNav from "../components/_lib/AcuMobilePanelNav.vue";
import AcuPanel from "../components/_lib/AcuPanel.vue";
import AcuPanelGrid from "../components/_lib/AcuPanelGrid.vue";
import AcuPresetDropdown from "../components/_lib/AcuPresetDropdown.vue";
import AcuSelect from "../components/_lib/AcuSelect.vue";
import AcuToggle from "../components/_lib/AcuToggle.vue";
import FormFillVectorPanels from "../components/FormFillVectorPanels.vue";
import { useChatChangedTick, useChatMutationTick } from "../composables/useChatChangedListener";
import { useFormFillSettings } from "../composables/useFormFillSettings";
import { FILL_MODE_INTROS, fillModeCopy } from "../copy/fill-mode-copy";
import { vectorIndexCopy } from "../copy/vector-index-copy";
import {
  DECISION_PROTOCOL_OPTIONS,
  DECISION_TRANSPORT_OPTIONS,
  FORM_FILL_MODE_OPTIONS,
  useFormFillModeStore,
  type FillMode,
} from "../stores/form-fill-mode-store";
import { useDialogStore } from "../stores/dialog-store";

const formFillMode = useFormFillModeStore();
const dialogStore = useDialogStore();
const formFillSettings = useFormFillSettings();

const modeItems = FORM_FILL_MODE_OPTIONS.map((option) => ({ value: option.value, label: option.label }));
const decisionProtocolOptions = DECISION_PROTOCOL_OPTIONS.map((option) => ({ value: option.value, label: option.label }));
const decisionTransportOptions = DECISION_TRANSPORT_OPTIONS.map((option) => ({ value: option.value, label: option.label }));
const isOpenAIDecisionProtocol = computed(() => formFillMode.decisionScoring.protocol === "openai");
const isHostProxyDecisionTransport = computed(() => formFillMode.decisionScoring.transportMode === "host_proxy");
const decisionTransportHint = computed(() =>
  isHostProxyDecisionTransport.value
    ? "经酒馆宿主 /proxy/ 接口转发请求以绕过浏览器跨域限制（端点仍填正常 http/https 地址，无需手动拼接 /proxy/）。SillyTavern 需在 config.yaml 开启 enableCorsProxy: true，TauriTavern 需放行代理目标；不会静默切回直连。"
    : "默认由浏览器直接向下方端点发起请求（不混入宿主请求头）；若第三方服务商或反代未开放浏览器 CORS 跨域，可切换为「酒馆宿主代理」。",
);
const decisionEndpointPlaceholder = computed(() =>
  isOpenAIDecisionProtocol.value
    ? "https://api.openai.com/v1/decisions"
    : "https://generativelanguage.googleapis.com/v1beta/decisions",
);
const decisionEndpointHint = computed(() =>
  isOpenAIDecisionProtocol.value
    ? "支持 OpenAI 官方（https://api.openai.com/v1/decisions）、Nace Drex（https://console.nace.ai/v1/decisions）或兼容反代地址。"
    : "默认指向官方 Google Gemini Decisions API（https://generativelanguage.googleapis.com/v1beta/decisions），也可填写兼容的反代地址。",
);
const decisionApiKeyLabel = computed(() =>
  isOpenAIDecisionProtocol.value ? "Decisions API Key (Bearer)" : "Gemini API Key",
);
const decisionApiKeyPlaceholder = computed(() =>
  isOpenAIDecisionProtocol.value ? "sk-... / nace_sk_..." : "AIza...",
);
const decisionApiKeyHint = computed(() =>
  isOpenAIDecisionProtocol.value
    ? "通过 Authorization: Bearer 请求头直连提交，不会混入酒馆宿主请求头，也不会出现在脱敏配置诊断报告中。"
    : "通过 x-goog-api-key 请求头直连提交，不会混入酒馆宿主请求头，也不会出现在脱敏配置诊断报告中。",
);
const decisionModelPlaceholder = computed(() =>
  isOpenAIDecisionProtocol.value ? "gpt-6-luna / drex-latest" : "gemini-decision-2",
);
const decisionModelHint = computed(() =>
  isOpenAIDecisionProtocol.value
    ? "填写服务商提供的决策模型名，例如 OpenAI 的 gpt-6-luna 或 Nace 的 drex-latest / drex-max-v2。"
    : "默认 gemini-decision-2（Google AI Studio 免费档可用，0 输出 token）。",
);
const currentIntro = computed(() => FILL_MODE_INTROS[formFillMode.selectedMode]);
const currentModeHint = computed(() => {
  const status = formFillMode.recordStatus;
  const recordHint = status === "recorded" ? "当前模式已保存到本会话。"
    : status === "invalid" ? "本会话的模式记录无法识别，请核对后重新选择模式。"
    : status === "no_chat" ? "尚未打开会话，当前显示新会话偏好。"
    : "本会话尚未保存模式标记，当前显示兼容判定或偏好模式。";
  return `${recordHint} ${fillModeCopy.panels.mode.selectHint}`;
});

const classicNotReady = computed(() => formFillMode.selectedMode === "classic"
  && (formFillMode.classicReadiness.status === "pending" || formFillMode.classicReadiness.status === "failed"));
const classicReadinessTitle = computed(() => formFillMode.classicReadiness.status === "failed"
  ? fillModeCopy.classicReadiness.failedTitle
  : fillModeCopy.classicReadiness.pendingTitle);
const classicReadinessHint = computed(() => {
  const readiness = formFillMode.classicReadiness;
  if (readiness.status === "failed") return fillModeCopy.classicReadiness.failed(readiness.error);
  if (readiness.status === "pending") return fillModeCopy.classicReadiness.pending(readiness.reason);
  return "";
});

const hybridAlgoNotReady = computed(() => formFillMode.selectedMode === "hybrid_algo"
  && (formFillMode.hybridAlgoReadiness.status === "pending" || formFillMode.hybridAlgoReadiness.status === "failed"));
const hybridAlgoReadinessTitle = computed(() => formFillMode.hybridAlgoReadiness.status === "failed"
  ? fillModeCopy.hybridAlgoReadiness.failedTitle
  : fillModeCopy.hybridAlgoReadiness.pendingTitle);
const hybridAlgoReadinessHint = computed(() => {
  const readiness = formFillMode.hybridAlgoReadiness;
  if (readiness.status === "failed") return fillModeCopy.hybridAlgoReadiness.failed(readiness.error);
  if (readiness.status === "pending") return fillModeCopy.hybridAlgoReadiness.pending(readiness.reason);
  return "";
});
const recallTagBackfillButtonLabel = computed(() => {
  const missing = formFillMode.hybridAlgoTagHealth.missingCount;
  if (formFillMode.recallTagMaintenanceKind === "warning" && missing > 0 && formFillMode.recallTagMaintenanceMessage?.includes("继续补齐")) {
    return `继续补齐剩余标签（${missing}）`;
  }
  return missing > 0 ? `一键补齐召回标签（${missing}）` : "一键补齐召回标签";
});

/** 向量表格与交火模式需要向量服务与索引维护面板。 */
const vectorPanelMode = computed<"vector" | "crossfire" | null>(() => {
  const mode = formFillMode.selectedMode;
  return mode === "vector" || mode === "crossfire" ? mode : null;
});
const panelNavItems = computed(() => {
  const items = [
    { id: "fill-mode-select-panel", label: fillModeCopy.nav.mode },
  ];
  if (vectorPanelMode.value === "crossfire") {
    items.push(
      { id: "vector-index-status-panel", label: vectorIndexCopy.nav.status },
      { id: "vector-index-keyword-panel", label: vectorIndexCopy.nav.keyword },
      { id: "vector-index-api-panel", label: vectorIndexCopy.nav.api },
      { id: "vector-index-prompt-panel", label: vectorIndexCopy.nav.prompt },
      { id: "vector-index-recall-panel", label: vectorIndexCopy.nav.recall },
      { id: "vector-index-archive-panel", label: vectorIndexCopy.nav.archive },
    );
  } else if (vectorPanelMode.value === "vector") {
    items.push(
      { id: "vector-index-status-panel", label: vectorIndexCopy.nav.status },
      { id: "vector-index-api-panel", label: vectorIndexCopy.nav.api },
      { id: "vector-index-archive-panel", label: vectorIndexCopy.nav.archive },
    );
  }
  return items;
});

function isFillMode(value: string): value is FillMode {
  return value === "classic" || value === "vector" || value === "llm" || value === "crossfire" || value === "hybrid_algo";
}

async function selectFillMode(value: string): Promise<void> {
  if (!isFillMode(value)) return;
  const options: SetChatFillModeOptions_ACU = {
    confirmIrreversibleChange: false,
    confirmTemplateScopeChange: false,
  };
  let result = await formFillMode.selectMode(value, options);
  for (let step = 0; step < 4 && "reason" in result; step += 1) {
    if (result.reason === "irreversible_confirmation_required" && !options.confirmIrreversibleChange) {
      const leaveCopy = result.currentMode === "hybrid_algo"
        ? fillModeCopy.leaveHybridAlgo
        : fillModeCopy.leaveClassic;
      const confirmed = await dialogStore.confirm({
        title: leaveCopy.title,
        message: leaveCopy.message(FILL_MODE_INTROS[value].label),
        confirmLabel: leaveCopy.confirmLabel,
        confirmVariant: "danger",
      });
      if (!confirmed) return;
      options.confirmIrreversibleChange = true;
      result = await formFillMode.selectMode(value, options);
      continue;
    }
    if (result.reason === "backfill_confirmation_required" && !options.confirmBackfill) {
      const backfillCopy = result.backfillInfo?.kind === "classic_big_summary"
        ? fillModeCopy.backfillClassic
        : fillModeCopy.backfillHybridAlgo;
      const confirmed = await dialogStore.confirm({
        title: backfillCopy.title,
        message: backfillCopy.message(result.backfillInfo),
        confirmLabel: backfillCopy.confirmLabel,
      });
      if (!confirmed) return;
      options.confirmBackfill = true;
      result = await formFillMode.selectMode(value, options);
      continue;
    }
    if (result.reason === "template_scope_changed" && !options.confirmTemplateScopeChange) {
      const confirmed = await dialogStore.confirm({
        title: fillModeCopy.templateChanged.title,
        message: fillModeCopy.templateChanged.message,
        confirmLabel: fillModeCopy.templateChanged.confirmLabel,
        confirmVariant: "danger",
      });
      if (!confirmed) return;
      options.confirmTemplateScopeChange = true;
      result = await formFillMode.selectMode(value, options);
      continue;
    }
    break;
  }
  if ("reason" in result) {
    await dialogStore.alert({
      title: fillModeCopy.reject.title,
      message: fillModeCopy.reject.message(result.reason, FILL_MODE_INTROS[result.currentMode].label, result.error),
    });
  }
}

function setPreferredMode(value: string): void {
  if (isFillMode(value)) formFillMode.setPreferredMode(value);
}

onMounted(() => formFillMode.refresh());
watch([useChatChangedTick(), useChatMutationTick()], () => formFillMode.refresh());
const unsubscribeConfigChanges = subscribeChatConfigurationChanges_ACU(() => formFillMode.refresh());
const unsubscribeTableUpdates = subscribeTableDataUpdated_ACU(() => formFillMode.refresh());
onBeforeUnmount(() => {
  unsubscribeConfigChanges();
  unsubscribeTableUpdates();
});
</script>

<style scoped>
.acu-v2-fill-mode-page {
  min-height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--acu-page-gap, 14px);
}

.acu-v2-fill-mode-page__intro {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--acu-space-075, 3px);
  margin: 0 0 var(--acu-space-3, 12px);
}

.acu-v2-fill-mode-page__intro-summary {
  margin: 0;
  color: var(--acu-text-2);
  font-size: var(--acu-font-size-body, 12px);
  line-height: 1.55;
}

.acu-v2-fill-mode-page__readiness {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--acu-space-2, 8px);
}

.acu-v2-fill-mode-page__readiness-status {
  color: var(--acu-warning);
  font-weight: 650;
}

.acu-v2-fill-mode-page__readiness-status--failed {
  color: var(--acu-danger);
}

.acu-v2-fill-mode-page__intro-line {
  margin: 0;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-caption, 11px);
  line-height: 1.55;
}

.acu-v2-fill-mode-page__intro-tag {
  margin-right: var(--acu-space-150, 6px);
  font-weight: 650;
}

.acu-v2-fill-mode-page__intro-tag--pro {
  color: var(--acu-success);
}

.acu-v2-fill-mode-page__intro-tag--con {
  color: var(--acu-warning);
}

.acu-v2-fill-mode-page__tag-maintenance {
  display: flex;
  flex-direction: column;
  gap: var(--acu-space-2, 8px);
}

.acu-v2-fill-mode-page__tag-stats {
  display: flex;
  flex-wrap: wrap;
  gap: var(--acu-space-2, 8px);
  font-size: var(--acu-font-size-caption, 11px);
  color: var(--acu-text-2);
}

.acu-v2-fill-mode-page__tag-missing {
  color: var(--acu-warning);
  font-weight: 650;
}

.acu-v2-fill-mode-page__tag-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--acu-space-2, 8px);
}
</style>
