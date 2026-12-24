// JWT 伪造验证：离线检查弱算法/弱密钥，并在授权接口上验证签名是否真的被校验。
// 只发送 GET 并修改探测用 claim，不替换业务关键字段、不访问写接口。
import { createHmac, timingSafeEqual } from 'node:crypto';
import { httpRequest } from './scan/http.js';
import { normalizeCredential } from './scan/api/matrix.js';
import { inspectJwt } from './crypto.js';
import type { Finding, ToolOutput } from '../sec-lab-types.js';

const WEAK_SECRETS = [
  'secret', 'changeme', 'password', '123456', '12345678', 'qwerty',
  'jwt-secret', 'jwt_secret', 'your-256-bit-secret', 'supersecret',
  'secretkey', 'token-secret', 'app-secret', 'mysecret', 'test', 'dev',
  'development', 'admin', 'default', 'yanzhi',
];

interface ParsedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signature: string;
  signingInput: string;
}

export interface JwtVerifyOptions {
  targets: string[];
  token: string;
  /** 原始凭证写法：Bearer / Cookie / Name: value；用于保留 Cookie 等其它头 */
  credential?: string;
  timeoutMs?: number;
}

function decodePart(part: string): Record<string, unknown> {
  const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('JWT 段不是 JSON 对象');
  return value as Record<string, unknown>;
}

function parseJwt(token: string): ParsedJwt {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3) throw new Error('不是标准三段式 JWT');
  const header = decodePart(parts[0]);
  const payload = decodePart(parts[1]);
  return {
    header,
    payload,
    signature: parts[2],
    signingInput: `${parts[0]}.${parts[1]}`,
  };
}

function encodeJson(value: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function hmacAlgorithm(alg: string): 'sha256' | 'sha384' | 'sha512' | null {
  if (/^HS256$/i.test(alg)) return 'sha256';
  if (/^HS384$/i.test(alg)) return 'sha384';
  if (/^HS512$/i.test(alg)) return 'sha512';
  return null;
}

function signHmac(input: string, secret: string, alg: string): string | null {
  const hash = hmacAlgorithm(alg);
  if (!hash) return null;
  return createHmac(hash, secret).update(input).digest('base64url');
}

function signatureEquals(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function open(status: number): boolean {
  return status >= 200 && status < 300;
}

function originalHeaders(token: string, credential?: string): Record<string, string> {
  const normalized = normalizeCredential(credential) || {};
  if (Object.values(normalized).some((value) => value.includes(token))) return { ...normalized };
  return { ...normalized, Authorization: `Bearer ${token}` };
}

function replaceToken(base: Record<string, string>, original: string, next: string): Record<string, string> {
  const out: Record<string, string> = {};
  let replaced = false;
  for (const [key, value] of Object.entries(base)) {
    if (value.includes(original)) {
      out[key] = value.split(original).join(next);
      replaced = true;
    } else {
      out[key] = value;
    }
  }
  if (!replaced) out.Authorization = `Bearer ${next}`;
  return out;
}

export async function verifyJwtForgery(options: JwtVerifyOptions): Promise<ToolOutput> {
  const token = String(options.token || '').trim();
  if (!token) throw new Error('缺少 JWT token');
  const parsed = parseJwt(token);
  const alg = String(parsed.header.alg || '');
  const findings: Finding[] = [];

  try {
    findings.push(...inspectJwt(token).findings);
  } catch {
    // parseJwt 已做过结构校验，这里只忽略 inspectJwt 的展示层差异
  }

  const weakSecretHit = (() => {
    const hash = hmacAlgorithm(alg);
    if (!hash || !parsed.signature) return null;
    return WEAK_SECRETS.find((candidate) => {
      const expected = signHmac(parsed.signingInput, candidate, alg);
      return expected !== null && signatureEquals(expected, parsed.signature);
    }) || null;
  })();

  if (weakSecretHit) {
    findings.push({
      title: 'JWT 使用常见弱密钥签名',
      severity: 'high',
      detail: `当前 ${alg} 令牌命中内置弱密钥字典；攻击者可在离线环境复算出有效签名。报告不会回显密钥原文。`,
      remediation: '立即轮换为至少 32 字节随机密钥，检查历史令牌是否已泄露；优先使用非对称签名并固定算法白名单。',
      evidence: `alg=${alg}，签名与内置弱密钥样本匹配`,
    });
  }

  const targets = [...new Set(options.targets.map((item) => String(item || '').trim()).filter(Boolean))].slice(0, 4);
  const timeoutMs = Math.max(500, Math.min(options.timeoutMs ?? 5000, 15_000));
  const headers = originalHeaders(token, options.credential);
  const payloadMarker = { ...parsed.payload, yz_probe: 'jwt-forgery-check' };
  const noneToken = `${encodeJson({ ...parsed.header, alg: 'none' })}.${encodeJson(payloadMarker)}.`;
  const originalHeaderPart = parsed.signingInput.split('.')[0];
  const tamperedToken = `${originalHeaderPart}.${encodeJson(payloadMarker)}.${parsed.signature}`;
  const weakForgedToken = weakSecretHit
    ? (() => {
        const input = `${encodeJson(parsed.header)}.${encodeJson(payloadMarker)}`;
        const sig = signHmac(input, weakSecretHit, alg);
        return sig ? `${input}.${sig}` : null;
      })()
    : null;
  const testedTargets: Array<Record<string, unknown>> = [];

  for (const target of targets) {
    const original = await httpRequest(target, { headers, timeoutMs });
    if (!open(original.status)) {
      testedTargets.push({ target, originalStatus: original.status, tested: false, reason: '原始令牌未获得 2xx 响应' });
      continue;
    }
    const anonymous = await httpRequest(target, { timeoutMs });
    if (anonymous.status !== 401 && anonymous.status !== 403) {
      testedTargets.push({
        target,
        originalStatus: original.status,
        anonymousStatus: anonymous.status,
        tested: false,
        reason: '匿名请求未被拒绝，不能归因于 JWT 校验缺陷',
      });
      continue;
    }

    const none = await httpRequest(target, { headers: replaceToken(headers, token, noneToken), timeoutMs });
    const tampered = await httpRequest(target, { headers: replaceToken(headers, token, tamperedToken), timeoutMs });
    const weakAccepted = weakForgedToken
      ? await httpRequest(target, { headers: replaceToken(headers, token, weakForgedToken), timeoutMs })
      : null;

    if (open(tampered.status)) {
      findings.push({
        title: 'JWT 签名未被校验：篡改 payload 后仍可访问',
        severity: 'critical',
        detail: `受保护接口对原始令牌返回 ${original.status}，匿名返回 ${anonymous.status}，但替换 payload 并保留原签名仍返回 ${tampered.status}。`,
        remediation: '所有业务接口必须校验签名、过期时间与签发者；不要让网关透传未验证的 claims。',
        evidence: `GET ${target}：原始=${original.status}，匿名=${anonymous.status}，篡改=${tampered.status}`,
      });
    }
    if (open(none.status)) {
      findings.push({
        title: 'JWT 接受 alg=none 无签名令牌',
        severity: 'high',
        detail: `受保护接口接受 alg=none 的自构造令牌（HTTP ${none.status}），攻击者可任意修改身份声明。`,
        remediation: '服务端固定期望算法白名单，明确拒绝 alg=none 和空签名。',
        evidence: `GET ${target}：alg=none=${none.status}，匿名=${anonymous.status}`,
      });
    }
    if (weakAccepted && open(weakAccepted.status)) {
      findings.push({
        title: 'JWT 弱密钥可在线伪造有效令牌',
        severity: 'critical',
        detail: `使用命中的常见弱密钥重新签名后，受保护接口仍返回 ${weakAccepted.status}，漏洞已从离线风险升级为可复现伪造。`,
        remediation: '立即轮换签名密钥并使旧令牌失效；禁止默认/示例密钥上线。',
        evidence: `GET ${target}：弱密钥伪造=${weakAccepted.status}，匿名=${anonymous.status}`,
      });
    }
    testedTargets.push({
      target,
      tested: true,
      originalStatus: original.status,
      anonymousStatus: anonymous.status,
      noneStatus: none.status,
      tamperedStatus: tampered.status,
      ...(weakAccepted ? { weakForgedStatus: weakAccepted.status } : {}),
    });
  }

  const unique = new Map<string, Finding>();
  for (const finding of findings) unique.set(`${finding.title}|${finding.evidence || ''}`, finding);
  const finalFindings = [...unique.values()];
  return {
    tool: 'verify_jwt',
    target: targets[0] || '',
    risk: 'intrusive',
    summary: `JWT 验证（alg=${alg || '?'}）：离线/在线确认 ${finalFindings.length} 条风险；` +
      `弱密钥字典${weakSecretHit ? '命中' : '未命中'}；测试受保护接口 ${testedTargets.filter((item) => item.tested).length}/${targets.length} 个。`,
    findings: finalFindings,
    raw: {
      algorithm: alg || null,
      weakSecretMatched: Boolean(weakSecretHit),
      targets: testedTargets,
    },
  };
}
