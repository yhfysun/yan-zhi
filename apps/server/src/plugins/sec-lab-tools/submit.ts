// SRC / 漏洞平台提交闭环（sec-lab P2，2026-12-19）。
//
// ★ 现实约束（必须诚实）：补天 / 漏洞盒子 / CNVD **不对个人白帽开放提交 API**
//   （它们的 API 是面向入驻企业做漏洞同步的）。因此这里的"提交"分两型：
//   - 国际平台 HackerOne：**有官方提交 API**（POST /v1/hackers/reports），可直接推；
//   - 国内平台（补天/漏洞盒子/CNVD/通用 SRC）：**agent 生成合规报告草稿 + 深链 + 一键复制**，
//     最后"点提交"这个不可逆动作留给人 —— 与本项目"人只在不可逆动作确认一次"的形态一致。
// ★ 报告草稿**强制脱敏**：复用 redact.maskSecrets，隐私（手机号/身份证/token）不留原文。
// ★ 失败归因同 mapping.ts：HackerOne 401/403/400（自定义必填字段）分开说清。
import type { Finding, ToolOutput } from '../sec-lab-types.js';
import { maskSecrets } from './scan/redact.js';
import { MappingCallError, type HttpDeps } from './mapping.js';

export interface StoredSrcFinding {
  id: string; title: string; severity: string; target?: string; tool?: string;
  detail?: string; evidence?: string; remediation?: string; status?: string;
}

export interface SrcPlatformMeta {
  id: string;
  label: string;
  /** 是否支持直接 API 提交 */
  hasApi: boolean;
  /** 提交页深链（无 API 时把用户送到这里人工提交） */
  submitUrl: string;
  /** 该平台的提交要点/避坑（用于草稿尾部提示，也是给用户的引导） */
  notes: string[];
}

export const SRC_PLATFORMS: Record<string, SrcPlatformMeta> = {
  butian: {
    id: 'butian', label: '补天漏洞响应平台', hasApi: false,
    submitUrl: 'https://www.butian.net/',
    notes: [
      '先注册并实名认证为白帽子；公益 SRC 门槛低适合起步，专属 SRC 需满足综合评估条件',
      '通用型漏洞（组件/框架）提交必须写明 CVE、组件版本、全网通用 PoC；事件型（业务逻辑）侧重业务危害',
      '同一漏洞模式多子域复现：先提最严重的一条，确认后再补充，不要一次性批量提交',
      'PoC 点到为止，不附可直接利用的攻击脚本；截图里手机号/身份证/订单号一律打码',
      '审核要求补充信息尽快回复，否则可能被关闭',
    ],
  },
  vulbox: {
    id: 'vulbox', label: '漏洞盒子', hasApi: false,
    submitUrl: 'https://www.vulbox.com/',
    notes: [
      '注册白帽子并按平台《漏洞提交须知》选择漏洞分类与危害等级',
      '报告写清定位、复现步骤、影响范围、修复建议',
      '隐私数据打码；配合厂商复测',
    ],
  },
  cnvd: {
    id: 'cnvd', label: 'CNVD（国家信息安全漏洞共享平台）', hasApi: false,
    submitUrl: 'https://www.cnvd.org.cn/',
    notes: [
      '前台注册（个人实名 / 单位）后走"漏洞提交"；高质量漏洞可获 CNVD 编号与证书',
      '通用漏洞须提供可复现 PoC、影响版本区间、厂商/产品名；禁止提供完整自动化攻击工具',
      '原创/事件型漏洞走对应通道；处置时限与定级由 CNVD 审核专家确定',
    ],
  },
  generic: {
    id: 'generic', label: '通用 SRC / 企业漏洞平台', hasApi: false,
    submitUrl: '',
    notes: [
      '进入目标企业官网底部"安全响应/Security"入口或其 SRC 页提交',
      '按该平台模板填写：标题 / 类型 / 危害等级 / 影响版本 / 复现步骤 / POC / 影响 / 修复建议 / 附件',
    ],
  },
  hackerone: {
    id: 'hackerone', label: 'HackerOne（支持 API 提交）', hasApi: true,
    submitUrl: 'https://hackerone.com/',
    notes: [
      '需在账号设置创建 API Token（identifier + token）；提交需目标 program 的 Report Management 权限',
      '若目标 program 配置了"必填自定义字段"，API 提交会 400，需到网页端补填',
    ],
  },
};

// ---------- 报告草稿生成（纯函数，可单测） ----------

export interface DraftOptions {
  platform: string;
  /** 提交者署名（选填，写进正文） */
  reporter?: string;
  /** 额外补充的复现细节 / 业务影响（模型可填，覆盖 finding 里不够的部分） */
  extraSteps?: string[];
  extraImpact?: string;
  /** 通用型漏洞的 CVE / 组件版本（补天"通用型"要求） */
  cve?: string;
  componentVersion?: string;
}

const SEV_CN: Record<string, string> = { critical: '严重', high: '高危', medium: '中危', low: '低危', info: '信息' };

/** 自评危害等级依据：把 severity + 是否有证据映射成一句话 */
function levelRationale(f: StoredSrcFinding): string {
  const base = SEV_CN[f.severity] || f.severity;
  return `${base}（依据：${f.evidence ? '有可复现证据' : '描述性判断，待补证据'}${/越权|注入|上传|命令|代码执行|rce|反序列化/i.test(`${f.title} ${f.detail}`) ? '，可致敏感数据泄露/执行' : ''}）`;
}

/** 生成符合 SRC 审核模板的 Markdown 草稿（全程脱敏）。 */
export function buildSrcDraft(f: StoredSrcFinding, o: DraftOptions): string {
  const meta = SRC_PLATFORMS[o.platform] || SRC_PLATFORMS.generic;
  const L: string[] = [];
  L.push(`# 漏洞报告：${maskSecrets(f.title)}`);
  L.push('');
  L.push('## 一、基本信息');
  L.push(`- 目标：${maskSecrets(f.target || '(未填)')}`);
  L.push(`- 漏洞类型：${(f.tool || 'web').toString()}`);
  L.push(`- 危害等级（自评）：${levelRationale(f)}`);
  if (o.cve || o.componentVersion) {
    L.push(`- 通用组件：${maskSecrets([o.cve, o.componentVersion && `版本 ${o.componentVersion}`].filter(Boolean).join(' '))}`);
  }
  if (o.reporter) L.push(`- 提交者：${maskSecrets(o.reporter)}`);
  L.push('');

  L.push('## 二、漏洞描述');
  L.push(maskSecrets((f.detail || '').trim() || '(请补充漏洞原理与触发条件)'));
  L.push('');

  L.push('## 三、复现步骤');
  const steps = [
    ...(o.extraSteps || []),
    ...(f.evidence ? [`关键证据（请求/响应）：\n${maskSecrets(f.evidence).slice(0, 1200)}`] : []),
  ];
  if (!steps.length) steps.push('(请补充带参数/账号的最小复现步骤，含请求包与响应片段)');
  steps.forEach((s, i) => L.push(`${i + 1}. ${s}`));
  L.push('');

  L.push('## 四、影响分析');
  L.push(maskSecrets(o.extraImpact || '证明可读/可触发一条即止，未做超范围操作（不拖库、不写马、不横向）。实际业务影响请按资产重要性评估。'));
  L.push('');

  L.push('## 五、修复建议');
  L.push(maskSecrets(f.remediation || '(给到代码/配置层面的具体修复动作)'));
  L.push('');

  L.push('## 六、合规声明');
  L.push('- 本漏洞在授权范围内测试发现，测试过程遵守最小影响原则；遵循负责任披露。');
  L.push('- 已遵守《网络产品安全漏洞收集平台自律公约》：仅提交授权范围内成果，隐私数据已打码，不批量滥用。');
  L.push('');

  L.push(`> 提交去向：${meta.label} ${meta.submitUrl ? meta.submitUrl : '（目标企业 SRC 页）'}`);
  return L.join('\n');
}

/** 把平台提交要点拼成给用户的"下一步"清单（草稿之外的引导） */
export function srcSubmitChecklist(platform: string): string[] {
  return (SRC_PLATFORMS[platform] || SRC_PLATFORMS.generic).notes;
}

// ---------- 工具入口：草稿（无 API 平台走这里） ----------

export function runSrcDraft(f: StoredSrcFinding | null, o: DraftOptions): ToolOutput {
  const meta = SRC_PLATFORMS[o.platform] || SRC_PLATFORMS.generic;
  if (!f) {
    return {
      tool: 'src_draft', target: '', risk: 'passive',
      summary: `未找到该发现项，无法生成提交草稿。先用 /findings 或 intel/扫描产出确认要提交的条目，再 /submit-prep <id>。`,
      findings: [{ title: '发现项不存在', severity: 'info', detail: 'src_draft 需要一条已记录（建议已 verified）的 finding id。' }],
    };
  }
  const draft = buildSrcDraft(f, o);
  const checklist = srcSubmitChecklist(o.platform);
  // 结构化字段映射：供委派 pageAgent 用 browser_fill_form 预填提交表单（"提交"仍由人点）
  const prefill = {
    title: maskSecrets(f.title),
    target: maskSecrets(f.target || ''),
    severity: f.severity,
    type: f.tool || 'web',
    description: maskSecrets((f.detail || '').slice(0, 1500)),
    steps: maskSecrets((f.evidence || '').slice(0, 1500)),
    impact: maskSecrets(o.extraImpact || '见复现证据；未做超范围操作'),
    fix: maskSecrets(f.remediation || ''),
    ...(o.cve ? { cve: o.cve } : {}),
  };
  return {
    tool: 'src_draft', target: f.target || '', risk: 'passive',
    summary: `已按「${meta.label}」模板生成合规提交草稿（已脱敏）。\n`
      + `下一步：${meta.hasApi ? '该平台可用 /submit-to 直推（需配置 Token 与人工确认）' : `到 ${meta.submitUrl} 人工粘贴提交（可让智能体用浏览器预填表单，提交那一下仍由人点）`}。\n`
      + `平台要点：${checklist[0] || ''}`,
    findings: [
      { title: `${meta.label} 提交清单`, severity: 'info', detail: checklist.map((c, i) => `${i + 1}. ${c}`).join('\n') },
      ...(meta.hasApi ? [] : [{ title: '人工提交入口', severity: 'info' as const, detail: meta.submitUrl, remediation: '复制下方草稿到平台提交页粘贴；或由智能体用 prefill 预填后人工点提交' }]),
    ],
    raw: { draft, platform: o.platform, submitUrl: meta.submitUrl, checklist, findingId: f.id, prefill },
  };
}

// ---------- 工具入口：HackerOne API 直推 ----------

export interface HackerOneCreds { identifier: string; token: string }
export interface H1SubmitPayload {
  team_handle: string;
  title: string;
  vulnerability_information: string;
  impact: string;
  severity_rating: 'none' | 'low' | 'medium' | 'high' | 'critical';
}

export function buildH1Payload(f: StoredSrcFinding, o: DraftOptions, sevMap: Record<string, H1SubmitPayload['severity_rating']> = {}): H1SubmitPayload {
  const rating = (sevMap[f.severity] || ({ critical: 'critical', high: 'high', medium: 'medium', low: 'low' } as Record<string, H1SubmitPayload['severity_rating']>)[f.severity] || 'none');
  return {
    team_handle: (o as any).team || '',
    title: maskSecrets(f.title),
    vulnerability_information: buildSrcDraft(f, { ...o, platform: 'hackerone' }),
    impact: maskSecrets((o.extraImpact || '见复现步骤中的证据。').slice(0, 2000)),
    severity_rating: rating as H1SubmitPayload['severity_rating'],
  };
}

/**
 * 提交到 HackerOne。调用方**必须已在人工闸门后**（src_submit 属 HUMAN_ONLY，模型不能自主推）。
 * 401/403（Token/权限）、400（必填自定义字段）分开归因。
 */
export async function submitToHackerOne(
  creds: HackerOneCreds, payload: H1SubmitPayload, deps: HttpDeps = {},
): Promise<ToolOutput> {
  if (!creds?.identifier || !creds?.token) {
    return {
      tool: 'src_submit', target: payload.team_handle, risk: 'passive',
      summary: 'HackerOne 未配置 API Token，无法直推。',
      findings: [{ title: '未配置 HackerOne Token', severity: 'info', detail: '到账号设置 https://hackerone.com/settings/api_token 创建 API Token（identifier + token），到「情报源与提交平台」面板填入。' }],
    };
  }
  if (!payload.team_handle) {
    return { tool: 'src_submit', target: '', risk: 'passive', summary: '缺少目标 program 的 team_handle（如 airbnb）。', findings: [{ title: '参数缺失', severity: 'info', detail: '/submit-to <findingId> --platform=hackerone --team=<handle>' }] };
  }
  const fetchImpl = deps.fetch || fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? 20_000);
  try {
    const res = await fetchImpl('https://api.hackerone.com/v1/hackers/reports', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: 'Basic ' + Buffer.from(`${creds.identifier}:${creds.token}`, 'utf8').toString('base64'),
      },
      body: JSON.stringify({ data: { type: 'report', attributes: payload } }),
      signal: ctl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new MappingCallError(res.status, text.slice(0, 300));
    let id = '';
    let url = '';
    try {
      const j = JSON.parse(text);
      id = j?.data?.id || '';
      url = id ? `https://hackerone.com/reports/${id}` : '';
    } catch { /* 提交已成功但解析失败不阻断 */ }
    return {
      tool: 'src_submit', target: payload.team_handle, risk: 'passive',
      summary: `已提交到 HackerOne${id ? `（report ${id}）` : ''}。${url}`,
      findings: [{ title: 'HackerOne 提交成功', severity: 'info', detail: url || `report id ${id}`, remediation: '配合平台复测；补充信息在 HackerOne 会话里回复' }],
      raw: { reportId: id, url },
    };
  } catch (e) {
    if (e instanceof MappingCallError) {
      const note = e.status === 401 || e.status === 403
        ? `鉴权失败（${e.status}）：核对 API Token，并确认该账号对 program「${payload.team_handle}」有 Report Management 权限`
        : e.status === 400
          ? '平台返回 400：常见是该 program 配置了"必填自定义字段"（API 暂不支持带自定义字段），请到 HackerOne 网页端补填或改用草稿人工提交'
          : e.status === 429 ? '限流：稍后重试'
            : `提交失败（HTTP ${e.status}）`;
      return { tool: 'src_submit', target: payload.team_handle, risk: 'passive', summary: `HackerOne ${note}`, findings: [{ title: 'HackerOne 提交失败', severity: 'medium', detail: [note, String(e.body || '').replace(/<[^>]*>/g, '').slice(0, 200)].filter(Boolean).join('\n') }] };
    }
    const aborted = (e as Error)?.name === 'AbortError';
    return { tool: 'src_submit', target: payload.team_handle, risk: 'passive', summary: `HackerOne 请求${aborted ? '超时' : '失败'}：${(e as Error).message}`, findings: [{ title: '提交未完成', severity: 'medium', detail: '可在 HackerOne 网页端人工提交下方草稿' }] };
  } finally {
    clearTimeout(timer);
  }
}

/** 供无 API 平台回退：返回草稿 + 深链的 finding（复用 runSrcDraft 的 raw.draft） */
export function draftFinding(f: Finding): string {
  return maskSecrets(`${f.title}\n${f.detail || ''}`);
}
