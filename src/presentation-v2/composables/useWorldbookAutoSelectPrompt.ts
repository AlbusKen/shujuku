/**
 * useWorldbookAutoSelectPrompt — 新角色卡开新对话时触发世界书选择智能优化确认框
 *
 * 挂载在 App.vue setup 中：
 * - 监听 chat-runtime-reload-signal（聊天加载/切换稳定后）与 settings deferred load settled 信号
 * - 仅对未优化/未拒绝的新角色卡 + 无用户消息/无旧填表历史的新对话 + 存在可选世界书条目时弹窗
 * - 使用 dialogStore.confirm 询问用户；选否写入 declined，选是调用数据库预设执行筛选
 * - 进度与结果通过 beginNoticeTask_ACU 反馈；若面板已打开则触发页面刷新以同步勾选框
 */
import { onBeforeUnmount } from 'vue';
import { subscribeChatRuntimeReloaded_ACU } from '../../shared/chat-runtime-reload-signal';
import { beginNoticeTask_ACU } from '../../shared/notice-hub';
import { subscribeSettingsDeferredLoadSettled_ACU } from '../../shared/settings-load-readiness';
import { logWarn_ACU } from '../../shared/utils';
import { useDialogStore } from '../stores/dialog-store';
import { useRootShellStore } from '../stores/root-shell-store';

const PROMPT_TITLE_ACU = '优化当前角色卡的世界书选择';
const PROMPT_MESSAGE_ACU = [
  '检测到这是首次使用的新角色卡。是否调用数据库预设 AI，仅根据条目名称自动筛选当前角色卡的「填表世界书」和「推进世界书」？',
  '',
  '系统将避开正文文风、输出格式等无关规则条目，仅保留世界观、人物设定等有效条目，且只在数据库内部关闭无关条目，不会修改酒馆实际世界书状态。',
].join('\n');

export function useWorldbookAutoSelectPrompt(): void {
  const dialogStore = useDialogStore();
  const rootShell = useRootShellStore();

  let unmounted = false;
  let isPromptingOrRunning = false;
  let evaluationSeq = 0;
  let pendingRetryChatFileName: string | null = null;
  const promptedSessionKeys = new Set<string>();

  async function maybePromptForChat(rawChatFileName: string): Promise<void> {
    if (unmounted || isPromptingOrRunning) return;
    const chatFileName = String(rawChatFileName ?? '').trim();
    const seq = ++evaluationSeq;

    let autoSelectService: typeof import('../../service/worldbook/worldbook-auto-select');
    let eligibility;
    try {
      autoSelectService = await import('../../service/worldbook/worldbook-auto-select');
      eligibility = await autoSelectService.evaluateWorldbookAutoSelectEligibility_ACU();
    } catch (error) {
      logWarn_ACU('[WorldbookAutoSelect] 评估新角色卡世界书优化条件失败:', error);
      return;
    }

    if (unmounted || seq !== evaluationSeq || isPromptingOrRunning) return;

    if (!eligibility.eligible) {
      if (eligibility.reason === 'settings_deferred_loading') {
        pendingRetryChatFileName = chatFileName;
      }
      return;
    }

    pendingRetryChatFileName = null;
    const dedupeKey = `${eligibility.charKey}\u0000${chatFileName}`;
    if (promptedSessionKeys.has(dedupeKey)) return;
    promptedSessionKeys.add(dedupeKey);
    isPromptingOrRunning = true;

    try {
      const confirmed = await dialogStore.confirm({
        title: PROMPT_TITLE_ACU,
        message: PROMPT_MESSAGE_ACU,
        confirmLabel: '确认优化',
        cancelLabel: '暂不需要',
        confirmVariant: 'primary',
      });

      if (unmounted) return;

      if (!confirmed) {
        const declineResult = autoSelectService.recordWorldbookAutoSelectDeclined_ACU(eligibility.charKey);
        if (!declineResult.ok) {
          logWarn_ACU('[WorldbookAutoSelect] 记录暂不需要状态失败:', declineResult.message);
        }
        return;
      }

      const task = beginNoticeTask_ACU('世界书智能选择', {
        detail: '正在优化当前角色卡世界书选择...',
      });

      try {
        const result = await autoSelectService.runWorldbookAutoSelectForCurrentCharacter_ACU({
          charKey: eligibility.charKey,
          fillPlan: eligibility.fillPlan,
          plotPlan: eligibility.plotPlan,
        });

        if (result.ok) {
          const parts: string[] = [];
          if (result.fill && result.fill.totalCount > 0) {
            parts.push(`填表保留 ${result.fill.keptCount}/${result.fill.totalCount} 条`);
          }
          if (result.plot && result.plot.totalCount > 0) {
            parts.push(`推进保留 ${result.plot.keptCount}/${result.plot.totalCount} 条`);
          }
          const summary = parts.length > 0 ? parts.join('，') : '已完成筛选';
          task.end({
            kind: 'success',
            title: '世界书选择优化完成',
            text: `世界书选择优化完成：${summary}（仅在数据库内部生效）`,
          });
          if (rootShell.isOpen) {
            rootShell.requestOpenRefresh();
          }
        } else {
          // 失败时不锁定本次会话去重键，方便修复预设后再次触发。
          promptedSessionKeys.delete(dedupeKey);
          task.end({
            kind: 'error',
            title: '世界书选择优化失败',
            text: `世界书选择优化失败：${result.error || '未知错误'}（原世界书配置未改动）`,
          });
        }
      } catch (error) {
        promptedSessionKeys.delete(dedupeKey);
        const message = error instanceof Error ? error.message : String(error || '未知错误');
        task.end({
          kind: 'error',
          title: '世界书选择优化失败',
          text: `世界书选择优化失败：${message}（原世界书配置未改动）`,
        });
      }
    } finally {
      isPromptingOrRunning = false;
    }
  }

  const unsubscribeReloaded = subscribeChatRuntimeReloaded_ACU((chatFileName: string) => {
    void maybePromptForChat(chatFileName);
  });

  const unsubscribeDeferredSettled = subscribeSettingsDeferredLoadSettled_ACU(() => {
    if (pendingRetryChatFileName === null) return;
    const retryChat = pendingRetryChatFileName;
    pendingRetryChatFileName = null;
    void maybePromptForChat(retryChat);
  });

  onBeforeUnmount(() => {
    unmounted = true;
    unsubscribeReloaded();
    unsubscribeDeferredSettled();
  });
}
