import { beforeAll, describe, expect, it } from 'vitest';
import { canonicalToolName, getApiToolRegistry, getToolRegistry, registerManagementToolsSync } from '@yan-zhi/core';
import { isApiExecutableTool, SUPPORTED_API_TOOLS } from '../src/mcp/api-tool-executor';

beforeAll(() => {
  registerManagementToolsSync(getToolRegistry(), () => null, () => []);
});

describe('工具发现名称统一', () => {
  it('旧名称全部映射到新名称', () => {
    expect(canonicalToolName('get_api_tools')).toBe('tool_list');
    expect(canonicalToolName('api_tool_search')).toBe('tool_search');
    expect(canonicalToolName('api_tool_detail')).toBe('tool_detail');
    expect(canonicalToolName('file_read')).toBe('file_read');
  });

  it('内置工具注册表只暴露 tool_list，不再暴露 get_api_tools', () => {
    const names = getToolRegistry().list().map((tool) => tool.name);
    expect(names).toContain('tool_list');
    expect(names).toContain('team_list');
    expect(names).toContain('agent_search');
    expect(names).not.toContain('get_api_tools');
  });

  it('API 工具注册表暴露 tool_search / tool_detail', () => {
    const names = [...getApiToolRegistry().values()].flat().map((tool) => tool.name);
    expect(names).toContain('tool_search');
    expect(names).toContain('tool_detail');
    expect(names).toContain('api_codex_web_search');
    expect(names).toContain('api_codex_image_generate');
    expect(names).not.toContain('api_tool_search');
    expect(names).not.toContain('api_tool_detail');
  });

  it('旧 API 工具名仍能解析为可执行别名', () => {
    expect(SUPPORTED_API_TOOLS.has('tool_search')).toBe(true);
    expect(SUPPORTED_API_TOOLS.has('tool_detail')).toBe(true);
    expect(isApiExecutableTool('api_tool_search')).toBe(true);
    expect(isApiExecutableTool('api_tool_detail')).toBe(true);
    expect(SUPPORTED_API_TOOLS.has('api_codex_web_search')).toBe(true);
    expect(SUPPORTED_API_TOOLS.has('api_codex_image_generate')).toBe(true);
  });
});
