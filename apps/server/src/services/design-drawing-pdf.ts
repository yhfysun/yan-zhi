// 智造设计 · 服务端图集直出 PDF（复用现有 Playwright/Chromium，零新增依赖）。
//
// 为什么这样做：UI 侧 designStudioDrawingPackage 已产出"打印就绪 HTML"（@page A3 横向、
// 中文字体交给系统），原先靠浏览器 Ctrl/Cmd+P 存 PDF。把同一段 HTML 交给服务端 Chromium
// page.pdf() 即可得到"真 PDF"——中文由系统字体原生渲染，不需要 PDF 写入库、不内嵌字体，
// 也彻底规避了"中文变方框的假 PDF"。这是对既有收敛结论的实现，而非绕过它。
//
// 安全：setContent 仅渲染内联内容，并对所有外部请求 abort（只放行 about:blank / data:），
// 防止被投喂的 HTML 触发外联（SSRF / 数据外带）。

import { chromium, type Browser } from 'playwright';

/** 单张图集 HTML 体积上限（字符）。过大直接拒绝，避免拖垮浏览器进程。 */
export const MAX_DRAWING_HTML_CHARS = 8_000_000;
/** 渲染超时（毫秒）。 */
const RENDER_TIMEOUT_MS = 60_000;

export type PdfPaperFormat = 'A3' | 'A4' | 'Letter';

export interface PdfRenderOptions {
  format?: PdfPaperFormat;
  landscape?: boolean;
}

const ALLOWED_FORMATS: ReadonlySet<string> = new Set(['A3', 'A4', 'Letter']);

function normalizeFormat(value: unknown): PdfPaperFormat {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return ALLOWED_FORMATS.has(raw) ? (raw as PdfPaperFormat) : 'A3';
}

/**
 * 把一段完整 HTML 文档渲染为 PDF 二进制。
 * 失败（空/过大/浏览器内核缺失/超时）一律抛出可读中文错误，由路由转成响应，不静默产出空文件。
 */
export async function renderHtmlToPdf(
  html: string,
  options: PdfRenderOptions = {},
): Promise<Buffer> {
  const doc = typeof html === 'string' ? html.trim() : '';
  if (!doc) throw new Error('图集 HTML 为空，无法出图');
  if (doc.length > MAX_DRAWING_HTML_CHARS) {
    throw new Error('图集 HTML 过大，请减少图纸张数或压缩图元后重试');
  }

  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const context = await browser.newContext();
    // 拦截一切网络：只允许内联与 data:，杜绝外联。
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (url === 'about:blank' || url.startsWith('data:')) return route.continue();
      return route.abort();
    });
    const page = await context.newPage();
    await page.setContent(doc, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS });
    const pdf = await page.pdf({
      format: normalizeFormat(options.format),
      landscape: options.landscape ?? true,
      printBackground: true,
    });
    const buffer = Buffer.from(pdf);
    if (!buffer.subarray(0, 5).toString().includes('%PDF')) {
      throw new Error('渲染结果不是有效的 PDF');
    }
    return buffer;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/timeout|exceeded|等待超时/i.test(message)) {
      throw new Error('PDF 渲染超时，请精简图集后重试');
    }
    if (/executable.*not found|browsers|playwright/i.test(message) && !message.includes('渲染失败')) {
      throw new Error('PDF 渲染失败：服务端缺少 Playwright 浏览器内核，请运行 pnpm exec playwright install chromium');
    }
    throw new Error(`PDF 渲染失败：${message.slice(0, 200)}`);
  } finally {
    if (browser) await browser.close().catch(() => undefined);
  }
}
