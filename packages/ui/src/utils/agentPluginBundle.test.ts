import { describe, expect, it } from 'vitest';
import {
  agentPluginIgnoredEntryKinds,
  parseAgentPluginManifest,
} from './agentPluginBundle';

describe('Agent Plugins 1.0 清单', () => {
  it('识别规范清单并保留名称、版本、描述和许可证', () => {
    const manifest = parseAgentPluginManifest(JSON.stringify({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      name: 'cinetic',
      version: '3.0.0',
      description: 'Motion design',
      license: 'MIT',
    }));
    expect(manifest).toEqual({
      name: 'cinetic',
      version: '3.0.0',
      description: 'Motion design',
      license: 'MIT',
      standard: 'agent-plugins-1.0',
    });
    expect(parseAgentPluginManifest('{"name":"ordinary"}')).toBeNull();
  });

  it('列出不会自动启用的高风险包内容', () => {
    expect(agentPluginIgnoredEntryKinds([
      'skills/demo/SKILL.md',
      '.mcp.json',
      'hooks/pre.sh',
      'scripts/run.py',
      '.codex-plugin/plugin.json',
      'mcp/server.js',
    ])).toEqual(expect.arrayContaining(['MCP 配置', 'Hook', '脚本/可执行文件', 'MCP 服务代码']));
  });
});
