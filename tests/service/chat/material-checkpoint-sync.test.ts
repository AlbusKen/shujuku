import { expect, it } from 'vitest';
import {
  MATERIAL_CHECKPOINT_FIELDS_ACU,
  restoreMaterialCheckpointFields_ACU,
  snapshotMaterialCheckpointFields_ACU,
} from '../../../src/service/chat/material-checkpoint-sync';

it('R6：材料快照使用原消息列表回滚，保留缺失、显式 undefined 和已有值，不触碰宿主复用的新楼层', () => {
  const original = { _qrf_continuation_agent: undefined, _qrf_world_simulation_state: { owner: 'A' } };
  const before = structuredClone(original);
  const chat: Record<string, unknown>[] = [original];
  const messages = chat.slice();
  const snapshots = snapshotMaterialCheckpointFields_ACU(messages);
  for (const field of MATERIAL_CHECKPOINT_FIELDS_ACU) chat[0][field] = '嫁接值';
  chat.splice(0, 1, Object.fromEntries(MATERIAL_CHECKPOINT_FIELDS_ACU.map(field => [field, 'B'])));
  const switched = JSON.stringify(chat);
  restoreMaterialCheckpointFields_ACU(messages, snapshots);
  expect(original).toStrictEqual(before);
  expect(JSON.stringify(chat)).toBe(switched);
});
