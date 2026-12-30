// 性能测试用例 / 第三方结果导入（纯函数，不执行外部脚本）。
// 支持：JMeter .jmx / k6 .js / Locust .py / HAR .har / 言智标准 JSON·YAML；
// 结果：JMeter .jtl(CSV) / k6 summary JSON / 言智结果 JSON·CSV。
import { randomUUID } from 'node:crypto';
import { parse as parseYaml } from 'yaml';
import type {
  QaPerformanceCaseFormat,
  QaPerformanceImportResult,
  QaPerformanceResult,
  QaPerformanceResultFormat,
  QaPerformanceStep,
  QaPerformanceTestCase,
  QaPerformanceThresholds,
} from '@yan-zhi/shared';

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const SECRET_KEY = /(token|secret|password|passwd|api[-_]?key|authorization|cookie|signature|credential)/i;

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  text: string;
  children: XmlNode[];
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** 极简无依赖 XML 树解析：只处理 JMX 需要的元素与属性。 */
function parseXmlTree(xml: string): XmlNode | null {
  const cleaned = xml.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const token = /<\/?([A-Za-z_][\w:.-]*)([^>]*?)(\/?)>|([^<]+)/g;
  const root: XmlNode = { tag: '#root', attrs: {}, text: '', children: [] };
  const stack: XmlNode[] = [root];
  let match: RegExpExecArray | null;
  while ((match = token.exec(cleaned)) !== null) {
    const [full, tag, attrPart, selfClose, textPart] = match;
    if (textPart !== undefined) {
      const current = stack[stack.length - 1];
      if (current) current.text += decodeXmlEntities(textPart);
      continue;
    }
    if (full.startsWith('</')) {
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tag === tag) { stack.length = i; break; }
      }
      continue;
    }
    const attrs: Record<string, string> = {};
    const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"|([A-Za-z_][\w:.-]*)\s*=\s*'([^']*)'/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRe.exec(attrPart || '')) !== null) {
      const key = attrMatch[1] || attrMatch[3];
      const val = attrMatch[2] ?? attrMatch[4] ?? '';
      attrs[key] = decodeXmlEntities(val);
    }
    const node: XmlNode = { tag, attrs, text: '', children: [] };
    stack[stack.length - 1]?.children.push(node);
    if (!selfClose) stack.push(node);
  }
  return root.children[0] || null;
}

function walkXml(node: XmlNode, tag: string, out: XmlNode[] = []): XmlNode[] {
  if (node.tag === tag) out.push(node);
  for (const child of node.children) walkXml(child, tag, out);
  return out;
}

function propOf(node: XmlNode, name: string): string | undefined {
  const props = walkXml(node, 'stringProp');
  const found = props.find((p) => p.attrs.name === name);
  if (found) return found.text.trim();
  const ints = walkXml(node, 'intProp').find((p) => p.attrs.name === name);
  if (ints) return ints.text.trim();
  const longs = walkXml(node, 'longProp').find((p) => p.attrs.name === name);
  if (longs) return longs.text.trim();
  const bools = walkXml(node, 'boolProp').find((p) => p.attrs.name === name);
  return bools ? bools.text.trim() : undefined;
}

function boolPropOf(node: XmlNode, name: string): boolean {
  return walkXml(node, 'boolProp').some((p) => p.attrs.name === name && p.text.trim() === 'true');
}

function redactText(text: string): string {
  return text.replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1***')
    .replace(/("(?:token|secret|password|passwd|api[-_]?key|authorization)"\s*:\s*)"[^"]*"/gi, '$1"***"')
    .replace(/((?:token|secret|password|passwd|api[-_]?key)\s*[=:]\s*)[^\s&;"',}]+/gi, '$1***');
}

function redactHeaders(headers?: Record<string, string>): Record<string, string> | undefined {
  if (!headers || !Object.keys(headers).length) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    out[key] = SECRET_KEY.test(key) ? '***' : redactText(value);
  }
  return out;
}

function positiveNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

function normalizeThresholds(raw: unknown): QaPerformanceThresholds | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const item = raw as Record<string, unknown>;
  const out: QaPerformanceThresholds = {};
  if (Number.isFinite(Number(item.p95Ms)) && Number(item.p95Ms) > 0) out.p95Ms = Number(item.p95Ms);
  if (Number.isFinite(Number(item.errorRatePct)) && Number(item.errorRatePct) >= 0) out.errorRatePct = Number(item.errorRatePct);
  if (Number.isFinite(Number(item.minRps)) && Number(item.minRps) > 0) out.minRps = Number(item.minRps);
  return Object.keys(out).length ? out : undefined;
}

function makeCase(init: Partial<QaPerformanceTestCase> & { name: string; steps: QaPerformanceStep[] }): QaPerformanceTestCase {
  return {
    id: `qa_case_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    source: 'imported',
    concurrency: positiveNumber(init.concurrency, 10, 1, 200),
    rampUpSec: positiveNumber(init.rampUpSec, 0, 0, 60),
    durationSec: positiveNumber(init.durationSec, 10, 1, 300),
    ...(init.timeoutMs !== undefined ? { timeoutMs: positiveNumber(init.timeoutMs, 10000, 100, 60000) } : {}),
    ...(init.format ? { format: init.format } : {}),
    ...(init.description ? { description: redactText(init.description) } : {}),
    ...(init.thresholds ? { thresholds: init.thresholds } : {}),
    name: redactText(init.name).slice(0, 120),
    steps: init.steps.map((s) => ({
      name: redactText(s.name).slice(0, 120),
      method: String(s.method || 'GET').toUpperCase(),
      url: redactText(s.url),
      ...(s.headers ? { headers: redactHeaders(s.headers) } : {}),
      ...(s.body ? { body: redactText(s.body).slice(0, 8000) } : {}),
    })),
    warnings: init.warnings || [],
    createdAt: Date.now(),
  };
}

function parseJmx(text: string): QaPerformanceTestCase {
  const root = parseXmlTree(text);
  if (!root) throw new Error('JMX 不是合法 XML');
  const warnings: string[] = [];
  const groups = walkXml(root, 'ThreadGroup');
  const main = groups[0];
  if (!main) throw new Error('JMX 中未找到 ThreadGroup');
  const concurrency = positiveNumber(propOf(main, 'ThreadGroup.num_threads'), 1, 1, 200);
  const rampUpSec = positiveNumber(propOf(main, 'ThreadGroup.ramp_time'), 0, 0, 60);
  const durationSec = boolPropOf(main, 'ThreadGroup.scheduler')
    ? positiveNumber(propOf(main, 'ThreadGroup.duration'), 10, 1, 300)
    : 10;
  if (!boolPropOf(main, 'ThreadGroup.scheduler')) warnings.push('JMX 未启用 scheduler，持续时间按默认 10 秒导入，请在面板确认');

  const steps: QaPerformanceStep[] = [];
  // JMeter 的采样器是线程组同级 hashTree 的子节点，不在 ThreadGroup 元素内部
  for (const sampler of walkXml(root, 'HTTPSamplerProxy')) {
    const domain = propOf(sampler, 'HTTPSampler.domain') || '';
    const port = propOf(sampler, 'HTTPSampler.port');
    const protocol = propOf(sampler, 'HTTPSampler.protocol') || 'http';
    const path = propOf(sampler, 'HTTPSampler.path') || '/';
    const host = domain ? `${protocol}://${domain}${port && port !== '80' && port !== '443' ? `:${port}` : ''}` : '{{baseUrl}}';
    const url = `${host.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
    const name = sampler.attrs.testname || path;
    // JMeter 参数：GET 用 Arguments；POST bodyRaw 用 postbody 参数
    let body: string | undefined;
    if (boolPropOf(sampler, 'HTTPSampler.postBodyRaw')) {
      body = propOf(sampler, 'Argument.value');
    } else {
      const args = walkXml(sampler, 'elementProp').find((e) => e.attrs.name === 'Arguments');
      const entries = args ? walkXml(args, 'elementProp') : [];
      const pairs = entries
        .map((e) => [propOf(e, 'Argument.name'), propOf(e, 'Argument.value')] as const)
        .filter((p): p is readonly [string, string] => !!p[0]);
      if (pairs.length && /^(POST|PUT|PATCH)$/.test(propOf(sampler, 'HTTPSampler.method') || 'GET')) {
        body = pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v || '')}`).join('&');
      }
    }
    const headers: Record<string, string> = {};
    for (const headerNode of walkXml(sampler, 'elementProp').filter((e) => e.attrs.name === 'HeaderManager.headers')) {
      for (const hv of walkXml(headerNode, 'elementProp')) {
        const k = propOf(hv, 'Header.name');
        const v = propOf(hv, 'Header.value');
        if (k) headers[k] = v || '';
      }
    }
    steps.push({
      name,
      method: propOf(sampler, 'HTTPSampler.method') || 'GET',
      url,
      ...(Object.keys(headers).length ? { headers } : {}),
      ...(body ? { body } : {}),
    });
  }
  if (!steps.length) throw new Error('JMX 中未找到 HTTPSamplerProxy，当前仅支持 HTTP 采样器');
  if (walkXml(root, 'JSR223PreProcessor').length || walkXml(root, 'BeanShellPreProcessor').length) {
    warnings.push('JMX 含前置脚本处理器，静态导入不会执行脚本逻辑');
  }
  if (groups.length > 1) warnings.push(`JMX 含 ${groups.length} 个线程组，已按首个线程组参数导入`);
  return makeCase({ name: root.attrs.testname || '导入的 JMeter 用例', format: 'jmx', concurrency, rampUpSec, durationSec, steps, warnings });
}

function parseK6(text: string): QaPerformanceTestCase {
  const warnings: string[] = [];
  const num = (re: RegExp, fallback: number): number => {
    const m = re.exec(text);
    return m ? positiveNumber(m[1], fallback, 1, 200) : fallback;
  };
  const concurrency = num(/\bv us\s*[:=]\s*(\d+)/, 0) || num(/\bvus\s*[:=]\s*(\d+)/, 10);
  const durMatch = /duration\s*:\s*['"]([^'"]+)['"]/.exec(text);
  const durationSec = durMatch ? positiveNumber(parseDurationSec(durMatch[1]), 10, 1, 300) : 10;
  const rampMatch = /rampUp(?:Time)?\s*:\s*['"]([^'"]+)['"]/.exec(text);
  const rampUpSec = rampMatch ? positiveNumber(parseDurationSec(rampMatch[1]), 0, 0, 60) : 0;
  const steps: QaPerformanceStep[] = [];
  const requestRe = /http\.(get|post|put|patch|del|request)\s*\(\s*(?:['"`]([A-Z]+)['"`]\s*,\s*)?['"`](https?:\/\/[^'"`]+|https?:\/\/[^'"`]+)['"`]/gi;
  let m: RegExpExecArray | null;
  while ((m = requestRe.exec(text)) !== null) {
    const method = (m[2] || (m[1] === 'del' ? 'DELETE' : m[1])).toUpperCase();
    steps.push({ name: `${method} ${m[3]}`, method, url: m[3] });
  }
  if (!steps.length) throw new Error('k6 脚本中未找到 http.get/post/request 的 HTTP(S) URL');
  const thresholds: QaPerformanceThresholds = {};
  const p95 = /p\(95\)\s*<\s*(\d+)/.exec(text);
  if (p95) thresholds.p95Ms = Number(p95[1]);
  const err = /http_req_failed[\s\S]{0,120}?rate\s*<\s*([\d.]+)/.exec(text);
  if (err) thresholds.errorRatePct = Number(err[1]) * 100;
  warnings.push('k6 脚本仅做静态解析：自定义指标、check/sleep、动态 URL 与前置逻辑不会执行');
  if (!durMatch) warnings.push('未解析到 options.duration，持续时间按默认 10 秒导入');
  return makeCase({
    name: '导入的 k6 用例',
    format: 'k6',
    concurrency,
    rampUpSec,
    durationSec,
    thresholds: Object.keys(thresholds).length ? thresholds : undefined,
    steps,
    warnings,
  });
}

function parseDurationSec(raw: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/i.exec(raw.trim());
  if (!m) return NaN;
  const n = Number(m[1]);
  const unit = (m[2] || 's').toLowerCase();
  if (unit === 'ms') return n / 1000;
  if (unit === 'm') return n * 60;
  if (unit === 'h') return n * 3600;
  return n;
}

function parseLocust(text: string): QaPerformanceTestCase {
  const warnings: string[] = [];
  const hostMatch = /host\s*=\s*['"`](https?:\/\/[^'"`]+)['"`]/.exec(text);
  const steps: QaPerformanceStep[] = [];
  const clientRe = /client\.(get|post|put|patch|delete)\s*\(\s*['"`]([^'"`]+)['"`]/gi;
  let m: RegExpExecArray | null;
  while ((m = clientRe.exec(text)) !== null) {
    const path = m[2];
    const url = /^https?:\/\//i.test(path) ? path : hostMatch ? `${hostMatch[1].replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}` : '{{baseUrl}}';
    steps.push({ name: `${m[1].toUpperCase()} ${path}`, method: m[1].toUpperCase(), url });
  }
  if (!steps.length) throw new Error('Locust 脚本中未找到 client.get/post 等 HTTP 调用');
  const usersMatch = /(?:--users|CONCURRENCY|concurrency|num_users)\s*[=:]?\s*(\d+)/i.exec(text);
  const concurrency = positiveNumber(usersMatch?.[1], 10, 1, 200);
  warnings.push('Locust 脚本仅做静态解析：wait_time、任务权重与自定义客户端逻辑不会执行');
  if (!hostMatch) warnings.push('未解析到 host，URL 以 {{baseUrl}} 占位，请在面板替换');
  return makeCase({ name: '导入的 Locust 用例', format: 'locust', concurrency, durationSec: 10, steps, warnings });
}

function parseHar(text: string): QaPerformanceTestCase {
  const doc = JSON.parse(text) as { log?: { entries?: Array<{ request?: Record<string, unknown> }> } };
  const entries = doc.log?.entries || [];
  const steps: QaPerformanceStep[] = [];
  for (const entry of entries.slice(0, 100)) {
    const req = entry.request || {};
    const url = String(req.url || '');
    if (!/^https?:\/\//i.test(url)) continue;
    const headersRaw = Array.isArray(req.headers) ? req.headers : [];
    const headers: Record<string, string> = {};
    for (const h of headersRaw) {
      if (h && typeof h === 'object' && typeof h.name === 'string') headers[h.name] = String(h.value ?? '');
    }
    const postData = req.postData && typeof req.postData === 'object'
      ? String((req.postData as Record<string, unknown>).text || '')
      : '';
    steps.push({
      name: `${String(req.method || 'GET')} ${url}`,
      method: String(req.method || 'GET').toUpperCase(),
      url,
      ...(Object.keys(headers).length ? { headers } : {}),
      ...(postData ? { body: postData } : {}),
    });
  }
  if (!steps.length) throw new Error('HAR 中未找到有效的 HTTP(S) 请求');
  return makeCase({
    name: '导入的 HAR 用例',
    format: 'har',
    concurrency: 10,
    durationSec: 10,
    steps,
    warnings: ['HAR 只记录单次请求，并发与持续时间采用默认值 10 / 10，请按实际方案确认'],
  });
}

function parseStructuredCase(text: string, format: 'json' | 'yaml'): QaPerformanceTestCase {
  let doc: unknown;
  try {
    doc = format === 'json' ? JSON.parse(text) : parseYaml(text);
  } catch (error) {
    throw new Error(`用例文档解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('用例文档顶层必须是对象');
  const obj = doc as Record<string, unknown>;
  const load = (obj.load && typeof obj.load === 'object' ? obj.load : obj) as Record<string, unknown>;
  const rawSteps = Array.isArray(obj.steps) ? obj.steps : Array.isArray(obj.requests) ? obj.requests : [];
  const steps: QaPerformanceStep[] = [];
  for (const item of rawSteps.slice(0, 100)) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const url = String(s.url || '');
    if (!/^https?:\/\//i.test(url)) continue;
    const headers = s.headers && typeof s.headers === 'object' && !Array.isArray(s.headers)
      ? Object.fromEntries(Object.entries(s.headers as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
      : undefined;
    steps.push({
      name: String(s.name || `${String(s.method || 'GET').toUpperCase()} ${url}`),
      method: String(s.method || 'GET').toUpperCase(),
      url,
      ...(headers ? { headers } : {}),
      ...(s.body !== undefined ? { body: String(s.body) } : {}),
    });
  }
  if (!steps.length) throw new Error('用例中没有 steps/requests，或缺少有效的 http(s) URL');
  return makeCase({
    name: String(obj.name || '导入的性能用例'),
    format,
    description: typeof obj.description === 'string' ? obj.description : undefined,
    concurrency: positiveNumber(load.concurrency, 10, 1, 200),
    rampUpSec: positiveNumber(load.rampUpSec, 0, 0, 60),
    durationSec: positiveNumber(load.durationSec, 10, 1, 300),
    timeoutMs: load.timeoutMs !== undefined ? positiveNumber(load.timeoutMs, 10000, 100, 60000) : undefined,
    thresholds: normalizeThresholds(obj.thresholds),
    steps,
    warnings: [],
  });
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

function makeResultId(): string {
  return `qa_perf_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function buildResultFromSamples(input: {
  url: string;
  method: string;
  concurrency: number;
  durationMs: number;
  rampUpMs: number;
  startedAt: number;
  samples: Array<{ latencyMs: number; ok: boolean; bytes: number; error?: string }>;
}): QaPerformanceResult {
  const sorted = input.samples.map((s) => s.latencyMs).sort((a, b) => a - b);
  const errors = new Map<string, number>();
  let success = 0;
  let bytesReceived = 0;
  for (const s of input.samples) {
    bytesReceived += s.bytes;
    if (s.ok) success += 1;
    else {
      const key = s.error || 'unknown error';
      errors.set(key, (errors.get(key) || 0) + 1);
    }
  }
  const total = input.samples.length;
  const elapsedSeconds = Math.max(0.001, input.durationMs / 1000);
  return {
    id: makeResultId(),
    url: redactText(input.url),
    method: input.method,
    concurrency: input.concurrency,
    durationMs: input.durationMs,
    rampUpMs: input.rampUpMs,
    startedAt: input.startedAt,
    finishedAt: input.startedAt + input.durationMs,
    totalRequests: total,
    successRequests: success,
    errorRequests: total - success,
    bytesReceived,
    requestsPerSecond: Number((total / elapsedSeconds).toFixed(2)),
    minMs: sorted[0] || 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted[sorted.length - 1] || 0,
    avgMs: sorted.length
      ? Number((sorted.reduce((sum, value) => sum + value, 0) / sorted.length).toFixed(2))
      : 0,
    errors: Array.from(errors.entries()).sort((a, b) => b[1] - a[1]).slice(0, 20)
      .map(([message, count]) => ({ message: redactText(message), count })),
  };
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quote && line[i + 1] === '"') { cur += '"'; i += 1; }
      else quote = !quote;
    } else if (ch === ',' && !quote) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function parseJtlCsv(text: string): QaPerformanceResult {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 200_000);
  if (lines.length < 2) throw new Error('JTL 文件没有样本行');
  const headers = splitCsv(lines[0]);
  const col = (name: string) => headers.findIndex((h) => h.toLowerCase() === name.toLowerCase());
  const iElapsed = col('elapsed') >= 0 ? col('elapsed') : col('time_ms');
  const iCode = col('responseCode');
  const iSuccess = col('success');
  const iBytes = col('bytes') >= 0 ? col('bytes') : col('responseBytes');
  const iStamp = col('timeStamp');
  const iUrl = col('URL') >= 0 ? col('URL') : col('url');
  if (iElapsed < 0) throw new Error('JTL 缺少 elapsed / time_ms 列');
  const samples: Array<{ latencyMs: number; ok: boolean; bytes: number; error?: string }> = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsv(line);
    const latencyMs = Number(cells[iElapsed]);
    if (!Number.isFinite(latencyMs) || latencyMs < 0) continue;
    const code = iCode >= 0 ? cells[iCode] : '';
    const ok = iSuccess >= 0 ? /^true$/i.test(cells[iSuccess] || '') : /^2\d\d|^3\d\d$/.test(code);
    samples.push({
      latencyMs,
      ok,
      bytes: iBytes >= 0 ? Number(cells[iBytes]) || 0 : 0,
      ...(ok ? {} : { error: code ? `HTTP ${code}` : 'failed' }),
    });
  }
  if (!samples.length) throw new Error('JTL 中没有可用的样本行');
  const firstStamp = iStamp >= 0 ? Number(cellsOf(lines[1], iStamp)) : NaN;
  const lastStamp = iStamp >= 0 ? Number(cellsOf(lines[lines.length - 1], iStamp)) : NaN;
  const durationMs = Number.isFinite(firstStamp) && Number.isFinite(lastStamp) && lastStamp > firstStamp
    ? lastStamp - firstStamp
    : samples.reduce((sum, s) => sum + s.latencyMs, 0);
  return buildResultFromSamples({
    url: iUrl >= 0 ? cellsOf(lines[1], iUrl) : '导入的 JMeter 结果（URL 未记录）',
    method: 'IMPORTED',
    concurrency: 0,
    durationMs: Math.max(1000, durationMs),
    rampUpMs: 0,
    startedAt: Number.isFinite(firstStamp) ? firstStamp : Date.now() - durationMs,
    samples,
  });
}

function cellsOf(line: string, index: number): string {
  return splitCsv(line)[index] || '';
}

function parseK6Summary(text: string): QaPerformanceResult {
  const doc = JSON.parse(text) as Record<string, any>;
  const metrics = doc?.metrics || doc?.data?.metrics;
  if (!metrics) throw new Error('k6 结果 JSON 缺少 metrics 字段');
  const dur = metrics.http_req_duration?.values || {};
  const reqs = metrics.http_reqs?.values || {};
  const failed = metrics.http_req_failed?.values || {};
  const total = Number(reqs.count);
  if (!Number.isFinite(total) || total <= 0) throw new Error('k6 结果缺少 http_reqs.count');
  const failRate = Number(failed.rate);
  const errorRequests = Number.isFinite(failRate) ? Math.round(total * failRate) : 0;
  const durationSec = Number(doc?.metrics?.iterations?.values?.['rate']) > 0
    ? total / Number(doc.metrics.iterations.values.rate)
    : 10;
  const errors: Array<{ message: string; count: number }> = errorRequests > 0
    ? [{ message: 'k6 http_req_failed（原始结果未给错误类型分布）', count: errorRequests }]
    : [];
  return {
    id: makeResultId(),
    url: '导入的 k6 结果',
    method: 'IMPORTED',
    concurrency: Number(doc?.options?.vus) || 0,
    durationMs: Math.round(durationSec * 1000),
    rampUpMs: 0,
    startedAt: Date.now() - Math.round(durationSec * 1000),
    finishedAt: Date.now(),
    totalRequests: total,
    successRequests: total - errorRequests,
    errorRequests,
    bytesReceived: Number(metrics.data_sent?.values?.sum || 0) + Number(metrics.data_received?.values?.sum || 0),
    requestsPerSecond: Number((Number(reqs.rate) || total / durationSec).toFixed(2)),
    minMs: Number(dur.min) || 0,
    p50Ms: Number(dur['p(50)'] ?? dur.med) || 0,
    p95Ms: Number(dur['p(95)']) || 0,
    p99Ms: Number(dur['p(99)']) || 0,
    maxMs: Number(dur.max) || 0,
    ...(Number.isFinite(Number(dur.avg)) ? { avgMs: Number(dur.avg) } : {}),
    errors,
  };
}

export function detectImportFormat(text: string, filename?: string): QaPerformanceCaseFormat | QaPerformanceResultFormat | null {
  const name = String(filename || '').toLowerCase();
  const trimmed = text.trim();
  if (/\.jmx$/.test(name) || /<jmeterTestPlan[\s>]/i.test(trimmed)) return 'jmx';
  if (/\.jtl$/.test(name) || (/^\s*timeStamp\s*,/i.test(trimmed) && trimmed.includes('elapsed'))) return 'jtl';
  if (/\.har$/.test(name) || (trimmed.startsWith('{') && /"log"\s*:\s*\{[^]*"entries"/.test(trimmed))) return 'har';
  if (/k6.*summary|"http_req_duration"/.test(trimmed) && trimmed.startsWith('{')) return 'k6-json';
  if (/\.py$/.test(name) || /\bfrom\s+locust\b|\bHttpUser\b/.test(trimmed)) return 'locust';
  if (/\.js$/.test(name) || /\bfrom\s+['"]k6['"]\b|\bhttp\.(get|post|request)\s*\(/.test(trimmed)) return 'k6';
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const doc = JSON.parse(trimmed);
      if (Array.isArray(doc) || Array.isArray(doc?.runs) || typeof doc?.totalRequests === 'number') return 'json';
      if (doc?.steps || doc?.requests || doc?.load) return 'json';
    } catch { /* fallthrough */ }
  }
  if (/\.ya?ml$/.test(name) || (trimmed.startsWith('---') || (trimmed.includes('\n') && /^[a-z_]+:\s*$/im.test(trimmed)))) return 'yaml';
  if (/^\s*method\s*,?\s*url\s*,/i.test(trimmed) || /^\s*URL\s*,.*elapsed/i.test(trimmed)) return 'csv';
  return null;
}

/** 统一导入入口：自动识别用例与第三方结果，返回结构化对象与不支持项警告。 */
export function importPerformanceArtifact(text: string, filename?: string, hint?: string): QaPerformanceImportResult {
  const safeText = String(text || '');
  if (Buffer.byteLength(safeText, 'utf8') > MAX_IMPORT_BYTES) throw new Error('导入文件超过 2MB 上限');
  if (!safeText.trim()) throw new Error('导入内容为空');
  const detected = (hint && hint !== 'auto' ? hint : detectImportFormat(safeText, filename)) || detectImportFormat(safeText, filename);
  if (!detected) throw new Error('无法识别格式，支持 JMX / k6 JS / Locust PY / HAR / JTL / k6 JSON / 言智 JSON·YAML');

  if (detected === 'jmx') return { kind: 'case', format: 'jmx', case: parseJmx(safeText), warnings: [] };
  if (detected === 'k6') return { kind: 'case', format: 'k6', case: parseK6(safeText), warnings: [] };
  if (detected === 'locust') return { kind: 'case', format: 'locust', case: parseLocust(safeText), warnings: [] };
  if (detected === 'har') return { kind: 'case', format: 'har', case: parseHar(safeText), warnings: [] };
  if (detected === 'json' || detected === 'yaml') {
    // 结果 JSON 与用例 JSON 都可能写成 .json，按字段分流
    if (detected === 'json') {
      const doc = JSON.parse(safeText);
      const list = Array.isArray(doc)
        ? doc
        : doc && typeof doc === 'object' && typeof doc.totalRequests === 'number'
          ? (Array.isArray(doc.runs) ? doc.runs : [doc])
          : null;
      if (list && list.length && list.every((item: unknown) => item && typeof item === 'object' && typeof (item as QaPerformanceResult).totalRequests === 'number')) {
        return {
          kind: 'result', format: 'json',
          result: list[0] as QaPerformanceResult,
          results: list as QaPerformanceResult[],
          warnings: ['导入的是既有性能结果，报告中的环境/并发口径以来源数据为准'],
        };
      }
    }
    const parsed = parseStructuredCase(safeText, detected);
    return { kind: 'case', format: detected, case: parsed, warnings: parsed.warnings };
  }
  if (detected === 'jtl') {
    return { kind: 'result', format: 'jtl', result: parseJtlCsv(safeText), warnings: ['JMeter JTL 只含响应耗时，CPU/内存等资源指标未提供'] };
  }
  if (detected === 'k6-json') {
    return { kind: 'result', format: 'k6-json', result: parseK6Summary(safeText), warnings: ['k6 summary JSON 只含汇总分位数，未提供错误类型细目与资源指标'] };
  }
  if (detected === 'csv') {
    return { kind: 'result', format: 'csv', result: parseJtlCsv(safeText), warnings: ['CSV 按 JMeter JTL 列口径解析'] };
  }
  throw new Error(`暂不支持的格式：${detected}`);
}
