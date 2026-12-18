# Multica 式 AI 执行队列与人员任务板融合方案

> 日期：2026-12-17
> 状态：**完整闭环已实现并完成真机验收（2026-12-17）**；含自动审查门禁、企业空间共享节点与多人绑定隔离，完整实施记录见文末第十一节。
> 外部来源：公众号文章《Github 60k Star！一款可以管理AI干活的开源神器！》与 Multica 官方仓库。
> 关键修正：**现有的 `TaskBoard` 是给人用的项目管理与协作板；Multica 管的是 AI 的一次次执行。两者不能合成同一套任务状态。**

---

## 一、结论先行

推荐做 **“两张板、一条交接链”**：

1. **人员任务板保持原样。**
   继续承载项目、人、截止时间、审批、测试打回和完成状态，数据继续以 `board_issue` 为中心。
2. **在 TeamHub 增加“AI 执行台”。**
   管的是可持久排队的 AI 工作单、执行尝试、执行节点、CLI/原生 Agent、并发、日志、技能和成本。
3. **两边只做两件事的衔接：**
   - 人员任务可以一键“交给 AI”，生成一张关联的 AI 工作单；
   - AI 的结果回到原人员任务评论区，并提交产物/证据供人确认，**不能自动替人把人员任务标成完成**。

一句话：

```text
人员任务板：谁负责、为什么做、何时交付、由谁验收
AI 执行台：哪个 Agent、在哪台机器、跑哪一次、花了多少、产出了什么
```

不把 Agent 内部的 `plan_tasks`、子智能体、工具调用做成人员任务卡。它们仍然留在一次 AI 执行的“执行详情 / 执行图谱”里。

---

## 二、为什么必须是两套对象

### 2.1 两种“任务”回答的问题不同

| 维度 | 人员任务板 `board_issue` | Multica 式 AI 工作 |
|---|---|---|
| 核心问题 | 这件事由谁负责、何时完成 | 这次由哪个 Agent 在哪个运行时执行 |
| 最小单位 | 一个需要人协作推进的议题 | 一条持久化的工作单，以及它的每次 Run |
| 状态归属 | 人、测试、审批人 | 调度器、运行时、验收门禁 |
| 生命周期 | 可长期存在，有评论、附件、依赖、审批 | 可排队、认领、重试、中断、取消、恢复 |
| 是否要求在线 | 不要求 | 要求所选运行时在线 |
| 失败后 | 仍是未完成的业务事项 | 多一条失败 Run，工作单可重试 |
| 内部复杂度 | 不展示 Agent 子任务 | 展开后才看计划、子智能体、工具、diff 和证据 |

把两者混成一张表，会出现三个必然问题：

- “AI 内部 12 个子步骤”会污染人员任务板；
- “Run 失败重试 3 次”和“业务任务验收不通过”会被错误压成同一个状态；
- 人员任务自动被 Agent 改成完成，责任边界消失。

### 2.2 四层对象，互不冒充

```text
人员任务板
  WorkItem（现有 board_issue）
       │ 显式“交给 AI” / “生成人员待办”
       ▼
AI 执行台（TeamHub）
  AgentJob（AI 工作单：做什么、交给谁、验收标准）
       │ 一条工作单可有多条执行记录
       ▼
  AgentRun（第 1/2/3 次尝试：执行器、节点、状态、用量）
       │ 一次执行内部
       ▼
  计划步骤 / 子智能体 / 工具 / Workcell / 证据（执行详情）
```

其中：

- `board_issue` 继续是人员任务唯一真相源；
- `AgentJob` 是 AI 工作单，不等于某次对话，也不等于某次模型调用；
- `AgentRun` 是一次尝试，复用现有原生 Agent 主循环或外部 CLI 运行时；
- 计划步骤和子智能体只属于 `AgentRun` 的内部细节，不成为看板卡片。

---

## 三、外部调研：Multica 真正值得吸收什么

### 3.1 Multica 的完整对象模型

截至 2026-12-17，官方仓库 `multica-ai/multica` 的核心模型是：

```text
Workspace
  ├─ Issue / Project        人机共用的工作事项
  ├─ Agent                  可复用身份：名称、指令、模型、Skills、运行时
  ├─ Squad                  队长 + 人/Agent 成员，负责路由
  ├─ Run                    一次具体执行，一个 Issue 可有多条 Run
  ├─ Agent Runtime          本机/云端守护进程及检测到的 AI CLI
  ├─ Skill                  工作区共享能力包
  ├─ Autopilot              Cron / Webhook 自动触发
  └─ Inbox                  只在需要人决定时提醒
```

官方文档明确区分了 **Issue 与 Run**：

- 任务是业务工作，以及围绕它积累的讨论和状态；
- 运行是智能体的一次具体执行；
- 一个任务可以产生多次运行，**运行结束不等于任务完成**。

这是最应该吸收的建模原则。

### 3.2 实际可借鉴机制

| Multica 机制 | 言智应该吸收的部分 | 言智不该照搬的部分 |
|---|---|---|
| Agent 身份 | 继续复用言智现有 `agent`：名字、头像、说明、提示词、Skills、团队角色 | 再建一套 Agent 表 |
| Runtime / Daemon | 复用现有 `runtime_node`、WebSocket 下发、节点认领、事件回传 | 引入 Go 守护进程、PostgreSQL、Next.js |
| Issue 与 Run 分离 | AI 工作单与每次尝试分离 | 把 AI Run 塞进人员 `board_issue` 状态 |
| 多种 CLI | 一个受控适配器接口，首批只验证少数 CLI | 一次宣称支持 31 种 |
| 并发与队列 | 每个 Agent、节点、工作单分别设并发上限 | 无限并行，容易压垮本机账号和模型额度 |
| 运行中插话 | 原生 Agent 继续用现有注入；外部 CLI 按能力支持 | 对所有 CLI 承诺都可实时纠偏 |
| 共享 Skills | 成功执行可沉淀为带版本、文件、测试门禁的团队技能 | 把整段对话直接当 Skill |
| 人工审核 | 结果先进入待验收，人确认后才改业务状态/合并 | Agent 自报完成后自动完成或自动合入 |
| 用量统计 | 外部 CLI 能上报多少记多少，未知明确标“不可得” | 把订阅模式强行折算成虚假的精确人民币 |

### 3.3 许可证与工程结论

- Multica 使用 **Multica License**，其中包含针对托管服务、商业嵌入和品牌标识的附加条件，不是可直接并入商业产品的宽松许可证。
- 技术栈也不同：Multica 是 Next.js + Go + PostgreSQL + 本地 Go Daemon；言智是 TypeScript monorepo + Electron/Web/移动端 + SQLite 为主。
- 因此结论是：
  - **不引入 Multica 代码、界面或整套运行时；**
  - 只吸收“工作单 / 执行记录 / 运行时 / 团队技能”的产品机制；
  - 全部在言智现有 Agent、TeamHub、Runtime Node、Workcell 上自研接入。

---

## 四、言智现状：底座已经有，缺的是执行台

### 4.1 人员任务板是独立系统

代码事实：

- 状态：`todo / in_progress / in_review / blocked / done / canceled`
  - `apps/server/src/services/task-board.ts:14`
- 数据表：`board_issue`、`board_comment`、`board_relation`、`board_approval`、`board_notification`
  - `apps/server/src/services/task-board.ts:278,330`
- 人类协作能力包括分派、认领、转测试、打回、缺陷单、多人审批、站内通知和 SSE 刷新。
- 当前任务板的“自动认领”只把议题状态改成执行中，并没有启动任何 Agent。
  - `apps/server/src/services/task-board.ts:1543`
  - 这也是为什么不能把这个入口继续硬扩成 AI 调度器：语义不同。

### 4.2 智能体执行已经存在，但绑在对话里

代码事实：

- 会话执行由 `llm_task` 承载，支持中断、暂停、恢复、租约和事件订阅。
  - `apps/server/src/db.ts:7503`
- 单次执行内部可以展开 `plan_tasks`、子智能体、工具调用和文件产物。
- TaskRunWindow 已能看任务状态、计划进度和执行图谱。
  - `packages/ui/src/views/TaskRunWindow.vue`
- 运行中已有两条通道：
  - 用户插话 → `injectUserMessage` / `pendingInjects`；
  - 系统上下文更新 → `runtimeContextUpdates`。

缺口是：**没有一条“不依赖当前聊天窗口、可持久排队并指派给某个 Agent”的 AI 工作单。**

### 4.3 TeamHub 已经是最合适的 AI 执行入口

代码事实：

- `/team` 的 TeamHub 已有“团队工作台”，并已经展示：
  - Agent 运行地图；
  - 团队成员、模型、Skill、专家、MCP 等资源；
  - 本地节点、远程任务、云工作区。
  - `packages/ui/src/views/TeamHub.vue:35-130`
- 现有运行地图来自 `/api/llm/overview`，聚合当前活跃和最近 `llm_task`。
  - `apps/server/src/routes/llm-tasks.ts:641`
- 远程节点表、任务表、事件表、工作区表和产物表已经齐全。
  - `apps/server/src/enterprise/schema.ts:210,227,247,258,276`
- 节点 WebSocket 已有认领、心跳、幂等事件和完成回传。
  - `apps/server/src/enterprise/runtime-ws.ts:90-116`

因此不需要新一级导航，也不需要重做一张“团队任务板”。**AI 执行台应该落在 TeamHub。**

### 4.4 已有但还需接入的工程底座

| 能力 | 现有落点 | 在本次方案中的作用 |
|---|---|---|
| 工作树隔离 | `workcell-manager.ts`、`workcell-core.ts` | CLI Agent 的代码修改只进独立 worktree |
| 证据 | `task-evidence.ts` | 把命令、测试、产物、审查绑定到 Run |
| 独立审查 | `code-review.ts`、`plan-runner.ts` | 结果先审核，不自动合入 |
| 合并队列 | `merge-queue.ts` | 默认不自动合并且不 push |
| Skills | `skill`、`skill_draft`、`skill-forge.ts` | 从成功执行沉淀团队技能 |
| 定时任务 | `scheduled_task` | 周期生成 AI 工作单 |
| 入站事件 | `routes/hooks.ts`、`goal_trigger_event` | Webhook 事件幂等触发 AI 工作单 |
| 用量账本 | `usage_event`、`conversation_usage` | 给 Run 关联 token、估算成本和来源 |
| 团队 | `mode_team_member`、`space_team_member`、`conversation_team_member` | 复用团队角色，不新建平行 Squad 表 |

### 4.5 真正缺口

1. 没有 `AgentJob`：AI 工作离开聊天窗口后无处排队、分派、重试和历史归档。
2. TeamHub 运行地图只是只读概览，不是可操作的 AI 执行队列。
3. 外部 CLI 只有一次性的 `codex_exec` 工具调用，不是受节点调度、可中止、可审计的正式执行器。
4. 节点 Agent 目前只执行 `command`、`workspace_create`、`workspace_stop`，不能运行“Agent 会话”。
   - `apps/server/scripts/enterprise-node-agent.mjs:256-258`
5. 没有 Agent 级/节点级并发上限，也没有运行中断后的租约回收和自动重试。
6. 人员任务与 AI 工作之间没有正式的关联、回传和人工确认边界。

---

## 五、融合设计

### 5.1 两张板各自保留，入口分开

| 产品面 | 入口 | 主对象 | 使用者 |
|---|---|---|---|
| 人员任务板 | 效率 → 任务 / `/task-board` | `board_issue` | 项目的负责人、协作人、测试、审批人 |
| AI 执行台 | 团队工作台 / `/team` | `AgentJob` + `AgentRun` | 派活给 AI 的人、Agent 管理员、运行时所有者 |
| 单次执行详情 | TaskRunWindow / 抽屉 | `AgentRun` | 需要看日志、插话、证据、重试的人 |
| 内部执行图谱 | Run 详情内 | 计划步骤、子智能体、工具 | 排障与审计，不做成独立任务卡 |

**不在人员任务板里新增“AI 队列”列，也不把 TeamHub 做成业务项目看板。**

### 5.2 一条正式交接链

#### 方向 A：人员任务 → AI 工作单

入口：人员任务详情里的 **“交给 AI”**。

流程：

1. 人员选择 AI Agent 或项目团队、运行时约束、截止时间、允许产物。
2. 系统创建 `AgentJob`，记录 `source_kind='board_issue'` 和 `source_id`。
3. AI 执行台负责排队、分配和执行；人员任务板只显示一个关联标记“AI 正在处理 / 待确认结果”。
4. Run 完成后：
   - 在人员任务评论区回写一条结构化结果；
   - 产物、diff、验证证据写入附件引用；
   - 通知原负责人验收。
5. 原负责人确认后，自己决定是否把人员任务移到 `in_review` / `done`。

硬边界：

- **AI 不能直接把人员任务改成完成。**
- 默认不改人员任务状态，最多在用户勾选时允许标记为“处理中”或加标签。
- 人员任务的验收标准会原样成为 AI 工作单的输入，不靠模型重写。

#### 方向 B：AI 发现需要人处理 → 生成人员待办

入口：AI 执行详情里的 **“转成人员待办”**。

流程：

1. Agent 在结果中输出明确的阻塞原因、所需决定和建议负责人角色。
2. 人确认后创建一条**草稿** `board_issue`，关联 `source_kind='agent_run'`、`source_id`。
3. 负责人必须由人选择，或者由项目规则给出候选；系统不自动把人派成负责人。
4. 该人员任务完成后，可通过关联反查原 AI 工作单，但不会自动重跑 AI。

#### 方向 C：只共享资源，不共享状态

两边共享：

- Agent / 人 / 角色身份；
- 团队和项目范围；
- Skill、规则、知识库；
- 产物与证据；
- 通知中心。

两边不共享：

- 任务状态机；
- 卡片列和排序；
- “完成”的判定权；
- 重试次数与审批轮次。

#### 5.2.1 标准场景：已领取的任务如何交给 AI

以“我领取任务 A，请 AI 替我做”为例：

```text
我领取任务 A
  → A.status = in_progress，负责人仍是我
  → 点“交给 AI”
  → 创建关联 A 的 AgentJob
  → 节点认领并创建 AgentRun
  → AI 执行、我查看/插话/取消
  → Run 完成，AgentJob = awaiting_review
  → 结构化结果回挂 A 的评论区和证据区
  → 我验收：采纳完成 / 打回继续修改 / 取消代办
```

**入口条件**

- 只有任务负责人或拥有该任务编辑权限的人可以发起；
- 默认面向已领取的 `in_progress` 任务；`todo` 任务先提示“先领取或明确委托”，不自动把人任务改成执行中；
- 同一人员任务同时只允许一条活跃的 `AgentJob`。再次点击“交给 AI”时打开现有代办，不重复创建。

**点击“交给 AI”时带什么**

弹窗保持轻量，只收集影响执行边界的字段：

1. 执行者：现有 Agent，后续可选项目团队；
2. 执行方式：原生 Agent，或绑定某个节点的外部 CLI；
3. 验收标准：默认读取任务描述中的验收项，允许本人修改；
4. 上下文：任务标题、描述、选中评论、附件，以及项目空间/工作目录；
5. 权限：只读、工作区可写；默认禁止 push、发布和生产操作；
6. 完成后：默认只回写待验收，不自动改人员任务状态。

提交后立即生成 `AgentJob` 和 `work_link(relation='delegated_to')`，人员任务卡片只出现一个派生标记，例如“AI 代办中 · Builder”。这个标记不写入 `board_issue.status`，也不新增看板列。

**代办期间**

- 人员任务的负责人仍是我，评论作者仍区分“我”和“Agent”；
- 我在任务详情点“查看 AI 执行”，打开 TeamHub 中同一 `AgentJob` 的 Run 详情；
- 我发普通评论不会自动泄露给 AI；只有点击“发给 AI”或回复 Agent 结果线程的内容才进入当前 Run；
- 节点支持实时纠偏时，内容直接进入当前 Run；不支持时明确标记“下轮生效”，通过新一轮/续跑发送，不伪装成实时生效；
- AI 需要我做决定、补权限或补资料时，`AgentRun` 进入 `waiting_input / waiting_approval`，在原人员任务和通知中心各显示“等待你处理”。

**结果回来后**

系统只在人员任务下追加一条 `kind='agent_result'` 的结构化评论，包含：

- 本次 `AgentJob / AgentRun` 链接；
- 结论摘要、已完成项和未完成项；
- 文件、diff、网页链接或 artifact；
- 真实执行的测试/命令与结果；
- token、耗时、估算费用及“费用不可得”说明；
- AI 自报风险与需要人确认的事项。

“AI 已给出结果”与“人员任务已完成”严格分开：

- `AgentJob` 先进入 `awaiting_review`；
- 原任务状态不自动变化；
- 我点“采纳结果”后，`AgentJob` 才进入 `completed`，并写入谁在何时采纳；
- 如需推进原任务，我继续走原任务操作：“提交验收”或“采纳并完成”。若原任务有未完成审批或测试打回，仍由现有门禁拦截，AI 代办不能绕过；
- 我点“打回继续修改”时，同一个 `AgentJob` 增加新的 `AgentRun`，反馈写进下一轮输入；
- 我点“取消代办”时停止当前 Run，保留旧 Run、评论和证据，不清理审计记录。

#### 5.2.2 状态映射：不要让两套状态互相污染

| 对象 | 状态 | 归属 |
|---|---|---|
| 人员任务 `board_issue` | `todo / in_progress / in_review / blocked / done / canceled` | 人、测试、审批人 |
| AI 工作单 `AgentJob` | `queued / running / awaiting_review / completed / failed / canceled` | AI 执行台 |
| 执行记录 `AgentRun` | `queued / claimed / preparing / running / waiting_input / waiting_approval / verifying / succeeded / failed / canceled / interrupted` | 调度器与实际执行器 |
| 人员任务上的代办标记 | 无 / 排队中 / 执行中 / 等待你处理 / 待验收 / 失败 | 从关联的最新 Job/Run 只读派生，不作为任务状态存储 |

一个 `AgentJob` 可以有多条 `AgentRun`，但一张人员任务卡片仍只有一张；重试、打回、重新分派只改变执行详情里的 Run 历史。

### 5.3 AI 执行台的数据模型

#### `agent_job`（AI 工作单）

核心字段：

```text
id
user_id / workspace_id
space_id                         -- 关联现有空间/项目，不新建业务 Project
title / instruction
acceptance_json                  -- 可验收标准
assignee_kind                    -- agent / team
assignee_id
source_kind / source_id          -- board_issue / scheduled_task / hook / chat
status                           -- queued / running / awaiting_review / done / failed / canceled
concurrency_policy               -- skip / queue / replace
created_by / created_at / updated_at
```

状态由程序按 Run 结果推进，模型不能自报 `done`。

#### `agent_run`（一次执行尝试）

```text
id
job_id
attempt / parent_run_id
executor_kind                    -- native / cli
agent_id
runtime_node_id                  -- CLI 执行时必填
provider                         -- codex / claude / opencode ...
llm_task_id                      -- 原生 Agent：关联现有主循环
runtime_task_id                  -- 外部 CLI：关联现有节点任务
workcell_id                      -- 代码任务隔离区
conversation_id                  -- 日志与可读回放
status                           -- queued / claimed / preparing / running / verifying / succeeded / failed / canceled / interrupted
lease_owner / lease_until / heartbeat_at
failure_code / error_summary
started_at / ended_at
```

`agent_run` 只保存调度事实；原始执行仍由现有 `llm_task` 或 `runtime_task` 跑，避免再造第三套执行循环。

#### 关联表

新增 `work_link`（或两张 nullable 关联字段，二选一）：

```text
left_kind / left_id              -- board_issue / agent_job / agent_run
right_kind / right_id
relation                         -- delegated_to / created_from / result_for / blocked_by
created_by / created_at
```

先用关联表，避免以后从“提示词模板、文档、定时任务、Webhook、聊天”任一处发起时反复改 `board_issue`。

### 5.4 TeamHub 的“AI 执行台”

放在 TeamHub 顶部，建议使用与现有页面一致的分段切换：

```text
团队工作台
├─ 总览（现有资源、额度、节点、云工作区）
└─ AI 执行（新增）
```

AI 执行页只展示 `AgentJob`，不展示内部子步骤。

#### 列表骨架

```text
待分派 | 排队 | 执行中 | 待人工确认 | 最近完成 / 失败
```

每张工作单显示：

- 标题与来源（独立创建 / 来自人员任务 / 定时 / 事件）；
- 负责人（Agent 或团队）；
- 运行时在线状态；
- 当前尝试次数；
- 已耗时、token/估算费用；
- 最近一条进度或阻塞原因。

点击工作单打开详情，不跳去人员任务板：

- 当前 Run 的实时事件；
- 运行中插话、暂停、取消；
- 历史尝试；
- 计划步骤与子智能体（复用现有执行图谱）；
- 产物、diff、测试与审查证据；
- 重试、重新分派、转成人员待办；
- 若来源于人员任务，显示“回到原任务”链接。

### 5.5 Agent 与执行运行时

#### 复用现有 `agent`

不再新增“Multica Agent”表。现有 Agent 的名称、头像、说明、提示词、Skills、团队角色直接复用。

新增 `agent_runtime_binding`：

```text
agent_id
executor_kind                    -- native / cli
runtime_node_id                  -- 外部 CLI 必填
provider                         -- codex / claude / opencode ...
model
command_name / fixed_args_json
env_enc                          -- 仅非敏感变量；CLI 登录凭据留本机
concurrency_limit                -- 每个 Agent 的并行执行上限
default_work_root
permission_mode
enabled / last_probe_json
```

绑定为 `native` 时走现有 ReAct 主循环；绑定为 `cli` 时走节点运行时。

#### 复用现有 Runtime Node

- 节点继续通过现有 `runtime_node` + WebSocket 注册、心跳、认领任务和回传事件；
- 节点新增探测 `codex`、`claude`、`opencode` 等命令的能力，把“CLI 名称 / 版本 / 是否可用”上报；
- 登录态仍留在用户本机，服务端不收 CLI 登录凭据；
- 节点事件统一映射成：
  - `run.started`
  - `agent.message`
  - `tool.started / tool.finished`
  - `runtime.stdout / runtime.stderr`
  - `usage.updated`
  - `artifact.created`
  - `question.asked`
  - `run.completed / run.failed`
- 事件序号与重连重发继续复用 `runtime_event` 的 `(task_id, seq)` 幂等。

#### 外部 CLI 适配器

只定义一个内部适配器接口，不试图让 31 家行为完全一致：

```ts
interface AgentCliProvider {
  probe(command: string): Promise<ProviderProbe>;
  capabilities(): ProviderCapabilities;
  buildLaunch(input: LaunchInput): LaunchPlan;
  createParser(runContext: RunContext): EventParser;
  steer?(handle: RunHandle, message: string): Promise<void>;
}
```

能力矩阵按 provider 明示：

- 是否支持结构化 JSON 流；
- 是否支持非交互执行；
- 是否支持运行中纠偏；
- 是否支持恢复会话；
- 是否支持模型选择；
- 是否会上报 token/usage；
- 是否支持 Skills / MCP；
- 是否支持每任务沙箱参数。

首批建议：

- **P0：Codex CLI 一条完整纵切**，验证整个闭环；
- **P1：Claude Code、OpenCode**，按真实使用频率验证后再扩；
- 不在首期做“支持 31 种”的营销口径。

### 5.6 调度、并发与恢复

三层并发闸：

```text
单次执行并发：1（一个 Run 只有一个实际执行者）
每个 Agent 并发：默认 1，可配置到 6
每个节点并发：按机器 CPU/内存与 CLI 账号设置
```

执行租约：

- 节点认领 `runtime_task` 时写入 `lease_owner / lease_until`；
- 节点每 15 秒续租；
- 进程崩溃、WS 断开或租约过期后：
  - 未产生副作用的执行可自动重试；
  - 代码修改等有副作用的执行只标记 `interrupted`，保留 Workcell 和日志，不自动重放。

重试规则：

- `runtime_offline / timeout / agent_error` 可按策略重试；
- 用户取消、权限拒绝、审查阻断不自动重试；
- 每次重试生成新的 `AgentRun`，绝不覆盖旧记录。

### 5.7 Workcell、审查与合并

- 外部 CLI 只在独立工作区执行：
  - 本机服务器节点可直接复用现有 Workcell；
  - 远程节点会在节点本机创建 worktree，不能把远程路径当成本地路径使用。
- 改动以 patch + diff + 验证证据回传，不直接改用户主工作区。
- `AgentRun` 结束后：
  1. 验证类任务先跑确定性检查；
  2. 代码任务可进入现有只读审查；
  3. 再进入 `awaiting_review`；
  4. 人确认后才应用/合并。
- 继续保留当前安全口径：
  - 自动合并默认关；
  - 默认不 push；
  - 冲突即停；
  - 删除工作树保留审计记录。

### 5.8 Skills、团队与自动化

#### Skills

复用现有 Skill 体系，不另建 Multica Skill：

- 成功 `AgentJob` 可点“沉淀为 Skill”，来源绑定 `agent_job / agent_run`；
- 草稿必须经过编辑、实测和人工确认才能发布；
- 发布后带 `revision` 和源文件哈希；
- 团队共享 Skill 按企业空间/项目隔离；
- `AgentRun` 记录本次使用的 Skill 版本，便于复现。

#### 团队

继续用现有三层团队：

- 模式默认团队；
- 空间/项目团队 `space_team_member`；
- 会话临时成员。

第一版不做完整 Squad 路由。第二阶段如需“队长分派”，只在
`space_team_member` 上加队长和路由策略，不新建平行团队系统。

#### 自动化

不新建 Autopilot 表：

- 扩展现有 `scheduled_task`，让目标支持 `create_agent_job`；
- 复用 `routes/hooks.ts` + `goal_trigger_event` 做 Webhook 幂等；
- 工作单上配置并发策略：
  - `skip`：上次未完成则跳过；
  - `queue`：排队；
  - `replace`：取消旧任务后再跑。

---

## 六、对现有系统的最小改动

| 模块 | 改动 | 说明 |
|---|---|---|
| 人员任务板 | 增加“交给 AI”入口和关联结果区 | 不改 `board_issue` 状态机，不让 Agent 自动完成人员任务 |
| TeamHub | 增加“AI 执行”分段、工作单列表、Run 详情 | 复用现有资源、节点、云工作区区域 |
| Agent 配置 | 增加执行方式与运行时绑定 | 原生 ReAct / 外部 CLI 二选一 |
| Runtime Node | 增加 CLI 探测与 `agent_run` 任务类型 | 复用 WebSocket、事件、工作区表和节点令牌 |
| Workcell | 增加 `runtime_node_id` / 远程 patch 产物 | 本地与远程路径不混用 |
| 用量账本 | `usage_event` 关联 `agent_run_id` | 不复制一套成本统计 |
| Skills | 增加版本、来源 Run、共享范围 | 复用现有 skill/skill_draft |

明确不改：

- 不把内部子智能体变成 `board_issue`；
- 不替换现有 `llm_task` 主循环；
- 不引入 Go Daemon、PostgreSQL、Next.js；
- 不照搬 Multica 代码、提示词或 UI；
- 不新增一级“Agent 模式”；
- 不改变学习模式的任何界面结构。

### 6.1 最小接口面

接口只服务交接链，不把 AI 状态写进原任务状态机：

| 接口 | 用途 |
|---|---|
| `POST /api/task-board/issues/:id/delegate-ai` | 创建或返回该任务已有的活跃 `AgentJob`；请求体包含 Agent、验收、上下文和权限 |
| `GET /api/task-board/issues/:id/ai-links` | 查询该人员任务关联的代办及派生状态 |
| `POST /api/task-board/issues/:id/ai-feedback` | 将指定评论明确“发给 AI”，不默认转发普通内部评论 |
| `GET /api/agent-jobs` | TeamHub AI 执行台列表与筛选 |
| `GET /api/agent-jobs/:id` | 工作单详情、Run 历史与证据 |
| `POST /api/agent-jobs/:id/runs` | 重试、打回后继续、重新分派，始终创建新 Run |
| `POST /api/agent-jobs/:id/cancel` | 取消工作单及当前 Run |
| `POST /api/agent-jobs/:id/accept` | 人采纳结果，写入操作者与时间；不直接改人员任务状态 |
| `POST /api/agent-jobs/:id/request-changes` | 打回并携带结构化反馈，保留同一 Job |
| `POST /api/agent-jobs/:id/create-human-task` | 从 AI 阻塞项生成人员任务草稿，需人确认 |

所有写接口必须校验当前用户对人员任务、Agent、节点和空间的使用权限；`delegate-ai` 使用幂等键，双击不会创建两条活跃工作单。

---

## 七、分期实施

### Phase 0：协议验证（1 天）

- 用本机 Codex CLI 在临时仓库验证 JSONL 事件、退出码、中止和版本探测；
- 确认哪些能力能稳定解析，哪些只能降级；
- 用现有 Workcell 在隔离目录中跑通一个最小“改文件 + 测试 + 回传”样例。

停止条件：如果 CLI 没有可稳定解析的非交互输出，不进入 P0，先只做原生 Agent 队列。

### Phase 1：P0 最小闭环（约 6-9 人日）

交付出：

1. `agent_job`、`agent_run`、`work_link`；
2. TeamHub“AI 执行”列表与 Run 详情；
3. 原生 Agent 和 Codex CLI 两种执行器；
4. 本地 Runtime Node 的 CLI 探测、认领、心跳、事件和中止；
5. Agent 默认并发 1、Run 租约、失败重试与中断保留现场；
6. 人员任务“交给 AI”与结果回挂；
7. Workcell 隔离和现有审查/合并门禁；
8. 用量关联到 Run，未知费用明确显示“无结算数据”。

验收场景：

- 人员任务点“交给 AI”后，人员任务仍由人负责；
- 已领取任务交给 AI 后，负责人、`in_progress` 状态和人员任务卡片位置都不变；
- 同一任务连续点击两次“交给 AI”，只生成一条活跃 `AgentJob`；
- 普通内部评论不会发给 AI，点“发给 AI”的内容才会写入执行输入；
- Console 关闭后，本地节点继续执行；
- AI 完成后只在原任务留结果，不自动完成；
- “采纳结果”只关闭 AI 工作单；人员任务仍需本人按原流程提交验收/完成；
- 打回继续修改产生新的 `AgentRun`，原任务卡片不新增一张；
- 重试产生新 Run，旧日志和失败原因仍在；
- 同一 Agent 第二次派单会排队，不并行覆盖工作区；
- Agent 失败、取消、进程退出后，没有伪成功或重复副作用。

### Phase 2：P1 团队可用（约 8-12 人日）

交付出：

1. 企业空间共享 Agent/节点池、成员使用权限和审计；
2. 每个 Agent / 节点的并发配置与排队可视化；
3. Claude Code、OpenCode 适配器；
4. 从成功 Run 沉淀带版本和测试门禁的团队 Skill；
5. `scheduled_task` 与 Webhook 创建 AI 工作单；
6. 评论 @Agent 触发新 Run，并限制重复触发和循环交接；
7. 企业空间/项目级通知，只提醒待确认、阻塞和失败。

### Phase 3：P2 跨节点与协作增强（约 8-12 人日）

交付出：

1. 远程节点本机创建 Workcell，回传 patch / diff / 证据；
2. 支持实时插话的 provider 才启用“运行中纠偏”，其余降级为下一轮；
3. 团队队长路由与有限的交接护栏；
4. 按 Agent、工作单、项目统计 7/30/90 天任务数、等待时长、成功率、token 和估算费用；
5. 复用现有目标验证器，把工作单验收从代码扩展到办公/研究等类型。

---

## 八、风险与防线

| 风险 | 后果 | 防线 |
|---|---|---|
| 两张板仍被混用 | 用户不知道看哪里，状态互相污染 | 入口分开、对象分开，只通过 `work_link` 交接 |
| 让 Agent 自动完成人员任务 | 责任边界消失 | 默认只回写结果，不改人员任务完成状态 |
| 外部 CLI 绕过言智权限 | 任意写文件、执行命令 | 明确“由 CLI 自身沙箱 + Workcell 边界约束”；首次启用显式确认，不宣称等价于系统级强沙箱 |
| 多个 CLI 并发抢账号/CPU | 429、卡死、文件冲突 | Agent/节点双并发上限、单 Run 单写者、Workcell |
| 节点崩溃遗留运行中任务 | 永久卡住或重复执行 | 租约、心跳、显式中断；有副作用任务不自动重放 |
| 订阅 CLI 无准确费用 | 展示虚假成本 | token 能取则取；费用无结算数据就标“不可得” |
| 多用户越权使用节点/工作单 | 跨租户泄漏 | 所有查询和派发按 `workspace_id + user_id` 收口；节点共享需管理员授权 |
| Skill 被自动改写 | 团队经验悄悄漂移 | 草稿、实测、人工确认、revision 四道门 |
| 直接复用 Multica 代码 | 许可证与维护风险 | 只借鉴机制，全部自研并保持本仓架构 |

---

## 九、需要拍板

1. **是否确认“两张板，一条交接链”？**
   - 推荐：确认。人员任务板不承载 AI Run，AI 工作单放在 TeamHub。
2. **首期外部 CLI 选哪几个？**
   - 推荐：P0 只做 Codex CLI；P1 再加 Claude Code、OpenCode。
3. **首期范围选本地还是多用户共享？**
   - 推荐：P0 先单用户本机闭环；P1 再开放企业空间共享 Agent 池和节点池。
4. **AI 结果是否允许改人员任务状态？**
   - 推荐：默认不允许，只回写评论和证据；人可手动采纳并完成。
5. **是否允许另一方向自动生成人员任务？**
   - 推荐：先生成草稿，必须由人确认负责人和是否立项。
6. **外部 CLI 的默认并发和合并策略？**
   - 推荐：每 Agent 默认并发 1；自动合并继续关闭，默认不 push。

---

## 十、证据索引

外部：

- 文章原文：`https://mp.weixin.qq.com/s/x0cLp7aTY2VjLP-IciECKg`
- Multica 仓库：`https://github.com/multica-ai/multica`
- 核心概念：`apps/docs/content/docs/concepts.zh.mdx`
- 小队：`apps/docs/content/docs/squads.zh.mdx`
- 运行时与 CLI：`CLI_AND_DAEMON.md`、`README.zh.md`
- 数据迁移：`server/migrations/004_agent_runtime_loop.up.sql`、`055_task_lease_and_retry.up.sql`、`084_squad.up.sql`、`042_autopilot.up.sql`

言智内部：

- 人员任务板：`apps/server/src/services/task-board.ts`、`apps/server/src/routes/task-board.ts`、`packages/ui/src/views/TaskBoard.vue`
- TeamHub：`packages/ui/src/views/TeamHub.vue`
- 会话执行与运行地图：`apps/server/src/routes/llm-tasks.ts`、`packages/ui/src/views/TaskRunWindow.vue`
- 节点控制面：`apps/server/src/enterprise/{schema,runtime,runtime-ws}.ts`、`apps/server/scripts/enterprise-node-agent.mjs`
- 隔离与审查：`apps/server/src/services/{workcell-manager,workcell-core,code-review,merge-queue}.ts`
- 技能与自动化：`apps/server/src/services/skill-forge.ts`、`apps/server/src/routes/hooks.ts`、`apps/server/src/services/scheduled-tasks.ts`
- 用量：`apps/server/src/usage-ledger-sql.ts`、`apps/server/src/services/usage-ledger.ts`

---

## 十一、实施记录（2026-12-17）

### 11.1 已落地

| 模块 | 落地内容 |
|---|---|
| AI 执行台数据层 | 新增 `agent_runtime_binding / agent_job / agent_run / work_link`；AgentRun 保留每次重试历史，`work_link` 连接人员任务与 AI 工作单 |
| 人员任务交接 | `/task-board` 详情新增“交给 AI”；结果以 `agent_result` 评论回挂；人员任务负责人与状态不变；任务卡只显示派生 AI 标记 |
| TeamHub | 新增“AI 执行”分段、状态筛选、工作单列表、Run 详情、事件、隔离区 diff/文件、用量、采纳、打回、重试、取消、沉淀 Skill、转人员待办 |
| Agent 配置 | `AgentEditForm` 增加原生 Agent / 外部 CLI 绑定、运行节点、Provider 与并发上限 |
| Runtime Node | 节点探测 Codex / Claude / OpenCode；扩展 `runtime_task` 租约、心跳、Provider、attempt/failure；支持 agent_run 和取消帧 |
| CLI 执行器 | Codex、Claude Code、OpenCode Provider；独立 worktree、任务说明、JSONL 流、diff、文件、用量、中止、超时；不继承宿主 Codex 内部管道变量 |
| 原生 Agent | AgentJob 可直接创建原生会话并复用现有 ReAct 主循环、系统提示词、工具和模型候选池 |
| 调度恢复 | 原生 queued 安全重拉；已运行但进程/llm_task 消失的只标中断；外部 CLI 由 runtime_task 租约回收，不自动重放副作用 |
| 独立审查门禁 | 复用现有 `code_review` 与内置只读审查员；外部 CLI 回传 worktree diff，原生 Agent 在 Git 工作目录执行结束后采集 diff；通过进入待验收，明确阻断自动生成下一轮 Run，最多两轮，第三轮转人工，不静默放行；超时会中止审查任务 |
| 企业空间共享节点 | `runtime_node` 增加 `workspace_id / visibility`；节点所有者或管理员可共享给当前企业空间，仅同空间成员可见、可绑定、可下发任务；Runtime 管理页增加共享开关；定时任务每次执行前重验成员关系和空间状态 |
| 多人绑定隔离 | `agent_runtime_binding` 主键升级为 `(agent_id, user_id)`，同一公开 Agent 被多人使用时每人独立绑定节点与 Provider，不互相覆盖；旧库自动迁移；共享成员取消工作单时使用工作单所有者取消运行节点任务，补话注入工作单所属会话 |
| 空间边界 | AgentJob 创建、人员任务委托、Webhook、定时任务和节点绑定均优先使用认证后的 `workspaceId`；忽略请求体或任务配置伪造的空间值 |
| 自动化 | `scheduled_task` 新增 `agent_job` 类型与 skip/queue/replace 并发策略；`/api/hooks/:source` 可由事件幂等创建 AI 工作单 |
| 用量与通知 | `usage_event` 关联 `agent_job_id / agent_run_id`；TeamHub 汇总 7/30/90 天 token、调用和费用；待验收/失败/等待处理进入通知 |
| 技能 | 成功或失败 Run 都可生成 `skill_draft` 草稿，保留来源 Job/Run，仍需人工复核后发布 |

### 11.2 验证结果

- 服务端 `tsc --noEmit`：通过。
- 相关服务端测试：`agent-jobs`、`agent-job-review`、`agent-cli-runtime`、`agent-job-automation`、`task-board`、`usage-ledger`、`review-gate`、`hooks-route` 等通过；共享节点权限、多人绑定隔离、自动审查通过/打回/转人工和伪造空间值防护均有回归用例。
- UI `TaskAiDelegation` 挂载测试：通过。
- UI `vue-tsc --noEmit`：本次新增与修改文件无类型错误；全仓仍有既有学习模块测试的 12 个导出错误（与本次改动无关）。
- Web Vite 生产编译：通过（12178 模块）。
- 真实 CLI 冒烟：
  - Codex CLI：在临时 Git 仓库的隔离 worktree 中成功创建 `smoke.txt`，回传 diff、文件与 token；验证中发现并修掉 stdin EOF 与宿主 `CODEX_*` 环境泄漏。
  - Claude Code：非交互 `stream-json` 返回 `ok`，用量可解析。
  - OpenCode：本机未安装，Provider 已实现但未做真实二进制冒烟。
- 隔离 dev Web 真机验收（独立 DATA_DIR + 3002/5173）：
  - 已领取任务在人员任务板显示“AI 待验收”；
  - TeamHub 显示 Run、隔离区、`smoke.txt`、token 与无结算价提示；
  - 人员任务仍是“处理中”，评论出现 `AI 结果`；
  - 在 UI 点“采纳结果”后，AI 工作单变为“已采纳”，人员任务仍保持“处理中”。

### 11.3 当前边界

- 首批外部 CLI 不承诺实时 stdin 插话：原生 Agent 可注入当前轮，外部 CLI 在运行中收到补充要求时明确排队到下一轮。
- 外部 CLI 的实际命令权限由 Provider 自带沙箱与隔离 worktree 共同约束；不宣称等价于 OS 级强沙箱。
- OpenCode 适配器已实现，但当前本机未安装 OpenCode 二进制，因此未完成真实二进制冒烟；Codex CLI 与 Claude Code 已做真实执行验证。
- 完整 Squad / 队长自动路由仍未引入；团队能力继续复用现有 `space_team_member` 等结构，本轮只完成执行队列、人员任务交接、共享节点和可选审查门禁。
- 学习模式未改动。
