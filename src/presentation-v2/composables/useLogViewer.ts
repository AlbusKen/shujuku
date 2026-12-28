/**
 * useLogViewer — 运行日志页业务流编排
 *
 * 页面只消费本 composable；日志读写集中对接 shared/log-buffer，避免 v2
 * Vue 组件复用旧 presentation/log-viewer 的 jQuery 状态机。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  type LogEntry,
  type LogLevel,
  clearLogs,
  getAllLogs,
  getKnownTags,
  getLogCount,
  isDebugLogEnabled,
  setDebugLogEnabled,
  subscribe,
} from '../../shared/log-buffer';
import { acuCancelAnimationFrame, acuRequestAnimationFrame } from '../bootstrap/host-env';
import { getAcuHostDocument } from '../bootstrap/host-document';
import { useDevOptions } from './useDevOptions';
import { type LogErrorHint, resolveLogErrorHint } from './log-error-hints';
import { useToastStore } from '../stores/toast-store';

export type LogLevelFilter = LogLevel | 'all';

export interface LogViewerMessage {
  kind: 'success' | 'info' | 'warning' | 'error';
  text: string;
}

const levelOptions: { value: LogLevelFilter; label: string }[] = [
  { value: 'all', label: '全部级别' },
  { value: 'api', label: 'API 请求' },
  { value: 'debug', label: 'Debug' },
  { value: 'warn', label: 'Warn' },
  { value: 'error', label: 'Error' },
];

function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const doc = getAcuHostDocument();
  const a = doc.createElement('a');
  a.href = url;
  a.download = filename;
  doc.body.appendChild(a);
  a.click();
  doc.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function useLogViewer() {
  const toast = useToastStore();
  const { apiLogEnabled, setApiLogEnabled, warnLogEnabled, setWarnLogEnabled } = useDevOptions();
  const logs = ref<LogEntry[]>([]);
  const knownTags = ref<string[]>([]);
  const totalCount = ref(0);
  const levelFilter = ref<LogLevelFilter>('all');
  const tagFilter = ref('all');
  const keyword = ref('');
  const paused = ref(false);
  // 暂停只冻结当前视图；新日志由全局有界缓冲区持有，不另建积压队列。
  const pendingCount = ref(0);
  const autoScroll = ref(true);
  const debugLogEnabled = ref(false);
  const message = ref<LogViewerMessage | null>(null);
  let unsubscribe: (() => void) | null = null;
  let rafId: number | null = null;

  const hintCache = new Map<number, LogErrorHint | null>();

  function getEntryHint(entry: LogEntry): LogErrorHint | null {
    if (entry.level !== 'error') return null;
    let hint = hintCache.get(entry.id);
    if (hint === undefined) {
      hint = resolveLogErrorHint(entry);
      if (hintCache.size > 4000) hintCache.clear();
      hintCache.set(entry.id, hint);
    }
    return hint;
  }

  function matchesKeyword(entry: LogEntry, needle: string): boolean {
    if (entry.message.toLowerCase().includes(needle)) return true;
    if (entry.tag.toLowerCase().includes(needle)) return true;
    const hint = getEntryHint(entry);
    if (hint) {
      if (hint.code.toLowerCase().includes(needle)) return true;
      if (hint.httpStatus !== undefined && `http ${hint.httpStatus}`.includes(needle)) return true;
    }
    return false;
  }

  const tagOptions = computed(() => [
    { value: 'all', label: '全部模块' },
    ...knownTags.value.map(tag => ({ value: tag, label: tag })),
  ]);

  const filteredLogs = computed(() => {
    const needle = keyword.value.trim().toLowerCase();
    return logs.value.filter(entry => {
      if (levelFilter.value !== 'all' && entry.level !== levelFilter.value) return false;
      if (tagFilter.value !== 'all' && entry.tag !== tagFilter.value) return false;
      if (needle && !matchesKeyword(entry, needle)) return false;
      return true;
    });
  });

  const visibleLogs = computed(() => filteredLogs.value.slice().reverse());
  const filteredCount = computed(() => filteredLogs.value.length);
  const statusLabel = computed(() => {
    if (paused.value) return pendingCount.value ? `已暂停，${pendingCount.value} 条待显示` : '已暂停';
    return '实时更新中';
  });
  const debugLabel = computed(() => (debugLogEnabled.value ? 'Debug 采集中' : 'Debug 未采集'));
  const warnLabel = computed(() => (warnLogEnabled.value ? 'Warn 采集中' : 'Warn 未采集'));
  const apiLabel = computed(() => (apiLogEnabled.value ? 'API 采集中' : 'API 未采集'));

  function refresh(): void {
    logs.value = getAllLogs();
    pendingCount.value = 0;
    knownTags.value = getKnownTags();
    totalCount.value = getLogCount();
    debugLogEnabled.value = isDebugLogEnabled();
    if (tagFilter.value !== 'all' && !knownTags.value.includes(tagFilter.value)) {
      tagFilter.value = 'all';
    }
  }

  function scheduleRefresh(): void {
    if (rafId !== null) return;
    rafId = acuRequestAnimationFrame(() => {
      rafId = null;
      refresh();
    });
  }

  function setPaused(value: boolean): void {
    paused.value = value;
    if (value && rafId !== null) {
      acuCancelAnimationFrame(rafId);
      rafId = null;
    }
    if (!value) {
      refresh();
    }
  }

  function clearAll(): void {
    clearLogs();
    refresh();
    message.value = null;
    toast.success('日志缓冲区已清空。');
  }

  async function copyFiltered(): Promise<void> {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard?.writeText) {
      toast.error('当前环境不支持自动复制，请使用导出功能。');
      return;
    }
    try {
      const text = filteredLogs.value
        .map(entry => {
          const parsedDate = new Date(entry.timestamp);
          const time = Number.isNaN(parsedDate.getTime())
            ? String(entry.timestamp ?? '')
            : parsedDate.toISOString();
          return `[${time}] [${entry.level.toUpperCase()}] [${entry.tag}] ${entry.message}`;
        })
        .join('\n');
      await clipboard.writeText(text);
      toast.success(`已复制 ${filteredLogs.value.length} 条日志。`);
    } catch {
      toast.error('复制日志失败，请使用导出功能。');
    }
  }

  function setDebugCollection(enabled: boolean): void {
    setDebugLogEnabled(enabled);
    debugLogEnabled.value = enabled;
    message.value = null;
    if (enabled) toast.info('已开始采集 Debug 日志；排查完成后建议关闭。');
    else toast.success('已停止采集 Debug 日志。');
  }

  function setApiCollection(enabled: boolean): void {
    setApiLogEnabled(enabled);
    message.value = null;
    if (enabled) toast.info('已开始采集 API 请求与回复；分享日志前请检查隐私。');
    else toast.success('已停止采集 API 请求与回复。');
  }

  function setWarnCollection(enabled: boolean): void {
    setWarnLogEnabled(enabled);
    message.value = null;
    if (enabled) toast.info('已开始采集 Warn 日志；排查完成后建议关闭。');
    else toast.success('已停止采集 Warn 日志。');
  }

  function exportFiltered(): void {
    const exportData = filteredLogs.value.map(entry => {
      const hint = getEntryHint(entry);
      return {
        time: new Date(entry.timestamp).toISOString(),
        level: entry.level,
        tag: entry.tag,
        message: entry.message,
        ...(hint ? { hintCode: hint.code } : {}),
        ...(hint?.httpStatus !== undefined ? { httpStatus: hint.httpStatus } : {}),
      };
    });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadJson(`acu-logs-${stamp}.json`, exportData);
    message.value = null;
    toast.success(`已导出 ${exportData.length} 条日志。`);
  }

  onMounted(() => {
    refresh();
    unsubscribe = subscribe(() => {
      totalCount.value = getLogCount();
      knownTags.value = getKnownTags();
      if (paused.value) {
        pendingCount.value = Math.min(pendingCount.value + 1, totalCount.value);
        return;
      }
      scheduleRefresh();
    });
  });

  onBeforeUnmount(() => {
    unsubscribe?.();
    unsubscribe = null;
    pendingCount.value = 0;
    logs.value = [];
    if (rafId !== null) {
      acuCancelAnimationFrame(rafId);
      rafId = null;
    }
  });

  return {
    logs,
    visibleLogs,
    levelOptions,
    tagOptions,
    levelFilter,
    tagFilter,
    keyword,
    paused,
    autoScroll,
    debugLogEnabled,
    warnLogEnabled,
    apiLogEnabled,
    message,
    totalCount,
    filteredCount,
    pendingCount,
    statusLabel,
    debugLabel,
    warnLabel,
    apiLabel,
    refresh,
    setPaused,
    clearAll,
    copyFiltered,
    setDebugCollection,
    setWarnCollection,
    setApiCollection,
    exportFiltered,
  };
}
