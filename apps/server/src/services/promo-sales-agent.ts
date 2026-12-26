import { db } from '../db.js';
import { chatViaRow, type ChatViaRowMessage } from './llm-call.js';
import { loadModelRow } from './model-row.js';
import { modelPriorityOrderSql } from './model-ranking.js';
import {
  promoSupportAgentMeta,
  YANZHI_SALES_AGENT_NAME,
  YANZHI_SERVICE_AGENT_NAME,
  type PromoSupportAgentType,
} from '../builtin-promo-agents.js';
import { builtinPromoSkillDefaults } from '../builtin-promo-skills.js';

export type PromoIntentLevel = 'unknown' | 'low' | 'medium' | 'high';
export type PromoAgentType = PromoSupportAgentType;

export const PROMO_SALES_AGENT_NAME = YANZHI_SALES_AGENT_NAME;
export const PROMO_SERVICE_AGENT_NAME = YANZHI_SERVICE_AGENT_NAME;

export const PROMO_SALES_SYSTEM_PROMPT = promoSupportAgentMeta('sales').systemPrompt;
export const PROMO_SERVICE_SYSTEM_PROMPT = promoSupportAgentMeta('service').systemPrompt;

export const PROMO_SALES_FALLBACK_REPLY = '当前在线回复暂时不可用，这条需求已经记下来了。你可以继续补充场景、预算和上线时间，也可以发邮件到 yhfysun@gmail.com。';
export const PROMO_SERVICE_FALLBACK_REPLY = '当前在线回复暂时不可用，这条问题已经记下来了。请补充你使用的版本和看到的提示，我会按常见情况给你排查方向。';

export interface PromoSalesHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
  agentType?: PromoAgentType;
}

export interface PromoSalesAgentResult {
  content: string;
  model: string;
  tokens: number;
  fallback: boolean;
  summary: string;
  intentLevel: PromoIntentLevel;
  intentReason: string;
  nextAction: string;
  recommendedServices: string[];
}

/**
 * 对外只有一个咨询入口；每条新问题都在服务端自动选择更合适的智能体。
 * 规则只做快速、可解释的路由，具体回答仍由对应智能体结合上下文完成。
 */
export function routePromoSupportAgent(
  content: string,
  history: PromoSalesHistoryMessage[] = [],
): PromoAgentType {
  const text = String(content || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'service';

  const salesSignals: Array<[number, RegExp]> = [
    [5, /定制|报价|预算|价格|多少钱|采购|合同|合作|售前|销售|优惠|折扣|付款|发票/],
    [4, /怎么选|哪个版本|个人版.*企业版|企业版.*个人版|选型|上线时间|交付周期|工期/],
    [3, /skill|mcp|智能体工作流|工作流定制|接入.*(?:系统|平台)|内部系统|知识库/i],
    [2, /想了解.*(?:版|方案|能力|功能)|企业.*(?:想|需要)|团队.*(?:想|需要)|博主.*(?:想|需要)|公司.*(?:想|需要|部署)/],
  ];
  const serviceSignals: Array<[number, RegExp]> = [
    [5, /安装|登录|账号|密码|验证码|打不开|启动失败|报错|错误|异常|失败|离线|连接不上|不生效|崩溃|卡住|无法|不能用/],
    [4, /怎么设置|怎么配置|怎么用|找不到|看不到|权限|企业空间|windows|android/i],
    [3, /模型.*连接|接口.*连接|客户端|升级|更新|导出|同步/],
  ];
  const score = (signals: Array<[number, RegExp]>) =>
    signals.reduce((total, [weight, pattern]) => total + (pattern.test(text) ? weight : 0), 0);
  const salesScore = score(salesSignals);
  const serviceScore = score(serviceSignals);
  if (salesScore > serviceScore) return 'sales';
  if (serviceScore > salesScore) return 'service';

  const previous = [...history]
    .reverse()
    .find((item) => item.role === 'assistant' && item.agentType)?.agentType;
  if (/^(继续|然后|还有|这个|那个|怎么操作|可以吗|好的|嗯)/.test(text) && previous) return previous;
  if (/版本|定制|预算|方案|合作/.test(text)) return 'sales';
  return previous || 'service';
}

const STRUCTURED_OUTPUT_RULES = `## 输出格式
你必须只输出一个 JSON 对象，不要 Markdown 代码块、不要解释、不要输出 JSON 之外的文字：
{
  "reply": "发给访客的自然回复，2-5 句话，直接回答当前问题",
  "summary": "给后台的简洁中文总结，不超过 300 字",
  "intentLevel": "low | medium | high",
  "intentReason": "判断依据，简短明确",
  "nextAction": "给客服或销售人员的下一步建议",
  "recommendedServices": ["最多 6 项具体建议"]
}

## 分析与分级口径
- 销售对话：high=出现明确预算、报价、采购、合同、上线时间、联系方式或开始定制；medium=说明了真实场景并比较方案；low=一般了解。
- 客服对话：high=影响核心使用、数据/登录/生产受阻或明确要求人工；medium=有具体报错、配置或功能卡点；low=一般咨询。
- 证据不足时保守判断，不拔高等级。`;

function systemPromptFor(agentType: PromoAgentType): string {
  const meta = promoSupportAgentMeta(agentType);
  const skills = builtinPromoSkillDefaults.filter((skill) => meta.skillIds.includes(skill.id));
  const skillText = skills
    .map((skill) => `### ${skill.name}\n${skill.body}`)
    .join('\n\n');
  return `${meta.systemPrompt}\n\n${STRUCTURED_OUTPUT_RULES}\n\n## 已挂载 Skill\n${skillText}`;
}

function normalizeIntentLevel(value: unknown): PromoIntentLevel {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'high' || text === '高') return 'high';
  if (text === 'medium' || text === '中') return 'medium';
  if (text === 'low' || text === '低') return 'low';
  return 'unknown';
}

function compactText(value: unknown, max = 600): string {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function userTextOf(history: PromoSalesHistoryMessage[]): string {
  return history
    .filter((item) => item.role === 'user')
    .map((item) => item.content.trim())
    .filter(Boolean)
    .join('；');
}

function serviceFallbackAnalysis(
  history: PromoSalesHistoryMessage[],
): Omit<PromoSalesAgentResult, 'content' | 'model' | 'tokens' | 'fallback'> {
  const userText = userTextOf(history);
  const highPattern = /登录不了|无法登录|打不开|用不了|崩溃|数据丢|退款|付款|生产|马上|尽快|人工|紧急/;
  const mediumPattern = /安装|登录|模型|接口|windows.?客户端|客户端|权限|报错|失败|不生效|怎么|为什么|配置|连接|android|企业版|个人版/i;
  const intentLevel: PromoIntentLevel = highPattern.test(userText)
    ? 'high'
    : mediumPattern.test(userText)
      ? 'medium'
      : userText
        ? 'low'
        : 'unknown';
  const recommended: string[] = [];
  if (/安装|登录|账号|权限|企业空间/i.test(userText)) recommended.push('安装与账号权限排查');
  if (/模型|接口|api|连接/i.test(userText)) recommended.push('模型平台与接口检查');
  if (/客户端|本机|文件|命令|工作区/i.test(userText)) recommended.push('Windows 客户端与授权工作区');
  if (/报错|失败|不生效|打不开/i.test(userText)) recommended.push('错误日志与复现步骤');
  if (!recommended.length) recommended.push('问题定位');

  return {
    summary: userText ? `客服咨询：${compactText(userText, 300)}` : '访客刚打开客服咨询，尚未说明问题。',
    intentLevel,
    intentReason: highPattern.test(userText)
      ? '用户描述了影响使用或要求人工处理的问题。'
      : mediumPattern.test(userText)
        ? '用户给出了具体步骤或报错线索，仍需确认产品线和复现条件。'
        : userText
          ? '用户已开始描述咨询内容，但还缺少具体现场。'
          : '暂无足够信息判断跟进优先级。',
    nextAction: intentLevel === 'high'
      ? '优先确认影响范围和产品线，先给止损步骤，再安排人工跟进。'
      : intentLevel === 'medium'
        ? '确认版本、操作步骤和完整报错，先尝试复现与定位。'
        : '先确认使用的产品线和想完成的操作。',
    recommendedServices: recommended.slice(0, 6),
  };
}

function salesFallbackAnalysis(
  history: PromoSalesHistoryMessage[],
): Omit<PromoSalesAgentResult, 'content' | 'model' | 'tokens' | 'fallback'> {
  const userText = userTextOf(history);
  const highPattern = /报价|预算|合同|采购|马上|尽快|上线时间|加微信|邮箱|电话|联系我|开始定制|直接做|付款/;
  const mediumPattern = /定制|skill|技能|工具|mcp|智能体|工作流|部署|本地版|企业版|网络版|怎么接|怎么用|想了解|需要/i;
  const intentLevel: PromoIntentLevel = highPattern.test(userText)
    ? 'high'
    : mediumPattern.test(userText)
      ? 'medium'
      : userText
        ? 'low'
        : 'unknown';
  const recommended: string[] = [];
  if (/skill|技能/i.test(userText)) recommended.push('专属 Skill');
  if (/工具|自动化|批处理/i.test(userText)) recommended.push('自定义工具');
  if (/mcp|外部系统|接口/i.test(userText)) recommended.push('MCP 服务');
  if (/智能体|subagent|工作流|流程/i.test(userText)) recommended.push('智能体工作流');
  if (/版|部署|本地|企业|网络/i.test(userText)) recommended.push('版本与部署评估');
  if (!recommended.length) recommended.push('需求评估');

  return {
    summary: userText ? `访客当前需求：${compactText(userText, 300)}` : '访客刚打开销售咨询，尚未说明具体需求。',
    intentLevel,
    intentReason: highPattern.test(userText)
      ? '对话中出现明确的合作、预算、上线或联系信号。'
      : mediumPattern.test(userText)
        ? '对话已涉及具体产品或定制能力，但尚未给出预算或明确合作时间。'
        : userText
          ? '访客已开始说明情况，但合作意向信号还不充分。'
          : '暂无足够信息判断合作意向。',
    nextAction: intentLevel === 'high'
      ? '优先人工跟进，确认联系方式、预算、上线时间和交付边界。'
      : intentLevel === 'medium'
        ? '继续追问业务场景、现有流程、期望产出和上线时间。'
        : '先了解访客身份、当前流程和想解决的核心问题。',
    recommendedServices: recommended.slice(0, 6),
  };
}

function fallbackAnalysis(
  history: PromoSalesHistoryMessage[],
  agentType: PromoAgentType,
): Omit<PromoSalesAgentResult, 'content' | 'model' | 'tokens' | 'fallback'> {
  return agentType === 'service'
    ? serviceFallbackAnalysis(history)
    : salesFallbackAnalysis(history);
}

function tailoredFallbackContent(
  agentType: PromoAgentType,
  history: PromoSalesHistoryMessage[],
): string {
  const userMessages = history.filter((item) => item.role === 'user');
  const last = userMessages[userMessages.length - 1]?.content.trim() || '';
  if (!last) {
    return agentType === 'service' ? PROMO_SERVICE_FALLBACK_REPLY : PROMO_SALES_FALLBACK_REPLY;
  }
  if (agentType === 'service') {
    if (/安装|打不开|启动/i.test(last)) {
      return '在线模型暂时不可用，先给你三个排查方向：1）确认安装包与系统位数一致并允许安装完成；2）首次启动时先看是否停在系统安全提示或本地端口占用；3）把启动时的完整提示（删掉密码、API Key 等信息）发来，我再帮你缩小范围。';
    }
    if (/登录|企业空间|账号|权限/i.test(last)) {
      return '在线模型暂时不可用，先检查三处：1）企业编码是否与邀请一致；2）账号是否属于该企业、角色是否允许对应模块；3）如果是本地企业版，再确认后端与登录地址在同一实例。把脱敏后的提示发来即可继续定位。';
    }
    if (/客户端|离线|本机|工作区/i.test(last)) {
      return '在线模型暂时不可用，先检查 Windows 客户端是否已登录、当前账号是否绑定了这台设备，以及授权目录是否仍存在。客户端离线或路径越界时，任务会直接失败，不会回落到服务器执行。';
    }
    if (/模型|连接|接口|api/i.test(last)) {
      return '在线模型暂时不可用，先核对协议、API 地址、模型名和密钥是否有效，再测试连通性。不要把完整 API Key 发到聊天里；提供脱敏后的报错和状态码即可继续排查。';
    }
    return PROMO_SERVICE_FALLBACK_REPLY;
  }
  if (/报价|预算|合同|采购|上线|联系/i.test(last)) {
    return '在线模型暂时不可用，这条合作信息已经记下。为了后续给出准确判断，请补充：业务场景、准备接哪些系统、预算区间、希望上线时间，以及方便联系的邮箱或微信。敏感凭证不要发在聊天里。';
  }
  return PROMO_SALES_FALLBACK_REPLY;
}

export function parsePromoAgentOutput(
  raw: string,
  history: PromoSalesHistoryMessage[],
  agentType: PromoAgentType = 'sales',
): Omit<PromoSalesAgentResult, 'model' | 'tokens' | 'fallback'> {
  const fallback = fallbackAnalysis(history, agentType);
  let candidate = String(raw || '').trim();
  const fence = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidate = fence[1].trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start >= 0 && end > start) candidate = candidate.slice(start, end + 1);
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object') {
      const reply = String(parsed.reply ?? parsed.answer ?? '').trim().slice(0, 4000);
      if (!reply) throw new Error('reply 为空');
      const services = Array.isArray(parsed.recommendedServices)
        ? parsed.recommendedServices.map((item: unknown) => compactText(item, 60)).filter(Boolean).slice(0, 6)
        : fallback.recommendedServices;
      const intentLevel = normalizeIntentLevel(parsed.intentLevel ?? parsed.intent);
      return {
        content: reply,
        summary: compactText(parsed.summary, 600) || fallback.summary,
        intentLevel: intentLevel === 'unknown' ? fallback.intentLevel : intentLevel,
        intentReason: compactText(parsed.intentReason, 400) || fallback.intentReason,
        nextAction: compactText(parsed.nextAction, 400) || fallback.nextAction,
        recommendedServices: services,
      };
    }
  } catch {
    /* 模型没按 JSON 输出时继续降级 */
  }
  const rawText = String(raw || '').trim().slice(0, 4000);
  const looksLikeJson = rawText.startsWith('{') || rawText.startsWith('[');
  return {
    content: rawText && !looksLikeJson
      ? rawText
      : agentType === 'service'
        ? PROMO_SERVICE_FALLBACK_REPLY
        : PROMO_SALES_FALLBACK_REPLY,
    ...fallback,
  };
}

/** 兼容旧调用：默认按销售智能体解析。 */
export function parsePromoSalesAgentOutput(
  raw: string,
  history: PromoSalesHistoryMessage[],
): Omit<PromoSalesAgentResult, 'model' | 'tokens' | 'fallback'> {
  return parsePromoAgentOutput(raw, history, 'sales');
}

function modelCandidates(agentType: PromoAgentType) {
  const envName = agentType === 'service'
    ? 'YZ_PROMO_SERVICE_USER_ID'
    : 'YZ_PROMO_SALES_USER_ID';
  const preferredUserId = String(process.env[envName] || '').trim();
  if (preferredUserId) {
    const row = loadModelRow(preferredUserId);
    if (row && modelRowUsable(row)) return [{ userId: preferredUserId, row }];
  }
  const rows = db.prepare(
    `SELECT m.user_id, m.platform_id, m.id AS model_id
     FROM model m
     JOIN platform p ON p.id = m.platform_id
     JOIN user u ON u.id = m.user_id
     WHERE u.platform_role = 'super_admin'
       AND m.enabled = 1 AND m.visible = 1 AND m.type = 'llm'
       AND p.llm_enabled = 1
     ORDER BY ${modelPriorityOrderSql('m')}, CASE WHEN m.is_default = 1 THEN 0 ELSE 1 END, m.created_at DESC
     LIMIT 6`,
  ).all() as Array<{ user_id: string; platform_id: string; model_id: string }>;
  const seenPlatforms = new Set<string>();
  return rows
    .map((row) => ({
      platformId: row.platform_id,
      userId: row.user_id,
      row: loadModelRow(row.user_id, row.platform_id, row.model_id),
    }))
    .filter((item): item is {
      platformId: string;
      userId: string;
      row: NonNullable<ReturnType<typeof loadModelRow>>;
    } => {
      if (!item.row || !modelRowUsable(item.row)) return false;
      if (seenPlatforms.has(item.platformId)) return false;
      seenPlatforms.add(item.platformId);
      return true;
    })
    .slice(0, 3);
}

function modelRowUsable(row: NonNullable<ReturnType<typeof loadModelRow>>): boolean {
  const apiUrl = String(row.api_url || '').trim();
  if (!apiUrl) return false;
  const localEndpoint = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(apiUrl);
  if (localEndpoint) return true;
  return !!String(row.api_key_enc || '').trim();
}

function withAttemptTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`在线模型 ${ms}ms 未返回`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

export async function generatePromoAgentReply(
  agentType: PromoAgentType,
  history: PromoSalesHistoryMessage[],
): Promise<PromoSalesAgentResult> {
  const messages: ChatViaRowMessage[] = [
    { role: 'system', content: systemPromptFor(agentType) },
    ...history.slice(-16).map((item) => ({ role: item.role, content: item.content })),
  ];
  const candidates = modelCandidates(agentType);
  const totalBudgetMs = 24_000;
  const startedAt = Date.now();
  let lastError = '';
  for (const candidate of candidates) {
    const remaining = totalBudgetMs - (Date.now() - startedAt);
    if (remaining < 600) break;
    const controller = new AbortController();
    const attemptBudget = Math.min(18_000, remaining);
    const timer = setTimeout(() => controller.abort(), attemptBudget);
    try {
      const result = await withAttemptTimeout(
        chatViaRow(candidate.row, messages, {
          maxTokens: 900,
          signal: controller.signal,
        }),
        attemptBudget,
      );
      const parsed = parsePromoAgentOutput(result.content, history, agentType);
      return {
        ...parsed,
        model: String(candidate.row.model_id || ''),
        tokens: Number(result.tokens || 0),
        fallback: false,
      };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    } finally {
      clearTimeout(timer);
    }
  }
  if (lastError) {
    console.warn(`[promo-${agentType}] 在线模型调用失败，使用兜底回复:`, lastError.slice(0, 300));
  }
  return {
    content: tailoredFallbackContent(agentType, history),
    model: 'fallback',
    tokens: 0,
    fallback: true,
    ...fallbackAnalysis(history, agentType),
  };
}

export async function generatePromoSalesReply(
  history: PromoSalesHistoryMessage[],
): Promise<PromoSalesAgentResult> {
  return generatePromoAgentReply('sales', history);
}
