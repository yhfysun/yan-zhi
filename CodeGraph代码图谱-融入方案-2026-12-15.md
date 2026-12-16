# 「CodeGraph（代码知识图谱）」融入言智方案

> 调研来源：公众号《CodeGraph为什么突然这么火？》（`https://mp.weixin.qq.com/s/zK-yZ2yqDE61zTLdm5QQ2w`），指向 GitHub `colbymchenry/codegraph`（MIT，Rust+tree-sitter 内核，本地 SQLite 图谱，自带 MCP 服务）。
> 关联：本篇与 `Orca-ADE融入方案-2026-12-15.md` 同属「给编码 agent 降本增效」一条线——Orca 管**并行调度与隔离**，CodeGraph 管**让每个 agent 少翻文件、省 token**。两篇的「省额度」诉求与 `免费AI额度助手-融入方案` 同源。
> 日期：2026-12-15

## 0. 一句话结论

CodeGraph 解决的是**我们编程 agent 现在最真实、最烧钱的痛点**：在陌生/中大型仓库里靠 `grep → 读文件 → 猜路径` 反复打转。实测「工具调用 −88%、token −62%、端到端 +53%」。

**关键事实（2026-12-15 落地时二次核对，修正首稿）**：言智**已经有**一套内置代码智能，不是我首稿说的"没有代码大脑"——编码 agent 挂着 `code_search`/`code_outline`/`code_refs`/`code_graph`（符号→callers/callees，否则 hub 概览），由 **AST + `tsserver` LSP 层**（`services/lsp-manager.ts` P2-5）驱动，TS/JS 工程定位已经很强。

所以 CodeGraph 的定位从「补缺口」**降级为「增强」**：它的边际价值只在内置覆盖不到的地方——**非 TS / 多语言混编 / 超大仓首轮概览 / 跨框架路由→handler 链 / 纯本地跨语言图谱**。路径据此调整为「**内置 `code_graph` 为主，CodeGraph MCP 为可选补强**」，默认关闭、用户一键启用、不打进安装包。

## 1. 这篇文章到底讲了什么

CodeGraph 是一个纯终端 + MCP 的代码智能层，动手改代码前先把整仓织成一张本地关系图。三层：

| 层 | 做什么 |
|---|---|
| 解析层 | Rust 内核（编译进 tree-sitter）跨 30+ 语言抽符号建 Node、连调用/导入/继承建 Edge；容器感知调工作池，7 万文件 Linux 内核 12 分钟建完 |
| 存储层 | 工程本地 `.codegraph/codegraph.db`（SQLite，WAL 并发读 + FTS5 全文），**100% 本地、零外传**；文件监听 ~0.3s 增量 + 2s 防抖 + 重连校验哈希追平 |
| 接口层 | CLI / MCP / TS 编程接口三选一。MCP 默认**只暴露一个旗舰工具 `codegraph_explore`**（一次拿回带行号源码 + 调用链 + 变更波及半径），其余 `node/search/callers/callees/impact/files` 用 `CODEGRAPH_MCP_TOOLS` 按需挂 |

亮点设计：**单入口防选错工具**（实测摊开十几个碎工具反而让模型选错、更费 token，所以默认只开一个 explore）。边界：面向机器不是给人拖拽的 GUI；嵌入式 TS API 需 Node 22.5+（走 CLI/MCP 不受此限）；大仓首次建图预热 1–2 分钟。

## 2. 逐条对照言智现状（已核对到文件）

| CodeGraph 能力 | 言智现状 | 判定 |
|---|---|---|
| 给编码 agent 喂「查图代替翻文件」 | **已有内置**：`code_search`/`code_outline`/`code_refs`/`code_graph`（callers/callees/hub），AST + `tsserver` LSP（`services/lsp-manager.ts`）；编码/探索 agent 已强提示"优先 code_graph、禁止凭空猜"。CodeGraph 仅在**非 TS/多语言/超大仓/跨框架路由**上作增强 | 🟡 **已具备，非缺口** |
| 「先查调用关系与影响半径再动手」 | 已写进委派契约：架构师要求子体回「勘查结论：相关文件与 `文件:行号`、可复用的基建及其接法」（`builtin-task-mode-agents.ts:2368`）——**但全靠子体自己 grep 硬啃**，慢且费额度 | 🟡 **流程对、手段弱** |
| MCP 挂载 | `routes/mcp.ts` + `src/mcp/` 已支持 stdio(桌面)/SSE/Streamable HTTP；MCP 管理是「✅ 已完成」 | ✅ **接入通道现成** |
| 跨供应商/省额度心智 | `usage-ledger` + `cost-budget`；`免费AI额度助手` 方案同源 | ✅ 正好叠加收益 |
| Workcell 并行编码（接 Orca） | `workcell-manager.ts` 已按仓库并行多 Workcell | 🟡 图谱可按仓库/Workcell 复用 |
| 本地、源码不出网（企业内网） | 言智数据分层本就「本机文件默认本地存储」，离线随包（python-build-standalone 同类先例） | ✅ 理念一致 |

**结论（修正）**：接入通道（MCP）、产品理念（本地不出网）对齐；但「查代码」的核心能力**内置 code_graph/tsserver 已具备**。CodeGraph 是**面向非 TS/多语言/超大仓的可选增强层**，不是从零补缺。落地见 §4 与「落地状态」。

> **落地状态（2026-12-15）**：V1 第一步已做——① MCP 面板新增 `CodeGraph` **一键预置**（填好 `npx -y @colbymchenry/codegraph serve --mcp` + `CODEGRAPH_TELEMETRY=0`，复用既有 precheck→save→connect；stdio 仅桌面端、默认关闭，**不打进安装包**），文件 `packages/ui/src/components/McpPanel.vue`；② `a_builtin_code_agent` / `a_builtin_code_explorer` 提示各加一条**「内置 code_graph 优先、codegraph_explore 只在子体调、projectPath 传项目根」**（`db.ts`，二者 force_sync 重启生效）。
>
> **A2 实测结论（重要，改 B 的范围）**：`npx @colbymchenry/codegraph version`=1.6.7，CLI 在 Windows 自包含运行、init 3.7s 跑通。但用户当前加入的开发项目 `yanxian` 是 **Godot（`.gd` GDScript + `.tscn`/`.uid`）**——CodeGraph 明确报 *"No supported source files found … none in a language CodeGraph indexes"*，0 节点、对该项目**完全无效**（内置 AST/tsserver 同样不覆盖 GDScript）。→ CodeGraph 的真实适用面是 TS/JS/Java/Go/Python/Rust/C# 等 20+ 主流语言；**冷门语言项目就该用内置文件工具，别接 CodeGraph**。故 B（/code 一键建图）必须先做**语言/索引非空判定**再启用，否则对 Godot 这类项目会建出空图误导用户。

## 3. 融入设计（分两期，先低成本验证）

### V1｜内置 MCP 接入（不写新内核，最快见效）

把 CodeGraph 作为**预置 MCP 源**接入，复用现有 MCP 管理：

1. **注册一个内置 MCP 条目** `codegraph`（stdio，命令 `codegraph serve --mcp`，指向当前空间/仓库目录）。落点：照 `routes/mcp.ts` 既有内置/自定义 MCP 的形态加一条可选预置项，**默认关闭、用户点「为当前项目启用代码图谱」才挂**（尊重「百行小脚本不需要」的边界）。
2. **运行时就位**：`services/runtime-installer.ts` 已有「统一安装入口 + 离线随包」范式（python 运行时先例），给 CodeGraph 同样做一个可选组件（自带运行时的独立脚本路线，绕开 Node 22.5 嵌入限制——**走 CLI/MCP，不走嵌入式 TS API**）。
3. **引导 agent 用图**：在编码/架构类智能体的系统提示里，把「先 grep 找代码」升级为「**仓库含 `.codegraph/` 时，第一步 `codegraph_explore` 取入口源码 + 调用链 + impact，再决定读哪些文件**」；并配一个**内置 Skill**（`代码图谱排障`）沉淀「query→explore→callers→impact→affected 跑定向测试」的四步 SOP，让 `list_sub_agents` 委派时带上。
4. **只挂旗舰工具**：MCP 端只暴露 `codegraph_explore`，避免我们踩文章点明的「碎工具让模型选错」坑；`impact/affected/callers` 作为高级项收在 Skill/设置里按需 `CODEGRAPH_MCP_TOOLS` 开。

> V1 全部复用现有 MCP + 运行时安装 + Skill 机制，**主线代码零侵入**，可整体禁用回退。

### V2｜产品化深接（图谱成为代码工作台的一等能力）

1. **代码工作台（/code）一键建图**：打开仓库时若 `.codegraph/` 缺失，提示「建图（首次约 1–2 分钟）」，后台跑 `codegraph init --local-only` + 增量监听；顶部状态条显示符号数/边数/最近同步。
2. **Git 面板接 impact/affected**：改动一个符号时展示「波及半径」（`codegraph impact --depth N`）；提交前 `git diff --name-only | codegraph affected --stdin` 自动挑出受牵连测试，一键定向跑——直接强化现有三栏冲突/验收链路，并与 `智能体评测体系方案` 的「实证验收」互补（把「改了代码要测哪些」从猜变算）。
3. **与 Workcell 协同**（承接 Orca 方案）：并行编码任务在各自 Workcell 执行时，**复用同一仓库图谱**（图谱按仓库而非按分支，避免每 Workcell 重建）；勘查阶段统一走图，省下的 token 直接反映到 `usage-ledger`。
4. **企业内网卖点**：明确宣传「图谱与源码全程本地、零外传」，契合内网/合规客户，是差异化项。

## 4. 与 Orca 方案的关系（一张表看清）

| 维度 | Orca 融入（见另一篇） | CodeGraph 融入（本篇） |
|---|---|---|
| 治什么 | 多 agent **并行会不会打架**（隔离、预检、调度） | 单 agent **找代码烧不烧钱**（图谱检索） |
| 我们已有 | Workcell/子体/cron/权限/用量 基本齐 | MCP/运行时安装/Skill/代码工作台 通道齐 |
| 真正要补 | 运行层隔离、自动化预检、状态化等待 | 给编码 agent 接代码图谱 |
| 共同收益 | **省额度 + 并行提效**，同一套 usage-ledger 记账 |

两者**正交且互相放大**：CodeGraph 让每个并行 Workcell 内的 agent 少翻文件，Orca 式隔离让它们能同时起服务自测——合起来才是「多 agent 并行、还烧得起额度」。建议 P0 先做 Orca 的**自动化预检**（一个列即可），紧接着做本篇 **V1（内置 MCP 接 CodeGraph）**，两个都是小触面、当批可验收。

## 5. 风险与边界（照文章 + 我们现状）

- **别自研图谱**：30+ 语言、跨框架路由缝合、增量监听是长期重活，CodeGraph 已 MIT + SLSA，直接集成即可；随包需在 `NOTICE` 登记许可（对齐游戏工作室 `build/game-studio/NOTICE.md` 做法）。
- **百行小脚本别强上**：默认关闭、按仓库启用；UI 提供「这个目录没必要建图」的判断入口。
- **首次建图预热 1–2 分钟 / 大仓驻留上下文 +80%**：在 /code 与委派提示里如实标注，长会话预留窗口余量。
- **不走嵌入式 TS API**：绕开宿主需 Node 22.5+ 的约束；统一 CLI + MCP。
- **数据/安全**：`.codegraph/` 应 `.gitignore`（与开发仓库一致），多用户空间下按 `user_id`/空间目录隔离图谱文件，避免串号。

## 6. 落地顺序（粗）

| 阶段 | 项 | 触达面 | 量级 |
|---|---|---|---|
| V1-1 | 内置 CodeGraph MCP 预置项 + 运行时可选安装 | `routes/mcp.ts`、`runtime-installer.ts` | 小 |
| V1-2 | 编码/架构 agent 提示「先查图」+ 内置 Skill `代码图谱排障` | builtin 智能体提示、skills 预置 | 小 |
| V2-1 | /code 一键建图 + 状态条 | 代码工作台前端 + 一两个后端路由 | 中 |
| V2-2 | Git 面板接 impact/affected + 定向测试 | `services/git.ts`/merge-queue + UI | 中 |
| V2-3 | Workcell 复用仓库图谱 | `workcell-manager.ts` | 中 |

> 验证锚：拿一个**真实中大型样例仓库**，分别在「无图 / V1 有图」两种配置下让同一个编码 agent 做同一道「排查 X 报错、说明调用链」任务，对比 `usage-ledger` 记的工具调用次数与 token——用我们自己的账本复现文章的 −88%/−62%，再决定是否进 V2。

---

附：本篇核对的现有基建——`apps/server/src/builtin-task-tool-sets.ts`（编程 agent 文件工具）、`builtin-task-mode-agents.ts:2368`（委派勘查契约）、`routes/mcp.ts` + `src/mcp/`（MCP 通道）、`services/runtime-installer.ts`（运行时随包）、`services/workcell-manager.ts`（并行 Workcell）、`services/git.ts`（diff/hunk）；仓库既有 `.codegraph/`（`.gitignore` 第 8 行，开发期外部产物，非产品功能）。
