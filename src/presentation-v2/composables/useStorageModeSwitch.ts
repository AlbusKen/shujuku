import { ref } from 'vue';
import { getCurrentStorageMode } from '../../service/table/storage-mode';
import { getCurrentProviderMode, pendingRuntimeReloadError_ACU, switchStorageMode } from '../../service/table/table-storage-strategy';
import {
  ensurePromptTemplateEnabled_ACU, rollbackStorageMode_ACU, setStorageMode_ACU, snapshotSettingsFields_ACU, stripStorageModeFallback_ACU,
} from '../../service/settings/settings-write-service';
import { logError_ACU } from '../../shared/utils';
import type { StorageMode } from '../../shared/table-storage-provider';
import { useToastStore } from '../stores/toast-store';
import { dashboardCopy } from '../copy/dashboard-copy';
import { formatErrorDetail } from '../copy/error-enum-labels';

export interface DashboardStorageOption {
  value: StorageMode;
  label: string;
  description: string;
}

function normalizeStorageMode(raw: string): StorageMode {
  return raw === "sqlite" ? "sqlite" : "native";
}

export function useStorageModeSwitch() {
  const toast = useToastStore();
  const storageMode = ref(getCurrentStorageMode());
  const storageMessage = ref<{ kind: 'error'; text: string } | null>(null);
  const switching = ref(false);
  const storageOptions: DashboardStorageOption[] = [
    {
      value: "native",
      label: dashboardCopy.storage.modeLabel("native"),
      description: dashboardCopy.storage.optionDescription.native,
    },
    {
      value: "sqlite",
      label: dashboardCopy.storage.modeLabel("sqlite"),
      description: dashboardCopy.storage.optionDescription.sqlite,
    },
  ];


  function refresh(): void {
    storageMode.value = getCurrentStorageMode();
  }

  async function switchMode(rawMode: string): Promise<void> {
    const mode = normalizeStorageMode(rawMode);
    const blocked = pendingRuntimeReloadError_ACU();
    storageMessage.value = null;
    if (blocked) {
      toast.warning(blocked);
      refresh();
      return;
    }
    const before = snapshotSettingsFields_ACU(["storageMode", "charCardPrompt"]);
    const rollback = (reason: string, kind: "warning" | "error") => {
      const activeMode = getCurrentProviderMode() ?? normalizeStorageMode(String(before.storageMode));
      const result = rollbackStorageMode_ACU(before, activeMode, reason);
      refresh();
      toast[result.ok ? kind : "error"](result.message || reason);
    };
    try {
      const writeResult = setStorageMode_ACU(mode);
      if (!writeResult.ok) {
        storageMessage.value = { kind: "error", text: writeResult.message || "存储模式保存失败。" };
        refresh();
        return;
      }
      storageMode.value = mode;
      const switchResult = await switchStorageMode(mode);
      if (switchResult && !switchResult.switched) {
        rollback(switchResult.error || "切换期间聊天已变化，未能完成存储模式切换。", "warning");
        return;
      }
      toast.success(
        switchResult?.reloadedForCurrentChat
          ? `${dashboardCopy.storage.switched(mode)}已按当前聊天重新加载。`
          : dashboardCopy.storage.switched(mode),
      );
    } catch (error: any) {
      logError_ACU("[ACU-V2] storage mode switch failed", error);
      const raw = typeof error === "string" ? error : error?.message;
      const detail = stripStorageModeFallback_ACU(typeof raw === "string" ? raw : "");
      rollback(`存储模式切换失败：${formatErrorDetail(detail)}`, "error");
      return;
    }
    ensurePromptTemplateEnabled_ACU();
    refresh();
  }

  async function setStorageMode(value: string): Promise<void> {
    if (switching.value) return;
    switching.value = true;
    try {
      await switchMode(value);
    } finally {
      switching.value = false;
    }
  }

  return { storageMode, storageMessage, storageOptions, switching, setStorageMode, refresh };
}
