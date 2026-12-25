/**
 * tests/service/table/native-swipe-archive-rollback-scope.test.ts
 *
 * 验证 applyNativeSwipeStatePatches_ACU 返回的回滚闭包自身能够确认当前仍是原聊天：
 * - 宿主原地复用同一个 chat 数组切换到聊天 B 后，回滚不得把原聊天 A 的 swipe 字段写回 B；
 * - 仍在原聊天 A（含仅切换隔离标识、新聊天首次获得 chatId）时，回滚行为不变；
 * - 连续调用回滚闭包幂等，不重复回滚或错写后续状态；
 * - 独立于 live chat 的 detached 数组在原地替换后不误写新消息对象。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _set_SillyTavern_API_ACU } from '../../../src/shared/host-api';
import { NATIVE_SWIPE_TABLE_FIELD_ACU } from '../../../src/data/repositories/chat-message-data-repo';

const state = vi.hoisted(() => ({
  sharedChat: [] as any[],
  chatKey: 'chat-A',
  isolationKey: 'iso-a',
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => state.sharedChat,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentChatFileIdentifier_ACU() { return state.chatKey; },
  getCurrentIsolationKey_ACU: () => state.isolationKey,
  settings_ACU: {},
}));

import {
  applyNativeSwipeStatePatches_ACU,
  type NativeSwipeStateFieldPatch_ACU,
} from '../../../src/service/table/native-swipe-archive';

function setHostChatId(chatId: string | undefined): void {
  _set_SillyTavern_API_ACU(chatId === undefined ? ({} as any) : ({ chatId } as any));
}

function makeChatAMessages() {
  return [
    { is_user: false, name: '艾莉丝', send_date: '2026-12-25 10:00', mes: '聊天 A 首楼' },
    {
      is_user: false,
      name: '艾莉丝',
      send_date: '2026-12-25 10:01',
      mes: '聊天 A 回复',
      [NATIVE_SWIPE_TABLE_FIELD_ACU]: { 'iso-a': { version: 2, activeBody: 'A-old' } },
    },
  ];
}

function makeChatBMessages() {
  return [
    { is_user: false, name: '鲍勃', send_date: '2026-12-25 11:00', mes: '聊天 B 首楼' },
    {
      is_user: false,
      name: '鲍勃',
      send_date: '2026-12-25 11:01',
      mes: '聊天 B 回复',
      [NATIVE_SWIPE_TABLE_FIELD_ACU]: { 'iso-b': { version: 2, activeBody: 'B-keep' } },
    },
  ];
}

function buildPatch(messageIndex = 1): NativeSwipeStateFieldPatch_ACU {
  return {
    messageIndex,
    existed: true,
    previous: { 'iso-a': { version: 2, activeBody: 'A-old' } },
    next: undefined,
    action: 'invalidated',
  };
}

beforeEach(() => {
  state.sharedChat.splice(0, state.sharedChat.length, ...makeChatAMessages());
  state.chatKey = 'chat-A';
  state.isolationKey = 'iso-a';
  setHostChatId('chat-A');
});

afterEach(() => {
  _set_SillyTavern_API_ACU(null);
});

describe('applyNativeSwipeStatePatches_ACU 跨聊天回滚作用域核对', () => {
  it('原地复用同一个 chat 数组切换到聊天 B 后，回滚不得把原聊天 A 的 swipe 状态写进 B', () => {
    const rollback = applyNativeSwipeStatePatches_ACU(state.sharedChat, [buildPatch(1)]);
    expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]).toBeUndefined();

    // 模拟酒馆原地复用同一个数组切换到聊天 B
    state.sharedChat.splice(0, state.sharedChat.length, ...makeChatBMessages());
    setHostChatId('chat-B');
    state.chatKey = 'chat-B';

    rollback();

    expect(state.sharedChat[1].mes).toBe('聊天 B 回复');
    expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]).toEqual({
      'iso-b': { version: 2, activeBody: 'B-keep' },
    });
  });

  it('无 chatId 宿主原地切换聊天且 chatKey 延迟未更新时，回滚仍按首楼指纹拦截不污染 B', () => {
    setHostChatId(undefined);
    state.chatKey = 'delayed-key';
    const rollback = applyNativeSwipeStatePatches_ACU(state.sharedChat, [buildPatch(1)]);

    // 宿主无 chatId，chatKey 尚未更新，仅原地替换了消息内容
    state.sharedChat.splice(0, state.sharedChat.length, ...makeChatBMessages());

    rollback();

    expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]).toEqual({
      'iso-b': { version: 2, activeBody: 'B-keep' },
    });
  });

  it('仍在原聊天 A 但仅切换隔离标识时，回滚仍正常恢复原聊天 A 的 swipe 状态', () => {
    const rollback = applyNativeSwipeStatePatches_ACU(state.sharedChat, [buildPatch(1)]);
    expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]).toBeUndefined();

    // 仅切换隔离标识，仍在聊天 A
    state.isolationKey = 'iso-other';

    rollback();

    expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]).toEqual({
      'iso-a': { version: 2, activeBody: 'A-old' },
    });
  });

  it('新聊天 A 在保存期间首次获得 chatId 时，回滚仍正常恢复原聊天 A', () => {
    setHostChatId('');
    state.chatKey = '';
    const rollback = applyNativeSwipeStatePatches_ACU(state.sharedChat, [buildPatch(1)]);
    expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]).toBeUndefined();

    // 同一新聊天首次落盘获得 chatId 和 chatKey
    setHostChatId('chat-A-first-id');
    state.chatKey = 'chat-A-first-id';

    rollback();

    expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]).toEqual({
      'iso-a': { version: 2, activeBody: 'A-old' },
    });
  });

  it('回滚闭包重复调用时保持幂等，不会覆盖回滚后的新状态', () => {
    const rollback = applyNativeSwipeStatePatches_ACU(state.sharedChat, [buildPatch(1)]);
    rollback();
    expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]).toEqual({
      'iso-a': { version: 2, activeBody: 'A-old' },
    });

    // 后续同聊天产生新状态后，若外层误重复调用 rollback，不得回退新状态
    state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU] = { 'iso-a': { version: 2, activeBody: 'A-newer' } };
    rollback();
    expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]).toEqual({
      'iso-a': { version: 2, activeBody: 'A-newer' },
    });
  });
});
