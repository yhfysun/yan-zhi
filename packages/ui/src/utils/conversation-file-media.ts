import { ref } from 'vue';
import type { ConversationFile } from '@yan-zhi/shared';
import { getPlatformAdapter } from '@yan-zhi/core';
import { absoluteMediaSrc, type MediaTarget } from '../composables/useMediaPreview';

/**
 * 会话交付文件的媒体寻址（2026-12-11 从 DeliverableFileCard 原样抽出）。
 *
 * 为什么抽出来：聊天页新增「会话级图片总览带」，它和交付文件卡片必须用**同一套**地址与
 * 失败回退逻辑。这段逻辑里的每一条特殊处理都是实测踩坑写下来的（见函数内注释），
 * 在新组件里重写一份必然会重犯同样的错（图裂、dev 下 file:// 被拦截误导排障等）。
 */

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogg)$/i;

export function isVideo(f: ConversationFile): boolean {
  return (f.mimeType || '').startsWith('video/') || VIDEO_EXT_RE.test(f.name || '');
}
export function isImage(f: ConversationFile): boolean {
  return (f.mimeType || '').startsWith('image/') || IMAGE_EXT_RE.test(f.name || '');
}
/** 图片 / 视频才有缩略图；其余（docx / md / xlsx…）只出文件名卡 */
export function hasThumb(f: ConversationFile): boolean {
  return isVideo(f) || isImage(f);
}

/**
 * 媒体访问地址：统一走服务端 /api/generated 三段式（会话 id + 文件名唯一定位到交付目录）。
 * 桌面端也一样 —— 直接把本地绝对路径喂给 <img>/<video> 是不成立的：
 * 渲染进程页面是 http(s) 源，`C:/...` 会被 URL 解析器当成 c: 协议，图直接裂。
 * 只有拿不到会话 id 的历史数据才退回本地路径（至少还能交给系统打开）。
 */
export function plainSrc(f: ConversationFile): string {
  const name = (f.name || '').replace(/[?#].*$/, '');
  if (f.conversationId && name) {
    const kind = isVideo(f) ? 'videos' : 'images';
    return absoluteMediaSrc(`/api/generated/${kind}/${f.conversationId}/${encodeURIComponent(name)}`);
  }
  return (f.path || '').replace(/\\/g, '/');
}

/** 交付文件 → 统一媒体对象：hover 浮层 / 灯箱 / 右键菜单共用同一份描述 */
export function mediaOf(f: ConversationFile): MediaTarget {
  const kind = isVideo(f) ? 'video' : isImage(f) ? 'image' : 'file';
  return {
    src: plainSrc(f),
    path: f.path,
    name: f.name,
    kind,
    ...(f.generatorModel ? { model: f.generatorModel } : {}),
  };
}

/**
 * 平台判定要**惰性**做：getPlatformAdapter() 在没走应用入口初始化（如单测直接挂载组件）时
 * 会直接抛错。缩略图带只需要在「加载失败要不要退回 file:// 直读」这一步关心平台，
 * 所以不在 setup 期取，避免把平台初始化变成渲染的前置条件。
 */
function isDesktopClient(): boolean {
  try { return getPlatformAdapter().platform === 'desktop'; } catch { return false; }
}

/**
 * 带失败回退的缩略图状态。回退状态是「按文件 id」记录的，所以每个使用方各持一份，
 * 做成组合式函数而不是模块级单例（否则一个视图里判定"文件已不存在"会污染另一个视图）。
 */
export function useConversationFileMedia() {
  const fallbackSrcs = ref<Record<string, string>>({});
  /** 文件已不存在：主源 404 且无可用回退（或回退也失败）→ 显示占位，不再静默裂图 */
  const missingFiles = ref<Record<string, boolean>>({});

  /** 缩略图地址：视频补 #t=0.1 媒体片段，preload=metadata 即渲染出首帧画面 */
  function thumbSrc(f: ConversationFile): string {
    if (fallbackSrcs.value[f.id]) return fallbackSrcs.value[f.id]!;
    const src = plainSrc(f);
    if (!src) return '';
    if (isVideo(f)) return src.includes('#') ? src : `${src}#t=0.1`;
    return src;
  }

  /**
   * 缩略图加载失败时的回退：桌面端改用 file:// 直读本地文件。
   *
   * 为什么需要：plainSrc 走的是服务端 /api/generated 三段式，若服务端未启动、
   * 路由 404（如文件名不在白名单）或产物已被清理，图会裂且没有任何提示。
   * 桌面端页面本身是 file:// 源，本地文件可直接读，作为最后兜底。
   * 只在第一次失败时切换（避免失败→换源→再失败的死循环）。
   */
  function onThumbError(f: ConversationFile) {
    // ★ 已回退过还失败 = file:// 也读不到 → 文件物理不存在，显示占位（终态，不再循环）
    if (fallbackSrcs.value[f.id]) {
      missingFiles.value = { ...missingFiles.value, [f.id]: true };
      return;
    }
    // ★ file:// 回退只在"页面本身是 file:// 源"（打包版桌面端）下可行；
    //   dev / Web 页面是 http 源，Chromium 必然拦截 file:// 子资源
    //   （报 "Not allowed to load local resource"，实测误导排障——多数是文件真没了）。
    //   此时直接进「文件已不存在」终态，不再发起必然失败的请求。
    //   ⚠️ 原实现这里只是 return，并没有标记 missing —— 注释与代码不一致，
    //      结果是 dev/Web 下破图会一直挂在界面上（交付卡片同样中招）。按注释本意补上。
    if (window.location.protocol !== 'file:' || !isDesktopClient()) {
      missingFiles.value = { ...missingFiles.value, [f.id]: true };
      return;
    }
    const raw = (f.path || '').replace(/\\/g, '/');
    if (!raw) { missingFiles.value = { ...missingFiles.value, [f.id]: true }; return; }
    const url = raw.startsWith('/') ? `file://${raw}` : `file:///${raw}`;
    fallbackSrcs.value = { ...fallbackSrcs.value, [f.id]: f.conversationId && isVideo(f) ? `${url}#t=0.1` : url };
  }

  /** 换一批文件（如切换会话）时复位，避免上一条会话的"已不存在"判定串到这一条 */
  function resetMediaState() {
    fallbackSrcs.value = {};
    missingFiles.value = {};
  }

  return { fallbackSrcs, missingFiles, thumbSrc, onThumbError, resetMediaState };
}
