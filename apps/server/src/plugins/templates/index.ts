// 内置插件源码模板：导出功能的数据源。
// 内置插件以内存模块注册，运行时无法反序列化源码，故在此维护与源码同步的模板副本。
// 注意：修改对应插件源码时须同步更新此处的模板字符串。
import type { PluginManifest } from '@yan-zhi/core';
import { pushPluginAudit } from '../../services/plugin-audit.js';

export interface PluginTemplate {
  manifest: PluginManifest;
  /** 插件主入口源码（TypeScript） */
  code: string;
  readme: string;
}

const GIT_EXPLORER_CODE = `// git-explorer 内置插件：manifest + 入口模块（注册 git 工具供 LLM 调用）
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { gitService } from '../services/git.js';

export const gitExplorerManifest: PluginManifest = {
  id: 'git-explorer',
  name: 'Git 文件管理',
  version: '1.0.0',
  description: '文件树浏览、Git 状态/差异/提交管理，对话中可打开目录',
  permissions: ['fs', 'shell', 'git'],
  contributes: {
    tools: ['git_status', 'git_diff', 'git_log', 'git_commit', 'git_file_tree'],
  },
};

function textResult(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
}

export const gitExplorerModule: PluginModule = {
  activate: (ctx) => {
    ctx.registerTool({
      name: 'git_status',
      description: '获取指定 Git 仓库的当前状态（变更文件、暂存区等）',
      inputSchema: {
        type: 'object',
        properties: { repo: { type: 'string', description: '仓库绝对路径' } },
        required: ['repo'],
      },
      execute: async (args) => textResult(await gitService.status(String(args.repo))),
    });

    ctx.registerTool({
      name: 'git_diff',
      description: '获取 Git 差异内容',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string' },
          file: { type: 'string', description: '指定文件路径（可选）' },
          staged: { type: 'boolean', description: '是否仅看暂存区差异' },
        },
        required: ['repo'],
      },
      execute: async (args) =>
        textResult(
          await gitService.diff(String(args.repo), {
            file: args.file as string | undefined,
            staged: !!args.staged,
          }),
        ),
    });

    ctx.registerTool({
      name: 'git_log',
      description: '获取 Git 提交历史',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string' },
          branch: { type: 'string' },
          n: { type: 'number', description: '条数，默认 50' },
        },
        required: ['repo'],
      },
      execute: async (args) =>
        textResult(
          await gitService.log(String(args.repo), {
            branch: args.branch as string | undefined,
            n: args.n as number | undefined,
          }),
        ),
    });

    ctx.registerTool({
      name: 'git_commit',
      description: '提交变更到 Git 仓库',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string' },
          message: { type: 'string', description: '提交信息' },
          files: { type: 'array', items: { type: 'string' }, description: '要暂存并提交的文件（可选，不传则提交所有已暂存）' },
        },
        required: ['repo', 'message'],
      },
      execute: async (args) => {
        await gitService.commit(String(args.repo), String(args.message), args.files as string[] | undefined);
        return textResult({ ok: true });
      },
    });

    ctx.registerTool({
      name: 'git_file_tree',
      description: '获取仓库目录文件树（带 Git 状态标注）',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string' },
          path: { type: 'string', description: '子目录相对路径（可选）' },
        },
        required: ['repo'],
      },
      execute: async (args) =>
        textResult(await gitService.fileTree(String(args.repo), (args.path as string) || '')),
    });

    ctx.log('git-explorer 插件已激活，注册 5 个 git 工具');
  },
};
`;

const SCAFFOLD_CODE = `// 插件脚手架：复制本文件到 apps/server/src/plugins/<你的插件id>.ts，
// 在 apps/server/src/index.ts 中 registerBuiltin 注册即可。
// 已安装插件（.yzp）则只需 manifest.json + 编译后的 main 入口 JS。
import type { PluginManifest, PluginModule } from '@yan-zhi/core';

export const myPluginManifest: PluginManifest = {
  id: 'my-plugin',            // kebab-case，全局唯一
  name: '我的插件',
  version: '0.1.0',
  description: '一句话说明插件能力',
  // 可选权限：fs | shell | git | db | network | clipboard | desktop-input
  permissions: [],
  // 向 LLM 声明本插件注册的工具名（文档性，实际注册在 activate 里）
  contributes: {
    tools: ['my_tool_hello'],
  },
};

function textResult(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
}

export const myPluginModule: PluginModule = {
  activate: (ctx) => {
    // 1. 注册工具（LLM 可调用的执行体）
    ctx.registerTool({
      name: 'my_tool_hello',
      description: '示例工具：返回问候语',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', description: '要问候的名字' } },
        required: ['name'],
      },
      execute: async (args) => textResult({ hello: String(args.name) }),
    });

    // 2. 可选：挂后端 HTTP 路由（挂载在 /api/plugin/my-plugin 下的子路径）
    // ctx.registerBackendRoute((app) => {
    //   app.get('/ping', (_req: unknown, res: { json: (d: unknown) => void }) => res.json({ pong: true }));
    // });

    // 3. 可选：插件私有存储（按 plugin_id 持久化 KV）
    // await ctx.storage.set('lastRun', Date.now());
    // const last = await ctx.storage.get<number>('lastRun');

    // 4. 可选：事件（emit 发出，on 订阅；插件禁用时 dispose）
    // const off = ctx.on('some-event', (payload) => ctx.log('收到事件', payload));

    ctx.log('my-plugin 已激活');
  },
  deactivate: () => {
    // 清理非 Disposable 管理的资源（registerTool/registerBackendRoute 返回的句柄会自动 dispose）
  },
};
`;

const SCAFFOLD_README = `# yan-zhi 插件开发模板

## 两种形态
1. **内置插件**（源码随主程序）：把 main.ts 复制到 \`apps/server/src/plugins/<id>.ts\`，
   在 \`apps/server/src/index.ts\` 中 \`mgr.registerBuiltin(manifest, module)\` 注册。
2. **安装插件**（.yzp 包）：zip 包含 \`manifest.json\` + \`main\` 指定的入口 JS（CommonJS 或 ESM），
   在「插件管理」页安装。入口通过 \`module.exports\` / \`export\` 提供 \`{ activate, deactivate? }\`。

## PluginContext API（activate 注入）
- \`ctx.registerTool(def)\` — 注册 LLM 可调用工具，\`def.execute\` 返回 \`{ content: [{ type: 'text', text }] }\`
- \`ctx.registerBackendRoute(setup)\` — 挂后端路由，运行在 \`/api/plugin/<id>/*\`
- \`ctx.storage.get/set/delete\` — 按 plugin_id 持久化 KV
- \`ctx.adapter\` — 受权限过滤的平台能力（fs/shell/db 等，未声明的权限会被屏蔽）
- \`ctx.config\` — 插件配置（管理页「配置」编辑的 JSON）
- \`ctx.emit / ctx.on\` — 事件
- \`ctx.log\` — 日志

## 权限
manifest.permissions 声明后生效：fs / shell / git / db / network / clipboard / desktop-input。
desktop-input 允许控制本机鼠标键盘与截屏，属高危权限，启用时需用户确认。

## 参考实现
内置插件 git-explorer：注册工具 + 调用 service 的标准写法（可在插件管理页导出查看）。
`;

// === generated:computer-use:start（由 scripts/sync-plugin-templates.mjs 生成，勿手改） ===
const COMPUTER_USE_CODE = `// computer-use 内置插件：智能体操作本机（鼠标/键盘/窗口/截图）。
// 形态与 git-explorer 一致（manifest + 入口模块），默认 disabled 注册，需在插件管理页手动开启。
// 实现：Windows PowerShell(-EncodedCommand) + Win32 P/Invoke，零原生依赖；nut-js 适配器留待后续。
// 护栏：desktop-input 权限声明 / 10 分钟滚动窗口操作上限 / 危险组合键与命令黑名单 /
//       本应用自身窗口点击默认拒绝 / 全操作审计（plugin_storage.audit）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { getPluginManager } from '@yan-zhi/core';
import type { McpCallResult, PluginManifest, PluginModule } from '@yan-zhi/core';
import type { ShellAdapter } from '@yan-zhi/core';
import { createExecutionReceipt, validateAutomationScriptDraft, type ExecutionEvidence } from '@yan-zhi/shared';
import {
  buildPowerShellFileArgs,
  buildWindowsUiActionScript,
  buildWindowsUiTreeScript,
  parseUiActionOutput,
  uiTreeRevision,
  type UiNode,
  type UiTreeQuery,
} from './computer-ui.js';
// ★ 宿主能力一律走宿主桥（mode-pluginization）：直接 import '../db.js' 等会被
//   build-plugins.mjs 连带把宿主单例复制进插件包（插件进程出现第二个 SQLite 实例）。
import { db, pushPluginAudit, isWithinRoot, serverState, llmJson } from '../host-bridge.js';
import { isHostedNetworkProfile } from '../execution-profile.js';
import {
  OS_SETTINGS,
  SETTINGS_PAGES,
  SYSTEM_INFO_SCRIPT,
  buildMonitorListScript,
  findSetting,
  findSettingsPage,
  normalizeSettingValue,
  toRegExePath,
  backupFileName,
  buildOsSettingsReadScript,
  buildOsSettingsWriteScript,
  buildWmiBrightnessScript,
  buildOpenPageScript,
  parseSystemInfo,
  parseMonitorList,
  parseWriteResult,
  parseMonitorSetResult,
  parseSettingValue,
  clampPct,
  buildDdcSetScript,
  EFFECT_TEXT,
  BROADCAST_AREAS,
  BACKUP_KEEP,
  PS_HEAD,
  rgbFromAbgr,
  asArray,
} from './computer-use-system.js';
import {
  desktopCapabilityAvailable,
  desktopCapabilitySeen,
  callDesktopCapability,
} from './desktop-capability.js';
import {
  computerControlSessionId,
  pulseComputerControl,
  shouldShowComputerControl,
  stopComputerControl,
} from '../computer-control-bridge.js';
import { ComputerInputAdapter } from './computer-input-adapter.js';
import {
  ComputerControlCoordinator,
  ControlSessionError,
  actionRequiresConfirmation,
  assertObservationReferences,
  pickUniqueControlWindow,
  type ControlActionEffect,
  type ControlObservation,
  type ControlSession,
  type ControlWindow,
} from './computer-control-session.js';
import { ComputerControlAppPolicy } from './computer-control-policy.js';
import { VoiceControlController } from './computer-use-voice/controller.js';
import {
  buildVoiceActionResultPrompt,
  buildVoicePlanPrompt,
  normalizeVoiceMode,
  VoiceControlError,
  type VoiceUiNode,
} from './computer-use-voice/policy.js';
import { windowPointToPhysical } from './computer-input-adapter.js';
import {
  BackendError,
  ComputerActionTrace,
  createRouterFromConfig,
  type BackendActionKind,
  type BackendActionRequest,
  type BackendActionResult,
  type BackendObservation,
  type BackendWindowHandle,
  type ComputerBackendRouter,
  type NativeDelegate,
  type VerifyPredicate,
} from './computer-backends/index.js';

export const computerUseManifest: PluginManifest = {
  id: 'computer-use',
  name: '电脑使用',
  version: '0.3.0',
  category: '操作',
  description:
    '智能体可操作本机软件：鼠标点击、键盘输入/快捷键、窗口激活、截屏、启动应用（Windows 全量支持；macOS 基础支持需辅助功能权限）；系统体检与设置：读取整机硬件/显示/配色配置（只读，无需确认）、按白名单读写系统设置项（写入前自动备份注册表）、显示器亮度对比度调节；系统管理：安装/卸载应用、强制删除残留文件、注册表键清理（高危操作全部需用户确认后传 confirm:true 才执行）；会话化控制支持 native / Cua Driver 双后端（后台优先、结构化拒绝、验收三态与操作留痕），默认 native 且默认关闭，需手动开启',
  permissions: ['desktop-input', 'shell'],
  contributes: {
    tools: [
      'computer_screenshot',
      'computer_get_ui_tree',
      'computer_click_element',
      'computer_set_value',
      'computer_wait_for_element',
      'computer_mouse_click',
      'computer_mouse_move',
      'computer_mouse_drag',
      'computer_scroll',
      'computer_type',
      'computer_press_key',
      'computer_list_windows',
      'computer_activate_window',
      'computer_open_app',
      'computer_list_processes',
      'computer_list_installed_apps',
      'computer_system_info',
      'computer_os_settings',
      'computer_monitor_control',
      'computer_open_panel',
      'computer_uninstall_app',
      'computer_install_app',
      'computer_force_delete',
      'computer_registry_delete',
      'computer_control_start',
      'computer_control_observe',
      'computer_control_act',
      'computer_control_verify',
      'computer_control_handoff',
      'computer_control_end',
      'computer_control_app_approval',
      'computer_control_backend_status',
      'computer_control_record_start',
      'computer_control_record_stop',
      'computer_control_save_draft',
    ],
  },
  config: {
    type: 'object',
    properties: {
      maxOps: { type: 'number', description: '10 分钟窗口内最大输入操作次数', default: 200 },
      allowSelfWindowClick: { type: 'boolean', description: '允许操作本应用自身窗口（默认禁止）', default: false },
      backend: {
        type: 'string',
        enum: ['native', 'auto', 'cua-driver'],
        description:
          '执行后端。native=现有 PowerShell+UIA（默认，行为与之前一致）；auto=Cua Driver 可用则用、否则回退原生；cua-driver=只用 Cua，不可用直接报错',
        default: 'native',
      },
      backendSession: {
        type: 'string',
        description: 'Cua 会话标签，会显示在光标徽章上，默认 yanzhi',
        default: 'yanzhi',
      },
      sessionV2: {
        type: 'boolean',
        description: '启用会话化控制、黄色窗口边框和动作级审批；关闭时保留旧 computer_* 工具路径',
        default: true,
      },
      overlayPreview: {
        type: 'boolean',
        description: '控制时显示“AI 正在控制 / Esc 取消”状态提示；关闭只保留黄色窗口边框',
        default: true,
      },
      voiceAllowDrive: {
        type: 'boolean',
        description: '允许语音电脑操控切换到 Drive 前台真键鼠模式；默认关闭，必须显式开启',
        default: false,
      },
      voiceDefaultMode: {
        type: 'string',
        enum: ['guide', 'dry-run', 'background', 'drive'],
        description: '语音胶囊默认模式；指导/预演最安全，drive 仍需 voiceAllowDrive=true',
        default: 'guide',
      },
    },
  },
};

// ---------- 护栏状态（模块级） ----------
let opCount = 0;
let lastOpAt = 0;
let maxOps = 200;
let allowSelfWindowClick = false;
let screenshotsDirOverride = '';
/** 急停标志：Ctrl+Alt+Esc（桌面端 globalShortcut → POST /panic）触发后置位并禁用插件 */
let panicActive = false;
let residentInputAdapter: ComputerInputAdapter | null = null;
let activeControlSessions: ComputerControlCoordinator | null = null;
let activeVoiceControl: VoiceControlController | null = null;
/** 执行后端路由与操作轨迹（每次 activate 重建，deactivate 释放）。 */
let backendRouterInstance: ComputerBackendRouter | null = null;
let actionTraceInstance: ComputerActionTrace | null = null;
let controlExpiryTimer: ReturnType<typeof setInterval> | null = null;
const controlScreenshotFiles = new Map<string, Set<string>>();

function rememberControlScreenshot(sessionId: string, file: string): void {
  if (!sessionId || !file) return;
  let files = controlScreenshotFiles.get(sessionId);
  if (!files) {
    files = new Set();
    controlScreenshotFiles.set(sessionId, files);
  }
  files.add(file);
}

function cleanupControlScreenshots(sessionId?: string): void {
  const ids = sessionId ? [String(sessionId)] : [...controlScreenshotFiles.keys()];
  for (const id of ids) {
    for (const file of controlScreenshotFiles.get(id) || []) {
      try { fs.rmSync(file, { force: true }); } catch { /* best-effort cleanup */ }
    }
    controlScreenshotFiles.delete(id);
  }
}

const OP_WINDOW_MS = 10 * 60 * 1000;
const RESIDENT_INPUT_TOOLS = new Set([
  'computer_mouse_click',
  'computer_mouse_move',
  'computer_mouse_drag',
  'computer_scroll',
  'computer_type',
  'computer_press_key',
]);

function checkLimit(): void {
  if (panicActive) throw new Error('急停已触发（Ctrl+Alt+Esc），输入工具已冻结。请在「插件管理」页手动重新启用插件');
  const now = Date.now();
  if (now - lastOpAt > OP_WINDOW_MS) opCount = 0;
  if (opCount >= maxOps) {
    throw new Error(\`输入操作已达上限（\${maxOps} 次 / 10 分钟）。请稍后重试，或在插件配置中调整 maxOps 后重新启用插件。\`);
  }
}

function recordOp(): void {
  opCount++;
  lastOpAt = Date.now();
}

// 危险组合键与应用黑名单已抽到 cu-shared.ts —— remote-control 远控与电脑使用
// 必须共用同一份输入策略（聊天里按不得的键，远控面板同样按不得），见其头注释。
import { assertComboAllowed, assertAppAllowed } from './cu-shared.js';

/**
 * 工具文本结果。★ C5（2026-10-10）：新增可选 \`meta\` —— 产物类工具必须回传 \`_meta.path\`，
 * 否则走通用钩子 \`artifact:meta_path\`（\`artifact-hooks.ts:60\`）时**登记不进 \`conversation_file\`**
 * ⇒ **文件管理里永远看不到该产物**（静默、不报错）。
 * ★ 为什么直接加在这里而不是每个工具自己拼 \`_meta\`：本文件 17 处 \`textResult\` 共用同一出口，
 *   一处扩展即可，避免逐个调用点漏（本项目一贯判据：能收口就收口）。
 */
function textResult(data: unknown, meta?: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    ...(meta ? { _meta: meta } : {}),
  };
}

function textOut(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

function errResult(e: unknown) {
  return { content: [{ type: 'text' as const, text: String((e as Error)?.message || e) }], isError: true as const };
}

// ---------- 截图临时区与定期清理 ----------
// 截图统一落 <DATA_DIR>/screenshots（临时区）：流式期间 UI 经
// GET /api/plugin/computer-use/screenshots/:name 内嵌展示；任务结束后 UI 不再展示，
// 文件由清理器在 30 分钟后回收。模型要长期保留的截图（有工作目录的任务）在截图时
// 传 save_as 复制一份进工作目录，不受清理影响——「工具结果即用即弃，显式保存才留存」。
const SCREENSHOT_NAME_RE = /^screenshot-\\d+\\.png$/;
const SCREENSHOT_REAP_MS = 30 * 60 * 1000;
const SCREENSHOT_SCAN_MS = 5 * 60 * 1000;
let reapTimer: ReturnType<typeof setInterval> | null = null;

function screenshotsDir(): string {
  if (screenshotsDirOverride) return screenshotsDirOverride;
  return process.env.DATA_DIR
    ? path.join(process.env.DATA_DIR, 'screenshots')
    : path.resolve('screenshots');
}

/** 清理临时区中过期的截图（只删自己命名规则的文件，别的文件一律不碰） */
function reapOldScreenshots(): void {
  try {
    const dir = screenshotsDir();
    if (!fs.existsSync(dir)) return;
    const now = Date.now();
    for (const name of fs.readdirSync(dir)) {
      if (!SCREENSHOT_NAME_RE.test(name)) continue;
      const file = path.join(dir, name);
      try {
        const st = fs.statSync(file);
        if (st.isFile() && now - st.mtimeMs > SCREENSHOT_REAP_MS) fs.rmSync(file, { force: true });
      } catch { /* 单个文件失败不影响其余 */ }
    }
  } catch { /* 清理失败静默，不影响主流程 */ }
}

// ---------- PowerShell 执行层 ----------
/** 公共头 + Win32 P/Invoke 类型（每次操作独立进程，需重复注入） */
// ★ DPI 感知开关（默认关，零回归）：修复「副屏/非100%缩放下鼠标点不准、桌下角/托盘点不到」。
// 根因：本插件每条注入脚本都是一个独立 PowerShell 进程，默认被系统按主屏 DPI 虚拟化，
//   于是 SetCursorPos / CopyFromScreen / GetWindowRect 都在「虚拟化坐标系」里跑；
//   多屏不同缩放时副屏坐标错映射、越靠边角偏差越大（同仓库 remote-control 的 C# 代理
//   remote-control-agent.ts:215 与读屏侧 computer-use-system.ts:431 都已做 DPI 感知，唯独此处没做）。
// 打开(YZ_CU_DPI_AWARE=1)后：注入前先申请 Per-Monitor-V2（失败回退 system-aware），
//   截图与点击统一到物理像素系。须真机探针验证后再默认开（见方案 §6）。
const CU_DPI_AWARE = process.env.YZ_CU_DPI_AWARE === '1';

/**
 * DPI 感知前置（导出以便单测锁死「默认关=空串」零回归）。
 * enabled=false → 空串（与现网逐字节一致）；true → 申请 Per-Monitor(2)、回退 system-aware(1)。
 * 必须在任何 GetSystemMetrics / CopyFromScreen / VirtualScreen 读取之前执行，故置于脚本最顶部。
 * 取值与读屏侧 computer-use-system.ts:431 同 API 同值，确保 system_info 与截图/点击坐标系一致。
 */
export function buildDpiPreamble(enabled: boolean): string {
  return enabled ? \`Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class YZDPInj {
  [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int value);
  [DllImport("user32.dll")] public static extern uint GetDpiForSystem();
  public static void Ensure() {
    try { SetProcessDpiAwareness(2); } catch { }
    if (GetDpiForSystem() == 96) { try { SetProcessDpiAwareness(1); } catch { } }
  }
}
'@
[YZDPInj]::Ensure() | Out-Null\` : '';
}

const CU_DPI_PRE = buildDpiPreamble(CU_DPI_AWARE);

const TAB = String.fromCharCode(9);

/**
 * 解析 \`display="list"\` 脚本输出（导出以便单测）。
 * 形如：\`LIST\\t2\\n1\\t\\\\.\\DISPLAY1\\t0\\t0\\t1920\\t1080\\tprimary\\t96\\n...\`。
 * 首行非 LIST → 返回 null（调用方据此报枚举失败）。
 */
export function parseDisplayListOutput(raw: string): Array<{ index: number; device: string; originX: number; originY: number; width: number; height: number; primary: boolean; dpi: number }> | null {
  const out = String(raw || '').replace(/^﻿/, '').trim();
  const lines = out.split('\\n').filter(Boolean);
  const head = (lines[0] || '').split(TAB);
  if (head[0] !== 'LIST') return null;
  return lines.slice(1).map((ln) => {
    const c = ln.split(TAB);
    return { index: Number(c[0]), device: c[1], originX: Number(c[2]), originY: Number(c[3]), width: Number(c[4]), height: Number(c[5]), primary: c[6] === 'primary', dpi: Number(c[7]) };
  });
}

/**
 * 解析单屏截图脚本输出（导出以便单测）。
 * \`OK\\tx\\ty\\tw\\th\\tdev\\tdpi\` → ok；\`NOPE\\t<count>\` → out_of_range；其余 → parse_error。
 */
export function parseDisplayCaptureOutput(raw: string):
  | { kind: 'ok'; x: number; y: number; w: number; h: number; dev: string; dpi: number }
  | { kind: 'out_of_range'; count: number }
  | { kind: 'parse_error' } {
  const out = String(raw || '').replace(/^﻿/, '').trim();
  const parts = out.split(TAB);
  if (parts[0] === 'NOPE') return { kind: 'out_of_range', count: Number(parts[1]) };
  if (parts[0] === 'OK') {
    const [, x, y, w, h, dev, dpi] = parts;
    return { kind: 'ok', x: Number(x), y: Number(y), w: Number(w), h: Number(h), dev, dpi: Number(dpi) };
  }
  return { kind: 'parse_error' };
}

/**
 * §5.3 像素坐标「新鲜度」守卫（默认关，env \`YZ_CU_PIXEL_FRESH_MS\` 给窗口毫秒数）。
 *
 * 设计口径（已与用户澄清）：它**不是**「一步一截图/限制模型轮次」——同一次决策里从同一张
 * 截图批量吐 N 个动作完全合法（它们都贴着同一个 lastScreenshotAt，全部落在窗口内，表单一次填完没问题）。
 * 它只给「纯像素兜底通道」一个**滞后提示**：当一次坐标点击距离最近一次截屏已超过阈值，
 * 说明这组像素坐标很可能来自「旧帧」，UI 若已变就会点错 → 在结果里附提示引导重观察。
 *
 * 纯函数、零副作用，便于单测。windowMs<=0 表示功能关闭 → 永远 null（零回归）。
 */
export function pixelFreshnessHint(nowMs: number, lastCaptureMs: number, windowMs: number): string | null {
  if (!(windowMs > 0) || !(lastCaptureMs > 0)) return null;
  const age = nowMs - lastCaptureMs;
  if (!Number.isFinite(age) || age <= windowMs) return null;
  const sec = Math.round(age / 1000);
  return \`像素坐标疑似来自 \${sec}s 前的旧截屏（已超过 \${Math.round(windowMs / 1000)}s 新鲜度窗口），若界面已变化请重新截图或用 UIA 元素寻址后再点击\`;
}

/** 像素新鲜度窗口（ms）；<=0 = 关闭。默认关，零回归。 */
const CU_PIXEL_FRESH_MS = (() => {
  const v = Number(process.env.YZ_CU_PIXEL_FRESH_MS);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
})();
/** 最近一次截屏产图时刻（模块级；同会话多次操作共享） */
let lastScreenshotAt = 0;

const PS_BASE = \`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
\${CU_DPI_PRE}
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class CU {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder t, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }
  [StructLayout(LayoutKind.Sequential)] public struct CUPOINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out CUPOINT p);
  public static string Here(){ CUPOINT cp; GetCursorPos(out cp); return cp.X.ToString() + (char)9 + cp.Y.ToString(); }
  public static string ListWindows() {
    var sb = new StringBuilder();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      if (t.Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      RECT r; GetWindowRect(h, out r);
      if (r.R - r.L <= 0 || r.B - r.T <= 0) return true;
      sb.Append(pid).Append('\\\\t').Append(t).Append('\\\\t').Append(r.L).Append(',').Append(r.T).Append(',').Append(r.R).Append(',').Append(r.B).Append('\\\\n');
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }
  public static string ListWindowsAll() {
    var sb = new StringBuilder();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      uint pid; GetWindowThreadProcessId(h, out pid);
      RECT r; GetWindowRect(h, out r);
      if (r.R - r.L <= 0 || r.B - r.T <= 0) return true;
      sb.Append(pid).Append('\\\\t').Append(t).Append('\\\\t').Append(r.L).Append(',').Append(r.T).Append(',').Append(r.R).Append(',').Append(r.B).Append('\\\\n');
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }
  public static string RectAt(int x, int y) {
    string found = "";
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      RECT r; GetWindowRect(h, out r);
      if (x >= r.L && x < r.R && y >= r.T && y < r.B) {
        var t = new StringBuilder(512); GetWindowText(h, t, 512);
        uint pid; GetWindowThreadProcessId(h, out pid);
        found = pid + "\\\\t" + t;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static bool ActivateByTitle(string title) {
    bool ok = false;
    EnumWindows((h, l) => {
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      if (t.ToString().IndexOf(title, StringComparison.OrdinalIgnoreCase) >= 0 && IsWindowVisible(h)) {
        ShowWindow(h, 9); SetForegroundWindow(h); ok = true; return false;
      }
      return true;
    }, IntPtr.Zero);
    return ok;
  }
  public static bool ActivateByPid(uint pid) {
    bool ok = false;
    EnumWindows((h, l) => {
      uint wp; GetWindowThreadProcessId(h, out wp);
      if (wp == pid && IsWindowVisible(h)) {
        ShowWindow(h, 9); SetForegroundWindow(h); ok = true; return false;
      }
      return true;
    }, IntPtr.Zero);
    return ok;
  }
  // 按标题关键字定位窗口并返回 pid\\\\t标题\\\\tL,T,R,B（屏幕坐标）。找不到返回空串。
  // 顺带把窗口还原到前台（最小化状态下 GetWindowRect 拿到的是 -32000 之类的离屏坐标），
  // 否则按一个错误矩形去 CopyFromScreen 只会截到一片黑。
  public static string FindByTitle(string title) {
    string found = "";
    EnumWindows((h, l) => {
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      if (t.Length == 0) return true;
      if (t.ToString().IndexOf(title, StringComparison.OrdinalIgnoreCase) < 0) return true;
      if (!IsWindowVisible(h)) return true;
      ShowWindow(h, 9); SetForegroundWindow(h);
      uint pid; GetWindowThreadProcessId(h, out pid);
      RECT r; GetWindowRect(h, out r);
      if (r.R - r.L <= 0 || r.B - r.T <= 0) return true;
      found = pid + "\\\\t" + t + "\\\\t" + r.L + "," + r.T + "," + r.R + "," + r.B;
      return false;
    }, IntPtr.Zero);
    return found;
  }
}
'@\`;

/** 文本参数统一走 base64 传输，规避 shell:true 拼参引号/注入问题 */
function b64Arg(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64');
}

function numArg(v: unknown, name: string): number {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(\`参数 \${name} 必须是数字\`);
  return Math.round(n);
}

async function ps(
  shell: ShellAdapter,
  script: string,
  timeout = 20000,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    throw new Error('computer-use 插件当前支持 Windows / macOS');
  }
  if (process.platform !== 'win32') {
    // macOS 不走 PowerShell（此函数在 mac 分支不会被调用），防御性返回
    throw new Error('ps() 仅用于 Windows');
  }
  // Windows 下 shell 适配器经 cmd.exe 拼接整条命令行（上限 8191 字符），
  // -EncodedCommand 的 base64 还会把脚本再膨胀 1.33 倍，脚本稍长即报
  // "The command line is too long"。改为写临时 .ps1 用 -File 执行，命令行只剩一个短路径。
  const file = path.join(os.tmpdir(), \`yz-cu-\${Date.now()}-\${Math.random().toString(36).slice(2, 8)}.ps1\`);
  // 带 UTF-8 BOM 写入：Windows PowerShell 5.1 对无 BOM 文件按 ANSI 解析，中文会乱码。
  // 并前置声明输出编码：PS 5.1 管道输出默认 OEM 码页（GBK），中文标题/名称会变成乱码
  const PREAMBLE = 'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}\\n';
  fs.writeFileSync(file, '\\uFEFF' + PREAMBLE + script, 'utf8');
  try {
    return await shell.exec(
      'powershell.exe',
      buildPowerShellFileArgs(file),
      { timeout },
    );
  } finally {
    try { fs.unlinkSync(file); } catch { /* 清理失败不影响结果 */ }
  }
}

// ---------- macOS 执行层（osascript / screencapture / open，需系统授予辅助功能权限） ----------
const MAC = process.platform === 'darwin';

async function osa(shell: ShellAdapter, script: string, timeout = 15000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const r = await shell.exec('osascript', ['-e', script], { timeout });
  if (r.exitCode !== 0 && /assistive|accessib|not allowed/i.test(r.stderr)) {
    throw new Error(\`macOS 辅助功能权限未授予：系统设置 → 隐私与安全性 → 辅助功能，允许本应用后重试\`);
  }
  return r;
}

function osaStr(s: string): string {
  return s.replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');
}

const MAC_KEYCODE: Record<string, number> = {
  enter: 36, return: 36, tab: 48, esc: 53, escape: 53, space: 49,
  backspace: 51, delete: 51, forwarddelete: 117,
  home: 115, end: 119, pageup: 116, pagedown: 121,
  up: 126, down: 125, left: 123, right: 124,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97,
  f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
};

/** mac 组合键 → AppleScript（ctrl 直觉映射为 command） */
function buildMacKeyScript(keys: string[]): string {
  const MODS: Record<string, string> = { ctrl: 'command down', control: 'command down', alt: 'option down', shift: 'shift down' };
  const mods: string[] = [];
  let action = '';
  for (const raw of keys) {
    const k = raw.trim().toLowerCase();
    if (!k) continue;
    if (MODS[k]) { mods.push(MODS[k]); continue; }
    if (action) throw new Error('macOS 一次只支持一个主键');
    if (MAC_KEYCODE[k] != null) action = \`key code \${MAC_KEYCODE[k]}\`;
    else if (k.length === 1) action = \`keystroke "\${osaStr(k)}"\`;
    else throw new Error(\`不支持的按键: \${raw}\`);
  }
  if (!action) throw new Error('keys 不能为空');
  return \`tell application "System Events" to \${action}\${mods.length ? \` using {\${mods.join(', ')}}\` : ''}\`;
}

/** 本应用自身进程名列表（用于自窗点击拒绝） */
function selfProcNames(): string[] {
  const names = new Set<string>(['yan-zhi', 'yanzhi', '言智', 'electron', 'node']);
  try {
    names.add(path.basename(process.execPath, '.exe').toLowerCase());
  } catch {
    /* ignore */
  }
  return Array.from(names);
}

function clickScript(x: number, y: number, button: 'left' | 'right' | 'middle', double: boolean): string {
  const down = button === 'right' ? 0x0008 : button === 'middle' ? 0x0020 : 0x0002;
  const up = button === 'right' ? 0x0010 : button === 'middle' ? 0x0040 : 0x0004;
  const clicks = double ? 2 : 1;
  const press = Array.from({ length: clicks })
    .map(() => \`[CU]::mouse_event(\${down},0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 40; [CU]::mouse_event(\${up},0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60;\`)
    .join('\\n');
  return \`\${PS_BASE}
$selfNames = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${b64Arg(JSON.stringify(selfProcNames()))}')) | ConvertFrom-Json
$allowSelf = \${allowSelfWindowClick ? '$true' : '$false'}
$hit = [CU]::RectAt(\${x}, \${y})
if ($hit) {
  $parts = $hit -split ([string][char]9), 2
  $pname = ''
  try { $pname = (Get-Process -Id $parts[0] -ErrorAction Stop).ProcessName } catch {}
  if (-not $allowSelf) {
    if ($selfNames -contains $pname -or $parts[1] -match '言智|yan-zhi|yanzhi') {
      Write-Output ('BLOCKED' + [string][char]9 + $parts[1])
      exit 2
    }
  }
}
[CU]::SetCursorPos(\${x}, \${y}) | Out-Null
Start-Sleep -Milliseconds 80
\${press}
Write-Output ('OK' + [string][char]9 + [CU]::Here())\`;
}

export const computerUseModule: PluginModule = {
  activate: (ctx) => {
    const cfg = (ctx.config || {}) as Record<string, unknown>;
    panicActive = false;
    maxOps = Number(cfg.maxOps) || 200;
    allowSelfWindowClick = !!cfg.allowSelfWindowClick;
    const sessionV2 = cfg.sessionV2 !== false;
    const overlayPreview = cfg.overlayPreview !== false;
    const voiceAllowDrive = cfg.voiceAllowDrive === true;
    const configuredVoiceMode = String(cfg.voiceDefaultMode || 'guide').trim().toLowerCase();
    const voiceDefaultMode = configuredVoiceMode === 'guide'
      || configuredVoiceMode === 'dry-run'
      || configuredVoiceMode === 'background'
      || (configuredVoiceMode === 'drive' && voiceAllowDrive)
      ? configuredVoiceMode
      : 'guide';
    screenshotsDirOverride = String(cfg.screenshotDir || '');
    const hostedDeployment = isHostedNetworkProfile();
    const configuredLocalExecution = !hostedDeployment && cfg.localExecution === true;
    const controlSessions = new ComputerControlCoordinator({
      idleTimeoutMs: 2 * 60 * 1000,
      onExpire: (session) => cleanupControlScreenshots(session.id),
    });
    activeControlSessions = controlSessions;
    let voiceController: VoiceControlController | null = null;
    if (controlExpiryTimer) clearInterval(controlExpiryTimer);
    controlExpiryTimer = setInterval(() => controlSessions.expire(), 15_000);
    controlExpiryTimer.unref?.();
    let controlPolicyPromise: Promise<ComputerControlAppPolicy> | null = null;
    const rawToolDefs = new Map<string, { name: string; execute: (args: any, ctx: any) => Promise<McpCallResult> }>();

    // ===== 执行后端（native / Cua Driver）=====
    // 控制面（会话、授权、审批、急停、审计）不变，只在这里挂一层执行后端路由。
    const actionTrace = new ComputerActionTrace({ maxEntries: 300 });
    /** 会话最近一次后端快照：坐标与元素 token 只对它有效。 */
    const backendObservations = new Map<string, BackendObservation>();
    const backendHandles = new Map<string, BackendWindowHandle>();
    const nativeDelegate: NativeDelegate = {
      listWindows: async (query) => listControlWindows({
        page: Number(query.page) || 1,
        pageSize: Number(query.pageSize) || 100,
        processName: query.processName ? String(query.processName) : '',
      }),
      screenshot: async (handle) => {
        const data = parseToolResult(await executeRawTool('computer_screenshot', {
          window: handle.window.title,
        }, {}));
        if (!data?.file) return null;
        return {
          file: String(data.file),
          width: Number(data.width) || 0,
          height: Number(data.height) || 0,
        };
      },
      uiTree: async (handle, options) => {
        const data = parseToolResult(await executeRawTool('computer_get_ui_tree', {
          pid: handle.window.pid,
          window: handle.window.title,
          maxDepth: Number(options.maxDepth) || 8,
          maxNodes: Number(options.maxNodes) || 500,
        }, {}));
        return {
          revision: String(data?.revision || ''),
          nodes: Array.isArray(data?.nodes) ? data.nodes as UiNode[] : [],
        };
      },
      act: async (request) => runNativeBackendAction(request),
      processRunning: async (query) => {
        if (query.pid != null) {
          try {
            process.kill(Number(query.pid), 0);
            return true;
          } catch {
            return false;
          }
        }
        // 名称探测不走 nameFilter 拼接，避免把外部字符串塞进 PowerShell 命令行。
        const data = parseToolResult(await executeRawTool('computer_list_processes', { limit: 500 }, {}));
        const needle = String(query.name || '').toLowerCase();
        return (Array.isArray(data?.processes) ? data.processes : []).some((item: any) => (
          String(item?.name || '').toLowerCase().includes(needle)
          || String(item?.exePath || '').toLowerCase().includes(needle)
        ));
      },
    };
    const backendRouter = createRouterFromConfig(
      { backend: cfg.backend, backendSession: cfg.backendSession },
      nativeDelegate,
      (message) => ctx.log(message),
    );
    backendRouterInstance = backendRouter;
    actionTraceInstance = actionTrace;
    ctx.log(\`[computer-use] backend choice=\${backendRouter.choice}\`);
    ctx.log(
      \`[computer-use] execution routing configuredLocal=\${configuredLocalExecution} envLocal=\${process.env.YZ_DESKTOP_LOCAL_EXECUTION === '1'} platform=\${process.platform}\`,
    );

    // 轻量壳/远程桌面在线时，所有 computer_* 工具必须回到用户本机执行。
    // 不能因为后端恰好也是 Windows 就“看起来能用”——那会操作错误机器的键鼠。
    const rawRegisterTool = ctx.registerTool.bind(ctx);
    ctx.registerTool = (def) => {
      rawToolDefs.set(def.name, def as any);
      return rawRegisterTool({
        ...def,
        execute: async (args, toolCtx) => {
        const userId = String(toolCtx?.userId || 'guest');
        const hostedExecution = hostedDeployment || isHostedNetworkProfile(toolCtx?.executionProfile);
        const sessionId = computerControlSessionId({
          userId,
          conversationId: toolCtx?.conversationId,
          taskId: toolCtx?.taskId,
        });
        const showControl = shouldShowComputerControl(def.name);
        const xy = Number(args?.x);
        const yy = Number(args?.y);
        const controlCursor = Number.isFinite(xy) && Number.isFinite(yy) ? { x: xy, y: yy } : undefined;
        const controlPaused = def.name === 'computer_control_handoff'
          ? String(args?.action || '') === 'take'
          : undefined;
        if (showControl) {
          await pulseComputerControl({
            sessionId,
            toolName: def.name,
            phase: 'before',
            preview: overlayPreview,
            cursor: controlCursor,
            click: def.name === 'computer_mouse_click',
            paused: controlPaused,
          });
        }
        try {
          if (desktopCapabilityAvailable(userId, 'computer')) {
            return await callDesktopCapability('computer', def.name, args, {
              userId,
              conversationId: toolCtx?.conversationId,
              workspaceDir: toolCtx?.workspaceDir,
              timeoutMs: def.name === 'computer_screenshot' ? 60_000 : 45_000,
            });
          }
          // 一旦该用户连接过轻量壳，掉线后只报错，绝不回落到后端机器。
          // 完整桌面包由主进程显式标记为“本地执行”，从没接能力桥，继续沿用原执行器。
          const localDesktop = !hostedExecution
            && (configuredLocalExecution || process.env.YZ_DESKTOP_LOCAL_EXECUTION === '1');
          const explicitHeadless = !hostedExecution
            && process.env.YZ_ALLOW_BACKEND_COMPUTER_USE === '1';
          if (hostedExecution || desktopCapabilitySeen(userId) || (!localDesktop && !explicitHeadless)) {
            return errResult(new Error(
              '本机执行端未连接：电脑使用工具必须在轻量壳/桌面端执行。'
              + '请确认壳已启动并连到当前后端',
            ));
          }
          if (sessionV2 && RESIDENT_INPUT_TOOLS.has(def.name)) {
            return runResidentInputTool(def.name, args);
          }
          return await def.execute(args, toolCtx);
        } finally {
          if (showControl) {
            await pulseComputerControl({
              sessionId,
              toolName: def.name,
              phase: 'after',
              preview: overlayPreview,
              cursor: controlCursor,
              click: def.name === 'computer_mouse_click',
              paused: controlPaused,
            });
          }
        }
        },
      });
    };

    // 截图临时区清理器：启用即扫一次，之后每 5 分钟扫一次（模块级单例定时器，防止重复启用叠加）
    reapOldScreenshots();
    if (!reapTimer) {
      reapTimer = setInterval(reapOldScreenshots, SCREENSHOT_SCAN_MS);
      if (typeof reapTimer.unref === 'function') reapTimer.unref();
    }

    // 后端路由：/api/plugin/computer-use 下的子路径
    // POST /panic —— 急停入口（桌面端 globalShortcut Ctrl+Alt+Esc 调用）：冻结输入工具并禁用插件（恢复=手动重新启用）
    // GET  /audit —— 操作审计记录（插件页「记录」按钮）
    ctx.registerBackendRoute((raw) => {
      const r = raw as {
        post: (p: string, h: (req: unknown, res: { json: (d: unknown) => void }) => void) => void;
        get: (p: string, h: (req: unknown, res: { json: (d: unknown) => void }) => void) => void;
      };
      r.post('/panic', (_req, res) => {
        if (getPluginManager().get('computer-use')?.state !== 'enabled') {
          res.json({ error: 'computer-use 插件未启用，无需急停' });
          return;
        }
        panicActive = true;
        void voiceController?.stop();
        void stopComputerControl('*');
        ctx.log('!!! 急停触发（Ctrl+Alt+Esc）：输入工具已冻结，插件即将禁用');
        void getPluginManager()
          .disable('computer-use')
          .catch(() => undefined);
        res.json({ data: { ok: true, message: '急停已生效，computer-use 插件已禁用（可在插件管理页重新启用）' } });
      });
      r.get('/control-apps', async (req, res) => {
        try {
          const deviceId = String((req as { query?: Record<string, unknown> })?.query?.deviceId || 'local');
          const policy = await getControlPolicy();
          res.json({ data: { deviceId, apps: policy.list(deviceId) } });
        } catch (e) {
          res.json({ error: (e as Error).message });
        }
      });
      r.post('/control-apps', async (req, res) => {
        try {
          const body = (req as { body?: Record<string, unknown> })?.body || {};
          const action = String(body.action || '');
          const deviceId = String(body.deviceId || 'local');
          const appId = String(body.appId || '').trim();
          const displayName = String(body.displayName || appId);
          if (!appId) throw new Error('appId 必填');
          const policy = await getControlPolicy();
          if (action === 'allow') {
            const grant = policy.approve(deviceId, appId, displayName);
            await saveControlPolicy(policy);
            res.json({ data: { ok: true, grant } });
            return;
          }
          if (action === 'revoke') {
            const revoked = policy.revoke(deviceId, appId);
            await saveControlPolicy(policy);
            res.json({ data: { ok: true, revoked } });
            return;
          }
          throw new Error('action 必须是 allow 或 revoke');
        } catch (e) {
          res.json({ error: (e as Error).message });
        }
      });
      r.get('/control-status', (_req, res) => {
        res.json({ data: { sessions: activeControlSessions?.activeSessions() || [] } });
      });
      r.get('/voice/status', (req, res) => {
        if (getPluginManager().get('computer-use')?.state !== 'enabled') {
          res.json({ error: '请先在插件管理中启用「电脑使用」' });
          return;
        }
        const user = (req as { user?: { userId?: string } }).user;
        res.json({
          data: {
            enabled: sessionV2 && !panicActive,
            active: voiceController?.status(user?.userId || 'guest') || null,
            allowDrive: voiceAllowDrive,
            defaultMode: voiceDefaultMode,
          },
        });
      });
      r.post('/voice/start', async (req, res) => {
        try {
          if (getPluginManager().get('computer-use')?.state !== 'enabled') {
            throw new Error('请先在插件管理中启用「电脑使用」');
          }
          if (!sessionV2) throw new Error('电脑控制会话 v2 已关闭');
          if (panicActive) throw new Error('急停已触发，请重新启用「电脑使用」后再试');
          if (!voiceController) throw new Error('语音电脑操控尚未就绪');
          const body = (req as { body?: Record<string, unknown>; user?: { userId?: string } }).body || {};
          const user = (req as { user?: { userId?: string } }).user;
          const rawMode = body.mode == null ? voiceDefaultMode : String(body.mode);
          const requestedMode = normalizeVoiceMode(rawMode);
          if (requestedMode === 'drive' && !voiceAllowDrive) {
            throw new Error('Drive 模式未启用；请先在「电脑使用」插件配置中设置 voiceAllowDrive=true');
          }
          const task = await voiceController.start({
            taskId: body.taskId == null ? undefined : String(body.taskId),
            userId: user?.userId || 'guest',
            transcript: String(body.transcript || ''),
            mode: requestedMode || rawMode,
            deviceId: body.deviceId == null ? 'local' : String(body.deviceId),
            target: body.target && typeof body.target === 'object'
              ? body.target as { pid?: number; title?: string }
              : undefined,
          });
          res.json({ data: task });
        } catch (e) {
          res.json({ error: (e as Error).message });
        }
      });
      r.post('/voice/stop', async (req, res) => {
        try {
          const body = (req as { body?: Record<string, unknown> }).body || {};
          const user = (req as { user?: { userId?: string } }).user;
          const result = await voiceController?.stop(
            body.taskId == null ? undefined : String(body.taskId),
            false,
            user?.userId || 'guest',
          );
          res.json({ data: result || { ok: true, stopped: false } });
        } catch (e) {
          res.json({ error: (e as Error).message });
        }
      });
      r.post('/voice/confirm', (req, res) => {
        try {
          if (!voiceController) throw new Error('语音电脑操控尚未就绪');
          const body = (req as { body?: Record<string, unknown> }).body || {};
          const user = (req as { user?: { userId?: string } }).user;
          const result = voiceController.confirm(
            String(body.taskId || ''),
            String(body.confirmationId || ''),
            body.approve === true,
            user?.userId || 'guest',
          );
          res.json({ data: result });
        } catch (e) {
          res.json({ error: (e as Error).message });
        }
      });
      r.post('/voice/save-draft', async (req, res) => {
        try {
          if (!voiceController) throw new Error('语音电脑操控尚未就绪');
          const body = (req as { body?: Record<string, unknown> }).body || {};
          const user = (req as { user?: { userId?: string } }).user;
          const result = await voiceController.saveDraft(
            String(body.taskId || ''),
            user?.userId || 'guest',
            body.name == null ? undefined : String(body.name),
            body.description == null ? undefined : String(body.description),
          );
          res.json({ data: result });
        } catch (e) {
          res.json({ error: (e as Error).message });
        }
      });
      r.post('/control-end', async (req, res) => {
        try {
          const conversationId = String((req as { body?: Record<string, unknown> })?.body?.conversationId || '');
          const ended = endAllComputerControlSessions(conversationId || undefined);
          res.json({ data: { ok: true, ended } });
        } catch (e) {
          res.json({ error: (e as Error).message });
        }
      });
      r.post('/control-handoff', (req, res) => {
        try {
          const sessionId = String((req as { body?: Record<string, unknown> })?.body?.sessionId || '');
          if (!sessionId) throw new Error('sessionId 必填');
          const session = activeControlSessions?.beginHandoff(sessionId);
          res.json({ data: { ok: true, session } });
        } catch (e) {
          res.json({ error: (e as Error).message });
        }
      });
      r.get('/audit', (_req, res) => {
        // 未启用时明确拒绝（路由禁用后仍挂载），历史记录仍在 plugin_storage，重新启用即可查看
        if (getPluginManager().get('computer-use')?.state !== 'enabled') {
          res.json({ error: 'computer-use 插件未启用，启用后可查看操作记录' });
          return;
        }
        try {
          const row = db
            .prepare("SELECT value FROM plugin_storage WHERE plugin_id = 'computer-use' AND key = 'audit'")
            .get() as { value: string | null } | undefined;
          const ops = row?.value ? (JSON.parse(row.value) as unknown[]) : [];
          res.json({ data: { panic: panicActive, ops } });
        } catch (e) {
          res.json({ error: (e as Error).message });
        }
      });
      // 截图临时区访问：GET /screenshots/:name —— 流式期间 UI 内嵌展示截图用。
      // 文件名白名单 + 解析后必须仍在临时区内（防路径穿越）；本地模式无 token 放行
      // （与 /api/plugin-assets 一致，<img> 可直接引用）；no-store 避免展示已回收文件的缓存。
      r.get('/screenshots/:name', (req, res) => {
        const name = String((req as { params?: Record<string, string> }).params?.name || '');
        if (!SCREENSHOT_NAME_RE.test(name)) {
          (res as unknown as { status: (n: number) => { json: (d: unknown) => void } }).status(400).json({ error: '非法文件名' });
          return;
        }
        const dir = screenshotsDir();
        const file = path.join(dir, name);
        if (!isWithinRoot(file, dir) || !fs.existsSync(file)) {
          (res as unknown as { status: (n: number) => { json: (d: unknown) => void } }).status(404).json({ error: '截图不存在或已清理' });
          return;
        }
        (res as unknown as {
          setHeader: (k: string, v: string) => void;
          sendFile: (p: string) => void;
        }).setHeader('Content-Type', 'image/png');
        (res as unknown as { setHeader: (k: string, v: string) => void; sendFile: (p: string) => void }).setHeader('Cache-Control', 'no-store');
        (res as unknown as { setHeader: (k: string, v: string) => void; sendFile: (p: string) => void }).sendFile(file);
      });
    });

    /** 统一操作入口：护栏检查 → 执行 → 计数 → 审计 */
    const runOp = async (
      op: string,
      fn: () => Promise<McpCallResult>,
      auditDetail: Record<string, unknown>,
    ): Promise<McpCallResult> => {
      try {
        checkLimit();
        const result = await fn();
        recordOp();
        try {
          await pushPluginAudit(ctx.storage, { t: Date.now(), op, detail: auditDetail });
        } catch {
          /* 审计失败不阻断操作 */
        }
        return result;
      } catch (e) {
        return errResult(e);
      }
    };

    /** 常驻输入通道：键鼠/文本动作不再逐次启动 PowerShell。 */
    async function runResidentInputTool(
      toolName: string,
      args: Record<string, unknown>,
    ): Promise<McpCallResult> {
      checkLimit();
      const startedAt = Date.now();
      residentInputAdapter ||= new ComputerInputAdapter();
      try {
        switch (toolName) {
          case 'computer_mouse_click':
            await residentInputAdapter.click({
              x: Number(args.x),
              y: Number(args.y),
              button: ['left', 'right', 'middle'].includes(String(args.button))
                ? String(args.button) as 'left' | 'right' | 'middle'
                : 'left',
              double: !!args.double,
            });
            break;
          case 'computer_mouse_move':
            await residentInputAdapter.move({ x: Number(args.x), y: Number(args.y) });
            break;
          case 'computer_mouse_drag':
            await residentInputAdapter.drag({
              fromX: Number(args.fromX),
              fromY: Number(args.fromY),
              toX: Number(args.toX),
              toY: Number(args.toY),
            });
            break;
          case 'computer_scroll': {
            const notches = Math.max(1, Math.min(30, Math.floor(Number(args.notches) || 3)));
            const direction = String(args.direction || 'down').toLowerCase() === 'up' ? 1 : -1;
            await residentInputAdapter.scroll({
              x: Number(args.x),
              y: Number(args.y),
              deltaY: direction * notches * 120,
            });
            break;
          }
          case 'computer_type':
            await residentInputAdapter.typeText(String(args.text || ''));
            break;
          case 'computer_press_key': {
            const keys = Array.isArray(args.keys) ? args.keys.map(String) : [];
            await residentInputAdapter.pressKey(keys);
            break;
          }
          default:
            throw new Error(\`未接入常驻输入通道: \${toolName}\`);
        }
        recordOp();
        await pushPluginAudit(ctx.storage, {
          t: Date.now(),
          target: 'desktop',
          action: toolName,
          ok: true,
          detail: { transport: 'resident-agent' },
        });
        const receipt = createExecutionReceipt({
          target: 'desktop',
          action: toolName,
          ok: true,
          startedAt,
          evidence: [{ kind: 'note', summary: \`常驻输入通道 \${toolName}\` }],
        });
        return textResult({ ok: true, receipt }, { executionReceipt: receipt });
      } catch (err) {
        void residentInputAdapter?.restart().catch(() => undefined);
        await pushPluginAudit(ctx.storage, {
          t: Date.now(),
          target: 'desktop',
          action: toolName,
          ok: false,
          detail: { transport: 'resident-agent', error: String((err as Error)?.message || err) },
        }).catch(() => undefined);
        throw err;
      }
    }

    async function executeRawTool(
      name: string,
      args: Record<string, unknown>,
      toolCtx: Record<string, unknown>,
    ): Promise<McpCallResult> {
      const def = rawToolDefs.get(name);
      if (!def) throw new Error(\`未注册的工具: \${name}\`);
      return def.execute(args, toolCtx);
    }

    function parseToolResult(result: McpCallResult): Record<string, any> {
      if ((result as any)?.isError) {
        const text = result.content?.find((item: any) => item?.type === 'text')?.text || '工具执行失败';
        throw new Error(String(text));
      }
      const text = result.content?.find((item: any) => item?.type === 'text')?.text || '{}';
      try {
        const parsed = JSON.parse(text);
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        throw new Error(\`工具返回不是 JSON: \${String(text).slice(0, 300)}\`);
      }
    }

    async function getControlPolicy(): Promise<ComputerControlAppPolicy> {
      if (!controlPolicyPromise) {
        controlPolicyPromise = ctx.storage
          .get<Record<string, unknown>>('controlAppPolicy')
          .then((data) => new ComputerControlAppPolicy((data || {}) as any));
      }
      return controlPolicyPromise;
    }

    async function saveControlPolicy(policy: ComputerControlAppPolicy): Promise<void> {
      await ctx.storage.set('controlAppPolicy', policy.toJSON());
    }

    async function listControlWindows(toolCtx: Record<string, unknown>): Promise<ControlWindow[]> {
      const data = parseToolResult(await executeRawTool('computer_list_windows', {
        page: 1,
        pageSize: 100,
      }, toolCtx));
      return (Array.isArray(data.windows) ? data.windows : []).map((item: any) => {
        const rect = item?.rect || {};
        const x = Number(rect.left) || 0;
        const y = Number(rect.top) || 0;
        const right = Number(rect.right) || x;
        const bottom = Number(rect.bottom) || y;
        return {
          id: \`\${Number(item?.pid) || 0}:\${String(item?.title || '')}\`,
          app: String(item?.exePath || item?.process || 'unknown'),
          pid: Number(item?.pid) || undefined,
          title: String(item?.title || ''),
          rect: { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) },
        } satisfies ControlWindow;
      });
    }

    async function captureControlObservation(
      sessionId: string,
      args: Record<string, unknown>,
      toolCtx: Record<string, unknown>,
    ): Promise<Record<string, any>> {
      const session = controlSessions.get(sessionId);
      if (!session?.window) throw new ControlSessionError('window-required', 'bind a target window before observing');
      const includeScreenshot = args.includeScreenshot !== false;
      const includeUi = args.includeUi === true || args.includeText === true;
      const backend = await backendRouter.select();
      if (backend.id === 'cua-driver') {
        return await captureBackendObservation(sessionId, session, args, includeScreenshot, includeUi);
      }
      let screenshot: Record<string, any> | null = null;
      let ui: Record<string, any> | null = null;
      let uiError = '';
      if (includeScreenshot) {
        screenshot = parseToolResult(await executeRawTool('computer_screenshot', {
          window: session.window.title,
        }, toolCtx));
        const width = Number(screenshot.width) || 0;
        const height = Number(screenshot.height) || 0;
        if (width > 0 && height > 0 && width * height > 16_000_000) {
          const file = String(screenshot.file || '');
          if (file) {
            try { fs.rmSync(file, { force: true }); } catch { /* best effort */ }
          }
          throw new Error(\`目标窗口截图过大（\${width}x\${height}），请先调整窗口大小后再观察\`);
        }
        if (screenshot.file) rememberControlScreenshot(sessionId, String(screenshot.file));
      }
      if (includeUi) {
        try {
          ui = parseToolResult(await executeRawTool('computer_get_ui_tree', {
            pid: session.window.pid,
            window: session.window.title,
            maxDepth: Number(args.maxDepth) || 8,
            maxNodes: Number(args.maxNodes) || 500,
          }, toolCtx));
        } catch (err) {
          uiError = String((err as Error)?.message || err);
        }
      }
      const screenshotId = screenshot?.file ? path.basename(String(screenshot.file)) : undefined;
      const refs = Array.isArray(ui?.nodes)
        ? ui.nodes.map((node: any) => String(node?.ref || '')).filter(Boolean)
        : [];
      const observation: ControlObservation = {
        version: \`obs-\${Date.now()}-\${crypto.randomUUID().slice(0, 8)}\`,
        windowId: session.window.id,
        ...(screenshotId ? { screenshotId } : {}),
        refs,
        createdAt: Date.now(),
        captureMode: screenshot ? 'foreground-window-gdi' : 'accessibility-only',
      };
      controlSessions.observe(sessionId, observation);
      return {
        session: controlSessions.get(sessionId),
        observation,
        screenshot,
        ui: ui ? {
          revision: ui.revision,
          title: ui.title,
          nodes: Array.isArray(ui.nodes) ? ui.nodes.slice(0, 500) : [],
        } : null,
        ...(uiError ? { uiError } : {}),
      };
    }

    /**
     * 后端观察（Cua）：一次调用同时拿到窗口截图与 UIA 元素 token。
     * 快照失败必须清掉旧观察，避免下一步拿着过期坐标继续输入。
     */
    async function captureBackendObservation(
      sessionId: string,
      session: ControlSession,
      args: Record<string, unknown>,
      includeScreenshot: boolean,
      includeUi: boolean,
    ): Promise<Record<string, any>> {
      const handle = await controlBackendHandle(sessionId, session.window!);
      const screenshotFile = includeScreenshot
        ? path.join(screenshotsDir(), \`screenshot-\${Date.now()}.png\`)
        : undefined;
      let observation: BackendObservation;
      try {
        observation = await backendRouter.snapshot(handle, {
          includeScreenshot,
          includeUi,
          ...(screenshotFile ? { screenshotFile } : {}),
          maxDepth: Number(args.maxDepth) || undefined,
          maxNodes: Number(args.maxNodes) || 500,
          ...(args.query ? { query: String(args.query) } : {}),
        });
      } catch (err) {
        backendObservations.delete(sessionId);
        backendHandles.delete(sessionId);
        throw err;
      }
      const shot = observation.screenshot;
      if (shot) {
        const pixels = (Number(shot.width) || 0) * (Number(shot.height) || 0);
        if (shot.width > 0 && shot.height > 0 && pixels > 16_000_000) {
          try { fs.rmSync(shot.file, { force: true }); } catch { /* best effort */ }
          throw new Error(\`目标窗口截图过大（\${shot.width}x\${shot.height}），请先调整窗口大小后再观察\`);
        }
        rememberControlScreenshot(sessionId, shot.file);
      }
      const screenshotId = shot ? path.basename(shot.file) : undefined;
      const refs = observation.nodes.map((node) => String(node.ref || '')).filter(Boolean);
      const control: ControlObservation = {
        version: \`obs-\${Date.now()}-\${crypto.randomUUID().slice(0, 8)}\`,
        windowId: session.window!.id,
        ...(screenshotId ? { screenshotId } : {}),
        refs,
        createdAt: observation.createdAt,
        captureMode: 'cua-window-snapshot',
      };
      backendObservations.set(sessionId, observation);
      controlSessions.observe(sessionId, control);
      return {
        session: controlSessions.get(sessionId),
        observation: control,
        backend: 'cua-driver',
        snapshot: {
          snapshotId: observation.snapshotId || null,
          captureId: observation.captureId || null,
          uiTreeRevision: observation.uiTreeRevision || null,
          elementsComplete: observation.elementsComplete,
          containsUntrustedRegion: observation.containsUntrustedRegion,
          truncated: observation.truncated,
          coordinateFrame: observation.coordinateFrame,
        },
        screenshot: shot ? { file: shot.file, width: shot.width, height: shot.height } : null,
        ui: includeUi
          ? {
              revision: observation.uiTreeRevision || null,
              title: handle.window.title,
              nodes: observation.nodes.slice(0, 500),
            }
          : null,
      };
    }

    /**
     * 原生后端动作执行体：就是接入 Cua 之前的那条路径（常驻输入代理 + UIA 元素工具）。
     * 抽成函数只为让路由器在 native / cua-driver 之间共用同一个调用点，不复制执行逻辑。
     */
    async function runNativeBackendAction(request: BackendActionRequest): Promise<BackendActionResult> {
      const target = request.handle.window;
      const rect = target.rect || { x: 0, y: 0, width: 1, height: 1 };
      const scale = Number(request.scale) || 1;
      residentInputAdapter ||= new ComputerInputAdapter();
      const physical = (x?: number, y?: number) => windowPointToPhysical(rect, Number(x), Number(y), scale);
      const elementArgs = {
        pid: target.pid,
        window: String(target.title || ''),
        ...(request.ref ? { ref: request.ref } : {}),
        ...(request.selector?.name ? { name: request.selector.name } : {}),
        ...(request.selector?.nameContains ? { nameContains: request.selector.nameContains } : {}),
        ...(request.selector?.automationId ? { automationId: request.selector.automationId } : {}),
        ...(request.selector?.controlType ? { controlType: request.selector.controlType } : {}),
      };

      switch (request.kind) {
        case 'click':
        case 'double_click':
        case 'right_click': {
          const double = request.kind === 'double_click' || request.double === true;
          const button = request.kind === 'right_click' ? 'right' : (request.button || 'left');
          if (request.ref) {
            parseToolResult(await executeRawTool('computer_click_element', {
              ...elementArgs, double, ...(button === 'right' ? { button } : {}),
            }, {}));
            return { status: 'ok', delivery: 'foreground', route: 'uia-element-invoke' };
          }
          const point = physical(request.x, request.y);
          await residentInputAdapter!.click({
            x: point.x,
            y: point.y,
            button: ['left', 'right', 'middle'].includes(String(button))
              ? String(button) as 'left' | 'right' | 'middle'
              : 'left',
            double,
            window: target,
          });
          return { status: 'ok', delivery: 'foreground', route: 'resident-sendinput' };
        }
        case 'click_element': {
          parseToolResult(await executeRawTool('computer_click_element', elementArgs, {}));
          return { status: 'ok', delivery: 'foreground', route: 'uia-element-invoke' };
        }
        case 'move': {
          const point = physical(request.x, request.y);
          await residentInputAdapter!.move({ ...point, window: target });
          return { status: 'ok', delivery: 'foreground', route: 'resident-sendinput' };
        }
        case 'scroll': {
          const point = physical(request.x, request.y);
          await residentInputAdapter!.scroll({
            ...point,
            deltaY: request.deltaY ?? (request.direction === 'up' ? 120 : -120),
            window: target,
          });
          return { status: 'ok', delivery: 'foreground', route: 'resident-sendinput' };
        }
        case 'drag': {
          const from = physical(request.fromX, request.fromY);
          const to = physical(request.toX, request.toY);
          await residentInputAdapter!.drag({
            fromX: from.x,
            fromY: from.y,
            toX: to.x,
            toY: to.y,
            window: target,
          });
          return { status: 'ok', delivery: 'foreground', route: 'resident-sendinput' };
        }
        case 'type': {
          await residentInputAdapter!.typeText(String(request.text || ''));
          return { status: 'ok', delivery: 'foreground', route: 'resident-sendinput' };
        }
        case 'press_key':
        case 'hotkey': {
          await residentInputAdapter!.pressKey((request.keys || []).map(String));
          return { status: 'ok', delivery: 'foreground', route: 'resident-sendinput' };
        }
        case 'set_value': {
          parseToolResult(await executeRawTool('computer_set_value', {
            ...elementArgs, value: String(request.value ?? ''),
          }, {}));
          return { status: 'ok', delivery: 'foreground', route: 'uia-set-value' };
        }
        default:
          throw new BackendError('unsupported_action', \`原生后端不支持动作 \${String(request.kind)}\`);
      }
    }


    /** 会话动作到后端动作类型的映射；与 computer_control_act 的 action 枚举一致。 */
    const CONTROL_ACTION_KINDS = new Set<BackendActionKind>([
      'click', 'move', 'scroll', 'drag', 'type', 'press_key', 'click_element', 'set_value',
    ]);

    /**
     * 会话窗口的后端句柄。原生后端直接沿用会话已绑定的窗口（行为与之前一致，
     * 不会因重新枚举引入额外的歧义判定）；Cua 后端需要原生窗口句柄，按 pid+标题解析一次并缓存。
     */
    async function controlBackendHandle(sessionId: string, window: ControlWindow): Promise<BackendWindowHandle> {
      const cached = backendHandles.get(sessionId);
      if (cached && cached.window.id === window.id) return cached;
      const backend = await backendRouter.select();
      const handle: BackendWindowHandle = backend.id === 'native'
        ? { window, pid: window.pid }
        : await backendRouter.resolveWindow({ pid: window.pid, title: window.title });
      backendHandles.set(sessionId, handle);
      return handle;
    }

    async function executeControlAction(
      sessionId: string,
      args: Record<string, unknown>,
      toolCtx: Record<string, unknown>,
      options: { delivery?: 'background' | 'foreground' } = {},
    ): Promise<McpCallResult> {
      const session = controlSessions.get(sessionId);
      if (!session?.window) throw new ControlSessionError('session-not-found', 'start a control session and bind a window first');
      const effect = String(args.effect || 'unknown') as ControlActionEffect;
      const allowedEffects: ControlActionEffect[] = [
        'read', 'local_write', 'external_send', 'destructive',
        'financial', 'security_or_auth', 'unknown',
      ];
      if (!allowedEffects.includes(effect)) throw new Error(\`无效的 effect: \${effect}\`);
      const preapproved = args.preapproved === true || args.confirmed === true;
      if (actionRequiresConfirmation(effect, preapproved)) {
        return textResult({
          ok: false,
          error: 'ACTION_CONFIRMATION_REQUIRED',
          effect,
          message: '该动作会改变外部或系统状态。先用 confirm_user 取得用户对具体目标、数据和动作的确认，再以 preapproved:true 重试。',
        });
      }
      assertObservationReferences(session.observation, {
        version: args.observationVersion ? String(args.observationVersion) : undefined,
        screenshotId: args.screenshotId ? String(args.screenshotId) : undefined,
        ref: args.ref ? String(args.ref) : undefined,
      });
      const action = String(args.action || '');
      if (!CONTROL_ACTION_KINDS.has(action as BackendActionKind)) {
        throw new Error(\`不支持的控制动作: \${action}\`);
      }
      const kind = action as BackendActionKind;
      const scale = Number(args.scale) || 1;
      let lastCursor: { x: number; y: number } | undefined;
      if (Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y))) {
        lastCursor = windowPointToPhysical(session.window!.rect!, Number(args.x), Number(args.y), scale);
      } else if (Number.isFinite(Number(args.toX)) && Number.isFinite(Number(args.toY))) {
        lastCursor = windowPointToPhysical(session.window!.rect!, Number(args.toX), Number(args.toY), scale);
      }
      const handle = await controlBackendHandle(sessionId, session.window);
      const actionRequest: BackendActionRequest = {
        kind,
        handle,
        effect,
        delivery: options.delivery || 'background',
        // 坐标与元素 token 只对这次观察有效；没有观察就不允许坐标动作。
        observation: backendObservations.get(sessionId) || null,
        ...(args.ref ? { ref: String(args.ref) } : {}),
        ...(Number.isFinite(Number(args.x)) ? { x: Number(args.x) } : {}),
        ...(Number.isFinite(Number(args.y)) ? { y: Number(args.y) } : {}),
        ...(Number.isFinite(Number(args.fromX)) ? { fromX: Number(args.fromX) } : {}),
        ...(Number.isFinite(Number(args.fromY)) ? { fromY: Number(args.fromY) } : {}),
        ...(Number.isFinite(Number(args.toX)) ? { toX: Number(args.toX) } : {}),
        ...(Number.isFinite(Number(args.toY)) ? { toY: Number(args.toY) } : {}),
        ...(args.button ? { button: String(args.button) as 'left' | 'right' | 'middle' } : {}),
        ...(args.double != null ? { double: !!args.double } : {}),
        ...(Number.isFinite(Number(args.deltaY)) ? { deltaY: Number(args.deltaY) } : {}),
        ...(args.text != null ? { text: String(args.text) } : {}),
        ...(Array.isArray(args.keys) ? { keys: args.keys.map(String) } : {}),
        ...(args.value != null ? { value: String(args.value) } : {}),
        ...(args.name || args.nameContains || args.automationId || args.controlType
          ? {
              selector: {
                name: args.name ? String(args.name) : undefined,
                nameContains: args.nameContains ? String(args.nameContains) : undefined,
                automationId: args.automationId ? String(args.automationId) : undefined,
                controlType: args.controlType ? String(args.controlType) : undefined,
              },
            }
          : {}),
        scale,
      };
      let backendResult: BackendActionResult = { status: 'unknown', delivery: 'background' };
      const receipt = await controlSessions.runAction(sessionId, effect, async () => {
        checkLimit();
        const startedAt = Date.now();
        const backend = backendRouter.activeBackendId();
        try {
          backendResult = await backendRouter.act(actionRequest);
        } catch (err) {
          const code = err instanceof BackendError ? err.code : 'driver_error';
          actionTrace.record(sessionId, {
            request: actionRequest,
            result: { status: 'failed', delivery: 'background', code },
            observation: actionRequest.observation,
            backend,
            actionLabel: action,
          });
          recordOp();
          await pushPluginAudit(ctx.storage, {
            t: Date.now(),
            target: 'desktop',
            action: \`computer_control_act:\${action}\`,
            ok: false,
            detail: {
              sessionId,
              effect,
              preapproved,
              backend,
              window: { app: session.window!.app, title: session.window!.title, pid: session.window!.pid },
              observationVersion: session.observation?.version,
              code,
              error: String((err as Error)?.message || err),
              ms: Date.now() - startedAt,
            },
          });
          throw err;
        }
        actionTrace.record(sessionId, {
          request: actionRequest,
          result: backendResult,
          observation: actionRequest.observation,
          backend,
          actionLabel: action,
        });
        recordOp();
        await pushPluginAudit(ctx.storage, {
          t: Date.now(),
          target: 'desktop',
          action: \`computer_control_act:\${action}\`,
          ok: backendResult.status !== 'failed',
          detail: {
            sessionId,
            effect,
            preapproved,
            backend,
            delivery: backendResult.delivery,
            escalated: backendResult.escalated === true,
            result: backendResult.status,
            route: backendResult.route,
            ...(backendResult.code ? { code: backendResult.code } : {}),
            ...(backendResult.message ? { message: backendResult.message } : {}),
            window: { app: session.window!.app, title: session.window!.title, pid: session.window!.pid },
            observationVersion: session.observation?.version,
            evidence: backendResult.evidence || [],
            ms: Date.now() - startedAt,
          },
        });
        return backendResult;
      }, async () => {
        const observed = await captureControlObservation(sessionId, {
          includeScreenshot: true,
          includeUi: true,
        }, toolCtx);
        return observed.observation as ControlObservation;
      });
      if (lastCursor) {
        void pulseComputerControl({
          sessionId,
          toolName: 'computer_control_act',
          phase: 'after',
          preview: true,
          cursor: lastCursor,
          click: action === 'click',
        });
      }
      return textResult({
        ok: receipt.status === 'ok',
        receipt,
        session: controlSessions.get(sessionId),
        observation: receipt.observation || null,
      });
    }

    voiceController = new VoiceControlController({
      now: Date.now,
      newId: () => crypto.randomUUID(),
      listWindows: () => listControlWindows({ userId: 'guest' }),
      openSession: async ({ taskId, deviceId, window, readOnly }) => {
        const policy = await getControlPolicy();
        const displayName = path.basename(window.app) || window.app || window.title;
        if (!policy.isAllowed(deviceId, window.app)) {
          throw new VoiceControlError(
            'APP_APPROVAL_REQUIRED',
            \`语音操控需要先由你授权应用「\${displayName}」\`,
            { appId: window.app, displayName, title: window.title },
          );
        }
        const sessionId = \`voice-\${taskId}\`.slice(0, 120);
        controlSessions.start({
          sessionId,
          deviceId,
          conversationId: \`voice:\${taskId}\`,
        });
        controlSessions.bindWindow(sessionId, window as ControlWindow);
        // Guide/Dry-run are physically read-only: even a leaked session id cannot
        // reach the input backend through computer_control_act or runAction.
        if (readOnly) controlSessions.setReadOnly(sessionId, 'VOICE_READ_ONLY');
        return sessionId;
      },
      observe: async (sessionId) => {
        const observed = await captureControlObservation(sessionId, {
          includeScreenshot: true,
          includeUi: true,
          maxDepth: 8,
          maxNodes: 300,
        }, { userId: 'guest' });
        const nodes = Array.isArray(observed.ui?.nodes) ? observed.ui.nodes as VoiceUiNode[] : [];
        const shot = observed.screenshot;
        let frameHash = '';
        if (shot?.file) {
          try {
            frameHash = crypto.createHash('sha256').update(fs.readFileSync(String(shot.file))).digest('hex');
          } catch {
            // Missing/huge screenshots fall back to hashing the UI snapshot only.
          }
        }
        return {
          nodes,
          ...(shot?.file
            ? {
                screenshot: {
                  file: String(shot.file),
                  width: Number(shot.width) || undefined,
                  height: Number(shot.height) || undefined,
                },
              }
            : {}),
          ...(frameHash ? { frameHash } : {}),
        };
      },
      plan: async ({ task, window, nodes, screenshot, signal }) => {
        const prompt = buildVoicePlanPrompt({
          transcript: task.transcript,
          mode: task.mode,
          window: {
            app: window.app,
            title: window.title,
            ...(window.rect ? { rect: window.rect } : {}),
          },
          nodes,
        });
        let imageParts: Array<{ mime: string; base64: string }> | undefined;
        if (screenshot?.file) {
          try {
            const bytes = fs.readFileSync(screenshot.file);
            // Keep one request bounded; UIA context still works if a huge frame is skipped.
            if (bytes.length > 0 && bytes.length <= 8 * 1024 * 1024) {
              imageParts = [{
                mime: screenshot.file.toLowerCase().endsWith('.jpg') || screenshot.file.toLowerCase().endsWith('.jpeg')
                  ? 'image/jpeg'
                  : 'image/png',
                base64: bytes.toString('base64'),
              }];
            }
          } catch {
            // Observation metadata is still usable without the screenshot.
          }
        }
        const result = await llmJson({
          userId: task.userId,
          system: prompt.system,
          user: prompt.user,
          ...(imageParts ? { imageParts } : {}),
          maxTokens: 1200,
          timeoutMs: 35_000,
          signal,
        });
        if (!result.ok) {
          if (result.code === 'no-model') throw new Error('未配置可用模型，请先在设置里添加并启用一个 LLM');
          if (result.code === 'timeout') throw new Error('模型规划超时，请重试或缩短语音指令');
          throw new Error(\`语音规划失败：\${result.error}\`);
        }
        if (result.data == null) throw new Error('模型没有返回可解析的 JSON 计划');
        return result.data;
      },
      planAction: async ({ task, nodes, screenshot, signal }) => {
        const prompt = buildVoiceActionResultPrompt({
          transcript: task.transcript,
          history: task.history,
          nodes,
        });
        let imageParts: Array<{ mime: string; base64: string }> | undefined;
        if (screenshot?.file) {
          try {
            const bytes = fs.readFileSync(screenshot.file);
            if (bytes.length > 0 && bytes.length <= 8 * 1024 * 1024) {
              imageParts = [{
                mime: screenshot.file.toLowerCase().endsWith('.jpg') || screenshot.file.toLowerCase().endsWith('.jpeg')
                  ? 'image/jpeg'
                  : 'image/png',
                base64: bytes.toString('base64'),
              }];
            }
          } catch {
            // UIA context still lets the planner continue without the frame.
          }
        }
        const result = await llmJson({
          userId: task.userId,
          system: prompt.system,
          user: prompt.user,
          ...(imageParts ? { imageParts } : {}),
          maxTokens: 900,
          timeoutMs: 35_000,
          signal,
        });
        if (!result.ok) {
          if (result.code === 'no-model') throw new Error('未配置可用模型，请先在设置里添加并启用一个 LLM');
          if (result.code === 'timeout') throw new Error('模型规划超时，请重试或缩短语音指令');
          throw new Error(\`语音执行规划失败：\${result.error}\`);
        }
        if (result.data == null) throw new Error('模型没有返回可解析的动作 JSON');
        return result.data;
      },
      act: async ({ sessionId, action, preapproved, delivery }) => {
        try {
          const session = controlSessions.get(sessionId);
          if (!session?.window || !session.observation) {
            return { status: 'failed', error: '当前观察已失效，请重新开始语音任务' };
          }
          const rect = session.window.rect || { x: 0, y: 0, width: 1, height: 1 };
          const args: Record<string, unknown> = {
            sessionId,
            action: action.kind,
            effect: action.effect,
            preapproved,
            observationVersion: session.observation.version,
            ...(session.observation.screenshotId ? { screenshotId: session.observation.screenshotId } : {}),
            ...(action.ref ? { ref: action.ref } : {}),
            ...(action.text !== undefined ? { text: action.text } : {}),
            ...(action.value !== undefined ? { value: action.value } : {}),
            ...(action.keys ? { keys: action.keys } : {}),
            ...(action.kind === 'scroll'
              ? {
                  deltaY: action.deltaY,
                  x: Math.round(rect.width / 2),
                  y: Math.round(rect.height / 2),
                }
              : {}),
          };
          const result = await executeControlAction(sessionId, args, { userId: 'guest' }, { delivery });
          const data = parseToolResult(result);
          if (data?.error) {
            return { status: 'failed', error: String(data.error), delivery };
          }
          const status = data?.receipt?.status;
          return {
            status: status === 'ok' ? 'ok' : status === 'failed' ? 'failed' : 'unknown',
            delivery: String(data?.receipt?.delivery || delivery),
          };
        } catch (err) {
          return { status: 'failed', error: String((err as Error)?.message || err), delivery };
        }
      },
      verify: async ({ sessionId, expect }) => {
        try {
          const data = parseToolResult(await executeRawTool(
            'computer_control_verify',
            { sessionId, expect },
            { userId: 'guest' },
          ));
          const status = String(data?.verify?.status || 'unknown');
          return status === 'satisfied' || status === 'unsatisfied' ? status : 'unknown';
        } catch {
          return 'unknown';
        }
      },
      annotate: async ({ sessionId, mode, highlight }) => {
        await pulseComputerControl({
          sessionId,
          toolName: mode === 'guide' ? 'voice_guide' : 'voice_dry_run',
          phase: 'before',
          preview: true,
          ttlMs: 12_000,
          annotation: highlight,
        });
      },
      stopOverlay: async (sessionId) => {
        await stopComputerControl(sessionId);
      },
      closeSession: async (sessionId) => {
        try {
          const current = controlSessions.get(sessionId);
          if (current && current.phase !== 'ended') controlSessions.end(sessionId);
        } catch {
          // Session may already have expired during planning.
        }
        cleanupControlScreenshots(sessionId);
        backendObservations.delete(sessionId);
        backendHandles.delete(sessionId);
      },
      saveDraft: async ({ task, sessionId, name, description }) => {
        const result = await executeRawTool(
          'computer_control_save_draft',
          {
            sessionId,
            name,
            ...(description ? { description } : {}),
          },
          { userId: task.userId },
        );
        const data = parseToolResult(result);
        if (data?.ok === false) {
          throw new Error(String(data.message || data.error || '自动化草稿生成失败'));
        }
        return data;
      },
      audit: async (task, event) => {
        await pushPluginAudit(ctx.storage, {
          t: Date.now(),
          target: 'desktop',
          action: \`voice_control:\${event}\`,
          ok: event !== 'failed',
          detail: {
            taskId: task.id,
            epoch: task.epoch,
            mode: task.mode,
            status: task.status,
            window: task.target,
            firstRef: task.steps[0]?.ref,
            summary: task.summary?.slice(0, 200),
            error: task.error?.slice(0, 200),
          },
        });
      },
    });
    activeVoiceControl = voiceController;

    const uiEvidence = (tree: { revision?: string; nodes?: UiNode[] }, summary: string): ExecutionEvidence => ({
      kind: 'ui_tree',
      summary,
      ...(tree.revision ? { ref: tree.revision } : {}),
      data: {
        nodeCount: Array.isArray(tree.nodes) ? tree.nodes.length : 0,
        focused: Array.isArray(tree.nodes)
          ? tree.nodes.filter((n) => n.focused).slice(0, 5).map((n) => ({ ref: n.ref, name: n.name, controlType: n.controlType }))
          : [],
      },
    });

    const resolveUiTarget = async (args: Record<string, unknown>): Promise<{ pid: number; titleContains: string }> => {
      if (MAC) throw new Error('UI Automation 语义控件树当前仅在 Windows 可用；macOS 请继续使用截图+坐标兜底');
      const pid = Number(args.pid);
      const titleContains = String(args.window || args.titleContains || '').trim();
      if (Number.isFinite(pid) && pid > 0) return { pid: Math.floor(pid), titleContains };
      if (!titleContains) throw new Error('需要 pid，或用 window 指定可见窗口标题关键字');
      const script = \`\${PS_BASE}
$name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${b64Arg(titleContains)}'))
$found = [CU]::FindByTitle($name)
if (-not $found) { Write-Output ([CU]::ListWindows()); exit 2 }
Write-Output $found\`;
      const r = await ps(ctx.adapter.shell!, script, 15000);
      const out = String(r.stdout || '').replace(/^\\uFEFF/, '').trim();
      if (r.exitCode !== 0 || !out) {
        throw new Error(\`未找到标题含「\${titleContains}」的窗口\${out ? \`：\${out.slice(0, 500)}\` : ''}\`);
      }
      const cols = out.split(String.fromCharCode(9));
      const resolvedPid = Number(cols[0]);
      if (!Number.isFinite(resolvedPid) || resolvedPid <= 0) throw new Error(\`窗口 pid 解析失败：\${out.slice(0, 300)}\`);
      return { pid: resolvedPid, titleContains: cols[1] || titleContains };
    };

    const runUiTree = async (query: UiTreeQuery): Promise<{ ok: boolean; pid: number; title: string; revision: string; nodes: UiNode[] }> => {
      const r = await ps(ctx.adapter.shell!, buildWindowsUiTreeScript(query), 30000);
      const out = String(r.stdout || '').replace(/^\\uFEFF/, '').trim();
      if (r.exitCode !== 0) throw new Error(\`读取 UIA 控件树失败：\${(r.stderr || out || 'unknown').slice(0, 1000)}\`);
      const parsed = JSON.parse(out);
      const nodes = Array.isArray(parsed?.nodes) ? parsed.nodes as UiNode[] : [];
      return {
        ok: parsed?.ok !== false,
        pid: Number(parsed?.pid) || query.pid,
        title: String(parsed?.title || ''),
        revision: String(parsed?.revision || uiTreeRevision(nodes)),
        nodes,
      };
    };

    const uiAction = async (
      action: 'click' | 'set_value' | 'focus',
      args: Record<string, unknown>,
    ): Promise<{ before: any; after: any; result: any; receipt: ReturnType<typeof createExecutionReceipt> }> => {
      const target = await resolveUiTarget(args);
      const before = await runUiTree({
        ...target,
        maxDepth: Number(args.maxDepth) || 8,
        maxNodes: Number(args.maxNodes) || 500,
        includeOffscreen: false,
      });
      const r = await ps(ctx.adapter.shell!, buildWindowsUiActionScript({
        action,
        ...target,
        ref: String(args.ref || '').trim() || undefined,
        name: String(args.name || '').trim() || undefined,
        nameContains: String(args.nameContains || '').trim() || undefined,
        automationId: String(args.automationId || '').trim() || undefined,
        controlType: String(args.controlType || '').trim() || undefined,
        value: action === 'set_value' ? String(args.value ?? '') : undefined,
      }), 30000);
      const result = parseUiActionOutput(String(r.stdout || ''));
      if (r.exitCode !== 0 || result.error) {
        throw new Error(result.error || String(r.stderr || 'UIA 动作失败').slice(0, 1000));
      }
      let after = await runUiTree({
        ...target,
        maxDepth: Number(args.maxDepth) || 8,
        maxNodes: Number(args.maxNodes) || 500,
        includeOffscreen: false,
      });
      // UIA ValuePattern 更新在部分控件上有一帧延迟；立即读 after 会把成功设值
      // 误报成 changed=false。短暂重读，拿到真实 revision 后再写回执。
      for (let attempt = 0; attempt < 4 && after.revision === before.revision; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        after = await runUiTree({
          ...target,
          maxDepth: Number(args.maxDepth) || 8,
          maxNodes: Number(args.maxNodes) || 500,
          includeOffscreen: false,
        });
      }
      const valueChanged = action === 'set_value'
        && String(result.value ?? '') === String(args.value ?? '');
      const receipt = createExecutionReceipt({
        target: 'desktop',
        action: \`computer_\${action === 'set_value' ? 'set_value' : action}\`,
        ok: true,
        beforeRevision: before.revision,
        afterRevision: after.revision,
        changed: before.revision !== after.revision || valueChanged,
        evidence: [
          uiEvidence(before, '动作前控件树'),
          uiEvidence(after, '动作后控件树'),
          {
            kind: 'note',
            summary: \`控件动作由 \${String(result.method || 'unknown')} 完成\`,
            data: {
              ref: result.ref,
              name: result.name,
              controlType: result.controlType,
              value: result.value,
              bounds: result.bounds,
            },
          },
        ],
      });
      return { before, after, result, receipt };
    };

    ctx.registerTool({
      name: 'computer_get_ui_tree',
      description:
        '读取 Windows 原生窗口的 UI Automation 语义控件树。返回每个元素的稳定 ref、名称、控件类型、自动化 ID、坐标、可用/可见/焦点状态。'
        + '这是桌面操作的首选观察方式；需要坐标或视觉判断时再用 computer_screenshot。传 pid，或传 window 标题关键字。',
      inputSchema: {
        type: 'object',
        properties: {
          pid: { type: 'number', description: '目标进程 pid；与 window 二选一，优先 pid。' },
          window: { type: 'string', description: '目标窗口标题关键字；会解析成 pid 并激活目标窗口。' },
          maxDepth: { type: 'number', description: '最大层级，默认 6，最大 12。' },
          maxNodes: { type: 'number', description: '最大节点数，默认 300，最大 600。' },
          includeOffscreen: { type: 'boolean', description: '是否包含屏幕外元素，默认 false。' },
        },
      },
      execute: (args) => runOp(
        'get_ui_tree',
        async () => {
          const target = await resolveUiTarget(args as Record<string, unknown>);
          const tree = await runUiTree({
            ...target,
            maxDepth: Number(args.maxDepth) || 6,
            maxNodes: Number(args.maxNodes) || 300,
            includeOffscreen: args.includeOffscreen === true,
          });
          return textResult({
            ...tree,
            note: '优先用 ref 调用 computer_click_element / computer_set_value；树变化后 ref 可能失效，重新读取即可。',
          });
        },
        { pid: args.pid, window: args.window },
      ),
    });

    ctx.registerTool({
      name: 'computer_click_element',
      description:
        '按 UI Automation 语义点击控件。优先传 computer_get_ui_tree 返回的 ref；也可用 name/nameContains/automationId/controlType 定位。'
        + '执行时优先使用 Invoke/Toggle/SelectionItem/ExpandCollapse 控件模式，只有控件不支持语义模式时才退回中心坐标点击。',
      inputSchema: {
        type: 'object',
        properties: {
          pid: { type: 'number' },
          window: { type: 'string', description: '窗口标题关键字；没有 pid 时使用。' },
          ref: { type: 'string', description: 'computer_get_ui_tree 返回的 ref，例如 uia:42.123.' },
          name: { type: 'string', description: '精确控件名称。' },
          nameContains: { type: 'string', description: '控件名称包含匹配。' },
          automationId: { type: 'string', description: 'AutomationId。' },
          controlType: { type: 'string', description: '控件类型，如 Button / Edit / MenuItem。' },
          maxDepth: { type: 'number' },
          maxNodes: { type: 'number' },
        },
      },
      execute: (args) => runOp(
        'ui_click_element',
        async () => {
          const out = await uiAction('click', args as Record<string, unknown>);
          return textResult({ result: out.result, receipt: out.receipt });
        },
        { ...(args as Record<string, unknown>) },
      ),
    });

    ctx.registerTool({
      name: 'computer_set_value',
      description:
        '通过 UI Automation ValuePattern（或 LegacyIAccessiblePattern）直接设置输入框/文本控件值。'
        + '这比坐标点击后模拟键盘更稳定，尤其适合中文和长文本；控件不支持设值模式时会明确失败。',
      inputSchema: {
        type: 'object',
        properties: {
          pid: { type: 'number' },
          window: { type: 'string' },
          ref: { type: 'string' },
          name: { type: 'string' },
          nameContains: { type: 'string' },
          automationId: { type: 'string' },
          controlType: { type: 'string' },
          value: { type: 'string', description: '要写入的新值。' },
          maxDepth: { type: 'number' },
          maxNodes: { type: 'number' },
        },
        required: ['value'],
      },
      execute: (args) => runOp(
        'ui_set_value',
        async () => {
          const out = await uiAction('set_value', args as Record<string, unknown>);
          return textResult({ result: out.result, receipt: out.receipt });
        },
        { ...(args as Record<string, unknown>), value: String(args.value ?? '').slice(0, 200) },
      ),
    });

    ctx.registerTool({
      name: 'computer_wait_for_element',
      description:
        '等待 UI Automation 元素出现。可用 ref 或 name/nameContains/automationId/controlType 定位；出现后返回元素和当前控件树 revision。'
        + '超时返回明确错误，不要立刻切换成坐标盲点。',
      inputSchema: {
        type: 'object',
        properties: {
          pid: { type: 'number' },
          window: { type: 'string' },
          ref: { type: 'string' },
          name: { type: 'string' },
          nameContains: { type: 'string' },
          automationId: { type: 'string' },
          controlType: { type: 'string' },
          timeoutMs: { type: 'number', description: '默认 10000，最大 120000。' },
          intervalMs: { type: 'number', description: '轮询间隔，默认 500。' },
          maxDepth: { type: 'number' },
          maxNodes: { type: 'number' },
        },
      },
      execute: (args) => runOp(
        'ui_wait_for_element',
        async () => {
          if (!String(args.ref || args.name || args.nameContains || args.automationId || args.controlType || '').trim()) {
            throw new Error('请至少提供 ref/name/nameContains/automationId/controlType 之一');
          }
          const target = await resolveUiTarget(args as Record<string, unknown>);
          const timeoutMs = Math.max(1000, Math.min(120000, Number(args.timeoutMs) || 10000));
          const intervalMs = Math.max(150, Math.min(5000, Number(args.intervalMs) || 500));
          const deadline = Date.now() + timeoutMs;
          let last: any = null;
          while (Date.now() <= deadline) {
            last = await runUiTree({
              ...target,
              maxDepth: Number(args.maxDepth) || 8,
              maxNodes: Number(args.maxNodes) || 500,
              includeOffscreen: false,
            });
            const wantedRef = String(args.ref || '').trim();
            const exactName = String(args.name || '').trim();
            const containsName = String(args.nameContains || '').trim();
            const automationId = String(args.automationId || '').trim();
            const controlType = String(args.controlType || '').trim();
            const found = (last.nodes as UiNode[]).find((n) => {
              if (wantedRef && n.ref !== wantedRef && n.runtimeId !== wantedRef) return false;
              if (exactName && n.name !== exactName) return false;
              if (containsName && !n.name.includes(containsName)) return false;
              if (automationId && n.automationId !== automationId) return false;
              if (controlType && n.controlType !== controlType) return false;
              return !!(wantedRef || exactName || containsName || automationId || controlType);
            });
            if (found) {
              const receipt = createExecutionReceipt({
                target: 'desktop',
                action: 'computer_wait_for_element',
                ok: true,
                afterRevision: last.revision,
                evidence: [uiEvidence(last, '元素出现时的控件树')],
              });
              return textResult({ element: found, revision: last.revision, receipt });
            }
            await new Promise((resolve) => setTimeout(resolve, intervalMs));
          }
          throw new Error(\`等待 UI Automation 元素超时（\${timeoutMs}ms）；最后控件树 revision=\${last?.revision || '-'}\`);
        },
        { ...(args as Record<string, unknown>) },
      ),
    });

    // -- 截屏：临时区保存 + 返回路径/坐标偏移/screenshotUrl（UI 流式期间内嵌展示）；
    //    截图由 attachImagesToMessages 自动注入视觉上下文，模型可直接看图操作 --
    ctx.registerTool({
      name: 'computer_screenshot',
      description:
        '截取屏幕画面并保存为 PNG：默认截取整个虚拟屏幕；传 window 时只截某个应用/窗口（模糊匹配标题，如 "钉钉"、"Excel"、"记事本"、"言智"，命中后自动把该窗口还原到前台再截），便于单独查看某个软件的界面、避免其它窗口干扰。' +
        '返回绝对路径、窗口/虚拟屏的左上角坐标（offsetX/offsetY）与尺寸，截图内像素坐标 + offset = 屏幕坐标，可直接喂给鼠标工具。' +
        '截图会随工具结果自动注入你的视觉上下文，直接看图操作即可，不需要再调用 image_analyze；' +
        '定位按钮/输入框优先用 computer_get_ui_tree + computer_click_element（更准、更省 token），仅在需要视觉判断时用坐标点击。' +
        '临时截图约 30 分钟后自动清理；如需长期保留且任务已设置工作目录，传 save_as（相对工作目录的路径，如 "shots/登录页.png"）同时存一份到工作目录',
      inputSchema: {
        type: 'object',
        properties: {
          window: { type: 'string', description: '可选。只截取指定窗口：传标题关键字（如"钉钉"、"Excel"、"记事本"），大小写不敏感地匹配第一个可见窗口并自动还原到前台。匹配不到会返回当前所有可见窗口列表，可用列表里的准确标题重试。留空=截取整个桌面' },
          display: { type: 'string', description: '可选（Windows 多屏）。传 "list" 只返回各显示器的编号/分辨率/DPI/主副屏与左上角原点（不产图，供你决定截哪块）；传数字序号（如 "2"）则只截取第 2 块显示器的完整画面，返回的 offsetX/offsetY 即该屏原点，像素坐标+offset=屏幕坐标，可避免整虚拟屏并集带来的负原点与副屏空带问题。留空=截取整个虚拟屏（默认）。与 window 同时传时以 window 为准；macOS 忽略此参数' },
          max_side: { type: 'number', description: '可选。把截图长边预缩放（HighQualityBicubic）到该像素上限（≥256，默认 1568），对齐视觉模型预算并省 token；回传 screenshotScaleX/Y——喂给鼠标工具前需先乘回（屏幕=offset+像素/scale）。传 0 表示不缩放（原始分辨率）' },
          save_as: { type: 'string', description: '可选。相对工作目录的保存路径（如 shots/登录页.png）；任务未设置工作目录时忽略此参数' },
        },
      },
      execute: (args) =>
        runOp(
          'screenshot',
          async () => {
            const winKey = String((args as Record<string, unknown>)?.window || '').trim();
            const dir = screenshotsDir();
            await (await import('node:fs/promises')).mkdir(dir, { recursive: true });
            const file = path.join(dir, \`screenshot-\${Date.now()}.png\`);
            const screenshotUrl = \`/api/plugin/computer-use/screenshots/\${path.basename(file)}\`;
            // §5.3 记录本次截屏产图时刻（像素新鲜度守卫的时间基准）。按窗口/全屏/单屏各分支均产图，统一在此盖章。
            lastScreenshotAt = Date.now();
            // 显式保留：save_as + 已设置工作目录 → 复制一份到工作目录（校验不越界），临时区副本照旧等待回收
            let keptTo: string | undefined;
            const saveAs = String((args as Record<string, unknown>)?.save_as || '').trim();
            const wsRoot = serverState.workspaceDir?.trim() ? path.resolve(serverState.workspaceDir.trim()) : '';
            // ★ 修复既有 bug：原实现把 copyFile 放在「截图写盘之前」执行，源 file 此刻尚不存在 →
            //   必抛 ENOENT，既让 save_as 一直失效、又会让任何带 save_as 的截图整体报错。
            //   现改为：这里只解析+校验目标路径（不越界），真正复制由各分支截图完成后调用 persistKeep()。
            const keepTarget = (saveAs && wsRoot && isWithinRoot(path.resolve(wsRoot, saveAs), wsRoot))
              ? path.resolve(wsRoot, saveAs) : '';
            const persistKeep = async (): Promise<void> => {
              if (!keepTarget) return;
              try {
                const fs = await import('node:fs/promises');
                await fs.mkdir(path.dirname(keepTarget), { recursive: true });
                await fs.copyFile(file, keepTarget);
                keptTo = keepTarget;
              } catch { /* 保留副本失败不影响主截图返回 */ }
            };
            // ---- 按窗口截图：先把目标窗口还原到前台，再按它的矩形抓屏 ----
            // 价值：让模型面对"某个具体软件"而不是整张混了很多窗口的桌面，且截图像素到
            // 屏幕坐标的换算依旧成立（offsetX/offsetY 就是窗口左上角）。
            if (winKey) {
              const done = (extra: Record<string, unknown>) => textResult({
                file, screenshotUrl, ...extra, ...(keptTo ? { keptTo } : {}),
                note: '按窗口截图：offsetX/offsetY 为该窗口左上角在屏幕坐标系中的位置（截图像素坐标 + offset = 屏幕坐标，可直接喂给鼠标工具）。screenshotUrl 供对话界面展示，与识别无关',
                nextStep: \`截图已自动注入视觉上下文，直接看图操作；优先用 computer_get_ui_tree + computer_click_element 精准定位元素，必要时按 offsetX/offsetY 换算坐标\`,
              }, { path: keptTo || file, name: path.basename(keptTo || file), category: 'intermediate' });
              if (MAC) {
                const rb = await osa(ctx.adapter.shell!, \`
tell application "System Events"
  set _p to first process whose name contains "\${osaStr(winKey)}"
  set frontmost of _p to true
  delay 0.4
  set _w to window 1 of _p
  set _pos to position of _w
  set _size to size of _w
  return ((item 1 of _pos) as text) & "," & ((item 2 of _pos) as text) & "," & ((item 1 of _size) as text) & "," & ((item 2 of _size) as text)
end tell\`, 20000);
                const nums = (rb.stdout || '').trim().split(',').map((n) => Number(n));
                if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) {
                  throw new Error(\`未取到窗口区域（\${winKey}）：\${(rb.stderr || rb.stdout || '').trim().slice(0, 300)}\`);
                }
                const [wx, wy, ww, wh] = nums;
                const rc = await ctx.adapter.shell!.exec('screencapture', ['-x', '-R', \`\${wx},\${wy},\${ww},\${wh}\`, file], { timeout: 30000 });
                if (rc.exitCode !== 0) throw new Error(\`截屏失败: \${rc.stderr || rc.stdout}\`);
                await persistKeep();
                return done({ window: winKey, offsetX: wx, offsetY: wy, width: ww, height: wh });
              }
              const script = \`\${PS_BASE}
$name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${b64Arg(winKey)}'))
$found = [CU]::FindByTitle($name)
if (-not $found) {
  Write-Output ([CU]::ListWindows())
  exit 2
}
$f = $found.Split([string][char]9)
Start-Sleep -Milliseconds 300
$rect = $f[2].Split(',')
$x = [int]$rect[0]; $y = [int]$rect[1]; $w = [int]$rect[2] - $x; $h = [int]$rect[3] - $y
if ($w -le 0 -or $h -le 0) { Write-Output '窗口尺寸无效'; exit 3 }
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
$bmp.Save('\${file}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output ('OK' + [string][char]9 + $f[0] + [string][char]9 + $f[1] + [string][char]9 + $x + [string][char]9 + $y + [string][char]9 + $w + [string][char]9 + $h)\`;
              const r = await ps(ctx.adapter.shell!, script, 30000);
              const out = String(r.stdout || '').replace(/^\\uFEFF/, '').trim();
              if (r.exitCode !== 0 || !/^OK\\t/.test(out)) {
                const list = out.split('\\n').filter(Boolean)
                  .map((ln) => { const c = ln.split(String.fromCharCode(9)); return c[1] ? \`\${c[1]}（pid \${c[0]}）\` : ln; })
                  .slice(0, 20).join(' / ');
                throw new Error(
                  \`没有找到标题含「\${winKey}」的可见窗口。当前可见窗口：\${list || '（无）'}\`
                  + (r.stderr ? \` ｜ 错误输出：\${String(r.stderr).trim().slice(0, 200)}\` : ''),
                );
              }
              const [, pid, title, wx, wy, ww, wh] = out.split(String.fromCharCode(9));
              await persistKeep();
              return done({
                window: title, pid: Number(pid),
                offsetX: Number(wx), offsetY: Number(wy), width: Number(ww), height: Number(wh),
              });
            }
            if (MAC) {
              const r = await ctx.adapter.shell!.exec('screencapture', ['-x', file], { timeout: 30000 });
              if (r.exitCode !== 0) throw new Error(\`截屏失败: \${r.stderr || r.stdout}\`);
              await persistKeep();
              return textResult({
                file, screenshotUrl, offsetX: 0, offsetY: 0,
                ...(keptTo ? { keptTo } : {}),
                note: 'macOS：屏幕坐标与截图像素坐标一致（主屏）。screenshotUrl 供对话界面流式期间展示，与识别无关',
                nextStep: \`截图已自动注入视觉上下文，直接看图操作；优先用 computer_get_ui_tree + computer_click_element 精准定位元素，必要时按 offsetX/offsetY 换算坐标\`,
              }, { path: keptTo || file, name: path.basename(keptTo || file), category: 'intermediate' });
            }
            // ---- 按单个显示器截图（Windows 多屏）：显式选屏，消除整虚拟屏并集的负原点与副屏空带 ----
            // 枚举与注入共用同一 DPI-awareness 坐标系（CU_DPI_PRE 决定），故「该屏截图像素 + 该屏 origin = 屏幕坐标」恒成立。
            const dispArg = String((args as Record<string, unknown>)?.display || '').trim().toLowerCase();
            if (dispArg && dispArg !== 'list' && !/^\\d+$/.test(dispArg)) {
              return textResult({
                error: \`display 参数需为 "list" 或显示器序号数字（如 "1"/"2"），收到："\${dispArg}"\`,
                hint: '先传 display="list" 获取各屏编号与布局，再传具体序号截取该屏',
              });
            }
            if (dispArg) {
              const YZMON_CS = \`Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class YZMON {
  public delegate bool E(IntPtr h, IntPtr hdc, ref RECT r, IntPtr d);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct MI { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)] public string szDevice; }
  [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, E cb, IntPtr d);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool GetMonitorInfo(IntPtr h, ref MI mi);
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr h, int t, out uint x, out uint y);
  public static List<RECT> rects = new List<RECT>();
  public static List<uint> dpis = new List<uint>();
  public static List<bool> prims = new List<bool>();
  public static List<string> devs = new List<string>();
  public static bool Cb(IntPtr h, IntPtr hdc, ref RECT r, IntPtr d) {
    var mi = new MI(); mi.cbSize = Marshal.SizeOf(typeof(MI));
    if (GetMonitorInfo(h, ref mi)) {
      uint dx=0,dy=0; GetDpiForMonitor(h,0,out dx,out dy);
      devs.Add(mi.szDevice); rects.Add(mi.rcMonitor); dpis.Add(dx); prims.Add((mi.dwFlags & 1) == 1);
    }
    return true;
  }
  public static int Scan() {
    rects.Clear(); dpis.Clear(); prims.Clear(); devs.Clear();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, Cb, IntPtr.Zero);
    return rects.Count;
  }
}
'@\`;
              if (dispArg === 'list') {
                const script = \`\${CU_DPI_PRE}
\${YZMON_CS}
$n = [YZMON]::Scan()
$tab = [string][char]9; $nl = [string][char]10
$rows = New-Object System.Collections.Generic.List[string]
$rows.Add(@('LIST', $n) -join $tab)
for ($i=1; $i -le $n; $i++) {
  $rc = [YZMON]::rects[$i-1]
  $w = $rc.R - $rc.L; $h = $rc.B - $rc.T
  if ([YZMON]::prims[$i-1]) { $p = 'primary' } else { $p = 'secondary' }
  $rows.Add(@($i, [YZMON]::devs[$i-1], $rc.L, $rc.T, $w, $h, $p, [YZMON]::dpis[$i-1]) -join $tab)
}
$rows -join $nl\`;
                const r = await ps(ctx.adapter.shell!, script, 30000);
                const displays = parseDisplayListOutput(r.stdout || '');
                if (!displays) throw new Error(\`枚举显示器失败: \${String(r.stderr || r.stdout || '').slice(0, 200)}\`);
                return textResult({
                  displays, count: displays.length,
                  note: \`共 \${displays.length} 块显示器（坐标已按进程 DPI-awareness 统一）。传 display=<index> 只截该屏；该屏截图像素坐标 + originX/originY = 屏幕坐标。序号从 1 开始\`,
                  nextStep: displays.length > 1
                    ? '多屏环境：优先 computer_get_ui_tree(window=...) 读元素，必要时调用 computer_screenshot(display="<index>") 单屏截图（比整虚拟屏更准，无副屏空带）'
                    : '当前单屏，可直接 computer_screenshot() 截全屏，或传 display="1" 显式截取',
                });
              }
              const idx = Number(dispArg);
              const script = \`\${CU_DPI_PRE}
Add-Type -AssemblyName System.Drawing
\${YZMON_CS}
$n = [YZMON]::Scan()
if (\${idx} -lt 1 -or \${idx} -gt $n) { Write-Output ('NOPE' + [string][char]9 + $n); exit 0 }
$rc = [YZMON]::rects[\${idx}-1]
$dev = [YZMON]::devs[\${idx}-1]
$dpi = [YZMON]::dpis[\${idx}-1]
$x = $rc.L; $y = $rc.T; $w = $rc.R - $rc.L; $h = $rc.B - $rc.T
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
$bmp.Save('\${file}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output ('OK' + [string][char]9 + $x + [string][char]9 + $y + [string][char]9 + $w + [string][char]9 + $h + [string][char]9 + $dev + [string][char]9 + $dpi)\`;
              const r = await ps(ctx.adapter.shell!, script, 30000);
              const cap = parseDisplayCaptureOutput(r.stdout || '');
              if (cap.kind === 'out_of_range') {
                return textResult({
                  error: \`display=\${idx} 超出范围，本机共 \${cap.count} 块显示器\`,
                  nextStep: '先传 display="list" 查看各屏编号与布局',
                });
              }
              if (r.exitCode !== 0 || cap.kind !== 'ok') {
                throw new Error(\`单屏截图失败 (display=\${idx}): \${String(r.stderr || r.stdout || '').slice(0, 200)}\`);
              }
              await persistKeep();
              // §3.2 尺寸反校验：CopyFromScreen 用 EnumDisplayMonitors 的权威物理 bounds 建位图，二者必然相等；
              // 这里显式回传 sizeVerified，给上层一个「截到的就是所选那块屏」的确定信号（区别于 desktopCapturer 的 sourceId 回采主屏坑）。
              const sizeVerified = cap.w > 0 && cap.h > 0;
              return textResult({
                file, screenshotUrl,
                display: idx, device: cap.dev, dpi: cap.dpi,
                sizeVerified,
                offsetX: cap.x, offsetY: cap.y, width: cap.w, height: cap.h,
                ...(keptTo ? { keptTo } : {}),
                note: \`单屏截图（第 \${idx} 块，\${cap.dev}）：offsetX/offsetY 为该屏左上角屏幕坐标；截图像素坐标 + offset = 屏幕坐标，可直接喂鼠标工具。该图为整块显示器完整画面，无其它屏干扰、无并集空带。\`,
                nextStep: \`截图已自动注入视觉上下文，直接看图操作；优先用 computer_get_ui_tree + computer_click_element 精准定位元素，必要时按 offsetX/offsetY 换算坐标\`,
              }, { path: keptTo || file, name: path.basename(keptTo || file), category: 'intermediate' });
            }
            const maxSideRaw = (args as Record<string, unknown>)?.max_side;
            const maxSideArg = maxSideRaw === undefined ? 1568 : Number(maxSideRaw);
            const maxSide = Number.isFinite(maxSideArg) && maxSideArg >= 256 ? Math.floor(maxSideArg) : 0;
            const script = \`\${CU_DPI_PRE}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$b = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.X, $b.Y, 0, 0, (New-Object System.Drawing.Size($b.Width, $b.Height)))
$g.Dispose()
$iw = $b.Width; $ih = $b.Height
$ms = \${maxSide}
if ($ms -gt 0 -and [Math]::Max($b.Width, $b.Height) -gt $ms) {
  $f = $ms / [Math]::Max($b.Width, $b.Height)
  $nw = [Math]::Max(1, [int][Math]::Round($b.Width * $f))
  $nh = [Math]::Max(1, [int][Math]::Round($b.Height * $f))
  $final = New-Object System.Drawing.Bitmap($nw, $nh)
  $g2 = [System.Drawing.Graphics]::FromImage($final)
  $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g2.DrawImage($bmp, 0, 0, $nw, $nh)
  $g2.Dispose(); $bmp.Dispose()
  $bmp = $final; $iw = $nw; $ih = $nh
}
$bmp.Save('\${file}', [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output ('OK' + [string][char]9 + $b.X + [string][char]9 + $b.Y + [string][char]9 + $b.Width + [string][char]9 + $b.Height + [string][char]9 + $iw + [string][char]9 + $ih)\`;
            const r = await ps(ctx.adapter.shell!, script, 30000);
            if (r.exitCode !== 0) throw new Error(\`截屏失败: \${r.stderr || r.stdout}\`);
            const [, ox, oy, sw, sh, iw, ih] = r.stdout.trim().split(String.fromCharCode(9));
            await persistKeep();
            const scaleX = Number(sw) > 0 ? Number(iw) / Number(sw) : 1;
            const scaleY = Number(sh) > 0 ? Number(ih) / Number(sh) : 1;
            const scaled = Math.abs(scaleX - 1) > 1e-4 || Math.abs(scaleY - 1) > 1e-4;
            return textResult({
              file, screenshotUrl,
              offsetX: Number(ox),
              offsetY: Number(oy),
              width: Number(iw),
              height: Number(ih),
              ...(scaled ? { screenWidth: Number(sw), screenHeight: Number(sh), screenshotScaleX: +scaleX.toFixed(4), screenshotScaleY: +scaleY.toFixed(4) } : {}),
              ...(keptTo ? { keptTo } : {}),
              note: scaled
                ? \`坐标说明（已预缩放到 \${Number(iw)}×\${Number(ih)}，原 \${sw}×\${sh}）：屏幕坐标 = offset + 截图像素 / scale。即 屏幕X = \${ox} + 像素X / \${scaleX.toFixed(4)}，屏幕Y = \${oy} + 像素Y / \${scaleY.toFixed(4)}。喂给鼠标工具前务必先乘回，否则会点偏。\`
                : '坐标说明：鼠标工具使用屏幕坐标。单屏时与截图像素坐标一致；多屏时需将截图像素坐标加上 offsetX/offsetY。screenshotUrl 供对话界面流式期间展示，与识别无关',
              nextStep: \`截图已自动注入视觉上下文，直接看图操作；优先用 computer_get_ui_tree + computer_click_element 精准定位元素，必要时按 offsetX/offsetY 换算坐标\`,
            }, { path: keptTo || file, name: path.basename(keptTo || file), category: 'intermediate' });
          },
          {},
        ),
    });

    // -- 鼠标点击 --
    ctx.registerTool({
      name: 'computer_mouse_click',
      description: '在屏幕坐标 (x, y) 处点击鼠标。默认左键单击；button 可选 left/right/middle；double=true 为双击。本应用自身窗口默认拒绝操作。★ 优先策略：能拿到语义元素就先 computer_get_ui_tree + computer_click_element（按 ref，稳）；托盘/任务栏右下角/小图标等极小目标优先用键盘快捷键而非像素点击。坐标像素来自截图时，若截图带 screenshotScale（预缩放）需先乘回屏幕坐标。返回 clickStatus=confirmed 表示光标确已落到目标点；unverifiable 表示落点与目标不符（DPI/副屏边界/系统钳制），应改用元素或键盘。★ macOS 的绝对坐标点击恒为 unverifiable（osascript 无法回读全局光标、对自绘/Electron 目标常不命中），在 macOS 上请优先键盘快捷键 / computer_click_element',
      inputSchema: {
        type: 'object',
        properties: {
          x: { type: 'number', description: '屏幕 X 坐标（截图像素坐标 + offsetX）' },
          y: { type: 'number', description: '屏幕 Y 坐标（截图像素坐标 + offsetY）' },
          button: { type: 'string', enum: ['left', 'right', 'middle'], description: '默认 left' },
          double: { type: 'boolean', description: '是否双击，默认 false' },
        },
        required: ['x', 'y'],
      },
      execute: (args) => {
        const x = numArg(args.x, 'x');
        const y = numArg(args.y, 'y');
        const button = (args.button as 'left' | 'right' | 'middle') || 'left';
        const double = !!args.double;
        return runOp(
          'mouse_click',
          async () => {
            const startedAt = Date.now();
            if (MAC) {
              if (button !== 'left' || double) {
                throw new Error('macOS 适配 v1 仅支持左键单击（右键/双击暂不支持）');
              }
              const r = await osa(ctx.adapter.shell!, \`tell application "System Events" to click at {\${x}, \${y}}\`);
              if (r.exitCode !== 0) throw new Error(\`点击失败: \${r.stderr || r.stdout}\`);
              // §5.2/§2.3 macOS 适配：AppleScript \`click at\` 是绝对坐标点击、对自绘/Electron 目标常「回显成功却没真正命中」，
              // 且 osascript 无法廉价读回全局光标位置，故与 Windows 一致地如实标 unverifiable（而非盲报确认），引导改用键盘/元素通道。
              const macStaleHint = pixelFreshnessHint(Date.now(), lastScreenshotAt, CU_PIXEL_FRESH_MS);
              const receipt = createExecutionReceipt({
                target: 'desktop', action: 'computer_mouse_click', ok: true, startedAt,
                evidence: [{ kind: 'note', summary: \`macOS 左键单击 (\${x}, \${y}) → 绝对坐标点击不可回读 · unverifiable\${macStaleHint ? ' · 像素或过期' : ''}\` }],
              });
              return textResult({
                ok: true, clickStatus: 'unverifiable',
                hint: 'macOS 绝对坐标 click at 无法确认落点（对自绘/Electron 目标常不命中），建议优先键盘快捷键或 computer_click_element',
                ...(macStaleHint ? { pixelFreshnessHint: macStaleHint } : {}),
                receipt,
              }, { executionReceipt: receipt });
            }
            const r = await ps(ctx.adapter.shell!, clickScript(x, y, button, double));
            if (r.exitCode === 2 || r.stdout.startsWith('BLOCKED')) {
              throw new Error(\`目标点落在本应用自身窗口（\${r.stdout.split(String.fromCharCode(9))[1] || ''}），已拒绝。如确需操作请在插件配置开启 allowSelfWindowClick\`);
            }
            if (r.exitCode !== 0) throw new Error(\`点击失败: \${r.stderr || r.stdout}\`);
            // §5.2 动作结果状态：回读光标最终位置，判定本次注入坐标是否真的落点（confirmed / unverifiable）。
            const out = String(r.stdout || '').replace(/^\\uFEFF/, '').trim();
            const oc = out.split(String.fromCharCode(9));
            const cx = Number(oc[1]);
            const cy = Number(oc[2]);
            const cursorConfirmed = Number.isFinite(cx) && Number.isFinite(cy)
              && Math.abs(cx - x) <= 1 && Math.abs(cy - y) <= 1;
            const clickStatus = cursorConfirmed ? 'confirmed' : 'unverifiable';
            // §5.3 像素新鲜度：同一次决策批量动作都贴着同一个 lastScreenshotAt → 正常都在窗口内、无提示；
            // 只有「距最近一次截屏已超过窗口」才给滞后提示（默认关，env YZ_CU_PIXEL_FRESH_MS 开启）。
            const staleHint = pixelFreshnessHint(Date.now(), lastScreenshotAt, CU_PIXEL_FRESH_MS);
            const receipt = createExecutionReceipt({
              target: 'desktop', action: 'computer_mouse_click', ok: true, startedAt,
              evidence: [{
                kind: 'note',
                summary: \`\${button}\${double ? ' double ' : ' '}click @ (\${x}, \${y}) → 光标落点 (\${Number.isFinite(cx) ? cx : '?'}, \${Number.isFinite(cy) ? cy : '?'}) · \${clickStatus}\${staleHint ? ' · 像素或过期' : ''}\`,
                data: { x, y, cursor: [cx, cy], cursorConfirmed, status: clickStatus, ...(staleHint ? { pixelStale: true } : {}) },
              }],
            });
            return textResult({
              ok: true, clickStatus, ...(Number.isFinite(cx) && Number.isFinite(cy) ? { cursor: { x: cx, y: cy } } : {}),
              ...(!cursorConfirmed ? { hint: '光标落点与目标不符（或被系统钳制），可能 DPI 缩放/副屏边界，建议改用 computer_get_ui_tree + computer_click_element 或键盘' } : {}),
              ...(staleHint ? { pixelFreshnessHint: staleHint } : {}),
              receipt,
            }, { executionReceipt: receipt });
          },
          { x, y, button, double },
        );
      },
    });

    // -- 鼠标移动 --
    ctx.registerTool({
      name: 'computer_mouse_move',
      description: '将鼠标指针移动到屏幕坐标 (x, y)（不点击）',
      inputSchema: {
        type: 'object',
        properties: { x: { type: 'number' }, y: { type: 'number' } },
        required: ['x', 'y'],
      },
      execute: (args) => {
        const x = numArg(args.x, 'x');
        const y = numArg(args.y, 'y');
        return runOp(
          'mouse_move',
          async () => {
            if (MAC) throw new Error('macOS 适配 v1 不支持纯鼠标移动（可改用 mouse_click）');
            const r = await ps(ctx.adapter.shell!, \`\${PS_BASE}\\n[CU]::SetCursorPos(\${x}, \${y}) | Out-Null\\nWrite-Output 'OK'\`);
            if (r.exitCode !== 0) throw new Error(\`移动失败: \${r.stderr || r.stdout}\`);
            return textOut(\`OK: moved to (\${x}, \${y})\`);
          },
          { x, y },
        );
      },
    });

    // -- 拖拽 --
    ctx.registerTool({
      name: 'computer_mouse_drag',
      description: '按住左键从 (fromX, fromY) 拖拽到 (toX, toY)，用于移动文件、滑动选择等',
      inputSchema: {
        type: 'object',
        properties: {
          fromX: { type: 'number' }, fromY: { type: 'number' },
          toX: { type: 'number' }, toY: { type: 'number' },
        },
        required: ['fromX', 'fromY', 'toX', 'toY'],
      },
      execute: (args) => {
        const fx = numArg(args.fromX, 'fromX');
        const fy = numArg(args.fromY, 'fromY');
        const tx = numArg(args.toX, 'toX');
        const ty = numArg(args.toY, 'toY');
        return runOp(
          'mouse_drag',
          async () => {
            if (MAC) throw new Error('macOS 适配 v1 不支持鼠标拖拽');
            const steps = Math.min(60, Math.max(5, Math.round(Math.hypot(tx - fx, ty - fy) / 10)));
            const script = \`\${PS_BASE}
[CU]::SetCursorPos(\${fx}, \${fy}) | Out-Null
Start-Sleep -Milliseconds 100
[CU]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
Start-Sleep -Milliseconds 120
for ($i = 1; $i -le \${steps}; $i++) {
  $cx = \${fx} + [int]((\${tx} - \${fx}) * $i / \${steps})
  $cy = \${fy} + [int]((\${ty} - \${fy}) * $i / \${steps})
  [CU]::SetCursorPos($cx, $cy) | Out-Null
  Start-Sleep -Milliseconds 15
}
Start-Sleep -Milliseconds 80
[CU]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
Write-Output 'OK'\`;
            const r = await ps(ctx.adapter.shell!, script, 30000);
            if (r.exitCode !== 0) throw new Error(\`拖拽失败: \${r.stderr || r.stdout}\`);
            return textOut(\`OK: dragged (\${fx}, \${fy}) -> (\${tx}, \${ty})\`);
          },
          { fromX: fx, fromY: fy, toX: tx, toY: ty },
        );
      },
    });

    // -- 滚动 --
    ctx.registerTool({
      name: 'computer_scroll',
      description: '在坐标 (x, y) 处滚动滚轮。direction: up/down；notches 格数（默认 3）',
      inputSchema: {
        type: 'object',
        properties: {
          x: { type: 'number' }, y: { type: 'number' },
          direction: { type: 'string', enum: ['up', 'down'] },
          notches: { type: 'number', description: '默认 3' },
        },
        required: ['x', 'y', 'direction'],
      },
      execute: (args) => {
        const x = numArg(args.x, 'x');
        const y = numArg(args.y, 'y');
        const direction = args.direction === 'down' ? 'down' : 'up';
        const notches = Math.min(20, Math.max(1, Number(args.notches) || 3));
        return runOp(
          'scroll',
          async () => {
            const startedAt = Date.now();
            if (MAC) throw new Error('macOS 适配 v1 不支持滚轮模拟');
            const delta = direction === 'up' ? 120 : -120;
            const script = \`\${PS_BASE}
[CU]::SetCursorPos(\${x}, \${y}) | Out-Null
Start-Sleep -Milliseconds 60
for ($i = 0; $i -lt \${notches}; $i++) {
  [CU]::mouse_event(0x0800,0,0,\${delta},[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
}
Write-Output 'OK'\`;
            const r = await ps(ctx.adapter.shell!, script);
            if (r.exitCode !== 0) throw new Error(\`滚动失败: \${r.stderr || r.stdout}\`);
            const receipt = createExecutionReceipt({
              target: 'desktop', action: 'computer_scroll', ok: true, startedAt,
              evidence: [{ kind: 'note', summary: \`滚动 \${direction} x\${notches} @ (\${x}, \${y})\` }],
            });
            return textResult({ ok: true, receipt }, { executionReceipt: receipt });
          },
          { x, y, direction, notches },
        );
      },
    });

    // -- 键入文本 --
    ctx.registerTool({
      name: 'computer_type',
      description: '向前台窗口键入文本（模拟键盘输入）。输入前请确认目标窗口已激活',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', description: '要键入的文本' } },
        required: ['text'],
      },
      execute: (args) => {
        const text = String(args.text ?? '');
        if (!text) return Promise.resolve(errResult(new Error('text 不能为空')));
        return runOp(
          'type',
          async () => {
            const startedAt = Date.now();
            if (MAC) {
              if (/[^\\x00-\\x7F]/.test(text)) {
                throw new Error('macOS keystroke 不支持非 ASCII 字符（中文等），请改用剪贴板粘贴');
              }
              const r = await osa(ctx.adapter.shell!, \`tell application "System Events" to keystroke "\${osaStr(text)}"\`);
              if (r.exitCode !== 0) throw new Error(\`键入失败: \${r.stderr || r.stdout}\`);
              const receipt = createExecutionReceipt({
                target: 'desktop', action: 'computer_type', ok: true, startedAt,
                evidence: [{ kind: 'note', summary: \`键盘输入 \${text.length} 字符\` }],
              });
              return textResult({ ok: true, receipt }, { executionReceipt: receipt });
            }
            const script = \`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${b64Arg(text)}'))
$text = [regex]::Replace($text, '([+^%~(){}\\\\[\\\\]])', '{$1}')
[System.Windows.Forms.SendKeys]::SendWait($text)
Write-Output 'OK'\`;
            const r = await ps(ctx.adapter.shell!, script);
            if (r.exitCode !== 0) throw new Error(\`键入失败: \${r.stderr || r.stdout}\`);
            const receipt = createExecutionReceipt({
              target: 'desktop', action: 'computer_type', ok: true, startedAt,
              evidence: [{ kind: 'note', summary: \`键盘输入 \${text.length} 字符\` }],
            });
            return textResult({ ok: true, receipt }, { executionReceipt: receipt });
          },
          { length: text.length },
        );
      },
    });
    // -- 组合键 --
    ctx.registerTool({
      name: 'computer_press_key',
      description:
        '按下组合键，如 keys=["ctrl","c"]、["alt","tab"]、["f5"]。支持修饰符 ctrl/alt/shift 与 enter/tab/esc/方向键/f1-f12 等。Win 键、Alt+F4、Ctrl+Alt+Del 等危险组合已列入黑名单',
      inputSchema: {
        type: 'object',
        properties: { keys: { type: 'array', items: { type: 'string' }, description: '按键序列，如 ["ctrl","shift","t"]' } },
        required: ['keys'],
      },
      execute: (args) => {
        try {
          const keys = Array.isArray(args.keys) ? args.keys.map(String) : [];
          assertComboAllowed(keys);
          return runOp(
            'press_key',
            async () => {
              const startedAt = Date.now();
              if (MAC) {
                const script = buildMacKeyScript(keys);
                const r = await osa(ctx.adapter.shell!, script);
                if (r.exitCode !== 0) throw new Error(\`按键失败: \${r.stderr || r.stdout}\`);
                const receipt = createExecutionReceipt({
                  target: 'desktop', action: 'computer_press_key', ok: true, startedAt,
                  evidence: [{ kind: 'note', summary: \`按键 \${keys.join('+')}\` }],
                });
                return textResult({ ok: true, receipt }, { executionReceipt: receipt });
              }
              const sendKeysSeq = buildSendKeys(keys).replace(/'/g, "''");
              const script = \`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('\${sendKeysSeq}')
Write-Output 'OK'\`;
              const r = await ps(ctx.adapter.shell!, script);
              if (r.exitCode !== 0) throw new Error(\`按键失败: \${r.stderr || r.stdout}\`);
              const receipt = createExecutionReceipt({
                target: 'desktop', action: 'computer_press_key', ok: true, startedAt,
                evidence: [{ kind: 'note', summary: \`按键 \${keys.join('+')}\` }],
              });
              return textResult({ ok: true, receipt }, { executionReceipt: receipt });
            },
            { keys },
          );
        } catch (e) {
          return Promise.resolve(errResult(e));
        }
      },
    });

    // -- 窗口枚举 --
    ctx.registerTool({
      name: 'computer_list_windows',
      description:
        '枚举当前可见顶层窗口（分页返回：默认第 1 页、每页 20 条，翻页传 page=2、3…，先看 total/totalPages）。' +
        '返回按进程聚合的 apps 摘要 + windows 当前页明细。可用 processName 过滤（如 "WeChat"），用 pageSize 控制每页条数；每个窗口含 pid/进程名/exe路径/标题/矩形。' +
        'windows 为空但有运行中的目标程序时，看 noTitleWindows/noTitleCount：可见但标题读不到的窗口（常见于目标程序以更高权限运行、UIPI 拦截标题读取，或托盘窗口）会列在那里，可按 pid 用 computer_activate_window 激活。' +
        '配套 computer_list_processes（运行中的程序）与 computer_list_installed_apps（已安装应用）可辅助"先查再操作"',
      inputSchema: {
        type: 'object',
        properties: {
          processName: { type: 'string', description: '只返回该进程名的窗口（如 WeChat、notepad），不区分大小写，子串匹配' },
          page: { type: 'number', description: '页码，从 1 开始，默认 1' },
          pageSize: { type: 'number', description: '每页窗口数，默认 20，最大 100' },
        },
      },
      execute: (args) =>
        runOp(
          'list_windows',
          async () => {
            if (MAC) {
              const r = await osa(
                ctx.adapter.shell!,
                'tell application "System Events" to get name of every application process whose background only is false',
              );
              if (r.exitCode !== 0) throw new Error(\`窗口枚举失败: \${r.stderr || r.stdout}\`);
              const names = r.stdout.trim().split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50);
              return textResult({
                windows: names.map((n) => ({ process: n, title: n })),
                note: 'macOS v1 仅返回前台应用进程名（可将其作为 activate_window 的 title 使用）',
              });
            }
            const procFilter = args.processName ? String(args.processName) : '';
            const pageN = Math.max(1, Math.floor(Number(args.page) || 1));
            const pageSizeN = Math.min(100, Math.max(5, Math.floor(Number(args.pageSize) || 20)));
            const filterJson = JSON.stringify({ processName: procFilter });
            const script = \`\${PS_BASE}
$filterJson = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${b64Arg(filterJson)}'))
$page = [int]\${pageN}
$pageSize = [int]\${pageSizeN}
$fo = $filterJson | ConvertFrom-Json
$procFilter = if ($fo.processName) { $fo.processName } else { $null }
$lines = [CU]::ListWindowsAll() -split ([string][char]10) | Where-Object { $_ }
$pids = @()
foreach ($l in $lines) { $pids += [int]($l -split ([string][char]9))[0] }
$procMap = @{}
if ($pids.Count -gt 0) {
  Get-Process -Id ($pids | Select-Object -Unique) -ErrorAction SilentlyContinue | ForEach-Object { $procMap[[string]$_.Id] = @{ name = $_.ProcessName; exePath = $_.Path } }
}
$all = @()
$noTitle = @()
foreach ($l in $lines) {
  $p = $l -split ([string][char]9), 3
  $r = $p[2] -split ','
  $m = $procMap[[string]$p[0]]
  if ([string]$p[1] -eq '') {
    $noTitle += [pscustomobject]@{ pid = [int]$p[0]; process = $m.name; rect = @{ left = [int]$r[0]; top = [int]$r[1]; right = [int]$r[2]; bottom = [int]$r[3] } }
    continue
  }
  $all += [pscustomobject]@{ pid = [int]$p[0]; process = $m.name; exePath = $m.exePath; title = $p[1]; rect = @{ left = [int]$r[0]; top = [int]$r[1]; right = [int]$r[2]; bottom = [int]$r[3] } }
}
if ($procFilter) { $all = @($all | Where-Object { $_.process -and $_.process -like "*$procFilter*" }) }
$apps = $all | Group-Object process | Select-Object @{ n = 'process'; e = { $_.Name } }, @{ n = 'windowCount'; e = { $_.Count } } | Sort-Object process
$out = @($all | Select-Object -First ($page * $pageSize) | Select-Object -Last $pageSize)
[pscustomobject]@{ total = @($all).Count; page = $page; pageSize = $pageSize; totalPages = [math]::Ceiling(@($all).Count / $pageSize); apps = $apps; windows = $out; noTitleCount = @($noTitle).Count; noTitleWindows = @($noTitle | Select-Object -First 12) } | ConvertTo-Json -Compress -Depth 4\`;
            const r = await ps(ctx.adapter.shell!, script);
            if (r.exitCode !== 0) throw new Error(\`窗口枚举失败: \${r.stderr || r.stdout}\`);
            let result: unknown = { total: 0, apps: [], windows: [] };
            try {
              const parsed = JSON.parse(r.stdout.trim() || '{}');
              result = parsed && typeof parsed === 'object' ? parsed : { total: 0, apps: [], windows: [] };
            } catch {
              throw new Error('窗口枚举输出解析失败');
            }
            return textResult(result);
          },
          {},
        ),
    });

    // -- 激活窗口 --
    ctx.registerTool({
      name: 'computer_activate_window',
      description: '将窗口前置激活。传 pid（优先，来自 computer_list_windows/list_processes）或 title（标题包含匹配，不区分大小写）；pid 激活失败会自动退回按 title 匹配',
      inputSchema: {
        type: 'object',
        properties: {
          pid: { type: 'number', description: '进程 ID' },
          title: { type: 'string', description: '窗口标题（包含匹配）' },
        },
      },
      execute: (args) => {
        const pid = args.pid != null ? numArg(args.pid, 'pid') : null;
        const title = args.title != null ? String(args.title) : null;
        if (pid == null && !title) return Promise.resolve(errResult(new Error('pid 与 title 至少传一个')));
        return runOp(
          'activate_window',
          async () => {
            if (MAC) {
              let appName = title || '';
              if (pid != null) {
                const ps1 = await ctx.adapter.shell!.exec('ps', ['-p', String(pid), '-o', 'comm=']);
                if (ps1.exitCode !== 0 || !ps1.stdout.trim()) throw new Error(\`未找到进程 pid=\${pid}\`);
                appName = path.basename(ps1.stdout.trim());
              }
              if (!appName) throw new Error('macOS 激活需要 pid 或应用名（title 参数）');
              const r = await osa(ctx.adapter.shell!, \`tell application "\${osaStr(appName)}" to activate\`);
              if (r.exitCode !== 0) throw new Error(\`激活失败（应用 "\${appName}" 可能未安装或未运行）: \${r.stderr || r.stdout}\`);
              return textOut(\`OK: activated app "\${appName}"\`);
            }
            const script = \`\${PS_BASE}
$pidArg = \${pid != null ? pid : '0'}
$title = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${b64Arg(title ?? '')}'))
$ok = $false
if ($pidArg -gt 0) {
  try {
    $p = Get-Process -Id $pidArg -ErrorAction Stop
    $h = $p.MainWindowHandle
    if ($h -ne [IntPtr]::Zero) {
      [CU]::ShowWindow($h, 9) | Out-Null
      [CU]::SetForegroundWindow($h) | Out-Null
      $ok = $true
    }
  } catch {}
  if (-not $ok) { $ok = [CU]::ActivateByPid([uint32]$pidArg) }
}
if (-not $ok -and $title) { $ok = [CU]::ActivateByTitle($title) }
if (-not $ok) { Write-Output 'NOT_FOUND'; exit 1 }
Write-Output 'OK'\`;
            const r = await ps(ctx.adapter.shell!, script);
            if (r.stdout.includes('NOT_FOUND')) {
              throw new Error(
                \`未找到目标窗口（pid=\${pid ?? ''} title=\${title ?? ''}）。\` +
                \`可先用 computer_list_windows(processName=...) 或 computer_list_processes(nameFilter=...) 查到有效 pid/标题再激活\`,
              );
            }
            if (r.exitCode !== 0) {
              // 脚本执行失败（环境/语法等），保留原始报错，不再伪装成"未找到窗口"
              throw new Error(\`激活执行失败: \${r.stderr || r.stdout || \`exitCode=\${r.exitCode}\`}\`);
            }
            return textOut(\`OK: activated \${pid != null ? \`pid \${pid}\` : \`title ~ \${title}\`}\`);
          },
          { pid, title },
        );
      },
    });

    // -- 启动应用 --
    ctx.registerTool({
      name: 'computer_open_app',
      description:
        '启动本机应用（如 notepad、mspaint、calc 或 exe 绝对路径）。仅支持启动，不支持传参；危险命令（shutdown/taskkill/format 等）已列入黑名单',
      inputSchema: {
        type: 'object',
        properties: { target: { type: 'string', description: '应用名或 exe 绝对路径' } },
        required: ['target'],
      },
      execute: (args) => {
        try {
          const target = String(args.target ?? '').trim();
          assertAppAllowed(target);
          return runOp(
            'open_app',
            async () => {
              if (MAC) {
                const r = /[/\\\\]/.test(target)
                  ? await ctx.adapter.shell!.exec('open', [target])
                  : await ctx.adapter.shell!.exec('open', ['-a', target]);
                if (r.exitCode !== 0) throw new Error(\`启动失败: \${r.stderr || r.stdout}\`);
                return textOut(\`OK: started \${target}\`);
              }
              const script = \`\${PS_BASE}
$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${b64Arg(target)}'))
if (-not [IO.File]::Exists($target)) {
  $ap = $null
  $exeName = [IO.Path]::GetFileName($target)
  if ($exeName -notmatch '[\\\\\\\\/]') {
    foreach ($hive in @('HKLM:\\\\SOFTWARE\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\App Paths', 'HKCU:\\\\SOFTWARE\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\App Paths')) {
      $k = Join-Path $hive $exeName
      if (-not ($k -like '*.exe')) { $k = $k + '.exe' }
      if (Test-Path $k) { $v = (Get-ItemProperty $k).'(default)'; if ($v -and [IO.File]::Exists($v)) { $ap = $v; break } }
    }
  }
  if (-not $ap) {
    $nm = [IO.Path]::GetFileNameWithoutExtension($target)
    $names = @($nm)
    if ($nm -match '^wechat$') { $names += '微信' }
    $lnkDirs = @("$env:APPDATA\\\\Microsoft\\\\Windows\\\\Start Menu\\\\Programs", "$env:ProgramData\\\\Microsoft\\\\Windows\\\\Start Menu\\\\Programs")
    foreach ($n in $names) {
      $lnk = Get-ChildItem $lnkDirs -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue |
        Where-Object { $_.BaseName -like ("*" + $n + "*") } |
        Sort-Object @{Expression={ $_.BaseName -eq $n };Descending=$true}, FullName | Select-Object -First 1
      if ($lnk) {
        $tp = $null
        try { $tp = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk.FullName).TargetPath } catch {}
        if ($tp -and [IO.File]::Exists($tp)) { $ap = $tp } else { $ap = $lnk.FullName }
      }
    }
  }
  if ($ap) { $target = $ap }
}
$name = [System.IO.Path]::GetFileNameWithoutExtension($target)
$candidates = Get-Process -ErrorAction SilentlyContinue | Where-Object {
  $_.ProcessName -eq $name -or ($_.Path -and ([System.IO.Path]::GetFileNameWithoutExtension($_.Path)) -eq $name)
}
if ($candidates) {
  $proc = $candidates[0]
  $h = $proc.MainWindowHandle
  if ($h -eq [IntPtr]::Zero) {
    $ok = [CU]::ActivateByPid([uint32]$proc.Id)
    if (-not $ok) { Write-Output ('RUNNING_NO_WINDOW' + [string][char]9 + $proc.Id); exit 0 }
  } else {
    [CU]::ShowWindow($h, 9) | Out-Null
    [CU]::SetForegroundWindow($h) | Out-Null
  }
  Write-Output ('ALREADY_RUNNING' + [string][char]9 + $proc.Id)
} else {
  Start-Process -FilePath $target
  Write-Output 'STARTED'
}\`;
              const r = await ps(ctx.adapter.shell!, script);
              if (r.exitCode !== 0) throw new Error(\`启动失败: \${r.stderr || r.stdout}\`);
              const outLine = (r.stdout || '').trim();
              if (outLine.startsWith('ALREADY_RUNNING')) {
                const pidv = outLine.split(String.fromCharCode(9))[1] || '';
                return textOut(\`OK: \${target} 已在运行，已激活其窗口（pid \${pidv}），未重复启动\`);
              }
              if (outLine.startsWith('RUNNING_NO_WINDOW')) {
                const pidv = outLine.split(String.fromCharCode(9))[1] || '';
                return textOut(\`OK: \${target} 已在运行（pid \${pidv}）但无可见窗口可激活（可能是托盘程序）\`);
              }
              return textOut(\`OK: started \${target}\`);
            },
            { target },
          );
        } catch (e) {
          return Promise.resolve(errResult(e));
        }
      },
    });

    // -- 已安装应用列表（含安装目录 / 主程序路径） --
    ctx.registerTool({
      name: 'computer_list_installed_apps',
      description:
        '列出本机已安装的应用（来自卸载注册表）：名称 / 版本 / 发布者 / 安装目录 / 主程序 exe 路径 / exeExists（exe 是否真实存在）。' +
        'nameFilter 不区分大小写，匹配名称、安装目录、exe 路径与注册表键名（中文应用名如「微信」用中文名或英文目录名如 Weixin 过滤）。' +
        '同名列出多条时选 exeExists=true 的（false 的是卸载残留）。这是"应用目录"，配合 computer_open_app 使用——拿不准目标叫什么、exe 路径在哪时先查它，避免盲目启动',
      inputSchema: {
        type: 'object',
        properties: {
          nameFilter: { type: 'string', description: '按名称子串过滤（如 微信、WeChat、Office），不区分大小写' },
          limit: { type: 'number', description: '最多返回条数，默认 250，最大 500' },
        },
      },
      execute: (args) =>
        runOp(
          'list_installed_apps',
          async () => {
            if (MAC) {
              const r = await osa(ctx.adapter.shell!, 'tell application "System Events" to get name of every application process whose background only is false');
              if (r.exitCode !== 0) throw new Error(\`应用枚举失败: \${r.stderr || r.stdout}\`);
              return textResult({ apps: r.stdout.trim().split(',').map((s) => s.trim()).filter(Boolean).map((n) => ({ name: n })), note: 'macOS v1 仅返回已运行应用名，安装清单暂不可用' });
            }
            const nameFilter = args.nameFilter ? String(args.nameFilter).replace(/['"\`]/g, '') : '';
            const limitN = Math.min(500, Math.max(1, Number(args.limit) || 250));
            const script = \`$paths = @(
  'HKLM:\\\\SOFTWARE\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall\\\\*',
  'HKLM:\\\\SOFTWARE\\\\WOW6432Node\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall\\\\*',
  'HKCU:\\\\SOFTWARE\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall\\\\*'
)
$out = @()
foreach ($p in $paths) {
  Get-ItemProperty $p -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName } | ForEach-Object {
    $icon = ($_.DisplayIcon -replace ',.*$','') -replace '"',''
    $out += [pscustomobject]@{
      name = $_.DisplayName
      version = $_.DisplayVersion
      publisher = $_.Publisher
      installLocation = $_.InstallLocation
      exePath = $icon
      regKey = $_.PSChildName
    }
  }
}
$q = '\${nameFilter}'
$filtered = $out | Where-Object {
  ($_.name -like "*$q*") -or ($_.installLocation -like "*$q*") -or ($_.exePath -like "*$q*") -or ($_.regKey -like "*$q*")
}
foreach ($a in $filtered) {
  $ok = $false
  if ($a.exePath) { $ok = [IO.File]::Exists($a.exePath) }
  $a | Add-Member -NotePropertyName exeExists -NotePropertyValue $ok
}
$filtered | Sort-Object @{Expression='exeExists';Descending=$true}, name | Select-Object -First \${limitN} | ConvertTo-Json -Compress -Depth 3\`;
            const r = await ps(ctx.adapter.shell!, script);
            if (r.exitCode !== 0) throw new Error(\`应用枚举失败: \${r.stderr || r.stdout}\`);
            let apps: unknown = [];
            try {
              const parsed = JSON.parse(r.stdout.trim() || '[]');
              apps = Array.isArray(parsed) ? parsed : [parsed];
            } catch {
              throw new Error('应用枚举输出解析失败');
            }
            return textResult({ apps });
          },
          {},
        ),
    });

    // -- 运行中程序清单 --
    ctx.registerTool({
      name: 'computer_list_processes',
      description:
        '列出本机正在运行的程序（进程）：pid / 进程名 / exe 完整路径 / 主窗口标题 / 内存占用。' +
        '这是"已运行程序清单"，配合 computer_open_app 的"智能打开"使用——先用它确认目标是否已运行、拿到进程名/路径，再决定激活还是启动',
      inputSchema: {
        type: 'object',
        properties: {
          nameFilter: { type: 'string', description: '按进程名/路径子串过滤（如 WeChat、chrome），不区分大小写' },
          limit: { type: 'number', description: '最多返回条数，默认 200，最大 500' },
        },
      },
      execute: (args) =>
        runOp(
          'list_processes',
          async () => {
            if (MAC) {
              const r = await osa(ctx.adapter.shell!, 'tell application "System Events" to get name of every application process whose background only is false');
              if (r.exitCode !== 0) throw new Error(\`进程枚举失败: \${r.stderr || r.stdout}\`);
              const names = r.stdout.trim().split(',').map((s) => s.trim()).filter(Boolean);
              return textResult({ processes: names.map((n) => ({ name: n })), note: 'macOS v1 仅返回前台应用进程名' });
            }
            const nameFilter = args.nameFilter ? String(args.nameFilter) : '';
            const limitN = Math.min(500, Math.max(1, Number(args.limit) || 200));
            const script = \`Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like "*\${nameFilter}*" -or ($_.Path -and $_.Path -like "*\${nameFilter}*") } | ForEach-Object {
  [pscustomobject]@{
    pid = $_.Id
    name = $_.ProcessName
    exePath = $_.Path
    mainWindowTitle = $_.MainWindowTitle
    memoryMB = [math]::Round($_.WorkingSet / 1MB, 1)
  }
} | Sort-Object name | Select-Object -First \${limitN} | ConvertTo-Json -Compress -Depth 3\`;
            const r = await ps(ctx.adapter.shell!, script);
            if (r.exitCode !== 0) throw new Error(\`进程枚举失败: \${r.stderr || r.stdout}\`);
            let processes: unknown = [];
            try {
              const parsed = JSON.parse(r.stdout.trim() || '[]');
              processes = Array.isArray(parsed) ? parsed : [parsed];
            } catch {
              throw new Error('进程枚举输出解析失败');
            }
            return textResult({ processes });
          },
          {},
        ),
    });

    /**
     * 只读通道：与 runOp 一样记审计，但**不计入 maxOps 输入操作上限**。
     * 理由：maxOps 防的是输入自动化失控（狂点狂敲）；体检/读设置是只读的，
     * 让它们吃掉配额会导致「诊断阶段把配额用完、真要点击时被拦」，属于自伤。
     */
    const runRead = async (
      op: string,
      fn: () => Promise<McpCallResult>,
      auditDetail: Record<string, unknown>,
    ): Promise<McpCallResult> => {
      try {
        const result = await fn();
        try {
          await pushPluginAudit(ctx.storage, { t: Date.now(), op, detail: auditDetail, readOnly: true });
        } catch {
          /* 审计失败不阻断操作 */
        }
        return result;
      } catch (e) {
        return errResult(e);
      }
    };

    // ===== 只读体检：整机 / 显示 / 配色配置 =====
    // 存在的意义：视觉模型不可用时，智能体靠截图+OCR 会直接卡死；本工具给出**客观参数**，
    // 让诊断不再依赖"看懂画面"。零风险、无需确认、可默认开启。
    ctx.registerTool({
      name: 'computer_system_info',
      description:
        '读取本机系统与显示配置（只读，不做任何修改，无需用户确认）。一次返回：' +
        '操作系统版本/构建号/架构/安装与开机时间/运行时长；整机厂商型号与内存；' +
        '显卡型号/驱动版本与日期/当前分辨率/刷新率；显示器面板厂商与型号（EDID）、序列号、生产年份；' +
        '每块屏幕的设备名/分辨率/是否主屏/DPI 与缩放百分比；应用与系统的明暗主题、透明效果；' +
        '强调色；高对比度开关；颜色滤镜开关与类型；夜间模式开关（启发式）；ICC 色彩配置文件关联与已装配置文件清单。' +
        '★ 排查"屏幕颜色不对/发灰/发蓝/太刺眼、界面变暗、字体模糊、缩放不对"时**先调本工具**：' +
        '它不依赖看图，能直接区分「系统配色被改」还是「显卡驱动输出/ICC 导致」，避免在设置界面里瞎点。' +
        '若发现问题需要修改，用 computer_os_settings 改设置、computer_monitor_control 调亮度对比度；' +
        '色温/伽马/ICC 这类脚本改不了的项，用 computer_open_panel 打开对应设置页让用户自己点。' +
        '★ 涉及"界面颜色不对"时，必须先跑本工具拿到客观参数，再决定改什么——不要凭截图猜测',
      inputSchema: {
        type: 'object',
        properties: {
          sections: {
            type: 'string',
            description:
              '可选。只看某几类信息，逗号分隔：os（系统）/hardware（整机与显卡）/display（显示器与缩放）' +
              '/appearance（主题/强调色/对比度/滤镜/夜间模式）/icc（色彩配置文件）。留空=全部返回',
          },
        },
      },
      execute: (args) =>
        runRead(
          'system_info',
          async () => {
            if (MAC) {
              const r = await osa(ctx.adapter.shell!, 'return (system version of (system info))', 20000);
              return textOut(\`macOS 暂只支持基础信息（深度体检目前仅 Windows）：系统版本 \${(r.stdout || '').trim()}\`);
            }
            const r = await ps(ctx.adapter.shell!, SYSTEM_INFO_SCRIPT, 40000);
            if (r.exitCode !== 0 && !r.stdout.trim()) {
              throw new Error(\`系统体检失败: \${(r.stderr || r.stdout || '未知错误').slice(0, 300)}\`);
            }
            const info = parseSystemInfo(r.stdout);
            // 按 sections 过滤（未指定则全量）
            const wanted = String((args as Record<string, unknown>)?.sections ?? '')
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean);
            const want = (name: string) => wanted.length === 0 || wanted.includes(name);
            const all = wanted.length === 0;
            const payload: Record<string, unknown> = {};
            if (want('os')) { payload.os = info.os; payload.computer = info.computer; }
            if (want('hardware')) payload.gpus = info.gpus;
            if (want('display')) { payload.monitors = info.monitors; payload.screens = info.screens; payload.systemDpi = info.systemDpi; }
            if (want('appearance')) {
              payload.theme = info.theme;
              payload.dwm = info.dwm;
              payload.highContrast = info.highContrast;
              payload.colorFilter = info.colorFilter;
              payload.nightLight = info.nightLight;
            }
            if (want('icc')) payload.icc = info.icc;
            if (all) {
              payload.note =
                '夜间模式为启发式判断（Windows 无公开 API 读该状态）；色温/伽马/饱和度属显卡驱动私有通道，' +
                '本工具只能读系统层与显示器层参数。修改用 computer_os_settings / computer_monitor_control';
            }
            return textResult(payload);
          },
          {},
        ),
    });

    // ===== 系统管理类工具（高危：必须先经用户确认，参数 confirm=true 才执行） =====

    /** 高危操作确认闸门：未确认直接报错，引导智能体先 confirm_user */
    function requireConfirm(args: Record<string, unknown>, what: string): void {
      if (args.confirm !== true) {
        throw new Error(
          \`\${what} 属于高危操作：必须先向用户确认（建议调用 confirm_user 列出将执行的操作与影响），用户同意后在参数中传 confirm: true 再执行\`,
        );
      }
    }

    // -- 卸载应用 --
    ctx.registerTool({
      name: 'computer_uninstall_app',
      description:
        '卸载本机已安装的应用（高危，需用户确认）。先用 computer_list_installed_apps 查到确切应用名，向用户确认后传 confirm: true。' +
        '流程：优先 winget 静默卸载；失败则查卸载注册表用 QuietUninstallString/UninstallString 兜底（可能弹出卸载向导窗口，需用户完成）。' +
        '卸载后可用 computer_list_installed_apps(nameFilter=应用名) 复核是否消失。卸载安全软件/驱动等系统关键组件必须逐项向用户确认',
      inputSchema: {
        type: 'object',
        properties: {
          target: { type: 'string', description: '应用名称或 winget 包 id（来自 computer_list_installed_apps / winget list）' },
          confirm: { type: 'boolean', description: '必须先向用户确认后传 true' },
        },
        required: ['target', 'confirm'],
      },
      execute: (args) => {
        try {
          const target = String(args.target ?? '').trim();
          if (!target) throw new Error('target 不能为空');
          if (/[&|;<>\\^%"\\n\\r*?]/.test(target)) throw new Error('target 含非法字符（不允许 shell 元字符/通配符）');
          requireConfirm(args, \`卸载应用「\${target}」\`);
          if (process.platform !== 'win32') throw new Error('仅支持 Windows');
          return runOp(
            'uninstall_app',
            async () => {
              const tB64 = b64Arg(target);
              const wingetScript = \`\${PS_BASE}
$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${tB64}'))
winget uninstall --name $target --silent --accept-source-agreements 2>&1 | ForEach-Object { "$_" }
Write-Output ("WINGET_EXIT=" + $LASTEXITCODE)\`;
              let r = await ps(ctx.adapter.shell!, wingetScript, 300000);
              if (/WINGET_EXIT=0/.test(r.stdout || '')) {
                return textOut(\`OK: winget 已静默卸载「\${target}」，建议 computer_list_installed_apps 复核\`);
              }
              // 兜底：卸载注册表的 QuietUninstallString / UninstallString
              const regScript = \`\${PS_BASE}
$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${tB64}'))
$paths = @('HKLM:\\\\SOFTWARE\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall\\\\*','HKLM:\\\\SOFTWARE\\\\WOW6432Node\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall\\\\*','HKCU:\\\\SOFTWARE\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall\\\\*')
$hit = Get-ItemProperty $paths -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq $target } | Select-Object -First 1
if (-not $hit) { Write-Output 'NOT_FOUND'; exit 1 }
$cmd = if ($hit.QuietUninstallString) { $hit.QuietUninstallString } else { $hit.UninstallString }
if (-not $cmd) { Write-Output 'NO_UNINSTALL_STRING'; exit 1 }
Write-Output ('FOUND' + [string][char]9 + $cmd)
Invoke-Expression $cmd 2>&1 | ForEach-Object { "$_" }
Write-Output ("UNINST_EXIT=" + $LASTEXITCODE)\`;
              r = await ps(ctx.adapter.shell!, regScript, 600000);
              const out = (r.stdout || '') + (r.stderr || '');
              if (out.includes('NOT_FOUND')) throw new Error(\`winget 与卸载注册表中都未找到「\${target}」，请用 computer_list_installed_apps 核对确切名称\`);
              if (out.includes('NO_UNINSTALL_STRING')) throw new Error(\`「\${target}」没有可用的卸载命令，可能需手动卸载\`);
              const cmd = out.split(String.fromCharCode(9))[1]?.split('\\n')[0] || '';
              return textOut(\`OK: 已执行「\${target}」的卸载程序\${cmd ? \`（\${cmd.slice(0, 120)}）\` : ''}。如弹出向导窗口请用户完成剩余步骤，之后 computer_list_installed_apps 复核\`);
            },
            { target },
          );
        } catch (e) {
          return Promise.resolve(errResult(e));
        }
      },
    });

    // -- 安装应用 --
    ctx.registerTool({
      name: 'computer_install_app',
      description:
        '安装应用到本机（高危，需用户确认）。安装来源必须先经用户认可（winget 官方源或用户提供的安装包），传 confirm: true 才执行。' +
        '支持三种方式：① winget 包 id/名称（推荐，静默安装，先 --id 后 --name 自动重试）；② 本地 .msi 绝对路径（msiexec /qn 静默）；' +
        '③ 本地 .exe 绝对路径（必须传 installArgs 提供该安装器的静默参数，如 /S、/verysilent——参数因安装器而异禁止猜测，不确定时改用 winget 或让用户手动完成安装向导）。' +
        '安装完成后建议 computer_list_installed_apps(nameFilter=应用名) 复核',
      inputSchema: {
        type: 'object',
        properties: {
          target: { type: 'string', description: 'winget 包 id/名称，或本地安装包绝对路径（.msi/.exe）' },
          installArgs: { type: 'string', description: '仅本地 .exe 需要：安装器静默参数（如 /S）' },
          confirm: { type: 'boolean', description: '必须先向用户确认后传 true' },
        },
        required: ['target', 'confirm'],
      },
      execute: (args) => {
        try {
          const target = String(args.target ?? '').trim();
          const installArgs = args.installArgs != null ? String(args.installArgs).trim() : '';
          if (!target) throw new Error('target 不能为空');
          requireConfirm(args, \`安装应用「\${target}」\`);
          if (process.platform !== 'win32') throw new Error('仅支持 Windows');
          return runOp(
            'install_app',
            async () => {
              const tB64 = b64Arg(target);
              if (/\\.msi$/i.test(target) || /\\.exe$/i.test(target)) {
                if (!/^[A-Za-z]:[\\\\/]/.test(target) && !target.startsWith('\\\\\\\\')) throw new Error('本地安装包必须用绝对路径');
                if (!fs.existsSync(target)) throw new Error(\`安装包不存在: \${target}\`);
                if (/\\.msi$/i.test(target)) {
                  const script = \`\${PS_BASE}
$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${tB64}'))
Start-Process msiexec.exe -ArgumentList '/i', ('"' + $p + '"'), '/qn' -Wait -PassThru | ForEach-Object { Write-Output ("MSI_EXIT=" + $_.ExitCode) }\`;
                  const r = await ps(ctx.adapter.shell!, script, 600000);
                  const code = (r.stdout || '').match(/MSI_EXIT=(-?\\d+)/)?.[1];
                  if (code === '0') return textOut(\`OK: msiexec 静默安装完成: \${target}，建议 computer_list_installed_apps 复核\`);
                  throw new Error(\`msiexec 退出码 \${code ?? '未知'}（可能需管理员权限，或该包不支持静默安装）: \${(r.stderr || '').slice(-200)}\`);
                }
                if (!installArgs) {
                  throw new Error('.exe 安装器的静默参数因产品而异（/S、/verysilent、/qn 等），禁止猜测：请先确认安装器类型并传 installArgs，或改用 winget，或让用户手动完成安装向导');
                }
                if (/[&|;<>\\^%\\n\\r]/.test(installArgs)) throw new Error('installArgs 含非法字符');
                const script = \`\${PS_BASE}
$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${tB64}'))
$a = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${b64Arg(installArgs)}'))
Start-Process -FilePath $p -ArgumentList $a -Wait -PassThru | ForEach-Object { Write-Output ("EXE_EXIT=" + $_.ExitCode) }\`;
                const r = await ps(ctx.adapter.shell!, script, 600000);
                const code = (r.stdout || '').match(/EXE_EXIT=(-?\\d+)/)?.[1] ?? '未知';
                return textOut(\`OK: 已执行安装器（退出码 \${code}）: \${target}，建议 computer_list_installed_apps 复核\`);
              }
              // winget（先 --id 后 --name）
              const mk = (selector: string) => \`\${PS_BASE}
$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${tB64}'))
winget install \${selector} $target --silent --accept-package-agreements --accept-source-agreements 2>&1 | ForEach-Object { "$_" }
Write-Output ("WINGET_EXIT=" + $LASTEXITCODE)\`;
              let r = await ps(ctx.adapter.shell!, mk('--id'), 600000);
              if (!/WINGET_EXIT=0/.test(r.stdout || '')) r = await ps(ctx.adapter.shell!, mk('--name'), 600000);
              if (/WINGET_EXIT=0/.test(r.stdout || '')) return textOut(\`OK: winget 静默安装完成: \${target}，建议 computer_list_installed_apps 复核\`);
              throw new Error(\`winget 安装失败: \${((r.stdout || '') + (r.stderr || '')).slice(-400)}\`);
            },
            { target, installArgs: installArgs || undefined },
          );
        } catch (e) {
          return Promise.resolve(errResult(e));
        }
      },
    });

    // -- 强制删除 --
    ctx.registerTool({
      name: 'computer_force_delete',
      description:
        '强制删除文件/目录（高危且不可恢复——不进回收站，需用户确认并逐条列出路径）。用于普通删除失败的场景：卸载残留、拒绝访问、被占用目录。' +
        '流程：Remove-Item -Force 失败后 takeown + icacls 接管权限再删。' +
        '护栏：仅接受单个绝对路径（禁止通配符 * ?）；禁止删除驱动器根目录、C:\\\\Windows 整棵子树、用户主目录/桌面/下载/文档目录本身；删除前请用户关闭占用该文件的程序',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '要删除的文件或目录绝对路径（单个，无通配符）' },
          confirm: { type: 'boolean', description: '必须先向用户确认后传 true' },
        },
        required: ['path', 'confirm'],
      },
      execute: (args) => {
        try {
          const p = String(args.path ?? '').trim();
          if (!p) throw new Error('path 不能为空');
          if (/[*?]/.test(p)) throw new Error('禁止通配符（* ?），一次只能删一个明确路径');
          if (!/^[A-Za-z]:[\\\\/]/.test(p) && !p.startsWith('\\\\\\\\')) throw new Error('仅支持绝对路径（盘符或 UNC）');
          requireConfirm(args, \`强制删除「\${p}」（不可恢复，不进回收站）\`);
          if (process.platform !== 'win32') throw new Error('仅支持 Windows');
          const norm = p.replace(/\\//g, '\\\\').replace(/\\\\+$/, '').toLowerCase();
          const segs = norm.split('\\\\').filter(Boolean);
          if (segs.length <= 1) throw new Error(\`禁止删除驱动器根目录: \${p}\`);
          const prof = (os.homedir() || '').replace(/\\//g, '\\\\').replace(/\\\\+$/, '').toLowerCase();
          const denyExact = new Set<string>([
            'c:\\\\windows', 'c:\\\\program files', 'c:\\\\program files (x86)', 'c:\\\\programdata', 'c:\\\\users',
            ...(prof ? [prof, \`\${prof}\\\\desktop\`, \`\${prof}\\\\documents\`, \`\${prof}\\\\downloads\`] : []),
          ]);
          if (denyExact.has(norm)) throw new Error(\`禁止删除系统/用户基础目录本身: \${p}（可删除其内部的具体文件/子目录）\`);
          if (prof && (prof === norm || prof.startsWith(norm + '\\\\'))) throw new Error('禁止删除用户主目录及其上级目录');
          if (segs[0] === 'c:' && segs[1] === 'windows') throw new Error('禁止删除 C:\\\\Windows 子树（系统文件）；系统盘清理请用磁盘清理/存储感知');
          return runOp(
            'force_delete',
            async () => {
              const pB64 = b64Arg(p);
              const script = \`\${PS_BASE}
$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${pB64}'))
if (-not (Test-Path -LiteralPath $p)) { Write-Output 'NOT_FOUND'; exit 0 }
$ErrorActionPreference = 'Continue'
Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction SilentlyContinue
if (-not (Test-Path -LiteralPath $p)) { Write-Output 'OK_PLAIN'; exit 0 }
takeown /f "$p" /r /d y | Out-Null
icacls "$p" /grant "*S-1-5-32-544:(OI)(CI)F" /t /c | Out-Null
Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction SilentlyContinue
if (-not (Test-Path -LiteralPath $p)) { Write-Output 'OK_FORCED' } else { Write-Output 'STILL_EXISTS' }\`;
              const r = await ps(ctx.adapter.shell!, script, 300000);
              const out = (r.stdout || '').trim();
              if (out.includes('NOT_FOUND')) return textOut(\`OK: 路径本就不存在: \${p}\`);
              if (out.includes('OK_PLAIN')) return textOut(\`OK: 已删除: \${p}\`);
              if (out.includes('OK_FORCED')) return textOut(\`OK: 已接管权限并强制删除: \${p}\`);
              throw new Error(\`删除失败（文件可能被程序独占占用）：\${p}。请让用户关闭占用程序（或重启电脑）后重试；可用 computer_list_processes 查相关进程\`);
            },
            { path: p },
          );
        } catch (e) {
          return Promise.resolve(errResult(e));
        }
      },
    });

    // -- 注册表键/值删除（残留清理） --
    ctx.registerTool({
      name: 'computer_registry_delete',
      description:
        '删除注册表键或值（高危，需用户确认），主要用于卸载残留清理等场景。删除前自动导出 .reg 备份到 DATA_DIR/registry-backups/（误删可双击 .reg 恢复）。' +
        '护栏：仅支持 HKLM:\\\\ 与 HKCU:\\\\ 下的具体子键（完整路径）；禁止 SYSTEM/SAM/SECURITY/HARDWARE 等关键子树与根节点/聚合节点本身；一次只删一个键或一个值，禁止通配符；已运行程序不受影响，需重启才生效',
      inputSchema: {
        type: 'object',
        properties: {
          keyPath: { type: 'string', description: '注册表键完整路径，如 HKLM:\\\\SOFTWARE\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall\\\\{GUID}' },
          valueName: { type: 'string', description: '可选：只删该键下的某个值（不传则删除整个键及子键）' },
          confirm: { type: 'boolean', description: '必须先向用户确认后传 true' },
        },
        required: ['keyPath', 'confirm'],
      },
      execute: (args) => {
        try {
          const kp = String(args.keyPath ?? '').trim();
          const vn = args.valueName != null ? String(args.valueName).trim() : '';
          if (!kp) throw new Error('keyPath 不能为空');
          if (/[*?]/.test(kp)) throw new Error('禁止通配符');
          if (!/^HK(LM|CU):\\\\/i.test(kp)) throw new Error('仅支持 HKLM:\\\\ 与 HKCU:\\\\ 开头的键路径（HKCR/HKU 暂不开放）');
          requireConfirm(args, \`删除注册表\${vn ? \`值「\${kp}」下的「\${vn}」\` : \`键「\${kp}」及其全部子键\`}（删除前自动导出 .reg 备份）\`);
          if (process.platform !== 'win32') throw new Error('仅支持 Windows');
          const norm = kp.replace(/\\//g, '\\\\').replace(/\\\\+$/, '');
          const normL = norm.toLowerCase();
          const denyPrefix = ['hklm:\\\\system', 'hklm:\\\\sam', 'hklm:\\\\security', 'hklm:\\\\hardware', 'hklm:\\\\bcd00000000'];
          if (denyPrefix.some((d) => normL.startsWith(d))) throw new Error(\`禁止操作系统关键子树: \${kp}\`);
          const denyRoots = [
            'hklm:', 'hklm:\\\\', 'hklm:\\\\software', 'hklm:\\\\software\\\\microsoft',
            'hklm:\\\\software\\\\microsoft\\\\windows', 'hklm:\\\\software\\\\microsoft\\\\windows\\\\currentversion',
            'hklm:\\\\software\\\\wow6432node', 'hklm:\\\\software\\\\classes',
            'hkcu:', 'hkcu:\\\\', 'hkcu:\\\\software', 'hkcu:\\\\software\\\\microsoft', 'hkcu:\\\\software\\\\classes',
          ];
          if (denyRoots.includes(normL)) throw new Error('禁止删除根节点/关键聚合节点本身，请指定到具体应用或设置的子键');
          const depth = normL.replace(/^hk(lm|cu):\\\\/, '').split('\\\\').filter(Boolean).length;
          if (depth < 2) throw new Error('路径层级过浅，请指定到更具体的子键');
          return runOp(
            'registry_delete',
            async () => {
              const backupDir = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'registry-backups') : path.resolve('registry-backups');
              fs.mkdirSync(backupDir, { recursive: true });
              const safeName = norm.replace(/[:\\\\]/g, '_').slice(-120) || 'key';
              const backupFile = path.join(backupDir, \`\${safeName}-\${Date.now()}.reg\`);
              const kB64 = b64Arg(norm);
              const bkB64 = b64Arg(backupFile);
              const vB64 = b64Arg(vn);
              const script = \`\${PS_BASE}
$k = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${kB64}'))
$bk = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${bkB64}'))
$vn = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\${vB64}'))
if (-not (Test-Path -LiteralPath $k)) { Write-Output 'NOT_FOUND'; exit 0 }
$kReg = $k.Replace('HKLM:\\\\', 'HKLM\\\\').Replace('HKCU:\\\\', 'HKCU\\\\')
reg.exe export "$kReg" "$bk" /y | Out-Null
if (-not (Test-Path -LiteralPath $bk)) { Write-Output 'BACKUP_FAILED'; exit 1 }
if ($vn) { Remove-ItemProperty -LiteralPath $k -Name $vn -Force -ErrorAction Stop }
else { Remove-Item -LiteralPath $k -Recurse -Force -ErrorAction Stop }
if (Test-Path -LiteralPath $k) { Write-Output 'STILL_EXISTS' } else { Write-Output 'DELETED' }\`;
              const r = await ps(ctx.adapter.shell!, script, 120000);
              const out = (r.stdout || '').trim();
              if (out.includes('NOT_FOUND')) return textOut(\`OK: 注册表键本就不存在: \${kp}\`);
              if (out.includes('BACKUP_FAILED')) throw new Error(\`删除前备份导出失败，已中止删除: \${kp}\`);
              if (out.includes('DELETED')) return textOut(\`OK: 已删除\${vn ? \`值 \${vn} @ \` : ''}\${kp}。备份（可双击恢复）: \${backupFile}\`);
              if (out.includes('STILL_EXISTS')) throw new Error(\`删除未生效（可能被系统占用或权限不足）: \${kp}\`);
              throw new Error(\`删除失败: \${kp}，输出: \${((r.stdout || '') + (r.stderr || '')).slice(-200)}\`);
            },
            { keyPath: kp, valueName: vn || undefined },
          );
        } catch (e) {
          return Promise.resolve(errResult(e));
        }
      },
    });

    // ===== 系统设置读写（白名单 + 自动备份） =====
    // 设计要点：**不是任意注册表编辑器**。只放行 OS_SETTINGS 白名单里的键，全部在 HKCU
    // （当前用户）下 → 免管理员、不弹 UAC、误改只影响当前用户。写入前一律 reg export 备份。

    /** 备份目录（与 registry_delete 共用），保留最近 N 份避免无限堆积 */
    function registryBackupDir(): string {
      return process.env.DATA_DIR
        ? path.join(process.env.DATA_DIR, 'registry-backups')
        : path.resolve('registry-backups');
    }

    /** 只保留最近 200 份备份（按文件名里的时间戳排序），其余删除；失败静默 */
    function pruneRegistryBackups(keep = BACKUP_KEEP): void {
      try {
        const dir = registryBackupDir();
        if (!fs.existsSync(dir)) return;
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.reg'));
        if (files.length <= keep) return;
        for (const f of files.sort().slice(0, files.length - keep)) {
          try { fs.rmSync(path.join(dir, f), { force: true }); } catch { /* 单个失败不影响其余 */ }
        }
      } catch { /* 清理失败不影响写入 */ }
    }

    /** 读多条设置项（走一次 PowerShell），失败时返回空数组由调用方按「未设置」处理 */
    async function readSettingSpecs(
      specs: Array<{ key: string; regPath: string; valueName: string }>,
    ): Promise<Array<{ key: string; exists: boolean; value: unknown; error?: string | null }>> {
      if (process.platform !== 'win32') return [];
      try {
        const r = await ps(ctx.adapter.shell!, buildOsSettingsReadScript(specs), 30000);
        const parsed = JSON.parse((r.stdout || '').trim() || '[]');
        // ★ 用 asArray 归一：PowerShell 在**单元素**时给的是对象而非数组（实测踩过）
        return asArray<Record<string, unknown>>(parsed).map((row) => {
          const raw = parseSettingValue(row.value);
          // 空串视同未设置，避免「'' 被当成有效值」再被写回去
          const blank = raw === null || String(raw).trim() === '';
          return {
            key: String(row.key ?? ''),
            exists: !!row.exists && !blank,
            value: blank ? null : raw,
            error: row.error ? String(row.error) : null,
          };
        });
      } catch {
        return [];
      }
    }

    /** 设置项 → 返回给模型的结构（把原始注册表值翻译成人话） */
    function describeSettingValue(def: (typeof OS_SETTINGS)[number], exists: boolean, value: unknown): Record<string, unknown> {
      const base: Record<string, unknown> = { key: def.key, label: def.label, desc: def.desc, effect: def.effect, exists };
      // ★ 空串也算「未设置」：PowerShell 的 Get-ItemProperty 对不存在的值有时返回 '' 而非 null，
      //   若当成有效值透给模型，模型可能把 '' 再写回去（实测会把 DWord 静默写成 0）。
      const blank = value === null || value === undefined || String(value).trim() === '';
      if (!exists || blank) {
        base.value = null;
        base.readable = '未设置（使用系统默认）';
        return base;
      }
      if (def.kind === 'color') {
        const hex = rgbFromAbgr(Number(value));
        base.value = Number(value);
        base.readable = hex;
        return base;
      }
      base.value = value;
      if (def.kind === 'choice' && def.enumMap) base.readable = def.enumMap[String(value)] ?? String(value);
      else if (def.kind === 'flag') base.readable = Number(value) === 1 ? '开启' : '关闭';
      else base.readable = String(value);
      return base;
    }

    ctx.registerTool({
      name: 'computer_os_settings',
      description:
        '读取/修改系统设置项（写入前自动备份注册表，需用户确认）。**只支持白名单内的设置项**，' +
        '全部位于当前用户注册表（HKCU）下，因此不需要管理员权限、不会弹 UAC。' +
        '三个 action：list=列出所有可改项及当前值（只读）；read=读指定项（只读，无需 confirm）；' +
        'write=修改指定项（需 confirm:true，写入前自动 reg export 备份到 DATA_DIR/registry-backups/，' +
        '误改可双击 .reg 还原）。' +
        '白名单覆盖：应用/系统明暗主题、透明效果、标题栏是否显示主题色、强调色、高对比度、颜色滤镜开关与类型。' +
        '★ 排查"颜色不对"的标准流程：先 computer_system_info 体检 → 用本工具 list 看当前值 →' +
        '发现是颜色滤镜/高对比度被开了就用 write 关掉（这是整屏变色的头号元凶）。' +
        '★ 改不了的项不要硬来：每显示器的 DPI 缩放**刻意不在白名单**（写错会让桌面难以操作且需注销才生效）；' +
        '色温/伽马/ICC/夜间模式属驱动或私有通道，用 computer_open_panel 打开对应页面让用户自己点。' +
        '返回值会标注 effect（生效方式：immediate 立即 / relogin 需注销 / restart 需重启）',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'read', 'write'], description: 'list=列出全部可改项与当前值；read=读指定项；write=改指定项' },
          key: { type: 'string', description: 'read/write 必填。设置项逻辑键名，如 theme.apps / a11y.colorFilterActive，用 action=list 获取完整清单' },
          value: {
            type: 'string',
            description:
              'write 必填。目标值：开关类传 开/关（或 on/off、1/0）；choice 类传数字或中文（如 theme.apps 传 浅色/深色）；' +
              '颜色类传 #RRGGBB；数字类传数字',
          },
          confirm: { type: 'boolean', description: 'write 操作必须先向用户确认后传 true' },
        },
        required: ['action'],
      },
      execute: (args) => {
        const action = String(args.action ?? '').trim().toLowerCase();
        if (action === 'list') {
          return runRead('os_settings_list', async () => {
            const specs = OS_SETTINGS.map((s) => ({ key: s.key, regPath: s.regPath, valueName: s.valueName }));
            const current = await readSettingSpecs(specs);
            const settings = OS_SETTINGS.map((def) => {
              const hit = current.find((c) => c.key === def.key);
              return describeSettingValue(def, !!hit?.exists, hit?.value);
            });
            return textResult({
              settings,
              pages: SETTINGS_PAGES.map((p) => ({ key: p.key, label: p.label })),
              note: '以上是全部可改项。修改用 action=write（需 confirm:true）；in-panel 项（色温/伽马/ICC 等）用 computer_open_panel 打开让用户自己点',
            });
          }, {});
        }
        if (action === 'read') {
          const key = String(args.key ?? '').trim();
          return runRead('os_settings_read', async () => {
            const def = findSetting(key);
            if (!def) throw new Error(\`未知设置项「\${key}」，可用项请先调 action=list\`);
            const current = await readSettingSpecs([{ key: def.key, regPath: def.regPath, valueName: def.valueName }]);
            const hit = current[0];
            return textResult(describeSettingValue(def, !!hit?.exists, hit?.value));
          }, { key });
        }
        // write
        return (async () => {
          try {
            const key = String(args.key ?? '').trim();
            const def = findSetting(key);
            if (!def) throw new Error(\`未知设置项「\${key}」，可用项请先调 action=list\`);
            requireConfirm(args as Record<string, unknown>, \`修改「\${def.label}」\`);
            const { regValue, display, regType } = normalizeSettingValue(def, args.value);
            if (process.platform !== 'win32') throw new Error('系统设置读写目前仅支持 Windows');
            const backupFile = path.join(registryBackupDir(), backupFileName(def.regPath, def.valueName, Date.now()));
            const script = buildOsSettingsWriteScript({
              regPath: def.regPath,
              valueName: def.valueName,
              regType,
              value: regValue,
              backupFile,
              broadcast: BROADCAST_AREAS, // 全部广播一次，让主题/颜色改动即时可见
            });
            const r = await ps(ctx.adapter.shell!, script, 60000);
            const parsed = parseWriteResult(r.stdout);
            if (!parsed.ok) throw new Error(parsed.error ?? '设置写入失败');
            pruneRegistryBackups();
            return textResult({
              ok: true,
              key: def.key,
              label: def.label,
              wrote: display,
              effect: def.effect,
              effectText: EFFECT_TEXT[def.effect],
              backup: parsed.backup,
              restoredBy: parsed.backup ? \`误改可双击还原: \${parsed.backup}\` : '本项原本未设置（首次创建），未产生备份',
              verifiedValue: parsed.value,
            });
          } catch (e) {
            return errResult(e);
          }
        })();
      },
    });

    // ===== 显示硬件控制（亮度 / 对比度） =====
    // 内屏走 WMI（笔记本常见），外接屏走 DDC/CI。**只有亮度和对比度**：
    // 色温/伽马/饱和度是显卡驱动私有通道，DDC/CI 在消费级屏上普遍不支持 → 不承诺。
    ctx.registerTool({
      name: 'computer_monitor_control',
      description:
        '调节显示器亮度/对比度（硬件层，走 DDC/CI 或 WMI，改变显示器自身背光而非软件滤镜）。' +
        '两种 action：list=列出所有显示器及支持的调节能力（只读，无需确认）；' +
        'set=设置亮度/对比度百分比 0~100（需 confirm:true）。' +
        '★ 内屏（笔记本自带屏）通常只支持亮度（走 WMI）；外接屏走 DDC/CI 可支持亮度+对比度，' +
        '但部分显示器/扩展坞不支持 DDC/CI → 会明确返回「不支持」，此时用显示器机身按键或厂商工具。' +
        '★ 本工具**只能调亮度和对比度**：色温（发蓝/发黄）、伽马、饱和度、锐度属于显卡驱动的私有接口，' +
        '没有任何稳定的脚本通道 → 这类需求请用 computer_open_panel 打开系统设置，或引导用户改显卡控制面板' +
        '（Intel 显卡命令中心 / NVIDIA 控制面板 → 显示 → 调整桌面颜色设置）',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'set'], description: 'list=列出显示器与可调能力；set=设置亮度/对比度' },
          index: { type: 'number', description: 'set 必填。显示器序号，取自 action=list 的 ddc[].index' },
          brightness: { type: 'number', description: 'set 可选。亮度百分比 0~100；不传则不改' },
          contrast: { type: 'number', description: 'set 可选。对比度百分比 0~100；不传则不改（仅外接屏/DCC 支持）' },
          primary: { type: 'boolean', description: 'set 可选。为 true 时忽略 index，直接作用于主屏（笔记本内屏优先，走 WMI）' },
          confirm: { type: 'boolean', description: 'set 操作必须先向用户确认后传 true' },
        },
        required: ['action'],
      },
      execute: (args) => {
        const action = String(args.action ?? '').trim().toLowerCase();
        if (action === 'list') {
          return runRead('monitor_list', async () => {
            if (MAC) return textOut('macOS 显示器亮度控制暂未实现（本工具目前仅 Windows）');
            const r = await ps(ctx.adapter.shell!, buildMonitorListScript(), 40000);
            if (r.exitCode !== 0 && !r.stdout.trim()) {
              throw new Error(\`显示器枚举失败: \${(r.stderr || r.stdout || '未知错误').slice(0, 300)}\`);
            }
            const list = parseMonitorList(r.stdout);
            return textResult({
              ddc: list.ddc.map((m) => ({
                index: m.index,
                description: m.description,
                brightness: m.brightness ? \`\${m.brightness.cur}/\${m.brightness.max}\` : '不支持',
                contrast: m.contrast ? \`\${m.contrast.cur}/\${m.contrast.max}\` : '不支持',
              })),
              builtinPanelWmi: { available: list.wmiAvailable, displays: list.wmi },
              usage: '用 set 调：外接屏传 index；调笔记本内屏亮度传 primary:true 或 index 对应外接屏之外的屏幕',
              unsupported: '色温/伽马/饱和度不在本工具范围内（显卡驱动私有通道），需在显卡控制面板调整',
            });
          }, {});
        }
        // set
        return (async () => {
          try {
            requireConfirm(args as Record<string, unknown>, '调节显示器亮度/对比度');
            if (process.platform !== 'win32') throw new Error('显示器控制目前仅支持 Windows');
            const wantB = args.brightness === undefined || args.brightness === null ? null : clampPct(args.brightness);
            const wantC = args.contrast === undefined || args.contrast === null ? null : clampPct(args.contrast);
            if (wantB === null && wantC === null) throw new Error('至少要传 brightness 或 contrast 之一');
            const primary = args.primary === true;
            if (!primary && args.index === undefined) throw new Error('请传 index（取自 action=list 的 ddc[].index）或 primary:true');

            const results: Array<{ field: string; ok: boolean; value?: string; error?: string }> = [];
            const notes: string[] = [];

            // 主屏：优先走 WMI（笔记本内屏），失败再回落到 DDC
            if (primary) {
              if (wantB !== null) {
                const r = await ps(ctx.adapter.shell!, buildWmiBrightnessScript(wantB), 30000);
                const parsed = parseMonitorSetResult(r.stdout);
                const hit = parsed.lines.find((l) => l.field === 'brightness');
                if (hit?.ok) results.push({ field: '内置屏亮度', ok: true, value: \`\${Number(hit.value) || wantB}%\` });
                else notes.push(\`WMI 亮度未生效：\${hit?.error ?? '本机不支持内置屏亮度控制'}（将尝试 DDC/CI）\`);
              } else {
                notes.push('对比度对内置屏不可调（笔记本内屏一般不支持），已跳过');
              }
            }

            // DDC/CI：外接屏，或主屏 WMI 未命中时的回落
            const needDdc = !primary || (wantB !== null && results.length === 0) || wantC !== null;
            if (needDdc) {
              const idx = primary ? 0 : Math.max(0, Math.round(Number(args.index) || 0));
              const script = buildDdcSetScript(idx, wantB, wantC);
              const r = await ps(ctx.adapter.shell!, script, 40000);
              if (r.exitCode !== 0 && !r.stdout.trim()) {
                notes.push(\`DDC/CI 调用失败：\${(r.stderr || r.stdout || '未知错误').slice(0, 200)}\`);
              } else {
                const parsed = parseMonitorSetResult(r.stdout);
                for (const l of parsed.lines) {
                  results.push({ field: l.field === 'brightness' ? '亮度' : '对比度', ok: l.ok, value: l.value, error: l.error });
                }
                if (parsed.lines.length === 0) notes.push('该显示器未返回可解析结果（可能不支持 DDC/CI）');
              }
            }

            const anyOk = results.some((r) => r.ok);
            return textResult({
              ok: anyOk,
              results,
              notes: notes.length ? notes : undefined,
              hint: anyOk ? undefined : '若显示器不支持 DDC/CI：用显示器机身按键，或厂商工具（如 LG OnScreen Control / Dell Display Manager）调整',
            });
          } catch (e) {
            return errResult(e);
          }
        })();
      },
    });

    // ===== 打开设置页面（脚本改不了的项，交给用户点） =====
    // 价值：色温/伽马/ICC/夜间模式没有稳定脚本通道，与其干说"你自己去设置里找"，
    // 不如直接把对应页面弹到用户面前 —— 至少省掉"在哪一页"的沟通成本。
    ctx.registerTool({
      name: 'computer_open_panel',
      description:
        '打开 Windows 系统设置页面/控制面板小程序（只读跳转，不改任何配置，无需确认）。' +
        '用于脚本改不了的项：让用户自己在页面里点几下。' +
        '可选页面：display（显示/分辨率/缩放）、advanceddisplay（高级显示：刷新率/色彩格式/HDR）、' +
        'nightlight（夜间模式＝色温）、colorfilter（颜色滤镜）、highcontrast（高对比度）、' +
        'graphics（图形设置/GPU 偏好）、personalization（个性化：颜色与主题）、' +
        'colormanagement（颜色管理：ICC 色彩配置文件）。' +
        '★ 典型用法：诊断出"色温偏蓝"而 computer_os_settings 改不了 → 调本工具打开 nightlight 或 colormanagement，' +
        '并同时告诉用户在该页面把哪一项调成什么值',
      inputSchema: {
        type: 'object',
        properties: {
          page: {
            type: 'string',
            description: '页面键名：display / advanceddisplay / nightlight / colorfilter / highcontrast / graphics / personalization / colormanagement',
          },
        },
        required: ['page'],
      },
      execute: (args) =>
        runRead(
          'open_panel',
          async () => {
            if (MAC) return textOut('本工具目前仅支持 Windows 设置页跳转');
            const key = String(args.page ?? '').trim();
            const page = findSettingsPage(key);
            if (!page) {
              throw new Error(
                \`未知页面「\${key}」。可用：\${SETTINGS_PAGES.map((p) => \`\${p.key}（\${p.label}）\`).join(' / ')}\`,
              );
            }
            const r = await ps(ctx.adapter.shell!, buildOpenPageScript(page), 20000);
            const out = (r.stdout || '').trim();
            if (out.includes('ERR:')) throw new Error(\`打开设置页失败: \${out.slice(out.indexOf('ERR:') + 4).trim()}\`);
            return textResult({ ok: true, page: page.key, label: page.label, opened: page.uri ?? page.cmd?.file });
          },
          { page: String(args.page ?? '') },
        ),
    });

    // ===== 会话化电脑控制（v0.2）：应用授权、窗口绑定、观察版本与动作级审批 =====
    ctx.registerTool({
      name: 'computer_control_start',
      description:
        '开始一次会话化桌面控制。必须先用 pid/title/processName 唯一指定目标窗口；未获用户授权的应用会返回 APP_APPROVAL_REQUIRED。'
        + '本工具会建立黄色目标窗口边框的会话租约，后续用 computer_control_observe/act 操作。',
      inputSchema: {
        type: 'object',
        properties: {
          deviceId: { type: 'string', description: '设备标识，默认 local' },
          pid: { type: 'number' },
          title: { type: 'string', description: '窗口标题包含匹配' },
          processName: { type: 'string', description: '进程名包含匹配' },
        },
      },
      execute: async (args, toolCtx) => {
        if (!sessionV2) return errResult(new Error('sessionV2 已关闭'));
        try {
          const windows = await listControlWindows(toolCtx as Record<string, unknown>);
          const processName = String(args.processName || '').toLowerCase();
          const filtered = processName
            ? windows.filter((window) => window.app.toLowerCase().includes(processName))
            : windows;
          const selected = pickUniqueControlWindow(filtered, {
            pid: args.pid == null ? undefined : Number(args.pid),
            title: args.title == null ? undefined : String(args.title),
          });
          const policy = await getControlPolicy();
          const deviceId = String(args.deviceId || 'local');
          if (!policy.isAllowed(deviceId, selected.app)) {
            return textResult({
              ok: false,
              error: 'APP_APPROVAL_REQUIRED',
              deviceId,
              appId: selected.app,
              displayName: path.basename(selected.app),
              target: selected,
              message: '先向用户确认是否允许控制该应用，再用 computer_control_app_approval(action="allow", confirm=true) 记录授权。',
            });
          }
          const sessionId = \`ctrl-\${crypto.randomUUID()}\`;
          controlSessions.start({
            sessionId,
            deviceId,
            conversationId: String(toolCtx?.conversationId || ''),
          });
          controlSessions.bindWindow(sessionId, selected);
          return textResult({
            ok: true,
            session: controlSessions.get(sessionId),
            nextStep: '调用 computer_control_observe 获取最新截图/辅助功能树；坐标与 ref 只对这次观察有效。',
          });
        } catch (err) {
          return errResult(err);
        }
      },
    });

    ctx.registerTool({
      name: 'computer_control_observe',
      description:
        '观察当前会话绑定的窗口，返回新的观察版本、截图和可选辅助功能树。默认只截目标窗口；includeUi=true 时附带控件 ref。',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          includeScreenshot: { type: 'boolean', description: '默认 true' },
          includeUi: { type: 'boolean', description: '默认 false；需要 ref/元素索引时开启' },
          maxDepth: { type: 'number' },
          maxNodes: { type: 'number' },
        },
        required: ['sessionId'],
      },
      execute: async (args, toolCtx) => {
        if (!sessionV2) return errResult(new Error('sessionV2 已关闭'));
        try {
          return textResult(await captureControlObservation(
            String(args.sessionId || ''),
            args as Record<string, unknown>,
            toolCtx as Record<string, unknown>,
          ));
        } catch (err) {
          return errResult(err);
        }
      },
    });

    ctx.registerTool({
      name: 'computer_control_act',
      description:
        '在会话中执行恰好一个动作，并在动作后自动刷新观察。effect 必填：read/local_write/external_send/destructive/financial/security_or_auth/unknown。'
        + '外部发送、删除、支付、安全设置和 unknown 必须先用 confirm_user 取得用户确认，再传 preapproved=true。'
        + '坐标是窗口相对坐标；截图 ID、UIA ref 和观察版本只对 computer_control_observe 的最新结果有效。',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          action: {
            type: 'string',
            enum: ['click', 'move', 'scroll', 'drag', 'type', 'press_key', 'click_element', 'set_value'],
          },
          effect: {
            type: 'string',
            enum: ['read', 'local_write', 'external_send', 'destructive', 'financial', 'security_or_auth', 'unknown'],
          },
          preapproved: { type: 'boolean', description: '仅当用户已明确确认具体目标、数据和动作时传 true' },
          observationVersion: { type: 'string' },
          screenshotId: { type: 'string' },
          ref: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
          scale: { type: 'number', description: '窗口相对坐标到物理像素的缩放，默认 1' },
          button: { type: 'string', enum: ['left', 'right', 'middle'] },
          double: { type: 'boolean' },
          deltaY: { type: 'number' },
          fromX: { type: 'number' },
          fromY: { type: 'number' },
          toX: { type: 'number' },
          toY: { type: 'number' },
          text: { type: 'string' },
          keys: { type: 'array', items: { type: 'string' } },
          value: { type: 'string' },
          name: { type: 'string' },
          nameContains: { type: 'string' },
          automationId: { type: 'string' },
          controlType: { type: 'string' },
        },
        required: ['sessionId', 'action', 'effect'],
      },
      execute: async (args, toolCtx) => {
        if (!sessionV2) return errResult(new Error('sessionV2 已关闭'));
        try {
          return await executeControlAction(
            String(args.sessionId || ''),
            args as Record<string, unknown>,
            toolCtx as Record<string, unknown>,
          );
        } catch (err) {
          return errResult(err);
        }
      },
    });

    ctx.registerTool({
      name: 'computer_control_handoff',
      description:
        '在 AI 控制与用户接管之间切换。action=take 冻结 AI 输入；action=return 恢复 AI，但之前的观察、坐标和 ref 全部失效，必须重新 observe。',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          action: { type: 'string', enum: ['take', 'return'] },
        },
        required: ['sessionId', 'action'],
      },
      execute: async (args) => {
        if (!sessionV2) return errResult(new Error('sessionV2 已关闭'));
        try {
          const sessionId = String(args.sessionId || '');
          const action = String(args.action || '');
          if (action === 'take') controlSessions.beginHandoff(sessionId);
          else if (action === 'return') controlSessions.returnControl(sessionId);
          else throw new Error('action 必须是 take 或 return');
          // 接管与交还会改变窗口状态：后端快照与句柄缓存一律作废，强制重新观察。
          backendObservations.delete(sessionId);
          backendHandles.delete(sessionId);
          await pushPluginAudit(ctx.storage, {
            t: Date.now(),
            target: 'desktop',
            action: \`computer_control_handoff:\${action}\`,
            ok: true,
            detail: { sessionId },
          });
          return textResult({
            ok: true,
            session: controlSessions.get(sessionId),
            ...(action === 'return' ? { nextStep: '旧观察与坐标已全部失效，请重新 computer_control_observe' } : {}),
          });
        } catch (err) {
          return errResult(err);
        }
      },
    });

    ctx.registerTool({
      name: 'computer_control_end',
      description: '结束电脑控制会话，立即释放输入会话并拆除黄色窗口边框。',
      inputSchema: {
        type: 'object',
        properties: { sessionId: { type: 'string' } },
        required: ['sessionId'],
      },
      execute: async (args) => {
        try {
          const sessionId = String(args.sessionId || '');
          const session = controlSessions.end(sessionId);
          cleanupControlScreenshots(sessionId);
          backendObservations.delete(sessionId);
          backendHandles.delete(sessionId);
          await stopComputerControl(sessionId);
          // 轨迹保留：结束会话后仍要能「保存为自动化草稿」，由插件停用时统一释放。
          return textResult({ ok: true, session, traceSteps: actionTrace.entries(sessionId).length });
        } catch (err) {
          return errResult(err);
        }
      },
    });

    ctx.registerTool({
      name: 'computer_control_app_approval',
      description:
        '查看、允许或撤销按设备保存的电脑控制应用授权。allow 前必须先通过 confirm_user 得到用户对具体应用的明确允许，再传 confirm=true。',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'allow', 'revoke'] },
          deviceId: { type: 'string', description: '默认 local' },
          appId: { type: 'string', description: '窗口返回的 exePath 或进程名' },
          displayName: { type: 'string' },
          confirm: { type: 'boolean', description: 'allow 必须传 true' },
        },
        required: ['action'],
      },
      execute: async (args) => {
        try {
          const policy = await getControlPolicy();
          const action = String(args.action || '');
          const deviceId = String(args.deviceId || 'local');
          if (action === 'list') {
            return textResult({ ok: true, deviceId, apps: policy.list(deviceId) });
          }
          const appId = String(args.appId || '').trim();
          if (!appId) throw new Error('appId 必填');
          if (action === 'allow') {
            requireConfirm(args as Record<string, unknown>, \`允许 AI 控制应用「\${args.displayName || appId}」\`);
            const grant = policy.approve(deviceId, appId, String(args.displayName || path.basename(appId)));
            await saveControlPolicy(policy);
            return textResult({ ok: true, grant });
          }
          if (action === 'revoke') {
            const revoked = policy.revoke(deviceId, appId);
            await saveControlPolicy(policy);
            return textResult({ ok: true, revoked });
          }
          throw new Error('action 必须是 list、allow 或 revoke');
        } catch (err) {
          return errResult(err);
        }
      },
    });

    // ===== 验收 / 录制 / 草稿 / 后端状态（Cua 融合方案 §5.3）=====
    // 这五个工具只做「读取、判定、留证、生成草稿」，不直接改外部状态；
    // 验收 unknown 绝不当成成功；录制默认关且开录必须确认；草稿只产出、不发布。

    /** 把模型传入的 expect 数组归一为后端可消费的 VerifyPredicate，最多 8 条（Cua 上限）。 */
    const toVerifyPredicates = (raw: unknown): VerifyPredicate[] => {
      const arr = Array.isArray(raw) ? raw : [];
      const out: VerifyPredicate[] = [];
      for (const item of arr.slice(0, 8)) {
        if (!item || typeof item !== 'object') continue;
        const o = item as Record<string, unknown>;
        const kind = String(o.kind || '').toLowerCase();
        if (kind === 'window') {
          const boundsAtLeast = o.boundsAtLeast && typeof o.boundsAtLeast === 'object'
            ? o.boundsAtLeast as Record<string, unknown> : null;
          out.push({
            kind: 'window',
            ...(o.exists != null ? { exists: o.exists !== false } : {}),
            ...(o.titleContains ? { titleContains: String(o.titleContains) } : {}),
            ...(o.processName ? { processName: String(o.processName) } : {}),
            ...(boundsAtLeast
              ? { boundsAtLeast: { width: Number(boundsAtLeast.width) || 0, height: Number(boundsAtLeast.height) || 0 } }
              : {}),
          });
        } else if (kind === 'element') {
          out.push({
            kind: 'element',
            ...(o.ref ? { ref: String(o.ref) } : {}),
            ...(o.role ? { role: String(o.role) } : {}),
            ...(o.name ? { name: String(o.name) } : {}),
            ...(o.nameContains ? { nameContains: String(o.nameContains) } : {}),
            ...(o.automationId ? { automationId: String(o.automationId) } : {}),
            ...(o.valueEquals != null ? { valueEquals: String(o.valueEquals) } : {}),
            ...(o.exists != null ? { exists: o.exists !== false } : {}),
            ...(o.enabled != null ? { enabled: o.enabled !== false } : {}),
          });
        } else if (kind === 'file') {
          out.push({
            kind: 'file',
            path: String(o.path || ''),
            ...(o.exists != null ? { exists: o.exists !== false } : {}),
            ...(o.nonEmpty != null ? { nonEmpty: o.nonEmpty !== false } : {}),
            ...(o.sha256 ? { sha256: String(o.sha256) } : {}),
            ...(o.modifiedAfter != null ? { modifiedAfter: Number(o.modifiedAfter) } : {}),
          });
        } else if (kind === 'process') {
          out.push({
            kind: 'process',
            ...(o.name ? { name: String(o.name) } : {}),
            ...(o.pid != null ? { pid: Number(o.pid) } : {}),
            running: o.running !== false,
          });
        }
      }
      return out;
    };

    const currentWorkspaceRoot = (): string => {
      const ws = serverState.workspaceDir?.trim();
      return ws ? path.resolve(ws) : '';
    };

    ctx.registerTool({
      name: 'computer_control_backend_status',
      description:
        '返回电脑操作执行后端的选择结果与各后端状态：当前配置(auto/native/cua-driver)、已选后端、回退原因、每个后端是否可用、驱动版本、能力清单与已知限制。用于插件管理页展示与故障诊断，只读、不产生任何输入。',
      inputSchema: { type: 'object', properties: {} },
      execute: async () => {
        try {
          const snapshot = await backendRouter.status();
          return textResult({ ok: true, activeBackend: backendRouter.activeBackendId(), ...snapshot });
        } catch (err) {
          return errResult(err);
        }
      },
    });

    ctx.registerTool({
      name: 'computer_control_verify',
      description:
        '对当前会话窗口执行结构化完成条件判断，返回 satisfied / unsatisfied / unknown 三态结论。'
        + 'expect 为 1~8 个谓词（AND 关系）：kind=window(存在/标题/进程/尺寸)、kind=element(ref/role/name/value/enabled，ref 来自最近一次 observe)、kind=file(存在/非空/sha256/修改时间)、kind=process(运行状态)。'
        + 'unknown 表示「无法判定」，绝不能当成成功——遍历不完整、含不可信区域或文件越出工作目录都会返回 unknown。这是只读判定，不改变窗口状态。',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          expect: { type: 'array', description: '验收谓词数组，最多 8 条，AND 组合', items: { type: 'object' } },
        },
        required: ['sessionId', 'expect'],
      },
      execute: async (args, toolCtx) => {
        if (!sessionV2) return errResult(new Error('sessionV2 已关闭'));
        try {
          const sessionId = String(args.sessionId || '');
          const session = controlSessions.get(sessionId);
          if (!session) throw new ControlSessionError('session-not-found', \`session not found: \${sessionId}\`);
          if (session.phase === 'ended') throw new ControlSessionError('invalid-transition', '会话已结束，无法验收');
          if (!session.window) throw new ControlSessionError('window-required', '绑定目标窗口后才能验收');
          const predicates = toVerifyPredicates(args.expect);
          if (!predicates.length) throw new Error('expect 至少包含一个有效谓词（window/element/file/process）');
          const handle = await controlBackendHandle(sessionId, session.window);
          const observation = backendObservations.get(sessionId) || null;
          const allowedRoots: string[] = [];
          const ws = currentWorkspaceRoot();
          if (ws) allowedRoots.push(ws);
          const startedAt = Date.now();
          const result = await backendRouter.verify(handle, predicates, observation, { allowedRoots });
          await pushPluginAudit(ctx.storage, {
            t: Date.now(),
            target: 'desktop',
            action: 'computer_control_verify',
            ok: true,
            readOnly: true,
            detail: {
              sessionId,
              backend: result.backend,
              status: result.status,
              predicates: result.predicates.map((p) => ({ index: p.index, status: p.status, unknownReason: p.unknownReason })),
              ms: Date.now() - startedAt,
            },
          });
          void toolCtx;
          return textResult({
            ok: true,
            verify: {
              status: result.status,
              satisfied: result.status === 'satisfied',
              done: result.status === 'satisfied',
              message: result.status === 'satisfied'
                ? '全部条件满足，任务可判定完成。'
                : result.status === 'unsatisfied'
                  ? '存在未满足条件，任务未完成，可继续操作或提示用户。'
                  : '无法判定完成（unknown），必须补充证据或转人工，不得当作成功。',
            },
            predicates: result.predicates,
            evidence: result.evidence,
            elapsedMs: result.elapsedMs,
            backend: result.backend,
          });
        } catch (err) {
          return errResult(err);
        }
      },
    });

    ctx.registerTool({
      name: 'computer_control_record_start',
      description:
        '开始记录当前会话的操作轨迹、动作 JSON 与（可选）截图/视频证据，供失败诊断与「保存为自动化草稿」。'
        + '原生后端不支持录制，仅 Cua 后端可用。recordVideo=true 会录屏，画面不会自动脱敏，必须先向用户确认并传 confirm=true。'
        + '输出目录固定落在工作目录内的 recordings 子目录，不得越界。',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          recordVideo: { type: 'boolean', description: '默认 false；true 需 confirm=true' },
          redactValues: { type: 'array', items: { type: 'string' }, description: '动作 JSON 中需替换为 [redacted] 的敏感字面量' },
        },
        required: ['sessionId'],
      },
      execute: async (args) => {
        if (!sessionV2) return errResult(new Error('sessionV2 已关闭'));
        try {
          const sessionId = String(args.sessionId || '');
          const session = controlSessions.get(sessionId);
          if (!session || session.phase === 'ended') throw new ControlSessionError('session-not-found', '会话不存在或已结束');
          const recordVideo = args.recordVideo === true;
          if (recordVideo) {
            requireConfirm(args as Record<string, unknown>, '开启屏幕录制（画面不会自动脱敏）');
          }
          const ws = currentWorkspaceRoot();
          const base = ws || screenshotsDir();
          const outputDir = path.join(base, 'computer-control-record', sessionId.replace(/[^\\w.-]/g, '_'));
          if (ws && !isWithinRoot(outputDir, ws)) throw new Error('录制目录越出工作目录');
          const redactValues = Array.isArray(args.redactValues) ? (args.redactValues as unknown[]).map(String).filter(Boolean) : [];
          await backendRouter.startRecording({ outputDir, recordVideo, redactValues });
          await pushPluginAudit(ctx.storage, {
            t: Date.now(),
            target: 'desktop',
            action: 'computer_control_record_start',
            ok: true,
            detail: { sessionId, recordVideo, outputDir },
          });
          return textResult({
            ok: true,
            recording: { outputDir, recordVideo, redacted: true },
            warning: '录制脱敏只清理动作 JSON；截图与视频不会自动脱敏。敏感输入（密码/验证码/Token）期间必须先 record_stop 或转人工接管。',
            nextStep: '完成动作后调用 computer_control_record_stop 收口并登记证据文件。',
          });
        } catch (err) {
          return errResult(err);
        }
      },
    });

    ctx.registerTool({
      name: 'computer_control_record_stop',
      description: '停止当前会话的录制，登记动作文件与（可选）视频证据路径，回传脱敏范围与风险提示。',
      inputSchema: {
        type: 'object',
        properties: { sessionId: { type: 'string' } },
        required: ['sessionId'],
      },
      execute: async (args) => {
        if (!sessionV2) return errResult(new Error('sessionV2 已关闭'));
        try {
          const sessionId = String(args.sessionId || '');
          const result = await backendRouter.stopRecording();
          await pushPluginAudit(ctx.storage, {
            t: Date.now(),
            target: 'desktop',
            action: 'computer_control_record_stop',
            ok: true,
            detail: { sessionId, dir: result.dir, actionCount: result.actionCount },
          });
          return textResult({ ok: true, recording: result });
        } catch (err) {
          return errResult(err);
        }
      },
    });

    ctx.registerTool({
      name: 'computer_control_save_draft',
      description:
        '把当前会话的操作轨迹折叠成可重跑的自动化「草稿」（RPA desktop 步骤）：丢弃无效动作、把坐标点击尽量升级为 UIA 元素定位、标记高危步骤。'
        + '本工具只生成草稿并做结构校验，绝不自动发布——发布仍需在自动化工作台试跑并人工确认。'
        + '轨迹为空或校验不过会返回原因，不写入。',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          name: { type: 'string', description: '草稿名称' },
          description: { type: 'string' },
          params: { type: 'array', items: { type: 'object' }, description: '可参数化占位（可选）' },
        },
        required: ['sessionId', 'name'],
      },
      execute: async (args) => {
        if (!sessionV2) return errResult(new Error('sessionV2 已关闭'));
        try {
          const sessionId = String(args.sessionId || '');
          const name = String(args.name || '').trim();
          if (!name) throw new Error('name 必填');
          const traceEntries = actionTrace.entries(sessionId);
          if (!traceEntries.length) {
            return textResult({ ok: false, error: 'EMPTY_TRACE', message: '当前会话没有已记录的操作，无法生成草稿。先完成 observe + act 序列。' });
          }
          const { draft, notes } = actionTrace.toDraft(sessionId, {
            name,
            description: args.description ? String(args.description) : undefined,
            params: Array.isArray(args.params) ? (args.params as any) : undefined,
          });
          const validation = validateAutomationScriptDraft(draft);
          if (!validation.ok) {
            return textResult({
              ok: false,
              error: 'DRAFT_INVALID',
              errors: validation.errors,
              notes,
              draft,
              message: '草稿步骤未通过校验，请根据错误补充后重试（常见：步骤为空、元素定位缺少 processName）。',
            });
          }
          // 追加写入插件存储，供自动化工作台读取为「草稿」；发布流程仍由人工在工作台完成。
          const id = \`draft-\${crypto.randomUUID().slice(0, 12)}\`;
          const record = {
            id,
            sessionId,
            name,
            createdAt: Date.now(),
            source: 'computer-control',
            draft: validation.value,
            notes,
          };
          const existing = await ctx.storage.get<Array<Record<string, unknown>>>('controlAutoDrafts').catch(() => []);
          const list = Array.isArray(existing) ? existing : [];
          list.unshift(record);
          await ctx.storage.set('controlAutoDrafts', list.slice(0, 30));
          await pushPluginAudit(ctx.storage, {
            t: Date.now(),
            target: 'desktop',
            action: 'computer_control_save_draft',
            ok: true,
            detail: { sessionId, draftId: id, name, steps: validation.value.steps.length },
          });
          return textResult({
            ok: true,
            draftId: id,
            steps: validation.value.steps.length,
            notes,
            risky: validation.value.steps.filter((s) => s.type !== 'desktop.activateWindow').length,
            draft: validation.value,
            nextStep: '草稿已保存，可在自动化工作台打开试跑；试跑通过并人工确认后才允许发布，模型不能直接发布。',
          });
        } catch (err) {
          return errResult(err);
        }
      },
    });

    ctx.log(
      \`computer-use 插件已激活（maxOps=\${maxOps}/10min，allowSelfWindowClick=\${allowSelfWindowClick}），\` +
        \`注册 \${computerUseManifest.contributes?.tools?.length ?? 0} 个 computer_* 工具\` +
        \`（含 3 个只读：system_info / os_settings(read,list) / monitor_control(list) 与 4 个需确认的系统管理工具）\`,
    );
  },
  deactivate: async () => {
    try { await activeVoiceControl?.dispose(); } catch { /* voice cleanup is best effort */ }
    activeVoiceControl = null;
    // 停止清理器（临时截图文件保留到下次启用再回收，避免禁用期间误删用户还想看的图）
    if (reapTimer) { clearInterval(reapTimer); reapTimer = null; }
    if (controlExpiryTimer) { clearInterval(controlExpiryTimer); controlExpiryTimer = null; }
    activeControlSessions = null;
    cleanupControlScreenshots();
    try { residentInputAdapter?.stop(); } catch { /* ignore */ }
    residentInputAdapter = null;
    // 释放执行后端：Cua 内嵌驱动必须 shutdown，急停/禁用后不能留下还在接收输入的会话。
    try { await backendRouterInstance?.dispose(); } catch { /* ignore */ }
    backendRouterInstance = null;
    actionTraceInstance = null;
    await stopComputerControl('*');
  },
};

export function endAllComputerControlSessions(conversationId?: string): number {
  const wanted = String(conversationId || '');
  const sessions = (activeControlSessions?.activeSessions() || [])
    .filter((session) => !wanted || session.conversationId === wanted);
  for (const session of sessions) {
    try { activeControlSessions?.end(session.id); } catch { /* already ended */ }
    cleanupControlScreenshots(session.id);
  }
  void stopComputerControl('*');
  return sessions.length;
}

/** keys 数组 → SendKeys 序列（先经黑名单校验） */
function buildSendKeys(keys: string[]): string {
  const MOD: Record<string, string> = { ctrl: '^', control: '^', alt: '%', shift: '+' };
  const KEY: Record<string, string> = {
    enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}',
    space: ' ', backspace: '{BS}', delete: '{DEL}', del: '{DEL}', insert: '{INS}',
    home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}',
    up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}',
    break: '{BREAK}', capslock: '{CAPSLOCK}',
  };
  let seq = '';
  for (const raw of keys) {
    const k = raw.trim().toLowerCase();
    if (!k) continue;
    if (MOD[k]) { seq += MOD[k]; continue; }
    if (KEY[k]) { seq += KEY[k]; continue; }
    if (/^f([1-9]|1[0-6])$/.test(k)) { seq += \`{\${k.toUpperCase()}}\`; continue; }
    if (k.length === 1) { seq += k; continue; }
    throw new Error(\`不支持的按键: \${raw}\`);
  }
  return seq;
}
`;
// === generated:computer-use:end ===

export const PLUGIN_TEMPLATES: Record<string, PluginTemplate> = {
  'git-explorer': {
    manifest: {
      id: 'git-explorer',
      name: 'Git 文件管理',
      version: '1.0.0',
      description: '文件树浏览、Git 状态/差异/提交管理，对话中可打开目录',
      permissions: ['fs', 'shell', 'git'],
      contributes: { tools: ['git_status', 'git_diff', 'git_log', 'git_commit', 'git_file_tree'] },
    },
    code: GIT_EXPLORER_CODE,
    readme: '内置插件 git-explorer 源码：registerTool 注册 git 工具 + 调用 server service 的标准写法。',
  },
  'computer-use': {
    manifest: {
      id: 'computer-use',
      name: '电脑使用',
      version: '0.1.0',
      description:
        '智能体可操作本机软件：鼠标点击、键盘输入/快捷键、窗口激活、截屏、启动应用（Windows 全量支持；macOS 基础支持需辅助功能权限；默认关闭，需手动开启）',
      permissions: ['desktop-input', 'shell'],
      contributes: {
        tools: [
          'computer_screenshot',
          'computer_get_ui_tree',
          'computer_click_element',
          'computer_set_value',
          'computer_wait_for_element',
          'computer_mouse_click',
          'computer_mouse_move',
          'computer_mouse_drag',
          'computer_scroll',
          'computer_type',
          'computer_press_key',
          'computer_list_windows',
          'computer_activate_window',
          'computer_open_app',
          'computer_list_processes',
          'computer_list_installed_apps',
        ],
      },
      config: {
        type: 'object',
        properties: {
          maxOps: { type: 'number', description: '10 分钟窗口内最大输入操作次数', default: 200 },
          allowSelfWindowClick: { type: 'boolean', description: '允许操作本应用自身窗口（默认允许：网页游戏/内嵌浏览器需要在本应用窗口内点击）', default: true },
        },
      },
    },
    code: COMPUTER_USE_CODE,
    readme: [
      '# computer-use 内置插件源码',
      '',
      '智能体操作本机（鼠标/键盘/窗口/截屏）的完整参考实现，重点可参考：',
      '',
      '- 10 个 `computer_*` 工具的 inputSchema 与 execute 写法',
      '- Windows UI Automation：控件树、稳定 runtimeId/ref、Invoke/Value/Toggle 等语义模式，以及坐标兜底',
      '- PowerShell `-EncodedCommand`（UTF-16LE base64）执行系统命令，规避参数注入',
      '- Win32 P/Invoke（Add-Type）：SetCursorPos / mouse_event / EnumWindows / GetWindowRect',
      '- 护栏模式：滚动窗口操作上限（checkLimit）、危险组合键与进程黑名单（BLOCKED_KEYS/BLOCKED_PROCS）、',
      '  自窗点击拒绝（RectAt + 进程名比对）、全操作审计（ctx.storage + ctx.log）',
      '- panic 急停与 /audit 后端路由（registerBackendRoute 挂载在 /api/plugin/computer-use/*）',
      '- macOS osascript 分支（screencapture / cliclick 不可用时的降级路径）',
      '',
      'desktop-input 属高危权限：安装/启用需用户手动确认，智能体无法自行启用。',
    ].join('\n'),
  },
  template: {
    manifest: {
      id: 'my-plugin',
      name: '插件开发模板',
      version: '0.1.0',
      description: '新插件脚手架：registerTool / registerBackendRoute / storage / 事件 用法示例',
      permissions: [],
      contributes: { tools: ['my_tool_hello'] },
    },
    code: SCAFFOLD_CODE,
    readme: SCAFFOLD_README,
  },
};
