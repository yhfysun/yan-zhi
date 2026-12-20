/**
 * 连接器市场目录：锁定「GitHub 双轨 + T1 远程连接器」的关键不变量。
 *
 * ★ 为什么写成数据层永久断言：连接器目录是最容易被「顺手加一条、少写一项引导」改坏的地方。
 *   这里把红线（自备凭据类必须带分步申请引导）和端点正确性钉死，回归时立刻暴露。
 */
import { describe, it, expect } from 'vitest';
import {
  BUILTIN_MCP_CONNECTOR_TEMPLATES, findBuiltinMcpConnectorTemplate, resolveInstallMode,
} from '../src/mcp/builtin-connectors.js';

function normUrl(u: string): string {
  return String(u || '').trim().replace(/\/+$/, '').toLowerCase();
}

describe('内置连接器市场目录', () => {
  it('含 GitHub（OAuth 一键）：官方远程端点 + OAuth2.1 动态注册', () => {
    const gh = findBuiltinMcpConnectorTemplate('github');
    expect(gh).toBeTruthy();
    expect(normUrl(gh!.url || '')).toBe('https://api.githubcopilot.com/mcp');
    expect(gh!.auth.mode).toBe('oauth2.1');
    expect(gh!.auth.dynamicClientRegistration).toBe(true);
    expect(resolveInstallMode(gh!)).toBe('oauth');
    expect(gh!.transport).toBe('http');
  });

  it('含 GitHub（访问令牌）：同一端点、auth none、bearer 头注入', () => {
    const pat = findBuiltinMcpConnectorTemplate('github-pat');
    expect(pat).toBeTruthy();
    expect(normUrl(pat!.url || '')).toBe('https://api.githubcopilot.com/mcp');
    expect(pat!.auth.mode).toBe('none');
    expect(resolveInstallMode(pat!)).toBe('token');
    expect(pat!.credentialScheme).toBe('bearer');
    // 与 OAuth 卡共享端点，靠 name 区分（前端按 url+name 匹配已装连接）
    const gh = findBuiltinMcpConnectorTemplate('github');
    expect(pat!.name).not.toBe(gh!.name);
  });

  it('含 T1 远程连接器 Notion / Sentry / Linear / Figma / Vercel / Cloudflare / Supabase / Stripe / Atlassian，均走 OAuth2.1', () => {
    const expectUrl: Record<string, string> = {
      notion: 'https://mcp.notion.com/mcp',
      sentry: 'https://mcp.sentry.dev/mcp',
      linear: 'https://mcp.linear.app/mcp',
      figma: 'https://mcp.figma.com/mcp',
      vercel: 'https://mcp.vercel.com',
      cloudflare: 'https://mcp.cloudflare.com/mcp',
      supabase: 'https://mcp.supabase.com/mcp',
      stripe: 'https://mcp.stripe.com',
      atlassian: 'https://mcp.atlassian.com/v2/mcp',
    };
    for (const [id, url] of Object.entries(expectUrl)) {
      const t = findBuiltinMcpConnectorTemplate(id);
      expect(t, `缺少连接器 ${id}`).toBeTruthy();
      expect(normUrl(t!.url || ''), `${id} 端点`).toBe(url);
      expect(t!.auth.mode, `${id} 授权模式`).toBe('oauth2.1');
      expect(resolveInstallMode(t!), `${id} 安装方式`).toBe('oauth');
    }
  });

  it('含 Zapier：manual + urlEditable，且带「去生成专属端点」引导', () => {
    const z = findBuiltinMcpConnectorTemplate('zapier');
    expect(z).toBeTruthy();
    expect(resolveInstallMode(z!)).toBe('manual');
    expect(z!.urlEditable).toBe(true);
    expect(/^https:\/\//.test(z!.url || '')).toBe(true);
    // 红线：自备专属端点类也要给「去哪拿/怎么生成」的引导
    expect(z!.authGuide?.whereUrl && /^https:\/\//.test(z!.authGuide!.whereUrl)).toBe(true);
    expect((z!.authGuide?.steps || []).length >= 1).toBe(true);
  });

  it('红线：所有「自备凭据」类连接器必须自带分步申请引导（prepare/steps/whereUrl）', () => {
    for (const t of BUILTIN_MCP_CONNECTOR_TEMPLATES) {
      if (resolveInstallMode(t) !== 'token') continue;
      const g = t.authGuide;
      expect(g, `${t.name} 缺 authGuide`).toBeTruthy();
      expect(g!.steps && g!.steps.length >= 1, `${t.name} 缺申请步骤`).toBe(true);
      expect(/^https?:\/\//.test(g!.whereUrl || ''), `${t.name} 缺一键跳转申请页`).toBe(true);
      expect(!!g!.prepare, `${t.name} 缺「准备什么」`).toBe(true);
    }
    // GitHub PAT 是 token 类，确实在目录里且带引导
    expect(resolveInstallMode(findBuiltinMcpConnectorTemplate('github-pat')!)).toBe('token');
  });

  it('模板只描述连接层，不硬编码工具清单 / 模型名', () => {
    // 工具一律运行时 tools/list 发现；这里断言结构里没有任何 tools 字段泄漏
    for (const t of BUILTIN_MCP_CONNECTOR_TEMPLATES) {
      expect('tools' in t, `${t.name} 不应硬编码工具清单`).toBe(false);
    }
  });

  it('resolveInstallMode：显式 install 优先，否则按 auth.mode 兜底', () => {
    expect(resolveInstallMode({ auth: { mode: 'oauth2.1', dynamicClientRegistration: true }, install: 'manual' } as any)).toBe('manual');
    expect(resolveInstallMode({ auth: { mode: 'oauth2.1', dynamicClientRegistration: true } } as any)).toBe('oauth');
    expect(resolveInstallMode({ auth: { mode: 'none', dynamicClientRegistration: false } } as any)).toBe('manual');
  });
});
