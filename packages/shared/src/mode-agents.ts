/**
 * 会话模式 → 主智能体唯一映射（2026-12-30 全链路收口）。
 *
 * ★ 前后端唯一事实来源：apps/server/src/services/mode-agent.ts 与
 *   packages/ui/src/utils/modeAgent.ts 均从此模块再导出，禁止另建映射表。
 *
 * 产品口径（2026-12-29 用户拍板、2026-12-30 全链路补齐）：
 *   主智能体完全跟随当前工作模式，输入框/历史存档/场景预设都**不允许**把无关智能体
 *   绑到会话上。否则会出现「智能体与任务不相干 → 找不到工具 → token 爆炸」，
 *   以及「卡片头显示 A、实际执行 B」的身份错乱。
 *
 * 唯一例外：learning 模式的学科级动态角色（英语/传统文化/音乐/周易/全科陪练），
 *   属于模式内合法角色，前后端都从 LEARNING_SUBJECT_AGENT_IDS 白名单校验。
 *   网页连接器专用智能体由调用方在 webConnector 分支显式处理，不进本表。
 */
export const DEFAULT_MODE_AGENT_ID = 'a_default_assistant';

export const MODE_AGENT_IDS: Readonly<Record<string, string>> = {
  office: DEFAULT_MODE_AGENT_ID,
  live: DEFAULT_MODE_AGENT_ID,
  dev: 'a_builtin_code_agent',
  embedded: 'a_builtin_code_agent',
  ops: 'a_builtin_ops_agent',
  sec: 'a_builtin_sec_agent',
  wf: 'a_builtin_workflow_assistant',
  rpa: 'a_builtin_rpa_builder',
  clip: 'a_builtin_clip_agent',
  director: 'a_builtin_media_producer',
  'design-studio': 'a_builtin_design_agent',
  'modeling-studio': 'a_builtin_design_agent',
  'cnc-studio': 'a_builtin_design_agent',
  'electronics-studio': 'a_builtin_code_agent',
  novel: 'a_builtin_novel_agent',
  shop: 'a_builtin_shop_agent',
  learning: 'a_builtin_learning_subject_coach',
  'visual-learning': DEFAULT_MODE_AGENT_ID,
  career: DEFAULT_MODE_AGENT_ID,
  'game-studio': 'a_builtin_game_designer',
  qa: 'a_builtin_qa_agent',
};

/** learning 模式允许的学科陪练（与 apps/server/src/builtin-learning-agents.ts 的 id 对齐） */
export const LEARNING_SUBJECT_AGENT_IDS: ReadonlySet<string> = new Set([
  'a_builtin_learning_coach',
  'a_builtin_learning_subject_coach',
  'a_builtin_culture_coach',
  'a_builtin_music_coach',
  'a_builtin_zhouyi_coach',
]);

/** 按会话模式解析主智能体；未知模式回落日常办公助手。忽略一切外部传入的 agentId。 */
export function resolveModeAgentIdByMode(mode: string | null | undefined): string {
  return MODE_AGENT_IDS[String(mode || '').trim()] || DEFAULT_MODE_AGENT_ID;
}

export function isLearningSubjectAgentId(agentId: string | null | undefined): boolean {
  return !!agentId && LEARNING_SUBJECT_AGENT_IDS.has(String(agentId));
}

/**
 * 在模式约束下归位任意 agentId：learning 学科白名单放行，其余一律回到模式主智能体。
 * 前端选人、会话恢复、后端会话创建/修改统一走这个函数，杜绝两端漂移。
 */
export function resolveAllowedModeAgentId(
  mode: string | null | undefined,
  requested?: string | null,
): string {
  const normalized = String(mode || '').trim();
  if (normalized === 'learning' && isLearningSubjectAgentId(requested)) return String(requested);
  return resolveModeAgentIdByMode(normalized);
}
