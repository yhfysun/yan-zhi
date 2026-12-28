import { describe, expect, it } from 'vitest';
import { parseCommunityMcpConfig } from '../src/mcp/community-import.js';

describe('parseCommunityMcpConfig（社区 MCP 配置导入）', () => {
  it('解析标准 mcpServers JSON：stdio + 远程 HTTP', () => {
    const r = parseCommunityMcpConfig(JSON.stringify({
      mcpServers: {
        filesystem: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'], env: { DEBUG: '1' } },
        docs: { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer x' } },
      },
    }));
    expect(r.errors).toEqual([]);
    expect(r.servers).toHaveLength(2);
    const fs = r.servers.find((s) => s.name === 'filesystem')!;
    expect(fs.transport).toBe('stdio');
    expect(fs.command).toBe('npx');
    expect(fs.args).toEqual(['-y', '@modelcontextprotocol/server-filesystem', '/tmp']);
    expect(fs.env).toEqual({ DEBUG: '1' });
    const docs = r.servers.find((s) => s.name === 'docs')!;
    expect(docs.transport).toBe('http');
    expect(docs.url).toBe('https://mcp.example.com/mcp');
    expect(docs.headers).toEqual({ Authorization: 'Bearer x' });
  });

  it('显式 transport/type 覆盖推断（sse / streamable-http）', () => {
    const r = parseCommunityMcpConfig({
      mcpServers: {
        a: { type: 'sse', url: 'https://a.example.com/sse' },
        b: { transport: 'streamable-http', url: 'https://b.example.com/mcp' },
      },
    });
    expect(r.errors).toEqual([]);
    expect(r.servers.map((s) => `${s.name}:${s.transport}`)).toEqual(['a:sse', 'b:http']);
  });

  it('单个服务对象与扁平映射两种形态都能解析', () => {
    const single = parseCommunityMcpConfig({ name: 'solo', command: 'node', args: ['server.js'] });
    expect(single.errors).toEqual([]);
    expect(single.servers[0]).toMatchObject({ name: 'solo', transport: 'stdio', command: 'node' });

    const flat = parseCommunityMcpConfig({ foo: { url: 'https://foo.example.com/mcp' } });
    expect(flat.errors).toEqual([]);
    expect(flat.servers[0]).toMatchObject({ name: 'foo', transport: 'http' });
  });

  it('非法 JSON / 非对象 / 空配置给出明确错误', () => {
    expect(parseCommunityMcpConfig('{oops').errors[0].error).toContain('不是合法的 JSON');
    expect(parseCommunityMcpConfig('[]').errors[0].error).toContain('JSON 对象');
    expect(parseCommunityMcpConfig({ mcpServers: {} }).errors[0].error).toContain('没有找到');
  });

  it('逐条校验：缺 command / 缺 url / 非法 url / 非对象配置', () => {
    const r = parseCommunityMcpConfig({
      mcpServers: {
        ok: { command: 'npx' },
        noCmd: { transport: 'stdio' },
        noUrl: { transport: 'http' },
        badUrl: { url: 'ftp://x' },
        weird: 'not-an-object',
        unknown: { transport: 'carrier-pigeon', url: 'https://x' },
      },
    });
    expect(r.servers.map((s) => s.name)).toEqual(['ok']);
    const names = r.errors.map((e) => e.name).sort();
    expect(names).toEqual(['badUrl', 'noCmd', 'noUrl', 'unknown', 'weird']);
  });
});
