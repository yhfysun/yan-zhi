import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deviceBridgeRequirements, type DeviceCapability } from './services/device-execution.js';

export type ExecutionProfile = 'local_desktop' | 'hosted_network';

export interface HostedToolPolicyOptions {
  deviceCapabilities?: Partial<Record<DeviceCapability, boolean>>;
}

const LOCAL_VALUES = new Set(['local', 'local_desktop', 'desktop', 'embedded_desktop']);
const HOSTED_VALUES = new Set(['hosted', 'hosted_network', 'server', 'network']);

/**
 * 运行部署形态由服务端启动环境决定，不能由 HTTP/WS 请求体决定。
 * 旧环境没有显式配置时保持 local_desktop，兼容完整桌面与源码开发；
 * Linux 服务端发布包显式注入 hosted_network。
 */
export function getExecutionProfile(): ExecutionProfile {
  const raw = String(process.env.YZ_EXECUTION_PROFILE || '').trim().toLowerCase();
  if (HOSTED_VALUES.has(raw)) return 'hosted_network';
  if (LOCAL_VALUES.has(raw)) return 'local_desktop';
  return 'local_desktop';
}

export function isHostedNetworkProfile(profile: ExecutionProfile = getExecutionProfile()): boolean {
  return profile === 'hosted_network';
}

/**
 * 完整桌面主机可能同时被局域网里的轻量壳访问。
 * 只有回环请求才继承宿主机的 local_desktop 能力；远程请求一律按 hosted_network 处理。
 */
export function executionProfileForRequest(requestIsLoopback: boolean): ExecutionProfile {
  return isHostedNetworkProfile() || !requestIsLoopback ? 'hosted_network' : 'local_desktop';
}

function safeSegment(raw: string): string {
  return String(raw || 'guest').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 128) || 'guest';
}

export function resolveHostedDataRoot(): string {
  const explicit = String(process.env.DATA_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  const xdg = String(process.env.XDG_CONFIG_HOME || '').trim();
  if (xdg) return path.join(path.resolve(xdg), 'yan-zhi', 'server-data');
  return path.join(os.homedir(), '.yan-zhi');
}

export function hostedWorkspaceRootForUser(userId?: string | null): string {
  return path.join(resolveHostedDataRoot(), 'hosted-workspaces', safeSegment(String(userId || 'guest')));
}

export function ensureHostedWorkspaceRoot(userId?: string | null): string {
  const root = hostedWorkspaceRootForUser(userId);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

/** 本机多用户部署下每个用户独立的文件目录（与全局工作目录隔离，避免跨用户读写/删除）。 */
export function localUserWorkspaceRootForUser(userId?: string | null): string {
  return path.join(resolveHostedDataRoot(), 'user-workspaces', safeSegment(String(userId || 'guest')));
}

/** 当前用户执行后台任务/文件的沙箱目录：网络版用受管工作区，本机多用户用独立用户目录。 */
export function userSandboxRootFor(
  userId?: string | null,
  profile: ExecutionProfile = getExecutionProfile(),
): string {
  return isHostedNetworkProfile(profile)
    ? hostedWorkspaceRootForUser(userId)
    : localUserWorkspaceRootForUser(userId);
}

export function ensureUserSandboxRoot(
  userId?: string | null,
  profile: ExecutionProfile = getExecutionProfile(),
): string {
  const root = userSandboxRootFor(userId, profile);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

/**
 * hosted_network 下仍可能被模型直接调用、但会落到 Web 宿主机文件/进程的工具。
 * 这些能力在网络版必须先硬拒绝；完成壳能力桥/隔离 worker 后从清单移除并重新登记。
 */
const HOSTED_HARD_DENY_EXACT = new Set([
  'server_host_exec',
  'host_exec',
  'create_plugin_draft',
  'api_plugin_uninstall',
  'api_plugin_set_config',
  'api_plugin_enable',
  'api_plugin_disable',
  'shell_exec',
  'cmd_exec',
  'python_exec',
  'py_save_exec',
  'js_exec',
  'codex_exec',
  'sandbox_exec',
  'code_verify',
  'code_diagnostics',
  'git_worktree',
  'doyz',
  'install_resource',
  'code_video_render',
  'novel_tuiwen',
  'music_sing',
  'api_sfx',
  'api_tool_ocr',
  'api_code_definition',
  'file_to_markdown',
  'office_create',
  'office_read',
  'office_write',
  'office_search',
  'office_template_list',
  'office_template_render',
  'office_template_save',
  'model_eval',
  'model_tx',
  'build_chart_dsl',
  'build_dashboard_dsl',
  'clip_project',
  'clip_jianying',
  'drama_project',
  'media_compose',
  'media_edit',
  'api_media_fetch',
  'api_media_normalize',
  'api_media_audio_sync',
  'media_asr_transcribe',
  'media_install_ffmpeg',
  'media_install_ytdlp',
  'media_install_singing',
  'whisper_install',
  'api_srt_generate',
  'api_tts_speak',
  'api_image_generate',
  'api_video_generate',
  'api_video_status',
  'api_codex_image_generate',
  'api_custom_tool_execute',
  // 调度器任务可能执行本机脚本/命令，托管 Web 会话不能借“手动运行”绕过命令隔离。
  'api_scheduled_task_run',
  'music_compose',
  'music_generate',
  'novel_read_chapter',
  'novel_write_chapter',
  'plugin_sec-lab__host_baseline',
  'plugin_sec-lab__self_assets',
  'plugin_sec-lab__scan_source',
  'plugin_sec-lab__scan_package',
  'plugin_sec-lab__scan_self',
  'plugin_sec-lab__toolchain',
  // 这些工具会在后端进程内读/写后端网络或文件，通用托管会话不能直接使用。
  'http_request',
  'tcp_send',
  'udp_send',
  'lan_scan',
  'port_scan',
  'system_monitor_overview',
  'system_monitor_processes_at',
  'security_diff_audit',
  'code_video_preview',
  // 视频学习台：帧识别读宿主机图片并跑本地 OCR，字幕转写跑本地 whisper/yt-dlp
  'video_frame_analyze',
  'video_transcribe',
]);

/**
 * Web 会员默认可用的服务端工具面。
 *
 * 这些工具只读写当前用户的 hosted-workspaces 受管目录，或调用受控的平台 API；
 * 不触碰服务器仓库、数据库文件、其他租户目录，也不提供任意宿主机 shell。
 * Python 用户代码在执行前还会进入 bwrap 无网络、只读系统目录沙箱。
 */
export const HOSTED_WEB_EXECUTABLE_TOOLS = new Set([
  // 图片与 OCR
  'image_analyze',
  // 独立隔离执行 worker：仅在启用时执行，不触碰 Web 宿主机
  'sandbox_worker',
  'api_tool_ocr',
  'api_image_generate',
  'api_codex_image_generate',
  // 图片/视频/语音/音乐与后期合成：产物落当前用户的受管工作区，属于 Web 端正常业务能力。
  // 宿主机二进制（ffmpeg/Chrome）缺失时由工具返回真实原因，不再靠“一刀切禁止”掩盖。
  'api_video_generate',
  'api_video_status',
  'api_tts_speak',
  'api_tts_voices',
  'api_srt_generate',
  'media_compose',
  'media_edit',
  'api_media_normalize',
  'api_media_audio_sync',
  'api_media_fetch',
  'music_generate',
  'music_compose',
  'music_sing',
  'api_sfx',
  'code_video_render',
  'code_video_preview',
  'video_mindmap', // 纯文本 → ```mind 大纲，不触碰宿主机文件/进程
  // 上传文件、办公文档与文本解析
  'file_list',
  'file_read',
  'file_grep',
  'file_write',
  'file_edit',
  'file_transcode',
  'file_to_markdown',
  'office_create',
  'office_read',
  'office_write',
  'office_search',
  'office_template_list',
  'office_template_render',
  'office_template_save',
  // 表格/数据分析与交付物
  'python_exec',
  'py_save_exec',
  'data_save',
  'build_chart_dsl',
  'build_dashboard_dsl',
]);

export function isHostedWebExecutableTool(toolName: string): boolean {
  return HOSTED_WEB_EXECUTABLE_TOOLS.has(String(toolName || '').trim());
}

const HOSTED_HARD_DENY_PREFIXES = [
  'plugin_game-studio__',
  'plugin_game_studio__',
  'plugin_embedded-mode__',
  'plugin_embedded_mode__',
  'plugin_clip-mode__',
  'plugin_clip_mode__',
  'plugin_git-explorer__',
  'plugin_git_explorer__',
  'plugin_java-suite__',
  'plugin_java_suite__',
  'plugin_cicd-pipeline__',
  'plugin_cicd_pipeline__',
  'plugin_android-mirror__',
  'plugin_android_mirror__',
  'plugin_remote-control__',
  'plugin_remote_control__',
  'plugin_sec-lab__',
  'plugin_sec_lab__',
  'api_git_',
  'api_ollama_',
  'device_',
];

/**
 * 托管网络版只保留明确经过域隔离的插件入口。
 * 其它插件（尤其是本地文件/进程/设备插件）默认拒绝，新增插件不会因为漏登记就自动获得宿主机权限。
 */
const HOSTED_ALLOWED_PLUGIN_PREFIXES = [
  'plugin_ops-shell__',
  'plugin_ops_shell__',
  'plugin_shop-ops__',
  'plugin_shop_ops__',
  'plugin_computer-use__',
  'plugin_computer_use__',
  'plugin_novel-studio__',
  'plugin_novel_studio__',
];

/** 返回非空即表示该工具在 hosted_network 中必须硬拒绝，不允许弹窗授权升级。 */
export function hostedToolHardDenyReason(
  toolName: string,
  profile: ExecutionProfile = getExecutionProfile(),
  opts?: HostedToolPolicyOptions,
): string | null {
  if (!isHostedNetworkProfile(profile)) return null;
  const name = String(toolName || '').trim();
  if (!name) return null;
  // Web 工具面优先于“本机桥/宿主机能力”判断：未连接桌面壳时，
  // 图片、文件和数据工具在服务器上的当前用户受管工作区执行。
  if (isHostedWebExecutableTool(name)) return null;
  const bridgeRequirements = deviceBridgeRequirements(name);
  if (bridgeRequirements.length) {
    const available = bridgeRequirements.every((cap) => opts?.deviceCapabilities?.[cap] === true);
    if (available) return null;
    return `网络版禁止在 Web 后端宿主机执行 ${name}；请连接具备 ${bridgeRequirements.join('+')} 能力的本机壳`;
  }
  if (HOSTED_HARD_DENY_EXACT.has(name)) {
    return `网络版禁止在 Web 后端宿主机执行本地能力：${name}`;
  }
  for (const prefix of HOSTED_HARD_DENY_PREFIXES) {
    if (name.startsWith(prefix)) {
      return `网络版禁止在 Web 后端宿主机执行本地能力：${name}`;
    }
  }
  if (name.startsWith('plugin_')
    && !HOSTED_ALLOWED_PLUGIN_PREFIXES.some((prefix) => name.startsWith(prefix))) {
    return `网络版未放行该插件能力（默认拒绝）：${name}`;
  }
  return null;
}

export function hostedHardDeniedToolNames(): string[] {
  return [
    ...[...HOSTED_HARD_DENY_EXACT].filter((name) => !HOSTED_WEB_EXECUTABLE_TOOLS.has(name)),
    ...HOSTED_HARD_DENY_PREFIXES.map((prefix) => `${prefix}*`),
    'plugin_<non-allowlisted>__*',
  ];
}

/** 网络版运维连接不能通过主机名/IP 回连 Web 宿主或云元数据端点。 */
export function hostedRemoteTargetDeniedReason(
  host: string,
  profile: ExecutionProfile = getExecutionProfile(),
): string | null {
  if (!isHostedNetworkProfile(profile)) return null;
  const h = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return '运维目标主机不能为空';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h)?.[1] || '';
  const address = mapped || h;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  const firstOctet = ipv4 ? Number(ipv4[1]) : -1;
  if (
    h === 'localhost'
    || h === 'localhost.localdomain'
    || h.endsWith('.localhost')
    || h === 'host.docker.internal'
    || h === 'metadata.google.internal'
    || h === 'metadata.goog'
    || h === 'metadata.azure.internal'
    || h === 'instance-data'
    || h === '0.0.0.0'
    || h === '::'
    || h === '::1'
    || /^0\./.test(address)
    || /^127\./.test(address)
    || /^169\.254\./.test(address)
    || /^224\./.test(address)
    || (ipv4 && firstOctet >= 224)
    || address === '255.255.255.255'
    || /^fe[89ab]/.test(h)
    || /^ff/.test(h)
  ) {
    return `网络版禁止连接宿主机/链路本地/云元数据地址：${host}`;
  }
  return null;
}
