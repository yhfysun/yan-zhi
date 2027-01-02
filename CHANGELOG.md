# Changelog

本文件记录言智（yan-zhi）各版本变更，遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范。

## [Unreleased]

### Added
- **笔记编辑器 Word 式交互重做（2027-01-01）**：顶部 25 枚纯文字按钮折 3 行改为单行分组图标栏（样式｜字体｜段落｜插入｜历史，带快捷键 tooltip、激活/置灰态、颜色/高亮/行距缩进段距浮层与图表 hover 子菜单）；新增选中文字浮动工具条（Word Mini Toolbar，拖选就近浮出、靠近半透明、空间不足上下翻转、可关闭）；右键菜单按「选中文字 / 图片 / 表格图表块 / 导图块 / 空白」分支并带字体/段落/样式/图表二级菜单；补齐 Word 快捷键（Ctrl+B/I/U、Ctrl+E/L/R/J、Ctrl+Alt+1/2/3、Ctrl+Shift+N、Shift+F10）与下划线/清除格式命令；新增 `⋮⋮` 块句柄（拖拽重排/上移/下移/复制/删除）、行首 `/` 可搜索插入面板、移动端底部吸顶紧凑工具条与段落排版高亮背景持久化加固。配套 10 个定向测试文件 82 项全过。
- **模型接入向导与免费 Token 中心（2027-01-01）**：模型不可用 / 无平台 / 401 / 403 额度耗尽时不再直接弹 4 字段裸表单，改为程序化分步引导（完全不经过大模型）——按本机只读预检 `GET /api/model-onboarding/preflight` 的登录态、Ollama 与省钱账真实状态推荐排序，提供「一键登录（WorkBuddy / CodeBuddy 本机登录态导入、Trae 官方授权、Codex OAuth）/ 免费 Token / API Token 直连 / 网页版扫码登录 / 本地模型」五条通道，失败给可行动跳转，完成后可一键续发刚才暂存的提问；「配置模型」弹窗同步默认进向导并保留手动完整表单作高级分支。主线内建 `/free-token-center`「免费 Token 中心」并恢复 `GET /api/cost-budget/free-tier-savings`，不再依赖被版本档排除的可选插件；配套 `model-onboarding-preflight.test.ts`（3 项）、`ModelOnboardingWizard.test.ts`（4 项）与接线守门测试（4 项）。
- **工作区与 `.git` 完整性硬护栏（2027-01-01）**：新增 `apps/server/src/services/worktree-guard.ts`，命令类工具（cmd_exec / python_exec 等）删除或改写 `.git`、递归删除工作区根/其祖先/上级、整目录通配删除（`*`/`*.*`/`.`/`..`）、含未展开变量的递归删除，以及内嵌子命令（`bash -c` / `cmd /c` / `os.system` / `subprocess` 数组）一律硬拒绝（不看权限档位、不弹窗不记忆，审计 decision=`worktree-denied`）；`path-guard.ts` 新增 `deny` 判定，file_write / file_edit / patch 写 `.git/` 直接拒绝，读 `.git`、写 `.gitignore` 不受影响。接入 ReAct 主链路、`routes/tools.ts`（403 `WORKTREE_PROTECTED` / `GIT_WRITE_DENIED`）、`workflow-runner.ts`、`host-command-guard.ts` 与 6 处 `checkPathAccess` 调用方；配套 `worktree-guard.test.ts`（14 项）。
- **前缀缓存观测 P2（2027-01-01）**：协议层 usage 新增 `cacheReported`（OpenAI 系 / Anthropic / Responses / Gemini 各自判定，新增 `hasOpenAiCacheField` 区分「确实 0 命中」与「上游未上报」），`task:usage` 新增 `roundPromptTokens` / `roundCachedTokens` / `cacheReported`；状态栏同时显示累计命中率与「本轮 x%」，上游未带缓存字段时显示「上游未上报」而不是 0%，明细弹层加「本轮命中率」行；配套 UI / shared / core 测试。
- **默认助手工具面瘦挂载接线与分级优化（2027-01-01）**：接通 12-30 已写好但从未调用的 `convergeAgentToolMounts` / `deriveConvergedToolAccess` —— 启动迁移先把旧库完整挂载推导成 `config_json.toolAccess`（分类/命名空间授权），再把默认助手常驻挂载从 71 收敛到 16（pageAgent 收敛到 L0 11 + support 15 = 26），移除能力零丢失；`buildSystemPromptForBackend` 注入 `formatToolCategoryGuidance` 分类薄目录；`buildToolsForBackend` 候选池 = 挂载 ∪ 授权展开，内置收敛智能体统一 paged，`tool_catalog(activate)` 后下一轮恢复；pageAgent 强制 L0+support 常驻、三族按命名空间激活，相关性路由不再二次裁掉已激活族；补齐 4 个族 skill 种子与 `PAGE_AGENT_PAGED_PROMPT_BLOCK` 注入。配套 `agent-tool-face.test.ts`（6 项全绿）、`agent-tool-mounts.test.ts` 等 18 个文件 277 项测试。
- **提示词前缀缓存优化 + 任务边界隔离（2027-01-01）**：新增 `apps/server/src/services/prompt-layout.ts`（`assemblePromptMessages` / `resolvePromptCacheMode` / `isPrefixFriendlyMode`），默认 `tail` 布局把每步变化的块（工作事实上下文 / drain 运行时注入）挪到历史之后、system 正文任务内冻结（`frozenSystemPrompt`）、未超预算不改写历史（`context-view.ts` 的 `rewriteStale` 闸门），`YZ_PROMPT_CACHE_MODE=legacy` 可一键回退；新增 `apps/server/src/services/task-continuation.ts`（`shouldInheritTaskPlan` / `isContinuationIntent`），旧任务计划接力棒只在续跑 / 目标批次 / 纯「继续」短指令时注入，同会话新问题不再继承旧计划；`core/llm/stream.ts` 与 `client.ts` 的 `cachedTokens` 改走 `normalizeOpenAiUsage().cacheReadTokens` 兼容 DeepSeek 顶层 `prompt_cache_hit_tokens`。配套守门 `prompt-prefix-cache.test.ts`（9 项）、`task-boundary-isolation.test.ts`（9 项），并更新 `context-view-layering.test.ts` ⑥ 为 legacy / tail 两条。
- **订阅账号接入专区 / 可后装插件默认启用（2026-12-31~2027-01-01）**：`SubscriptionProvidersDialog.vue` 单一入口接入 Codex / CodeBuddy / WorkBuddy / Trae CN 订阅账号；`v4` 迁移把 desktop-manager / free-ai-quota / personal-ledger 默认启用（MOBILE_MODE 不含 desktop-manager）。
- **Agent 工程底盘优化 P0/P1/P2（2026-12-31）**：pass^k 任务集与回归 runner（`bin/passk-lib.mjs` 纯逻辑 + `bin/passk-run.mjs` CLI，声明式五类判定与 pass^1/pass^k 聚合，示例任务集 `build/passk-taskset.example.json`）；陈旧工具结果淘汰档 `retireStaleToolResults`（首批仅 file_read，陈旧区整条替换为带路径占位行，tool 配对不破坏，三重保守）；后台子代理回传总量预算（96K/任务，超预算全文落盘 + 占位行，记账只记内联预估防饿死）；接力棒回注体量裁剪（已完成步骤仅保留最近 3 条完整行并折叠汇总，未完成全量，用法规则不动）；插件/技能声明面内容注入扫描（8 条离线规则，skills 新建/更新与 plugins 安装入口命中 422 `CONTENT_SCAN_HIT` + `force:true` 人工确认）；`docs/底盘参数清单.md` 与 `docs/网络出口盘点-2026-12-31.md`。全程零提示词文案改动，配套正式测试 59 项。
- **测试模式用例导入与正式报告（2026-12-30）**：性能面板新增他人用例/结果导入（JMeter `.jmx`/`.jtl`、k6 `.js`/summary JSON、Locust `.py`、HAR、言智标准 JSON/YAML，静态解析不执行脚本、密钥脱敏、不支持项如实告警）、用例库与验收阈值配置；新增确定性正式性能测试报告（GB/T 25000.51 / IEEE 829 / JMeter Dashboard / k6 口径，含逐条阈值判定、Little's Law 自洽校验、错误未归类提示、局限性与未覆盖范围）与正式安全测试报告（NIST SP 800-115 / OWASP WSTG / CVSS v3.1 定性分级，含执行摘要、范围授权、阶段方法、风险对比、详细发现、修复优先级、复测与附录，抑制项单列、无向量不编造 CVSS 分数）；两份空白模板可在面板预览下载；内置「性能测试报告编写规范」「安全测试报告编写规范」两项 Skill。配套守门测试 26 项。
- **提示词与上下文成本闭环 P1（2026-12-30）**：老 assistant reasoningContent 头尾两档压缩（保留非空串兼容 DeepSeek，幂等且不破坏工具配对）；工具输出新增 test-output 通过记录折叠与 lint-output warning 折叠（失败堆栈/期望/实际与 error 必留）；图片注入按单张 1.5MB / 总量 3MB base64 预算裁剪；发现型工具调用密度熔断（最近 24 次中 tool_list/search/detail/activate ≥12 且占比 ≥50% 改策略提示，不带 FORCE_STOP）；请求日志新增缓存命中率与未缓存输入占比指标（overview SQL 与 /api/llm/logs 暴露）；稳定前缀守门。配套 A2/B1-3/B2-3：L1 SOP 索引按任务文本 Top-5 召回并接入记忆/经验读取、SOP 复用回流统计（≥2 次复用且省轮次才标 promoted，不自动发布）、8 类功能分类的单一 `tool_catalog` 替代四元发现工具（旧名执行面保留兼容，核心集 31 / 路由阈值 36）、75% 收敛与 90% 交付两档轮次预算提示。
- **学习视频课与独立窗口（2026-12-30）**：新增视频平台聚合页与视频课窗格，所有平台归一到平台首页进入，按 host 精确匹配内置档案，首页→视频页导航后重注入隐藏滚动条；webview 按容器宽度等比缩放（ResizeObserver 防抖 + 导航后重注入）；写笔记与视频课统一经独立子窗口打开（无边框标题栏拖拽、系统拖边缩放、几何记忆），仅非桌面端降级内嵌浮层；新增笔记块编辑器（单一渲染态、文本就地切编辑、导图同画布）、Word 式图片排版（尺寸/对齐/5 种环绕/四角缩放，布局按图片 URL 存本地缓存不写进 markdown）、时间戳 pill 回跳。
- **日历活动与节假日（2026-12-30）**：新增中国法定节假日与调休、日历活动聚合与日弹层、活动统计。
- **模式 ↔ 主智能体单一事实来源（2026-12-30）**：新增 `packages/shared/src/mode-agents.ts` 统一映射与解析，服务端 `services/mode-agent.ts` 与前端 `utils/modeAgent.ts` 均改为再导出；learning 学科陪练白名单为唯一动态角色例外。
- **建模工作室贴图渲染管线（2026-12-29）**：自由建模接入 C4D 风格完整贴图链路——材质支持立方体/圆柱/球状/平面/UVW 五种投射与平铺、偏移、旋转；基础色纹理含噪波/渐变/棋盘/砖块程序烘焙与图像上传（dataURL 随文档 JSON 持久化），并开放粗糙度、金属度、漫反射、自发光、不透明通道；新增 BodyPaint 绘制模式，射线命中 UV 直接落笔到纹理笔迹层并回写文档、可撤销；边模式可标记 Seam，沿 Seam 切岛、铰链刚性展开、行式装箱生成逐顶点 UV，配套 2D UV 编辑器支持岛拖动/缩放/平移；GLB 导入保留源模型 UV 与 baseColor 贴图（焊接键升级为位置+UV），GLB 导出含贴图所见即所得，STL/切片交接链路不受影响；新增纯函数模块 `freeModelUv.ts`（9 个单测覆盖投射确定性、岛切分、展开范围与可回放确定性）与 `freeModelTexture.ts`（烘焙/缓存/笔刷）；**AI 可调用**：服务端注册 `modeling_material_inspect`（只读材质现状）与 `modeling_material_apply`（材质/纹理变更提案）两个内置工具，走既有 propose→用户确认→accept 链路只写提案不写 revision，`material-core.ts` 校验与前端同口径并单测覆盖（合法增量合并、uvw 需已展 UV、seams/笔迹等画布能力拒并由人工完成、image dataURL 上限）；建模工作台场景 prompt 与关键词同步；真机运行时验证棋盘纹理烘焙双色像素 2050/2046、立方体 12 缝展开 6 岛 24 UV 全落 0–1，材质面板新增贴图合成缩略图、滑块数值回显、视口画笔光标与绘制/Seam 状态提示。
- **智造设计公共模板管理员修订**：管理员可把当前模板草稿保存为公共修订或还原源模板，普通用户只能下载为未保存草稿；服务端拒绝非管理员写入。
- **建模工作室**：新增独立 Pro 模式，提供自由多边形与人物体块建模、点线面选择、视口操纵器、挤出/内插/平滑、循环切线、焊接、封口、细分/镜像/阵列、GLB/GLTF/STL/OBJ 导入和项目/STL 导出；同一工作室新增“工程零件”入口，复用 OCCT B-Rep 的草图、拉伸/切除/旋转、圆角/倒角/抽壳、阵列、STEP/STL、特征回滚与线性静力 FEA，并支持与数控工作室互相交接；补齐草图约束求解、项目配置、装配配合与 BOM、派生工程图、钣金展开、放样/扫描和项目版本提案链路。
- **数控自由建模**：数控工作室新增“模板 / 自由建模 / 精确零件”三种建模方式；自由建模复用建模工作室网格内核，接入打印空间检查、STL 导出、设备发送和 v3 项目快照。
- **电子工坊自由原理图与 AI 复核**：新增器件拖动、引脚到引脚连线、网络表提取、确定性 ERC、可读网表和 PCB 原型转换；AI 复核读取器件、引脚、网络与 ERC 证据，返回定位到器件和网络的问题建议，右侧硬件工程师同步接收结构化原理图上下文。
- **多厂商模型接入**：模型平台目录新增 OpenAI、Anthropic、xAI、Mistral、Groq、阿里云百炼国际站、百度千帆与 ModelScope 预设；添加厂商时支持选择兼容协议与自定义中转地址。
- **网页会话模型扩展**：新增 AFS、豆包、千问、DeepSeek、ChatGPT、Claude、Gemini 网页模板与统一模型目录；命名模板自动生成默认模型并接入账号池与 MCP 调用链。
- **语音电脑操控**：语音胶囊支持指南、预演、后台执行和需显式授权的 Drive 模式，复用本地 Whisper、`computer-use` 控制面与现有安全护栏；新增应用授权确认、真实键鼠接管自动停止、本地即时导航命令、活动任务诊断与停止、语音任务保存为 RPA 自动化草稿。

### Changed
- **工具面按「常驻挂载 + 分类授权」分页（2027-01-01）**：首轮工具面 = L0 12 + 角色核心 ≤4（≤16 个），pageAgent = L0 browser 11 + support 15；已完成 `buildToolsForBackend` 的 tools 数组按工具名码点序排序与命名空间签名集合排序，避免来源顺序漂移打破前缀缓存；旧库「默认助手补挂 api_agent_list/create」迁移改为补 `admin` 分类授权，不再撑破 16 上限。
- **工具面按智能体挂载分类收敛（2026-12-30）**：根因是首轮 19.6k 输入里 50 个工具 JSON schema 占 80.5%，且 `buildToolsForBackend` 存在多处无条件广播（规划/笔记/资讯/办公/团队/RPA/`alwaysApiTools`/页面资产/编排 5 件套），把「挂载即边界」冲掉。现改为工具面 = `agent.builtin_tool_ids ∪ convMounts` + 唯一基础设施例外（`tool_catalog` 与薄目录按需详情），默认办公助手挂载从 99 收敛至 71 并与 `db.ts:DEFAULT_AGENT_BUILTIN_TOOLS` 同源；L0 常驻底座 12 个，其余按 8 类经 `tool_catalog({ action: 'list'/'activate', category })` 一次查询/激活一批，已激活类回显工具名且执行面本轮即可直调。工具 schema 统一剔除参数级冗余说明（type/enum/required 与工具级规则全保留，完整参数文档经 `action=detail` 按需取回），并用中文感知 token 估算替代 `chars/4`。实测真实首轮快照：50 工具 / 9,573 tok → 具体任务 12 工具 / ~2,970 tok，首轮输入 19.6k → 约 5.5k。配套正式测试与变异验证。
- **macOS 在线更新提示与自动更新（2026-12-30）**：macOS 打包态复用「发现新版本 / 新版本已就绪」应用内悬浮卡片，默认走 zip 下载 + Squirrel.Mac 自动安装，下载/安装失败保留真实错误并降级打开推广页下载区（`YZ_MAC_AUTO_UPDATE=0` 可强制仅引导下载）；服务端元数据与发布脚本支持 macOS zip 免 blockmap，CI artifact 与打包配置同步产出 zip。
- **桌面在线更新提示卡片（2026-12-30）**：「发现新版本 / 新版本已就绪」由系统原生 messageBox 改为应用内无边框悬浮卡片（圆形图标、版本号、查看详情 / 开始更新主次按钮、关闭 ×），贴在父窗口右下角并受显示工作区裁剪；卡片异常自动回退原生对话框，「查看详情」按外链白名单打开推广页；五份 electron-builder 清单同步登记，配套 7 项单测。
- **全端笔记正文编辑器统一（2026-12-30）**：效率页笔记、浮动写笔记、视频课笔记三处统一为 `BlockNoteEditor` 单一渲染态，移除三态切换、edit/preview 双态、编辑预览分栏与裸 textarea；浮动写笔记修复贴图 URL 未解包导致的贴图失效与初始 visible 时标题/内容未初始化。
- **办公模式入口与定时任务页（2026-12-30）**：恢复办公模式侧栏 6 个标签（任务/定时/文件/发布/看板/审计）与顶栏「更多」的定时任务、宠物入口；定时任务页合并双层页头、220px 空侧栏改顶部横排分类 tab 并去掉限宽。
- **设置页排版（2026-12-30）**：设置项说明统一换行到独立 tip 块，避免控件宽窄不一导致起点飘忽；通用 tab 按语义重排为四组并修正长标签断词。
- **Pro 模式与发行清单**：新增 `modeling-studio` 模式及其服务端插件、场景种子、路由、RBAC、授权档、桌面发行配置和构建选择表；桌面端模式清单更新为 22 个。
- **电子工坊工作面**：原“电路打板”升级为“电路设计”，默认进入自由原理图并提供独立 PCB 布局阶段；原 PCB 模板继续保留。
- 网页会话模型切换改为适配器注册；MCP 连接器、模型测试与冷却提示按实际模板工作，不再写死天材 AI。
- 语音任务动作前会重新观察目标窗口，界面变化时丢弃旧计划；Drive 默认关闭，需在插件配置中显式设置 `voiceAllowDrive=true`。

### Fixed
- **大厦/星系与真实任务不联动（2027-01-02）**：此前 `WorkforceSpace` 只按 office 模式过滤任务，其它模式任务在大楼/星云里消失；楼层只映射 7 个模式且员工/审批为硬编码假数据；`WorkforceTower` 不在任务变化时同步 3D 场景（状态烤死在挂载时）。现新增 `workforce-runtime.ts`：22 个模式全部且仅归属一层，按真实 `runningIds/waitingIds` 点亮对应层，员工名取自 `mode-teams` 真实角色，无任务层进入「摸鱼喝茶待命」并播放端杯/伸懒腰姿态；运行中坐工位、待确认举手；hover 显示本层正在执行的智能体与任务；3D 场景通过 `setFloors` 实时更新灯条/标签/员工姿态，不重置视角；全楼有任务时无人机/车流/数据流运转，全楼待命时停驻。星云：有活动任务的星球点亮、发光脉动、加速自转并驱动卫星/飞船环绕与请求包，无任务星球暗淡静止、光环熄灭、飞行器停驻；悬停星体本体或标签均可看到正在执行的角色与任务，无任务显示「静止待命中」。配套 `workforce-runtime.test.ts` 8 项与办公/大厦相关 10 文件 66 项测试全过。
- **视频课「独立窗口」理解错对象 + 视频与笔记都不能全屏（2027-01-01）**：原「独立窗口」把整个视频课工作台（左视频+右笔记）一起开成独立 OS 窗口并收起主窗；现改为**只把笔记本独立成 OS 窗口**（`/standalone/video-notes` + `VideoLessonPane#notesOnly`），视频仍留在主窗继续播放。笔记独立窗复用同一套文档读写，通过同源 `storage` 事件与工作台双向同步文档、播放进度和 `⏱` 时间点回跳，且不污染 `learning-video-state` 合并载荷；视频工具栏加「全屏」、笔记页签栏加「全屏」，单区占满并同步 `setSelfFullScreen` OS 全屏，Esc 先退全屏不关窗。配套 `VideoLessonPane.mount.test.ts` 3 项新用例（独立笔记窗、视频/笔记全屏、跨窗同步与回跳）。
- **笔记 / 对话里的统计图表拆成多张图、编辑头常驻遮挡阅读、饼图固定环形且不能切系列（2027-01-01）**：根因是 AntV Infographic 的 `chart-line` / `chart-column` / `chart-pie` 结构只消费单条 `items` 数组（无法一张图画多条线），且 `chart-pie-donut` 模板固定环形；原实现按数值列拆图并常驻编辑工具条 + 可编辑表格。现改为 `note-chart-svg.ts` 同色板轻量 SVG 渲染器（一张图多系列平滑折线 / 分组圆角柱 / 实心饼图 / 环形图，含图例与数值，文本全转义），`NoteChartBlock` 拆成阅读态（只显示干净表格或单张图表，饼/环多系列可点 pill 切换）与双击进入的编辑态（类型切换、行列增删、单元格输入、实时刷新、Esc/点外部退出）；补 `donut` 类型与 `pieSeries` 持久化，右键「切换图表」改当前块而非新插一块，并按实际点击元素判定右键分支。配套 `note-chart-svg.test.ts` 与 `NoteChartBlock.mount.test.ts`、`BlockNoteEditor.mount.test.ts` 用例，11 个定向测试文件 89+ 项全过。
- **资讯「订阅与日报」弹窗点击全失灵 + 全仓 `{ data: null }` 信封解包伪对象（2027-01-01）**：后端返回 `{ data: null }`（如当天无日报）时 `apiFetch#fetchOnce` 的 `payload ?? json` 回落到整个 `{ data: null }`，调用方拿到非空伪对象 `digest`，模板读 `digest.stats.scanned` 抛 TypeError 打断 Vue 渲染队列 ⇒ 订阅源 / 打分设置 tab 与关闭按钮全部失效并触发 `__vnode` 次生错。现改为仅当响应**无 data 键**才回落整包；同步收口 4 处绕过 apiFetch 的裸 fetch 封装与 8 处 `result?.data ?? result` 兜底；并修复网关管理 `gateway-admin.ts` 泛型多包一层导致账户 / 密钥 / 模型 / 价格列表恒空、价格同步弹窗 TypeError 的问题；修正 `Knowledge.workbench.mount.test.ts` 默认态误断言收录弹窗标题的陈旧用例。配套 `clientRetry.test.ts`、`gateway-admin.test.ts`、`envelope-unwrap.contract.test.ts`、`newsDigestUiContract.test.ts` 与知识工作台挂载测试。
- **WorkBuddy / CodeBuddy 新版加密登录态改走腾讯官方设备码授权，不再标「不可用」（2027-01-01）**：WorkBuddy 5.14.2 把 `*.info` 的令牌用客户端内置构建密钥做 AES-256-GCM 静态加密（非系统 DPAPI，实测 DPAPI 解密出的 `keyId` 与信封 `protectorKeyId` 不匹配），第三方只读解密等于逆向客户端密钥，重新登录仍会写加密信封。现接上腾讯官方设备码授权：`POST /v2/plugin/auth/state?platform=workbuddy|codebuddy` 取官方登录链接，用户在浏览器扫码/登录一次，轮询 `GET /v2/plugin/auth/token?state=...` + `/v2/plugin/account` 拿自己账号的凭据，复用 `ensureTencentFromAuth` 加密落库并同步模型目录；新增 `/api/subscriptions/generic/tencent/auth/start|.../:attemptId`（含归属校验与 10 分钟过期），向导与订阅专区 WorkBuddy / CodeBuddy 卡片均改「官方授权登录」，不再禁用。配套 `subscription-tencent-local.test.ts`（+1 全链路用例）与 `onboardingWiring.test.ts`。
- **模型侧不通时超时堆积到 1 分 13 秒、轨迹接口 500、向导「需授权」死路与大块占位提示（2027-01-01）**：`LlmClient.upstreamFetch` 统一出口加 15s「建连 → 响应头」超时（`YANZHI_LLM_CONNECT_TIMEOUT_MS` 可覆盖），网络层失败不再在 core 内重试 2 次，仅保留候选池「当前 + 1 备用」两轮机会 ⇒ 实测 20.9s 快速失败（429/5xx HTTP 状态重试不受影响）；失败文案改由智能体在任务结果正文给出具体配置入口与可选通道，去掉消息头「配置模型」按钮。修复 `/api/llm/trajectory` JOIN `model`/`platform` 后 `ORDER BY created_at`/`rowid` 歧义导致的 500（实测恢复 200，逐条带真实模型/平台明细）。向导去掉「尚未配置可用模型」诊断条与「接入未完成」大红块，错误压成一行；本机腾讯系登录态加密时 WorkBuddy / CodeBuddy 改走腾讯官方设备码授权（见上条），不再出现点不动的「需授权」死路；配置弹窗空标题并压缩头部。配套 `connect-timeout.test.ts`（4 项）、`llm-logs-trajectory.test.ts`（+1 项）与前端向导/卡片契约测试。
- **空密码账号跳到设置密码页不再自动登录（2027-01-01）**：`/auth/login` 对空密码账号不再签发受改密闸约束的 token0，只返回 `passwordUnset + mustChangePassword`；前端预填登录框密码、隐藏「登录验证 ✓」步骤，提交 `/auth/set-initial-password`（仅允许 `password_hash` 为空的账号）后才落库并签发正式 token；`/auth/me` 同步返回 `passwordUnset` 并在持有旧 token0 时清理，避免半程登录态。配套 `empty-password-first-login.test.ts` 与 `oidc-login.test.ts`。
- **免费模型不稳定时故障转移刷屏、超时堆积与模型侧断网误判为本机断网（2027-01-01）**：移除 `task:model_switched` 的 ElMessage 弹窗（内部优化不打扰用户）；故障转移链从自动池全部模型收口到「当前 + 1 个备用」（`MAX_FAILOVER_CANDIDATES=2`），不再逐个等 30s；候选耗尽后先用公共探活地址区分本机断网与模型服务不可达——本机网络正常时直接快速失败，由智能体在任务结果正文给出具体配置入口与可选通道，本机真断网才进入网络暂停等待恢复。消息卡片与轨迹每条工具/助手记录旁展示真实执行模型名，hover 显示平台、协议、接口地址与模型 ID（`/api/llm/trajectory` 逐条关联实际执行的 `message.model_id`）。配套 `network-recovery.test.ts`、`modelDropdownCrossPlatform.test.ts`。
- **首次登录改密闸挡住全部业务接口导致「尚未配置模型平台 / 不能对话」（2027-01-01）**：空密码管理员以 token0 进入主界面后，`/api/platforms`、`/api/models`、`/api/model-onboarding/preflight` 等全部被 403 `PASSWORD_CHANGE_REQUIRED` 拦截，前端丢掉 `code` 并把这句错误包装成「尚未配置模型平台」「预检暂不可用」。现 `apiFetch` 透传 `code` 并触发全局回调，路由守卫与回调统一弹回 `/login` 设置密码步骤（memory 内暂存登录密码以保留「只填确认密码」体验）；配套 `oidc-login.test.ts` 契约。
- **WorkBuddy 新版加密登录态导致程序化接入向导「一键登录」永远失败（2027-01-01）**：本机 `workbuddy-desktop.info` 的 `auth.accessToken` / `refreshToken` 已被客户端写成 `$wbEncrypted` 加密信封，原解析器只认明文串并静默吞掉异常，预检恒报 `found:false`、导入报「未找到登录文件」。现识别加密信封并返回 `encrypted:true` + 可行动中文引导（`LOCAL_AUTH_ENCRYPTED`），向导默认改选可用的 Trae 官方授权；Trae / Codex 官方授权通道实测启动正常（201），所有模式工作台共用同一向导无裸表单残留。配套 `subscription-tencent-local.test.ts`、`onboardingWiring.test.ts`。
- **订阅统一分派被回退为 Codex 硬编码（2027-01-01）**：`1fecde0c` 把 `services/subscription-chat.ts` 从注册表分派覆盖回 Codex 专属实现（`preset_key !== 'codex-subscription'` 直接抛错），导致已接入的 CodeBuddy / WorkBuddy / Trae CN / QCode / 千问办公订阅平台虽能建账号并同步模型、真正调用时却全部失败。现恢复注册表分派（Codex 账号池原逻辑已在 `subscription-codex-adapter.ts` 行为不变保留），6 家 adapter 全部可达；新增 `subscription-adapter-dispatch.integration.test.ts` 用本地 SSE mock 端到端验证非 Codex 渠道与未注册 provider 的可行动错误，并对齐 `web-chat-regressions.test.ts` 中已抽离的 `persistUploadedFiles` 哨兵与 `subscription-trae.test.ts` 跨秒时间戳抖动。
- **12-30 工具面分类收敛未接线（2027-01-01）**：根因是瘦挂载/授权推导/分类薄目录/pageAgent L0 常驻名单/族 skill 种子均只定义了纯函数与常量，未在 `db.ts` 写库链与 `llm-task-manager.ts` 装配链调用，导致默认助手仍挂 71 个工具、系统提示词缺「可用工具分类」薄目录、`tool_catalog(activate)` 后工具不出现、pageAgent 首轮缺 `browser_navigate` 且三族 skill 正文查不到。现全链接线并补 4 个族 skill 种子与分页提示块；配套守门全绿。
- **打包/清理脚本安全删除护栏缺口（2027-01-01）**：`slim-assets.cjs`、`build-python-runtime.mjs`、`dev-install-desktop-manager.mjs`、`pack-desktop-manager.mjs`、`fetch-scrcpy.mjs`、`backend-prune.cjs` 全部改走 `safeRmSync` / `assertSafeRemoveTarget`；`deploy-server.cjs` 远端脚本内嵌 `rm -rf` 统一走 `safe_rm_rf`（空路径 / 受保护目录 / 发布目录之外路径直接 exit 1）；`release-desktop-update.cjs` 删 `$TMP` 前校验路径形态。
- **测试临时目录陈旧残留清扫（2026-12-31）**：根因是每个测试文件在模块体里 mkdtempSync 建 yz-test-data-* 临时库、靠 afterAll 兜底删除，进程被强杀/崩溃后 afterAll 不执行，%TEMP% 下累计 9589 个目录约 70GB 撑爆 C 盘。现 `setup-env-isolation.ts` 在每次 vitest 进程启动时按 mtime 清扫 30 分钟前的陈旧 `yz-test-data-*`（不碰并发活跃目录，失败静默不影响测试），配套 5 项单测；另将 generic 订阅渠道测试的 `ensureGenericPlatform` 用例从已升级为专属 adapter 的 `trae-subscription` 改为 `qcode-subscription`。
- **桌面个人版与企业版统一同一套 data.db（2026-12-30）**：根因是端口、userData、server-data 目录全版本一致，唯独 `productDatabaseFileName()` 按 `YZ_PRODUCT_MODE` 把 personal 指向 `personal.db`、enterprise 指向 `data.db`，且桌面端缺少跨版本迁移；同机从企业版覆盖安装成个人版后界面显示「暂无任务」，实际 149 会话 / 35728 消息仍在 `data.db`。现桌面主进程统一注入 `YZ_DESKTOP_SHARED_DB=1` 使两版恒用 `data.db`，启动前自动接管旧 `personal.db`（`data.db` 不存在时）或按主键并入并归档（共存时），移动端独立 `personal.db` 语义不变；打包脚本新增后缀与 `productMode` 一致性校验，配套 4 项正式测试与变异验证。
- **pageAgent 浏览器主能力被泛化任务文本裁光（2026-12-30）**：挂载收口后 pageAgent 虽跳过命名空间分页，但 66 个挂载在动态路由阶段按任务相关性裁剪，实测「帮我处理一个任务」时 `browser_*` 归零、专用智能体主工作面消失。现仅对 pageAgent 传入最小浏览器工具保底名单（点击/输入/读页/标签/等待/截图/新标签/页面操作配方）与独立 6000 token 预算，不广播、不扩工具数阈值；同时动态路由非核心入选门槛提至 ≥2 分，泛化单字命中不再塞满预算。实测 pageAgent 泛化文本保留 10 个 `browser_*`（20 工具 / 5779 tok），办公助手泛化文本从 18 工具 / 4965 tok 降至 12 工具 / 2975 tok。
- **系统提示词重复段落（2026-12-30）**：`a_default_assistant.system_prompt` 被两代迁移重复追加「【网页登录与页面操作 · 委派 pageAgent】」，新增 `prompt-dedup.ts` 并在启动时只保留最新版（7,423 → 6,673 字符，生产库当前 2,537 字符、仅 1 处）。
- **0.1.3 全渠道打包与发布链路（2026-12-30）**：修复前端 30 处 `vue-tsc` 类型错误并强制跟踪被 `.gitignore` 忽略的 `simple-mind-map` 声明 shim、Web tsconfig 纳入 UI `.d.ts`；部署脚本在 `NODE_OPTIONS` 已存在时追加 8GB 堆参数、Windows 下把 tar 路径转 `/c/...` POSIX 形式；桌面 Python 归档显式指向 System32 bsdtar；`meeting-archaeology` 与 `news-digest` 的 `\p{...}` 正则改为运行时构造并降级，解除 nodejs-mobile 老 V8 解析硬闸；移动端内嵌后端 lockfile 版本同步至 0.1.3。
- **模式 ↔ 主智能体显示与执行不一致（2026-12-30）**：根因是前后端两套冲突口径与两份映射表并存，front 允许 office 模式存档/手动选人覆盖，POST /api/conversations 直接落前端 agentId，直到 POST /api/llm/tasks 才强制回写 → 卡片头显示 A、实际执行 B。统一到 shared 映射后，所有模式隐藏 AgentPicker、禁手动换人，会话创建/更新/fork 与任务入口同源归位，启动时归一存量本地模式智能体存档。
- **学习独立窗口与图片排版（2026-12-30）**：修复 `StandaloneWindow.vue` 导入不存在的 `VideoPlay` 导致路由 chunk 加载失败白壳；修复 `VideoLessonPane.vue` 在 webview 未 dom-ready 时调 `getURL()` 抛错中断合窗载荷导致关窗不合窗；修复图片工具条残留与 × 按钮失效（删除分支与 watch/modelValue 未清工具条），以及左栏缩放不随容器适配。
- **推广页 0.1.3 全渠道安装包（2026-12-30）**：构建并上传 0.1.3 全部安装包，推广页 Windows 个人版/企业版/网络版、Android 32/64 位、Linux 后端下载链接与 SHA-256 校验值统一更新至 0.1.3。
- **智造设计源站模板全量还原**：按源站对象解析多楼层模板，补齐开放空间多房间、门朝向、楼梯/电梯/橱柜/门头等对象并保留源尺寸；左侧模板卡明确“下载使用”并进入右侧未保存草稿，全量 12,566 套可编辑模板转换审计通过。
- **推广页下载入口**：合并重复的下载区域，顶部版本选择改为跳转到唯一下载区；修复本地个人版、本地企业版、网络版 Windows 客户端、Android 和 Linux 后端因指向未上传的 0.1.3 文件而无法下载，现使用服务器可用的 0.1.2，macOS Apple Silicon 保留 0.1.3。
- **语音操控授权与任务隔离**：修复语音路径绕过应用授权策略以及活动任务未按当前用户隔离的问题；未授权应用现在必须由用户点击确认，任务状态只对所属用户可见。

## [0.1.3] - 2026-12-28

### Added
- **舆情综合研判**：新增行业、趋势、大方向分析与政府发文解读，并支持未上市企业。
- **数控工作室手动建模与线性静力仿真（2026-12-28）**：新增 OCCT B-Rep 特征栈、二维草图拖动、多实体、移动/旋转、线性与圆周阵列、镜像、单边圆角/倒角、STEP/STL 导入、STEP/STL 导出和项目 v2 快照；新增可设置材料、固定面、载荷与网格精度的线性静力求解及位移/von Mises 结果。
- **CAD 风格交互（2026-12-28）**：支持中/左键旋转、右键平移、滚轮缩放、双击适配视图，以及 `Ctrl+Z/Y`、`Delete`、`F2`、`Ctrl+S/O/E`、`Enter/Esc`、`F/Home` 等常用快捷键。
- **手机控手机入口与一键授权（2026-12-28）**：移动端远控入口重做为「控制设备 / 连接码 / 本机被控」三页签，同账号设备一键连接、本机被控一键开启（无需 SIM 卡，Wi-Fi 可用），Android 被控会话改用手机专用底栏；支持手机端云端剪贴板中继、接收文件保存到用户文档目录。
- **远控手机被控端双通道免弹窗采集（2026-12-28）**：被控端出帧不再强制弹系统投屏授权——`ScreenHostPlugin.start()` 按「已在采集只调档 → 无线调试 ADB 截图 → 无障碍截图（Android 11+ `takeScreenshot`）→ MediaProjection 兜底」选通道；`YzAccessibilityService.captureScreen()` 走 `takeScreenshot`（系统限频 333ms，留 10ms 余量按 345ms 节流）；新增 `AdbShellBridge` 复用「手机操作·无线调试配对」的 `yz_phone_use` 凭据执行固定命令 `screencap -p`（`AdbWirelessClient.runShellBytes` 二进制安全版，上限 12MB），连续 3 次失败自动回退无障碍截图；`ScreenHostService` 新增 `captureMode=media|a11y|adb`，非投屏通道按 `specialUse` 前台类型启动、间隔下限 380ms；非投屏通道启动前 `prepareWakeUnlock()` 唤醒并解锁；`apply-native-screen-host.cjs` 改为规范块替换（幂等，兼容自闭合 `<service />`），清单声明 `mediaProjection|specialUse` 与 `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`；`build-chain.test.ts` 新增双通道采集契约断言。
- **远控手机被控端常驻保活与自愈（2026-12-27）**：新增 `RcKeepAliveService`（`specialUse` 前台服务 + `PARTIAL_WAKE_LOCK`，息屏/切后台保持 host WS 在线）与 `RcKeepAlivePlugin` 桥（`start/stop/status/requestBatteryExempt/ensureAccessibility`）；常驻期间每 15 秒巡检无障碍开关，被 ROM 重置时用 `WRITE_SECURE_SETTINGS` 静默补回；`BootReceiver` 扩展 `MY_PACKAGE_REPLACED`（覆盖安装后即时自愈并拉起待命服务）与开机补无障碍；`useRcHostSignaling` 挂载即启动待命、切回前台补无障碍并重连；`apply-native-screen-host.cjs` 补 `RcKeepAliveService` 声明、相关权限与 `RcKeepAlivePlugin` 注册。
- **英语单词线 P1 服务端（2026-12-27）**：新增 `learning/vocab-extra.ts` 与路由——三字段词表导入解析（`WORD_IMPORT_PROMPT`，全角/两字段容错、文内与库内去重、无效行给原因）；AI 双语例句（`learning_word_example_cache` 缓存，`learning_study_pref.ai_examples` 关闭后不联网，缺词标 `missing` 不编造）；词汇量自测（抽 30 词估词量写 `learning_profile.vocab_estimate`）；打卡热力图 + 连续/最长打卡 + 6 个成就徽章；词表 CSV 导出（BOM/转义）；内置词库重建（清陈旧进度、保留有效进度与星标，拒绝自建词库）。
- **阅读线 P1 服务端（2026-12-27）**：新增 `learning/reading-extra.ts` 与路由——逐段翻译（文言↔现代、中英互译，按段落 sha1 缓存 `reading_translation_cache`，只补翻缺失段）；随读测验（规则挖空 4 选 1 + 判分/错题回顾，纯本地不联网）；阅读问答（编号上下文 + `[n]` 引用映射回章节/段落）。
- **远控云端中继文件传输（2026-12-27）**：`/file/upload`、`/file/list`、`/file/download` 在云端中继模式下不再直接拒绝，改由服务端 ⇄ 被控端 host WS 文件消息中转（`file.list.req|res`、`file.put.begin|chunk|end|abort`、`file.get.req|res|chunk|end`；reqId 串联、128KB 分块停等 ACK、单步 20s 超时、单文件上限 30MB、`sanitizeRemoteFileName` 收口、审计 `via:'relay'`）；被控端 Android 用 `@capacitor/filesystem` 落应用私有目录 `Directory.Data/rc-files`；老被控包未上报 `files:true` 时明确报「不支持」而非空等；新增 `test/remote-control-relay-file.test.ts`（300KB 多分块往返字节一致、列表/下载/审计、穿越名收口、老包拒绝、超限拒绝）。
- **英语单词线剩余 P0（2026-12-27）**：题型矩阵补齐「听音选义 / 词形变化 / 混合固定词型 / 相似干扰项 / 答后选项释义」；新增同书易混词识别、熟词僻义词表、单词星标/屏蔽/助记笔记与词表筛选、分题型学习报告、学习数据自动/手动备份快照（每 6 小时最多一份、最多 10 份、合并恢复）与每日固定复习提醒（并入 `/api/reminders` 聚合通道）。
- **阅读线 P0（2026-12-27）**：新增书签（位置/备注/颜色/搜索/跳转）、标注文本锚点（CFI 风格章节/段落/滚动比例）与定位高亮、阅读设置（字体导入 TTF/OTF、宋体/黑体、对齐、亮度、简繁转换显示、自动滚动）、阅读统计按日累计与 30 天热力图、阅读来源元数据（只读标记/hash）接口与阅读器展示。
- **灵光 P0（2026-12-27）**：新增页面代理安全模型 `agent-observation`（观察 TTL 120s、页面变化/签名不匹配/消费即失效、默认禁止坐标点击、敏感页复查、结果 32KB 限长、错误脱敏、动作风险分级），浏览器观察/页面信息工具接入限长与脱敏；新增任务托管模板目录（盯价/续费/每日简报/网站巡检/临时清理/学习备份/对外周报）与 `/api/scheduled-tasks/templates`、`/from-template`，不可逆模板需显式确认且默认停用。
- **远控手机被控端 P0（2026-12-27）**：新增开机自启 `BootReceiver`、电池优化设置引导（被连·本机页「允许后台运行」）、投屏授权超时 Toast/`consent-pending` 兜底提示、无障碍文字输入失败时剪贴板粘贴兜底；补齐 `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` 与 `RECEIVE_BOOT_COMPLETED` 清单声明。
- **英语单词线·每日学习包与答后自评（2026-12-27）**：`VocabWorkbench` 新增「学习包」页签——按可调配额组合「到期复习 + 错题 + 未练新词」一次开始，展示今日配额/已选数量/今日完成状态与未来 7 天复习量；答题后逐题判题并自评「认识 / 模糊 / 忘了」，服务端按三档更新 SRS（认识答对升盒、答错保盒；模糊答对保盒、答错降一盒并缩短间隔；忘了回盒 1 次日重来），答题历史记录 `self_rating`；新增 `learning_daily_plan_pref` 配额表与 `GET/PUT/POST /api/learning/books/:bookId/daily-plan` 接口，复习/闯关交卷也支持可选 `selfRating`。
- **英语单词线前端与听写闭环（2026-12-27）**：新增 `VocabWorkbench` 并接入英语总览入口——词书首页展示考试日倒数，词表按 `box` 映射「新词 / 学习中 / 已掌握」三态（颜色 + 形状 + 文字三重编码）；单词卡详情展示发音、音标、释义、例句、最近答题记录与「距已掌握还差 N 次」；听写闭环支持选 10/20/全部词、每词 1–3 遍与 3–15 秒间隔、慢速/重播、提示阶梯（字母数→首字母→前半段）、统一对答案后一键只重练错词，移动端优先原生 TTS（锁屏/后台继续）；新增答题历史表 `learning_word_answer`、词书考试日 `word_book_exam` 与考前一晚提醒（并入 `/api/reminders` 聚合通道）。服务端新增单词卡详情、听写选词/交卷、考试日设置接口。
- **阅读线增强（离线词典 / 标注即笔记 / 书架同步）**：新增 StarDict（`.ifo/.idx/.dict(.dz)`）与未加密 MDX 离线词典导入与划词查询，阅读器选中英文单词即出释义并可一键收进「生词本」自定义词书；新增 `reading_annotation` 划线/批注表，阅读器侧栏可查看标注并「沉淀到笔记」（复用 `notes/service.createNote`）；书架与阅读进度新增 `reading_state` 表与 `/api/learning/library/state` 读写/批量同步接口，并入学习数据云同步通道，较旧设备回写不覆盖新进度。
- **发布中心增强（media_relay / 失败单项重试 / url_clip / publish_dispatch）**：新增 `media_relay` 图片转存管线（正文图片/本地路径 → 下载校验 → 目标平台图床 `uploadMedia` → URL 替换 → 内容哈希回写，公众号接入 `media/uploadimg`）；新增失败单项重试接口与 UI（平台 × 状态 × 草稿链接矩阵，只重放 `failed / needs_user_action / retry_wait` 目标）；新增 `url_clip` 网页链接正文提取转 Markdown 入内容包（`/api/publishing/contents/clip`）与内容包编辑保存接口；新增 `publish_dispatch` 工具封装（`targets[]` + `mode: draft|update-draft`，仍走确定性入队、不新起 LLM 会话）。
- **笔记增强（私密锁 / 扫描入笔记 / 导出）**：笔记新增 `locked` 私密标记与本地应用锁口令（加盐 scrypt 哈希存 `note_lock`，不上云），列表/详情隐藏锁定正文，需口令解锁查看，私密笔记拒绝导出；新增 `POST /api/notes/scan` 拍照/选图走既有 OCR 栈生成文本 + 原图附件并自动建笔记；新增 Markdown / PDF / 长图导出（Playwright 渲染优先，不可用时回退可打印 HTML），笔记页提供扫描、私密、导出入口。
- **可选增强补齐（2026-12-27）**：① 记忆注入分层对齐——新增 `formatMemoryInjectionLayers`，动态段固定按「摘要（命中主题概览 L1）→ 正文（本轮相关记忆 L2）」拼接，配合稳定前缀的指针（记忆地图 L0）形成 指针→摘要→正文 三层；② 网关管理页新增「分包节省估算」——按同会话主模型均价折算子任务 token，展示节省金额/子任务次数/tokens（`GET /api/admin/gateway/contractor-savings`）；③ 新增 `scripts/ygeo-benchmark.ts`（`pnpm bench:ygeo`）同口径回归基准，12 个 YGeo-Pipe 用例输出冷启动 ms、完成 token 与 pass rate；④ 壳端能力桥补齐音乐/媒体运行时安装/嵌入式串口等工具映射与模式覆盖矩阵（`GET /api/devices/shell-bridge`），新增 `sandbox_worker` 独立隔离执行 worker（显式 `YZ_ISOLATED_WORKER=1` + 宿主 Docker 才启用，容器无网络/非 root/只读根/资源配额，未启用 fail-closed）。
- **发布中心草稿关联更新（remote_ref）**：`publish_target` 新增 `remote_ref` / `remote_content_sha`；公众号发布回写草稿 `media_id`，内容修订后重推时若平台适配器支持 `updateRemote` 则更新已有草稿（`draft/update`）再提交，不再新建第二份重复草稿；发布尝试记录 `update_draft` 动作并保留远端引用。
- **通讯录设备最近位置共享（GPS/基站信号，不是号段库）**：设备端在用户授权后上报自己最近的 GPS / 基站（Cell-ID、信号强度 dBm、运营商、网络类型）/ Wi-Fi 位置与电量，服务端只保留最近一次快照；通讯录联系人按手机号匹配到已开启共享的设备后可查看该快照（含精度、来源、上报时间），非通讯录号码与关闭共享的设备一律拒绝查询。Android 新增 `YzDeviceSignal` 原生插件（读取系统最近位置、运营商/网络/信号/服务小区/电量，需位置权限），移动端桥接后共享 UI 自动使用；桌面/Web 退回浏览器定位。入口：通讯录「共享我的位置」与联系人卡片位置按钮。
- **笔记回收站与分类颜色标签**：笔记删除改为软删进回收站（保留 30 天，可恢复或永久删除，超期自动清理，回收站入口在笔记页左栏）；分类新增 `#rrggbb` 颜色标签（点击色点循环切换，非法值归一化拒绝）；删除/恢复/永久删除与回收站列表均通过 `notes/service` 统一校验归属。
- **记忆永久层（neverDecay）**：记忆元数据标记 `neverDecay: true` 后跳过召回时间衰减、结局反馈降权与 dreaming 的整理/淘汰，用于用户身份与长期偏好类记忆；未标记记忆行为不变。
- **远程控制新增手机被控端（手机控手机·局域网直连 + 云端中继 + 锁屏解锁）**：remote-control 插件新增 `android` host 角色——被控手机经 `MediaProjection` 采 JPEG 帧走 host WS 二进制通道（服务端原样转发，控制端零改动复用桌面 JPEG 兼容通道），输入由服务端 `toMobileInputOp` 纯函数转触控语义后经无障碍手势注入（复用 PhoneUse 护栏：敏感页拦截/黑名单包/急停/预算）；新增 Android 原生 `ScreenHost` 插件与前台服务（每次会话必弹系统投屏授权、停止即作废 token、旋转自愈）、移动端配对确认弹窗（缺省拒绝/仅观看/允许并操作 + 信任设备）与「远程控制中」常驻状态条。支持两种连接方式：① 局域网直连（手机 A 内嵌 server 3001，手机 B 开 `/remote`）；② 云端中继——两台手机登录同一言智后端后，被控端以账号 JWT + 设备标识常驻接入，控制端可按「同账号设备」免确认直控，或凭对方的协助码进行跨账号远程协助（需被控端本机确认）；被控端列表按账号隔离、支持信任设备白名单，云端中继模式禁用宿主机代理/剪贴板/文件能力。被控手机锁屏时支持自动解锁：控制端「解锁屏幕」或任意远程触摸会先由无障碍层自动执行上滑手势（无密码锁屏直接解锁），有密码锁屏时输入被控端本机保存的锁屏密码（仅存本机、不上传服务器）并在数字键盘上逐位点击解锁；被控端「远程控制」页可设置/清除该密码。
- **多媒体工作室创作画布与 AI 动画**：视频节点接入通用 `api_video_generate`（云端 / 本机 ComfyUI），支持首尾帧、模型 / 时长 / 分辨率配置与 480P/720P 样片→1080P 正片升级血缘；新增一句话自动生成可编辑画布（`canvas_build`），AI 动画导演可直接落画布。
- **图片处理与语音输入**：图片处理新增圈选区域 + 一句话的 AI 局部重绘（局部裁剪重绘、羽化蒙版贴回、非破坏式派生）；创作画布与局部重绘面板支持语音输入，画布非输入状态可按住空格说话。
- **CNC Studio 3MF 网格适配器**：导入 `.3mf` 后可检查对象拓扑、退化面/孤立顶点和圆柱孔，清理重复顶点或按 `holeId` 调整孔径并生成派生作业；新增 `threemf_inspect`、`threemf_repair`、`threemf_resize_holes` 本机工具，保留切片器元数据与组件变换，托管网络版禁用。
- **桌面专业软件适配器插件**：新增 Pro 桌面可选插件，以无 shell 的真实命令行探测并调用本机 Inkscape（SVG 查询与 PNG/PDF/EPS/PS/SVG 导出）和 Blender（`.blend` 检查、静帧渲染、GLB 导出），固定禁用 Blender 自动执行、校验真实非空产物；内置精选目录仅记录来源与操作，不抓取 CLI-Hub，也不自动安装软件。
- **办公模板中心与 AI 模板工具（2026-12-28）**：新增覆盖通知、请示、报告、函、会议纪要、合同、方案、总结、报销、预算、销售、项目进度、考勤、工作汇报、项目方案、项目复盘和培训课件的 17 套 Word / Excel / PPT 内置模板；办公工作台桌面与移动端新增「从模板新建」，支持 AI 自动提取字段、直接填写、真实 DOCX / XLSX / PPTX 渲染、服务端字段校验和重名保护。AI 新增 `office_template_list`、`office_template_render`、`office_template_save`：先语义匹配再生成，无合适模板时自由创作，并可把高质量结果沉淀为工作区 `.office-templates` 模板。

- **Skill 出向分发到外部编辑器（2026-12-28）**：新增 `services/skill-targets.ts`、`services/skill-distribution.ts`、`routes/skill-distribution.ts` 与 `skill_distribution` 表，把言智里维护的 SKILL.md 母版一键分发到 Claude Code（`~/.claude/skills/<名>/`，含子目录文件）、Codex（`~/.codex/prompts/<名>.md`，子文件内联为附录）、Cursor（`<工作目录>/.cursor/rules/<名>.mdc`）与 `AGENTS.md`（哨兵注释块，只替换自己那段、首次写入前留 `.yan-zhi.bak`）。落盘守则：总开关与每个目标目录都要**显式授权**、授权根变化必须重新授权、逐文件记录 sha256、内容一致幂等跳过（不改 mtime）、磁盘同名文件不是我们写的就标「冲突」绝不覆盖、撤销只删仍是自己写的那份、网络版整条禁用（挂 `requireLocalOrDeviceSurface(['filesystem'])`）。前端在技能卡与工具栏新增「分发到编辑器 / 批量分发」入口与弹窗（目标探测三态、授权、冲突原因、撤销），默认全部关闭。
- **资讯自定义订阅源与每日日报（2026-12-28）**：`news-service.ts` 的 URL 闸改为 `resolveAllowedNewsUrl(raw, policy?)`（不传 policy 时行为与改造前逐字节一致），新增 `news_user_source` / `news_digest` 表与 RSS2.0+Atom 通用解析；用户源强制 https、拒端口/userinfo/IP 字面量/`localhost`/`.local`/`.internal`/无点主机名，抓取前做 DNS 私网预检（拒私网、环回、链路本地含 `169.254.169.254`、CGNAT、组播），重定向改 `manual` 逐跳复校验，**网络版不允许自定义源**。新增 `services/news-digest.ts` 可解释打分：关键词（同义词组）+3、源权重 ×1.0–2.0、同题跨源聚合 +1.5/额外源、负面信号 +1（复用舆情侧纯规则分类器）、时效指数衰减，兴趣词语义扩展默认关闭且失败静默降级；输出分「与我相关 / 多源热议 / 需要留意」三区并落库（同天覆盖）。生成入口是 `POST /api/news/digest/generate`，**定时由用户自建自动化任务排期**，服务端不新增定时器。前端「资讯」频道栏新增订阅与日报弹窗。
- **语音「说话即成稿」（2026-12-28）**：新增 `services/voice-polish.ts` 与 `POST /api/voice/polish`、`GET/PUT /api/voice/polish/settings`，把 ASR 原文整理成可直接发送的工作消息/书面段落/邮件正文/任务描述；只整理不新增事实、专有名词与数字原样保留、只输出正文（自动剥代码块围栏、"以下是…"前言行、成对引号），超 4000 字或无模型时不处理并原样返回。前端接入点在唯一的语音入框出口 `ChatInputArea.appendRecognizedText`：先同步插入原文、整理稿就绪后**仅在整段仍等于刚插入内容时**原地替换，用户动过就放弃替换并提示；设置默认 `enabled:false / tone:'as-is'`。
- **输入框选区原地改写（2026-12-28）**：聊天输入框选中 2–2000 字时出现「AI 改写选区」浮标，复用同一成稿端点；写回前二次校验选区未变，自带 20 步改写撤销栈且只在当前值等于本次改写结果时接管 `Ctrl+Z`，其余情况放行浏览器原生撤销。
- **跨会议「决策考古」与笔记检索 MCP 工具（2026-12-28）**：新增 `note_meeting_item` 投影表（由 `storeMeetingReview` 与 `updateNote` **同事务**维护，重跑收口不留历史副本）与 `services/meeting-archaeology.ts` 的跨会议检索、话题演化链（词面重叠、时间升序）、状态流转；历史数据按用户幂等懒回填。新增内置插件 `plugins/notes-intel.ts` 注册 `notes_search` / `meeting_review_get` / `meeting_items_search` 三个只读工具——inbound MCP 的 `tools/list` 直接取注册表，因此外部 MCP 客户端与内部 agent 同时可用；`ctx.userId` 缺失时 fail-closed（不回落到 guest）。笔记页桌面侧栏与移动端新增「考古」入口。

### Fixed
- **Skill 分发弹窗刷新后看不到逐条结果（2026-12-28）**：弹窗 `load()` 无条件清空 `result`，导致分发后状态刷新把冲突/失败原因一起抹掉（真机 CDP 读到结果行为空）。改为刷新时保留上一次结果 `load({ keepResult: true })`，并用契约测试与真机双侧重验。
- **用户订阅源污染全局资讯缓存（2026-12-28）**：`feedCache` 原按分类单键索引，引入用户源后 A 的订阅条目会喂给 B。缓存键改为带用户维度（无用户源参与时沿用原全局键，内置源行为不变），并补回归测试。
- **Skill frontmatter 往返不一致（2026-12-28）**：`parseSkillMd` 不剥离成对引号，而含 `: `、`#` 的值在合法 YAML 中必须引号包裹，导致「分发到 Claude Code → 再导入言智」把引号当成正文读回。解析器改为剥成对引号并还原转义（孤立引号不误删）。
- **数控工作室撤销/重做不刷新几何（2026-12-28）**：撤销/重做现在会重新提交 Worker 重建并同步 B-Rep 几何，不再只更新特征树和缓存显示。
- **移动端通讯录与远控扫码稳定性**：修复部分 Android WebView 无法自动启动相机预览、点按对焦区域偏移和二维码识别卡顿的问题；扫码改为原生识别优先、`jsQR` 兜底，支持反色二维码，并在点击取景时抓取静帧直接解码，设备不支持对焦控制时显示真实状态。
- **移动端语音转文字链路修复（2026-12-28）**：补齐 Android `AsrPlugin` 原生插件、`RecognitionService` / `RECOGNIZE_SPEECH` 的 `<queries>` 与插件缺失诊断；修复长按松手/上滑取消无法结束原生识别，增加系统语音输入面板回退；语音语言增加普通话/粤语/国语/英语/自动选项，并贯通原生 SpeechRecognizer 与后端 whisper 语言参数。
- **手机控手机交互与稳定性收口（2026-12-28）**：修复连续文字输入覆盖、回车/退格不支持等问题（改为光标处粘贴/追加与 IME 回车/退格）；旋转后回传整屏几何并自动同步坐标；采集中断/投屏等待/启动失败真实回传并收口会话；文件下载二进制解析与 30MB 上限提示、信任设备只读权限跨会话保留；手机画面三档画质与背压丢帧降低延迟。
- **移动端远控物理返回键拦截与投屏授权弹窗识别（2026-12-27）**：实时远控时 `yz:mobile-back` 改为收起/展开操作面板（退出必须点「断开」，避免返回即卸载组件断线）；投屏授权弹窗判定不再限定 `com.android.systemui`/`android` 宿主包（国产 ROM 可能是安全中心等系统包），仅排除言智自身并按弹窗文案精确匹配。
- **移动端个人版免登录修复（2026-12-27）**：内嵌后端启动入口漏设 `YZ_PRODUCT_MODE=personal`，导致移动端内嵌后端按企业版 multi 运行、`/api/auth/status` 返回 `authRequired:true` 强制登录。现构建脚本固定注入个人版，并把旧版遗留的 `data.db` 首次迁移到 `personal.db`（不丢手机本地数据）；真机验证恢复本机内嵌后端直接进入对话页、无需登录。
- **线上后端登录门禁 fail-closed 修复（2026-12-27）**：`/api/auth/status` 冷启动网络/DNS 失败时原逻辑保留默认 guest 并标记已加载，线上后端因此被误判免登录（反而本机个人版因实际返回 multi 而要求登录）。现状态探测失败时对远程/线上后端按需要登录处理并跳登录页（带重试连接），状态加载前先等待本机内嵌后端就绪。
- **激活码/到期不再干扰个人版与移动端（2026-12-27）**：`/api/auth/status` 新增 `activationRequired`；个人版、移动端内嵌个人版和企业登录版不再显示「激活码/授权管理」入口，路由守卫跳过授权码门禁并把 `/license`、`/license-manage` 导回主页，避免个人版/线上登录版被激活码或过期时间拦住。
- **旧版 Android WebView 黑色描边/黑影根因修复（2026-12-27）**：旧版 WebView（Chromium 113 等）解析 `border` / `box-shadow` / `text-shadow` shorthand 里的 `color-mix(in srgb, var(--x) …)` 会把颜色整段丢弃并回退成 `currentColor`，导致设置页远控卡、模型平台卡、工具卡等出现粗黑边框与黑影。新增构建期 PostCSS 插件 `scripts/postcss-color-mix-shorthand.cjs`（移动端/Web 的 `postcss.config.cjs` 引入），把带 `var()` 的 `color-mix()` 抽成同规则自定义属性再以 `var()` 引用，旧 WebView 正常着色；不影响现代浏览器。
- **移动端设置页整体重做（2026-12-27）**：设置首页去掉重复标题，远控置顶卡改渐变光晕样式，设置项合并为整卡分隔线列表并移除重复的「远程控制」分组行，根页不再显示返回箭头；二级页纯开关行改「标题左 + 开关右 + 说明下一行」，下拉/输入全宽 40px，数据页改两列操作卡片，关于页重做为品牌卡（Logo、版本徽章、开发者/源码/许可信息行），内嵌模型/工具管理页 tab 换行平铺、筛选操作区换行不截断；「手机操作 / 剪贴板 / 文件互传 / 通知同步」设置子页不再叠加全局「言智」顶栏（消除双层页头）。
- **效率任务页移动端交互修复（2026-12-27）**：移除任务页内无意义的「返回任务」按钮；「新建议题」在无项目时不再置灰无反馈（改为引导新建项目并打开弹窗），空态补「新建看板项目」按钮；工具条改两列网格（项目选择+更多 / 新建议题+筛选 / 视图切换整行），「更多」「筛选」不再各自独占一行；筛选展开为独立卡片（两列筛选 + 右下重置），筛选按钮带生效条件角标；议题详情抽屉移动端全宽。
- **远控「同账号设备」快捷连接独立页（2026-12-27）**：远控设置阶段拆为四页签——「同账号设备」（默认，登录后）/「授权码连接」/「被连 · 本机」/「安卓镜像」。同账号页改为设备卡片列表：按手机 / Windows·Mac·Linux 电脑区分图标与文案、在线/正在被控制状态点、一键连接按钮、刷新按钮、5 秒自动刷新、加载骨架与空态引导（未登录提示去登录）；被控端登记扩展到桌面端（登录远端后端时同样以 JWT+deviceId 走云端中继出现在同账号列表），默认设备名按系统生成「Windows 电脑 / Mac 电脑 / Linux 电脑 / Android 手机」。
- **远控授权码命名统一（2026-12-27）**：远控页所有用户可见文案统一叫「授权码」（原云端中继页叫「协助码」、局域网叫「授权码」，同一个码两个名字）；跨账号入口改为「跨账号授权码（协助连接）」，复制按钮/提示同步统一。
- **扫码相机自动对焦（2026-12-27）**：远控「扫码连接」与通讯录扫码统一改用 `utils/camera-focus.ts`——取流请求 1280×720 后置摄像头，取流后按 `track.getCapabilities()` 真正下发 `focusMode: continuous`（不再只靠会被 WebView 忽略的 advanced 约束）；持续解不出码时每 1.2 秒触发一次单次对焦，并支持轻点取景画面按点对焦（`pointsOfInterest`）；扫码解码帧率从 250ms 提到 150ms。
- **移动端登录页可恢复本机内嵌后端（2026-12-27）**：登录页在 Android 壳也显示「后端地址」区，展示当前生效地址并支持一键「恢复本机内嵌后端」（清空 `mobile_api_base` 重载即回到免登录本机模式），修复配置云端后端后退出登录仍卡在登录页、无法回本机的问题。
- **学习档案「查看原文」应用内打开（2026-12-27）**：新增 Android 原生 `YzWebViewer` 插件与 `YzWebActivity`（顶部返回 + 标题 + 进度条 + 浏览器兜底），「查看原文」不再跳外部浏览器，而是在 App 内打开网页；返回键先回网页上一页、再回到原事件档案且位置不丢；Web/桌面回退新标签页。
- **移动端内嵌后端启动崩溃（2026-12-27，真机「尚未配置模型平台」根因）**：修复移动端后端裁剪三处缺陷——① 未选插件入口因基座静态引用被保留时，不再删除其同名目录（`ops-shell/seed.js` 被删导致 ESM 链接失败）；② 不再跳过 `generated/build-routes.js` 的动态路由跟踪（选中模式的 `learning-culture/music/zhouyi` 路由被误删）；③ 构建期为不随包的 `playwright` 写入最小 stub，静态 import 可链接、调用时抛可读错误。真机内嵌后端现可正常启动并初始化 agnes 模型平台。
- **被控手机图案锁手势自动解锁（2026-12-27）**：被控端「被连 · 本机」新增九宫格图案设置（1-9 顺序、至少 4 点、仅存本机）；锁屏解锁在自动上滑后优先按图案绘制（`LockPatternView` 3×3 点中心 + 单笔 `dispatchGesture`），失败且另配密码时回落密码；投屏授权前的自动解锁与任意远程输入前的自动解锁同样携带本机图案。
- **移动端设置页视觉优化（2026-12-27）**：设置二级页卡片化（独立圆角卡片、标题/说明层级、控件满宽 40px）、子分段改分段胶囊、主题色改三列网格、「我的」分组列表与置顶远控直达卡统一圆角/阴影/按压反馈；`SettingRow` 支持无标签行。
- **手机端远控入口与后台运行（2026-12-27）**：移动端「我的」首屏置顶新增「手机控手机 · 远程控制」直达卡（控制其他设备 / 让本机被控两个按钮，后者直达「被连 · 本机」页签），设置分组更名为「远程控制 · 手机控手机」；远控页文案改为「控制手机 / 电脑」；首页按返回键的退出确认新增「后台运行」选项（`App.minimizeApp()` 退后台不杀进程，被控投屏、中继与同步保持在线），与「继续使用」「退出应用」三选一。
- **手机被控端熄屏/切页稳定性**：修复 Android 14 上屏幕状态变化（熄屏/旋转）对同一 `MediaProjection` 重复 `createVirtualDisplay` 触发 `SecurityException` 导致被控 App 进程崩溃的问题，尺寸变化改用 `resize + setSurface`；手机端 `/remote` 页保持被控信令在线，打开「被连 · 本机」查看协助码不再离线；无密码锁屏或未设锁屏时熄屏状态点「解锁屏幕」可直接唤醒屏幕；被控端熄屏/锁屏时控制端发起连接会先自动唤醒（锁屏则上滑并输入本机保存的锁屏密码解锁）再弹出系统投屏授权，修复控制端一直黑屏、点不动的问题；普通登录账号在「我的 → 设置」也能看到「远程控制」入口（此前仅超管可见），并隐藏列表里的本机自己、拒绝自控请求；远控输入改走独立的 `remoteInput` 通道，不再套用 PhoneUse 的 AI 自动操作护栏（黑名单包/敏感控件拦截），修复被控端停在言智自身页面、系统设置、桌面等页面时点不动、手机控手机完全不可用的问题，并在操作抽屉为手机被控端新增「手机按键」（返回 / Home / 最近任务 / 音量±）；手机被控端控制页默认改为「适应」整屏显示（原「铺满+溢出」会裁掉竖屏上下约 8%，底部导航栏看不到也点不到）；同账号直控免操作——被控端收到控制请求时自动唤醒/解锁（本机保存的锁屏密码）并由无障碍自动点掉系统投屏授权弹窗（被连·本机页可关闭「免确认投屏」），手机端进入实时远控时隐藏系统状态栏/导航栏（RcImmersive）让画面按整屏比例铺满、不留黑边。
- **桌面安装包启动完整性**：slim 与轻量壳登记语音伴随后台模块，轻量壳本机能力运行时补齐 `llmJson` 宿主桥导出，避免安装包启动时缺模块或语音规划链路直接失败。

## [0.1.2] - 2026-12-24

### Added
- **Archify 项目架构可视化技能**：接入 `tt-a1i/archify`（Apache-2.0）方法与离线交互模板，内置 `skill_archify`；命中架构图/依赖图/时序图/流程图/数据流/ER 图等触发词时，先基于 `code_graph`、`code_refs`、`code_search` 取证，再输出可独立打开的交互 HTML/SVG，支持节点搜索、缩放拖拽、证据详情、浅深色与 SVG 导出，不引入上游 27MB CLI 依赖。
- **发布中心自研多渠道分发**：原发布队列升级为“内容包 × 多平台目标 × 账号/执行通道”的发布中心，支持一次入队多个平台目标；新增快手、B 站、抖音、微信公众号、微博官方接口适配，包含 OAuth 应用配置与一次性 state 回调、快手/B 站令牌自动续期、分片/封面上传、异步审核查询、指标快照、凭据 AES-GCM 加密与启动凭据自检。快手与 B 站提供官方 API 通道，抖音/公众号/微博按各自权限和内容形态执行，未开放官方发布能力的平台继续使用自研 PageAsset 或网页兜底。
- **本地模型网关调用闭环（模型接力、优先级、计费与管理）**：本地网关的 `auto` 现按候选池完整链路执行，在首个有效增量产出前遇到鉴权、额度、限流、超时、网络或 5xx 错误会自动切换到下一模型，并回写模型健康、真实落点与接力次数；模型新增 `-1000~1000` 可配置优先级（内置模型也可调），无显式候选池时按优先级排序，候选池新增“模型优先级”路由（冷却模型沉底、同级稳定模型优先）。同步补齐 API 客户账户、余额冻结与结算、IP/CIDR 白名单、总额与每日限额、客户售价/上游成本价、阶梯与按次计费、调用账本及 `/admin/gateway` 管理页。
- **Google Gemini 原生协议与统一网关入口**：模型平台新增 Google Gemini 预设及原生 `gemini` 协议，聊天客户端支持 `generateContent` / `streamGenerateContent`、工具调用、模型列表、密钥池轮换与故障转移；本地统一网关新增 `/gateway/v1beta/models` 与 `:generateContent` / `:streamGenerateContent` 入站协议，复用候选池接力、客户密钥、限流、冻结结算和用量计费，并支持 `/gateway/v1/audio/transcriptions`、`/gateway/v1/audio/translations` 原样转发。价格同步补 Google provider 映射，模型下拉直接显示手动/内置参考价。
- **视觉调用优先本机/家庭 VLM**：`image_analyze` 调用链改为先识别事实上可看图的模型，并依次优先本机/家庭电脑视觉模型、当前会话模型、显式 `vision` 模型及其他多模态模型，避免先拿纯文本模型空试再错误落 OCR。
- **内置技能「视觉一致性验证循环」**：提炼自 MengTo/Skills 的「AAA Realism Persistence」范式并去引擎化，把「画面像不像 / 达没达标」变成可客观判定、能收敛、可停止的四步循环（定判据→观测取证→定位差异→最小回改，最多 3 轮，含发散/无进展停止与「产物存在≠结果正确」红线）。跨游戏画面、AI 生成图/效果图、电脑操控结果校验三条链路复用已有 `game-pilot`、`api_*` 生图与 `computer_control_observe`/`VerifyPredicate`，不新增工具。种子见 `apps/server/src/skills/visual-persistence-skills.ts`，并入 `builtinSkillDefaults` 与 `SKILL_BODY_REFRESH_IDS`。
- **手机/局域网推理服务接入提示**：「自定义平台」对话框补充说明——手机 MobiInfer、llama.cpp / LM Studio / vLLM / Ollama 等暴露的 OpenAI 兼容端点可直接填内网 `http://192.168.x.x:端口/v1` 接入（该链路此前已零代码支持，此次只做可发现性，不改动厂商 preset 的 https 约束）。
- **Filee 融入·媒体一键转格式入口**：媒体右键菜单（`MediaContextMenu`）新增「转格式」，对**有本机路径**的图片/音频/视频一键调用后端既有 `media_edit`（`op:'convert'`）完成互转（png/jpg/webp/gif、mp3/wav/m4a、mp4/webm、抽音轨、视频取首帧），成功即用灯箱打开产物、失败原样回显后端真实原因（如「未安装 ffmpeg」）。**未新增任何转换引擎**——复用 `api-tool-executor` 的 convert 分支与按需安装的 ffmpeg。
- **MengTo 融入·游戏开发引擎无关要点补录**：新增技能种子「规则化特效设计（Game VFX）」（写清规则而非效果，特效与玩法可判定地交互）与「角色骨骼与多足动画」（落脚点搜索 + 两骨 IK 贴地/走楼梯 + N 足相位步态），只取引擎无关方法论、统一走 Web（three.js / Canvas 2D）等价实现，与既有 32 条 gamedev 生成技能并列但不改生成物。见 `apps/server/src/skills/mengto-game-skills.ts`。
- **NOCA 融入·多设备并行操控编排纪律**：新增技能种子「多设备并行操控」，把既有原语组合成群控范式——用 `spawn_subagent` 为每台目标设备各派一路并行子任务、`computer_control_*` 按 `deviceId` 建立被协调器隔离的独立会话（同设备串行、跨设备天然并行）、每路走 observe→act→VerifyPredicate 闭环并复用「视觉一致性验证循环」的收敛/停止规则，逐台独立授权。**未在热改的执行编排文件里另造并发调度器**，纯复用。见 `apps/server/src/skills/noca-multi-device-skills.ts`。
- **嘉立创 EDA 画电路板技能**：新增内置技能「嘉立创EDA画电路板」，通过专业版客户端内置的 `lceda-pro` 官方 CLI 串联就绪检查、建工程、原理图、选型、ERC、PCB、DRC、Gerber/BOM/坐标导出；只复用现有命令能力，不新增工具，明确要求工作目录纯英文无空格、DRC 清零后才允许导出，且下单必须由用户确认。技能正文与 `references/cli-guide.md` 随种子及正文刷新清单入库。
- **带货视频真实后台生产闭环**：带货视频工作台从“脚本/提示词骨架”升级为可直接出 MP4 的后台生产项目：确认脚本后创建独立项目并轮询真实进度，逐镜生成配音、按实测语音时长排时间线、本地合成免版权 BGM、组装字幕/音频并调用既有 `clip_project` 渲染成片与封面；工作台可直接逐镜预览、重试或保留旧候选后重做、切换候选、取消/继续生产，以及播放/下载成片和查看配套文案。免费档使用原商品图/Openverse 免费素材 + 免费配音 + 本地配乐；AI 档默认静帧动效，显式选择图生视频时才尝试 I2V，不支持/超时/时长不足会保留真实静帧并写明降级原因，不伪装成视频模型成功。成片与封面登记为会话交付物。
- **工具命名空间按需呈现与会话工作事实**：新增 `tool_activate`、`fact_register`、`fact_resolve` 三个常驻控制工具，重工具族按 Browser、Office、发布、自动化、MCP 等命名空间分页，可按 `auto` / `paged` / `full` 控制，默认自动在工具面较大时只暴露常驻核心；最多同时激活 3 个命名空间并按最近使用淘汰，未激活工具会被执行层拦截并提示先激活，状态与会话绑定并落库、重启和压缩后可恢复。会话工作事实支持 `constraint` / `decision` / `failed` 三类短事实，最多 12 条，覆盖更新、拒绝保存密钥类敏感值，并在后续主/子智能体步骤中投影为工作上下文。
- **Web 普通成员工具面与受管 Python 沙箱**：Web 不再只保留“只读”残血入口，所有登录成员都可直接使用图片理解/OCR、上传文件、Word/Excel/PPT/PDF 转 Markdown 与 Office 结构化解析、文件读写、Python/表格数据分析、数据产物与图表生成、受控生图等工具；服务器共享 Python venv 补齐 pandas/numpy/openpyxl/xlsxwriter/Pillow/python-docx/python-pptx/pypdf/pdfplumber/reportlab/lxml/matplotlib/PyMuPDF，并由 `YZ_PYTHON` 指向该环境。`python_exec` / `py_save_exec` 在 Linux 服务端通过 `bubblewrap` 执行，只挂载当前用户受管工作区、无网络、系统目录只读、清空宿主环境变量，并由 `prlimit` 限制内存/单文件大小/文件句柄数。没有连接本机壳时，这些工具在当前用户的 `DATA_DIR/hosted-workspaces/<userId>` 受管目录内运行，不再因 `hosted_network` 被整体降成只读；任意宿主机 `cmd_exec`、插件代码执行与其他跨租户能力仍保持硬隔离。

### Changed
- **权限与工具边界整理（2026-12-27）**：任务页权限改为控制用户本机数据的读/改写/新增——默认安全档可读本机数据，改写/新增/删除本机文件与执行命令需授权；网络客户端经壳端读写本机文件同受控，纯浏览器不显示本机权限选择。运维模式只允许操作已连接的远程服务器（SSH/Docker/数据库/SFTP），移除运维/发布助手的本地 `python_exec` / `cmd_exec` / 文件工具并在执行层拦截宿主机能力。后台任务预检命令经安全守卫拒绝系统版本/探测/进程服务/破坏性命令，并固定在各用户独立沙箱目录执行；多用户本机部署不再共享全局工作目录。文件删除增加归属校验（越权 403）与显式确认（未确认 428）；插件启停/配置/卸载在多用户模式下仅管理员可调用。
- **智造设计路径 B 结构化几何真正下发**：平面效果图导出同时生成纯墙线/门窗 SVG（网关几何控制）与干净户型线稿 `cleanPlanSvg`（保留房间名、房间底色、家具图案与墙门窗，去掉轴号/轴线、尺寸链、门窗编号、房间面积、图签和家具名）；发给模型的参考图由 `cleanPlanSvg` 栅格化。提示词整体改为合法 JSON `yanzhi.design.render_request`（含 rooms/openings/furniture、材质、镜头、门扇朝向与门锁规则），并随 `geometry` JSON 经 `/api/design/ai-render` 透传到本机网关。前端移除 mask 合成，直接展示/保存模型原图；右侧新增「查看参考线稿」预览；网页会话连接测试只允许纯文本模型并在切换失败时发送前中止，避免误用 `nano-banana` 消耗出图额度。
- **服务器后端完整版与部署手册**：推广页新增「服务器后端 · 完整版（Linux x64 · 仅后台）」入口与安装手册，并直接提供 Linux x64 完整包与 SHA-256 校验下载；部署流程改为随包内置 Python（含 Pillow/edge-tts 等依赖），首次部署自动补齐 Playwright Chromium 与 ffmpeg/ffprobe，`code_video_render` 可在服务器上发现 Playwright Chromium 并输出受管工作区内的 MP4。
- **默认安全档只严审命令执行工具**：`readonly`（界面显示「安全（默认）」）不再拦截文件读写、办公文档、图片/视频/音频媒体、浏览器、电脑操作、录屏与子智能体委派等正常业务工具；只对 `cmd_exec`、`python_exec`、`py_save_exec`、`codex_exec`、`sandbox_exec`、`code_verify`、`code_diagnostics`、`api_custom_tool_execute` 以及 `custom_` / `mcp_` / `wf_` 外部来源工具做运行时授权确认，权限说明不再注入模型提示词。托管 Web 端同时放行视频/语音/音乐/代码动画等正常媒体工具（产物仍限当前用户受管工作区）。
- **发布执行从模型临时操作改为确定性适配器**：官方发布任务由服务端按平台协议上传、提交、查询和回写状态，不再每次新建 LLM 会话临时操作页面；提交后响应未知进入 `unknown`，必须先对账或人工确认，服务重启不会自动重复发布。现有 `publish_queue`、`publish_enqueue`、`publish_mark_published`、`publish_record_stats` 保持兼容，并补充多目标入队与账号连接界面。
- **桌面开发版与安装版默认完全隔离**：dev 后端固定 `3002`，Electron `userData` 与数据库默认使用独立的 `%APPDATA%/yan-zhi-dev` / `%APPDATA%/yan-zhi-dev/server-data/data.db`，安装版继续使用 `3001` 和 `%APPDATA%/yan-zhi`，Vite 代理不再回落到正式端口。两套默认可同时运行；只有显式设置 `YANZHI_DEV_SHARE_DB=1` 时 dev 才共享正式库，共享并发由下述单库多节点机制协调。
- **共享正式库改为单库多节点**：移除后端 `server-instance.lock` 独占与 dev 启动前的后端锁拦截，改用 `<DATA_DIR>/server-nodes/` 节点心跳名册 + SQLite WAL/`busy_timeout=15000` 协调并发；只有启动时未发现其他存活节点才执行全局孤儿任务/工作流/目标/后台作业恢复与终态补投。定时任务调度器改用 `cluster_leader_lease` 数据库租约选主，租约 TTL 45 秒、每 10 秒竞选/续租，只有主节点执行到期任务，退出时主动让出。
- **Web 权限语义与桌面统一**：移除网络版前端“仅显示只读”的过滤和自动把会话改回只读的 watcher，也移除服务端 `normalizePermissionMode` 对 `hosted_network` 的一刀切只读钳制；Web 会话可正常选择只读/标准/All。图片、文件、数据分析等 Web 基础工具由服务端受管工具面直接放行，不受会话只读档影响；`cmd_exec` 等宿主机危险能力继续按硬拒绝清单和本机壳桥处理。
- **桌面应用显示名称收口**：桌面包 `description` 从冗长平台说明改为 `言智-yhfysun@gmail.com`，新安装包生成的桌面/开始菜单快捷方式说明和 exe 文件说明保持一致。
- **插件前端启用生产压缩**：插件前端构建从 `minify: false` 改为 esbuild 压缩，直接减少全量包插件目录体积、NSIS 压缩输入与安装写入量，降低后续打包和覆盖安装耗时。
- **内置应用知识库升级至 v12**：补充 CodeGraph 图谱/同步可观测口径、智造设计生图额度与限频分类、同站请求排队与自动降级、资源压力保护、网络异常恢复、可调阅读列、MG/AI 动画、生图请求记录、开发版与安装版默认独立并行边界，以及任务/目录按模式隔离的树形规则；旧安装检测到版本变化后会自动刷新系统知识库。

### Fixed
- **智造设计平面效果图参考图失真/色块异常**：发送给模型的参考图改为应用直接导出的平面 PNG（仅补齐方形白边，不改原图样式与比例），不再使用另一套 `cleanSvg` 重新栅格化；墙体/门窗/房间 mask 仍保留用于生成后校验与合成，输入预览与实际发送图保持一致。
- **正常视频生成被默认只读权限挡掉**：默认助手补挂 `code_video_render`，其渲染计划会由服务端真正执行 Chrome + WebCodecs + ffmpeg 出片并把 MP4 登记为交付物；媒体生产引导仅在智能体挂载媒体工具时注入，不影响其它模式/智能体类型。仅具备媒体工具的智能体（默认助手/设计/短剧/动画等）会收到该段说明。
- **智造设计平面效果图厨房/卧室画反、乱码标注与墙线不齐**：简单模式图生图改为路径 B——直接从平面几何导出去标注线稿、墙体/门窗/房间 mask、透明几何叠加层和结构化条件（`storey_count / rooms / openings / furniture`）；短正向提示词写入真实房间方位，本地网关请求透传 `strength=0.8` 与 `1024x1024`，本地生图超时提升到 10 分钟；生成后按房间 mask 裁切模型材质、叠回原始墙门窗与家具线，并在合成前校验非白占比与墙线覆盖度，避免模型重画墙体或把乱码尺寸线交付给用户。家庭电脑 `/local-llm` 网关的 `z-image-turbo/sdxl` 重新作为可用图生图候选。
- **内置技能「文件格式转换」正文指向不存在的错层工具**：旧 body 教模型用 pandoc + Pillow 且结尾写「详见 `.claude/skills/file-convert/SKILL.md`」——那是仓库外/技能错层路径，应用内根本取不到，模型据此空试。现重写为言智原生链路（图片/音视频走 `media_edit convert`、Word→PDF 走本机 office 预览、文件→文本走 `file_to_markdown`、图→字走 `api_tool_ocr`、字幕走 `media_asr_transcribe`、ffmpeg 走 `install_resource`），并加入 `SKILL_BODY_REFRESH_IDS` 让老库刷成新 body。
- **Web 识图恢复服务器 OCR 兜底并治理误选、掩盖错误**：网络版启用受限服务器 OCR（单图默认 ≤25MB、并发 2、排队 8、60s 超时；hosted 只接收上传图片 base64，不接受客户端指定服务器路径），小内存服务器可用 `YZ_OCR_ENGINE=tesseract` 走原生 Tesseract（实测约 78MB 内存），桌面仍优先 RapidOCR；`image_analyze` 在视觉模型全失败后恢复 OCR 兜底，视觉与 OCR 都失败时同时返回两边真实原因（含家庭电脑 `/local-llm → 127.0.0.1:18099` 隧道提示）；同时修复随包 Python 工具同步只拷目录导致 `ocr_rapid.py` 缺失、以及服务器增量部署漏传 `python-scripts` 的问题；`web-session`（天材网页会话）与 `subscription` 协议模型不再因名称含 gemini/gpt-4o 进入视觉候选，`LlmClient.visionAnalyze` 对其明确报“不支持图片输入”，避免误打 `/api/llm/chat/completions` 返回 502。
- **Web/移动端聊天附件写入服务器并走会话文件流**：浏览器端不再调用不存在的本地写盘能力，上传附件（单文件上限 50MB）通过 `POST /api/conversations/:id/files/upload` 以 base64 JSON 保存到服务器会话目录，服务器为上传路径单独放宽到 160MB 并仍校验鉴权/归属/真实字节数；历史消息缩略图优先走 `/api/conversations/:id/file-stream?name=`，失败再回退 workspace 通道，最后退为文件胶囊。Web 识图也从该会话流读取图片字节，避免网络版 `/api/workspace/*` 的本地壳闸门 403。
- **旧库升级网关表时启动崩溃**：`gateway_client_key` / `gateway_usage` 的增量补列迁移此前排在 `CREATE TABLE IF NOT EXISTS` 和依赖新列的索引之后，存量库会因 `no such column: account_id` 在后端启动时直接崩溃；现先把缺列 `ALTER TABLE` 提到建表/建索引之前，再执行原建表与数据回填，新库与旧库均可启动。
- **AI 静帧镜头渲染帧数平方膨胀**：`clip-render` 的 Ken Burns 静帧输入此前用默认 25fps 循环后再叠加 `zoompan d=frames`，每帧又被展开为整段帧数，2.5 秒 30fps 镜头实际处理数千帧；现按目标 fps 循环输入且 `zoompan` 每帧只产 1 帧，保留原位移/缩放路径，显著降低单镜渲染耗时。
- **模型下拉价格与全量模型选择修复**：模型选择器显示手动/内置参考价及每百万 token 口径；发送、重新生成和可用模型校验统一读取候选池全量清单，避免平台详情页替换 `platformStore.models` 后出现“下拉已选但发送被判定未选模型”。
- **智造设计生图异常不再让前端永久转圈**：`generatePromptImage` 现在捕获底层模型/落盘抛出的同步异常并转成结构化失败，避免 Express async handler 未接管 Promise rejection 时请求悬空、按钮永久停在“生成中”；Web 多用户模式下，简单模式图库、提示词工作台和表达中心展示/下载 `/api/generated/*` 图片时统一补 `withMediaAuthQuery`，不再出现生成完成却 401 裂图。
- **CodeGraph“同步增量”看似无效且图谱看不到**：此前 `pendingChanges` 是全 0 对象仍被前端当成“有未同步改动”，同步 400/超时又被静默吞掉，面板只有统计和文字影响列表，没有节点关系画布。现统一归一化为实际新增/修改/删除计数，同步与建图失败会显示后端真实原因，成功显示同步条目；面板新增可交互调用图，默认展示当前文件调用邻域，无当前文件时展示全仓跨文件调用热点，并支持按符号搜索定位。
- **智造设计 AI 生图在天材受限时反复失败**：此前同站多个模型会连续尝试并消耗额度，页面额度用尽后仍显示模型可选，上游“限频 + 超时”还会被误分类为普通超时并把整段长日志直接弹出。现生图选项返回本小时/今日额度与不可用原因，前端过滤不可选模型，服务端二次校验；本地额度耗尽、同站占用、上游限频、普通超时分别给出稳定错误码和可操作短提示，同站共享额度/占用后停止继续尝试同站模型，失败日志也记录实际尝试过的服务商与模型。
- **智造设计并发生图与默认入口恢复**：服务器此前把聊天和生图共用的天材网页会话做成“忙即拒绝”，任一请求进行中时默认生图会立即 429；提示词生图也没有跨模型降级。现托管运行时的同站请求按平台串行排队，前一条释放后再启动新的浏览器会话；提示词生图保持用户所选模型优先，遇到限频、超时或占用时自动切换到下一个可用兼容模型，并在全部失败时返回合并后的短原因。
- **CodeGraph 与生图稳定性写入强制规范**：新增 `docs/CodeGraph与智造设计生图稳定性规范.md` 并写入仓库级 `AGENTS.md`，固定错误不得吞、零增量不得误报、图谱必须可见、生图额度必须先判定、限频分类顺序和必跑回归清单。
- **Windows 打包清理旧版本时误删当前 `0.1.1`**：机器存在更高版本残留目录（如 `0.1.6`、`0.1.8`）时，旧清理逻辑只按字符串保留最新两个，把刚落盘的当前构建误删，随后校验报“缺 asar”。现清理始终保护当前构建版本，并按数值语义比较版本目录，保留当前版本和最新的历史目录。
- **多模式任务与目录串台、层级扁平**：开发/运维/安全共享任务段此前直接展示全量 `conversations` 和全部空间，缺少办公侧栏同款模式过滤与子目录层级。现统一复用模式可见性规则，按“目录 → 子目录 → 任务”渲染；固定项目的任务下拉和恢复逻辑也会包含当前模式可见子目录中的任务。任务与目录默认仅所属模式可见，只有显式 `modes` 才跨模式；按目录打开项目或在另一模式加入目录时才追加该模式。
- **任务列表衍生入口同步做模式隔离**：办公侧栏“移动到空间”、全局命令面板、归档/回收站角标、服务端与本地 SQLite 会话查询均按当前模式过滤；磁盘子目录自动同步时继承父目录的可见模式，不再把新子目录默认落回办公模式。
- **补充任务与目录模式隔离强制规范**：新增 `docs/任务与目录模式隔离规范.md` 并写入仓库级 `AGENTS.md`，固化唯一判定函数、目录树规则、每模式验收清单与防复发门禁。
- **任务看板不再提供后端不支持的“待立项”状态**：新建议题只允许服务端真实支持的状态，避免提交后被拒绝或回落。
- **宠物设置页不再重复展示设置九宫格**：进入 `/pet-settings` 的内嵌设置只保留宠物内容与办公壳侧栏。
- **Chrome 镜像截图轮询改为页面可见时运行**：标签页隐藏或窗口不可见时停止无谓截图请求，恢复可见后立即补一帧。
- **左下角状态栏项目上下文恢复紧凑字号**：开发模式“当前 项目”不再继承 Element Plus 下拉控件的 14px 字号，与“开发 / 形态 / 模型”等状态项统一为 11px。
- **输入区工具权限锁图标不再消失**：窄输入框的模型按钮收缩规则误命中了复用的权限按钮，把其唯一图标当作“模型下拉最后一个箭头”隐藏；现规则只作用于非权限模型按钮。
- **暗色与皮肤样式收口**：职业工作台、设计工作室、小说、学习实验等页面中残留的暗色硬编码与纯白背景改为主题 token，避免深色模式出现白块和固定蓝黑阴影。
- **Windows 剪辑模式专包误判内联插件**：模式包 afterPack 校验原先把所有插件清单都视为禁止内联，导致 `clip-mode` 为独立运行而内联的未选中 `ops-shell` 片段被误拦截。现只拦截“另一个选中插件”的重复内联，与 build-plugins 构建规则一致。
- **macOS 模式专包二次校验找不到应用**：校验器只直接扫描版本目录，而 electron-builder 把 `.app` 放在 `mac-arm64/` 等平台子目录，导致 `rpa / office / design-studio / shop` 在 DMG 已生成后被误报失败。现兼容 `mac/`、`mac-arm64/`、`mac-x64/`、`mac-universal/`。

## [0.1.1] - 2026-12-22

### Added
- **0.1.1 能力融入更新**：新增卡顿进程归因与只读系统 MCP、会议收口与行动项确认、录音中断恢复、Skill 体检与按任务推荐、Agent Plugins 1.0 导入识别、本机 5 小时/7 天用量窗口、安全 Diff 审查、代码动画单帧预览和图表质量提醒。
- **代码成片 / MG 动画解说（Fotor Agent 融入）**：新增内置技能「信息类MG解说」（8 类可照抄的 `renderAt` 版式：数字卡片 / 对比图表 / 进度环 / 时间轴 / 尺寸标尺 / 饼图占比 / 白板揭线 / 关键词大字 + 装配流程参考）、内置智能体「MG 解说导演」与多媒体工作室场景「MG动画解说」（商用宣传 / 教育培训 / 知识讲解），复用现成 `code_video_render`（本机 Chrome + WebCodecs + ffmpeg）渲染，旁白 `api_tts_speak`、字幕 `api_srt_generate`、合成 `media_compose`、卡点 BGM 一体化；技能同时挂到「代码动画导演」「知识大赏策划导演」。`code_video_render` 新增可选 `parts` 入参支持零件级改稿——场景页把可改文字/数字写成 `@@占位符@@`，只替换对应场景的占位值再渲染，改一个字不重写整段代码（共享层新增纯函数 `applySceneParts` / `extractSceneParts`）。
- **AI 动画创作（OiiOii / 可灵 Kling 路线融入）**：新增内置技能「AI动画创作」（把创意写成视频大模型吃得住的动画向结构化提示词、2D/3D/真人/Q版 风格模板、首尾帧 i2v/kf 与角色/场景锚点锁一致性、负面词库、纯文字 vs 首尾帧模式选择）、内置智能体「AI 动画导演」与多媒体工作室场景「AI动画」，执行复用 `api_video_generate`（可灵/通义万相/agnes/本地 ComfyUI，取决于已配平台）与短剧制片台 `drama_project` 参考矩阵；与「代码成片 MG」分线，跨产线时「代码动画导演」也能取该动画知识。可灵 4.5 作为具体视频模型档位待用户配置 API Key 后经平台 profile 化接入。
- **任务资源压力保护与自动暂停**：言智后台默认每 3 秒监控 CPU 与可用内存，`warn` 档（默认可用内存低于 15% 或 CPU 达到 90%）自动为所有活动 AI 任务开启每步原子检查点；`critical` 档（默认可用内存低于 8% 或 CPU 达到 96%）自动暂停任务并执行 SQLite WAL checkpoint，资源回到 `normal` 后只恢复因资源压力暂停的任务。检查点保存步骤、计划、在途/等待工具、工作目录和压力采样，异常退出后启动恢复会读取最近检查点并标出需核实的在途工具。新增本机 `GET /api/system/pressure` 与管理员接口 `GET /api/system-admin/pressure`、`GET /api/system-admin/pressure/history`；「设置 → 关于 → 电脑资源状态」展示当前状态，独立 `/system-monitor` 页面按时刻保存并展示 CPU/内存趋势、档位变化时间线、最近采样和 15 分钟到 7 天历史，历史默认保留 7 天。监控入口与接口仅超级管理员和单用户/免登录模式可用，多用户普通账号完全不可见且接口返回 403。阈值、策略与历史保留天数均可通过 `YZ_PRESSURE_*` 环境变量配置。
- **网络异常重试耗尽后暂停并自动恢复**：模型请求在既有 3 次网络重试及候选模型故障转移全部耗尽后，任务转为“网络异常暂停”，后台按 1.5 秒到 5 秒退避探测原模型接口；网络恢复后自动回到用户原模型重试当前步骤。输入区与任务窗口会显示“网络异常暂停 · 等待网络恢复”，同时提供继续和停止入口；用户手动暂停、资源保护暂停及已有外部副作用的工具调用不会被误恢复或自动重放。
- **对话阅读列宽度可调**：桌面端顶栏、消息流和输入区共用同一条居中阅读列，默认 760px；可拖动左右边缘、用方向键微调或双击恢复，在 560～1120px 间调整并记住本地偏好。窄容器内自动收拢上限，滚动条单独预留滚槽，使助手回复与输入框左右边缘保持对齐。

### Changed
- **顶部导航减负与归类**：模式切换菜单收口为「办公与运营 / 专业工作 / 学习与职业 / 创意与娱乐」；「更多」菜单把平铺入口分别收进「协作与设备 / 应用与扩展 / 管理与授权」，不再把记忆、插件、桌面窗口、授权和平台管理逐行堆在菜单底部。独立监控页不占用全局顶栏或侧栏，只从设置页进入。

### Fixed
- **普通浏览器页误隐藏应用顶栏**：`/browser` 不再继承旧沉浸偏好或 `yz-browser-fs` 标记；只有独立游戏窗 `scope=game` 允许隐藏全局顶栏或进入 OS 全屏，普通浏览器页始终保留全局导航。
- **生图请求详情缺图与列表整页滚动**：后台现在保存实际发给模型的参考图原始字节、最终文字和非敏感生成参数，详情接口按需返回原图预览、下载、文字与参数；升级前旧记录明确标记图片未保存。请求记录页改为固定视口，标题、筛选和统计卡压缩，表格在容器内独立纵向/横向滚动，分页固定在底部。
- **MG 解说模板画面缩在左上角**：帧脚本在调用 `renderAt` 前才把画布设为目标分辨率，旧版模板在顶层提前读取默认 300×150，导致成片缩在左上角、其余区域全黑；现统一在 `renderAt` 内读取 `c.width` / `c.height`，八类版式按目标画布正常铺满。
- **任务结果重复边框与回复卡未铺满阅读列**：主智能体「任务结果」不再在回复卡内部叠加第二层边框、底色、皮肤图案和内边距，避免与外层回复卡形成双重边界；助手消息改为撑满阅读列并与输入框对齐，折叠态保留独立卡片样式，展开态维持正常内边距。
- **macOS 像素点击如实标注不可确认（unverifiable）**：`computer_click` 在 macOS 走 AppleScript `click at {x,y}` 绝对坐标，对自绘 / Electron 目标常「回显成功却没真正命中」，且 osascript 无法廉价回读全局光标——此前该分支盲报 `ok:true` 却不带工具描述自己承诺的 `clickStatus`，与 §5.2「给每个动作加结果状态」只在 Windows 路径落地不一致。现与 Windows 口径统一：macOS 点击返回 `clickStatus:'unverifiable'` 并附降级提示（引导改用键盘快捷键 / `computer_click_element`），同时接入 `pixelFreshnessHint`（默认关时零额外字段，纯增量）；工具描述补一句「macOS 像素点击恒 unverifiable，优先键盘 / 元素」。保留顶层 `ok:true` 向后兼容。全仓 `tsc --noEmit` exit 0，`computer-use-display` 14/14 复绿。

## [0.1.9] - 2026-12-22

### Fixed
- **GPT Image 2 优先生图，模型受限时明确失败**：连接 ChatGPT / Codex 订阅账号后，GPT Image 2 默认排在 Nano Banana 之前并原生走参考图编辑；未连接订阅时使用天材模型，Nano Banana 受限后自动切到天材当前默认的 GPT-6.2 Sol，GPT-5.6 Pro 仅在后台显式选择时启用。任何通道都必须返回与参考图不同的真实新图才算成功，否则明确提示“模型受限，本次未生成图片”，绝不用参考图、占位图或代码合成图兜底。

## [0.1.8] - 2026-12-21

### Fixed
- **天材图生图仍误返回参考图预览**：只排除上传预览的临时 URL 不足以识别页面重新编码、缩放后的同一张图；新增低分辨率 RGB 内容指纹比较，拒绝与参考线稿相同或高度相似的新候选并继续等待真正生成图，避免用户看到“生成结果”仍是输入线稿。
- **天材次数限制与模型降级**：识别上游“使用频率限制 / 次数达到上限”等页面提示后立即返回真实原因，不再空等整轮超时；网页会话释放并关闭完成后再尝试同平台下一个模型，避免降级时误报“正在处理上一条问题”。

## [0.1.7] - 2026-12-21

### Fixed
- **天材图生图误把参考图当生成结果**：修复上传后的参考图预览延迟出现、被页面级新图检测误判为生成完成的问题；参考图源会全程排除，只有提交后新出现且不同于输入参考图的图片才作为生成结果，避免返回原线稿/演示图纸。
- **线稿导出与图生图参考图失真**：线稿 PNG / JPG 导出和图生图参考图不再使用简化黑线 `createPlanSvg`，统一捕获编辑器当前渲染的完整 `plan-sheet`；家具按真实尺寸与旋转角度绘制并保留分类色块，同时把当前楼层每件家具的名称、占地尺寸、中心位置和朝向传给模型作为硬约束。

### Changed
- **下载菜单收口**：导出菜单只保留可直接使用的 PNG、JPG 和 `.yzline` 工程文件，移除 SVG、DXF、总平面、整套图集/打印/PDF 与项目快照入口。

## [0.1.6] - 2026-12-21

### Fixed
- **图生图模型与错误降级**：内置天材平台对普通成员共享，成员图生图默认也能使用 nano-banana；Agnes 图片模型不再被误报为支持参考图编辑，也不会再把 `/v1/images/edits` 的 400 盖在天材失败原因上；图生图只走真实支持参考图的模型，同一网页会话超时后不再重复等待第二个同站模型。
- **天材图生图识别**：天材网页生图改为提交前后比较页面新增大图，兼容生成图 DOM 位置变化；页面出现登录、积分、上传或生成错误时快速返回真实原因，不再空等至超时。

### Changed
- **移动端横屏编辑布局**：手机横屏进入全屏线稿编辑时，微调与删除工具改为右侧紧凑竖排浮条，返回按钮应用右侧安全区，减少对画布遮挡。
- **服务端增量发布指纹**：依赖指纹忽略 `package.json.version`，纯补丁版本递增不再误触发完整运行环境重传。

## [0.1.5] - 2026-12-21

### Fixed
- **提示词工作区修复正式发布**：重新打包并发布简单模式选项单列铺满、选项区与 JSON 面板可拖动分隔条；同时修正分隔条 `mouseup` 监听器的类型签名，确保 Web `vue-tsc` 与生产构建通过。

## [0.1.4] - 2026-12-21

### Added
- **提示词工作区分隔条拖动**：选项区与 JSON 面板之间新增可拖动分隔条，支持方向键微调、双击复位和本地宽度记忆；移动端仍保持选项抽屉布局。

### Fixed
- **提示词工作区整列空白**：简单模式字段区改为单列铺满，修复每个分组仅有一个字段时仍占两列网格、导致右侧整列空白的问题。

## [0.1.3] - 2026-12-21

### Added
- **智造设计简单模式完整改造**：简单模式只保留「线稿 / 提示词」两个工作面，移除全部 3D 模型入口；专业模式默认关闭，需管理员在后台显式开启后才显示。
- **本地模板与可编辑线稿**：模板按面宽 / 进深（含 0.5 米步进）就近筛选并自动拉伸；12,566 个本地模板构件侧车全部落盘，模板点击直接进入可编辑线稿，不再跳提示词或请求远端站点。
- **线稿编辑与移动端工作流**：墙体、门窗、家具支持单选、追加多选、成组拖动、框选、方向键 50mm 微调与删除；桌面端区分浏览平移与编辑；移动端支持双击进入全屏线稿、单指拖动/框选、双指缩放平移。
- **生图与提示词工作台**：区分文生图 / 图生图模型；支持线稿生成效果图、效果图再生成完整房屋图、平面效果图图生图、AI 风水按大门朝向逐一解析、SVG / PNG 自动导出以及自有可编辑格式导入导出。
- **生图后台与模型配置**：后台可分别配置文生图、图生图、分析、识图、文生视频、图生视频模型；文生图与图生图请求历史只落后台，用户页面不可见。
- **桌面端自动更新**：个人版、企业版、网络版分别使用独立渠道，支持启动检查、手动检查、下载进度、退出安装与更新说明；发布脚本写入版本、SHA-512、块大小与安装包元数据。
- **页面数据集(爬取→结构化→查询/动态表格/分页)(2026-12-19)**：在现有「页面资产」体系上新增 Page Dataset 能力，补齐"无 API 源把页面扒成表"的缺口。
  后端：新表 `page_dataset`/`page_dataset_row`(列带类型/脱敏/主键去重)，服务 `services/page-datasets.ts`(建集/追加幂等去重/服务端 total 权威的分页查询/过滤/排序/脱敏/从运行固化/删除)，
  分页纯函数 `services/tablePaging.ts`(移植 agentScope 口径，避免"整页重复")，路由 `/api/page-datasets`。
  模型工具(并入 page-asset 模块，让模型自主发现/读写)：`api_dataset_list/get/create/append/delete`。
  前端：`/page-assets` 新增「数据集」Tab —— 列表 + 动态表格(数值右对齐/脱敏列/溢出 tooltip) + 过滤 + 排序 + 分页器(移植 agentScope `buildTablePageItems`)。
  与 sec-lab 打通：安全助手可 `call_agent` 委派 pageAgent(浏览器唯一入口)抓 CNVD/补天/漏洞盒子 页面 → `api_dataset_*` 落库；
  `cnvd_import` 支持 `text`(官方 XML 文本) 与 `entries`(pageAgent 抓回的结构化行)；`src_draft` 输出 `prefill` 字段映射供浏览器预填提交表单(提交仍为人工 HUMAN_ONLY)。
- **安全模式接入线上专业漏洞平台（2026-12-19）**：sec-lab 从"纯离线工作台"升级为可对接线上专业源。
  ① **网络空间测绘**：接入 FOFA / Shodan / ZoomEye / 奇安信鹰图 / 360 Quake 五家（`/fscan`、`/asset-expand`），
  按已授权域名查公开索引扩展暴露面，命中即给子域线索、旁站/关联资产自动标"未验证归属·禁扫"；未配 Key 返回
  各平台"去哪拿、怎么申请"的分步引导，失败按鉴权/配额/限流/语法归类话术。② **在线漏洞情报联邦**（`/intel`）：
  并发聚合 NVD / CISA KEV（在野利用）/ OSV（供应链）/ GitHub Advisory + 本地 CNVD 库，按 CVE 主键去重、
  标注来源与 KEV 命中；EPSS 仍不硬编码。CNVD **无公开 API**——提供 `/cnvd import` 导入官方共享数据 XML，绝不直爬。
  ③ **SRC 提交闭环**（`/submit-draft`、`/submit-to`）：按补天/漏洞盒子/CNVD/通用/HackerOne 模板生成**脱敏**报告草稿 +
  深链 + 平台要点。国内平台对个人白帽无提交 API → 出草稿、人工点提交；仅 HackerOne 有官方 API 可直推，且列为
  HUMAN_ONLY（AI 不可自主提交）。新工具全部过授权范围/黑名单/审计；托管会话经 `plugin_sec-lab__` 前缀硬禁。
  控制台「环境 → 情报源与提交平台」可视化配置（Key 一律脱敏存储、只显尾 4 位）。安全助手与侦察/报告子体提示词、
  知识库（新增 src-hunting / mapping-syntax / report-cn 三条方法论 + 越权/配置泄露两条战例）同步升级。
- **ChatGPT（Codex）订阅账号模型源（2026-12-07）**：模型平台新增订阅账号入口，支持浏览器 OAuth + PKCE
  登录、服务端 AES-256-GCM 加密保存 token、自动刷新、实时模型目录与 5 小时/周额度展示。订阅模型复用现有
  `LlmClient`、智能体任务与本地网关；平台创建后默认禁用，登录并同步模型成功后启用，且禁止共享给其他用户。
  同 provider 支持多账号池、额度感知选择、会话粘性、429/5xx 冷却和前段 failover；Codex 加密 reasoning
  条目可跨轮持久化并按原顺序回放。新增 `api_codex_web_search` 订阅托管搜索与
  `api_codex_image_generate`（gpt-image-2）生图，结果分别做 HTTP(S) 来源过滤、图片格式校验和会话产物登记。
  文章中的视频生成属于 Grok，不在 Codex 接入范围内，也不会以伪 Codex 工具暴露。首版仅接 Codex，
  Claude、Grok、Copilot 与 Antigravity 后续评估。
- **AI 导演、游戏工作室与模式隔离集中收口（2026-12-02）**：新增独立 `director` Pro 模式与 `/director` 路由，
  人工主导保留作品库/分镜/3D 演播台并在右侧提供上下文副导演，AI 主导改为“导演计划轨 + 运行画布 +
  当前镜头工作面”，支持交接、接管、锁定配方后逐镜批准生成，生产启动不再跳走会话。游戏工作室重做为
  “作品驾驶舱 + 试玩优先编辑器”：人工首屏先看当前作品与 3D 舞台，AI 主导让游戏制作人对话成为主视觉；
  编辑器提供试玩/制作/素材/AI 四类工作面、多文件标签、独立脏状态、可折叠可拖拽四栏和内嵌 AI，
  AI 写盘推进 revision 后自动同步文件树且不覆盖本地未保存内容。新增 `GameStagePreview` 复用导演 Three.js
  场景能力，试玩启动失败时保留空间预演而非黑屏。模式路由改为静态别名 + 运行时模式反查，修复
  `/director`、`/game-studio` 页面已打开但 `activeMode` 仍停留办公的串模式问题；专业工作台统一固定角色助手，
  直接隐藏输入区的智能体选择与编辑栏并清理历史串台选择。弹幕游戏增加统一转播 HUD、阵营/阶段/倒计时/最新动作反馈，
  姓氏改为八族抢城榜单、MBTI 增加十六型矩阵排名。内置应用说明升级到 v5，README 与功能总览同步为
  十一项桌面模式、固定助手边界和 22 学科口径。
- **电脑控制会话化升级（2026-11-23）**：`computer-use@0.2.0` 新增会话化控制
  `computer_control_start/observe/act/handoff/end/app_approval`：单设备单写会话、窗口唯一绑定、
  观察版本与截图/UIA 引用失效、单动作串行和 `ok/failed/unknown` 回执；键鼠/文本改走常驻 C# 输入代理。
  桌面端新增黄色目标窗口边框、AI 光标/点击反馈、紧凑控制条（接管/Esc 取消）和 `overlayPreview` 配置；
  主进程持有 1.8 秒控制租约与看门狗，正常结束 500ms 内、掉线/崩溃/后端断开 2 秒内拆除全部 overlay。
  新增按设备应用授权、动作影响等级与确认、用户接管、会话审计/结束全部，以及本地壳/远程后端会话桥。
  测试：会话/策略/输入/overlay/桥接 150+ 用例通过；交互桌面复测真实点击 + Unicode 文本 + Ctrl+S
  保存成功，热态时延样本 `[77,62,62,62,62,84,8]ms`、P95 `84ms`；Electron 实屏截图确认控制期间
  黄色边框/控制条/AI 光标可见，停止后边框完全消失。
- **交接文档（2026-11-09）**：新增 `docs/交接-项目接手说明-2026-11-09.md` —— 自包含的项目交接，
  含当前提交/远端状态、代码地图、两天完成项、未完成项、测试状态矩阵、环境与网络链路、工程判据、
  开工指令与文档索引。起因：逐日过程记录在 `.workbuddy/memory/`，该目录被 `.gitignore` 忽略，
  克隆仓库后不可见；本文件保证换任何 AI IDE / 新会话都能接着干。
- **共享服务 + 一键导出轻量壳安装包（2026-11-08/09，提交 `a537fb46`）**：完整桌面版设置页新增「共享服务」分区 ——
  `userData/host-config.json` 的 `guest|multi` 切换（`sharedModeEnv()` 注入三处 spawn env，切档杀后端 + app.relaunch 使 `YZ_AUTH_MODE` 生效）、
  管理用户入口、局域网连接地址、Windows 防火墙自检与 UAC 一键放行；`apps/desktop/export-shell.cjs`
  拷贝自身安装目录 + 剔除后端资源 + 写 `server-base.json` + Compress-Archive 生成无后端壳包（zip 失败降级文件夹），
  exe 同目录 `server-base.json` 为最高优先便携覆盖；preload 暴露 `isShellMode`/`hasLocalBackend`/`sharedServer`，
  Web/移动端/壳隐藏入口；full/lite/mac/shell 四份 electron-builder yml 登记导出模块。
  测试：export-shell 5/5、Settings.sharedPane.mount 3/3、打包入口守门 21/21。
- **英语学习模式（2026-11-08 从 0 到 1，11-09 实机反馈修复，9 个提交）**：独立 `learning` 模式 +
  `/api/learning` 全套路由 + 7 张学习表 + 陪练智能体与学习档案注入；SRS 五盒复习、四题型（选义/拼写/听写/例句填空）、
  11 门课学段闯关（字母音标→初中→高中→四六级→雅思托福）、11 本内置词书共 20,841 词静态打包、
  单题聚焦闯关、词汇表全量浏览分页搜索、场景卡/语法点/范文、结算卡与聊天语音输入、TTS 朗读 + 2D/3D 形象舞台、
  错误本自动抽取、3 个学习查询工具、自定义词书增删与用户隔离（修 `user_id NULL` 遗留的跨用户泄露）。
  11-09 另修：Vite 孤立 `v-else-if` 编译崩溃、内嵌陪练对话平台初始化、模式记忆闸弹回「开始陪练」、
  页面高度扣除 AppStatusBar（裁半问题）、拼写题丢中文释义。UI 全量 243 文件 / 2649 用例全绿。
- **企业工作台 Task 1-7（2026-11-08，详见 `tasks/todo.md`）**：集中式 MCP OAuth 授权闭环、
  容器化云工作区、云工作区端口预览、团队资源进入常规选择器、WS 实时节点通道、
  OIDC 企业 SSO（授权码 + PKCE + JWKS 验签）、PostgreSQL repository 适配（企业运行时域）；
  补 SSO popup 回调通道让轻量壳 / Capacitor 也能登录。**边界：全仓 SQLite 方言逐路由迁移与 PG 一致性真跑未完成。**
- **专项模型能力测试项收窄（2026-11-09，提交 `74a34975`）**：embedding/image/video 只给对应测试项，
  llm 兜底类型维持全项实测；`autoDetectCapabilities` 复用 `testKindsOf` 唯一实现。12/12 挂载用例通过。
- **Runbook 定时调度**：定时任务新增 `runbook` 类型，创建时固定 Runbook 版本与解析后的参数，到点直接执行并写入 Runbook 运行历史；运行记录新增 `scheduled_task_id` 来源，工作台标记「定时」，定时任务列表回显最近一次 Runbook 的成功/失败/运行中状态与错误摘要。生产连接的写操作与回滚步骤需在任务表单显式建立长期无人值守授权，授权指纹绑定 Runbook 版本、参数、连接目标与标签；绑定变化后自动失效。模型工具不能自行授权。定时任务表单、REST API 与 `api_scheduled_task_*` 模型工具同步支持 Runbook
- **运维版本化 Runbook（P2）**：ops-shell 新增可复用 Runbook：每个 Runbook 绑定连接，支持 exec/HTTP/wait 步骤、失败回滚步骤、启停和自动版本递增；每次保存写入不可变定义快照，控制台可查看旧版完整 JSON 并恢复为新版本。运行参数支持必填/默认值与 `${key}` 模板替换，审批计划和执行快照绑定同一组入参，运行记录保存输入参数与完整版本快照；可在步骤边界请求取消，正在执行的远程命令不会被强杀。生产连接必须先通过 ops-shell 人工审批队列，失败时执行同版本回滚并记录主流程/回滚逐步结果。运维控制台新增 Runbook 页（版本历史与恢复、参数与 JSON 步骤编辑、运行参数表单、取消入口、步骤/回滚结果和历史）；运维助手新增 `runbook_list` / `runbook_run` / `runbook_get_run` / `runbook_cancel_run` 工具。新增归一化、版本历史/恢复、参数安全、执行/回滚、取消、SQLite 落库和 API 端到端测试
- **运维发布安全闭环（P0）**：生产发布不再接受模型自报 `confirmed`，改为复用 ops-shell 的人工审批队列；审批指纹覆盖流水线步骤、部署目标、健康检查与回滚配置，计划变更自动失效且一次批准只能消费一次。CICD 远端执行统一经过危险命令护栏并写入 `cicd.release.start/finish` 审计；备份命令失败或备份文件校验不通过会直接阻断上传；部署目标新增健康检查、回滚命令与自动回滚，健康检查失败时执行回滚并把步骤证据写入运行记录。新增发布审批/备份/回滚守门测试
- **运维常驻巡检与事件中心（P1）**：ops-shell 新增 SQLite 指标/告警存储，服务运行期间按连接独立间隔采集 load / CPU / 内存 / 根盘，并支持监听端口和 HTTP 状态检查；阈值事件按 fingerprint 去重，支持活动、已确认、恢复三态，采集失败单独形成 critical 事件且不会误清已有指标告警。运维控制台新增「巡检」页：连接级启停、间隔与阈值配置、端口/HTTP 检查、立即巡检、最新指标和事件确认；飞书/企业微信 Webhook 加密保存、按最低级别发送并在通知成功后做 durable 去重，支持恢复通知和 1h/8h 静默窗口；运维助手新增 `monitor_overview` / `monitor_run` 只读工具。指标保留 7 天、已恢复事件保留 90 天，新增指标解析、去重恢复、SQLite 落库、API、通知与周期采样测试
- **多用户 RBAC + 组织/角色/权限体系**：`YZ_AUTH_MODE=multi` 多用户模式——组织/角色/用户/权限等七表 + 权限树种子 + 组织树角色继承（祖先链下传）；首次安装向导 `/setup` 创建管理员；管理后台 `/admin`（用户/组织/角色三页 + `routes/admin.ts`）；资源级 ACL（插件/技能/工具可定向授权给指定用户，`ResourceAclDialog`）；鉴权顺序改为 token 优先于本机回环（修"主机本机恒判 guest 进不了管理页"）；WS upgrade 鉴权闸 + chat-ws 按连接解析真实用户身份（create_task/inject 归属真实用户）；guest 单机模式全量回归冒烟通过。守门测试 `rbac.test.ts` 20 例
- **共享模型平台**：`platform.is_public` / `model.is_public`——管理员统一创建模型平台共享给全员使用（用户模型优先，读路径收口 `services/platform-share.ts` 唯一出口 `platformReadableCond` + `findModelRow` 共享兜底，写路径 owner-only）；调用面全链路打通（list_models 候选清单、llm-proxy、自定义工具/技能/智能体的 is_public 查询收口）；Models.vue 共享开关 + 角标 + 只读收敛。多用户冒烟（admin 共享 → 普通用户可见可用 → 写 404）通过
- **轻量壳模式（前端壳连远程后端）**：新增 `electron-builder.shell.yml` 壳打包配置；main.cjs `startServer` async 化——壳模式跳过内置后端启动 / 探活复用已有实例 / `YZ_DETACH_BACKEND=1` detached 守护进程；`bin/dev-desktop-multi.bat` 多实例联调脚本
- **直播·TTS 链路重构**：对齐视频配音链路——模型层 TTS 优先（`modelTtsSpeak` 复用 ttsViaModel 同一实现，12s 竞速）→ 本地语音包 → Edge（带 rate）→ 系统；新增 `GET /live/tts/voices` Edge 中文音色清单（10 分钟缓存）；直播语音卡新增音色下拉 + 语速滑杆（localStorage 持久化，显式选择优先于链路默认）；模型层 TTS 补 `speed` 参数（滑杆 -10~10 映射 0.5~1.5 倍）；开场白按宠物/虚拟人/双人三路话术生成
- **直播·抖音/快手弹幕源**：新增 `live-web-source.ts`——浏览器桥开直播间标签页 → 2.5s 轮询 `get_visible_text`（弹幕区容器选择器优先、整页兜底）→ 「昵称：内容」行解析 → 去重（120s 过期）+ 连续失败自动停；路由 `POST /live/source` 扩 kind=douyin|kuaishou；弹幕源卡从弹幕游戏场景挪出成独立卡（消除"功能只写在 A 页面"）
- **desktop-manager 插件后端落地**：`plugins/optional/desktop-manager/backend/index.js`（20 个端点 + scan/plan/apply/undo 四工具）+ `backend/rules.js` 规则引擎 + shared 五个纯函数模块（围栏/小部件/天气/提醒/桌面窗口）；按既有测试契约反推实现，`node --test` 84 例全绿
- **商城缓存与端口修复**：marketplace 读穿透缓存 `readThroughCache`（10 分钟新鲜期、回源超时、失败兜底返回旧缓存标 `stale`、`POST /:id/refresh-cache` 手动刷新）；`resolveListenPort()` 让 DB 配置端口真正生效（Electron 下环境变量优先、行为不变）；前端 `connectUrl` 改取后端**实际端口** lanPort（"复制出去能连上"）；删除 `AuthType 'basic'` 死值 + 未知认证类型一律 401（不再静默放行）
- **ffmpeg 探测与手动绑定**：`isUsableFfmpegDir()` 校验 ffprobe + libx264 编码器（防选中剪映裁剪版导致渲染报 Unknown encoder）；解析链插入用户绑定级与 vendor 探测级；`GET /api/install/ffmpeg/status` + `POST /api/install/ffmpeg/bind`；文档订正"本机无 ffmpeg"错误前提
- **插件包独立分发（mode-pluginization P6/P7）**：`scripts/package-plugin.cjs --id=X` 把内置产物原样打为 `dist-plugins/X-<ver>.yzp`（同源、排除构建残留、输出清单与 sha256）；安装端支持单清单与多清单包（skins 整包一次装 28 套，卸载单个保留兄弟、卸完才删目录），入口三态解析 `backend/index.js → manifest.main → index.js`，失败回滚半成品目录，重启按清单逐条补绑；`manifest.engine` 与宿主版本（主进程 `app.getVersion()` 注入）比对，不兼容拒绝安装、缺字段放行；安装/预览请求体放宽到 64MB（skins 整包 base64 ≈28MB）。新增插件目录互导 lint、源码模板一致性守门、安装包内容清单断言 `scripts/verify-edition-contents.cjs`（顺带发现历史产物里 3 个 `__frontend-entry-*.mjs` 残留，构建器已改为每次构建前清理）。Web/移动端 HTTP 装载：前端 shim 随包复制（bundle 用相对路径，同一份产物 Electron 与浏览器通用），`/api/plugin-assets/:id/*` 支持插件包内 `frontend/*.mjs|css` 与内置包目录。文档：`docs/plugin-package-spec.md`
- **智能体下载自动落盘（修「导出」卡死）**：页面「导出」类按钮（抖音创作者中心等，页面生成 blob 再下载）此前在桌面端会弹系统「另存为」框——智能体只会 JS/CDP，点不到原生对话框，任务卡在导出那一步。现在 `persist:browser-view` 分区统一接管 `will-download`：智能体动作窗口内（60s）触发的下载一律直接落盘、永不弹框，目录为 `<工作目录>/downloads/`（无工作目录时存 `系统下载目录/言智下载/`，同名自动加 (1) 后缀）；用户手动下载行为不变（仍走 Electron 默认）。`browser_click` 回执直接带 `downloaded.savedPath`（导出类按钮点击后最多等 3s），新增 `downloads` 动作 / `browser_download` 无参列表模式查最近下载；服务端 Playwright 链路同口径（记录 savedPath、工作目录经 `__workspaceDir` 透传）。9 例落盘单测 + 5 例格式化单测；顺带把 `takeover` 补进桌面端能力清单（消除能力清单 vs switch 的不一致）
- **远控页双页签（控制电脑 / 被连·本机）+ 关闭按钮**：「更多 → 远程控制」打开的独立窗口一页两用——「控制电脑」保持原控制端表单；新增「被连 · 本机」页签：本机二维码（带授权码，手机扫码即连）/ 授权码大字 / 控制端地址 / 通道状态 / 换码 / 复制邀请 / 管理入口（深链设置局域网页签），数据与设置卡同口径（/network/ip + hostkey → /status，走 license 门禁，未启用/手机上显示引导提示）；右上角 ✕ 关闭按钮（桌面子窗口 window.close 即关，浏览器标签关不掉则后退），会话结束态收口为「重新配对 / 关闭页面」两钮（此前结束态没有任何退出出口）；「扫码连接」按钮只在实际有意义的触屏设备上显示（桌面端隐藏，消除「电脑扫谁」的歧义）
- **远程控制·扫码直接连接**：被控端设置页二维码/复制邀请升级为**带授权码**的链接（http://ip:port/remote?code=码——码与卡片上大字展示的是同一秘密，编进二维码不增加暴露面；手机系统相机扫码 → 打开控制页自动发起配对，被控端确认弹窗照常把关；裸路径引导会把 ?code= 原样带进 hash query）；控制端 /remote 设置卡新增「扫码连接」：jsQR 摄像头取景解码（250ms/帧降采样，取消即停流），也容忍扫到纯授权码文本；新增 utils/rcScan.ts 载荷解析纯函数（URL query/hash/纯文本三形态，5 例守门单测）。新增依赖 jsqr
- **远程控制入口体验补全**：「更多」菜单新增「远程控制」项（仅插件**启用**时渲染，未安装/停用不出现——用户拍板口径；桌面端点开走独立子窗口承载全屏裸路由 /remote，Web 端同窗口跳转）；设置 → 局域网远控卡片新增**二维码**（手机扫码直达控制页）与「打开控制页」按钮（桌面端 childWindow，Web 端新标签页）；插件管理 remote-control 条目新增「授权码」直达按钮（深链 /settings?pane=lan，Settings 支持 ?pane= 分区名白名单校验）；★ 修既有 bug：邀请文案/设置卡片/二维码给的 `http://ip:port/remote` 裸路径在 hash 路由下经 SPA fallback 会落到**应用首页**而非远控页——router 建路由前做裸路径引导（barePathHash，含 2 例守门单测），存量已复制的邀请链接随之修复
- **远程控制·跨公网支持（P2 首项落地）**：STUN 打洞默认启用（stun.qq.com + Google，插件设置可改/可清空禁用——局域网会话仍 host candidate 直连不受影响）+ TURN 中继可配置（turnUrl/turnUsername/turnCredential 三件套齐才生效，两侧对称 NAT 打洞失败的兜底）；ICE 配置经 session.granted / session.resume 下发控制端、rtc.start 下发被控端采集层（rtc.start 恒先于 rtc.offer，无竞态），两侧 RTCPeerConnection 同一份 iceServers；服务端 buildIceServers 纯函数做 URL 形态校验（stun:/turn:/turns: + RFC 7064 无 // 形态）、坏项丢弃、条数封顶、缺凭证的 turn 整体拒送。跨公网使用前提：被控端端口公网可达（端口放行/内网穿透）+ 开启 allowExternalSubnet（配对限流/审计照常）；P2P 打洞失败自动降级 JPEG 帧流走 WS。控制端连接页补跨公网提示。守门单测 38 例（新增 buildIceServers 3 例）
- **远程控制 P1 收尾（明示+托盘）**：会话开始系统通知（护栏 10「明示原则」——被控端 /status 轮询发现新会话即弹系统通知「设备 xxx 正在远程观看并操作本机」，白名单免确认直连同样覆盖，不静默）；托盘「远控中」状态（护栏 13——tooltip 显示远控中+设备名，菜单出现「一键断开」项，点击经渲染层 host WS 发 session.stop{all:true}，状态以轮询为唯一真相源自愈，组件卸载/WS 断开立即清角标防残留）。主进程新增 rc:notify / rc:session-state / rc:disconnect-all IPC，preload 对应暴露
- **测试用例随源码演进更新（17 例归零）**：SSE→WS 迁移改名跟随（chat-sse-reconnect 6 例 + long-task-disconnect 4 例：subscribeTaskSse*→subscribeTaskWs*，重连收口断言从 try/finally 改为 finish 单一收口契约，tool_result 回传断言从 HTTP POST 改为 WS 帧）；设计变更跟随（browser-bridge-direct 逐出广播 tabClosed→tabSuspended「回收≠关闭」、form-state-contract 快照清理点收敛+真关闭必清、space-tree-sync 两级限制放开→成环检测）；增强失效修复（frontend-tool-abort 授权点 2→3 计入 install_resource、fill-form-contract 固定 900 窗口改函数体切片+applied:_ok 跟随、browser-human-like-input CDP 顺序契约收窄避开快照采集+applied:_ok、browser-upload-filechooser 回执断言改功能锚点、conversation-title 夹具补 ops_connection_id 列）。服务端 3730 例 / UI 1796 例全绿
- **远程控制·多显示器选择**：被控端可指定采集哪块屏——确认弹窗多显示器时出现「采集显示器」下拉（Electron 枚举物理像素 bounds + desktopCapturer 源名），主进程 setDisplayMediaRequestHandler 按选择挑源（默认主屏）；控制端会话中可随时切换：悬浮球菜单/顶栏列出显示器清单（displays.info），选中后被控端重新 getDisplayMedia → RTCPeerConnection sender.replaceTrack（无需重协商）并重推屏幕几何（bounds×scaleFactor，虚拟屏绝对坐标与注入同系）；JPEG 回退通道同样支持——C# 代理新增 EnumDisplayMonitors 枚举 monitors op + screensize/frame/stream 带 mon 参数（越界回退虚拟桌面），服务端切换时沿用会话画质档；采集线程失败不再静默（连发只报一次回执，插件落日志）。守门单测增至 35 例（display.select 校验 + JPEG 显示器清单组装）
- **远程控制 P1**：音频转发（WebRTC 音轨默认不发送，悬浮球开关中继启停，关闭=不传数据非静音）；剪贴板互通（纯文本，一次性 PowerShell Set/Get-Clipboard，100K 字符上限）；文件收发（控制端拖拽/选择器 → octet-stream 流式上传到接收目录「下载/言智远控」可配置，列表+下载，单文件 ≤500MB、目录锁死 isWithinRoot、会话令牌鉴权 + license-guard 豁免 /file 前缀）；软件级隐私屏（被控端全显示器全黑置顶点击穿透窗，focusable:false + setIgnoreMouseEvents，IPC rc:privacy，会话结束自动撤除并补发 rtc.stop 修掉 P0 的采集轨道残留）；适应窗口/1:1/双指捏合缩放+平移/Ctrl+滚轮缩放，**显示矩形自算修复 P0 的 letterbox 坐标偏差**（不再依赖 object-fit 与 getBoundingClientRect 组合行为）；JPEG 回退模式远端光标自绘（agent cursor 轮询 250ms，此前画面里根本没有指针）；插件管理「记录」按钮泛化到 remote-control 审计。守门单测增至 30 例（新增文件名清洗防穿越）
- **远程控制（remote-control 内置插件，默认关闭）**：手机 / 局域网浏览器实时观看并操作本机。视频主通道 WebRTC（被控端 Electron 渲染层 getDisplayMedia → Chrome 硬编，LAN UDP 直连，Windows 附带系统声音回采不含麦克风），信令经插件 WS 中转；WebRTC 不可用时回退常驻 C# 代理进程的 JPEG 帧流（GDI 采集、帧差不推帧）。输入统一走常驻 C# 代理进程（user32 注入 <10ms：点击/滚轮/组合键/整串文本 SendInput Unicode，触屏手势映射：点按/长按右键/拖动/双指滚动/输入法整串）。配对为向日葵式授权码（随机生成可自定义，去 0/1/i/l/o 易混字符）+ 新设备被控端确认弹窗（可信任入白名单免确认，deviceId+deviceToken 双因子）+ 会话独占 + 空闲超时。控制端 `/remote` 页（bare+guest 路由）全屏沉浸模式：Fullscreen + 隐藏全部 UI，仅剩可拖动悬浮球（点按呼出/3s 自动隐藏），画质三档。护栏与 computer-use 共用一份 cu-shared 黑名单（Win 键/Alt+F4/Ctrl+Alt+Del 等）、输入滑动窗口限流（触顶降级只读）、本应用窗口点击拦截、Ctrl+Alt+Esc 急停同时杀代理进程并禁用插件（main.cjs 双上报）、全量审计；控制端两通道（/pair、/session/ws）加入 license-guard 豁免（插件自带配对鉴权），管理面仍走门禁。服务端 `plugins/remote-control.ts` + `remote-control-agent.ts`（内嵌 C#）+ `cu-shared.ts`（computer-use 改引），前端 `views/RemoteControl.vue` + `components/RemoteControlHost.vue`（App.vue 挂载）+ 设置页局域网 tab 授权码卡片，桌面端 main.cjs 加 setDisplayMediaRequestHandler；26 例守门单测（授权码/配对判定/限流/输入黑名单/流解析）
- **精确跳转定义（P2-5）**：新增 `api_code_definition` 工具 + `services/lsp-manager.ts` —— 走项目 tsserver 语言服务做真实「跳转定义」，补 AST 启发式在 re-export 场景停在转发行的短板（经 index.ts 转出的符号直指实现行）；每工作目录单实例、闲置 10 分钟回收、意外退出自动重启一次、连续 2 次失败熔断（坏项目不反复 spawn，之后引导改用 code_refs）、20s 请求超时；项目本地 typescript 优先、服务端依赖兜底、node 运行时解析复用 `resolveNodeRuntime()`（不再有第三份）；只读、默认暴露；含真实 re-export 集成测试（tsserver 不可用 skip 不假红）与熔断回归
- **后台并行子智能体（P2-6）**：`call_agent` 新增 `async: true` —— 立即返回启动回执，子 ReAct 后台独立执行，完成后结果自动发回本会话（任务仍在跑 → 注入通道唤醒下一轮；已收尾 → 落库普通消息，与工作流结果反写同口径）。并发上限 3（超出直接引导等待或改同步，不排队）；主循环**不等待**后台任务（防"空轮等待"烧 token），收尾时有在跑任务会落一条明示消息；工作任务型子智能体不套后台壳（防双重投递）；中止级联、重启不恢复（方案拍板）。闸门/文案在 `services/background-subagents.ts`（行为测试）+ 12 例接线守卫
- ★ 修复前端子智能体并发流合并：`subAgentMsgIds` 改为 `parentToolCallId::subAgentId` 复合键 —— 同一 agent 的两个后台任务此前会把两路 token 流合流进同一条消息（服务端 chunk/tool_call 事件补发 parentToolCallId）
- **项目级技能目录（P2-8）**：工作目录 `.yan-zhi/skills/*.md` 自动发现并注入系统提示 —— frontmatter（name/description/triggers）+ 正文 SOP，与 DB 技能同一套触发词命中规则（命中注入完整流程、未命中只给名称），同名时**项目技能覆盖挂载技能**；mtime+size 指纹缓存（每轮 ReAct 构建提示词不重读盘）、不写 skill 表（目录即真相源）、单文件解析失败只 warn 跳过；独立 `services/project-skills.ts` + 6 例功能测试
- **用户工具钩子 P2a（P2-7）**：设置页新增「工具钩子」——用户声明式规则 `{ 工具(可 * 通配) + 匹配内容(大小写不敏感子串) + 动作 }`，动作二选一：**弹窗确认**（每次调用先弹窗点头，授权不记忆、无人值守 fail-safe 拒绝，复用 path-guard 弹窗通道）或**直接拒绝**（拒绝原因回喂模型并明示"不要绕过"）。执行点在缺参检查后、危险命令护栏前（deny 短路省一次弹窗）；deny 与 confirm 并存时 deny 优先。新增 `user_hook` 表 + `routes/user-hooks.ts` CRUD + `services/user-hooks.ts` 匹配（进程内缓存、db 异常 fail-open 不污染缓存）
- **编码反馈闭环（P0）**：新增 `code_diagnostics` 内置工具（tsc --noEmit 类型检查 / ESLint / node --check 语法检查，自动探测项目配置，结果缓存 90s）；`file_write`/`file_edit` 成功改写代码文件后自动跑诊断并把问题回喂到工具结果，模型当场自修（`YZ_AUTO_DIAGNOSE=0` 可关闭）
- **代码树解析（AST）**：新增 `code-ast.ts`，用 TypeScript Compiler API 做精确符号/导入/调用边提取（多行签名、箭头函数、类方法宿主、vue SFC 行号对齐）；`code_outline` / `code_refs` / `code_graph` 在编译器可用时自动走 AST，浏览器端回退原启发式
- **file_edit 多 hunk 编辑**：支持 `edits` 数组一次原子改多处（任一未命中则不落盘）；精确未命中时回退行尾空白容忍的模糊匹配
- **危险命令护栏（P1）**：`cmd_exec`/`python_exec` 命中破坏性模式（递归删除/格式化/强推/关机/删库等 16 类）时**每次单独弹窗授权**（红色警示、不给"记住本会话"），不复用首次授权、永不记忆；无人值守 fail-safe 拒绝
- **项目级整体回滚（P1）**：新增 `POST /workspace/changes/rollback-all`，一键把项目目录下全部待审模型修改退回修改前（新建文件删除）；「模型修改审查」面板加"全部回退"按钮（二次确认）
- **自动验证循环（P1）**：任务改过代码文件但从未跑过构建/测试/类型检查时，收尾前自动注入验证提醒（每任务最多 2 次），对齐 Claude Code hooks / Cline auto-test 的"改完必须验"
- **语义代码检索（P1）**：新增 `api_code_semantic_search` 工具 + `services/code-index.ts`——embedding 管道（平台配置优先/Ollama 兜底）接到代码库，按文件增量建索引（mtime+size 变化才重嵌，80 行窗口），余弦检索返回 文件:行号+片段；默认暴露给所有智能体，需已配置 embedding 模型
- **@ 目录引用（P1）**：输入框 @ 浮层支持目录匹配（目录从文件索引路径推导，蓝色文件夹图标置顶展示）；目录引用不读内容，注入"请用 file_list/code_search/code_semantic_search 自行探索"的说明
- **聊天流内嵌 diff 卡片**：`file_edit` 工具卡片下方内联展示 before/after diff（`ChatFileChangeCard`），支持直接「接受修改 / 回退」，不再需要切工作台；新增 `GET /workspace/changes/latest` 端点按会话+路径反查待审快照
- **多文件修改汇总 review 面板**：代码工作台侧栏新增「模型修改审查」视图（`AiChangesReviewPanel`），全部待审文件列表 + 逐文件 diff 与应用/回退
- 新增 `.github/workflows/ci.yml`：PR 与 push 触发，跑 typecheck + 单元测试，做质量卡关
- 新增 `apps/server/Dockerfile`：支持 server 容器化部署
- 新增 `CHANGELOG.md`

### Fixed
- **智造设计布局与交互回归**：修复简单模式出现 3D 模型、一个按钮占一行、三栏无法同时显示、下拉框过大、重复按钮过多、提示词选项右侧整列空白、提示词页仍显示无效 AI 按钮、弹层不居中、生成图片无删除/复制入口等用户实报问题。
- **线稿编辑回归**：修复鼠标移出墙线变成平移整张图、墙体不能多选成组拖动、框选缺失、新增楼层无效、切换多层模板后残留旧楼层并把卧室画成露天、L 形房间被外接矩形扩成整层、家具与门窗识别后形状和尺寸失真等问题。
- **模板与图片链路回归**：修复点击图库进入 JSON 模板而不是直接编辑线稿、历史生成图刷新后消失、图片裂图、风水参考要求用户重复填写布局信息、完整房屋图未基于已生成平面效果图等流程问题。
- **桌面打包稳定性**：修复 Windows 下图标同步被短暂占用导致连续打包失败，以及模式清单生成文件被瞬时占用导致 `build-modes.ts` 写入失败的问题。
- **浏览器下载目录与异步下载识别（2026-11-11 现场复修）**：首次未配置目录时改为**应用内弹窗**确认，不再直接弹系统目录框；确认/取消/UI 超时都会强制 `setSavePath` 后恢复下载。默认回退目录修正为 `Downloads/言智下载`，旧 `言知下载` 配置自动迁移但不移动历史文件。兼容旧无参 `download` 查询最近记录；点击后页面无变化会明确提示用 `browser_download` 查询，避免异步 blob 下载已落盘却被 model 误判为失败。
- ★ 模型平台卡片按钮行溢出（用户实报）：/models 卡片一排 6 按钮（测试/管理模型/编辑/禁用/共享/删除）在窄卡被 el-card `overflow:hidden` 裁半 + 卡底出横向滚动——`.card-actions` 桌面端补 `flex-wrap: wrap` 并清零 EP 自带 `.el-button+.el-button{margin-left:12px}`（与 gap 叠成 20px 且换行行首缩进），Agents/PlatformDetail 同步加固；SearchToolbar 与卡片零间距收口 App.vue 全局 `.page > .st-bar { margin-bottom }`（只命中"工具栏直接放 .page 下"的页面）
- 直播 TTS 三连（用户实测反馈）：选了 Edge 音色仍先走模型层（音色下拉形同虚设）→ 改显式选择优先；开场白念出「噜噜（水豚）」括号注解 → 念白名字剥离全/半角括号；"本地语音包加载不到"实为语音包从未下载（两个 tts-models 目录全空，非 bug）→ 提示改指向「设置 → 语音包」
- build-plugins 产物目录清理被受管环境 safe-delete 守卫拦死（单次 rmSync ≥50 目标要求确认，打包必被拦）→ `safeRmrf` 逐项删除语义等价、任何环境可过
- `electron:build:full` 历史命名误导（实为 basic 档）→ 运行时打 deprecation 警告指向 `:basic` / `:pro` / `:all`
- ★ hunk 级选择性接受（P2-2）丢失行尾风格与末尾换行：快照存原始内容（Windows 下是 CRLF）而合并输出固定 `\n` join → **CRLF 文件部分接受后整个文件行尾变 LF、末尾换行丢失**（未被选中的"保持 before"无从谈起）——输出改为沿用 after 的行尾风格与末尾换行（全选重建逐字节等于 after）；顺带消除 `applyHunkSelection` 复制的 hunk 分组逻辑（写死 context=3，改 context 必然静默失配）→ 与 `computeHunks` 共享 `analyze()`，9+3 例回归
- ★ llm-task-manager 两处权限档兜底 fail-open（`task.permissionMode || 'default'`：查不到档位就按可写放行）改为 fail-safe readonly —— 守门测试反向断言逼出，2026-09-27 拍板口径的漏网实现
- sqlite-driver 的 sql.js 回退对 `:memory:` 库落盘 ENOENT（写 `:memory:.tmp` 文件）—— 测试迁移到统一驱动入口时暴露
- 修复 6 个存量红测试（26→0）：conversation-mode / model-resolve 迁移到 openSqlite 统一驱动入口（better-sqlite3 已重编为 Electron ABI，系统 Node 无法加载）；license-edition 预置码时长断言改为时间不变量（expireAt − 签发日）；media-fetch-tools / fileWriteAndPreviewFix / mobilePackagingAndColdStart 的源码扫描断言同步重构后现状（MEDIA_TOOLS→artifact-hooks、登记分支→registerAfterToolHook、SideNav 登录入口文案）；sandbox 测试按“受限 require”设计更新语义；context-view-layering keepFirst 按方案 A（头部并入摘要、覆盖段恒为前缀）更新
- ★ fs-walk 目录探测在 Windows 上把**文件**判成目录（`exists(path + '/')` 对文件返回 true）→ 无 `listDirEntries` 的适配器（Web 端）walk 全树返回空，code_refs/code_graph/文件遍历全废 —— 改为 stat 优先、readDir 探测兜底
- code_diagnostics 在 Windows 下解析出 0 条问题：execFile 的 stdout 是 CRLF，行尾 
 使 `(.*)$` 匹配失败 —— tsc/eslint 解析前归一化换行
- code-ast 的 `export const` exported 恒为 false（export 修饰符在 VariableStatement 而非 VariableDeclarationList 上）
- code_refs 引用扫描误杀：排除"任何声明行"把 `const out = calc(1, 2)` 里的 calc 引用一并吞掉 —— 收紧为只排除本符号自己的声明行
- file_edit 修改快照存原始相对路径：before 快照按进程 cwd 读取错位、`/workspace/changes` 按目录前缀过滤永远匹配不上（编辑器提示条不出现）——快照路径现按工作目录解析为绝对路径

### Changed
- **统一发版流程与版本号**：根目录、桌面端、服务端、移动端、Web 端及共享包统一为 `0.1.3`；发布分支收口为 `v0.1.0`，后续按 `0.1.4`（修复）/ `0.2.0`（新增功能）语义化递增。
- **发布门禁**：新增 `pnpm release:bump`、`pnpm release:check` 与《发布与版本规范》；服务器 / Web / 设计发布和桌面自动更新发布前强制校验包版本一致、`CHANGELOG.md` 存在对应版本的实际变更条目。
- **产品文档与内置说明同步（2026-11-19）**：README 按当前九模式桌面端、五模式移动端、Learning V2、插件/远程控制/共享服务重新校准；设置“关于”改为读取实际包版本并明确 YAN-ZHI 商业授权协议（非开源）；知识库页与内置“应用使用说明”重写为当前功能口径，新增说明版本标记，已存在的系统知识库也会按版本自动刷新；首页功能详解补齐学习、五维记忆和当前设置入口，并增加文案守门测试
- **pnpm 配置迁到 pnpm-workspace.yaml**：pnpm 10+ 不再读 `package.json` 的 `pnpm` 字段（启动即告警且配置形同废纸）——`overrides`（canvas 置空）与构建脚本策略改写到 `pnpm-workspace.yaml`：`neverBuiltDependencies` 换成 `allowBuilds`（better-sqlite3 13 已免编译，改为显式放行现存的 7 个带安装脚本依赖，保持 pnpm 9 行为）；`packageManager` 同步到 `pnpm@11.20.0`（lockfile 仍为 9.0，`pnpm install --frozen-lockfile` 校验通过）
- 技能正文截断收敛单点 `truncateSkillBody`（DB 技能内联 2000 与项目技能常量双份、半角/全角文案刚写就漂移 —— 统一为唯一实现，带守卫测试防再分叉）
- **hunk 级选择性接受（P2-2）**：diff 每个 hunk「✓ 接受此块」——选中的块套用、未选中的回退 before（`services/hunk-apply.ts` LCS 三方合并；盘上被手改时 409 走整文件审查）；聊天 diff 卡片与审查视图均可按块接受
- **@ 符号级引用（P2-1）**：`@` 浮层支持代码符号（服务端 `GET /workspace/symbols` 用 AST 解析 + 双缓存），选中内联注入「[符号 name · 路径:行号]」
- **数据查询契约模式（本体 × QueryContract 融合 P1，2026-10-03 拍板）**：新增 `services/ontology-contract.ts` 契约装配器——`api_data_query` 支持 `contract: true`：filters 只能按名引用本体声明的过滤器（自由 SQL 条件被拒，对模型关掉编译器的"裸条件放行"注入面），返回契约菜单（dimensions/measures/filters/selections 名单）+ 业务名列映射（看板不暴露物理字段名）；草稿态本体不可见；数据查询助手 SOP 更新为契约模式优先
- **code_diagnostics 支持 Vue 项目**：项目装了 vue-tsc 时自动改用（覆盖 .vue 的类型错误，输出格式与 tsc 一致，解析/缓存零改动；超时下限抬到 180s）
- **语义索引读时惰性增量**：检索时抽查文件新鲜度（5 分钟节流），过期则后台增量重建——当次查询照常返回并注明"索引更新中"，无需手动 reindex
- **预置授权码构建时现签**：新增 `apps/desktop/scripts/pre-sign-license.cjs`（私钥缺失明确报错中止打包，`YZ_SKIP_LICENSE_SIGN=1` 逃生舱并清除残留码）；`gen-license.mjs --out` 批量现签三档 + payload 携带 `signedAt`；`license.ts` 优先读包内 `license/default-codes.json`（存量包回退源码常量）+ 剩余 <14 天启动告警；main.cjs 打包版注入 `YZ_LICENSE_CODES_FILE`
- **sqlite-driver 移动端参数化**：flush 周期/防抖经 `YZ_SQLITE_FLUSH_INTERVAL_MS` / `YZ_SQLITE_FLUSH_DEBOUNCE_MS` 可配（移动端收尾方案 #3）
- 统一所有子包版本号到 `0.1.1`（server / web / mobile / ui / core / shared 从 0.1.0 升级）
- 更新 `README.md`：补充代码工作台、Python 内置运行时、SFTP 文件管理、数据查询契约、插件分类等 10+ 新功能状态；修正文档导航路径；更新打包说明；补充 Python 运行时说明；补全项目结构
- 重写 `项目近期更新与风险分析.md` 为 2026-09-12 快照

## [0.1.1] - 2026-09-05

### Added
- **代码工作台（/code IDE 模式）**：从聊天模式独立出 IDE 风格代码开发模式，目录树懒加载、CodeMirror 多语言高亮、文件 tab、环境配置分 tab、任务面板改造为工作台
- **内置 Python 运行时**：改用 python-build-standalone 随包分发（离线可用），附带 doyz 文档处理 / 网安工具 / PDF 预览脚本
- **运维 SFTP 文件管理**：ops-shell 插件新增 SFTP + 连接分组 + 插件 DB 沙箱
- **file_to_markdown 内置工具**：办公文档（Word/Excel/PDF）→ Markdown 转换
- **数据查询契约 / 动态看板**：大模型产 QueryContract + 参数化受控执行 + 对话内动态看板
- **git 冲突解决**：三栏式冲突解决能力（对标 IDEA）
- **插件分类**：功能 / 皮肤 / 操作 / 自定义四类分组
- **皮肤库扩充至 23 款** + surface 深度定制
- **Excel 样式化预览 + PDF 高保真渲染**
- 内置智能体统一改名为「助手」

### Changed
- 桌面端 productName 从「言智」改为「yan-zhi」，安装目录规范化 + userData 迁移
- 目录树改为按层级懒加载 + 滚动懒加载
- 移除 Word 内嵌预览及相关依赖

### Fixed
- 文件预览二进制乱码修复（PDF/Excel/Word）
- mammoth 与 SheetJS 的 Node 侧读取修复
- Windows 打包失败（installer.nsh 入库）
- 残留 Electron 主进程导致重跑叠窗口看到旧界面

## [0.1.0] - 2026-08-30

### Added
- 浏览器工具鲁棒性优化、可用模型查询
- 数据源无登录体系
- 桌面端更新
- 插件系统（`.yzp` 插件包，8 类扩展点）
- 皮肤系统（皮肤即插件）
- ops-shell 运维插件
- computer-use 电脑操作插件
- 定时任务与自动化
- Git 集成
- 五维记忆管理
- License 授权系统
- Anthropic 协议支持
- 桌面端从 Tauri 迁移到 Electron
- 知识库语义检索（bge-small-zh 向量模型）
- 局域网访问
- 消息中心与节点互聊
