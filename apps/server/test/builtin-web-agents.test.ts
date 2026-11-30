import { describe, expect, it } from 'vitest';
import {
  WEB_CONNECTOR_AGENT_ID,
  builtinWebAgentDefs,
} from '../src/builtin-web-agents.js';

describe('网页 AI 连接器智能体', () => {
  it('网页模型直接作为主模型，只额外挂载一次生图工具', () => {
    const agent = builtinWebAgentDefs.find((item) => item.id === WEB_CONNECTOR_AGENT_ID);
    expect(agent).toBeTruthy();
    const tools = JSON.parse(String(agent?.builtin_tool_ids || '[]'));
    expect(tools).toContain('api_image_generate');
    expect(tools).not.toContain('api_web_connector_chat');
    expect(tools).not.toContain('api_web_connector_list');
    expect(tools).not.toContain('call_agent');
  });

  it('关闭自动接力并把步数限制在 1 步', () => {
    const agent = builtinWebAgentDefs.find((item) => item.id === WEB_CONNECTOR_AGENT_ID);
    expect(JSON.parse(String(agent?.config_json || '{}'))).toMatchObject({
      maxReActSteps: 1,
      autoContinueMaxRounds: 0,
    });
  });
});
