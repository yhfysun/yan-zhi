/**
 * 外部应用用量解析（2027-01-01，对标 ccswitch「CLI 会话日志」数据源）。
 *
 * 不经过言智网关的外部应用（Claude Code / Codex / WorkBuddy）把用量写进各自的本地会话日志；
 * 这里做**纯解析**（字符串行 → 用量条目），IO 与 DB 写入在 external-usage-import.ts。
 * 三家格式均按本机实测样本对齐（2027-01-01 实抓 ~/.claude/projects、~/.codex/sessions、~/.workbuddy/projects）：
 *   · Claude Code：每行 `{type:'assistant', message:{id, model, usage:{input_tokens, output_tokens,
 *     cache_read_input_tokens, cache_creation_input_tokens}}}`（input_tokens 不含缓存）
 *   · Codex：`{type:'event_msg', payload:{type:'token_count', info:{last_token_usage:{input_tokens,
 *     cached_input_tokens, cache_write_input_tokens, output_tokens}}}}`（input_tokens 含缓存，需相减）
 *   · WorkBuddy：任意行带 `message.usage`（两种形态：snake `input_tokens/output_tokens/cache_read_input_tokens`
 *     或 camel `inputTokens/outputTokens/inputTokensDetails[].cached_tokens`）
 *
 * 口径与言智账本一致：`inputTokens` = 未缓存输入（cached 已剔除），`cacheReadTokens` = 缓存命中。
 */

export interface ExternalUsageEntry {
  id: string;
  app: string;
  model: string;
  createdAt: number;
  /** 未缓存输入 token */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

function* iterJsonLines(lines: readonly string[]): Generator<any> {
  for (const raw of lines) {
    const s = raw.trim();
    if (!s || s[0] !== '{') continue;
    try { yield JSON.parse(s); } catch { /* 半行/坏行跳过 */ }
  }
}

export function parseClaudeCodeLines(lines: readonly string[]): ExternalUsageEntry[] {
  const out: ExternalUsageEntry[] = [];
  const seen = new Set<string>();
  for (const j of iterJsonLines(lines)) {
    if (j?.type !== 'assistant') continue;
    const u = j?.message?.usage;
    if (!u || typeof u !== 'object') continue;
    const input = num(u.input_tokens);
    const output = num(u.output_tokens);
    const cacheRead = num(u.cache_read_input_tokens);
    const cacheWrite = num(u.cache_creation_input_tokens);
    if (input + output + cacheRead + cacheWrite <= 0) continue;
    const id = `claude:${j.message?.id || j.uuid || j.timestamp || out.length}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const ts = Date.parse(String(j.timestamp || '')) || 0;
    out.push({
      id, app: 'Claude Code', model: String(j.message?.model || ''),
      createdAt: ts, inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite,
    });
  }
  return out;
}

export function parseCodexLines(lines: readonly string[]): ExternalUsageEntry[] {
  const out: ExternalUsageEntry[] = [];
  const seen = new Set<string>();
  for (const j of iterJsonLines(lines)) {
    if (j?.type !== 'event_msg' || j?.payload?.type !== 'token_count') continue;
    const lu = j?.payload?.info?.last_token_usage;
    if (!lu || typeof lu !== 'object') continue;
    const totalIn = num(lu.input_tokens);
    const cached = Math.min(totalIn, num(lu.cached_input_tokens));
    const input = Math.max(0, totalIn - cached);
    const output = num(lu.output_tokens);
    if (input + output + cached <= 0) continue;
    const ts = Date.parse(String(j.timestamp || '')) || 0;
    const id = `codex:${j.timestamp || ts}:${j.ordinal ?? out.length}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id, app: 'Codex', model: String(j?.payload?.info?.model || ''),
      createdAt: ts, inputTokens: input, outputTokens: output,
      cacheReadTokens: cached, cacheWriteTokens: num(lu.cache_write_input_tokens),
    });
  }
  return out;
}

export function parseWorkBuddyLines(lines: readonly string[], fileKey = ''): ExternalUsageEntry[] {
  const out: ExternalUsageEntry[] = [];
  const seen = new Set<string>();
  for (const j of iterJsonLines(lines)) {
    const u = j?.message?.usage;
    if (!u || typeof u !== 'object') continue;
    const totalIn = num(u.input_tokens) || num(u.inputTokens);
    const cacheRead = Math.min(totalIn, num(u.cache_read_input_tokens) || num(u?.inputTokensDetails?.[0]?.cached_tokens));
    const input = Math.max(0, totalIn - cacheRead);
    const output = num(u.output_tokens) || num(u.outputTokens);
    if (input + output + cacheRead <= 0) continue;
    const id = `wb:${j.sessionId || fileKey}:${j.id || j.timestamp || out.length}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id, app: 'WorkBuddy', model: String(j.model || j?.message?.model || ''),
      createdAt: Number(j.timestamp) || 0, inputTokens: input, outputTokens: output,
      cacheReadTokens: cacheRead, cacheWriteTokens: num(u.cache_write_input_tokens) || num(u.cacheWriteInputTokens),
    });
  }
  return out;
}
