/**
 * 模式团队的默认编组。
 *
 * 一个模式只有一个主智能体；团队成员由模式预装、按任务调度，不要求用户逐个选择。
 * 这里只描述“默认团队角色”，实际可调用性仍由服务端按资源可见性、会话权限和工具子集裁决。
 */

export interface ModeTeamRoleDefinition {
  agentId: string;
  roleLabel: string;
  summary: string;
  priority?: number;
  bestFor: readonly string[];
  avoidWhen: readonly string[];
  inputContract: string;
  outputContract: string;
  permissionNote: string;
}

export interface ModeTeamDefinition {
  mode: string;
  label: string;
  description: string;
  primaryAgentId: string;
  members: readonly ModeTeamRoleDefinition[];
}

export type ModeTeamMemberSource = 'builtin' | 'project' | 'user-default' | 'conversation';

export interface ModeTeamMemberView {
  agentId: string;
  name: string;
  description: string;
  avatar: string | null;
  roleLabel: string;
  summary: string;
  source: ModeTeamMemberSource;
  agentKind: string;
  type: string;
  isBuiltin: boolean;
  shared: boolean;
  mode: string;
  inTeam: true;
  inConversationTeam: boolean;
  bestFor: readonly string[];
  avoidWhen: readonly string[];
  inputContract: string;
  outputContract: string;
  permissionNote: string;
}

export interface ModeTeamView {
  mode: string;
  label: string;
  description: string;
  primaryAgentId: string;
  members: ModeTeamMemberView[];
  count: number;
}

export interface AgentSearchCandidateView {
  id: string;
  name: string;
  description: string;
  avatar: string | null;
  roleLabel: string;
  summary: string;
  agentKind: string;
  type: string;
  mode: string;
  isBuiltin: boolean;
  shared: boolean;
  source: 'builtin' | 'personal' | 'shared';
  inTeam: boolean;
  inConversationTeam: boolean;
  teamSource?: ModeTeamMemberSource;
  score: number;
  reason: string;
  queryMatched: boolean;
  bestFor: readonly string[];
  avoidWhen: readonly string[];
  inputContract: string;
  outputContract: string;
  permissionNote: string;
}

interface RoleContractInput {
  bestFor?: readonly string[];
  avoidWhen?: readonly string[];
  inputContract?: string;
  outputContract?: string;
  permissionNote?: string;
}

function role(
  agentId: string,
  roleLabel: string,
  summary: string,
  priority = 50,
  contract: RoleContractInput = {},
): ModeTeamRoleDefinition {
  return {
    agentId,
    roleLabel,
    summary,
    priority,
    bestFor: contract.bestFor?.length ? contract.bestFor : [summary],
    avoidWhen: contract.avoidWhen || [],
    inputContract: contract.inputContract || '任务目标、当前上下文与验收条件',
    outputContract: contract.outputContract || '可验收的结论、真实证据与下一步',
    permissionNote: contract.permissionNote || '遵守当前会话权限、工具子集和确认规则',
  };
}

const SHARED_RESEARCH_ROLE = role(
  'a_builtin_page_agent',
  '网页调研与操作',
  '查官方文档、核实平台规则、读取和操作授权页面。',
  70,
);

const SHARED_DATA_ROLE = role(
  'a_builtin_data_agent',
  '数据分析',
  '从项目数据、表格和业务口径中提取可核验结论。',
  65,
);

const SHARED_CODE_EXPLORER_ROLE = role(
  'a_builtin_code_explorer',
  '代码与项目勘察',
  '定位文件、符号和调用关系，给实现与审查提供准确上下文。',
  75,
);

const SHARED_REVIEW_ROLE = role(
  'a_builtin_code_reviewer_agent',
  '独立审查',
  '只读复核改动、测试与证据，输出阻断项和缺口。',
  60,
);

/**
 * 覆盖 19 个内置模式；带货视频等插件模式由插件自行提供主智能体与团队。
 * 模式新增时只允许补主智能体而不补团队——这里统一兜底到共享调研能力。
 */
export const BUILTIN_MODE_TEAMS: Readonly<Record<string, ModeTeamDefinition>> = {
  office: {
    mode: 'office',
    label: '办公',
    description: '文档、表格、数据、调研与业务岗位协作。',
    primaryAgentId: 'a_default_assistant',
    members: [
      role('a_builtin_data_agent', '数据分析', '表格分析、指标拆解与数据报告。', 90),
      role(
        'a_builtin_knowledge_manager',
        '知识管理',
        '检索知识库并基于原文回答；用户明确要求时把回答、文章或资料沉淀回知识库。',
        88,
      ),
      role('a_builtin_page_agent', '网页调研与操作', '检索、核实资料并在授权范围内操作页面。', 85),
      role('a_builtin_rpa_builder', '流程自动化', '把重复操作沉淀成可运行、可复用的自动化脚本。', 70),
      role('a_builtin_design_agent', '设计创意', '海报、品牌视觉、版式和创意物料。', 60),
      role('a_builtin_storyboard_agent', '内容策划', '长文、分镜、脚本和内容结构策划。', 55),
      role('a_builtin_translate_agent', '多语翻译与本地化', '专业资料翻译、术语一致性和双语交付。', 50),
      role('a_builtin_business_agent', '经营测算', '小微生意、成本、定价和经营诊断。', 45),
    ],
  },
  live: {
    mode: 'live',
    label: '直播',
    description: '直播策划、互动玩法、页面资料与数据复盘。',
    primaryAgentId: 'a_default_assistant',
    members: [
      role('a_builtin_storyboard_agent', '直播内容策划', '主题、环节、脚本和互动节奏。', 85),
      SHARED_DATA_ROLE,
      SHARED_RESEARCH_ROLE,
    ],
  },
  dev: {
    mode: 'dev',
    label: '开发',
    description: '从需求、架构到实现、测试、审查和发布。',
    primaryAgentId: 'a_builtin_code_agent',
    members: [
      role('a_builtin_code_explorer', '代码探索与架构', '定位实现、调用链、影响面和现有架构。', 100, {
        bestFor: ['定位符号/调用链', '分析改动影响面', '复用现有基建'],
        avoidWhen: ['要求直接改业务代码', '不接触仓库的通用问答'],
        inputContract: '目标、疑虑、相关目录或报错；允许只读检索仓库',
        outputContract: '文件:行号证据、关键调用链、影响面和推荐落点',
        permissionNote: '只读；不修改文件、不执行写命令',
      }),
      role('a_builtin_backend_dev', '服务端实现', '接口、服务、数据层和集成实现。', 90, {
        bestFor: ['接口与数据流实现', '后端缺陷修复', '集成已有基础设施'],
        avoidWhen: ['纯视觉设计', '只查资料不接触代码'],
        inputContract: '目标、验收条件、相关文件/接口与验证方式',
        outputContract: '改动文件、验证结果、遗留风险和缺失检查',
        permissionNote: '写代码需会话写权限；命令与越界访问遵守授权矩阵',
      }),
      role('a_builtin_frontend_dev', '前端实现', '页面、状态、交互和前端工程实现。', 85, {
        bestFor: ['页面和交互实现', '状态与组件修复', '响应式与可访问性调整'],
        avoidWhen: ['纯后端数据服务', '只做视觉概念稿'],
        inputContract: '页面目标、现有组件/接口、画幅和验收条件',
        outputContract: '组件改动、测试/构建结果、截图或可复现检查',
        permissionNote: '遵循当前会话权限和项目文件边界',
      }),
      role('a_builtin_ui_designer', '界面设计', '界面结构、视觉规范和可用性检查。', 70, {
        bestFor: ['信息层级与版式', '交互状态设计', '视觉规范与可读性检查'],
        avoidWhen: ['要求直接完成业务逻辑开发', '要求代替前端执行构建发布'],
        inputContract: '场景、用户任务、现有界面/截图与约束',
        outputContract: '可实现的界面方案、状态说明与视觉/可用性检查',
        permissionNote: '设计建议可只读产出；改源码仍由对应工程角色执行',
      }),
      role('a_builtin_java_agent', 'Java 工程', 'Maven/Gradle、Spring、JUnit 与 Java 调试。', 65, {
        bestFor: ['Java/Spring 工程', 'Maven/Gradle 构建', 'JUnit 与 JVM 调试'],
        avoidWhen: ['非 Java 项目', '纯前端样式问题'],
        inputContract: 'Java 项目路径、目标、构建/测试命令与报错',
        outputContract: '代码改动、构建/测试结果、JVM 调试结论',
        permissionNote: '构建与写文件需要对应权限',
      }),
      role('a_builtin_code_reviewer_agent', '测试与独立审查', '只读复核需求、diff、验证证据和缺失测试。', 80, {
        bestFor: ['复核真实缺陷与回归', '检查验证证据是否充分', '列出缺失测试'],
        avoidWhen: ['要求修复代码', '没有 diff/需求/证据可审查'],
        inputContract: '需求、改动摘要/diff、已运行测试与可用证据',
        outputContract: 'passed/changes_requested/blocked + 阻断项、建议、缺失测试和证据缺口',
        permissionNote: '硬只读；不得改代码或委派子智能体',
      }),
      role('a_builtin_cicd_agent', '构建与发布', '构建、打包、部署和发布链路。', 60, {
        bestFor: ['构建打包', '部署流水线', '发布回滚准备'],
        avoidWhen: ['未经验证的源码改动', '需要平台账号但未获授权'],
        inputContract: '工程、目标环境、版本和发布约束',
        outputContract: '构建/部署日志、产物、失败原因与回滚点',
        permissionNote: '外部部署、上传和发布前必须确认',
      }),
      role('a_builtin_page_agent', '官方文档检索', '核实框架、库、平台和接口的最新官方口径。', 55),
    ],
  },
  embedded: {
    mode: 'embedded',
    label: '嵌入式开发',
    description: '板卡工程、编译烧录、串口调试和实验证据。',
    primaryAgentId: 'a_builtin_code_agent',
    members: [
      SHARED_CODE_EXPLORER_ROLE,
      role('a_builtin_backend_dev', '固件与驱动实现', '板卡外设、协议、驱动和工程代码实现。', 85),
      SHARED_REVIEW_ROLE,
      role('a_builtin_page_agent', '芯片与工具链文档', '查询官方数据手册、SDK 和工具链文档。', 75),
      SHARED_DATA_ROLE,
    ],
  },
  ops: {
    mode: 'ops',
    label: '运维',
    description: '巡检、日志、数据库、变更发布和故障处置。',
    primaryAgentId: 'a_builtin_ops_agent',
    members: [
      role('a_builtin_cicd_agent', '变更与发布', '发布流水线、打包和部署步骤。', 90),
      SHARED_CODE_EXPLORER_ROLE,
      SHARED_DATA_ROLE,
      SHARED_RESEARCH_ROLE,
      SHARED_REVIEW_ROLE,
    ],
  },
  sec: {
    mode: 'sec',
    label: '安全',
    description: '授权侦察、Web 验证、源码/运行时审计和报告。',
    primaryAgentId: 'a_builtin_sec_agent',
    members: [
      role('a_builtin_sec_recon_agent', '安全侦察', '授权范围内的资产、入口与攻击面梳理。', 100),
      role('a_builtin_sec_web_agent', 'Web 验证', 'Web 应用与接口的授权验证。', 95),
      role('a_builtin_sec_source_agent', '源码审计', '自有/授权源码的漏洞与风险审计。', 90),
      role('a_builtin_sec_runtime_agent', '运行时审计', '运行环境、配置与行为审计。', 85),
      role('a_builtin_sec_artifact_agent', '制品审计', '构建产物、依赖和发布制品审计。', 80),
      role('a_builtin_sec_report_agent', '安全报告', '分级汇总发现、证据和修复建议。', 75),
      role('a_builtin_sec_officer', '安全官复核', '独立复核高风险发现与安全结论。', 70),
    ],
  },
  wf: {
    mode: 'wf',
    label: '工作流',
    description: '流程设计、节点编排、运行调试和结果解释。',
    primaryAgentId: 'a_builtin_workflow_assistant',
    members: [
      role('a_builtin_code_explorer', '节点与接口设计', '梳理输入输出、分支、依赖和可复用节点。', 85),
      SHARED_DATA_ROLE,
      SHARED_RESEARCH_ROLE,
      SHARED_REVIEW_ROLE,
    ],
  },
  rpa: {
    mode: 'rpa',
    label: '自动化',
    description: '录制、固定脚本、运行排错和系统联动。',
    primaryAgentId: 'a_builtin_rpa_builder',
    members: [
      role('a_builtin_page_agent', '页面执行', '在浏览器中完成授权页面操作、回读和核验。', 95),
      role('a_builtin_code_explorer', '脚本与流程实现', '辅助编写、修正和审阅固定脚本。', 80),
      SHARED_DATA_ROLE,
      SHARED_REVIEW_ROLE,
    ],
  },
  clip: {
    mode: 'clip',
    label: '剪辑',
    description: '素材、时间线、字幕配音、成片和发布。',
    primaryAgentId: 'a_builtin_clip_agent',
    members: [
      role('a_builtin_storyboard_agent', '脚本与分镜', '把主题拆成可剪辑的镜头和节拍。', 90),
      role('a_builtin_publish_agent', '发布执行', '平台发布、评论回填和数据回收。', 80),
      SHARED_RESEARCH_ROLE,
      SHARED_DATA_ROLE,
    ],
  },
  director: {
    mode: 'director',
    label: '多媒体工作室',
    description: '短剧/漫剧、口播、图片、音频与视频创作，由制作人牵头、AI 导演负责镜头。',
    primaryAgentId: 'a_builtin_media_producer',
    members: [
      role('a_builtin_ai_director', 'AI 导演', '剧本拆解、分镜、镜头调度、连续性与逐镜审片。', 100, {
        bestFor: ['短剧/漫剧分镜与镜头调度', '逐镜制作计划与审片', '角色与场景连续性检查'],
        avoidWhen: ['要求直接渲染成片或多轨时间线精修', '没有作品/镜头上下文时凭猜测建镜头'],
        inputContract: '作品/剧集/镜头目标、已有资产与制作约束',
        outputContract: '可执行的镜头表、提示词、制作计划与审片建议',
        permissionNote: '写回剧集/镜头通过 drama_project；批量或付费生成前确认',
      }),
      role('a_builtin_storyboard_agent', '编剧与分镜', '口播稿、解说词、脚本结构与分镜节奏。', 90),
      role('a_builtin_ui_designer', '视觉设计', '画面风格、海报、配图与角色场景一致性。', 80),
      role('a_builtin_clip_agent', '剪辑与后期', '时间线、字幕、声音、转场与成片渲染；保持独立剪辑模式。', 80),
      role('a_builtin_script_agent', '口播与文案', '可直接朗读的口播、解说与广告脚本。', 75),
      role('a_builtin_dubbing_agent', '配音与音频', '音色选择、配音分段、样音与批量合成。', 75),
      role('a_builtin_publish_agent', '发布执行', '用户确认后的平台发布、合集与回填。', 70),
      SHARED_RESEARCH_ROLE,
      SHARED_DATA_ROLE,
    ],
  },
  'design-studio': {
    mode: 'design-studio',
    label: '智造设计',
    description: '空间、室内、机械图纸、3D 视口和规范审查。',
    primaryAgentId: 'a_builtin_design_agent',
    members: [
      role('a_builtin_ui_designer', '视觉与界面', '方案表达、图解、版式和用户界面。', 85),
      role('a_builtin_code_explorer', '规则与参数建模', '检查参数、规则和工程结构的一致性。', 75),
      SHARED_RESEARCH_ROLE,
      SHARED_REVIEW_ROLE,
    ],
  },
  'cnc-studio': {
    mode: 'cnc-studio',
    label: '数控工作室',
    description: '3D 打印建模、打印前检查、参数提案与 STL 交付。',
    primaryAgentId: 'a_builtin_design_agent',
    members: [
      role('a_builtin_ui_designer', '外观与可读性', '模型外观、颜色、结构表达和界面可读性。', 85, {
        bestFor: ['外观件与配色方向', '模型展示与标注', '工作台界面可读性'],
        avoidWhen: ['真实切片参数验证', '承力件安全系数结论'],
        inputContract: '当前模板、尺寸、材料、摆放方向与目标用途',
        outputContract: '可审阅的外观/表达建议与取舍，不冒充结构验证',
        permissionNote: '只给设计建议；改参数需用户确认',
      }),
      role('a_builtin_code_explorer', '参数与规则复核', '检查参数一致性、网格生成边界和工具链可复现性。', 75),
      SHARED_RESEARCH_ROLE,
      SHARED_REVIEW_ROLE,
    ],
  },
  'modeling-studio': {
    mode: 'modeling-studio',
    label: '建模工作室',
    description: '自由多边形、人物体块、修改器、OCCT 工程零件、STEP/STL 与跨工作室交付。',
    primaryAgentId: 'a_builtin_design_agent',
    members: [
      role('a_builtin_ui_designer', '造型与可读性', '模型比例、轮廓、配色和建模工作台交互。', 85, {
        bestFor: ['人物体块与潮玩', '道具与硬表面造型', '建模交互可读性'],
        avoidWhen: ['真实承载认证', '未经验证的打印闭合性'],
        inputContract: '当前对象树、点线面统计、修改器与目标用途',
        outputContract: '可审阅的造型建议和操作顺序',
        permissionNote: '修改网格前必须由用户确认',
      }),
      role('a_builtin_code_explorer', '网格与拓扑复核', '检查拓扑、修改器、导出网格和文档可重建性。', 80),
      SHARED_REVIEW_ROLE,
    ],
  },
  'electronics-studio': {
    mode: 'electronics-studio',
    label: '电子工坊',
    description: '电路打板、机器人、懒人开关与创客项目交付。',
    primaryAgentId: 'a_builtin_code_agent',
    members: [
      role('a_builtin_ui_designer', '硬件交互与外壳', '外壳、面板、状态反馈和跨工作室装配体验。', 80),
      role('a_builtin_code_explorer', '固件与接线复核', '检查 GPIO、供电域、固件生成与工程文件边界。', 90),
      SHARED_RESEARCH_ROLE,
      SHARED_REVIEW_ROLE,
    ],
  },
  novel: {
    mode: 'novel',
    label: '小说工作室',
    description: '长篇构思、章节写作、故事记忆、推文改编与发布。',
    primaryAgentId: 'a_builtin_novel_agent',
    members: [
      role('a_builtin_storyboard_agent', '剧情与分镜', '情节、角色弧光、章节与分镜改编。', 90),
      role('a_builtin_novel_tuiwen_agent', '推文改编', '把章节改写成短视频口播与系列内容。', 85),
      role('a_builtin_publish_agent', '发布执行', '平台发布、合集和评论回填。', 75),
      SHARED_RESEARCH_ROLE,
      role('a_builtin_ui_designer', '封面与版式', '封面构图、系列视觉和版式。', 65),
    ],
  },
  shop: {
    mode: 'shop',
    label: '店铺运营',
    description: '选品、Listing、利润广告、仓储和平台发布。',
    primaryAgentId: 'a_builtin_shop_agent',
    members: [
      SHARED_DATA_ROLE,
      SHARED_RESEARCH_ROLE,
      role('a_builtin_publish_agent', '平台发布', '商品/内容发布、回填和数据回收。', 80),
      role('a_builtin_rpa_builder', '店铺流程自动化', '把重复后台操作沉淀成固定流程。', 75),
      role('a_builtin_translate_agent', '跨境本地化', 'Listing、说明书与本地化文案。', 65),
    ],
  },
  learning: {
    mode: 'learning',
    label: '学习',
    description: '学科辅导、出题诊断、复习迁移和原文出处。',
    primaryAgentId: 'a_builtin_learning_coach',
    members: [
      role('a_builtin_learning_subject_coach', '学科教练', '按当前学科提供分科讲解、练习和诊断。', 95),
      role('a_builtin_culture_coach', '传统文化教练', '典籍、文史和传统文化学习。', 70),
      role('a_builtin_music_coach', '音乐教练', '乐理、听辨、谱面与编曲学习。', 65),
      role('a_builtin_zhouyi_coach', '周易教练', '周易文本、概念与推演练习。', 55),
    ],
  },
  'visual-learning': {
    mode: 'visual-learning',
    label: '视觉学习',
    description: '数学图像、物理场景、医学三维图鉴和分科可视化。',
    primaryAgentId: 'a_default_assistant',
    members: [
      role('a_builtin_learning_subject_coach', '学科讲解', '把可视化现象转成可验证的学科解释。', 90),
      role('a_builtin_ui_designer', '可视化设计', '图形层次、标注、配色与可读性。', 80),
      SHARED_RESEARCH_ROLE,
    ],
  },
  career: {
    mode: 'career',
    label: '求职',
    description: '岗位筛选、证据匹配、定制简历和面试复盘。',
    primaryAgentId: 'a_default_assistant',
    members: [
      SHARED_RESEARCH_ROLE,
      SHARED_DATA_ROLE,
      role('a_builtin_translate_agent', '简历与面试本地化', '中英文简历、求职信和面试表达。', 80),
      role('a_builtin_ui_designer', '简历版式', '简历信息层级和视觉排版。', 60),
    ],
  },
  'game-studio': {
    mode: 'game-studio',
    label: '游戏工作室',
    description: '从创意、玩法、美术到试玩、构建和平台发布。',
    primaryAgentId: 'a_builtin_game_designer',
    members: [
      role('a_builtin_game_design_expert', '游戏设计', '核心循环、关卡、数值、经济和前两分钟体验。', 100, {
        bestFor: ['核心循环与胜负条件', '关卡/数值/经济设计', '前两分钟新手体验'],
        avoidWhen: ['直接修改源码', '平台账号与上传操作', '无依据宣称玩法已验证'],
        inputContract: '创意目标、目标玩家、画幅/平台约束、现有工程与设计文档',
        outputContract: '可玩纵切目标、规则与边界、验收条件、design/brief.md 更新建议',
        permissionNote: '可写设计文档；写工程文件需版本权限，不冒充实现或试玩',
      }),
      role('a_builtin_game_engineer', '玩法实现', '源码、输入、状态机、存档和构建修复。', 95, {
        bestFor: ['玩法、输入与状态机实现', '修复试玩/构建错误', '接入素材与关卡数据'],
        avoidWhen: ['只做玩法策划', '直接提交平台审核', '美术风格决策'],
        inputContract: '当前 revision、设计/验收目标、相关源码和复现证据',
        outputContract: '版本写入结果、改动摘要、校验/试玩/构建结果与未解决错误',
        permissionNote: '通过 game_project 版本工具写入；不能绕过乐观锁或虚报验证',
      }),
      role('a_builtin_game_art_ui', '美术 / UI', '2D 素材、界面、动效和风格一致性。', 85, {
        bestFor: ['2D 素材与界面', '按钮/文字可读性', '风格和画幅一致性'],
        avoidWhen: ['核心玩法规则设计', '平台发布操作', '无许可素材入库'],
        inputContract: '画幅、目标平台、风格约束、现有素材与界面截图',
        outputContract: '素材/界面改动、真实截图、可读性检查与素材许可记录',
        permissionNote: '外部素材必须登记 source/license/author',
      }),
      role('a_builtin_game_qa', 'QA / 试玩', '无头试玩、规则校验、性能与回归证据。', 90, {
        bestFor: ['无头试玩与错误复现', '规则/确定性/集体验收', '回归和性能证据'],
        avoidWhen: ['要求修改源码', '把 pending 说成通过', '要求代替真人体验评审'],
        inputContract: '目标 revision、画幅/平台、复现路径与适用质量门',
        outputContract: '证据路径、诊断码、复现步骤、失败级别与修复建议',
        permissionNote: '只读检查源码/配置；执行 QA 工具会生成项目证据',
      }),
      role('a_builtin_game_release', '平台发布', '目标预检、导出、上传开发版和提审清单。', 85, {
        bestFor: ['目标平台预检', '导出和构建产物', '开发版上传与提审清单'],
        avoidWhen: ['未经确认就外部上传', '把导出 ZIP 称为正式发布', '缺少工具链/资质却虚报可发布'],
        inputContract: '目标平台、revision、账号/工具链状态、质量证据和凭据引用',
        outputContract: '构建产物哈希、日志、工具链版本、缺项和上传/提审回执',
        permissionNote: '上传、提审、公开和费用动作前必须用户确认',
      }),
      role('a_builtin_page_agent', '平台规则检索', '核实微信、支付宝、Steam 和引擎官方要求。', 70),
    ],
  },
};

export function modeTeamDefinition(mode: string): ModeTeamDefinition | undefined {
  return BUILTIN_MODE_TEAMS[mode];
}

export function modeTeamPrimaryAgentId(mode: string, runtimeFallback = ''): string {
  return runtimeFallback || BUILTIN_MODE_TEAMS[mode]?.primaryAgentId || 'a_default_assistant';
}

export function allModeTeamDefinitions(): ModeTeamDefinition[] {
  return Object.values(BUILTIN_MODE_TEAMS);
}
