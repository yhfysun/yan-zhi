/**
 * 内置 MCP 连接器目录：让用户在「连接器市场」一键安装，而不是手工填地址与鉴权参数。
 *
 * 模板只描述**连接层**（地址、传输、授权方式、申请引导）；工具名与模型能力一律运行时
 * 由 MCP `tools/list` 发现，不在这里硬编码任何工具清单、模型名或价格。
 *
 * install 语义（前端按它决定安装交互，后端 OAuth 流程不依赖这些字段）：
 * - 'oauth'：标准远程 MCP + OAuth 2.1 动态客户端注册（personal-oauth.ts 全托管），
 *   用户点「连接」即跳登录授权，**不需要手填任何密钥**。GitHub/Notion/Sentry/Linear/Figma 都是这种。
 * - 'token'：远程（或本地）MCP，需要一个用户自备的访问令牌注入为请求头/环境变量。
 *   这类**必须自带"准备什么、去哪拿、怎么申请"的分步引导**（authGuide），否则用户根本配不上。
 * - 'manual'：只预填地址，其余交给用户在表单里自己填。
 *
 * 端点均为各厂商官方托管 MCP server，接入前已逐个核实（GitHub api.githubcopilot.com/mcp、
 * Notion mcp.notion.com/mcp、Sentry mcp.sentry.dev/mcp、Linear mcp.linear.app/mcp、
 * Figma mcp.figma.com/mcp）；均为 Streamable HTTP，元数据走 well-known 自动发现。
 */
import { LIBTV_CONNECTOR_TEMPLATE } from '@yan-zhi/shared';

export interface BuiltinMcpConnectorTemplate {
  id: string;
  name: string;
  description: string;
  transport: 'http' | 'sse' | 'stdio';
  url?: string;
  auth: {
    mode: 'oauth2.1' | 'none';
    dynamicClientRegistration: boolean;
    authorizationServerMetadata?: string;
    protectedResourceMetadata?: string;
    resource?: string;
  };
  /** 提示用户：提示词与素材会上传至第三方服务。 */
  dataSharingNotice?: string;

  // ===== 市场展示与安装交互（均为可选，向后兼容既有 LibTV 消费方） =====
  /** 分组，如「开发」「文档」「监控」「协作」「设计」。前端按此聚合。 */
  category?: string;
  /** 品牌标识 key，前端映射图标/主题色。 */
  logo?: string;
  /** 官方主页 / 文档，供引导卡「了解更多」。 */
  homepage?: string;
  /** 安装交互类型；缺省按 auth.mode 推断：oauth2.1 → 'oauth'，否则 'manual'。 */
  install?: 'oauth' | 'token' | 'manual';
  /** install='token' 时令牌注入方式：bearer → Authorization: Bearer <secret>；raw → <key>: <secret>。 */
  credentialScheme?: 'bearer' | 'raw';
  /** install='token' 且 stdio 时的环境变量名（如 GitHub MCP 的 GITHUB_PERSONAL_ACCESS_TOKEN）。 */
  credentialEnvKey?: string;
  /** install='manual' 且端点需用户自备专属 URL 时（如 Zapier / Snowflake）：打开「自定义端点」引导弹窗让用户粘贴。 */
  urlEditable?: boolean;
  /** 自备凭据 / 授权的准备引导；token 类连接器必填（红线：不能只写字段说明）。 */
  authGuide?: ConnectorAuthGuide;
}

export interface ConnectorAuthGuide {
  /** 需要准备什么（一句话）。 */
  prepare?: string;
  /** 一键跳转的申请/查看页（如 GitHub 令牌页）。 */
  whereUrl?: string;
  whereLabel?: string;
  /** 分步获取流程，按顺序展示。 */
  steps?: string[];
  /** 建议勾选的最小权限 / scope。 */
  scopesHint?: string;
  /** OAuth 类连接器的说明：点连接后跳登录授权、无需手填密钥。 */
  oauthNote?: string;
}

function oauthTemplate(partial: Omit<BuiltinMcpConnectorTemplate, 'auth' | 'install'>): BuiltinMcpConnectorTemplate {
  return {
    ...partial,
    auth: { mode: 'oauth2.1', dynamicClientRegistration: true },
    install: 'oauth',
  };
}

export const BUILTIN_MCP_CONNECTOR_TEMPLATES: BuiltinMcpConnectorTemplate[] = [
  {
    id: LIBTV_CONNECTOR_TEMPLATE.id,
    name: LIBTV_CONNECTOR_TEMPLATE.name,
    description: LIBTV_CONNECTOR_TEMPLATE.description,
    transport: LIBTV_CONNECTOR_TEMPLATE.transport,
    url: LIBTV_CONNECTOR_TEMPLATE.url,
    auth: {
      mode: LIBTV_CONNECTOR_TEMPLATE.auth.mode,
      dynamicClientRegistration: LIBTV_CONNECTOR_TEMPLATE.auth.dynamicClientRegistration,
      authorizationServerMetadata: LIBTV_CONNECTOR_TEMPLATE.auth.authorizationServerMetadata,
      protectedResourceMetadata: LIBTV_CONNECTOR_TEMPLATE.auth.protectedResourceMetadata,
      resource: LIBTV_CONNECTOR_TEMPLATE.auth.resource,
    },
    dataSharingNotice: '连接后，提示词、图片和音视频素材会上传至第三方服务（LibTV）用于生成。',
    category: '创作',
    logo: 'libtv',
    install: 'oauth',
  },

  // ===== 开发：代码托管 / 缺陷 / 需求 / 观测 =====
  oauthTemplate({
    id: 'github',
    name: 'GitHub',
    description: '连接 GitHub，让智能体读写仓库、Issue、Pull Request、Actions 工作流与代码安全告警。',
    transport: 'http',
    url: 'https://api.githubcopilot.com/mcp/',
    category: '开发',
    logo: 'github',
    homepage: 'https://github.com/github/github-mcp-server',
    dataSharingNotice: '连接后，你授权范围内仓库的元数据/内容会通过 GitHub 官方 MCP 服务读取；写操作（建 Issue、改文件等）需你在对话里二次确认。',
    authGuide: {
      oauthNote: '点「连接」会跳到 GitHub 登录授权页，授权后自动回连，无需手动复制令牌。需要 Copilot 账号可用；不便用 OAuth 时可改用下方「GitHub（访问令牌）」。',
    },
  }),
  {
    // GitHub 的 PAT 轨：远程 HTTP 端点 + Authorization: Bearer <PAT>。
    // 相比 stdio（官方要 Docker）更适合桌面/网页通用，且直接复用 mcp_credential 保险库注入头。
    id: 'github-pat',
    name: 'GitHub（访问令牌）',
    description: '用 GitHub Personal Access Token 连接 GitHub 官方 MCP（免 OAuth 弹窗，适合无 Copilot 或团队令牌场景）。',
    transport: 'http',
    url: 'https://api.githubcopilot.com/mcp/',
    auth: { mode: 'none', dynamicClientRegistration: false },
    category: '开发',
    logo: 'github',
    homepage: 'https://github.com/github/github-mcp-server',
    install: 'token',
    credentialScheme: 'bearer',
    dataSharingNotice: '令牌拥有者可访问的范围即智能体能操作的范围；请只勾选必要权限，写操作仍需你确认。',
    authGuide: {
      prepare: '准备一个 GitHub Personal Access Token（fine-grained 或 classic 均可）。',
      whereUrl: 'https://github.com/settings/tokens',
      whereLabel: '打开 GitHub 令牌设置页',
      steps: [
        '登录 GitHub → Settings → Developer settings → Personal access tokens。',
        '推荐选 Tokens (fine-grained) → Generate new token，或 classic (classic tokens) → Generate new token。',
        '按用途勾选权限：读写仓库勾 Contents/Issues/Pull requests；Actions 勾 Workflow；只读可仅勾对应 read。',
        '设置有效期（建议 30/90 天），生成后**只显示一次**，立即复制粘贴到下方密钥框。',
      ],
      scopesHint: '最小够用：只勾选当前任务需要的 Contents / Issues / Pull requests，不要把 admin、delete 全勾上。',
    },
  },
  oauthTemplate({
    id: 'sentry',
    name: 'Sentry',
    description: '连接 Sentry，让智能体查线上错误、Trace、性能与回放，并（开启 Seer 时）给出根因与修复建议。',
    transport: 'http',
    url: 'https://mcp.sentry.dev/mcp',
    category: '开发',
    logo: 'sentry',
    homepage: 'https://mcp.sentry.dev',
    dataSharingNotice: '连接后，你 Sentry 组织/项目内的错误、事件、日志等数据会经 Sentry 官方 MCP 服务读取。',
    authGuide: {
      oauthNote: '点「连接」跳到 Sentry 登录授权，选择可访问的组织/项目即可。想聚焦某个项目可把地址改成 https://mcp.sentry.dev/mcp/{组织}/{项目}。',
    },
  }),
  oauthTemplate({
    id: 'linear',
    name: 'Linear',
    description: '连接 Linear，让智能体读取/创建 issue、项目与评论，把需求上下文直接带进对话。',
    transport: 'http',
    url: 'https://mcp.linear.app/mcp',
    category: '开发',
    logo: 'linear',
    homepage: 'https://linear.app/docs/mcp',
    dataSharingNotice: '连接后，你 Linear workspace 内可见的 issue/项目数据可被读取；写操作（建/改 issue）需你确认。',
    authGuide: {
      oauthNote: '点「连接」跳到 Linear 授权。默认端点可读写；只想读可把地址改成 https://mcp.linear.app/mcp/readonly。',
    },
  }),

  // ===== 文档 / 知识库 =====
  oauthTemplate({
    id: 'notion',
    name: 'Notion',
    description: '连接 Notion，让智能体搜索工作区、读取页面与数据库、创建/更新文档（OAuth 授权，无需手填 Token）。',
    transport: 'http',
    url: 'https://mcp.notion.com/mcp',
    category: '文档',
    logo: 'notion',
    homepage: 'https://www.notion.so/developers',
    dataSharingNotice: '连接后，你授权的 Notion 工作区内容可被读取/写入；建议首次保持"每步确认"，确认无误再放开写。',
    authGuide: {
      oauthNote: '点「连接」会跳 Notion 授权页选择工作空间。注意：Notion 托管端点仅走 OAuth，静态集成 Token 会被拒。',
    },
  }),

  // ===== 设计 =====
  oauthTemplate({
    id: 'figma',
    name: 'Figma',
    description: '连接 Figma，让智能体读取设计稿的结构、样式变量与 Code Connect，辅助设计转代码。',
    transport: 'http',
    url: 'https://mcp.figma.com/mcp',
    category: '设计',
    logo: 'figma',
    homepage: 'https://help.figma.com/hc/en-us/articles/32132190254359',
    dataSharingNotice: '连接后，Figma MCP 只读取你账号有权限的文件；引用设计稿请带具体 node-id 链接以减少无效读取。',
    authGuide: {
      oauthNote: '点「连接」跳到 Figma 登录授权即可（远程版功能最全；桌面 Dev Mode 版为本地 http://127.0.0.1:3845/mcp，一般无需）。',
    },
  }),

  // ===== 部署 / 基础设施 =====
  oauthTemplate({
    id: 'vercel',
    name: 'Vercel',
    description: '连接 Vercel，让智能体查/管项目与部署、读构建与运行日志、Web Analytics，甚至直接文件部署。',
    transport: 'http',
    url: 'https://mcp.vercel.com',
    category: '部署',
    logo: 'vercel',
    homepage: 'https://vercel.com/docs/agent-resources/vercel-mcp',
    dataSharingNotice: '连接后，你 Vercel 账号/团队下的项目与部署元数据可被读取；部署/购买类写操作需你确认。',
    authGuide: {
      oauthNote: '点「连接」跳到 Vercel 授权页，选择团队即可，凭据由 Vercel 托管、自动刷新。',
    },
  }),
  oauthTemplate({
    id: 'cloudflare',
    name: 'Cloudflare',
    description: '连接 Cloudflare，让智能体用自然语言管理 Workers、KV、R2、D1、Pages、DNS 等（Code Mode，省上下文）。',
    transport: 'http',
    url: 'https://mcp.cloudflare.com/mcp',
    category: '部署',
    logo: 'cloudflare',
    homepage: 'https://github.com/cloudflare/mcp',
    dataSharingNotice: '连接后，你 Cloudflare 账号内的资源可被读取/操作；OAuth 默认只读，需写操作请在授权页选 Full access。',
    authGuide: {
      oauthNote: '点「连接」跳到 Cloudflare 授权页选权限级别（默认 Read only）。CI/自动化也可改用 API Token 走「访问令牌」方式。',
    },
  }),

  // ===== 数据 =====
  oauthTemplate({
    id: 'supabase',
    name: 'Supabase',
    description: '连接 Supabase，让智能体查库、跑 SQL、看项目与日志（默认只读，写操作需授权）。',
    transport: 'http',
    url: 'https://mcp.supabase.com/mcp',
    category: '数据',
    logo: 'supabase',
    homepage: 'https://supabase.com/docs/guides/getting-started/mcp',
    dataSharingNotice: '连接后，你授权的 Supabase 项目数据可被读取；建议限定到单个项目，避免拿到全库权限。',
    authGuide: {
      oauthNote: '点「连接」跳到 Supabase 授权并选择项目。默认只读，写/删除类操作需你在对话里确认。',
    },
  }),

  // ===== 业务 / 支付 =====
  oauthTemplate({
    id: 'stripe',
    name: 'Stripe',
    description: '连接 Stripe，让智能体查收款/订阅/账单与文档（涉及真实资金，建议先用测试账户）。',
    transport: 'http',
    url: 'https://mcp.stripe.com',
    category: '业务',
    logo: 'stripe',
    homepage: 'https://docs.stripe.com/stripe-mcp',
    dataSharingNotice: '连接后可读取/操作你 Stripe 账户的支付与客户数据。涉及资金，务必先沙箱、写操作逐次确认。',
    authGuide: {
      oauthNote: '点「连接」跳到 Stripe 授权并选择可访问的账户/沙箱。自动化也可改用受限 Secret Key 走「访问令牌」方式。',
    },
  }),

  // ===== 协作 / 工单 =====
  oauthTemplate({
    id: 'atlassian',
    name: 'Atlassian（Jira / Confluence）',
    description: '连接 Atlassian Rovo，让智能体查/建 Jira issue、读 Confluence 页面、Bitbucket 等。',
    transport: 'http',
    url: 'https://mcp.atlassian.com/v2/mcp',
    category: '协作',
    logo: 'atlassian',
    homepage: 'https://www.atlassian.com/platform/remote-mcp-server',
    dataSharingNotice: '连接后，你 Atlassian 站点内有权限的项目/页面可被读取/写入；部分 Rovo 工具会消耗额度。',
    authGuide: {
      oauthNote: '点「连接」跳到 Atlassian 登录授权并选择站点。IP 白名单组织需从允许地址发起。',
    },
  }),

  // ===== 官方托管 remote MCP（2026-12-19 核实端点，融入 OpenHuman O3 连接器扩面）=====
  // 以下均为厂商官方 remote MCP server（Streamable HTTP + OAuth 动态注册），
  // 点「连接」即跳登录授权、无需手填密钥；对齐记忆同步的数据源扩面目标。
  oauthTemplate({
    id: 'slack',
    name: 'Slack',
    description: '连接 Slack，让智能体检索频道消息、读取画布（Canvas）、查成员资料并代发消息（OAuth，无需填 Token）。',
    transport: 'http',
    url: 'https://mcp.slack.com/mcp',
    category: '沟通',
    logo: 'slack',
    homepage: 'https://api.slack.com/mcp',
    dataSharingNotice: '连接后，你在该 Workspace 可见的频道/私信内容可被检索；发送消息等写操作需你确认。',
    authGuide: {
      oauthNote: '点「连接」跳到 Slack 登录并选择 Workspace 授权即可。',
    },
  }),
  oauthTemplate({
    id: 'asana',
    name: 'Asana',
    description: '连接 Asana，让智能体读取/创建任务与项目、查询进度，把任务上下文带进对话（官方 remote MCP）。',
    transport: 'http',
    url: 'https://mcp.asana.com/v2/mcp',
    category: '协作',
    logo: 'asana',
    homepage: 'https://asana.com/using-mcp',
    dataSharingNotice: '连接后，你 Asana 工作区内可见的任务/项目可被读写；写操作建议逐步确认。',
    authGuide: {
      oauthNote: '点「连接」跳到 Asana 授权页登录即可，无需手填 PAT。',
    },
  }),
  oauthTemplate({
    id: 'todoist',
    name: 'Todoist',
    description: '连接 Todoist，让智能体读取/创建任务、项目与日程，做个人待办编排（官方 ai.todoist.net MCP）。',
    transport: 'http',
    url: 'https://ai.todoist.net/mcp',
    category: '效率',
    logo: 'todoist',
    homepage: 'https://todoist.com/mcp',
    dataSharingNotice: '连接后，你的 Todoist 任务/项目可被读写；删除等不可逆操作需你确认。',
    authGuide: {
      oauthNote: '点「连接」跳到 Todoist 授权即可（官方 MCP 走 OAuth 动态注册）。',
    },
  }),
  oauthTemplate({
    id: 'mem0',
    name: 'Mem0（长期记忆）',
    description: '连接 Mem0 云托管长期记忆，给智能体加/搜/改/删跨会话记忆（官方 mcp.mem0.ai，可与言智本地记忆互补）。',
    transport: 'http',
    url: 'https://mcp.mem0.ai/mcp',
    category: '记忆',
    logo: 'mem0',
    homepage: 'https://docs.mem0.ai',
    dataSharingNotice: '连接后记忆内容存于 Mem0 云端；敏感信息请勿写入，或优先使用言智本机记忆。',
    authGuide: {
      oauthNote: '点「连接」跳到 Mem0 授权。与言智内置的本机记忆是互补关系，注意隐私边界。',
    },
  }),

  // ===== 需要用户自备专属端点的连接器（通用「自定义端点」引导，非一键） =====
  {
    id: 'zapier',
    name: 'Zapier',
    description: '连接 Zapier，一个入口把 8000+ 应用的动作交给智能体（发消息 / 建记录 / 排日程…）。需先在 Zapier 生成你的专属端点。',
    transport: 'http',
    url: 'https://mcp.zapier.com/api/v1/connect',
    auth: { mode: 'none', dynamicClientRegistration: false },
    category: '协作',
    logo: 'zapier',
    homepage: 'https://zapier.com/mcp',
    install: 'manual',
    urlEditable: true,
    dataSharingNotice: '你在 Zapier 启用的每个动作都会以你的身份执行；请只勾选必要 App/Action，敏感写操作逐次确认。',
    authGuide: {
      prepare: '在 Zapier 生成一个属于你的 MCP 端点 URL（已绑定你的账号授权与所选动作）。',
      whereUrl: 'https://mcp.zapier.com/',
      whereLabel: '打开 Zapier MCP · 生成专属端点',
      steps: [
        '登录 Zapier → 进入 MCP 设置，勾选要暴露给 AI 的 App 与动作（Action）。',
        '生成后会得到一个专属端点 URL（形如 https://mcp.zapier.com/api/mcp/s/你的ID/mcp）。',
        '把该 URL 粘贴到下方地址框（已预填通用 connect 地址，建议替换成你的专属地址）。',
      ],
    },
  },
];

export function findBuiltinMcpConnectorTemplate(id: string): BuiltinMcpConnectorTemplate | undefined {
  return BUILTIN_MCP_CONNECTOR_TEMPLATES.find((template) => template.id === id);
}

/** 安装交互推断：显式 install 优先；否则按 auth.mode 兜底，保证老模板不填也能渲染。 */
export function resolveInstallMode(template: BuiltinMcpConnectorTemplate): 'oauth' | 'token' | 'manual' {
  if (template.install) return template.install;
  return template.auth.mode === 'oauth2.1' ? 'oauth' : 'manual';
}
