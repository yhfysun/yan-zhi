import { AsyncLocalStorage } from 'node:async_hooks';

export type DeviceCapability = 'filesystem' | 'shell' | 'git';

export interface DeviceExecutionContext {
  userId: string;
  conversationId?: string;
  workspaceDir?: string;
  deviceId?: string;
  /** 任务级执行目标：shell=绑定本机壳；server=受管服务端工作区 */
  executionTarget?: 'shell' | 'server';
  /** 壳端工作区句柄（任务级绑定，避免隐式回落到服务端目录） */
  workspaceHandle?: string;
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
  office_template_list: ['filesystem'],
  office_template_render: ['filesystem', 'shell'],
  office_template_save: ['filesystem'],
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
  // ── 2026-12-27 补齐壳端能力桥未覆盖项（音乐/媒体运行时安装/嵌入式串口） ──
  music_compose: ['filesystem', 'shell'],
  music_generate: ['filesystem', 'shell'],
  music_sing: ['filesystem', 'shell'],
  media_install_ffmpeg: ['shell'],
  media_install_ytdlp: ['shell'],
  media_install_singing: ['shell'],
  whisper_install: ['shell'],
  serial_list: ['shell'],
  serial_read: ['shell'],
  serial_write: ['shell'],
  flash_firmware: ['filesystem', 'shell'],
};

/** 各本地模式对应的壳端能力矩阵（未覆盖项显式列在 notes，供界面/文档展示）。 */
export const MODE_SHELL_BRIDGE_MATRIX: Record<string, {
  capabilities: DeviceCapability[];
  bridgedTools: string[];
  notes: string;
}> = {
  development: {
    capabilities: ['filesystem', 'shell', 'git'],
    bridgedTools: ['file_*', 'code_*', 'api_git_*', 'cmd_exec', 'python_exec'],
    notes: '项目文件/检索/诊断/构建/Git 均在绑定壳执行',
  },
  office: {
    capabilities: ['filesystem', 'shell'],
    bridgedTools: ['office_*', 'file_to_markdown', 'doyz'],
    notes: '文档读写/转换在绑定壳执行',
  },
  clip: {
    capabilities: ['filesystem', 'shell'],
    bridgedTools: ['clip_project', 'clip_jianying', 'media_*', 'music_*', 'media_install_*'],
    notes: '剪辑/导演/媒体转码与运行时安装走壳端',
  },
  design: {
    capabilities: ['filesystem', 'shell'],
    bridgedTools: ['model_eval', 'model_inspect', 'model_tx'],
    notes: '参数化几何产物落绑定壳工作区',
  },
  game: {
    capabilities: ['filesystem', 'shell'],
    bridgedTools: ['game_project_*', 'game_asset_*', 'game_target_*'],
    notes: '游戏工程与引擎构建在绑定壳执行',
  },
  embedded: {
    capabilities: ['filesystem', 'shell'],
    bridgedTools: ['serial_*', 'flash_firmware'],
    notes: '串口/烧录需壳端声明 shell 能力',
  },
  novel: {
    capabilities: ['filesystem', 'shell'],
    bridgedTools: ['novel_tuiwen'],
    notes: '本地推文合成走壳端；novel-studio 插件为托管放行插件（受管工作区）',
  },
  learning: {
    capabilities: ['filesystem', 'shell'],
    bridgedTools: ['model_eval', 'python_exec'],
    notes: '本地编程环境与教学模型在绑定壳执行',
  },
};

export function shellBridgeCoverage() {
  return {
    modes: MODE_SHELL_BRIDGE_MATRIX,
    toolCount: Object.keys(DEVICE_BRIDGE_TOOLS).length,
    uncovered: [] as string[],
  };
}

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
