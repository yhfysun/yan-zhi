import type { LearningV2VideoChannel, LearningV2VideoPlatform, LearningV2VideoRef } from './v2-types';
import { BUILTIN_VIDEO_PLATFORMS } from './video-platforms';

/**
 * 视频学习链接识别（P0）。
 * 对应《学习模式视频学习升级方案-2026-12-28.md》§5：用户粘贴任意链接 → 识别平台 → 生成 VideoRef 草稿。
 * 纯函数、零依赖，供 UI / 服务端 / agent 工具共用。
 */

const DIRECT_VIDEO_EXT = /\.(mp4|webm|m4v|mov|mkv|ogv|avi)([?#].*)?$/i;

/** 从混有文字的输入里抠出第一个 http(s) 链接或本地视频路径。 */
export function extractVideoUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  const link = trimmed.match(/https?:\/\/\S+/i)?.[0];
  if (link) return link.replace(/[)）\]】>,，。;；]+$/, '');
  return trimmed;
}

export function detectVideoPlatform(url: string): LearningV2VideoPlatform {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return DIRECT_VIDEO_EXT.test(url) ? 'local' : 'other';
  }
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv') return 'bilibili';
  if (host === 'khanacademy.org' || host.endsWith('.khanacademy.org')) return 'khan';
  if (host === 'icourse163.org' || host.endsWith('.icourse163.org')) return 'icourse163';
  if (host === 'xuetangx.com' || host.endsWith('.xuetangx.com')) return 'xuetangx';
  if (host === 'ocw.mit.edu') return 'ocw';
  if (host === 'openlearn.open.ac.uk') return 'ocw';
  if (host === 'smartedu.cn' || host.endsWith('.smartedu.cn')) {
    if (host.startsWith('basic.')) return 'smartedu-primary';
    if (host.startsWith('vocational.')) return 'smartedu-vocational';
    if (host.startsWith('higher.') || host === 'smartedu.cn') return 'smartedu-higher';
    return 'smartedu-higher';
  }
  if (host === 'ouchn.cn' || host.endsWith('.ouchn.cn')) return 'smartedu-lifelong';
  if (host === '163.com' || host === 'www.163.com') return 'other';
  return 'other';
}

/** B站 BV 号：/video/BV…、?bvid=、av 号保留在 url 里由平台页自解析。 */
export function extractBilibiliBvid(url: string): string | null {
  const m = url.match(/\/video\/(BV[0-9A-Za-z]{10})/i) || url.match(/[?&](bvid=BV[0-9A-Za-z]{10})/i);
  return m ? m[1].replace(/^bvid=/i, '') : null;
}

function extractBilibiliPage(url: string): string {
  const m = url.match(/[?&]p=(\d+)/i) || url.match(/\/video\/BV[0-9A-Za-z]{10}\?p=(\d+)/i);
  return m ? m[1] : '1';
}

/**
 * B站官方播放器顶层地址（兼容导出；#31 起学习态不再把原页替换成这个外链壳）。
 * 原页保留站点导航与相关推荐，播放器读控改由主进程跨 iframe 定位 <video> 完成。
 */
export function buildBilibiliPlayerUrl(bvid: string, page = '1'): string {
  return `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bvid)}&page=${encodeURIComponent(page)}&as_wide=1&high_quality=1`;
}

export function isDirectVideoUrl(url: string): boolean {
  if (!url) return false;
  if (/^file:\/\//i.test(url) || /^[a-z]:[\\/]/i.test(url) || url.startsWith('/')) {
    return DIRECT_VIDEO_EXT.test(url) || !/^https?:\/\//i.test(url);
  }
  return DIRECT_VIDEO_EXT.test(url);
}

const PLATFORM_LABELS: Record<LearningV2VideoPlatform, string> = {
  bilibili: '哔哩哔哩',
  'smartedu-higher': '国家智慧教育平台·高教',
  'smartedu-primary': '国家智慧教育平台·中小学',
  'smartedu-vocational': '国家智慧教育平台·职教',
  'smartedu-lifelong': '国家开放大学·终身教育',
  icourse163: '中国大学MOOC',
  xuetangx: '学堂在线',
  khan: '可汗学院',
  ocw: 'MIT OCW',
  local: '本地/直链视频',
  other: '网页视频',
};

export function videoPlatformLabel(platform: LearningV2VideoPlatform): string {
  return PLATFORM_LABELS[platform] || platform;
}

/** 平台是否要求用户先登录才能看课（browser 模式的学习卡提示）。 */
function platformRequiresLogin(platform: LearningV2VideoPlatform): boolean {
  return platform === 'icourse163' || platform === 'xuetangx' || platform === 'smartedu-lifelong';
}

/** 秒 → `m:ss` / `h:mm:ss`，笔记时间戳与工具栏共用。 */
export function formatVideoClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** `m:ss` / `h:mm:ss` → 秒；非法返回 NaN。与 formatVideoClock 互逆。 */
export function parseVideoClock(clock: string): number {
  const parts = String(clock || '').trim().split(':').map((p) => Number(p));
  if (!parts.length || parts.some((p) => !Number.isFinite(p) || p < 0)) return Number.NaN;
  if (parts.length >= 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

/** 笔记里的时间点统一格式：`⏱m:ss`（纯文本，编辑态可读；预览态由面板升级为可点回跳）。 */
export const VIDEO_TS_RE = /⏱(\d{1,2}(?::\d{1,2}){1,2})/g;

/**
 * 学习态统一入口：平台首页（所有网站都从首页进，用户自由搜索/点开任意视频）。
 * 内置平台用档案首页，未知站点回退到输入 URL 的 origin。
 */
export function platformHomeUrl(platform: LearningV2VideoPlatform, url: string): string {
  let host = '';
  let origin = url;
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    origin = `${parsed.origin}/`;
  } catch {
    return url;
  }
  // 按 host 匹配具体档案：platform='other' 覆盖抖音/CCTV/爱奇艺等多个站点，
  // 不能按 platform 取第一个，否则任意网站会被错跳到抖音首页。
  const byHost = BUILTIN_VIDEO_PLATFORMS.find((p) => {
    try { return new URL(p.url).hostname.toLowerCase() === host; } catch { return false; }
  });
  if (byHost?.url) return byHost.url;
  // 短链（b23.tv 等）按识别出的具体平台兜底（排除 other）
  if (platform !== 'other') {
    const byPlatform = BUILTIN_VIDEO_PLATFORMS.find((p) => p.platform === platform);
    if (byPlatform?.url) return byPlatform.url;
  }
  return origin;
}

/**
 * 输入（纯链接或含链接的一句话）→ VideoRef 草稿。
 * 识别不出 http(s) 且不像直链/本地文件时返回 null，由调用方提示用户。
 */
export function parseVideoLessonInput(raw: string): LearningV2VideoRef | null {
  const url = extractVideoUrl(raw);
  if (!url) return null;
  const looksHttp = /^https?:\/\//i.test(url);
  if (!looksHttp && !isDirectVideoUrl(url)) return null;
  const platform = detectVideoPlatform(url);
  let channel: LearningV2VideoChannel = 'browser';

  if (platform === 'local' || isDirectVideoUrl(url)) {
    return {
      channel: 'local',
      platform: 'local',
      url,
      title: url.split(/[\\/]/).pop() || '本地视频',
    };
  }

  let part: string | undefined;
  if (platform === 'bilibili') {
    const bvid = extractBilibiliBvid(url);
    if (bvid) part = extractBilibiliPage(url);
  }
  // #31：所有网站一律从**平台首页**进入（与 platformToVideoRef 同口径）——
  // 用户要的是"进去是网站首页，自己搜/点任意视频看"，不是绑定一个具体 URL 后锁死单个视频。
  const finalUrl = platformHomeUrl(platform, url);

  return {
    channel,
    platform,
    url: finalUrl,
    part,
    title: `${videoPlatformLabel(platform)} 视频课`,
    requireLogin: platformRequiresLogin(platform) || undefined,
    entryHint: platform.startsWith('smartedu')
      ? '在国家平台页面里登录并点开剧集即可开始，右侧随时记带时间点的笔记。'
      : undefined,
  };
}
