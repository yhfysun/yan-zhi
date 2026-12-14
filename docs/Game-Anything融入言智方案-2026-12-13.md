# Game-Anything 融入言智方案

> 调研对象：港大数据智能实验室 HKUDS《Game-Anything》(MIT, 2026-12-06 开源)。
> 一句话定位：**一套装在编码 Agent 工作区里的 harness**——把"我想学 X"变成规则严谨、点开即玩、且能当 Agent 训练环境的浏览器游戏。
> 本文目的：判断怎么融入言智，给出分阶段施工路线。**自研落地，不引外部 `ga` 依赖**（见 §0 实施进度，已改代码）。
> 结论先行见 §1，需要你拍板的决策点见 §6。

---

## 0. 实施进度（2026-12-14，自研落地）

已在 `apps/server` 现有 game-studio 服务上补齐 Game-Anything 最有价值的"质量闸门契约"，全程自研、未引入 `ga` CLI / Node / Python / Playwright 外部依赖。改动文件均为干净 game-* 文件，未触碰他人 in-flight 的 diff/workspace 文件。

| 已落地 | 落点 | 验证 |
|---|---|---|
| **决定性规则闸门**（对标第5项 groundTruth）：违反规则不仅要掉分，还必须**改变最终胜负结局**，否则判 `GROUND_TRUTH_RULE_NOT_DECISIVE`（抓到"只掉分不翻盘"的装饰规则）；per-rule follow+violate 即 coverage | `game-groundtruth-service.ts`（+ `outcomeClass`）、`shared/game/index.ts` 报告类型新增 `informedStatuses/misconceptionStatuses/decisive`、`scaffold.ts` 契约文档 | 单测 +5、真实浏览器 E2E 6/6 全绿 |
| **聚合验收 `ga verify` 六道契约**：playable / beginner / style(软门) / fair / groundTruth / reproducible，已实装硬门决定 `ok`，弱信号项标 pending 不冒充通过 | 新增 `game-verify-service.ts`，路由 `POST /projects/:id/verify`，工具 `game_project_verify`，报告落 `evidence/verify/report.json` | 单测 5/5 |
| **公平/占优捷径 + 新手可懂度**（fair / beginner）：固定输入扫结局分类抓 `DOMINANT_STRATEGY`/`NO_CLEAR_PATH`；冷启动首步可判 + 第一眼截图证据 | 新增 `game-verify-checks.ts`（`runFairnessCheck`/`runBeginnerCheck`，复用基础钩子），接入 verify 的 fair/beginner 槽位 | 单测 5/5（passed/dominant/no-hook 三态）；`game_evidence.kind` 未改（避免重建表），落 `evidence/fairness`、`evidence/beginner` 产物 |
| **人机共用训练环境擂台**（Phase 4，差异化重点）：`design/env.json` 声明观测/动作/难度档/留出划分；random/greedy/informed 同规则无头跑，留出集 mastery 判定"规则是否奖励知识"（`ARENA_NOT_TRAINABLE`），输出 20–80% 有效难度档 | 新增 `game-env-service.ts`（`parseGameEnvManifest`/`runAgentArena`），路由 `GET /env`、`POST /arena`，工具 `game_project_arena`，报告落 `evidence/arena/report.json`；`shared` 新增 `GameEnvManifest/GameArenaReport` | 单测 6/6（informed 胜→passed、informed 不胜→failed、缺 env→pending） |
| **双语发布门**（Phase 5）：只读检测 zh-CN/en，缺英文给 `L10N_EN_MISSING` | 新增 `game-localization-service.ts`，路由 `GET /projects/:id/localization` | 单测 2/2 |
| **方法论喂给游戏制作人**：体验设计先行九步、"规则即知识/必须决定结局"、误区可执行、早做前两分钟灰盒、交付前跑 verify | `seed.ts` 的 `GAME_DESIGNER_SYSTEM_PROMPT`（Tier③ 数据） | tools/plugin/mcp/routes 测试 20/20；server game-* 全量 76/76；shared knowledge-game 20/20 |

**仍为 advisory / 诚实边界（非回归）**：
- `fair` 用"固定输入扫结局"的通用启发式（无需改游戏契约即可跑），因此**设成软门**（`gate=false`，不阻断 `ok`）——它抓"任何输入都赢/都输"的退化游戏，但精确占优捷径检测仍可选加 `legalActions()` 钩子增强；缺钩子或推不到终局时如实 `pending`。
- `beginner` 产第一眼截图 + 冷启动首步判定，属**人工/视觉评审辅助**，同样软门，不冒充"真人看懂"。
- `arena` 的 informed 策略依赖 `nextAction`、字符串动作需游戏稳定 `step(id)`；模板多为数值输入天然适配。擂台是"Agent 学会"的可复现度量，**不等于"人学会"**——学习效果仍需前后测（见 §8 红线）。
- **未做（按你"自研"拍板）**：不导入 Game-Anything 的 MIT 玩法模板/风格包原文（§7 Phase 3 的"锁版本引入外部资产"改为纯自研、仅对齐 schema），故缺口 D 的资产"体量"未追平，能力契约已对齐。
- Phase 4 的 Python Gymnasium 客户端、PPO/多智能体、Godot/Unity 导出属重工程，本增量交付确定性内核 + random/greedy/informed 基线，未做外部语言 SDK。

工具计数：`game_project_*` 工具随 `verify`/`arena` 由 17→**19**（tools/mcp 计数测试已同步）。全量 `apps/server` game-* 套件 122/122、真实浏览器 E2E 6/6、`shared` knowledge-game 20/20、改动文件 tsc 零错。

**前端入口（2026-12-14 追加）**：`GameProjectEditor.vue` 质量面板新增「集体验收」「Agent 擂台」按钮（带文字，位于知识规则旁），verify 渲染六道检查表（通过/未通过/待办 + 诊断码），arena 渲染三策略训练/留出胜率、mastery、有效难度档。挂载测试 +2 全绿（`gameProjectEditor.mount.test.ts` 17/17）。真实浏览器 arena E2E 新增并通过：数值输入 fixture 上 informed 留出全胜、基线全败、mastery=1.0（`game-env-arena-e2e.test.ts`）。server game-* 全量复跑 25 文件 / 137 测试全绿；ui 侧 ai-panel 7 个失败为 jsdom 布局既有基线噪音，与本次无关。

**关于新增 `verify` 证据 kind**：本可给 `game_evidence` 落一条 kind='verify' 的行，但该表 kind 有 SQL `CHECK` 约束（`db.ts:8123/8147`），扩枚举需重建既有 SQLite 表，属多 Agent 热点 + 高风险；故本增量只写 `evidence/verify/report.json` 产物文件（六道检查各自的证据仍由原服务入库），不改表结构。若后续要 UI 直接列 verify 证据，再单独走带迁移脚本的 schema 变更。

---

## 1. 结论先行（TL;DR）

1. **不要整体接入 `ga` CLI。** Game-Anything 不是运行时库/云生成服务，而是给外部编码 Agent（Claude Code/Codex/Cursor…）用的脚手架，绑死 Node 20.10+ / Python 3.10+ / Playwright-Chromium，且刚开源一周、schema/CLI 仍在动（12-07 还在加 `ga mod`）。把它当依赖塞进言智运行时，违背"能数据化就别代码化 + 轻量隔离"的既定姿态，也撞上版本抖动风险。

2. **我们其实已经独立造出了它的骨干。** 对照清单见 §2：`design/knowledge.json` 规则schema、rule-effect 的 ground-truth 校验、headless Chromium 的 playtest/simulate、game-studio agent 工具链、evidence 绑定 revision——这些 Game-Anything 最有价值的部分言智已有等价物。**所以融入 = 补差量，不是重做。**

3. **推荐"混合式融入"（§5 方案 C）**：把它的**验收契约 + 环境声明契约**以数据/插件形式吸收进我们现有的 game-studio 与 eval 体系；把它的**技能手册 + 模板/风格包**作为可选资产 bundle 锁版本引入，喂给 `a_builtin_game_designer`；把它的**人机共用训练环境**接进我们已有的 `game-pilot` + `eval/live-harness`，让言智自己的 Agent 能在游戏擂台上评测/训练。

4. **差异化机会（比原版更值钱）：** 原版验收是"自证"，且面向人类学习；我们手上有 **agent-eval 体系**（`eval/trajectory-collector.ts`、`live-harness.ts`）。把游戏做成"言智 Agent 的决策类基准擂台"是原版没做深、而我们现成能做的方向。

---

## 2. 我们已有的 vs Game-Anything（对照表）

| Game-Anything 能力 | 言智现状 | 差距判定 |
|---|---|---|
| `design/knowledge.json`：规则带 id/kind/来源/边界，skill 规则必带 misconception | ✅ `apps/server/src/services/game-knowledge-service.ts:34` `parseGameKnowledgeMap`（`skill\|fact`、`source`、`boundary`、`misconception` 强制） | **几乎重合**，直接对齐即可 |
| 领域规则决定结果（第5项 groundTruth） | ⚠️ `game-groundtruth-service.ts:107` 已做"informed vs misconception 策略分数差"（`GROUND_TRUTH_NO_ADVANTAGE`），但这是**规则-优势**测试，不是**规则移除（ablation）** | 需补真·ablation 与 coverage |
| Playwright/Chromium 自动验收（能玩/可复现） | ✅ `game-qa-service.ts`：playtest(报错+截图)、simulate(`SIMULATE_NONDETERMINISTIC` 同种子同分、ref≥idle)、cover、trailer(FFmpeg) | **已有底座**，缺几种检查维度 |
| 新人看得懂 / blind play / 隐藏文字(notext) | ❌ 无 | 缺口 A |
| 占优捷径(dominance)、玩法覆盖规则(coverage) | ❌ 无（simulate 只测确定性） | 缺口 A |
| 画风校验(art-check)、独立评审员(`ga session --run`) | ⚠️ cover 只截图不判风格；无独立 reviewer 门 | 缺口 A |
| "先设计体验再动手"九步流 + 风格 mock-up 前置 checkpoint | ⚠️ `a_builtin_game_designer`(`game-studio/seed.ts`) 有 create→write→validate→ground-truth→playtest 工具链，但无**体验设计先行 / 风格确认 / 前两分钟**这几道前置门 | 缺口 A（流程编排，多为 Tier③ 数据/提示） |
| 31 玩法模板 + 13 风格包 + 3D 素材生成 | ⚠️ 少量手写弹幕模板(`danmaku-templates.ts`)+ Three.js vendor；ADR-0002 走自研+Apache 移植 | 缺口 D（资产库体量） |
| `ga.json` 声明 observation/action/difficulty/seed-splits | ❌ 无形式化声明；只有页内测试钩子 | 缺口 C |
| Gymnasium 式 `GymEnv` / `ga env`(JSONL/HTTP) / `ga arena` / `ga window` / 基线(random/greedy/Q-learning/PPO) / held-out mastery | ❌ 无。`__yzGameTestHooks{reset,step,getState,nextAction,actionTags}`(`scaffold.ts:199-216`, 6 模板实装)是最接近的原始接口 | 缺口 C（最有想象空间） |
| GameHub 目录 + EN/zh-CN 双语发布门 | ⚠️ `game_publication`/share/export 有，无策展目录与双语门 | 缺口 E（低优先） |

**关键认知**：Game-Anything 的"AI 生成垃圾游戏一票否决"= **8 项体验标准 + 6 项验收 + 独立 reviewer**，本质是一套**质量闸门契约**。这套契约才是真正值得吸收的资产，而不是它那些 CLI/引擎胶水。

---

## 3. 四类真实缺口（融入要解决的）

- **缺口 A｜验收契约不全**：只做了"能跑/可复现/规则有优势"，缺"新人看得懂 / blind play / notext / dominance / coverage / 风格 / 独立评审"。
- **缺口 B｜ablation 未做真**：现有是"遵守 vs 违反规则分数差"，原版是"删掉一条决定性规则、结局必须变"。二者互补，可合并成一个更强的 groundTruth 检查。
- **缺口 C｜训练环境未形式化**：测试钩子是"隐式、无类型、无空间声明、无 CLI/客户端、无难度分档、无留出集"，离"人机共用 RL 环境"还差一层 schema + runner。
- **缺口 D/E｜资产与目录**：模板/风格包体量小；无策展发布目录与双语门。

---

## 4. 融入的架构落点（对齐言智分层）

遵循手册三档：**① 可执行代码走 `.yzp` 插件；② 贡献/状态走 DB；③ 声明式行为走 DB 行**。

| 融入项 | 落点 | 档位 |
|---|---|---|
| 新增验收维度（blind/notext/dominance/coverage/style） | 扩 `game-qa-service.ts` + `game-groundtruth-service.ts`，证据仍写 `game_evidence`(kind 已含 `visual/performance`) | ①（新执行逻辑） |
| 真·ablation | 扩 `game-groundtruth-service.ts`：把某 skill 规则从模拟里置空/中和，断言结局变化 | ① |
| 体验设计先行 + 风格/灰盒 checkpoint 流程 | `a_builtin_game_designer` 的 `system_prompt` + playbook + 新工具 `ga-style-checkpoint`/`ga-blind-pack` 等价物 | ③/② 为主 |
| 模板/风格包/技能手册资产 | 锁版本导入为 game-studio 插件 `shared/` 资产 + `game_template` 行 | ②/③ |
| `ga.json` 等价环境声明 | 复用现有 `gameRef` 机制，在 `game_project` 加可选 `env_manifest_json` 列（**非 baked 表，走 DB 迁移**） | ② |
| 训练/擂台 runner | 接进 `apps/server/eval/`（复用 `live-harness` 采集）+ `game-pilot` 边界；基线先只上 random/greedy | ① |
| 双语发布门 | `routes.ts` publish/share 校验 + `game_publication` | ① 轻 |

红线（手册 §4/§7）：不新增未登记的 `permission`；不往 DB 存可执行 JS 再 `import()`；`game_project` 等聚合表用 `git show HEAD` 为基、Node 脚本插入、不碰他人 in-flight。

---

## 5. 三种集成形态对比

- **方案 A｜全量接入 `ga` harness 为外部依赖**：改造成本看似小，实则绑 Node/Python/Chromium、跟上游 schema 抖动、与 `.yzp` 轻量隔离姿态冲突。**不推荐。**
- **方案 B｜纯原则吸收（只改 prompt/文档）**：零风险但拿不到"真 ablation / 训练环境"这些差异化能力，价值上限低。
- **方案 C｜混合式（推荐）**：
  - C1 把**验收契约**补齐为原生服务改动（A+B 缺口）；
  - C2 把**技能手册 + 模板/风格包**作为锁版本插件资产喂给 game-designer agent；
  - C3 把**人机共用训练环境**接进我们已有 eval 体系，做成言智 Agent 擂台。
  - 每步都能独立交付、独立验证、可回退；且优先复用既有底座（groundtruth/qa/game-pilot/eval）。

---

## 6. 需要你先拍板的决策点

1. **范围**：只补验收契约（C1，最稳、贴合现有 game-studio）？还是连**Agent 训练擂台 C3**一起做（最有差异化，但要新增 env schema + runner）？建议先 C1+C2 落地，C3 单列试点。
2. **外部资产许可**：是否接受"锁版本引入 Game-Anything 的技能/模板文档（MIT）作为插件资产"，还是全部自研、只抄方法论？
3. **C3 宿主**：训练环境是给**言智内置 Agent 评测**用（接 `eval/`），还是对外暴露成标准 Gymnasium 接口（更重、更像原版）？

> 定了就按最完整方案一路推进，不在每步停下确认。

---

## 7. 分阶段施工清单（带状态勾选，实现时同步勾）

### Phase 0｜地基核对（0.5d，先做）
- ⬜ 跑现有相关测试拿基线：`pnpm --filter @yuanzhi/server test game-groundtruth-service game-knowledge-service game-studio-routes`、`--filter shared knowledge-game knowledge-game-stableid`。
- ⬜ `git show HEAD` 核对 `db.ts:7872-8071` 游戏表、`game-studio.ts` 未被他人 in-flight 改动污染。
- ⬜ 记录已知噪音（ui vue-tsc drama/visual、server host-bridge/memory-llm），不误判为回归。

### Phase 1｜补齐验收契约（缺口 A+B，主力，推荐先做）
- ✅ **真·决定性规则（已落地）**：`game-groundtruth-service.ts` 升级为"遵守 vs 违反不仅要拉大得分差，还必须**改变最终胜负结局**"，否则判 `GROUND_TRUTH_RULE_NOT_DECISIVE`（抓到只掉分不翻盘的装饰规则）。诊断码命名从 `RULE_INERT` 调整为 `RULE_NOT_DECISIVE`，与"结局未变"语义一致。报告新增 `informedStatuses/misconceptionStatuses/decisive`。真实浏览器 E2E 6/6 + 单测全绿。
- ✅ **coverage（已落地）**：per-rule 正确策略必须出现 `K#:follow`、误区策略必须出现 `K#:violate`，否则 `GROUND_TRUTH_COVERAGE_MISSING`（判定优先级：coverage → NO_ADVANTAGE → NOT_DECISIVE）。
- ✅ **dominance（占优捷径）（已落地，落点调整）**：实现于新增 `game-verify-checks.ts` 的 `runFairnessCheck`（用基础钩子"固定输入扫结局分类"，未污染 `game-qa-service`）→ `DOMINANT_STRATEGY`（任何输入都赢）/`NO_CLEAR_PATH`（都输）；缺钩子/推不到终局 → pending。verify 的 fair 槽位引用，软门。
- ✅ **blind-play + notext（已落地，取诚实版）**：`runBeginnerCheck` 产"第一眼截图"证据 + 冷启动首步判定 → `BEGINNER_COLD_START_OK`/`BEGINNER_NEEDS_REVIEW`（不冒充真人看懂）。canvas 游戏无法纯 DOM 隐藏文字，故 notext 以截图交人工/视觉评审，软门。原设想的 `BEGINNER_OPAQUE`/`NOTEXT_HINT_LEAK` 自动码需 LLM 视觉判，列为可选增强。
- ⬜ **style（画风一致性）**：cover 后加一次"风格包与资产一致性"抽检（可先 LLM 视觉判，标注为辅助非硬门）。
- ⬜ 每加一类检查：`game_evidence.kind` 复用现有枚举（不足才加列）；单文件测试同步补 case。
- ✅ 工具链（已落地）：`routes.ts` `POST /projects/:id/verify` + 工具 `game_project_verify`（新增 `game-verify-service.ts`，聚合 6 项映射原版 `ga verify`；beginner/fair 如实标 pending）。工具计数 17→18，tools/mcp 测试已同步。

### Phase 2｜体验设计先行的流程编排（缺口 A 前半，多为数据）
- ✅ 更新 `a_builtin_game_designer` `system_prompt`（`game-studio/seed.ts`，Tier③ 数据）：已插入"体验设计先行·规则即知识"方法论段——先设计体验、规则必须决定结局（点明 `GROUND_TRUTH_RULE_NOT_DECISIVE`）、误区可执行、早做"前两分钟"灰盒、交付前跑 `game_project_verify`。风格 mock-up / 灰盒独立 checkpoint 工具仍待后续（见下条）。
- ⬜ 新增 `ga-style-checkpoint` / `ga-greybox-checkpoint` 轻工具或复用现有 `validate`/`playtest` 的分支。
- ⬜ 把 Game-Anything 的 8 项体验标准写成 playbook/技能文档（Tier③），送 `game_template` 或 skill 资产。

### Phase 3｜模板/风格/技能资产（缺口 D，依赖 §6 决策 2）
- ⬜ 若允许引入：锁版本拷贝 Game-Anything 玩法模板与风格包到 game-studio 插件 `shared/assets`，经 `game-template-store` 注册为 `game_template` 行；标注来源与 MIT 许可。
- ⬜ 若纯自研：按我们 6 类模板 + 少量风格起步，schema 对齐以便后续再决定是否采纳上游。

### Phase 4｜人机共用训练环境（已落地，落点从"DB 列"改为"工程文件"以避免 schema 迁移）
- ✅ 环境声明改为工程内 `design/env.json`（文件，非 DB）：`observation/actionSpace/difficultyTiers/seeds/split(train,heldout)/deterministic` 语义；新增 `parseGameEnvManifest`/`readGameEnvManifest`。
- ✅ `runAgentArena`：random/greedy/informed 三种策略在同一份 `__yzGameTestHooks` 规则上无头跑（服务端脚本驱动，同种子可复现）。
- ✅ held-out mastery：留出档上 informed 胜率须胜过最强基线 ≥0.15，否则 `ARENA_NOT_TRAINABLE`（"这套规则真的在奖励知识"的工程验证）。
- ✅ `ga window` 等价：informed 胜率落在 20–80% 的难度档；`GET /env`、`POST /arena`、工具 `game_project_arena`，报告落 `evidence/arena/report.json`。
- ✅ 边界纪律：擂台只走 `game-studio` 的 web 游戏钩子，与 `game-pilot`（AI 玩**桌面**游戏）保持分离。
- ⬜ 后续（未做，重工程）：Python Gymnasium 客户端 / Q-learning/PPO / JSONL·HTTP 长会话 env server / Godot·Unity 导出；接 `eval/live-harness` 做 Agent 轨迹采集。

### Phase 5｜发布目录与双语门（双语门已落地，目录视图待前端排期）
- ✅ 双语检测 `assessGameLocalization`（只读、免迁移）：识别 zh-CN/en，缺英文 `L10N_EN_MISSING`；路由 `GET /projects/:id/localization`。可作为发布/入目录前的门槛引用。
- ⬜ 可选：本地"游戏目录"视图（对标 GameHub），入口放学习主页面（遵循 USER.md：入口放日常工作流页、带文字）。

### 验收最低集（每 Phase 收尾必跑）
- server：`game-groundtruth-service` / `game-knowledge-service` / `game-verify-service` / `game-verify-checks` / `game-env-service` / `game-localization-service` / `game-studio-routes` / `game-qa-service`（新增 case 全绿）。
- shared：`knowledge-game*`。
- ui：本增量未改前端组件；若接入编辑器/工作台入口再跑 `GameProjectEditor` 相关 mount 测试（注意 7 个既有 `ai-panel` 失败与本次无关）。

---

## 8. 风险与红线

- **上游太新**：schema/CLI 一周内仍在变——凡引用外部资产**必锁版本 + 存本地副本**，不把 main 当发布版。
- **验收≠学习效果**：原版也只"自证"，无前后测/对照。言智若要进课堂（我们有 K12/embedded 课程诉求），Phase 4 的 mastery 是"Agent 学会"而非"人学会"，学习效果需另设评测，不写进本契约冒充。
- **专业内容**：涉医学/法律/药理规则需领域专家过边界（我们 `design/knowledge.md` 已强制 `source`+`boundary`，正好承接）。
- **人好玩 vs Agent 可训**：最优策略常对人类单调，`dominance` 只能挡"一招通吃"，趣味性仍靠 blind play + 人判，不承诺全自动。
- **多 Agent 脏工作区**：`db.ts`/`index.ts`/`plugins.catalog.json` 是热点，按 §7 Phase0 与手册 §7 纪律只插自己的 hunk。

---

## 附：一句话给决策者
Game-Anything 值得抄的是**"规则即知识 + 六道验收契约 + 人机共用环境"这套质量与训练范式**；言智已具备其中大半底座，**优先补 Phase 1 验收契约、并把 Phase 4 做成言智 Agent 擂台**——既贴合应用进化姿态，又能长出一个原版没做深、我们却现成能做的差异化能力。
