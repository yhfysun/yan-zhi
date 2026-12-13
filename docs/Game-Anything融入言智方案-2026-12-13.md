# Game-Anything 融入言智方案

> 调研对象：港大数据智能实验室 HKUDS《Game-Anything》(MIT, 2026-12-06 开源)。
> 一句话定位：**一套装在编码 Agent 工作区里的 harness**——把"我想学 X"变成规则严谨、点开即玩、且能当 Agent 训练环境的浏览器游戏。
> 本文目的：判断怎么融入言智，给出分阶段施工路线。**当前仅方案，未改代码**。
> 结论先行见 §1，需要你拍板的决策点见 §6。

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
- ⬜ **真 ablation**：`game-groundtruth-service.ts` 增"中和一条 skill 规则后重跑，断言结局/分数变化"，新诊断码 `GROUND_TRUTH_RULE_INERT`。验证：给一条对结果无影响的规则应被此码抓出。
- ⬜ **coverage**：玩法轨迹是否触发全部声明规则（现有 `COVERAGE_MISSING` 收紧为"每条 skill 规则都出现在某次 follow/violate"）。
- ⬜ **dominance（占优捷径）**：`game-qa-service.ts` 增"固定单一动作/贪心必赢"检测 → `DOMINANT_STRATEGY`。
- ⬜ **blind-play + notext（新人看得懂）**：playtest 增"隐藏 UI 文案后截图"与"首步是否可无引导达成"启发式判据 → `BEGINNER_OPAQUE`/`NOTEXT_HINT_LEAK`。
- ⬜ **style（画风一致性）**：cover 后加一次"风格包与资产一致性"抽检（可先 LLM 视觉判，标注为辅助非硬门）。
- ⬜ 每加一类检查：`game_evidence.kind` 复用现有枚举（不足才加列）；单文件测试同步补 case。
- ⬜ 工具链：`tools.ts` 暴露新检查给 agent；`routes.ts` `POST /projects/:id/verify`（聚合 6 项，映射原版 `ga verify`）。

### Phase 2｜体验设计先行的流程编排（缺口 A 前半，多为数据）
- ⬜ 更新 `a_builtin_game_designer` `system_prompt`（`game-studio/seed.ts:26-49`）：插入"澄清→requirements.json→design/knowledge.json→**风格 mock-up checkpoint**→**灰盒前两分钟 blind play**→可玩切片→迭代→verify→pack→publish"九步。
- ⬜ 新增 `ga-style-checkpoint` / `ga-greybox-checkpoint` 轻工具或复用现有 `validate`/`playtest` 的分支。
- ⬜ 把 Game-Anything 的 8 项体验标准写成 playbook/技能文档（Tier③），送 `game_template` 或 skill 资产。

### Phase 3｜模板/风格/技能资产（缺口 D，依赖 §6 决策 2）
- ⬜ 若允许引入：锁版本拷贝 Game-Anything 玩法模板与风格包到 game-studio 插件 `shared/assets`，经 `game-template-store` 注册为 `game_template` 行；标注来源与 MIT 许可。
- ⬜ 若纯自研：按我们 6 类模板 + 少量风格起步，schema 对齐以便后续再决定是否采纳上游。

### Phase 4｜人机共用训练环境（缺口 C，差异化，依赖 §6 决策 1/3）
- ⬜ `game_project` 加可选 `env_manifest_json`（DB 迁移，非 baked 表）：声明 `observation/action/difficulty/seedSplits/actionMask` 语义。
- ⬜ 把 `__yzGameTestHooks` 契约形式化：新增服务端 headless env runner（JSONL/HTTP），`reset(seed,split)`/`step(action)→{obs,reward,terminated,truncated,info}`。
- ⬜ 接进 `eval/`：复用 `live-harness.ts`/`trajectory-collector.ts` 做"言智 Agent 打游戏擂台"；先上 random/greedy 基线，Q-learning/PPO 视需要。
- ⬜ `ga window` 等价：输出"胜率 20–80% 难度档"；held-out split 上"相对冻结基线的提升(mastery)"作为 Agent 评测指标。
- ⬜ 边界纪律：训练 env 与 `game-pilot`（AI 玩**桌面**游戏）保持分离（`game-studio.ts:14` 现状），避免混职责。

### Phase 5｜发布目录与双语门（缺口 E，低优先）
- ⬜ `game_publication` 发布校验：需 EN + zh-CN 两版；封面/玩法片段走现有 cover/trailer。
- ⬜ 可选：本地"游戏目录"视图（对标 GameHub），入口放学习主页面（遵循 USER.md：入口放日常工作流页、带文字）。

### 验收最低集（每 Phase 收尾必跑）
- server：`game-groundtruth-service` / `game-knowledge-service` / `game-studio-routes` / `game-qa-service`（新增 case 全绿）。
- shared：`knowledge-game*`。
- ui：涉及编辑器/工作台改动跑 `GameProjectEditor` 相关 mount 测试（注意 7 个既有 `ai-panel` 失败与本次无关）。
- 带界面改动：按 USER.md 要求**真跑应用 + 真实数据截图**验收，测毕杀净进程、复用已跑实例。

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
