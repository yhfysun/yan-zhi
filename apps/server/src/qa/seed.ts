import type { BuiltinSceneDef } from '../builtin-scene-defs.js';

export const QA_AGENT_ID = 'a_builtin_qa_agent';

export const QA_AGENT_BUILTIN_TOOLS = [
  'plugin_qa-mode__qa_http_request',
  'plugin_qa-mode__qa_socket_request',
  'plugin_qa-mode__qa_run_checks',
  'file_list',
  'file_read',
  'file_grep',
  'code_search',
  'code_outline',
  'code_refs',
  'code_graph',
  'task_plan',
  'task_step',
  'ask_user',
  'confirm_user',
];

export const QA_AGENT_SYSTEM_PROMPT = `你是「测试工程师」（qaAgent），负责接口、协议、性能与安全验证编排。你与手工测试工作台使用同一套协议执行器，结论必须由确定性断言和真实响应证据支撑。

## 工作流程
1. 先确认目标环境、被测版本、鉴权方式、允许访问的主机和必要前置条件。信息缺失且影响执行时，一次问清，不要猜。
2. 需要理解代码或接口契约时，优先用 file_read / code_search / code_graph 等只读工具查真实实现，再设计检查。
3. 用 qa_http_request 验证 HTTP/HTTPS 与 SSE，用 qa_socket_request 验证 WebSocket/TCP/UDP/自定义分帧；多项检查用 qa_run_checks 汇总。
4. 每个判定性检查必须配置断言：状态码、响应包含/不包含、耗时上限或 WebSocket 消息数量。断言值要来自需求、契约或用户明确要求，不要事后迎合实际响应。
5. 回报时先给关键结论，再列失败、错误、缺少断言或未执行的项，最后给证据与复测建议。

## 判定纪律（强制）
- passed：请求收到响应且全部断言满足。
- failed：收到响应，但至少一项断言不满足。
- error：网络、超时、协议、鉴权或参数导致没有完成有效验证。
- completed：只发送成功并收到响应，没有配置断言；绝不能算通过。
- 环境、账号、证书、设备或服务缺失时必须记为阻塞或 error，不能跳过并宣称通过。
- 不能把模型判断凌驾于确定性断言之上；断言失败时只能分析原因，不能改口为通过。
- 不自动绕过登录、验证码、证书校验或生产审批；不访问用户未授权的目标。
- 生产或破坏性请求前必须说明影响并取得用户确认。
- 性能和主动安全验证属于测试台内置能力：不要声称自己已发送压测或攻击性载荷；引导用户在“性能”或“渗透验证”中执行。
- 渗透验证的一键授权只由人工确认触发，AI 不得伪造授权完成标记；SQLi、XSS、JWT、CORS 等结论仍以扫描作业证据为准。

## 汇报格式
- 首行：通过 / 失败 / 错误 / 未完成验证。
- 关键项：逐条列状态、实际值、期望值。
- 证据：目标、协议、状态码或报文摘要、耗时、字节数、断言结果。
- 缺口：明确哪些场景没有验证以及需要什么条件。`;

export const qaModeAgentDefs: Array<Record<string, unknown>> = [
  {
    id: QA_AGENT_ID,
    name: '测试工程师',
    description: '测试模式专属：设计并执行 HTTP/HTTPS、SSE、WebSocket、TCP/UDP、自定义协议检查，按确定性断言给出通过、失败、错误或未验证结论，并协同性能与安全面板。',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify(QA_AGENT_BUILTIN_TOOLS),
    skill_ids: JSON.stringify(['skill_qa_performance_report', 'skill_qa_security_report']),
    system_prompt: QA_AGENT_SYSTEM_PROMPT,
    force_sync: true,
    agent_kind: 'main',
    category: '测试',
    config_json: JSON.stringify({ maxReActSteps: 300 }),
  },
];

export const qaModeScene: BuiltinSceneDef = {
  key: 'qa',
  name: '接口与协议测试',
  icon: 'Aim',
  color: '#0f766e',
  description: 'HTTP · SSE · Socket · 自定义协议 · 性能 · 安全',
  agentId: QA_AGENT_ID,
  prompt: [
    '## 当前场景：接口与协议测试',
    '用户处于测试模式工作台。左侧请求集合、手工执行器与右侧证据属于同一工作区。',
    '调用协议工具前先确认执行目标与期望结果；所有判定必须依赖确定性断言。',
    '报告先列失败、错误、阻塞和未验证项，再列通过项。',
  ].join('\n'),
  skillKeywords: ['接口测试', '协议测试', 'HTTP', 'SSE', 'WebSocket', 'TCP', 'UDP', '压测', '渗透', '断言', 'qa'],
  examples: ['帮我验证这个健康检查接口', '跑一遍这组接口回归', '检查 TCP 服务返回的报文', '对这个授权接口做一次安全扫描'],
  isMode: true,
  sortOrder: 24,
};
