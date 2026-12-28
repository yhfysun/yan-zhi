# 公众号四文盘点项目融入方案：PromptHub / Chatterfly / Horizon / Anarlog（2026-12-28）

> 来源：用户给的 4 篇公众号文章（小G开源周榜、芋道源码 PromptHub、猫狸智元 Chatterfly、浪浪软件 御龙脚本）。逐条核实项目真实身份与许可证，对照言智现状做"已有 vs 缺口"，判断"能融入什么、要不要写代码、优先级"。
>
> **结论先行：没有一个需要整体搬进来，而且其中三个的核心能力言智已经有了。**
> - **Horizon（资讯聚合日报）→ 已存在**：`/news` 资讯中心 + `/sentiment` 舆情早就是移动底栏五大 Tab 之一，含 RSS 聚合、去重、正文抽取、情感分类、行情。真正的净增量只有两块：**用户自定义源** 和 **打分阈值→每日日报产物**（P1）。
> - **Anarlog（会议笔记）→ 已基本存在**：转写、录音中断恢复、`meeting-review.ts` 会议收口+行动项确认（Notes.vue，已提交 f0223e7）、`skill_meeting_notes` 齐活；系统声音回采（`audio:'loopback'`）和入站 MCP 服务（`mcp/inbound-server.ts`）两个"接外部编程助手"的原语都在。净增量只有**跨会议决策考古**（P2）。
> - **Chatterfly（语音工作台）→ 入口已存在、"成品化"是缺口**：`VoiceInputButton.vue`、全局语音胶囊（Freefall 方案 2026-12-25 落地）、VibeCoding 提示词优化 Skill 都在。**最戳痛点的净增量是"说话即成稿"：转写后加一道口语润色/去口癖/结构化的成品步骤，以及对选中文字的"双击语音原地改写"**（P1，纯编排、复用现有 skill 机制）。
> - **PromptHub（技能中枢）→ 唯一的真缺口、也是最高性价比的差异化点**：它是 **AGPL-3.0**，代码一行不进（与 Sculta GPL 同红线）；但它最硬的卖点"把一份技能/规则一键分发到 Cursor / Claude Code / Windsurf 等外部编辑器目录"，言智**确认没有**——`writeSkillToWorkspace` 只落自己的 `.yan-zhi/skills/`。加一条**"言智=母版源 → 导出分发到外部工具目录"的出向同步器**（P0，中量、零许可风险），把言智从"又一个 AI 编辑器"重新定位成"跨工具的 AI 编程资产中枢"，这是别的编辑器给不了的。
> - **Cinetic（动画 Skill，周榜第 2）→ 已覆盖**：Fotor/OiiOii/motlab `renderAt(t)`+`code_video_render` 早就是同一条"代码成片"路线（见 `Fotor-Agent代码成片-融入方案-2026-12-22.md`），本轮不再动，只记录两个可选效果位。
> - 周榜其余项目（Argus 任务管理器、Google GNM、Reverse API Engineer、garak、Deep-Live-Cam、Vibe-Trading、Agentic Awesome Skills、gpu-rental-budget）与本仓库产品主线关系弱，或属"调研记录即可"，本轮不排期（§7）。

---

## 0. 网络核实结果（先纠偏，再谈融入）

| 文章说法 | 核实结论 | 证据 / 许可证 |
|---|---|---|
| **PromptHub**"一站式 Skill 管理·一键分发到所有 AI 编辑器·1.8k Star" | ✅ 真实：`legeling/PromptHub`，跨平台 Electron 桌面工作台（Win/macOS/Linux，v0.7.1），把提示词/SKILL.md/Rules/MCP/插件收进本地单文件 SQLite 库，一键分发到 Claude Code/Cursor/Windsurf/Codex 等 15+ 工具，Symlink/Copy 双模式 + SHA-256 哈希防冲突 + FTS5 全文检索 + 版本回滚 + 多模型并排盲测 + WebDAV/S3/Docker Web 同步 | **AGPL-3.0**（私有商业软件，代码不可复用，只借机制） |
| **Chatterfly**"腾讯新出的 AI 原生语音助手·不必想好开口就好" | ✅ 真实：腾讯 2026-11-30 正式发布，官网 chatterfly.com，覆盖 Windows/macOS/iOS/Android（鸿蒙在途）。定位"嵌入任意输入框的全局语音助手"：非流式说完即成稿、AI 指令、6 个场景 Skill（工作汇报/会议纪要/AI 提示词/营销文案/项目推进/备忘待办）、双击语音原地改写、个人词库（可导入搜狗）、声纹识别；补齐 WorkBuddy 语音入口 | 闭源商业，不可搬运；理念可吸收 |
| **Horizon**"GitHub/HN/RSS 聚合去重→中文日报·自定义打分·38 选 16" | ✅ 真实：`Thysrael/Horizon`，多源信息聚合、去重、按类别独立打分+入选阈值、合并成一份中文日报 | 见仓库；言智 `/news` 已实现同形态能力的 80% |
| **Anarlog**"AI 会议笔记·录麦克风+系统声音·本地存·接 MCP 让编程助手查会议" | ✅ 真实：`fastrepl/anarlog`，桌面版录音/转写/纪要本机存，提供 MCP 服务供编程助手检索；Mac App Store 版不含该 MCP | 见仓库；言智相关原语基本齐备 |
| **Cinetic 3.1**"给 Codex/Claude Code 用的动画 Skill，字母里放视频、文字沿曲线走、Phrasing 波形对轴" | ✅ 真实（`Leonxlnx/cinetic`），但属"代码成片"效果位 | 见 §6，言智已覆盖该路线 |

---

## 1. PromptHub → "言智=AI 编程资产母版源，出向分发到外部编辑器"（P0，中量、零许可风险、最高产品杠杆）

**判断**：这是四件事里唯一言智**完全没有**、且**价值最高**的一块。PromptHub 的杀手锏不是"又一个技能库"（言智早有 `skills/`、`skill-files.ts`、marketplace 源、节点互联），而是**把一份母版一键分发到别人家的编辑器目录**——解决"同一条规则要手动抄进 `.claude/CLAUDE.md`、`.cursor/rules`、AGENTS.md、Codex …"的重复劳动。

已核实缺口：`writeSkillToWorkspace`（`services/skill-files.ts`）只把 skill 落到**本工作区**的 `.yan-zhi/skills/<名>/`，全仓 grep 无任何 `.cursor/rules` / `CLAUDE.md` / "分发到编辑器" 的出向写盘。

**落地点**（新建出向同步器，DB 为真相源，磁盘是投影——与现有 `skill-files.ts` 同构）：
1. **目标目录映射表**：定义每个外部工具的落点约定——Claude Code `~/.claude/skills/<名>/SKILL.md`、Cursor `.cursor/rules/*.mdc`、通用 `AGENTS.md` / `CLAUDE.md` 段落、Codex/OpenCode 等。首版只做 3~4 个高频目标，其余留 `manualHint`。
2. **Copy / Symlink 双模式 + 内容哈希**：照抄 PromptHub 的机制（非代码）——Copy 给每个工具独立副本；Symlink 指回母版，改一次全平台生效。写入前用 SHA-256 比对：磁盘与母版一致则跳过（幂等），**本地被外部工具改过则触发冲突保护、绝不静默覆盖**，把差异摆出来让用户选保留哪边。
3. **入口与审计**：Skill/规则管理页加"分发到外部工具"面板（选择目标+模式+范围：全局 / 按项目工作区）；所有出向写盘走 `tool-permission` / 高危确认，写盘路径限定在用户显式选定的目录内（对齐 `host_safe_delete` 式的显式路径授权，不自动扫盘改用户隐藏目录）。
4. **Rules / 提示词一并纳管**：把散在项目里的 `AGENTS.md`/`.cursor/rules`/`CLAUDE.md` 也能"收编进库→回写"，与 ① 同一套同步引擎；沿用现有"聚合文件改动以 `git show HEAD` 为底"的既有约定，别夹带他人半成品。

**红线**：① **AGPL-3.0 代码/二进制一律不进产物包**，只借机制；② 出向分发是**写用户真实文件系统**，属可逆但越界风险高——必须默认关闭、逐目录授权、留删除/还原入口，严禁在用户没点"分发"时自动改其编辑器配置；③ 不改 `writeSkillToWorkspace` 现有落盘语义（那是运行时投影，别和"出向分发"混成一个函数）。

**工作量**：目录映射 + Copy 分发 1.5 天；Symlink + 哈希冲突保护 1 天；管理页面板 1 天；Rules 收编回写 0.5 天。

---

## 2. Chatterfly → "说话即成稿"成品层（P1，轻量、纯编排、复用现有零件）

**判断**：语音入口本身言智已有（`VoiceInputButton.vue` getUserMedia→`/notes/transcribe` 回填、全局语音胶囊、移动端原生 `AsrPlugin`、`YZ_VOICE_CONTROL` 语音电脑操控）。Chatterfly 真正拉开体感差距、言智**缺**的是三件"成品化"小事，且都不动 ASR/TTS 引擎、不碰 `docs/本地ASR-whisper-方案.md:12` 的"不做流式/不做说话人分离"决定：

1. **口语→成稿后处理（最大增量）**：转写只给"中性原文"。加一道**说完统一整理**：剥离"嗯/然后/额"口癖、按语境理顺标点与段落、可选结构化（把零散口述拆成"背景/需求/注意"）。复用现有 skill 机制与 `llmJson` 宿主桥——把"语音输入后：只回填原文 / 出成稿"做成 `VoiceInputButton` 上的**一个下拉**（默认保持"只回填原文"，不改现有行为，对齐 Chatterfly"非流式、说完再整段整理"的正确设计，避开逐句蹦字打断思路）。VibeCoding 提示词优化 Skill 已存在，把它接进这条语音路径即可，不新造。
2. **对选中文字"双击语音原地改写"**：桌面端把当前选区/输入框内容交给语音指令做原地改写/拆段/补条件。依赖 computer-use 的输入注入与 `clipboard-sync`（都已有）。放 P2 评估，先做全局胶囊即可。
3. **个人词库沉淀**：用户手改过的识别结果（专有名词、同事名、英文缩写）自动学进一张 `user_voice_lexicon`，回流到成稿润色的纠错上下文（本地 whisper 无 hotword，就用润色层兜）。P2。

**红线**：语音不得绕过前端确认（高危动作仍点确认卡——沿用 Freefall 方案 §红线）；"出成稿"是**改写文本**，默认关，避免把用户想保留的口语原话悄悄改掉。

**工作量**：①成稿后处理 + 下拉 1 天；②原地改写 1 天（P2）；③词库 0.5 天（P2）。

---

## 3. Horizon → 补两块：自定义源 + 打分阈值日报（P1，`/news` 已有，非从零）

**判断**：别当"从零搭聚合日报"——言智 `/news` 已有 11 个 RSS 源、`stableNewsId`（sha1(url+title)）去重、cheerio 正文抽取、`ALLOWED_NEWS_HOSTS` 白名单（强制 https、剥 credentials/端口，防 SSRF）、`/sentiment` 情感分类、行情与 K 线。Horizon 相对言智**真正多出来的只有两点**：

1. **用户自定义源**（当前源写死 + 白名单，加不了自己的博客/GitHub Trending/HN/私有 RSS）。落地：新增 `news_user_source(user_id, url, label, category, enabled, created_at)`；抓取前对 URL 跑**与 `resolveAllowedNewsUrl` 同级的 SSRF 护栏**（强制 https、拒私有/回环 IP、拒凭据/端口、拒内网域名），首版仍走"用户显式添加白名单域名/URL"而非任意 https，稳定性与合规兼顾。GitHub Trending / Hacker News 无稳定 RSS 的走现成 `webfetch`/公开 JSON 适配。
2. **类别独立打分 + 阈值 → 每日日报产物**：Horizon 2.0 的"新闻和技术博客分开打分、各设入选门槛、最后合并成一份日报"是言智缺的语义（现在只是 `mergeNewsItems().slice(80/40)`）。落地：给每源/类加 `scoreRule`（关键词/情感/长度/互动信号 + 门槛），生成阶段产出一条**日报记录**（Markdown 文档落 `page_asset`/文档类型），经 `services/scheduled-tasks.ts` 定时触发、`im.ts`/`notifications` 推送到指定会话——全链路复用现有基建，只加"打分器 + 日报模板 + 定时打包"三小段。

**红线**：自定义源抓取是**服务端出网**，SSRF 护栏不可省（照 `resolveAllowedNewsUrl` 口径）；正文抽取沿用"仅供个人阅读、版权归原媒体"提示，不做批量抓取/转发；打分默认关闭、不改现有 `/news` 展示。

**工作量**：自定义源 + SSRF 1.5 天；打分器 + 阈值 1 天；日报产物 + 定时推送 1 天。

---

## 4. Anarlog → 会议"决策考古" + 入站 MCP 检索（P2，大部分已有）

**判断**：Anarlog 主打的言智基本都有——录音（`VoiceInputButton`/`Notes.vue` 20s 分段）、本地存（`notes` 表 + 会话本地优先）、结构化纪要（**`services/meeting-review.ts` 已提交** + Notes.vue"挂断即开工·出纪要/行动项·确认后才建任务"，正是 Teamily 方案 P0-2 的落地）、双源录音原语（麦克风 `getUserMedia` + 系统声音 `main.cjs` `audio:'loopback'` 已验证，**仅缺一个"同时录麦+系统声并合流成会议素材"的产品入口**）、接 MCP（`mcp/inbound-server.ts` + `inbound-auth.ts` 已在）。净增量：

1. **跨会议决策考古**（Anarlog 最打动人、言智最弱的一点："隔两个月还能查到当时为什么这么定"）：纪要里的"决议/变更"落一张 `meeting_decision`（议题、结论、时间、来源会议、被后续会议修订的指针），支持"这项决定最初在哪次会议定的、后来怎么变的"检索。复用 `memory-service.ts` 检索 + `meeting-review.ts` 抽取，中等量。
2. **会议笔记 MCP 只读检索口**：把"我的会议/转写"经现有 `inbound-server` 暴露成受 `inbound-auth` 鉴权的只读工具，让外部编程助手按关键词找相关会议、翻原话——即 Anarlog 的桌面版接法。工程量小（挂现有 MCP 服务），但要先定可见范围（仅本人空间，不跨用户）。
3. **会议专用双源录音入口**：在录音页加一个"会议模式=麦克风+系统声音"开关，底层 `getUserMedia`+`audio:'loopback'` 已具备，只做合流与落盘衔接。

**红线**：入站 MCP 检索的是用户私人会议内容，鉴权与可见范围必须收紧（`inbound-auth` + 空间隔离），默认关闭、用户显式开启；录音涉及他人——沿用 meeting-notes skill 的"敏感信息脱敏"，不做云端。

**工作量**：②MCP 只读检索口 1 天；③双源入口 0.5 天；①决策考古 1.5 天。

---

## 5. Cinetic（周榜第 2）→ 已覆盖，仅记两个效果位（不排期）

**判断**：Cinetic 是"给 Codex/Claude Code 用的代码成片 Skill"。言智的"代码成片"路线（motlab `renderAt(t)` + `code_video_render` + `a_builtin_mg_explainer_agent` + `skills/mg-explainer-skills.ts` 8 类信息 MG 版式）在 Fotor 方案里已判定"同一条路线、已存在"，**不重造**。

Cinetic 3.1 演示里两个效果若将来做 MG 模板扩展可顺带纳入（都属 `code_video_render` 契约内）：① **视频嵌进文字蒙版**（字母/词内部放一段视频、外部留黑）——文字轮廓做 clip-path/mask，视频作为受 mask 裁剪的 `clip-layer-media`；② **Phrasing 波形对轴**——把旁白录音铺到时间轴、按波形拖动某组字的出入时间。均需真机有视频素材/口播录音才值得做，收益偏锦上添花，**默认不做**。

---

## 6. 汇总：落地顺序与"要不要动代码"

| 步骤 | 内容 | 动代码 | 优先级 | 预估 | 主要落点 |
|---|---|---|---|---|---|
| A | PromptHub：出向分发器（目标目录映射 + Copy/Symlink + SHA-256 冲突保护） | 中 | **P0** | 2.5 天 | 新 `services/skill-distribution.ts` + Skill 管理页面板 |
| A2 | PromptHub：Rules（AGENTS.md/.cursor/CLAUDE.md）收编回写 | 少 | **P0** | 0.5 天 | 同上 |
| B | Chatterfly：语音"说话即成稿"后处理 + 一个下拉（接现有 VibeCoding skill） | 少（编排） | **P1** | 1 天 | `VoiceInputButton.vue` + skill 复用 |
| C | Horizon：自定义源 + 同级 SSRF 护栏 | 中 | **P1** | 1.5 天 | `news-service.ts` + `news_user_source` |
| D | Horizon：类别独立打分/阈值 → 每日日报产物 + 定时推送 | 中 | **P1** | 2 天 | 打分器 + `scheduled-tasks.ts`/`im.ts` |
| E | Chatterfly：双击语音原地改写 / 个人词库 | 少 | **P2** | 1.5 天 | computer-use + `user_voice_lexicon` |
| F | Anarlog：会议笔记入站 MCP 只读检索口 | 少 | **P2** | 1 天 | `mcp/inbound-server.ts` 挂工具 |
| G | Anarlog：跨会议决策考古 | 中 | **P2** | 1.5 天 | `meeting_decision` + `memory-service.ts` |
| H | Anarlog：会议双源录音入口 | 少 | **P2** | 0.5 天 | `getUserMedia`+`audio:'loopback'` |

**建议节奏**：先做 **A（PromptHub 分发）**——唯一硬缺口、零许可风险、差异化最强、直接扩大"言智=多工具资产中枢"的心智；再做 **B/C/D**（都是"已有地基上补语义"，用户可感知）；**E~H 按需排**。

**共同注意点（对齐 AGENTS.md / 既有惯例）**：
- **四个外部项目没有一个引入其代码**：PromptHub AGPL-3.0（红线，同 Sculta）只借机制；Chatterfly 闭源只学产品形态；Horizon/Anarlog 借打分与考古协议思想，复用言智自有实现。
- 技能一律走 `builtinSkillDefaults` + `SKILL_BODY_REFRESH_IDS`，生成文件不手改。
- 三处默认关：出向分发（写用户文件系统）、语音成稿（改写文本）、资讯打分/日报——**不静默改变现有 `/news`、`VoiceInput`、Notes 的既有行为**。
- 涉及出网抓取（自定义源）不可省 SSRF 护栏；涉及私人内容（MCP 检索会议、语音词库）必须收紧鉴权与空间隔离，默认仅本人。
- 改 `index.ts`/`db.ts`/catalog 等聚合热点按"以 `git show HEAD` 为底、脚本插入自己那几处"；动 dev 栈前读 `docs/开发启动规范.md`。

**不做什么**：
- 不装 PromptHub / Anarlog / Horizon 本体（言智是自有运行时，做机制不是当它们宿主）。
- 不为 Chatterfly 引入外部闭源语音链路，不动"本地 whisper 不做流式/说话人分离"的决定。
- 不把 `/news` 改成任意 URL 抓取（白名单/SSRF 护栏不放松）；不做资讯批量转发。
- 不为 Cinetic 重造"代码成片"管线（已存在）；其两个效果位无素材/无需求前不落地。

---

## 7. 周榜其余项目：只调研、不排期（本轮）

小G开源那篇的另外几个与言智主线弱相关，记录判断备查，暂不出方案：
- **Argus**（Win 任务管理器 / 端口占用归因）：言智"电脑操控/运维"已有进程与端口只读 MCP；可作为运维模式一个小的"端口占用→进程归因"快捷卡，非刚需。
- **Google GNM / Deep-Live-Cam**（头部姿态/换脸）：外部重资产模型能力，与"本地优先个人 AI 平台"冲突，且涉及真人肖像合规，不接。
- **Reverse API Engineer**（抓包生成接口客户端）：偏逆向工具，言智有浏览器/抓包原语，可作 page-asset 爬取的一个进阶调研项，本轮不做。
- **garak**（LLM 安全测试）：与"安全模式-对接线上漏洞平台"方案同域，属可选外接（用户自装 MCP，进程隔离不进产物），GPL/商业许可需先核。
- **Vibe-Trading / Agentic Awesome Skills / gpu-rental-budget**：投研/技能集/计费算术，与产品主线无关或仅技能内容，不引入。
