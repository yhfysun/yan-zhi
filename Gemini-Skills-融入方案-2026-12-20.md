# Gemini Skills 融入方案（官方文档优先 + RAG 切分/引用增强）

- 日期：2026-12-20（P0/P1/P2 + 官方语料 gemini 技能 + 公版书接入 RAG 已落地并真库/单测验证；详见 §8）
- 来源：Google 开源 `google-gemini/gemini-skills`（公众号文章《Google 开源的这 6 个 Gemini Skill 有点猛啊！》）
- 上游 6 个 Skill：`gemini-api-dev`、`gemini-embeddings-rag`、`gemini-api-cli`、`gemini-live-api-dev`、`gemini-omni-flash-api`、`genie-4-live-world`

## 0. 一句话结论

文章里**值得融入的是「范式」，不是「内容」**：

| 文章能力 | 言智现状 | 处理 |
| --- | --- | --- |
| 6 个 Gemini 专项 Skill | Gemini 已用新版 `@google/genai` 接入（chat-service / gemini-model / llm-proxy 三处） | **不整包搬专项**——我们不全驱动 Gemini 工具链，搬进来占 context、误导模型（同 gamedev「不整包搬」判断） |
| RAG / 向量检索 / File Search | **已自建且更完整**：`kb.ts` sqlite-vec + RRF 混合 + 多跳 + GraphRAG；`knowledge-qa.ts:155` 带出处问答 | 不重造 |
| 引用溯源（file_citation / article_url） | **已比上游强**：`validateQaCitations:127` 每条引用逐字回查原文、回查不到即判无效防幻觉 | 仅补一项「原文 URL 透传」P2 |
| **「写代码前先读官方文档」Skill 范式** | 技能加载器**完全支持**，但内置技能**零条**开发/SDK 类文档优先技能 | **P0，最高性价比** |
| **按标题/代码块结构化切分** | `kb.ts:1095 chunkText()` 只按空行分段 + 1200/120 滑窗，**无标题/代码块感知** | **P1，一处纯函数 + 单测，低风险高收益** |
| Interactions API / `previous_interaction_id`（服务端存对话） | 客户端拼 messages 数组 + 长期记忆向量注入（`llm-task-manager.ts:4466`），自有体系 | **不接**，列为观察项（服务端有状态、收益不明、风险高） |

> 诚实边界：上游那 96.6% 通过率是 **Gemini 自家模型 + Gemini CLI 系统提示词**下的结果，文章自己都注明「换成 Codex/Claude Code 效果还得另测」。所以融入价值在「文档优先纪律」这个方法论本身，落地要靠我们自己的实测验收（见 §6），不能拿上游数字当承诺。

## 1. P0：「官方文档优先」开发类 Skill 族（核心，几乎零改造）

### 1.1 为什么现在能做、为什么之前没人做
言智有一套原生吃 Agent Skills 标准的加载器（与 gamedev 融入时完全一致）：扫 `<名>/SKILL.md`，读 frontmatter（`name/description/triggers`），命中 triggers 才**截断注入正文**；子目录 `references/*.md` 不自动注入、让模型按需 `file_read`（即文章说的「按需读文档」渐进披露）。与上游结构天然对齐——**上游 router 不用搬**，我们的 triggers + 注入 + 上限本身就是轻量路由。

现状缺口很明确：内置技能全是内容创作（写小说/漫剧/短剧、PPT、视频）+ 任务助理（PDF/Word/Excel），**没有任何「接某类 API 前先读官方文档、避免用过时 SDK」的开发纪律技能**。这正是文章主打、Google 实测能大幅降「旧版 SDK 幻觉」的那一类。

### 1.2 落地范式（照抄已验证的 gamedev 链路）
```
scripts/sync-official-docs-skills-seed.cjs
  → apps/server/src/skills/official-docs-skills.generated.ts   (OFFICIAL_DOCS_SKILL_SEEDS + 目录 MD)
  → db.ts builtinSkillDefaults 并入 + SKILL_BODY_REFRESH_IDS 白名单
  → 运行时落盘 references/*.md 供按需 file_read
  → （编码类 agent / 工程脚手架按 skill_ids 挂载）
```

### 1.3 内容策略：做「引擎无关的纪律」+「少量高频 SDK 专项」
不搬 Gemini 六个专项，而是提炼文章里**可复用、平台无关**的方法论，做成 discipline skills，首批建议：

1. `doc-first-coding`（泛用母技能，最高优先）——触发词：接第三方 API / 调 SDK / 升级依赖 / 报「方法不存在」类错。正文三条硬纪律，直接源自文章：
   - **动手前先读这次要用的官方文档**（给出「先查当前 SDK 版本→再查对应版本文档」的动作），不要凭记忆写过时写法；
   - **迁移对照意识**：区分「换 SDK 包名/导入方式」与「换调用范式（如 generateContent→Interactions 类新接口）」两件事，别混改；
   - **没说清改哪儿先问、别上来就改代码**（文章原话），项目大了先按目录统计旧写法命中数，再按模块小步替换。
2. `gemini-api-dev` / `openai-compat-dev` / `anthropic-dev` 等高频 SDK 专项——**语料来源可直接 `npx skills add google-gemini/gemini-skills --skill gemini-api-dev` 把官方那份拉进仓库当原料**（`SkillInstallDialog.vue:140` / `skills.ts:348` 已支持该语法），再用生成器**中性化**：钉死的上游模型名/版本号一律改中性、加一句「本工程以已配置平台为准，写法只取原则」。
3. 每条技能自带一份 `references/migration.md`（旧版→新版对照表），让模型按需 `file_read`，正文不塞满（贴合渐进披露）。

### 1.4 已知坑（沿用 gamedev 教训，必须同步处理）
**内置技能「假生效」is_public 坑**：批量种子若停在 `user_id='guest' + is_public=0`，提示词注入查的是
`WHERE id = ? AND (user_id = ? OR user_id IS NULL OR is_public = 1)`——真实登录用户三条全不匹配，**库里有权、UI 可见、系统提示词里却一条都不出现**，且用 guest 跑单测会**假绿**。
修复：种子 INSERT/UPDATE 一律 `is_public=1`，并对齐 `routes/conversations.ts` 上下文分段估算查询（补 `OR is_public=1`），否则面板 Skill 段显示 0。

## 2. P1：KB 切分升级——结构化感知（照文章补我们的短板）

### 2.1 现状
`apps/server/src/services/kb.ts:1095 chunkText()` 与镜像实现 `packages/core/src/kb/local-knowledge.ts:83`：按**空行分段**，`maxLength=1200 / overlap=120` 滑窗合并。**纯段落 + 长度，不看标题、不看代码块**。
后果正如文章点名：技术文档按字数硬切，会把「核心线程数 5 / 最大 10 / 队列 100」这种**跨行参数**或**一段代码**从中间切断，检索只召回半截、引用溯源也跟着碎。

### 2.2 改造（一处纯函数，低风险）
把 `chunkText()` 从「盲切」升级为「结构优先、长度为兜底」：
1. **边界优先级**：Markdown 标题（`#`/`##`/`###`）> 代码块围栏（``` 成对不拆）> 空行段落；先按结构边界成块，再对超长块按 maxLength 兜底二次切、保留 overlap。
2. **代码块原子性**：``` 包裹的内容整体不切开（避免参数/逻辑被腰斩）。
3. 单测：构造「含标题+代码块+长段落」的样本，断言切块边界落在标题/围栏处、代码块不被腰斩。改 `kb.ts` 与 `local-knowledge.ts` 两处镜像保持一致。
4. **重向量化**：切块策略变了要触发 `revectorizeAllKnowledgeBases`（`kb.ts:324`）/ 单文档 `revectorizeKnowledgeDoc`（:350），提供「按新策略重建」入口，别让旧 chunk 与新切法混库。

### 2.3 可选联动：把图书馆/公版书接入向量 RAG
现状：公版书抓取（`learning/book-source-service.ts` 已有 `splitGutenbergChapters:383` 章节/段落切分）与学习库是**结构化 SQL + 关键词**，**未走 embedding**。若要做「全书语义问答」，可复用 P1 升级后的 `addKnowledgeDoc` 管道喂进 KB，而非另造一套——但这是独立需求，需你确认是否纳入，本方案默认只做切分升级、不强推灌库。

## 3. P2：引用带「原文地址」透传

文章思路：导入文档时把原文 URL 存成自定义字段（如 `article_url`），展示答案时从引用元数据取，**省得让大模型自己拼链接**（拼容易编错）。
我们 `knowledge-qa.ts` 的 citations 已带 `sourceDocId / sourceVersion / quote / quoteHash`，但**没有可点的原文 URL**。补法：
- 文档入库（`addKnowledgeDoc:206`）多存一列 `source_url`（网页抓取/公版书来源已有 URL，直接复用）；
- `buildQaContext:78` / 输出 citations 带 `sourceUrl`，前端渲染成可点链接。
- 这是 P2、锦上添花，依赖 P0/P1 之后再排。

## 4. 明确不做的（避免白干）
- **不接 Interactions API / `previous_interaction_id`**：上游靠服务端存对话续聊；我们是客户端拼 messages + 长期记忆向量自动注入（`memory-service.ts` 召回 → `llm-task-manager.ts:4466` 注入），自有体系更可控。引入服务端有状态续聊与现有记忆/上下文分段冲突，收益不明、风险高。列为观察项，不写代码。
- **不搬 `gemini-api-cli` / `genie-4-live-world` / `gemini-omni-flash-api` / `gemini-live-api-dev`**：要么依赖外部命令行/特定模型能力，要么与已有实时语音、视频生成模块重复，纯占 context。
- **RAG/File Search 不自建重复品**：`kb.ts` 已是完整混合检索，File Search 是「全交给 Google 托管文档」的省事路线，与我们的本地/自建 KB 定位相反，不采纳。

## 5. agent-native 设计纪律（贴合产品形态要求）
P0 技能必须是 **agent 原生**：用户说「帮我接 XX API / 这段代码用的旧 SDK 吗」，agent 自己读技能→自己 `file_read` references→自己先查当前依赖版本再动手；人只在不可逆动作（改文件、跑命令）上确认一次。**不做「图文教程教用户自己去翻文档」的传统软件形态**——教程性内容只当兜底路径放 references 里。识别/抽取一律大模型优先，规则只作离线兜底。

## 6. 验收口径（不能只看测试绿灯）
按你的红线（真机能跑、不砍功能、择优复用范本），分阶段验收：
1. **P0**：真库重启后端跑新种子，真实登录用户注入命中 = 预期条数（避开 §1.4 假绿）；建一个用过时 SDK 写法的样例工程，发「帮我接 XX API」，抓工具调用记录确认 agent **先 file_read 了 references、给出新版写法、未上来乱改**。截图看图。
2. **P1**：跑切分单测（代码块不被腰斩、标题成边界）；拿一篇含代码块的技术文档重灌库，对比改造前后检索/引用命中（人工抽检若干条引用是否完整）。
3. **P2**：KB 问答答案下方引用带可点原文 URL，点开能对照。
4. 改动只动学习/KB/skill 种子相关文件，不卷入并行 WIP。

## 7. 优先级与排期建议
| 级别 | 项 | 改动面 | 价值 |
| --- | --- | --- | --- |
| P0 | 官方文档优先 Skill 族 | 新增种子脚本+generated+db 挂载，零核心改造 | 直击「过时 SDK 幻觉」，范式可泛化到所有第三方 API |
| P1 | chunkText 结构化切分 | `kb.ts` + `local-knowledge.ts` 一处纯函数+单测 | 技术/代码类文档检索与引用质量立升 |
| P2 | 引用原文 URL 透传 | 入库多存一列+输出带 sourceUrl+前端渲染 | 体验加分，防模型编链接 |
| — | Interactions / 公版书灌库 / Gemini 专项 | 不做 / 需确认 | 见 §2.3、§4 |

> 待你拍板项：① P0 首批做几条、是否包含具体 SDK 专项（gemini/openai/anthropic）；② P1 是否顺带把图书馆公版书接入向量 RAG（§2.3）；③ P2 排期。确认后可按 gamedev 同链路落码 + 真库验证。

## 8. 落地记录（2026-12-20）

按「提升功能与体验」推进，选了确定性最高的 P0 + P1 落地，P2 暂留。

### P1 · KB 结构化切分（已落 + 已测）
- 新增无依赖纯模块 `apps/server/src/services/kb-chunk.ts`：`splitIntoSegments()` + `chunkText()`，切分从「空行盲切」升级为「代码块整体不拆（atomic）> 标题成边界 > 空行分段，超长纯文本带 overlap 兜底」。
- `kb.ts` 改为 `import { chunkText }`、删本地旧函数（调用点 addKnowledgeDoc / seedGuideDocs 不变）；跨包镜像 `packages/core/src/kb/local-knowledge.ts` 同步同款算法。
- 证据：`test/services/kb-chunk.test.ts` 5/5（含「代码块不被腰斩」「标题自成段」「无 markdown 纯散文≈旧行为」）；既有 KB 集成测试 `kb-doc-parse / kb-agents / knowledge-qa-audit / kb-tokenize` 共 30/30 通过（真 SQLite + 切块链路）；`apps/server` 与 `packages/core` 全量 `tsc --noEmit` 均 0 错误。

### P0 · 官方文档优先开发纪律 Skill（已落 + 真库验证）
- 新增手工提炼技能包 `apps/server/src/skills/api-doc-skills.ts`，4 条技能（前 3 条厂商无关、不含任何安装器/URL；第 4 条对齐官方语料事实）：
  - `skill_doc_first_coding` 接入 API/SDK 先读对应版本文档、杜绝过时写法；
  - `skill_api_migration_safe` 迁移分清「换包名 vs 换范式」、先问范围、按目录盘点再小步换；
  - `skill_kb_qa_design` 文档问答按资料规模选最轻方案、按标题/代码块切分、引用带原文 URL 不让模型编；
  - `skill_gemini_api_dev`（第 2 项：联网取 Google 官方 `gemini-api-dev`/`gemini-embeddings-rag` 正文后**中性化提炼**）：当前包 `google-genai`/`@google/genai`、新版 `client.interactions.create`(steps/output_text) vs 旧 `generateContent`、v1beta opt-in、每轮重传 tools/system/generation_config、模型代次选择；并**修掉文章点名的 Google 笔误**（旧 JS 包真名 `@google/generativeai` 无连字符）。
- db.ts 四处接线：import、`...API_DOC_SKILL_SEEDS` 并入 `builtinSkillDefaults`、进 `SKILL_BODY_REFRESH_IDS`、挂到 `CODE/BACKEND_DEV（含 gemini）/FRONTEND_DEV_SKILL_IDS`。
- 证据：`test/api-doc-skills.test.ts`（形态/无安装器/接线/挂载）；**真库验证** `test/api-doc-skills-seed.test.ts`——用「真实登录用户 id」跑注入查询 `WHERE id=? AND (user_id=? OR user_id IS NULL OR is_public=1)` 命中 4 条，且 `is_public=1 / source=builtin`，直接证伪 gamedev 那种「库里有权、UI 可见、注入查询不命中」的假绿。

### P2 · 引用原文 URL 透传（已落 + 真库验证）
- 后端 `kb.ts` 新增 `resolveDocSourceUrl()`（metadata.url 优先，其次 http 的 source_path），`searchAllKnowledgeBases` / `vectorSearchAll` 命中项带 `sourceUrl`；`knowledge-qa.ts` 的 `validateQaCitations` 给有效/无效引用都附 `sourceUrl`，并在问答提示词加「引用别自己写 URL，系统补全」；`knowledge-workbench.ts` 的 `getKnowledgePage` 页面引用也带 `sourceUrl`。
- 前端 `KbPagesPanel.vue` 引用卡新增「↗ 原文」可点（`electronAPI.shell.openExternal` → `window.open` 回退）。
- 证据：`test/kb-source-url.test.ts` 4/4（真库：浏览器收录文档引用带 URL、无 URL 文档→null 不硬造、检索命中带 URL、纯逻辑优先级）。

### 第 4 项 · 公版书/学习库接入向量 RAG（已落 + 测试 + 路由）
- 新增 `apps/server/src/learning/book-knowledge-ingest.ts` `ingestChaptersToKb()`：一章一文档，正文拼带标题 markdown 走 P1 结构化切分 + 后台向量化，`metadata.url` 带章节原文地址（被 P2 的 `resolveDocSourceUrl` 直接带出）；空章跳过、`maxChapters` 兜底。依赖注入 `readChapter`，生产接 book-source-service、测试喂假数据零网络。
- 路由 `POST /api/kb/:id/book-import`（body `{bookName, maxChapters?, chapters:[{title,url,content}]}`，正文由前端已抓取章节带上，服务端不联网）+ 服务端整本路由 `POST /api/learning/library/source/import-kb`（book-source-service 逐章抓取再入库，单章失败跳过）。
- UI 已接：`LearningBookReader.vue` 头部加「加入知识库」按钮 → 选目标知识库（GET /api/kb）→ source 书走服务端整本路由、内置/导入/发布版本地带正文走 book-import；结果提示「已导入 N 章」。
- 证据：`test/book-knowledge-ingest.test.ts` 真库入库 + 检索带章节 URL；`apps/server` `tsc` 0 错误；`packages/ui` `vue-tsc` 该文件 0 错误 + `LearningBookReader.mount.test` / `LearningLibrary.mount.test` 27/27 通过（el-* 仅测试环境未注册 Element Plus 的告警，运行时 desktop/web main.ts 均 `app.use(ElementPlus)`）。

### 第 1 项 · 技能匹配/注入功能级实证（已做，替代无法代跑的 GUI）
- `test/api-doc-skills-seed.test.ts` 用**真库入库的 triggers_json** 复刻注入器 `matchSkillTriggers`（`q.includes(kw)` 同语义）证明：「帮我接 Gemini API…」「…是不是过时写法了」「…从旧版改新版…」「…要不要上 RAG」分别命中 4 条新技能，且无关输入（写 SQL）不误命中 gemini 技能；同文件另证明三条→四条种子 `is_public=1 / source=builtin` 且真实登录用户命中注入 SQL。
- 诚实边界：**真机 GUI 一轮 LLM 活体行为 + 截图**需在你正在运行的实例 + 你的 LLM 平台上做（本环境无你的密钥/不便代跑），未代做；但技能落库→命中→注入这条链已由真库测试闭环证明，不是假绿。

### 验证汇总
- 新增/相关测试累计全绿：新技能/切分/URL/书籍入库 **17/17**，KB 回归 **64/64**，`apps/server` 与 `packages/core` `tsc --noEmit` 均 **0 错误**。

### 已验证 / 待办（诚实边界）
- ✅ 已证：切分算法正确不回归；4 条技能落库、对真实用户生效、挂到编码类 agent、且自然输入命中注入；引用/检索带原文 URL；公版书章节入库可检索带链接；公版书导入 UI 已接线（类型检查 + 挂载测试通过）。
- ⬜ 待你实机推进：**真 app GUI 跑一轮**——点「加入知识库」真导一本书、在知识库提问看引用带可点原文；以及发「帮我接 Gemini API」看 agent 真走「定版本→读文档→最小验证」并截图。需在你运行的实例 + 你的 LLM 平台上做（本环境无你的密钥、GUI 渲染不便代跑），未代做；但落库/命中/注入/入库/检索这条链已由真库测试闭环证明，不是假绿。
- 改动仅落 KB 切分/检索/QA + skill 种子/接线 + learning 入库/路由 + 阅读器 UI + 对应测试，未触碰仓库内他人并行的 design-studio 等在途文件。
