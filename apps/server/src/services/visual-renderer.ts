/**
 * 视觉创作确定性渲染器（版式层）。
 *
 * 三层分工中的第三层：标题、正文、标签、底色、页序由受控 HTML/CSS 确定性渲染，
 * 不把中文正文交给生图模型；同一套模板既出逐页 PNG，也出顺序一致的长图 PNG。
 *
 * 安全：
 * - 所有文案经 escapeVisualHtml；版式只取受控 schema（颜色 hex、数值限幅、枚举）；
 * - Playwright 上下文拦截一切网络请求，图片仅接受 dataURL 或经校验的本机文件转 dataURL；
 * - 失败抛真实原因，不返回占位图或旧图冒充结果。
 */
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { visualContracts } from '@yan-zhi/shared';
import type { VisualModule, VisualPlan } from '@yan-zhi/shared';
// 复用全仓唯一 Chrome 定位出口，避免 Playwright 自带内核缺失时渲染失败。
import { resolveChrome } from './code-video-renderer.js';

const { escapeVisualHtml, normalizeVisualLayoutSpec, sanitizeVisualCopy } = visualContracts;

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const RENDER_TIMEOUT_MS = 60_000;

export interface VisualRenderOptions {
  /** 模块 id → 选中图片（本机绝对路径或 dataURL）。 */
  moduleImages?: Record<string, string>;
  /** 调试/单测时可注入截图函数，避免强依赖浏览器内核。 */
  screenshot?: (html: string, width: number, height: number, selector?: string) => Promise<Buffer>;
}

export function moduleHeight(plan: VisualPlan, mod: VisualModule): number {
  return Math.max(240, mod.layoutSpec.height || plan.canvas.height);
}

/** 本机图片转 dataURL；http(s) 外链一律拒绝，防止 SSRF 与外联。 */
export async function inlineVisualImage(src: string | undefined): Promise<string> {
  if (!src) return '';
  const value = String(src).trim();
  if (value.startsWith('data:image/')) return value;
  if (/^https?:\/\//i.test(value)) {
    throw new Error('渲染仅接受本机图片或内嵌图片，不接受外链');
  }
  if (!path.isAbsolute(value)) {
    throw new Error('渲染图片必须是绝对路径或 dataURL');
  }
  const stat = await fsp.stat(value);
  if (!stat.isFile() || stat.size > MAX_IMAGE_BYTES) {
    throw new Error('渲染图片不存在或超过 20MB 上限');
  }
  const ext = path.extname(value).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
    : ext === '.webp' ? 'image/webp'
      : ext === '.gif' ? 'image/gif'
        : 'image/png';
  const data = await fsp.readFile(value);
  return `data:${mime};base64,${data.toString('base64')}`;
}

function moduleHtml(plan: VisualPlan, mod: VisualModule, imageDataUrl: string): string {
  const spec = normalizeVisualLayoutSpec(mod.layoutSpec);
  const bg = spec.background || '#FFFFFF';
  const accent = spec.accentColor || '#0F766E';
  const text = spec.textColor || '#0F172A';
  const titleSize = spec.titleSize || 40;
  const bodySize = spec.bodySize || 22;
  const align = spec.align || 'left';
  const padding = spec.padding ?? 48;
  const gap = spec.gap ?? 20;
  const height = moduleHeight(plan, mod);
  const width = plan.canvas.width;
  const imageFit = spec.imageFit || 'cover';
  const imagePosition = spec.imagePosition || 'top';
  const title = escapeVisualHtml(sanitizeVisualCopy(mod.title, 200));
  const body = escapeVisualHtml(sanitizeVisualCopy(mod.body, 1000));
  const badge = spec.badge ? `<div class="badge">${escapeVisualHtml(spec.badge)}</div>` : '';
  const image = imageDataUrl
    ? `<img class="asset" style="object-fit:${imageFit};" src="${escapeVisualHtml(imageDataUrl)}" alt="" />`
    : '';
  return `<section class="visual-module" data-module-id="${escapeVisualHtml(mod.id)}" data-module-type="${escapeVisualHtml(mod.type)}"
    style="width:${width}px;height:${height}px;background:${escapeVisualHtml(bg)};color:${escapeVisualHtml(text)};padding:${padding}px;">
    ${imagePosition === 'background' && image ? `<div class="bg">${image}</div>` : ''}
    <div class="content" style="gap:${gap}px;text-align:${align};">
      <div class="copy">
        ${badge}
        <h2 style="font-size:${titleSize}px;color:${escapeVisualHtml(text)};">${title}</h2>
        <p style="font-size:${bodySize}px;">${body}</p>
      </div>
      ${imagePosition !== 'background' && image ? image : ''}
    </div>
    <div class="rule" style="background:${escapeVisualHtml(accent)};"></div>
  </section>`;
}

/** 纯函数：产出受控 HTML 文档（可单测顺序、转义、确定性版式）。 */
export function buildVisualHtml(
  plan: VisualPlan,
  moduleImageMap: Record<string, string> = {},
  onlyModuleId?: string,
): string {
  const modules = onlyModuleId ? plan.modules.filter((m) => m.id === onlyModuleId) : plan.modules;
  const totalHeight = modules.reduce((sum, m) => sum + moduleHeight(plan, m), 0);
  const body = modules
    .map((m) => moduleHtml(plan, m, moduleImageMap[m.id] || ''))
    .join('\n');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: ${plan.canvas.width}px; }
  .visual-module { position: relative; overflow: hidden; display: flex; flex-direction: column;
    font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", Arial, sans-serif; }
  .bg { position: absolute; inset: 0; opacity: 0.45; overflow: hidden; }
  .bg img { width: 100%; height: 100%; object-fit: cover; }
  .content { position: relative; z-index: 1; flex: 1; min-height: 0; display: flex; flex-direction: column;
    justify-content: center; overflow: hidden; }
  .copy { overflow-wrap: anywhere; word-break: break-word; max-height: 100%; overflow: hidden; }
  .badge { display: inline-block; padding: 4px 14px; border-radius: 999px; margin-bottom: 16px;
    font-size: 16px; font-weight: 700; letter-spacing: 0.08em; background: rgba(255,255,255,0.22); }
  h2 { margin: 0 0 14px; line-height: 1.2; font-weight: 800; overflow-wrap: anywhere; }
  p { margin: 0; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; }
  .asset { display: block; max-height: 100%; width: 100%; border-radius: 12px; }
  .rule { position: absolute; left: 0; top: 0; width: 8px; height: 100%; opacity: 0.9; }
</style></head>
<body style="width:${plan.canvas.width}px;height:${totalHeight}px;">${body}</body></html>`;
}

async function defaultScreenshot(
  html: string,
  width: number,
  height: number,
  selector?: string,
): Promise<Buffer> {
  const chrome = resolveChrome({ envPath: process.env.YZ_CHROME_PATH });
  if (!chrome.ok) {
    throw new Error(`视觉渲染失败：${chrome.error}`);
  }
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({
      executablePath: chrome.path,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (url === 'about:blank' || url.startsWith('data:')) return route.continue();
      return route.abort();
    });
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS });
    if (selector) {
      const el = page.locator(selector).first();
      const buf = await el.screenshot({ timeout: RENDER_TIMEOUT_MS });
      return Buffer.from(buf);
    }
    const buf = await page.screenshot({ fullPage: true, timeout: RENDER_TIMEOUT_MS });
    return Buffer.from(buf);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/executable.*not found|browsers|playwright/i.test(message)) {
      throw new Error('视觉渲染失败：服务端缺少 Playwright 浏览器内核，请运行 pnpm exec playwright install chromium');
    }
    throw new Error(`视觉渲染失败：${message.slice(0, 200)}`);
  } finally {
    if (browser) await browser.close().catch(() => undefined);
  }
}

async function resolveImages(
  options: VisualRenderOptions,
  plan: VisualPlan,
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const mod of plan.modules) {
    const src = options.moduleImages?.[mod.id];
    if (src) result[mod.id] = await inlineVisualImage(src);
  }
  return result;
}

export async function renderVisualPages(
  plan: VisualPlan,
  outDir: string,
  options: VisualRenderOptions = {},
): Promise<Array<{ moduleId: string; filePath: string }>> {
  const images = await resolveImages(options, plan);
  const shot = options.screenshot || defaultScreenshot;
  await fsp.mkdir(outDir, { recursive: true });
  const out: Array<{ moduleId: string; filePath: string }> = [];
  for (const mod of plan.modules) {
    const html = buildVisualHtml(plan, images, mod.id);
    const height = moduleHeight(plan, mod);
    const buf = await shot(html, plan.canvas.width, height, '.visual-module');
    if (!buf.length) throw new Error(`模块 ${mod.id} 渲染结果为空`);
    const filePath = path.join(outDir, `${String(plan.modules.indexOf(mod) + 1).padStart(2, '0')}-${mod.id}.png`);
    await fsp.writeFile(filePath, buf);
    out.push({ moduleId: mod.id, filePath });
  }
  return out;
}

export async function renderVisualLongImage(
  plan: VisualPlan,
  outPath: string,
  options: VisualRenderOptions = {},
): Promise<string> {
  const images = await resolveImages(options, plan);
  const html = buildVisualHtml(plan, images);
  const height = plan.modules.reduce((sum, m) => sum + moduleHeight(plan, m), 0);
  const buf = await (options.screenshot || defaultScreenshot)(html, plan.canvas.width, height);
  if (!buf.length) throw new Error('长图渲染结果为空');
  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  await fsp.writeFile(outPath, buf);
  return outPath;
}
