/**
 * 会话模式 → 主智能体唯一映射（2026-12-29 立项，2026-12-30 收口到 @yan-zhi/shared）。
 *
 * 背景：实测用户发微信的任务挂在 `a_builtin_novel_tuiwen_agent`（小说推文助手）上，
 * 该智能体一个 computer-use 工具都没挂 → 模型 44 次工具调用里 18 次在找工具、
 * 11 次手写 Win32 ctypes，33 步烧掉 2.42M tokens / ¥0.85 仍未发出消息。
 * 2026-12-30 又实测办公模式卡片头显示「全科学习陪练」而实际执行「日常办公助手」——
 * 根因是前后端各持一份映射表 + 前端存档/手动选人可覆盖模式主智能体。
 *
 * 现在映射表与归位函数都在 packages/shared/src/mode-agents.ts，本模块只做再导出，
 * 保证 server 侧 import 路径不变且不可能与前端漂移。
 */
export {
  DEFAULT_MODE_AGENT_ID,
  MODE_AGENT_IDS,
  LEARNING_SUBJECT_AGENT_IDS,
  resolveModeAgentIdByMode,
  isLearningSubjectAgentId,
  resolveAllowedModeAgentId,
} from '@yan-zhi/shared';
