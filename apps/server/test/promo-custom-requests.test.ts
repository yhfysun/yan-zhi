import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { v4 as uuid } from 'uuid';

let server: Server;
let baseUrl = '';
let normalToken = '';
let superToken = '';

const validPayload = {
  name: '测试博主',
  identity: 'creator',
  email: 'creator@example.com',
  phone: '+86 138 0000 0000',
  wechat: 'creator_demo',
  website: 'https://example.com/profile',
  preferredContact: 'email',
  requestTypes: ['skill', 'mcp'],
  description: '想把选题、脚本、素材和发布流程串成专属 Skill 与 MCP 服务。',
  currentFlow: '目前使用表格和多个内容平台手工整理。',
  budget: '5k_20k',
  timeline: 'one_month',
  consent: true,
};

beforeAll(async () => {
  process.env.YZ_AUTH_MODE = 'multi';
  process.env.JWT_SECRET = 'promo-custom-request-test-secret';
  const { db } = await import('../src/db.js');
  const { issueAuthToken, seedRbac } = await import('../src/auth.js');
  seedRbac();
  const { ensureDemoAccounts } = await import('../src/demo-accounts.js');
  ensureDemoAccounts();
  const { default: promoRoutes } = await import('../src/routes/promo.js');
  const { default: authRoutes } = await import('../src/auth.js');

  const normalId = uuid();
  db.prepare(
    'INSERT INTO user (id, username, display_name, email, password_hash, email_verified, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
  ).run(normalId, `promo_user_${normalId.slice(0, 6)}`, '普通用户', `user-${normalId.slice(0, 6)}@example.com`, 'x', Date.now());
  normalToken = issueAuthToken(normalId, `promo_user_${normalId.slice(0, 6)}`);

  const superId = uuid();
  db.prepare(
    "INSERT INTO user (id, username, display_name, email, password_hash, email_verified, created_at, platform_role) VALUES (?, ?, ?, ?, 'x', 1, ?, 'super_admin')",
  ).run(superId, `promo_admin_${superId.slice(0, 6)}`, '平台超级管理员', `admin-${superId.slice(0, 6)}@example.com`, Date.now());
  superToken = issueAuthToken(superId, `promo_admin_${superId.slice(0, 6)}`);

  const app = express();
  app.use(express.json({ limit: '128kb' }));
  app.use('/api/auth', authRoutes);
  app.use('/api/promo', promoRoutes);
  server = await new Promise<Server>((resolve) => {
    const s = createServer(app).listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function submit(payload: Record<string, unknown>, ip: string) {
  return fetch(`${baseUrl}/api/promo/custom-requests`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': ip },
    body: JSON.stringify(payload),
  });
}

describe('推广页定制需求表单', () => {
  it('公开提交会校验联系方式、链接、定制项与说明格式', async () => {
    const response = await submit({
      ...validPayload,
      email: 'not-an-email',
      phone: 'abc',
      wechat: '12',
      website: 'javascript:alert(1)',
      requestTypes: [],
      description: '太短',
      consent: false,
    }, '203.0.113.10');
    expect(response.status).toBe(400);
    const body = await response.json() as any;
    expect(body.errors.email).toContain('邮箱');
    expect(body.errors.phone).toContain('手机号');
    expect(body.errors.wechat).toContain('微信号');
    expect(body.errors.website).toContain('http');
    expect(body.errors.requestTypes).toContain('至少选择');
    expect(body.errors.description).toContain('10-1500');
    expect(body.errors.consent).toContain('同意');
  });

  it('优先联系方式与联系方式是否填写保持一致', async () => {
    const response = await submit({
      ...validPayload,
      phone: '',
      preferredContact: 'phone',
    }, '203.0.113.11');
    expect(response.status).toBe(400);
    const body = await response.json() as any;
    expect(body.errors.preferredContact).toContain('填写手机号');
  });

  it('合法需求可匿名提交，并仅由平台超级管理员查看和更新', async () => {
    const created = await submit(validPayload, '203.0.113.12');
    expect(created.status).toBe(200);
    const createdBody = await created.json() as any;
    const item = createdBody.item;
    expect(item.referenceNo).toMatch(/^YZ-\d{8}-[A-F0-9]{6,}$/);
    expect(item.phone).toBe('+8613800000000');
    expect(item.requestTypes).toEqual(['skill', 'mcp']);
    expect(item.status).toBe('new');

    const anonymous = await fetch(`${baseUrl}/api/promo/custom-requests/admin/list`, {
      headers: { 'x-real-ip': '203.0.113.12' },
    });
    expect(anonymous.status).toBe(401);

    const denied = await fetch(`${baseUrl}/api/promo/custom-requests/admin/list`, {
      headers: { authorization: `Bearer ${normalToken}`, 'x-real-ip': '203.0.113.12' },
    });
    expect(denied.status).toBe(403);

    const allowed = await fetch(`${baseUrl}/api/promo/custom-requests/admin/list`, {
      headers: { authorization: `Bearer ${superToken}`, 'x-real-ip': '203.0.113.12' },
    });
    expect(allowed.status).toBe(200);
    const allowedBody = await allowed.json() as any;
    expect(allowedBody.requests.some((row: any) => row.id === item.id)).toBe(true);
    expect(allowedBody.counts.new).toBeGreaterThanOrEqual(1);

    const patched = await fetch(`${baseUrl}/api/promo/custom-requests/admin/${item.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${superToken}`,
        'x-real-ip': '203.0.113.12',
      },
      body: JSON.stringify({ status: 'contacted', adminNote: '已通过邮箱回复。' }),
    });
    expect(patched.status).toBe(200);
    const patchedBody = await patched.json() as any;
    expect(patchedBody.item.status).toBe('contacted');
    expect(patchedBody.item.adminNote).toBe('已通过邮箱回复。');
    expect(patchedBody.item.contactedAt).toBeTypeOf('number');
  });

  it('蜜罐字段触发时返回成功但不落库', async () => {
    const response = await submit({
      ...validPayload,
      email: 'spam@example.com',
      hpField: 'https://spam.example.com',
    }, '203.0.113.13');
    expect(response.status).toBe(200);
    const body = await response.json() as any;
    expect(body.item.referenceNo).toBe('YZ-IGNORED');

    const list = await fetch(`${baseUrl}/api/promo/custom-requests/admin/list`, {
      headers: { authorization: `Bearer ${superToken}`, 'x-real-ip': '203.0.113.13' },
    });
    const listBody = await list.json() as any;
    expect(listBody.requests.some((row: any) => row.email === 'spam@example.com')).toBe(false);
  });

  it('同一 IP 十分钟内最多成功提交五次', async () => {
    const ip = '203.0.113.14';
    for (let index = 0; index < 5; index += 1) {
      const response = await submit({ ...validPayload, email: `limit-${index}@example.com` }, ip);
      expect(response.status).toBe(200);
    }
    const blocked = await submit({ ...validPayload, email: 'limit-final@example.com' }, ip);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
  });

  it('统一咨询会话会根据问题自动选择智能体，并在后台保留每次分流', async () => {
    const created = await fetch(`${baseUrl}/api/promo/support/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.20' },
      body: JSON.stringify({ pageUrl: 'https://example.com/promo/contact.html' }),
    });
    expect(created.status).toBe(200);
    const createdBody = await created.json() as any;
    const session = createdBody.session;
    const visitorToken = createdBody.token;
    expect(session.id).toMatch(/[0-9a-f-]{36}/);
    expect(session.agentType).toBe('auto');
    expect(session.agentName).toBe('');
    expect(visitorToken).toHaveLength(48);
    expect(createdBody.messages).toHaveLength(1);
    expect(createdBody.messages[0].content).toContain('选版本');
    expect(createdBody.messages[0].content).toContain('评估定制需求');
    expect(createdBody.messages[0].content).not.toContain('言智客服');
    expect(createdBody.messages[0].content).not.toContain('销售智能体');

    const denied = await fetch(`${baseUrl}/api/promo/support/sessions/${session.id}`, {
      headers: { 'x-promo-session-token': 'wrong-token', 'x-real-ip': '203.0.113.20' },
    });
    expect(denied.status).toBe(403);

    const sent = await fetch(`${baseUrl}/api/promo/support/sessions/${session.id}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-promo-session-token': visitorToken,
        'x-real-ip': '203.0.113.20',
      },
      body: JSON.stringify({ content: '网络版 Windows 客户端一直显示离线，本机文件也打不开。' }),
    });
    expect(sent.status).toBe(200);
    const sentBody = await sent.json() as any;
    expect(sentBody.userMessage.role).toBe('user');
    expect(sentBody.routedAgentType).toBe('service');
    expect(sentBody.routedAgentName).toBe('言智客服');
    expect(sentBody.assistantMessage.role).toBe('assistant');
    expect(sentBody.assistantMessage.agentType).toBe('service');
    expect(sentBody.assistantMessage.agentName).toBe('言智客服');
    expect(sentBody.assistantMessage.content.length).toBeGreaterThan(10);

    const sentSales = await fetch(`${baseUrl}/api/promo/support/sessions/${session.id}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-promo-session-token': visitorToken,
        'x-real-ip': '203.0.113.20',
      },
      body: JSON.stringify({ content: '我是知识类短视频博主，想定制选题和口播稿工作流，预算两万，一个月内上线。' }),
    });
    expect(sentSales.status).toBe(200);
    const sentSalesBody = await sentSales.json() as any;
    expect(sentSalesBody.routedAgentType).toBe('sales');
    expect(sentSalesBody.routedAgentName).toBe('销售智能体');
    expect(sentSalesBody.assistantMessage.agentType).toBe('sales');
    expect(sentSalesBody.assistantMessage.agentName).toBe('销售智能体');

    const history = await fetch(`${baseUrl}/api/promo/support/sessions/${session.id}`, {
      headers: { 'x-promo-session-token': visitorToken, 'x-real-ip': '203.0.113.20' },
    });
    expect(history.status).toBe(200);
    const historyBody = await history.json() as any;
    expect(historyBody.messages).toHaveLength(5);
    expect(historyBody.messages[2].agentType).toBe('service');
    expect(historyBody.messages[4].agentType).toBe('sales');
    expect(historyBody.session.agentType).toBe('sales');
    expect(historyBody.messages[3].content).toContain('短视频博主');
    expect(historyBody.session.summary).toContain('短视频博主');
    expect(['medium', 'high']).toContain(historyBody.session.intentLevel);
    expect(historyBody.session.intentReason.length).toBeGreaterThan(5);
    expect(historyBody.session.nextAction.length).toBeGreaterThan(5);
    expect(historyBody.session.recommendedServices.length).toBeGreaterThan(0);

    const adminDenied = await fetch(`${baseUrl}/api/promo/support/admin/list`, {
      headers: { authorization: `Bearer ${normalToken}`, 'x-real-ip': '203.0.113.20' },
    });
    expect(adminDenied.status).toBe(403);

    const adminList = await fetch(`${baseUrl}/api/promo/support/admin/list`, {
      headers: { authorization: `Bearer ${superToken}`, 'x-real-ip': '203.0.113.21' },
    });
    expect(adminList.status).toBe(200);
    const adminListBody = await adminList.json() as any;
    expect(adminListBody.sessions.some((row: any) => row.id === session.id && row.messageCount === 5)).toBe(true);
    expect(adminListBody.agentCounts.sales).toBeGreaterThanOrEqual(1);

    const adminDetail = await fetch(`${baseUrl}/api/promo/support/admin/${session.id}`, {
      headers: { authorization: `Bearer ${superToken}`, 'x-real-ip': '203.0.113.21' },
    });
    expect(adminDetail.status).toBe(200);
    const adminDetailBody = await adminDetail.json() as any;
    expect(adminDetailBody.messages).toHaveLength(5);
    expect(adminDetailBody.messages[2].agentName).toBe('言智客服');
    expect(adminDetailBody.messages[4].agentName).toBe('销售智能体');

    const patched = await fetch(`${baseUrl}/api/promo/support/admin/${session.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${superToken}`,
        'x-real-ip': '203.0.113.21',
      },
      body: JSON.stringify({ status: 'qualified', adminNote: '已确认为内容团队定制线索。' }),
    });
    expect(patched.status).toBe(200);
    const patchedBody = await patched.json() as any;
    expect(patchedBody.session.status).toBe('qualified');
    expect(patchedBody.session.adminNote).toContain('内容团队');
  });

  it('自动分流会结合当前问题与上一轮上下文', async () => {
    const { routePromoSupportAgent } = await import('../src/services/promo-sales-agent.js');
    expect(routePromoSupportAgent('本地个人版安装后打不开，怎么排查？')).toBe('service');
    expect(routePromoSupportAgent('个人版和企业版怎么选，预算大概两万。')).toBe('sales');
    expect(routePromoSupportAgent('想把内部系统接到 MCP，多少钱？')).toBe('sales');
    expect(routePromoSupportAgent('然后呢', [
      { role: 'assistant', content: '可以继续看发布流程。', agentType: 'sales' },
    ])).toBe('sales');
  });

  it('内置 3 个体验账号都是普通成员，各自隔离且不能改密', async () => {
    const { db } = await import('../src/db.js');
    const { DEMO_ACCOUNTS } = await import('../src/demo-accounts.js');
    const { getWorkspaceContext } = await import('../src/services/enterprise-workspace.js');
    const listed = await fetch(`${baseUrl}/api/promo/demo-accounts`);
    expect(listed.status).toBe(200);
    const listedBody = await listed.json() as any;
    expect(listedBody.accounts).toHaveLength(3);
    expect(listedBody.accounts.map((item: any) => item.username)).toEqual(
      DEMO_ACCOUNTS.map((item) => item.username),
    );

    for (const account of DEMO_ACCOUNTS) {
      const workspace = db.prepare('SELECT id, slug, enabled_modules_json FROM enterprise_workspace WHERE slug = ?')
        .get(account.workspaceSlug) as any;
      expect(workspace).toBeTruthy();
      expect(JSON.parse(workspace.enabled_modules_json)).toEqual(expect.arrayContaining([
        'office', 'efficiency', 'news', 'learning', 'design-studio', 'dev', 'game-studio',
      ]));
      const memberships = db.prepare(
        'SELECT tenant_id, role FROM enterprise_member WHERE user_id = ?',
      ).all(account.id) as Array<{ tenant_id: string; role: string }>;
      expect(memberships).toEqual([{ tenant_id: workspace.id, role: 'member' }]);
      const user = db.prepare('SELECT username, platform_role, must_change_password FROM user WHERE id = ?')
        .get(account.id) as any;
      expect(user.username).toBe(account.username);
      expect(user.platform_role).toBeNull();
      expect(user.must_change_password).toBe(0);
      expect(getWorkspaceContext(account.id, 'ws_default')?.workspace.slug).toBe(account.workspaceSlug);
      expect(getWorkspaceContext(account.id, 'ws_default')?.role).toBe('member');

      const login = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.24' },
        body: JSON.stringify({ username: account.username, password: account.password }),
      });
      expect(login.status).toBe(200);
      const loginBody = await login.json() as any;
      expect(loginBody.isSuperAdmin).toBe(false);
      expect(loginBody.isTenantAdmin).toBe(false);
      expect(loginBody.role).toBe('member');
      expect(loginBody.workspace?.slug).toBe(account.workspaceSlug);
      expect(loginBody.permissions).toEqual(expect.arrayContaining([
        'menu.office',
        'menu.learning',
        'menu.news',
        'menu.efficiency',
        'menu.wf',
        'menu.dev',
        'menu.design-studio',
        'menu.game-studio',
        'menu.models',
        'menu.settings',
      ]));
      expect(loginBody.permissions.some((item: string) => item.startsWith('admin'))).toBe(false);
      const pluginGrant = db.prepare(
        `SELECT 1 FROM resource_acl
          WHERE resource_type = 'plugin' AND resource_id = 'learning-mode' AND user_id = ?`,
      ).get(account.id);
      expect(pluginGrant).toBeTruthy();

      const change = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${loginBody.token}`,
          'x-real-ip': '203.0.113.24',
        },
        body: JSON.stringify({ oldPassword: account.password, newPassword: 'ChangedPassword123' }),
      });
      expect(change.status).toBe(403);
      expect((await change.json() as any).code).toBe('DEMO_ACCOUNT_FIXED');
    }
  });

  it('销售智能体会从大模型 JSON 中提取回复、需求总结和合作意向', async () => {
    const { parsePromoSalesAgentOutput } = await import('../src/services/promo-sales-agent.js');
    const parsed = parsePromoSalesAgentOutput(
      '```json\n{"reply":"可以，建议先做选题 Skill，再接入素材库 MCP。","summary":"知识博主希望定制选题与口播工作流，并接入内部素材库。","intentLevel":"high","intentReason":"明确要求定制并计划一个月内上线。","nextAction":"尽快确认预算和素材库接口。","recommendedServices":["专属 Skill","MCP 服务"]}\n```',
      [
        { role: 'user', content: '我是知识博主，预算两万，想一个月内上线选题和素材库 MCP。' },
      ],
    );
    expect(parsed.content).toContain('选题 Skill');
    expect(parsed.summary).toContain('知识博主');
    expect(parsed.intentLevel).toBe('high');
    expect(parsed.intentReason).toContain('一个月内上线');
    expect(parsed.nextAction).toContain('预算');
    expect(parsed.recommendedServices).toEqual(['专属 Skill', 'MCP 服务']);

    const fallback = parsePromoSalesAgentOutput('普通文本回复', [
      { role: 'user', content: '想了解一下 Skill 和 MCP。' },
    ]);
    expect(fallback.content).toBe('普通文本回复');
    expect(fallback.summary).toContain('Skill 和 MCP');
    expect(fallback.intentLevel).toBe('medium');
  });

  it('言智客服输出走客服分析口径，不复用销售推荐', async () => {
    const { parsePromoAgentOutput } = await import('../src/services/promo-sales-agent.js');
    const parsed = parsePromoAgentOutput(
      '{"reply":"先确认 Windows 客户端是否在线。","summary":"客户端离线且本机文件打不开。","intentLevel":"high","intentReason":"影响本机文件使用。","nextAction":"先检查绑定状态。","recommendedServices":["Windows 客户端与授权工作区"]}',
      [{ role: 'user', content: 'Windows 壳一直离线，文件打不开，比较急。' }],
      'service',
    );
    expect(parsed.content).toContain('Windows 客户端');
    expect(parsed.intentLevel).toBe('high');
    expect(parsed.recommendedServices).toEqual(['Windows 客户端与授权工作区']);

    const fallback = parsePromoAgentOutput('不是 JSON', [
      { role: 'user', content: '模型连接失败，报错了。' },
    ], 'service');
    expect(fallback.summary).toContain('客服咨询');
    expect(fallback.nextAction).toContain('版本');
    expect(fallback.recommendedServices.length).toBeGreaterThan(0);
  });
});
