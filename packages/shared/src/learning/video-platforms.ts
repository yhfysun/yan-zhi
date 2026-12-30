import type { LearningV2VideoPlatform, LearningV2VideoRef } from './v2-types';

/**
 * 视频馆·平台档案（2026-12-29）。
 * 能力等级按「Electron webview + 无 Widevine」的现实边界标注：
 * - full：顶层 <video> 播放器，时间点读控/回跳/截帧全可用；
 * - view：可正常观看（用户自有登录态），但播放器在深层跨域 iframe 或 DRM 后，
 *   时间点读控不可用 → 笔记手动补时间，档案里如实提示，不给假承诺。
 * 内置档案进代码，用户添加的存 localStorage（键 yz.learning.v2.video-platforms.v1）。
 */

export type VideoPlatformCapability = 'full' | 'view';

export type VideoPlatformProfile = {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly searchUrl?: string;
  readonly platform: LearningV2VideoPlatform;
  readonly capability: VideoPlatformCapability;
  readonly requireLogin?: boolean;
  readonly hint?: string;
  readonly builtin: boolean;
};

export const USER_PLATFORMS_KEY = 'yz.learning.v2.video-platforms.v1';

export const BUILTIN_VIDEO_PLATFORMS: readonly VideoPlatformProfile[] = [
  {
    id: 'bilibili',
    name: '哔哩哔哩',
    url: 'https://www.bilibili.com',
    searchUrl: 'https://search.bilibili.com/all?keyword={q}',
    platform: 'bilibili',
    capability: 'full',
    hint: '教学库存量最大；学习态自动切顶层播放器，时间点笔记/回跳/截帧全可用。',
    builtin: true,
  },
  {
    id: 'smartedu-higher',
    name: '国家智慧教育·高教',
    url: 'https://higher.smartedu.cn',
    platform: 'smartedu-higher',
    capability: 'view',
    hint: '3 万+ 门高校慕课全免费；部分课需注册登录，选集后开始记录笔记。',
    builtin: true,
  },
  {
    id: 'smartedu-primary',
    name: '国家智慧教育·中小学',
    url: 'https://basic.smartedu.cn',
    platform: 'smartedu-primary',
    capability: 'view',
    hint: '小初高同步课程与名师课堂，多数免登录可看。',
    builtin: true,
  },
  {
    id: 'smartedu-vocational',
    name: '国家智慧教育·职教',
    url: 'https://vocational.smartedu.cn',
    platform: 'smartedu-vocational',
    capability: 'view',
    hint: '200+ 职业工种的免费课程与实训资源。',
    builtin: true,
  },
  {
    id: 'ouchn-lifelong',
    name: '国家开放大学·终身学习',
    url: 'https://www.ouchn.cn',
    platform: 'smartedu-lifelong',
    capability: 'view',
    requireLogin: true,
    hint: '1100 万条终身学习资源，登录后有学习记录。',
    builtin: true,
  },
  {
    id: 'icourse163',
    name: '中国大学MOOC',
    url: 'https://www.icourse163.org',
    platform: 'icourse163',
    capability: 'view',
    requireLogin: true,
    hint: '985 高校精品课；免费旁听，进页登录后选课。',
    builtin: true,
  },
  {
    id: 'xuetangx',
    name: '学堂在线',
    url: 'https://www.xuetangx.com',
    platform: 'xuetangx',
    capability: 'view',
    requireLogin: true,
    hint: '清华等海内外 8000+ 门课程。',
    builtin: true,
  },
  {
    id: 'khan',
    name: '可汗学院中文',
    url: 'https://zh.khanacademy.org',
    platform: 'khan',
    capability: 'full',
    hint: '数学/科学/计算机，免登录，CC 开放许可。',
    builtin: true,
  },
  {
    id: 'douyin',
    name: '抖音网页版',
    url: 'https://www.douyin.com',
    platform: 'other',
    capability: 'full',
    hint: '短视频学习源（科普/语言/技能）；网页版顶层播放器，时间点笔记可用。',
    builtin: true,
  },
  {
    id: 'cctv',
    name: 'CCTV 节目库',
    url: 'https://tv.cctv.com',
    platform: 'other',
    capability: 'view',
    hint: '纪录片、百家讲坛、课堂实录等海量官方视频。',
    builtin: true,
  },
  {
    id: 'iqiyi',
    name: '爱奇艺',
    url: 'https://www.iqiyi.com',
    platform: 'other',
    capability: 'view',
    requireLogin: true,
    hint: '纪录片与人文讲座丰富；付费/DRM 内容放不出来，免费内容可看。',
    builtin: true,
  },
  {
    id: 'youku',
    name: '优酷',
    url: 'https://www.youku.com',
    platform: 'other',
    capability: 'view',
    requireLogin: true,
    hint: '人文讲座与课程切片；DRM 内容以网页实际可播为准。',
    builtin: true,
  },
  {
    id: 'tencent-video',
    name: '腾讯视频',
    url: 'https://v.qq.com',
    platform: 'other',
    capability: 'view',
    requireLogin: true,
    hint: '纪录片（如河西走廊）与知识节目；DRM 内容放不出来。',
    builtin: true,
  },
  {
    id: 'mgtv',
    name: '芒果TV',
    url: 'https://www.mgtv.com',
    platform: 'other',
    capability: 'view',
    hint: '芒果系人文与教育节目。',
    builtin: true,
  },
];

export function capabilityLabel(cap: VideoPlatformCapability): string {
  return cap === 'full' ? '时间点笔记可用' : '可观看 · 手动记时间';
}

/** 用户添加的平台：名字 + 网址即可，能力默认保守标 view。 */
export function makeUserPlatform(name: string, url: string, searchUrl?: string): VideoPlatformProfile | null {
  const cleanName = String(name || '').trim().slice(0, 24);
  const cleanUrl = String(url || '').trim();
  if (!cleanName || !/^https?:\/\/\S+\.\S+/i.test(cleanUrl)) return null;
  const host = (() => { try { return new URL(cleanUrl).hostname; } catch { return ''; } })();
  if (!host) return null;
  return {
    id: `u-${host.replace(/[^a-z0-9-]/gi, '-')}`,
    name: cleanName,
    url: cleanUrl,
    searchUrl: searchUrl && /^https?:\/\//i.test(searchUrl.trim()) ? searchUrl.trim() : undefined,
    platform: 'other',
    capability: 'view',
    builtin: false,
  };
}

export function loadUserPlatforms(): VideoPlatformProfile[] {
  try {
    const raw = JSON.parse(localStorage.getItem(USER_PLATFORMS_KEY) || '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((p): p is VideoPlatformProfile =>
      Boolean(p) && typeof (p as VideoPlatformProfile).id === 'string'
      && typeof (p as VideoPlatformProfile).name === 'string'
      && typeof (p as VideoPlatformProfile).url === 'string'
      && !(p as VideoPlatformProfile).builtin);
  } catch {
    return [];
  }
}

export function saveUserPlatforms(list: VideoPlatformProfile[]): void {
  try {
    localStorage.setItem(USER_PLATFORMS_KEY, JSON.stringify(list.slice(-40)));
  } catch { /* 内存态可用 */ }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function allVideoPlatforms(custom: VideoPlatformProfile[]): VideoPlatformProfile[] {
  const builtinHosts = new Set(BUILTIN_VIDEO_PLATFORMS.map((p) => hostOf(p.url)).filter(Boolean));
  return [...BUILTIN_VIDEO_PLATFORMS, ...custom.filter((p) => !builtinHosts.has(hostOf(p.url)))];
}

/** 平台档案 → 可直接进视频工作台的 VideoRef（学习态打开平台首页/搜索页）。 */
export function platformToVideoRef(profile: VideoPlatformProfile, startUrl?: string): LearningV2VideoRef {
  const url = startUrl && /^https?:\/\//i.test(startUrl) ? startUrl : profile.url;
  return {
    channel: 'browser',
    platform: profile.platform,
    url,
    title: profile.name,
    requireLogin: profile.requireLogin,
    entryHint: profile.hint,
  };
}
