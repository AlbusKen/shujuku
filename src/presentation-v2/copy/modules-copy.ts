export const modulesCopy = {
  pageTitle: '模块管理',
  sections: {
    addons: {
      title: '独立附加模块',
      description:
        '按需开启或关闭与记忆填表平行的独立功能模块；关闭后保留已有数据与配置，随时可重新启用。',
    },
    advanced: {
      title: '高阶与开发工具',
      description:
        '面向排查问题或底层配置的高阶工具，开启前请确认了解对应风险。',
    },
  },
  status: {
    enabled: '已开启',
    disabled: '未开启',
    corrupted: '已锁定',
    busy: '处理中...',
    mismatch: '接管失配',
  },
  actions: {
    configure: '前往配置',
    resetCorrupted: '重置模块开关为默认',
    enableAgent: '启用 Agent 世界书模块',
    restoreAgentWorldbook: '仅恢复该世界书原生状态',
  },
  confirm: {
    enableAction: '确认开启',
    cancelAction: '取消',
  },
  corruptedBanner: {
    title: '独立模块配置损坏，已锁定所有模块开关',
    guidance:
      '为防止误覆盖原有配置，当前所有独立模块按关闭处理。请确认后重置模块开关以恢复默认状态。',
  },
  agentMismatchBanner: {
    title: '检测到当前角色卡世界书仍处于 Agent 物理接管状态',
    summary:
      '当前 Agent 世界书模块已关闭，但该角色卡世界书仍保留 Agent 接管配置或未恢复快照。可一键启用模块，或仅将世界书恢复为原生状态：',
    booksLabel: '涉及世界书：',
    reasonLabels: {
      config_agent_mode: '世界书配置仍处于 Agent 接管模式',
      active_snapshot: '存在尚未恢复的 Agent 接管快照',
    } as Record<string, string>,
  },
  agentBusyHint: '正在处理 Agent 世界书状态，请稍候...',
  deskPetSubOption: {
    label: '冷笑话插播',
    description: '默认开启。桌宠空闲时会插播冷笑话。',
    saveFailed: '冷笑话插播设置保存失败，已恢复原状态。',
  },
} as const;
