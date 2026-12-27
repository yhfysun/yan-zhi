// Pinia stores
export { usePlatformStore } from './platform';
export { useChatStore } from './chat';
export { useMcpStore } from './mcp';
export { useSkillStore } from './skill';
export { useDistillStore } from './distill';
export { useAgentStore } from './agent';
export { useAgentTeamStore } from './agentTeam';
export { useModelPoolStore } from './model-pool';
export { useCostStore } from './cost';
export type { ConvUsage, CostNotice } from './cost';
export { useTaskBudgetStore } from './taskBudget';
export { useSettingsStore } from './settings';
export { useAuthStore } from './auth';
export { useLicenseStore } from './license';
export { useToolsStore } from './tools';
export { useSpaceStore } from './space';
export { useFileStore } from './file';
export { useScheduledTaskStore } from './scheduledTask';
export { useGoalScheduleStore } from './goalSchedule';
export { usePluginStore } from './plugin';
export type { PluginInfo } from './plugin';
export { useGitStore } from './git';
export { useBrowserStore } from './browser';
export type { BrowserTab } from './browser';
export { useMemoryStore } from './memory';
export type { MemoryDimension, MemoryRow } from './memory';
export { useCicdStore } from './cicd';
// 场景（模式）配置 store（2026-10-12）：运行时以后端 scene_config 表为准
export { useSceneConfigStore } from './sceneConfig';
// 任务类型配置 store（2026-10-14）：运行时以后端 task_type 表为准
export { useTaskTypeStore } from './taskType';
export { useShareInboxStore } from './shareInbox';
export type { SharedDraft, SharedDraftAttachment } from './shareInbox';
export {
  registerPhoneUseDriver,
  getPhoneUseDriver,
  formatPhoneSnapshot,
  executePhoneUseTool,
} from '../native/phone-use';
export type { PhoneUseDriver, PhoneUseAppInfo, PhoneUseToolResult } from '../native/phone-use';
export {
  registerRcMobileHostBridge,
  getRcMobileHostBridge,
  isRcMobileHostSupported,
  mobileMaxWidthFor,
} from '../native/rc-host';
export type {
  RcNativeHostBridge,
  RcHostScreen,
  RcHostStreamConfig,
  RcHostInputOp,
  RcHostFiles,
  RcHostFileEntry,
} from '../native/rc-host';
