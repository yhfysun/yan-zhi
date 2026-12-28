# 言智 (Yan-Zhi)

语言可控的跨端 AI 智能体平台，覆盖桌面（Electron）、Web（PWA）和移动端（Capacitor），统一一套 Vue 3 代码库。

当前产品主线是“多模式工作台 + 通用智能体能力”：桌面端当前提供 21 个模式（办公、直播、开发、测试、嵌入式开发、运维、安全、工作流、自动化、剪辑、多媒体工作室、智造设计、数控工作室、电子工坊、带货视频、小说、店铺运营、学习、视觉学习、求职、游戏工作室）；移动端提供办公、测试、智造设计、小说、学习、视觉学习、求职七个模式，桌面专属的店铺/运维/安全及电脑操控、浏览器自动化等能力不进入移动包。学习模式坚持“总览层导航 + 全屏单步沉浸学习”，详细约束见 `docs/学习模式设计准则.md`。

界面与文档的层级术语统一为：办公、开发等叫**模式**，同一模式内的两种协作阶段叫**形态**（**工作** = 大模型推进任务；**审查** = 人工审查大模型的工作结果），规范见 `docs/模式与形态术语规范.md`。

## 在线入口

- 网络版客户端：https://vigorduovex.xyz/index.html#/login
- 推广与下载：https://vigorduovex.xyz/promo/
- 在线使用手册：https://vigorduovex.xyz/promo/manual.html
- 本轮发布与修改记录：`docs/发布记录-2026-12-19.md`

推广页提供 3 个可直接登录的普通成员体验账号。体验账号各自使用独立体验空间，默认启用完整模块，最终可见模式跟随对应体验空间设置页中的启用模块；模型配置和基础设置始终保留，只能影响自己的数据，不能进入管理后台。

## 核心理念

- **语言即界面**：项目所有管理接口都是大模型可直接调用的工具，用户通过聊天即可配置模型、管理工具、安装 Skill、创建智能体
- **协议开放**：模型接入遵循 OpenAI 兼容协议，商城互联使用标准化 REST API
- **数据分层**：会话、偏好和本机文件默认本地存储；知识库、账号和共享数据落在内置或远程言智后端，支持 guest / 多用户模式及 public / private 可见范围
- **节点互联**：每个言智节点既是客户端也是服务端，可连接其他节点获取工具 / Skill / 智能体
- **许可边界**：本软件是专有商业软件，不按 Apache-2.0、MIT 等开源协议发布；使用范围以根目录 `LICENSE` 和授权码为准

## 技术栈

- Vue 3.5 + TypeScript + Vite 5
- Electron 44（桌面，electron-builder 打包）/ Capacitor 8（移动）/ PWA（Web）
- Element Plus + Vue Router + Pinia + Vue Flow（工作流画布）
- SQLite + better-sqlite3（本地会话/配置）+ sqlite-vec（本地向量记忆）/ Dexie（Web 端 IndexedDB）
- 内置 Express 后端（apps/server）统一承载**共享数据**（知识库等，guest/登录都走服务端一套 DB，支持 public/private 共享）
- 内置本地模型：qwen2.5-1.5b（对话）+ bge-small-zh（语义向量，知识库/记忆检索）
- Express（后端 API）+ JWT / bcrypt（鉴权）
- Electron BrowserView + pageAgent（桌面浏览器自动化）/ Playwright（服务端抓取）
- OpenAI 兼容协议 + Anthropic 协议 + MCP（Model Context Protocol）

## 项目结构

```
yan-zhi/
├── apps/
│   ├── desktop/      # Electron 桌面客户端、主进程、浏览器桥与打包脚本
│   ├── mobile/       # Capacitor 移动端与内嵌 Node 后端运行时
│   ├── server/       # Express API、数据、插件、商城服务端与学习内容
│   └── web/          # Web PWA、静态资源与 IndexedDB/Dexie 适配
├── packages/
│   ├── ui/           # 共享 Vue 组件、路由、工作台、学习 UI 与 stores
│   ├── core/         # LLM、MCP、工具注册与沙箱、工作流、记忆等核心逻辑
│   └── shared/       # 跨端类型、学习课程和通用纯函数
├── docs/             # 设计文档与方案
├── openspec/         # OpenSpec 规格与变更管理
├── scripts/          # 构建、模式裁剪、授权码、打包与验证脚本
├── assets/           # 应用图标（icon.png / icon.ico / icon.icns）
├── .github/workflows/ # GitHub Actions（桌面/移动打包、类型检查与测试）
└── dist-release/     # 打包产物：desktop/<档>/<版本>/ 与 android/<版本>/（.gitignore）
```

## 功能状态

| 功能 | 状态 | 说明 |
|------|------|------|
| 多模式工作台 | ✅ 已完成 | 桌面 21 个模式、移动端开放办公/测试/智造设计/小说/学习/视觉学习/求职；工作 / 审查形态切换采用顶栏左右层叠双图标，不丢会话/目录，固定工作台禁止临时换助手；术语见 `docs/模式与形态术语规范.md` |
| 聊天工作台 | ✅ 已完成 | 流式对话、Markdown 渲染、多会话、工具调用可视化 |
| 模型平台配置 | ✅ 已完成 | OpenAI 与 Anthropic 双协议、模型候选池、健康路由、多 Key 轮换；上游不支持 /v1/models 时需手动添加模型 |
| 本地模型与网关 | ✅ 已完成 | Ollama/本地模型统一安装入口；本地网关发放受限客户端密钥并记录调用与配额 |
| MCP 服务管理 | ✅ 已完成 | stdio（桌面）/ SSE / Streamable HTTP 三种传输 |
| 工具管理 | ✅ 已完成 | 内置工具 + 自定义 JS 沙箱工具 + 同源商城工具 |
| Skill 商城 | ✅ 已完成 | 本地管理 + 远程商城（分页 / 详情 / 搜索 / 分类） |
| Skill 出向分发 | ✅ 已完成 | 将 Skill 母版复制到 Claude Code、Codex、Cursor 项目规则与 `AGENTS.md`；默认关闭，逐目标授权，哈希防覆盖 |
| 办公模板中心 | ✅ 已完成 | 内置 17 套 Word / Excel / PPT 模板，支持 AI 自动填表、真实文件渲染与工作区模板沉淀 |
| 智能体管理 | ✅ 已完成 | harness 与 workflow 两种类型，Vue Flow 工作流画布；普通成员只能完整管理自建智能体，平台/共享项只读且可隐藏 |
| 智能体商城 | ✅ 已完成 | 远程浏览并一键复制到本地 |
| 商城服务端 | ✅ 已完成 | 本节点作为服务端暴露标准化 API + 可见性 / 鉴权控制 |
| 聊天接口工具化 | ✅ 已完成 | 模型 / MCP / 工具 / Skill / 智能体 / 商城 / 会话等管理接口注册为 LLM 可调用的工具 |
| 资讯订阅源与每日日报 | ✅ 已完成 | 完整桌面支持自定义 RSS / Atom 源与可解释打分日报；网络版禁用自定义源，用户自建自动化任务负责定时生成 |
| 语音成稿与选区改写 | ✅ 已完成 | 语音转写后可选整理为工作消息 / 邮件 / 任务描述，聊天输入框支持带撤销栈的选区原地改写 |
| 会议决策考古与笔记 MCP | ✅ 已完成 | 跨会议检索决议 / 行动项 / 未决问题，并通过 `notes_search`、`meeting_review_get`、`meeting_items_search` 提供只读检索 |
| 空间 / 工作目录 | ✅ 已完成 | 选目录自动建空间，空间目录上下文注入对话 |
| 文件分类与预览 | ✅ 已完成 | 上传 / 中间 / 交付三类，右侧预览面板内联预览 |
| 内置浏览器 + pageAgent | ✅ 已完成 | 执行面直连化（桌面端服务端直连主进程，不再依赖渲染层）；真实鼠标 / 键盘模拟；需本机有显示环境 |
| 子智能体与记忆 | ✅ 已完成 | `call_agent` 同步/后台委派；五维记忆 + 滑动窗口 + sqlite-vec 向量检索 |
| 消息中心 | ✅ 已完成 | 多会话聊天中心：应用内助手 + 言智节点互聊（Peers）+ IM 渠道聚合 |
| 对话模式开关 | ✅ 已完成 | 深度思考 / 计划 / 仅回答（输入框「+」菜单，前后端 modeFlags） |
| IM 集成 | ✅ 代码就绪 | 飞书闭环 + 企业微信（AES 解密/XML）+ 个人微信通道；真实联调需开放平台账号与公网回调 |
| 数据本体与查询 | ✅ 已完成 | 本体、标准属性、数据源、QueryContract、参数化受控执行与动态看板；SQL 方言覆盖 mysql/postgres/dm/oracle/sqlite |
| 局域网访问 | ✅ 已完成 | 后端 0.0.0.0 + 托管前端静态资源，局域网内设备浏览器访问 Node Web 界面（设置页含 IP 展示 + 打开浏览器按钮）；可扫描同网段其他言智节点，移动端一键设为后端 |
| 插件系统 | ✅ 已完成 | `.yzp` 插件包，支持工具/皮肤/布局/路由/设置/对话增强/后端路由/模式扩展，含权限声明、版本校验、安装/导出/启停 |
| 企业工作台 | ✅ 已完成 | 团队规则/专家 Manifest/资源版本、周期额度与流水、管理审计、集中式 MCP、设计资源、工作节点与云工作区 |
| 皮肤系统 | ✅ 已完成 | 主题色与皮肤分层；内置系列 + 插件皮肤，支持壁纸/玻璃/边框/部件纹理、源码包二改与重新安装 |
| ops-shell 运维插件 | ✅ 已完成 | SSH 命令 / SFTP 文件管理 / Docker / 数据库只读查询 / xterm 终端 / 常驻巡检与通知 / 版本化与定时 Runbook（生产写需显式长期授权）+ 运维智能体，护栏与全量审计 |
| computer-use 电脑操作 | ✅ 已完成 | 鼠标/键盘/窗口/截屏/启动应用（Windows 实现），急停与黑名单护栏，默认关闭 |
| remote-control 远程控制 | ✅ 已完成 | 手机/局域网实时观看并操作本机，WebRTC/JPEG 双通道、授权码配对、剪贴板/文件/隐私屏/多显示器与审计 |
| 定时任务 | ✅ 已完成 | cron / 固定间隔，到点自动创建会话执行；配合预置 skill 形成每日自动化链路 |
| Git 集成 | ✅ 已完成 | 对话内 Git 面板 + `git_status/diff/log/commit/file_tree` LLM 工具 + 三栏式冲突解决 |
| 五维记忆管理 | ✅ 已完成 | 画像/智能体/会话/每日/空间五维 + 管理界面 + 自动整理（去重/矛盾清理/提拔） |
| 网络工具族 | ✅ 已完成 | `port_scan` / `lan_scan` / `dns_lookup` / `tcp` / `udp`（授权运维场景） |
| Python 执行 | ✅ 已完成 | 内置 python-build-standalone 运行时（离线随包）+ `python_exec` 自动装依赖 + doyz 文档/网安工具 |
| LLM 代理与 Token 池 | ✅ 已完成 | OpenAI/Anthropic 双协议转发，多 key 轮换 / 熔断 / 重试 / 调用日志 |
| License 授权 | ✅ 已完成 | RSA 验签 + MAC 机器绑定 + 90 天试用码（商用闭环） |
| 数据查询契约 / 动态看板 | ✅ 已完成 | 大模型产 QueryContract + 参数化受控执行（不走大模型）+ 对话内动态看板 |
| 代码工作台（/code） | ✅ 已完成 | IDE 风格代码模式：目录树懒加载、CodeMirror 多语言高亮、文件 tab、环境配置分 tab、任务面板改造为工作台 |
| 文档预览与转换 | ✅ 已完成 | `file_to_markdown` 内置工具（Word/Excel/PDF→Markdown）+ Excel 样式化预览 + PDF 渲染 |
| 插件分类 | ✅ 已完成 | 功能 / 皮肤 / 操作 / 自定义四类分组，插件市场按类浏览 |
| 智能体改名助手 | ✅ 已完成 | 内置智能体统一改名为「助手」，对齐用户心智模型 |
| 多媒体工作室 | ✅ 已完成 | 独立 Pro 模式；短剧/口播/图片/音频/视频创作入口，多媒体制作人主智能体 + AI 导演专家，保留原短剧制片台与独立剪辑模式 |
| 游戏工作室 | ✅ 已完成 | 独立 Pro 插件模式；作品驾驶舱、试玩优先编辑器、内嵌游戏制作人、3D 舞台预演、质量证据、封面预告片与发布 |
| 学习 V2 | ✅ 已完成 | 22 科课程、编程 17 个课程包、算法独立学科、全屏单步沉浸学习、代码运行、原理动画与公共图书馆 |
| 移动端应用 | ✅ 已完成 | Capacitor 8 + 原生 SQLite/文件/偏好适配 + 内嵌 Node 后端（六模式双 ABI 正式包与完整调试包两套构建链） |
| 系统分享收件箱 | ✅ 已完成 | 任意 App 可把文字、选中文本和图片分享到言智，进入当前对话草稿；只预填、不自动发送，附件经过类型与大小白名单 |
| Android 手机操作 | ✅ 已完成 | 无障碍观察当前页面并点击、输入、滚动、返回、回桌面和启动 App；敏感页面与支付/登录/验证码目标在原生层拒绝，支持持久化急停与用户恢复 |
| Android 无线调试与后台屏 | ✅ 已完成 | 自行实现 ADB 配对协议（TLS + SPAKE2 + AES-GCM）、mDNS 发现、TLS 公钥固定和 shell UID 验证；通过后由 shell Helper 持有后台虚拟屏，可启动 App 并使用独立无障碍 ref 观察与操作 |
| 多用户与共享服务 | ✅ 已完成 | 组织/角色/权限、共享模型平台、完整桌面版导出网络版 Windows 客户端、局域网共享主机与账号隔离 |
| 效率中心 | ✅ 已完成 | 笔记、计划、任务、日历、账本与个人时间记录；移动端可完成基础记录与查看 |
| 天气与健康提醒 | ✅ 已完成 | 多城市实时天气与未来天气、升降温提醒、连续使用休息提醒、应用消息中心；提醒规则不依赖大模型，也可生成不同提醒文案 |
| 在线体验与推广 | ✅ 已完成 | 推广页、移动端联系页、在线客服/销售助手、3 个普通成员体验账号、快速登录下拉与独立体验空间 |

> 仍存边界：桌面浏览器自动化和电脑操作依赖本机图形环境；部分 Anthropic 兼容网关不支持 `/v1/models`；移动端开放七个模式，开发/工作流/自动化/剪辑等重工作台不在一级模式露出；iOS 构建仍需 macOS/Xcode。

## 核心功能

### 多模式工作台与学习 V2（已实现）
- 桌面端 21 个模式：办公、直播、开发、测试、嵌入式开发、运维、安全、工作流、自动化、剪辑、多媒体工作室、智造设计、数控工作室、电子工坊、带货视频、小说、店铺运营、学习、视觉学习、求职、游戏工作室；模式共享会话、空间和工作目录，切换时保留各自界面状态
- 移动端一级模式为办公、测试、智造设计、小说、学习、视觉学习、求职；重工作台继续留在桌面端
- 形态固定为「工作 / 审查」：工作由大模型推进，审查用于人工核对模型结果；顶栏左右层叠双图标切换，不重建页面或会话；固定角色工作台会锁定本领域助手，避免跨模式串台
- 多媒体工作室提供短剧/漫剧、口播、图片、音频、视频创作入口，由多媒体制作人牵头、AI 导演专家负责分镜与逐镜调度，保留 3D 预演、审片与独立剪辑交付；游戏工作室提供设计驾驶舱、试玩优先编辑器、游戏制作人、质量证据和发布闭环
- 学习模式覆盖 22 科，编程与算法为独立学科；课程总览与沉浸学习分层，进入知识点后一次只显示当前步骤
- Learning V2 提供课程地图、实践/测评、复习、AI 陪练、代码运行、原理动画和公共图书馆；正式学习 UI 约束见 `docs/学习模式设计准则.md`
- 模式可见性由构建档、授权档、用户权限和插件启用状态共同决定

### 测试模式与安全验证（已实现）
- 协议工作台覆盖 HTTP/HTTPS、SSE、WebSocket、TCP、UDP 和自定义分帧协议；支持环境变量、secret 脱敏、确定性断言、批量运行、curl/OpenAPI 导入和原始证据。
- 性能测试内置 HTTP/HTTPS 并发压测，输出 RPS、错误、P50/P95/P99 与错误分布，保存最近 50 次结果并脱敏 URL 凭据。
- 安全与渗透复用安全模式护栏和审计，提供扫描历史、实时阶段、严重度、证据、上次对比、基线抑制、复测和报告。
- 一键渗透验证在测试模式内确认一次即可自动申请一次性授权并开扫，覆盖查询参数 SQLi、反射型 XSS、JWT `alg=none`/篡改/弱密钥、CORS 与开放重定向，无需跳转安全模式。
- 14 类只读暴露模板覆盖 `.git`、`.env`、SVN、SQL 备份、备份包、Source Map、OpenAPI、Actuator、应用配置等；HCL AppScan Standard 作为 Windows 本机可选 CLI 适配器。
- 详细说明见 `docs/测试模式用户手册-2026-12-24.md` 与 `docs/测试模式与CICD增强实施方案-2026-12-24.md`。

### 聊天工作台（已实现）
- 流式对话，Markdown 渲染，代码高亮
- 多会话管理，话题分叉
- 工具调用可视化（入参 / 结果折叠展示）
- 思考链展示、多模态输入
- 右侧统一预览面板：在「文件」与「浏览器」两种模式间切换

### 模型平台配置（已实现，OpenAI / Anthropic 双协议）
- 支持两种协议：`openai`（OpenAI Chat Completions 约定）与 `anthropic`（Anthropic Messages API 约定），在平台配置中选择
- OpenAI：端点 `/v1/chat/completions`，Bearer 鉴权
- Anthropic：端点 `/v1/messages`，使用 `x-api-key` + `anthropic-version` 鉴权；自动完成 system 提取、tool_use / tool_result 转换、tool 输入 JSON 流式拼装
- 模型自动拉取 / 手动添加
- 连通性测试、健康检查

> 注意：「拉取模型」依赖上游实现 /v1/models（Anthropic 官方 API 已支持，走 x-api-key 鉴权）；不支持的兼容网关会返回空，需手动添加模型 ID。

### MCP 服务管理（已实现）
- 三种传输协议：stdio（仅桌面端）/ SSE / Streamable HTTP
- 工具列表预览、连接日志、按会话启用统计

### 工具管理（已实现）
- **内置工具**：`file_read`、`file_write`、`web_search`、`cmd_exec` 等，编译自带
- **自定义工具**：JS 代码沙箱执行，统一 CustomTool 协议，预留 Python / Java 扩展
- **同源商城工具**：连接其他言智节点，只拉取对方的「自定义工具」——内置工具每个节点都有，无需传输；下载后在本地沙箱执行，不依赖远程节点

### Skill 商城（已实现，本地 + 远程）
- 本地 Skill 管理：内置 Skill + 用户自建，Markdown 格式（front-matter + body）
- 远程 Skill 商城：配置 URL + 认证，分页拉取 Skill 列表，一键复制到本地
- 标准化 Skill Marketplace Protocol（分页 / 详情 / 搜索 / 分类接口）

### 智能体与工作流（已实现）
- 两种智能体类型：
  - **harness**：挂载内置 / 自定义 / MCP 工具，由对话循环驱动（默认 AI 助理即此类型）
  - **workflow**：Vue Flow 画布，支持 LLM / 工具 / 条件 / 循环 / 子智能体节点
- 智能体商城：远程浏览并一键复制到本地
- 子智能体调度：`call_agent` 工具委派 harness 子智能体（如内置的 pageAgent），带调用栈防环
- 权限分层：普通成员只能编辑、删除、设计、发布和重置自己创建的非内置智能体；平台内置、默认及他人公开/ACL 授权智能体均为只读
- 显示偏好：平台、共享和自建智能体都可按用户隐藏或恢复显示；隐藏状态保存在服务端并按用户隔离，不影响其他用户

### 官方商城与企业商城（已实现）
- **官方默认商城**：智能体、Skill、工具默认商城由超级管理员维护；普通成员和企业管理员不能直接向官方商城新增内容
- **企业商城治理**：企业管理员可决定本企业是否上架官方默认商城，并可分别创建智能体商城、技能商城和工具商城
- **成员发布与拉取**：普通成员只能推送自己创建的资源到所属企业商城；其他成员从商城拉取后会得到自己的独立本地副本
- **版本记录**：商城条目保存独立快照和版本历史，内容更新自动追加版本，管理员可恢复到旧版本
- **一键恢复副本**：用户修改或删除本地副本不会影响官方/企业商城，需要时可重新拉取，原来源删除后快照仍可恢复
- **显示偏好**：成员可以隐藏单条商城内容或整个商城，隐藏状态按用户隔离，不影响其他成员
- **管理边界**：远程商城源的新增、修改、删除仅开放给企业管理员和超级管理员

### 商城服务端（已实现）
- 本节点可作为商城服务端，暴露标准化 API（握手 / 列表 / 详情 / 搜索 / 分类 / 安装）
- 其他言智节点连接本节点获取工具 / Skill / 智能体
- 内容可见性控制（`is_public` 发布开关）、多种认证方式（none / bearer / api-key）

### 空间 / 工作目录（已实现）
- 选目录 → 自动建空间（Space）；会话归属于空间
- 当前空间目录树（递归、带安全上限）注入 system prompt，让大模型用对路径
- 旧会话无空间时降级为「未归类」，使用全局工作目录兜底

### 文件分类与预览（已实现）
- 每个会话的文件分三类：**上传**（用户上传）/ **中间**（大模型中间产物）/ **交付**（最终交付）
- 右侧预览面板内联预览图片 / Markdown / 代码，替代旧弹窗
- 文件面板默认折叠为分类列表，点击文件展开预览
- 办公工作台文件树提供「从模板新建」：内置通知、请示、报告、合同、会议纪要、报销、预算、销售、项目、考勤、汇报与培训等 17 套 Word / Excel / PPT 模板；服务端校验字段并渲染真实 Office 文件，重名不覆盖
- AI 可通过 `office_template_list` / `office_template_render` / `office_template_save` 发现模板、生成文件并把高质量结果沉淀到工作区 `.office-templates`，没有合适模板时继续自由生成

### 内置浏览器 + pageAgent（已实现）
- 桌面端「预览面板」打开网页走 **Electron 原生 BrowserView**（应用自带 Chromium，无需额外下载）
- 服务端另用 **Playwright 无头 Chromium** 执行浏览器自动化 / `web_search` 抓取（该 Chromium 为独立二进制，需 `npx playwright install chromium`）
- pageAgent 为内置 harness 子智能体，默认 AI 助理经 `call_agent` 挂载并委派浏览器任务
- 右侧预览面板「浏览器」模式显示操作步骤日志，可聚焦 / 打开浏览器窗口
- **执行面直连化（桌面端）**：桌面端由**服务端经 loopback 本地端点直连主进程**驱动浏览器，不再依赖渲染层存活与 SSE 订阅 —— 窗口关掉 / 页面刷新 / 路由切走时浏览器工具仍可继续执行；端点仅绑 `127.0.0.1` + 每启动随机令牌 + action 白名单，会话与标签页锚定下沉主进程。灰度开关 `YZ_BROWSER_BRIDGE = off | shadow | on | strict`，当前默认 `on`，并按构建档裁剪执行模块。
- 运行前提：服务端需本机有显示环境（本地开发 / 桌面天然满足）

### 子智能体与记忆（已实现）
- 子智能体注册、同步调用、后台并行任务、并发上限与中止级联
- 五维记忆：**用户画像** / **每日记忆** / **会话记忆** / **智能体记忆** / **空间记忆**；对话中自动抽取、对话前按需注入
- 短期记忆滑动窗口 + 长期记忆向量检索（sqlite-vec）
- 上下文自动压缩

### 知识库（已实现，含语义检索）
- 创建 / 编辑 / 删除知识库，添加文档自动切分并建立分片
- 语义检索可使用全局 embedding 模型或 **bge-small-zh**；模型缺失时自动降级为关键词检索
- **一套数据库 + 共享级别**：知识库统一存服务端一套 DB；不登录（guest）自动以访客身份访问，托管 public 库；登录用户可建 private / public 共享（跨用户可见）。旧本地库方案已废弃。
- 内置「应用使用说明」按功能拆分文档并带版本标记，升级后可自动刷新；应用使用知识、五维记忆和知识库命中片段都会在对话前按需注入

### 四机制融合（已实现）
- **Skill 出向分发**：在本地技能商城把母版复制到 Claude Code、Codex、Cursor 项目规则或 `AGENTS.md`。总开关与目标目录均需显式授权；逐文件保存 SHA-256，内容一致时幂等跳过，磁盘被手改时标冲突且不覆盖；撤销只删除仍由言智写入的文件。该能力仅在本机或绑定的文件系统设备执行，托管网络版禁用。
- **资讯自定义源与日报**：完整桌面可管理自定义 RSS / Atom 源；地址强制 HTTPS 并做 DNS 私网预检、逐跳重定向复检。日报按关键词、源权重、跨源热度、负面信号和时效衰减给出可解释分数，输出「与我相关 / 多源热议 / 需要留意」三区；不新增服务端定时器，由用户自建自动化任务调用生成接口。
- **说话即成稿**：语音识别先同步写入输入框，再由用户默认关闭的成稿功能整理成工作消息、书面段落、邮件正文或任务描述。润色不新增事实、不改专有名词和数字；用户若在结果返回前修改了该段，系统放弃替换并保留原文。
- **决策考古与笔记 MCP**：会议收口结果按用户同步到跨会议投影索引，可在笔记页桌面侧栏和移动端入口检索决议、行动项与未决问题并查看话题演化链。内置只读工具 `notes_search`、`meeting_review_get`、`meeting_items_search` 同时服务内部智能体与经 access key 授权的外部 MCP 客户端，缺少用户身份时失败关闭。

### 消息中心与节点互聊（已实现）
- 统一聊天中心：应用内助手会话 / 言智节点互聊（Peers）/ IM 渠道消息聚合
- 节点互聊：与互联言智客户端对发消息，可远程调用对方工具 / Skill / 智能体
- 右栏结果区 + 多 tab 预览（文件 / 网站 / Git），预览标签显示真实文件名 / 网站名

### IM 集成（代码就绪，待真实联调）
- **飞书**：自建应用事件回调，收消息 → 建/复会话跑任务 → 结果自动回发（单聊 open_id / 群聊 chat_id）
- **企业微信**：自写 AES-256-CBC 解密 + XML 解析 + 签名校验（零额外依赖），支持加密 / 明文两种回调模式
- **个人微信**：ClawBot 扫码通道（依赖外部 CLI，接口确认后闭环）
- 运行前提：开放平台账号 + 回调公网可达（内网需穿透）

### 对话模式开关（已实现）
- 输入框「+」菜单：**深度思考**（提示词层强化推理）/ **计划**（task_plan 先出计划再执行）/ **仅回答**（后端清空工具列表，禁一切工具调用）
- 前后端 `modeFlags` 透传，模式指令由后端统一追加（前端/后端组装两条路径都生效）

### 聊天接口工具化（已实现）
- 模型 / MCP / 自定义工具 / Skill / 智能体 / 商城 / 会话等管理操作注册为 LLM 可调用的工具函数
- 用户通过自然语言即可完成模型配置、工具管理、Skill 安装、智能体创建

## 三端差异化

| 能力 | 桌面（Electron） | Web（PWA） | 移动（Capacitor） |
|------|--------------|-----------|------------------|
| 本地数据存储 | SQLite (原生) | IndexedDB (Dexie) | SQLite (原生插件) |
| MCP stdio 子进程 | 完整支持 | 仅远程 SSE/HTTP | 仅远程 SSE/HTTP |
| 文件系统访问 | 完整 | File System API | 受限目录 |
| Skill 本地目录 | 文件系统 | IndexedDB 虚拟 FS | 应用沙箱目录 |
| 系统托盘/通知 | 支持 | 不支持 | 支持 |
| 离线可用 | 支持 | 需 PWA 安装 | 支持 |
| 自动更新 | electron-updater | Service Worker | 应用商店 |
| 内置浏览器自动化 | 支持 | 需本机服务端 | 不支持 |
| 一级工作模式 | 十一项模式 + 插件模式 | 按 Web 能力开放 | 办公 / 智造设计 / 小说 / 学习 / 视觉学习 / 求职 |
| 学习沉浸台 | 支持 | 支持 | 支持 |

## 快速开始

```bash
# 安装依赖
pnpm install

# 启动后端服务（Express，默认 http://localhost:3001）
pnpm dev

# 启动 Web 端（Vite 开发端口 http://localhost:5173）
pnpm dev:web

# 启动桌面端（Electron dev，前端 Vite 端口 1420，/api 代理到 dev 后端 3002）
pnpm dev:desktop

# 启动移动端（需 Xcode / Android Studio）
pnpm dev:mobile
```

> 端口约定：安装版后端固定 `3001`，dev 后端固定 `3002`；桌面前端 `1420`、Web 前端 `5173`。开发版与安装版默认使用独立数据目录，可并行运行。

### 企业工作台与工作节点

- 管理端入口：`/admin/enterprise`
- 成员入口：`/team`
- 工作节点 Agent：管理端创建一个节点后，在节点机器设置 `YZ_RUNTIME_SERVER`、`YZ_RUNTIME_TOKEN`，然后运行：

```bash
pnpm --filter @yan-zhi/server enterprise:node
```

节点 Agent 会注册上线、拉取命令/云工作区任务，并实时回传 stdout/stderr、结果和产物。

## 打包

```bash
# 桌面端（生成 .exe 安装包，需 MSVC Build Tools + electron-builder）
# 所有桌面端产物统一输出到根目录 dist-release/desktop/<档>/<版本>/，靠目录与 artifactName 区分版本档
#
# ★ 版本档（能力分级）：lite / basic / pro，决定这个包能开哪些模式。
#   打包脚本内部会先跑 set-edition.cjs 写 apps/desktop/edition.json，
#   再注入 YZ_ARTIFACT_SUFFIX 决定产物名后缀 —— 三档共用同一份 yml。
pnpm --filter @yan-zhi/desktop electron:build:basic   # 基础版（默认）
#   产物：dist-release/desktop/basic/<version>/yan-zhi-Setup-<version>-<arch>-basic.exe
pnpm --filter @yan-zhi/desktop electron:build:lite    # 阉割版
#   产物：dist-release/desktop/lite/<version>/yan-zhi-Setup-<version>-<arch>-lite.exe
pnpm --filter @yan-zhi/desktop electron:build:pro     # 高级版（全量）
#   产物：dist-release/desktop/pro/<version>/yan-zhi-Setup-<version>-<arch>-pro.exe
pnpm build:desktop                                    # 等价 electron:build:basic

# macOS 版（electron-builder.mac.yml，需在 macOS 上构建）
pnpm --filter @yan-zhi/desktop electron:build:mac
#   产物：dist-release/desktop/basic/<version>/yan-zhi-<version>-<arch>-mac-basic.dmg / .zip

# 构建步骤（桌面端共用）：先 server build → vite build → prepare-server-runtime（打平后端依赖）
#                       → set-edition（写版本档）→ electron-builder

# 移动端 Android 正式发行（六模式、逐 ABI 分包，配置见 build/mobile.catalog.json）
pnpm package:android
#   产物：dist-release/android/<version>/yan-zhi-<version>-arm64-v8a.apk
#         dist-release/android/<version>/yan-zhi-<version>-armeabi-v7a.apk
#   两个包均使用固定 keystore 的 assembleRelease，非 debug 包；
#   签名、家庭电脑迁移和上架备案见 docs/安卓正式签名与上架备案操作手册.md

# 移动端 iOS（需 macOS + Xcode）
pnpm build:mobile:ios

# Web 端
pnpm build:web
```

### 桌面端打包前提

- **MSVC Build Tools**（含 C++ 构建工具）：`apps/desktop` 依赖 `better-sqlite3` 等原生模块，`electron-rebuild` 需要 C++ 编译环境
- 受限网络下 `electron-builder` 下载 Electron 二进制与 NSIS 打包器可能失败，需配置国内镜像（如 `ELECTRON_MIRROR` / npmmirror）
- 安装程序会自动处理 WebView2 / VC++ 运行库（若无）

### 版本档（能力分级）

三档由 `apps/desktop/edition.json`（打包期由 `scripts/set-edition.cjs` 生成）区分，控制**模式可见性**：

| 版本档 | 命令 | 放行的模式 | 开箱默认授权码 |
|--------|------|-----------|---------------|
| 阉割版 `lite` | `electron:build:lite` | 仅办公 | lite 码（**90 天**） |
| 基础版 `basic` | `electron:build:basic` | 办公 · 工作流 · 开发 · 自动化 | basic 码（**90 天**） |
| 高级版 `pro` | `electron:build:pro` | 全部 21 项模式 | **basic 码**（需 pro 码解锁全量） |

> - **实际放行 = 构建档 ∩ 授权档**：阉割版即使拿到 pro 码也只有办公模式；高级版拿 basic 码只有四个基础模式。
> - 本地个人版、本地企业版安装包由 `scripts/package-desktop-local.cjs` 固定为完整桌面构建并默认携带 pro 授权；通用高级版构建仍遵循上表。
> - 授权码档位由签发时勾选（`gen-license.mjs --edition` / `license-manager.html` 的「版本」单选组）。
> - **存量老码无 `edition` 字段 → 按高级版处理**，保证已发出的码不掉权限。
> - **预置码为 90 天试用口径、不绑机器**（绑了会让所有用户的包开箱即失效）。
>   到期后需重新签发替换 `apps/server/src/license.ts` 的 `DEFAULT_LICENSE_BY_EDITION`。
>   时长口径由 `test/license-edition.test.ts` 的守门用例钉住（85~95 天），改错会立刻变红。
> - **网络版安全边界**：所有 Web 普通成员都可使用受管图片/OCR、文件上传与 Word/Excel/PPT/PDF 转 Markdown、表格/数据分析（`python_exec` 走 bwrap 无网络沙箱）和受控生图；这些能力只落当前用户的 `hosted-workspaces/<userId>`。任意宿主机 `server_host_exec` / `cmd_exec`、运行时插件代码、跨租户路径仍禁止；依赖用户电脑的工程、媒体、浏览器任务需绑定在线客户端。Web 运维的 SSH / Docker / 数据库 / SFTP 是独立远程连接能力，不等同于宿主机执行。
>
> **打包不含后端源码**：`extraResources` 刻意不打包 `../server/src`。
> 生产模式只运行 `server/dist/...` 的编译产物 —— 源码随包等于把 `license.ts` 的验签逻辑
> 明文交给客户，改一行即可绕过授权。

### 模型版本（与上表无关）

> ⚠️ 下表的 full / lite 指**是否内嵌本地 qwen 模型**，与上面的能力档位无关，两者曾是同名但语义不同的维度。

| 版本 | 配置 | 内嵌模型 | 典型体积 |
|------|------|---------|---------|
| 完整版（full） | `electron-builder.full.yml` | qwen 对话模型 + bge 向量模型（整个 `server/models`） | 约 1GB+ |
| 精简版（lite） | `electron-builder.lite.yml` | 仅 bge 向量模型（排除 qwen，约 26MB） | 约 200MB |

> - **精简版也内嵌 bge 向量模型**：语义检索（知识库/记忆）开箱即用，无需联网下载；两者差异主要在不带 1.1GB 的 qwen 本地对话模型。
> - 精简版不含 qwen，本地对话默认不可用，需通过模型平台配置外部 LLM（OpenAI / Anthropic 兼容网关）。

### 内置 Python 运行时

桌面端打包时由 `scripts/build-python-runtime.mjs` 拉取 **python-build-standalone**（各平台预编译独立 Python），随包分发到 `resources/python/`，离线可用。随包还附带 `resources/python-tools/`（doyz 文档处理 / 网安工具 / PDF 预览脚本 + 预烤 site-packages）。受限网络下可通过仓库 Secrets `YZ_PYTHON_STANDALONE_MIRROR` / `YZ_PIP_INDEX_URL` 覆盖下载源。

### 内置模型（qwen / bge）与国内下载

模型文件被 `.gitignore` 排除（`apps/server/models/`、`*.gguf`），不随仓库分发。构建或开发前需先补齐：

```bash
# 下载全部内置模型（qwen 对话 + bge 向量）
pnpm --filter @yan-zhi/server download:models
# 只下载向量模型（轻量版/仅需语义检索时）
pnpm --filter @yan-zhi/server download:models --embedding
# 只下载对话模型
pnpm --filter @yan-zhi/server download:models --llm
```

下载源：国内魔搭（ModelScope）直链优先、hf-mirror 兜底，源逐个尝试直到成功，断点续传。
- `qwen2.5-1.5b-instruct-q4_k_m.gguf`（1.1GB）— 本地对话模型
- `bge-small-zh-v1.5-q8_0.gguf`（26MB）— 中文语义向量模型（知识库/记忆检索）

GitHub Actions（`.github/workflows/build-desktop.yml`）在 push 到 `master` / `dev0.1` 或手动触发时，分别于 macOS 和 Windows runner 上构建**轻量版**安装包（.dmg / .exe），产物上传为 artifact。CI 不跑完整版（体积大、内嵌模型），完整版需本地手动 `pnpm build:desktop:full` 触发。另有 `.github/workflows/ci.yml` 在 PR 和 push 时跑 typecheck / lint / test 做质量卡关。

## 数据存储

**分层**：对话、笔记、配置、本地文件按端本地存储；**知识库等可共享数据统一存内置服务端一套 DB**（guest/登录都走服务端，`public/private` 决定可见性）。

| 端 | 存储方式 |
|----|---------|
| 桌面端 | Electron + better-sqlite3（本地会话/配置/文件）+ 内置 server（`apps/server/data.db`，知识库等共享数据） |
| 移动端 | Capacitor SQLite（本地会话/配置）+ 服务端（共享数据） |
| Web 端 | 浏览器 IndexedDB（Dexie，本地会话/配置）+ 服务端（共享数据） |
| 后端   | better-sqlite3（`apps/server/data.db`）：user / platform / 知识库(含 public/private) / 记忆 等 |

**敏感值加密**：桌面端 keyring（`userData/keyring.json`）里的授权码与平台 API Key 用 Electron `safeStorage` 加密后落盘（底层 Windows DPAPI / macOS Keychain / Linux libsecret），密钥绑当前用户账户 —— 复制该文件到其他机器或账户解不开。加解密纯逻辑在 `apps/desktop/keyring-crypto.cjs`（单测：`pnpm --filter @yan-zhi/desktop test`）。界面偏好（主题、工作目录等）保持明文，便于人工排查。

## 授权体系

**RSA-2048 签名授权码，应用侧只验签、无签发能力**：

| 侧 | 位置 | 说明 |
|----|------|------|
| 验签（应用内） | `apps/server/src/license.ts` + `license-public-key.pem` | 只有 `crypto.createVerify`，**全仓库无 `createSign`**（除签发脚本） |
| 门禁 | `apps/server/src/license-guard.ts` | 校验 `x-license` 头；**默认关闭**，`YZ_LICENSE_GUARD=1` 开启（局域网/多用户部署用） |
| 绑定 | `machineId`（主板 UUID 哈希）优先，`mac` 兜底 | 抗网卡变动；两者都空 = 不限机器。老码不失效 |
| 签发（**不入库**） | `scripts/gen-license.mjs` + `license-private-key.pem` | 私钥与签发工具仅存在于签发者本机，见 `.gitignore` |

> ⚠️ 签发侧（私钥 + 生成工具）**不随仓库分发**，也不打进任何安装包。换机器签发需手工搬私钥，切勿复制到构建机。

签发授权码（在持有私钥的机器上执行，工具不在库中，需手工放置）：

```bash
node scripts/gen-license.mjs --days 30                                    # 30 天有效、不限机器（默认基础版）
node scripts/gen-license.mjs --days 365 --machine-id <授权页「机器标识」>   # 绑定机器（推荐）
node scripts/gen-license.mjs --forever --edition pro                      # 永不过期 + 高级版
```

**`--edition` 勾选版本档**（默认 `basic`）：

| 取值 | 放行的模式 |
|------|-----------|
| `lite` | 仅办公 |
| `basic` | 办公 · 工作流 · 开发 · 自动化 |
| `pro` | 全部 21 项模式：办公 · 直播 · 工作流 · 开发 · 测试 · 嵌入式开发 · 自动化 · 剪辑 · 多媒体工作室 · 智造设计 · 数控工作室 · 电子工坊 · 带货视频 · 小说 · 运维 · 安全 · 店铺运营 · 学习 · 视觉学习 · 求职 · 游戏工作室 |

> 浏览器版签发工具 `scripts/license-manager.html` 有对应的「版本」单选组，并会在解析授权码时展示档位（无该字段的老码显示「按高级版处理」）。

`--machine-id` 与 `--mac` 二选一：前者按机器标识绑定（抗网卡变动），后者是给已发出的老客户端补码用的旧口径。机器标识从应用的授权页直接复制。

## 文档导航

- 设计与任务规划：`docs/design.md`、`docs/tasks.md`
- 产品使用手册：`docs/言智使用手册.md`（推广站同步入口 https://vigorduovex.xyz/promo/manual.html ）
- 推广与在线体验：https://vigorduovex.xyz/promo/
- 权限与远程执行安全审计：`docs/权限与远程执行安全审计报告-2026-12-18.md`
- 四机制实现记录：`四机制融合实现方案-2026-12-28.md`
- 四项目调研与优先级：`四项目融入方案-PromptHub-Chatterfly-Horizon-Anarlog-2026-12-28.md`
- 最近功能总览：`docs/近期功能变化总结-2026-12-02.md`
- 方案与修复文档：`docs/` 下按主题组织（浏览器重构 / **浏览器执行面直连化** / 皮肤与运维插件 / 数据源收敛 / 桌面端自动更新 / 移动端内嵌后端 等）
- 变更管理：遵循 `openspec/` 的 OpenSpec 流程（`openspec/changes/` 下按变更组织 spec）
- 近期更新与风险分析：`项目近期更新与风险分析.md`（随版本快照更新）
- 变更日志：`CHANGELOG.md`
- 发版与版本号规范：`docs/发布与版本规范.md`

## 项目重命名指南

修改项目名称时，需要改动以下文件：

### 桌面端 (Electron) — 影响 EXE / 安装包名称

| 文件 | 字段 | 说明 |
|------|------|------|
| `apps/desktop/electron-builder.full.yml` | `productName` | **决定 EXE 文件名和 NSIS 安装包名称**（完整版） |
| `apps/desktop/electron-builder.lite.yml` | `productName` | 决定 EXE / 安装包名称（精简版） |
| `apps/desktop/electron-builder.*.yml` | `appId` | 应用唯一标识，建议同步修改 |
| `apps/desktop/main.cjs` | `BrowserWindow title` | 窗口标题栏文字 |
| `apps/desktop/index.html` | `<title>` | 浏览器标签页标题 |

### Web 端

| 文件 | 字段 | 说明 |
|------|------|------|
| `apps/web/index.html` | `<title>` | 浏览器标签页标题 |
| `apps/web/public/manifest.json` | `name` / `short_name` | PWA 应用名称 |
| `apps/web/public/manifest.json` | `description` | PWA 描述 |

### 移动端 (Capacitor)

| 文件 | 字段 | 说明 |
|------|------|------|
| `apps/mobile/capacitor.config.ts` | `appName` | **移动端 App 安装后的显示名称** |
| `apps/mobile/capacitor.config.ts` | `appId` | App 唯一标识（如 `com.xxx.mobile`） |
| `apps/mobile/index.html` | `<title>` | WebView 页面标题 |

### 根目录（可选）

| 文件 | 字段 | 说明 |
|------|------|------|
| `package.json` | `name` / `description` | 项目根 npm 包信息 |

## 许可证

本项目**不是开源软件**，采用自定义 **YAN-ZHI 商业授权协议**（见根目录 `LICENSE`）。

- **任何使用（含个人学习、研究、评测、非商业用途）均须事先取得版权人 yhfysun 的书面商业授权并支付许可费用**，未授权不得使用、复制、修改、分发或用于任何目的。
- 商业授权通过授权码（License Key）/ 授权文件授予，与内置的 lite / basic / pro 版本档激活体系配合使用，详见上文「授权体系」一节。
- 第三方依赖、模型、字体、图标和素材可能分别采用自己的许可证；第三方许可证不改变本应用的专有商业授权边界。
- 需要商业授权请联系：yhfysun（仓库 https://github.com/yhfysun/yan-zhi ）。
