export interface AgentPluginManifestSummary {
  name: string;
  version: string;
  description: string;
  license: string;
  standard: 'agent-plugins-1.0';
}

export function parseAgentPluginManifest(raw: string): AgentPluginManifestSummary | null {
  try {
    const parsed = JSON.parse(String(raw || '')) as Record<string, unknown>;
    const schema = String(parsed.$schema || '');
    if (!schema.includes('agent-plugins.org/schemas/1.0.0/plugin.schema.json')) return null;
    const name = String(parsed.name || '').trim();
    if (!name) return null;
    return {
      name,
      version: String(parsed.version || '').trim(),
      description: String(parsed.description || '').trim(),
      license: String(parsed.license || '').trim(),
      standard: 'agent-plugins-1.0',
    };
  } catch {
    return null;
  }
}

export function agentPluginIgnoredEntryKinds(paths: string[]): string[] {
  const ignored = new Set<string>();
  for (const raw of paths) {
    const path = String(raw || '').replace(/\\/g, '/').toLowerCase();
    if (path.endsWith('.mcp.json') || path === '.mcp.json') ignored.add('MCP 配置');
    if (/(^|\/)\.claude-plugin\//.test(path) || /(^|\/)\.codex-plugin\//.test(path)) {
      if (!path.endsWith('plugin.json')) ignored.add('客户端插件配置');
    }
    if (/\.(?:sh|bash|zsh|ps1|bat|cmd|exe|dll|py|js|mjs|cjs)$/.test(path)) ignored.add('脚本/可执行文件');
    if (/(^|\/)(hooks?|\.git\/hooks)\//.test(path)) ignored.add('Hook');
    if (/(^|\/)mcp\/(?:server|index)\.(?:js|ts|py)$/.test(path)) ignored.add('MCP 服务代码');
  }
  return [...ignored];
}
