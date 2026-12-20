// ComfyUI 一键安装（2026-12-20）。
//
// ★ 边界（用户反复强调）：
//   · **发布包不含 ComfyUI / 任何模型**，本安装器只在用户明确点「一键安装」时
//     把 ComfyUI 便携包下载到**用户机器**（%LOCALAPPDATA%\yan-zhi\...），不进安装包。
//   · **不重复下载视频模型**：Wan2.1-I2V-1.3B 等模型由独立任务/用户自行放置，
//     本安装器只做「硬件体检 + 便携包落地 + 启动脚本 + 模型清单引导」。
//
// ★ 复用：下载走 shared 的 cnFirst(GITHUB_RELEASE_SOURCES)（国内优先），
//   解压走 exec-cmd 的 runCmd（与 python-ondemand 同构），探测走 comfyui-client.probeComfyui。

import { existsSync, promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cnFirst, GITHUB_RELEASE_SOURCES, fillUrl } from '@yan-zhi/shared';
import { createLogger } from './logger.js';
import { runCmd } from './exec-cmd.js';
import { downloadMediaBinary } from './media-fetch.js';
import { inspectMachine, recommendTier, formatHardwareHint } from './hardware-probe.js';
import { probeComfyui } from './comfyui-client.js';

const logger = createLogger('comfyui-install');

/** ComfyUI 便携包：官方 Windows portable（自带 Python + CUDA torch）。版本可按需更新。 */
export const COMFYUI_PORTABLE_REPO = 'comfyanonymous/ComfyUI';
export const COMFYUI_PORTABLE_TAG = 'v0.3.48';
export const COMFYUI_PORTABLE_FILE = 'ComfyUI_windows_portable_nvidia.7z';

/** 落地目录：用户机器，非发布包。 */
export function comfyuiTargetDir(): string {
  return path.join(process.env.LOCALAPPDATA || process.env.APPDATA || path.join(os.homedir(), '.yan-zhi'), 'yan-zhi', 'comfyui');
}

export interface ComfyuiInstallOutcome {
  ok: boolean;
  error?: string;
  path?: string;
  notes?: string[];
}

/**
 * 一键安装 ComfyUI 便携包（不含模型）。
 * ★ 装前硬件体检：不达标直接拒绝，不让低配机器盲下几百 MB 便携包再发现跑不动。
 */
export async function installComfyuiPortable(
  onProgress?: (msg: string, p?: number) => void,
): Promise<ComfyuiInstallOutcome> {
  const target = comfyuiTargetDir();
  const mainExe = path.join(target, 'ComfyUI_windows_portable', 'run_nvidia_gpu.bat');
  if (existsSync(mainExe)) {
    return { ok: true, path: mainExe, notes: ['ComfyUI 便携包已在用户目录，未重复下载'] };
  }

  // 装前体检（workload 用图生视频门槛，最严格）
  const machine = await inspectMachine();
  const gate = recommendTier(machine, 'image-i2v-wan13b');
  if (!gate.meets) {
    const hint = formatHardwareHint(gate, machine);
    return { ok: false, error: `硬件不满足，已取消安装。${hint}` };
  }

  if (process.platform !== 'win32') {
    return {
      ok: false,
      error: '当前仅提供 Windows 便携包一键安装；macOS / Linux 请按 ComfyUI 官方仓库自行安装（https://github.com/comfyanonymous/ComfyUI）',
    };
  }

  const urls = cnFirst(GITHUB_RELEASE_SOURCES).map((s) =>
    fillUrl(s.url, { repo: COMFYUI_PORTABLE_REPO, tag: COMFYUI_PORTABLE_TAG, file: COMFYUI_PORTABLE_FILE }),
  );

  const work = path.join(os.tmpdir(), `yz-comfyui-${Date.now()}`);
  try {
    onProgress?.('下载 ComfyUI 便携包（国内镜像优先，约 1-3 分钟）…', 5);
    await fsp.mkdir(work, { recursive: true });
    const archive = path.join(work, COMFYUI_PORTABLE_FILE);
    let lastErr = '';
    let downloaded = false;
    for (const url of urls) {
      try {
        const buf = await downloadMediaBinary(url, 20 * 60 * 1000);
        if (buf.length < 1024 * 1024) throw new Error(`内容过小(${buf.length}B)`);
        await fsp.writeFile(archive, buf);
        downloaded = true;
        break;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        onProgress?.(`下载源失败，换下一个…`, 15);
      }
    }
    if (!downloaded) throw new Error(`所有下载源均失败：${lastErr}`);

    onProgress?.('解压便携包…', 70);
    await fsp.mkdir(target, { recursive: true });
    // 7z 解压优先用 7z.exe（Windows 常见），否则提示手动
    const extracted = await runCmd('7z', ['x', archive, `-o${target}`, '-y'], {
      timeoutMs: 15 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (!extracted.ok) {
      return {
        ok: false,
        error: '便携包已下载但自动解压失败（本机未安装 7-Zip）。请用 7-Zip 手动解压到目标目录。',
        path: archive,
        notes: [`下载文件：${archive}`, `目标目录：${target}`],
      };
    }

    onProgress?.('写启动脚本…', 95);
    const startScript = path.join(target, 'start-comfyui.bat');
    await fsp.writeFile(
      startScript,
      `@echo off\r\ncd /d "%~dp0ComfyUI_windows_portable"\r\ncall run_nvidia_gpu.bat\r\n`,
      'utf8',
    );

    const ready = existsSync(mainExe);
    logger.info(`[comfyui-install] 便携包安装完成 target=${target} ready=${ready}`);
    return {
      ok: ready,
      error: ready ? undefined : '解压完成但未找到 run_nvidia_gpu.bat，请检查目录结构',
      path: startScript,
      notes: [
        `启动：双击 ${startScript}`,
        '模型（Wan2.1-I2V-1.3B 全套约 10GB）由模型下载任务/自行放置到 ComfyUI_windows_portable/ComfyUI/models/ 下对应目录',
        '启动后言智会自动探测 8188 端口（可用 YZ_COMFYUI_URL 改端口）',
      ],
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.warn(`[comfyui-install] 失败：${msg}`);
    return { ok: false, error: msg };
  } finally {
    try { await fsp.rm(work, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** 安装器 isInstalled：便携包存在 + ComfyUI 可达（双重，避免"装了没启动"显示已就绪）。 */
export async function isComfyuiInstalled(): Promise<boolean> {
  const target = comfyuiTargetDir();
  const mainExe = path.join(target, 'ComfyUI_windows_portable', 'run_nvidia_gpu.bat');
  if (!existsSync(mainExe)) return false;
  const probe = await probeComfyui();
  return probe.status === 'ready';
}

/** 安装完成后的模型清单引导（缺什么模型说清楚，不假装就绪）。 */
export async function comfyuiModelGuidance(): Promise<string[]> {
  const probe = await probeComfyui();
  if (probe.status !== 'ready' || !probe.models) {
    return ['ComfyUI 未启动或未连接，请先启动后重试'];
  }
  const out: string[] = [];
  if (!probe.models.checkpoints.length) out.push('未发现 checkpoint：请将生图/生视频模型放入 models/checkpoints/');
  if (!probe.models.clipVision.length) out.push('未发现 CLIP Vision：图生视频需 clip_vision_h.safetensors 放入 models/clip_vision/');
  if (!probe.models.vaes.length) out.push('未发现独立 VAE：建议将 wan2.1_vae.safetensors 放入 models/vae/');
  if (!out.length) out.push(`本机已就绪：${probe.models.checkpoints.length} 个 checkpoint / ${probe.models.clipVision.length} 个 CLIP Vision`);
  return out;
}
