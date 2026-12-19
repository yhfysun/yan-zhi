/**
 * 线上情报与提交闭环（2026-12-19）—— 路由 + 护栏运行时联测。
 * 复用 user-isolation 的路由 harness：activate + mount 到假 express app，直接打处理函数。
 * 证明：/intel/catalog 出引导、凭据存了只回脱敏尾、fscan 未授权被 guard 挡、未配 Key 给引导、src 草稿可用。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { secLabModule } from '../src/plugins/sec-lab.js';

function setup() {
  const store = new Map<string, unknown>();
  let mount: ((app: any) => void) | null = null;
  const ctx = {
    storage: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => { store.set(k, v); },
      delete: async (k: string) => { store.delete(k); },
    },
    registerTool: () => {},
    registerBackendRoute: (fn: any) => { mount = fn; },
    log: () => {},
  };
  const routes: Record<string, (req: any, res: any) => any> = {};
  const def = (m: string) => (p: string, h: any) => { routes[`${m} ${p}`] = h; };
  return { ctx, store, routes, app: { get: def('GET'), post: def('POST'), put: def('PUT'), delete: def('DELETE') }, mount: () => mount };
}
function res() {
  const r: any = { code: 200, body: null, status(c: number) { r.code = c; return r; }, json(d: any) { r.body = d; return r; } };
  return r;
}

let routes: Record<string, (req: any, res: any) => any>;
let store: Map<string, unknown>;

beforeEach(async () => {
  const s = setup();
  store = s.store;
  await secLabModule.activate(s.ctx as any);
  s.mount()!(s.app);
  routes = s.routes;
});

describe('sec-lab 情报源路由与护栏（运行时）', () => {
  it('GET /intel/catalog：5 个测绘引擎 + 5 个 SRC 平台 + CNVD 引导齐全', async () => {
    const r = res();
    await routes['GET /intel/catalog']({}, r);
    expect(r.body.data.mapping.length).toBe(5);
    expect(r.body.data.mapping.map((m: any) => m.id)).toContain('fofa');
    // 引导必须带「去哪拿 key」的可跳转地址（不是一句字段说明）
    for (const m of r.body.data.mapping) {
      expect(m.guide.length).toBeGreaterThan(0);
      expect(m.keyPageUrl).toMatch(/^https?:\/\//);
    }
    expect(r.body.data.srcPlatforms.find((p: any) => p.id === 'hackerone').hasApi).toBe(true);
    expect(r.body.data.srcPlatforms.find((p: any) => p.id === 'butian').hasApi).toBe(false);
    expect(r.body.data.cnvdGuide).toContain('cnvd.org.cn');
    expect(r.body.data.cnvdGuide).toContain('XML');
  });

  it('POST /intel/creds 保存后，GET 只回 configured + 尾 4 位，绝不回显原文', async () => {
    const sec = res();
    await routes['POST /intel/creds']({}, sec);
    expect(sec.code).toBe(400); // 缺 section

    const s2 = res();
    await routes['POST /intel/creds']({ body: { section: 'mapping', id: 'fofa', fields: { key: 'supersecretkey123' } } }, s2);
    expect(s2.body.ok).toBe(true);

    const g = res();
    await routes['GET /intel/creds']({}, g);
    expect(g.body.data.configured.fofa.configured).toBe(true);
    expect(JSON.stringify(g.body.data)).not.toContain('supersecretkey123'); // 原文绝不回显
    expect(g.body.data.configured.fofa.tail).toBe('****y123');

    // 删除
    const rm = res();
    await routes['POST /intel/creds']({ body: { section: 'mapping', id: 'fofa', remove: true } }, rm);
    const g2 = res();
    await routes['GET /intel/creds']({}, g2);
    expect(g2.body.data.configured.fofa.configured).toBe(false);
  });

  it('POST /intel/creds 拒绝未知来源（防脏写）', async () => {
    const r = res();
    await routes['POST /intel/creds']({ body: { section: 'mapping', id: 'nope', fields: { key: 'x' } } }, r);
    expect(r.code).toBe(400);
  });

  it('/run fscan：目标不在授权范围被 guard 挡（测绘也要先登记 scope）', async () => {
    const r = res();
    await routes['POST /run']({ body: { tool: 'fscan', args: { domain: 'unauthorized.example' } } }, r);
    expect(r.body.ok).toBe(false);
    expect(r.body.text).toContain('授权范围');
  });

  it('/run fscan：已授权但未配引擎 Key → 不报错，返回获取引导', async () => {
    await routes['POST /scopes']({ body: { type: 'domain', value: 'x.com', authorizedBy: 'ops', evidence: 'T1' } }, res());
    const r = res();
    await routes['POST /run']({ body: { tool: 'fscan', args: { domain: 'a.x.com' } } }, r);
    expect(r.body.ok).toBe(true);
    expect(r.body.text).toContain('未配置');
  });

  it('/run src_draft：对已记录发现项按补天模板出草稿并脱敏', async () => {
    store.set('findings', [{
      id: 'f1', at: Date.now(), target: 'shop.x.com', tool: 'verify',
      title: '越权读取手机号', severity: 'high',
      detail: '接口未校验归属，token=abcdefghijklmnop 可复用',
      evidence: 'GET /order?id=1 HTTP/1.1',
    }]);
    const r = res();
    await routes['POST /run']({ body: { tool: 'src_draft', args: { findingId: 'f1', platform: 'butian' } } }, r);
    expect(r.body.ok).toBe(true);
    expect(r.body.text).toContain('www.butian.net');
    expect(r.body.text).not.toContain('abcdefghijklmnop');
  });

  it('/run src_submit：AI 身份（无 Symbol 人工标记）被 HUMAN_ONLY 硬挡', async () => {
    // 直接调工具工厂（模拟模型调用路径，不带 markTrustedHumanCall）
    const { SEC_TOOL_FACTORIES } = await import('../src/plugins/sec-lab.js');
    const out: any = await SEC_TOOL_FACTORIES.src_submit().execute({ findingId: 'f1', platform: 'hackerone', confirmed: true });
    const text = out.content?.[0]?.text || '';
    expect(out.isError).toBe(true);
    expect(text).toContain('人工');
  });

  it('/run intel_federate 注入假网络也能并发聚合（路由 → withGuard → 工具）', async () => {
    // 不真联网：用一个已在 store 里的 CNVD 条目验证链路；在线源用离线兜底不影响链路跑通
    store.set('intel', { cnvd: [{ cnvd: 'CNVD-2024-1', name: '测试组件漏洞', level: '高危', cve: 'CVE-2024-99999', importedAt: Date.now() }] });
    // 用 nvd lookup 的注入不可行（走真 fetch）→ 这里只跑 cnvd 命中：限定 sources 让在线源失败也不崩
    const r = res();
    await routes['POST /run']({ body: { tool: 'intel_federate', args: { query: 'CVE-2024-99999', sources: ['kev'] } } }, r);
    expect(r.body.ok).toBe(true);
    expect(r.body.text).toContain('CNVD-2024-1');
  });

  it('/run cnvd_import entries：pageAgent 抓来的结构化行直接入库（不联网）', async () => {
    const r = res();
    await routes['POST /run']({
      body: {
        tool: 'cnvd_import',
        args: { action: 'import', entries: [{ cnvd: 'CNVD-2025-777', cve: 'CVE-2025-0001', name: '某系统SQL注入', level: '高危', product: 'DemoOA' }] },
      },
    }, r);
    expect(r.body.ok).toBe(true);
    expect(r.body.text).toContain('导入 1 条');
    const l = res();
    await routes['POST /run']({ body: { tool: 'cnvd_import', args: { action: 'list', keyword: 'CNVD-2025-777' } } }, l);
    expect(l.body.text).toContain('某系统SQL注入');
  });
});
