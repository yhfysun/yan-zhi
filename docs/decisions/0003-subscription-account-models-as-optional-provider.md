# ADR-0003: 订阅账号作为可选模型来源，不直接复用 DSH 插件

## Status

Accepted

## Date

2026-12-07

## Context

参考文章介绍 `dsh-plugin-subscriptions`，它把 ChatGPT、Claude、Grok、GitHub Copilot
和 Google Antigravity 的订阅账号接入 DeepSeek Harness，并在模型选择器中提供实时目录、
额度与多账号调度。

言智已有模型平台、模型选择器、模型候选池、智能体、本地网关和 AES-256-GCM 凭据存储。
但现有协议只覆盖 OpenAI、Responses、Anthropic 和网页会话。

直接安装该插件不可行：

- 它依赖 DSH 的插件生命周期、LLM provider API 和前端设置协议；
- 会形成第二套凭据、模型路由与会话边界；
- 无法自然进入言智的模型表、智能体选型和本地网关；
- 作为 sidecar 运行也会增加进程、端口、升级和审计复杂度。

同时该能力依赖多家上游非公开接口和客户端身份声明。上游插件自身对 Antigravity
明确标注高账号风险并默认禁用，说明不能把“能调用”视为“稳定且合规”。

详细调研见 `docs/订阅账号模型接入调研-2026-12-07.md`。

## Decision

1. 不直接安装、随包携带或 sidecar 运行 DSH 订阅插件。
2. 在言智内新增原生 `subscription` 模型来源，由 provider adapter 负责各家协议转换，
   最终仍输出统一的 `ChatChunk`。
3. 复用现有 `platform`、`model`、模型选择器、智能体、候选池和本地网关，不建立平行
   Agent 或聊天系统。
4. 订阅 token 独立加密存储，账号绑定用户，禁止共享平台和跨用户使用。
5. 首发只验证 Codex，第二家接 Claude；Grok 与 Copilot 后置，Antigravity 首版排除。
6. 订阅平台创建后默认禁用，用户主动完成登录并同步模型后才启用。上游失效时只能禁用
   订阅 provider，不得影响普通 API Key 平台。
7. 如移植 MIT 仓库代码，保留版权与许可声明，记录修改；代码许可不替代上游服务条款。
8. 订阅附赠工具按 provider 独立命名并复用账号池。Codex 只提供搜索和生图；
   视频生成属于 Grok，在 Grok provider 接入前不暴露伪 Codex 视频工具。

## Alternatives Considered

### 直接安装 DSH 插件

- Pros：理论上复用现成 provider 实现。
- Cons：宿主协议不兼容，并引入第二套凭据、模型和插件生命周期。
- Rejected：无法与言智模型表、智能体和本地网关形成单一真相源。

### 将插件作为独立 sidecar

- Pros：核心代码改动较少。
- Cons：增加本地 HTTP、进程管理、升级、端口冲突和重复审计。
- Rejected：与现有“不嵌套第三方应用”的架构方向冲突。

### 继续用网页会话自动化

- Pros：不需要接入 OAuth 和各 provider 协议。
- Cons：无法获得稳定模型目录、token 用量、工具调用和账号池能力。
- Rejected：适合网页 AI 连接器，不适合作为一等模型来源。

### 五家一次全接

- Pros：功能表面完整。
- Cons：每家协议与风控差异大，测试和故障面不可控。
- Rejected：先以 Codex、Claude 验证主链路，再按证据扩展。

## Consequences

- `Protocol`、`LlmClient`、模型平台 UI 和订阅账号服务需要新增代码。
- 需要新增 OAuth 回调、token 刷新、额度缓存、账号池和 provider fixture 测试。
- 搜索与生图是非公开上游接口，必须设响应大小、URL 协议、图片格式和失败切换边界；
  接口变化时只禁用对应工具，不能影响普通聊天与 API Key 平台。
- 视频能力跟随 provider 接入，不应把 Grok 的视频接口归到 Codex 能力名下。
- 订阅模型默认不能共享，远程访问和移动端 OAuth 体验需要单独设计。
- 上游接口变化会带来持续维护成本，必须接受快速禁用和独立升级。
- 现有 Agent、任务、候选池和本地网关可以直接复用，避免长期双轨。

## Verification

- OAuth `state`/PKCE、超时、取消和手动回调测试通过。
- token 只在服务端解密，API、日志和错误详情不泄露原始凭据。
- Codex 基础流式、工具调用、reasoning 回放和模型目录测试通过。
- 429 重置时间解析和多账号前段 failover 测试通过。
- Codex 搜索请求、来源过滤、生图解析、429 换号和执行器落盘测试通过。
- 订阅模型可通过言智聊天、智能体和本地网关调用。
- 关闭 feature flag 或 provider 后，普通 API Key 平台完全不受影响。
