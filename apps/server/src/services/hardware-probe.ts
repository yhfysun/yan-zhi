// 本机硬件体检 + 负载分档判定（ComfyUI 本地生图/生视频、本地语言模型共用）。
//
// ★ 为什么单独一层（2026-12-20）：
//   用户明确要求「检查当前机器性能是否满足」——装之前查、用本地前查、设置页常驻展示。
//   本模块**只检测、不下载、不写文件、不联网**（除 nvidia-smi 子进程），因此：
//   · 没装 ComfyUI / Ollama 的空机器也能出报告（否则「引导」无从谈起）；
//   · 可被 vitest 直接 mock runCmd 真跑分档逻辑（不依赖真显卡）。
//
// ★ 设计约束：
//   · 所有探测失败一律降级为「未检测到」，永不抛错（体检不该让主流程崩）；
//   · 判定是纯函数 recommendTier(machine, workload)，宿主与测试共用同一实现；
//   · nvidia-smi 走 exec-cmd 的 runCmd 唯一出口（不自己 execFile）。

import os from 'node:os';
import { lookupOnPath, runCmd, type RunCmdResult } from './exec-cmd.js';

export type Workload = 'image-t2i' | 'image-i2v-wan13b' | 'image-i2v-ltx2b' | 'llm-code' | 'llm-business';

export interface MachineFacts {
  platform: NodeJS.Platform;
  arch: string;
  /** 逻辑 CPU 核数 */
  cpuCount: number;
  /** 总内存字节 */
  totalMemoryBytes: number;
  /** 可用内存字节 */
  freeMemoryBytes: number;
  /** 磁盘可用字节（用户目录所在盘） */
  diskFreeBytes: number;
  gpu: {
    detected: boolean;
    name: string;
    vramGb: number;
    driverVersion: string;
    /** 探测来源：nvidia-smi / none */
    source: 'nvidia-smi' | 'none';
  };
  detectedAt: number;
}

export interface TierResult {
  workload: Workload;
  meets: boolean;
  /** 分档：full / usable / degraded / insufficient */
  tier: 'full' | 'usable' | 'degraded' | 'insufficient';
  reasons: string[];
  suggestions: string[];
}

/** 可注入的依赖（测试用）：替换命令执行，避免依赖真机显卡。 */
export interface HardwareProbeDeps {
  run?: typeof runCmd;
  locate?: typeof lookupOnPath;
  now?: () => number;
}

function gigabytes(bytes: number): number {
  return Math.round((bytes / (1024 ** 3)) * 10) / 10;
}

/** 解析 nvidia-smi 的 CSV 输出（name, memory.total(MiB), driver_version）。纯函数，测试可直喂。 */
export function parseNvidiaSmiCsv(stdout: string): { name: string; vramGb: number; driverVersion: string } | null {
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^name/i.test(trimmed)) continue;
    const parts = trimmed.split(',').map((p) => p.trim());
    if (parts.length < 2) continue;
    const vramMb = Number(parts[1]);
    if (!Number.isFinite(vramMb) || vramMb <= 0) continue;
    return {
      name: parts[0] || 'NVIDIA GPU',
      vramGb: Math.round((vramMb / 1024) * 10) / 10,
      driverVersion: parts[2] || '',
    };
  }
  return null;
}

/** 采集硬件事实。永不抛错：任一探测失败都降级为「未检测到」。 */
export async function inspectMachine(deps: HardwareProbeDeps = {}): Promise<MachineFacts> {
  const run = deps.run || runCmd;
  const locate = deps.locate || lookupOnPath;
  const now = deps.now || (() => Date.now());

  let gpu: MachineFacts['gpu'] = { detected: false, name: '', vramGb: 0, driverVersion: '', source: 'none' };
  try {
    const smi = await locate('nvidia-smi');
    if (smi) {
      const r: RunCmdResult = await run(smi, [
        '--query-gpu=name,memory.total,driver_version',
        '--format=csv,noheader,nounits',
      ], { timeoutMs: 3000, maxBuffer: 1024 * 64 });
      if (r.ok) {
        const parsed = parseNvidiaSmiCsv(r.stdout);
        if (parsed) gpu = { detected: true, ...parsed, source: 'nvidia-smi' };
      }
    }
  } catch {
    // 体检不该因显卡探测失败而崩；保持「未检测到」
  }

  let diskFreeBytes = 0;
  try {
    const stats = (os as unknown as { statfs?: (p: string) => { bavail?: number; bsize?: number } }).statfs;
    if (typeof stats === 'function') {
      const s = stats(os.homedir());
      diskFreeBytes = Number(s?.bavail || 0) * Number(s?.bsize || 4096);
    }
  } catch {
    // Node 版本无 statfs 或路径不可读 → 0，判定里当作「未知」处理
  }

  return {
    platform: os.platform(),
    arch: os.arch(),
    cpuCount: os.cpus().length,
    totalMemoryBytes: os.totalmem(),
    freeMemoryBytes: os.freemem(),
    diskFreeBytes,
    gpu,
    detectedAt: now(),
  };
}

/**
 * 纯函数：按硬件事实判定某负载是否可跑。
 * 判定表来自方案 §4.1（Wan2.1-I2V-1.3B 需 8GB+ 显存，全套落盘 ~10GB）。
 */
export function recommendTier(machine: MachineFacts, workload: Workload): TierResult {
  const vram = machine.gpu.vramGb;
  const ramGb = gigabytes(machine.totalMemoryBytes);
  const diskGb = gigabytes(machine.diskFreeBytes);
  const hasGpu = machine.gpu.detected && vram > 0;
  const reasons: string[] = [];
  const suggestions: string[] = [];

  const base = (): TierResult => ({ workload, meets: false, tier: 'insufficient', reasons, suggestions });

  // LTX-Video 2B：峰值显存主要来自帧数×分辨率激活，不是文件大小；
  // fp8 ~10GB、GGUF Q4 激进 offload 可到 6GB，速度比 Wan 快一个数量级。
  if (workload === 'image-i2v-ltx2b') {
    if (diskGb > 0 && diskGb < 8) {
      reasons.push(`磁盘可用 ${diskGb}GB，LTX-Video 2B 模型 + VAE 约需 6~8GB`);
      suggestions.push('清理磁盘，或改用 GGUF Q4 量化版（约 1.4GB）');
    }
    if (!hasGpu) {
      reasons.push('未检测到 NVIDIA 独显，LTX-Video 2B 需 6GB+ 显存');
      suggestions.push('改用云端生视频，或加装 N 卡后一键安装 ComfyUI + LTX-Video 2B');
      return base();
    }
    if (vram >= 12) {
      reasons.push(`显存 ${vram}GB，可跑 LTX-Video 2B fp16 720p（约 20-40 秒）`);
      suggestions.push('推荐 768x512 / 97 帧，速度快；要更精细可再用 Wan 精修');
      return { workload, meets: true, tier: 'full', reasons, suggestions };
    }
    if (vram >= 8) {
      reasons.push(`显存 ${vram}GB，可跑 LTX-Video 2B fp8 + offload`);
      suggestions.push('推荐 fp8 + 768x512 / 81 帧，速度仍很快');
      return { workload, meets: true, tier: 'usable', reasons, suggestions };
    }
    if (vram >= 6) {
      reasons.push(`显存 ${vram}GB，需 GGUF 量化 + 激进 offload`);
      suggestions.push('用 LTX-Video 2B GGUF Q4/Q8 + CPU offload + 768x512，会慢一些但能出片');
      return { workload, meets: true, tier: 'degraded', reasons, suggestions };
    }
    reasons.push(`显存 ${vram}GB，不足以跑 LTX-Video 2B`);
    suggestions.push('改用云端生视频；本地需 6GB+ 显存');
    return base();
  }

  if (workload === 'image-i2v-wan13b') {
    if (diskGb > 0 && diskGb < 10) {
      reasons.push(`磁盘可用 ${diskGb}GB，Wan2.1-I2V-1.3B 全套约需 10GB`);
      suggestions.push('清理磁盘或只装扩散模型（2.4GB），其余按需补');
    }
    if (!hasGpu) {
      reasons.push('未检测到 NVIDIA 独显，图生视频需 8GB+ 显存');
      suggestions.push('改用云端生视频，或加装 N 卡后一键安装 ComfyUI + Wan2.1-I2V-1.3B');
      return base();
    }
    if (vram >= 12) {
      reasons.push(`显存 ${vram}GB，可跑 Wan2.1-I2V-1.3B 480p/720p`);
      suggestions.push('推荐 480p 或 720p / 81 帧 / 16fps，约 1-3 分钟');
      return { workload, meets: true, tier: 'full', reasons, suggestions };
    }
    if (vram >= 8) {
      reasons.push(`显存 ${vram}GB，可跑 480p（文本编码器用 fp8）`);
      suggestions.push('推荐 480p + umt5 fp8，约 2-5 分钟');
      return { workload, meets: true, tier: 'usable', reasons, suggestions };
    }
    if (vram >= 4) {
      reasons.push(`显存 ${vram}GB，低于 8GB 门槛，需量化版 + 降分辨率`);
      suggestions.push('用 1.3B 量化版 + 640x384 + 49 帧，会明显变慢；或改用云端');
      return { workload, meets: true, tier: 'degraded', reasons, suggestions };
    }
    reasons.push(`显存 ${vram}GB，不足以跑图生视频`);
    suggestions.push('改用云端生视频；本地需 8GB+ 显存');
    return base();
  }

  if (workload === 'image-t2i') {
    if (!hasGpu) {
      reasons.push('未检测到 NVIDIA 独显，本地生图仅能跑极小模型且很慢');
      suggestions.push('建议用云端生图，或加装 N 卡');
      return base();
    }
    if (vram >= 8) {
      reasons.push(`显存 ${vram}GB，可跑 SDXL / Flux 全档`);
      return { workload, meets: true, tier: 'full', reasons, suggestions };
    }
    if (vram >= 4) {
      reasons.push(`显存 ${vram}GB，可跑 SD1.5 / SDXL 低配`);
      suggestions.push('推荐 SD1.5 或 SDXL 量化版');
      return { workload, meets: true, tier: 'usable', reasons, suggestions };
    }
    reasons.push(`显存 ${vram}GB，本地生图能力有限`);
    suggestions.push('建议用云端生图');
    return base();
  }

  // llm-code / llm-business：Ollama 本地模型主要吃内存（可选 GPU 加速）
  const minRam = workload === 'llm-code' ? 8 : 8;
  if (ramGb < minRam) {
    reasons.push(`内存 ${ramGb}GB，低于本地模型建议的 ${minRam}GB`);
    suggestions.push(`选 3B 以下轻量模型（如 qwen3:1.7b），或增加内存`);
    return base();
  }
  if (ramGb >= 32 || vram >= 16) {
    reasons.push(`内存 ${ramGb}GB${hasGpu ? ` / 显存 ${vram}GB` : ''}，可跑 14B 级代码/业务模型`);
    return { workload, meets: true, tier: 'full', reasons, suggestions };
  }
  if (ramGb >= 16 || vram >= 8) {
    reasons.push(`内存 ${ramGb}GB${hasGpu ? ` / 显存 ${vram}GB` : ''}，可跑 7-8B 级模型`);
    suggestions.push('推荐 qwen2.5:7b / qwen3:8b / qwen2.5-coder:7b');
    return { workload, meets: true, tier: 'usable', reasons, suggestions };
  }
  reasons.push(`内存 ${ramGb}GB，只适合 3-4B 轻量模型`);
  suggestions.push('推荐 qwen3:4b / minicpm3:4b');
  return { workload, meets: true, tier: 'degraded', reasons, suggestions };
}

/** 给模型/前端看的中文提示（含关键数字，让"够不够"一眼可见）。 */
export function formatHardwareHint(result: TierResult, machine: MachineFacts): string {
  const vram = machine.gpu.detected ? `${machine.gpu.vramGb}GB` : '未检测到独显';
  const ram = gigabytes(machine.totalMemoryBytes);
  const label: Record<Workload, string> = {
    'image-t2i': '本地生图',
    'image-i2v-wan13b': '本地图生视频（Wan2.1-I2V-1.3B）',
    'image-i2v-ltx2b': '本地图生视频（LTX-Video 2B）',
    'llm-code': '本地代码模型',
    'llm-business': '本地业务模型',
  };
  const head = `${label[result.workload]}：当前显存 ${vram} / 内存 ${ram}GB —— ${result.meets ? '可运行' : '不满足'}`;
  const why = result.reasons.length ? `。原因：${result.reasons.join('；')}` : '';
  const how = result.suggestions.length ? `。建议：${result.suggestions.join('；')}` : '';
  return head + why + how;
}
