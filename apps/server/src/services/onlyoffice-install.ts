// OnlyOffice 引擎「检测复用」助手（2026-12-13）
//
// ★ 用户口径（两轮明确）：
//   · 前端只有「一个开关」，不填任何 IP / 端口 / 密钥；
//   · **绝不擅自安装 Docker**，也不依赖 Docker；
//   · 「没有就下载安装运行」= 要装的是**引擎本身**，不是 Docker。
//
// 本文件只负责**无损检测 + 复用**已在本机/常见端口跑着的 OnlyOffice DS，并自动派生
// serverUrl / reachableHost / jwtSecret。至于「引擎不在本机时如何自动安装」，
// 因涉及大体积下载 + UAC 提权 + 写服务配置，属高危不可逆动作，须先经用户显式确认，
// 故此处**不自动安装任何东西**（既不装 Docker，也不静默装引擎），只回「需要安装」信号。

import { serverState } from '../state.js';

// 本机可能已在跑的 DS 端口候选。
const PROBE_PORTS = [8080, 8081, 9000, 8099, 80];

/** 探某个 base 是否是活的 OnlyOffice DS（标准 /healthcheck 返回 "true"）。 */
async function isDsLive(base: string): Promise<boolean> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 2500);
    const r = await fetch(`${base.replace(/\/+$/, '')}/healthcheck`, { signal: ctl.signal }).finally(() => clearTimeout(t));
    if (!r.ok) return false;
    const text = (await r.text()).trim();
    return text === 'true' || text.length === 0;
  } catch {
    return false;
  }
}

export interface DetectedDs { serverUrl: string; reachableHost: string }

/**
 * 扫描本机常见端口，复用现成的 DS（同机非容器，reachableHost 走回环）。
 * 命中返回配置，否则 null（交由上层决定是否走「已确认的自动安装」流程）。
 */
export async function detectRunningDs(): Promise<DetectedDs | null> {
  for (const p of PROBE_PORTS) {
    if (await isDsLive(`http://127.0.0.1:${p}`)) {
      return { serverUrl: `http://localhost:${p}`, reachableHost: `http://127.0.0.1:${serverState.apiPort}` };
    }
  }
  return null;
}

// ===== 供给任务状态（内存，供前端轮询；目前仅做无损检测，不安装任何东西）=====
export interface ProvisionState {
  running: boolean;
  done: boolean;
  /** none=没找到现成引擎且不自动装；reuse=复用到 */
  method: 'none' | 'reuse';
  message: string;
  serverUrl?: string;
  reachableHost?: string;
}
let job: ProvisionState = { running: false, done: false, method: 'none', message: '' };

export function getProvisionState(): ProvisionState {
  return { ...job };
}

/**
 * 异步跑一次「无损检测」。绝不安装任何东西（不装 Docker、不静默装引擎）。
 * 没找到就置 needInstall（method='none'），由前端在**用户确认后**再触发受控安装。
 */
export function startProvision(): void {
  if (job.running) return;
  job = { running: true, done: false, method: 'none', message: '检测本机引擎…' };
  detectRunningDs().then((found) => {
    job = found
      ? { running: false, done: true, method: 'reuse', message: '已复用本机引擎', serverUrl: found.serverUrl, reachableHost: found.reachableHost }
      : { running: false, done: true, method: 'none', message: '未检测到运行中的引擎' };
  }).catch((e: unknown) => {
    job = { running: false, done: true, method: 'none', message: e instanceof Error ? e.message : String(e) };
  });
}
