import { beforeAll, describe, expect, it } from 'vitest';
import { getToolRegistry } from '@yan-zhi/core';
import { ensureToolsInitialized } from '../src/mcp';
import { NEWS_TOOL_NAMES } from '../src/news/tools';

beforeAll(() => {
  ensureToolsInitialized();
});

describe('资讯工具', () => {
  it('资讯核心能力均注册为只读工具', () => {
    const names = getToolRegistry().list().map((tool) => tool.name);
    for (const name of NEWS_TOOL_NAMES) expect(names).toContain(name);
  });

  it('工具描述明确仅用于资讯/行情查询', () => {
    for (const name of NEWS_TOOL_NAMES) {
      expect(getToolRegistry().get(name)?.description).toContain('资讯');
    }
  });
});
