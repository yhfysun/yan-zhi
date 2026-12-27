/**
 * 凭证保管箱 agent 工具（2026-12-27）。
 *
 * 范式同办公工具：BuiltInTool + registry.register + setVaultToolUser 注入当前用户。
 * 「用而不见」：模型只能拿到凭证句柄（id/名称/类型），密钥由后端解密注入请求头，
 * 响应与工具结果里永不出现明文。
 */
import type { BuiltInTool, ToolRegistry } from '@yan-zhi/core';
import {
  listVaultCredentials, useVaultCredential, deleteVaultCredential,
} from './credential-vault.js';
import { fetchOutboundPinned } from './ssrf-guard.js';

let currentUserId = '';
export function setVaultToolUser(userId: string): void { currentUserId = userId || ''; }

function needUser(): string { return currentUserId || ''; }
function toolOk(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], isError: false };
}
function toolError(message: string) {
  return { content: [{ type: 'text' as const, text: message }], isError: true };
}

class VaultListTool implements BuiltInTool {
  name = 'vault_list';
  description = '列出用户凭证保管箱里的凭证句柄（id / 名称 / 类型 / 注入元数据），不返回任何明文密钥。适用：需要知道有哪些可用凭证时。';
  inputSchema = { type: 'object', properties: {}, required: [] };
  async execute() {
    const uid = needUser();
    if (!uid) return toolError('当前会话没有用户态');
    const items = listVaultCredentials(uid).map((c) => ({ id: c.id, name: c.name, kind: c.kind, meta: c.meta }));
    return toolOk({ count: items.length, items });
  }
}

class VaultRequestTool implements BuiltInTool {
  name = 'vault_request';
  description = '用保管箱里的凭证句柄（credentialId）发起一次受 SSRF 防护的 HTTP 请求：密钥由后端解密并注入 Authorization 头，模型与工具结果永远看不到明文。仅允许 http/https 且端口 80/443 的公网地址。';
  inputSchema = {
    type: 'object',
    properties: {
      credentialId: { type: 'string', description: '凭证句柄 id（来自 vault_list）' },
      url: { type: 'string', description: '目标 http/https URL（仅 80/443 公网地址）' },
      method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], description: 'HTTP 方法，默认 GET' },
      headers: { type: 'object', description: '额外请求头（可选，键值均为字符串）' },
      body: { type: 'string', description: '请求体（可选）' },
    },
    required: ['credentialId', 'url'],
  };
  async execute(args: Record<string, unknown>) {
    const uid = needUser();
    if (!uid) return toolError('当前会话没有用户态');
    const credentialId = String(args.credentialId || '').trim();
    const url = String(args.url || '').trim();
    if (!credentialId || !url) return toolError('缺少 credentialId 或 url');
    const method = String(args.method || 'GET').toUpperCase();
    const extra = args.headers && typeof args.headers === 'object' && !Array.isArray(args.headers)
      ? args.headers as Record<string, unknown>
      : {};
    try {
      const result = await useVaultCredential(uid, credentialId, async (secret, meta) => {
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(extra)) {
          if (typeof v === 'string' && k) headers[k] = v;
        }
        const headerName = typeof meta.meta.headerName === 'string' && meta.meta.headerName.trim()
          ? meta.meta.headerName.trim()
          : 'Authorization';
        const prefix = typeof meta.meta.headerPrefix === 'string' ? meta.meta.headerPrefix : 'Bearer ';
        headers[headerName] = `${prefix}${secret}`;
        const res = await fetchOutboundPinned(url, {
          method,
          headers,
          body: typeof args.body === 'string' ? args.body : undefined,
        });
        const text = (await res.text()).slice(0, 4000);
        return { status: res.status, ok: res.ok, body: text };
      }, { target: url });
      return toolOk(result);
    } catch (e) {
      return toolError(e instanceof Error ? e.message : String(e));
    }
  }
}

class VaultForgetTool implements BuiltInTool {
  name = 'vault_forget';
  description = '删除（忘掉）保管箱里的一个凭证（不可逆）。须用户明确同意后传 confirm=true。';
  inputSchema = {
    type: 'object',
    properties: {
      credentialId: { type: 'string', description: '凭证句柄 id' },
      confirm: { type: 'boolean', description: '用户已明确同意删除，必须为 true' },
    },
    required: ['credentialId', 'confirm'],
  };
  async execute(args: Record<string, unknown>) {
    const uid = needUser();
    if (!uid) return toolError('当前会话没有用户态');
    if (args.confirm !== true) return toolError('删除凭证不可逆，必须用户明确同意后传 confirm=true。');
    const ok = deleteVaultCredential(uid, String(args.credentialId || ''));
    return ok ? toolOk({ forgotten: true }) : toolError('凭证不存在');
  }
}

const TOOLS: BuiltInTool[] = [new VaultListTool(), new VaultRequestTool(), new VaultForgetTool()];
export const VAULT_TOOL_NAMES = TOOLS.map((t) => t.name);

export function registerVaultTools(registry: ToolRegistry): void {
  for (const t of TOOLS) registry.register(t);
}
