/**
 * 线上情报与提交闭环（2026-12-19）：测绘引擎 / 情报联邦 / CNVD 导入 / SRC 草稿与提交。
 * 全部用注入 fetch 喂假响应，不打真网络。
 */
import { describe, it, expect } from 'vitest';
import {
  MAPPING_PROVIDERS, classifyMappingError, domainQueryFor, hasCreds,
  maskKey, runAssetExpand, runMappingSearch,
  type MappingCreds,
} from '../src/plugins/sec-lab-tools/mapping.js';
import {
  federateIntel, intelErrorNote, parseCnvdXml, searchCnvdEntries,
} from '../src/plugins/sec-lab-tools/intel-online.js';
import {
  SRC_PLATFORMS, buildH1Payload, buildSrcDraft, runSrcDraft, submitToHackerOne,
  type StoredSrcFinding,
} from '../src/plugins/sec-lab-tools/submit.js';

// 假 fetch：按 URL 前缀路由返回不同体（json/text 都提供，兼容两套实现）
function routerFetch(routes: Array<[RegExp, { body: unknown; ok?: boolean; status?: number }]>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const hit = routes.find(([re]) => re.test(String(url)));
    const body = hit ? hit[1].body : {};
    const ok = hit ? hit[1].ok !== false : true;
    const status = hit && hit[1].status !== undefined ? hit[1].status : 200;
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { ok, status, json: async () => (typeof body === 'string' ? JSON.parse(body) : body), text: async () => text } as any;
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const FOFA_SAMPLE = {
  error: false,
  results: [
    ['admin.x.com', '1.2.3.4', '443', 'https', '后台管理', 'x.com', 'nginx', 'tcp'],
    ['www.x.com', '1.2.3.5', '80', 'http', '官网', 'x.com', 'Apache', 'tcp'],
  ],
};

describe('mapping：网络空间测绘引擎', () => {
  it('FOFA 查询走 qbase64（标准 base64），字段映射到统一资产行', async () => {
    const { fn, calls } = routerFetch([[ /fofa\.info/, { body: FOFA_SAMPLE } ]]);
    const creds: MappingCreds = { fofa: { key: 'testkey' } };
    const out = await runMappingSearch({ provider: 'fofa', query: 'domain="x.com"' }, creds, { fetch: fn });
    expect(calls[0].url).toContain('fofa.info/api/v1/search/all');
    const qbase64 = new URL(calls[0].url).searchParams.get('qbase64')!;
    expect(Buffer.from(qbase64, 'base64').toString('utf8')).toBe('domain="x.com"');
    expect(out.summary).toContain('2 条');
    expect((out.raw as any).assets[0]).toMatchObject({ host: 'admin.x.com', ip: '1.2.3.4', port: 443, source: 'fofa' });
  });

  it('未配置 Key：不请求网络，summary 给出获取引导与 Key 页', async () => {
    const { fn, calls } = routerFetch([]);
    const out = await runMappingSearch({ provider: 'fofa', query: 'x' }, {}, { fetch: fn });
    expect(calls.length).toBe(0);
    expect(out.summary).toContain('未配置');
    expect(out.summary).toContain(MAPPING_PROVIDERS.fofa.keyPageUrl);
  });

  it('各引擎域名语法互不相同（防把 FOFA 语法丢给别的引擎）', () => {
    expect(domainQueryFor('fofa', 'x.com')).toBe('domain="x.com"');
    expect(domainQueryFor('shodan', 'x.com')).toBe('hostname:x.com');
    expect(domainQueryFor('hunter', 'x.com')).toContain('domain.suffix');
    expect(domainQueryFor('quake', 'x.com')).toContain('domain:');
  });

  it('错误归因：401=鉴权 / 429=限流 / 余额文案=配额 / 400=语法', () => {
    expect(classifyMappingError('fofa', 401, 'Unauthorized').kind).toBe('auth');
    expect(classifyMappingError('fofa', 429, '').kind).toBe('ratelimit');
    expect(classifyMappingError('hunter', 400, '今日剩余积分不足').kind).toBe('quota');
    expect(classifyMappingError('fofa', 400, '查询语法错误').kind).toBe('syntax');
    expect(classifyMappingError('shodan', 200, 'Permission denied for this resource').kind).toBe('auth');
  });

  it('hasCreds：缺任一必填字段即未配置', () => {
    expect(hasCreds('quake', { quake: { token: 'a' } })).toBe(true);
    expect(hasCreds('quake', { quake: {} })).toBe(false);
    expect(hasCreds('fofa', { fofa: { key: '   ' } })).toBe(false);
  });

  it('资产扩展：多引擎并发合并去重；旁站标「未验证归属·禁扫」', async () => {
    const { fn } = routerFetch([
      [/fofa\.info/, { body: { error: false, results: [['a.x.com', '1.1.1.1', '443', 'https', '', 'x.com', 'nginx', 'tcp']] } }],
      [/hunter\.qianxin\.com/, { body: { code: 200, data: { arr: [
        { ip: '1.1.1.1', port: 443, domain: 'a.x.com', url: 'https://a.x.com', web_title: '', component: [], country: '中国' },
        { ip: '9.9.9.9', port: 80, domain: 'other-site.cn', url: 'http://other-site.cn', web_title: '同IP旁站', component: [], country: '中国' },
      ] } } }],
    ]);
    const creds: MappingCreds = { fofa: { key: 'k' }, hunter: { key: 'h' } };
    const out = await runAssetExpand({ domain: 'x.com', size: 50 }, creds, { fetch: fn });
    const raw = out.raw as any;
    // a.x.com 两引擎都命中 → 去重成 1 条；other-site.cn 独立
    expect(raw.assets.length).toBe(2);
    expect(raw.inScope).toBe(1);
    expect(raw.related).toBe(1);
    const related = out.findings.find((f) => f.title.includes('关联资产'));
    expect(related?.detail).toContain('禁止扫描');
    expect(out.summary).toContain('FOFA + 奇安信鹰图');
  });

  it('maskKey：只留尾 4 位', () => {
    expect(maskKey('abcdefghijkl')).toBe('****ijkl');
    expect(maskKey('ab')).toBe('****');
    expect(maskKey('')).toBe('');
  });
});

describe('intel-online：情报联邦与 CNVD 导入', () => {
  const KEV = {
    vulnerabilities: [{
      cveID: 'CVE-2021-44228', vendorProject: 'Apache', product: 'Log4j2',
      vulnerabilityName: 'Log4Shell', dateAdded: '2021-12-10',
      requiredAction: 'Apply fixes per vendor guidance', knownRansomwareCampaignUse: 'Known',
      notes: 'https://logging.apache.org/log4j/2.x/security.html',
    }],
  };
  const GHSA = [{
    ghsa_id: 'GHSA-jfh8-c2jp-5v3q', cve_id: 'CVE-2021-44228', summary: 'Critical severity in Log4j',
    severity: 'critical', cvss: { score: 10 }, html_url: 'https://github.com/advisories/GHSA-jfh8-c2jp-5v3q',
    vulnerabilities: [{ package: { ecosystem: 'Maven', name: 'org.apache.logging.log4j:log4j-core' }, vulnerable_version_range: '< 2.15.0', first_patched_version: '2.15.0' }],
    description: 'JNDI injection',
  }];

  it('按 CVE 合并多源：一条记录标注 kev + ghsa 来源，KEV 标志位生效', async () => {
    const { fn, calls } = routerFetch([
      [/cisa\.gov/, { body: KEV }],
      [/api\.github\.com/, { body: GHSA }],
    ]);
    const out = await federateIntel(
      { query: 'CVE-2021-44228', sources: ['kev', 'ghsa'], nvdLookup: async () => ({ tool: 'x', target: '', risk: 'passive', summary: '', findings: [], raw: [] }) },
      {}, undefined, { fetch: fn },
    );
    expect(calls.length).toBe(2);
    const merged = (out.raw as any).rows;
    expect(merged.length).toBe(1);
    expect(merged[0].id).toBe('CVE-2021-44228');
    expect(merged[0].kev).toBe(true);
    expect(merged[0].also.sort()).toEqual(['ghsa', 'kev']);
    expect(merged[0].cvss).toBe(10);
    expect(out.summary).toContain('在野利用');
  });

  it('未配置 Key 的源：跳过并给申请引导，不报错', async () => {
    const { fn } = routerFetch([[/cisa\.gov/, { body: KEV }]]);
    const out = await federateIntel(
      { query: 'CVE-2021-44228', sources: ['kev', 'seebug', 'threatbook'] }, {}, undefined, { fetch: fn },
    );
    const notes = (out.raw as any).notes as string[];
    expect(notes.some((n) => n.includes('Seebug') && n.includes('未配置'))).toBe(true);
    expect(notes.some((n) => n.includes('微步') && n.includes('未配置'))).toBe(true);
  });

  it('单源失败不拖垮整轮：KEV 成功 + GHSA 401 → 命中照常返回，notes 记录鉴权失败', async () => {
    const { fn } = routerFetch([
      [/cisa\.gov/, { body: KEV }],
      [/api\.github\.com/, { body: 'Bad credentials', ok: false, status: 401 }],
    ]);
    const out = await federateIntel({ query: 'CVE-2021-44228', sources: ['kev', 'ghsa'] }, { ghsa: { token: 'bad' } }, undefined, { fetch: fn });
    expect((out.raw as any).rows.length).toBeGreaterThan(0);
    expect((out.raw as any).notes.join('')).toContain('鉴权失败');
  });

  it('CNVD XML 解析：字段别名兼容、缺编号/名称的条目跳过', () => {
    const xml = `<?xml version="1.0"?><cybersecurity><vulnerabilities>
      <vulnerability><number>CNVD-2024-00001</number><cve>CVE-2021-44228</cve><title>Apache Log4j2 远程代码执行漏洞</title><cnvd_level>超危</cnvd_level><product>Apache Log4j2</product><publication_time>2024-01-02</publication_time><description>JNDI 注入</description></vulnerability>
      <vulnerability><title>缺编号条目</title></vulnerability>
      <vulnerability><number>CNVD-2024-00002</number><name>某OA SQL注入</name><cnvd_level>高危</cnvd_level><patch>升级到 v3.2</patch></vulnerability>
    </vulnerabilities></cybersecurity>`;
    const entries = parseCnvdXml(xml);
    expect(entries.length).toBe(2);
    expect(entries[0].cve).toBe('CVE-2021-44228');
    expect(entries[0].level).toBe('超危');
    expect(entries[1].patch).toBe('升级到 v3.2');
    const hits = searchCnvdEntries(entries, 'log4j');
    expect(hits.length).toBe(1);
    expect(hits[0].cnvd).toBe('CNVD-2024-00001');
  });

  it('联邦检索并入本地 CNVD 导入条目（无网也可命中中文编号）', async () => {
    const { fn } = routerFetch([[/cisa\.gov/, { body: { vulnerabilities: [] } }]]);
    const out = await federateIntel(
      { query: 'CVE-2021-44228', sources: ['kev'] }, {},
      { cnvdEntries: parseCnvdXml('<r><vulnerability><number>CNVD-2021-11799</number><cve>CVE-2021-44228</cve><title>Apache Log4j2 远程代码执行漏洞</title><cnvd_level>超危</cnvd_level></vulnerability></r>') },
      { fetch: fn },
    );
    const cnvdRow = (out.raw as any).rows.find((r: any) => r.source === 'cnvd-import');
    expect(cnvdRow.id).toBe('CNVD-2021-11799');
    expect(cnvdRow.severity).toBe('critical');
  });

  it('intelErrorNote 分类文案（超时/鉴权/限流/配额）', () => {
    const e1: any = new Error('t'); e1.status = 401; e1.body = 'Unauthorized';
    expect(intelErrorNote(e1)).toContain('鉴权失败');
    const e2: any = new Error('t'); e2.status = 429; e2.body = '';
    expect(intelErrorNote(e2)).toContain('限流');
    const e3: any = new Error('t'); e3.status = 408; e3.body = 'timeout';
    expect(intelErrorNote(e3)).toContain('超时');
  });
});

describe('submit：SRC 提交闭环', () => {
  const finding: StoredSrcFinding = {
    id: 'f1', title: '某订单接口越权读取他人手机号', severity: 'high',
    target: 'shop.example.com', tool: 'verify',
    detail: '订单查询接口未校验数据归属。token=abcdefghijklmnop 可复用。',
    evidence: 'GET /api/order?id=1001 HTTP/1.1\nHost: shop.example.com\n\n{"phone":"138****"}',
    remediation: '服务端按会话身份过滤',
  };

  it('补天草稿：模板段落齐 + 强制脱敏（token 值打码）', () => {
    const draft = buildSrcDraft(finding, { platform: 'butian', cve: 'CVE-2021-44228', componentVersion: '2.14.1' });
    expect(draft).toContain('## 三、复现步骤');
    expect(draft).toContain('## 六、合规声明');
    expect(draft).toContain('自律公约');
    expect(draft).toContain('www.butian.net');
    expect(draft).not.toContain('abcdefghijklmnop'); // token 值已打码
    expect(draft).toContain('CVE-2021-44228');
  });

  it('通用型/事件型：平台要点进清单（补天禁附 EXP、隐私打码）', () => {
    const out = runSrcDraft(finding, { platform: 'butian' });
    const checklist = out.findings[0].detail;
    expect(checklist).toContain('不附可直接利用的攻击脚本');
    expect((out.raw as any).submitUrl).toBe('https://www.butian.net/');
    expect(out.summary).toContain('人工');
  });

  it('无 API 平台不会"假装提交"：src_draft 对 CNVD 也返回深链', () => {
    const out = runSrcDraft(finding, { platform: 'cnvd' });
    expect(SRC_PLATFORMS.cnvd.hasApi).toBe(false);
    expect((out.raw as any).submitUrl).toContain('cnvd.org.cn');
  });

  it('src_draft 输出 prefill 字段映射（供 pageAgent 预填表单），且脱敏', () => {
    const out = runSrcDraft(finding, { platform: 'butian', extraImpact: '可读取他人手机号' });
    const pf = (out.raw as any).prefill;
    expect(pf.title).toBeTruthy();
    expect(pf.impact).toContain('他人手机号');
    expect(JSON.stringify(pf)).not.toContain('abcdefghijklmnop'); // token 值已脱敏
  });

  it('HackerOne payload：severity 映射 + 必填字段齐（对照官方 POST /v1/hackers/reports）', () => {
    const payload = buildH1Payload(finding, { platform: 'hackerone', team: 'acme' } as never);
    expect(payload.team_handle).toBe('acme');
    expect(payload.severity_rating).toBe('high');
    expect(payload.title.length).toBeGreaterThan(0);
    expect(payload.vulnerability_information).toContain('## 一、基本信息');
    expect(payload.vulnerability_information).not.toContain('abcdefghijklmnop');
  });

  it('HackerOne 提交：Basic 认证头、成功回 report 链接', async () => {
    const { fn, calls } = routerFetch([[/api\.hackerone\.com/, { body: { data: { id: '2900001', type: 'report' } } }]]);
    const out = await submitToHackerOne({ identifier: 'u1', token: 't1' },
      { team_handle: 'acme', title: 'IDOR', vulnerability_information: 'x', impact: 'y', severity_rating: 'high' }, { fetch: fn });
    const init = calls[0].init!;
    const auth = (init.headers as Record<string, string>).Authorization;
    expect(Buffer.from(auth.replace('Basic ', ''), 'base64').toString('utf8')).toBe('u1:t1');
    expect(JSON.parse(String(init.body)).data.type).toBe('report');
    expect(out.summary).toContain('hackerone.com/reports/2900001');
  });

  it('HackerOne 400：提示"必填自定义字段"回退方案；未配 Token 给获取引导', async () => {
    const { fn } = routerFetch([[/api\.hackerone\.com/, { body: 'custom field required', ok: false, status: 400 }]]);
    const out = await submitToHackerOne({ identifier: 'u', token: 't' },
      { team_handle: 'acme', title: 'x', vulnerability_information: 'y', impact: 'z', severity_rating: 'none' }, { fetch: fn });
    expect(out.findings[0].detail).toContain('自定义字段');
    const noKey = await submitToHackerOne({ identifier: '', token: '' },
      { team_handle: 'acme', title: 'x', vulnerability_information: 'y', impact: 'z', severity_rating: 'none' });
    expect(noKey.summary).toContain('未配置');
    expect(noKey.findings[0].detail).toContain('hackerone.com/settings/api_token');
  });
});
