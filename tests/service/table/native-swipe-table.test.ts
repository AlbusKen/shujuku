import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  save: vi.fn(),
  replay: vi.fn(),
  bridge: null as unknown,
  flightMode: { enabled: false, enabledAt: 0, hiddenRowIds: [] as string[], bigSummarySheetKey: 'sheet_da_zong_jie' },
  detachedFlightStates: new WeakMap<any[], Record<string, any>>(),
  txOptionsLog: [] as any[],
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => mocks.chat, saveChatToHostStrict_ACU: mocks.save,
}));
vi.mock('../../../src/service/chat/chat-service', () => ({ getActiveChatStorageIdentity_ACU: () => 'chat' }));
vi.mock('../../../src/service/flight-mode/flight-mode-state', () => ({
  getCurrentFlightModeState_ACU: (chatOverride?: any[], isolationKeyOverride = '') => {
    const detached = chatOverride ? mocks.detachedFlightStates.get(chatOverride)?.[isolationKeyOverride] : undefined;
    const state = detached ?? mocks.flightMode;
    return { ...state, hiddenRowIds: [...(state.hiddenRowIds || [])] };
  },
  setDetachedFlightModeState_ACU: (chat: any[], isolationKey: string, state: any) => {
    const map = mocks.detachedFlightStates.get(chat) ?? {};
    map[isolationKey] = { ...state, hiddenRowIds: [...(state.hiddenRowIds || [])] };
    mocks.detachedFlightStates.set(chat, map);
  },
  stageFlightModeHiddenRowIds_ACU: (hiddenRowIds: string[], chatOverride?: any[], isolationKeyOverride = '') => {
    if (chatOverride && chatOverride !== mocks.chat) {
      const map = mocks.detachedFlightStates.get(chatOverride) ?? {};
      const previous = map[isolationKeyOverride] ? { ...map[isolationKeyOverride], hiddenRowIds: [...map[isolationKeyOverride].hiddenRowIds] } : null;
      map[isolationKeyOverride] = { ...(previous ?? mocks.flightMode), hiddenRowIds: [...hiddenRowIds] };
      mocks.detachedFlightStates.set(chatOverride, map);
      return () => {
        if (previous) map[isolationKeyOverride] = previous;
        else delete map[isolationKeyOverride];
      };
    }
    const previous = [...mocks.flightMode.hiddenRowIds];
    mocks.flightMode.hiddenRowIds = [...hiddenRowIds];
    return () => { mocks.flightMode.hiddenRowIds = previous; };
  },
}));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: {},
  currentChatFileIdentifier_ACU: 'chat',
  currentJsonTableData_ACU: null,
  getCurrentIsolationKey_ACU: () => '',
}));
vi.mock('../../../src/service/table/manual-catch-up-provisional-bridge', () => ({ readActiveProvisionalBridge_ACU: () => mocks.bridge }));
vi.mock('../../../src/service/table/storage-mode', () => ({ getCurrentStorageMode: () => 'native' }));
vi.mock('../../../src/service/table/storage-frame-v2-replay', () => ({
  loadTableStateFromFramesV2Detailed_ACU: mocks.replay,
}));
vi.mock('../../../src/service/table/table-write-transaction', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/service/table/table-write-transaction')>();
  return {
    ...actual,
    runTableWriteTransaction_ACU: (
      options: Parameters<typeof actual.runTableWriteTransaction_ACU>[0],
      task: Parameters<typeof actual.runTableWriteTransaction_ACU>[1],
    ) => {
      mocks.txOptionsLog.push(options);
      return actual.runTableWriteTransaction_ACU(options, task);
    },
  };
});

import {
  captureNativeSwipeTableIntent_ACU, formatDeletedReplyEarlierFloorSkipNotice_ACU, hasNativeSwipeCandidateChange_ACU,
  readDeletedReplyRollback_ACU, readNativeSwipeWorldbookData_ACU, readNativeSwipeWorldbookProjection_ACU,
  refillNativeSwipeTableCandidate_ACU,
  registerNativeSwipeTableCandidate_ACU, restoreNativeSwipeTableCandidate_ACU, syncNativeSwipeTableAfterBodyEdit_ACU,
} from '../../../src/service/table/native-swipe-table';
import {
  applyNativeSwipeStatePatches_ACU,
  planNativeSwipeStateReconcileForWrite_ACU,
} from '../../../src/service/table/native-swipe-archive';
import { getCurrentFlightModeState_ACU, stageFlightModeHiddenRowIds_ACU } from '../../../src/service/flight-mode/flight-mode-state';
import { getTableDataFingerprint_ACU } from '../../../src/service/table/table-data-upgrade-audit';
import { clearRuntimeOnlyPendingSheets_ACU, markRuntimeOnlyPendingSheets_ACU } from '../../../src/service/table/runtime-only-pending-state';
import { clearLogs, getAllLogs, setDebugLogEnabled } from '../../../src/shared/log-buffer';
import {
  _resetTableWriteTransactionLocksForTest_ACU,
  captureTableRuntimeRevisionForWriteSet_ACU,
  runTableWriteTransaction_ACU,
} from '../../../src/service/table/table-write-transaction';

const scope = { chatKey: 'chat', isolationKey: '', isCurrent: () => true };
const archiveField = 'TavernDB_ACU_NativeSwipeState';
const tableField = 'TavernDB_ACU_IsolatedData';

function tag(value: string, source = 'group_fill') {
  return { _acu_storage_version: 2, storageFrame: {
    version: 2, logEntries: [{ source, operations: [] }], headRevision: value,
  } };
}

function seedTag(filled = false) {
  return { ...tag('checkpoint:root'), storageFrame: {
    version: 2, logEntries: [], headRevision: 'checkpoint:root',
    checkpoint: { kind: 'full', reason: 'init', data: { sheet_a: { name: '纪要表' } },
      event: { filledSheetKeys: filled ? ['sheet_a'] : [] } },
  } };
}

function select(slot: number) {
  const message = mocks.chat.at(-1);
  message.swipe_id = slot;
  message.mes = message.swipes[slot];
}

function deliverSwipe(body = 'B') {
  const index = mocks.chat.length - 1;
  const reply = mocks.chat[index];
  reply.swipe_id = reply.swipes.length;
  const intent = captureNativeSwipeTableIntent_ACU(mocks.chat, index);
  expect(intent).not.toBeNull();
  reply.swipes.push(body);
  select(reply.swipe_id);
  return intent!;
}

async function registerSwipe(body = 'B') {
  const intent = deliverSwipe(body);
  expect(['updated', 'registered']).toContain(await registerNativeSwipeTableCandidate_ACU(scope, intent));
  return intent;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.txOptionsLog = [];
  _resetTableWriteTransactionLocksForTest_ACU();
  mocks.bridge = null;
  clearRuntimeOnlyPendingSheets_ACU();
  mocks.flightMode.enabled = false;
  mocks.flightMode.hiddenRowIds = [];
  mocks.flightMode.bigSummarySheetKey = 'sheet_da_zong_jie';
  mocks.detachedFlightStates = new WeakMap();
  mocks.save.mockResolvedValue(undefined);
  mocks.replay.mockResolvedValue({ baseKind: 'full_checkpoint' });
  mocks.chat.splice(0, mocks.chat.length,
    { is_user: false, mes: '开场白', [tableField]: { '': seedTag() } },
    { is_user: true, mes: '继续' },
    { is_user: false, mes: 'A', swipe_id: 0, swipes: ['A'], [tableField]: { '': tag('A') } },
  );
});

describe('原生末楼 Swipe 表格视图', () => {
  it('新候选正文尚不存在时，从同一回滚视图回放世界书数据', async () => {
    const reply = mocks.chat[2];
    reply.swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(mocks.chat, 2)!;
    const baseline = { sheet_a: { content: [['row_id', '名称'], ['1', '前缀']] } };
    mocks.replay.mockImplementationOnce(async (view: any[]) => {
      expect(view[0][tableField]['']).toEqual(seedTag());
      expect(view[2][tableField]['']).toBeUndefined();
      expect(reply[tableField]['']).toEqual(tag('A'));
      return { baseKind: 'full_checkpoint', data: baseline };
    });
    await expect(readNativeSwipeWorldbookData_ACU(intent, 'chat', '', vi.fn())).resolves.toBe(baseline);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('首个原生 Swipe 的前楼独立补填在所有候选间共享，重开后仍保留', async () => {
    const opening = mocks.chat[0][tableField][''];
    const first = tag('A');
    expect(await refillNativeSwipeTableCandidate_ACU(scope, await registerSwipe(), async view => {
      expect(view.chat.map(message => message.mes)).toEqual(['开场白', '继续', 'B']);
      expect(view.chat[0][tableField]['']).toEqual(opening);
      expect(view.chat[2][tableField]['']).toBeUndefined();
      expect(mocks.chat[2][tableField]['']).toBeUndefined();
      view.chat[0][tableField] = { '': seedTag(true) };
      view.onFramesPersisted?.(0, [0]);
      view.chat[2][tableField] = { '': tag('B') };
      view.onFramesPersisted?.(2, [2]);
      return true;
    })).toBe('updated');
    expect(mocks.save).toHaveBeenCalledTimes(2);
    expect(mocks.save.mock.calls[1][0].verifyFields.map((item: any) => item.messageIndex)).toEqual([0, 2, 2]);
    expect(mocks.chat[0][tableField]['']).toEqual(seedTag(true));
    expect(Object.keys(mocks.chat[2][archiveField][''].base)).toEqual(['2']);
    const persisted = structuredClone(mocks.chat);
    mocks.chat.splice(0, mocks.chat.length, ...persisted);

    select(0);
    expect(hasNativeSwipeCandidateChange_ACU(mocks.chat, 2, '')).toBe(true);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect(mocks.chat[0][tableField]['']).toEqual(seedTag(true));
    expect(mocks.chat[2][tableField]['']).toEqual(first);
    select(1);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect(mocks.chat[0][tableField]['']).toEqual(seedTag(true));
    expect(mocks.chat[2][tableField]['']).toEqual(tag('B'));
  });

  it('使用候选正文的批次即使也改写前楼，仍按候选恢复', async () => {
    expect(await refillNativeSwipeTableCandidate_ACU(scope, await registerSwipe(), async ({ chat, onFramesPersisted }) => {
      chat[0][tableField] = { '': seedTag(true) };
      chat[2][tableField] = { '': tag('B') };
      onFramesPersisted?.(2, [0, 2]);
      return true;
    })).toBe('updated');
    expect(await refillNativeSwipeTableCandidate_ACU(scope, await registerSwipe('C'), async ({ chat }) => {
      expect(chat[0][tableField]['']).toEqual(seedTag());
      expect(chat[2][tableField]['']).toBeUndefined();
      chat[2][tableField] = { '': tag('C') };
      return true;
    })).toBe('updated');
    expect(mocks.chat[0][tableField]['']).toEqual(seedTag());
    select(1);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect(mocks.chat[0][tableField]['']).toEqual(seedTag(true));
  });

  it('普通调度没有安排填表时，也能切回原来的表格', async () => {
    expect(await refillNativeSwipeTableCandidate_ACU(scope, await registerSwipe(), async () => true)).toBe('unchanged');
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.chat[2][tableField]['']).toBeUndefined();
    select(0);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect(mocks.chat[2][tableField]['']).toEqual(tag('A'));
  });

  it('首稿初始化写出的整库结果从 B 的表格视图中移除', async () => {
    delete mocks.chat[0][tableField];
    mocks.chat[2][tableField] = { '': seedTag(true) };
    expect(await refillNativeSwipeTableCandidate_ACU(scope, await registerSwipe(), async ({ chat }) => {
      expect(chat[2][tableField]['']).toBeUndefined();
      chat[2][tableField] = { '': seedTag(true) };
      return true;
    })).toBe('updated');
  });

  it('填表失败后丢弃已经完成的局部批次', async () => {
    expect(await refillNativeSwipeTableCandidate_ACU(scope, await registerSwipe(), async ({ chat }) => {
      chat[0][tableField] = { '': seedTag(true) };
      return false;
    })).toBe('unchanged');
    expect(mocks.chat[0][tableField]['']).toEqual(seedTag());
    expect(mocks.chat[2][tableField]['']).toBeUndefined();
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it('切回 A 后拒绝迟到的 B 结果', async () => {
    await expect(refillNativeSwipeTableCandidate_ACU(scope, await registerSwipe(), async ({ chat }) => {
      chat[2][tableField] = { '': tag('B') };
      select(0);
      await restoreNativeSwipeTableCandidate_ACU(scope, 2);
      return true;
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.chat[2][tableField]['']).toEqual(tag('A'));
    expect(mocks.save).toHaveBeenCalledTimes(2);
  });

  it('宿主保存失败时同时恢复全部涉及的楼层与归档', async () => {
    const intent = await registerSwipe();
    const previousArchive = mocks.chat[2][archiveField];
    mocks.save.mockRejectedValueOnce(new Error('host save failed'));
    await expect(refillNativeSwipeTableCandidate_ACU(scope, intent, async ({ chat }) => {
      chat[0][tableField] = { '': seedTag(true) };
      chat[2][tableField] = { '': tag('B') };
      return true;
    })).rejects.toThrow('host save failed');
    expect(mocks.chat[0][tableField]['']).toEqual(seedTag());
    expect(mocks.chat[2][tableField]['']).toBeUndefined();
    expect(mocks.chat[2][archiveField]).toBe(previousArchive);
  });

  it('拒绝给没有归属记录的多个旧候选猜测表格归属', async () => {
    mocks.chat[2].swipes.push('X');
    select(1);
    expect(await registerNativeSwipeTableCandidate_ACU(scope, deliverSwipe())).toBe('unsupported_active_body_unknown');
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('刷新后使用随普通填表保存的标记，识别实际拥有表格的候选', async () => {
    const reply = mocks.chat[2];
    reply.swipes.push('X');
    select(1);
    reply[archiveField] = { '': {
      version: 2, slot: 0, head: 'A', bodyFingerprint: getTableDataFingerprint_ACU('A'),
    } };
    const persisted = structuredClone(mocks.chat);
    mocks.chat.splice(0, mocks.chat.length, ...persisted);
    expect(await refillNativeSwipeTableCandidate_ACU(scope, await registerSwipe(), async ({ chat }) => {
      chat[2][tableField] = { '': tag('B') };
      return true;
    })).toBe('updated');
    expect(mocks.chat[2][archiveField][''].entries.map((entry: any) => entry.body)).toEqual(['A', 'B']);
  });

  it.each([0, 1])('跳过末尾 %s 楼时，下一次 Swipe 可在填表完成前成立', async skipFloors => {
    const intent = await registerSwipe();
    const targetIndex = skipFloors === 0 ? 2 : 0;
    let finish!: () => void;
    const waitForModel = new Promise<void>(resolve => { finish = resolve; });
    const late = refillNativeSwipeTableCandidate_ACU(scope, intent, async ({ chat }) => {
      await waitForModel;
      chat[targetIndex][tableField] = { '': tag('late-B') };
      return true;
    });
    const rejected = expect(late).rejects.toMatchObject({ name: 'AbortError' });
    const next = await registerSwipe('C');
    finish();
    await rejected;
    expect(mocks.chat[0][tableField]['']).toEqual(seedTag());
    expect(mocks.chat[2][tableField]['']).toBeUndefined();
    const persisted = skipFloors === 1 ? seedTag(true) : tag('C');
    expect(await refillNativeSwipeTableCandidate_ACU(scope, next, async ({ chat, onFramesPersisted }) => {
      chat[targetIndex][tableField] = { '': persisted };
      onFramesPersisted?.(targetIndex, [targetIndex]);
      return true;
    })).toBe('updated');
    select(1);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect(mocks.chat[0][tableField]['']).toEqual(skipFloors === 1 ? persisted : seedTag());
    expect(mocks.chat[2][tableField]['']).toBeUndefined();
    select(2);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect(mocks.chat[targetIndex][tableField]['']).toEqual(persisted);
    const removed = mocks.chat.pop();
    const rollback = readDeletedReplyRollback_ACU(mocks.chat, removed, 'chat', '');
    expect(rollback?.tailTag).toBeNull();
    expect(mocks.chat[0][tableField]['']).toEqual(skipFloors === 1 ? persisted : seedTag());
  });

  it('已有预览版归档仍可恢复，并在保存时换成分支格式', async () => {
    const reply = mocks.chat[2];
    reply.swipes.push('B');
    reply[archiveField] = { '': {
      version: 1, activeBody: 'A', prefixHead: 'checkpoint:root',
      prefixFingerprint: getTableDataFingerprint_ACU([seedTag(), null]),
      entries: [{ body: 'A', tag: tag('A') }, { body: 'B', tag: tag('B') }],
    } };
    select(1);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect(reply[tableField]['']).toEqual(tag('B'));
    expect(reply[archiveField][''].version).toBe(2);
  });

  it('经典表格模式（飞行模式）下，本楼未新增大总结行时允许回滚世界书并透传基底 hiddenRowIds', async () => {
    mocks.flightMode.enabled = true;
    mocks.flightMode.hiddenRowIds = ['1', '2'];
    const reply = mocks.chat[2];
    reply.swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(mocks.chat, 2)!;
    const baseline = {
      sheet_a: { name: '纪要表', content: [['row_id', '纪要'], ['1', '旧'], ['2', '旧'], ['3', '新']] },
      sheet_da_zong_jie: { name: '大总结', content: [['row_id', '总结'], ['1', '第一阶段']] },
    };
    mocks.replay.mockResolvedValue({ baseKind: 'full_checkpoint', data: baseline });

    const projection = await readNativeSwipeWorldbookProjection_ACU(intent, 'chat', '', vi.fn());
    expect(projection.data).toBe(baseline);
    expect(projection.flightModeOverride).toMatchObject({ enabled: true, hiddenRowIds: ['1', '2'] });
  });

  it('经典表格模式（飞行模式）两阶段 Swipe：重填触发大总结隔离 live，切换与连续右滑同步恢复 hiddenRowIds', async () => {
    mocks.flightMode.enabled = true;
    mocks.flightMode.hiddenRowIds = ['1'];
    const baseData = {
      sheet_da_zong_jie: { name: '大总结', content: [['row_id', '总结'], ['1', '阶段一']] },
    };
    mocks.replay.mockResolvedValue({ baseKind: 'full_checkpoint', data: baseData });

    // 阶段 1 登记候选 B + 阶段 2 重填 B 并触发大总结
    const intentB = await registerSwipe('B');
    expect(mocks.chat[2][archiveField][''].baseHiddenRowIds).toEqual(['1']);
    expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async ({ chat }) => {
      expect(getCurrentFlightModeState_ACU(chat, '').hiddenRowIds).toEqual(['1']);
      chat[2][tableField] = { '': tag('B') };
      stageFlightModeHiddenRowIds_ACU(['1', '2', '3'], chat, '');
      // detached 修改不污染 live
      expect(mocks.flightMode.hiddenRowIds).toEqual(['1']);
      return true;
    })).toBe('updated');

    expect(mocks.flightMode.hiddenRowIds).toEqual(['1', '2', '3']);
    expect(mocks.chat[2][archiveField][''].baseHiddenRowIds).toEqual(['1']);

    // 切回 A 恢复 ['1']
    select(0);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect(mocks.flightMode.hiddenRowIds).toEqual(['1']);
    expect(mocks.chat[2][tableField]['']).toEqual(tag('A'));

    // 切回 B 恢复 ['1', '2', '3']
    select(1);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect(mocks.flightMode.hiddenRowIds).toEqual(['1', '2', '3']);
    expect(mocks.chat[2][tableField]['']).toEqual(tag('B'));

    // 在 B（已触发大总结）上再次右滑生成 C：世界书投影与阶段 1 登记均立刻回退到基底 ['1']
    const reply = mocks.chat[2];
    reply.swipe_id = 2;
    const intentBeforeC = captureNativeSwipeTableIntent_ACU(mocks.chat, 2)!;
    const projectionC = await readNativeSwipeWorldbookProjection_ACU(intentBeforeC, 'chat', '', vi.fn());
    expect(projectionC.flightModeOverride?.hiddenRowIds).toEqual(['1']);

    reply.swipes.push('C');
    select(2);
    expect(await registerNativeSwipeTableCandidate_ACU(scope, intentBeforeC)).toBe('updated');
    expect(mocks.flightMode.hiddenRowIds).toEqual(['1']);

    // 阶段 2 重填 C 时，detached 读取的是回退后的 ['1']，不带入 B 的大总结隐藏行
    expect(await refillNativeSwipeTableCandidate_ACU(scope, intentBeforeC, async ({ chat }) => {
      expect(getCurrentFlightModeState_ACU(chat, '').hiddenRowIds).toEqual(['1']);
      chat[2][tableField] = { '': tag('C') };
      return true;
    })).toBe('updated');
    expect(mocks.flightMode.hiddenRowIds).toEqual(['1']);
  });

  it('经典表格模式（飞行模式）下，首次 Swipe 撞上旧候选新增大总结行或非严格回放时保持 fail-closed', async () => {
    mocks.flightMode.enabled = true;
    mocks.flightMode.hiddenRowIds = ['1', '2'];
    const baseData = {
      sheet_da_zong_jie: { name: '大总结', content: [['row_id', '总结']] },
    };
    const liveData = {
      sheet_da_zong_jie: { name: '大总结', content: [['row_id', '总结'], ['1', '本楼刚新增的大总结']] },
    };
    mocks.replay.mockImplementation(async (view: any[]) => ({
      baseKind: 'full_checkpoint',
      data: view === mocks.chat ? liveData : baseData,
    }));

    expect(await registerNativeSwipeTableCandidate_ACU(scope, deliverSwipe('B'))).toBe('unsupported_flight_base');
    expect(mocks.save).not.toHaveBeenCalled();

    // 若 liveReplay 存在未收敛兼容修复，同样 fail-closed
    mocks.chat[2].swipes.pop();
    select(0);
    mocks.replay.mockImplementation(async (view: any[]) => (
      view === mocks.chat
        ? { baseKind: 'full_checkpoint', requiresCheckpointConvergence: true, data: baseData }
        : { baseKind: 'full_checkpoint', data: baseData }
    ));
    expect(await registerNativeSwipeTableCandidate_ACU(scope, deliverSwipe('B2'))).toBe('unsupported_flight_base');
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('经典表格模式（飞行模式）下，前楼共享补填触发大总结时同步提升 baseHiddenRowIds 与其余候选隐藏行', async () => {
    mocks.flightMode.enabled = true;
    mocks.flightMode.hiddenRowIds = ['1'];
    const baseData = {
      sheet_da_zong_jie: { name: '大总结', content: [['row_id', '总结'], ['1', '阶段一']] },
    };
    mocks.replay.mockResolvedValue({ baseKind: 'full_checkpoint', data: baseData });

    const intentB = await registerSwipe('B');
    expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async ({ chat, onFramesPersisted }) => {
      chat[0][tableField] = { '': seedTag(true) };
      stageFlightModeHiddenRowIds_ACU(['1', '2'], chat, '');
      onFramesPersisted?.(0, [0]);
      chat[2][tableField] = { '': tag('B') };
      stageFlightModeHiddenRowIds_ACU(['1', '2', '3'], chat, '');
      onFramesPersisted?.(2, [2]);
      return true;
    })).toBe('updated');

    expect(mocks.flightMode.hiddenRowIds).toEqual(['1', '2', '3']);
    expect(mocks.chat[2][archiveField][''].baseHiddenRowIds).toEqual(['1', '2']);

    // 切回候选 A 时，前楼 0 共享的大总结隐藏行 ['1', '2'] 必须保留，不能退回旧 ['1']
    select(0);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    expect(mocks.chat[0][tableField]['']).toEqual(seedTag(true));
    expect(mocks.flightMode.hiddenRowIds).toEqual(['1', '2']);
  });

  it('经典表格模式（飞行模式）下，宿主保存失败同步回滚 hiddenRowIds，且物理删楼在隐行变动时 fail-closed', async () => {
    mocks.flightMode.enabled = true;
    mocks.flightMode.hiddenRowIds = ['1'];
    const baseData = {
      sheet_da_zong_jie: { name: '大总结', content: [['row_id', '总结'], ['1', '阶段一']] },
    };
    mocks.replay.mockResolvedValue({ baseKind: 'full_checkpoint', data: baseData });

    const intentB = await registerSwipe('B');
    const previousArchive = mocks.chat[2][archiveField];
    mocks.save.mockRejectedValueOnce(new Error('host save failed'));
    await expect(refillNativeSwipeTableCandidate_ACU(scope, intentB, async ({ chat }) => {
      chat[2][tableField] = { '': tag('B') };
      stageFlightModeHiddenRowIds_ACU(['1', '2'], chat, '');
      return true;
    })).rejects.toThrow('host save failed');

    expect(mocks.flightMode.hiddenRowIds).toEqual(['1']);
    expect(mocks.chat[2][tableField]['']).toBeUndefined();
    expect(mocks.chat[2][archiveField]).toBe(previousArchive);

    // 正常提交 B（hiddenRowIds 变为 ['1', '2']）后，物理删除末楼必须 fail-closed 返回 null
    expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async ({ chat }) => {
      chat[2][tableField] = { '': tag('B') };
      stageFlightModeHiddenRowIds_ACU(['1', '2'], chat, '');
      return true;
    })).toBe('updated');
    const removedChanged = mocks.chat.pop();
    expect(readDeletedReplyRollback_ACU(mocks.chat, removedChanged, 'chat', '')).toBeNull();

    // 切回 A（hiddenRowIds 与基底 ['1'] 一致）后再删楼可安全放行
    mocks.chat.push(removedChanged);
    select(0);
    expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
    const removedAligned = mocks.chat.pop();
    const rollback = readDeletedReplyRollback_ACU(mocks.chat, removedAligned, 'chat', '');
    expect(rollback?.tailTag).toBeNull();
    expect(rollback?.isCurrent()).toBe(true);
  });

  describe('拒绝切换时返回具体原因码', () => {
    it('非 Swipe 路径改写表格帧后，归档指纹过期', async () => {
      await registerSwipe('B');
      select(0);
      mocks.chat[0][tableField] = { '': seedTag(true) };
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('unsupported_archive_stale');
      expect(mocks.save).toHaveBeenCalledTimes(1);
    });

    it('现有表格所属候选的正文被改写', async () => {
      await registerSwipe('B');
      const reply = mocks.chat[2];
      reply.swipes[1] = 'B 改';
      reply.mes = 'B 改';
      expect(await registerNativeSwipeTableCandidate_ACU(scope, deliverSwipe('C'))).toBe('unsupported_active_body_missing');
    });

    it('现有表格所属候选的正文在候选中重复', async () => {
      await registerSwipe('B');
      mocks.chat[2].swipes[0] = 'B';
      expect(await registerNativeSwipeTableCandidate_ACU(scope, deliverSwipe('C'))).toBe('unsupported_active_body_duplicate');
    });

    it('停止生成后留下的候选不在归档中', async () => {
      await registerSwipe('B');
      mocks.chat[2].swipes.push('C 半截');
      select(2);
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('unsupported_candidate_missing');
    });

    it('一键追平的临时锚点尚未完成', async () => {
      await registerSwipe('B');
      select(0);
      mocks.bridge = { anchor: 1 };
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('unsupported_provisional_bridge');
    });

    it('经典表格模式的隐藏行在 Swipe 之外被改动', async () => {
      mocks.flightMode.enabled = true;
      mocks.flightMode.hiddenRowIds = ['1'];
      mocks.replay.mockResolvedValue({ baseKind: 'full_checkpoint', data: {
        sheet_da_zong_jie: { name: '大总结', content: [['row_id', '总结'], ['1', '阶段一']] },
      } });
      await registerSwipe('B');
      mocks.flightMode.hiddenRowIds = ['1', '9'];
      select(0);
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('unsupported_flight_hidden_rows');
    });

    it('候选尚未登记或已登记时不重复处理', async () => {
      const unregistered = deliverSwipe('B');
      expect(await refillNativeSwipeTableCandidate_ACU(scope, unregistered, vi.fn())).toBe('unsupported_candidate_not_registered');
      expect(['updated', 'registered']).toContain(await registerNativeSwipeTableCandidate_ACU(scope, unregistered));
      expect(await registerNativeSwipeTableCandidate_ACU(scope, unregistered)).toBe('unsupported_candidate_already_registered');
    });

    it('末楼帧承载无法回滚的检查点', async () => {
      mocks.chat[2][tableField][''].storageFrame.manualRefillProgress = { cursor: 1 };
      expect(await registerNativeSwipeTableCandidate_ACU(scope, deliverSwipe('B'))).toBe('unsupported_checkpoint_unrollable');
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it('有未保存的表格改动时抛出可操作的错误', async () => {
      markRuntimeOnlyPendingSheets_ACU({ chatKey: 'chat', isolationKey: '' }, { all: true, sheetKeys: [] });
      mocks.chat[2].swipe_id = 1;
      const intent = captureNativeSwipeTableIntent_ACU(mocks.chat, 2)!;
      await expect(readNativeSwipeWorldbookProjection_ACU(intent, 'chat', '', vi.fn())).rejects.toThrow('当前表格有未保存的改动。');
      mocks.chat[2].swipes.push('B');
      select(1);
      await expect(registerNativeSwipeTableCandidate_ACU(scope, intent)).rejects.toThrow('请先保存表格改动，再切换 Swipe。');
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it('末楼候选不可用时记录一条 debug 原因', () => {
      const reply = mocks.chat[2];
      setDebugLogEnabled(true);
      try {
        clearLogs();
        reply.tt_swipe_cold = true;
        expect(hasNativeSwipeCandidateChange_ACU(mocks.chat, 2, '')).toBe(false);
        delete reply.tt_swipe_cold;
        reply.swipes.push('');
        expect(hasNativeSwipeCandidateChange_ACU(mocks.chat, 2, '')).toBe(false);
        reply.swipes[1] = 'A';
        select(1);
        expect(hasNativeSwipeCandidateChange_ACU(mocks.chat, 2, '')).toBe(false);
        const logs = getAllLogs().map(entry => entry.message).join('\n');
        expect(logs).toContain('冷 swipe');
        expect(logs).toContain('候选列表中有空正文');
        expect(logs).toContain('当前候选正文与其他候选重复');
      } finally {
        setDebugLogEnabled(false);
      }
    });
  });

  describe('#90 第二批：归档自愈（非 Swipe 写入 / 正文改写）与删末楼前楼条件回滚', () => {
    it('非 Swipe 仅改写末楼普通增量帧时自动同步活跃候选归档，切回与再切仍保留改写', async () => {
      const intentB = await registerSwipe('B');
      expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async ({ chat }) => {
        chat[2][tableField] = { '': tag('B') };
        return true;
      })).toBe('updated');

      const editedTail = tag('B-manual-edit', 'manual_crud');
      const afterChat = structuredClone(mocks.chat);
      afterChat[2][tableField] = { '': editedTail };
      const patches = planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: mocks.chat,
        afterChat,
        isolationKey: '',
        policy: 'sync_or_invalidate',
        source: 'manual_crud',
        targetIndex: 2,
      });
      expect(patches).toHaveLength(1);
      expect(patches[0].action).toBe('synced');

      mocks.chat[2][tableField] = { '': editedTail };
      applyNativeSwipeStatePatches_ACU(mocks.chat, patches);

      // 切回 A 与再切回 B 均正常，且 B 保留手动编辑后的帧
      select(0);
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
      expect(mocks.chat[2][tableField]['']).toEqual(tag('A'));
      select(1);
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
      expect(mocks.chat[2][tableField]['']).toEqual(editedTail);
    });

    it('非 Swipe 改写更早楼层、执行结构/模板/system 写入或遇到已过期归档时自动作废归档', async () => {
      const intentB = await registerSwipe('B');
      expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async ({ chat }) => {
        chat[2][tableField] = { '': tag('B') };
        return true;
      })).toBe('updated');

      // 1) 改写更早楼层 0 → 作废末楼归档
      const afterEarlierEdit = structuredClone(mocks.chat);
      afterEarlierEdit[0][tableField] = { '': seedTag(true) };
      const earlierPatches = planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: mocks.chat,
        afterChat: afterEarlierEdit,
        isolationKey: '',
        policy: 'sync_or_invalidate',
        source: 'manual_crud',
        targetIndex: 0,
      });
      expect(earlierPatches).toHaveLength(1);
      expect(earlierPatches[0]).toMatchObject({ messageIndex: 2, action: 'invalidated', next: undefined });

      // 2) source='system'（如模板覆盖最新层）即使仅改末楼也必须作废归档
      const afterSystemOverride = structuredClone(mocks.chat);
      afterSystemOverride[2][tableField] = { '': tag('B-override', 'system') };
      const systemPatches = planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: mocks.chat,
        afterChat: afterSystemOverride,
        isolationKey: '',
        policy: 'sync_or_invalidate',
        source: 'system',
        targetIndex: 2,
      });
      expect(systemPatches).toHaveLength(1);
      expect(systemPatches[0]).toMatchObject({ messageIndex: 2, action: 'invalidated', next: undefined });

      // 3) 末楼写入 sheet_schema_migrate 或 sheetTimelineEvents → 作废归档
      const afterSchemaChange = structuredClone(mocks.chat);
      afterSchemaChange[2][tableField] = {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: 'schema-1',
            logEntries: [{ source: 'manual_crud', operations: [{ kind: 'sheet_schema_migrate' }] }],
          },
        },
      };
      const schemaPatches = planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: mocks.chat,
        afterChat: afterSchemaChange,
        isolationKey: '',
        policy: 'sync_or_invalidate',
        source: 'manual_crud',
        targetIndex: 2,
      });
      expect(schemaPatches).toHaveLength(1);
      expect(schemaPatches[0]).toMatchObject({ messageIndex: 2, action: 'invalidated', next: undefined });

      // 4) 应用作废补丁后不再残留过期归档，切回 A 静默跳过不报错
      const rollback = applyNativeSwipeStatePatches_ACU(mocks.chat, earlierPatches);
      expect(mocks.chat[2][archiveField]).toBeUndefined();
      select(0);
      expect(hasNativeSwipeCandidateChange_ACU(mocks.chat, 2, '')).toBe(false);
      // 回滚闭包可还原原归档（供宿主保存失败回滚）
      rollback();
      expect(mocks.chat[2][archiveField][''].version).toBe(2);
    });

    it('单候选绑定在非 Swipe 末楼写入时同步 head，在结构写入时作废', () => {
      mocks.chat[2][archiveField] = {
        '': { version: 2, slot: 0, bodyFingerprint: getTableDataFingerprint_ACU('A'), head: 'A' },
      };
      const afterTail = structuredClone(mocks.chat);
      afterTail[2][tableField] = { '': tag('A-edited', 'manual_crud') };
      const syncPatches = planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: mocks.chat,
        afterChat: afterTail,
        isolationKey: '',
        policy: 'sync_or_invalidate',
        source: 'manual_crud',
        targetIndex: 2,
      });
      expect(syncPatches).toHaveLength(1);
      expect(syncPatches[0].action).toBe('synced');
      expect(syncPatches[0].next?.[''].head).toBe('A-edited');

      const invalidatePatches = planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: mocks.chat,
        afterChat: afterTail,
        isolationKey: '',
        policy: 'invalidate_only',
        targetIndex: 2,
      });
      expect(invalidatePatches).toHaveLength(1);
      expect(invalidatePatches[0]).toMatchObject({ action: 'invalidated', next: undefined });
    });

    it('非末楼残留的历史 Swipe 归档在前缀被非 Swipe 改写时作废，仅改后续楼层时保持不动', async () => {
      await registerSwipe('B');
      mocks.chat.push({ is_user: true, mes: '下一轮' }, { is_user: false, mes: 'D', [tableField]: { '': tag('D') } });

      // 仅修改第 4 楼（> 2）：第 2 楼归档不受影响
      const afterLater = structuredClone(mocks.chat);
      afterLater[4][tableField] = { '': tag('D-edited') };
      expect(planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: mocks.chat,
        afterChat: afterLater,
        isolationKey: '',
        policy: 'sync_or_invalidate',
        targetIndex: 4,
      })).toEqual([]);

      // 修改第 0 楼（<= 2）：第 2 楼历史归档作废
      const afterPrefix = structuredClone(mocks.chat);
      afterPrefix[0][tableField] = { '': seedTag(true) };
      const patches = planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: mocks.chat,
        afterChat: afterPrefix,
        isolationKey: '',
        policy: 'sync_or_invalidate',
        targetIndex: 0,
      });
      expect(patches).toHaveLength(1);
      expect(patches[0]).toMatchObject({ messageIndex: 2, action: 'invalidated', next: undefined });
    });

    it('正文改写后自动同步活跃候选与非活跃候选正文，后续切换与继续右滑恢复正常', async () => {
      const intentB = await registerSwipe('B');
      expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async ({ chat }) => {
        chat[2][tableField] = { '': tag('B') };
        return true;
      })).toBe('updated');
      mocks.save.mockClear();

      // 1) 原地改写活跃候选 B → B 改
      const reply = mocks.chat[2];
      reply.swipes[1] = 'B 改';
      reply.mes = 'B 改';
      expect(await syncNativeSwipeTableAfterBodyEdit_ACU(scope, 2, { trigger: 'explicit_edit' })).toBe('synced');
      expect(mocks.save).toHaveBeenCalledOnce();
      expect(reply[archiveField][''].activeBody).toBe('B 改');

      // 2) 切回 A 再切回 B 改、继续右滑生成 C 全部成功
      select(0);
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
      expect(reply[tableField]['']).toEqual(tag('A'));
      select(1);
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 2)).toBe('updated');
      expect(reply[tableField]['']).toEqual(tag('B'));
      expect(['updated', 'registered']).toContain(await registerNativeSwipeTableCandidate_ACU(scope, deliverSwipe('C')));
    });

    it('正文改写导致重复正文、空正文、正文与候选槽失配或归档已过期时自动作废归档', async () => {
      await registerSwipe('B');
      const reply = mocks.chat[2];
      mocks.save.mockClear();

      // 1) 改成与其他候选重名
      reply.swipes[1] = 'A';
      reply.mes = 'A';
      expect(await syncNativeSwipeTableAfterBodyEdit_ACU(scope, 2, { trigger: 'explicit_edit' })).toBe('invalidated');
      expect(reply[archiveField]).toBeUndefined();
      expect(mocks.save).toHaveBeenCalledOnce();

      // 2) 改成 mes 与 swipes[slot] 失配（body_mismatch）
      reply.swipes = ['A'];
      select(0);
      reply[tableField] = { '': tag('A') };
      await registerSwipe('B');
      mocks.save.mockClear();
      reply.mes = 'B 仅改了 mes';
      expect(await syncNativeSwipeTableAfterBodyEdit_ACU(scope, 2, { trigger: 'explicit_edit' })).toBe('invalidated');
      expect(reply[archiveField]).toBeUndefined();
      expect(mocks.save).toHaveBeenCalledOnce();
    });

    it('正文改写同步遇冷 swipe、正常切候选被动通知时不误作废，保存失败时原子回滚', async () => {
      await registerSwipe('B');
      const reply = mocks.chat[2];
      const beforeArchive = reply[archiveField];
      mocks.save.mockClear();

      // 1) 冷 swipe 保护：直接跳过不作废
      reply.tt_swipe_cold = true;
      expect(await syncNativeSwipeTableAfterBodyEdit_ACU(scope, 2, { trigger: 'explicit_edit' })).toBe('unchanged');
      expect(reply[archiveField]).toBe(beforeArchive);
      delete reply.tt_swipe_cold;

      // 2) 正常切候选触发的 passive_update：不误作废
      select(0);
      expect(await syncNativeSwipeTableAfterBodyEdit_ACU(scope, 2, { trigger: 'passive_update' })).toBe('unchanged');
      expect(reply[archiveField]).toBe(beforeArchive);
      expect(mocks.save).not.toHaveBeenCalled();

      // 3) 保存失败原子回滚
      select(1);
      reply.swipes[1] = 'B 改';
      reply.mes = 'B 改';
      mocks.save.mockRejectedValueOnce(new Error('save failed'));
      await expect(syncNativeSwipeTableAfterBodyEdit_ACU(scope, 2, { trigger: 'explicit_edit' })).rejects.toThrow('save failed');
      expect(reply[archiveField]).toBe(beforeArchive);
    });

    it('syncNativeSwipeTableAfterBodyEdit_ACU 使用 derived_metadata 语义，不推进源表 allRevision 且不击穿在途 tx.assertFresh()', async () => {
      const intentB = await registerSwipe('B');
      expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async ({ chat }) => {
        chat[2][tableField] = { '': tag('B') };
        return true;
      })).toBe('updated');
      mocks.save.mockClear();
      mocks.txOptionsLog = [];

      // 模拟自动填表在 AI 请求前已捕获的源表基线快照（逐表与全表两种口径）
      const sheetBaseRevision = captureTableRuntimeRevisionForWriteSet_ACU(
        [{ kind: 'sheet', sheetKey: 'sheet_a' }],
        { chatKey: 'chat', isolationKey: '' },
      );
      const allBaseRevision = captureTableRuntimeRevisionForWriteSet_ACU(
        [{ kind: 'all' }],
        { chatKey: 'chat', isolationKey: '' },
      );

      // 1) 正文同步路径：改写活跃候选正文
      const reply = mocks.chat[2];
      reply.swipes[1] = 'B 改';
      reply.mes = 'B 改';
      expect(await syncNativeSwipeTableAfterBodyEdit_ACU(scope, 2, { trigger: 'explicit_edit' })).toBe('synced');

      // 2) 归档作废路径：造成 body_mismatch
      reply.mes = 'B 仅改了 mes';
      expect(await syncNativeSwipeTableAfterBodyEdit_ACU(scope, 2, { trigger: 'explicit_edit' })).toBe('invalidated');

      // 两次写事务均声明 revisionImpact: 'derived_metadata'
      const bodySyncTxOptions = mocks.txOptionsLog.filter(item => item.reason === 'native_swipe_body_sync');
      expect(bodySyncTxOptions).toHaveLength(2);
      expect(bodySyncTxOptions.every(item => item.revisionImpact === 'derived_metadata')).toBe(true);

      // 源表 runtimeRevision / allRevision 均未被推进
      expect(captureTableRuntimeRevisionForWriteSet_ACU(
        [{ kind: 'sheet', sheetKey: 'sheet_a' }],
        { chatKey: 'chat', isolationKey: '' },
      )).toBe(sheetBaseRevision);
      expect(captureTableRuntimeRevisionForWriteSet_ACU(
        [{ kind: 'all' }],
        { chatKey: 'chat', isolationKey: '' },
      )).toBe(allBaseRevision);

      // 在途持有旧 baseRevision 的源表写事务调用 tx.assertFresh() 不被虚假 runtime revision conflict 击穿
      await expect(runTableWriteTransaction_ACU({
        source: 'auto_fill',
        reason: 'inflight_auto_fill_all',
        chatKey: 'chat',
        isolationKey: '',
        baseRevision: allBaseRevision,
        writeSet: [{ kind: 'all' }],
        workingDataMode: 'none',
      }, tx => tx.runCommit(() => {
        tx.assertFresh?.('inflight_auto_fill_all');
        return 'checked';
      }, []))).resolves.toBe('checked');

      await expect(runTableWriteTransaction_ACU({
        source: 'auto_fill',
        reason: 'inflight_auto_fill_sheet',
        chatKey: 'chat',
        isolationKey: '',
        baseRevision: sheetBaseRevision,
        writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
        workingDataMode: 'none',
      }, tx => tx.runCommit(() => {
        tx.assertFresh?.('inflight_auto_fill_sheet');
        return 'committed';
      }))).resolves.toBe('committed');

      // 对照验证：真实 source_table 提交确实会推进 revision，旧基线随后会被 assertFresh() 拦截
      expect(captureTableRuntimeRevisionForWriteSet_ACU(
        [{ kind: 'sheet', sheetKey: 'sheet_a' }],
        { chatKey: 'chat', isolationKey: '' },
      )).not.toBe(sheetBaseRevision);
      await expect(runTableWriteTransaction_ACU({
        source: 'auto_fill',
        reason: 'stale_auto_fill_sheet',
        chatKey: 'chat',
        isolationKey: '',
        baseRevision: sheetBaseRevision,
        writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
        workingDataMode: 'none',
      }, tx => tx.runCommit(() => {
        tx.assertFresh?.('stale_auto_fill_sheet');
      }))).rejects.toThrow('runtime revision conflict');
    });

    it('删除末楼时按条件回滚更早楼层：当前帧匹配（含向量镜像刷新）才回滚，已改动则保留并给出可操作提示', async () => {
      const intentB = await registerSwipe('B');
      expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async ({ chat, onFramesPersisted }) => {
        chat[0][tableField] = { '': seedTag(true) };
        chat[2][tableField] = { '': tag('B') };
        onFramesPersisted?.(2, [0, 2]);
        return true;
      })).toBe('updated');

      // 1) 当前帧仍是被删候选写入的帧（即便附加了独立的向量镜像刷新）→ 允许回滚第 0 楼至 seedTag()
      mocks.chat[0][tableField][''].storageFrame.summaryVectorIndexFrame = {
        version: 3, sourceTableKey: 'sheet_a', logEntries: [],
      };
      const removedMatch = mocks.chat.pop();
      const matchPlan = readDeletedReplyRollback_ACU(mocks.chat, removedMatch, 'chat', '');
      expect(matchPlan).not.toBeNull();
      expect(matchPlan?.hasTailRollback).toBe(true);
      expect(matchPlan?.tailTag).toBeNull();
      expect(matchPlan?.earlierFloorRollbacks).toEqual([{
        messageIndex: 0,
        expectedTag: seedTag(true),
        baseTag: seedTag(),
      }]);
      expect(matchPlan?.skippedEarlierFloors).toEqual([]);
      expect(matchPlan?.notice).toBeUndefined();
      expect(matchPlan?.isCurrent()).toBe(true);

      // 2) 第 0 楼当前帧已被其他路径改写 → 不回滚第 0 楼，给出清晰可操作提示
      mocks.chat.push(removedMatch);
      mocks.chat[0][tableField] = { '': tag('floor0-manual', 'manual_crud') };
      const removedChanged = mocks.chat.pop();
      const skipPlan = readDeletedReplyRollback_ACU(mocks.chat, removedChanged, 'chat', '');
      expect(skipPlan).not.toBeNull();
      expect(skipPlan?.earlierFloorRollbacks).toEqual([]);
      expect(skipPlan?.skippedEarlierFloors).toEqual([{ messageIndex: 0, reason: 'frame_changed' }]);
      expect(skipPlan?.notice).toBe(formatDeletedReplyEarlierFloorSkipNotice_ACU([{ messageIndex: 0, reason: 'frame_changed' }]));
      expect(skipPlan?.notice).toContain('第 0 楼');
      expect(skipPlan?.notice).toContain('已保留当前表格未自动回滚');
      expect(skipPlan?.notice).toContain('手动检查');

      // 3) 存在未保存改动时同样保留当前帧并给出可操作提示
      mocks.chat.push(removedChanged);
      mocks.chat[0][tableField] = { '': seedTag(true) };
      markRuntimeOnlyPendingSheets_ACU({ chatKey: 'chat', isolationKey: '' }, { all: true, sheetKeys: [] });
      const removedPending = mocks.chat.pop();
      const pendingPlan = readDeletedReplyRollback_ACU(mocks.chat, removedPending, 'chat', '');
      expect(pendingPlan?.earlierFloorRollbacks).toEqual([]);
      expect(pendingPlan?.skippedEarlierFloors).toEqual([{ messageIndex: 0, reason: 'pending_unsaved_changes' }]);
      expect(pendingPlan?.notice).toContain('未保存的改动');
    });

    it('删除末楼涉及多个更早楼层时逐楼判定：匹配楼回滚、已改写楼保留并只提示未回滚楼层', async () => {
      mocks.chat.splice(0, mocks.chat.length,
        { is_user: false, mes: '开场白', [tableField]: { '': seedTag() } },
        { is_user: true, mes: '继续 1' },
        { is_user: false, mes: '中楼', [tableField]: { '': tag('mid-base') } },
        { is_user: true, mes: '继续 2' },
        { is_user: false, mes: 'A', swipe_id: 0, swipes: ['A'], [tableField]: { '': tag('A') } },
      );
      const intentB = await registerSwipe('B');
      expect(await refillNativeSwipeTableCandidate_ACU(scope, intentB, async ({ chat, onFramesPersisted }) => {
        chat[0][tableField] = { '': seedTag(true) };
        chat[2][tableField] = { '': tag('mid-by-B') };
        chat[4][tableField] = { '': tag('B') };
        onFramesPersisted?.(4, [0, 2, 4]);
        return true;
      })).toBe('updated');

      // 仅改写第 2 楼，保持第 0 楼仍为 B 写入的帧
      mocks.chat[2][tableField] = { '': tag('mid-manual', 'manual_crud') };
      const removed = mocks.chat.pop();
      const plan = readDeletedReplyRollback_ACU(mocks.chat, removed, 'chat', '');
      expect(plan?.earlierFloorRollbacks).toEqual([{
        messageIndex: 0,
        expectedTag: seedTag(true),
        baseTag: seedTag(),
      }]);
      expect(plan?.skippedEarlierFloors).toEqual([{ messageIndex: 2, reason: 'frame_changed' }]);
      expect(plan?.notice).toContain('第 2 楼');
      expect(plan?.notice).not.toContain('第 0 楼');
    });
  });

});
