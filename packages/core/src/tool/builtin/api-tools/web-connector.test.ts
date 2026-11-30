import { describe, expect, it } from 'vitest';
import { getApiToolRegistry } from './index.js';

describe('网页连接器 API 工具', () => {
  it('注册连接器列表与一次性问答工具', () => {
    const names = (getApiToolRegistry().get('web-connector') || []).map((tool) => tool.name);
    expect(names).toContain('api_web_connector_list');
    expect(names).toContain('api_web_connector_chat');
  });

  it('一次性问答要求显式 prompt', () => {
    const tool = (getApiToolRegistry().get('web-connector') || [])
      .find((item) => item.name === 'api_web_connector_chat');
    expect((tool?.inputSchema as any)?.required).toContain('prompt');
  });
});
