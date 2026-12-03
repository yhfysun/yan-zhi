import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;

export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const parts = address.split('.').map(Number);
    if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
    return parts[0] === 0
      || parts[0] === 10
      || parts[0] === 127
      || (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127)
      || (parts[0] === 169 && parts[1] === 254)
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168)
      || parts[0] >= 224;
  }
  if (isIP(address) === 6) {
    const normalized = address.toLowerCase();
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(normalized)) return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateAddress(normalized.slice('::ffff:'.length));
    }
  }
  return false;
}

export async function assertSafePublicUrl(raw: string): Promise<URL> {
  const url = new URL(String(raw || ''));
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('仅支持 HTTP/HTTPS 岗位链接');
  if (url.username || url.password) throw new Error('岗位链接不能包含账号密码');
  if (url.port && !['80', '443', ''].includes(url.port)) throw new Error('岗位链接端口不受支持');
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some((item) => isPrivateAddress(item.address))) {
    throw new Error('岗位链接解析到本机或私网地址');
  }
  return url;
}

function decodeEntities(value: string): string {
  return value
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
}

function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, '\n'),
  ).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export async function readPublicJobPage(rawUrl: string): Promise<{
  url: string;
  title: string;
  jdText: string;
  source: string;
}>;
export async function readPublicJobPage(
  rawUrl: string,
  options?: { trustedPublicHosts?: string[] },
): Promise<{
  url: string;
  title: string;
  jdText: string;
  source: string;
}>;
export async function readPublicJobPage(
  rawUrl: string,
  options: { trustedPublicHosts?: string[] } = {},
): Promise<{
  url: string;
  title: string;
  jdText: string;
  source: string;
}> {
  let current = await assertSafePublicUrl(rawUrl);
  const trustedHost = (options.trustedPublicHosts || []).some((host) => current.hostname === host);
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(current, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': 'YanZhi-CareerBot/1.0',
          accept: 'text/html,text/plain;q=0.9',
        },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || redirect === MAX_REDIRECTS) throw new Error('岗位链接重定向过多');
        current = await assertSafePublicUrl(new URL(location, current).toString());
        continue;
      }
      if (!response.ok) throw new Error(`岗位页面读取失败（HTTP ${response.status}）`);
      const contentType = response.headers.get('content-type') || '';
      if (!/text\/html|text\/plain|application\/xhtml/i.test(contentType)) {
        throw new Error('岗位链接不是可读取的网页文本');
      }
      const contentLength = Number(response.headers.get('content-length') || 0);
      if (contentLength > MAX_BYTES) throw new Error('岗位页面过大');
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > MAX_BYTES) throw new Error('岗位页面过大');
      const html = new TextDecoder().decode(buffer);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = decodeEntities(titleMatch?.[1] || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      const jdText = htmlToText(html).slice(0, 30000);
      if (!trustedHost
        && /请先登录|扫码登录|验证码|安全验证|sign in to continue|captcha/i.test(jdText.slice(0, 4000))) {
        throw new Error('岗位页面要求登录或人工验证，请复制 JD 正文后导入');
      }
      if (jdText.length < 80) throw new Error('岗位页面正文过短，请粘贴 JD 正文');
      return {
        url: current.toString(),
        title: title || current.hostname,
        jdText,
        source: current.hostname,
      };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('岗位链接重定向过多');
}
