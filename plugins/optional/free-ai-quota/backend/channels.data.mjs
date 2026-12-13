// 免费 AI 额度渠道数据集（P0 内置种子）。
//
// ★ 数据优先：这是一份**纯数据**，运行时解释（筛选/展示/工具查询），不是可执行逻辑。
//   改这里 = 改种子；用户后续在页面上的增删改另存到 ctx.storage（见 index.js），
//   种子只在「首次装载」或「seedVersion 落后」时铺底，绝不覆盖用户已有数据。
//
// ★ 口径来源与时效：额度规则变动极快，本表数值以调研时的公开信息为准，
//   每条都挂 officialUrl（唯一权威信源）与 verifiedAt（核验日期）。
//   UI/工具都必须提示「以官网为准」；真正的自动核验留给 P3 巡检任务。
//
// 字段约定（与方案文档 §6 对齐）：
//   id / name / vendor / officialUrl
//   kind: 'api' | 'app' | 'coding' | 'compute'        免费API / 网页应用 / AI编程工具 / 算力券
//   domesticDirect: bool   国内直连（无需特殊网络）
//   needCard: bool         是否需绑信用卡/外币卡
//   freeApi: bool          是否提供可程序化调用的免费接口
//   quotaRule: string      额度规则（大白话）
//   resetCycle: string     重置/到期周期（大白话）
//   audience: string[]     适用人群 personal|student|startup
//   configTemplate: string 接入配置模板（密钥一律占位符，绝不含真实 token）
//   testCmd: string        连通性测试命令（可选）
//   tips: string[]         避坑提醒
//   risk: string|null      隐私/计费风险标注（无则 null）
//   verifiedAt: string     核验日期（YYYY-MM）
//   status: 'active'|'expired'

export const SEED_VERSION = 3;

export const DEFAULT_DISCLAIMER =
  '免费额度规则变动频繁，本目录所有数值仅供参考，务必以各厂商官方页面为准；建议启用定时巡检（P3）自动核对。';

export const SEED_CHANNELS = [
  // ===== 国内直连 · 免费 API（零门槛主力）=====
  {
    id: 'zhipu-glm-flash',
    providerKey: 'zhipu-bigmodel',
    name: '智谱 GLM-Flash',
    vendor: '智谱 AI / 开放平台',
    officialUrl: 'https://open.bigmodel.cn/',
    kind: 'api',
    domesticDirect: true,
    needCard: false,
    freeApi: true,
    quotaRule: 'GLM-4-Flash 系列接口长期免费，可直接程序化调用。',
    resetCycle: '长期有效（具体限流以控制台为准）',
    audience: ['personal', 'startup'],
    configTemplate:
      'BASE_URL=https://open.bigmodel.cn/api/paas/v4\nMODEL=glm-4-flash\nAPI_KEY=<你的智谱APIKey>',
    testCmd:
      'curl $BASE_URL/chat/completions -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" -d \'{"model":"glm-4-flash","messages":[{"role":"user","content":"你好"}]}\'',
    tips: ['注册后在「 API Keys 」创建密钥；免费模型与付费模型走同一 BASE_URL，按 MODEL 区分。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'modelscope',
    name: '魔搭社区 ModelScope',
    vendor: '阿里·魔搭',
    officialUrl: 'https://www.modelscope.cn/',
    kind: 'api',
    domesticDirect: true,
    needCard: false,
    freeApi: true,
    quotaRule: '绑定阿里云账号后，每天零点自动刷新约 2000 次开源模型免费调用额度。',
    resetCycle: '每天 00:00 重置',
    audience: ['personal', 'student'],
    configTemplate:
      'BASE_URL=https://api-inference.modelscope.cn/v1\nMODEL=<开源模型ID，如 Qwen/Qwen2.5-7B-Instruct>\nAPI_KEY=<魔搭SDK Token>',
    testCmd:
      'curl $BASE_URL/chat/completions -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" -d \'{"model":"<模型ID>","messages":[{"role":"user","content":"hi"}]}\'',
    tips: ['额度每天零点刷新，适合与别家错峰轮换；需在站内生成访问令牌。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'aliyun-bailian',
    providerKey: 'aliyun-bailian',
    name: '阿里云百炼',
    vendor: '阿里云',
    officialUrl: 'https://bailian.console.aliyun.com/',
    kind: 'api',
    domesticDirect: true,
    needCard: false,
    freeApi: true,
    quotaRule: '新用户各主力模型独立赠送约 100 万免费 Token。',
    resetCycle: '自开通或该模型发布起 90 天内有效（不会因未使用而暂停计时）',
    audience: ['personal', 'startup'],
    configTemplate:
      'BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1\nMODEL=qwen-plus\nAPI_KEY=<百炼API-KEY>',
    testCmd:
      'curl $BASE_URL/chat/completions -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" -d \'{"model":"qwen-plus","messages":[{"role":"user","content":"你好"}]}\'',
    tips: [
      '免费额度仅限华北2（北京）地域的实时调用；',
      '开通后尽早使用（90天连续计时）；',
      '第一时间在控制台开启「免费额度用完即停」，防止超额自动转按量计费。',
    ],
    risk: '未开启「用完即停」可能超额计费',
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'hunyuan-lite',
    providerKey: 'hunyuan-cloud',
    name: '腾讯混元 Hunyuan-Lite',
    vendor: '腾讯云',
    officialUrl: 'https://cloud.tencent.com/product/hunyuan',
    kind: 'api',
    domesticDirect: true,
    needCard: false,
    freeApi: true,
    quotaRule: 'Hunyuan-Lite 长期免费，可程序化调用。',
    resetCycle: '长期有效（限流以控制台为准）',
    audience: ['personal'],
    configTemplate:
      'BASE_URL=https://api.hunyuan.cloud.tencent.com/v1\nMODEL=hunyuan-lite\nAPI_KEY=<你的混元APIKey>',
    testCmd: '',
    tips: ['需在腾讯云控制台开通并获取密钥；Lite 版长期免费，其它规格按量计费。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'spark-lite',
    providerKey: 'xfyun-maas',
    name: '讯飞星辰 MaaS（星火 X2.6）',
    vendor: '科大讯飞',
    officialUrl: 'https://www.xfyun.cn/',
    kind: 'api',
    domesticDirect: true,
    needCard: false,
    freeApi: true,
    quotaRule: '讯飞星辰 MaaS · 星火 X2.6，OpenAI 兼容 /v2；免费额度以控制台为准。',
    resetCycle: '长期有效',
    audience: ['personal', 'student'],
    configTemplate:
      'BASE_URL=https://maas-api.cn-huabei-1.xf-yun.com/v2\nMODEL=spark-x2.6-4b\nAPI_KEY=<你的星辰MaaS APIKey>',
    testCmd:
      'curl $BASE_URL/chat/completions -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" -d \'{"model":"spark-x2.6-4b","messages":[{"role":"user","content":"你好"}]}\'',
    tips: [
      '接入点是「讯飞星辰 MaaS」：Base URL https://maas-api.cn-huabei-1.xf-yun.com/v2（结尾带 /v2），Bearer 用 MaaS 控制台生成的 APIKey（ak- 开头那种），不是 APPID。',
      '模型 ID 用你已开通的，如 spark-x2.6-4b / spark-x2.6-1.7b（目录默认还有 xopqwen36v35b 等）；未开通的模型会报无权限。',
      'X2.6 是推理模型，会先出 reasoning_content 再出 content；max_tokens 要给够（建议 ≥512），否则 content 会被截空（finish_reason=length）。',
      '应用内已内置「讯飞星辰 MaaS」平台（preset xfyun-maas），可直接用；本条用于把免费额度写进你自己的模型池。',
    ],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'volc-ark',
    providerKey: 'volces-ark',
    name: '火山方舟（豆包）',
    vendor: '字节·火山引擎',
    officialUrl: 'https://www.volcengine.com/product/ark',
    kind: 'api',
    domesticDirect: true,
    needCard: false,
    freeApi: true,
    quotaRule: '新用户为豆包等模型赠送 50 万起的免费体验额度。',
    resetCycle: '新人额度按有效期计（以控制台为准）',
    audience: ['personal', 'startup'],
    configTemplate:
      'BASE_URL=https://ark.cn-beijing.volces.com/api/v3\nMODEL=<豆包模型/接入点ID>\nAPI_KEY=<方舟API Key>',
    testCmd:
      'curl $BASE_URL/chat/completions -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" -d \'{"model":"<接入点ID>","messages":[{"role":"user","content":"你好"}]}\'',
    tips: ['使用前在控制台开启「安心体验模式」，额度耗尽自动暂停服务，避免脚本超额产生意外账单。'],
    risk: '未开「安心体验」可能超额计费',
    verifiedAt: '2026-12',
    status: 'active',
  },

  // ===== 海外免费 API（网络允许时顺手领）=====
  {
    id: 'google-ai-studio',
    name: 'Google AI Studio（Gemini 免费层）',
    vendor: 'Google',
    officialUrl: 'https://aistudio.google.com/',
    kind: 'api',
    domesticDirect: false,
    needCard: false,
    freeApi: true,
    quotaRule: '不绑信用卡即可调用 Gemini 免费系列模型（有每日/每分钟限流）。',
    resetCycle: '按分钟/天滚动限流',
    audience: ['personal'],
    configTemplate:
      'BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai\nMODEL=gemini-flash-latest\nAPI_KEY=<AI Studio API Key>',
    testCmd: '',
    tips: ['免费层可能将请求用于模型改进——个人练手可接受，公司商业源码切勿上传。'],
    risk: '免费请求可能用于模型改进，勿传商业源码',
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'openrouter-free',
    providerKey: 'openrouter',
    name: 'OpenRouter 免费模型',
    vendor: 'OpenRouter',
    officialUrl: 'https://openrouter.ai/',
    kind: 'api',
    domesticDirect: false,
    needCard: false,
    freeApi: true,
    quotaRule: '注册后每天免费约 50 次开源模型调用；账号累计充值 10 美元可永久提升到每天约 1000 次。',
    resetCycle: '每天约 08:00 重置',
    audience: ['personal', 'startup'],
    configTemplate:
      'BASE_URL=https://openrouter.ai/api/v1\nMODEL=<免费模型ID，见 :free 清单>\nAPI_KEY=<OpenRouter Key>',
    testCmd: '',
    tips: ['站内有实时的「0 元模型清单」；额度每天早上刷新，可与魔搭零点、AI Studio 下午错峰轮换。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'groq',
    name: 'Groq（极速推理免费层）',
    vendor: 'Groq',
    officialUrl: 'https://console.groq.com/',
    kind: 'api',
    domesticDirect: false,
    needCard: false,
    freeApi: true,
    quotaRule: '提供免费层，可高速调用部分开源模型（有每分钟/每天 token 限流）。',
    resetCycle: '滚动限流窗口',
    audience: ['personal'],
    configTemplate:
      'BASE_URL=https://api.groq.com/openai/v1\nMODEL=llama-3.3-70b-versatile\nAPI_KEY=<Groq Key>',
    testCmd: '',
    tips: ['限流较紧，适合轻量高频任务；重活请与其它免费源错峰。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },

  // ===== 网页应用 / 本地免费（零配置）=====
  {
    id: 'chatglm-web',
    name: '智谱清言',
    vendor: '智谱 AI',
    officialUrl: 'https://chatglm.cn/',
    kind: 'app',
    domesticDirect: true,
    needCard: false,
    freeApi: false,
    quotaRule: '网页/App 端可免费对话，含 GLM 主力模型。',
    resetCycle: '长期（高级功能可能受限）',
    audience: ['personal', 'student'],
    configTemplate: '',
    testCmd: '',
    tips: ['适合无代码的日常问答；程序化调用走上面的 GLM-Flash API。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'qianwen-web',
    name: '通义千问（网页/App）',
    vendor: '阿里云',
    officialUrl: 'https://tongyi.aliyun.com/',
    kind: 'app',
    domesticDirect: true,
    needCard: false,
    freeApi: false,
    quotaRule: '网页/App 端个人使用免费，长文本与多模态可用。',
    resetCycle: '长期（以官方为准）',
    audience: ['personal', 'student'],
    configTemplate: '',
    testCmd: '',
    tips: ['程序化调用走阿里云百炼的免费 Token。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'kimi',
    name: 'Kimi 智能助手',
    vendor: '月之暗面',
    officialUrl: 'https://kimi.moonshot.cn/',
    kind: 'app',
    domesticDirect: true,
    needCard: false,
    freeApi: false,
    quotaRule: '网页/App 端个人使用免费，主打超长上下文检索。',
    resetCycle: '长期（以官方为准）',
    audience: ['personal', 'student'],
    configTemplate: '',
    testCmd: '',
    tips: ['开放平台 API 有独立的计费/额度策略，程序化调用请以平台页面为准。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'ollama',
    name: 'Ollama（本地开源）',
    vendor: 'Ollama',
    officialUrl: 'https://ollama.com/',
    kind: 'app',
    domesticDirect: true,
    needCard: false,
    freeApi: true,
    quotaRule: '在本地跑开源模型，无按次费用，只用你自己的算力。',
    resetCycle: '无额度概念（本地运行）',
    audience: ['personal', 'student', 'startup'],
    configTemplate:
      'BASE_URL=http://127.0.0.1:11434/v1\nMODEL=<本地模型，如 qwen2.5:7b>\nAPI_KEY=ollama（占位，任意值即可）',
    testCmd: 'ollama run qwen2.5:7b "你好"',
    tips: ['需要一台能跑得动的机器；隐私最优，源码完全不出本机。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },

  // ===== AI 编程工具免费层 =====
  {
    id: 'cursor-free',
    name: 'Cursor（免费试用额度）',
    vendor: 'Anysphere',
    officialUrl: 'https://www.cursor.com/',
    kind: 'coding',
    domesticDirect: false,
    needCard: false,
    freeApi: false,
    quotaRule: '免费档提供有限的补全与有限的高级模型请求额度。',
    resetCycle: '按周期滚动（以官方为准）',
    audience: ['personal', 'student'],
    configTemplate: '',
    testCmd: '',
    tips: ['高级模型额度耗尽可回落到自带 API Key 模式，接上面的免费 API 源。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'codeium-windsurf',
    name: 'Windsurf / Codeium',
    vendor: 'Codeium',
    officialUrl: 'https://codeium.com/',
    kind: 'coding',
    domesticDirect: false,
    needCard: false,
    freeApi: false,
    quotaRule: '个人免费档提供大量补全与一定量的高级请求。',
    resetCycle: '按周期滚动（以官方为准）',
    audience: ['personal', 'student'],
    configTemplate: '',
    testCmd: '',
    tips: ['个人版长期免费，团队协作有付费档。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'cline',
    name: 'Cline / 通用 Agent 插件',
    vendor: '开源生态',
    officialUrl: 'https://github.com/cline/cline',
    kind: 'coding',
    domesticDirect: true,
    needCard: false,
    freeApi: true,
    quotaRule: '本身免费开源，模型自备——可直接填上面的国内免费 API，做到近零成本跑 Agent。',
    resetCycle: '取决于所选 API 源',
    audience: ['personal', 'student', 'startup'],
    configTemplate: '在设置里选 OpenAI 兼容模式，填入任一免费 API 源的 BASE_URL / MODEL / API_KEY。',
    testCmd: '',
    tips: ['把「免费 API 渠道」和 Agent 工具组合起来，是零成本 Vibe Coding 的关键一环。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },

  // ===== 学生 / 创业算力券 =====
  {
    id: 'github-student-pack',
    name: 'GitHub 学生开发者大礼包',
    vendor: 'GitHub',
    officialUrl: 'https://education.github.com/pack',
    kind: 'compute',
    domesticDirect: true,
    needCard: false,
    freeApi: false,
    quotaRule: '通过学生认证后免费领取，含 GitHub Copilot、JetBrains 全家桶等一大票开发福利。',
    resetCycle: '学生身份有效期内',
    audience: ['student'],
    configTemplate: '',
    testCmd: '',
    tips: ['需在校大学生身份认证（学信网/edu 邮箱等）；不用绑信用卡即可领取。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'aws-kiro',
    name: 'AWS Kiro（学生免费一年）',
    vendor: 'AWS',
    officialUrl: 'https://kiro.dev/',
    kind: 'coding',
    domesticDirect: false,
    needCard: false,
    freeApi: false,
    quotaRule: '学生可免费领取约 1 年的 Pro 版本。',
    resetCycle: '学生认证后一年',
    audience: ['student'],
    configTemplate: '',
    testCmd: '',
    tips: ['面向规格驱动的智能体编程；学生认证后可用。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'azure-student',
    name: '微软 Azure 学生计划',
    vendor: 'Microsoft',
    officialUrl: 'https://azure.microsoft.com/free/students/',
    kind: 'compute',
    domesticDirect: false,
    needCard: false,
    freeApi: false,
    quotaRule: '学生认证后一次性赠送约 100 美元 Azure 额度（无需信用卡）。',
    resetCycle: '一年有效',
    audience: ['student'],
    configTemplate: '',
    testCmd: '',
    tips: ['可用于算力与部分 AI 服务；每年可续领（政策以官网为准）。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'zed-student',
    name: 'Zed 学生版 Pro',
    vendor: 'Zed',
    officialUrl: 'https://zed.dev/',
    kind: 'coding',
    domesticDirect: false,
    needCard: false,
    freeApi: false,
    quotaRule: '学生可免费领取 Zed Pro。',
    resetCycle: '以官方学生政策为准',
    audience: ['student'],
    configTemplate: '',
    testCmd: '',
    tips: ['高性能编辑器，附带协作/智能能力（政策变动较快）。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'aliyun-yungong',
    name: '阿里云「云工开物」高校券',
    vendor: '阿里云',
    officialUrl: 'https://university.aliyun.com/',
    kind: 'compute',
    domesticDirect: true,
    needCard: false,
    freeApi: false,
    quotaRule: '面向高校学生提供无门槛算力券（如 300 元级别），可用于云资源与部分 AI 算力。',
    resetCycle: '活动期内（以官网为准）',
    audience: ['student'],
    configTemplate: '',
    testCmd: '',
    tips: ['国内直连、学生认证领取；金额与范围随活动变化。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'tencent-campus',
    name: '腾讯云校园特惠算力',
    vendor: '腾讯云',
    officialUrl: 'https://cloud.tencent.com/act/student',
    kind: 'compute',
    domesticDirect: true,
    needCard: false,
    freeApi: false,
    quotaRule: '学生认证后可享校园特惠算力 / 代金券。',
    resetCycle: '活动期内（以官网为准）',
    audience: ['student'],
    configTemplate: '',
    testCmd: '',
    tips: ['国内直连；具体额度与机型以校园专区为准。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
  {
    id: 'aws-activate',
    name: 'AWS Activate Founders（独立开发者）',
    vendor: 'AWS',
    officialUrl: 'https://aws.amazon.com/activate/',
    kind: 'compute',
    domesticDirect: false,
    needCard: false,
    freeApi: false,
    quotaRule: '早期独立开发者/初创可自助申请起步约 1000 美元级别的云与模型算力券。',
    resetCycle: '按项目/资格，非周期性',
    audience: ['startup'],
    configTemplate: '',
    testCmd: '',
    tips: ['无需已拿到融资也可走 Founders 通道自助申请；额度依支持级别不同。'],
    risk: null,
    verifiedAt: '2026-12',
    status: 'active',
  },
];

// 顶部「省钱账」估算（保守口径，随种子版本演进）。
export const SAVINGS_ESTIMATE = {
  personalMonthlyCny: 4200, // 个人开发者每月可省（保守估算）
  studentMonthlyCny: 8100, // 高校学生（叠加学生礼包/算力券）
  startupCreditCny: 7500000, // 创业团队可申请算力券上限（量级）
};

// ===== 结构化补充字段（按 id 挂到 SEED_CHANNELS 元素上）=====
//
// 为什么单独一张表而不是改上面 24 个对象：上面是「人读的渠道卡片」，下面是「机器用的数值」，
// 解耦后加字段不扰动正文，且核验/错峰/省钱三块功能只需读这几列。
//   resetHour  : 每日额度刷新的小时（0-23），null = 长期/滚动/无周期。错峰监控据此排序。
//   resetTime  : 刷新的展示串（大白话），供卡片与监控条直接渲染。
//   paidRateCnyPerMTok: 该模型「付费刊例价」的粗略合计（元 / 百万 token），仅用于把
//                「走免费额度省下的钱」折算成金额；本地/网页型为 0。口径偏保守，UI 标「估算」。
const ENRICH = {
  'zhipu-glm-flash':    { resetHour: null, resetTime: '长期有效（限流以控制台为准）', paidRateCnyPerMTok: 4 },
  'modelscope':         { resetHour: 0,   resetTime: '每天 00:00 刷新',            paidRateCnyPerMTok: 2 },
  'aliyun-bailian':     { resetHour: null, resetTime: '开通/发布起 90 天到期',        paidRateCnyPerMTok: 8 },
  'hunyuan-lite':       { resetHour: null, resetTime: '长期有效（限流以控制台为准）', paidRateCnyPerMTok: 3 },
  'spark-lite':         { resetHour: null, resetTime: '长期有效',                    paidRateCnyPerMTok: 2 },
  'volc-ark':           { resetHour: null, resetTime: '新人额度按有效期计',           paidRateCnyPerMTok: 6 },
  'google-ai-studio':   { resetHour: 15,  resetTime: '约每天下午 15:00 前后补满',     paidRateCnyPerMTok: 10 },
  'openrouter-free':    { resetHour: 8,   resetTime: '约每天 08:00 重置',            paidRateCnyPerMTok: 5 },
  'groq':               { resetHour: null, resetTime: '滚动限流窗口',                paidRateCnyPerMTok: 6 },
  'ollama':             { resetHour: null, resetTime: '本地运行，无额度概念',         paidRateCnyPerMTok: 0 },
};
for (const c of SEED_CHANNELS) {
  const e = ENRICH[c.id];
  if (e) Object.assign(c, e);
  else if (c.paidRateCnyPerMTok === undefined) c.paidRateCnyPerMTok = 0; // app/coding/compute 领取型默认 0（不计 token 账）
  if (c.resetTime === undefined) c.resetTime = c.resetCycle || '';
}

// ===== 官方域名白名单（核验/巡检的唯一信源约束）=====
//
// ★ 直接从种子数据的 officialUrl 主机派生，天然与目录同步、绝不漏。
//   巡检只允许命中这里的主机（呼应原文「内置官方域名白名单，拦截非官方中转站」）；
//   命中不了 = 非官方来源 → 标风险、可自动下架。
function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return ''; }
}
export const OFFICIAL_DOMAIN_WHITELIST = Array.from(
  new Set(SEED_CHANNELS.map((c) => hostOf(c.officialUrl)).filter(Boolean)),
);
export const hostOfOfficial = hostOf;
