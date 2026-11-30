import type { ToolDefinition } from '../../types';
import type { ApiModuleName } from './index';

export function registerWebConnectorTools(m: Map<ApiModuleName, ToolDefinition[]>) {
  m.set('web-connector', [
    {
      name: 'api_web_connector_list',
      description:
        '列出应用内已配置的网页型 AI 连接器（天材 AI、豆包、千问、WorkBuddy 等模板）及剩余额度。'
        + '网页连接器不是 OpenAI 兼容模型，不应在通用模型下拉中使用；专用网页问答智能体会通过它执行一次性问答。',
      inputSchema: {
        type: 'object',
        properties: {},
        required: [],
      },
    },
    {
      name: 'api_web_connector_chat',
      description:
        '通过网页型 AI 连接器提交**一次**问题并返回完整回答。'
        + '每次调用只发送一次、不循环纠正、不自动追问；失败或额度不足会直接返回原因。'
        + '先用 api_web_connector_list 获取 connectorId 和可选 model；不传 connectorId 时使用首个可用连接器。',
      inputSchema: {
        type: 'object',
        properties: {
          connectorId: { type: 'string', description: '网页连接器平台 ID（api_web_connector_list 返回）' },
          model: { type: 'string', description: '可选模型 ID，如 gpt-6-thinking、deepseek-v4-flash；不传用连接器默认模型' },
          prompt: { type: 'string', description: '要一次性发送给网页 AI 的完整问题' },
        },
        required: ['prompt'],
      },
    },
  ]);
}
