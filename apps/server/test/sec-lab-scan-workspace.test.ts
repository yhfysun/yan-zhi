import { beforeEach, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { secLabModule } from '../src/plugins/sec-lab.js';
import type { ScanFinding, ScanJob } from '../src/plugins/sec-lab-tools/scan/types.js';

function setup() {
  const store = new Map<string, unknown>();
  let mount: ((app: any) => void) | null = null;
  const ctx = {
    storage: {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => { store.set(key, value); },
      delete: async (key: string) => { store.delete(key); },
    },
    registerTool: () => {},
    registerBackendRoute: (fn: any) => { mount = fn; },
    log: () => {},
  };
  const routes: Record<string, (req: any, res: any) => any> = {};
  const define = (method: string) => (path: string, handler: any) => {
    routes[`${method} ${path}`] = handler;
  };
  return {
    ctx,
    store,
    routes,
    app: { get: define('GET'), post: define('POST'), put: define('PUT'), delete: define('DELETE') },
    mount: () => mount,
  };
}

function response() {
  const value: any = {
    code: 200,
    body: null,
    status(code: number) { value.code = code; return value; },
    json(body: any) { value.body = body; return value; },
  };
  return value;
}

function finding(fingerprint: string, severity: ScanFinding['severity']): ScanFinding {
  return {
    title: fingerprint,
    severity,
    detail: 'detail',
    ruleId: 'rule',
    location: 'app.ts:1',
    fingerprint,
  };
}

function scanJob(id: string, createdAt: number, status: ScanJob['status'], findings: ScanFinding[]): ScanJob {
  return {
    id,
    kind: 'source',
    target: 'D:\\repo',
    profile: 'quick',
    status,
    stages: [{ name: '规则扫描', status: status === 'done' ? 'done' : 'running' }],
    findings,
    artifacts: [],
    createdAt,
    ...(status === 'done' ? { finishedAt: createdAt + 50 } : {}),
    createdBy: 'human',
  };
}

let routes: Record<string, (req: any, res: any) => any>;
let store: Map<string, unknown>;

beforeEach(async () => {
  const current = setup();
  store = current.store;
  await secLabModule.activate(current.ctx as any);
  current.mount()!(current.app);
  routes = current.routes;
});

describe('sec-lab 测试模式安全扫描工作区接口', () => {
  it('返回扫描剖面、历史作业与结构化详情', async () => {
    store.set('scan_jobs', [
      scanJob('sj_old', 100, 'done', [finding('old', 'high')]),
      scanJob('sj_new', 200, 'done', [finding('old', 'high'), finding('new', 'critical')]),
    ]);

    const profiles = response();
    await routes['GET /scan/profiles']({}, profiles);
    expect(profiles.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'url', key: 'api' }),
    ]));

    const list = response();
    await routes['GET /scan/jobs']({}, list);
    expect(list.body.data.map((item: any) => item.id)).toEqual(['sj_new', 'sj_old']);
    expect(list.body.data[0].comparison).toMatchObject({
      available: true,
      addedCount: 1,
      persistingCount: 1,
      resolvedCount: 0,
    });

    const detail = response();
    await routes['GET /scan/jobs/:id']({ params: { id: 'sj_new' } }, detail);
    expect(detail.code).toBe(200);
    expect(detail.body.data.findings).toHaveLength(2);
    expect(detail.body.data.severityCounts.total).toBe(2);
  });

  it('只允许对已完成作业建立基线，并阻止复测仍在运行的作业', async () => {
    store.set('scan_jobs', [
      scanJob('sj_done', 100, 'done', [finding('a', 'medium')]),
      scanJob('sj_running', 200, 'running', []),
    ]);

    const baseline = response();
    await routes['POST /scan/jobs/:id/baseline']({ params: { id: 'sj_done' }, body: {} }, baseline);
    expect(baseline.body.ok).toBe(true);
    expect(baseline.body.data.count).toBe(1);
    expect((store.get('scan_baselines') as any[])[0].fingerprints).toEqual(['a']);

    const runningBaseline = response();
    await routes['POST /scan/jobs/:id/baseline']({ params: { id: 'sj_running' }, body: {} }, runningBaseline);
    expect(runningBaseline.code).toBe(409);

    const retest = response();
    await routes['POST /scan/jobs/:id/retest']({ params: { id: 'sj_running' }, body: {} }, retest);
    expect(retest.code).toBe(409);
  });

  it('测试模式使用的 scan_url 是真实工具并继续受授权范围护栏约束', async () => {
    const out = response();
    await routes['POST /run']({
      body: {
        tool: 'scan_url',
        args: { target: 'https://not-authorized.example.com', profile: 'quick' },
      },
    }, out);
    expect(out.body.ok).toBe(false);
    expect(out.body.text).toContain('授权范围');
  });

  it('一键渗透验证自动申请一次性授权，不修改长期交战配置且不能重放', async () => {
    const target = http.createServer((_req, res) => {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"error":"not found"}');
    });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
    try {
      const denied = response();
      await routes['POST /scan/prepare-active']({
        body: { target: base + '/api', confirmed: false },
      }, denied);
      expect(denied.code).toBe(400);

      const prepared = response();
      await routes['POST /scan/prepare-active']({
        body: { target: base + '/api', confirmed: true },
      }, prepared);
      expect(prepared.body.ok).toBe(true);
      const grantId = prepared.body.data.grantId as string;
      expect(grantId).toMatch(/^asg_/);

      const scanned = response();
      await routes['POST /run']({
        body: {
          tool: 'scan_url',
          args: {
            target: base + '/api',
            profile: 'api',
            activeChecks: true,
            activeConfirmed: true,
            activeGrantId: grantId,
          },
        },
      }, scanned);
      expect(scanned.body.ok).toBe(true);
      expect(scanned.body.jobId).toMatch(/^sj_/);
      expect(store.get('config')).toBeUndefined();
      expect(store.get('active_scan_grants')).toEqual([]);

      const replay = response();
      await routes['POST /run']({
        body: {
          tool: 'scan_url',
          args: {
            target: base + '/api',
            profile: 'api',
            activeChecks: true,
            activeConfirmed: true,
            activeGrantId: grantId,
          },
        },
      }, replay);
      expect(replay.body.ok).toBe(false);
      expect(replay.body.text).toContain('一次性主动授权');
    } finally {
      await new Promise<void>((resolve) => target.close(() => resolve()));
    }
  });
});
