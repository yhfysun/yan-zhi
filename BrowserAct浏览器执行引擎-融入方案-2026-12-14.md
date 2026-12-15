# BrowserAct 浏览器执行引擎 · 融入言智方案

> 调研来源：公众号「芋道源码」文章《发现一个神级开源项目，一句话让 AI Agent 无障碍接管真实浏览器，代理、多 Session 一起跑》，主角是 **BrowserAct**（`github.com/browser-act/skills`，6.4k+ Star；官网 browseract.com，文档 docs.browseract.com）。
> 落点仓库：`yan-zhi`（言智，跨端 AI 智能体平台），分支基线 `dev0.1-mobile`。
> 日期：2026-12-14。本文只出方案，未改任何代码。
> **2026-12-14 修订 v2**：修正 v1 的一处错误结论 —— v1 把「接管真实 Chrome」误判为 ⛔ 不做。正确边界是「**不复制**用户 Chrome 数据目录」，不是「**不接管**真实 Chrome」。两个浏览器**双模支持**，实现走 MV3 扩展桥，见 §4.4 / §5 P1a。

---

## 0. 结论速览

| # | 问题 | 结论 |
|---|---|---|
| 1 | 要不要引入 BrowserAct runtime（`browser-act-cli` / MCP）？ | **不引入**。会多出第三个浏览器执行面，违反「浏览器操作唯一入口 = pageAgent」的架构硬约束，并重演 2026-10-15 抢锚事故（见 §3）。 |
| 2 | 它有什么值得我们抄？ | 四层架构：**Browser（身份）/ Session（任务）/ remote-assist（真人接力）/ Skill Forge（技能铸造）**。其中「身份与任务解耦」「手机十秒接力」「跑通即资产」正好命中我们 2026-12 的三个真实痛点。 |
| 3 | 我们已经到哪了？ | 操作面**已追平甚至超过**（47 个浏览器工具、元素编号定位、表单状态 diff、配方续跑、逐次确认门禁）。真缺口有 4 个：**多身份/代理隔离、接管真实 Chrome、人不在电脑前的接力、技能铸造流水线**。 |
| 4 | 真实 Chrome 接不接？ | **接，而且必须接**——这才是标题里"接管真实浏览器"的本意（已登录站点 / 企业 SSO / 装了扩展的页面 / 更真实的指纹，内置浏览器拿不到）。方式：**MV3 扩展桥（`chrome.debugger`）为主通道**，CDP 9222 只留开发兜底；**绝不复制用户的 Chrome 用户数据目录**（§4.4）。 |
| 5 | 怎么落地？ | 四层加法，全部长在现有 pageAgent 执行面上：**P0 身份层 → P1a 真实 Chrome 桥 → P1b 手机接力 → P2 技能铸造**。合计约 7~9 周；P0 一周内可见效，P1a 两周内做到"一句话指挥我自己的 Chrome"。 |
| 6 | 产品形态判据 | 接力**不做整屏远控**，收敛成三档：**看（截图流）/ 说（验证码回传由 Agent 代填）/ 点（"我扫完了"续跑）**；滑块等硬交互才降级到已有 remote-control 整屏插件（§4.5）。 |

---

## 1. 这篇文章到底做了什么

BrowserAct 的定位一句话：**给 AI Agent 一层「托管身份的浏览器执行引擎」**——不是又一个 Playwright 封装，而是把「身份」「任务」「真人验证」「经验固化」拆成四个独立对象。

| # | 能力 | 文章里的形态 |
|---|---|---|
| A | **state 命令 + 编号元素** | 不把整页 HTML/JSON 塞进上下文，`state` 只回带编号的可交互元素列表，Agent 直接 `click 3` / `input 2`。省 Token，且不依赖脆弱的 DOM 选择器。 |
| B | **Skill 层安全门禁** | 创建/删除浏览器、导入本地 Chrome Profile、切代理、提交敏感表单、上传文件，**必须逐次征求确认，绝不跨轮默认放行**；Cookie / 登录会话 / Profile 全留用户本机。 |
| C | **chrome / chrome-direct 两种接入** | `chrome`：把本机 Chrome Profile 导入独立隔离环境；`chrome-direct`：直接接管桌面正在跑的 Chrome，继承全部登录态与扩展。 |
| D | **remote-assist 真人接力** | 撞上扫码 / 短信码 / 2FA / 企业 SSO / 人机验证时**自动暂停**，生成一条 1 小时有效链接，手机浏览器点开看到实时画面，扫码或确认十秒，Agent 从暂停点**无缝续跑**（不装 App、不用 VNC/RDP）。 |
| E | **Browser / Session 解耦 + 多路并行** | Browser 管长期身份（登录态/Cookie/Profile/代理/环境特征），Session 管当次任务（页面/步骤/上下文），命名隔离、8 小时闲置回收；同一 Agent 可同时指挥多台互不干扰的浏览器，各自绑静态代理 IP，多账号不串号。 |
| F | **Skill Forge** | 先探测站点结构与数据来源（哪些能直接走接口、哪些必须走页面操作），实测跑通后打包成 **SKILL.md + 执行脚本** 的独立技能包；下次直接走验证过的稳定路径。预置 90+ 行业 Skill（Amazon/1688/闲鱼/Google Maps/LinkedIn/知乎/小红书/抖音/TikTok…），还有云端 Cloud 模式。 |

文章没说的代价（我们的判断，也很关键）：

- 它是 **Python CLI + 独立浏览器进程**，操作发生在自己的执行面里——对「AI 在用户眼皮底下操作、随时可接管」的体验是减分项；
- `chrome-direct` 与「导入本机 Chrome Profile」= 直接读用户真实浏览器用户数据目录，与我们对登录态的既有边界冲突；
- 生态是"我们造技能包给你们装"，**没有业务闭环**（抓完数据之后干什么，它不管）。

---

## 2. 逐项对标：言智已经到哪

> 判定口径：✅ 已追平/领先 · 🟡 有骨架、没跑通 · 🔴 真实缺口 · ⛔ 判定不做

| 能力 | BrowserAct | 言智现状（证据） | 判定 |
|---|---|---|---|
| 精简元素列表 + 编号操作 | `state` → `click 3` | `get_page_content`/`get_page_info` 回带编号元素清单，页面内注册表 `__yzElements`（`apps/server/src/routes/browser.ts:1469`、桌面同构 `apps/desktop/main.cjs:5920`）；`browser_click/type` 支持 `index`，多命中回 `ambiguous`+候选，`stale_index` 自动按选择器快照→文本模糊重定位（`main.cjs:10052-10064`） | ✅ **已追平，且更狠**：正文 >8000 字自动落盘只回 4000 预览（`packages/core/src/tool/builtin/browser/index.ts:1036-1048`）、带回表单状态与值级 diff（`:1078-1098`） |
| 安全门禁逐次确认 | 建/删浏览器、导 Profile、切代理、敏感提交、上传 | 高危工具清单（`cmd/python/js_exec/upload/submit…`）逐次弹卡、只在「本会话允许」才写授权（`apps/server/src/llm-task-manager.ts:475-509`、`:2613-2622`）；路径越界弹窗 + 审计表（`db.ts:998`）；无人值守 fail-closed（`:2551-2564`）；sec-lab 域已有一次性票据（10 分钟、内容哈希，`apps/server/src/plugins/sec-lab-tools/approvals.ts:21-104`） | ✅ **已追平**，粒度比它细（路径/工具/一次性票三套并存，待收口） |
| 真人验证暂停 + 续跑 | remote-assist 链接 | 已有完整暂停-续跑契约：`detectVerification` 命中词表「验证码/安全验证/拖动滑块/请完成验证」（`.../browser/recipes.ts:133-151`）→ 抛 `VerificationBlockedError` → 工具回执要求 `ask_user` 后带 `resumeStep` 续跑（`index.ts:1850-1851`、`:1922-1932`），**不重跑全流程、不重复上传** | 🟡 **只完成"同屏接力"**：原文即要求"用户在浏览器面板完成"。人离开电脑就断 |
| 多标签并行多会话 | 一 Agent 多浏览器并行 | 每任务每标签页流锁（`apps/server/src/services/browser-flow-lock.ts:34`）+ 后台标签页并行骨架（`call_agent.browserTarget`，`packages/core/src/tool/builtin/call-agent.ts:44-49`；`docs/background-tab-parallel-plan.md`）；并发闸默认 2（`llm-task-manager.ts:5175-5178`） | 🟡 骨架已落、**真跑与产品化未做** |
| Browser（身份）对象 | 命名身份 + 独立 Profile + 静态代理 | 只有**单一分区** `persist:browser-view`（`main.cjs:2679`、`:4252`）；凭证表只有 `saved_password`（user_id + host，`routes/browser.ts:4384-4457`）；全仓**无 `session.setProxy`、无 partition 切换、无账号池** | 🔴 **P0 缺口**。多账号运营只能挤在同一份 cookie 里 |
| **接管真实 Chrome**（chrome-direct） | 接管用户正在跑的已登录 Chrome，天然继承登录态与扩展 | **半成**：服务端早有 CDP 模式（`BROWSER_MODE=cdp` + `CDP_ENDPOINT=9222`，`chromium.connectOverCDP`，`apps/server/src/routes/browser.ts:672,683,774,805`），`docs/browser-module-refactor.md:312-315` 还留了"连接真实 Chrome"的实测记录；但**靠环境变量、未产品化、无界面、无镜像**，且新版 Chrome 封了默认 profile 的调试端口 | 🔴 **要做（P1a）**：走扩展桥，工具面一个字不改，见 §4.4 |
| 导入本机 Chrome Profile 数据（`chrome` 模式） | 把本机 Profile 复制/导入到隔离环境 | 无 | ⛔ **判定不做**：等于静默复制用户凭据，且受 DPAPI/Keychain 与 Chrome app-bound 加密影响常常复制出来不可用（§3 #3） |
| Skill Forge（跑通→资产） | 探索→实测→打包 SKILL.md+脚本→安装 | 三条路各占一半、**互不打通**：① skill = 提示词文本 + 只读参考文件，`files_json` 只写盘不执行（`apps/server/src/skill-files.ts:52-85`）；② recipe/PageAsset = 确定性重放，但不可录制生成（`recipes.ts:668-1033`、`services/page-assets.ts:174-223`）；③ RPA = 可录制、版本化、可定时，但 DSL 与 recipe 不兼容、也不进提示词（`db.ts:7622-7708`、`packages/core/src/automation/runner.ts:91-184`） | 🔴 **P2 缺口**。这是"每次重头试错、白烧 Token"的根因 |
| 站点经验沉淀 | 隐含在 Skill 里 | 已落地：`services/experience.ts:180-237` 写 `sites/<域名>.md`、`:256-381` 注入；收尾钩子 `distillExperienceFromTask`（`llm-task-manager.ts:9363-9473`）在条件满足时产技能草稿 `.yan-zhi/skill-drafts/<slug>/SKILL.md`（`services/skill-distill.ts:54-109`） | ✅ 已落地，且**比它多想了一步**（失败也提炼、去重计数、人工转正）；缺的是"实测门禁 + 可执行体" |

**一句话对标**：BrowserAct 的四层里，我们的**操作层和门禁层不用学**；要学的是它把「身份」「接力」「技能」当成一等公民这件事。

---

## 3. 为什么不直接接它（四个硬冲突）

| # | 冲突 | 具体后果 | 证据 |
|---|---|---|---|
| 1 | **执行面唯一性** | BrowserAct 自带浏览器进程与 CLI，接进来就是第三条驱动链路。我们刚花两个报告期把"多驱动 → 抢锚 → 导航跑偏"治理干净 | `packages/shared/src/page-agent.ts:1-8`（"唯一执行入口与唯一工具清单"）；非 pageAgent 的 `browser_*` 被归一化剥离（`apps/server/src/db.ts:3265-3270`）+ 守门测试 `test/page-agent-tool-mount-consistency.test.ts:224-231` |
| 2 | **可见性即产品** | 我们把"AI 在预览面板里操作、用户全程看得见、随时能接管"当核心卖点；BrowserAct 把浏览器藏进自己的执行面 | `docs/agent-browser-live-control-plan.md`、`docs/办公模式浏览器现场注入-方案.md`、桌面 BrowserView 双通道（`main.cjs:8635` 唯一 `runBrowserAction` switch） |
| 3 | **登录态边界（只约束"复制"，不约束"接管"）** | 真正越界的是 `chrome` 模式的"把本机 Chrome Profile 复制进隔离环境"：等于把用户凭据静默复制一份，还常因加密绑定直接不可用。而 **chrome-direct（指令进入用户真实的 Chrome、cookie 永不出浏览器）恰恰是更安全的那种**——v1 把两者一起判死，是错的 | 现有口径：登录由用户在浏览器面板完成，Agent 只复用同分区 cookie（`packages/shared/src/page-agent.ts:100`、`:144`、`:170`）；另有"只读解析本机 Chrome/Edge 书签文件"的先例（`apps/desktop/main.cjs:5378`），说明"读元数据可以、碰凭据不行"这条线本来就有 |
| 4 | **交付形态** | 我们要的是"言智里的一次任务"，它给的是"给编程助手用的 CLI/Skill 包"；且它是 Python 3.12 + uv 栈，与三端打包（Electron/Capacitor/Web）不匹配 | `package.json` 三端构建脚本；移动端 Capacitor 内嵌后端 |

**结论**：**借架构，不借 runtime**。唯一保留的耦合点是**产物格式互操作**（§4.6 的浏览器导入器），让它的 Solutions 生态能变成我们的资产，但执行永远走我们自己的 `browser_*`。

---

## 4. 融入设计

### 4.1 总图

```
任务/对话 ──► 主智能体 ──call_agent──► pageAgent（唯一浏览器执行入口：47 个 browser_* 工具 + 15 个支撑工具）
                                          │
                                          ├─ L0 BrowserIdentity（身份，新增 · §4.2）
                                          │    ├ 命名 / 独立 partition（登录态·Cookie）
                                          │    ├ 静态代理出口 / UA·locale·时区
                                          │    └ 站点登录态摘要（只存元数据，Cookie 留本机）
                                          │
                                          ├─ L1 BrowserSession（任务，复用现有 tab + 流锁 · §4.3）
                                          │    ├ tabId + scope + identityId
                                          │    └ 每标签页互斥 / 后台标签页并行
                                          │
                                          ├─ L2 Bridge：blockedByVerification
                                          │    └──► remote-assist 票据（一次性·短期 · §4.5）
                                          │            ├ 看：截图流 1~2fps → 手机
                                          │            ├ 说：短信/2FA 码回传 → Agent 代填
                                          │            └ 点：扫码完成 → resumeStep 续跑
                                          │
                                          ├─ L3 Skill Forge（跑通→资产，新增 · §4.6）
                                          │    pageAgent 轨迹 → recipe + SKILL.md 草稿
                                          │    → 两次干净会话实测 → approve 转正 → 下次直跑
                                          │
                                          ▼
执行目标（双模，§4.4）──────────────────► ├─ 内置 BrowserView / <webview>（默认：可见、可接管、自己的身份分区）
                                          ├─ 真实 Chrome（MV3 扩展桥，P1a：用户真实登录态 + 扩展，不复制数据目录）
                                          └─ 服务端 Playwright（无人值守 / 兜底）
```

### 4.2 L0 身份层：`BrowserIdentity`（新表 + 分区参数化）

**目标**：把「登录态」从"全应用一份 cookie"升级为"可命名的身份对象"，一个身份 = 一套独立 Cookie / 登录态 / 缓存 / 出口 IP。

新表 `browser_identity`（风格对齐 `automation_script`，`apps/server/src/db.ts:7622`）：

| 字段 | 说明 |
|---|---|
| `id` / `user_id` | 主键 / 归属 |
| `name` | **唯一命名**（`店铺A-亚马逊`），供 pageAgent 按名指定，杜绝"误踩别人的会话" |
| `engine` | `inapp`（内置浏览器，默认）\| `chrome`（真实 Chrome，P1a）；见 §4.4 |
| `partition` | `persist:yz-id-<id>`，唯一；默认身份固定回填为现状值 `persist:browser-view` |
| `proxy_mode` / `proxy_rules` | `none \| system \| manual`；manual 存用户自有出口（`http=host:port`） |
| `ua` / `locale` / `timezone` / `viewport_json` | 环境特征 |
| `status` / `last_used_at` | `active \| disabled` / 回收依据 |

**改动落点**

| 落点 | 动作 |
|---|---|
| `apps/desktop/main.cjs:2679`、`:4252` | 两处硬编码 `partition: 'persist:browser-view'` 改为 `identityPartition(identityId)`；缺省走默认身份常量（**老数据零迁移、行为逐字不变**） |
| `apps/desktop/main.cjs`（新增） | `session.fromPartition(p)` 上补 `setProxy`（全仓现无此调用）、UA/locale 覆写；身份删除时 `clearStorageData` + 删 partition 目录 |
| `main.cjs:930` 附近 | tab 元数据增加 `identityId`；`scope` 与 `identityId` 正交（scope 管 UI 空间，identity 管登录态） |
| `apps/server/src/db.ts` + 新路由 `/api/browser/identities` | 表 + CRUD + 审计（属于高危动作，走一次性确认票，不允许本会话常驻授权） |
| `packages/shared/src/page-agent.ts:23`、`apps/server/src/db.ts:1949`（`PAGE_AGENT_SYSTEM_PROMPT`） | 新增工具 `browser_identity_list` / `browser_identity_use`；提示词加一条硬规则：「涉及多账号/店铺任务，先列身份并 `browser_identity_use`，未指定就用默认身份」。**注意两处提示词同源同步**（`packages/ui/src/stores/agent.ts:183` 是兜底副本） |

> `engine='chrome'` 的身份**没有 `partition`**（登录态在用户自己的 Chrome 里），只有 `profileLabel` 供显示与选择 —— 见 §4.4。

**为什么先做它**：`docs/店铺运营模式方案-20261016.md`、`docs/小说推文全自动流水线方案.md` 都已经把"登录态存各账号独立 profile"写成前提，但代码侧根本没有 profile 概念——这是**能力在方案里、入口断在代码里**的典型（仓库里最常见的坏味道）。P0 一周内就能让"店铺 A / 店铺 B 同时在线、不串号"。

### 4.3 L1 会话层：不新造，只接线

`BrowserAct.Session` ≡ 我们的 `(conv/task) + tabId + scope + identityId`：

- 隔离：每任务每标签页流锁已就位（`services/browser-flow-lock.ts:34`），同批同 `tabKey` 只放一个进并发批（`llm-task-manager.ts:5152-5170`）；
- 并行：`call_agent.browserTarget` 的后台标签页机制就是"多会话"，且主进程消费时**不抢活动页、不激活**（`main.cjs:8644-8647`、`:11335-11344`）；
- 回收：现有 `MAX_TABS=8` + 10 分钟空闲卸载（`main.cjs:1548-1549`）保留；BrowserAct 的 8 小时语义映射到**身份级**资源回收（`last_used_at` 超期只回收 tab，不删 cookie）。

**唯一要做的是把 `docs/background-tab-parallel-plan.md` 的"接口已落、真跑未做"补完**，并与 identityId 打通。P3 消费它，本方案不重复设计。

### 4.4 目标层：双浏览器（内置 inapp ｜ 真实 Chrome），pageAgent 工具面不变

**总原则一句话**：**"谁下指令"必须唯一（pageAgent + `browser_*`），"操作哪个浏览器"必须双模。** v1 把这两件事混成了一件，才得出"不做 chrome-direct"的错误结论。

| 维度 | 内置浏览器（inapp） | 真实 Chrome（chrome） |
|---|---|---|
| 定位 | 默认档：可见、可接管、零外部依赖、零登录成本（我们自己的分区） | 有登录态的活：已登录站点、企业 SSO、装了扩展才有用的页面、风控更认的真实指纹 |
| 承载 | Electron BrowserView / `<webview>`（唯一入口 `apps/desktop/main.cjs:8635` `runBrowserAction`） | 用户自己启动的 Chrome + 我们装的 MV3 桥扩展 |
| 通道 | IPC / 本地桥 `/v1/browser/action` | 扩展 SW ↔ 本地桥 WS → `chrome.debugger.sendCommand` |
| 登录态 | 我们的分区（`persist:yz-id-<id>`，P0） | 用户 Chrome 自己的 profile，**我们不读、不存、不复制** |
| 代理 | 身份级静态出口（P0） | 由用户 Chrome / 系统代理决定，我们不注入（**不承诺**代理绑定） |
| 可见性 | 面板里就是那个页面 | 面板显示镜像（`tabs.captureVisibleTab` / `Page.captureScreenshot`），带「在 Chrome 中接管」按钮聚焦窗口 |

**动作映射（一期 12~15 个，覆盖 pageAgent 约 80% 的调用）**

| 我们的 action | CDP 域 / 命令 |
|---|---|
| navigate | `Page.navigate` |
| click / type / press_key / hover / scroll / drag / select_option | `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` / `Input.insertText` |
| get_page_info / get_page_content / get_text / get_visible_text / scroll_into_view / is_visible | `Runtime.evaluate` —— **直接复用同一份注入脚本**（`ensureYzReg` / `__yzElements`：`apps/server/src/routes/browser.ts:1455-1469`，桌面同构 `apps/desktop/main.cjs:5920`） |
| screenshot（含 annotate 编号覆盖层） | `Page.captureScreenshot` + 现有覆盖层逻辑 |
| get_tabs / new_tab / switch_tab / close_tab | `chrome.tabs.*` |
| list_upload_inputs / upload | `DOM.setFileInputFiles`（先 `DOM.getDocument` 查 `input[type=file]`） |
| download | `Browser.setDownloadBehavior` + `Page.downloadWillBegin` / `downloadProgress` |
| get_network_log / get_console_log | `Network.enable` / `Runtime.consoleAPICalled` |
| run_script | `Runtime.evaluate` |

> ★ 这就是"自己接真 Chrome"比"另接一个 BrowserAct"省得多的原因：**元素编号契约、表单状态 diff、ambiguous 候选、stale_index 重定位全是同一份注入脚本**，换个浏览器不换契约。pageAgent 的提示词、47 个工具清单、守门测试**一个字都不用改**。

**扩展形态与鉴权**：MV3，权限 `debugger` + `tabs` + `scripting`；Service Worker 只连 `127.0.0.1` 本地桥（复用 `apps/desktop/browser-bridge.cjs:52-57,84-89` 的 `x-yz-bridge-token` 口径，扩一条 `/v1/ext` 通道），**不接受任何云指令**；连接 / 断开 / 心跳在应用内可视化，随时可断。仓库里已有自研 `chrome.*` shim 的完整经验（`extension-scripting.cjs`、`extension-actions.cjs`、`extension-api.preload.cjs`、`browser-extensions.cjs`，见 `docs/浏览器扩展-复用Chrome生态-任务规划-20261019.md`），扩展工程能力不用从零来。

**为什么主通道不是 CDP 9222**：① 需要用户重启 Chrome 并带 `--remote-debugging-port`；② **Chrome 136+ 起，官方禁止在默认 `user-data-dir` 上开远程调试**（要另给 `--user-data-dir`，等于丢掉用户当前登录态）——这就把"接管真实 Chrome"逼到了扩展桥。CDP 端口保留为开发者 / 自建实例的兜底（现有 `BROWSER_MODE=cdp` 已能跑）。
> 版本门槛需在目标机实测确认（写本文时外网不可达，无法核 changelog）；但即使门槛不存在，扩展桥仍是更好的形态：**零重启、零端口、可只接管一个 tab**。

**对 P0 身份层的影响**：`browser_identity` 增加 `engine` 列（`inapp` / `chrome`）。inapp 有 `partition` 与 `proxy_rules`；chrome 只有 `profileLabel`（用户自己起的名字，仅用于显示与选择）——**不读数据目录**。

**对 P1b 接力的影响（好消息）**：真实 Chrome 档的镜像流（1~2 fps）天然就是接力的画面源，P1a 把镜像面板做完，P1b 的"看"档顺手就有了，不用再为外部 Chrome 单独做采集。

### 4.5 L2 接力层：`remote-assist`（本方案产品重头）

**关键判断：不要照抄「整屏远控 10 秒」。** 桌面场景下"AI 操作 + 用户看得见"本来就在同一块屏幕上成立；接力要解决的唯一问题是**人不在电脑前**。所以按"需要用户做的最小动作"分三档，能不做远程输入就不做：

| 档 | 触发场景 | 用户动作 | 技术路径 |
|---|---|---|---|
| **A 看** | 需要用户判断当前页面（是否已登录、验证提示是什么） | 无 | BrowserView `capturePage` 1 fps JPEG(≈720px/q60) → WS 推手机（复用远控的帧协议） |
| **B 说** | 短信验证码、2FA、邮箱码 | 在手机输入框敲 6 位 | 码回传 → pageAgent 调 `browser_fill_form` 代填 → 自动续跑。**覆盖最高频场景，且完全不需要远程键鼠** |
| **C 点** | 扫码登录（码在桌面屏上，用户手机微信直接扫） | 点「我扫完了」 | 消费票据 → 从 `resumeStep` 续跑 |
| **D 兜底** | 滑块、图形选题、企业 SSO、支付确认 | 整屏远控（已有插件） | 不新造输入通道，一句开关降级到 `remote-control` |

**新增件（尽量薄）**

| 落点 | 内容 |
|---|---|
| 新路由 `apps/server/src/routes/browser-assist.ts` | ① `POST /api/browser/assist/tickets`：入参 `{convId, tabId, scope:'view'\|'code'\|'confirm', ttl(≤60min)}` → 一次性 `token` + 局域网 URL；② `WS /api/browser/assist/ws?token=`：下行帧、上行 `{type:'code',value}` / `{type:'done'}`；③ 票据表（一次性 nonce + 过期即焚），语义参照 `plugins/sec-lab-tools/approvals.ts:21-104` |
| 桌面采集桥 `apps/desktop/main.cjs` | 新增 capture loop，复用已有 `capturePageWithRetry`（`:10442-10458`）；**不用 `getDisplayMedia`**（现有远控采集整块显示器 `plugins/remote-control.ts:765-789`，粒度不对） |
| 手机页 `packages/ui/src/views/BrowserAssist.vue` | bare + guest 路由 `/assist/:token`，照抄 `/remote` 的免登录形态（`packages/ui/src/router/index.ts:392-399`）；**注意移动端屏蔽表** `MOBILE_BLOCKED_PATHS` 含 `/browser`（`:464-476`），本页需在白名单内 |
| pageAgent 侧 | `blockedByVerification` 回执（`index.ts:1922-1932`）里追加"接力票据 URL"，并让 `ask_user` 卡片带一个「用手机接管」按钮（`packages/ui/src/stores/chat.ts:3160-3192` 的 questionPending 分桶是现成挂点） |
| 续跑 | 沿用 `resumeStep` 契约，票据只负责"用户已完成"这个信号；**不引入第二套续跑协议** |

**边界（写死）**

- 只在 **局域网 / 已配对主机** 可用，链接一次性 + TTL + 绑定 `tabId` + 被控端二次确认（参照远控"仅观看"确认卡 `RemoteControlHost.vue:23,55`）；
- **不做公网穿透托管**（现无 frp/ngrok/cloudflared，也不加）；跨公网不在本期承诺；
- Web 端无桌面桥时降级为服务端 Playwright 截图轮询（已有 `GET /api/browser/screenshot`，`routes/browser.ts:3771-3795`）；
- 移动端当前是 `guest` 身份、无服务端推送（无 webpush/fcm/apns）——所以入口靠"链接 + IM 文本消息"（IM 通道已落地：`services/im/index.ts:2-12`，纯文本里带 URL 即可点开），**不依赖 push**。

### 4.6 L3 技能铸造：`Skill Forge`

**核心设计判断：只保留一个可执行产物 = `recipe`。** 理由：recipe 已被 pageAgent 原生消费（`browser_run_recipe`，`index.ts:1829`）、双执行面都能跑、支持续跑与 `blockedByVerification`；而 RPA 的 `AutomationStep` DSL 与它不兼容（两套 DSL 是现状最大的浪费）。本方案**不造第三套 DSL**。

五步流水线：

| 步 | 做什么 | 复用/新增 |
|---|---|---|
| ① 探索 | pageAgent 在真实浏览器里跑通一次任务（现状能力） | 复用；同时在工具执行钩子上**记录动作序列**（记录源是 pageAgent 工具流，不是页面注入事件——后者是 RPA 录制器 `automation-recording.ts:142-226` 的路子） |
| ② 提炼 | 把动作序列 + 站点经验（`sites/<域名>.md`，`services/experience.ts:180-237`）合成 `recipes/<id>.json`（`navigate/fill/fillFromJson/clickText/waitText/upload`，`recipes.ts:42-50`） | 新：轨迹 → recipe 转换器（限上述 6 种 step kind，超出就只产 SOP 不产可执行体） |
| ③ 实测门禁 | **用干净会话（新建临时身份）连跑 2 次**，两次全通过才准转正；失败则降级为"仅文档技能"，绝不静默替换现场 AI 操作 | 新：`skill_forge_test`（内部直调 `browser_run_recipe`，不看模型自觉） |
| ④ 打包 + 转正 | 产物 = 技能（`skills.files_json`，含 SKILL.md + 参数说明 + 可选模板/CSV）+ `recipes/<id>.json`；写入 `.yan-zhi/skill-drafts/<slug>/`（已有）+ `skill_draft` 表（已有）→ **人工一次确认**（`approve <id>` 串，语义照抄 `routes/plugin-drafts.ts:42-53`）才落正式技能 | 复用草稿骨架 + plugin-drafts 的转正语义（仓库里唯一现成的"AI 产出→实测外→人工转正"闭环） |
| ⑤ 复用 | 触发词命中 → 技能注入（两级注入已落地 `llm-task-manager.ts:9807-9904`）→ 第一跳直跑 recipe，失败再回现场操作 | 复用 |

**预置资产**：不移植它的 90 个，先做 **8~10 个国内高价值站点**（小红书、知乎、抖音创作者中心、1688、淘宝天猫、微信公众平台、B 站、携程/飞猪），格式与 forge 产物**同构**，这样"预置"和"自产"走同一条安装链路。

**互操作（差异化的一手）**：新增 `browseract-import` 转换器——把 Solutions 目录里的 `SKILL.md` + `extract-*.py` 转成「我们的 skill（正文 + 只读参考文件）+ recipe（能映射的步骤）+ python 脚本（作为 `python_exec` 的参考资产，不自动执行）」。生态能收编，runtime 不进门。

### 4.7 安全与合规口径

| 项 | 口径 |
|---|---|
| 身份类操作 | 建/删身份、切代理、改 UA 一律**一次性确认票**，不写"本会话常驻授权"（现有 `authorizeDangerTool` 的常驻语义在这里必须关掉） |
| 接力链接 | 权限最小化三选（`view` / `code` / `confirm`）、一次性、TTL ≤60min、绑定 tab、可立即作废 |
| 真实 Chrome 接管 | 必须**用户点选连接**（不静默 attach），只接管被选中的那一个 tab；扩展权限最小集（`debugger`/`tabs`/`scripting`），SW 只连 `127.0.0.1` 且带 token；随时可断、断开即释放；**不读 Chrome 数据目录** |
| 红线（写进用户文档） | 不做验证码识别/打码/绕过；不导入用户本机 Chrome 用户数据目录；不提供代理池（只填用户自有出口）；Cookie/登录态只留本机 |
| 无人值守 | 继承现有 fail-closed：无订阅者 → 不弹卡、不挂起、直接拒（`llm-task-manager.ts:2551-2564`、`:7267-7269`） |

---

## 5. 落地分期

| 期 | 范围 | 主要改动落点 | 验收（真跑） | 工期 |
|---|---|---|---|---|
| **P0 身份层** | `browser_identity` 表（含 `engine` 列）+ 分区参数化 + `setProxy` + tab 记 identityId + 两个工具 + 提示词一条 | `db.ts`（表/迁移）、`main.cjs:2679,4252,930`、`routes/browser.ts`（identities CRUD）、`packages/shared/src/page-agent.ts:23` | 两个身份**同时**登录两个不同 CSDN 号，各自读"阅读量最高文章"，Cookie 不串、退出 A 不影响 B；未指定身份时行为与今天逐字一致 | 5~7 人日 |
| **P1a 真实 Chrome 桥** | MV3 桥扩展 + 本地桥 `/v1/ext` 通道 + 12~15 个动作映射（复用同一份注入脚本）+ 面板镜像卡 + 连接管理 | 新 `apps/desktop/external-chrome-adapter.cjs`、新扩展目录（复用 `extension-*.cjs` 经验）、`browser-bridge.cjs`（扩一条 WS）、`BrowserPanel.vue`（镜像卡 + 「在 Chrome 中接管」） | 在**用户已登录**的 Chrome 里说"打开我的小红书后台，把本周笔记数据导出来"：Agent 直接操作那个 tab，不重登；面板有实时镜像；断开后用户 Chrome 毫发无伤 | 6~8 人日 |
| **P1b 手机接力** | 票据路由 + WS 帧 + 手机 `/assist` 页 + 采集 loop（inapp=BrowserView 截图，chrome=镜像流复用）+ 卡片入口 + 续跑接线 | 新 `routes/browser-assist.ts`、`packages/ui/src/views/BrowserAssist.vue`、`router/index.ts`（bare 路由 + 移动端白名单）、`main.cjs`（capture）、`chat.ts:3160-3192`（卡片挂点） | 知乎扫码登录：Agent 自己跑到登录页 → 人离开电脑 → 手机看到画面 → 扫码 → 点"我扫完了" → Agent 从暂停点续跑并抓完专题数据；全程**不需要人重发任务** | 8~12 人日 |
| **P2 技能铸造** | 轨迹→recipe 转换器 + `skill_forge_test` 门禁 + approve 转正 + 8~10 个 seed | 新 `services/skill-forge.ts`、`.yan-zhi/skill-drafts` 链路、`routes/skills.ts`（files）、`recipes.ts`（seed 资产） | 同一个站点第二次任务：直跑 recipe，**Token 降 ≥50%**、步数降 ≥60%；故意改站点 DOM 后 recipe 失败 → 自动回现场操作且不静默 | 10~15 人日 |
| **P3 可选** | 后台多会话真跑（消费 `background-tab-parallel-plan`）+ BrowserAct Solutions 导入器 | `llm-task-manager.ts`（流锁/后台流）、`tools/browseract-import` | 一个 Agent 同时指挥两个身份两个 Session 并行跑，互不抢锚；导入 3 个 Solutions 后能在言智里跑通 | 视需要 |

**排序理由**：P0 一周就能让"多账号运营"从方案变成能力，且是 P1a/P1b/P2 的隔离地基（接力与铸造都必须能在干净会话里验证）；**P1a 提前**是因为它正面回答"接管真实浏览器"，且它的镜像流直接给 P1b 供画面源；P1b 解决"断流"这个最伤体验的点；P2 才轮到省钱（Token）。P1a 与 P1b 落到不同人可并行。

---

## 6. 风险与对策

| # | 风险 | 概率/影响 | 对策 |
|---|---|---|---|
| 1 | 多驱动/抢锚复发 | 低 / 高 | 只走 pageAgent 单入口；身份只换 session 分区**不换驱动**；扩守门测试 `page-agent-tool-mount-consistency.test.ts`，加"非 pageAgent 不得碰 identity 路由"用例 |
| 2 | 身份串号 / 分区泄漏 | 中 / 高 | 删身份必须 `clearStorageData` + 清目录；上线前补"双身份隔离"回归（含 localStorage/IndexedDB/service worker，别只测 cookie） |
| 3 | 接力链接被转发/被猜 | 中 / 高 | 一次性 + TTL + 绑定 tabId + 被控端二次确认；可随时作废；只绑局域网 |
| 4 | 移动端无推送、guest 身份 | 确定 / 中 | 入口走"链接 + IM 文本"；移动端 App 内直接开 `/assist/:token` 免登录页 |
| 5 | 代理功能被用到不合规场景 | 中 / 中 | 只允许用户自有出口，不内置代理池、不代购；文档红线写死 |
| 6 | recipe 过度泛化导致"看起来跑通、实际脆弱" | 中 / 中 | 两次干净会话实测门禁 + 站点改版后自动回退现场操作 + 每次运行记成败率，连续 2 次失败自动降级为"仅文档技能" |
| 7 | 与 RPA（AutomationStep DSL）长期分裂 | 高 / 中 | 本方案先只产 recipe；P3 再评估"recipe ↔ AutomationStep 单向编译"，不要现在就大改 |
| 8 | 提示词多副本不同步 | 高 / 低 | 唯一真源 `db.ts:1949`，`packages/ui/src/stores/agent.ts:183` 只是兜底副本，改一处必须同步另一处（现有守门测试已覆盖工具清单，提示词文本仍需人工纪律） |
| 9 | `chrome.debugger` 与用户 F12 / 其它调试器**互斥**；attach 时 Chrome 顶部出现"正在调试"黄条 | 高 / 中 | 连接前检测并提示"请先关掉该标签的 DevTools"；黄条属**透明成本**，文案讲清"这是你的 AI 在操作，随时可断"；只接管用户点选的那一个 tab |
| 10 | MV3 Service Worker 休眠导致桥断 | 中 / 中 | WS 长连接保活 + 心跳 + 断线自动重连；超时按现有浏览器工具超时口径**明确报错**，不静默重试 |
| 11 | 受保护页面不可 attach（`chrome://`、Web Store、部分企业策略页） | 中 / 低 | 白名单外直接拒绝并给明确原因 + 可执行候选（复用现有 `emptyTargetHint` 模式） |
| 12 | 双引擎注入脚本行为差异（同一份 `__yzElements` 在真实 Chrome 的 Shadow DOM / iframe / 受控输入上表现不同） | 中 / 中 | P1a 验收必须用评测集里那套「9 类 DOM 陷阱页」在两个引擎各跑一遍（`docs/智能体评测-交接说明.md:152`）；不一致处按引擎分档，**不静默降级** |

---

## 7. 与既有方案的关系（不重复建设）

| 既有文档 | 关系 |
|---|---|
| `docs/background-tab-parallel-plan.md` | **被本方案消费**（L1 的"并行"就是它），不重写 |
| `docs/远端控制相关`（remote-control 插件） | **复用其帧协议与 bare 页形态，不改造它**；采集源不同（BrowserView vs 整屏），D 档兜底时才回调它 |
| `docs/固定脚本RPA调研与融合方案-2026-11-13.md` | 本方案 L3 **只接它的"转正"骨架与 DSL 教训**，不并行造第三套 DSL |
| `docs/自进化方案-站点经验与技能自动提炼.md` | **同一条流水线的上下游**：经验 → 草稿（已落地）→ forge 实测门禁 → 转正（本方案补） |
| `docs/店铺运营模式方案-20261016.md`、`docs/小说推文全自动流水线方案.md` | P0 身份层的直接需求方，落地后这两份方案里"各账号独立 profile"才成立 |
| `docs/浏览器扩展-复用Chrome生态-任务规划-20261019.md` | **P1a 的能力底座**：自研 `chrome.*` shim（scripting / action / cookies / webNavigation / contextMenus）已跑通，桥扩展的工程经验沿用，不必再买 GPL 库 |
| `docs/浏览器执行面直连化-方案.md` | **P1a 的通道底座**：`/v1/browser/action` 本地桥 + `x-yz-bridge-token` 已是既定方向，扩展只需成为这条桥的又一个客户端 |
| `docs/开发启动规范.md` | 本方案涉及桌面主进程，施工必须按该规范起单实例栈 |

---

## 8. 验收与度量

**守门测试（新增/扩展）**
1. `page-agent-tool-mount-consistency` 扩展：`browser_identity_*` 三处（core 声明 / shared 清单 / pageAgent 挂载）一致；
2. 身份隔离：双身份并发写 cookie，互不可见；删身份后分区目录为空；
3. 接力票据：一次性（第二次消费必败）、过期必败、跨 tab 必败；
4. `resumeStep` 幂等：票据重复消费不会重复上传/重复提交（复用现有"提交过不重复点"语义 `index.ts:1922-1932`）。
5. 双引擎一致性（P1a）：同一套「9 类 DOM 陷阱页」在内置浏览器与真实 Chrome 上跑，元素编号 / 定位 / 表单回读的结论必须一致（差异显式分档，不静默）。

**真实站点冒烟（不用 fixture）**
CSDN 双账号并行 → **在用户已登录的 Chrome 里抓小红书后台**（P1a）→ 知乎扫码接力 → 抖音创作者中心短信码接力 → 亚马逊后台报表下载（重页面 + 反爬口径）。

**指标（对齐本次目标）**
| 指标 | 基线 | 目标 |
|---|---|---|
| 单站点重复任务的 Token | 每次重头试错 | 第二次起 **-50%** |
| 因验证断流导致的人工重发任务次数 | 现有事故高频项 | **0** |
| 接力端到端耗时（从暂停到续跑） | 需要人在电脑前 | **≤60s** |
| 多账号串号事故 | 机制上可能 | **0**（单身份单分区） |
| 真实 Chrome 接管可用率（P1a） | 0（仅 CDP 试验台） | 一期 12~15 个动作覆盖 pageAgent **≥80%** 的调用；失败必须回明确原因而非"工具不存在" |

---

## 9. 不做清单（明确写下，避免后续摇摆）

1. 不引入 `browser-act-cli` / BrowserAct MCP 作为第二执行面；
2. 不做它的 **Cloud 模式**（云端一句话执行，与我们"登录态留本机/三端一体"冲突）；
3. **不复制/导入**用户 Chrome 用户数据目录（不读凭据、不做 `chrome` 导入模式）——**但要做**接管真实 Chrome（P1a，扩展桥）；
4. 不做"静默 attach"：必须用户点选连接，随时可断、断开即释放；
5. 不做验证码识别/打码/绕验证；
6. 不做代理池售卖或内置代理节点；
7. 不做公网穿透托管（跨公网接力不在本期）；
8. 不移植它 90 个 Solutions（只做 8~10 个 seed + 一个导入器）；
9. 不把 CDP 9222 当产品主通道（只作开发者兜底）。

---

## 附录：证据索引（关键文件:行号）

- 唯一执行入口与工具清单：`packages/shared/src/page-agent.ts:1-8`、`:23-76`、`:79-85`；工具全集 `packages/core/src/tool/builtin/browser/index.ts:2054-2090`
- 元素编号与续跑：`apps/server/src/routes/browser.ts:1469`、`:1743-1749`；`main.cjs:5920`、`:10052-10064`；`index.ts:1850-1851`、`:1922-1932`
- 验证码检测：`packages/core/src/tool/builtin/browser/recipes.ts:133-151`、`:458`、`:506`
- 单一浏览器分区：`apps/desktop/main.cjs:2679`、`:4252`；无 `setProxy`（全仓）
- 登录凭证表：`apps/server/src/routes/browser.ts:4384-4457`、`:4500-4545`
- 流锁与并发闸：`apps/server/src/services/browser-flow-lock.ts:34`；`apps/server/src/llm-task-manager.ts:5152-5178`、`:7859-7896`
- 后台标签页并行：`packages/core/src/tool/builtin/call-agent.ts:44-49`；`main.cjs:8644-8647`、`:11335-11344`
- 高危确认/一次性票：`llm-task-manager.ts:475-509`、`:2613-2622`、`:2551-2564`；`apps/server/src/plugins/sec-lab-tools/approvals.ts:21-104`
- ask_user/confirm_user：`packages/ui/src/stores/chat.ts:3160-3235`、`:1342-1358`；超时放行 `llm-task-manager.ts:7217-7239`
- 远控插件（帧协议/整屏采集/bare 页）：`apps/server/src/plugins/remote-control.ts:660-671`、`:765-789`；`packages/ui/src/router/index.ts:392-399`；`packages/ui/src/components/RemoteControlHost.vue:23,55`
- 桌面截图唯一实现：`apps/desktop/main.cjs:10410-10521`（`capturePageWithRetry` `:10442-10458`）；服务端截图 `routes/browser.ts:2272-2317`、`:3771-3795`
- 技能/草稿/蒸馏：`apps/server/src/db.ts:800-815`、`:1300-1334`；`apps/server/src/services/skill-distill.ts:54-109`；`apps/server/src/services/experience.ts:180-237`；注入 `llm-task-manager.ts:9805-9904`
- recipe / PageAsset / RPA：`packages/core/src/tool/builtin/browser/recipes.ts:668-1033`、`:1049-1063`；`apps/server/src/services/page-assets.ts:174-223`；`apps/server/src/db.ts:7622-7708`；`packages/core/src/automation/runner.ts:91-184`
- 转正骨架：`apps/server/src/routes/plugin-drafts.ts:42-53`；`apps/server/src/index.ts:1517-1544`
- 移动端限制：`packages/ui/src/router/index.ts:464-476`（`/browser` 屏蔽）；无 push（全仓无 fcm/apns/webpush）；IM providers `apps/server/src/services/im/index.ts:2-12`
- **已有 CDP 模式**（连接真实 Chrome 的现成半成品）：`apps/server/src/routes/browser.ts:672`、`:683`、`:774`、`:805`；实测记录 `docs/browser-module-refactor.md:312-315`；CDP 模式下"只关自己创建的 page、不关用户 Chrome"口径 `docs/browser-search-pageagent-refactor.md:156`
- **本地桥与 token**（P1a 复用）：`apps/desktop/browser-bridge.cjs:52-57`、`:84-89`；档位判定 `apps/server/src/browser-bridge.ts:40-76`
- **扩展工程底座**（P1a 复用）：`apps/desktop/browser-extensions.cjs`、`extension-scripting.cjs`、`extension-actions.cjs`、`extension-api.preload.cjs`；规划与实测 `docs/浏览器扩展-复用Chrome生态-任务规划-20261019.md:152-251`
- **只读本机 Chrome 元数据的先例**（"读元数据可以、碰凭据不行"）：`apps/desktop/main.cjs:5378`、`:38`
- **注入脚本同源**（双引擎共享编号契约）：`apps/server/src/routes/browser.ts:1455-1469`、`apps/desktop/main.cjs:5920`；DOM 陷阱 fixture 评测集 `docs/智能体评测-交接说明.md:152`
