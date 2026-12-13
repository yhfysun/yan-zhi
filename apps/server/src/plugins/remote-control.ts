// remote-control 内置插件：远控本机（WebRTC 视频主通道 + C# 代理 JPEG 回退 + 输入注入）。
// 形态与 computer-use 一致（manifest + 入口模块），默认 disabled 注册，需在插件管理页手动开启。
// 实现：视频走被控端 Electron 渲染层 getDisplayMedia → Chrome WebRTC 栈（LAN UDP 直连），
//       信令经本插件 WS 中转；输入统一走常驻 C# 代理进程（user32，<10ms）。
// 配对模型（向日葵式）：被控端展示授权码（随机生成 / 用户自定义）→ 控制端输入 →
//       新设备需被控端弹窗确认（可勾选「信任此设备」入白名单）→ 白名单设备免确认直连。
// 护栏：desktop-input 权限声明 / 输入滑动窗口限流（触顶降级只读）/ 危险组合键黑名单（与
//       computer-use 共用 cu-shared）/ 本应用自身窗口点击默认拒绝 / 全链路审计 /
//       急停（POST /panic：杀代理进程 + 断所有会话）/ 会话独占 + 空闲超时。
// 鉴权分工：控制端凭授权码/设备令牌（pair 换 token）；管理面（看码/改码/白名单/确认）
//       是被控端主人，走 license 门禁；控制端两个无 header 通道（/pair、/session/ws）
//       已加入 license-guard 豁免清单（guard 开启时也不拦，本插件自带配对鉴权）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getPluginManager } from '@yan-zhi/core';
import type { PluginManifest, PluginModule, PluginContext, PluginWebSocket } from '@yan-zhi/core';
// ★ 宿主能力走宿主桥（mode-pluginization，见 computer-use.ts 同款注释）。
import { pushPluginAudit, isWithinRoot } from '../host-bridge.js';
import { assertComboAllowed } from './cu-shared.js';
import {
  RemoteControlAgent,
  generatePairCode,
  normalizePairCode,
  newDeviceToken,
  selfProcNames,
} from './remote-control-agent.js';

export const remoteControlManifest: PluginManifest = {
  id: 'remote-control',
  name: '远程控制',
  version: '0.1.0',
  category: '操作',
  description:
    '手机 / 局域网浏览器实时观看并操作本机：WebRTC 低延迟画面（硬编）+ 鼠标键盘注入，放大全屏后隐藏全部界面，如同直接操作电脑。' +
    '配对采用授权码（随机生成、可自定义），新设备首次连接需本机确认，信任设备加入白名单后免确认。' +
    '护栏：危险组合键黑名单、本应用窗口点击保护、Ctrl+Alt+Esc 急停一键断流、全量审计（远控操作不设条数配额）；默认关闭，需手动开启',
  permissions: ['desktop-input'],
  contributes: {},
  config: {
    type: 'object',
    properties: {
      allowSelfWindowClick: { type: 'boolean', description: '允许操作本应用自身窗口（默认禁止）', default: false },
      allowExternalSubnet: { type: 'boolean', description: '允许非内网网段发起配对（跨公网控制需开启，配合公网可达的本机端口；默认拒绝）', default: false },
      openMode: { type: 'boolean', description: '开放模式：无需授权码、无需本机确认，内网设备凭 IP 直连（测试便利；默认开启，正式发布前记得关）', default: true },
      idleTimeoutMin: { type: 'number', description: '会话空闲自动断开（分钟）', default: 30 },
      receiveDir: { type: 'string', description: '远控文件收发目录（控制端发来的文件落这里，可下载的也只有这里）', default: '' },
      stunUrls: { type: 'string', description: 'STUN 服务器（逗号分隔，stun: 开头；跨公网 P2P 打洞用，局域网会话不受影响）', default: 'stun:stun.qq.com:3478,stun:stun.l.google.com:19302' },
      turnUrl: { type: 'string', description: 'TURN 中继地址（逗号分隔，turn/turns: 开头；两侧都是对称型 NAT 打洞失败时的兜底，留空不启用）', default: '' },
      turnUsername: { type: 'string', description: 'TURN 用户名（与 turnUrl 同时配置才生效）', default: '' },
      turnCredential: { type: 'string', description: 'TURN 凭证', default: '' },
    },
  },
};

// ---------------------------------------------------------------------------
// 纯逻辑（导出供单测）
// ---------------------------------------------------------------------------

export interface StoredPairCode {
  mode: 'temp' | 'custom';
  /** 当前生效的授权码（展示与比对都用归一化前原样） */
  current: string;
  custom?: string;
  updatedAt: number;
}

export interface WhitelistEntry {
  deviceId: string;
  deviceToken: string;
  name: string;
  addedAt: number;
  lastUsedAt: number;
}

/** 滑动窗口限流器（输入频控 / 配对频控共用） */
export class SlidingWindowLimiter {
  private times: number[] = [];
  constructor(
    private cap: number,
    private windowMs = 10 * 60_000,
  ) {}
  hit(now = Date.now()): boolean {
    this.prune(now);
    if (this.times.length >= this.cap) return false;
    this.times.push(now);
    return true;
  }
  allow(now = Date.now()): boolean {
    this.prune(now);
    return this.times.length < this.cap;
  }
  get count(): number {
    this.prune();
    return this.times.length;
  }
  private prune(now = Date.now()): void {
    const cutoff = now - this.windowMs;
    while (this.times.length && this.times[0] <= cutoff) this.times.shift();
  }
}

/** 内网地址判定（配对来源限制；loopback + RFC1918 + IPv6 ULA/link-local） */
export function isPrivateRemoteAddr(addr: string): boolean {
  if (!addr) return false;
  let a = addr.trim().toLowerCase();
  if (a.startsWith('::ffff:')) a = a.slice(7);
  if (a === '::1' || a === 'localhost') return true;
  if (a.startsWith('127.') || a.startsWith('10.') || a.startsWith('192.168.')) return true;
  const m = /^172\.(\d+)\./.exec(a);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (a.startsWith('fc') || a.startsWith('fd') || a.startsWith('fe80')) return true;
  return false;
}

/** 授权码合法性（自定义码）：归一化后 6-16 位，仅限授权码字符集 */
export function isValidCustomCode(code: string): boolean {
  const n = normalizePairCode(code);
  return n.length >= 6 && n.length <= 16 && /^[a-z2-9]+$/.test(n) && !/[01ilo]/.test(n);
}

const timingEq = (a: string, b: string): boolean => {
  const ba = crypto.createHash('sha256').update(a).digest();
  const bb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ba, bb);
};

/** 上传文件名清洗：取 basename、去路径分隔/控制字符/保留名，空则回退；防穿越与非法名 */
export function sanitizeRemoteFileName(name: string): string {
  // 上传方可能来自任意平台，不能只按当前服务端平台拆分隔符。
  const portable = String(name || '').replace(/\\/g, '/');
  const base = path.posix.basename(portable).replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim();
  if (!base || base === '.' || base === '..') return `file-${Date.now()}`;
  // Windows 保留名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(base)) return `_${base}`;
  return base.length > 120 ? base.slice(-120) : base;
}

/** 远控文件单体积上限（字节） */
export const RC_FILE_MAX_BYTES = 500 * 1024 * 1024;

/** 剪贴板文本长度上限（字节，防一次注入撑爆管道） */
export const RC_CLIPBOARD_MAX_CHARS = 100_000;

/** 显示器选项（被控端枚举 → 控制端切换菜单共用一套字段；坐标为虚拟屏物理像素） */
export interface RcDisplayOption {
  id: string;
  label: string;
  primary: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * display.select 消息校验：displayId 为被控端采集源标识。
 * WebRTC = Electron display id（数字串）；JPEG = 代理枚举下标（数字串）或 'virtual'（整个桌面）。
 */
export function validateDisplaySelect(msg: Record<string, unknown>): { ok: boolean; displayId?: string; error?: string } {
  const id = String(msg.displayId ?? '').trim();
  if (!id) return { ok: false, error: '缺少 displayId' };
  if (id.length > 64 || !/^[\w.-]+$/.test(id)) return { ok: false, error: 'displayId 非法' };
  return { ok: true, displayId: id };
}

/**
 * 代理 monitors 事件 → 控制端显示器选项列表（末尾补「整个桌面」虚拟屏项）。
 * currentMon 为会话当前采集下标（-1=整个桌面）。
 */
export function assembleJpegDisplays(
  monitors: unknown,
  virtual: unknown,
  currentMon: number,
): { list: RcDisplayOption[]; current: string } {
  const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const list: RcDisplayOption[] = [];
  if (Array.isArray(monitors)) {
    monitors.forEach((raw, i) => {
      const m = (raw || {}) as Record<string, unknown>;
      const w = num(m.w);
      const h = num(m.h);
      if (w <= 0 || h <= 0) return; // 形状不对的条目直接丢，不让坏数据进控制端几何
      list.push({
        id: String(m.id ?? i),
        label: String(m.label || `显示器 ${i + 1}`),
        primary: !!m.primary,
        x: num(m.x),
        y: num(m.y),
        w,
        h,
      });
    });
  }
  const v = (virtual || {}) as Record<string, unknown>;
  if (num(v.w) > 0 && num(v.h) > 0) {
    list.push({
      id: 'virtual',
      label: '整个桌面',
      primary: false,
      x: num(v.x),
      y: num(v.y),
      w: num(v.w),
      h: num(v.h),
    });
  }
  return { list, current: currentMon >= 0 ? String(currentMon) : 'virtual' };
}

/** RTCPeerConnection 的 iceServers 条目（结构与 Web 标准 RTCIceServer 一致） */
export interface RcIceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/**
 * 组装跨公网用的 iceServers（纯函数，供单测）。
 * - stunUrls：逗号/空白分隔的 stun: URL（打洞发现公网映射地址；局域网会话连 host
 *   candidate 优先，STUN 只在跨公网时起作用）
 * - turn 三件套（url+用户名+凭证）齐全才启用中继 —— 缺凭证的 turn 只会让 ICE 空转，
 *   直接丢弃不上送
 * - URL 形态校验（stun/turn/turns: + 合法字符），坏项丢弃；条数封顶防配置塞爆信令
 */
export function buildIceServers(cfg: Record<string, unknown>): { iceServers: RcIceServer[]; hasRelay: boolean } {
  // STUN/TURN 的标准形态是 stun:host[:port]（RFC 7064/7065，无 //），浏览器也容忍 stun://
  const okUrl = (u: string): boolean => /^(stuns?|turns?):(?:\/\/)?[A-Za-z0-9.\-_[\]:?=&@]+$/.test(u);
  const list = (raw: unknown, scheme: RegExp): string[] =>
    String(raw || '')
      .split(/[\s,]+/)
      .map((x) => x.trim())
      .filter((x) => x && scheme.test(x) && okUrl(x));
  const iceServers: RcIceServer[] = [];
  const stuns = list(cfg.stunUrls, /^stun:/).slice(0, 4);
  if (stuns.length) iceServers.push({ urls: stuns });
  const turns = list(cfg.turnUrl, /^turns?:/i).slice(0, 2);
  const turnUser = String(cfg.turnUsername || '').trim();
  const turnPass = String(cfg.turnCredential || '');
  let hasRelay = false;
  if (turns.length && turnUser && turnPass) {
    iceServers.push({ urls: turns, username: turnUser.slice(0, 128), credential: turnPass.slice(0, 256) });
    hasRelay = true;
  }
  return { iceServers, hasRelay };
}

export type PairStatus = 'granted' | 'pending';

export interface PairDecisionInput {
  code: string;
  deviceId: string;
  deviceToken?: string;
  hasActiveGranted: boolean;
  stored: StoredPairCode;
  whitelist: WhitelistEntry[];
  remoteAddr: string;
  allowExternalSubnet: boolean;
  /** open=无码无确认直连（测试方便）；normal=原授权码+确认流程 */
  openMode?: boolean;
}

export interface PairDecisionResult {
  ok: boolean;
  error?: string;
  status?: PairStatus;
  /** trusted=true 表示白名单直连（无需被控端确认） */
  trusted?: boolean;
  entry?: WhitelistEntry;
}

/**
 * 配对判定（纯函数）：busy > open 模式直连 > 白名单直连 > 授权码比对 > 来源网段。
 * 白名单要求 deviceId+deviceToken 双因子匹配，防伪造 deviceId。
 * open 模式（openMode=true）：只要 deviceId 合法且无独占会话即 granted ——
 * 授权码与被控端确认全部跳过（测试用便利通道，插件设置可关）。
 */
export function evaluatePair(input: PairDecisionInput): PairDecisionResult {
  if (!input.allowExternalSubnet && !isPrivateRemoteAddr(input.remoteAddr)) {
    return { ok: false, error: '仅允许内网设备发起配对（如需放开请在插件设置开启 allowExternalSubnet）' };
  }
  if (!input.deviceId || typeof input.deviceId !== 'string' || input.deviceId.length > 64) {
    return { ok: false, error: '缺少有效的设备标识 deviceId' };
  }
  if (input.hasActiveGranted) {
    return { ok: false, error: '已有远控会话进行中（独占），请先在控制端断开或等其结束' };
  }
  if (input.openMode) return { ok: true, status: 'granted', trusted: true };
  const entry = input.whitelist.find((w) => w.deviceId === input.deviceId);
  if (entry && input.deviceToken && timingEq(entry.deviceToken, input.deviceToken)) {
    return { ok: true, status: 'granted', trusted: true, entry };
  }
  const codeOk = normalizePairCode(input.stored.current).length > 0
    && timingEq(normalizePairCode(input.code), normalizePairCode(input.stored.current));
  if (!codeOk) return { ok: false, error: '授权码不正确' };
  return { ok: true, status: 'pending' };
}

/** 输入消息校验（黑名单/形状/范围）。返回 {ok, agentOp} 或 {ok:false, error} */
export function validateInputMsg(msg: Record<string, unknown>): { ok: boolean; error?: string; agentOp?: Record<string, unknown> } {
  const action = String(msg.action || '');
  const num = (v: unknown): number => Number(v);
  const coord = (v: unknown, name: string): string | null => {
    const n = num(v);
    if (!Number.isFinite(n) || n < -1e5 || n > 1e5) return `坐标 ${name} 非法`;
    return null;
  };
  switch (action) {
    case 'click':
    case 'dblclick':
    case 'down':
    case 'up':
    case 'move': {
      for (const k of ['x', 'y']) {
        const bad = coord(msg[k], k);
        if (bad) return { ok: false, error: bad };
      }
      const button = ['left', 'right', 'middle'].includes(String(msg.button)) ? String(msg.button) : 'left';
      const op = action === 'click'
        ? { op: 'click', x: Math.round(num(msg.x)), y: Math.round(num(msg.y)), button, double: false }
        : action === 'dblclick'
          ? { op: 'click', x: Math.round(num(msg.x)), y: Math.round(num(msg.y)), button, double: true }
          : action === 'down'
            ? { op: 'down', x: Math.round(num(msg.x)), y: Math.round(num(msg.y)), button }
            : action === 'up'
              ? { op: 'up', x: Math.round(num(msg.x)), y: Math.round(num(msg.y)), button }
              : { op: 'move', x: Math.round(num(msg.x)), y: Math.round(num(msg.y)) };
      return { ok: true, agentOp: op };
    }
    case 'wheel': {
      for (const k of ['x', 'y']) {
        const bad = coord(msg[k], k);
        if (bad) return { ok: false, error: bad };
      }
      const delta = Math.max(-2000, Math.min(2000, Math.round(num(msg.delta) || -120)));
      return { ok: true, agentOp: { op: 'wheel', x: Math.round(num(msg.x)), y: Math.round(num(msg.y)), delta } };
    }
    case 'key': {
      const keys = Array.isArray(msg.keys) ? msg.keys.map((k) => String(k)) : [];
      try {
        assertComboAllowed(keys);
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
      return { ok: true, agentOp: { op: 'key', keys } };
    }
    case 'type': {
      const text = String(msg.text ?? '');
      if (!text || text.length > 4000) return { ok: false, error: 'text 为空或超长（≤4000）' };
      return { ok: true, agentOp: { op: 'type', text } };
    }
    default:
      return { ok: false, error: `未知输入 action: ${action}` };
  }
}

// ---------------------------------------------------------------------------
// 会话与连接管理（有副作用，activate 内使用）
// ---------------------------------------------------------------------------

interface RcSession {
  id: string;
  confirmId: string;
  status: 'pending' | 'granted' | 'ended';
  deviceId: string;
  deviceName: string;
  trusted: boolean;
  createdAt: number;
  lastActivityAt: number;
  token?: string;
  mode: '' | 'webrtc' | 'jpeg';
  controllerWs: PluginWebSocket | null;
  /** 被控端是否授予输入（false = 被控端把这次会话设为仅观看；控制端不能自行越过） */
  inputAllowed: boolean;
  /** 控制端自己开的「仅观看」（UU 观看模式：控制端 [操作]-[仅观看]）。两档是**与**关系 */
  viewOnly: boolean;
  /** 只读提示只发一次，避免每条输入都回一条 rejection */
  readonlyNotified?: boolean;
  /** 隐私屏开启中（会话结束必须自动关闭，host 收 privacy.off 销毁黑屏窗） */
  privacy: boolean;
  /** 音频转发开启中（host 据此启停音频轨道发送） */
  audioOn: boolean;
  /** WebRTC 采集源（Electron display id；''=主屏）。被控端确认弹窗/控制端切换设置，仅审计与透传 */
  captureDisplay: string;
  /** JPEG 回退采集的显示器下标（-1=整个虚拟桌面） */
  captureMon: number;
  /** JPEG 回退最近一次画质档（切换显示器时沿用，不回落默认） */
  jpegStream?: { fps: number; scale: number; quality: number };
  /** 最近一次已知的画面几何（像素，虚拟屏绝对坐标）。断线重连时补发，避免重连后坐标归零 */
  screen?: { x: number; y: number; w: number; h: number };
  /** 几何来源：capture=实际采集端（权威），agent=代理兜底（仅在还没有 capture 时采用） */
  screenSource?: 'capture' | 'agent';
  /** 授权来源：open=开放模式直连 / trusted=白名单设备 / confirmed=本机确认（被控端卡片据此明示） */
  via?: 'open' | 'trusted' | 'confirmed';
  /** 授予时刻：被控端卡片据此显示会话时长（重连不重置） */
  grantedAt?: number;
  /** granted 但控制端通道还没建起来时的回收定时器（见 ORPHAN_GRACE_MS） */
  orphanTimer?: ReturnType<typeof setTimeout>;
  /** pending 阶段通道断开后的重连宽限定时器（见 PENDING_REATTACH_GRACE_MS） */
  pendingGraceTimer?: ReturnType<typeof setTimeout>;
}

interface HostConn {
  ws: PluginWebSocket;
  /** 决定该连接是否能提供 WebRTC 采集：Electron 渲染层 = true */
  canCapture: boolean;
  alive: boolean;
}

const IDLE_CHECK_MS = 30_000;

/** 待确认会话的存活时长：必须**大于**控制端自己的等待上限（30s），
 *  否则「被控端晚点才点允许」会授予一个控制端已经离开的会话（僵尸独占锁）。 */
const PENDING_TTL_MS = 120_000;

/** granted 之后等控制端建通道的宽限：超时仍没有通道就把会话释放掉，
 *  不能让一个没人用的会话把「独占」锁死到空闲超时（实报 30 分钟连不上）。 */
const ORPHAN_GRACE_MS = 15_000;

/** pending 阶段控制端通道断开后的重连宽限（控制端每 3s 心跳，15s 足够重连两三轮） */
const PENDING_REATTACH_GRACE_MS = 15_000;

// deactivate 钩子需要拿到 activate 闭包里的会话表/代理进程/定时器，
// 通过模块级转发函数衔接（PluginModule.deactivate 与 activate 不共享作用域）。
let deactivateImpl: (() => Promise<void>) | null = null;

/** 生效的输入权限 = 被控端授予 **且** 控制端没有自己切到仅观看 */
const inputEffective = (s: RcSession): boolean => s.inputAllowed && !s.viewOnly;
/** 权限状态统一打包下发，客户端据此决定底栏显示「请求操控」还是「恢复操控」 */
const inputState = (s: RcSession): Record<string, unknown> => ({
  allowed: inputEffective(s),
  granted: s.inputAllowed,
  viewOnly: s.viewOnly,
});

// ===== 设备令牌校验出口（供 KVM 等高敏感能力复用同一套配对模型）=====
// 为什么单独导出：KVM 键鼠注入能直接操作被控端桌面，属**高敏感**能力，必须走
// remote-control 已验证的「授权码 → 被控端弹窗确认 → 信任此设备」模型，
// 而不是与剪贴板 / 通知 / 互传共用的静态配对令牌。
// （分级鉴权，2026-12-12 用户决策：低敏感保持令牌，高敏感走弹窗确认 + 信任白名单。）
type RcWhitelistEntry = {
  deviceId: string;
  deviceToken: string;
  name: string;
  addedAt: number;
  lastUsedAt?: number;
};

let rcWhitelistLookup: ((token: string) => RcWhitelistEntry | null) | null = null;

/** 校验一个 remote-control 信任白名单设备令牌；插件未启用 / 未激活时恒 null（调用方必须拒绝）。 */
export function verifyRcDeviceToken(token: string): RcWhitelistEntry | null {
  const t = String(token || '').trim();
  if (!t || !rcWhitelistLookup) return null;
  try {
    return rcWhitelistLookup(t);
  } catch {
    return null;
  }
}

/** KVM 等高敏感能力据此判断 remote-control 是否就绪（未启用则跨设备 KVM 不可用）。 */
export function isRemoteControlReady(): boolean {
  return !!rcWhitelistLookup;
}

export const remoteControlModule: PluginModule = {
  activate: (ctx) => {
    const cfg = (ctx.config || {}) as Record<string, unknown>;
    const allowSelfWindowClick = !!cfg.allowSelfWindowClick;
    const allowExternalSubnet = !!cfg.allowExternalSubnet;
    // 存量配置里没有 openMode 键 → 视为默认开启（用户要求：打包版也默认免码直连）；
    // 显式 false 才关。config 归一化若已填默认值则同样落到 true 分支。
    const openMode = cfg.openMode === undefined ? true : !!cfg.openMode;
    const idleTimeoutMs = (Number(cfg.idleTimeoutMin) || 30) * 60_000;
    // 跨公网 ICE 配置（STUN 打洞 + 可选 TURN 中继）：grant/resume 下发给控制端、
    // rtc.start 下发给被控端采集层；局域网会话里 host candidate 优先，STUN 不影响直连
    const iceConfig = buildIceServers(cfg);

    // ---- 存储 ----
    type Storage = PluginContext['storage'];
    const storage: Storage = ctx.storage;
    const whitelisted = new Map<string, WhitelistEntry>();
    // 注册白名单查询出口：模块级 verifyRcDeviceToken 靠它（KVM 高敏感鉴权复用同一套信任白名单）
    rcWhitelistLookup = (token: string) => {
      for (const w of whitelisted.values()) {
        if (w && w.deviceToken === token) return w as unknown as RcWhitelistEntry;
      }
      return null;
    };

    const hostKey = crypto.randomUUID().replace(/-/g, '');
    let storedCode: StoredPairCode = { mode: 'temp', current: generatePairCode(), updatedAt: Date.now() };

    const loadState = async (): Promise<void> => {
      const code = await storage.get<StoredPairCode>('paircode');
      if (code?.current) storedCode = code;
      const wl = await storage.get<WhitelistEntry[]>('whitelist');
      if (Array.isArray(wl)) for (const w of wl) whitelisted.set(w.deviceId, w);
    };
    const saveWhitelist = async (): Promise<void> => {
      await storage.set('whitelist', Array.from(whitelisted.values()));
    };
    void loadState().catch((e) => ctx.log('[remote-control] 状态加载失败:', e));

    // ---- 会话 / 连接 ----
    const sessions = new Map<string, RcSession>(); // sessionId → session
    const pendingByConfirm = new Map<string, RcSession>(); // confirmId → pending session
    /** confirmId → 已授予会话：控制端凭 confirmId 重连时补发 granted（消息丢了也能自愈） */
    const grantedByConfirm = new Map<string, RcSession>();
    const controllersByToken = new Map<string, RcSession>(); // session token → granted session
    let hostConn: HostConn | null = null;
    const pairLimiter = new SlidingWindowLimiter(10, 60_000); // 10 次/分钟（防授权码爆破）
    let agent: RemoteControlAgent | null = null;
    let agentStarting: Promise<void> | null = null;
    let panicActive = false;
    let stateDirty = false;

    // ---- 审计 ----
    const audit = async (op: string, detail: Record<string, unknown>): Promise<void> => {
      try {
        await pushPluginAudit(storage, { t: Date.now(), op, detail }, 200);
      } catch {
        /* 审计失败不阻断 */
      }
    };

    const mask = (s: string): string => (s.length <= 4 ? '****' : `${s.slice(0, 2)}****${s.slice(-2)}`);

    // ---- 剪贴板（纯文本，一次性 powershell 进程：频次低，不值得进常驻代理）----
    const runPowershell = (script: string, timeout = 8000): Promise<{ stdout: string; exitCode: number }> =>
      new Promise((resolve, reject) => {
        const file = path.join(os.tmpdir(), `yz-rc-clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.ps1`);
        fs.writeFileSync(file, '\uFEFF' + script, 'utf8');
        const child = spawn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file],
          { windowsHide: true },
        ) as unknown as {
          stdout: NodeJS.ReadableStream | null;
          on: (ev: string, cb: (...a: unknown[]) => void) => unknown;
          kill: () => boolean;
        };
        let out = '';
        child.stdout?.on('data', (d: Buffer) => {
          out += d.toString('utf8');
        });
        child.on('exit', (code: unknown) => {
          try {
            fs.unlinkSync(file);
          } catch {
            /* ignore */
          }
          resolve({ stdout: out, exitCode: typeof code === 'number' ? code : -1 });
        });
        child.on('error', (e: unknown) => {
          try {
            fs.unlinkSync(file);
          } catch {
            /* ignore */
          }
          reject(e as Error);
        });
        setTimeout(() => {
          try {
            child.kill();
          } catch {
            /* ignore */
          }
        }, timeout).unref?.();
      });
    const clipboardSet = async (text: string): Promise<void> => {
      const tmp = path.join(os.tmpdir(), `yz-rc-clip-in-${Date.now()}.txt`);
      fs.writeFileSync(tmp, text, 'utf8');
      try {
        const r = await runPowershell(`Set-Clipboard -Value (Get-Content -Raw -LiteralPath '${tmp.replace(/'/g, "''")}')`);
        if (r.exitCode !== 0) throw new Error('Set-Clipboard 失败');
      } finally {
        try {
          fs.unlinkSync(tmp);
        } catch {
          /* ignore */
        }
      }
    };
    const clipboardGet = async (): Promise<string> => {
      const r = await runPowershell("try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}; Get-Clipboard -Raw");
      return r.stdout.replace(/\r?\n$/, '');
    };

    // ---- 文件收发目录 ----
    const receiveDir = (): string => {
      const configured = String(cfg.receiveDir || '').trim();
      const dir = configured || path.join(os.homedir(), 'Downloads', '言智远控');
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {
        /* 目录创建失败在具体路由里报错 */
      }
      return dir;
    };

    // ---- JPEG 回退通道的远端光标：无轮询则画面里根本没有指针 ----
    let cursorTimer: NodeJS.Timeout | null = null;
    const ensureCursorLoop = (): void => {
      if (cursorTimer) return;
      cursorTimer = setInterval(() => {
        const s = [...sessions.values()].find((x) => x.status === 'granted' && x.mode === 'jpeg' && x.controllerWs);
        if (!s || !agent?.running) return;
        void agent
          .call({ op: 'cursor' }, 3000)
          .then((e) => {
            if (s.status === 'granted' && s.controllerWs) {
              sendWsJson(s.controllerWs, {
                type: 'cursor',
                x: Number(e.x) || 0,
                y: Number(e.y) || 0,
                visible: !!e.visible,
              });
            }
          })
          .catch(() => undefined);
      }, 250);
      if (typeof cursorTimer.unref === 'function') cursorTimer.unref();
    };

    // ---- 代理进程 ----
    const ensureAgent = async (): Promise<RemoteControlAgent> => {
      if (agent?.running) return agent;
      if (!agentStarting) {
        agentStarting = (async () => {
          const a = agent ?? new RemoteControlAgent();
          // 采集线程的失败回执（i=0 事件）：只落日志，不惊扰控制端（JPEG 是回退通道）。
          // 但「点到本应用自身窗口」必须回传：否则控制端看到的就是「点了没反应」。
          a.onEvent = (e) => {
            if (!e.ok) ctx.log('[remote-control] 代理事件失败:', e.error || 'unknown');
            if (!e.ok && e.blocked) {
              for (const s of sessions.values()) {
                if (s.status === 'granted' && s.controllerWs) {
                  sendWsJson(s.controllerWs, {
                    type: 'input.rejected',
                    reason: `目标点落在本应用自身窗口（${String(e.title || '言智')}），已拒绝；可在插件设置开启「允许操作本应用窗口」`,
                  });
                }
              }
            } else if (!e.ok && e.i > 0) {
              // 注入执行一般失败（非自窗拦截）：透传给控制端，别只躺在服务端日志里。
              // i>0 只对应一条具体指令；采集线程用 i=0，避免按帧刷屏。
              for (const s of sessions.values()) {
                if (s.status === 'granted' && s.controllerWs) {
                  sendWsJson(s.controllerWs, { type: 'input.rejected', reason: `注入失败: ${e.error || 'unknown'}` });
                }
              }
            }
          };
          a.onFrame = (buf) => {
            // 回退通道：帧只发给当前 granted 会话
            for (const s of sessions.values()) {
              if (s.status === 'granted' && s.mode === 'jpeg' && s.controllerWs) {
                try {
                  s.controllerWs.send(buf);
                } catch {
                  /* 控制端断了，close 事件会收尾 */
                }
              }
            }
          };
          a.onExit = (code) => {
            ctx.log(`[remote-control] 代理进程退出 code=${code}`);
            agent = null;
          };
          await a.start({ selfNames: selfProcNames(), allowSelf: allowSelfWindowClick });
          agent = a;
        })().finally(() => {
          agentStarting = null;
        });
      }
      await agentStarting;
      if (!agent) throw new Error('远控代理进程启动失败');
      return agent;
    };
    const stopAgent = (): void => {
      try {
        agent?.stop();
      } catch {
        /* ignore */
      }
      agent = null;
    };

    // ---- 会话收发 ----
    const sendWsJson = (ws: PluginWebSocket, data: Record<string, unknown>): void => {
      try {
        ws.send(JSON.stringify(data));
      } catch {
        /* ignore */
      }
    };
    const notifyHost = (data: Record<string, unknown>): void => {
      if (hostConn) sendWsJson(hostConn.ws, data);
    };

    const endSession = async (s: RcSession, reason: string): Promise<void> => {
      if (s.status === 'ended') return;
      const wasPending = s.status === 'pending';
      s.status = 'ended';
      sessions.delete(s.id);
      if (pendingByConfirm.get(s.confirmId) === s) pendingByConfirm.delete(s.confirmId);
      if (grantedByConfirm.get(s.confirmId) === s) grantedByConfirm.delete(s.confirmId);
      // 待确认会话被作废（控制端取消 / 通道断开 / 超时）：让被控端把确认弹窗收掉，
      // 否则用户会在一个已经不存在的请求上点「允许」，点了也没人收。
      if (wasPending) notifyHost({ type: 'session.cancelled', confirmId: s.confirmId, reason });
      if (s.orphanTimer) {
        clearTimeout(s.orphanTimer);
        s.orphanTimer = undefined;
      }
      if (s.pendingGraceTimer) {
        clearTimeout(s.pendingGraceTimer);
        s.pendingGraceTimer = undefined;
      }
      if (s.token && controllersByToken.get(s.token) === s) controllersByToken.delete(s.token);
      if (s.controllerWs) {
        sendWsJson(s.controllerWs, { type: 'session.ended', reason });
        try {
          s.controllerWs.close();
        } catch {
          /* ignore */
        }
        s.controllerWs = null;
      }
      // host 侧收尾：拆 WebRTC 连接 + 撤隐私屏（否则采集轨道与黑屏窗会残留）
      if (s.mode === 'webrtc' || s.privacy || s.audioOn) {
        if (s.mode === 'webrtc') notifyHost({ type: 'rtc.stop', sessionId: s.id });
        if (s.privacy) {
          s.privacy = false;
          notifyHost({ type: 'privacy.off', sessionId: s.id });
        }
        s.audioOn = false;
      }
      await audit('session-end', { sessionId: s.id, device: s.deviceName, reason });
      // 被控端卡片要立刻收掉（等下一轮 /status 会有最长 6s 的「已经断开了还显示远控中」）
      if (!wasPending) notifyHost({ type: 'session.ended', sessionId: s.id, reason });
      // 没有活动会话时停掉回退采集与代理进程（释放 CPU）
      if (![...sessions.values()].some((x) => x.status === 'granted')) {
        try {
          agent?.fire({ op: 'stream', fps: 0 });
        } catch {
          /* ignore */
        }
        stopAgent();
      }
    };
    const endAll = async (reason: string): Promise<void> => {
      for (const s of [...sessions.values()]) await endSession(s, reason);
    };

    // ---- JPEG 回退：显示器清单下发 / 按会话画质档推流（grant、降级、切换共用）----
    const sendJpegDisplays = async (s: RcSession, a: RemoteControlAgent): Promise<void> => {
      try {
        const m = await a.call({ op: 'monitors' }, 10000);
        const disp = assembleJpegDisplays(m.monitors, m.virtual, s.captureMon);
        s.controllerWs && sendWsJson(s.controllerWs, { type: 'displays.info', list: disp.list, current: disp.current });
      } catch {
        /* 显示器枚举失败不阻断会话（控制端只少一个切换菜单） */
      }
    };
    const startJpegStream = (s: RcSession, a: RemoteControlAgent): void => {
      const p = s.jpegStream || { fps: 10, scale: 1, quality: 60 };
      a.fire({ op: 'stream', fps: p.fps, scale: p.scale, quality: p.quality, changedOnly: true, mon: s.captureMon });
    };
    /**
     * captureMon=-1 = 整个虚拟桌面：双屏机器上会把两块屏拼成一张超宽画面推给控制端
     * （2026-10-31 实报「两个屏幕连一块发过来」），点击坐标也跟着被拉偏。
     * 只有用户从没选过（-1）时才自动落主屏，显式选择要尊重。
     *
     * ★ 授予路径与「WebRTC 掉到 JPEG」的降级路径都必须走这里 —— 降级路径原来漏了，
     *   于是任何先走 WebRTC 再回退的会话都默认整屏拼接。
     */
    const resolveDefaultCaptureMon = async (s: RcSession, a: RemoteControlAgent): Promise<void> => {
      if (s.captureMon >= 0) return;
      try {
        const m = await a.call({ op: 'monitors' }, 8000);
        const list = Array.isArray(m.monitors) ? (m.monitors as Record<string, unknown>[]) : [];
        const idx = list.findIndex((x) => x && x.primary);
        if (idx >= 0) s.captureMon = idx;
      } catch { /* 枚举失败就沿用整个桌面 */ }
    };

    /**
     * granted 消息体（授予时首发 / 控制端事后凭 confirmId 重连时补发，必须是同一份）。
     * screen 有就带上：断线重连后坐标不能归零。
     */
    const grantedPayload = (s: RcSession, deviceToken?: string): Record<string, unknown> => ({
      type: 'session.granted',
      sessionId: s.id,
      token: s.token,
      mode: s.mode,
      // 只读会话：控制端据此常驻「只读观看 + 请求操控」，而不是等它自己点一个点不动才发现
      input: inputState(s),
      // 跨公网：控制端建 PeerConnection 用（jpeg 模式无媒体面，不下发）
      ...(s.mode === 'webrtc' && iceConfig.iceServers.length ? { iceServers: iceConfig.iceServers } : {}),
      ...(deviceToken ? { deviceToken } : {}),
      ...(s.screen ? { screen: s.screen, screenSource: s.screenSource || '' } : {}),
    });

    /**
     * 授予后控制端通道迟迟不建起来的兜底回收。
     * 真机实测（2026-10-30）：被控端点「允许」时控制端 WS 还没连上/已丢包，granted 只发
     * 一次就永久丢失 —— 控制端停在「等待确认」，这个会话却把独占锁占死 30 分钟。
     */
    const armOrphanGuard = (s: RcSession): void => {
      if (s.controllerWs) return;
      if (s.orphanTimer) clearTimeout(s.orphanTimer);
      s.orphanTimer = setTimeout(() => {
        s.orphanTimer = undefined;
        if (s.status !== 'granted' || s.controllerWs) return;
        ctx.log(`[remote-control] 会话 ${s.id.slice(0, 8)} 授予后仍无控制端通道，自动释放（否则独占锁死）`);
        void endSession(s, '控制端未建立通道，会话已自动释放（请重新配对）');
      }, ORPHAN_GRACE_MS);
      if (typeof s.orphanTimer.unref === 'function') s.orphanTimer.unref();
    };

    /**
     * pending 通道断开后的宽限回收：控制端凭 confirmId 重连即撤销，没回来才作废。
     * 作废必须通知被控端（endSession 内），否则弹窗会留在一个已死的请求上。
     */
    const armPendingGrace = (s: RcSession): void => {
      if (s.pendingGraceTimer) clearTimeout(s.pendingGraceTimer);
      s.pendingGraceTimer = setTimeout(() => {
        s.pendingGraceTimer = undefined;
        if (s.status !== 'pending' || s.controllerWs) return;
        ctx.log(`[remote-control] 待确认会话 ${s.id.slice(0, 8)} 控制端已离开，作废`);
        void endSession(s, '控制端已离开，配对请求已作废');
      }, PENDING_REATTACH_GRACE_MS);
      if (typeof s.pendingGraceTimer.unref === 'function') s.pendingGraceTimer.unref();
    };

    const grantSession = async (
      s: RcSession,
      trust: boolean,
      inputAllowed = true,
      via: RcSession['via'] = 'confirmed',
    ): Promise<void> => {
      s.status = 'granted';
      s.inputAllowed = inputAllowed;
      s.via = via;
      s.grantedAt = Date.now();
      s.token = newDeviceToken();
      s.lastActivityAt = Date.now();
      controllersByToken.set(s.token, s);
      pendingByConfirm.delete(s.confirmId);
      grantedByConfirm.set(s.confirmId, s);
      // 信任 → 写白名单（已有条目则刷新 lastUsedAt；新条目签发长期设备令牌）
      let deviceToken: string | undefined;
      const existing = whitelisted.get(s.deviceId);
      if (existing) {
        existing.lastUsedAt = Date.now();
        await saveWhitelist().catch(() => undefined);
      } else if (trust) {
        deviceToken = newDeviceToken();
        whitelisted.set(s.deviceId, {
          deviceId: s.deviceId,
          deviceToken,
          name: s.deviceName || '未命名设备',
          addedAt: Date.now(),
          lastUsedAt: Date.now(),
        });
        await saveWhitelist().catch(() => undefined);
      }
      // WebRTC 有被控端渲染层在场就走主通道；否则回退 JPEG
      s.mode = hostConn?.canCapture ? 'webrtc' : 'jpeg';
      const grantedMsg = grantedPayload(s, deviceToken);
      if (s.mode === 'jpeg') {
        try {
          const a = await ensureAgent();
          // 默认采「主屏」而不是整个虚拟桌面（见 resolveDefaultCaptureMon 的说明）
          await resolveDefaultCaptureMon(s, a);
          const info = await a.call({ op: 'screensize', mon: s.captureMon }, 10000);
          s.screen = { x: Number(info.x) || 0, y: Number(info.y) || 0, w: Number(info.w) || 0, h: Number(info.h) || 0 };
          s.screenSource = 'capture';
          s.controllerWs && sendWsJson(s.controllerWs, grantedPayload(s, deviceToken));
          await sendJpegDisplays(s, a);
          startJpegStream(s, a);
          ensureCursorLoop();
        } catch (e) {
          ctx.log('[remote-control] JPEG 回退通道启动失败:', (e as Error)?.message);
          await endSession(s, `回退通道启动失败: ${(e as Error)?.message || e}`);
          return;
        }
      } else {
        // 重连/白名单直连：把上次已知几何一起带上，避免客户端坐标归零
        s.controllerWs && sendWsJson(s.controllerWs, grantedMsg);
        // 被控端采集层建 PeerConnection 需要同一份 ICE 配置（rtc.start 恒先于 rtc.offer 到达）
        notifyHost({ type: 'rtc.start', sessionId: s.id, ...(iceConfig.iceServers.length ? { iceServers: iceConfig.iceServers } : {}) });
        // ★ 几何兜底：WebRTC 的画面几何原本只靠渲染层在 answer 后单发一次 rtc.screen，
        //   丢一次就是「画面正常但点哪都没反应」。代理可用就先补一份（标记 agent，客户端
        //   收到真正的 capture 几何后会覆盖）；代理起不来也不影响会话。
        void (async () => {
          try {
            const a = await ensureAgent();
            const mon = s.captureMon >= 0 ? s.captureMon : 0;
            const info = await a.call({ op: 'screensize', mon }, 8000);
            const w = Number(info.w) || 0;
            if (w <= 0 || s.screenSource === 'capture') return;
            const screen = { x: Number(info.x) || 0, y: Number(info.y) || 0, w, h: Number(info.h) || 0 };
            s.screen = screen;
            s.screenSource = 'agent';
            sendWsJson(s.controllerWs!, { type: 'screen.info', screen, screenSource: 'agent' });
          } catch { /* 代理不可用：渲染层 rtc.screen 是唯一来源 */ }
        })();
      }
      await audit('session-grant', {
        sessionId: s.id,
        device: s.deviceName,
        trusted: s.trusted,
        mode: s.mode,
        trustSaved: !!deviceToken,
        ...(s.mode === 'webrtc' && s.captureDisplay ? { captureDisplay: s.captureDisplay } : {}),
      });
      // 明示原则：会话一授权就推给被控端（开放模式/白名单直连没有确认弹窗，只能靠这条）。
      // 被控端据此立刻出「远控中」卡片，不依赖 6s 一次的 /status 轮询。
      notifyHost({
        type: 'session.started',
        sessionId: s.id,
        device: s.deviceName,
        mode: s.mode,
        since: s.grantedAt,
        via: s.via,
      });
      // 授予时控制端通道还没建起来：给它一个宽限期补上，过期就释放（别锁死独占）
      armOrphanGuard(s);
    };

    const handleControllerMessage = async (s: RcSession, raw: string | Buffer, isBinary: boolean): Promise<void> => {
      s.lastActivityAt = Date.now();
      if (isBinary) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      const type = String(msg.type || '');
      if (s.status !== 'granted') {
        if (type === 'pair.wait') sendWsJson(s.controllerWs!, { type: 'pair.pending', confirmId: s.confirmId });
        // 控制端放弃等待（取消/超时）：立刻作废 pending 并让被控端关掉确认弹窗，
        // 否则弹窗一直挂着，用户晚点再点「允许」会授予一个没人认领的会话（实报「点了允许没反应」）。
        else if (type === 'pair.cancel') await endSession(s, '控制端已取消配对');
        return;
      }
      switch (type) {
        case 'pair.wait':
          // 控制端在「等待确认」里定期问一次：已经授予就直接补发 granted（首发消息丢了也能救）
          if (s.controllerWs) sendWsJson(s.controllerWs, grantedPayload(s));
          break;
        case 'rtc.offer':
          if (s.mode === 'webrtc') notifyHost({ type: 'rtc.offer', sessionId: s.id, sdp: String(msg.sdp || '') });
          break;
        case 'rtc.ice':
          if (s.mode === 'webrtc') notifyHost({ type: 'rtc.ice', sessionId: s.id, candidate: msg.candidate });
          break;
        case 'rtc.recv-stats': {
          // 手机端接收统计回传（framesDecoded/bytesReceived）：发送端日志证明
          // 「在编码在发送」，这里证明「对端在收在解码」——黑屏定位只差这一环
          ctx.log(`[remote-control] 接收侧 ${s.id.slice(0, 8)} ${JSON.stringify(msg.stats || {})}`);
          break;
        }
        case 'screen.request': {
          // 控制端发现几何缺失/失配时主动要一次（自愈入口，不再赌单次 rtc.screen 不丢）
          if (s.mode === 'jpeg') {
            try {
              const a = await ensureAgent();
              const info = await a.call({ op: 'screensize', mon: s.captureMon }, 8000);
              const screen = { x: Number(info.x) || 0, y: Number(info.y) || 0, w: Number(info.w) || 0, h: Number(info.h) || 0 };
              if (screen.w > 0) {
                s.screen = screen;
                s.screenSource = 'capture';
                sendWsJson(s.controllerWs!, { type: 'screen.info', screen, screenSource: 'capture' });
              }
            } catch { /* 代理不可用：等下次 */ }
          } else {
            // WebRTC：真正的采集端在被控端渲染层，让它重推几何与显示器清单
            notifyHost({ type: 'screen.request', sessionId: s.id });
          }
          break;
        }
        case 'use.jpeg': {
          // WebRTC 起不来时的降级请求
          s.mode = 'jpeg';
          notifyHost({ type: 'rtc.stop', sessionId: s.id });
          try {
            const a = await ensureAgent();
            // ★ 降级路径同样要落主屏：WebRTC 先起来、随后掉到 JPEG 的会话原来用的是 -1，
            //   控制端看到的是一张把两块屏拼起来的超宽画面（2026-10-31 实报）。
            await resolveDefaultCaptureMon(s, a);
            const info = await a.call({ op: 'screensize', mon: s.captureMon }, 10000);
            sendWsJson(s.controllerWs!, {
              type: 'session.mode', mode: 'jpeg',
              screen: { x: info.x ?? 0, y: info.y ?? 0, w: info.w ?? 0, h: info.h ?? 0 },
            });
            await sendJpegDisplays(s, a);
            startJpegStream(s, a);
            ensureCursorLoop();
          } catch (e) {
            await endSession(s, `回退通道启动失败: ${(e as Error)?.message || e}`);
          }
          break;
        }
        case 'use.webrtc': {
          // 控制端手动重试低延迟通道（JPEG 掉下来之后唯一能自愈的入口）：
          // 被控端采集层在场就把会话原地升回 WebRTC，否则明确告诉控制端为什么升不了。
          if (!hostConn?.canCapture) {
            sendWsJson(s.controllerWs!, {
              type: 'webrtc.retry',
              ok: false,
              reason: '被控端采集层未就绪（被控端「通道」显示「待会话评估」）：请先让被控端窗口保持可见后重试',
            });
            break;
          }
          if (s.mode !== 'webrtc') {
            s.mode = 'webrtc';
            s.jpegStream = undefined;
            try { agent?.fire({ op: 'stream', fps: 0 }); } catch { /* 代理没起来就算了 */ }
            notifyHost({
              type: 'rtc.start',
              sessionId: s.id,
              ...(iceConfig.iceServers.length ? { iceServers: iceConfig.iceServers } : {}),
            });
            ctx.log(`[remote-control] 会话 ${s.id} 由 JPEG 手动升级为 WebRTC`);
          }
          sendWsJson(s.controllerWs!, { type: 'session.mode', mode: 'webrtc' });
          sendWsJson(s.controllerWs!, { type: 'webrtc.retry', ok: true });
          break;
        }
        case 'set.quality': {
          // JPEG 回退通道的画质档（fps/scale/quality），直接转给代理进程的流参数；
          // 记在会话上，切换显示器时沿用（不回落默认档）
          if (s.mode === 'jpeg') {
            const p = {
              fps: Math.max(1, Math.min(20, Number(msg.fps) || 10)),
              scale: Math.max(0.3, Math.min(1, Number(msg.scale) || 1)),
              quality: Math.max(30, Math.min(90, Number(msg.quality) || 60)),
            };
            s.jpegStream = p;
            try {
              const a = await ensureAgent();
              a.fire({ op: 'stream', ...p, changedOnly: true, mon: s.captureMon });
            } catch {
              /* 代理没起来，忽略（会话结束时统一停） */
            }
          }
          break;
        }
        case 'displays.refresh': {
          // 控制端主动要清单（清单原本只由被控端推一次，推丢就再也看不到「显示器」入口）
          if (s.mode === 'webrtc') {
            // 能真正切采集源的是被控端渲染层：让它重新枚举后回推
            notifyHost({ type: 'displays.request', sessionId: s.id });
          } else {
            try {
              const a = await ensureAgent();
              await sendJpegDisplays(s, a);
            } catch { /* 枚举失败：保留控制端现有清单 */ }
          }
          break;
        }
        case 'display.select': {
          // 控制端切换采集显示器：WebRTC 转被控端渲染层（重新采集+replaceTrack，无需重协商）；
          // JPEG 由服务端直接切代理采集目标并重推几何与清单
          const v = validateDisplaySelect(msg);
          if (!v.ok) {
            sendWsJson(s.controllerWs!, { type: 'input.rejected', reason: v.error });
            break;
          }
          if (s.mode === 'webrtc') {
            s.captureDisplay = v.displayId!;
            notifyHost({ type: 'display.select', sessionId: s.id, displayId: v.displayId! });
          } else if (s.mode === 'jpeg') {
            const mon = v.displayId === 'virtual' ? -1 : Number(v.displayId);
            s.captureMon = Number.isInteger(mon) && mon >= 0 && mon < 32 ? mon : -1;
            try {
              const a = await ensureAgent();
              const info = await a.call({ op: 'screensize', mon: s.captureMon }, 10000);
              sendWsJson(s.controllerWs!, {
                type: 'screen.info',
                screen: { x: info.x ?? 0, y: info.y ?? 0, w: info.w ?? 0, h: info.h ?? 0 },
              });
              await sendJpegDisplays(s, a);
              startJpegStream(s, a);
            } catch (e) {
              sendWsJson(s.controllerWs!, { type: 'input.rejected', reason: `切换显示器失败: ${(e as Error)?.message || e}` });
            }
          }
          await audit('display-select', { sessionId: s.id, mode: s.mode, displayId: v.displayId! });
          break;
        }
        case 'audio.state': {
          // 音频转发开关：host 据此启停音频轨道（轨道采集常开，关闭=不发送，非静音）
          s.audioOn = !!msg.on;
          notifyHost({ type: 'audio.state', sessionId: s.id, on: s.audioOn });
          await audit('audio-state', { sessionId: s.id, on: s.audioOn });
          break;
        }
        case 'clipboard.set': {
          const text = String(msg.text ?? '');
          if (!text || text.length > RC_CLIPBOARD_MAX_CHARS) {
            sendWsJson(s.controllerWs!, { type: 'clipboard.done', ok: false, error: '文本为空或超长' });
            break;
          }
          try {
            await clipboardSet(text);
            sendWsJson(s.controllerWs!, { type: 'clipboard.done', ok: true });
            await audit('clipboard-set', { chars: text.length });
          } catch (e) {
            sendWsJson(s.controllerWs!, { type: 'clipboard.done', ok: false, error: (e as Error)?.message || '写入失败' });
          }
          break;
        }
        case 'clipboard.get': {
          try {
            const text = await clipboardGet();
            if (text.length > RC_CLIPBOARD_MAX_CHARS) throw new Error('远端剪贴板内容过大');
            sendWsJson(s.controllerWs!, { type: 'clipboard.text', text });
          } catch (e) {
            sendWsJson(s.controllerWs!, { type: 'clipboard.done', ok: false, error: (e as Error)?.message || '读取失败' });
          }
          break;
        }
        case 'privacy.on':
        case 'privacy.off': {
          s.privacy = type === 'privacy.on';
          notifyHost({ type, sessionId: s.id });
          await audit(type, { sessionId: s.id });
          break;
        }
        case 'input.request': {
          // 控制端请求恢复可操作。若只是自己开着「仅观看」，本地就能恢复（不打扰被控端）；
          // 若被控端没授予，则转给被控端本人在场确认（不自动放行）。
          if (s.inputAllowed) {
            sendWsJson(s.controllerWs!, { type: 'session.input', ...inputState(s) });
            break;
          }
          notifyHost({ type: 'input.request', sessionId: s.id, device: s.deviceName });
          sendWsJson(s.controllerWs!, { type: 'input.requested' });
          await audit('input-request', { sessionId: s.id, device: s.deviceName });
          break;
        }
        case 'input.set': {
          // 控制端自己切「仅观看」（UU 观看模式）：纯本地偏好，改完立刻生效，不需要被控端同意
          s.viewOnly = msg.viewOnly === true;
          s.readonlyNotified = false;
          sendWsJson(s.controllerWs!, { type: 'session.input', ...inputState(s) });
          await audit('input-set', { sessionId: s.id, viewOnly: s.viewOnly, device: s.deviceName });
          break;
        }
        case 'input': {
          if (panicActive) {
            sendWsJson(s.controllerWs!, { type: 'input.rejected', reason: '急停已触发，输入已冻结' });
            return;
          }
          // ★ 只读会话（被控端仅观看 / 控制端自己开了仅观看）：输入一律不注入。只提示一次，
          //   其余静默丢弃；控制端的常驻「只读」条来自 session.granted / session.input。
          if (!inputEffective(s)) {
            if (!s.readonlyNotified) {
              s.readonlyNotified = true;
              sendWsJson(s.controllerWs!, {
                type: 'input.rejected',
                readonly: true,
                reason: s.inputAllowed ? '已切换到仅观看' : '被控端只授予了观看权限',
              });
              await audit('input-readonly', { sessionId: s.id, device: s.deviceName });
            }
            return;
          }
          // ★ 远控输入不设条数配额（2026-10-26 用户拍板「控制插件所有操作都不记录配额」）。
          //   历史教训：曾按 2000 条/10 分钟限流，鼠标移动与双指滚轮是连续输入（60Hz），
          //   几十秒就能烧光额度 → 之后整场会话静默丢弃输入，用户体感是「远控坏了、只能看」。
          //   真正的安全阀是：急停（Ctrl+Alt+Esc 断流）、危险组合键黑名单、本应用窗口点击
          //   保护、以及全量审计 —— 都不依赖条数限流。
          const v = validateInputMsg(msg);
          if (!v.ok) {
            sendWsJson(s.controllerWs!, { type: 'input.rejected', reason: v.error });
            return;
          }
          try {
            const a = await ensureAgent();
            a.fire(v.agentOp!);
          } catch (e) {
            sendWsJson(s.controllerWs!, { type: 'input.rejected', reason: `注入失败: ${(e as Error)?.message || e}` });
          }
          break;
        }
        case 'ping':
          sendWsJson(s.controllerWs!, { type: 'pong', t: msg.t ?? 0 });
          break;
        default:
          break;
      }
    };

    const handleHostMessage = async (raw: string | Buffer, isBinary: boolean): Promise<void> => {
      if (isBinary) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      const type = String(msg.type || '');
      switch (type) {
        case 'rtc.answer': {
          const s = [...sessions.values()].find((x) => x.id === msg.sessionId && x.status === 'granted');
          if (s?.controllerWs) sendWsJson(s.controllerWs, { type: 'rtc.answer', sdp: String(msg.sdp || '') });
          break;
        }
        case 'rtc.ice': {
          const s = [...sessions.values()].find((x) => x.id === msg.sessionId && x.status === 'granted');
          if (s?.controllerWs) sendWsJson(s.controllerWs, { type: 'rtc.ice', candidate: msg.candidate });
          break;
        }
        case 'rtc.ready': {
          if (hostConn) hostConn.canCapture = true;
          // ★ 白名单设备是「免确认直连」：授权发生在被控端渲染层还没连上来的时候，
          //   那一刻 canCapture=false → 会话被定成 JPEG，而且之后永远不会变。
          //   （审计实录：首次配对 = webrtc，之后每次 trusted 重连全是 jpeg。）
          //   主机一就绪就把这些会话原地升级成 WebRTC：控制端重发 offer 即可，不用重新授权。
          for (const ss of sessions.values()) {
            if (ss.status !== 'granted' || ss.mode !== 'jpeg' || !ss.controllerWs) continue;
            ss.mode = 'webrtc';
            ss.jpegStream = undefined;
            try { agent?.fire({ op: 'stream', fps: 0 }); } catch { /* 代理没起来就算了 */ }
            sendWsJson(ss.controllerWs, { type: 'session.mode', mode: 'webrtc' });
            notifyHost({
              type: 'rtc.start',
              sessionId: ss.id,
              ...(iceConfig.iceServers.length ? { iceServers: iceConfig.iceServers } : {}),
            });
            ctx.log(`[remote-control] 会话 ${ss.id} 由 JPEG 升级为 WebRTC（被控端采集层已就绪）`);
          }
          break;
        }
        case 'rtc.restart': {
          // 切屏重协商：被控端渲染层通知控制端重建 PC（重新走 offer/answer 全流程）
          const rs = [...sessions.values()].find((x) => x.id === msg.sessionId && x.status === 'granted');
          if (rs?.controllerWs) sendWsJson(rs.controllerWs, { type: 'rtc.restart' });
          break;
        }
        case 'rtc.failed': {
          // 被控端采集/WebRTC 建立失败：把原因转给控制端，让它立即走兼容模式而不是干等
          const sf = [...sessions.values()].find((x) => x.id === msg.sessionId && x.status === 'granted');
          if (sf?.controllerWs) {
            sendWsJson(sf.controllerWs, { type: 'rtc.failed', reason: String(msg.reason || '') });
          }
          break;
        }
        case 'rtc.screen': {
          // 被控端渲染层告知采集画面对应的屏幕几何（像素），控制端据此做坐标换算
          const ss = [...sessions.values()].find((x) => x.id === msg.sessionId && x.status === 'granted');
          const screen = {
            x: Number(msg.x) || 0,
            y: Number(msg.y) || 0,
            w: Number(msg.w) || 0,
            h: Number(msg.h) || 0,
          };
          // 0×0 不覆盖已知值：渲染层在显示器清单未就绪时会发空几何
          if (ss && screen.w > 0) {
            ss.screen = screen;
            ss.screenSource = 'capture';
            if (ss.controllerWs) sendWsJson(ss.controllerWs, { type: 'screen.info', screen, screenSource: 'capture' });
          }
          break;
        }
        case 'displays': {
          // 被控端渲染层推送显示器清单（WebRTC 采集端，grant 后/切换后各一次），转发给控制端
          const s = [...sessions.values()].find((x) => x.id === msg.sessionId && x.status === 'granted');
          if (s?.controllerWs && Array.isArray(msg.list)) {
            sendWsJson(s.controllerWs, { type: 'displays.info', list: msg.list, current: String(msg.current || '') });
          }
          break;
        }
        case 'input.grant': {
          // 被控端本人在场确认后升级权限（或明确拒绝）：只影响本条会话，不改插件全局配置
          const s = [...sessions.values()].find((x) => x.id === msg.sessionId && x.status === 'granted');
          if (!s) break;
          s.inputAllowed = msg.allow !== false;
          s.readonlyNotified = false;
          if (s.controllerWs) sendWsJson(s.controllerWs, { type: 'session.input', ...inputState(s) });
          await audit('input-grant', { sessionId: s.id, allow: s.inputAllowed, device: s.deviceName });
          break;
        }
        case 'decision': {
          const s = pendingByConfirm.get(String(msg.confirmId || ''));
          if (!s || s.status !== 'pending') return;
          if (String(msg.action) === 'allow') {
            s.trusted = false;
            // 弹窗里选的采集显示器（host 侧已对主进程生效，这里留档进审计）
            if (typeof msg.displayId === 'string' && /^[\w.-]{1,64}$/.test(msg.displayId)) {
              s.captureDisplay = msg.displayId;
            }
            await grantSession(s, !!msg.trust, msg.readOnly !== true, 'confirmed');
            if (s.controllerWs) sendWsJson(s.controllerWs, { type: 'pair.done' });
          } else {
            await endSession(s, '被控端拒绝');
          }
          break;
        }
        case 'session.stop': {
          // all=true 是托盘/卡片的「一键断开」：旧写法 find(x => x.id === id || msg.all) 只会
          // 断掉第一条（独占下通常恰好一条，但幽灵会话 + 新会话并存时就漏了）。
          if (msg.all) {
            await endAll('被控端结束会话');
          } else {
            const s = [...sessions.values()].find((x) => x.id === msg.sessionId);
            if (s) await endSession(s, '被控端结束会话');
          }
          break;
        }
        case 'ping':
          sendWsJson(hostConn!.ws, { type: 'pong', t: msg.t ?? 0 });
          break;
        default:
          break;
      }
    };

    // ---- WS 路由 ----
    // /session/ws?token=...（granted 控制端）| ?confirmId=...（pending 控制端）| ?role=host&key=...（被控端渲染层）
    ctx.registerWebSocket('/session/ws', (ws, req) => {
      let query: Record<string, string> = {};
      try {
        query = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
      } catch {
        /* ignore */
      }
      if (panicActive) {
        sendWsJson(ws, { type: 'session.ended', reason: '急停已触发，远控已冻结（插件管理页重新启用后可用）' });
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        return;
      }
      // --- 被控端（渲染层 / 宿主 UI）---
      if (query.role === 'host') {
        if (!query.key || !timingEq(query.key, hostKey)) {
          sendWsJson(ws, { type: 'session.ended', reason: 'host key 校验失败' });
          try {
            ws.close();
          } catch {
            /* ignore */
          }
          return;
        }
        if (hostConn) {
          try {
            hostConn.ws.close();
          } catch {
            /* ignore */
          }
        }
        hostConn = { ws, canCapture: false, alive: true };
        sendWsJson(ws, { type: 'host.hello', pending: pendingByConfirm.size });
        for (const s of pendingByConfirm.values()) {
          sendWsJson(ws, { type: 'session.pending', confirmId: s.confirmId, device: s.deviceName });
        }
        // 采集层刚（重）连上：进行中的 WebRTC 会话要重新走一遍启动 + 协商，
        // 否则断线期间丢掉的 rtc.start/rtc.offer 永远补不回来（控制端黑屏但通道是通的）
        for (const s of sessions.values()) {
          if (s.status !== 'granted' || s.mode !== 'webrtc') continue;
          sendWsJson(ws, { type: 'rtc.start', sessionId: s.id, ...(iceConfig.iceServers.length ? { iceServers: iceConfig.iceServers } : {}) });
          if (s.controllerWs) sendWsJson(s.controllerWs, { type: 'rtc.restart', sessionId: s.id });
        }
        ws.on('message', (data: Buffer, isBinary: boolean) => {
          void handleHostMessage(data, isBinary);
        });
        ws.on('close', () => {
          // 被新连接取代的旧 socket 关闭不算断线：否则采集窗口一重连就把所有会话杀掉
          if (hostConn?.ws !== ws) return;
          hostConn = null;
          // 被控端渲染层断线（dev 重启 / 采集窗口崩溃 / 应用退出）：
          // 结束**所有**已授会话，而不是只结束 WebRTC —— JPEG 会话若留着，控制端会
          // 停在最后一帧（画面看起来「永远不动」），用户根本不知道对端已经没了。
          for (const s of [...sessions.values()]) {
            if (s.status === 'granted') void endSession(s, '被控端断线');
          }
        });
        ws.on('error', () => {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
        });
        return;
      }
      // --- 控制端 ---
      const attach = (s: RcSession, kind: 'granted' | 'pending', silent = false): void => {
        if (kind === 'granted' && s.token) controllersByToken.set(s.token, s);
        s.controllerWs = ws;
        // 通道建起来了：撤销孤立会话的回收定时器
        if (s.orphanTimer) {
          clearTimeout(s.orphanTimer);
          s.orphanTimer = undefined;
        }
        if (s.pendingGraceTimer) {
          clearTimeout(s.pendingGraceTimer);
          s.pendingGraceTimer = undefined;
        }
        if (kind === 'pending') {
          sendWsJson(ws, { type: 'pair.pending', confirmId: s.confirmId });
        } else if (s.token && !silent) {
          // 断线重连/页面刷新走 resume：iceServers 一并重发（控制端可能已丢失会话内存态）
          sendWsJson(ws, {
            type: 'session.resume',
            sessionId: s.id,
            mode: s.mode,
            input: inputState(s),
            // 重连后几何不能归零：带上次已知值，客户端拿到前仍可正常换算
            ...(s.screen ? { screen: s.screen, screenSource: s.screenSource } : {}),
            ...(s.mode === 'webrtc' && iceConfig.iceServers.length ? { iceServers: iceConfig.iceServers } : {}),
          });
        }
        ws.on('message', (data: Buffer, isBinary: boolean) => {
          void handleControllerMessage(s, data, isBinary);
        });
        ws.on('close', () => {
          // 已被新通道取代的旧 socket 关闭不算断线（否则重连一次就把会话杀掉）
          if (s.controllerWs !== ws) return;
          s.controllerWs = null;
          if (s.status === 'granted') void endSession(s, '控制端断开');
          // 等待确认的通道断开：给一个短宽限等它凭 confirmId 重连（控制端 3s 心跳会自己回来），
          // 宽限内没回来才作废 —— 否则一次网络抖动就把用户正在等的配对杀掉。
          else if (s.status === 'pending') armPendingGrace(s);
        });
        ws.on('error', () => {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
        });
      };
      const token = String(query.token || '');
      const confirmId = String(query.confirmId || '');
      if (token && controllersByToken.has(token)) {
        attach(controllersByToken.get(token)!, 'granted');
        return;
      }
      if (confirmId) {
        const pend = pendingByConfirm.get(confirmId);
        if (pend) {
          attach(pend, 'pending');
          return;
        }
        // ★ 已授予但控制端没收到 granted（被控端确认时它还没连上，或消息在通道里丢了）：
        //   凭 confirmId 补发一次完整 granted —— 否则控制端只能干等，重连反而报「独占」。
        const granted = grantedByConfirm.get(confirmId);
        if (granted && granted.status === 'granted' && granted.token) {
          attach(granted, 'granted', true);
          sendWsJson(ws, grantedPayload(granted));
          ctx.log(`[remote-control] 控制端凭 confirmId 恢复已授予会话 ${granted.id.slice(0, 8)}`);
          return;
        }
      }
      sendWsJson(ws, { type: 'session.ended', reason: '会话不存在或已结束，请重新配对' });
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    });

    // ---- HTTP 路由 ----
    ctx.registerBackendRoute((raw) => {
      const r = raw as {
        get: (p: string, h: (req: unknown, res: { json: (d: unknown) => void }) => void) => void;
        post: (p: string, h: (req: unknown, res: { json: (d: unknown) => void }) => void) => void;
        delete: (p: string, h: (req: unknown, res: { json: (d: unknown) => void }) => void) => void;
      };
      const remoteAddr = (req: unknown): string => {
        try {
          return String((req as { socket?: { remoteAddress?: string } })?.socket?.remoteAddress || '');
        } catch {
          return '';
        }
      };
      const hasHostKey = (req: unknown): boolean => {
        const h = (req as { headers?: Record<string, unknown> })?.headers || {};
        const key = typeof h['x-rc-host-key'] === 'string' ? (h['x-rc-host-key'] as string) : '';
        return !!key && timingEq(key, hostKey);
      };
      const readBody = (req: unknown): Promise<Record<string, unknown>> =>
        new Promise((resolve) => {
          const r = req as {
            body?: unknown;
            readableEnded?: boolean;
            on?: (ev: string, cb: (d?: Buffer) => void) => void;
          };
          // ★ 全局 express.json()（index.ts）已把 application/json 请求体流消费掉并解析进
          // req.body —— 流上再挂 data/end 永远等不到 end（事件已成过去式），Promise 永不
          // resolve，表现即 /pair 无限挂起、控制端「一直配对中」。优先取现成解析结果。
          if (r.body && typeof r.body === 'object') {
            resolve(r.body as Record<string, unknown>);
            return;
          }
          const chunks: Buffer[] = [];
          r.on?.('data', (d?: Buffer) => d && chunks.push(d));
          r.on?.('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
            } catch {
              resolve({});
            }
          });
          // 兜底：流已结束但 body 缺失（空体/非 json），不能无限等
          if (r.readableEnded) resolve({});
        });

      // -- 控制端（license-guard 豁免，鉴权=授权码/设备令牌）--
      r.post('/pair', (req, res) => {
        void (async () => {
          if (getPluginManager().get('remote-control')?.state !== 'enabled') {
            res.json({ error: 'remote-control 插件未启用' });
            return;
          }
          if (panicActive) {
            res.json({ error: '急停已触发，远控已冻结（请在被控端插件管理页重新启用插件）' });
            return;
          }
          if (!pairLimiter.hit()) {
            res.json({ error: '配对尝试过于频繁，请稍后再试' });
            return;
          }
          const body = await readBody(req);
          const deviceId = String(body.deviceId || '').trim();
          // 独占判定前先清掉「授了但控制端始终没连上」的会话，别让死会话挡住重连。
          // ★ 同一设备重试：立即释放 —— 授权后它从没建立过通道，没有任何人在看/在控，
          //   放掉不会打断任何人。实报（2026-10-31）：连线失败后立刻重试，被自己的幽灵
          //   会话锁住连吃三次「独占」。
          // ★ 其他设备：保留 15s 宽限 —— 那是「被控端点了允许、控制端正在建通道」的
          //   自愈窗口（见 grantedByConfirm 补发逻辑），不能抢掉。
          const nowPair = Date.now();
          for (const x of [...sessions.values()]) {
            if (x.status !== 'granted') continue;
            // ★ 同一设备重新配对：不管旧通道是否还挂着都先释放 —— 同设备就是同一个人，
            //   旧会话要么是异常断开留下的幽灵（通道对象还在，但对面早就没了），要么就是
            //   他自己想重连。只放「从没连上过」时会漏掉前一种，实报「另一台电脑的老控制端
            //   一直进不来，本机 dev 却能连」。
            if (x.deviceId === deviceId) {
              await endSession(x, '同一控制端重新配对（释放旧会话）');
              continue;
            }
            if (!x.controllerWs && nowPair - x.lastActivityAt > ORPHAN_GRACE_MS) {
              await endSession(x, '控制端未建立通道（自动释放独占）');
            }
          }
          const verdict = evaluatePair({
            code: String(body.code || ''),
            deviceId,
            deviceToken: body.deviceToken ? String(body.deviceToken) : undefined,
            hasActiveGranted: [...sessions.values()].some((s) => s.status === 'granted'),
            stored: storedCode,
            whitelist: Array.from(whitelisted.values()),
            remoteAddr: remoteAddr(req),
            allowExternalSubnet,
            openMode,
          });
          if (!verdict.ok) {
            await audit('pair-reject', {
              device: String(body.deviceName || '').slice(0, 40),
              reason: verdict.error,
              addr: mask(remoteAddr(req)),
            });
            res.json({ error: verdict.error });
            return;
          }
          const session: RcSession = {
            id: crypto.randomUUID(),
            confirmId: crypto.randomUUID(),
            status: 'pending',
            deviceId,
            deviceName: String(body.deviceName || '').slice(0, 60) || '未命名设备',
            trusted: !!verdict.trusted,
            createdAt: Date.now(),
            lastActivityAt: Date.now(),
            mode: '',
            controllerWs: null,
            inputAllowed: true,
            viewOnly: false,
            privacy: false,
            audioOn: false,
            captureDisplay: '',
            captureMon: -1,
          };
          sessions.set(session.id, session);
          if (verdict.status === 'granted') {
            // 免确认直连的两种来源要分开记：白名单（entry 命中）vs 开放模式（默认开着）
            await grantSession(session, false, true, verdict.entry ? 'trusted' : 'open');
            res.json({
              data: {
                status: 'granted',
                token: session.token,
                mode: session.mode,
                deviceToken: verdict.entry?.deviceToken,
              },
            });
            return;
          }
          pendingByConfirm.set(session.confirmId, session);
          notifyHost({ type: 'session.pending', confirmId: session.confirmId, device: session.deviceName });
          await audit('pair-pending', { sessionId: session.id, device: session.deviceName });
          res.json({ data: { status: 'pending', confirmId: session.confirmId } });
        })().catch((e) => res.json({ error: (e as Error)?.message || String(e) }));
      });

      // -- 管理面（被控端主人；guard 开启时另有 license 门禁）--
      const requireEnabled = (res: { json: (d: unknown) => void }): boolean => {
        if (getPluginManager().get('remote-control')?.state !== 'enabled') {
          res.json({ error: 'remote-control 插件未启用' });
          return false;
        }
        return true;
      };
      r.get('/status', (req, res) => {
        if (!requireEnabled(res)) return;
        res.json({
          data: {
            panic: panicActive,
            mode: hostConn?.canCapture ? 'webrtc-capable' : 'jpeg',
            session: (() => {
              const s = [...sessions.values()].find((x) => x.status === 'granted');
              return s
                ? { device: s.deviceName, since: s.grantedAt || s.createdAt, via: s.via || 'confirmed' }
                : null;
            })(),
            pendingCount: pendingByConfirm.size,
            // 授权码只在带 host key 的请求里返回（控制端页面不带）
            code: hasHostKey(req) ? storedCode : null,
            whitelistCount: whitelisted.size,
          },
        });
      });
      r.get('/hostkey', (_req, res) => {
        if (!requireEnabled(res)) return;
        res.json({ data: { key: hostKey } });
      });
      r.post('/code/rotate', (_req, res) => {
        if (!requireEnabled(res)) return;
        storedCode = { mode: 'temp', current: generatePairCode(), updatedAt: Date.now() };
        void storage.set('paircode', storedCode).catch(() => undefined);
        void audit('code-rotate', { mode: 'temp' });
        res.json({ data: { code: storedCode } });
      });
      r.post('/code/custom', (req, res) => {
        if (!requireEnabled(res)) return;
        void (async () => {
          const body = await readBody(req);
          const code = String(body.code || '').trim();
          if (!isValidCustomCode(code)) {
            res.json({ error: '授权码需为 6-16 位字母数字（不含 0/1/i/l/o 等易混字符）' });
            return;
          }
          storedCode = { mode: 'custom', current: code, custom: code, updatedAt: Date.now() };
          await storage.set('paircode', storedCode).catch(() => undefined);
          await audit('code-custom', {});
          res.json({ data: { code: storedCode } });
        })().catch((e) => res.json({ error: (e as Error)?.message || String(e) }));
      });
      r.get('/whitelist', (_req, res) => {
        if (!requireEnabled(res)) return;
        res.json({
          data: Array.from(whitelisted.values()).map((w) => ({
            deviceId: w.deviceId, name: w.name, addedAt: w.addedAt, lastUsedAt: w.lastUsedAt,
          })),
        });
      });
      r.delete('/whitelist/:deviceId', (req, res) => {
        if (!requireEnabled(res)) return;
        const id = String((req as { params?: { deviceId?: string } })?.params?.deviceId || '');
        if (whitelisted.delete(id)) {
          void saveWhitelist().catch(() => undefined);
          void audit('whitelist-remove', { deviceId: id });
          res.json({ data: { ok: true } });
        } else {
          res.json({ error: '设备不在白名单' });
        }
      });
      r.get('/audit', (_req, res) => {
        if (!requireEnabled(res)) return;
        void (async () => {
          const ops = (await storage.get<unknown[]>('audit')) || [];
          res.json({ data: { panic: panicActive, ops } });
        })();
      });

      // -- 文件收发（控制端无 license，鉴权=会话令牌；license-guard 已豁免 /file 前缀）--
      const fileParams = (req: unknown): Record<string, string> => {
        try {
          const u = String((req as { originalUrl?: string; url?: string }).originalUrl || (req as { url?: string }).url || '');
          return Object.fromEntries(new URL(u, 'http://localhost').searchParams);
        } catch {
          return {};
        }
      };
      const sessionByFileToken = (req: unknown): RcSession | null => {
        const t = String(fileParams(req).token || '');
        if (!t) return null;
        const s = controllersByToken.get(t);
        return s && s.status === 'granted' ? s : null;
      };
      // POST /file/upload?token=&name= —— body 为 application/octet-stream 原始流
      r.post('/file/upload', (req, res) => {
        const s = sessionByFileToken(req);
        if (!s) {
          res.json({ error: '会话不存在或已结束' });
          return;
        }
        const dir = receiveDir();
        const name = sanitizeRemoteFileName(String(fileParams(req).name || ''));
        const target = path.join(dir, `${Date.now()}_${name}`);
        if (!isWithinRoot(target, dir)) {
          res.json({ error: '目标路径越界' });
          return;
        }
        const lenHeader = Number((req as { headers?: Record<string, unknown> }).headers?.['content-length'] || 0);
        if (lenHeader > RC_FILE_MAX_BYTES) {
          res.json({ error: `文件超过上限（${Math.round(RC_FILE_MAX_BYTES / 1024 / 1024)}MB）` });
          return;
        }
        const out = fs.createWriteStream(target);
        let received = 0;
        let done = false;
        const fail = (msg: string): void => {
          if (done) return;
          done = true;
          try {
            out.destroy();
          } catch {
            /* ignore */
          }
          try {
            fs.unlinkSync(target);
          } catch {
            /* ignore */
          }
          try {
            (req as { destroy?: () => void }).destroy?.();
          } catch {
            /* ignore */
          }
          res.json({ error: msg });
        };
        (req as unknown as {
          on: (ev: string, cb: (d?: Buffer | Error) => void) => unknown;
          pause?: () => void;
          resume?: () => void;
        }).on('data', (d?: Buffer | Error) => {
          if (done || !d || !(d instanceof Buffer)) return;
          received += d.length;
          if (received > RC_FILE_MAX_BYTES) {
            fail(`文件超过上限（${Math.round(RC_FILE_MAX_BYTES / 1024 / 1024)}MB）`);
            return;
          }
          if (!out.write(d)) {
            try {
              (req as unknown as { pause?: () => void }).pause?.();
              out.once('drain', () => (req as unknown as { resume?: () => void }).resume?.());
            } catch {
              /* ignore */
            }
          }
        });
        (req as unknown as { on: (ev: string, cb: () => void) => unknown }).on('end', () => {
          if (done) return;
          done = true;
          out.end(() => {
            void audit('file-upload', { sessionId: s.id, device: s.deviceName, name, size: received });
            res.json({ data: { name, size: received, dir: '言智远控' } });
          });
        });
        (req as unknown as { on: (ev: string, cb: (e: Error) => void) => unknown }).on('error', () => fail('上传中断'));
        out.on('error', () => fail('写入失败'));
      });
      // GET /file/list?token= —— 列接收目录（只暴露这一个目录，可下载的也只有这里）
      r.get('/file/list', (req, res) => {
        const s = sessionByFileToken(req);
        if (!s) {
          res.json({ error: '会话不存在或已结束' });
          return;
        }
        const dir = receiveDir();
        try {
          const list = fs
            .readdirSync(dir, { withFileTypes: true })
            .filter((d) => d.isFile())
            .map((d) => {
              const st = fs.statSync(path.join(dir, d.name));
              return { name: d.name, size: st.size, mtime: st.mtimeMs };
            })
            .sort((a, b) => b.mtime - a.mtime)
            .slice(0, 200);
          res.json({ data: list });
        } catch (e) {
          res.json({ error: (e as Error)?.message || '读取目录失败' });
        }
      });
      // GET /file/download?token=&name= —— 只允许接收目录内的普通文件
      r.get('/file/download', (req, res) => {
        const s = sessionByFileToken(req);
        if (!s) {
          res.json({ error: '会话不存在或已结束' });
          return;
        }
        const dir = receiveDir();
        const name = sanitizeRemoteFileName(String(fileParams(req).name || ''));
        const target = path.join(dir, name);
        if (!isWithinRoot(target, dir) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
          res.json({ error: '文件不存在' });
          return;
        }
        const rs = res as unknown as {
          setHeader: (k: string, v: string) => void;
          status: (n: number) => { end: (d?: string) => void };
          json: (d: unknown) => void;
        };
        try {
          rs.setHeader('content-type', 'application/octet-stream');
          rs.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURI(name)}`);
          fs.createReadStream(target)
            .on('error', () => rs.status(500).end('read error'))
            .pipe(rs as unknown as NodeJS.WritableStream);
          void audit('file-download', { sessionId: s.id, device: s.deviceName, name, size: fs.statSync(target).size });
        } catch (e) {
          res.json({ error: (e as Error)?.message || '下载失败' });
        }
      });

      // -- 急停（桌面端 Ctrl+Alt+Esc 会同时打 computer-use 与本插件的 /panic）--
      r.post('/panic', (_req, res) => {
        if (getPluginManager().get('remote-control')?.state !== 'enabled') {
          res.json({ error: 'remote-control 插件未启用，无需急停' });
          return;
        }
        panicActive = true;
        ctx.log('!!! 急停触发（Ctrl+Alt+Esc）：远控会话全部断开，代理进程已终止，插件即将禁用');
        void endAll('急停（Ctrl+Alt+Esc）').then(() => {
          stopAgent();
          // 与 computer-use 同口径：急停后禁用插件，恢复=插件管理页手动重新启用
          return getPluginManager().disable('remote-control').catch(() => undefined);
        });
        void audit('panic', {});
        res.json({ data: { ok: true, message: '急停已生效：远控会话已断开、代理进程已终止（可在插件管理页重新启用）' } });
      });
    });

    // ---- 空闲会话回收 + WS 保活探测 ----
    const idleTimer = setInterval(() => {
      const now = Date.now();
      for (const s of [...sessions.values()]) {
        if (s.status === 'granted' && now - s.lastActivityAt > idleTimeoutMs) {
          void endSession(s, '会话空闲超时，已自动断开');
        } else if (s.status === 'pending' && now - s.createdAt > PENDING_TTL_MS) {
          void endSession(s, '被控端确认超时');
        }
      }
    }, IDLE_CHECK_MS);
    if (typeof idleTimer.unref === 'function') idleTimer.unref();

    deactivateImpl = async () => {
      clearInterval(idleTimer);
      if (cursorTimer) {
        clearInterval(cursorTimer);
        cursorTimer = null;
      }
      panicActive = false;
      try {
        if (hostConn) {
          hostConn.ws.close();
          hostConn = null;
        }
      } catch {
        /* ignore */
      }
      await endAll('插件停用');
      stopAgent();
    };
  },

  deactivate: async () => {
    try {
      await deactivateImpl?.();
    } finally {
      deactivateImpl = null;
    }
  },
};
