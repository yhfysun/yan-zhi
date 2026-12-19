// 在线漏洞情报联邦（sec-lab P1，2026-12-19）。
//
// ★ 与 intel.ts 的关系：intel.ts 是**离线快照**（断网兜底），本模块是**在线联邦**——
//   把多路权威源（CISA KEV / OSV / GitHub Advisory / Seebug / 微步）按需聚合去重，
//   每条情报都带来源标签；未配置 key 的源直接跳过并给获取引导，不假装查过。
// ★ 中文官方库的现实：CNVD **无公开 API**（登录看周报 XML、全量接口需邮件申请、页面有验证码/频控），
//   因此不做直爬——提供 cnvd_import 导入用户官方渠道下载/申请到的 XML，合规且稳定。
// ★ fetch 注入 + 错误归因：与 mapping.ts 同一套纪律，单测喂假响应即可。
import type { Finding, ToolOutput } from '../sec-lab-types.js';
import { MappingCallError, type HttpDeps } from './mapping.js';

export type IntelSourceId = 'nvd' | 'kev' | 'osv' | 'ghsa' | 'seebug' | 'threatbook';

export interface IntelSources {
  /** 用户提供的 CNVD 导入条目（cnvd_import 维护） */
  cnvdEntries?: CnvdEntry[];
}

export interface IntelKeys {
  ghsa?: { token?: string };
  seebug?: { token?: string };
  threatbook?: { apikey?: string };
}

/** 归一化情报行 */
export interface IntelRow {
  source: IntelSourceId | 'cnvd-import';
  id: string;            // CVE-xxxx / GHSA-xxxx / SSVxxxx / CNVD-xxxx
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  cvss?: number;
  kev?: boolean;         // 在野利用（KEV 命中）
  fixedVersion?: string;
  refs: string[];
  detail: string;
}

const UA = 'yan-zhi-sec-lab/1.0 (intel lookup)';
const KEV_URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
const OSV_URL = 'https://api.osv.dev/v1';
const GHSA_URL = 'https://api.github.com/advisories';
const SEEBUG_URL = 'https://www.seebug.org/api/user/vulnerability/advanced_search';
const THREATBOOK_URL = 'https://api.threatbook.cn/v3/vdb/vul_by_cve';
const CNVD_GUIDE = 'CNVD 官方入口：https://www.cnvd.org.cn（前台注册账号 → 统计查询 → 共享数据 下载每周 XML；全量接口向秘书处 vsupport@cert.org.cn 邮件申请）';

async function getJson(url: string, init: RequestInit, deps: HttpDeps): Promise<any> {
  const fetchImpl = deps.fetch || fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? 15_000);
  try {
    const res = await fetchImpl(url, { ...init, signal: ctl.signal });
    const text = await res.text();
    if (!res.ok) throw new MappingCallError(res.status, text.slice(0, 400));
    return JSON.parse(text);
  } catch (e) {
    if (e instanceof MappingCallError) throw e;
    if ((e as Error)?.name === 'AbortError') throw new MappingCallError(408, 'timeout');
    throw new MappingCallError(0, `network: ${(e as Error).message}`);
  }
}

function sevOf(score: number, fallback: 'info' | 'high' = 'info'): IntelRow['severity'] {
  if (!Number.isFinite(score) || score <= 0) return fallback;
  return score >= 9 ? 'critical' : score >= 7 ? 'high' : score >= 4 ? 'medium' : 'low';
}

// ---------- 各源 ----------

/** CISA KEV：已知被利用目录（结构化 JSON，公开无 key） */
export async function queryKev(query: string, deps: HttpDeps = {}): Promise<IntelRow[]> {
  const q = query.trim().toLowerCase();
  const json = await getJson(KEV_URL, { headers: { 'User-Agent': UA } }, deps);
  const list = Array.isArray(json?.vulnerabilities) ? json.vulnerabilities : [];
  return list
    .filter((v: any) => (v.cveID || '').toLowerCase().includes(q)
      || (v.vulnerabilityName || '').toLowerCase().includes(q)
      || (v.vendorProject || '').toLowerCase().includes(q)
      || (v.product || '').toLowerCase().includes(q))
    .slice(0, 20)
    .map((v: any) => ({
      source: 'kev' as const, id: v.cveID, title: v.vulnerabilityName || v.cveID,
      severity: 'high' as const, kev: true, fixedVersion: v.requiredAction,
      refs: (v.notes || '').split(',').map((s: string) => s.trim()).filter((s: string) => s.startsWith('http')).slice(0, 3),
      detail: `${v.vendorProject || ''} ${v.product || ''}｜收录 ${v.dateAdded || ''}｜勒索软件在野：${v.knownRansomwareCampaignUse || 'Unknown'}`,
    }));
}

/** OSV：开源包漏洞（按包名+版本 或 按漏洞 id 直查，无 key） */
export async function queryOsv(opts: { query?: string; pkg?: string; ecosystem?: string; version?: string }, deps: HttpDeps = {}): Promise<IntelRow[]> {
  const isCve = /^CVE-\d{4}-\d{3,}$/i.test((opts.query || '').trim());
  let json: any;
  if (isCve) {
    json = await getJson(`${OSV_URL}/vulns/${opts.query!.trim().toUpperCase()}`, { headers: { 'User-Agent': UA } }, deps);
  } else if (opts.pkg) {
    json = await getJson(`${OSV_URL}/query`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({ package: { name: opts.pkg, ecosystem: opts.ecosystem || 'npm' }, version: opts.version || undefined }),
    }, deps);
  } else {
    return [];
  }
  const vulns = isCve ? [json] : (json?.results || []);
  return vulns.filter(Boolean).slice(0, 20).map((v: any) => {
    const sevRaw = (v.database_specific?.severity || v.severity || []).slice?.(-1)[0];
    const cvssScore = Number(v.database_specific?.cvss3_base_score ?? NaN);
    return {
      source: 'osv' as const, id: v.id, title: (v.summary || v.id).slice(0, 160),
      severity: sevOf(Number.isFinite(cvssScore) ? cvssScore : scoreFromSeverityText(sevRaw)),
      fixedVersion: (v.affected || [])[0]?.ranges?.[0]?.events?.find((e: any) => e.fixed)?.fixed,
      refs: (v.references || []).map((r: any) => r.url).filter(Boolean).slice(0, 3),
      detail: `${(v.affected || []).map((a: any) => `${a.package?.ecosystem || ''}:${a.package?.name || ''}`).slice(0, 4).join(', ')}｜${(v.details || '').slice(0, 200)}`,
    };
  });
}

function scoreFromSeverityText(s: unknown): number {
  const t = String(s || '').toUpperCase();
  if (t === 'CRITICAL') return 9.5;
  if (t === 'HIGH' || t === 'MODERATE') return t === 'HIGH' ? 7.5 : 5.5;
  if (t === 'LOW') return 2.5;
  return 0;
}

/** GitHub Advisory（GHSA）：开源组件公告（无 token 每小时 60 次，配 token 更高） */
export async function queryGhsa(query: string, keys: IntelKeys = {}, deps: HttpDeps = {}): Promise<IntelRow[]> {
  const isCve = /^CVE-\d{4}-\d{3,}$/i.test(query.trim());
  const qs = new URLSearchParams(isCve
    ? { cve_id: query.trim().toUpperCase(), per_page: '10' }
    : { keyword: query.trim(), per_page: '10' });
  const headers: Record<string, string> = { 'User-Agent': UA, Accept: 'application/vnd.github+json' };
  if (keys.ghsa?.token) headers.Authorization = `Bearer ${keys.ghsa.token}`;
  const json = await getJson(`${GHSA_URL}?${qs}`, { headers }, deps);
  const list = Array.isArray(json) ? json : (json?.advisories || []);
  return list.slice(0, 10).map((a: any) => ({
    // 有 CVE 就用 CVE 作主键，联邦合并时与 NVD/KEV/OSV 归到同一条
    source: 'ghsa' as const, id: a.cve_id || a.ghsa_id, title: a.summary || a.ghsa_id,
    severity: ({ critical: 'critical', high: 'high', moderate: 'medium', low: 'low' } as Record<string, IntelRow['severity']>)[a.severity] || 'info',
    cvss: Number(a.cvss?.score) || undefined,
    fixedVersion: (a.vulnerabilities || [])[0]?.first_patched_version,
    refs: [(a.html_url || '').startsWith('http') ? a.html_url : `https://github.com/advisories/${a.ghsa_id}`],
    detail: `${(a.vulnerabilities || []).map((v: any) => `${v.package?.ecosystem}:${v.package?.name} ${v.vulnerable_version_range || ''}`)[0] || ''}｜${(a.description || '').slice(0, 200)}`,
  }));
}

/** Seebug（知道创宇）：中文漏洞知识库 + PoC 线索（需 token） */
export async function querySeebug(query: string, keys: IntelKeys = {}, deps: HttpDeps = {}): Promise<IntelRow[]> {
  if (!keys.seebug?.token) return [];
  const qs = new URLSearchParams({ keyword: query });
  const json = await getJson(`${SEEBUG_URL}?${qs}`, {
    headers: { 'X-Auth-Token': keys.seebug.token, 'User-Agent': UA },
  }, deps);
  const list = json?.data || json?.items || json || [];
  return (Array.isArray(list) ? list : []).slice(0, 10).map((v: any) => ({
    source: 'seebug' as const, id: v.ssv_family ? `SSV${v.ssv || ''}` : String(v.ssv || v.id || ''),
    title: (v.title || v.name || v.ssv_family || '').slice(0, 160),
    severity: ({ high: 'high', medium: 'medium', low: 'low' } as Record<string, IntelRow['severity']>)[String(v.rating?.level || v.level || '').toLowerCase()] || 'info',
    cvss: Number(v.cvss?.cvss_base) || undefined,
    refs: [`https://www.seebug.org/vuldb/ssvid-${String(v.ssv || v.id || '').replace(/^SSV/, '')}`],
    detail: `${v.ssv_family || ''}｜${(v.description || v.brief || '').slice(0, 240)}`,
  }));
}

/** 微步在线 X 情报：按 CVE 查中文漏洞详情（已聚合 CNVD 编号，需 apikey） */
export async function queryThreatbook(cve: string, keys: IntelKeys = {}, deps: HttpDeps = {}): Promise<IntelRow[]> {
  if (!keys.threatbook?.apikey || !/^CVE-\d{4}-\d{3,}$/i.test(cve.trim())) return [];
  const qs = new URLSearchParams({ apikey: keys.threatbook.apikey, cve: cve.trim().toUpperCase() });
  const json = await getJson(`${THREATBOOK_URL}?${qs}`, { headers: { 'User-Agent': UA } }, deps);
  if (json?.response_code !== undefined && json.response_code !== 0) {
    throw new MappingCallError(400, `response_code=${json.response_code} ${json.verbose || ''}`);
  }
  const d = json?.data?.[cve.toUpperCase()] || json?.data?.[cve] || json?.data;
  if (!d) return [];
  const v = Array.isArray(d) ? d[0] : d;
  return [{
    source: 'threatbook' as const, id: cve.toUpperCase(),
    title: (v.name || v.title || cve).toString().slice(0, 160),
    severity: (v.score >= 9 || /严重/.test(String(v.level || '')) ? 'critical' : v.score >= 7 || /高/.test(String(v.level || '')) ? 'high' : 'medium') as IntelRow['severity'],
    cvss: Number(v.score || v.cvss_score) || undefined,
    refs: [`https://x.threatbook.com/v5/vulIntelligence`],
    detail: [
      v.cnvd && `CNVD 编号：${v.cnvd}`,
      v.cnnvd && `CNNVD 编号：${v.cnnvd}`,
      v.exp && '存在公开 EXP',
      v.interest && '关注度高',
    ].filter(Boolean).join('｜') + `｜${String(v.description || '').slice(0, 220)}`,
  }];
}

// ---------- CNVD 导入（官方 XML 共享数据解析） ----------

export interface CnvdEntry {
  cnvd: string;
  cve?: string;
  name: string;
  level?: string;        // 超危/高危/中危/低危
  product?: string;
  published?: string;
  desc?: string;
  patch?: string;
  importedAt: number;
}

/**
 * 解析 CNVD 共享数据 XML（每周导出）。
 * 字段名各年版本略有差异（cve/cve_number/cveNumber），做别名兜底；
 * 解析不到关键字段（编号+名称）的条目跳过，不瞎造。
 */
export function parseCnvdXml(xml: string, now = Date.now()): CnvdEntry[] {
  const out: CnvdEntry[] = [];
  const blocks = String(xml || '').match(/<vulnerability[\s\S]*?<\/vulnerability>/gi) || [];
  const tag = (block: string, ...names: string[]): string => {
    for (const n of names) {
      const m = new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`, 'i').exec(block);
      if (m) return m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
    }
    return '';
  };
  for (const b of blocks) {
    const cnvd = tag(b, 'number', 'cnvd_number', 'cnvdId', 'id');
    const name = tag(b, 'title', 'name', 'cnvd_name', 'vulnerability_name');
    if (!cnvd || !name) continue;
    out.push({
      cnvd, name,
      cve: tag(b, 'cve', 'cve_number', 'cveNumber') || undefined,
      level: tag(b, 'cnvd_level', 'level', 'severity') || undefined,
      product: tag(b, 'product', 'products', 'influence_object', 'host') || undefined,
      published: tag(b, 'publication_time', 'published', 'pubtime') || undefined,
      desc: tag(b, 'description', 'desc').slice(0, 400) || undefined,
      patch: tag(b, 'patch', 'formalway', 'solution').slice(0, 300) || undefined,
      importedAt: now,
    });
  }
  return out;
}

export function searchCnvdEntries(entries: CnvdEntry[], query: string, limit = 20): CnvdEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries.slice(-limit).reverse();
  return entries.filter((e) =>
    e.cnvd.toLowerCase().includes(q) || (e.cve || '').toLowerCase().includes(q)
    || e.name.toLowerCase().includes(q) || (e.product || '').toLowerCase().includes(q),
  ).slice(-limit).reverse();
}

// ---------- 联邦聚合入口 ----------

export interface FederateParams {
  query: string;
  sources?: IntelSourceId[];
  pkg?: string;
  ecosystem?: string;
  version?: string;
  nvdLookup?: (q: string) => Promise<ToolOutput>;  // 复用 intel.ts 的 NVD 在线查询
}

const ALL_SOURCES: IntelSourceId[] = ['nvd', 'kev', 'osv', 'ghsa', 'seebug', 'threatbook'];

/**
 * 情报联邦：并发查多源 → 归一 IntelRow → 按 CVE 主键合并 → KEV/在野/修复版本 汇总。
 * 单源失败降级为一行 info 说明，不拖垮整轮。
 */
export async function federateIntel(
  p: FederateParams, keys: IntelKeys = {}, sources?: IntelSources, deps: HttpDeps = {},
): Promise<ToolOutput> {
  const q = String(p.query || '').trim() || (p.pkg ? `${p.pkg}@${p.version || ''}` : '');
  if (!q && !p.pkg) throw new Error('要给 CVE 编号 / 产品关键词，或包名+版本（pkg/ecosystem/version）');
  const chosen = (p.sources && p.sources.length ? p.sources : ALL_SOURCES)
    .filter((s) => ALL_SOURCES.includes(s));

  const jobs: Array<{ id: IntelSourceId; run: () => Promise<IntelRow[]> }> = [];
  for (const s of chosen) {
    if (s === 'nvd' && p.nvdLookup) {
      jobs.push({ id: s, run: async () => {
        const out = await p.nvdLookup!(q);
        // NVD 结果在 raw 里（[{id,score,...}]）
        const rows = Array.isArray(out.raw) ? out.raw : [];
        return rows.map((r: any) => ({
          source: 'nvd' as const, id: r.id, title: r.desc?.slice(0, 120) || r.id,
          severity: sevOf(Number(r.score)), cvss: Number(r.score) || undefined,
          refs: (r.refs || []).slice(0, 2), detail: String(r.desc || '').slice(0, 240),
        }));
      } });
    } else if (s === 'kev') {
      jobs.push({ id: s, run: () => queryKev(q, deps) });
    } else if (s === 'osv') {
      jobs.push({ id: s, run: () => queryOsv({ query: q, pkg: p.pkg, ecosystem: p.ecosystem, version: p.version }, deps) });
    } else if (s === 'ghsa') {
      jobs.push({ id: s, run: () => queryGhsa(q, keys, deps) });
    } else if (s === 'seebug') {
      jobs.push({ id: s, run: () => keys.seebug?.token ? querySeebug(q, keys, deps) : skipWith('seebug') });
    } else if (s === 'threatbook') {
      jobs.push({ id: s, run: () => keys.threatbook?.apikey ? queryThreatbook(q, keys, deps) : skipWith('threatbook') });
    }
  }

  const skipWith = async (which: IntelSourceId): Promise<IntelRow[]> => {
    throw new SkipSourceError(which);
  };

  const settled = await Promise.allSettled(jobs.map((j) => j.run()));
  const rows: IntelRow[] = [];
  const notes: string[] = [];
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') { rows.push(...s.value); return; }
    const e = s.reason;
    const id = jobs[i].id;
    if (e instanceof SkipSourceError) {
      notes.push(`${LABEL[id]}：未配置 Key，跳过（${keyHint(id)}）`);
    } else if (e instanceof MappingCallError) {
      notes.push(`${LABEL[id]}：${intelErrorNote(e)}`);
    } else {
      notes.push(`${LABEL[id]}：网络失败 ${(e as Error).message}`);
    }
  });

  // 本地 CNVD 导入命中（无网络）
  const cnvdHits = sources?.cnvdEntries?.length
    ? searchCnvdEntries(sources.cnvdEntries, q, 8)
      .filter((e) => (e.cve || '').toLowerCase().includes(q.toLowerCase()) || e.cnvd.toLowerCase().includes(q.toLowerCase())
        || e.name.toLowerCase().includes(q.toLowerCase()) || (e.product || '').toLowerCase().includes(q.toLowerCase()))
      .map((e): IntelRow => ({
        source: 'cnvd-import', id: e.cnvd, title: e.name,
        severity: /超危/.test(e.level || '') ? 'critical' : /高/.test(e.level || '') ? 'high' : /中/.test(e.level || '') ? 'medium' : 'low',
        refs: ['https://www.cnvd.org.cn'],
        detail: [e.cve && `关联 ${e.cve}`, e.level, e.product, e.published && `公开 ${e.published}`, e.desc].filter(Boolean).join('｜'),
      }))
    : [];
  rows.push(...cnvdHits);

  // 合并：按大写 CVE 主键归组，同一 CVE 的多源信息合成一条（保留来源清单）
  const byId = new Map<string, IntelRow & { also: string[] }>();
  for (const r of rows) {
    const key = /^CVE-\d{4}-\d+/i.test(r.id) ? r.id.toUpperCase() : `${r.source}:${r.id}`;
    const hit = byId.get(key);
    if (!hit) byId.set(key, { ...r, also: [r.source] });
    else {
      hit.also.push(r.source);
      if (r.kev) hit.kev = true;
      if ((SEV_NUM[r.severity] ?? 0) > (SEV_NUM[hit.severity] ?? 0)) hit.severity = r.severity;
      if (r.cvss && (!hit.cvss || r.cvss > hit.cvss)) hit.cvss = r.cvss;
      hit.fixedVersion = hit.fixedVersion || r.fixedVersion;
      hit.refs = Array.from(new Set([...hit.refs, ...r.refs])).slice(0, 4);
    }
  }
  const merged = Array.from(byId.values());
  const kev = merged.some((m) => m.kev);
  const top = merged[0];

  const findings: Finding[] = merged.slice(0, 12).map((m) => ({
    title: `${m.id}${m.cvss ? ` · CVSS ${m.cvss}` : ''}${m.kev ? ' ★在野利用(KEV)' : ''}`,
    severity: m.severity,
    detail: `${m.title}\n${m.detail}\n来源：${m.also.join(' + ')}`,
    remediation: m.fixedVersion ? `修复版本/动作：${m.fixedVersion}` : m.refs.length ? `参考：${m.refs.join(' ; ')}` : undefined,
  }));
  notes.forEach((n) => findings.push({ title: '部分源未完成', severity: 'info', detail: n }));

  return {
    tool: 'intel_federate', target: q, risk: 'passive',
    summary: `联邦检索「${q}」：${merged.length ? `合并 ${merged.length} 条（最高 ${top.severity}${kev ? '，且有 KEV 在野利用记录' : ''}）` : '无命中'}。`
      + (merged.length ? '\n' + merged.slice(0, 6).map((m) => `${m.id} [${m.severity}]${m.kev ? ' ★KEV' : ''} ← ${m.also.join('+')}`).join('\n') : '')
      + (notes.length ? '\n' + notes.join('\n') : '')
      + `\nEPSS 每日变化不缓存，需要时现查；EPSS/最新补丁以厂商公告为准。`,
    findings, raw: { query: q, rows: merged, notes },
  };
}

const SEV_NUM: Record<string, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

/** 情报源失败的归因文案（与 mapping.ts 同一套判定口径，但不带具体平台名） */
export function intelErrorNote(e: MappingCallError): string {
  if (e.status === 408) return '查询超时，稍后重试或减小检索面';
  const b = (e.body || '').toLowerCase();
  if (e.status === 401 || e.status === 403 || /token|api[-_ ]?key|unauthorized|认证|鉴权/.test(b)) return '鉴权失败：Key 无效/过期或未开通该接口权限';
  if (e.status === 429 || /rate|too many|频繁|限流/.test(b)) return '触发限流：降低频率或升级配额';
  if (/quota|余额|积分|上限|超出/.test(b) || e.status === 402) return '配额不足：查看剩余额度后重试';
  if (e.status === 0) return `网络失败：${String(e.body).slice(0, 80)}`;
  const clean = String(e.body || '').replace(/\s+/g, ' ').replace(/<[^>]*>/g, '').slice(0, 90);
  return `查询失败（${e.status}）${clean ? '｜' + clean : ''}`;
}

const LABEL: Record<IntelSourceId, string> = {
  nvd: 'NVD', kev: 'CISA KEV', osv: 'OSV', ghsa: 'GitHub Advisory', seebug: 'Seebug', threatbook: '微步 X 情报',
};

function keyHint(id: IntelSourceId): string {
  if (id === 'seebug') return 'https://www.seebug.org Token 页申请';
  if (id === 'threatbook') return 'https://x.threatbook.com API Key（需开通）';
  return id;
}

class SkipSourceError extends Error {
  constructor(public source: IntelSourceId) { super(`skip:${source}`); }
}

export { CNVD_GUIDE };
