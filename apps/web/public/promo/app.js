(function () {
  'use strict';

  const MODE_DATA = [
    {
      key: 'office',
      num: '01',
      title: '办公',
      tier: 'Lite 起',
      meta: ['多端', '文档与任务'],
      featured: false,
      image: '/promo/assets/mode-office.webp',
      imageAlt: '言智办公模式界面',
      summary: '对话、文档、表格、PPT、文件预览与例行任务，是个人助手和企业控制台的基础入口。',
      lead: '把日常任务、文档处理、邮件日历和文件操作放进同一个工作界面，既能直接对话，也能调用本地文件与工具链完成多步工作。',
      platforms: ['本地桌面', '网络 Web', 'Windows 壳', 'Android'],
      capabilities: [
        '任务对话、计划拆分与多步骤执行状态，过程可展开查看',
        '文档、表格、PPT、邮件、日历、通讯录与文件预览',
        '工作区、知识库、上下文和工具挂载集中管理',
        '本机文件与命令由完整桌面或授权 Windows 壳执行',
      ],
      steps: [
        '新建任务，写清目标、材料位置和交付格式。',
        '按需选择工作目录、智能体或参考文件，再补充约束。',
        '在结果区查看步骤、工具调用和产物，敏感动作先确认。',
        '需要继续修改时直接在同一任务中追加要求，保留上下文。',
      ],
      boundary: '本地文件、命令和桌面操作不会由网络后端代跑。网络 Web 通过授权壳访问本机文件；Windows 壳离线或越界时会明确失败。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'live',
      num: '02',
      title: '直播',
      tier: 'Pro',
      meta: ['完整桌面', '本机音视频'],
      featured: false,
      image: '/promo/assets/mode-live.webp',
      imageAlt: '言智直播模式界面',
      summary: '屏幕、窗口、摄像头与麦克风采集，支持人工直播、宠物主播和直播游戏，采集推流依赖本机图形环境。',
      lead: '围绕真实直播场景组织画面源、场景、虚拟人、互动玩法和开播接入检查，让采集、编排、互动与录制落在同一条链路。',
      platforms: ['完整桌面'],
      capabilities: [
        '屏幕、窗口、摄像头、麦克风等本机画面与声音源采集',
        '人工直播、宠物直播、直播游戏三类场景模板',
        '虚拟人出镜、弹幕互动、场景切换与状态提示',
        '开播接入检查、录制与直播过程监控',
      ],
      steps: [
        '先打开开播接入检查，确认账号、推流目标和所需能力。',
        '选择人工直播、宠物直播或直播游戏，再选画面场景。',
        '添加屏幕、窗口、摄像头和麦克风来源，预览构图。',
        '配置互动规则与提示文案，检查声音和画面后开播。',
        '直播中观察状态与互动，结束后保存录制和复盘材料。',
      ],
      boundary: '真实屏幕采集、摄像头和推流依赖本机图形环境，当前以完整桌面为主。平台要求、账号授权或推流配置不满足时，不会伪装成已经开播。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'wf',
      num: '03',
      title: '工作流',
      tier: 'Basic 起',
      meta: ['桌面 / 壳', '节点与定时'],
      featured: false,
      image: '/promo/assets/mode-wf.webp',
      imageAlt: '言智工作流模式界面',
      summary: '用节点画布编排工具、模型、API、循环与定时任务；本地节点继承会话绑定的执行面。',
      lead: '把可复用的多节点流程沉淀成可运行、可调试、可定时的自动化管线，同时保留每次运行的节点级进度和结果。',
      platforms: ['本地桌面', '网络 Web', 'Windows 壳'],
      capabilities: [
        '节点画布编排工具、模型、API、分支、循环和定时任务',
        '内置小说、音频、短剧、翻译和调研报告等工作流模板',
        '单节点调试、整条运行、节点级进度与历史状态',
        '运行参数集中填写，失败节点可定位后重试',
      ],
      steps: [
        '从模板新建工作流，或直接在节点画布上搭建流程。',
        '填写本次运行参数，并检查每个节点的输入输出连接。',
        '先单节点调试或整条试跑，观察节点级日志与结果。',
        '确认稳定后保存，按需配置定时任务或重复运行。',
      ],
      boundary: '调用本机文件、命令或特定桌面能力的节点必须由完整桌面或在线壳执行。壳离线、路径越界或节点能力缺失时会失败，不回落到 Web 后端。',
      manual: '/promo/manual.html#automation',
    },
    {
      key: 'dev',
      num: '04',
      title: '开发模式',
      tier: 'Basic 起',
      meta: ['本机项目', 'Git / LSP / Shell'],
      featured: true,
      image: '/promo/assets/mode-dev.webp',
      imageAlt: '言智开发模式界面',
      summary: '项目文件树、代码编辑、语义搜索、定义跳转、CodeGraph、诊断、构建测试、Git 与 worktree。',
      lead: '围绕真实项目工作，而不是只展示代码片段。读项目、改代码、查调用关系、执行命令、看差异并跑测试都在同一个项目上下文中推进。',
      platforms: ['本地桌面', 'Windows 壳（授权项目）'],
      capabilities: [
        '项目文件树、编辑器、语义搜索、定义跳转与 CodeGraph',
        '代码任务模板：需求开发、读懂项目、接口、审查、重构和补测',
        '诊断、构建、测试、命令与 Python 执行结果回传',
        'Git 状态、分支、差异、提交历史和 worktree 协作',
      ],
      steps: [
        '本地完整桌面直接打开项目；网络壳先授权包含项目的根目录。',
        '在开发模式选择项目工作区，确认当前目录和分支。',
        '用文件树、代码搜索、定义跳转或 CodeGraph 阅读代码。',
        '修改后先看差异，再执行诊断、测试或构建并检查输出。',
        '确认通过后用 Git 面板提交，继续下一轮任务。',
      ],
      boundary: '网络 Web 不读取服务器上的项目，也不启动宿主机代码服务。项目读写、命令、LSP 和 Git 必须经绑定壳在授权目录内执行；路径不能逃逸到工作区外。',
      manual: '/promo/manual.html#dev',
    },
    {
      key: 'embedded',
      num: '05',
      title: '嵌入式开发',
      tier: 'Pro',
      meta: ['完整桌面', '串口与板卡'],
      featured: false,
      image: '/promo/assets/mode-embedded.webp',
      imageAlt: '言智嵌入式开发模式界面',
      summary: '板卡项目、编译烧录、串口调试、协议曲线与实验证据，并内置可先演示的课程实验台。',
      lead: '把固件项目、设备连接、编译烧录、串口观测和实验证据收进同一工作台；没有实体板卡时，也可以用模拟设备先理解协议和调试流程。',
      platforms: ['完整桌面', '模拟实验台'],
      capabilities: [
        '板卡项目、设备识别、编译与烧录流程',
        '串口监视、发送接收记录与协议曲线可视化',
        'GPIO、定时器 / ADC、I2C、串口、RTOS、OTA 等课程实验',
        '模拟设备先验证步骤，再接真实硬件记录实验证据',
      ],
      steps: [
        '先选择模拟设备做课程实验，或连接真实开发板与调试器。',
        '导入或创建板卡项目，确认芯片、串口和工具链配置。',
        '完成编译后按提示烧录，观察串口与协议数据。',
        '记录关键现象、失败原因与修正过程，形成实验证据。',
      ],
      boundary: '真实 USB、串口、烧录器和烧录流程只能由完整桌面对接；网络版与轻量壳当前不执行这些本机硬件能力。模拟设备用于学习演示，不代表实体板卡已经连接。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'rpa',
      num: '06',
      title: '自动化',
      tier: 'Basic 起',
      meta: ['壳端浏览器', '本地文件步骤'],
      featured: false,
      image: '/promo/assets/mode-rpa.webp',
      imageAlt: '言智自动化模式界面',
      summary: '录制与编辑固定脚本，驱动浏览器、桌面窗口和本地文件，保留试跑、发布与运行记录。',
      lead: '把重复操作保存为确定性的固定脚本。正式回放按已发布版本执行，不临时调用模型，每一步都可以试跑、检查和追踪。',
      platforms: ['本地桌面', 'Windows 壳'],
      capabilities: [
        '浏览器、桌面窗口与本地文件步骤的录制和编辑',
        '草稿、试跑、发布版本与正式运行记录',
        '可用对话描述让自动化助手生成脚本，再人工检查',
        '运行失败、步骤结果和历史输出可回看',
      ],
      steps: [
        '新建脚本，选择录制操作或让助手按描述生成初稿。',
        '逐项检查目标、输入、等待条件和失败处理，不用模糊选择器。',
        '用试跑验证路径，查看每一步日志并修正。',
        '发布固定版本后再执行正式任务，保留运行记录。',
      ],
      boundary: '浏览器登录态、桌面窗口和本地文件步骤必须在绑定壳上执行，不把账号 Cookie 或本机登录环境搬到 Web 后端。正常回放不调用模型。',
      manual: '/promo/manual.html#automation',
    },
    {
      key: 'clip',
      num: '07',
      title: '剪辑模式',
      tier: 'Pro',
      meta: ['标准链路回壳', 'ffmpeg / whisper'],
      featured: true,
      image: '/promo/assets/mode-clip.webp',
      imageAlt: '言智剪辑模式界面',
      summary: '工程、代理、多机位、节拍切点、字幕动画、音效、竖屏重构、ASR、抠像与成片导出。',
      lead: '用项目和时间线管理素材、音频、字幕与特效，把重复而耗时的媒体处理交给工具链，同时保留人可预览、可修改和可导出的工程。',
      platforms: ['完整桌面', 'Windows 壳（标准媒体链路）'],
      capabilities: [
        '素材导入、代理、多机位、音频同步与节拍切点',
        'ASR、字幕动画、TTS、音效、贴纸和画面特效',
        '竖屏重构、抠像、画幅调整与成片预览',
        '本机 ffmpeg / ffprobe 渲染和后台渲染队列',
      ],
      steps: [
        '在完整桌面打开素材，或在网络壳中把素材放入授权工作区。',
        '新建剪辑工程，导入视频、音频、图片和字幕并统一规格。',
        '按需生成代理、字幕、配音、节拍与特效，先看预览。',
        '确认壳端 ffmpeg / ffprobe 可用后导出成片到交付目录。',
      ],
      boundary: 'ffmpeg、whisper、TTS 与成片渲染在绑定电脑上处理，Web 后端不运行服务器媒体进程。剪映草稿和 3D 生成当前仍限完整桌面。',
      manual: '/promo/manual.html#clip',
    },
    {
      key: 'director',
      num: '08',
      title: 'AI 导演',
      tier: 'Pro',
      meta: ['分镜与逐镜审批', '交付剪辑'],
      featured: true,
      image: '/promo/assets/mode-director.webp',
      imageAlt: '言智 AI 导演模式界面',
      summary: '作品库、剧本、资产、分镜、3D 演播、逐镜生产与审批，导演产物可直接进入剪辑。',
      lead: '从主题或剧本开始，先建立角色、场景和资产，再把故事拆成镜头。关键镜头与生成结果经过人工审批，再交给剪辑继续完成成片。',
      platforms: ['完整桌面', '网络 Web', 'Windows 壳（媒体产物）'],
      capabilities: [
        '作品库、剧本、角色、场景与资产清单',
        '分镜拆分、镜头描述、3D 演播与逐镜生产状态',
        '关键镜头人工审批，生成结果集中回看',
        '审片后的导演产物交接给剪辑模式',
      ],
      steps: [
        '新建导演作品，录入主题、剧本或小说原文。',
        '整理角色、场景和资产，进入导演计划拆分分镜。',
        '逐镜检查或生成内容，对关键镜头完成人工审批。',
        '审片通过后送入剪辑，继续处理字幕、混音和成片。',
      ],
      boundary: '网络版可维护作品和分镜控制面数据，但素材、生成产物和成片必须落到绑定壳的授权工作区。无在线壳时，本机产物相关执行会明确失败。',
      manual: '/promo/manual.html#clip',
    },
    {
      key: 'design',
      num: '09',
      title: '智造设计',
      tier: 'Pro',
      meta: ['控制面 + 壳产物', '3D / 工程图'],
      featured: false,
      image: '/promo/assets/mode-design.webp',
      imageAlt: '言心智造设计模式界面',
      summary: '空间、室内、结构与机械工程图，支持 PBR 视口、GLB / SVG / OBJ / STL 产物、AI 提案审阅和导出。',
      lead: '让建筑、室内、结构和机械设计共用一套项目空间，在 2D 工程图与 3D PBR 视口之间切换，并把 AI 提案当作待审阅方案。',
      platforms: ['本地桌面', '网络 Web', 'Windows 壳（设计产物）'],
      capabilities: [
        '建筑空间、室内、结构系统与机械设计工作区',
        '2D / 3D 切换、PBR 材质、模型树和剖切检查',
        'GLB、SVG、OBJ、STL 等设计产物与导出',
        'AI 提案审阅、设计规范检查和版本修订',
      ],
      steps: [
        '新建或打开设计项目，选择空间、室内、结构或机械类型。',
        '在 2D 平面、3D 视口和模型树中编辑与检查对象。',
        '查看设计规范检查和 AI 提案，确认后再应用修改。',
        '按项目目标导出工程图或 3D 产物到当前执行面。',
      ],
      boundary: '项目文件、几何产物与导出走完整桌面或授权壳；在线素材、地理编码和生成能力属于控制面。AI 提案必须经过人工审阅，不自动视为最终设计。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'novel',
      num: '10',
      title: '小说工作室',
      tier: 'Pro',
      meta: ['项目与章节', '控制面 + 壳文件'],
      featured: false,
      image: '/promo/assets/mode-novel.webp',
      imageAlt: '言智小说工作室界面',
      summary: '长篇作品库、章节写作、自动保存、设定与故事记忆。作品索引可留在控制面，本地稿件和导出走绑定执行面。',
      lead: '为长篇创作保留稳定的作品、设定、角色、章节和故事记忆，让续写、改写和连续性检查都围绕同一部作品展开。',
      platforms: ['本地桌面', '网络 Web', 'Windows 壳（本地稿件）', 'Android'],
      capabilities: [
        '长篇作品库、章节写作、自动保存与版本记录',
        '世界观、角色、设定和故事记忆，辅助连续性检查',
        '从公共图书馆底本改编，明确区分来源与原创内容',
        '作者助手支持开局、续写、改写和章节检查',
      ],
      steps: [
        '新建作品，或从公共图书馆选择可合法改编的底本。',
        '补齐世界观、角色和关键设定，明确写作视角与风格。',
        '按章节写作或继续最近一章，用作者助手检查连续性。',
        '确认正文与设定一致后保存、导出或进入后续发布准备。',
      ],
      boundary: '本地稿件、导入和导出走完整桌面或授权壳。来源改编与发布入口遵守版权、平台授权和公开访问边界，不绕过登录、付费或访问限制。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'ops',
      num: '11',
      title: '运维',
      tier: 'Pro',
      meta: ['Web 可用', '显式远程目标'],
      featured: true,
      image: '/promo/assets/mode-ops.webp',
      imageAlt: '言智运维模式界面',
      summary: 'Web 可直接管理已保存的 SSH、Docker、数据库只读查询、SFTP、终端与 Runbook，使用固定连接、ACL、指纹、审批和审计。',
      lead: '把远程目标作为显式连接来管理。每次巡检、终端命令、容器操作、数据库查询或文件传输都绑定已保存连接，而不是让通用 Agent 直接操作服务器宿主机。',
      platforms: ['本地桌面', '网络 Web', 'Windows 壳'],
      capabilities: [
        '已保存的 SSH、Docker、数据库只读查询、SFTP 与终端',
        '固定连接 ID、租户 ACL、主机指纹和环境标签',
        '生产写操作审批、操作日志与 Runbook 复盘',
        '服务器巡检、容器状态和连接健康检查',
      ],
      steps: [
        '新建连接，确认主机指纹、环境标签和允许的动作范围。',
        '选择已有连接或 Runbook，写清本次要检查或变更的目标。',
        '先执行只读检查并核对结果；涉及写操作时完成人工审批。',
        '执行后查看输出、审计记录，并把处理步骤沉淀为 Runbook。',
      ],
      boundary: 'Web 可以管理显式配置的远程连接，但通用 Agent 对 Web 服务器宿主机强制只读，不执行宿主机命令。写操作受 RBAC、环境标签和人工审批控制。',
      manual: '/promo/manual.html#ops',
    },
    {
      key: 'sec',
      num: '12',
      title: '安全',
      tier: 'Pro',
      meta: ['完整桌面', '审计与扫描'],
      featured: false,
      image: '/promo/assets/mode-sec.webp',
      imageAlt: '言智安全模式界面',
      summary: '侦察、扫描、基线审计与目标证据管理。外部目标与“本机体检”明确区分，完整本机工具链留在完整桌面。',
      lead: '先登记授权范围，再执行侦察、扫描、基线审计和证据整理。所有动作有范围、工具、结果和边界提示，不把演示数据当作真实目标结论。',
      platforms: ['完整桌面', '网络 Web（受限控制面）'],
      capabilities: [
        '授权范围登记、目标清单与动作边界提示',
        '侦察、端口 / Web 探测、安装包扫描和证据归档',
        '代码与运行环境基线审计，问题按证据归类',
        '工具调用记录、审计日志和结果复核',
      ],
      steps: [
        '先登记自有资产或书面授权目标，确认允许的动作范围。',
        '选择扫描、基线审计或本机体检任务，核对目标和参数。',
        '运行后逐项查看发现、原始证据和误报原因。',
        '整理修复建议与复核记录，导出证据归档。',
      ],
      boundary: '安全能力只允许对自有资产或已获书面授权的目标执行。真实本机工具链和完整实验能力留在完整桌面；网络 Web 不执行宿主机扫描，演示数据会明确标识。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'shop',
      num: '13',
      title: '店铺运营',
      tier: 'Pro',
      meta: ['业务库', '壳端浏览器'],
      featured: false,
      image: '/promo/assets/mode-shop.webp',
      imageAlt: '言智店铺运营模式界面',
      summary: '选品、Listing、利润、仓储与经营报告。平台业务数据走控制面，登录态浏览器与本机文件操作走壳。',
      lead: '把开店资料、商品、订单、发货、库存、物流和利润数据放进同一个项目空间，再用明确标识的演示数据或授权接入数据推进运营。',
      platforms: ['本地桌面', '网络 Web（业务库）', 'Windows 壳（浏览器）'],
      capabilities: [
        '店铺项目、经营库、商品、订单、发货、库存与物流',
        '选品与 Listing 准备、利润测算和经营报告',
        '平台连接、素材目录和操作记录',
        '演示数据与真实接入数据分区显示，避免混淆',
      ],
      steps: [
        '新建店铺项目，先明确平台、经营主体和数据来源。',
        '没有正式连接时先用演示数据熟悉商品、订单和利润视图。',
        '接入平台后核对商品、库存与订单，再处理发货和异常。',
        '按周查看利润与经营报告，把登录态浏览器任务交给授权壳。',
      ],
      boundary: '平台业务数据可保存在控制面；需要登录态、平台后台页面或本机文件的步骤在授权 Windows 壳执行。演示种子不会冒充成真实店铺数据。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'learning',
      num: '14',
      title: '学习',
      tier: 'Pro',
      meta: ['多端', '单步沉浸'],
      featured: true,
      image: '/promo/assets/mode-learning.webp',
      imageAlt: '言智学习模式界面',
      summary: '22 科课程、编程与算法实践、题库、陪练、复习路径和公共图书馆。沉浸学习一次只显示当前步骤与最小导航。',
      lead: '把浏览课程和真正学习分开。进入知识点后只保留当前步骤与必要导航，用理解、练习、实践和复习证据来判断掌握，而不是用“点过完成”代替学会。',
      platforms: ['本地桌面', '网络 Web', 'Windows 壳', 'Android'],
      capabilities: [
        '22 个科目的课程地图、零基础课程与单步沉浸学习台',
        '学习、练习、实践连续会话，题库、自测和错题复习',
        '编程与算法代码实践、视觉场景、医学安全通识与易学原文',
        '公共图书馆、课程原典、术语与学习事件档案',
      ],
      steps: [
        '在总览选择科目、课程和具体知识点，进入当前学习步骤。',
        '先完成本步目标与跟做记录，再进入练习或实践。',
        '用自测、错题与复习证据检查薄弱点，完成后再前进。',
        '退出沉浸后回到原课程位置，进度与完成证据继续保留。',
      ],
      boundary: '学习内容按单步教学组织，不把路线图和长列表堆进当前步骤。编程运行等本机实践能力遵守执行面边界；医学课程仅作安全通识与病例训练，不诊断真人。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'visual',
      num: '15',
      title: '视觉学习',
      tier: 'Pro',
      meta: ['多端', '交互可视化'],
      featured: false,
      image: '/promo/assets/mode-visual.webp',
      imageAlt: '言智视觉学习模式界面',
      summary: '数学图像、物理运动与场、医学三维图鉴和分科场景配置，把抽象关系变成可观察、可操作的视觉模型。',
      lead: '对空间关系、运动规律和参数变化进行可视化实验。每个场景都可以暂停、单步、重置并查看当前状态，动态画面不是唯一信息来源。',
      platforms: ['本地桌面', '网络 Web', 'Windows 壳', 'Android'],
      capabilities: [
        '二次函数、匀加速运动、线性变换、空间曲面等数学场景',
        '直线磁场、电磁感应、热传递等物理数据与图像联动',
        '人体三维图鉴与医学 GLB 模型审核、切换和降级显示',
        '课堂演示模式、暂停 / 单步 / 重置与自定义视觉模式',
      ],
      steps: [
        '按数学、物理或医学筛选场景，打开一个具体知识点。',
        '先读当前步骤目标和状态说明，再调整参数或播放实验。',
        '暂停、单步或重置，对照图像、采样与文字证据。',
        '需要自定义时，在作者台组合白名单场景并保存为独立模式。',
      ],
      boundary: 'WebGL 不可用时显示二维投影或静态教学图；医学三维模型只有通过教学可用性验收才会接入。自定义模式包只能引用白名单场景，不能注入代码或任意地址。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'career',
      num: '16',
      title: '求职工作台',
      tier: 'Pro',
      meta: ['多端', '草稿与证据'],
      featured: true,
      image: '/promo/assets/mode-career.webp',
      imageAlt: '言智求职工作台界面',
      summary: '岗位筛选、证据匹配、定制简历、材料管理和面试复盘。首版只生成草稿，不自动投递或替你发信。',
      lead: '先判断岗位是否值得投入，再围绕真实经历建立证据匹配。所有简历、材料和面试回答保持草稿态，由本人审阅后决定是否使用。',
      platforms: ['本地桌面', '网络 Web', 'Windows 壳（附件与导出）', 'Android'],
      capabilities: [
        '求职档案、岗位漏斗、渠道目录与目标岗位管理',
        '经历证据库、证据匹配和缺口分析',
        '定制简历、岗位材料和附件管理',
        '模拟面试、回答记录与求职复盘',
      ],
      steps: [
        '建立求职档案，补充技能、项目证据、教育和偏好。',
        '添加目标岗位，保存岗位要求和来源，完成优先级筛选。',
        '用证据匹配区分已有证据、待补证据和缺口。',
        '基于证据生成简历草稿，再做模拟面试与复盘。',
        '本人确认后导出简历或附件，再自行投递。',
      ],
      boundary: '首版只生成草稿，不自动投递、自动发信或接管招聘平台账号。附件与导出走当前授权执行面；AI 生成内容需要用户核对事实后再使用。',
      manual: '/promo/manual.html#career',
    },
    {
      key: 'game',
      num: '17',
      title: '游戏工作室',
      tier: 'Pro',
      meta: ['工程回壳', '引擎需完整桌面'],
      featured: false,
      image: '/promo/assets/mode-game.webp',
      imageAlt: '言智游戏工作室界面',
      summary: '模板 Remix、源码、版本快照、静态校验、素材审计和工程导入导出。工程与 ZIP 可经壳，本机引擎构建与试玩仍由完整桌面承担。',
      lead: '从可试玩模板或 Godot / Cocos 工程开始，围绕作品持续修改、快照、试玩、质量诊断和发布准备，而不是只生成一段游戏代码。',
      platforms: ['完整桌面', '网络 Web（作品控制面）', 'Windows 壳（工程导入导出）'],
      capabilities: [
        '内置直播与互动游戏模板，可试玩、开播和 Remix',
        'Godot / Cocos 工程导入导出、源码编辑与版本快照',
        '静态校验、素材许可审计和 AI 披露审计',
        '本机预览、引擎构建、试玩、封面预告片与发布记录',
      ],
      steps: [
        '从模板新建作品，或导入本机 Godot / Cocos Creator 工程。',
        '在创作舞台修改玩法、源码与资源，保存可恢复版本。',
        '先试玩并运行质量诊断、静态校验和素材审计。',
        '在完整桌面执行引擎构建与最终导出，再整理发布记录。',
      ],
      boundary: '工程与 ZIP 导入导出可经授权壳，但本机引擎构建、试玩、封面预告片和编辑器启动仍限完整桌面。网络 Web 不读取本机工程，也不执行 Linux 宿主机游戏引擎。',
      manual: '/promo/manual.html#game',
    },
  ];

  const header = document.getElementById('siteHeader');
  const nav = document.getElementById('siteNav');
  const toggle = document.getElementById('menuToggle');
  const year = document.getElementById('year');
  const modeGrid = document.getElementById('modeGrid');
  const galleryItems = Array.from(document.querySelectorAll('[data-gallery-item]'));
  const lightbox = document.getElementById('shotLightbox');
  const lightboxImage = document.getElementById('shotLightboxImage');
  const lightboxTitle = document.getElementById('shotLightboxTitle');
  const lightboxCount = document.getElementById('shotLightboxCount');
  const lightboxClose = document.getElementById('shotLightboxClose');
  const lightboxPrev = document.getElementById('shotLightboxPrev');
  const lightboxNext = document.getElementById('shotLightboxNext');

  const modeDialog = document.getElementById('modeDialog');
  const modeDialogPanel = modeDialog ? modeDialog.querySelector('.mode-dialog-panel') : null;
  const modeDialogScroll = document.getElementById('modeDialogScroll');
  const modeDialogNum = document.getElementById('modeDialogNum');
  const modeDialogTier = document.getElementById('modeDialogTier');
  const modeDialogTitle = document.getElementById('modeDialogTitle');
  const modeDialogLead = document.getElementById('modeDialogLead');
  const modeDialogPlatforms = document.getElementById('modeDialogPlatforms');
  const modeDialogImage = document.getElementById('modeDialogImage');
  const modeDialogShot = document.getElementById('modeDialogShot');
  const modeDialogCapabilities = document.getElementById('modeDialogCapabilities');
  const modeDialogSteps = document.getElementById('modeDialogSteps');
  const modeDialogBoundary = document.getElementById('modeDialogBoundary');
  const modeDialogCount = document.getElementById('modeDialogCount');
  const modeDialogManual = document.getElementById('modeDialogManual');
  const modeDialogClose = document.getElementById('modeDialogClose');
  const modeDialogPrev = document.getElementById('modeDialogPrev');
  const modeDialogNext = document.getElementById('modeDialogNext');

  const downloadRecommendation = document.getElementById('downloadRecommendation');
  const downloadRecommendationDevice = document.getElementById('downloadRecommendationDevice');
  const downloadRecommendationTitle = document.getElementById('downloadRecommendationTitle');
  const downloadRecommendationText = document.getElementById('downloadRecommendationText');
  const downloadRecommendationAction = document.getElementById('downloadRecommendationAction');
  const downloadCards = Array.from(document.querySelectorAll('[data-download-id]'));

  let galleryIndex = 0;
  let lastFocused = null;
  let lightboxItems = [];
  let activeModeIndex = 0;
  let lastModeFocused = null;

  function syncHeader() {
    if (!header) return;
    header.classList.toggle('is-scrolled', window.scrollY > 18);
  }

  function createSpan(className, text) {
    const node = document.createElement('span');
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function createModeCard(mode, index) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'mode-card' + (mode.featured ? ' is-featured' : '');
    card.dataset.mode = mode.key;
    card.setAttribute('aria-label', `查看${mode.title}模式的截图、功能与使用方法`);

    const preview = document.createElement('span');
    preview.className = 'mode-preview';

    const image = document.createElement('img');
    image.src = mode.image;
    image.alt = '';
    image.width = 1120;
    image.height = 628;
    image.loading = index < 3 ? 'eager' : 'lazy';
    image.decoding = 'async';
    preview.append(image);
    preview.append(createSpan('mode-preview-num', mode.num));
    preview.append(createSpan('mode-preview-open', '查看详情'));

    const body = document.createElement('span');
    body.className = 'mode-body';
    const head = createSpan('mode-head');
    head.append(createSpan('mode-num', mode.num), createSpan('mode-tier', mode.tier));
    body.append(head);
    body.append(createSpan('mode-title', mode.title));
    body.append(createSpan('mode-desc', mode.summary));

    const meta = createSpan('mode-meta');
    mode.meta.forEach(function (item) {
      meta.append(createSpan('', item));
    });
    body.append(meta);

    const cta = createSpan('mode-cta');
    cta.append(createSpan('', '截图 · 功能 · 用法'), createSpan('', '→'));
    cta.lastElementChild.setAttribute('aria-hidden', 'true');
    body.append(cta);

    card.append(preview, body);
    card.addEventListener('click', function () {
      openModeDialog(index, card);
    });
    return card;
  }

  function renderModeCards() {
    if (!modeGrid) return;
    const fragment = document.createDocumentFragment();
    MODE_DATA.forEach(function (mode, index) {
      fragment.append(createModeCard(mode, index));
    });
    modeGrid.replaceChildren(fragment);
  }

  function fillList(element, items, itemTag) {
    if (!element) return;
    const fragment = document.createDocumentFragment();
    items.forEach(function (text) {
      const item = document.createElement(itemTag);
      item.textContent = text;
      fragment.append(item);
    });
    element.replaceChildren(fragment);
  }

  function updateModeDialog() {
    const mode = MODE_DATA[activeModeIndex];
    if (!mode) return;

    if (modeDialogNum) modeDialogNum.textContent = `${mode.num} / ${String(MODE_DATA.length).padStart(2, '0')}`;
    if (modeDialogTier) modeDialogTier.textContent = mode.tier;
    if (modeDialogTitle) modeDialogTitle.textContent = mode.title;
    if (modeDialogLead) modeDialogLead.textContent = mode.lead;
    if (modeDialogImage) {
      modeDialogImage.src = mode.image;
      modeDialogImage.alt = mode.imageAlt;
    }
    if (modeDialogShot) modeDialogShot.setAttribute('aria-label', `放大查看${mode.title}模式截图`);
    if (modeDialogPlatforms) {
      const fragment = document.createDocumentFragment();
      mode.platforms.forEach(function (platform) {
        const badge = document.createElement('span');
        badge.textContent = platform;
        fragment.append(badge);
      });
      modeDialogPlatforms.replaceChildren(fragment);
    }
    fillList(modeDialogCapabilities, mode.capabilities, 'li');
    fillList(modeDialogSteps, mode.steps, 'li');
    if (modeDialogBoundary) modeDialogBoundary.textContent = mode.boundary;
    if (modeDialogCount) modeDialogCount.textContent = `${activeModeIndex + 1} / ${MODE_DATA.length}`;
    if (modeDialogManual) modeDialogManual.href = mode.manual;
    if (modeDialogPrev) modeDialogPrev.setAttribute('aria-label', `查看上一个模式：${MODE_DATA[(activeModeIndex - 1 + MODE_DATA.length) % MODE_DATA.length].title}`);
    if (modeDialogNext) modeDialogNext.setAttribute('aria-label', `查看下一个模式：${MODE_DATA[(activeModeIndex + 1) % MODE_DATA.length].title}`);
    if (modeDialogScroll) modeDialogScroll.scrollTop = 0;
  }

  function openModeDialog(index, trigger) {
    if (!modeDialog) return;
    activeModeIndex = (index + MODE_DATA.length) % MODE_DATA.length;
    lastModeFocused = trigger || document.activeElement;
    fillModeDialogAndOpen();
  }

  function fillModeDialogAndOpen() {
    updateModeDialog();
    modeDialog.hidden = false;
    modeDialog.setAttribute('aria-hidden', 'false');
    document.body.classList.add('is-mode-dialog-open');
    if (modeDialogPanel) modeDialogPanel.focus({ preventScroll: true });
  }

  function closeModeDialog() {
    if (!modeDialog || modeDialog.hidden) return;
    modeDialog.hidden = true;
    modeDialog.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('is-mode-dialog-open');
    if (lastModeFocused && typeof lastModeFocused.focus === 'function') lastModeFocused.focus();
  }

  function stepModeDialog(delta) {
    if (!modeDialog || modeDialog.hidden) return;
    activeModeIndex = (activeModeIndex + delta + MODE_DATA.length) % MODE_DATA.length;
    updateModeDialog();
    if (modeDialogPanel) modeDialogPanel.focus({ preventScroll: true });
  }

  function trapModeDialogFocus(event) {
    if (!modeDialog || modeDialog.hidden || event.key !== 'Tab') return;
    const focusable = Array.from(
      modeDialog.querySelectorAll('button:not([disabled]):not([tabindex="-1"]), a[href]')
    ).filter(function (element) {
      return element.offsetParent !== null;
    });
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === modeDialogPanel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function detectDevice() {
    const ua = window.navigator.userAgent || '';
    const platform = window.navigator.platform || '';
    const hintPlatform = (window.navigator.userAgentData && window.navigator.userAgentData.platform) || '';
    const touchPoints = window.navigator.maxTouchPoints || 0;
    const isIOS = /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && touchPoints > 1);
    const isAndroid = !isIOS && (/Android/i.test(ua) || /Android/i.test(hintPlatform));
    const isWindows = !isIOS && !isAndroid && (/Windows/i.test(ua) || /^Win/i.test(platform) || /^Windows$/i.test(hintPlatform));
    const isMac = !isIOS && !isAndroid && !isWindows && (/Macintosh|Mac OS X/i.test(ua) || /^Mac/i.test(platform) || /^macOS$/i.test(hintPlatform));
    const isLinux = !isIOS && !isAndroid && !isWindows && !isMac && (/Linux/i.test(ua) || /Linux/i.test(platform) || /^Linux$/i.test(hintPlatform));
    const source = `${ua} ${platform}`;
    let arch = 'unknown';

    if (/arm64|aarch64/i.test(source)) arch = 'arm64';
    else if (/armv7|armeabi|aarch32/i.test(source)) arch = 'arm32';
    else if (/x64|x86_64|amd64|win64/i.test(source)) arch = 'x64';
    else if (/\bi[3-6]86\b/i.test(source)) arch = 'x86';

    return {
      type: isIOS ? 'ios' : isAndroid ? 'android' : isWindows ? 'windows' : isMac ? 'macos' : isLinux ? 'linux' : 'unknown',
      arch: arch,
    };
  }

  async function refineDevice(device) {
    const uaData = window.navigator.userAgentData;
    if (!uaData || typeof uaData.getHighEntropyValues !== 'function') return device;

    try {
      const values = await uaData.getHighEntropyValues(['architecture', 'bitness']);
      const architecture = String(values.architecture || '').toLowerCase();
      const bitness = String(values.bitness || '');
      if (device.type === 'android' && architecture === 'arm') {
        device.arch = bitness === '32' ? 'arm32' : bitness === '64' ? 'arm64' : device.arch;
      } else if (device.type === 'windows' && architecture === 'x86') {
        device.arch = bitness === '32' ? 'x86' : 'x64';
      } else if (device.type === 'windows' && architecture === 'arm' && bitness === '64') {
        device.arch = 'arm64';
      }
    } catch (_) {}

    return device;
  }

  function recommendationFor(device) {
    if (device.type === 'windows') {
      if (device.arch === 'x86') {
        return {
          cardId: 'web',
          device: 'Windows 32 位',
          title: '当前系统建议直接使用 Web 工作台',
          text: '现有 Windows 安装包仅支持 x64，当前浏览器可以直接打开网络版企业登录页。',
          action: '打开 Web 工作台',
        };
      }
      return {
        cardId: 'windows-client',
        device: device.arch === 'arm64' ? 'Windows ARM64' : 'Windows x64',
        title: '推荐下载网络版 Windows 客户端',
        text: device.arch === 'arm64'
          ? '现有 Windows 安装包为 x64，Windows on ARM 可由系统兼容运行，安装后进入企业账号登录。'
          : '已按当前 Windows 设备匹配 x64 安装包，安装后进入企业账号登录。需要本地个人版或企业版时可在下方手动选择。',
        action: '下载 Windows 客户端',
      };
    }

    if (device.type === 'android') {
      if (device.arch === 'arm32') {
        return {
          cardId: 'android-arm32',
          device: 'Android 32 位',
          title: '推荐下载 Android 32 位兼容 APK',
          text: '当前 Android 设备匹配 32 位兼容包，安装后登录所属企业空间。',
          action: '下载 32 位 APK',
        };
      }
      return {
        cardId: 'android-arm64',
        device: 'Android 设备',
        title: '推荐下载 Android 64 位 APK',
        text: '现代 Android 手机和平板优先使用 64 位版本；如果设备较老无法安装，再选择 32 位兼容包。',
        action: '下载 64 位 APK',
      };
    }

    if (device.type === 'macos' || device.type === 'linux' || device.type === 'ios') {
      const labels = { macos: 'macOS', linux: 'Linux', ios: 'iOS' };
      return {
        cardId: 'web',
        device: labels[device.type],
        title: `当前为 ${labels[device.type]}，推荐直接使用 Web 工作台`,
        text: '当前暂未提供该系统的独立安装包，可直接登录企业空间使用 Web 版。',
        action: '打开 Web 工作台',
      };
    }

    return {
      cardId: 'web',
      device: '当前设备',
      title: '未能识别系统，推荐直接使用 Web 工作台',
      text: '你也可以在下方按设备系统手动选择可用的安装包。',
      action: '打开 Web 工作台',
    };
  }

  function applyDownloadRecommendation(device) {
    const plan = recommendationFor(device);
    const targetCard = downloadCards.find(function (card) {
      return card.getAttribute('data-download-id') === plan.cardId;
    });

    downloadCards.forEach(function (card) {
      const recommended = card === targetCard;
      card.classList.toggle('is-recommended', recommended);
      const badge = card.querySelector('[data-recommend-badge]');
      if (badge) badge.hidden = !recommended;
    });

    if (!downloadRecommendation || !targetCard) return;
    const targetLink = targetCard.querySelector('a.btn');
    if (downloadRecommendationDevice) downloadRecommendationDevice.textContent = `当前设备推荐 · ${plan.device}`;
    if (downloadRecommendationTitle) downloadRecommendationTitle.textContent = plan.title;
    if (downloadRecommendationText) downloadRecommendationText.textContent = plan.text;
    if (downloadRecommendationAction && targetLink) {
      downloadRecommendationAction.href = targetLink.getAttribute('href') || '#download';
      downloadRecommendationAction.textContent = plan.action;
      if (targetLink.hasAttribute('download')) downloadRecommendationAction.setAttribute('download', '');
      else downloadRecommendationAction.removeAttribute('download');
    }
    downloadRecommendation.hidden = false;
  }

  function normalizeLightboxItem(item) {
    if (item && typeof item === 'object' && typeof item.image === 'string') {
      return { image: item.image, title: item.title || '' };
    }
    const source = item && typeof item.querySelector === 'function' ? item.querySelector('img') : null;
    return {
      image: (source && (source.currentSrc || source.src)) || '',
      title: (item && item.getAttribute && item.getAttribute('data-title')) || (source && source.alt) || '',
    };
  }

  function showLightbox(index, items) {
    if (!lightbox || !lightboxImage) return;
    const nextItems = Array.isArray(items) && items.length ? items : lightboxItems;
    if (!nextItems.length) return;
    lightboxItems = nextItems;
    galleryIndex = (index + lightboxItems.length) % lightboxItems.length;
    const current = normalizeLightboxItem(lightboxItems[galleryIndex]);

    lightboxImage.src = current.image;
    lightboxImage.alt = current.title;
    if (lightboxTitle) lightboxTitle.textContent = current.title;
    if (lightboxCount) lightboxCount.textContent = `${galleryIndex + 1} / ${lightboxItems.length}`;

    if (lightbox.hidden) {
      lastFocused = document.activeElement;
      lightbox.hidden = false;
      lightbox.setAttribute('aria-hidden', 'false');
      document.body.classList.add('is-lightbox-open');
      if (lightboxClose) lightboxClose.focus();
    }
  }

  function closeLightbox() {
    if (!lightbox || lightbox.hidden) return;
    lightbox.hidden = true;
    lightbox.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('is-lightbox-open');
    if (lightboxImage) lightboxImage.removeAttribute('src');
    if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
  }

  function stepLightbox(delta) {
    if (!lightbox || lightbox.hidden) return;
    showLightbox(galleryIndex + delta, lightboxItems);
  }

  function trapLightboxFocus(event) {
    if (!lightbox || lightbox.hidden || event.key !== 'Tab') return;
    const focusable = [lightboxClose, lightboxPrev, lightboxNext].filter(function (element) {
      return element && element.offsetParent !== null;
    });
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  renderModeCards();

  if (downloadCards.length) {
    const initialDevice = detectDevice();
    const initialArch = initialDevice.arch;
    applyDownloadRecommendation(initialDevice);
    refineDevice(initialDevice).then(function (device) {
      if (device.arch !== initialArch) applyDownloadRecommendation(device);
    });
  }

  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      const open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? '关闭导航' : '打开导航');
    });

    nav.addEventListener('click', function (event) {
      if (event.target instanceof HTMLAnchorElement) {
        nav.classList.remove('is-open');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', '打开导航');
      }
    });
  }

  if (modeDialog) {
    modeDialog.addEventListener('click', function (event) {
      if (event.target instanceof HTMLElement && event.target.closest('[data-mode-close]')) {
        closeModeDialog();
      }
    });
    if (modeDialogClose) modeDialogClose.addEventListener('click', closeModeDialog);
    if (modeDialogPrev) modeDialogPrev.addEventListener('click', function () { stepModeDialog(-1); });
    if (modeDialogNext) modeDialogNext.addEventListener('click', function () { stepModeDialog(1); });
    if (modeDialogShot) {
      modeDialogShot.addEventListener('click', function () {
        const modeScreenshots = MODE_DATA.map(function (mode) {
          return { image: mode.image, title: `${mode.title} · 模式界面` };
        });
        showLightbox(activeModeIndex, modeScreenshots);
      });
    }
  }

  if (lightbox) {
    lightbox.setAttribute('aria-hidden', 'true');
    galleryItems.forEach(function (item, index) {
      item.addEventListener('click', function () {
        showLightbox(index, galleryItems);
      });
    });

    lightbox.addEventListener('click', function (event) {
      if (!(event.target instanceof HTMLElement)) return;
      if (event.target.closest('img, button, figcaption')) return;
      closeLightbox();
    });
    if (lightboxClose) lightboxClose.addEventListener('click', closeLightbox);
    if (lightboxPrev) lightboxPrev.addEventListener('click', function () { stepLightbox(-1); });
    if (lightboxNext) lightboxNext.addEventListener('click', function () { stepLightbox(1); });
  }

  document.addEventListener('keydown', function (event) {
    if (lightbox && !lightbox.hidden) {
      if (event.key === 'Escape') closeLightbox();
      else if (event.key === 'ArrowLeft') stepLightbox(-1);
      else if (event.key === 'ArrowRight') stepLightbox(1);
      else if (event.key === 'Tab') trapLightboxFocus(event);
      return;
    }

    if (modeDialog && !modeDialog.hidden) {
      if (event.key === 'Escape') closeModeDialog();
      else if (event.key === 'ArrowLeft') stepModeDialog(-1);
      else if (event.key === 'ArrowRight') stepModeDialog(1);
      else if (event.key === 'Tab') trapModeDialogFocus(event);
    }
  });

  if (year) year.textContent = String(new Date().getFullYear());
  syncHeader();
  window.addEventListener('scroll', syncHeader, { passive: true });
})();
