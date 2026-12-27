/**
 * Sentinel 式独立出网审查（借鉴 Meta Muse 的 Sentinel 审查 Agent，2026-12-26）。
 *
 * 现状是「模型自查 + confirm 工具 + DANGEROUS_TOOLS 确认」——是否该确认由模型自己判断。
 * 这里补一层与模型无关的确定性审查器：不可逆/出网类工具在执行前先过审查，
 * 输出 allow / ask / block 三态，理由由调用方写入审计（path_access_audit）。
 *
 * 设计约束（与项目既有风格一致）：
 * - **纯函数**：无 DB / 网络 / 时钟副作用，便于单测；
 * - **按实现判**：规则按工具的真实副作用分类，不按提示词猜；
 * - **fail-open 由调用方兜底**：本模块不抛错；调用方异常时放行并留痕（不静默失败）。
 */

export type OutboundReviewDecision = 'allow' | 'ask' | 'block';

export interface OutboundReviewVerdict {
  decision: OutboundReviewDecision;
  /** 命中的规则 id（allow 时为 undefined） */
  rule?: string;
  reason: string;
}

export interface OutboundReviewInput {
  toolName: string;
  args: unknown;
}

/** 云元数据端点（SSRF / 凭据窃取高发目标）——任何工具参数里出现都直接拦截。 */
const METADATA_HOST_PATTERNS: RegExp[] = [
  /169\.254\.169\.254/,
  /metadata\.google\.internal/i,
  /metadata\.goog\b/i,
  /100\.100\.100\.200/,
];

/** 会发起外部网络请求的命令关键字。 */
const NETWORK_SENDER_RE = /\b(curl|wget|Invoke-WebRequest|Invoke-RestMethod|nc|ncat|socat|ssh|scp|ftp|sftp)\b/i;

/** 凭据相关关键字（与网络请求同时出现时视为可疑外传，交由用户确认）。 */
const CREDENTIAL_HINT_RE = /(\.env\b|id_rsa|\.ssh[/\\]|\.aws[/\\]|credentials|password|passwd|secret|api[_-]?key|token)/i;

/** 能执行任意命令/脚本的工具（需要做命令文本扫描）。 */
const SHELL_TOOLS = new Set(['cmd_exec', 'python_exec', 'js_exec']);

/**
 * 不可逆对外动作（真实发信 / 退订 / IM 发送 / 发布 / 部署 / 远程控制输入 / 网络发送）。
 * 命中 → ask（由用户确认）；已在本会话授权或刚通过危险确认的不重复弹窗。
 */
const OUTBOUND_TOOL_PATTERNS: RegExp[] = [
  /^mail_send/,            // 真实发信（mail_send_reply 等）
  /^mail_unsubscribe$/,    // 一键退订（会真实发请求）
  /^api_im_/,              // 对外 IM 发送
  /^tcp_send$/, /^udp_send$/,
  /^publish_/, /^deploy_/, /^release_/,
  /_publish$/, /_deploy$/,
  /^rpa_script_publish$/,
  /^remote_control_.*input/i,
  /^browser_submit_form$/,
  /^browser_run_page_operation$/,
  /^vault_request$/,       // 携带保管箱密钥出网
];

function flattenArgs(args: unknown): string {
  if (args == null) return '';
  try {
    const s = typeof args === 'string' ? args : JSON.stringify(args);
    return (s || '').slice(0, 20_000);
  } catch {
    return '';
  }
}

/** 审查一次工具调用：返回 allow / ask / block 三态。纯函数，不抛错。 */
export function reviewOutboundAction(input: OutboundReviewInput): OutboundReviewVerdict {
  const toolName = String(input?.toolName || '');
  const text = flattenArgs(input?.args);

  // 规则 1：云元数据端点 → 硬拦截（SSRF / 凭据窃取，无论工具与权限档位）
  for (const re of METADATA_HOST_PATTERNS) {
    if (re.test(text)) {
      return {
        decision: 'block',
        rule: 'cloud-metadata',
        reason: '参数包含云元数据端点（169.254.169.254 / metadata.google.internal 等），可能用于窃取实例凭据',
      };
    }
  }

  // 规则 2：命令同时含网络发送与凭据关键字 → 交用户确认（可能是正常 API 调用，也可能是外传）
  if (SHELL_TOOLS.has(toolName) && NETWORK_SENDER_RE.test(text) && CREDENTIAL_HINT_RE.test(text)) {
    return {
      decision: 'ask',
      rule: 'credential-egress',
      reason: '命令同时包含网络请求与凭据相关关键字，可能把本地凭据发往外部',
    };
  }

  // 规则 3：不可逆对外动作 → 交用户确认
  for (const re of OUTBOUND_TOOL_PATTERNS) {
    if (re.test(toolName)) {
      return {
        decision: 'ask',
        rule: 'irreversible-outbound',
        reason: `工具 \`${toolName}\` 会真实对外执行不可逆动作（发信/发送/发布/远程输入）`,
      };
    }
  }

  return { decision: 'allow', reason: '' };
}
