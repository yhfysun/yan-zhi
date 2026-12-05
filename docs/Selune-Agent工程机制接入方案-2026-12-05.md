# Selûne / MoonBit Agent 工程机制调研与言智接入方案

> 日期：2026-12-05
> 状态：方案提案，待评审后进入拆解与开发
> 调研来源：<https://mp.weixin.qq.com/s/npafoQK3oB27HMcuoYIutA>
> 调研文章：《以太坊创始人，迷上了中国的编程语言！》
> 外部核对：
> - Selûne 仓库：<https://github.com/CharlesHoskinson/selune>
> - SelûneCraft 演示：<https://charleshoskinson.github.io/selune/play/>
> - MoonBit 1.0 RC：<https://www.moonbitlang.com/blog/moonbit-1-0-rc>
> - MoonBit 构建基准：<https://www.moonbitlang.com/blog/build-system-opensource>

## 一、结论先行

文章最值得借鉴的不是 MoonBit 本身，也不是 SelûneCraft 游戏或 Silverfire 密码学库，而是 Selûne 把多个编码 Agent 组织成工程流水线的方式：

```text
任务
  → 独立工作区
  → Agent 执行
  → 编译 / 测试 / 页面验收
  → 产出回执与证据
  → 独立审查
  → 合并或打回
  → 清理工作区
```

言智已经具备接入这套机制的大部分地基：

- `call_agent` 支持同步、后台和同轮并发委派。
- `plan_tasks` 支持 DAG、并行执行、失败重试、工件引用和确定性验收。
- `spawn_subagent` 支持运行时现场生成专项执行者。
- `git_worktree` 支持创建、列出和删除 worktree。
- `code_verify` 支持类型检查、测试、Lint 和构建，并生成执行回执。
- `code_graph` / `code_refs` 已提供代码符号、引用和调用关系查询。
- 目标模式已经具备持久化目标、事件、审批、幂等账本和确定性验收。
- 五维记忆、知识库、Skill、MCP、工具权限和浏览器桥可以直接复用。

当前真正缺少的不是更多 Agent，而是把已有能力串成一条可隔离、可验证、可追溯的工程闭环。

本方案建议新增一个横跨开发模式、目标模式和智能体编排层的统一能力：

> **Agent 工程闭环：每个任务在隔离工作区执行，以可验证证据交付，由独立审查 Agent 复核后进入合并队列。**

首期不引入 MoonBit、Selûne 运行时或外部 Agent 平台，只在言智内部实现以下三项：

1. Worktree Cell 自动隔离。
2. 统一交付证据中心。
3. 自动代码审查与打回循环。

## 二、调研判断

### 2.1 已核实的事实

| 事项 | 调研结论 |
| --- | --- |
| 文中人物 | Charles Hoskinson 是以太坊联合创始人、Cardano 创始人，不是唯一以太坊创始人，也不是 Vitalik Buterin |
| Selûne 是否存在 | 存在，Apache-2.0，仓库包含 Agent 适配器、worktree cells、Graph / Ontology、证据门禁和 MCS / MARS 相关内容 |
| MoonBit 1.0 RC | 2026-11-26 发布，编译器进入只修缺陷阶段，正式版计划于 2027-02-18 发布 |
| 游戏与加密演示 | 在线演示和仓库代码存在，但属于高密度技术验证项目，不等于完整生产系统 |
| “两天、15 Agent、比 Java Minecraft 快 10 至 15 倍” | 主要为作者自述，无法独立复现完整开发过程，且不是完整 Minecraft 的同口径对比 |
| “编译速度约为 Rust 的 10 倍” | 有特定历史基准支持，来自 2024 年 1,297 个包的构建矩阵，不代表所有项目普遍快 10 倍 |
| Silverfire 性能 | 有自测数据和回执，但快速路径涉及 Jasmin、C11 等实现，不是“纯 MoonBit 全面超过 OpenSSL” |
| GitHub 趋势前 50 | 未找到稳定、权威、可复现的统一统计口径，不作为决策依据 |

### 2.2 值得吸收的工程机制

| 机制 | 解决的问题 | 言智是否需要 |
| --- | --- | --- |
| Worktree Cell | 多个编码 Agent 互相覆盖文件、失败实验污染主工作区 | 必须 |
| 验收回执 | Agent 自述完成但实际未测试、未构建或未打开页面 | 必须 |
| 独立审查 | 编码者自写自审，容易漏掉回归和安全问题 | 必须 |
| Graph / Ontology | Agent 靠反复全文搜索理解项目，成本高且上下文膨胀 | 需要，做增强版 |
| Multi-Agent 批次 | 长任务无法在单轮内完成，需要多轮接力和并行 | 已有，需产品化 |
| Agent Adapter | 支持外部执行器、工具生态和对比测试 | 可选，第二期 |
| `moon prove` / 形式化验证 | 对高安全代码提供数学证明 | 不作为通用能力 |
| MoonBit 多目标编译 | 同源编译 Native / Wasm / JS | 与当前产品无关 |
| SelûneCraft / Silverfire | 验证平台能力的技术样例 | 不接入业务 |

### 2.3 不应照搬的部分

- 不把 MoonBit 引入言智主技术栈。
- 不嵌入 Selûne 内核，避免形成第二套任务、权限、记忆和工具执行体系。
- 不把形式化证明作为普通编码任务的强制门禁。
- 不把游戏 Demo 的帧率或密码学微基准当作整体工程效率证明。
- 不允许 Agent 自报“完成”后直接合入或发布。
- 不允许并行 Agent 默认共享同一工作目录。
- 不依赖文章中的外部平台、CLI 或账号体系完成核心闭环。

## 三、言智现状与差距

### 3.1 已具备能力

| 能力 | 现有实现 | 可复用方式 |
| --- | --- | --- |
| 子智能体并发 | `packages/core/src/tool/builtin/call-agent.ts` | 继续作为轻量并行委派入口 |
| DAG 计划 | `packages/core/src/tool/builtin/plan-tasks.ts`、`plan-runner` | 扩展计划项的隔离工作区与证据字段 |
| 运行时生成 Agent | `spawn_subagent` | 为临时审查员、补测员和迁移员生成专用角色 |
| Git 工作区 | `packages/core/src/tool/builtin/git-worktree.ts` | 从手动工具升级为调度器管理的生命周期 |
| 代码验证 | `packages/core/src/tool/builtin/code-verify.ts` | 作为证据中心的标准验证器 |
| 执行回执 | `createExecutionReceipt` | 统一收集命令、测试、文件和页面证据 |
| 代码图 | `code_graph`、`code_refs`、`code-symbols` | 增加缓存、增量索引和更强语义 |
| 目标模式 | 目标、批次、事件、审批、幂等账本 | 承载跨重启、跨审批的长任务 |
| Git 工具族 | `api_git_*` | 为合并队列提供 diff、暂存、提交、合并和冲突能力 |
| 代码审查能力 | 代码审查 Skill、代码团队子智能体 | 固化为独立验收角色和自动打回流程 |

### 3.2 当前缺口

1. `git_worktree` 仍是可由模型手动调用的工具，不是编码任务的默认执行单元。
2. `plan_tasks` 能并行执行，但没有为每个计划项自动创建和回收 worktree。
3. 验证结果存在于工具调用和回执中，但没有面向用户和上级 Agent 的统一交付证据。
4. 审查依赖用户主动选择代码审查模板，没有形成编码后必跑的独立门禁。
5. `code_graph` 主要依赖实时扫描和启发式分析，没有按 revision 缓存，也没有把文档、测试、API 和需求连成统一图。
6. 失败任务缺少标准的“保留现场、生成报告、清理工作区”闭环。
7. 多个 Agent 修改同一目录时，只靠提示词约束，没有调度器级互斥。

## 四、总体方案

### 4.1 核心抽象

新增调度层概念 `Workcell`：

```text
Workcell
  ├─ repoRoot
  ├─ worktreePath
  ├─ branch
  ├─ baseRevision
  ├─ executorAgentId
  ├─ model / budget / timeout
  ├─ allowedTools
  ├─ status
  ├─ verificationPlan
  ├─ evidence
  └─ reviewResult
```

一个 Workcell 对应一个独立的代码修改任务。调度器负责创建、运行、验证、审查、合并和清理，Agent 只负责在 Workcell 内完成工作。

### 4.2 端到端流程

```text
用户提出编码目标
  → 主 Agent 生成计划
  → 调度器为可并行的编码项申请 Workcell
  → 每个 Workcell 在独立分支与目录执行
  → code_verify / 页面验收 / 自定义验收
  → 生成 Evidence Pack
  → 审查 Agent 读取需求、diff、测试和证据
  → 通过：进入合并队列
  → 打回：带具体原因回到原 Workcell 修复
  → 合并完成或用户放弃
  → 删除 Workcell，保留审计记录
```

### 4.3 产品入口

不新增一级模式，直接增强现有开发模式：

- 任务运行指示行增加 `隔离执行`、`待验收`、`审查中`、`待合并`、`已打回` 状态。
- 开发模式右侧栏增加 `并行任务` 和 `交付证据` 两个工作面。
- 会话内继续显示简洁摘要，完整命令输出、diff 和审查记录进入侧栏按需查看。
- 目标模式沿用现有目标详情，不重复建设另一套任务界面。

## 五、能力设计

### 5.1 P0：Worktree Cell 自动隔离

#### 目标

编码任务默认不在主工作目录直接修改，而是进入独立 worktree。

#### 调度规则

1. 只有涉及代码写入、构建、测试或依赖变更的计划项申请 Workcell。
2. 只读探索、检索和文档分析仍可使用主工作区。
3. 同一 Workcell 同时只允许一个写入 Agent。
4. 同一仓库可并行多个 Workcell，但必须使用独立分支和目录。
5. 默认从当前任务确认的 `baseRevision` 创建，不隐式跟随最新 HEAD。
6. Workcell 目录必须位于言智管理的临时工作区，不能指向用户任意路径。
7. 分支名、目录名和 base ref 继续走现有 `safeRef` 与路径越界校验。

#### 生命周期

```text
requested
  → creating
  → ready
  → running
  → verifying
  → review_pending
  → merge_pending
  → merged / rejected / failed
  → cleaned
```

#### 失败处理

- 创建 worktree 失败：任务不开始，提示具体 Git 错误。
- Agent 执行失败：保留 worktree 和日志，进入 `failed`。
- 验证失败：同一 Workcell 允许有限轮修复，超过上限进入 `rejected`。
- 审查失败：生成阻断问题列表，带上一轮证据返回修复。
- 用户取消：停止任务，保留审计记录，再清理工作区。
- 应用重启：根据持久化状态恢复；无法安全恢复时标记为 `unknown`，不重复执行副作用。

#### 合并队列

首期只实现保守队列：

1. 验证通过的 Workcell 才能申请合并。
2. 合并前检查 base revision 是否变化。
3. base 未变化时允许 fast-forward 或生成独立提交。
4. base 已变化时先提示变基或人工处理冲突。
5. 默认不自动 push 到远端；推送需要单独权限或用户确认。
6. 合并后记录 commit、diff、证据和审查结果。

#### 涉及模块

- 新增：`apps/server/src/services/workcell-manager.ts`
- 新增：`apps/server/src/services/merge-queue.ts`
- 扩展：`plan-runner` 的计划项执行参数
- 扩展：数据库中的计划项、任务和目标关联
- 扩展：`git_worktree` 工具的状态查询和受控清理
- 前端：开发模式任务侧栏和运行指示行

### 5.2 P0：交付证据中心

#### 目标

每个编码任务都以一份结构化 Evidence Pack 交付，而不是只返回 Agent 的自然语言总结。

#### 证据结构

```json
{
  "taskId": "task_x",
  "workcellId": "cell_x",
  "requirement": "用户原始目标和验收项",
  "baseRevision": "git-sha",
  "branch": "codex/task-x",
  "commit": "git-sha",
  "changedFiles": [],
  "diffSummary": {},
  "artifacts": [],
  "checks": [
    {
      "kind": "command",
      "label": "typecheck",
      "command": "pnpm typecheck",
      "exitCode": 0,
      "durationMs": 12345,
      "outputDigest": "sha256:..."
    }
  ],
  "browserChecks": [],
  "review": {
    "status": "passed",
    "blockingFindings": []
  },
  "knownRisks": [],
  "manualApprovals": []
}
```

#### 用户界面

开发模式侧栏提供四个区域：

1. `变更`：文件列表、diff 统计、关键 hunk。
2. `验证`：类型检查、测试、构建、页面验收。
3. `审查`：阻断问题、建议、对应文件和行。
4. `交付`：commit、产物、风险、合并状态。

不把所有 stdout 直接铺在聊天里。聊天只显示结论、路径和失败摘要，完整输出按需展开。

#### 规则

1. 没有证据的任务不得标记为完成。
2. 验证失败时保留失败输出，不允许改写为“应该可以通过”。
3. 只展示证据摘要，原始输出受大小限制并持久化到文件或数据库。
4. 证据必须绑定 base revision、worktree、commit 和工具版本。
5. 用户手动确认作为独立证据类型记录，不能替代机器验收。

#### 涉及模块

- 扩展现有 `createExecutionReceipt` 的聚合用途
- 新增：`apps/server/src/services/task-evidence.ts`
- 新增：证据查询与导出 API
- 前端：`交付证据` 侧栏
- 复用：`code_verify`、`plan_tasks.verify`、目标模式验收器

### 5.3 P0：独立审查 Agent

#### 目标

编码 Agent 完成后，由一个看不到编码过程、只读取需求和证据的审查 Agent 复核。

#### 输入

- 用户需求与验收标准
- base revision 和当前 diff
- changed files
- 验证命令和真实输出
- 相关代码图子图
- 已知风险与未覆盖项

#### 输出

```json
{
  "status": "passed | changes_requested | blocked",
  "blockingFindings": [
    {
      "title": "并发写入仍可能覆盖同一目录",
      "file": "apps/server/src/services/plan-runner.ts",
      "line": 123,
      "reason": "新任务没有校验 workcell 是否已绑定",
      "suggestedCheck": "增加同一 workcell 单写入者测试"
    }
  ],
  "nonBlockingFindings": [],
  "missingTests": [],
  "evidenceGaps": []
}
```

#### 审查原则

1. 先找真实缺陷、回归、安全问题和缺失测试。
2. 不因为代码风格不同而阻断。
3. 阻断项必须对应具体代码位置或证据缺口。
4. 审查 Agent 默认只读，不能直接修改代码。
5. 修复由原编码 Agent完成，避免审查者同时成为实现者。
6. 同一轮最多自动打回 2 次，之后交人工处理。

#### 实现方式

- 首期使用内置只读审查子智能体。
- 输入通过结构化上下文包生成，不直接把整仓库塞入提示词。
- 只读限制由工具权限实现，不能只写在提示词里。
- 后续可复用 `spawn_subagent` 为安全、性能和兼容性生成专项审查员。

### 5.4 P1：Code Graph 2.0 与仓库 Wiki

#### 现状

现有 `code_graph` 能回答定义、引用、callers 和 callees，但主要是运行时扫描，图的关系类型和持久化能力有限。

#### 升级目标

建立按 Git revision 缓存的仓库知识图：

- 文件、目录、包、符号、接口、路由、组件、测试、配置。
- `CONTAINS`、`IMPORTS`、`CALLS`、`IMPLEMENTS`、`TESTS`、`ROUTES_TO`、`DOCUMENTS`。
- 每条节点和边记录来源：compiler、parser、rule、LLM inferred 或 human。
- 查询时只返回子图，不把整张图注入上下文。

#### 索引策略

1. TypeScript / JavaScript 优先使用 TypeScript compiler 或语言服务。
2. Vue 解析模板、脚本和样式引用。
3. 其他语言逐步接入 Tree-sitter 或语言服务器。
4. 文档和规则文件单独抽取，不与 compiler facts 混写。
5. 以 git revision + content hash 做缓存键。
6. 文件变化时只更新受影响节点、边和快照。

#### 仓库 Wiki

自动生成、但允许增量维护以下页面：

- 项目和模块概览
- 主要入口与运行链路
- 数据模型与 API 契约
- 测试地图和关键质量门禁
- 高风险模块与改动影响面
- 历史设计决策和已知边界

Wiki 页面必须引用代码位置或设计文档，不把模型推断写成事实。

#### 首期边界

- 先支持言智自身的 TypeScript / Vue 仓库。
- 不追求一次覆盖全部语言。
- 不替换 IDE 的精确导航。
- 不允许代码图自动修改源码。

### 5.5 P1：通用验收门禁

把任务验收从编码扩展到其他模式：

| 模式 | 验收示例 |
| --- | --- |
| 办公 | 文件存在、格式转换成功、关键字段和表格结构正确 |
| 工作流 | 节点产物存在、下游可读取、最终输出满足契约 |
| 店铺 | 页面操作后重新读取真实页面状态确认 |
| 学习 | 学习、练习和实践证据共同决定完成 |
| 剪辑 | 文件存在、时长、音轨、字幕和渲染规格正确 |
| 游戏工作室 | 构建成功、启动成功、关键交互和资源加载通过 |

统一验收器类型：

- `file_exists`
- `file_digest`
- `command`
- `http`
- `browser`
- `json_schema`
- `human_approval`
- 模式专用扩展

### 5.6 P2：学习知识关系图

文章中的 Graph / Ontology 思路也适合 Learning V2，但必须与代码图分开实现。

建议建立课程概念图：

- 先修、包含、对比、迁移和应用关系。
- 知识点关联例题、常见错误、实践产出和学习证据。
- 根据练习与实践结果计算掌握度。
- 复习推荐优先处理薄弱概念及其前置知识。
- 路线图和课程列表继续属于总览层，当前知识点仍进入沉浸学习台。

该能力应作为 Learning V2 的独立数据层，不把代码实体模型直接复用到教学数据。

### 5.7 P2：可选外部 Agent 适配器

现有 `codex_exec` 已证明可选外部执行器可行。

后续可抽象统一适配器：

- Codex
- Claude Code
- 其他 CLI Agent
- 本地模型 Agent

统一要求：

1. 必须在 Workcell 内运行。
2. 必须受工具权限和工作目录限制。
3. 必须输出 diff、命令回执和最终状态。
4. 不能绕过言智的验收、审查和合并队列。
5. 默认作为插件，不作为应用核心依赖。

## 六、数据模型建议

首期只新增必要表，复用现有任务、计划、目标、消息和文件记录。

### 6.1 `code_workcell`

| 字段 | 说明 |
| --- | --- |
| `id` | Workcell ID |
| `user_id` | 用户 |
| `conversation_id` | 会话 |
| `task_id` | 任务 |
| `plan_item_id` | 计划项，可空 |
| `goal_run_id` | 目标，可空 |
| `repo_root` | 仓库根目录 |
| `worktree_path` | 独立目录 |
| `branch` | 分支 |
| `base_revision` | 基线 commit |
| `executor_agent_id` | 执行 Agent |
| `status` | 生命周期状态 |
| `created_at` / `updated_at` | 时间 |
| `last_error` | 最近错误摘要 |

### 6.2 `task_evidence`

| 字段 | 说明 |
| --- | --- |
| `id` | 证据 ID |
| `task_id` / `workcell_id` | 关联任务与工作区 |
| `kind` | command/test/http/browser/file/review/approval |
| `label` | 可读名称 |
| `status` | passed/failed/unknown |
| `ref` | 命令、URL、文件或 commit |
| `payload_json` | 结构化结果 |
| `digest` | 内容摘要 |
| `created_at` | 时间 |

### 6.3 `code_review`

| 字段 | 说明 |
| --- | --- |
| `id` | 审查 ID |
| `workcell_id` | 被审查工作区 |
| `revision` | 审查 commit |
| `reviewer_agent_id` | 审查 Agent |
| `status` | passed/changes_requested/blocked |
| `findings_json` | 结构化问题 |
| `created_at` | 时间 |

### 6.4 `code_graph_snapshot`

首期可以直接保存图 JSON 快照和索引摘要，避免过早拆成复杂节点表：

| 字段 | 说明 |
| --- | --- |
| `repo_id` | 仓库 |
| `revision` | Git revision |
| `manifest_digest` | 输入文件清单摘要 |
| `graph_json` | 压缩后的图快照 |
| `status` | fresh/stale/failed |
| `created_at` | 时间 |

只有在查询规模和增量更新压力明确后，再拆成节点表和边表。

## 七、权限与安全边界

### 7.1 工作区隔离

- Workcell 只能创建在配置的临时根目录下。
- 所有路径经过现有 path guard。
- 分支名禁止以 `-` 开头，禁止 `..` 和非法字符。
- 默认不跟随符号链接跨出仓库。
- 同一 Workcell 只允许一个写入执行者。

### 7.2 Git 安全

- 自动创建和删除 Workcell 不等于允许自动 push。
- `git push`、强制推送和远端分支删除继续单独授权。
- 合并前必须校验 base revision。
- 发生冲突时停止自动流程，进入人工处理。
- 不使用强制 reset / checkout 清理用户改动。

### 7.3 工具权限

- 审查 Agent 只授予只读代码、Git、测试查询工具。
- 编码 Agent 不自动获得发布、运维和生产写入工具。
- 任何外部 Agent 适配器都必须在同一权限体系下运行。
- 工具输出中的第三方文本继续按不可信数据处理。

### 7.4 证据完整性

- 证据必须记录实际命令、退出码和摘要，不只保存模型转述。
- 输出被截断时明确标记，并保留可追溯文件。
- 页面验收记录 URL、时间、浏览器环境和检查项。
- 人工确认必须记录操作者、时间和确认范围。

## 八、实施计划

### P0：最小闭环

目标：一个编码任务能够自动隔离执行、验证、审查并交付证据。

任务：

1. 在计划项与目标批次中加入 `workcellId` 和基础生命周期。
2. 为编码类计划项自动创建 Workcell。
3. 将 `code_verify` 与计划验收结果汇总到 `task_evidence`。
4. 新增只读审查 Agent 和结构化审查结果。
5. 开发模式增加任务隔离状态与证据侧栏。
6. 验证失败时带证据返回修复，超过上限后停止。
7. Workcell 清理与异常回收。

验收：

- 两个并行编码任务不会修改同一目录。
- 每个任务能查到 base、branch、diff、命令和测试证据。
- 验证失败不会显示为完成。
- 审查阻断项能准确回到修复流程。
- 取消或重启不会重复执行非幂等操作。
- 合并和 push 仍保持权限隔离。

### P1：代码图与仓库 Wiki

任务：

1. 建立 TypeScript / JavaScript 增量索引。
2. 增加 Git revision 缓存和 stale 判断。
3. 为审查 Agent 提供相关代码子图。
4. 生成仓库 Wiki 初稿并提供来源锚点。
5. 接入 Vue 单文件组件和测试关系。
6. 评估其他语言的索引器。

验收：

- 修改少量文件时只更新受影响索引。
- 审查上下文不再依赖无边界全仓搜索。
- 图和 Wiki 中的关键结论可以回到代码位置。
- 陈旧索引会明确标记，不静默使用。

### P2：横向扩展

任务：

1. 为办公、工作流、店铺、学习和剪辑接入统一验收器。
2. Learning V2 建立独立课程知识关系图。
3. 抽象可选外部 Agent 适配器。
4. 增加任务证据导出、审计和团队共享。
5. 评估高安全场景的契约验证和形式化验证接入点。

验收：

- 非编码任务同样遵循“产物 + 验收 + 证据”模型。
- 学习完成由多类证据计算，不由点击完成代替。
- 外部 Agent 无法绕过 Workcell、权限和审查。

## 九、非目标

- 不在本次接入 MoonBit 编译器或运行时。
- 不复制 Selûne 的完整平台架构。
- 不引入 SelûneCraft 或 Silverfire。
- 不实现通用定理证明系统。
- 不新增独立“Agent 工程模式”一级入口。
- 不重写现有 ReAct 循环。
- 不改变工作流静态引擎的控制语义。
- 不改变学习模式“总览层 + 沉浸学习台”的既有结构。

## 十、风险与应对

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| Workcell 数量失控 | 磁盘占用和 Git 管理复杂 | 并发上限、TTL、异常回收、容量检查 |
| 自动合并覆盖用户改动 | 数据风险 | base revision 校验、默认不自动 push、冲突即停止 |
| 证据数据过大 | 数据库膨胀和界面卡顿 | 摘要入库、完整输出落文件、定期归档 |
| 审查 Agent 误报 | 反复打回和成本增加 | 阻断项必须有证据，限制自动轮次，支持人工放行 |
| 代码图过期 | 误导 Agent | revision 绑定、stale 标记、查询时回退实时定位 |
| 外部 Agent 绕过权限 | 安全和数据风险 | 仅在 Workcell 内运行，统一工具网关和审计 |
| 上下文继续膨胀 | 成本和准确率下降 | 只注入任务相关子图、证据摘要和失败片段 |

## 十一、待评审决策

1. 首期 Workcell 是否只用于开发模式，还是目标模式中的编码任务也默认启用。
2. 验证通过且审查通过后，是否允许自动在本地分支合并，还是必须用户点击确认。
3. 是否将交付证据作为所有模式统一模型，还是先在开发模式验证一轮。
4. 审查 Agent 是否允许调用测试工具补跑，还是只读取现有证据。
5. 代码图首期只支持言智自身 TS / Vue，还是同步覆盖用户常见 Java / Python 项目。
6. 学习知识关系图是否单独立项，避免与本次 Agent 工程闭环混淆。

## 十二、建议决策

建议首期采用以下保守口径：

- Workcell 只对开发模式和目标模式中的代码写入任务自动启用。
- 自动本地合并可配置，默认关闭，只进入待合并队列。
- 审查 Agent 只读，可要求补跑测试，但不能自行改代码。
- 代码图先做 TypeScript / Vue 增量索引，其他语言保持现有工具兜底。
- 学习知识关系图作为 P2 单独立项，不阻塞 Agent 工程闭环。
- 交付证据先服务开发模式，验证稳定后再横向推广。

最终目标不是把言智做成 Selûne，而是把 Selûne 已验证的工程约束转化为言智自己的可产品化能力：

> **Agent 可以并行，但工作区必须隔离；任务可以长跑，但状态必须可恢复；完成不能自报，必须有证据；代码可以自动生成，但合入必须经过审查和门禁。**
