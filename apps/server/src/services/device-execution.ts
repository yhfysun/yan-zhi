import { AsyncLocalStorage } from 'node:async_hooks';

export type DeviceCapability = 'filesystem' | 'shell' | 'git';

export interface DeviceExecutionContext {
  userId: string;
  conversationId?: string;
  workspaceDir?: string;
  deviceId?: string;
  capabilities: Record<DeviceCapability, boolean>;
}

const storage = new AsyncLocalStorage<DeviceExecutionContext>();

export function runWithDeviceExecution<T>(ctx: DeviceExecutionContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function currentDeviceExecution(): DeviceExecutionContext | undefined {
  return storage.getStore();
}

/**
 * 只列已经完成壳端适配的工具能力。未实现的能力不能登记到这里，
 * 即使壳在线也会继续在 hosted 下硬拒绝，不能在服务器“近似执行”。
 */
export const DEVICE_BRIDGE_TOOLS: Record<string, DeviceCapability[]> = {
  cmd_exec: ['shell'],
  python_exec: ['shell'],
  py_save_exec: ['filesystem', 'shell'],
  file_read: ['filesystem'],
  file_list: ['filesystem'],
  file_grep: ['filesystem'],
  file_write: ['filesystem'],
  file_edit: ['filesystem'],
  file_transcode: ['filesystem'],
  file_to_markdown: ['filesystem'],
  api_artifact_save: ['filesystem'],
  code_search: ['filesystem'],
  code_outline: ['filesystem'],
  code_refs: ['filesystem'],
  code_graph: ['filesystem'],
  code_debt_scan: ['filesystem'],
  diff_paths: ['filesystem'],
  code_diagnostics: ['filesystem', 'shell'],
  code_verify: ['filesystem', 'shell'],
  office_create: ['filesystem', 'shell'],
  office_read: ['filesystem', 'shell'],
  office_write: ['filesystem', 'shell'],
  office_search: ['filesystem'],
  doyz: ['filesystem', 'shell'],
  novel_tuiwen: ['filesystem', 'shell'],
  clip_project: ['filesystem', 'shell'],
  drama_project: ['filesystem', 'shell'],
  rpa_run_script: ['filesystem', 'shell'],
  rpa_script_test: ['filesystem', 'shell'],
  git_worktree: ['shell'],
  api_workspace_list_dir: ['filesystem'],
  api_workspace_search_files: ['filesystem'],
  api_code_semantic_search: ['filesystem'],
  api_code_definition: ['filesystem', 'shell'],
  data_save: ['filesystem'],
  model_eval: ['filesystem'],
  model_inspect: ['filesystem'],
  model_tx: ['filesystem'],
  build_chart_dsl: ['filesystem'],
  build_dashboard_dsl: ['filesystem'],
  api_tts_speak: ['filesystem'],
  api_srt_generate: ['filesystem'],
  api_image_generate: ['filesystem'],
  api_video_generate: ['filesystem'],
  api_video_status: ['filesystem'],
  api_codex_image_generate: ['filesystem'],
  api_sfx: ['filesystem', 'shell'],
  api_media_normalize: ['filesystem', 'shell'],
  media_asr_transcribe: ['filesystem', 'shell'],
  media_compose: ['filesystem', 'shell'],
  media_edit: ['filesystem', 'shell'],
  game_project_list: ['filesystem'],
  game_project_get: ['filesystem'],
  game_project_read_file: ['filesystem'],
  game_project_create: ['filesystem'],
  game_project_import: ['filesystem'],
  game_project_export: ['filesystem'],
  game_project_write_files: ['filesystem'],
  game_project_delete: ['filesystem'],
  game_project_validate: ['filesystem'],
  game_asset_register: ['filesystem'],
  game_asset_audit: ['filesystem'],
  game_steam_build_check: ['filesystem'],
  game_template_list: ['filesystem'],
  game_template_remix: ['filesystem'],
  game_target_list: ['filesystem'],
  game_target_configure: ['filesystem'],
  game_platform_connection_list: ['filesystem'],
  game_platform_resource_sync: ['filesystem'],
  game_target_auto_configure: ['filesystem'],
  api_git_status: ['git'],
  api_git_diff: ['git'],
  api_git_log: ['git'],
  api_git_branches: ['git'],
  api_git_add: ['git'],
  api_git_commit: ['git'],
  api_git_hunks: ['git'],
  api_git_stage_hunks: ['git'],
  api_git_push: ['git'],
  api_git_pull: ['git'],
  api_git_checkout: ['git'],
  api_git_restore: ['git'],
  api_git_read_file: ['git'],
  api_git_show: ['git'],
};

const pluginSuffixCache = new Map<string, string>();

export function hostedBridgeToolBaseName(toolName: string): string {
  const cached = pluginSuffixCache.get(toolName);
  if (cached) return cached;
  const match = /^plugin_.+?__(.+)$/.exec(toolName);
  const base = match?.[1] || toolName;
  pluginSuffixCache.set(toolName, base);
  return base;
}

export function deviceBridgeRequirements(toolName: string): DeviceCapability[] {
  return DEVICE_BRIDGE_TOOLS[hostedBridgeToolBaseName(toolName)] || [];
}

export function isDeviceBridgeTool(toolName: string): boolean {
  return deviceBridgeRequirements(toolName).length > 0;
}
