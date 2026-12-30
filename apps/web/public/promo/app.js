(function () {
  'use strict';

  const MODE_DATA = [
    {
      key: 'office',
      category: 'work',
      num: '01',
      title: '办公',
      tier: 'Lite 起',
      meta: ['多端', '文档与任务'],
      featured: false,
      image: '/promo/assets/mode-office.webp',
      imageAlt: '言智办公模式界面',
      summary: '文档、表格、PPT、邮件、日历、文件预览和日常任务都在一个工作界面里完成。',
      lead: '几句话直接做，也可以调用本机文件和工具分步完成；常用文件、邮件和资料不用反复切换应用。',
      platforms: ['本地桌面', '网络版浏览器客户端', '网络版 Windows 客户端', 'Android'],
      capabilities: [
        '任务对话、计划拆分与多步骤执行状态，过程可展开查看',
        '文档、表格、PPT、邮件、日历、通讯录与文件预览',
        '办公模板中心：17 套 Word / Excel / PPT 模板，支持 AI 填表、真实文件生成与工作区模板沉淀',
        'Skill 出向分发、语音成稿、资讯日报与会议决策考古',
        '工作区、知识库、上下文和工具挂载集中管理',
        '本机文件与命令由完整桌面或已授权的网络版 Windows 客户端执行',
      ],
      steps: [
        '新建任务，写清目标、材料位置和交付格式。',
        '按需选择工作目录、智能体或参考文件，再补充约束。',
        '在结果区查看步骤、工具调用和产物，敏感动作先确认。',
        '需要继续修改时直接在同一任务中追加要求，保留上下文。',
      ],
      boundary: '本地文件、命令和桌面操作不会由网络后端代跑。网络版浏览器客户端通过授权客户端访问本机文件；网络版 Windows 客户端离线或越界时会明确失败。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'live',
      category: 'media',
      num: '02',
      title: '直播',
      tier: 'Pro',
      meta: ['完整桌面', '本机音视频'],
      featured: false,
      image: '/promo/assets/mode-live.webp',
      imageAlt: '言智直播模式界面',
      summary: '采集屏幕、窗口、摄像头和麦克风，支持人工直播、宠物主播和直播游戏。',
      lead: '先检查画面源和推流配置，再编排场景、虚拟人和互动玩法；直播结束后保存录制。',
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
      category: 'work',
      num: '03',
      title: '工作流',
      tier: 'Basic 起',
      meta: ['桌面 / 客户端', '节点与定时'],
      featured: false,
      image: '/promo/assets/mode-wf.webp',
      imageAlt: '言智工作流模式界面',
      summary: '用节点画布串起模型、工具、API、分支、循环和定时任务。',
      lead: '流程可以单节点调试、整条试跑，查看每次运行的节点结果，稳定后再定时执行。',
      platforms: ['本地桌面', '网络版浏览器客户端', '网络版 Windows 客户端'],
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
      boundary: '调用本机文件、命令或特定桌面能力的节点必须由完整桌面或在线客户端执行。客户端离线、路径越界或节点能力缺失时会失败，不回落到 Web 后端。',
      manual: '/promo/manual.html#automation',
    },
    {
      key: 'dev',
      category: 'build',
      num: '04',
      title: '开发模式',
      tier: 'Basic 起',
      meta: ['本机项目', 'Git / LSP / Shell'],
      featured: true,
      image: '/promo/assets/mode-dev.webp',
      imageAlt: '言智开发模式界面',
      summary: '直接在项目里读代码、改文件、查调用关系、跑诊断和测试，并管理 Git。',
      lead: '读项目、改代码、查调用关系、执行命令、看差异并跑测试，都在同一个项目里完成。',
      platforms: ['本地桌面', '网络版 Windows 客户端（授权项目）'],
      capabilities: [
        '项目文件树、编辑器、语义搜索、定义跳转与 CodeGraph',
        '代码任务模板：需求开发、读懂项目、接口、审查、重构和补测',
        '诊断、构建、测试、命令与 Python 执行结果回传',
        'Git 状态、分支、差异、提交历史和 worktree 协作',
      ],
      steps: [
        '本地完整桌面直接打开项目；网络版客户端先授权包含项目的根目录。',
        '在开发模式选择项目工作区，确认当前目录和分支。',
        '用文件树、代码搜索、定义跳转或 CodeGraph 阅读代码。',
        '修改后先看差异，再执行诊断、测试或构建并检查输出。',
        '确认通过后用 Git 面板提交，继续下一轮任务。',
      ],
      boundary: '网络版浏览器客户端不读取服务器上的项目，也不启动宿主机代码服务。项目读写、命令、LSP 和 Git 必须经绑定客户端在授权目录内执行；路径不能逃逸到工作区外。',
      manual: '/promo/manual.html#dev',
    },
    {
      key: 'embedded',
      category: 'build',
      num: '05',
      title: '嵌入式开发',
      tier: 'Pro',
      meta: ['完整桌面', '串口与板卡'],
      featured: false,
      image: '/promo/assets/mode-embedded.webp',
      imageAlt: '言智嵌入式开发模式界面',
      summary: '管理开发板项目、编译烧录、串口调试、协议曲线和实验记录；没有板卡时先用模拟设备练。',
      lead: '把代码、设备连接和串口观测放在一个工作台，改完马上烧录验证；模拟设备可用于先理解协议。',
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
      boundary: '真实 USB、串口、烧录器和烧录流程只能由完整桌面对接；网络版与轻量客户端当前不执行这些本机硬件能力。模拟设备用于学习演示，不代表实体板卡已经连接。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'rpa',
      category: 'work',
      num: '06',
      title: '自动化',
      tier: 'Basic 起',
      meta: ['客户端浏览器', '本地文件步骤'],
      featured: false,
      image: '/promo/assets/mode-rpa.webp',
      imageAlt: '言智自动化模式界面',
      summary: '把重复操作录成固定脚本，驱动浏览器、桌面窗口和本地文件；正式回放不临时调用模型。',
      lead: '每一步都能试跑、检查和查看日志，稳定后发布固定版本，再交给定时任务或手动运行。',
      platforms: ['本地桌面', '网络版 Windows 客户端'],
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
      boundary: '浏览器登录态、桌面窗口和本地文件步骤必须在绑定客户端上执行，不把账号 Cookie 或本机登录环境搬到 Web 后端。正常回放不调用模型。',
      manual: '/promo/manual.html#automation',
    },
    {
      key: 'clip',
      category: 'media',
      num: '07',
      title: '剪辑模式',
      tier: 'Pro',
      meta: ['标准链路由客户端执行', 'ffmpeg / whisper'],
      featured: true,
      image: '/promo/assets/mode-clip.webp',
      imageAlt: '言智剪辑模式界面',
      summary: '导入素材、生成代理和字幕、做多机位与节拍切点、配音、抠像、竖屏重构和成片导出。',
      lead: '用项目和时间线管理素材与特效，重复处理交给本机工具链，工程始终可预览、可修改、可导出。',
      platforms: ['完整桌面', '网络版 Windows 客户端（标准媒体链路）'],
      capabilities: [
        '素材导入、代理、多机位、音频同步与节拍切点',
        'ASR、字幕动画、TTS、音效、贴纸和画面特效',
        '竖屏重构、抠像、画幅调整与成片预览',
        '本机 ffmpeg / ffprobe 渲染和后台渲染队列',
      ],
      steps: [
        '在完整桌面打开素材，或在网络版客户端中把素材放入授权工作区。',
        '新建剪辑工程，导入视频、音频、图片和字幕并统一规格。',
        '按需生成代理、字幕、配音、节拍与特效，先看预览。',
        '确认客户端 ffmpeg / ffprobe 可用后导出成片到交付目录。',
      ],
      boundary: 'ffmpeg、whisper、TTS 与成片渲染在绑定电脑上处理，Web 后端不运行服务器媒体进程。剪映草稿和 3D 生成当前仍限完整桌面。',
      manual: '/promo/manual.html#clip',
    },
    {
      key: 'director',
      category: 'media',
      num: '08',
      title: '多媒体工作室',
      tier: 'Pro',
      meta: ['分镜与逐镜审批', '交付剪辑'],
      featured: true,
      image: '/promo/assets/mode-director.webp',
      imageAlt: '言智多媒体工作室界面',
      summary: '统一入口做短剧、口播、图片、音频和视频；由多媒体制作人牵头、AI 导演负责分镜与镜头审批，审片后交给独立剪辑模式。',
      lead: '先选创作类型，再描述目标；批量生成和发布前由人确认，避免结果直接进成片。',
      platforms: ['完整桌面', '网络版浏览器客户端', '网络版 Windows 客户端（媒体产物）'],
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
      boundary: '网络版可维护作品和分镜控制面数据，但素材、生成产物和成片必须落到绑定客户端的授权工作区。没有在线客户端时，本机产物相关执行会明确失败。',
      manual: '/promo/manual.html#clip',
    },
    {
      key: 'design',
      category: 'build',
      num: '09',
      title: '智造设计',
      tier: 'Pro',
      meta: ['住宅建筑设计', '3D / 线稿 / 提示词 JSON'],
      featured: false,
      image: '/promo/assets/mode-design.webp',
      imageAlt: '言心智造设计模式界面',
      summary: '住宅建筑设计工作台：平面布置、可编辑工程线稿、DXF 与提示词 JSON 在同一项目里完成，3D 看房在完整客户端提供。',
      lead: '网页即可免登录打开独立智造设计前端，聚焦 2D 平面与提示词 JSON；项目自动保存到本机，AI 提案仍按待审变更处理。',
      platforms: ['免登录独立网页', '本地桌面', '网络版 Windows 客户端（设计产物）'],
      capabilities: [
        '住宅户型、房间、墙体、门窗、家具与场地一体化编辑',
        '独立网页聚焦 2D 平面与提示词 JSON，3D 看房、PBR / HDRI 材质在完整客户端提供',
        '可编辑平面 / 立面 / 剖面 / 轴测线稿，SVG / PNG / DXF 导出',
        '结构化提示词 JSON、多模型适配、图片表达与项目版本留档',
      ],
      steps: [
        '打开独立网页进入 2D 平面，选择住宅样例或从零画墙。',
        '在 2D 平面和模型树中布置并检查住宅对象。',
        '进入提示词阶段，用固定模板生成可复制的嵌套 JSON。',
        '在 2D 平面和提示词阶段继续编辑，结果自动保存在当前浏览器。',
      ],
      boundary: '独立网页版无需登录，聚焦 2D 平面与提示词 JSON，项目与编辑结果保存在当前浏览器；3D 看房、PBR / HDRI、AI 出图等完整能力需桌面或授权客户端。方案结果不替代施工图审查。',
      direct: '/design/',
      directLabel: '免登录体验智造设计',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'cnc',
      category: 'build',
      num: '18',
      title: '数控工作室',
      tier: 'Pro',
      meta: ['3D 打印建模', '参数化与 STL'],
      featured: false,
      image: '/promo/assets/mode-cnc.webp',
      imageAlt: '言智数控工作室界面',
      summary: '从参数化模型到打印前检查的 3D 打印工作台，覆盖壁厚、悬垂、摆放和耗材估算。',
      lead: 'AI 打印工程师读取当前模型与打印参数，修改先给提案，确认后才写回模型。',
      platforms: ['本地桌面', '完整桌面能力'],
      capabilities: [
        '参数化盒体、支架与常用打印模型建模',
        '壁厚、悬垂、摆放和打印前风险检查',
        '材料、层高、耗时与耗材估算',
        'STL / JSON 导出和本地自动保存',
      ],
      steps: [
        '选择模型模板或输入尺寸参数生成打印对象。',
        '选择打印机、材料与层高并查看打印前检查。',
        '让 AI 打印工程师复核风险或给出减重方案。',
        '确认检查结果后导出 STL 与项目参数。',
      ],
      boundary: '耗材和耗时是方案估算，不代表实际切片结果；正式打印前仍需在切片软件中复核支撑、温度与机器参数。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'electronics',
      category: 'build',
      num: '19',
      title: '电子工坊',
      tier: 'Pro',
      meta: ['电路打板', '机器人 · BOM'],
      featured: false,
      image: '/promo/assets/mode-electronics.webp',
      imageAlt: '言智电子工坊界面',
      summary: '电路打板、机器人结构与懒人开关同一工作台，覆盖原理连接、板框、BOM 和固件草稿。',
      lead: '从模板开始搭板，检查网络、供电与封装边界，再导出可交给 EDA 复核的中间产物。',
      platforms: ['本地桌面', '完整桌面能力'],
      capabilities: [
        '低压智能开关、桌面机器人和环境节点模板',
        'ESP32-C3 / GPIO / 继电器 / 电源网络编排',
        '板框、封装、DRC 摘要和 BOM 清单',
        'Gerber、BOM CSV、固件草稿和 JSON 导出',
      ],
      steps: [
        '选择电路打板或机器人模板并确认主控。',
        '调整器件、网络和板框尺寸，查看布局连接。',
        '通过 AI 硬件工程师复核 DRC 与 BOM 缺口。',
        '导出制造包前在 KiCad 等专业工具完成最终验证。',
      ],
      boundary: '应用内 PCB 画布用于方案设计与复核，不是完整 EDA；打板前必须由专业工具完成封装、DRC、电气与安规验证。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'novel',
      category: 'media',
      num: '10',
      title: '小说工作室',
      tier: 'Pro',
      meta: ['项目与章节', '控制面 + 客户端文件'],
      featured: false,
      image: '/promo/assets/mode-novel.webp',
      imageAlt: '言智小说工作室界面',
      summary: '管理长篇作品、章节、自动保存、角色、设定和故事记忆，续写时保持前后连贯。',
      lead: '续写、改写和连续性检查都基于同一部作品；本地稿件与导出由桌面端或网络版 Windows 客户端处理。',
      platforms: ['本地桌面', '网络版浏览器客户端', '网络版 Windows 客户端（本地稿件）', 'Android'],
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
      boundary: '本地稿件、导入和导出走完整桌面或授权客户端。来源改编与发布入口遵守版权、平台授权和公开访问边界，不绕过登录、付费或访问限制。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'ops',
      category: 'ops',
      num: '11',
      title: '运维',
      tier: 'Pro',
      meta: ['Web 可用', '显式远程目标'],
      featured: true,
      image: '/promo/assets/mode-ops.webp',
      imageAlt: '言智运维模式界面',
      summary: '在 Web 里管理已保存的 SSH、Docker、数据库只读查询、SFTP、终端和 Runbook。',
      lead: '每条操作都绑定已保存的连接，受权限、主机指纹、环境标签和写操作审批控制。',
      platforms: ['本地桌面', '网络版浏览器客户端', '网络版 Windows 客户端'],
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
        '执行后查看输出和审计记录，把处理步骤保存为 Runbook。',
      ],
      boundary: 'Web 可以管理显式配置的远程连接，但通用 Agent 对 Web 服务器宿主机强制只读，不执行宿主机命令。写操作受 RBAC、环境标签和人工审批控制。',
      manual: '/promo/manual.html#ops',
    },
    {
      key: 'sec',
      category: 'ops',
      num: '12',
      title: '安全',
      tier: 'Pro',
      meta: ['完整桌面', '审计与扫描'],
      featured: false,
      image: '/promo/assets/mode-sec.webp',
      imageAlt: '言智安全模式界面',
      summary: '登记授权范围后做侦察、扫描、基线审计和证据归档，外部目标与本机体检分开。',
      lead: '先确认授权范围，再运行工具、核对原始证据和误报；演示数据不会当成真实结论。',
      platforms: ['完整桌面', '网络版浏览器客户端（受限控制面）'],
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
      boundary: '安全能力只允许对自有资产或已获书面授权的目标执行。真实本机工具链和完整实验能力留在完整桌面；网络版浏览器客户端不执行宿主机扫描，演示数据会明确标识。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'shop',
      category: 'work',
      num: '13',
      title: '店铺运营',
      tier: 'Pro',
      meta: ['业务库', '客户端浏览器'],
      featured: false,
      image: '/promo/assets/mode-shop.webp',
      imageAlt: '言智店铺运营模式界面',
      summary: '在一个项目里管理商品、订单、发货、库存、物流和利润，登录态浏览器操作交给客户端。',
      lead: '没有正式连接时先用演示数据熟悉流程，接入平台后再用真实数据处理运营。',
      platforms: ['本地桌面', '网络版浏览器客户端（业务库）', '网络版 Windows 客户端（浏览器）'],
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
        '按周查看利润与经营报告，把登录态浏览器任务交给授权客户端。',
      ],
      boundary: '平台业务数据可保存在控制面；需要登录态、平台后台页面或本机文件的步骤在已授权的网络版 Windows 客户端执行。演示种子不会冒充成真实店铺数据。',
      manual: '/promo/manual.html#modes',
    },
    {
      key: 'learning',
      category: 'growth',
      num: '14',
      title: '学习',
      tier: 'Pro',
      meta: ['多端', '单步沉浸'],
      featured: true,
      image: '/promo/assets/mode-learning.webp',
      imageAlt: '言智学习模式界面',
      summary: '22 科课程、编程与算法实践、题库、陪练、复习路径和公共图书馆。',
      lead: '课程总览负责选课，进入知识点后只显示当前步骤，用练习、实践和复习判断是否掌握。',
      platforms: ['本地桌面', '网络版浏览器客户端', '网络版 Windows 客户端', 'Android'],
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
      category: 'growth',
      num: '15',
      title: '视觉学习',
      tier: 'Pro',
      meta: ['多端', '交互可视化'],
      featured: false,
      image: '/promo/assets/mode-visual.webp',
      imageAlt: '言智视觉学习模式界面',
      summary: '用可调参数的数学图像、物理运动、电磁场和医学三维图鉴，把抽象关系变成可观察的模型。',
      lead: '每个场景都能暂停、单步、重置并显示当前状态，动画不是唯一依据。',
      platforms: ['本地桌面', '网络版浏览器客户端', '网络版 Windows 客户端', 'Android'],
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
      category: 'growth',
      num: '16',
      title: '求职工作台',
      tier: 'Pro',
      meta: ['多端', '草稿与证据'],
      featured: true,
      image: '/promo/assets/mode-career.webp',
      imageAlt: '言智求职工作台界面',
      summary: '整理岗位、经历证据、定制简历、附件和面试复盘；只生成草稿，不自动投递。',
      lead: '先判断岗位是否值得投，再用真实经历匹配证据；所有材料由本人确认后使用。',
      platforms: ['本地桌面', '网络版浏览器客户端', '网络版 Windows 客户端（附件与导出）', 'Android'],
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
      category: 'build',
      num: '17',
      title: '游戏工作室',
      tier: 'Pro',
      meta: ['工程由客户端执行', '引擎需完整桌面'],
      featured: false,
      image: '/promo/assets/mode-game.webp',
      imageAlt: '言智游戏工作室界面',
      summary: '从模板或 Godot / Cocos 工程开始，改玩法、存快照、试玩、做校验和素材审计，再准备发布。',
      lead: '工程与 ZIP 可由网络版 Windows 客户端导入导出；本机引擎构建和试玩仍在完整桌面完成。',
      platforms: ['完整桌面', '网络版浏览器客户端（作品控制面）', '网络版 Windows 客户端（工程导入导出）'],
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
      boundary: '工程与 ZIP 导入导出可经授权客户端，但本机引擎构建、试玩、封面预告片和编辑器启动仍限完整桌面。网络版浏览器客户端不读取本机工程，也不执行 Linux 宿主机游戏引擎。',
      manual: '/promo/manual.html#game',
    },
    {
      key: 'video-commerce',
      category: 'media',
      num: '20',
      title: '带货视频',
      tier: 'Pro',
      meta: ['商品图 · 脚本闸门', '免费快剪 / AI 成片'],
      featured: false,
      image: '/promo/assets/mode-video-commerce.webp',
      imageAlt: '言智带货视频工作台界面',
      summary: '围绕商品输入、脚本闸门、成片与文案推进短视频生产，免费快剪与 AI 成片分层可选。',
      lead: '先锁定商品事实和卖点，再选带货形式、出片档位和平台比例，避免脚本与成片口径漂移。',
      platforms: ['本地桌面', '完整桌面能力'],
      capabilities: [
        '商品名称、图片、卖点和目标平台的统一输入',
        '真人直播、情景短剧、图文混剪等带货形式',
        '免费快剪与 AI 成片两条生产路径',
        '多平台比例、成片检查与发布文案',
      ],
      steps: [
        '填写商品信息与可选的核心卖点。',
        '选择带货形式、出片档位和平台比例。',
        '生成并确认脚本闸门，再进入成片生产。',
        '检查成片与文案后保存到当前项目。',
      ],
      boundary: 'AI 脚本和成片仍可能出错，发布前必须核对商品事实、价格、功效宣称和平台广告规则；不得编造效果或资质。',
      manual: '/promo/manual.html#clip',
    },
    {
      key: 'qa',
      category: 'build',
      num: '21',
      title: '测试模式',
      tier: 'Pro',
      meta: ['接口与协议', '性能 · 渗透 · AppScan'],
      featured: true,
      image: '/promo/assets/mode-qa.webp',
      imageAlt: '言智测试模式工作台界面',
      summary: '在同一工作区发送 HTTP、SSE、WebSocket、TCP/UDP 请求，执行确定性断言、性能压测与授权安全验证，并保存原始证据。',
      lead: '左侧维护请求集合，中间配置请求与断言，右侧直接查看响应证据；主动安全验证必须由人工确认。',
      platforms: ['本地桌面', 'Android 个人版', '网络版 Windows 客户端（本机运行时）'],
      capabilities: [
        'HTTP/HTTPS、SSE、WebSocket、TCP/UDP 与自定义字段协议',
        '环境变量、secret 脱敏、确定性断言、批量运行与原始证据',
        '并发压测、RPS、错误率、P50/P95/P99 延迟和历史结果',
        '扫描作业、一键渗透验证、基线复测与 HCL AppScan 入口',
      ],
      steps: [
        '新建请求集合与环境，填写协议、目标、请求头和负载。',
        '添加状态码、响应内容、耗时等确定性断言并执行。',
        '在响应与证据区核对状态、正文、耗时和断言结果。',
        '需要性能或安全验证时，进入对应面板并确认授权范围。',
      ],
      boundary: '主动扫描和渗透验证只允许用于自有或已获书面授权的目标，由人工确认一次性授权；不得自动写业务接口。托管网络版禁用宿主机协议执行、压测和主动扫描。',
      manual: '/promo/manual.html#modes',
    },
  ];

  const HERO_MODE_KEYS = ['office', 'dev', 'design', 'learning', 'game'];
  const COMPARE_DATA = {
    all: {
      kicker: '五条产品线',
      title: '选版本，先看数据放哪、任务在哪跑',
      body: '个人版和企业版把后端和数据放在自己的电脑上；网络版把控制面放在云端，由网络版 Windows 客户端接本机能力；Android 默认运行本机个人版，也可切换到云端后端。',
      facts: [
        ['本地执行', '本地个人版 / 企业版'],
        ['企业控制面', '网络版浏览器客户端 + 多租户管理'],
        ['本机文件与命令', '完整桌面，或在线的网络版 Windows 客户端'],
        ['随身入口', 'Android 个人版 · 7 个高频模式'],
      ],
    },
    personal: {
      kicker: '内置免费额度',
      title: '本地版 · 个人版',
      body: '装在自己的 Windows 电脑，不用登录。内置 agnes 平台带少量免费 Token，可以直接试用；免费额度不稳定，长期使用建议换成自己的模型 API。',
      facts: [
        ['模型试用', '内置 agnes · 少量免费 Token'],
        ['长期使用', 'OpenAI / Anthropic / 兼容 API'],
        ['数据位置', '独立 personal.db，留在本机'],
        ['适合场景', '个人项目、开发、剪辑、设计、学习'],
      ],
    },
    enterprise: {
      kicker: '多用户协作',
      title: '本地版 · 企业版',
      body: '部署在企业自己的电脑或服务器上，成员登录后共享企业空间、模型资源、知识库与工作流，同时保留个人数据隔离。',
      facts: [
        ['数据位置', '企业自管 data.db'],
        ['账号体系', '超级管理员 / 企业管理员 / 成员'],
        ['企业能力', '空间、成员、品牌、模块与资源授权'],
        ['适合场景', '企业内网部署、团队共享空间'],
      ],
    },
    web: {
      kicker: '需要登录',
      title: '网络版 · 浏览器客户端',
      body: '浏览器直接进入企业空间，适合管理任务、知识库、团队资源、模型平台、工作流，以及经显式配置和审批的远程运维连接。',
      facts: [
        ['运行位置', '浏览器 + 云端控制面'],
        ['宿主机命令', '通用 Agent 强制只读'],
        ['远程运维', 'SSH / Docker / 数据库 / SFTP'],
        ['适合场景', '团队协作、跨设备访问、受控远程运维'],
      ],
    },
    shell: {
      kicker: '网络版客户端',
      title: '网络版 · Windows 客户端',
      body: '客户端不内置后端，登录后把当前电脑授权目录里的文件、命令、媒体和浏览器能力接入在线任务。',
      facts: [
        ['运行位置', '远程前端 + 客户端执行'],
        ['访问范围', '只允许明确授权的根目录'],
        ['失败策略', '离线、越界或缺失能力直接失败'],
        ['适合场景', '用 Web 协作，同时安全使用本机能力'],
      ],
    },
    android: {
      kicker: '默认免登录',
      title: 'Android · 个人版',
      body: '手机和平板默认使用本机内嵌后端和独立的 personal.db，不用登录；需要跨设备协作时，可在登录页填写云端后端地址并切换到企业空间。',
      facts: [
        ['默认形态', '本机个人版 · 免登录'],
        ['网络使用', '同一个 APK 可切换到云端后端'],
        ['模式范围', '7 个高频模式'],
        ['不承担', '本地项目、媒体渲染、串口和引擎重任务'],
        ['适合场景', '个人随身使用，或按需登录企业空间'],
      ],
    },
  };
  const COMPARE_COLUMN_INDEX = { personal: 1, enterprise: 2, web: 3, shell: 4, android: 5 };

  const header = document.getElementById('siteHeader');
  const nav = document.getElementById('siteNav');
  const toggle = document.getElementById('menuToggle');
  const themeToggle = document.getElementById('themeToggle');
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  const year = document.getElementById('year');
  const heroCarousel = document.getElementById('heroCarousel');
  const heroCarouselStage = document.getElementById('heroCarouselStage');
  const heroCarouselTabs = document.getElementById('heroCarouselTabs');
  const heroCarouselCounter = document.getElementById('heroCarouselCounter');
  const heroCarouselPrev = document.getElementById('heroCarouselPrev');
  const heroCarouselNext = document.getElementById('heroCarouselNext');
  const modeGrid = document.getElementById('modeGrid');
  const modeFilter = document.getElementById('modeFilter');
  const modeFilterButtons = modeFilter ? Array.from(modeFilter.querySelectorAll('[data-mode-filter]')) : [];
  const modeFilterStatus = document.getElementById('modeFilterStatus');
  const modePrev = document.getElementById('modePrev');
  const modeNext = document.getElementById('modeNext');
  const compareTabs = document.getElementById('compareTabs');
  const compareTabButtons = compareTabs ? Array.from(compareTabs.querySelectorAll('[data-compare-version]')) : [];
  const compareSpotlight = document.getElementById('compareSpotlight');
  const compareMatrix = document.getElementById('compareMatrix');
  const compareMatrixScroll = document.getElementById('compareMatrixScroll');
  const shotRail = document.getElementById('shotRail');
  const galleryPrev = document.getElementById('galleryPrev');
  const galleryNext = document.getElementById('galleryNext');
  const customRequestForm = document.getElementById('customRequestForm');
  const customRequestSubmit = document.getElementById('customRequestSubmit');
  const customRequestSuccess = document.getElementById('customRequestSuccess');
  const customSuccessRef = document.getElementById('customSuccessRef');
  const customRequestReset = document.getElementById('customRequestReset');
  const customRequestDone = document.getElementById('customRequestDone');
  const customFormStatus = document.getElementById('customFormStatus');
  const customFormDialog = document.getElementById('customFormDialog');
  const customFormModal = customFormDialog ? customFormDialog.querySelector('.custom-form-modal') : null;
  const customFormModalMount = document.getElementById('customFormModalMount');
  const customFormClose = document.getElementById('customFormClose');
  const contactDialog = document.getElementById('contactDialog');
  const contactDialogPanel = contactDialog ? contactDialog.querySelector('.contact-dialog-panel') : null;
  const contactDialogClose = document.getElementById('contactDialogClose');
  const pageToc = document.getElementById('pageToc');
  const tocToggle = document.getElementById('tocToggle');
  const tocClose = document.getElementById('tocClose');
  const tocBackdrop = document.getElementById('tocBackdrop');
  const tocLinks = Array.from(document.querySelectorAll('[data-toc-link]'));
  const tocSections = tocLinks
    .map(function (link) { return document.getElementById(link.getAttribute('data-toc-link') || ''); })
    .filter(Boolean);
  const compareMatrixToggle = document.getElementById('compareMatrixToggle');
  const compareMatrixWrap = document.getElementById('compareMatrixWrap');
  const demoAccountsSection = document.getElementById('demo');
  const demoAccountGrid = document.getElementById('demoAccountGrid');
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
  let activeModeFilter = 'all';
  let activeCompareVersion = 'all';
  let heroIndex = 0;
  let heroTimer = null;
  let heroPaused = false;
  let heroPointerStartX = null;
  let customSubmitting = false;
  let lastCustomFormFocused = null;
  let lastContactFocused = null;
  let tocActiveId = '';
  let tocScrollTicking = false;

  function syncHeader() {
    if (!header) return;
    header.classList.toggle('is-scrolled', window.scrollY > 18);
  }

  function currentTheme() {
    return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  }

  function setTheme(theme, persist) {
    const nextTheme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = nextTheme;
    if (persist) {
      try { window.localStorage.setItem('yz_promo_theme', nextTheme); } catch (_) {}
    }
    if (themeToggle) {
      const nextLabel = nextTheme === 'dark' ? '切换到亮色配色' : '切换到暗色配色';
      themeToggle.setAttribute('aria-label', nextLabel);
      themeToggle.setAttribute('title', nextLabel);
      themeToggle.setAttribute('aria-pressed', String(nextTheme === 'dark'));
    }
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', nextTheme === 'dark' ? '#071f1a' : '#10b996');
    }
  }

  function initTheme() {
    setTheme(currentTheme(), false);
    if (!themeToggle) return;
    themeToggle.addEventListener('click', function () {
      setTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
    });
    window.addEventListener('storage', function (event) {
      if (event.key !== 'yz_promo_theme') return;
      setTheme(event.newValue === 'dark' ? 'dark' : 'light', false);
    });
  }

  function createSpan(className, text) {
    const node = document.createElement('span');
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function scheduleHeroAutoplay() {
    if (heroTimer) window.clearTimeout(heroTimer);
    heroTimer = null;
    const heroModes = getHeroModes();
    if (heroPaused || document.hidden || heroModes.length < 2 || prefersReducedMotion()) return;
    heroTimer = window.setTimeout(function () {
      setHeroSlide(heroIndex + 1, false);
      scheduleHeroAutoplay();
    }, 5200);
  }

  function getHeroModes() {
    return HERO_MODE_KEYS.map(function (key) {
      return MODE_DATA.find(function (mode) { return mode.key === key; });
    }).filter(Boolean);
  }

  function setHeroSlide(index, restartAutoplay) {
    const modes = getHeroModes();
    if (!modes.length || !heroCarouselStage || !heroCarouselTabs) return;
    heroIndex = (index + modes.length) % modes.length;
    const slides = Array.from(heroCarouselStage.querySelectorAll('[data-hero-slide]'));
    const tabs = Array.from(heroCarouselTabs.querySelectorAll('[data-hero-tab]'));
    slides.forEach(function (slide, slideIndex) {
      const active = slideIndex === heroIndex;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', String(!active));
      slide.tabIndex = active ? 0 : -1;
    });
    tabs.forEach(function (tab, tabIndex) {
      const active = tabIndex === heroIndex;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && heroCarouselTabs) {
        const tabRect = tab.getBoundingClientRect();
        const tabsRect = heroCarouselTabs.getBoundingClientRect();
        const targetLeft = heroCarouselTabs.scrollLeft + tabRect.left - tabsRect.left
          - (tabsRect.width - tabRect.width) / 2;
        heroCarouselTabs.scrollTo({
          left: Math.max(0, targetLeft),
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
      }
    });
    if (heroCarouselCounter) {
      heroCarouselCounter.textContent = `${String(heroIndex + 1).padStart(2, '0')} / ${String(modes.length).padStart(2, '0')}`;
    }
    if (restartAutoplay) scheduleHeroAutoplay();
  }

  function initHeroCarousel() {
    if (!heroCarousel || !heroCarouselStage || !heroCarouselTabs) return;
    const modes = getHeroModes();
    if (!modes.length) return;

    const slideFragment = document.createDocumentFragment();
    const tabFragment = document.createDocumentFragment();
    modes.forEach(function (mode, index) {
      const modeIndex = MODE_DATA.indexOf(mode);
      const slide = document.createElement('button');
      slide.type = 'button';
      slide.className = 'hero-slide' + (index === 0 ? ' is-active' : '');
      slide.dataset.heroSlide = '';
      slide.dataset.mode = mode.key;
      slide.setAttribute('aria-label', `查看${mode.title}模式详情`);
      slide.setAttribute('aria-hidden', String(index !== 0));
      slide.tabIndex = index === 0 ? 0 : -1;

      const image = document.createElement('img');
      image.src = mode.image;
      image.alt = mode.imageAlt;
      image.width = 1120;
      image.height = 628;
      image.loading = index === 0 ? 'eager' : 'lazy';
      image.decoding = 'async';
      if (index === 0) image.setAttribute('fetchpriority', 'high');
      const shade = createSpan('hero-slide-shade');
      const copy = createSpan('hero-slide-copy');
      const title = document.createElement('strong');
      title.textContent = mode.title;
      const cta = document.createElement('em');
      cta.textContent = '查看模式详情 →';
      copy.append(createSpan('hero-slide-kicker', `${mode.num} · ${mode.tier}`), title, createSpan('hero-slide-desc', mode.summary), cta);
      slide.append(image, shade, copy);
      slide.addEventListener('click', function () {
        openModeDialog(modeIndex, slide);
      });
      slideFragment.append(slide);

      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'hero-carousel-tab' + (index === 0 ? ' is-active' : '');
      tab.dataset.heroTab = '';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(index === 0));
      tab.setAttribute('aria-label', `展示${mode.title}模式`);
      tab.tabIndex = index === 0 ? 0 : -1;
      tab.textContent = mode.title;
      tab.addEventListener('click', function () {
        setHeroSlide(index, true);
      });
      tabFragment.append(tab);
    });
    heroCarouselStage.replaceChildren(slideFragment);
    heroCarouselTabs.replaceChildren(tabFragment);
    setHeroSlide(0, false);

    if (heroCarouselPrev) {
      heroCarouselPrev.addEventListener('click', function () {
        setHeroSlide(heroIndex - 1, true);
      });
    }
    if (heroCarouselNext) {
      heroCarouselNext.addEventListener('click', function () {
        setHeroSlide(heroIndex + 1, true);
      });
    }
    heroCarouselTabs.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = (heroIndex + (event.key === 'ArrowRight' ? 1 : -1) + modes.length) % modes.length;
      setHeroSlide(next, true);
      const tabs = heroCarouselTabs.querySelectorAll('[data-hero-tab]');
      if (tabs[next]) tabs[next].focus();
    });

    heroCarousel.addEventListener('mouseenter', function () {
      heroPaused = true;
      if (heroTimer) window.clearTimeout(heroTimer);
    });
    heroCarousel.addEventListener('mouseleave', function () {
      heroPaused = false;
      scheduleHeroAutoplay();
    });
    heroCarousel.addEventListener('focusin', function () {
      heroPaused = true;
      if (heroTimer) window.clearTimeout(heroTimer);
    });
    heroCarousel.addEventListener('focusout', function (event) {
      if (event.relatedTarget && heroCarousel.contains(event.relatedTarget)) return;
      heroPaused = false;
      scheduleHeroAutoplay();
    });

    let swipeStartX = null;
    let swipeMoved = false;
    let suppressSwipeClick = false;
    heroCarouselStage.addEventListener('pointerdown', function (event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      swipeStartX = event.clientX;
      swipeMoved = false;
    });
    heroCarouselStage.addEventListener('pointermove', function (event) {
      if (swipeStartX === null) return;
      if (Math.abs(event.clientX - swipeStartX) > 10) swipeMoved = true;
    });
    heroCarouselStage.addEventListener('pointerup', function (event) {
      if (swipeStartX === null) return;
      const delta = event.clientX - swipeStartX;
      swipeStartX = null;
      if (swipeMoved && Math.abs(delta) > 42) {
        suppressSwipeClick = true;
        setHeroSlide(heroIndex + (delta < 0 ? 1 : -1), true);
        window.setTimeout(function () { suppressSwipeClick = false; }, 0);
      }
    });
    heroCarouselStage.addEventListener('pointercancel', function () {
      swipeStartX = null;
      swipeMoved = false;
    });
    heroCarouselStage.addEventListener('click', function (event) {
      if (!suppressSwipeClick) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (heroTimer) window.clearTimeout(heroTimer);
      } else {
        scheduleHeroAutoplay();
      }
    });
    scheduleHeroAutoplay();
  }

  function applyModeFilter(category) {
    if (!modeGrid) return;
    activeModeFilter = category || 'all';
    modeFilterButtons.forEach(function (button) {
      const active = button.dataset.modeFilter === activeModeFilter;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    const cards = Array.from(modeGrid.querySelectorAll('.mode-card'));
    let visibleCount = 0;
    cards.forEach(function (card) {
      const show = activeModeFilter === 'all' || card.dataset.category === activeModeFilter;
      card.hidden = !show;
      if (show) {
        visibleCount += 1;
        if (activeModeFilter !== 'all' && card.animate && !prefersReducedMotion()) {
          card.animate(
            [{ opacity: 0, transform: 'translateY(9px)' }, { opacity: 1, transform: 'translateY(0)' }],
            { duration: 220, easing: 'ease-out' }
          );
        }
      }
    });
    if (modeFilterStatus) {
      const activeButton = modeFilterButtons.find(function (button) { return button.dataset.modeFilter === activeModeFilter; });
      const label = activeButton ? activeButton.childNodes[0].textContent.trim() : '全部';
      modeFilterStatus.textContent = activeModeFilter === 'all'
        ? `当前显示全部 ${visibleCount} 个模式`
        : `${label} · 当前 ${visibleCount} 个模式`;
    }
    if (modeGrid) modeGrid.scrollLeft = 0;
    updateModeArrows();
  }

  function initModeFilters() {
    if (!modeFilter || !modeGrid) return;
    modeFilterButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        applyModeFilter(button.dataset.modeFilter || 'all');
      });
    });
    applyModeFilter('all');
  }

  function updateModeArrows() {
    if (!modeGrid) return;
    const maxScroll = Math.max(0, modeGrid.scrollWidth - modeGrid.clientWidth);
    if (modePrev) modePrev.disabled = modeGrid.scrollLeft <= 2;
    if (modeNext) modeNext.disabled = modeGrid.scrollLeft >= maxScroll - 2;
  }

  function initModeRail() {
    if (!modeGrid) return;
    function stepModeRail(direction) {
      const firstCard = modeGrid.querySelector('.mode-card:not([hidden])');
      const gap = 18;
      const width = firstCard ? firstCard.getBoundingClientRect().width : 380;
      modeGrid.scrollBy({
        left: (width + gap) * direction,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }
    if (modePrev) modePrev.addEventListener('click', function () { stepModeRail(-1); });
    if (modeNext) modeNext.addEventListener('click', function () { stepModeRail(1); });
    let frame = 0;
    modeGrid.addEventListener('scroll', function () {
      if (frame) return;
      frame = window.requestAnimationFrame(function () {
        frame = 0;
        updateModeArrows();
      });
    }, { passive: true });
    window.addEventListener('resize', updateModeArrows);
    updateModeArrows();
  }

  function renderCompareSpotlight(version) {
    if (!compareSpotlight) return;
    const data = COMPARE_DATA[version] || COMPARE_DATA.all;
    const copy = document.createElement('div');
    copy.className = 'compare-spotlight-copy';
    const kicker = createSpan('compare-spotlight-kicker', data.kicker);
    const title = document.createElement('h3');
    title.textContent = data.title;
    const body = document.createElement('p');
    body.textContent = data.body;
    copy.append(kicker, title, body);

    const facts = document.createElement('dl');
    facts.className = 'compare-facts';
    data.facts.forEach(function (pair) {
      const item = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = pair[0];
      const detail = document.createElement('dd');
      detail.textContent = pair[1];
      item.append(term, detail);
      facts.append(item);
    });
    compareSpotlight.replaceChildren(copy, facts);
  }

  function selectCompareVersion(version, options) {
    if (!COMPARE_DATA[version]) return;
    activeCompareVersion = version;
    compareTabButtons.forEach(function (button) {
      const active = button.dataset.compareVersion === version;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    renderCompareSpotlight(version);
    if (compareMatrix) {
      const hasSelection = version !== 'all';
      compareMatrix.classList.toggle('has-selection', hasSelection);
      compareMatrix.querySelectorAll('[data-version]').forEach(function (cell) {
        cell.classList.toggle('is-selected-col', hasSelection && cell.dataset.version === version);
      });
    }
    if (version !== 'all' && compareMatrix && compareMatrixScroll && window.innerWidth > 760) {
      const columnIndex = COMPARE_COLUMN_INDEX[version];
      const headers = compareMatrix.querySelectorAll('thead th');
      const selectedHeader = headers[columnIndex];
      if (selectedHeader) {
        const firstColWidth = headers[0] ? headers[0].getBoundingClientRect().width : 0;
        const left = selectedHeader.getBoundingClientRect().left - compareMatrixScroll.getBoundingClientRect().left
          + compareMatrixScroll.scrollLeft - firstColWidth - 12;
        const smooth = !(options && options.scroll === false) && !prefersReducedMotion();
        compareMatrixScroll.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' });
      }
    }
  }

  function initCompare() {
    if (!compareMatrix || !compareTabs) return;
    const versionKeys = ['personal', 'enterprise', 'web', 'shell', 'android'];
    const headerCells = Array.from(compareMatrix.querySelectorAll('thead th'));
    const labels = headerCells.slice(1).map(function (cell) { return cell.textContent.trim(); });
    headerCells.slice(1).forEach(function (cell, index) {
      cell.dataset.version = versionKeys[index];
    });
    compareMatrix.querySelectorAll('tbody tr').forEach(function (row) {
      Array.from(row.querySelectorAll('td')).forEach(function (cell, index) {
        cell.dataset.label = labels[index] || '';
        cell.dataset.version = versionKeys[index];
      });
    });
    compareTabButtons.forEach(function (button) {
      button.setAttribute('aria-controls', 'compareSpotlight');
      button.addEventListener('click', function () {
        selectCompareVersion(button.dataset.compareVersion || 'all');
      });
    });
    compareTabs.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const current = compareTabButtons.findIndex(function (button) {
        return button.dataset.compareVersion === activeCompareVersion;
      });
      const next = (current + (event.key === 'ArrowRight' ? 1 : -1) + compareTabButtons.length) % compareTabButtons.length;
      const nextButton = compareTabButtons[next];
      if (!nextButton) return;
      selectCompareVersion(nextButton.dataset.compareVersion || 'all');
      nextButton.focus();
    });
    selectCompareVersion('all', { scroll: false });
  }

  function initGalleryRail() {
    if (!shotRail) return;
    function stepGallery(direction) {
      const firstCard = shotRail.querySelector('.shot-card');
      const gap = 16;
      const width = firstCard ? firstCard.getBoundingClientRect().width : 420;
      shotRail.scrollBy({
        left: (width + gap) * direction,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }
    function updateGalleryArrows() {
      const maxScroll = Math.max(0, shotRail.scrollWidth - shotRail.clientWidth);
      if (galleryPrev) galleryPrev.disabled = shotRail.scrollLeft <= 2;
      if (galleryNext) galleryNext.disabled = shotRail.scrollLeft >= maxScroll - 2;
    }
    if (galleryPrev) galleryPrev.addEventListener('click', function () { stepGallery(-1); });
    if (galleryNext) galleryNext.addEventListener('click', function () { stepGallery(1); });
    let frame = 0;
    shotRail.addEventListener('scroll', function () {
      if (frame) return;
      frame = window.requestAnimationFrame(function () {
        frame = 0;
        updateGalleryArrows();
      });
    }, { passive: true });
    window.addEventListener('resize', updateGalleryArrows);
    updateGalleryArrows();
  }

  function customFieldError(form, field, message) {
    const small = form.querySelector(`[data-error-for="${field}"]`);
    const container = form.querySelector(`[data-field="${field}"]`);
    if (small) small.textContent = message || '';
    if (container) container.classList.toggle('has-error', !!message);
    const control = container && container.querySelector('input, select, textarea');
    if (control) {
      if (message) control.setAttribute('aria-invalid', 'true');
      else control.removeAttribute('aria-invalid');
    }
  }

  function clearCustomFormErrors(form) {
    form.querySelectorAll('[data-error-for]').forEach(function (node) {
      node.textContent = '';
    });
    form.querySelectorAll('[data-field].has-error').forEach(function (node) {
      node.classList.remove('has-error');
    });
    form.querySelectorAll('[aria-invalid="true"]').forEach(function (node) {
      node.removeAttribute('aria-invalid');
    });
  }

  function collectCustomRequestPayload(form) {
    const formData = new FormData(form);
    const read = function (name) { return String(formData.get(name) || '').trim(); };
    const requestTypes = Array.from(form.querySelectorAll('input[name="requestTypes"]:checked')).map(function (input) {
      return input.value;
    });
    const consentBox = form.querySelector('input[name="consent"]');
    const rawPhone = read('phone');
    return {
      name: read('name'),
      identity: read('identity'),
      email: read('email').toLowerCase(),
      phone: rawPhone ? rawPhone.replace(/[\s\-()]/g, '') : '',
      wechat: read('wechat'),
      website: read('website'),
      preferredContact: read('preferredContact') || 'email',
      requestTypes: requestTypes,
      description: read('description').replace(/\r\n/g, '\n'),
      currentFlow: read('currentFlow').replace(/\r\n/g, '\n'),
      budget: read('budget') || 'undecided',
      timeline: read('timeline') || 'flexible',
      consent: !!(consentBox && consentBox.checked),
      hpField: read('hpField'),
    };
  }

  function validateCustomRequestPayload(payload) {
    const errors = {};
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
    const phonePattern = /^\+?\d{7,20}$/;
    const wechatPattern = /^[a-zA-Z][a-zA-Z0-9_-]{5,19}$/;
    const identities = new Set(['creator', 'team', 'enterprise', 'developer', 'other']);
    const types = new Set(['skill', 'tool', 'mcp', 'agent', 'consulting']);
    const budgets = new Set(['undecided', 'under_5k', '5k_20k', '20k_50k', '50k_plus']);
    const timelines = new Set(['flexible', 'asap', 'one_month', 'three_months']);
    const contacts = new Set(['email', 'phone', 'wechat']);

    if (payload.name.length < 2 || payload.name.length > 40) errors.name = '称呼需为 2-40 个字符';
    if (!identities.has(payload.identity)) errors.identity = '请选择你的身份';
    if (!payload.email || payload.email.length > 120 || !emailPattern.test(payload.email)) errors.email = '请输入有效的邮箱地址';
    if (payload.phone && !phonePattern.test(payload.phone)) errors.phone = '请输入有效的手机号（7-20 位数字，可带国家区号）';
    if (payload.wechat && !wechatPattern.test(payload.wechat)) errors.wechat = '微信号需为 6-20 位字母、数字、下划线或短横线，并以字母开头';
    if (!contacts.has(payload.preferredContact)) errors.preferredContact = '请选择优先联系方式';
    if (payload.preferredContact === 'phone' && !payload.phone) errors.preferredContact = '选择手机联系时，请填写手机号';
    if (payload.preferredContact === 'wechat' && !payload.wechat) errors.preferredContact = '选择微信联系时，请填写微信号';
    if (payload.website) {
      if (payload.website.length > 300) {
        errors.website = '链接不能超过 300 个字符';
      } else {
        try {
          const url = new URL(payload.website);
          if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
            errors.website = '请输入以 http:// 或 https:// 开头的有效链接';
          }
        } catch (_) {
          errors.website = '请输入以 http:// 或 https:// 开头的有效链接';
        }
      }
    }
    if (!payload.requestTypes.length) errors.requestTypes = '请至少选择一项定制内容';
    else if (payload.requestTypes.some(function (item) { return !types.has(item); })) errors.requestTypes = '定制内容包含无效选项';
    if (payload.description.length < 10 || payload.description.length > 1500) errors.description = '业务场景和目标需为 10-1500 个字符';
    if (payload.currentFlow.length > 1000) errors.currentFlow = '现有流程说明不能超过 1000 个字符';
    if (!budgets.has(payload.budget)) errors.budget = '预算范围不正确';
    if (!timelines.has(payload.timeline)) errors.timeline = '上线时间选项不正确';
    if (!payload.consent) errors.consent = '请确认同意仅将信息用于本次需求沟通';
    return errors;
  }

  function applyCustomFormErrors(form, errors) {
    const keys = Object.keys(errors);
    let firstControl = null;
    keys.forEach(function (field) {
      customFieldError(form, field, errors[field]);
      if (!firstControl) {
        const container = form.querySelector(`[data-field="${field}"]`);
        firstControl = container && container.querySelector('input, select, textarea');
      }
    });
    if (firstControl) firstControl.focus({ preventScroll: false });
  }

  function resetCustomRequestForm() {
    if (!customRequestForm) return;
    customRequestForm.reset();
    clearCustomFormErrors(customRequestForm);
    customRequestForm.hidden = false;
    if (customRequestSuccess) customRequestSuccess.hidden = true;
    if (customFormStatus) customFormStatus.textContent = '';
  }

  function openCustomFormDialog(trigger) {
    if (!customFormDialog || !customRequestForm) return;
    if (customRequestSuccess && !customRequestSuccess.hidden) resetCustomRequestForm();
    lastCustomFormFocused = trigger || document.activeElement;
    if (nav) {
      nav.classList.remove('is-open');
      if (toggle) {
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', '打开导航');
      }
    }
    customFormDialog.hidden = false;
    customFormDialog.setAttribute('aria-hidden', 'false');
    document.body.classList.add('is-custom-form-open');
    if (customFormModal) customFormModal.focus({ preventScroll: true });
  }

  function closeCustomFormDialog() {
    if (!customFormDialog || customFormDialog.hidden) return;
    const showingSuccess = customRequestSuccess && !customRequestSuccess.hidden;
    customFormDialog.hidden = true;
    customFormDialog.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('is-custom-form-open');
    if (showingSuccess) resetCustomRequestForm();
    if (lastCustomFormFocused && typeof lastCustomFormFocused.focus === 'function') lastCustomFormFocused.focus();
  }

  function trapCustomFormFocus(event) {
    if (!customFormDialog || customFormDialog.hidden || event.key !== 'Tab') return;
    const focusable = Array.from(
      customFormDialog.querySelectorAll(
        'button:not([disabled]):not([tabindex="-1"]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])',
      ),
    ).filter(function (element) {
      return element.offsetParent !== null;
    });
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === customFormModal)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function initCustomFormModal() {
    if (!customFormDialog) return;
    if (customFormModalMount && customRequestForm) {
      const panel = customRequestForm.closest('.custom-form-panel');
      if (panel) customFormModalMount.append(panel);
    }
    document.querySelectorAll('[data-open-custom-form]').forEach(function (button) {
      button.addEventListener('click', function (event) {
        event.preventDefault();
        openCustomFormDialog(button);
      });
    });
    customFormDialog.addEventListener('click', function (event) {
      if (event.target instanceof HTMLElement && event.target.closest('[data-custom-form-close]')) {
        closeCustomFormDialog();
      }
    });
    if (customFormClose) customFormClose.addEventListener('click', closeCustomFormDialog);
  }

  function openContactDialog(trigger) {
    if (!contactDialog) return;
    const triggerInsideToc = trigger && pageToc && pageToc.contains(trigger);
    lastContactFocused = triggerInsideToc && window.innerWidth < 1440
      ? (tocToggle || trigger)
      : (trigger || document.activeElement);
    if (nav) {
      nav.classList.remove('is-open');
      if (toggle) {
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', '打开导航');
      }
    }
    if (document.body.classList.contains('is-toc-open')) setTocOpen(false);
    contactDialog.hidden = false;
    contactDialog.setAttribute('aria-hidden', 'false');
    document.body.classList.add('is-contact-dialog-open');
    document.dispatchEvent(new CustomEvent('promo-contact-open'));
    if (contactDialogPanel) contactDialogPanel.focus({ preventScroll: true });
  }

  function closeContactDialog() {
    if (!contactDialog || contactDialog.hidden) return;
    contactDialog.hidden = true;
    contactDialog.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('is-contact-dialog-open');
    if (lastContactFocused && typeof lastContactFocused.focus === 'function') {
      lastContactFocused.focus();
    }
  }

  function trapContactDialogFocus(event) {
    if (!contactDialog || contactDialog.hidden || event.key !== 'Tab') return;
    const focusable = Array.from(
      contactDialog.querySelectorAll(
        'button:not([disabled]):not([tabindex="-1"]), a[href], textarea:not([disabled])',
      ),
    ).filter(function (element) {
      return element.offsetParent !== null;
    });
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (!active || !contactDialog.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && (active === first || active === contactDialogPanel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || active === contactDialogPanel)) {
      event.preventDefault();
      first.focus();
    }
  }

  function initContactDialog() {
    if (!contactDialog) return;
    document.querySelectorAll('[data-open-contact]').forEach(function (button) {
      button.addEventListener('click', function (event) {
        event.preventDefault();
        openContactDialog(button);
      });
    });
    contactDialog.addEventListener('click', function (event) {
      if (event.target instanceof HTMLElement && event.target.closest('[data-contact-close]')) {
        closeContactDialog();
      }
    });
    if (contactDialogClose) contactDialogClose.addEventListener('click', closeContactDialog);
  }

  function initCustomRequestForm() {
    if (!customRequestForm || !customRequestSubmit) return;
    customRequestForm.addEventListener('input', function (event) {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.getAttribute('name')) return;
      const name = target.getAttribute('name');
      customFieldError(customRequestForm, name, '');
      const preferred = customRequestForm.querySelector('select[name="preferredContact"]');
      if (preferred && ((name === 'phone' && preferred.value === 'phone') || (name === 'wechat' && preferred.value === 'wechat'))) {
        customFieldError(customRequestForm, 'preferredContact', '');
      }
      if (customFormStatus && customFormStatus.textContent && !customSubmitting) customFormStatus.textContent = '';
    });
    customRequestForm.addEventListener('change', function (event) {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.getAttribute('name')) return;
      const name = target.getAttribute('name');
      customFieldError(customRequestForm, name, '');
      if (name === 'preferredContact') customFieldError(customRequestForm, 'preferredContact', '');
    });
    customRequestForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (customSubmitting) return;
      clearCustomFormErrors(customRequestForm);
      if (customFormStatus) {
        customFormStatus.classList.remove('is-ok');
        customFormStatus.textContent = '';
      }
      const payload = collectCustomRequestPayload(customRequestForm);
      const errors = validateCustomRequestPayload(payload);
      if (Object.keys(errors).length) {
        applyCustomFormErrors(customRequestForm, errors);
        if (customFormStatus) customFormStatus.textContent = '请先修正表单中标出的字段。';
        return;
      }

      customSubmitting = true;
      customRequestSubmit.disabled = true;
      customRequestSubmit.textContent = '提交中…';
      if (customFormStatus) customFormStatus.textContent = '正在提交需求，请稍候…';
      try {
        const response = await fetch('/api/promo/custom-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await response.json().catch(function () { return {}; });
        if (!response.ok || !data.ok || !data.item || !data.item.referenceNo) {
          if (data.errors && typeof data.errors === 'object') applyCustomFormErrors(customRequestForm, data.errors);
          if (customFormStatus) customFormStatus.textContent = data.error || '提交失败，请检查填写内容后重试。';
          return;
        }
        if (customSuccessRef) customSuccessRef.textContent = data.item.referenceNo;
        customRequestForm.hidden = true;
        if (customFormStatus) customFormStatus.textContent = '';
        if (customRequestSuccess) {
          customRequestSuccess.hidden = false;
          customRequestSuccess.focus({ preventScroll: true });
          customRequestSuccess.scrollIntoView({
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            block: 'center',
          });
        }
      } catch (_) {
        if (customFormStatus) {
          customFormStatus.textContent = '提交失败，请检查网络，或直接发送邮件至 yhfysun@gmail.com。';
        }
      } finally {
        customSubmitting = false;
        customRequestSubmit.disabled = false;
        customRequestSubmit.textContent = '提交定制需求';
      }
    });
    if (customRequestReset) {
      customRequestReset.addEventListener('click', function () {
        customRequestForm.reset();
        clearCustomFormErrors(customRequestForm);
        customRequestForm.hidden = false;
        if (customRequestSuccess) customRequestSuccess.hidden = true;
        if (customFormStatus) customFormStatus.textContent = '';
        const firstInput = customRequestForm.querySelector('input[name="name"]');
        if (firstInput) firstInput.focus();
      });
    }
    if (customRequestDone) {
      customRequestDone.addEventListener('click', function () {
        resetCustomRequestForm();
        closeCustomFormDialog();
      });
    }
  }

  function setTocOpen(open) {
    if (!pageToc) return;
    const drawerMode = window.innerWidth < 1440;
    const next = open && drawerMode;
    pageToc.classList.toggle('is-open', next);
    if (tocToggle) tocToggle.setAttribute('aria-expanded', String(next));
    document.body.classList.toggle('is-toc-open', next);
    if (tocBackdrop) tocBackdrop.hidden = !next;
  }

  function updateTocActive(sectionId) {
    if (!sectionId || sectionId === tocActiveId) return;
    tocActiveId = sectionId;
    tocLinks.forEach(function (link) {
      const active = link.getAttribute('data-toc-link') === sectionId;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }

  function syncTocFromScroll() {
    tocScrollTicking = false;
    if (!tocSections.length) return;
    let current = 'top';
    const threshold = Math.min(180, window.innerHeight * 0.34);
    tocSections.forEach(function (section) {
      if (section.getBoundingClientRect().top <= threshold) {
        current = section.id;
      }
    });
    updateTocActive(current);
  }

  function initPageToc() {
    if (!pageToc || !tocLinks.length) return;
    if (tocToggle) {
      tocToggle.addEventListener('click', function () {
        setTocOpen(!document.body.classList.contains('is-toc-open'));
      });
    }
    if (tocClose) tocClose.addEventListener('click', function () { setTocOpen(false); });
    if (tocBackdrop) tocBackdrop.addEventListener('click', function () { setTocOpen(false); });
    tocLinks.forEach(function (link) {
      link.addEventListener('click', function () {
        if (window.innerWidth < 1440) setTocOpen(false);
      });
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth >= 1440 && document.body.classList.contains('is-toc-open')) {
        setTocOpen(false);
      }
      syncTocFromScroll();
    });
    window.addEventListener('scroll', function () {
      if (tocScrollTicking) return;
      tocScrollTicking = true;
      window.requestAnimationFrame(syncTocFromScroll);
    }, { passive: true });
    syncTocFromScroll();
  }

  function initCompareMatrixToggle() {
    if (!compareMatrixToggle || !compareMatrixWrap) return;
    compareMatrixToggle.addEventListener('click', function () {
      const expanded = compareMatrixWrap.classList.toggle('is-expanded');
      compareMatrixToggle.setAttribute('aria-expanded', String(expanded));
      compareMatrixToggle.textContent = expanded ? '收起完整对比' : '展开 11 项完整对比';
      if (!expanded) {
        compareMatrixWrap.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          block: 'nearest',
        });
      }
    });
  }

  async function copyDemoCredentials(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) {}
      area.remove();
      return ok;
    }
  }

  async function initDemoAccounts() {
    if (!demoAccountsSection || !demoAccountGrid) return;
    try {
      const response = await fetch('/api/promo/demo-accounts');
      const data = await response.json().catch(function () { return {}; });
      const accounts = Array.isArray(data.accounts) ? data.accounts : [];
      if (!response.ok || !accounts.length) {
        demoAccountsSection.hidden = true;
        return;
      }
      const fragment = document.createDocumentFragment();
      accounts.forEach(function (account) {
        const card = document.createElement('article');
        card.className = 'demo-account-card';
        card.dataset.demoAccount = String(account.key || '');

        const head = document.createElement('div');
        head.className = 'demo-account-head';
        const label = document.createElement('strong');
        label.textContent = account.label || '体验账号';
        const badge = document.createElement('span');
        badge.textContent = '普通成员';
        head.append(label, badge);

        const creds = document.createElement('dl');
        creds.className = 'demo-account-creds';
        [
          ['账号', account.username || ''],
          ['密码', account.password || ''],
        ].forEach(function (pair) {
          const row = document.createElement('div');
          const dt = document.createElement('dt');
          dt.textContent = pair[0];
          const dd = document.createElement('dd');
          const code = document.createElement('code');
          code.textContent = pair[1];
          dd.append(code);
          row.append(dt, dd);
          creds.append(row);
        });

        const actions = document.createElement('div');
        actions.className = 'demo-account-actions';
        const copyButton = document.createElement('button');
        copyButton.type = 'button';
        copyButton.textContent = '复制账号密码';
        copyButton.addEventListener('click', async function () {
          const ok = await copyDemoCredentials(`账号：${account.username}\n密码：${account.password}`);
          copyButton.textContent = ok ? '已复制' : '复制失败';
          window.setTimeout(function () { copyButton.textContent = '复制账号密码'; }, 1800);
        });
        const loginLink = document.createElement('a');
        loginLink.href = `/index.html#/login?demo=${encodeURIComponent(account.key || '')}`;
        loginLink.textContent = '填入并登录';
        actions.append(copyButton, loginLink);

        card.append(head, creds, actions);
        fragment.append(card);
      });
      demoAccountGrid.replaceChildren(fragment);
    } catch (_) {
      demoAccountsSection.hidden = true;
    }
  }

  function createModeCard(mode, index) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'mode-card' + (mode.featured ? ' is-featured' : '');
    card.dataset.mode = mode.key;
    card.dataset.category = mode.category;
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
    if (modeDialogManual) {
      modeDialogManual.href = mode.direct || mode.manual;
      modeDialogManual.textContent = mode.direct ? (mode.directLabel || '立即体验') : '查看完整手册';
      if (mode.direct) {
        modeDialogManual.target = '_blank';
        modeDialogManual.rel = 'noopener noreferrer';
      } else {
        modeDialogManual.removeAttribute('target');
        modeDialogManual.removeAttribute('rel');
      }
    }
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
      } else if (device.type === 'macos' && architecture === 'arm' && bitness === '64') {
        device.arch = 'arm64';
      } else if (device.type === 'macos' && architecture === 'x86' && bitness === '64') {
        device.arch = 'x64';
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
        action: '下载网络版 Windows 客户端',
      };
    }

    if (device.type === 'android') {
      if (device.arch === 'arm32') {
        return {
          cardId: 'android-arm32',
          device: 'Android 32 位',
          title: '推荐下载 Android 个人版 32 位兼容 APK',
          text: '当前 Android 设备匹配 32 位兼容包，安装后默认免登录使用本机个人版；需要企业协作时可切换云端后端。',
          action: '下载 32 位 APK',
        };
      }
      return {
        cardId: 'android-arm64',
        device: 'Android 设备',
        title: '推荐下载 Android 个人版 64 位 APK',
        text: '现代 Android 手机和平板优先使用 64 位个人版，安装后免登录；需要企业协作时可在登录页切换云端后端。',
        action: '下载 64 位 APK',
      };
    }

    if (device.type === 'macos') {
      if (device.arch === 'x64') {
        return {
          cardId: 'web',
          device: 'Intel Mac',
          title: '当前为 Intel Mac，推荐直接使用 Web 工作台',
          text: '现有 macOS 安装包仅支持 Apple Silicon（M 系列芯片），Intel Mac 可先直接登录企业空间使用 Web 版。',
          action: '打开 Web 工作台',
        };
      }
      return {
        cardId: 'macos-arm64',
        device: device.arch === 'arm64' ? 'macOS Apple Silicon' : 'macOS',
        title: '推荐下载 macOS Apple Silicon 安装包',
        text: '安装包面向 Apple Silicon（M 系列芯片）；Intel Mac 请使用 Web 工作台。安装前可先核对 SHA-256。',
        action: '下载 macOS 安装包',
      };
    }

    if (device.type === 'linux' || device.type === 'ios') {
      const labels = { linux: 'Linux', ios: 'iOS' };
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

  function jumpToDownloadCard(card) {
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const action = card.querySelector('a.btn');
    if (action) action.focus({ preventScroll: true });
    if (typeof card.animate === 'function') {
      card.animate([
        { boxShadow: '0 0 0 3px rgba(20, 112, 90, .32)' },
        { boxShadow: '0 0 0 0 rgba(20, 112, 90, 0)' },
      ], { duration: 1200, easing: 'ease-out' });
    }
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

  initTheme();
  renderModeCards();
  initModeFilters();
  initModeRail();
  initCompare();
  initGalleryRail();
  initHeroCarousel();
  initContactDialog();
  initCustomFormModal();
  initCustomRequestForm();
  initPageToc();
  initCompareMatrixToggle();
  void initDemoAccounts();

  Array.from(document.querySelectorAll('[data-download-jump]')).forEach(function (jump) {
    jump.addEventListener('click', function (event) {
      const card = downloadCards.find(function (item) {
        return item.getAttribute('data-download-id') === jump.getAttribute('data-download-jump');
      });
      if (!card) return;
      event.preventDefault();
      history.replaceState(null, '', '#download');
      jumpToDownloadCard(card);
    });
  });

  if (new URLSearchParams(window.location.search).get('contact') === 'form') {
    openCustomFormDialog(null);
  }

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

    if (contactDialog && !contactDialog.hidden) {
      if (event.key === 'Escape') closeContactDialog();
      else if (event.key === 'Tab') trapContactDialogFocus(event);
      return;
    }

    if (customFormDialog && !customFormDialog.hidden) {
      if (event.key === 'Escape') closeCustomFormDialog();
      else if (event.key === 'Tab') trapCustomFormFocus(event);
      return;
    }

    if (modeDialog && !modeDialog.hidden) {
      if (event.key === 'Escape') closeModeDialog();
      else if (event.key === 'ArrowLeft') stepModeDialog(-1);
      else if (event.key === 'ArrowRight') stepModeDialog(1);
      else if (event.key === 'Tab') trapModeDialogFocus(event);
      return;
    }

    if (event.key === 'Escape' && document.body.classList.contains('is-toc-open')) {
      setTocOpen(false);
      return;
    }

  });

  if (year) year.textContent = String(new Date().getFullYear());
  syncHeader();
  window.addEventListener('scroll', syncHeader, { passive: true });
})();
