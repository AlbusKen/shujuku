/**
 * 设置未落盘时在通知汇流口登记常驻任务；气泡挂在设置外壳之外，新旧界面都可见。
 * 宿主重新确认落盘后结束任务。设置加载后检查一次保全副本，有可恢复副本时登记提示。
 */
import { watch } from 'vue';
import { useDialogStore } from '../stores/dialog-store';
import {
  confirmConfigRepair_ACU,
  subscribeLocalConfigRepair_ACU,
  type LocalConfigRepair_ACU,
  flushPendingLocalConfigCacheUnavailableNotice_ACU,
  getSettingsPersistenceState_ACU,
  subscribeSettingsPersistence_ACU,
  type SettingsPersistenceState_ACU,
} from '../../service/settings/settings-persistence-status';
import { beginNoticeTask_ACU, getNoticeHubSnapshot_ACU, subscribeNoticeHub_ACU, type NoticeTaskHandle_ACU } from '../../shared/notice-hub';
import { SETTINGS_UNSAVED_TEXT_ACU, exportSettingsNamespaceBackup_ACU } from '../composables/useSettingsPersistence';
import {
  formatSettingsRescueTime_ACU,
  isSettingsRescueChecked_ACU,
  refreshSettingsRescueCandidate_ACU,
  settingsRescueCandidate_ACU,
  type SettingsRescueCandidate_ACU,
} from '../composables/useSettingsRescue';

export type SettingsPersistenceNoticeOptions_ACU = { openShell?: (pageId?: string) => unknown };

let handle_ACU: NoticeTaskHandle_ACU | null = null;
let rescueHandle_ACU: NoticeTaskHandle_ACU | null = null;
let repairHandle_ACU: NoticeTaskHandle_ACU | null = null;
let cleanups_ACU: Array<() => void> | null = null;

function syncRepair_ACU(repair: LocalConfigRepair_ACU | 'failed' | null): void {
  repairHandle_ACU?.end();
  repairHandle_ACU = null;
  if (!repair) return;
  let dialog: Promise<void> | null = null;
  const failed = repair === 'failed';
  const show = async () => {
    if (failed) return confirmConfigRepair_ACU();
    // bootstrap 在挂载应用前安装通知，等本轮挂载结束再取 Pinia。
    const { getAcuV2PiniaForBridge } = await import('./mount');
    const pinia = getAcuV2PiniaForBridge();
    if (!pinia || handle.ended) return;
    const accepted = await useDialogStore(pinia).confirm({
      title: '要重建本地配置副本吗？',
      message: [
        `酒馆中缺少或无法使用：${repair.missing.join('、') || '无'}`,
        ...(repair.localOnly === null ? ['无法确认本地有哪些内容，清除后可能丢失仅存在本地的配置。'] : [
          `只在本地、可以保留：${repair.localOnly.join('、') || '无'}`,
          `本地读不出：${repair.unreadable.join('、') || '无'}`,
        ]),
        '重建时以酒馆中的配置为准，只在本地且能读出的内容会保留。读不出且酒馆中没有的内容将丢失。聊天里的表格不受影响。',
      ].join('\n'),
      confirmLabel: '清除并重建', cancelLabel: '暂不处理', confirmVariant: 'danger',
    });
    if (accepted && !handle.ended) await confirmConfigRepair_ACU();
  };
  const run = () => dialog ??= show().finally(() => { dialog = null; });
  const handle = beginNoticeTask_ACU('本地配置副本', {
    detail: failed ? '本地配置副本重建未完成，请关闭其他酒馆页面后重试。聊天里的表格不受影响。'
      : '本地配置副本无法读取，请选择是否重建。聊天里的表格不受影响。',
    kind: 'warning', busy: false, dismissible: false, action: { label: '处理', run },
  });
  repairHandle_ACU = handle;
  if (!failed) void run().catch(() => { /* 保留「处理」按钮，未确认不清除。 */ });
}

function sync_ACU(state: SettingsPersistenceState_ACU): void {
  if (state === 'unsaved') {
    if (handle_ACU && !handle_ACU.ended) return;
    handle_ACU = beginNoticeTask_ACU('配置保存', {
      detail: SETTINGS_UNSAVED_TEXT_ACU,
      kind: 'error',
      code: 'CONFIG_STORAGE_UNSAVED',
      busy: false,
      dismissible: false,
      action: { label: '导出当前配置', run: () => { exportSettingsNamespaceBackup_ACU(); } },
    });
    return;
  }
  if (!handle_ACU) return;
  const current = handle_ACU;
  handle_ACU = null;
  current.end(state === 'confirmed' ? { kind: 'success', text: '配置已重新写入磁盘。' } : undefined);
}

function syncRescue_ACU(candidate: SettingsRescueCandidate_ACU | null, openShell?: (pageId?: string) => unknown): void {
  rescueHandle_ACU?.end();
  rescueHandle_ACU = null;
  if (!candidate) return;
  rescueHandle_ACU = beginNoticeTask_ACU('配置保全', {
    detail: `发现 ${formatSettingsRescueTime_ACU(candidate)} 的未写入配置副本，比当前酒馆设置更新。`,
    kind: 'warning',
    busy: false,
    dismissible: true,
    action: openShell ? { label: '查看', run: () => { void openShell(); } } : null,
  });
}

export function installSettingsPersistenceNotice_ACU(options: SettingsPersistenceNoticeOptions_ACU = {}): void {
  if (cleanups_ACU) return;
  const cleanups: Array<() => void> = [];
  cleanups_ACU = cleanups;
  cleanups.push(subscribeSettingsPersistence_ACU(sync_ACU));
  cleanups.push(subscribeLocalConfigRepair_ACU(syncRepair_ACU));
  cleanups.push(watch(settingsRescueCandidate_ACU, candidate => syncRescue_ACU(candidate, options.openShell), { flush: 'sync' }));
  let settingsVersion = getNoticeHubSnapshot_ACU().settingsVersion;
  const stopHub = subscribeNoticeHub_ACU(() => {
    if (isSettingsRescueChecked_ACU()) { stopHub(); return; }
    const next = getNoticeHubSnapshot_ACU().settingsVersion;
    if (next === settingsVersion) return;
    settingsVersion = next;
    void refreshSettingsRescueCandidate_ACU();
  });
  cleanups.push(stopHub);
  sync_ACU(getSettingsPersistenceState_ACU());
  syncRescue_ACU(settingsRescueCandidate_ACU.value, options.openShell);
  flushPendingLocalConfigCacheUnavailableNotice_ACU();
  void refreshSettingsRescueCandidate_ACU();
}

/** 测试用：卸载订阅并结束任务。 */
export function _resetSettingsPersistenceNotice_ACU(): void {
  cleanups_ACU?.forEach(cleanup => cleanup());
  cleanups_ACU = null;
  syncRepair_ACU(null);
  handle_ACU?.end();
  handle_ACU = null;
  rescueHandle_ACU?.end();
  rescueHandle_ACU = null;
}
