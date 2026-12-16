# Mobius 自进化 Agent OS 调研与融入方案

> 日期：2026-12-16  
> 调研来源：公众号《告别预制 AI：会自己进化的 Agent OS，开源了！》  
> 原文：<https://mp.weixin.qq.com/s/bIZDOZe1PZYgHsaIVIo92Q>  
> 状态：**完整机制已融入现有应用**（自进化隔离闭环、团队协作、上下文治理、执行图谱、跨会话检索、运行地图、插件自孵化、跨设备执行）

## 0. 结论先行

言智不引入 Mobius 整套系统，也不复用它的代码。Mobius 是“源码可见、非商业许可”项目，商业产品直接复用存在许可风险；更重要的是，言智已经具备记忆地图、项目级技能、经验沉淀、模式团队、任务计划 DAG、Workcell 和子任务轨迹，缺的不是另一套 Agent OS，而是把几个现成能力接成闭环。

建议融入三件事：

| 优先级 | 融入项 | 真正解决的问题 | 首期边界 |
| --- | --- | --- | --- |
| **第一阶段** | 界面改进工作台 | 用户圈选界面元素，系统定位源码候选，形成可追溯改造提案 | 只定位、生成提案和验收计划，不直接改生产代码 |
| **第一阶段** | 项目上下文与运行时补充 | 个人、项目、会话的规则/Skill/记忆不透明；任务中途忘规则、漏 Skill | 加入“强调”和“追加 Skill”，下一模型步生效；不热加工具或权限 |
| **第二阶段** | 隔离实现与人工应用 | 圈选提案要真正变成改动，同时不能破坏当前脏工作区 | 独立 worktree、定向验证、截图证据、人工确认后才应用 |
| **第三阶段** | 执行图谱 | 多 Agent 任务过程散落在计划、子任务、文件变更和证据里 | 从现有表只读投影成图，不另建一套事实源 |

明确不做：

- 不让普通用户一句话自动改核心源码、自动提交、自动部署或自动重启应用。
- 不热增工具和权限。运行中只补充上下文；能力变化必须暂停任务并重新确认。
- 不新增 AIMUX/SSH 算力网络、四端同源协议或 100 Agent 点阵大屏。
- 不把学习沉浸台改成可圈选页面。进入知识点后仍只显示当前学习步骤。
- 不复制 Mobius 的源码、提示词、界面、视觉素材或交互稿。

## 一、调研结论

### 1.1 外部事实核验

截至 2026-12-16 核对官方仓库 `mobius-system/mobius`：

- 仓库创建于 2026-08-18，最近一次推送为 2026-12-09，约 2272 次提交，146 Star、29 Fork。
- README 自称 “The first self-evolving open-source Agent OS”，属于产品宣传口径；“首个”不可客观验证。
- 实际许可证是 **Mobius Open Source License**：仅授予非商业使用、修改和分发权；商业使用需另签商业许可，界面和视觉元素还声明了外观专利等权利。它不是 MIT/Apache 类可商用开源许可。
- 文章的“2000 多次提交”与仓库事实基本吻合；文中插入的“Star 破 10 万”等是无关推广内容，不纳入调研结论。

### 1.2 Mobius 值得借鉴的机制

| 机制 | Mobius 的实际做法 | 对言智的价值 | 判断 |
| --- | --- | --- | --- |
| Designer's Eye 圈选自改造 | 前端采集 DOM/SVG 选择器、可见属性、文本、位置尺寸；后端用信号扫描源码，返回有限候选；再交给 Agent 改代码、验证和部署 | 把“描述哪个按钮”从自然语言猜测变成结构化上下文，和言智“语言即界面”高度一致 | **值得做，但必须加安全闸门** |
| 用户级/项目级 Skill 与 Memory | 区分内置、用户级、项目级；同名去重；项目 A 的规范不进入项目 B；会话可白名单选择 | 减少跨项目串味和无关 token；言智已有目录级与空间级底座 | **补齐产品层，不重做底座** |
| 运行中“强调 / 追加” | 长任务忘规则时重新加载某条记忆；漏 Skill 时热挂载，不必停任务重跑 | 直接解决长任务跑偏；言智已有用户消息注入和会话 Skill 挂载，但缺独立、可审计的上下文更新通道 | **值得做，限定为上下文变化** |
| 多角色协作与共享黑板 | 多角色围绕同一研究写入 Blackboard，再由 Graph Agent 更新 `research-graph.yml` | 言智已有 `plan_tasks`、子任务、Workcell 和证据表，缺统一读图视图 | **只借图谱思想，不照搬科研实现** |
| 跨项目会话地图 | 一个总览查看多个项目、多个 Agent 的运行状态和历史会话 | 并发任务多时有价值，但不需要“点阵”装饰 | **后置为紧凑运行列表** |
| 四端与跨设备算力 | Web、桌面、手机、TUI 共用服务端，并通过 AIMUX/SSH 调度设备 | 言智已有桌面/Web/移动端和远程连接基础 | **本期不做** |

### 1.3 不能照搬的部分

Mobius 的自迭代 Skill 明确要求“先 commit 所有文件，包括不是自己改的文件”，然后直接执行脚本编译、重启和重新部署。这与言智对脏工作区、多智能体并行和发布安全的约束直接冲突，必须改成：

```text
圈选/文字需求
  -> 生成界面改进提案
  -> 用户确认目标与范围
  -> 在隔离 worktree 中实现
  -> 定向测试 + 截图/布局验收
  -> 展示 diff 和证据
  -> 用户确认后合并或创建草稿 PR
```

## 二、言智现状盘点

### 2.1 已经有的底座

| 能力 | 现有实现 | 判断 |
| --- | --- | --- |
| 分层记忆 | `memory_node` 支持 `global / space / agent / task` 作用域，L0 摘要、L1 概览、L2 正文按需读取 | 底座完整，主要缺“本轮实际加载了什么”的可见性 |
| 经验自进化 | `.yan-zhi/experience/*.md` 记录坑、步骤、事实；任务收尾自动提炼；重复流程生成 `skill_draft` | P0/P1 已有；命中统计、整理、草稿一键启用仍见 `docs/自进化收口小方案-P2.md` |
| 项目级 Skill | `services/project-skills.ts` 自动发现 `.yan-zhi/skills/*.md` 与目录式 `SKILL.md`；项目同名 Skill 覆盖通用 Skill | 已能隔离项目规范，但主要靠手工放文件，缺少管理面和生效预览 |
| 会话级 Skill | `conversation.skill_ids_json` + `api_conversation_setup` 可修改当前会话挂载 | 已是“下个新任务生效”的基础；长任务运行中还没有明确的下一步刷新机制 |
| 用户消息注入 | `injectUserMessage` 落库并加入 `task.pendingInjects`，模型下一轮读取 | 可用于用户主动插话；不适合把系统 Skill/提醒伪装成用户消息 |
| 模式团队 | `mode-team-service`、`agent_search`、`team_list`、模式默认成员和会话临时成员 | 已覆盖“一个主智能体 + 模式团队”；项目级固定团队仍未成为一等对象 |
| 任务编排 | `task_plan_item` 保存 DAG、执行者、依赖、验证、证据、重试与产物；`plan-runner` 并行派发 | 数据完整度和执行能力很强，主要缺统一展示与回放 |
| 隔离与改动证据 | Workcell、`file_change` 快照、撤销、Git diff、路径守卫与权限模式 | 为“隔离实现 + 人工应用”提供了扎实基础 |
| 代码定位 | 内置 `code_search`、`code_outline`、`code_refs`、`code_graph`，以及 AST/tsserver；另见 CodeGraph 可选增强方案 | 不需要为 Designer's Eye 重写代码解析器 |
| 页面标注 | `useBrowserAnnotation`、浏览器批注链路 | 面向外部网页的 BrowserView，不是言智自身前端的选择器到源码定位 |

### 2.2 真正的缺口

1. **应用自身没有稳定定位锚点**：当前 `packages/ui` 没有成体系的 `data-yz-id` / `data-tour`，圈选后无法高置信度映射到 Vue 组件和源码行。
2. **没有“界面改进提案”对象**：用户反馈目前只能变成聊天或截图，缺少选择器、截图、源码候选、风险级别、验证结果和状态的持久化。
3. **没有安全的源码修改通道**：现有开发 Agent 很强，但会把工作目录当作普通项目；没有针对“修改言智自身”的 worktree、路径白名单和 UI 验收模板。
4. **上下文不可解释**：Skill 命中了哪些触发词、记忆从哪个项目加载、占了多少 token，用户和开发者都看不到。
5. **运行中只能插话，不能安全补充上下文**：`pendingInjects` 是用户消息通道；没有独立的“下一步上下文更新”队列。
6. **团队没有项目级归属**：模式团队和会话临时成员已有，空间/项目级团队还没有统一落点。
7. **执行轨迹分散**：计划在 `task_plan_item`，路由在 `agent_route_decision`，改动在 `file_change`，子任务详情靠单独工具查询，缺一个统一读图界面。

## 三、产品边界与设计原则

1. **建议优先，批准后才能落地。** 自进化不是不问就改；所有改动都有来源、范围、diff、验证和失败证据。
2. **项目用现有 `space` 承接。** 不新增一套通用 Project 体系。代码、游戏、店铺等领域的项目通过现有 `spaceId` 或各领域 project 映射到空间，规则/Skill/记忆/团队都挂到这个边界。
3. **上下文与能力分开。** 运行中可以补充“怎么想、怎么做”的 Skill 和规则；不能运行中增加写文件、执行命令、联网或权限。
4. **图谱是投影，不是新账本。** 执行图谱从任务计划、子任务、文件变更、产物和验证证据读取，不复制状态、不制造双写。
5. **不新增一级模式。** 界面改进入口放在设置/命令面板，项目上下文放在空间头部，运行操作放进现有任务窗口。
6. **保护学习沉浸层。** 进入知识点后不显示圈选浮层，也不响应 `Ctrl+Shift+E`；退出学习态后再恢复。

## 四、融入设计

### 4.1 界面改进工作台

#### 定位

这是 Mobius “设计师之眼”的言智版本，产品名建议用“界面改进”或“改进提案”，避免“自进化”被理解成应用会自行乱改。

首期定位为**高级功能，默认关闭**：

- 入口一：设置 -> 高级 -> 界面改进。
- 入口二：开发模式/命令面板搜索“改进当前界面”。
- 入口三：桌面端开启后按 `Ctrl+Shift+E`，进入元素选择；按 `Esc` 退出。
- 改进提案收件箱放在设置页内的二级面板，不进入主导航。

#### 核心流程

1. **圈选或点选元素**
   - 单元素优先，后续支持多选和区域框选。
   - 遮罩层阻止误操作；不在学习沉浸台、全屏演示和受限弹窗中启用。
   - 不支持在密码、支付、密钥和已明确标记为敏感的区域采集文本。

2. **生成脱敏上下文**
   - 页面：路由、当前模式、主题、视口、桌面/移动标识。
   - 元素：tag、role、aria-label、title、placeholder、可见短文本、位置尺寸、父子层级、关键 CSS 属性。
   - 定位锚点：最近的 `data-yz-id`、`data-tour`、稳定 `id`，没有则退回组件层级和文本。
   - 隐私清洗：输入框值、聊天正文、token、Cookie、文件绝对路径和用户身份信息默认不采集。

3. **源码候选定位**
   - 新后端服务 `interface-feedback-locator`，输入为脱敏快照，输出最多 8 个候选：

```json
{
  "file": "packages/ui/src/components/chat/ChatSidebar.vue",
  "line": 186,
  "score": 104,
  "matched": ["data-yz-id", "aria-label", "text"],
  "preview": "...",
  "confidence": "high"
}
```

   - 先查稳定的 `data-yz-id` 与路由到入口组件的映射，再调用已有 `code_search`/`code_graph`/tsserver；大型仓库可选启用现有 CodeGraph 方案。
   - 对 `packages/ui/src` 与静态插件前端分别限定扫描根目录、文件数、总字节数和单文件大小，沿用 Mobius 的“有限候选”思路，但不复用其实现。
   - Vue 模板、插槽、列表循环可能产生多候选。界面明确显示“最可能位置”和备选，不伪装成确定性源码位置。

4. **形成改进提案**
   - 用户填写“哪里不对 / 希望改成什么样”，可选择期望结果和不能改变的部分。
   - 系统自动归类：

```text
直接配置：主题、字号、布局偏好，可由现有设置直接生效
插件/模式 UI：只改对应插件或模式前端
核心 UI：只改展示层组件与样式
行为逻辑：涉及前端状态或服务端接口，需要更严格验证
禁止项：鉴权、权限、更新器、支付、密钥、数据库破坏性迁移、系统提示安全边界
```

   - 新增 `interface_feedback` 表保存：路由、模式、空间、脱敏快照、原始需求、源码候选、风险级别、状态、实现任务、diff 摘要、验证结果和创建时间。原始截图只在应用数据目录保存，不进入提示词。
   - 提案状态固定为：`待确认 / 已确认 / 定位中 / 实现中 / 待验证 / 待应用 / 已应用 / 已放弃 / 被阻止`。

5. **隔离实现**
   - 只有用户点“开始修改”才启动实现任务。
   - 后端基于当前提交创建独立 worktree 和临时分支，记录基线 commit；绝不改用户当前脏工作区，也不扫描或提交无关文件。
   - Agent 只能修改提案确认的目录范围。超出范围、碰到禁止项或需要新增服务端权限时自动停止并重新询问。
   - 默认不 commit、不 merge、不 push、不部署。用户确认后可以选择“应用到当前分支”或“生成草稿 PR/补丁”。

6. **自动验证**
   - 代码层：相关 `tsc`/`vue-tsc`、定向 Vitest、构建或模块测试。
   - UI 层：桌面 1440/1024，移动 430/390/375/320；检查横向溢出、文本遮挡、关键操作可见、焦点与对比度。
   - 证据层：改动前后截图、测试命令与结果、控制台错误、修改文件清单、风险说明和回退方法。
   - 任一硬验证失败时状态停在 `待验证/失败`，不得展示“已完成”。

#### 交互与页面

提案收件箱采用紧凑列表，不用卡片墙：

- 左侧：状态筛选和按空间/模式分组的提案列表。
- 中间：当前提案的界面上下文、需求、源码候选和变更范围。
- 右侧：实现任务、diff、验证证据与操作按钮。
- 顶部固定两个主动作：`确认并开始修改`、`放弃`；进入实现后变为 `应用到当前分支`、`查看 diff`、`重新验证`。
- 移动端首期只支持查看提案和补充文字要求，不开放元素圈选与代码应用。

### 4.2 项目上下文与运行时补充

#### 4.2.1 以空间作为项目边界

沿用现有 `space`、多目录绑定和模式隔离，不新增平行项目实体。项目上下文包含五类：

| 类型 | 真相源 | 作用域 | 现有落点 |
| --- | --- | --- | --- |
| 项目规则 | 工作目录 `AGENTS.md`、`.yan-zhi/rules` | 项目全部任务 | 已存在系统提示注入 |
| 项目 Skill | `.yan-zhi/skills/*.md`、目录式 `SKILL.md` | 当前项目目录 | `services/project-skills.ts` |
| 项目记忆 | `MEMORY.md`、`memory_node(scope=space)` | 当前空间 | 空间记忆与记忆地图 |
| 项目团队 | 模式默认团队 + 项目固定成员 + 会话临时成员 | 当前空间/会话 | 前两项先合并；需要持久化时新增 `space_team_member` |
| 工具与权限 | 智能体、会话、路径守卫和权限模式 | 会话 | 已有硬闸门，不放进上下文热更新 |

同名冲突规则必须可见：

```text
项目目录 Skill > 空间绑定 Skill > 用户 Skill > 商城/公共 Skill
```

项目是子目录绑定时，按主目录优先、附加目录顺序合并；重名不静默覆盖，在上下文检查器里显示冲突。

#### 4.2.2 项目上下文检查器

在空间头部或任务窗口提供一个“上下文”入口，打开右侧抽屉：

- 展示本次任务实际会加载的规则、Skill、记忆和团队摘要。
- 每条显示来源、作用域、触发词、命中原因、正文长度与估算 token。
- 支持 `本次禁用`、`对此会话禁用`、`移出项目`（有权限时）。
- 提供“为什么没加载”一栏：未命中 trigger、被项目同名覆盖、被用户排除、超过预算或文件解析失败。
- 修改后显示生效时机：`下一模型步`、`下一个任务` 或 `立即生效（仅配置）`。

这个面板只做解释和控制，不改变 Skill/记忆的真相源。

#### 4.2.3 运行中“强调”和“追加 Skill”

当前 `injectUserMessage` 会把内容作为用户消息落库，用于“用户刚刚补充要求”是合适的；但系统补充 Skill 或项目规则不应伪装成用户发言。新增独立的任务内队列 `runtimeContextUpdates`：

```ts
type RuntimeContextUpdate =
  | { kind: 'emphasize'; source: 'memory' | 'rule' | 'skill' | 'decision'; id: string; hash: string }
  | { kind: 'append-skill'; skillId: string; version: string; persist: 'once' | 'conversation' }
  | { kind: 'remind'; text: string; sourceEventId: string }
```

行为约定：

1. 在任务运行中点击“强调”后，写一条 `context:updated` 事件，并在下一模型步追加紧凑的上下文块。
2. “强调”默认只对当前任务生效，不自动写入长期记忆；需要长期保留时勾选“同时记入项目记忆”。
3. “追加 Skill”同时更新会话挂载并加入本次任务队列，使当前 ReAct 循环下一步就能读到；不必等用户再发一句。
4. 每个 Skill 仍按 2000 字截断，单次更新总预算建议不超过 3000 token；按 `id + version + hash` 去重，重复点击幂等。
5. 权限和工具不变。若 Skill 需要当前会话没有的工具，界面显示缺失项并让用户决定是否暂停任务、确认权限后重新规划。
6. 模型真正进入下一步并消费更新后，状态才从“已排队”变为“已生效”；失败或任务提前结束则保留“未生效”结果。
7. 会话挂载的持久化仍写 `conversation.skill_ids_json`；任务内队列只活在运行中任务里，不污染聊天历史。

UI 入口放在任务运行窗口的“上下文”抽屉中：

- 每条已加载记忆/Skill 右侧只有图标动作：强调、追加到本任务、禁用；悬停显示名称。
- 新追加项进入底部待应用条，显示“下一步生效”，不另起弹窗。
- 学习沉浸态不显示该抽屉。

### 4.3 执行图谱

#### 4.3.1 只读投影，不新增事实源

新增只读服务 `execution-graph`，把一个任务投影为节点和边：

| 现有数据 | 图谱节点/边 |
| --- | --- |
| 用户目标与消息 | `goal` 节点 |
| `task_plan_item` | `plan_item` 节点，`depends_on_json` 转依赖边 |
| `agent_route_decision` | `route_decision` / `actor` 信息 |
| `call_agent` / `spawn_subagent` / 子任务消息 | `agent_run` 节点，父子委派边 |
| `workflow_run` | `workflow_run` 节点与子节点 |
| 工具调用摘要 | `tool_call` 节点，只保留名称、状态、耗时、脱敏摘要 |
| `file_change` | `file_change` 节点，连到产生它的 `agent_run` |
| `conversation_file` / 工件 | `artifact` 节点，`produced_by` 边 |
| `verify_json`、`evidence_json` | `verification` 节点，`verifies` 边 |
| 重试与重派 | `retry` / `reassign` 边，保留原执行者与失败原因 |

接口建议：

```text
GET /api/llm-tasks/:taskId/execution-graph
GET /api/llm-tasks/:taskId/execution-graph/nodes/:nodeId
```

#### 4.3.2 展示

- 放在现有 `TaskRunWindow` 的“执行”页签，与计划/日志同屏切换，不新增一级页面。
- 默认用紧凑时间线；用户点“图谱”后显示关系图。项目已依赖 `@vue-flow/core`，不需要引入新图库。
- 节点必须同时用文字标状态，不能只靠颜色。状态：`等待 / 运行中 / 已完成 / 失败 / 已重派 / 已中断`。
- 点击节点打开右侧详情：输入摘要、输出、文件、证据、耗时/token、失败原因与重试次数。
- 支持“逐步回看”：按事件顺序强调当前节点和上下游；这只是回放记录，不自动重新执行。
- 失败节点可由用户明确点击“从该节点重试/重派”，继续复用现有 `reassign_task` 和证据链。

#### 4.3.3 运行概览

只有当同时存在多个运行任务时，才在任务总览顶部显示一条可折叠的“运行中”摘要：

- 按空间分组，显示运行中、等待确认、暂停、失败数量。
- 点击直接进入对应 `TaskRunWindow`。
- 不制作装饰性点阵图，不把项目总览变成监控大屏。

## 五、分期落地

### 第一阶段：先把“看见、解释、提案”做实

交付：

1. 为主要页面壳和关键操作补稳定 `data-yz-id`；不要求给所有元素打标。
2. 桌面端圈选浮层、脱敏快照、`interface-feedback-locator` 和源码候选接口。
3. “界面改进”收件箱及提案状态机；只生成提案和验收计划。
4. 项目上下文检查器：列出规则、Skill、记忆、团队的来源、触发原因和 token 估算。
5. 用户体验文案明确：“当前只生成提案，不会自动改动应用”。

验收：

- 在聊天侧栏、学习总览、任务窗口、设置页四个样例中，圈选后 Top 3 源码候选至少命中正确文件。
- 草稿输入框、密码、聊天内容不会进入快照。
- 同一需求可保存、重开、放弃；应用代码在用户确认前零变化。
- 项目 A 的项目 Skill 和项目记忆不会出现在项目 B。

### 第二阶段：安全自进化闭环与运行时补充

交付：

1. 从确认提案创建隔离 worktree 和实现任务。
2. 路径白名单、禁止项检查、diff 范围校验、定向测试与截图验收。
3. 提案详情展示 diff、测试结果、截图和回退方式；人工确认后应用或生成草稿 PR。
4. `runtimeContextUpdates` 队列、任务窗口的“强调 / 追加 Skill”动作和生效回执。
5. 需要时新增 `space_team_member`，把项目固定团队和模式默认团队、会话临时成员合并解析。

验收：

- 实现任务不会修改当前工作区，也不会 commit 任何无关文件。
- 尝试修改鉴权、权限、更新器或密钥逻辑会被阻止并记录原因。
- 任务运行中追加一个带触发词的 Skill，下一模型步即使用其流程；无需用户再发消息。
- 强调一条记忆后，模型下一模型步收到；长期记忆条目数不增加，除非用户明确选择持久化。
- Skill 需要未授权工具时不自动扩权，任务进入等待确认。

### 第三阶段：执行图谱

交付：

1. `execution-graph` 只读投影服务和接口。
2. `TaskRunWindow` 的“执行”页签、时间线/图谱切换、节点详情和证据面板。
3. 失败重试、重派、应用重启中断状态的准确显示。
4. 多运行任务折叠摘要。

验收：

- 一个包含并行 `plan_tasks`、子智能体、文件改动、验证产物的任务能完整还原为一棵可关联的图。
- 刷新或重启后，图仍可从数据库恢复；后台子智能体进程丢失时明确显示“已中断”，不能显示已完成。
- 每个已声明完成的计划项都能回查其产物或验证证据；没有证据的项明确标记。
- 图谱读取不产生新的计划项、消息或状态写入。

## 六、建议接口与数据落点

### 6.1 接口

| 接口 | 用途 |
| --- | --- |
| `POST /api/interface-feedback/locate` | 脱敏元素快照 -> 源码候选与置信度 |
| `POST /api/interface-feedback/proposals` | 创建改进提案 |
| `POST /api/interface-feedback/proposals/:id/implement` | 创建隔离实现任务，不应用改动 |
| `POST /api/interface-feedback/proposals/:id/verify` | 重新运行验证 |
| `POST /api/interface-feedback/proposals/:id/apply` | 人工确认后应用到当前分支或生成补丁 |
| `GET /api/spaces/:spaceId/context-preview` | 返回当前查询下有效规则、Skill、记忆、团队与预算 |
| `POST /api/conversations/:id/context-updates` | 强调一条上下文或追加 Skill 到当前任务/会话 |
| `GET /api/llm-tasks/:taskId/execution-graph` | 返回只读执行图谱 |

### 6.2 最小新增数据

- `interface_feedback`：提案、快照、候选、风险、状态、实现任务、验证证据。
- `interface_feedback_event`：状态变化、用户确认、阻止原因和生效回执。
- 若项目固定团队进入实现：`space_team_member`。
- 运行中上下文更新不新增持久队列表；运行态放在任务对象中，审计事件随任务事件保存。
- 执行图谱不新增业务表，只增加必要索引或按需查询优化。

## 七、风险和防线

| 风险 | 后果 | 防线 |
| --- | --- | --- |
| Vue 模板无法精确映射到一行源码 | 改错组件 | 稳定锚点 + 路由映射 + 候选置信度 + 用户确认范围 |
| Agent 改出范围或夹带无关修改 | 破坏现有功能 | 独立 worktree、允许路径、diff 范围检查、禁止无关文件 commit |
| 圈选采到隐私数据 | 敏感信息进入日志或模型 | 前端白名单采集 + 服务端脱敏校验 + 敏感区域直接禁用 |
| 自动应用/部署导致升级不可控 | 用户设备变成开发分支 | 默认不应用、不部署；只在确认后写回本地或生成补丁/PR |
| 运行中热挂上下文导致工具/权限不一致 | 越权或执行失败 | 上下文与能力分离；工具变化必须暂停确认 |
| 上下文无限增长 | token 膨胀、模型分心 | trigger 命中 + 2000 字单 Skill 上限 + 总预算 + 去重 |
| 多项目 Skill/记忆串味 | A 项目规范污染 B 项目 | 以 `spaceId` 为主边界，项目目录优先，冲突可视化并加隔离测试 |
| 图谱性能差或状态假真 | 大任务卡顿、误报完成 | 读库投影、按需加载、节点分页、状态全部来自现有事实表 |
| 学习沉浸体验被浮层打断 | 违反学习模式硬约束 | 沉浸态禁用圈选与上下文抽屉，退出后恢复 |
| 直接搬运 Mobius 代码/UI | 许可和知识产权风险 | 只吸收机制；自研实现；设计文档记录来源，不复制代码和素材 |

## 八、建议拍板的决策

1. **界面改进默认关闭，面向高级用户/开发者。** 普通用户只看到“反馈问题”，不看到“自进化”。
2. **圈选结果先成为提案，不直接写源码。** 任何源码改动都在隔离 worktree 中完成，人工确认后才应用。
3. **项目边界直接使用现有 `space`。** 不为本方案引入新的通用 Project 表。
4. **运行中只补充上下文，不改变工具和权限。** “强调”默认一次有效，“追加 Skill”明确选择一次或本会话持久。
5. **执行图谱放进现有任务窗口。** 默认时间线，图谱按需打开，不增加一级导航。
6. **本期不碰 AIMUX、跨设备算力调度和百 Agent 点阵地图。** 先把单机单任务的闭环做扎实。

## 九、来源与代码锚点

外部来源：

- 文章：<https://mp.weixin.qq.com/s/bIZDOZe1PZYgHsaIVIo92Q>
- 官方仓库：<https://github.com/mobius-system/mobius>
- 许可证：<https://github.com/mobius-system/mobius/blob/main/LICENSE>
- 自迭代 Skill：<https://github.com/mobius-system/mobius/blob/main/skills/mobius-self-iter/SKILL.md>
- Designer's Eye 源码定位：`mobius/backend/routes/designer-eye/locator.ts`、`router.ts`
- Skill/Memory 文档：`docs/tutorial/03a_using_skill_and_memory.md`
- Research Graph 文档：`docs/tutorial/21_research_graph_agent.md`

言智内部锚点：

- 记忆地图：`apps/server/src/services/memory-map.ts`、`memory-service.ts`、`memory-experience.ts`
- 经验与 Skill 草稿：`apps/server/src/services/experience.ts`、`skill-distill.ts`、`skill-draft-store.ts`
- 项目 Skill：`apps/server/src/services/project-skills.ts`
- 会话挂载：`apps/server/src/mcp/api-tool-executor.ts`、`apps/server/src/llm-task-manager.ts`
- 模式团队：`packages/shared/src/mode-teams.ts`、`apps/server/src/services/mode-team-service.ts`
- 任务编排：`apps/server/src/services/plan-runner.ts`、`apps/server/src/db.ts` 的 `task_plan_item`
- 文件改动与回退：`apps/server/src/routes/workspace.ts`、`file_change`
- 学习模式约束：`docs/学习模式设计准则.md`
- 代码图谱增强：`CodeGraph代码图谱-融入方案-2026-12-15.md`

## 十、完整功能架构与落地状态（2026-12-16）

这一轮不是增加“独立自进化应用”，而是把能力接入现有工作台。统一关系如下：

```text
现有全局外壳 / 状态栏 / 团队入口 / 命令面板 / 任务窗口 / 插件管理
  ├─ 界面圈选 → 自进化提案 → Workcell 隔离区 → 开发模式任务 → 验证 → 人工应用
  ├─ 用户 / 项目 / 会话 Skill + Memory → 触发器与上下文检查器
  │    ├─ 运行中强调（下一步系统上下文，不伪装用户消息）
  │    └─ 热追加 Skill（会话持久 + 当前任务下一步生效）
  ├─ 主智能体 + 模式/项目/会话团队 → 临时连线 + 共享黑板
  ├─ 任务计划 / 工具调用 / 文件 / 产物 / Workcell / 证据 → 执行图谱
  ├─ 会话消息 → CommandPalette 跨会话检索
  ├─ Agent 活跃任务 + TeamHub 运行地图 + 企业远程节点/工作区/任务
  └─ create_plugin_draft → plugins/drafts → 插件管理人工审核 → 启用
```

### 10.1 机制对照与落地

| Mobius 机制 | 言智融入方式 | 状态 |
| --- | --- | --- |
| Designer's Eye 圈选界面 | 全局 `DesignerEyeOverlay`，`Ctrl+Shift+E`/状态栏入口；脱敏 DOM 快照 + 源码候选 + 路由命中 + 稳定锚点 | 已完成 |
| 自进化任务闭环 | `self_evolution_proposal` 持久化；准备阶段自动建 Workcell、依赖 junction、项目空间与开发会话；验证后人工应用补丁 | 已完成 |
| 提案审核与回退 | 圈选浮层内“提案”面板：状态、Workcell/任务定位、继续执行、验证、应用、放弃并清理 | 已完成 |
| 用户/项目/会话 Skill 与记忆 | 继续复用 DB Skill、`.yan-zhi/skills`、空间记忆与 `memory_node`；新增项目上下文检查器显示来源、数量和估算 token | 已完成 |
| 运行中强调 / 追加 Skill | `runtimeContextUpdates` 独立队列在下一模型步注入系统上下文；Skill 挂载同步落会话，不热加权限或工具 | 已完成 |
| 上百 Agent 点阵总览 | TeamHub 增加 Agent 运行地图：按空间聚合活跃与最近失败任务，点开进入执行窗口 | 已完成（紧凑列表式，不做装饰点阵） |
| 跨会话历史搜索 | CommandPalette 接入 `/api/cross-session-search`，按消息正文命中并直接恢复目标会话 | 已完成 |
| 多角色团队与共享黑板 | 主智能体 + 模式/项目/会话团队；`team_blackboard_read/write` + 会话黑板抽屉；主/子 Agent 提示词同步注入黑板摘要 | 已完成 |
| 临时只读 / 双向连线 | `conversation_agent_link`：只读参考或加入会话可调度团队；ModeTeamPicker 支持搜索后一键只读/本次使用 | 已完成 |
| ResearchGraph / 可回放研究图 | `execution-graph` 从计划 DAG、子 Agent、工具调用、路由、文件、产物、Workcell、验证证据只读投影；TaskRunWindow 增加“执行图谱”页签 | 已完成 |
| 自孵化插件扩展 | `create_plugin_draft` 向对话型智能体广播并写入隔离目录；PluginManager 增加“AI 生成扩展”入口，审核通过后启用 | 已完成 |
| 四端同源与跨设备算力 | 复用现有桌面/Web/移动端、Peers、企业 Runtime 节点、远程命令与云工作区；TeamHub 新增本地 Agent 地图与远程任务并排呈现 | 已整合到现有底座 |
| 外部新协议 / 新算力协议 | 不引入 Mobius AIMUX/SSH，复用言智已有 Peers、SSH 运维与企业 Runtime 节点协议 | 不新增 |

### 10.2 关键实现位置

- 界面圈选与提案历史：`packages/ui/src/components/self-evolution/DesignerEyeOverlay.vue`、`SelfEvolutionProposalPanel.vue`
- 源码定位：`apps/server/src/services/self-evolution-locator.ts`
- 自进化闭环：`apps/server/src/services/self-evolution.ts`、`routes/self-evolution.ts`
- 运行中上下文队列：`apps/server/src/services/runtime-context.ts`、`routes/runtime-context.ts`、`llm-task-manager.ts`
- 项目上下文检查器：`apps/server/src/services/project-context-preview.ts`、`routes/context-preview.ts`、`ChatContextSidebar.vue`
- 团队/项目/临时连线/黑板：`services/mode-team-service.ts`、`services/team-collaboration.ts`、`routes/agent-teams.ts`、`ModeTeamPicker.vue`
- 跨会话检索：`services/cross-session-search.ts`、`routes/cross-session-search.ts`、`CommandPalette.vue`
- 执行图谱：`services/execution-graph.ts`、`ExecutionGraphPanel.vue`、`TaskRunWindow.vue`
- Agent 运行地图与跨设备：`TeamHub.vue`、`routes/llm-tasks.ts` 的 `/overview`、现有 enterprise runtime/peers
- 插件自孵化：`create_plugin_draft`、`PluginManager.vue`、既有 `plugins/drafts` 审核流

### 10.3 安全边界

- 自进化代码只写隔离 Workcell，不直接改用户当前工作区；验证通过后仍由用户明确点击应用。
- 申请补丁前先 `git apply --check`，同文件有冲突时拒绝并保留隔离现场。
- 运行中只补充上下文，不热增工具或权限；需要能力变化时仍走暂停与授权。
- 学习沉浸台不启用圈选浮层；所有新控件复用现有外壳和上下文栏，不新增独立模式。
- 插件草稿物理隔离在 `plugins/drafts`，模型不能批准或自行启用。
- 共享黑板、项目团队、跨会话检索全部按 `user_id`/空间/会话隔离，不跨用户检索。
