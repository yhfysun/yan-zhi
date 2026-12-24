// 授权后的主动 Web 验证套件：只在 deep / api 渗透验证且显式确认后执行。
// 覆盖查询参数 SQLi、反射型 XSS、JWT 签名绕过/弱密钥、CORS 凭据暴露与常见开放重定向。
import { httpRequest } from '../http.js';
import { verifySqli, verifyXss } from '../../verify.js';
import { verifyJwtForgery } from '../../jwt-verify.js';
import type { Finding, ToolOutput } from '../../../sec-lab-types.js';

export interface ActiveWebChecksOptions {
  target: string;
  urls?: string[];
  auth?: string;
  jwt?: string;
  timeoutMs?: number;
  maxParameterUrls?: number;
  isAborted?: () => boolean;
}

function sameHost(candidate: string, base: URL): boolean {
  try {
    const parsed = new URL(candidate, base);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && parsed.host.toLowerCase() === base.host.toLowerCase();
  } catch {
    return false;
  }
}

function normalizeUrl(candidate: string, base: URL): string | null {
  try {
    const parsed = new URL(candidate, base);
    if (!sameHost(parsed.toString(), base)) return null;
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractJwt(raw: string | undefined): string | undefined {
  const value = String(raw || '').trim();
  if (!value) return undefined;
  const bearer = /(?:Bearer\s+)([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)/i.exec(value);
  if (bearer) return bearer[1];
  if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(value)) return value;
  return undefined;
}

function withParam(url: string, name: string, value: string): string {
  const next = new URL(url);
  next.searchParams.set(name, value);
  return next.toString();
}

function dedupeFindings(findings: Finding[]): Finding[] {
  const map = new Map<string, Finding>();
  for (const finding of findings) {
    map.set(`${finding.title}|${finding.evidence || ''}`, finding);
  }
  return [...map.values()];
}

export async function runActiveWebChecks(options: ActiveWebChecksOptions): Promise<ToolOutput> {
  let base: URL;
  try {
    base = new URL(options.target);
  } catch {
    throw new Error('主动验证目标 URL 不合法');
  }
  const timeoutMs = Math.max(1000, Math.min(options.timeoutMs ?? 5000, 15_000));
  const maxParameterUrls = Math.max(1, Math.min(options.maxParameterUrls ?? 4, 8));
  const allUrls = [options.target, ...(options.urls || [])]
    .map((item) => normalizeUrl(item, base))
    .filter((item): item is string => Boolean(item));
  const uniqueUrls = [...new Set(allUrls)];
  const parameterUrls = uniqueUrls
    .filter((url) => [...new URL(url).searchParams.keys()].length > 0)
    .slice(0, maxParameterUrls);

  const findings: Finding[] = [];
  const notes: string[] = [];
  let sqlHits = 0;
  let xssHits = 0;
  let jwtHits = 0;

  for (const url of parameterUrls) {
    if (options.isAborted?.()) break;
    try {
      const sql = await verifySqli(url, timeoutMs);
      findings.push(...sql.findings);
      sqlHits += sql.findings.length;
      notes.push(`SQLi ${url}：${sql.findings.length} 条`);
    } catch (error) {
      notes.push(`SQLi ${url}：${error instanceof Error ? error.message : String(error)}`);
    }
    if (options.isAborted?.()) break;
    try {
      const xss = await verifyXss(url, timeoutMs);
      findings.push(...xss.findings);
      xssHits += xss.findings.length;
      notes.push(`XSS ${url}：${xss.findings.length} 条`);
    } catch (error) {
      notes.push(`XSS ${url}：${error instanceof Error ? error.message : String(error)}`);
    }

    // 只对名称明显是跳转目标的参数做一次无跟随 GET，避免对普通参数误投。
    const parsed = new URL(url);
    for (const name of parsed.searchParams.keys()) {
      if (!/^(url|uri|redirect|redirect_uri|redirect_url|next|return|returnurl|continue|callback|target)$/i.test(name)) continue;
      const probe = `https://yanzhi-open-redirect.invalid/${encodeURIComponent(name)}`;
      const res = await httpRequest(withParam(url, name, probe), { timeoutMs, maxBytes: 32_000 });
      const location = res.headers.location || '';
      try {
        const target = location ? new URL(location, url) : null;
        if (res.status >= 300 && res.status < 400 && target?.hostname === 'yanzhi-open-redirect.invalid') {
          findings.push({
            title: `参数 ${name} 疑似开放重定向`,
            severity: 'medium',
            detail: `服务端接受外部域名并返回 ${res.status} Location，未限制到站内白名单。`,
            remediation: '跳转目标使用相对路径或严格域名白名单；禁止直接信任 url/next/return 参数。',
            evidence: `参数 ${name} → Location host=${target.hostname}`,
          });
        }
      } catch {
        // Location 不是合法 URL 时不据此判定
      }
    }
  }

  // CORS：带凭据的任意 Origin 回显是高危配置缺陷。
  try {
    const origin = 'https://yanzhi-cors-probe.invalid';
    const res = await httpRequest(base.toString(), {
      headers: { Origin: origin },
      timeoutMs,
      maxBytes: 32_000,
    });
    const allowOrigin = res.headers['access-control-allow-origin'] || '';
    const allowCredentials = (res.headers['access-control-allow-credentials'] || '').toLowerCase();
    if (allowOrigin === origin && allowCredentials === 'true') {
      findings.push({
        title: 'CORS 反射任意 Origin 且允许携带凭据',
        severity: 'high',
        detail: '服务端把探测 Origin 原样写入 Access-Control-Allow-Origin，并返回 Allow-Credentials: true。任意网站可借浏览器读取已登录用户的数据。',
        remediation: '只允许明确可信的站点白名单，并独立校验 Origin；不要把任意 Origin 与凭据同时放行。',
        evidence: `Origin 回显=${allowOrigin}；allow-credentials=${allowCredentials}`,
      });
    }
  } catch (error) {
    notes.push(`CORS：${error instanceof Error ? error.message : String(error)}`);
  }

  const jwt = String(options.jwt || '').trim() || extractJwt(options.auth);
  if (jwt) {
    try {
      const prioritized = uniqueUrls.filter((url) => (
        url === options.target || /\/(api|v\d|graphql|me|user|profile|account|admin|auth)\b/i.test(new URL(url).pathname)
      ));
      const jwtTargets = [...new Set([...prioritized, ...uniqueUrls])].slice(0, 4);
      const result = await verifyJwtForgery({
        targets: jwtTargets,
        token: jwt,
        credential: options.auth,
        timeoutMs,
      });
      jwtHits = result.findings.length;
      findings.push(...result.findings);
      notes.push(result.summary);
    } catch (error) {
      notes.push(`JWT：${error instanceof Error ? error.message : String(error)}`);
    }
  } else {
    notes.push('JWT：未提供令牌，也没有从凭证中识别到 Bearer JWT');
  }

  const finalFindings = dedupeFindings(findings);
  return {
    tool: 'active_web_checks',
    target: options.target,
    risk: 'intrusive',
    summary: `主动漏洞验证：SQLi 候选 ${parameterUrls.length}，命中 ${sqlHits}；反射型 XSS 命中 ${xssHits}；` +
      `JWT 命中 ${jwtHits}；` +
      `合计 ${finalFindings.length} 条。\n${notes.join('\n')}`,
    findings: finalFindings,
    raw: {
      parameterUrls,
      sqlHits,
      xssHits,
      jwtProvided: Boolean(jwt),
      findings: finalFindings.length,
    },
  };
}
