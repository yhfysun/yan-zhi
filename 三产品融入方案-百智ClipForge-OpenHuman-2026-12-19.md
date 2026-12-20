# 三竞品融入方案：百智办公 × ClipForge × OpenHuman

> **调研来源**
> - 文章①：《实测开源百智办公AI工作台，把团队 AI 盘活》（AI目录君）→ 长亭科技 `chaitin/MonkeyCode`
> - 文章②：《一个神级 AI 带货短视频生成工具，开源了》（程序汪）→ `xixihhhh/clipforge`（原名带货剪手，AGPL-3.0）
> - 文章③：《4.3万 Star，AI Agent 赛道又杀出一匹黑马！》（芋道源码）→ `tinyhumansai/openhuman`（GPL-3.0）
>
> **日期**：2026-12-19

## 0. 一句话结论

三篇分别覆盖**企业管控**（百智办公）、**电商短视频流水线**（ClipForge）、**个人长程记忆与降本**（OpenHuman）。言智在**企业管控骨架**（RBAC/规则/计费/审计）和**视频编辑深度**（clip-mode 40+ 服务）上已有相当基础，在**个人记忆主动采集**和**工具输出前置压缩**上存在明确缺口。本方案筛出 **15 个高价值融入项**，按 V1（1 周内可落地、复用现有通道）→ V2（产品化深接）→ V3（远期生态）三期推进。

---

## 1. 百智办公（MonkeyCode）—— 企业 AI 工作台

### 1.1 文章要点速览

| # | 功能 | 文章描述 |
|---|------|----------|
| B1 | 强制规则 | 管理员把合规要求写成规则，打开「对授权范围内用户强制开启」开关，部门人员使用 AI 时自动注入 |
| B2 | `/` 引用资源 | 输入框输入 `/` 弹出后台预配好的模型、技能、知识库，无需手动搜 |
| B3 | 快捷入口卡片 | 输入框下方预置海报/Logo/图片/网页/PPT/视频等高频场景卡片，一键发起 |
| B4 | 操作留痕 & 导出 | 谁在什么时间从哪个 IP 登录、做了什么，日志可导出 |
| B5 | 安全设置页 | 管理员控制普通员工能否添加模型/技能/规则、能否分享配置 |
| B6 | 部门知识库 | 按部门建组，新人入组自动绑定部门知识库 |
| B7 | 席位管理 | 一键禁用收回席位，防止资产流失 |
| B8 | Win7 兼容版 | 专门出 Win7 安装包 |
| B9 | 私有化部署 | 开源、数据留公司服务器 |

### 1.2 逐条对照言智现状

| # | 百智办公能力 | 言智现状 | 判定 | 说明 |
|---|---|---|---|---|
| B1 | 强制规则 | `team_rule` 表已有 `required` 字段；`listRulePromptForAgent()` 在 `llm-task-manager.ts:10786` 注入规则。**但**：① 管理 UI（`routes/enterprise.ts`）缺「对指定用户/部门强制开启」的开关列；② 运行时只检查 `required && enabled`，未按用户绑定的组织/角色做范围过滤 | 🟡 **骨架有，闭环缺** | 补全 scope 过滤 + 管理页加列 |
| B2 | `/` 引用资源 | 输入框已有 `/command` 技能触发；模型选择器在设置页。**但**：`/` 不弹出知识库、不弹出管理员共享的模型池 | 🟡 **半覆盖** | `/` 扩展为统一资源引用面板 |
| B3 | 快捷入口卡片 | `packages/ui` 有 `QuickAction` 组件在输入框下方。**但**：当前只硬编码几个通用动作，不从后台/模式配置动态生成 | 🟡 **有组件、缺动态化** | 管理员可配置快捷入口卡片 |
| B4 | 操作日志导出 | `enterprise/audit.ts` 有审计记录函数，写入 `audit_log` 表。**但**：无导出 API（CSV/JSON），管理页无日志查看 Tab | 🟠 **有记录无呈现** | 加导出接口 + 管理页日志面板 |
| B5 | 安全设置页 | RBAC 权限树极完整（`rbac.ts:PERMISSION_TREE`），`resource-acl.ts` 支持按资源 ACL。**但**：没有集中的「安全设置」页面把"普通成员能不能添加模型/技能/规则/分享"收在一起 | 🟡 **底层全，UI 散** | 新建安全设置聚合页 |
| B6 | 部门知识库 | `knowledge_base` 表存在，`resource-acl.ts` 可绑 org/role。**但**：无「加入部门自动获得该部门知识库」的绑定逻辑 | 🟠 **底层可支撑，上层缺** | 远期（团队模式成熟后） |
| B7 | 席位管理 | 用户 CRUD 在 `routes/admin.ts`，禁用在 `enabled` 字段。**但**：无席位概念、无收回/转移流程 | 🟢 **远期 / 低优先** | 个人版不需要 |
| B8 | Win7 兼容版 | Electron 44.7 不支持 Win7（Chromium ≥111 已废弃）。**不可行** | ❌ **放弃** | — |
| B9 | 私有化部署 | `package-server-linux.cjs` + `server-linux.Dockerfile` 已有；`deploy-server.cjs` 有一键部署 | ✅ **已具备** | — |

### 1.3 融入方案

#### V1：补全强制规则闭环（B1）

**目标**：管理员在后台创建规则后，可勾选「强制生效」并指定范围（全平台/指定组织/指定角色），该范围内用户的所有会话自动注入规则，用户无法关闭。

**实施细节**：

1. **数据库迁移** — `enterprise/schema.ts` 的 `team_rule` 表加列：
   ```sql
   ALTER TABLE team_rule ADD COLUMN enforce_scope TEXT DEFAULT 'owner';
   -- 枚举: 'owner' = 仅创建者自己; 'all' = 全平台强制; 'org' = 指定组织; 'role' = 指定角色
   ALTER TABLE team_rule ADD COLUMN enforce_target_ids TEXT;
   -- JSON数组: ['org-1','org-2'] 或 ['role-admin']，当 enforce_scope 为 org/role 时生效
   ```

2. **运行时注入改造** — `enterprise/resources.ts` 的 `listRulePromptForAgent()` 函数：
   - 当前逻辑：`WHERE owner = @userId AND required = 1 AND enabled = 1`
   - 改为：`WHERE (owner = @userId OR (required = 1 AND enabled = 1 AND enforce_scope IN ('all','org','role')) AND matches_enforce_target(user))`
   - `matches_enforce_target(user)` 纯函数：检查用户的 `user_org` 绑定是否命中 `enforce_target_ids`，或用户角色是否命中

3. **管理页 UI** — `packages/ui/src/views/EnterpriseRules.vue`（或对应管理页）：
   - 规则列表新增「生效范围」列：显示标签「自己 / 全平台 / 部门 ×N / 角色 ×N」
   - 编辑弹窗新增「强制对以下范围生效」单选 + 多选器（复用现有 org tree 选择器）
   - 强制规则对普通用户在聊天页显示为「合规规则 · 不可关闭」的锁定标签（`ChatInput` 组件读取注入规则列表，required 项灰显不可取消）

4. **API 补充** — `routes/enterprise.ts` 的 PUT `/rules/:id` 接收 `enforceScope` 和 `enforceTargetIds` 字段，校验权限（仅 `admin.rule.manage`）

**工作量估算**：DB 迁移 0.5d + 注入逻辑 1d + 管理 UI 1.5d + 聊天页锁定标签 0.5d ≈ **3.5d**

#### V1：操作审计日志查看与导出（B4）

**实施细节**：

1. **查看接口** — `routes/admin.ts` 新增 `GET /audit-logs`：
   - 参数：`userId`, `action`, `startDate`, `endDate`, `page`, `pageSize`
   - 查询 `audit_log` 表，支持时间范围 + 操作人 + 操作类型过滤
   - 返回：`{ items: [{ id, userId, userName, action, resource, detail, ip, createdAt }], total, page }`

2. **导出接口** — `GET /audit-logs/export?format=csv&startDate=...&endDate=...`：
   - 全量导出（不分页），限制最多 50000 条
   - CSV：`id,操作人,操作类型,目标资源,详情,IP,时间`
   - JSON：原结构数组

3. **管理页 Tab** — `packages/ui/src/views/AdminAudit.vue`（新建）：
   - PageFrame compact + SearchToolbar（复用仓库标准件）
   - 表格列：时间 / 操作人 / 动作 / 资源 / IP / 详情（展开行）
   - 顶部：时间范围选择器 + 操作类型下拉 + 导出按钮

**工作量估算**：后端 1d + 前端 1.5d ≈ **2.5d**

#### V2：`/` 统一资源引用面板（B2）+ 快捷入口卡片动态化（B3）

**`/` 引用面板改造**：

1. `packages/ui/src/components/ChatSlashMenu.vue`（或现有 slash 触发组件）：
   - 当前只列出 `/command` 技能
   - 扩展为三个分组：`技能` / `知识库` / `模型`
   - 知识库分组：列出当前用户可访问的 `knowledge_base` 条目（调用 `GET /api/knowledge-bases?accessible=1`）
   - 模型分组：仅显示 `model-pools` 中当前 agent 绑定的候选模型，点击切换会话模型
   - 每项支持键盘上下选择 + Enter 确认

2. 知识库引用行为：选中后在输入框插入 `@kb:知识库名称`，发送时 `llm-task-manager.ts` 识别该标记，自动检索该知识库并注入上下文

**快捷入口卡片动态化**：

1. 后端：`team_rule` 类似模式，新增 `quick_action` 表：
   ```sql
   CREATE TABLE quick_action (
     id TEXT PRIMARY KEY,
     owner TEXT,          -- 创建者
     label TEXT,          -- 显示文字
     icon TEXT,           -- emoji/icon key
     prompt TEXT,         -- 点击后填入输入框或直接发送的提示词
     mode TEXT,           -- 触发时切换到的模式
     sort_order INTEGER DEFAULT 0,
     enabled INTEGER DEFAULT 1,
     visible_scope TEXT DEFAULT 'owner'  -- owner/all/org
   );
   ```

2. `routes/enterprise.ts` 新增 `GET/POST/PUT/DELETE /quick-actions`

3. 前端 `QuickAction.vue` 组件改为从 API 加载列表，管理员可增删排序

**工作量估算**：V2 合计 ≈ **5d**

#### V2：安全设置聚合页（B5）

1. 新建 `packages/ui/src/views/SecuritySettings.vue`：
   - 聚合展示以下开关（全部走 `user_preference` 或 `org_setting` KV 存储）：
     - 普通成员是否可添加模型：`security.member_add_model` (bool)
     - 普通成员是否可创建技能：`security.member_create_skill` (bool)
     - 普通成员是否可创建规则：`security.member_create_rule` (bool)
     - 普通成员是否可分享资源：`security.member_share` (bool)
     - 是否允许 MCP 外联：`security.allow_mcp_external` (bool)
   - 后端 `routes/enterprise.ts` 在对应 API 入口加前置检查：`if (!is_admin && settings[key] === false) return 403`

2. 管理页入口：侧栏「企业设置 → 安全」Tab

**工作量估算**：≈ **2d**

---

## 2. ClipForge（带货剪手）—— AI 电商短视频生成

### 2.1 文章要点速览

| # | 功能 | 文章描述 |
|---|------|----------|
| C1 | 全链路自动化 | 商品图 → 提炼卖点 → 种草脚本 → 画面生成 → 配音 → 字幕 → BGM → 成片 |
| C2 | 双档位出片 | 免费快剪（Openverse/Wikimedia 素材 + Edge TTS + 本地 FFmpeg，~2min，0 元）vs AI 成片（模型 API，5-35 元/条） |
| C3 | 脚本闸门 | 生成脚本后先给看文案，确认后才进入付费的 AI 成片阶段 |
| C4 | 四种带货形式 | 智能推荐 / 真人口播 / 情景短剧 / 图文混剪 |
| C5 | 商品本体锁定 | 图生图时锁定商品外观，换背景不改产品 |
| C6 | 镜头级重做 | 某个镜头不满意只重做该段，原候选保留 |
| C7 | 批量出片 | 多商品统一配置，服务端执行，关页面不中断 |
| C8 | AIGC 标识 | 导出默认带 AIGC 水印标识 |
| C9 | 多平台规格 | 一键切换抖音/快手/小红书/视频号/TikTok 竖屏比例 |
| C10 | 配套文案 | 标题、话题标签、种草文案一键生成 |

### 2.2 逐条对照言智现状

| # | ClipForge 能力 | 言智现状 | 判定 | 说明 |
|---|---|---|---|---|
| C1 | 全链路 | `shop-ops.ts`（3224 行）管电商运营但无视频链路；`clip-mode`（40+ 服务文件）有完整编辑能力但不面向「商品图一键出片」；`director-mode` 有短剧/分镜但不面向电商 | 🟠 **零件全，缺流水线编排** | 新 plugin 或扩展 shop-ops 做场景串联 |
| C2 | 双档位 | `free-ai-quota` 插件聚合免费额度；但 clip 渲染全走模型池，无「免费素材混剪」路径 | 🟠 **有免费额度概念，无零成本视频路径** | V1 加免费快剪管线 |
| C3 | 脚本闸门 | `ask_user`/`confirm_user` 已是一等交互工具（`llm-task-manager.ts:454`） | ✅ **机制现成** | 在流水线中用起来即可 |
| C4 | 四种形式 | `director-mode` 的短剧分镜 ≈ 情景短剧；无「真人口播」「图文混剪」专用模板 | 🟡 **一种有、三种缺** | 补充模板 |
| C5 | 商品锁定 | 图像生成走模型池，无 prompt-level 商品保真机制 | ❌ **缺失** | 融入 IP-Adapter / 参考图锁定 |
| C6 | 镜头级重做 | `clip-render-queue.ts` 有渲染队列；`clip-preview.ts` 有片段预览。**但**：无「单镜头重渲染 + 候选保留」逻辑 | 🟡 **渲染基座在，缺重做流程** | V1 补 |
| C7 | 批量出片 | `clip-render-queue.ts` 有队列概念，但不支持多项目并行批量 | 🟡 **基座可撑** | 扩展现有渲染队列 |
| C8 | AIGC 标识 | `clip-render.ts` 导出逻辑无水印/标识 | 🟢 **小改动** | FFmpeg drawtext 或叠加图层 |
| C9 | 多平台规格 | `clip-reframe.ts` 已实现比例裁切 | ✅ **已具备** | — |
| C10 | 配套文案 | agent 本身可通过 LLM 生成标题/标签/文案 | ✅ **天然具备** | — |

### 2.3 融入方案

#### V1：电商短视频流水线插件（C1+C2+C3+C7）

**新建插件 `video-commerce-pipeline`**，作为 `shop-ops` 的场景化下游，整合 `clip-mode` 的渲染引擎和 `director-mode` 的分镜能力。

**文件清单**：
- `apps/server/src/plugins/video-commerce-pipeline.ts` — 插件入口
- `apps/server/src/plugins/video-commerce-pipeline/seed.ts` — 智能体种子（带货编导 agent）
- `apps/server/src/plugins/video-commerce-pipeline/pipeline.ts` — 流水线编排
- `apps/server/src/plugins/video-commerce-pipeline/free-compose.ts` — 免费快剪引擎
- `apps/server/src/routes/video-commerce.ts` — HTTP API

**流水线状态机**：
```
[商品输入] → [卖点提炼] → [脚本生成] → ★脚本闸门(confirm_user)
  → [分镜拆解] → [素材准备] → [画面生成/混剪]
  → [配音合成] → [字幕烧录] → [BGM混音] → [成片] → [导出+配套文案]
```

**具体实施**：

1. **商品输入** — 支持三种方式（对齐 ClipForge）：
   - 上传商品图 + 填商品名 + 可选核心卖点
   - 贴商品链接（复用 `shop-ops.ts` 已有的平台爬取逻辑提取标题/图片/参数）
   - 一句话描述（直接给 agent）

2. **卖点提炼 & 脚本生成** — 带货编导 agent（新 `a_builtin_video_commerce`）：
   - 系统提示：角色 = 短视频带货编导，擅长从商品卖点转化为口播脚本
   - 输出 JSON 结构：`{ hooks: [...], painPoints: [...], demos: [...], cta: "...", segments: [{ text, duration, role: "钩子|痛点|演示|引导" }] }`
   - 复用现有 `director-mode` 的分镜 JSON 格式，保持 clip-mode 兼容

3. **脚本闸门**（C3）— 脚本生成后调 `ask_user`：
   ```typescript
   const confirmed = await ask_user({
     title: '确认口播文案',
     content: formatScriptForReview(script),
     choices: [
       { label: '✅ 满意，开始成片', value: 'approve' },
       { label: '🔄 重新生成', value: 'regenerate' },
       { label: '✏️ 手动精修（进入导演模式）', value: 'director_edit' },
       { label: '🚫 取消', value: 'cancel' }
     ]
   });
   ```
   - `approve` → 继续生成（此时才消耗模型额度）
   - `regenerate` → 回到脚本生成步骤
   - `director_edit` → 切换到 `director-mode`，把脚本 JSON 作为初始分镜导入

4. **双档位出片**（C2）：
   - **免费快剪**（`free-compose.ts`）：
     - 素材源：调用 Openverse API (`https://api.openverse.org/v1/images/?q=...`) + Wikimedia Commons API 搜索免费真实素材
     - 配音：Edge TTS（`clip-audio-sync.ts` 已有 TTS 接口，增加 Edge TTS provider 选项）
     - 合成：本地 FFmpeg（`mcp/ffmpeg-runtime.ts` 已具备）
     - 成本：0 元，时长 ~2 分钟
     - 质量标识：标注「免费快剪」，适合初稿验证
   - **AI 成片**：
     - 画面：走 `model-pools` 的 `image`/`video` slot 生成
     - 配音：走 TTS 模型池
     - 合成：clip-mode 渲染引擎
     - 成本：按模型池定价计入 `usage-ledger`

5. **批量出片**（C7）：
   - `routes/video-commerce.ts` 新增 `POST /batch`：接收 `[{ productId, config }, ...]` + `pipelineConfig`
   - 写入 `batch_job` 表：`id, status, items, progress, createdAt`
   - 后台 Worker（复用 `memory-dreaming.ts` 的定时任务模式或 `clip-render-queue.ts` 的队列模式）逐个执行
   - 前端 `packages/ui/src/views/BatchVideoJobs.vue`：进度列表 + 每商品状态 + 取消/重试

#### V1：镜头级重做（C6）

**改造 `clip-project-v3.ts` 和 `clip-render-queue.ts`**：

1. 每个 segment 增加 `variants: [{ id, mediaUrl, score, createdAt }]` 数组
2. 新增 API `POST /api/clip/projects/:id/segments/:segId/regenerate`：
   - 只重新生成该 segment 的画面/配音
   - 新结果追加到 `variants` 数组，旧的保留
   - 返回新生成的 variantId
3. 前端 clip 时间线：
   - 每个片段卡片右上角增加「🔄 重做」按钮
   - 右键菜单「查看历史候选」切换 variants
   - 选中某个 variant 后，只重新合成该段及下游依赖（如字幕时间戳对齐）

**工作量估算**：后端 2d + 前端 1.5d ≈ **3.5d**

#### V2：四种带货形式模板（C4）+ 商品本体锁定（C5）+ AIGC 标识（C8）

**带货形式模板**：

1. 在 `video-commerce-pipeline/pipeline.ts` 中定义四种模式：
   ```typescript
   const SELLING_MODES = {
     smart_recommend: { label: '智能推荐', scriptStyle: 'product-focused', visualPrompt: 'clean background + product hero shot + text overlay' },
     talking_head:    { label: '真人口播', scriptStyle: 'conversational',  visualPrompt: 'person holding product, eye contact, studio lighting' },
     scenario_drama:  { label: '情景短剧', scriptStyle: 'story-driven',    visualPrompt: 'lifestyle scene, product as prop, cinematic' },
     image_text_mix:  { label: '图文混剪', scriptStyle: 'bullet-point',   visualPrompt: null } // 用商品图 + 文字动画
   };
   ```
   - `image_text_mix` 走 clip-mode 的 `clip-layer-media.ts` 做图片轮播 + 文字动画叠加
   - `talking_head` 走 `subscription-codex.ts` 的数字人 API（言智已有 `真实人物数字人-方案`）
   - `scenario_drama` 直接复用 `director-mode` 的分镜+生成链路

**商品本体锁定**（C5）— 这是 ClipForge 的核心壁垒：

1. **方案一（低成本）**：prompt 工程
   - 在生成画面时，把商品原图作为参考图传入 image generation API
   - prompt 加硬约束："DO NOT modify the product's shape, color, text, or packaging. Only change background and lighting."
   - 适用：支持 img2img / reference-image 的模型（目前 `model-pools` 的 `image` slot 可指定）

2. **方案二（高保真）**：IP-Adapter / InstantID 类方案
   - 新增服务 `services/product-lock.ts`：提取商品图特征嵌入 → 生成时作为强条件注入
   - 依赖：需要一个支持 IP-Adapter 的图像生成后端（可作为 MCP connector 外挂，如 ComfyUI 服务）
   - V2 评估，看实际效果再决定是否内置

**AIGC 标识**（C8）— 在 `clip-render.ts` 导出阶段：
```typescript
// 在 renderFinal() 中，导出前判断
if (project.metadata?.aigc_generated) {
  // 方案1：FFmpeg drawtext 水印
  // 方案2：叠加一个半透明 PNG "AI生成" 角标图层
  filters.push(`drawtext=text='AI生成':fontsize=24:fontcolor=white@0.6:x=w-tw-20:y=h-th-20`);
}
```
- 设置项 `video.aigc_watermark_enabled` 控制是否开启（默认开）

**工作量估算**：V2 合计 ≈ **6d**

---

## 3. OpenHuman —— 个人长程记忆与降本引擎

### 3.1 文章要点速览

| # | 功能 | 文章描述 |
|---|------|----------|
| O1 | Memory Tree 自动同步 | 接入 Gmail/Slack/GitHub/Notion，每 20 分钟增量拉取 → Markdown → ≤3000 token 块 → 层级摘要树 → 本机 SQLite |
| O2 | Obsidian 兼容导出 | 记忆同步后自动生成本地 Markdown 目录，可直接用 Obsidian 打开 |
| O3 | 119+ OAuth 一键授权 | 通过 Composio 平台，点一下授权连接，免填 API Key |
| O4 | TokenJuice 前置压缩 | 工具输出进模型前先分类→规则匹配→压缩：HTML→MD、长链缩、重复行去重、命令专用 JSON 规则 |
| O5 | 智能模型路由 | 推理→前沿模型，快问→轻量模型，看图→视觉模型，免手动切换 |
| O6 | 跨工具共享记忆 | 通过 `agentmemory` 后端协议，Claude Code/Cursor/Codex/OpenHuman 共享同一持久化记忆 |
| O7 | 后台静默同步 | 桌面常驻，自动拉取/整理，不用时后台跑，用时已备好上下文 |
| O8 | Jev 工具检索 | 微型检索模型从 1000+ 工具中以 ~87% 首选准确率秒挑工具 |

### 3.2 逐条对照言智现状

| # | OpenHuman 能力 | 言智现状 | 判定 | 说明 |
|---|---|---|---|---|
| O1 | Memory Tree 外部数据定时同步 | `memory-extract-jobs.ts` 做会话后离线提取（idle 90s，min interval 5min）；`memory-service.ts` 做向量检索 + recency 加权。**但**：完全不从 Gmail/GitHub/Slack 等外部源主动拉取，记忆全靠对话内产生 | ❌ **核心缺口** | 最高价值融入项 |
| O2 | Obsidian 兼容导出 | `memory-map.ts` 有层级目录树（`memory_node` 表），`memory-summary.ts` 有节点摘要。**但**：不导出为 Markdown 文件 | 🟡 **结构有，导出缺** | V2 加导出 |
| O3 | OAuth 连接器数量 | `mcp/builtin-connectors.ts` 有 12 个预置：GitHub(OAuth+PAT)、Notion、Sentry、Linear、Figma、Vercel、Cloudflare、Supabase、Stripe、Atlassian、Zapier、LibTV | 🟡 **有框架，数量 12 vs 119** | 扩展连接器列表 |
| O4 | TokenJuice 前置压缩 | `packages/core/src/compress/window.ts` 做通用分层压缩（近期全量/中期 8KB/远期 2KB）+ LLM 摘要。**但**：不针对特定工具输出做分类规则压缩（如 git status 输出、npm install 日志、docker ps 表格） | 🟡 **通用压缩有，专用规则缺** | 融入分类→规则→压缩管道 |
| O5 | 智能模型路由 | `model-pools.ts` 有 4-slot（llm/vision/image/video）+ priority/health 两种策略。**但**：不根据任务类型（推理/快问/看图）自动切换 slot，全靠 agent 配置时预设 | 🟡 **slot 框架有，智能路由缺** | 加意图检测→slot 路由 |
| O6 | 跨工具共享记忆 | 言智记忆完全内部 SQLite | ❌ **无此概念** | 远期生态 |
| O7 | 后台静默同步 | Electron 桌面常驻 + tray + 全局快捷键。**但**：无定时外部数据拉取的 scheduler | ❌ **缺** | 与 O1 配套 |
| O8 | Jev ML 工具检索 | `agent-router.ts` 做关键词 bigram 匹配排名（177 行）；`tool-coverage-manifest.ts` 做工具清单。**但**：纯规则/关键词，无 ML 模型 | 🟡 **有基座，可增强** | V3 |

### 3.3 融入方案

#### V1：外部数据源定时同步 → 记忆树采集引擎（O1+O7）

**这是最高优先级的融入项。** 言智记忆系统已经非常完善（`memory-service.ts` 1483 行 + `memory-candidates.ts` 908 行 + `memory-dreaming.ts` 416 行 + 向量检索 + 治理 + 可观测性），唯独缺一个**主动采集**层——当前记忆只在对话结束后被动提取，用户不跟 agent 说话时，agent 对外部世界一无所知。

**新建服务文件清单**：
- `apps/server/src/services/memory-sync-scheduler.ts` — 定时调度器
- `apps/server/src/services/memory-sync-github.ts` — GitHub 同步
- `apps/server/src/services/memory-sync-gmail.ts` — Gmail 同步（待 IM connector 扩展）
- `apps/server/src/services/memory-sync-calendar.ts` — 日历同步
- `apps/server/src/services/memory-sync-notion.ts` — Notion 同步

**实施细节**：

1. **调度器 `memory-sync-scheduler.ts`**：
   ```typescript
   // 模式：复用 memory-dreaming.ts 的定时循环范式
   // 默认间隔：20 分钟（可配置）
   // 启动条件：用户已连接至少一个外部数据源
   
   interface SyncSource {
     id: string;           // 'github-username'
     type: 'github' | 'gmail' | 'notion' | 'calendar' | 'custom';
     connectorId: string;  // 关联 MCP connector ID
     config: Record<string, string>;
     enabled: boolean;
     intervalMs: number;   // 默认 20 * 60 * 1000
     lastSyncAt?: number;
     watermark?: string;   // 增量游标（GitHub = ETag/since；Notion = last_edited_time）
   }
   
   // 新增表
   // CREATE TABLE memory_sync_source (
   //   id TEXT PRIMARY KEY, type TEXT, connector_id TEXT,
   //   config TEXT, enabled INTEGER DEFAULT 1, interval_ms INTEGER DEFAULT 1200000,
   //   last_sync_at INTEGER, watermark TEXT, owner TEXT
   // );
   ```

2. **GitHub 同步（第一个落地，因为已有 OAuth connector）**：
   - `memory-sync-github.ts`：
     - 用现有 GitHub OAuth connector 的 `access_token` 调 API
     - 拉取：notifications（未读 → 已读）、pull_request reviews/comments、push events（自己仓库的 commits）
     - 转换：每条事件 → Markdown 段落（标题、时间、仓库、摘要）
     - 写入：`writeMemoryItems()` with type='daily', 标签 `source:github`
     - 增量：用 `watermark` 存上次拉取的 latest event timestamp
     - 去重：用 `idempotency_key = "gh:{type}:{remote_id}"`

3. **Notion 同步**：
   - 类似模式，用 Notion OAuth connector
   - 拉取：用户在指定 workspace 下最近编辑的 pages（`POST /v1/search` + `last_edited_time > watermark`）
   - 提取 page 正文 → 转 Markdown → 切 ≤3000 token 块 → 写入记忆

4. **日历 / Gmail 同步**（依赖 IM connector 扩展）：
   - 当前 `im_connector` 表已支持微信/Telegram 等，需扩展 Google Calendar/Gmail
   - 先在 `builtin-connectors.ts` 加 `google-calendar` 和 `gmail` 的 OAuth 模板
   - 再写对应的 sync 文件

5. **前端管理入口** — `packages/ui/src/views/MemorySyncSources.vue`（新建）：
   - 在记忆管理页新增「外部数据源」Tab
   - 列表：已连接的同步源（图标+名称+状态+最后同步时间+上次新增条数）
   - 添加：从已连接的 MCP connector 中选择可用类型 → 配置 → 启用
   - 开关：每个源的 enabled toggle
   - 操作：「立即同步」按钮 + 同步日志

**V1 先只做 GitHub + Notion**，这两个的 OAuth 连接器和 API 言智都已具备。

**工作量估算**：调度器 1.5d + GitHub 同步 2d + Notion 同步 1.5d + 前端管理页 2d ≈ **7d**

#### V1：TokenJuice 工具输出前置压缩（O4）

**目标**：在工具调用结果进入 LLM 上下文之前，先过一道分类 → 规则匹配 → 压缩管道，减少噪声 token。

**改造文件**：`packages/core/src/compress/` 新增模块

1. **新建 `packages/core/src/compress/tool-juice.ts`**：
   ```typescript
   interface JuiceRule {
     pattern: RegExp | ((toolName: string, input: string) => boolean);
     transform: (output: string, context?: { args?: string }) => string;
   }
   
   // 内置规则集
   const BUILTIN_RULES: JuiceRule[] = [
     // git status: 保留文件列表 + ahead/behind，去掉 "On branch xxx\nYour branch is..."
     { pattern: (name) => name === 'bash' && /git status/.test(...), transform: compactGitStatus },
     
     // git diff: 压缩大段无变更上下文，只保留 ± 行 + 文件名头
     { pattern: (name, inp) => /git diff|git log --oneline/.test(inp), transform: compactGitDiff },
     
     // npm install / pnpm install: 保留 "added X packages" 摘要行，去掉逐包行
     { pattern: (name, inp) => /npm install|pnpm add/.test(inp), transform: compactNpmInstall },
     
     // docker ps / kubectl get: 表格截断到前 20 行 + "... 省略 N 行"
     { pattern: (name, inp) => /docker ps|kubectl get/.test(inp), transform: truncateTable },
     
     // HTML 响应 → Markdown（web fetch 结果）
     { pattern: (name) => name === 'webfetch' || name === 'browser_snapshot', transform: htmlToMarkdown },
     
     // 长 URL 缩短
     { pattern: (_n) => true, transform: shortenLongUrls },
     
     // 重复行去重
     { pattern: (_n) => true, transform: deduplicateConsecutiveLines },
   ];
   
   export function juiceToolOutput(toolName: string, toolInput: string, output: string): {
     juiced: string;
     originalTokens: number;
     juicedTokens: number;
     rulesApplied: string[];
   }
   ```

2. **集成点** — `packages/core/src/compress/window.ts`：
   - 在 `capStaleToolResults()` 之前，新增 `juiceToolOutput()` 调用
   - 只对 tool role 的消息生效
   - 记录压缩比到 `memory-observability.ts` 的 metrics（`tool_juice_savings_total`）

3. **用户配置** — 设置项 `compression.juice_enabled`（默认开启），`compression.juice_rules_path`（可选自定义规则 JSON）

4. **可观测性** — 在 `routes/memory.ts` 的 observability endpoint 增加 Juice 统计：
   - 总压缩量（tokens saved）
   - 按工具分类的命中率
   - 每个会话的压缩前后对比

**工作量估算**：juice 引擎 2d + 集成 window.ts 0.5d + 前端设置 0.5d + 单测 1d ≈ **4d**

#### V2：智能模型路由升级（O5）

**改造 `model-pools.ts` 和 `llm-task-manager.ts`**：

当前路由链路：agent 配置 → `resolvePool(agentId)` → 按 slot 取候选 → priority/health 排序 → 请求模型。

**增加意图检测层**：

1. 新建 `services/intent-classifier.ts`：
   ```typescript
   type TaskIntent = 'reasoning' | 'quick_qa' | 'vision' | 'code_gen' | 'summarize' | 'creative';
   
   // 轻量级分类器（先用规则 + 关键词，不用 ML）
   function classifyIntent(userMsg: string, context?: string): TaskIntent {
     if (/(图片|截图|看看这个|这张照片)/.test(userMsg) || hasImageAttachment) return 'vision';
     if (/(写代码|实现|修复|debug|函数|重构)/.test(userMsg)) return 'code_gen';
     if (/(总结|概括|整理|纪要)/.test(userMsg)) return 'summarize';
     if (userMsg.length < 20 && !/[?？]$/.test(userMsg)) return 'quick_qa';
     if (/(分析|证明|推理|为什么|如何解决.*复杂)/.test(userMsg)) return 'reasoning';
     return 'reasoning'; // 默认走强模型
   }
   ```

2. 在 `llm-task-manager.ts` 的任务启动处，用 `classifyIntent()` 结果映射到 slot：
   ```
   reasoning → 'llm' slot 的 priority[0]（前沿模型）
   quick_qa → 'llm' slot 的 last 或 dedicated light model
   vision → 'vision' slot
   code_gen → 用户配置的 code agent 绑定的模型
   summarize → 'llm' slot 的轻量选项
   ```

3. 设置项：`model.auto_routing`（默认关，用户开启后生效）；`model.routing_overrides`（手动映射 intent → 具体模型 ID）

**工作量估算**：≈ **3d**

#### V2：Obsidian 兼容知识库导出（O2）

**改造 `memory-map.ts`**：

1. 新增导出函数 `exportMemoryTreeAsMarkdown(memoryRootDir: string)`:
   - 遍历 `memory_node` 表的树结构
   - 每个节点生成一个 `.md` 文件，路径按层级 `root/parent/child.md`
   - 节点内容：标题 + 摘要（`memory-summary.ts` 的缓存）+ 关联的记忆条目列表
   - 使用 Obsidian 的 `[[wikilink]]` 语法链接子节点和关联记忆
   - 生成 `.obsidian/` 配置目录（graph view 配置），让 Obsidian 打开即有图视图

2. 触发方式：
   - 定时：每日 03:00 与 `memory-dreaming.ts` 的 REM 阶段后执行
   - 手动：记忆管理页加「导出 Obsidian」按钮
   - 配置：`memory.obsidian_export_enabled`（默认关）+ `memory.obsidian_export_path`

**工作量估算**：≈ **2.5d**

#### V2：OAuth 连接器扩展（O3）

**扩展 `mcp/builtin-connectors.ts` 的模板列表**：

当前 12 个 → 目标 30+（优先覆盖与记忆同步相关的）：

| 新增连接器 | 类型 | 用途 |
|---|---|---|
| Gmail | OAuth (Google) | 邮件摘要 → 记忆同步 |
| Google Calendar | OAuth (Google) | 日程 → 记忆同步 |
| Google Drive | OAuth (Google) | 文档 → 知识库 |
| Slack | OAuth | 频道消息 → 记忆同步 |
| Discord | OAuth/Bot | 消息 → 记忆同步 |
| Telegram | Bot Token | 消息 → 记忆同步（已有 IM） |
| Linear | OAuth（已有） | Issue → 记忆 |
| Notion | OAuth（已有） | Page → 记忆同步 |
| Jira | OAuth（已有） | Ticket → 记忆 |
| Confluence | OAuth（已有） | 文档 → 知识库 |
| Obsidian Publish | Token | 知识库双向 |
| Todoist | OAuth | 任务 → 记忆 |
| Dropbox | OAuth | 文件 → 知识库 |
| OneNote | OAuth (MS) | 笔记 → 知识库 |
| HubSpot | OAuth | CRM 数据 |
| Shopify | OAuth（已有 shop-ops） | 商品/订单 |

**每个连接器模板**：
- OAuth 2.0 流程配置（auth URL, token URL, scopes, PKCE）
- 工具发现端点（如 Gmail: `https://gmail.googleapis.com/mcp`）
- 预检逻辑（`precheck` 函数验证 token 有效性）

**工作量估算**：每个连接器 ≈ 0.5d（模板 + 测试），第一批加 8 个 ≈ **4d**

#### V3：跨工具共享记忆（O6）+ Jev 工具检索（O8）

**O6 — agentmemory 协议兼容**：
- 评估 `rohitg00/agentmemory` 的 `config.toml` 格式和存储协议
- 在言智记忆层加一个可选后端 `memory.backend = 'agentmemory'`
- 价值：用户在 Claude Code / Cursor 里积累的记忆，言智能直接用，反之亦然
- 远期，生态成熟后再做

**O8 — ML 工具检索**：
- 当前 `agent-router.ts` 的 bigram 匹配已够用（1000+ 工具是极端场景，言智目前 200-300 工具）
- 如工具量突破 500，考虑嵌入一个小模型做 intent → tool 排序
- 远期

---

## 4. 优先级矩阵

| 优先级 | 融入项 | 来源 | 价值 | 工作量 | 累计 |
|---|---|---|---|---|---|
| **P0** | 强制规则闭环 (B1) | 百智 | 企业管控核心差异化 | 3.5d | 3.5d |
| **P0** | TokenJuice 压缩 (O4) | OpenHuman | 每次会话直接省钱 | 4d | 7.5d |
| **P0** | GitHub/Notion 记忆同步 (O1+O7) | OpenHuman | 记忆系统质的飞跃 | 7d | 14.5d |
| **P1** | 电商视频流水线 (C1+C2+C3+C7) | ClipForge | 新用户场景拉动 | 5d | 19.5d |
| **P1** | 镜头级重做 (C6) | ClipForge | 视频编辑体验提升 | 3.5d | 23d |
| **P1** | 审计日志查看导出 (B4) | 百智 | 企业刚需 | 2.5d | 25.5d |
| **P2** | 安全设置聚合页 (B5) | 百智 | 管控体验完善 | 2d | 27.5d |
| **P2** | `/` 资源引用面板 (B2) + 快捷入口 (B3) | 百智 | 输入体验升级 | 5d | 32.5d |
| **P2** | 四种带货形式 (C4) + 商品锁定 (C5) + AIGC (C8) | ClipForge | 电商场景深度 | 6d | 38.5d |
| **P2** | 智能模型路由 (O5) | OpenHuman | 省额度的最后一公里 | 3d | 41.5d |
| **P3** | Obsidian 导出 (O2) | OpenHuman | 知识管理生态位 | 2.5d | 44d |
| **P3** | OAuth 连接器扩展 (O3) | OpenHuman | 接入面扩大 | 4d | 48d |
| **V3** | 跨工具共享记忆 (O6) + ML 工具检索 (O8) | OpenHuman | 远期生态 | TBD | — |

## 5. 交叉收益（多方案叠加放大效应）

| 融入项 | 与本方案交叉 | 叠加效果 |
|---|---|---|
| 记忆同步 (O1) | × `第三方Skill调研` | 同步到的外部上下文可触发相关 Skill 建议 |
| 记忆同步 (O1) | × `资讯中心方案` | 资讯中心是记忆同步的 UI 入口之一 |
| 记忆同步 (O1) | × `邮件通讯录日历组件方案` | Gmail/Calendar OAuth 连接器复用邮件方案的已有规划 |
| TokenJuice (O4) | × `CodeGraph融入方案` | CodeGraph 的 `codegraph_explore` 输出（源码+调用链）可被 Juice 进一步压缩 |
| TokenJuice (O4) | × `免费AI额度助手` | 压缩省下的 token 直接反映到额度消耗 |
| 电商视频 (C1) | × `智能体自动路由` | 带货编导 agent 自动被路由到商品相关请求 |
| 电商视频 (C1) | × `店铺运营重构方案` | shop-ops 的商品数据直接喂入视频流水线 |
| 强制规则 (B1) | × `权限与远程执行安全审计报告` | 远程执行场景下强制合规规则更关键 |
| OAuth 扩展 (O3) | × `MCP 管理` | 新连接器走现有 MCP OAuth 框架，零新机制 |

## 6. 风险与边界

### ClipForge 协议风险
- ClipForge 使用 **AGPL-3.0**：如果言智直接引入源码，对言智的闭源商业版本构成传染性。
- **应对**：**只借鉴产品思路（双档位、脚本闸门、批量出片流程），不复制源码。** 所有实现从零写或选 Apache/MIT 依赖。免费素材 API（Openverse）和 Edge TTS 是公开服务/免费库，不涉及协议。
- Openverse API 本身 CC-BY 协议，使用时标注来源即可。

### 记忆同步的隐私边界
- OpenHuman 的数据全部本机 SQLite，绝不出网。言智同样应遵守：
  - 同步拉取的数据**只写入本机记忆**，不上传到任何第三方
  - OAuth token 走 `mcp-oauth.ts` 已有的 AES-GCM 加密存储
  - 同步范围由用户逐源控制，默认关闭
  - 敏感内容检测复用 `memory-sensitive.ts`

### TokenJuice 压缩的可靠性
- 规则压缩可能误删重要信息（如 `git diff` 压缩掉关键上下文行）
- **应对**：
  - V1 的压缩规则**只做格式化**（HTML→MD、去重复行、表格截断），不做语义摘要
  - 压缩后保留 `original` 字段的 SHA-256 哈希，如用户发现信息缺失可「还原原文」
  - 规则覆盖 80% 高频工具即可，冷门工具走现有通用压缩

### 企业功能的优先级判断
- 言智当前主打**个人生产力**（桌面/移动/Web 三端），百智办公的团队管控特性面向 B 端。
- **应对**：P0 的强制规则闭环和 P1 的审计日志是低成本高回报（底层已有 80%），但 B6/B7（部门知识库/席位管理）等重团队场景**不急**，等多用户模式 GA 后再评估。

## 7. 每篇文章的原文细节备查

### 7.1 百智办公原文关键截图描述

1. **后台管理首页**：左侧导航（资源管理/规则管理/成员管理/计费管理/数据分析/操作记录/安全设置）
2. **强制规则页**：规则列表（名称/内容/适用范围/状态），编辑弹窗有「对授权范围内的用户强制开启该规则」开关
3. **资源分配页**：模型/知识库/技能/专家/MCP/规则 六类资源，每类可标记「共享给团队」
4. **数据分析总览**：模型调用次数、输入输出量、成员活跃排行、会话耗时、缓存命中率
5. **操作记录页**：时间/操作人/IP/动作 表格，右上角导出按钮
6. **客户端界面**：中间简约输入框，上方 `@`/`/` 引用，下方预置快捷卡片（海报/Logo/图片/网页/PPT/视频）
7. **任务执行过程**：步骤可展开，每步显示输入/输出/耗时

### 7.2 ClipForge 原文关键截图描述

1. **工作台首页**：三个入口（上传商品图 / 贴商品链接 / 一句话成片），商品名输入框 + 可选卖点
2. **出片方式选择**：免费快剪 vs AI 生成成片，带货形式四选一（智能推荐/真人口播/情景短剧/图文混剪）
3. **脚本页**：按镜头列出口播文案，右侧标时长，底部「确认文案」按钮
4. **视频时间线**：左侧片段列表（每段标钩子/痛点/演示/引导），右侧合成设置（风格配方/TTS音色/BGM/闪避）
5. **导出页**：竖屏成片预览 + AIGC 标识 + 多平台比例切换 + 标题/标签/文案
6. **批量出片**：商品多选列表 + 统一配置面板

### 7.3 OpenHuman 原文关键截图描述

1. **桌面助手当日汇总**：Gmail 账单 + Slack 提醒自动整理成日汇总卡片
2. **Obsidian 兼容目录**：左侧文件树 + 右侧图谱视图（节点 = Markdown 文件）
3. **OAuth 连接设置**：应用列表（119 项），每项「连接」按钮 → 弹浏览器授权
4. **Memory Tree 结构**：层级摘要（顶层 → 主题 → 细节），每节点带引用标记
5. **TokenJuice 效果**：压缩前后对比（600 条邮件往返 → 精简摘要）
6. **SWE-bench 跑分**：7 框架 × 10 维度雷达图，OpenHuman 中位耗时 19.8s（快 2.3×），167k token（省 2.6×）

---

## 8. 与现有方案文件的关联索引

| 本方案融入项 | 已有相关方案文件 | 关系 |
|---|---|---|
| 强制规则 (B1) | `权限与远程执行安全审计报告-2026-12-18.md` | 审计中的规则注入缺口，本篇补全 |
| 电商视频 (C1-C7) | `短剧制片台设计与实施方案-2026-11-30.md`、`短剧流水线能力补全-方案.md`、`视频剪辑与特效能力-方案.md` | 已有编辑引擎，本篇加场景编排 |
| 电商视频 (C1) | `抖音内容多路线发布接入方案-2026-12-05.md` | 视频产出后可直接发布，本篇是上游 |
| 电商视频 (C1) | `真实人物数字人-方案-2026-10-30.md` | 真人口播模式依赖数字人 |
| 记忆同步 (O1) | `言智智能体记忆增强方案-2026-12-08.md`、`记忆系统Octop对照优化方案-2026-12-11.md` | 记忆基座已有方案，本篇加采集层 |
| 记忆同步 (O1) | `邮件通讯录日历组件方案-2026-12-15.md` | Gmail/Calendar OAuth 共用 |
| TokenJuice (O4) | `CodeGraph代码图谱-融入方案-2026-12-15.md` | 代码输出压缩互不冲突 |
| TokenJuice (O4) | `免费AI额度助手-融入方案-2026-12-13.md` | 压缩省额度 |
| OAuth 扩展 (O3) | `第三方Skill调研-2026-12-19.md` | 连接器是 Skill 的外部数据通路 |
| `/` 资源引用 (B2) | `自进化方案-站点经验与技能自动提炼.md` | 进化出的技能通过 `/` 被发现 |

## 9. 实施建议时间线
```
V1（本周期，~3 周）
├── 第 1 周
│   ├── B1 强制规则闭环（3.5d）
│   └── O4 TokenJuice 压缩（4d，与 B1 可并行）
├── 第 2 周
│   ├── O1 GitHub/Notion 记忆同步（7d，核心投入）
│   └── B4 审计日志查看导出（2.5d）
└── 第 3 周
    ├── C1 电商视频流水线 MVP（5d）
    └── C6 镜头级重做（3.5d）

V2（下周期，~3 周）
├── B5 安全设置聚合页（2d）
├── B2+B3 `/` 引用面板 + 快捷入口（5d）
├── C4+C5+C8 带货形式 + 商品锁定 + AIGC（6d）
├── O5 智能模型路由（3d）
├── O2 Obsidian 导出（2.5d）
└── O3 OAuth 连接器扩展（4d）

V3（远期评估）
├── O6 跨工具共享记忆（agentmemory 协议）
├── O8 ML 工具检索
├── B6/B7 部门知识库 / 席位管理（等多用户 GA）
└── C5 高保真商品锁定（IP-Adapter 方案评估）
```

---

## 10. 落地状态（2026-12-19 本会话）

后端 + 数据层 + 单测已全部落地，tsc 全量通过，新增/回归测试全绿。前端 Vue 工作台页面（带货 /video-commerce、记忆同步源管理、安全设置页、Obsidian 导出入口、`/` 引用面板渲染）为纯 UI 增量，待后续接视图层（数据/API 已就绪）。

### 已落地文件清单

**P0（核心）**
- `packages/core/src/compress/tool-juice.ts` — TokenJuice 引擎（8 规则）+ `tool-juice.test.ts`(10 测)
- `apps/server/src/services/context-view.ts` — Juice 接入 capStale 之前
- `apps/server/src/enterprise/schema.ts` — team_rule 加 `enforce_scope`/`enforce_target_ids`；新增 `quick_action` 表
- `apps/server/src/enterprise/resources.ts` — `listRulePromptForAgent()` 按 org/role/all 命中强制规则
- `apps/server/src/services/memory-sync-scheduler.ts` + `memory-sync-github.ts` + `memory-sync-notion.ts`
- `apps/server/src/routes/memory.ts` — sync-sources CRUD + trigger + obsidian 导出端点

**P1**
- `apps/server/src/enterprise/audit.ts` — 时间范围过滤 + `exportAdminAudit()`
- `apps/server/src/routes/enterprise.ts` — `/audit/export` CSV
- `apps/server/src/services/video-commerce-pipeline.ts` — 脚本/免费快剪/AI/文案（含 C4 四模式、C5 商品锁定、C8 AIGC）+ `video-commerce-pipeline.test.ts`(8 测)
- `apps/server/src/services/commerce-segment-variants.ts` — 镜头候选/重做（C6）
- `apps/server/src/plugins/video-commerce-pipeline.ts` + `seed.ts` + `routes/video-commerce.ts`（已在 index.ts 注册）

**P2**
- `apps/server/src/enterprise/security-settings.ts` — 成员能力聚合开关 + `canMemberDo()`
- `apps/server/src/enterprise/quick-actions.ts` — 快捷入口 + `buildSlashCatalog()`
- `apps/server/src/routes/enterprise.ts` — `/security`、`/quick-actions`、`/slash-catalog`；`requireCap()` 守卫接 MCP/规则创建
- `apps/server/src/services/intent-classifier.ts` — 意图→槽位→档位（O5）+ `intent-classifier.test.ts`(16 测)
- `apps/server/src/routes/model-pools.ts` — `/suggest` 端点

**P3**
- `apps/server/src/services/memory-obsidian.ts` — 记忆树导出 Obsidian 目录 + `.obsidian` 配置（O2）
- `apps/server/src/mcp/builtin-connectors.ts` — 新增 Slack/Asana/Todoist/Mem0 官方 remote MCP（端点已联网核实，O3）

### 测试结果
- `packages/core` compress 全量：42/42 通过（含 10 个 Juice 新测）
- `apps/server` 新增：intent(16) + commerce(8) + enterprise-integration(6) + memory-sync(2) = 32/32 通过
- 相关回归：context-view / model-pools / usage-ledger 全绿
- `tool-permission-authorize` 2 处失败为**分支既有状态**（其静态锚点断言读取 `llm-task-manager.ts`，本会话未改动该文件），与本次融入无关
- tsc：`apps/server` + `packages/core` 两工程零错误

### 待接前端（API/数据已就绪）
1. 带货工作台 `packages/ui/src/views/VideoCommerceWorkbench.vue`（消费 /video-commerce/* 路由）
2. 记忆同步源管理（消费 /api/memory/sync-sources）
3. 安全设置聚合页（消费 /api/admin/enterprise/security）
4. Obsidian 导出入口（消费 /api/memory/obsidian/*）
5. 输入框 `/` 引用面板渲染 + 快捷入口卡片（消费 /slash-catalog、/quick-actions）

### 前端已接（2026-12-19 同会话续）
- `packages/ui/src/views/VideoCommerceWorkbench.vue` — 带货三步工作台（商品输入→脚本闸门→成片+文案）
- `packages/ui/src/views/MemorySyncManager.vue` — 记忆同步源管理
- `packages/ui/src/views/EnterpriseSecurityPanel.vue` — 安全设置 + 快捷入口管理
- `build/modes.catalog.json` + `build/plugins.catalog.json` — 登记 `video-commerce` 模式/插件
- `packages/ui/src/router/index.ts` — 新增 `/admin/security`、`/memory-sync` 路由 + `/video-commerce` 模式映射
- `node scripts/select-modes.cjs --restore` 重生成 build-modes.ts（20 模式 / 47 视图，已含带货工作台）
- 校验：`packages/ui` vue-tsc **EXIT=0**；`apps/server` tsc EXIT=0；server 新增 32 + core 42 测试全绿

> 说明：Obsidian 导出入口、`/` 引用面板的前端渲染层仍为后续增量（后端 API 与 `/slash-catalog` 已就绪，可直接接）。带货工作台、记忆同步、安全与入口三个核心新页已在真 app 路由中可达。
