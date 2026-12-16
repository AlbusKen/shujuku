<template>
  <div
    v-if="showMobileBackdrop"
    ref="backdropEl"
    class="acu-desk-pet-menu__backdrop"
    aria-hidden="true"
    @pointerdown.stop.prevent="close()"
  />
  <div
    ref="menuEl"
    class="acu-desk-pet-menu"
    :class="`is-side-${side}`"
    role="menu"
    aria-label="桌宠动作菜单"
    :style="menuStyle"
  >
    <div
      class="acu-desk-pet-menu__panel"
      :class="{
        'is-recall-open': isRecallViewOpen,
        'is-config-open': isConfigViewOpen,
      }"
      :style="paletteStyle"
    >
      <div v-if="confirm" class="acu-desk-pet-menu__confirm" role="group" :aria-label="confirm.title">
        <p class="acu-desk-pet-menu__confirm-title">{{ confirm.title }}</p>
        <p class="acu-desk-pet-menu__confirm-text">{{ confirm.message }}</p>
        <div class="acu-desk-pet-menu__confirm-actions">
          <button type="button" class="acu-desk-pet-menu__button" role="menuitem" @click="cancelCatchUp">
            {{ confirm.cancelLabel || "取消" }}
          </button>
          <button
            type="button"
            class="acu-desk-pet-menu__button is-danger"
            role="menuitem"
            @click="confirmCatchUp"
          >
            {{ confirm.confirmLabel || "开始追平" }}
          </button>
        </div>
      </div>

      <div v-else-if="isRecallViewOpen && latestRecall" class="acu-desk-pet-menu__recall" role="group" aria-label="最近召回记录">
        <div class="acu-desk-pet-menu__recall-header">
          <button
            ref="recallBackEl"
            type="button"
            class="acu-desk-pet-menu__recall-back"
            role="menuitem"
            title="返回动作菜单"
            @click="closeRecall"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M9.8 3.6 5.4 8l4.4 4.4" />
            </svg>
            <span>返回</span>
          </button>
          <p class="acu-desk-pet-menu__recall-title">最近召回记录</p>
        </div>

        <p v-if="latestRecall.metaLine" class="acu-desk-pet-menu__recall-meta">
          {{ latestRecall.metaLine }}
        </p>

        <p
          v-if="latestRecall.queryText"
          class="acu-desk-pet-menu__recall-query"
          :title="latestRecall.queryText"
        >
          输入：{{ latestRecall.queryText }}
        </p>

        <p v-if="latestRecall.status === 'error'" class="acu-desk-pet-menu__recall-error">
          召回失败：{{ latestRecall.errorMessage }}
        </p>

        <p
          v-else-if="latestRecall.status === 'empty' || latestRecall.items.length === 0"
          class="acu-desk-pet-menu__recall-empty"
        >
          {{ latestRecall.emptyMessage }}
        </p>

        <div v-else class="acu-desk-pet-menu__recall-list" role="list">
          <div
            v-for="item in latestRecall.items"
            :key="item.rowId"
            class="acu-desk-pet-menu__recall-item"
            role="listitem"
          >
            <button
              type="button"
              class="acu-desk-pet-menu__recall-item-head"
              role="menuitem"
              :aria-expanded="isRecallItemExpanded(item.rowId)"
              :disabled="!hasRecallItemDetail(item)"
              @click="toggleRecallItem(item.rowId)"
            >
              <span class="acu-desk-pet-menu__recall-item-top">
                <span class="acu-desk-pet-menu__recall-code">{{ item.indexCode }}</span>
                <span
                  class="acu-desk-pet-menu__recall-badge"
                  :class="`is-${item.badgeTone}`"
                >{{ item.badgeLabel }}</span>
                <span v-if="item.timeSpan" class="acu-desk-pet-menu__recall-time">{{ item.timeSpan }}</span>
              </span>
              <span class="acu-desk-pet-menu__recall-summary">
                {{ item.summary || item.chronicleText || "（无概览）" }}
              </span>
            </button>
            <div
              v-if="isRecallItemExpanded(item.rowId) && hasRecallItemDetail(item)"
              class="acu-desk-pet-menu__recall-detail"
            >
              <p v-if="item.location" class="acu-desk-pet-menu__recall-location">地点：{{ item.location }}</p>
              <p v-if="item.chronicleText" class="acu-desk-pet-menu__recall-body">{{ item.chronicleText }}</p>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="isConfigViewOpen && configInspection" class="acu-desk-pet-menu__config" role="group" aria-label="当前配置检测结果">
        <div class="acu-desk-pet-menu__recall-header">
          <button
            ref="configBackEl"
            type="button"
            class="acu-desk-pet-menu__recall-back"
            role="menuitem"
            title="返回动作菜单"
            @click="closeConfig"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M9.8 3.6 5.4 8l4.4 4.4" />
            </svg>
            <span>返回</span>
          </button>
          <p class="acu-desk-pet-menu__recall-title">当前配置</p>
          <span v-if="configInspection.version" class="acu-desk-pet-menu__config-version">
            {{ configInspection.version }}
          </span>
        </div>

        <div class="acu-desk-pet-menu__config-toolbar">
          <span class="acu-desk-pet-menu__config-meta">
            已自动脱敏<template v-if="configInspection.checkedAtText"> · {{ configInspection.checkedAtText }}</template>
          </span>
          <div class="acu-desk-pet-menu__config-tools">
            <button
              type="button"
              class="acu-desk-pet-menu__tool-btn"
              role="menuitem"
              title="重新读取当前配置"
              @click="refreshConfig"
            >
              刷新
            </button>
            <button
              type="button"
              class="acu-desk-pet-menu__tool-btn"
              :class="{ 'is-copied': copyState === 'copied' }"
              role="menuitem"
              :disabled="copyState === 'copying'"
              title="复制已脱敏的配置诊断报告"
              @click="handleCopyConfigReport"
            >
              {{ copyButtonLabel }}
            </button>
          </div>
        </div>

        <div class="acu-desk-pet-menu__config-list" role="list">
          <!-- 1. 基础与开关 -->
          <div class="acu-desk-pet-menu__config-section" role="listitem">
            <p class="acu-desk-pet-menu__config-section-title">{{ configInspection.coreSection.title }}</p>
            <div class="acu-desk-pet-menu__config-grid">
              <div
                v-for="field in configInspection.coreSection.fields"
                :key="field.id"
                class="acu-desk-pet-menu__config-cell"
                :class="{ 'is-full': field.fullWidth }"
              >
                <span class="acu-desk-pet-menu__config-label">{{ field.label }}</span>
                <span class="acu-desk-pet-menu__config-value-row">
                  <span
                    class="acu-desk-pet-menu__config-value"
                    :class="field.tone !== 'neutral' ? `is-tone-${field.tone}` : ''"
                  >{{ field.value }}</span>
                  <span
                    v-if="field.badge"
                    class="acu-desk-pet-menu__config-badge"
                    :class="field.tone !== 'neutral' ? `is-tone-${field.tone}` : ''"
                  >{{ field.badge }}</span>
                </span>
              </div>
            </div>
          </div>

          <!-- 2. 填表模式 -->
          <div class="acu-desk-pet-menu__config-section" role="listitem">
            <p class="acu-desk-pet-menu__config-section-title">{{ configInspection.fillModeSection.title }}</p>
            <div class="acu-desk-pet-menu__config-grid">
              <div
                v-for="field in configInspection.fillModeSection.fields"
                :key="field.id"
                class="acu-desk-pet-menu__config-cell"
                :class="{ 'is-full': field.fullWidth }"
              >
                <span class="acu-desk-pet-menu__config-label">{{ field.label }}</span>
                <span class="acu-desk-pet-menu__config-value-row">
                  <span
                    class="acu-desk-pet-menu__config-value"
                    :class="field.tone !== 'neutral' ? `is-tone-${field.tone}` : ''"
                  >{{ field.value }}</span>
                  <span
                    v-if="field.badge"
                    class="acu-desk-pet-menu__config-badge"
                    :class="field.tone !== 'neutral' ? `is-tone-${field.tone}` : ''"
                  >{{ field.badge }}</span>
                </span>
              </div>
            </div>
          </div>

          <!-- 3. API 链路与预设明细（去重展开） -->
          <div class="acu-desk-pet-menu__config-section" role="listitem">
            <p class="acu-desk-pet-menu__config-section-title">API 链路与预设明细</p>
            <div class="acu-desk-pet-menu__config-bindings">
              <div
                v-for="binding in configInspection.apiBindings"
                :key="binding.id"
                class="acu-desk-pet-menu__config-binding"
              >
                <div class="acu-desk-pet-menu__config-binding-row">
                  <span class="acu-desk-pet-menu__config-binding-k">{{ binding.label }}</span>
                  <span
                    class="acu-desk-pet-menu__config-binding-v"
                    :class="binding.tone !== 'neutral' ? `is-tone-${binding.tone}` : ''"
                  >{{ binding.value }}</span>
                </div>
                <p v-if="binding.note" class="acu-desk-pet-menu__config-note">{{ binding.note }}</p>
              </div>
            </div>

            <div
              v-for="preset in configInspection.apiPresets"
              :key="preset.id"
              class="acu-desk-pet-menu__config-preset"
            >
              <div class="acu-desk-pet-menu__config-preset-head">
                <span class="acu-desk-pet-menu__config-preset-name">{{ preset.name }}</span>
                <span
                  v-for="role in preset.roles"
                  :key="role"
                  class="acu-desk-pet-menu__config-role"
                >{{ role }}</span>
                <span
                  v-if="preset.issueBadge"
                  class="acu-desk-pet-menu__config-badge"
                  :class="preset.tone !== 'neutral' ? `is-tone-${preset.tone}` : ''"
                >{{ preset.issueBadge }}</span>
              </div>

              <div class="acu-desk-pet-menu__config-grid">
                <div class="acu-desk-pet-menu__config-cell">
                  <span class="acu-desk-pet-menu__config-label">连接方式</span>
                  <span class="acu-desk-pet-menu__config-value">{{ preset.connectionType }}</span>
                </div>
                <div class="acu-desk-pet-menu__config-cell">
                  <span class="acu-desk-pet-menu__config-label">API 工具调用</span>
                  <span class="acu-desk-pet-menu__config-value">{{ preset.apiToolEnabledLabel }}</span>
                </div>
                <div v-if="preset.tavernProfile !== undefined" class="acu-desk-pet-menu__config-cell is-full">
                  <span class="acu-desk-pet-menu__config-label">酒馆连接预设</span>
                  <span
                    class="acu-desk-pet-menu__config-value"
                    :class="preset.tone !== 'neutral' ? `is-tone-${preset.tone}` : ''"
                  >{{ preset.tavernProfile }}</span>
                </div>
                <template v-if="preset.isCustomChannel">
                  <div class="acu-desk-pet-menu__config-cell">
                    <span class="acu-desk-pet-menu__config-label">发送渠道</span>
                    <span class="acu-desk-pet-menu__config-value">{{ preset.sendViaLabel }}</span>
                  </div>
                  <div class="acu-desk-pet-menu__config-cell">
                    <span class="acu-desk-pet-menu__config-label">接口协议</span>
                    <span class="acu-desk-pet-menu__config-value">{{ preset.customApiFormatLabel }}</span>
                  </div>
                  <div class="acu-desk-pet-menu__config-cell is-full">
                    <span class="acu-desk-pet-menu__config-label">模型名</span>
                    <span
                      class="acu-desk-pet-menu__config-value"
                      :class="preset.modelMissing ? 'is-tone-error' : ''"
                    >{{ preset.modelLabel }}</span>
                  </div>
                  <div
                    class="acu-desk-pet-menu__config-cell"
                    :class="{ 'is-full': preset.promptPostProcessingLabel == null }"
                  >
                    <span class="acu-desk-pet-menu__config-label">思维强度</span>
                    <span class="acu-desk-pet-menu__config-value">{{ preset.reasoningEffortLabel }}</span>
                  </div>
                  <div v-if="preset.promptPostProcessingLabel != null" class="acu-desk-pet-menu__config-cell">
                    <span class="acu-desk-pet-menu__config-label">提示词后处理</span>
                    <span class="acu-desk-pet-menu__config-value">{{ preset.promptPostProcessingLabel }}</span>
                  </div>
                </template>
              </div>

              <div v-if="preset.isCustomChannel" class="acu-desk-pet-menu__config-extras">
                <span>主体参数：<strong>{{ preset.hasBodyParams ? "已填写" : "未填写" }}</strong></span>
                <span>排除参数：<strong>{{ preset.hasExcludeBodyParams ? "已填写" : "未填写" }}</strong></span>
                <span>请求标头：<strong>{{ preset.hasRequestHeaders ? "已填写" : "未填写" }}</strong></span>
              </div>
            </div>
          </div>

          <!-- 4. 世界书读写 -->
          <div class="acu-desk-pet-menu__config-section" role="listitem">
            <p class="acu-desk-pet-menu__config-section-title">{{ configInspection.worldbookSection.title }}</p>
            <div class="acu-desk-pet-menu__config-grid">
              <div
                v-for="field in configInspection.worldbookSection.fields"
                :key="field.id"
                class="acu-desk-pet-menu__config-cell"
                :class="{ 'is-full': field.fullWidth }"
              >
                <span class="acu-desk-pet-menu__config-label">{{ field.label }}</span>
                <span
                  class="acu-desk-pet-menu__config-value"
                  :class="field.tone !== 'neutral' ? `is-tone-${field.tone}` : ''"
                >{{ field.value }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <template v-else>
        <div class="acu-desk-pet-menu__section">
          <p class="acu-desk-pet-menu__section-title">跳转</p>
          <button
            ref="firstActionEl"
            type="button"
            class="acu-desk-pet-menu__action"
            role="menuitem"
            title="打开数据库仪表盘"
            @click="openDashboard"
          >
            <svg class="acu-desk-pet-menu__icon" viewBox="0 0 16 16" aria-hidden="true">
              <rect x="2.2" y="2.2" width="4.6" height="4.6" rx="1.2" />
              <rect x="9.2" y="2.2" width="4.6" height="4.6" rx="1.2" />
              <rect x="2.2" y="9.2" width="4.6" height="4.6" rx="1.2" />
              <rect x="9.2" y="9.2" width="4.6" height="4.6" rx="1.2" />
            </svg>
            <span class="acu-desk-pet-menu__label">打开仪表盘</span>
          </button>
          <button
            type="button"
            class="acu-desk-pet-menu__action"
            role="menuitem"
            title="打开高级工具页的运行日志"
            @click="emit('open-logs')"
          >
            <svg class="acu-desk-pet-menu__icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 3.2h10M3 8h10M3 12.8h6.4" />
            </svg>
            <span class="acu-desk-pet-menu__label">打开日志</span>
            <span class="acu-desk-pet-menu__hint">运行日志</span>
          </button>
          <button
            type="button"
            class="acu-desk-pet-menu__action"
            role="menuitem"
            title="打开数据库原生可视化表格编辑器"
            @click="emit('open-visualizer')"
          >
            <svg class="acu-desk-pet-menu__icon" viewBox="0 0 16 16" aria-hidden="true">
              <rect x="2.2" y="2.4" width="11.6" height="11.2" rx="1.6" />
              <path d="M2.2 6.4h11.6M2.2 10.2h11.6M6.2 6.4v7.2" />
            </svg>
            <span class="acu-desk-pet-menu__label">打开表格编辑器</span>
          </button>
        </div>

        <div class="acu-desk-pet-menu__section">
          <p class="acu-desk-pet-menu__section-title">功能</p>
          <button
            type="button"
            class="acu-desk-pet-menu__action"
            role="menuitem"
            :disabled="busy"
            title="补齐还没填的楼层，不会改动已经填好的内容。"
            @click="emit('catch-up')"
          >
            <svg class="acu-desk-pet-menu__icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8.6 2.2 4 8.6h3.4L7 13.8l4.8-6.6H8.4l.2-5z" />
            </svg>
            <span class="acu-desk-pet-menu__label">{{ busy ? "正在追平…" : "一键追平" }}</span>
          </button>
          <button
            type="button"
            class="acu-desk-pet-menu__action"
            role="menuitem"
            title="检测当前数据库核心配置、填表模式、API 链路与世界书读写设置。"
            @click="openConfig"
          >
            <svg class="acu-desk-pet-menu__icon" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7" cy="7" r="4.1" />
              <path d="M10.2 10.2 13.4 13.4" />
            </svg>
            <span class="acu-desk-pet-menu__label">检测当前配置</span>
            <span
              class="acu-desk-pet-menu__hint"
              :class="{ 'is-warning': configInspection?.paused }"
            >{{ configInspection?.menuHint || "查看" }}</span>
          </button>
          <button
            v-if="latestRecall"
            type="button"
            class="acu-desk-pet-menu__action"
            role="menuitem"
            title="查看最新一次混合算法或向量表格召回命中的纪要内容。"
            @click="openRecall"
          >
            <svg class="acu-desk-pet-menu__icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.2 3.2h9.6v9.6H3.2z" />
              <path d="M5.4 6h5.2M5.4 8.5h5.2M5.4 11h3.2" />
            </svg>
            <span class="acu-desk-pet-menu__label">最近召回记录</span>
            <span class="acu-desk-pet-menu__hint">{{ latestRecall.hint }}</span>
          </button>
        </div>
      </template>

      <button
        type="button"
        class="acu-desk-pet-menu__close"
        role="menuitem"
        title="关闭动作菜单"
        aria-label="关闭动作菜单"
        @click="close(true)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { NoticeBubbleAppearance_ACU } from "../../shared/desk-pet-appearance";
import type { DeskPetRect } from "../composables/useTaskActivity";
import type {
  DeskPetMenuConfigView,
  DeskPetMenuConfirm,
  DeskPetMenuRecallItem,
  DeskPetMenuRecallView,
} from "./desk-pet-action-menu";

const props = withDefaults(defineProps<{
  anchor: DeskPetRect;
  viewportWidth: number;
  viewportHeight: number;
  viewportOffsetLeft?: number;
  viewportOffsetTop?: number;
  autoFocus?: boolean;
  /** 追平执行中：禁用重复触发。 */
  busy?: boolean;
  /** 非空时整块菜单切换为二次确认卡片。 */
  confirm?: DeskPetMenuConfirm | null;
  /** 当前配置检测结果（纯同步只读、已脱敏，点击「检测当前配置」切换子视图）。 */
  configInspection?: DeskPetMenuConfigView | null;
  /** 一键复制脱敏配置诊断报告的异步处理器。 */
  copyConfigReport?: (() => Promise<boolean>) | null;
  /** 最新一次混合算法或向量表格召回结果（点击「最近召回记录」查看）。 */
  latestRecall?: DeskPetMenuRecallView | null;
  /** 与气泡共用同一套外观配色，避免自定义主题下两块 UI 割裂。 */
  colors?: NoticeBubbleAppearance_ACU["colors"];
}>(), {
  viewportOffsetLeft: 0,
  viewportOffsetTop: 0,
  autoFocus: false,
  busy: false,
  confirm: null,
  configInspection: null,
  copyConfigReport: null,
  latestRecall: null,
  colors: undefined,
});

const emit = defineEmits<{
  (event: "close", restoreFocus: boolean): void;
  (event: "open-dashboard"): void;
  (event: "open-logs"): void;
  (event: "open-visualizer"): void;
  (event: "catch-up"): void;
  (event: "detect"): void;
  (event: "copy-config-report"): void;
  (event: "refresh-recall"): void;
  (event: "confirm-catch-up"): void;
  (event: "cancel-catch-up"): void;
}>();

const MENU_WIDTH_PX = 236;
const NARROW_MENU_WIDTH_PX = 248;
const RECALL_MENU_WIDTH_PX = 340;
const CONFIG_MENU_WIDTH_PX = 360;
const MOBILE_RECALL_MENU_WIDTH_PX = 368;
const MENU_MAX_HEIGHT_PX = 420;
const RECALL_MENU_MAX_HEIGHT_PX = 460;
const CONFIG_MENU_MAX_HEIGHT_PX = 500;
const MOBILE_RECALL_MENU_MAX_HEIGHT_PX = 540;
const VIEWPORT_MARGIN_PX = 8;
const MOBILE_RECALL_MARGIN_PX = 10;
const ANCHOR_GAP_PX = 10;
const NARROW_VIEWPORT_PX = 640;

type MenuSide = "right" | "left" | "below" | "above";
type MenuSubView = "menu" | "recall" | "config";

const menuEl = ref<HTMLElement | null>(null);
const backdropEl = ref<HTMLElement | null>(null);
const firstActionEl = ref<HTMLButtonElement | null>(null);
const recallBackEl = ref<HTMLButtonElement | null>(null);
const configBackEl = ref<HTMLButtonElement | null>(null);
const menuSize = ref({ width: 0, height: 0 });
const activeSubView = ref<MenuSubView>("menu");
const expandedRecallRowIds = ref<string[]>([]);
const copyState = ref<"idle" | "copying" | "copied" | "failed">("idle");
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
let ownerDocument: Document | null = null;
let resizeObserver: ResizeObserver | null = null;

const isRecallViewOpen = computed(() => activeSubView.value === "recall" && !!props.latestRecall && !props.confirm);
const isConfigViewOpen = computed(() => activeSubView.value === "config" && !!props.configInspection && !props.confirm);
const isSubViewOpen = computed(() => isRecallViewOpen.value || isConfigViewOpen.value);

const isNarrow = computed(() => props.viewportWidth > 0 && props.viewportWidth < NARROW_VIEWPORT_PX);
const showMobileBackdrop = computed(() => isNarrow.value && isSubViewOpen.value);

const copyButtonLabel = computed(() => {
  if (copyState.value === "copying") return "复制中…";
  if (copyState.value === "copied") return "已复制";
  if (copyState.value === "failed") return "复制失败";
  return "复制报告";
});

const menuWidth = computed(() => {
  const vw = props.viewportWidth;
  if (isSubViewOpen.value) {
    const margin = isNarrow.value ? MOBILE_RECALL_MARGIN_PX : VIEWPORT_MARGIN_PX;
    const desktopPreferred = isConfigViewOpen.value ? CONFIG_MENU_WIDTH_PX : RECALL_MENU_WIDTH_PX;
    const preferred = isNarrow.value ? MOBILE_RECALL_MENU_WIDTH_PX : desktopPreferred;
    if (vw <= 0) return preferred;
    return Math.max(60, Math.min(preferred, vw - margin * 2));
  }
  const preferred = isNarrow.value ? NARROW_MENU_WIDTH_PX : MENU_WIDTH_PX;
  // 视口尚未测量时先用设计宽度；极端窄屏也不小于 60px，避免负宽度。
  if (vw <= 0) return preferred;
  return Math.max(60, Math.min(preferred, vw - VIEWPORT_MARGIN_PX * 2));
});

const menuMaxHeight = computed(() => {
  const vh = props.viewportHeight;
  if (isSubViewOpen.value) {
    if (isNarrow.value) {
      if (vh <= 0) return MOBILE_RECALL_MENU_MAX_HEIGHT_PX;
      const ratioBudget = Math.round(vh * 0.72);
      return Math.max(180, Math.min(MOBILE_RECALL_MENU_MAX_HEIGHT_PX, ratioBudget, vh - MOBILE_RECALL_MARGIN_PX * 2));
    }
    const desktopMax = isConfigViewOpen.value ? CONFIG_MENU_MAX_HEIGHT_PX : RECALL_MENU_MAX_HEIGHT_PX;
    if (vh <= 0) return desktopMax;
    return Math.max(180, Math.min(desktopMax, vh - VIEWPORT_MARGIN_PX * 2));
  }
  if (vh <= 0) return MENU_MAX_HEIGHT_PX;
  return Math.max(160, Math.min(MENU_MAX_HEIGHT_PX, vh - VIEWPORT_MARGIN_PX * 2));
});

/** 已测高度优先；未测量时给一个保守估计，避免首帧跳到屏幕外。 */
const measuredHeight = computed(() => (menuSize.value.height > 0 ? menuSize.value.height : 240));

/** 朝屏幕中间展开：优先左右，其次上下；都不够时选空间最大的一侧。 */
const side = computed<MenuSide>(() => {
  const { x, y, width, height } = props.anchor;
  const vw = props.viewportWidth;
  const vh = props.viewportHeight;
  const ox = props.viewportOffsetLeft || 0;
  const oy = props.viewportOffsetTop || 0;
  if (vw <= 0 || vh <= 0) return "right";
  if (isSubViewOpen.value && isNarrow.value) {
    return (oy + vh) - (y + height) >= (y - oy) ? "below" : "above";
  }
  const needW = menuWidth.value + ANCHOR_GAP_PX + VIEWPORT_MARGIN_PX;
  const needH = Math.min(measuredHeight.value, menuMaxHeight.value) + ANCHOR_GAP_PX + VIEWPORT_MARGIN_PX;
  const spaces: Array<[MenuSide, number]> = [
    ["right", (ox + vw) - (x + width)],
    ["left", x - ox],
    ["below", (oy + vh) - (y + height)],
    ["above", y - oy],
  ];
  const required = (candidate: MenuSide): number =>
    candidate === "right" || candidate === "left" ? needW : needH;
  const fitting = spaces.find(([candidate, space]) => space >= required(candidate));
  if (fitting) return fitting[0];
  return [...spaces].sort((a, b) => b[1] - a[1])[0][0];
});

const menuPosition = computed(() => {
  const { x, y, width, height } = props.anchor;
  const vw = props.viewportWidth;
  const vh = props.viewportHeight;
  const ox = props.viewportOffsetLeft || 0;
  const oy = props.viewportOffsetTop || 0;
  const size = { width: menuWidth.value, height: Math.min(measuredHeight.value, menuMaxHeight.value) };
  if (isSubViewOpen.value && isNarrow.value && vw > 0 && vh > 0) {
    const margin = MOBILE_RECALL_MARGIN_PX;
    const centeredX = ox + Math.max(margin, Math.round((vw - size.width) / 2));
    const centeredY = oy + Math.max(margin, Math.min(vh - size.height - margin, Math.round((vh - size.height) / 2)));
    return { x: centeredX, y: centeredY };
  }
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const minX = ox + VIEWPORT_MARGIN_PX;
  const maxX = ox + Math.max(VIEWPORT_MARGIN_PX, vw - size.width - VIEWPORT_MARGIN_PX);
  const minY = oy + VIEWPORT_MARGIN_PX;
  const maxY = oy + Math.max(VIEWPORT_MARGIN_PX, vh - size.height - VIEWPORT_MARGIN_PX);
  const clampX = (value: number) => Math.min(Math.max(minX, value), maxX);
  const clampY = (value: number) => Math.min(Math.max(minY, value), maxY);
  switch (side.value) {
    case "right":
      return { x: clampX(x + width + ANCHOR_GAP_PX), y: clampY(centerY - size.height / 2) };
    case "left":
      return { x: clampX(x - ANCHOR_GAP_PX - size.width), y: clampY(centerY - size.height / 2) };
    case "below":
      return { x: clampX(centerX - size.width / 2), y: clampY(y + height + ANCHOR_GAP_PX) };
    default:
      return { x: clampX(centerX - size.width / 2), y: clampY(y - ANCHOR_GAP_PX - size.height) };
  }
});

const menuStyle = computed(() => ({
  width: `${menuWidth.value}px`,
  maxHeight: `${menuMaxHeight.value}px`,
  transform: `translate3d(${Math.round(menuPosition.value.x)}px, ${Math.round(menuPosition.value.y)}px, 0)`,
}));

/** 颜色沿用气泡外观设置；设置缺省时回落到与气泡一致的奶油金配色。 */
const paletteStyle = computed(() => {
  const colors = props.colors;
  return {
    "--dpm-bg": colors?.background || "#fffaf0",
    "--dpm-text": colors?.text || "#3d3122",
    "--dpm-muted": colors?.muted || "#7a6a52",
    "--dpm-border": colors?.border || "#e9cf8a",
    "--dpm-accent": colors?.info || "#d4a93a",
    "--dpm-ok": colors?.success || "#3d8b57",
    "--dpm-warn": colors?.warning || "#b87918",
    "--dpm-danger": colors?.danger || "#c2503a",
    "--dpm-danger-text": colors?.dangerText || "#a33d29",
  };
});

function close(restoreFocus = false): void {
  emit("close", restoreFocus);
}

function openDashboard(): void {
  close();
  emit("open-dashboard");
}

function clearCopyResetTimer(): void {
  if (copyResetTimer !== null) {
    clearTimeout(copyResetTimer);
    copyResetTimer = null;
  }
}

function openConfig(): void {
  emit("detect");
  clearCopyResetTimer();
  copyState.value = "idle";
  activeSubView.value = "config";
}

function closeConfig(): void {
  clearCopyResetTimer();
  copyState.value = "idle";
  activeSubView.value = "menu";
}

function refreshConfig(): void {
  emit("detect");
  clearCopyResetTimer();
  copyState.value = "idle";
}

async function handleCopyConfigReport(): Promise<void> {
  if (copyState.value === "copying") return;
  clearCopyResetTimer();
  if (!props.copyConfigReport) {
    emit("copy-config-report");
    return;
  }
  copyState.value = "copying";
  let ok = false;
  try {
    ok = (await props.copyConfigReport()) === true;
  } catch {
    ok = false;
  }
  copyState.value = ok ? "copied" : "failed";
  copyResetTimer = setTimeout(() => {
    copyState.value = "idle";
    copyResetTimer = null;
  }, 1800);
}

function openRecall(): void {
  emit("refresh-recall");
  expandedRecallRowIds.value = [];
  activeSubView.value = "recall";
}

function closeRecall(): void {
  activeSubView.value = "menu";
  expandedRecallRowIds.value = [];
}

function hasRecallItemDetail(item: DeskPetMenuRecallItem): boolean {
  return Boolean(item.chronicleText || item.location);
}

function isRecallItemExpanded(rowId: string): boolean {
  return expandedRecallRowIds.value.includes(rowId);
}

function toggleRecallItem(rowId: string): void {
  if (expandedRecallRowIds.value.includes(rowId)) {
    expandedRecallRowIds.value = expandedRecallRowIds.value.filter(id => id !== rowId);
  } else {
    expandedRecallRowIds.value = [...expandedRecallRowIds.value, rowId];
  }
}

function cancelCatchUp(): void {
  emit("cancel-catch-up");
}

function confirmCatchUp(): void {
  emit("confirm-catch-up");
}

function measure(): void {
  const el = menuEl.value;
  if (!el) return;
  const height = el.offsetHeight;
  if (height > 0) menuSize.value = { width: el.offsetWidth, height };
}

function isInsideMenu(target: EventTarget | null): boolean {
  return !!target && !!menuEl.value?.contains(target as Node);
}

function onDocumentPointerDown(event: Event): void {
  if (backdropEl.value && event.target && backdropEl.value.contains(event.target as Node)) return;
  if (!isInsideMenu(event.target)) close();
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    if (isInsideMenu(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
    close(true);
    return;
  }
  if (!isInsideMenu(event.target)) return;
  const items = Array.from(menuEl.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
  if (!items.length) return;
  const index = items.indexOf(ownerDocument?.activeElement as HTMLButtonElement);
  let next: number;
  if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (index + 1) % items.length;
  else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = items.length - 1;
  else return;
  event.preventDefault();
  items[next].focus();
}

async function focusAction(): Promise<void> {
  await nextTick();
  (configBackEl.value
    ?? recallBackEl.value
    ?? firstActionEl.value
    ?? menuEl.value?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'))?.focus();
}

defineExpose({ focusAction });

watch(() => props.autoFocus, enabled => {
  if (enabled) void focusAction();
});

watch(() => props.confirm, async value => {
  if (value) activeSubView.value = "menu";
  const hadFocus = isInsideMenu(ownerDocument?.activeElement ?? null);
  await nextTick();
  measure();
  if (hadFocus) await focusAction();
});

const recallSnapshotSignature = computed(() => {
  const value = props.latestRecall;
  if (!value) return "";
  return [
    value.status,
    value.metaLine,
    value.queryText,
    value.errorMessage,
    value.items.map(item => item.rowId).join(","),
  ].join("|");
});

watch(() => props.latestRecall, value => {
  if (!value && activeSubView.value === "recall") {
    activeSubView.value = "menu";
    expandedRecallRowIds.value = [];
  }
});

watch(() => props.configInspection, value => {
  if (!value && activeSubView.value === "config") {
    activeSubView.value = "menu";
  }
});

watch(recallSnapshotSignature, (next, prev) => {
  if (next !== prev) {
    expandedRecallRowIds.value = [];
  }
});

watch(isSubViewOpen, async () => {
  const hadFocus = isInsideMenu(ownerDocument?.activeElement ?? null);
  await nextTick();
  measure();
  if (hadFocus) await focusAction();
});

onMounted(() => {
  ownerDocument = menuEl.value?.ownerDocument ?? null;
  ownerDocument?.addEventListener("pointerdown", onDocumentPointerDown, true);
  ownerDocument?.addEventListener("keydown", onDocumentKeydown, true);
  const Observer = ownerDocument?.defaultView?.ResizeObserver;
  if (Observer && menuEl.value) {
    resizeObserver = new Observer(() => measure());
    resizeObserver.observe(menuEl.value);
  }
  void nextTick().then(measure);
  if (props.autoFocus) void focusAction();
});

onBeforeUnmount(() => {
  clearCopyResetTimer();
  ownerDocument?.removeEventListener("pointerdown", onDocumentPointerDown, true);
  ownerDocument?.removeEventListener("keydown", onDocumentKeydown, true);
  resizeObserver?.disconnect();
  resizeObserver = null;
  ownerDocument = null;
});
</script>

<style scoped>
.acu-desk-pet-menu__backdrop {
  position: fixed;
  inset: 0;
  z-index: 9411;
  background: rgba(20, 15, 8, 0.28);
  touch-action: none;
  pointer-events: auto;
}

.acu-desk-pet-menu {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 9412;
  box-sizing: border-box;
  pointer-events: auto;
  font-family: inherit;
}

.acu-desk-pet-menu__panel {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-height: inherit;
  padding: 7px;
  overflow: hidden auto;
  border: 1px solid var(--dpm-border);
  border-radius: 16px;
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--dpm-bg) 82%, #fff) 0%, var(--dpm-bg) 58%);
  color: var(--dpm-text);
  box-shadow:
    0 16px 36px rgba(70, 50, 10, 0.2),
    0 3px 9px rgba(70, 50, 10, 0.14),
    inset 0 1px 0 rgba(255, 255, 255, 0.6);
  font-size: 12.5px;
  line-height: 1.4;
  animation: acu-desk-pet-menu-in 0.14s ease-out both;
  scrollbar-width: thin;
}

.acu-desk-pet-menu.is-side-right .acu-desk-pet-menu__panel {
  transform-origin: left center;
}

.acu-desk-pet-menu.is-side-left .acu-desk-pet-menu__panel {
  transform-origin: right center;
}

.acu-desk-pet-menu.is-side-below .acu-desk-pet-menu__panel {
  transform-origin: center top;
}

.acu-desk-pet-menu.is-side-above .acu-desk-pet-menu__panel {
  transform-origin: center bottom;
}

.acu-desk-pet-menu__panel *,
.acu-desk-pet-menu__panel *::before,
.acu-desk-pet-menu__panel *::after {
  box-sizing: border-box;
}

.acu-desk-pet-menu__section {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.acu-desk-pet-menu__section + .acu-desk-pet-menu__section {
  margin-top: 5px;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--dpm-border) 55%, transparent);
}

.acu-desk-pet-menu__section-title {
  margin: 0;
  padding: 1px 30px 4px 8px;
  color: var(--dpm-muted);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.14em;
}

.acu-desk-pet-menu__action {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 32px;
  padding: 6px 8px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.acu-desk-pet-menu__action:hover {
  background: color-mix(in srgb, var(--dpm-accent) 13%, transparent);
}

.acu-desk-pet-menu__action:active {
  background: color-mix(in srgb, var(--dpm-accent) 20%, transparent);
}

.acu-desk-pet-menu__action:focus-visible {
  outline: 2px solid var(--dpm-accent);
  outline-offset: -2px;
}

.acu-desk-pet-menu__action:disabled {
  opacity: 0.55;
  cursor: default;
}

.acu-desk-pet-menu__action:disabled:hover {
  background: transparent;
}

.acu-desk-pet-menu__icon {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: var(--dpm-accent);
  stroke-width: 1.35;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.acu-desk-pet-menu__label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.acu-desk-pet-menu__hint {
  flex: 0 0 auto;
  color: var(--dpm-muted);
  font-size: 10.5px;
}

.acu-desk-pet-menu__hint.is-warning {
  color: var(--dpm-warn);
  font-weight: 600;
}

.acu-desk-pet-menu__close {
  appearance: none;
  position: absolute;
  top: 5px;
  right: 5px;
  width: 22px;
  height: 22px;
  padding: 4px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dpm-muted);
  cursor: pointer;
}

.acu-desk-pet-menu__close svg {
  display: block;
  width: 100%;
  height: 100%;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
}

.acu-desk-pet-menu__close:hover,
.acu-desk-pet-menu__close:focus-visible {
  background: color-mix(in srgb, var(--dpm-accent) 15%, transparent);
  color: var(--dpm-text);
  outline: none;
}

.acu-desk-pet-menu__confirm {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 4px 3px 2px;
}

.acu-desk-pet-menu__confirm-title {
  margin: 0;
  padding-right: 24px;
  font-size: 12.5px;
  font-weight: 700;
}

.acu-desk-pet-menu__confirm-text {
  margin: 0;
  max-height: 34vh;
  overflow: auto;
  color: var(--dpm-muted);
  font-size: 11.5px;
  line-height: 1.55;
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.acu-desk-pet-menu__confirm-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-top: 2px;
}

.acu-desk-pet-menu__button {
  appearance: none;
  flex: 0 0 auto;
  min-height: 28px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--dpm-border) 90%, transparent);
  border-radius: 999px;
  background: transparent;
  color: var(--dpm-text);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.acu-desk-pet-menu__button:hover {
  background: color-mix(in srgb, var(--dpm-accent) 12%, transparent);
}

.acu-desk-pet-menu__button:focus-visible {
  outline: 2px solid var(--dpm-accent);
  outline-offset: 1px;
}

.acu-desk-pet-menu__button.is-danger {
  border-color: var(--dpm-danger);
  color: var(--dpm-danger-text);
}

.acu-desk-pet-menu__button.is-danger:hover {
  background: var(--dpm-danger);
  color: var(--dpm-bg);
}

.acu-desk-pet-menu__panel.is-recall-open,
.acu-desk-pet-menu__panel.is-config-open {
  overflow: hidden;
}

.acu-desk-pet-menu__config {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  gap: 6px;
  padding: 2px 2px 1px;
}

.acu-desk-pet-menu__config-version {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dpm-accent) 16%, transparent);
  color: var(--dpm-muted);
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.acu-desk-pet-menu__config-toolbar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.acu-desk-pet-menu__config-meta {
  color: var(--dpm-muted);
  font-size: 10.5px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}

.acu-desk-pet-menu__config-tools {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
}

.acu-desk-pet-menu__tool-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 24px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--dpm-border) 85%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--dpm-bg) 50%, #fff);
  color: var(--dpm-text);
  font: inherit;
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.acu-desk-pet-menu__tool-btn:hover:not(:disabled),
.acu-desk-pet-menu__tool-btn:focus-visible {
  background: color-mix(in srgb, var(--dpm-accent) 16%, transparent);
  outline: none;
}

.acu-desk-pet-menu__tool-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.acu-desk-pet-menu__tool-btn.is-copied {
  border-color: color-mix(in srgb, var(--dpm-ok) 65%, transparent);
  color: var(--dpm-ok);
}

.acu-desk-pet-menu__config-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  gap: 7px;
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding-right: 1px;
  scrollbar-width: thin;
}

.acu-desk-pet-menu__config-section {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid color-mix(in srgb, var(--dpm-border) 68%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--dpm-bg) 55%, #fff);
  padding: 7px 8px;
}

.acu-desk-pet-menu__config-section-title {
  margin: 0;
  color: var(--dpm-muted);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.acu-desk-pet-menu__config-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px 7px;
}

.acu-desk-pet-menu__config-cell {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  padding: 4px 6px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--dpm-accent) 6%, transparent);
}

.acu-desk-pet-menu__config-cell.is-full {
  grid-column: 1 / -1;
}

.acu-desk-pet-menu__config-label {
  color: var(--dpm-muted);
  font-size: 10px;
  line-height: 1.3;
}

.acu-desk-pet-menu__config-value-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}

.acu-desk-pet-menu__config-badge {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1.45;
  background: color-mix(in srgb, var(--dpm-accent) 16%, transparent);
  color: var(--dpm-text);
}

.acu-desk-pet-menu__config-badge.is-tone-warning {
  background: color-mix(in srgb, var(--dpm-warn) 16%, transparent);
  color: var(--dpm-warn);
}

.acu-desk-pet-menu__config-badge.is-tone-error {
  background: color-mix(in srgb, var(--dpm-danger) 14%, transparent);
  color: var(--dpm-danger-text);
}

.acu-desk-pet-menu__config-value {
  margin: 0;
  color: var(--dpm-text);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.acu-desk-pet-menu__config-value.is-tone-warning,
.acu-desk-pet-menu__config-binding-v.is-tone-warning {
  color: var(--dpm-warn);
}

.acu-desk-pet-menu__config-value.is-tone-error,
.acu-desk-pet-menu__config-binding-v.is-tone-error {
  color: var(--dpm-danger-text);
}

.acu-desk-pet-menu__config-bindings {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.acu-desk-pet-menu__config-binding {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 6px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--dpm-accent) 5%, transparent);
}

.acu-desk-pet-menu__config-binding-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.acu-desk-pet-menu__config-binding-k {
  flex: 0 0 auto;
  color: var(--dpm-muted);
  font-size: 10.5px;
  font-weight: 600;
}

.acu-desk-pet-menu__config-binding-v {
  min-width: 0;
  text-align: right;
  font-size: 11px;
  font-weight: 600;
  color: var(--dpm-text);
  overflow-wrap: anywhere;
}

.acu-desk-pet-menu__config-preset {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px;
  border: 1px dashed color-mix(in srgb, var(--dpm-border) 85%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--dpm-bg) 70%, #fff);
}

.acu-desk-pet-menu__config-preset-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.acu-desk-pet-menu__config-preset-name {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--dpm-text);
  overflow-wrap: anywhere;
}

.acu-desk-pet-menu__config-role {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1.5;
  background: color-mix(in srgb, var(--dpm-accent) 18%, transparent);
  color: var(--dpm-text);
}

.acu-desk-pet-menu__config-extras {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding: 4px 6px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--dpm-border) 22%, transparent);
  font-size: 10px;
  color: var(--dpm-muted);
}

.acu-desk-pet-menu__config-extras strong {
  color: var(--dpm-text);
  font-weight: 600;
}

.acu-desk-pet-menu__config-note {
  margin: 0;
  color: var(--dpm-muted);
  font-size: 10px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.acu-desk-pet-menu__recall {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  gap: 6px;
  padding: 2px 2px 1px;
}

.acu-desk-pet-menu__recall-header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  padding-right: 26px;
}

.acu-desk-pet-menu__recall-back {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
  min-height: 24px;
  padding: 0 7px 0 4px;
  border: 1px solid color-mix(in srgb, var(--dpm-border) 85%, transparent);
  border-radius: 999px;
  background: transparent;
  color: var(--dpm-text);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.acu-desk-pet-menu__recall-back svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.acu-desk-pet-menu__recall-back:hover,
.acu-desk-pet-menu__recall-back:focus-visible {
  background: color-mix(in srgb, var(--dpm-accent) 14%, transparent);
  outline: none;
}

.acu-desk-pet-menu__recall-title {
  margin: 0;
  font-size: 12.5px;
  font-weight: 700;
}

.acu-desk-pet-menu__recall-meta {
  flex: 0 0 auto;
  margin: 0;
  color: var(--dpm-muted);
  font-size: 10.5px;
  line-height: 1.35;
}

.acu-desk-pet-menu__recall-query {
  flex: 0 0 auto;
  margin: 0;
  padding: 5px 7px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--dpm-accent) 8%, transparent);
  color: var(--dpm-muted);
  font-size: 11px;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.acu-desk-pet-menu__recall-empty,
.acu-desk-pet-menu__recall-error {
  flex: 0 0 auto;
  margin: 0;
  padding: 9px 8px;
  border-radius: 9px;
  font-size: 11.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.acu-desk-pet-menu__recall-empty {
  border: 1px dashed color-mix(in srgb, var(--dpm-border) 75%, transparent);
  background: color-mix(in srgb, var(--dpm-accent) 5%, transparent);
  color: var(--dpm-muted);
}

.acu-desk-pet-menu__recall-error {
  border: 1px solid color-mix(in srgb, var(--dpm-danger) 55%, transparent);
  background: color-mix(in srgb, var(--dpm-danger) 8%, transparent);
  color: var(--dpm-danger-text);
}

.acu-desk-pet-menu__recall-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  gap: 5px;
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding-right: 1px;
  scrollbar-width: thin;
}

.acu-desk-pet-menu__recall-item {
  flex: 0 0 auto;
  border: 1px solid color-mix(in srgb, var(--dpm-border) 68%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--dpm-bg) 55%, #fff);
  overflow: hidden;
}

.acu-desk-pet-menu__recall-item-head {
  appearance: none;
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.acu-desk-pet-menu__recall-item-head:hover:not(:disabled),
.acu-desk-pet-menu__recall-item-head:focus-visible {
  background: color-mix(in srgb, var(--dpm-accent) 10%, transparent);
  outline: none;
}

.acu-desk-pet-menu__recall-item-head:disabled {
  cursor: default;
}

.acu-desk-pet-menu__recall-item-top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.acu-desk-pet-menu__recall-code {
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.acu-desk-pet-menu__recall-badge {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.5;
  background: color-mix(in srgb, var(--dpm-accent) 16%, transparent);
  color: var(--dpm-text);
}

.acu-desk-pet-menu__recall-badge.is-fixed {
  background: color-mix(in srgb, var(--dpm-accent) 26%, transparent);
}

.acu-desk-pet-menu__recall-badge.is-all {
  background: color-mix(in srgb, var(--dpm-border) 45%, transparent);
  color: var(--dpm-muted);
}

.acu-desk-pet-menu__recall-time {
  margin-left: auto;
  max-width: 100%;
  color: var(--dpm-muted);
  font-size: 10px;
  overflow-wrap: anywhere;
}

.acu-desk-pet-menu__recall-summary {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--dpm-text);
  overflow-wrap: anywhere;
}

.acu-desk-pet-menu__recall-detail {
  padding: 5px 8px 7px;
  border-top: 1px dashed color-mix(in srgb, var(--dpm-border) 60%, transparent);
  background: color-mix(in srgb, var(--dpm-accent) 4%, transparent);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.acu-desk-pet-menu__recall-location {
  margin: 0;
  color: var(--dpm-muted);
  font-size: 10.5px;
  line-height: 1.4;
}

.acu-desk-pet-menu__recall-body {
  margin: 0;
  color: var(--dpm-text);
  font-size: 11px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

@keyframes acu-desk-pet-menu-in {
  from {
    opacity: 0;
    transform: scale(0.96);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@media (max-width: 640px) {
  .acu-desk-pet-menu__panel {
    padding: 8px;
    padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px));
    font-size: 13px;
  }

  .acu-desk-pet-menu__action {
    min-height: 40px;
    padding: 8px 10px;
  }

  .acu-desk-pet-menu__section-title {
    font-size: 10.5px;
  }

  .acu-desk-pet-menu__close {
    top: 6px;
    right: 6px;
    width: 30px;
    height: 30px;
    padding: 6px;
  }

  .acu-desk-pet-menu__recall-header {
    padding-right: 34px;
  }

  .acu-desk-pet-menu__recall-back {
    min-height: 32px;
    padding: 0 10px 0 6px;
    font-size: 12px;
  }

  .acu-desk-pet-menu__recall-title {
    font-size: 13.5px;
  }

  .acu-desk-pet-menu__config-version {
    font-size: 10.5px;
  }

  .acu-desk-pet-menu__config-meta {
    font-size: 11px;
  }

  .acu-desk-pet-menu__tool-btn {
    min-height: 32px;
    padding: 0 11px;
    font-size: 11.5px;
  }

  .acu-desk-pet-menu__config-section {
    padding: 8px 10px;
  }

  .acu-desk-pet-menu__config-section-title {
    font-size: 11px;
  }

  .acu-desk-pet-menu__config-label {
    font-size: 11.5px;
  }

  .acu-desk-pet-menu__config-value {
    font-size: 12.5px;
    line-height: 1.5;
  }

  .acu-desk-pet-menu__config-note {
    font-size: 11.5px;
    line-height: 1.45;
  }

  .acu-desk-pet-menu__recall-meta {
    font-size: 11px;
  }

  .acu-desk-pet-menu__recall-query {
    padding: 6px 8px;
    font-size: 11.5px;
  }

  .acu-desk-pet-menu__recall-item-head {
    padding: 8px 10px;
    gap: 4px;
  }

  .acu-desk-pet-menu__recall-summary {
    font-size: 12px;
  }

  .acu-desk-pet-menu__recall-detail {
    padding: 7px 10px 9px;
  }

  .acu-desk-pet-menu__recall-body {
    font-size: 12px;
    line-height: 1.6;
  }
}

@media (pointer: coarse) {
  .acu-desk-pet-menu__action {
    min-height: 40px;
  }

  .acu-desk-pet-menu__recall-back,
  .acu-desk-pet-menu__tool-btn {
    min-height: 36px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .acu-desk-pet-menu__panel {
    animation: none;
  }

  .acu-desk-pet-menu__action,
  .acu-desk-pet-menu__close,
  .acu-desk-pet-menu__button {
    transition: none;
  }
}
</style>
