/**
 * 社区 MCP 配置导入（2026-12-26，P0-3 接社区技能/连接器生态）。
 *
 * 兼容社区目录（awesome-mcp-servers / Claude Desktop / Cursor 等）通用的 `mcpServers` JSON：
 *   { "mcpServers": { "名字": { "command": "npx", "args": [...], "env": {...} } } }
 * 以及远程形态 `{ "url": "https://...", "headers": {...} }`。
 *
 * 纯函数解析 + 校验，便于单测；落库与网络连接由路由负责。
 * 权限分级不在这里另造：导入后的工具名带 `mcp_` 前缀，已由既有
 * `classifyToolAction`（UNCONTROLLABLE_PREFIXES）归为写类，只读会话需用户授权，统一走既有闸门。
 */

export type CommunityMcpTransport = 'stdio' | 'sse' | 'http';

export interface NormalizedCommunityMcpServer {
  name: string;
  transport: CommunityMcpTransport;
  command?: string;
  args: string[];
  env: Record<string, string>;
  url?: string;
  headers: Record<string, string>;
}

export interface CommunityImportError {
  name: string;
  error: string;
}

export interface CommunityImportResult {
  servers: NormalizedCommunityMcpServer[];
  errors: CommunityImportError[];
}

const MAX_SERVERS = 20;

function normalizeTransport(raw: unknown, hasCommand: boolean, hasUrl: boolean): CommunityMcpTransport | null {
  const t = String(raw || '').trim().toLowerCase();
  if (t === 'stdio' || t === 'command') return 'stdio';
  if (t === 'sse') return 'sse';
  if (t === 'http' || t === 'streamable-http' || t === 'streamablehttp' || t === 'streamable_http') return 'http';
  if (t) return null;
  if (hasCommand) return 'stdio';
  if (hasUrl) return 'http';
  return null;
}

function toStringRecord(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'string') out[k] = val;
    else if (typeof val === 'number' || typeof val === 'boolean') out[k] = String(val);
  }
  return out;
}

function toStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => x != null).map((x) => String(x));
}

/**
 * 解析社区 MCP 配置。支持：
 * 1) 标准包裹形态 `{ mcpServers: { name: cfg } }`；
 * 2) 单个服务对象 `{ name, command/url, ... }`；
 * 3) 名称→配置的扁平映射 `{ name: { command/url, ... } }`。
 */
export function parseCommunityMcpConfig(input: unknown): CommunityImportResult {
  const errors: CommunityImportError[] = [];
  const servers: NormalizedCommunityMcpServer[] = [];

  let parsed: unknown = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch (e: any) {
      return { servers: [], errors: [{ name: '(配置)', error: `不是合法的 JSON：${e?.message || e}` }] };
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { servers: [], errors: [{ name: '(配置)', error: '配置必须是一个 JSON 对象' }] };
  }

  const obj = parsed as Record<string, unknown>;
  let entries: Array<[string, unknown]>;
  if (obj.mcpServers && typeof obj.mcpServers === 'object' && !Array.isArray(obj.mcpServers)) {
    entries = Object.entries(obj.mcpServers as Record<string, unknown>);
  } else if (typeof obj.name === 'string' && (obj.command || obj.url)) {
    entries = [[obj.name, obj]];
  } else {
    entries = Object.entries(obj);
  }

  if (entries.length === 0) {
    return { servers: [], errors: [{ name: '(配置)', error: '没有找到任何 MCP 服务配置' }] };
  }
  if (entries.length > MAX_SERVERS) {
    errors.push({ name: '(配置)', error: `一次最多导入 ${MAX_SERVERS} 个服务，多余的已忽略` });
  }

  for (const [rawName, rawCfg] of entries.slice(0, MAX_SERVERS)) {
    const name = String(rawName || '').trim();
    if (!name) {
      errors.push({ name: '(未命名)', error: '缺少服务名称' });
      continue;
    }
    if (!rawCfg || typeof rawCfg !== 'object' || Array.isArray(rawCfg)) {
      errors.push({ name, error: '服务配置必须是对象' });
      continue;
    }
    const cfg = rawCfg as Record<string, unknown>;
    const command = typeof cfg.command === 'string' ? cfg.command.trim() : '';
    const url = typeof cfg.url === 'string' ? cfg.url.trim() : '';
    const transport = normalizeTransport(cfg.transport ?? cfg.type, !!command, !!url);
    if (!transport) {
      errors.push({ name, error: '无法判断传输方式（需要 command 或 url，或显式 transport/type）' });
      continue;
    }
    if (transport === 'stdio' && !command) {
      errors.push({ name, error: 'stdio 服务缺少 command' });
      continue;
    }
    if (transport !== 'stdio' && !url) {
      errors.push({ name, error: `${transport} 服务缺少 url` });
      continue;
    }
    if (transport !== 'stdio' && !/^https?:\/\//i.test(url)) {
      errors.push({ name, error: 'url 必须以 http:// 或 https:// 开头' });
      continue;
    }
    servers.push({
      name,
      transport,
      ...(command ? { command } : {}),
      args: toStringArray(cfg.args),
      env: toStringRecord(cfg.env),
      ...(url ? { url } : {}),
      headers: toStringRecord(cfg.headers),
    });
  }

  return { servers, errors };
}
