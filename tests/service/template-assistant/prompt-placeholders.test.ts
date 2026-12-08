import { describe, expect, it, vi, beforeEach } from 'vitest';

const {
  mockCallAIWithPreset,
  mockCompileTemplateAssistantDraft,
  mockBuildTemplateAssistantCumulativeCompileResult,
  mockPreflightSchemaMigrations,
} = vi.hoisted(() => ({
  mockCallAIWithPreset: vi.fn(),
  mockPreflightSchemaMigrations: vi.fn(async () => ({ changedSheetKeys: [], blockers: [], operations: [] })),
  mockCompileTemplateAssistantDraft: vi.fn((input: any) => ({
    candidateData: input.tempData,
    orderedSheetKeys: input.sheetOrder || [],
    deletedSheetKeys: [],
    focusSheetKey: input.currentSheetKey,
    diff: { addedSheets: [], deletedSheets: [], renamedSheets: [], movedSheets: [], patchedSourceDataSheets: [], patchedUpdateConfigSheets: [], patchedExportConfigSheets: [], patchedContentSheets: [], patchedSchemaSheets: [], patchedLockSheets: [], globalInjectionChanged: false },
    highRiskItems: [],
    lockChanges: [],
    schemaMigrationIntents: {},
  })),
  mockBuildTemplateAssistantCumulativeCompileResult: vi.fn((input: any) => ({
    candidateData: input.candidateData,
    orderedSheetKeys: input.candidateSheetOrder || [],
    deletedSheetKeys: [],
    focusSheetKey: input.focusSheetKey || null,
    diff: { addedSheets: [], deletedSheets: [], renamedSheets: [], movedSheets: [], patchedSourceDataSheets: [], patchedUpdateConfigSheets: [], patchedExportConfigSheets: [], patchedContentSheets: [], patchedSchemaSheets: [], patchedLockSheets: [], globalInjectionChanged: false },
    highRiskItems: [],
    lockChanges: [],
    schemaMigrationIntents: {},
  })),
}));

vi.mock('../../../src/service/ai/api-call', () => ({
  callAIWithPreset_ACU: mockCallAIWithPreset,
}));

// settings_ACU 为可变对象，方便测试中修改 templateAssistantPromptSegments
vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: { tableApiPreset: 'preset-1', apiPresets: [], tableApiPresetOverridesByName: {}, templateAssistantPromptSegments: [] },
}));

vi.mock('../../../src/service/template/chat-scope', () => ({
  getSortedSheetKeys_ACU: (data: any) => Object.keys(data || {}).filter((key) => key.startsWith('sheet_')).sort((a, b) => (data[a]?.orderNo ?? 0) - (data[b]?.orderNo ?? 0)),
}));

vi.mock('../../../src/service/worldbook/injection-engine', async () => {
  const actual = await vi.importActual<any>('../../../src/service/worldbook/injection-engine-config');
  return {
    getGlobalInjectionConfigFromData_ACU: actual.getGlobalInjectionConfigFromData_ACU,
  };
});

vi.mock('../../../src/service/template-assistant/compiler', () => ({
  compileTemplateAssistantDraft_ACU: mockCompileTemplateAssistantDraft,
  buildTemplateAssistantCumulativeCompileResult_ACU: mockBuildTemplateAssistantCumulativeCompileResult,
}));

vi.mock('../../../src/service/table/schema-migration-preflight', () => ({
  preflightSchemaMigrations_ACU: mockPreflightSchemaMigrations,
}));

import {
  applyTemplateAssistantPlaceholders_ACU,
  buildAssistantPlaceholderContext_ACU,
  buildTemplateAssistantMessages_ACU,
  buildPseudoRoleTemplateAssistantPromptSegments_ACU,
  buildUserPromptPayload_ACU,
  stringifyPlaceholderValue_ACU,
  TEMPLATE_ASSISTANT_PAYLOAD_PARTITION_ACU,
  TEMPLATE_ASSISTANT_PLACEHOLDER_DOCS_ACU,
  TEMPLATE_ASSISTANT_PLACEHOLDER_USER_REQUEST_ACU,
  TEMPLATE_ASSISTANT_PLACEHOLDER_CURRENT_SHEET_ACU,
  TEMPLATE_ASSISTANT_PLACEHOLDER_ALL_SHEETS_ACU,
  TEMPLATE_ASSISTANT_PLACEHOLDER_PROTOCOL_ACU,
  TEMPLATE_ASSISTANT_REFERENCE_DOCS_PLACEHOLDER_ACU,
} from '../../../src/service/template-assistant/service';
import { settings_ACU } from '../../../src/service/runtime/state-manager';

function buildTempData_ACU() {
  return {
    mate: {
      type: 'chatSheets',
      version: 1,
      globalInjectionConfig: {
        readableEntryPlacement: { position: 'before_character_definition', depth: 2, order: 99981 },
        wrapperPlacement: { position: 'before_character_definition', depth: 2, order: 99980 },
      },
    },
    sheet_a: {
      uid: 'sheet_a',
      name: 'A表',
      orderNo: 0,
      content: [['row_id', '姓名'], [1, '甲']],
      headers: ['row_id', '姓名'],
      sourceData: { note: 'a', initNode: '', insertNode: '', updateNode: '', deleteNode: '' },
      updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
      exportConfig: {},
    },
  };
}

function buildInput_ACU() {
  return {
    tempData: buildTempData_ACU(),
    currentSheetKey: 'sheet_a',
    userRequest: '新增一列 备注',
    protocolVersion: 2,
    priorTurns: [
      { user: '帮我看看当前表', assistant: '好的，当前表为 A表' },
    ],
  };
}

beforeEach(() => {
  settings_ACU.templateAssistantPromptSegments = [];
});

describe('applyTemplateAssistantPlaceholders_ACU 替换安全', () => {
  it("值含 $& / $` / $' / $1 / $<x> 时输出字面完全一致（不解释 $ 特殊序列）", () => {
    const valueMap: Record<string, string> = {
      [TEMPLATE_ASSISTANT_PLACEHOLDER_USER_REQUEST_ACU]: 'a$&b$`c$\'d$1e$<x>f',
    };
    const out = applyTemplateAssistantPlaceholders_ACU(
      `需求：${TEMPLATE_ASSISTANT_PLACEHOLDER_USER_REQUEST_ACU}`,
      valueMap,
    );
    expect(out).toBe('需求：a$&b$`c$\'d$1e$<x>f');
  });

  it('$1 值内含 $3 字面量时，$3 不被二次替换（单次扫描消除跨 token 污染）', () => {
    const valueMap: Record<string, string> = {
      [TEMPLATE_ASSISTANT_PLACEHOLDER_USER_REQUEST_ACU]: `需要引用 ${TEMPLATE_ASSISTANT_PLACEHOLDER_ALL_SHEETS_ACU} 的数据`,
      [TEMPLATE_ASSISTANT_PLACEHOLDER_ALL_SHEETS_ACU]: '全局结构',
    };
    const out = applyTemplateAssistantPlaceholders_ACU(
      `${TEMPLATE_ASSISTANT_PLACEHOLDER_USER_REQUEST_ACU} | ${TEMPLATE_ASSISTANT_PLACEHOLDER_ALL_SHEETS_ACU}`,
      valueMap,
    );
    // $3 在 $1 值内保持字面量，模板中独立的 $3 被替换
    expect(out).toBe(`需要引用 ${TEMPLATE_ASSISTANT_PLACEHOLDER_ALL_SHEETS_ACU} 的数据 | 全局结构`);
  });

  it('valueMap 缺 key 时保留原 token 字面量', () => {
    const out = applyTemplateAssistantPlaceholders_ACU(
      `当前表：${TEMPLATE_ASSISTANT_PLACEHOLDER_CURRENT_SHEET_ACU}`,
      {},
    );
    expect(out).toBe(`当前表：${TEMPLATE_ASSISTANT_PLACEHOLDER_CURRENT_SHEET_ACU}`);
  });
});

describe('stringifyPlaceholderValue_ACU 序列化', () => {
  it('string 原样，number/boolean 走 String，对象走 safeJson', () => {
    expect(stringifyPlaceholderValue_ACU('abc')).toBe('abc');
    expect(stringifyPlaceholderValue_ACU(42)).toBe('42');
    expect(stringifyPlaceholderValue_ACU(true)).toBe('true');
    expect(stringifyPlaceholderValue_ACU({ a: 1 })).toBe('{"a":1}');
  });
});

describe('payload partition 完备性', () => {
  it('四组字段名并集 === payload 键集（双向包含）', () => {
    const partitionKeys = new Set<string>();
    Object.values(TEMPLATE_ASSISTANT_PAYLOAD_PARTITION_ACU).forEach((keys) => keys.forEach((k) => partitionKeys.add(k)));
    const payload = buildUserPromptPayload_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    const payloadKeys = Object.keys(payload);

    // 每个 partition 字段都真实存在于 payload
    partitionKeys.forEach((k) => expect(payloadKeys).toContain(k));
    // payload 每个顶层键都被 partition 覆盖（无遗漏）
    payloadKeys.forEach((k) => expect(partitionKeys.has(k)).toBe(true));
  });

  it('占位符元数据: 5 项，kind=data 恰好 4 条', () => {
    expect(TEMPLATE_ASSISTANT_PLACEHOLDER_DOCS_ACU).toHaveLength(5);
    expect(TEMPLATE_ASSISTANT_PLACEHOLDER_DOCS_ACU.filter((d) => d.kind === 'data')).toHaveLength(4);
    expect(TEMPLATE_ASSISTANT_PLACEHOLDER_DOCS_ACU.filter((d) => d.kind === 'reference')).toHaveLength(1);
  });
});

describe('buildUserPromptPayload_ACU 字节级兼容', () => {
  it('payload 序列化为紧凑 JSON，且 baseFingerprint / userRequest 参与序列化', () => {
    const payload = buildUserPromptPayload_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    // buildUserPrompt 是薄封装：safeJsonStringify(payload)，与 JSON.stringify 一致（无 undefined 键）
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload);
    expect(String(payload.userRequest)).toBe('新增一列 备注');
    expect(payload.baseFingerprint).toBe('acu-struct:fp');
  });
});

describe('buildAssistantPlaceholderContext_ACU 映射', () => {
  it('$1-$4 分别映射到对应 payload 切片', () => {
    const payload = buildUserPromptPayload_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    const map = buildAssistantPlaceholderContext_ACU(payload, 'REF');
    expect(map[TEMPLATE_ASSISTANT_PLACEHOLDER_USER_REQUEST_ACU]).toBe('新增一列 备注');
    expect(map[TEMPLATE_ASSISTANT_PLACEHOLDER_CURRENT_SHEET_ACU]).toContain('"selectedSheetKey":"sheet_a"');
    expect(map[TEMPLATE_ASSISTANT_PLACEHOLDER_ALL_SHEETS_ACU]).toContain('"sheetCount":1');
    expect(map[TEMPLATE_ASSISTANT_PLACEHOLDER_PROTOCOL_ACU]).toContain('"protocolVersion":2');
    expect(map[TEMPLATE_ASSISTANT_REFERENCE_DOCS_PLACEHOLDER_ACU]).toBe('REF');
  });
});

describe('伪 role 模板结构', () => {
  it('第 1 张 SYSTEM 卡包含完整标签字面量与 9 个顶层键清单', () => {
    const segments = buildPseudoRoleTemplateAssistantPromptSegments_ACU(2);
    const first = segments[0]!;
    expect(first.role).toBe('SYSTEM');
    expect(first.content).toContain('<templateAssistantDraft>');
    expect(first.content).toContain('</templateAssistantDraft>');
    expect(first.content).toContain('不要使用 <draft>');
    ['protocolVersion', 'mode', 'requestId', 'baseFingerprint', 'atomic', 'selectedSheetKey', 'summary', 'warnings', 'operations'].forEach(key => {
      expect(first.content).toContain(key);
    });
    expect(first.content).toContain('op 字段');
    expect(first.content).toContain('禁止使用');
    expect(first.content).toContain('type');
    expect(first.content).toContain('constraints');
    expect(first.content).toContain('requestIdRequired');
  });

  it('第 2 张 USER 协议卡（v2）包含全部 11 个白名单操作名且不含 patch_sheet_ddl', () => {
    const segments = buildPseudoRoleTemplateAssistantPromptSegments_ACU(2);
    const second = segments[1]!;
    expect(second.role).toBe('USER');
    const whitelist = [
      'add_sheet',
      'rename_sheet',
      'delete_sheet',
      'move_sheet',
      'patch_sheet_source_data',
      'patch_sheet_update_config',
      'patch_sheet_export_config',
      'patch_sheet_content',
      'patch_sheet_schema',
      'patch_sheet_locks',
      'patch_global_injection_config',
    ];
    whitelist.forEach(op => expect(second.content).toContain(op));
    expect(second.content).toContain('patch_sheet_schema');
    const whitelistLine = second.content.split('\n').find(line => line.includes('操作白名单')) || '';
    expect(whitelistLine).not.toContain('patch_sheet_ddl');
    expect(second.content).toContain('不存在 patch_sheet_ddl 操作');
    expect(second.content).toContain('note');
    expect(second.content).toContain('initNode');
    expect(second.content).toContain('insertNode');
    expect(second.content).toContain('updateNode');
    expect(second.content).toContain('deleteNode');
    expect(second.content).toContain('operations');
    expect(second.content).toContain('warnings');
  });

  it('4 卡精简结构（v2 / v3），恰 1 张含 $1 且在末位，以 USER 结尾，无尾部 assistant prefill 与虚拟世界话术', () => {
    ([2, 3] as const).forEach((version) => {
      const segments = buildPseudoRoleTemplateAssistantPromptSegments_ACU(version);
      expect(segments).toHaveLength(4);

      const dollarOneIndexes = segments
        .map((seg, i) => (seg.content.includes(TEMPLATE_ASSISTANT_PLACEHOLDER_USER_REQUEST_ACU) ? i : -1))
        .filter((i) => i >= 0);
      expect(dollarOneIndexes).toEqual([3]);

      const roles = segments.map((seg) => seg.role);
      expect(roles).toEqual(['SYSTEM', 'USER', 'USER', 'USER']);

      const joined = segments.map((seg) => seg.content).join('\n');
      expect(joined).toContain(TEMPLATE_ASSISTANT_PLACEHOLDER_USER_REQUEST_ACU);
      expect(joined).toContain(TEMPLATE_ASSISTANT_PLACEHOLDER_CURRENT_SHEET_ACU);
      expect(joined).toContain(TEMPLATE_ASSISTANT_PLACEHOLDER_ALL_SHEETS_ACU);
      expect(joined).toContain(TEMPLATE_ASSISTANT_PLACEHOLDER_PROTOCOL_ACU);
      expect(joined).toContain(TEMPLATE_ASSISTANT_REFERENCE_DOCS_PLACEHOLDER_ACU);
      expect(joined).not.toContain('你生活在一个虚拟的世界');
      expect(joined).not.toContain('收到，我不会输出解释文本');
      if (version === 3) {
        expect(joined).toContain('表数据保留机制');
        expect(joined).toContain('dataRowCount');
      }
    });
  });
});

describe('buildTemplateAssistantMessages_ACU 消息组装', () => {
  it('空 segments → 与现状等价：小写 system + priorTurns + 完整 payload', () => {
    settings_ACU.templateAssistantPromptSegments = [];
    const messages = buildTemplateAssistantMessages_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    expect(messages[0]?.role).toBe('system');
    expect(messages[1]?.role).toBe('user');
    expect(messages[1]?.content).toBe('帮我看看当前表');
    expect(messages[2]?.role).toBe('assistant');
    expect(messages[2]?.content).toBe('好的，当前表为 A表');
    const last = messages[messages.length - 1]!;
    expect(last.role).toBe('user');
    expect(last.content).toContain('"userRequest":"新增一列 备注"');
    expect(last.content).toContain('"baseFingerprint":"acu-struct:fp"');
  });

  it('segments 无任何 $1-$4 → 小写 role，且仍追加完整 payload', () => {
    settings_ACU.templateAssistantPromptSegments = [
      { role: 'SYSTEM', content: '你是助手', deletable: false },
    ];
    const messages = buildTemplateAssistantMessages_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('你是助手');
    expect(messages[1]?.role).toBe('user');
    expect(messages[1]?.content).toBe('帮我看看当前表');
    expect(messages[2]?.role).toBe('assistant');
    expect(messages[2]?.content).toBe('好的，当前表为 A表');
    const last = messages[messages.length - 1]!;
    expect(last.role).toBe('user');
    expect(last.content).toContain('"userRequest":"新增一列 备注"');
  });

  it('仅 SYSTEM 卡含 $1 且有多轮历史 → 保持 system 在最前，历史跟随，末尾补一条小写 user', () => {
    settings_ACU.templateAssistantPromptSegments = [
      { role: 'SYSTEM', content: `需求：${TEMPLATE_ASSISTANT_PLACEHOLDER_USER_REQUEST_ACU}`, deletable: false },
    ];
    const messages = buildTemplateAssistantMessages_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    expect(messages).toHaveLength(4);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('需求：新增一列 备注');
    expect(messages[1]?.role).toBe('user');
    expect(messages[1]?.content).toBe('帮我看看当前表');
    expect(messages[2]?.role).toBe('assistant');
    expect(messages[2]?.content).toBe('好的，当前表为 A表');
    expect(messages[3]?.role).toBe('user');
    expect(messages[3]?.content).toBe('新增一列 备注');
  });

  it('多轮：前置 SYSTEM 卡 → 历史 priorTurns → 本轮 USER $1 需求卡（不重复本轮需求、不颠倒时序）', () => {
    settings_ACU.templateAssistantPromptSegments = [
      { role: 'SYSTEM', content: '固定说明', deletable: true },
      { role: 'USER', content: `现在执行：${TEMPLATE_ASSISTANT_PLACEHOLDER_USER_REQUEST_ACU}`, deletable: true },
    ];
    const messages = buildTemplateAssistantMessages_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    expect(messages).toHaveLength(4);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('固定说明');
    expect(messages[1]?.role).toBe('user');
    expect(messages[1]?.content).toBe('帮我看看当前表');
    expect(messages[2]?.role).toBe('assistant');
    expect(messages[2]?.content).toBe('好的，当前表为 A表');
    expect(messages[3]?.role).toBe('user');
    expect(messages[3]?.content).toBe('现在执行：新增一列 备注');
  });

  it('无 $1 但有 $2 → priorTurns 追加在所有 segments 之后且不追加 payload', () => {
    settings_ACU.templateAssistantPromptSegments = [
      { role: 'SYSTEM', content: `当前表：${TEMPLATE_ASSISTANT_PLACEHOLDER_CURRENT_SHEET_ACU}`, deletable: false },
    ];
    const messages = buildTemplateAssistantMessages_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    expect(messages).toHaveLength(3);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('"selectedSheetKey":"sheet_a"');
    expect(messages[1]?.role).toBe('user');
    expect(messages[1]?.content).toBe('帮我看看当前表');
    expect(messages[2]?.role).toBe('assistant');
    expect(messages[2]?.content).toBe('好的，当前表为 A表');
  });

  it('带 pinned 标记但无任何数据占位符 → 前置卡 + 历史 + 完整 payload（不丢用户需求）', () => {
    settings_ACU.templateAssistantPromptSegments = [
      { role: 'SYSTEM', content: '固定规则卡', deletable: false, pinned: true },
      { role: 'USER', content: '用户临时补充卡', deletable: true },
    ];
    const messages = buildTemplateAssistantMessages_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    expect(messages).toHaveLength(5);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('固定规则卡');
    expect(messages[1]?.role).toBe('user');
    expect(messages[1]?.content).toContain('用户临时补充卡');
    expect(messages[2]?.role).toBe('user');
    expect(messages[2]?.content).toBe('帮我看看当前表');
    expect(messages[3]?.role).toBe('assistant');
    expect(messages[3]?.content).toBe('好的，当前表为 A表');
    expect(messages[4]?.role).toBe('user');
    expect(messages[4]?.content).toContain('"userRequest":"新增一列 备注"');
  });

  it('默认 4 卡模板 + priorTurns → 前置系统/结构卡（不含本轮需求）→ 按时间顺序的 priorTurns → 本轮 $1 需求卡（仅一次，小写 role，无尾部 assistant prefill）', () => {
    settings_ACU.templateAssistantPromptSegments = buildPseudoRoleTemplateAssistantPromptSegments_ACU(3);
    const messages = buildTemplateAssistantMessages_ACU(
      {
        ...buildInput_ACU(),
        protocolVersion: 3,
        priorTurns: [
          { user: '第一轮需求', assistant: '<templateAssistantDraft>{"round":1}</templateAssistantDraft>' },
        ],
        userRequest: '第二轮需求',
      } as any,
      'acu-struct:fp',
    );
    // 结构：前置 3 卡（system + 协议/文档 user + 表结构 user）+ 历史 2 条 + 本轮 $1 需求 1 条 = 6 条
    expect(messages).toHaveLength(6);
    expect(messages.map(m => m.role)).toEqual(['system', 'user', 'user', 'user', 'assistant', 'user']);
    // 前置 3 卡绝不包含本轮需求（消除历史倒置与重复发送 bug）
    expect(messages.slice(0, 3).some(m => m.content.includes('第二轮需求'))).toBe(false);
    // 历史按时间顺序排在中间
    expect(messages[3]).toEqual({ role: 'user', content: '第一轮需求' });
    expect(messages[4]).toEqual({ role: 'assistant', content: '<templateAssistantDraft>{"round":1}</templateAssistantDraft>' });
    // 本轮需求只在最后一条 user 消息中出现一次
    expect(messages[5]?.role).toBe('user');
    expect(messages[5]?.content).toContain('第二轮需求');
    expect(messages.filter(m => m.content.includes('第二轮需求'))).toHaveLength(1);
    // 不追加完整 payload user 消息
    const userPayloadCount = messages.filter((m) => m.role === 'user' && m.content.includes('"userRequest"')).length;
    expect(userPayloadCount).toBe(0);
  });

  it('buildTemplateAssistantMessages_ACU 仍为同步函数（返回值不是 Promise）', () => {
    const result = buildTemplateAssistantMessages_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    expect(result).not.toBeInstanceOf(Promise);
  });

  it('首轮（无 priorTurns）：完整 4 卡结构，末条为 user 本轮需求，无 assistant prefill', () => {
    settings_ACU.templateAssistantPromptSegments = buildPseudoRoleTemplateAssistantPromptSegments_ACU(3);
    const messages = buildTemplateAssistantMessages_ACU(
      { ...buildInput_ACU(), protocolVersion: 3, priorTurns: [] } as any,
      'acu-struct:fp',
    );
    expect(messages).toHaveLength(4);
    expect(messages.map(m => m.role)).toEqual(['system', 'user', 'user', 'user']);
    expect(messages.filter((m) => m.content.includes('新增一列 备注'))).toHaveLength(1);
    expect(messages[3]?.role).toBe('user');
    expect(messages[3]?.content).toContain('新增一列 备注');
  });

  it('多轮：不追加完整 payload（不存在含 userRequest 的 JSON 消息）', () => {
    settings_ACU.templateAssistantPromptSegments = buildPseudoRoleTemplateAssistantPromptSegments_ACU(2);
    const messages = buildTemplateAssistantMessages_ACU(buildInput_ACU() as any, 'acu-struct:fp');
    const userPayloadCount = messages.filter((m) => m.role === 'user' && m.content.includes('"userRequest"')).length;
    expect(userPayloadCount).toBe(0);
  });
});

describe('resolveAssistantSystemPrompt_ACU 核心协议卡按协议版本分支', () => {
  beforeEach(() => {
    settings_ACU.templateAssistantPromptSegments = [];
  });

  it('v3 自定义 segments：追加 v3 核心卡，不注入 v2 patch_sheet_* 术语', async () => {
    const { resolveAssistantSystemPrompt_ACU } = await import('../../../src/service/template-assistant/service');
    const resolved = resolveAssistantSystemPrompt_ACU(
      [{ role: 'SYSTEM', content: '自定义规则', deletable: false }],
      null,
      3,
    );
    const joined = resolved.map((m: any) => m.content).join('\n');
    expect(joined).toContain('[ACU 改表助手核心协议]');
    expect(joined).toContain('v3 单表完整替换协议');
    expect(joined).toContain('result.action');
    expect(joined).not.toContain('patch_sheet_update_config');
    expect(joined).not.toContain('operations[i]');
    expect(joined).not.toContain('patch_sheet_schema');
  });

  it('v2 自定义 segments：追加 v2 核心卡（patch_sheet_* 路由），不注入 v3 术语', async () => {
    const { resolveAssistantSystemPrompt_ACU } = await import('../../../src/service/template-assistant/service');
    const resolved = resolveAssistantSystemPrompt_ACU(
      [{ role: 'SYSTEM', content: '自定义规则', deletable: false }],
      null,
      2,
    );
    const joined = resolved.map((m: any) => m.content).join('\n');
    expect(joined).toContain('[ACU 改表助手核心协议]');
    expect(joined).toContain('patch_sheet_update_config');
    expect(joined).toContain('operations');
    expect(joined).not.toContain('v3 单表完整替换协议');
  });

  it('用户自定义 segments 已含核心协议标记时不重复追加', async () => {
    const { resolveAssistantSystemPrompt_ACU } = await import('../../../src/service/template-assistant/service');
    const resolved = resolveAssistantSystemPrompt_ACU(
      [{ role: 'SYSTEM', content: '[ACU 改表助手核心协议]\n我自己的规则', deletable: false }],
      null,
      3,
    );
    expect(resolved).toHaveLength(1);
    const content = resolved[0]?.content || '';
    // 标记只出现一次（用户自带，未再追加）
    expect(content.match(/\[ACU 改表助手核心协议\]/g)).toHaveLength(1);
  });
});

