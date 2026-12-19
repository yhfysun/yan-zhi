// 网络空间测绘引擎（sec-lab 线上情报 P0，2026-12-19）。
//
// ★ 定位：把 FOFA / Shodan / ZoomEye / 鹰图 Hunter / 360 Quake 这类**测绘索引**接进侦察链。
//   它们索引的是公开可检索的互联网资产指纹（banner/证书/标题/图标哈希），
//   能发现「没有 DNS 记录、独立 IP 的后台/测试环境」——这是本地字典爆破永远够不到的盲区。
// ★ 合规边界（与 guard 同一条链）：
//   - 查询里的目标域名**必须已登记授权范围**（工具层 target=domain 过 withGuard），
//     防止把测绘引擎当成对公网任意目标的枚举器；
//   - 只做索引检索，不回连目标发包；结果只是"线索"，纳入扫描范围前仍需归属确认。
// ★ 失败归因是纯函数（classifyMappingError）：key 无效 / 配额用尽 / 限流 / 语法 / 网络
//   分门别类给出「要准备什么、去哪拿、怎么补救」，不把原始报错甩给用户。
// ★ fetch 注入：单测喂假响应即可验证编码/字段映射/错误归因，不打真网络。
import type { Finding, ToolOutput } from '../sec-lab-types.js';

export type MappingProviderId = 'fofa' | 'shodan' | 'zoomeye' | 'hunter' | 'quake';

export interface MappingField {
  name: string;
  label: string;
  placeholder?: string;
  /** 密钥类字段：存储脱敏、界面只显示尾 4 位 */
  secret?: boolean;
}

export interface MappingProviderMeta {
  id: MappingProviderId;
  label: string;
  /** 需要用户提供的字段（要准备什么） */
  fields: MappingField[];
  /** 分步获取引导（去哪拿、怎么申请） */
  guide: string[];
  portalUrl: string;
  keyPageUrl: string;
  quotaNote: string;
}

export const MAPPING_PROVIDERS: Record<MappingProviderId, MappingProviderMeta> = {
  fofa: {
    id: 'fofa', label: 'FOFA',
    fields: [{ name: 'key', label: 'API Key', placeholder: '个人中心 → 基本设置', secret: true }],
    guide: [
      '注册/登录 FOFA 账号（免费版可查少量条数）',
      '进入「个人中心 → 基本设置」复制 API-Key',
      '批量梳理资产需升级会员（免费版 API 条数与频率受限）',
      'Key 泄露请立即在个人中心重置',
    ],
    portalUrl: 'https://fofa.info/',
    keyPageUrl: 'https://fofa.info/personal/profile',
    quotaNote: '免费版查询条数/频率受限；API 按积分扣减。',
  },
  shodan: {
    id: 'shodan', label: 'Shodan',
    fields: [{ name: 'key', label: 'API Key', placeholder: 'account.shodan.io', secret: true }],
    guide: [
      '注册 Shodan 账号（个人邮箱即可）',
      '打开 https://account.shodan.io/ 获取 Account API Key',
      'REST API 需要付费订阅（Membership），无 key 时本引擎自动跳过',
    ],
    portalUrl: 'https://www.shodan.io/',
    keyPageUrl: 'https://account.shodan.io/',
    quotaNote: 'API 访问需要付费 Membership。',
  },
  zoomeye: {
    id: 'zoomeye', label: 'ZoomEye（钟馗之眼）',
    fields: [{ name: 'key', label: 'API-KEY', placeholder: 'profile 页 → API Key', secret: true }],
    guide: [
      '注册 ZoomEye 账号（知道创宇）',
      '登录后进入 https://www.zoomeye.org/profile 获取 API-KEY',
      '免费配额有限（按天/小时计），批量需升级套餐',
    ],
    portalUrl: 'https://www.zoomeye.org/',
    keyPageUrl: 'https://www.zoomeye.org/profile',
    quotaNote: '免费账户有频率与条数上限。',
  },
  hunter: {
    id: 'hunter', label: '奇安信鹰图 Hunter',
    fields: [{ name: 'key', label: 'api-key', placeholder: '鹰图平台 → 个人中心 → API接口', secret: true }],
    guide: [
      '注册奇安信账号并开通鹰图（https://hunter.qianxin.com）',
      '个人中心 → API接口 申请并复制 api-key（需会员等级）',
      '接口按积分计费、官方要求请求间隔 ≥1 秒（本工具已内置节流）',
      '语法/额度详情见官方帮助中心 home/helpCenter',
    ],
    portalUrl: 'https://hunter.qianxin.com/',
    keyPageUrl: 'https://hunter.qianxin.com/personal/service',
    quotaNote: '按积分扣减，未开通会员的账号 API 不可用。',
  },
  quake: {
    id: 'quake', label: '360 Quake（网络空间测绘）',
    fields: [{ name: 'token', label: 'Quake Token', placeholder: 'quake.360.cn → 个人中心 → 凭证管理', secret: true }],
    guide: [
      '注册 360 Quake 账号（https://quake.360.cn/quake/）',
      '个人中心 → 凭证管理 创建 API Token',
      'REST API 文档在官网「开发文档」页（支持 query_string 语法）',
    ],
    portalUrl: 'https://quake.360.cn/quake/',
    keyPageUrl: 'https://quake.360.cn/quake/#/personCenter',
    quotaNote: '按等级限速限额；免费账号可查少量。',
  },
};

export type MappingCreds = Partial<Record<MappingProviderId, Record<string, string>>>;

/** 统一后的测绘资产行 */
export interface MappingAsset {
  host: string;
  ip?: string;
  port?: number;
  url?: string;
  protocol?: string;
  title?: string;
  server?: string;
  location?: string;
  updated?: string;
  components?: string[];
  source: MappingProviderId;
}

// ---------- 错误归因（纯函数，可单测） ----------

export interface MappingErrorInfo { kind: 'auth' | 'quota' | 'ratelimit' | 'syntax' | 'network' | 'format' | 'unknown'; message: string; steps: string[] }

export function classifyMappingError(provider: MappingProviderId, status: number, body: string): MappingErrorInfo {
  const b = (body || '').toLowerCase();
  const meta = MAPPING_PROVIDERS[provider];
  if (status === 401 || status === 403 || /token|api[-_ ]?key|unauthorized|forbidden|permission denied|认证|鉴权|令牌/.test(b)) {
    return {
      kind: 'auth',
      message: `${meta.label}：API Key 无效、过期或权限不足。`,
      steps: ['到 ' + meta.keyPageUrl + ' 重新核对/生成 Key', '确认账号已开通 API 权限（部分引擎 API 需付费等级）', '若刚重置过 Key，等待几分钟后重试'],
    };
  }
  if (status === 429 || /rate|too many|频繁|限流|频度|interval/.test(b)) {
    return { kind: 'ratelimit', message: `${meta.label}：触发频率限制。`, steps: ['降低查询频率/翻页大小（本工具默认已节流）', meta.quotaNote] };
  }
  if (/余额|积分|quota|超出|上限|权限不足|需要升级|member|premium|point/.test(b) || status === 402) {
    return { kind: 'quota', message: `${meta.label}：查询配额/积分不足。`, steps: [meta.quotaNote, '到个人中心查看剩余额度，或先用更小 size 抽样'] };
  }
  if (status === 400 || /syntax|语法|param|参数|invalid query|解析失败/.test(b)) {
    return {
      kind: 'syntax',
      message: `${meta.label}：查询语法或参数不被接受。`,
      steps: ['不同引擎语法不同（domain=/hostname:/site:/app=…），确认 --engine 与 --query 匹配', '先用 --query 传一条官方示例语法验证', '到 ' + meta.portalUrl + ' 界面调好语法再回这里批量跑（省配额）'],
    };
  }
  if (status >= 500) return { kind: 'network', message: `${meta.label}：服务端异常（HTTP ${status}）。`, steps: ['稍后重试；持续失败请到平台状态页/工单确认'] };
  return { kind: 'format', message: `${meta.label}：返回体无法解析（HTTP ${status}）。`, steps: ['账号体系可能改版（如 v1→v2 接口迁移），到 ' + meta.keyPageUrl + ' 核对当前 API 说明', '把本条错误与 --query 反馈给模块维护者补适配'] };
}

// ---------- 统一小工具 ----------

export interface HttpDeps { fetch?: typeof fetch; timeoutMs?: number }

async function httpJson(url: string, init: RequestInit, deps: HttpDeps): Promise<any> {
  const fetchImpl = deps.fetch || fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? 20_000);
  try {
    const res = await fetchImpl(url, { ...init, signal: ctl.signal });
    const text = await res.text();
    if (!res.ok) {
      throw new MappingCallError(res.status, text);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new MappingCallError(res.status, `non-json: ${text.slice(0, 200)}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

export class MappingCallError extends Error {
  constructor(public status: number, public body: string) {
    super(`HTTP ${status}`);
  }
}

/** RFC4648 标准 base64（FOFA/Hunter 都要求对查询语法做 b64 后传参） */
export function b64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64');
}

/** 各引擎「按域名找资产」的默认语法（--query 缺省时用） */
export function domainQueryFor(provider: MappingProviderId, domain: string): string {
  const d = domain.replace(/^\.+|\.+$/g, '');
  switch (provider) {
    case 'fofa': return `domain="${d}"`;
    case 'shodan': return `hostname:${d}`;
    case 'zoomeye': return `site:${d}`;
    case 'hunter': return `domain.suffix="${d}"`;
    case 'quake': return `domain:"${d}"`;
  }
}

// ---------- 各 provider 的查询实现 ----------

const MAX_SIZE = 500; // 单次上限：够梳理又不至于把免费配额一把烧光

export interface MappingSearchParams {
  provider: MappingProviderId;
  query: string;
  size?: number;
  page?: number;
}

async function searchFofa(p: MappingSearchParams, cred: Record<string, string>, deps: HttpDeps): Promise<MappingAsset[]> {
  const fields = 'host,ip,port,protocol,title,domain,server,base_protocol';
  const qs = new URLSearchParams({
    key: cred.key || '', qbase64: b64(p.query),
    size: String(Math.min(p.size || 100, MAX_SIZE)), page: String(p.page || 1), fields,
  });
  const json = await httpJson(`https://fofa.info/api/v1/search/all?${qs}`, { headers: { 'User-Agent': 'yan-zhi-sec-lab/1.0 (fofa lookup)' } }, deps);
  if (json?.error) throw new MappingCallError(200, json.errmsg || JSON.stringify(json).slice(0, 200));
  const names = fields.split(',');
  return (json?.results || []).map((row: unknown[]) => {
    const r: Record<string, string> = {};
    names.forEach((n, i) => { r[n] = String(row[i] ?? ''); });
    return {
      host: r.host || r.domain, ip: r.ip, port: Number(r.port) || undefined,
      protocol: r.base_protocol || r.protocol, title: r.title, server: r.server, source: 'fofa' as const,
    };
  });
}

async function searchShodan(p: MappingSearchParams, cred: Record<string, string>, deps: HttpDeps): Promise<MappingAsset[]> {
  const qs = new URLSearchParams({ key: cred.key || '', query: p.query, page: String(p.page || 1) });
  const json = await httpJson(`https://api.shodan.io/shodan/host/search?${qs}`, { headers: { 'User-Agent': 'yan-zhi-sec-lab/1.0 (shodan lookup)' } }, deps);
  return (json?.matches || []).slice(0, p.size || 100).map((m: any) => ({
    host: (m.hostnames || [])[0] || m.ip_str, ip: m.ip_str, port: m.port,
    protocol: m.transport, title: m.http?.title, server: m.http?.server,
    location: [m.location?.country_name, m.location?.city].filter(Boolean).join('/'),
    updated: m.timestamp, components: (m.tags || []).slice(0, 8), source: 'shodan' as const,
  }));
}

async function searchZoomeye(p: MappingSearchParams, cred: Record<string, string>, deps: HttpDeps): Promise<MappingAsset[]> {
  const qs = new URLSearchParams({ query: p.query, page: String(p.page || 1) });
  const json = await httpJson(`https://api.zoomeye.org/host/search?${qs}`, {
    headers: { 'API-KEY': cred.key || '', 'User-Agent': 'yan-zhi-sec-lab/1.0 (zoomeye lookup)' },
  }, deps);
  return (json?.matches || []).slice(0, p.size || 100).map((m: any) => {
    const pi = m.portinfo || {};
    return {
      host: (m.hostname || m.site_info?.[0] || m.ip), ip: m.ip, port: pi.port,
      protocol: pi.protocol, title: pi.service?.http?.server ? undefined : undefined,
      server: pi.service?.http?.server,
      location: [m.geoinfo?.country_name, m.geoinfo?.city].filter(Boolean).join('/'),
      updated: m.update_time ? new Date(Number(m.update_time)).toISOString() : undefined,
      components: (m.tags || []).slice(0, 8), source: 'zoomeye' as const,
    };
  });
}

async function searchHunter(p: MappingSearchParams, cred: Record<string, string>, deps: HttpDeps): Promise<MappingAsset[]> {
  const qs = new URLSearchParams({
    'api-key': cred.key || '', search: b64(p.query),
    page: String(p.page || 1), page_size: String(Math.min(p.size || 50, 100)), is_web: '3',
  });
  const json = await httpJson(`https://hunter.qianxin.com/openApi/search?${qs}`, { headers: { 'User-Agent': 'yan-zhi-sec-lab/1.0 (hunter lookup)' } }, deps);
  // 鹰图用业务码表达错误：code!=200 时 msg 带鉴权/积分信息
  if (json?.code !== 200 && json?.code !== 0 && json?.code !== '200') {
    throw new MappingCallError(json?.code === 401 || json?.code === 403 ? json.code : 400, `code=${json?.code} ${json?.msg || ''}`);
  }
  const arr = json?.data?.arr || [];
  return arr.map((a: any) => ({
    host: a.domain || a.url, ip: a.ip, port: Number(a.port) || undefined,
    protocol: a.protocol, url: a.url, title: a.web_title,
    location: [a.country, a.province, a.city].filter(Boolean).join('/'),
    updated: a.updated_at, components: (a.component || []).map((c: any) => `${c.name}${c.version ? ` ${c.version}` : ''}`).slice(0, 8),
    source: 'hunter' as const,
  }));
}

async function searchQuake(p: MappingSearchParams, cred: Record<string, string>, deps: HttpDeps): Promise<MappingAsset[]> {
  const json = await httpJson('https://quake.360.net/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-QuakeToken': cred.token || '', 'User-Agent': 'yan-zhi-sec-lab/1.0 (quake lookup)' },
    body: JSON.stringify({
      query_string: p.query,
      paging: { size: Math.min(p.size || 100, MAX_SIZE), start: ((p.page || 1) - 1) * (p.size || 100) },
    }),
  }, deps);
  if (json?.code && String(json.code) !== '0' && String(json.code) !== '200') {
    throw new MappingCallError(400, `code=${json.code} ${json.message || ''}`);
  }
  const data = json?.data || json?.hits || [];
  return (Array.isArray(data) ? data : []).map((d: any) => ({
    host: d.service?.hostname || d.hostname || d.ip, ip: d.ip, port: d.port,
    protocol: d.service?.name || d.protocol, url: d.service?.url, title: d.service?.http?.page_title,
    server: d.service?.http?.server?.product, updated: d.timestamp,
    components: (d.service?.http?.server?.product ? [d.service.http.server.product] : []),
    source: 'quake' as const,
  }));
}

const SEARCHERS: Record<MappingProviderId, (p: MappingSearchParams, cred: Record<string, string>, deps: HttpDeps) => Promise<MappingAsset[]>> = {
  fofa: searchFofa, shodan: searchShodan, zoomeye: searchZoomeye, hunter: searchHunter, quake: searchQuake,
};

/** provider 的凭据是否齐 */
export function hasCreds(provider: MappingProviderId, creds: MappingCreds): boolean {
  const meta = MAPPING_PROVIDERS[provider];
  const c = creds?.[provider];
  if (!c) return false;
  return meta.fields.every((f) => String(c[f.name] || '').trim().length > 0);
}

/** 已配置凭据的引擎列表 */
export function configuredProviders(creds: MappingCreds): MappingProviderId[] {
  return (Object.keys(MAPPING_PROVIDERS) as MappingProviderId[]).filter((id) => hasCreds(id, creds));
}

// ---------- 工具入口：单引擎查询 ----------

export async function runMappingSearch(
  p: MappingSearchParams, creds: MappingCreds, deps: HttpDeps = {},
): Promise<ToolOutput> {
  const meta = MAPPING_PROVIDERS[p.provider];
  const empty = { tool: 'fscan', target: p.query, risk: 'passive' as const, summary: '', findings: [] as Finding[] };
  if (!meta) return { ...empty, summary: `未知引擎 ${p.provider}，可选：${Object.keys(MAPPING_PROVIDERS).join('/')}` };
  if (!hasCreds(p.provider, creds)) {
    return {
      ...empty,
      summary: `${meta.label} 未配置 API Key，本次跳过。\n` +
        `获取方式：${meta.guide.map((g, i) => `${i + 1}) ${g}`).join('；')}\n` +
        `配置入口：安全控制台 → 环境 → 情报源与提交平台（打开 ${meta.keyPageUrl} 拿 Key）。`,
      findings: [{ title: `${meta.label} 未配置`, severity: 'info', detail: meta.guide.join('\n'), remediation: `Key 页面：${meta.keyPageUrl}` }],
    };
  }
  let rows: MappingAsset[];
  try {
    rows = await SEARCHERS[p.provider](p, creds[p.provider]!, deps);
  } catch (e) {
    if (e instanceof MappingCallError) {
      const info = classifyMappingError(p.provider, e.status, e.body);
      return {
        ...empty, summary: `查询失败：${info.message}`,
        findings: [{ title: `${meta.label} ${info.kind}`, severity: 'medium', detail: [info.message, ...info.steps.map((s) => `· ${s}`)].join('\n') }],
        raw: { error: info },
      };
    }
    const aborted = (e as Error)?.name === 'AbortError';
    return { ...empty, summary: `${meta.label} 请求${aborted ? '超时' : '失败'}：${(e as Error).message}` };
  }
  const findings: Finding[] = rows.slice(0, 50).map((r) => ({
    title: `${r.host}${r.port ? `:${r.port}` : ''}`,
    severity: 'info' as const,
    detail: [r.ip && `ip=${r.ip}`, r.protocol && `proto=${r.protocol}`, r.title && `title=${r.title}`,
      r.server && `server=${r.server}`, r.components?.length && `components=${r.components.join(',')}`,
      r.location && `loc=${r.location}`, r.updated && `updated=${r.updated}`].filter(Boolean).join('  '),
  }));
  return {
    tool: 'fscan', target: p.query, risk: 'passive',
    summary: `${meta.label} 命中 ${rows.length} 条（查询：${p.query}）。测绘索引有滞后，结果仅作为线索，回连验证前仍需确认归属与授权。`,
    findings, raw: { provider: p.provider, query: p.query, assets: rows },
  };
}

// ---------- 工具入口：域名资产扩展（多引擎并发） ----------

export interface AssetExpandParams {
  domain: string;
  engines?: MappingProviderId[];
  size?: number;
}

export async function runAssetExpand(p: AssetExpandParams, creds: MappingCreds, deps: HttpDeps = {}): Promise<ToolOutput> {
  const target = (p.engines || configuredProviders(creds)).filter((e) => MAPPING_PROVIDERS[e] && hasCreds(e, creds));
  if (!target.length) {
    const missing = (Object.keys(MAPPING_PROVIDERS) as MappingProviderId[])
      .map((id) => `${MAPPING_PROVIDERS[id].label}: ${MAPPING_PROVIDERS[id].keyPageUrl}`).join('\n');
    return {
      tool: 'asset_expand', target: p.domain, risk: 'passive',
      summary: '未配置任何测绘引擎凭据，资产扩展跳过。任一引擎配好即可跑：\n' + missing,
      findings: [{ title: '测绘引擎未配置', severity: 'info', detail: '在「情报源与提交平台」面板按引导拿 Key 并保存；每家有免费额度差异。' }],
    };
  }
  const settled = await Promise.allSettled(target.map((provider) =>
    SEARCHERS[provider]({ provider, query: domainQueryFor(provider, p.domain), size: p.size || 100 }, creds[provider]!, deps)));
  const merged: MappingAsset[] = [];
  const seen = new Set<string>();
  const notes: string[] = [];
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') {
      for (const a of s.value) {
        const k = `${a.host}|${a.ip || ''}|${a.port || ''}`.toLowerCase();
        if (!seen.has(k)) { seen.add(k); merged.push(a); }
      }
    } else {
      const e = s.reason;
      const info = e instanceof MappingCallError ? classifyMappingError(target[i], e.status, e.body) : { message: String(e?.message || e), steps: [] as string[] };
      notes.push(`${MAPPING_PROVIDERS[target[i]].label}：${info.message}${(info as any).steps?.length ? '（' + (info as any).steps[0] + '）' : ''}`);
    }
  });
  // 归属判断：只有当前授权域及其子域算"范围内"；同 IP 旁站/同证书关联域名单独提示需要再验证归属
  const inScope = merged.filter((a) => {
    const h = (a.host || '').toLowerCase();
    return h === p.domain || h.endsWith('.' + p.domain);
  });
  const related = merged.filter((a) => !inScope.includes(a));
  const findings: Finding[] = [
    ...inScope.filter((a) => a.host !== p.domain).slice(0, 60).map((a) => ({
      title: `子域/主机 ${a.host}${a.port ? `:${a.port}` : ''}`, severity: 'info' as const,
      detail: `来源 ${a.source}${a.ip ? '，ip=' + a.ip : ''}${a.title ? '，title=' + a.title : ''}${a.components?.length ? '，组件=' + a.components.join(',') : ''}`,
      remediation: '先 /assets add 登记，再决定是否纳入 scope 扫描。',
    })),
    ...(related.length ? [{
      title: `关联资产 ${related.length} 条（同 IP 旁站 / 索引关联）`, severity: 'medium' as const,
      detail: related.slice(0, 15).map((a) => `${a.source}:${a.host}${a.port ? `:${a.port}` : ''}`).join('\n') +
        '\n⚠ 这些不属于当前授权域，**未确认归属前禁止扫描**（越界即违规）。',
      remediation: '用 ICP/证书主体/备案信息验证归属后再登记授权。',
    }] : []),
  ];
  return {
    tool: 'asset_expand', target: p.domain, risk: 'passive',
    summary: `${target.map((t) => MAPPING_PROVIDERS[t].label).join(' + ')} 合并命中 ${merged.length} 条` +
      `（范围内 ${inScope.length} 条，关联待验证 ${related.length} 条）。` +
      (notes.length ? '\n部分引擎未完成：' + notes.join('；') : '') +
      '\n提示：测绘数据有滞后（新资产数天~数周才入库），重要资产以主动扫描为准。',
    findings, raw: { domain: p.domain, assets: merged, inScope: inScope.length, related: related.length },
  };
}

/** 配置值脱敏（尾 4 位）：给 GET /intel 与审计用 */
export function maskKey(value: string): string {
  const v = String(value || '');
  if (v.length <= 4) return v ? '****' : '';
  return `****${v.slice(-4)}`;
}
