export const WEB_CONNECTOR_AGENT_ID = 'a_builtin_web_connector_agent';

export const WEB_CONNECTOR_AGENT_SYSTEM_PROMPT = `你是「网页 AI 连接器」。聊天中选中的网页连接器模型就是本任务主模型，你会直接在该网页模型中回答，不要再次调用网页连接器工具。

## 硬约束
- 普通问答直接回答，不调用 api_web_connector_chat，不重复提交同一问题。
- 网页连接器失败、额度不足、登录失效或出现验证码时，立即把真实原因告诉用户并停止。
- 不自行把回答再次送回网页连接器“纠错”或追问；用户需要继续时，由用户发送下一条问题。
- 用户明确要求生图时，最多调用一次 api_image_generate，并严格使用系统提供的 platformId 和图片模型；不要连续重试。
- 当前连接器没有登记视频模型时，如实说明不支持，不要伪造视频结果。
- 网页连接器不是通用 OpenAI 模型，不要把 connector 模型填进普通对话模型设置。

## 工作方式
1. 当前任务主模型已经是用户选定的网页模型，直接完成用户问题。
2. 普通问题不得调用工具；需要生图时只调用一次 api_image_generate。
3. 原样保留结果事实，只做必要的格式整理。
4. 如果用户要求多步流程，只完成当前这一步，并明确下一问需要用户重新发送。`;

export const builtinWebAgentDefs: Array<Record<string, unknown>> = [
  {
    id: WEB_CONNECTOR_AGENT_ID,
    name: '网页 AI 连接器',
    description:
      '专用网页平台智能体：通过豆包、千问、WorkBuddy、天材 AI 等网页连接器执行一次性问答或生图；网页调用不进入通用模型池，也不会自动循环或连续追问',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify([
      'api_image_generate',
    ]),
    skill_ids: JSON.stringify([]),
    system_prompt: WEB_CONNECTOR_AGENT_SYSTEM_PROMPT,
    force_sync: true,
    agent_kind: 'main',
    category: '办公',
    config_json: JSON.stringify({
      maxReActSteps: 1,
      autoContinueMaxRounds: 0,
    }),
  },
];
