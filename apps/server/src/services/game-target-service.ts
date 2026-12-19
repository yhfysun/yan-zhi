/**
 * 游戏多发布目标服务。
 *
 * 这一层只负责目标能力矩阵、目标配置持久化和本机工具链发现。
 * 真正构建/上传由后续 target adapter 调用官方 CLI，不允许在这里伪造成功。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  GAME_TARGET_IDS,
  normalizeGameTarget,
  normalizeGameTargetProfile,
  type GameEngineKind,
  type GameProjectTarget,
  type GameTargetId,
  type GameTargetProfile,
  type GameTargetStatus,
} from '@yan-zhi/shared';
import {
  GameStoreError,
  getGameProject,
  updateGameProject,
} from './game-project-store.js';
import { detectExternalEngines } from './game-engine-detection.js';

export type TargetSupport = 'supported' | 'experimental' | 'unsupported';

export interface GameTargetCapability {
  id: GameTargetId;
  label: string;
  description: string;
  support: TargetSupport;
  note: string;
}

export interface GameTargetView extends GameProjectTarget {
  label: string;
  support: TargetSupport;
  note: string;
}

const TARGET_META: Record<GameTargetId, { label: string; description: string }> = {
  web: { label: 'Web', description: '浏览器可玩与分享链接' },
  'wechat-minigame': { label: '微信小游戏', description: '微信小游戏构建、开发版上传与提审准备' },
  'alipay-minigame': { label: '支付宝小游戏', description: '支付宝小游戏构建、开发版与提审准备' },
  'steam-windows': { label: 'Steam Windows', description: 'SteamPipe Windows 构建与测试分支上传' },
  'steam-linux': { label: 'Steam Linux', description: 'SteamPipe Linux 构建与测试分支上传' },
  'steam-macos': { label: 'Steam macOS', description: 'SteamPipe macOS 构建与测试分支上传' },
};

const SUPPORT: Record<GameEngineKind, Partial<Record<GameTargetId, { support: TargetSupport; note: string }>>> = {
  canvas: {
    web: { support: 'supported', note: '言智内置 Canvas 2D 运行器' },
    'wechat-minigame': { support: 'unsupported', note: '内置 Canvas 运行器不直接产出小游戏包；请导出 Web 包或使用 Cocos 工程' },
    'alipay-minigame': { support: 'unsupported', note: '内置 Canvas 运行器不直接产出小游戏包；请导出 Web 包或使用 Cocos 工程' },
    'steam-windows': { support: 'unsupported', note: 'Canvas 2D 不走原生 Steam 构建' },
    'steam-linux': { support: 'unsupported', note: 'Canvas 2D 不走原生 Steam 构建' },
    'steam-macos': { support: 'unsupported', note: 'Canvas 2D 不走原生 Steam 构建' },
  },
  three: {
    web: { support: 'supported', note: '言智内置 Three.js 运行器' },
    'wechat-minigame': { support: 'unsupported', note: '内置 Three.js 运行器不直接产出小游戏包；请导出 Web 包或使用 Cocos 工程' },
    'alipay-minigame': { support: 'unsupported', note: '内置 Three.js 运行器不直接产出小游戏包；请导出 Web 包或使用 Cocos 工程' },
    'steam-windows': { support: 'unsupported', note: 'Three.js 工程不直接走原生 Steam 构建' },
    'steam-linux': { support: 'unsupported', note: 'Three.js 工程不直接走原生 Steam 构建' },
    'steam-macos': { support: 'unsupported', note: 'Three.js 工程不直接走原生 Steam 构建' },
  },
  cocos: {
    web: { support: 'supported', note: 'Cocos Creator Web 构建目标' },
    'wechat-minigame': { support: 'supported', note: 'Cocos Creator 官方微信小游戏构建目标' },
    'alipay-minigame': { support: 'supported', note: 'Cocos Creator 官方支付宝小游戏构建目标' },
    'steam-windows': { support: 'experimental', note: '使用 Cocos 原生 Windows 构建后再接 Steamworks' },
    'steam-linux': { support: 'unsupported', note: '首批不接 Cocos Linux Steam 构建' },
    'steam-macos': { support: 'unsupported', note: '首批不接 Cocos macOS Steam 构建' },
  },
  godot: {
    web: { support: 'supported', note: 'Godot Web 导出' },
    'wechat-minigame': { support: 'unsupported', note: 'Godot 无官方微信小游戏一键目标' },
    'alipay-minigame': { support: 'unsupported', note: 'Godot 无官方支付宝小游戏一键目标' },
    'steam-windows': { support: 'supported', note: 'Godot --export-release 后接 SteamPipe' },
    'steam-linux': { support: 'supported', note: 'Godot --export-release 后接 SteamPipe' },
    'steam-macos': { support: 'supported', note: 'Godot --export-release 后接 SteamPipe' },
  },
  unity: {
    web: { support: 'experimental', note: '需要 Unity WebGL 模板' },
    'wechat-minigame': { support: 'unsupported', note: '需要微信官方 Unity 转换插件，当前未自动调用' },
    'alipay-minigame': { support: 'unsupported', note: '需要支付宝官方 Unity 转换插件，当前未自动调用' },
    'steam-windows': { support: 'supported', note: 'Unity StandaloneWindows64 真实构建 + SteamPipe' },
    'steam-linux': { support: 'supported', note: 'Unity StandaloneLinux64 真实构建 + SteamPipe' },
    'steam-macos': { support: 'supported', note: 'Unity StandaloneOSX 真实构建 + SteamPipe' },
  },
  unreal: {
    web: { support: 'unsupported', note: '首批不接 Unreal Web 目标' },
    'wechat-minigame': { support: 'unsupported', note: '首批不接 Unreal 小游戏目标' },
    'alipay-minigame': { support: 'unsupported', note: '首批不接 Unreal 小游戏目标' },
    'steam-windows': { support: 'supported', note: 'Unreal Win64 Shipping 构建' },
    'steam-linux': { support: 'experimental', note: '需要本机 Linux 交叉/原生构建环境' },
    'steam-macos': { support: 'experimental', note: '需要本机 macOS 构建环境' },
  },
};

export function targetCapabilitiesForEngine(engine: GameEngineKind): GameTargetCapability[] {
  return GAME_TARGET_IDS.map((id) => {
    const matrix = SUPPORT[engine]?.[id] || { support: 'unsupported' as const, note: '当前引擎未配置该目标' };
    return {
      id,
      label: TARGET_META[id].label,
      description: TARGET_META[id].description,
      support: matrix.support,
      note: matrix.note,
    };
  });
}

export function listGameProjectTargets(projectId: string): {
  projectId: string;
  engine: GameEngineKind;
  targets: GameTargetView[];
  capabilities: GameTargetCapability[];
} {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
  const capabilities = targetCapabilitiesForEngine(project.engine);
  const configured = new Map(project.targets.map((target) => [target.id, target]));
  return {
    projectId,
    engine: project.engine,
    targets: capabilities.map((capability) => {
      const target = configured.get(capability.id) || {
        id: capability.id,
        status: 'not-configured' as GameTargetStatus,
        profile: {},
      };
      return {
        ...target,
        label: capability.label,
        support: capability.support,
        note: capability.note,
      };
    }),
    capabilities,
  };
}

export interface GameTargetConfigurationPatch {
  status?: 'not-configured' | 'configured';
  profile?: GameTargetProfile;
}

export interface GameTargetExecutionPatch {
  status: GameTargetStatus;
  lastBuildId?: string;
  lastError?: string;
}

function requireSupportedTarget(projectId: string, targetId: string) {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
  if (!(GAME_TARGET_IDS as readonly string[]).includes(targetId)) {
    throw new GameStoreError('INVALID_INPUT', `未知发布目标：${targetId}`);
  }
  const id = targetId as GameTargetId;
  const capability = targetCapabilitiesForEngine(project.engine).find((item) => item.id === id);
  if (!capability || capability.support === 'unsupported') {
    throw new GameStoreError('INVALID_INPUT', `引擎 ${project.engine} 不支持目标 ${id}`, {
      details: { engine: project.engine, target: id, support: capability?.support || 'unsupported' },
    });
  }
  return { project, id, capability };
}

function writeGameProjectTarget(
  projectId: string,
  id: GameTargetId,
  patch: Partial<GameTargetExecutionPatch> & { profile?: GameTargetProfile },
): ReturnType<typeof listGameProjectTargets> {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
  const current = project.targets.find((target) => target.id === id) || {
    id,
    status: 'not-configured' as GameTargetStatus,
    profile: {},
  };
  const normalized = normalizeGameTarget({
    ...current,
    ...patch,
    id,
    profile: normalizeGameTargetProfile({ ...current.profile, ...(patch.profile || {}) }),
    updatedAt: Date.now(),
  });
  if (!normalized) throw new GameStoreError('INVALID_INPUT', `目标配置无效：${id}`);
  const nextTargets = project.targets.some((target) => target.id === id)
    ? project.targets.map((target) => (target.id === id ? normalized : target))
    : [...project.targets, normalized];
  updateGameProject(projectId, { targets: nextTargets });
  return listGameProjectTargets(projectId);
}

/**
 * 用户/模型可调用的目标配置入口。
 * 只允许配置态（not-configured/configured），构建、上传、审核、上线状态只能由
 * 对应适配器根据真实进程结果推进，防止模型一句话伪造“已发布”。
 */
export function patchGameProjectTarget(
  projectId: string,
  targetId: string,
  patch: GameTargetConfigurationPatch,
): ReturnType<typeof listGameProjectTargets> {
  if (patch && ('lastBuildId' in patch || 'lastError' in patch)) {
    throw new GameStoreError('INVALID_INPUT', 'lastBuildId/lastError 是系统执行字段，不能由配置接口写入');
  }
  if (patch?.status && patch.status !== 'not-configured' && patch.status !== 'configured') {
    throw new GameStoreError(
      'INVALID_INPUT',
      `目标状态 ${patch.status} 只能由真实构建/上传流程推进，不能在目标配置中直接写入`,
    );
  }
  const { project, id } = requireSupportedTarget(projectId, targetId);
  const current = project.targets.find((target) => target.id === id);
  const hasProfilePatch = !!patch?.profile && Object.keys(patch.profile).length > 0;
  const status = patch?.status || (
    hasProfilePatch && (!current || current.status === 'not-configured') ? 'configured' : current?.status
  );
  return writeGameProjectTarget(projectId, id, {
    profile: patch?.profile,
    ...(status ? { status } : {}),
  });
}

/**
 * 仅内部构建/上传适配器调用：根据真实执行结果推进目标状态。
 * 路由和模型工具不暴露此入口。
 */
export function applyGameTargetExecutionState(
  projectId: string,
  targetId: string,
  patch: GameTargetExecutionPatch,
): ReturnType<typeof listGameProjectTargets> {
  const { id } = requireSupportedTarget(projectId, targetId);
  return writeGameProjectTarget(projectId, id, {
    status: patch.status,
    ...(patch.lastBuildId !== undefined ? { lastBuildId: patch.lastBuildId } : {}),
    ...(patch.lastError !== undefined ? { lastError: patch.lastError } : {}),
  });
}

function firstExistingPath(candidates: Array<string | undefined>): string | undefined {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const expanded = candidate.replace(/%([^%]+)%/g, (_, name: string) => process.env[name] || `%${name}%`);
    if (fs.existsSync(expanded)) return expanded;
  }
  return undefined;
}

function findOnPath(names: string[]): string | undefined {
  const dirs = String(process.env.PATH || '').split(path.delimiter).map((item) => item.trim()).filter(Boolean);
  for (const name of names) {
    for (const dir of dirs) {
      const full = path.join(dir, name);
      if (fs.existsSync(full)) return full;
    }
  }
  return undefined;
}

export interface PlatformToolchainStatus {
  id: 'wechat-devtools' | 'alipay-devtools' | 'steamcmd';
  label: string;
  installed: boolean;
  path?: string;
  note: string;
}

export function detectGameToolchains() {
  const engines = detectExternalEngines();
  const wechat = firstExistingPath([
    process.env.YZ_WECHAT_DEVTOOLS_PATH,
    'C:\\Program Files (x86)\\Tencent\\微信web开发者工具\\cli.bat',
    'C:\\Program Files\\Tencent\\微信web开发者工具\\cli.bat',
    'C:\\Program Files (x86)\\Tencent\\微信开发者工具\\cli.bat',
    'C:\\Program Files\\Tencent\\微信开发者工具\\cli.bat',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', '微信开发者工具', 'cli.bat') : undefined,
    '/Applications/wechatwebdevtools.app/Contents/MacOS/cli',
    '/Applications/微信开发者工具.app/Contents/MacOS/cli',
  ]) || findOnPath(['wechat-devtools-cli.cmd', 'wechat-devtools-cli']);
  const alipay = firstExistingPath([
    process.env.YZ_ALIPAY_MINIDEV_PATH,
    process.env.YZ_ALIPAY_DEVTOOLS_PATH,
  ]) || findOnPath(['minidev.cmd', 'minidev', 'minidev.ps1']);
  const steamcmd = firstExistingPath([
    process.env.YZ_STEAMCMD_PATH,
    'C:\\steamcmd\\steamcmd.exe',
    'C:\\Program Files (x86)\\Steam\\steamcmd.exe',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Steam', 'steamcmd.exe') : undefined,
    '/usr/bin/steamcmd',
    '/usr/local/bin/steamcmd',
  ]) || findOnPath(['steamcmd.exe', 'steamcmd']);
  const platformTools: PlatformToolchainStatus[] = [
    {
      id: 'wechat-devtools',
      label: '微信开发者工具',
      installed: !!wechat,
      path: wechat,
      note: wechat
        ? '已检出，可继续校验登录态与 AppID'
        : '未检出；安装微信开发者工具并在设置中开启服务端口，或设置 YZ_WECHAT_DEVTOOLS_PATH',
    },
    {
      id: 'alipay-devtools',
      label: '支付宝 minidev CLI',
      installed: !!alipay,
      path: alipay,
      note: alipay
        ? '已检出；可上传支付宝开发版（首次需先执行 minidev login）'
        : '未检出；执行 npm i -g minidev && minidev login，或设置 YZ_ALIPAY_MINIDEV_PATH',
    },
    {
      id: 'steamcmd',
      label: 'SteamCMD',
      installed: !!steamcmd,
      path: steamcmd,
      note: steamcmd
        ? '已检出，仍需 Steamworks AppID/Depot 与构建账号'
        : '未检出；设置 YZ_STEAMCMD_PATH 或安装 Steamworks ContentBuilder（steamcmd）',
    },
  ];
  return { engines, platformTools };
}
