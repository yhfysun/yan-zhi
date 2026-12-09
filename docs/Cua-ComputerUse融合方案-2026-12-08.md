# Cua Computer Use 融合方案

> 日期：2026-12-08
>
> 状态：P0 已实测通过；P1 双后端 + P3 草稿闭环已落地（见 §14）；P2 产品界面待排期
>
> 范围：方案 + P0/P1/P3 实现
>
> 调研对象：[《震撼！一个开源项目让 Gemini、WorkBuddy、DSH 都支持 Computer Use！》](https://mp.weixin.qq.com/s/yEVK2ilUFuH7hVdg1KT1Bg)

## 0. 结论先行

这个能力值得接入，但不应该把 Cua Spaces 整套产品直接嵌入言智。

推荐方向是：

> **把 Cua Driver 作为现有“电脑使用”插件的第二执行后端，复用言智已有的会话、授权、急停、审计和桌面能力桥；由言智补齐后台操作、状态验证、操作留痕和人机接管体验。**

Cua 本身不是大模型，而是 Computer Use 的执行层。它提供桌面观察、窗口和控件访问、键鼠输入、状态验证、轨迹记录和跨平台适配。接入后真正提升的是：

1. Agent 操作本机应用时默认不抢焦点、不移动用户鼠标。
2. 常见 UIA 和 Chromium 应用有更稳定的窗口快照与元素定位。
3. 失败时返回结构化拒绝码，不再靠模型猜测是否成功。
4. 动作完成后可以用确定性状态验证，而不是只看“工具调用没有报错”。
5. 可以记录动作、截图和验收证据，为失败诊断和固定流程沉淀提供基础。

## 1. 外部调研

### 1.1 Cua 是什么

Cua 是面向 Computer Use 的开发工具集合，主要包括：

| 组件 | 作用 | 是否建议接入 |
| --- | --- | --- |
| Cua Driver | 操作 macOS、Windows、Linux 本机应用，支持 CLI、MCP 和应用 SDK | 推荐，首版核心依赖 |
| Cua SDK | 管理本地或云端沙箱、文件、命令、截图、输入和流媒体 | 暂缓，后续评估隔离任务 |
| Cua Bench | 固定任务环境、评分规则、轨迹导出和 Agent 评测 | 借鉴机制，不直接引入完整产品 |
| Cua Spaces | 供人和 Agent 共用的远程桌面、Teleport、多人光标 | 不纳入首版 |

### 1.2 关键事实与能力边界

截至 2026-12-08：

- 当前 npm 最新版 `@trycua/cua-driver` 为 `0.73.6`（初稿 0.73.3 已过时，2026-12-09 核实），许可证为 MIT。
- Driver 内嵌 SDK 可在本机直接工作（见 §14.1），不必依赖独立 `cua-driver` 可执行文件；生产接入仍须锁定精确版本、校验 checksum，并做灰度升级。
- Windows 为正式支持平台，覆盖 Win32、UI Automation、Electron、Tauri、WPF、WinUI 3 和 WebView2。
- Driver 默认使用后台投递。后台无法完成时返回 `background_unavailable` 等结构化错误，再由调用方决定是否升级为前台操作。
- Chrome 和 Edge 的 Windows 快照、导航、输入、后台点击、下载、文件选择和多标签能力已有官方验证。
- Electron、部分 Chromium 内容和传统 Win32 快捷键可能无法后台投递，需要显式前台降级。
- 低完整性进程不能向管理员权限应用注入输入，这是 Windows UIPI 边界，不能通过重试解决。
- 锁屏、UAC、系统凭据提示和系统安全确认不属于自动化允许范围。

### 1.3 对言智最有价值的四项能力

#### 后台优先

当前原生实现大量依赖“激活窗口、移动光标、注入全局输入”。Cua Driver 优先通过 UIA 或窗口消息执行，成功时不改变用户当前焦点。

言智应采用固定升级顺序：

1. 元素语义动作。
2. 后台像素动作。
3. 前台动作，仅在前两级明确失败后执行。
4. 人工接管。

#### 状态验证

Cua Driver 的 `verify_state` 支持对精确窗口执行有界条件判断，结论分为：

- 已满足。
- 未满足。
- 未知。

“未知”不能被当成成功。这一点应直接写入言智的任务完成语义。

#### 批量动作与观察

`run_steps` 可在一次调用中执行固定动作序列，并在末尾返回窗口变化。它适合已发布固定流程，不适合直接替代当前交互式“一次动作、一次审批”的安全模型。

首版不向模型开放通用批量动作。P1 只允许读取和低风险本地写入类步骤使用批量能力，且每个步骤仍要单独写入审计。

#### 操作轨迹

Cua Driver 可以记录每一轮动作、前后状态、截图和可选视频。录制支持把密码、Token 等敏感值在动作 JSON 中替换为 `[redacted]`，但截图和视频不会被自动脱敏。

言智只能保存业务必要证据。敏感输入期间必须暂停录屏，或在操作前隐藏敏感窗口。

### 1.4 许可证判断

| 组件 | 许可证 | 结论 |
| --- | --- | --- |
| Cua Driver | MIT | 可以随桌面端分发或作为独立 Sidecar 调用 |
| Cua SDK | MIT | 后续可用于隔离沙箱 |
| Cua Bench | MIT | 可以实现同类评测机制 |
| Cua Spaces | FSL-1.1-MIT | 首版不复制、不分发、不提供同类托管服务 |
| Cua Driver Bench | FSL-1.1-MIT | 不接入 |
| `cua-perception` | 含 AGPL-3.0 组件 | 默认安装包不得包含 |

## 2. 当前仓库审计

### 2.1 已经具备的能力

| 能力 | 当前实现 | 可复用部分 |
| --- | --- | --- |
| 电脑操作工具面 | `apps/server/src/plugins/computer-use.ts` | 截图、窗口枚举、UIA、点击、输入、快捷键 |
| 会话控制 | `apps/server/src/plugins/computer-control-session.ts` | 观察版本、引用过期检查、串行动作、接管状态机 |
| 应用授权 | `apps/server/src/plugins/computer-control-policy.ts` | 按设备和应用保存允许记录 |
| 高危确认 | `computer_control_act` 的 `effect/preapproved` | 发送、删除、支付、安全设置动作确认 |
| 急停 | `Ctrl+Alt+Esc` 全局热键 | 冻结输入、结束会话、关闭黄色目标框 |
| 审计 | `plugin_storage.audit` | 保存动作、结果、目标和错误 |
| 本机执行桥 | `apps/desktop/desktop-capability-relay.cjs` | 远程后端把工具调用送回用户本机 |
| 桌面运行时 | `apps/desktop/local-capabilities.entry.mjs` | 启动电脑使用和远控插件的最小宿主 |
| 固定脚本 RPA | `AutomationWorkbench` 与 `rpa_*` 工具 | 版本、试跑、发布、定时运行和运行记录 |
| 实时远控 | `remote-control` 插件 | WebRTC 画面、人工操控和局域网配对 |

关键代码位置：

- 会话式控制工具：`apps/server/src/plugins/computer-use.ts:2834`
- 会话状态机：`apps/server/src/plugins/computer-control-session.ts:124`
- 远程后端到本机的执行路由：`apps/server/src/plugins/computer-use.ts:543`
- 桌面能力桥：`apps/desktop/desktop-capability-relay.cjs:1`
- 本机能力运行时：`apps/desktop/local-capabilities.entry.mjs:307`
- RPA 模式定义：`build/modes.catalog.json:72`

### 2.2 当前短板

1. Windows 原生路径通常先激活窗口，再移动真实光标和注入输入。
2. UIA 控件树、截图和动作回执没有统一的跨平台 Driver 抽象。
3. 动作“执行成功”和任务“目标达成”仍靠后续观察与模型判断。
4. 没有统一的任务验收规则。
5. 没有从一次真实操作直接生成“可重跑任务草稿”的闭环。
6. 浏览器已有 pageAgent，桌面端仍缺接近 Cua 的状态快照和结构化拒绝体验。

## 3. 方案选择

| 方案 | 描述 | 结论 |
| --- | --- | --- |
| A. 直接嵌入 Cua Spaces | 把整套远程桌面和 Spaces 应用并入言智 | 不推荐，FSL、体积、部署和产品重叠都过高 |
| B. Cua Driver 作为第二后端 | 保留现有控制面，只替换或扩大执行层 | 推荐 |
| C. 继续只维护原生 PowerShell + UIA | 不增加外部依赖 | 可作为兼容后端，但无法快速补齐后台投递和跨平台能力 |
| D. 首版直接做云主机或虚拟机沙箱 | 使用 Cua SDK 创建独立桌面 | 暂缓，运维和成本高，先验证本机价值 |

最终选择：**B + C 双后端，自动选择并允许回退。**

## 4. 目标架构

```text
┌─────────────────────────────────────────────────────┐
│ 聊天 / 自动化工作台                                 │
│ 电脑操作面板：观察、批准、接管、停止、证据时间线      │
└──────────────────────┬──────────────────────────────┘
                       │
┌──────────────────────▼──────────────────────────────┐
│ 言智统一控制面                                      │
│ computer_control_start / observe / act / verify      │
│ 会话状态、应用授权、动作分级、急停、审计              │
└──────────────────────┬──────────────────────────────┘
                       │
┌──────────────────────▼──────────────────────────────┐
│ ComputerBackendRouter                               │
│ auto / cua-driver / native                          │
└──────────────┬──────────────────────┬───────────────┘
               │                      │
┌──────────────▼──────────┐  ┌────────▼──────────────┐
│ CuaDriverBackend        │  │ NativeWindowsBackend   │
│ stdio MCP Sidecar       │  │ PowerShell + UIA       │
│ background / verify     │  │ 兼容与降级             │
└──────────────┬──────────┘  └────────┬──────────────┘
               │                      │
┌──────────────▼──────────────────────▼───────────────┐
│ 用户本机                                            │
│ Cua Driver 进程 / 原生输入代理 / 桌面能力桥          │
└─────────────────────────────────────────────────────┘
```

## 5. 核心接口设计

### 5.1 后端抽象

新增 `apps/server/src/plugins/computer-backends/`：

```ts
export type ComputerBackendId = 'auto' | 'cua-driver' | 'native';

export interface ComputerBackend {
  probe(): Promise<ComputerBackendStatus>;
  listWindows(query: WindowQuery): Promise<ControlWindow[]>;
  snapshot(window: ControlWindow): Promise<BackendObservation>;
  act(action: BackendAction): Promise<BackendActionResult>;
  verify(window: ControlWindow, expectations: VerifyPredicate[]): Promise<VerifyResult>;
  startRecording?(options: RecordingOptions): Promise<void>;
  stopRecording?(): Promise<RecordingResult>;
  dispose(): Promise<void>;
}
```

首版只保留两个实现：

- `CuaDriverBackend`
- `NativeWindowsBackend`

### 5.2 状态映射

| 言智概念 | Cua Driver 对应值 |
| --- | --- |
| `ControlWindow.pid` | `pid` |
| `ControlWindow.id` | `window_id` |
| `observation.version` | `snapshot_id` 或 `ui_tree_revision` |
| `observation.ref` | `element_token` |
| `screenshotId` | `capture_id` |
| `background` | `delivery_mode=background` |
| `foreground` | `delivery_mode=foreground` |
| `verify_state` | `verify_result`: satisfied / unsatisfied / unknown |

继续沿用现有 `assertObservationReferences()`。任何新快照替换旧快照后，旧坐标、元素引用和截图都不得继续用于动作。

### 5.3 新增工具

| 工具 | 作用 |
| --- | --- |
| `computer_control_verify` | 对当前窗口执行结构化完成条件判断 |
| `computer_control_record_start` | 开始保存动作、截图和状态证据 |
| `computer_control_record_stop` | 停止记录并登记证明文件 |
| `computer_control_backend_status` | 返回当前后端、驱动版本、可用能力和限制 |

暂不新增通用 `computer_control_run_steps`。固定批量步骤先进入 RPA 流程，交互式 Agent 仍坚持“一次动作、一次检查、必要时一次审批”。

## 6. 执行策略

### 6.1 后端选择

默认 `auto`：

1. Cua Driver 已安装、版本匹配且健康检查通过。
2. 目标应用和动作被 Cua 支持。
3. 使用 Cua 执行。
4. 否则使用现有原生后端。
5. 两者都不满足时，明确报错，不允许静默假装成功。

### 6.2 前台降级

固定规则：

1. 所有动作先尝试后台。
2. 只有收到 `background_unavailable`、已验证 no-op 或同等结构化拒绝时，才允许前台重试。
3. `read` 和 `local_write` 可在用户已授权应用后自动前台重试，但界面必须显示状态。
4. `external_send`、`destructive`、`financial`、`security_or_auth`、`unknown` 必须重新确认。
5. 管理员权限、UAC、系统安全提示和锁屏一律拒绝。

### 6.3 接管

复用现有 `computer_control_handoff`：

- `take`：冻结 AI 输入，用户直接操作目标窗口。
- `return`：清除旧观察、旧元素引用和旧坐标，要求重新 observe。
- 用户接管期间禁止任何 Cua 输入动作。
- 面板必须持续显示“AI 已暂停，等待你交还控制”。

### 6.4 验收

验收结论固定为：

```ts
type VerifyStatus = 'satisfied' | 'unsatisfied' | 'unknown';
```

规则：

- `satisfied`：任务完成。
- `unsatisfied`：任务未完成，允许有限重试或提示用户。
- `unknown`：不能判定完成，必须补证据或转人工。

首版支持的验收条件：

- 窗口存在，标题或进程匹配。
- UIA 元素存在、可见、可操作或文本匹配。
- 文件存在、非空、哈希匹配或修改时间更新。
- 指定进程状态变化。
- 截图人工确认。

## 7. 产品体验

### 7.1 首版不新增一级模式

首版把能力融入现有入口：

1. 聊天中的电脑操作卡片。
2. 插件管理页的“电脑操作状态”。
3. 自动化模式中的“保存为自动化草稿”。

这样可以先验证 Cua 是否真正提高任务成功率，避免在 RPA、工作流和远控之外再造第四套入口。

### 7.2 电脑操作面板

面板只展示当前任务需要的信息：

- 当前应用和窗口。
- 当前动作与动作序号。
- 执行状态：后台执行、前台降级、等待确认、用户接管、已结束。
- 当前截图或当前步骤结果。
- “我来操作”和“交还控制”。
- “停止”与全局急停提示。
- 完成证据和验收结果。

不展示完整模型思考过程，不把每一步翻译成冗长说明。

### 7.3 保存为自动化草稿

现场任务完成后提供“保存为自动化草稿”：

1. 提取稳定动作序列。
2. 删除移动和无效点击。
3. 把坐标动作尽量替换为 UIA 元素定位。
4. 绑定窗口、应用、参数和验收条件。
5. 标记可能的高危动作。
6. 保存到现有 RPA 草稿。
7. 试跑通过后才允许发布。

模型只提出草稿，不允许直接发布。

## 8. 安全与合规

### 8.1 权限

- Cua Driver 使用 `bounded` 权限模式。
- 能力清单按任务生成，默认拒绝。
- 应用通过绝对可执行路径允许。
- 文件读写限制在任务工作目录和用户明确选择的目录。
- 任务设置 `expires_after` 和 `idle_timeout`。
- Sidecar 仅通过 stdio 与言智本地运行时通信，不监听公网端口。

### 8.2 敏感数据

- 密码、验证码、Token 和 Cookie 不进入操作轨迹。
- 录屏默认关闭。
- 敏感输入阶段必须停止截图或记录。
- `redact_values` 只能清理动作 JSON，不能依赖它清理截图和视频。
- 记录文件保存在任务工作目录，按保留期限清理。

### 8.3 动作限制

继续使用现有黑名单与保护：

- 禁止操作本应用自身窗口。
- 禁止危险组合键。
- 禁止启动关机、格式化、注册表破坏类程序。
- 禁止绕过 UAC、锁屏、登录、支付和验证码。
- 禁止把任意 PowerShell 或 JavaScript 作为用户可导入动作。
- 禁止在用户接管期间恢复模型输入。

### 8.4 审计

每次动作至少记录：

- 会话 ID。
- 设备、应用、窗口和 PID。
- 后端类型和版本。
- 动作类型与风险等级。
- 是否后台或前台。
- 观察版本和元素引用。
- 成功、失败或未知。
- 结构化错误码。
- 验收结果和证据路径。

## 9. 分阶段实施

### P0：可行性 Spike

目标：在不动产品入口的前提下，确认 Cua 在现有桌面环境中是否可用。

任务：

1. 锁定一个 Driver 版本并校验 checksum。
2. 启动 `cua-driver mcp` Sidecar。
3. 完成 MCP 初始化、工具发现、窗口列表和窗口快照。
4. 在记事本、计算器、Chrome、Excel 上各跑一组动作。
5. 验证后台、前台降级、管理员权限拒绝和多窗口歧义。
6. 记录真实延迟、体积、崩溃恢复和焦点干扰。

验收：

- 4 个试点应用都有成功和失败样本。
- 能区分 `background_unavailable`、窗口歧义、权限不足和元素过期。
- 不发生错误窗口注入。
- 急停能终止 Sidecar 会话。

### P1：双后端接入

目标：让现有 `computer_control_*` 无感切换 Cua 和原生后端。

任务：

1. 新增 `ComputerBackend` 和路由器。
2. 实现 `CuaDriverBackend`。
3. 保留 `NativeWindowsBackend`。
4. 增加后端健康检查、状态接口和配置项。
5. 增加版本、路径、checksum 和启动失败诊断。
6. 把结构化错误码映射到现有工具结果。

验收：

- Cua 不可用时原生后端仍可工作。
- 原生后端不支持的平台或应用明确报错。
- 旧观察不会在新快照后继续执行。
- 远程后端经桌面能力桥操作的是用户本机，不是服务器。

### P2：产品界面与证据

目标：用户能看见 Agent 在做什么，并能随时接手。

任务：

1. 电脑操作侧面板。
2. 应用授权和动作确认。
3. 前台降级提示。
4. 用户接管与交还。
5. 停止和急停状态。
6. 验收结果与证据时间线。
7. 后端状态和故障诊断。

验收：

- 桌面 1440、1024 和移动审批视图不溢出。
- 所有高危动作都有确认。
- 用户接管后模型不能再注入输入。
- 急停后 UI、Sidecar 和会话状态一致。

### P3：可重跑闭环

目标：把一次成功操作沉淀为可验证、可重跑的自动化。

任务：

1. 保存为 RPA 草稿。
2. 绑定验收条件。
3. 复用现有 RPA 版本、试跑和发布流程。
4. 保存最近运行的动作、截图和验收证据。
5. 后续接入同一任务的多模型、多后端评测。

验收：

- 同一任务连续运行 5 次，能区分成功、失败和未知。
- 发布前必须试跑并人工确认。
- 修改只能生成新草稿，不静默替换已发布版本。

### P4：独立模式评估

只有当电脑操作成为高频入口后，再评估新增“电脑使用”一级模式：

- 活跃会话。
- 最近任务。
- 应用权限。
- 失败重试。
- 评测与运行记录。

首版不把该模式加入 `build/modes.catalog.json`，避免与自动化模式职责重叠。

## 10. 验收指标

建议以 20 个真实任务为固定基线，覆盖：

- 记事本文本输入与保存。
- 计算器连续运算。
- Excel 打开、填写、保存和关闭。
- Chrome 或 Edge 搜索、点击、下载和上传。
- 文件资源管理器移动、重命名和删除确认。
- 多窗口同进程选择。
- 后台拒绝后的前台降级。
- 管理员权限目标拒绝。
- 用户中途接管。
- 急停恢复。

建议门槛：

- 高危动作审批覆盖率 100%。
- 错误窗口注入 0 次。
- 急停后继续输入 0 次。
- 常见任务后台完成率目标不低于 70%。
- 前台降级必须全部有可见状态和审计。
- 验收结果能明确区分成功、失败和未知。

## 11. 明确不做

- 不嵌入或复制 Cua Spaces。
- 不默认安装 `cua-perception`。
- 不在首版引入 Teleport、多人桌面和云端 Space。
- 不把 Cua Bench 原样作为产品依赖。
- 不开放任意 `run_script`。
- 不允许模型直接发布自动化脚本。
- 不允许后台静默操作管理员权限应用。
- 不在锁屏、UAC、凭据和支付页面自动继续。
- 不用“工具没报错”代替任务完成。

## 12. 待拍板事项

1. 首版是否仅 Pro 桌面端开放，插件默认关闭？
2. `read` 和 `local_write` 是否允许自动前台降级，还是每次都需确认？
3. 首批试点应用是否确定为 Chrome、Edge、记事本、Excel 和文件资源管理器？
4. Driver Sidecar 是否随安装包分发，还是首轮只面向测试用户单独安装？
5. 操作录屏是否默认关闭，只保留动作 JSON 和关键截图？

建议默认答案：

- 仅 Pro 桌面端，插件默认关闭。
- 低风险动作允许自动前台降级，但必须显示状态。
- 首批应用采用上述五个。
- P0 单独安装，P1 通过打包验证后再随包分发。
- 录屏默认关闭，只保存关键截图和验收证据。

## 13. 参考来源

- 微信公众号原文：<https://mp.weixin.qq.com/s/yEVK2ilUFuH7hVdg1KT1Bg>
- Cua GitHub：<https://github.com/trycua/cua>
- Cua Driver 平台支持：<https://cua.ai/docs/cua-driver/concepts/platform-support>
- Cua Driver 权限模式：<https://cua.ai/docs/cua-driver/guides/permissions>
- Cua Driver MCP 工具：<https://cua.ai/docs/cua-driver/reference/mcp-tools>
- Cua Driver 批量、录制与配置：<https://cua.ai/docs/cua-driver/reference/mcp-tools/batch-recording-and-settings>
- Cua Driver CLI 与服务：<https://cua.ai/docs/cua-driver/reference/cli/serve-and-configure>
- Cua 许可证说明：<https://github.com/trycua/cua/blob/main/legal/LICENSING.md>

## 14. 实现进度与 P0 实测修正（2026-12-09）

### 14.1 P0 可行性结论

在本机 Windows x64 实测 `@trycua/cua-driver`，结论如下：

- 最新版本为 **0.73.6**（MIT），文档初稿所写 0.73.3 已过时。`dist.integrity = sha512-iVMQJtumhoygecDkVgupxvMwCJul+vjmPnq4fxYkSjmIHS5uvk3SFy3HTFATg4R/veMe4k/fq07hQQI6AwgY0A==`。
- **npm 包不含 `cua-driver` 可执行文件，但内嵌 SDK 可直接工作**：`CuaDriver.create(undefined)` 返回 `metadata: { embedded: true, driverVersion: 0.73.6, contractVersion: 0.9.0, mcpProtocolVersion: 2025-06-18 }`。因此 §4/§5.1/§8.1 原设计的「stdio MCP Sidecar 进程」调整为**进程内嵌 SDK**，无需随包分发/签名独立 exe，也无需 stdio 通信面。
- `list_windows` / `get_window_state` 正常，快照返回元素树 + 截图 + `capture_id` + `snapshot_id` + `ui_tree_revision`，与 §5.2 状态映射一致。
- `type_text` 后台投递：对记事本返回 `effect=unverifiable`、`escalation{reason:delivery_failed,target:foreground}`、`route=synthetic_events`，文本确实落地但读回不可验证 → 印证 §6.4「unknown 不当成功」是真实约束，而非话术。
- `verify_state`：窗口谓词返回 `satisfied`；元素谓词在遍历不完整/含不可信区域时返回 `unknown(untrusted_source)`。
- `kill_app` 在 standard 权限模式**只允许终止本运行时启动的进程**，是天然的安全边界。
- 教训：Spike 期间一次窗口匹配过宽（按标题包含 "notepad"），误命中用户已打开的真实窗口并输入了测试串。已核查磁盘文件未被改动、缓冲区随窗口关闭消失。**结论：写入类验证只能作用在自启并持有 pid 的窗口上**，已纳入工具实现（会话必须先绑定唯一窗口）。

### 14.2 已落地代码

- 新增执行后端目录 `apps/server/src/plugins/computer-backends/`：`types.ts`（`ComputerBackend` 抽象与结构化错误码）、`router.ts`（auto/native/cua-driver 选择与前台升级策略）、`cua-driver.ts`（内嵌 SDK 后端）、`native.ts`（复用现有 PowerShell+UIA 执行体的适配器）、`verify.ts`（satisfied/unsatisfied/unknown 判定）、`trace.ts`（操作轨迹→RPA 草稿）。
- `computer-use.ts` 控制面不变，仅在 observe/act 处挂后端路由；新增工具 `computer_control_backend_status`、`computer_control_verify`、`computer_control_record_start`、`computer_control_record_stop`、`computer_control_save_draft`（§5.3 所列 5 个全部接上）。
- 配置项 `backend`(native/auto/cua-driver，默认 native)、`backendSession`；Cua 以 `optionalDependencies` 精确锁版 0.73.6 声明，缺失时 auto 自动回退原生。
- 验收：`apps/server` `tsc --noEmit` 全绿；新增单测 `test/computer-backends-logic.test.ts`（10 例）及既有 computer 测试（27 例）全通过。

### 14.3 待办

- **P2 产品界面**：电脑操作侧面板（观察/批准/接管/停止/证据时间线、后端状态）、前台降级提示、应用授权确认，涉及 `packages/ui`，尚未排期。
- **P4 独立模式评估**：按 §9 暂不加入 `build/modes.catalog.json`。
- 打包分发：P1 已可 opt-in；随安装包分发 native 库需先过打包与签名验证（§12 决策 4）。
