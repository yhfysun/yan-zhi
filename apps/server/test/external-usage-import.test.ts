/**
 * 外部应用会话日志用量导入守门（2027-01-01，对标 ccswitch「CLI 会话日志」数据源）。
 *
 * 钉三件事：
 *   ① 三家解析器（Claude Code / Codex / WorkBuddy）按本机实测格式正确解析、口径统一为
 *      「input=未缓存输入、cacheRead=缓存命中」；
 *   ② 扫描器增量 + 幂等（重复扫描不重复入库），落 external_usage_log；
 *   ③ 请求日志 UNION 已接入 external_usage_log（请求日志页可按应用筛出外部应用）。
 */
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const path = require('node:path') as typeof import('node:path');
  const fs = require('node:fs') as typeof import('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-extusage-'));
  process.env.DATA_DIR = dir;
  (globalThis as any).__YZ_EXTUSAGE_TMP__ = dir;
});

import {
  parseClaudeCodeLines,
  parseCodexLines,
  parseWorkBuddyLines,
} from '../src/services/external-usage-parse.js';
import { buildRequestLogQuery, REQUEST_LOG_UNION_SQL } from '../src/services/request-logs.js';
import { scanExternalUsage } from '../src/services/external-usage-import.js';
import { db } from '../src/db.js';

const tmpDataDir = (globalThis as any).__YZ_EXTUSAGE_TMP__ as string;

describe('① 解析器（本机实测格式）', () => {
  it('Claude Code：assistant.message.usage，按 message.id 去重', () => {
    const lines = [
      '{"type":"queue-operation","operation":"enqueue"}',
      JSON.stringify({
        type: 'assistant', timestamp: '2026-12-31T10:00:00.000Z', uuid: 'u1',
        message: {
          id: 'msg_1', role: 'assistant', model: 'claude-sonnet-5',
          usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 800, cache_creation_input_tokens: 40 },
        },
      }),
      // 同一 message.id 重复行 → 只记一次
      JSON.stringify({
        type: 'assistant', timestamp: '2026-12-31T10:00:00.100Z', uuid: 'u1b',
        message: { id: 'msg_1', model: 'claude-sonnet-5', usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 800 } },
      }),
      'not-json',
    ];
    const out = parseClaudeCodeLines(lines);
    expect(out.length).toBe(1);
    expect(out[0]).toMatchObject({
      app: 'Claude Code', model: 'claude-sonnet-5', inputTokens: 120, outputTokens: 30,
      cacheReadTokens: 800, cacheWriteTokens: 40,
    });
    expect(out[0].createdAt).toBeGreaterThan(0);
  });

  it('Codex：token_count 的 last_token_usage，input_tokens 含缓存需相减', () => {
    const lines = [
      JSON.stringify({ timestamp: '2026-12-31T09:23:22.350Z', ordinal: 24, type: 'event_msg',
        payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 99999 }, last_token_usage: {
          input_tokens: 9316, cached_input_tokens: 8064, cache_write_input_tokens: 0, output_tokens: 583, total_tokens: 9899 } } } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message' } }),
    ];
    const out = parseCodexLines(lines);
    expect(out.length).toBe(1);
    expect(out[0]).toMatchObject({
      app: 'Codex', inputTokens: 1252, cacheReadTokens: 8064, outputTokens: 583,
    });
  });

  it('WorkBuddy：message.usage 两种形态（snake / camel）都能解析，cached 自 input 中剔除', () => {
    const lines = [
      JSON.stringify({ id: 'a1', sessionId: 's1', timestamp: 1798729542065, type: 'function_call',
        message: { usage: { input_tokens: 42588, output_tokens: 510, total_tokens: 43098, cache_read_input_tokens: 768 } } }),
      JSON.stringify({ id: 'a2', sessionId: 's1', timestamp: 1798729543000, type: 'message',
        message: { usage: { requests: 1, inputTokens: 44770, outputTokens: 394, totalTokens: 45164, inputTokensDetails: [{ cached_tokens: 42560 }] } } }),
      JSON.stringify({ id: 'a3', sessionId: 's1', timestamp: 1798729544000, type: 'function_call' }),
    ];
    const out = parseWorkBuddyLines(lines, 'proj');
    expect(out.length).toBe(2);
    expect(out[0]).toMatchObject({ app: 'WorkBuddy', inputTokens: 42588 - 768, cacheReadTokens: 768, outputTokens: 510 });
    expect(out[1]).toMatchObject({ inputTokens: 44770 - 42560, cacheReadTokens: 42560, outputTokens: 394 });
  });
});

describe('② 扫描器：增量 + 幂等', () => {
  it('扫描三个日志目录写入 external_usage_log，重复扫描不重复入库', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-exthome-'));
    const w = (rel: string, lines: unknown[]) => {
      const f = path.join(home, rel);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, lines.map((l) => typeof l === 'string' ? l : JSON.stringify(l)).join('\n') + '\n');
    };
    w('.claude/projects/p1/s1.jsonl', [{ type: 'assistant', timestamp: '2026-12-31T10:00:00Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 90 } } }]);
    w('.codex/sessions/2026/12/31/rollout-x.jsonl', [{ timestamp: '2026-12-31T09:23:22Z', ordinal: 1, type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 1000, cached_input_tokens: 600, output_tokens: 50 } } } }]);
    w('.workbuddy/projects/proj/s.jsonl', [{ id: 'w1', sessionId: 's', timestamp: 1798729542065, message: { usage: { input_tokens: 500, output_tokens: 20, cache_read_input_tokens: 100 } } }]);

    const n1 = scanExternalUsage({ home, budgetMs: 5000, maxFiles: 50 });
    expect(n1, '★ 三个日志源应各落 1 条').toBe(3);
    const rows = db.prepare('SELECT app, model, input_tokens, cache_read_tokens FROM external_usage_log ORDER BY app').all() as any[];
    expect(rows.map((r) => r.app)).toEqual(['Claude Code', 'Codex', 'WorkBuddy']);
    const codex = rows.find((r) => r.app === 'Codex')!;
    expect(Number(codex.input_tokens), '★ Codex input 未剔除缓存').toBe(400);
    expect(Number(codex.cache_read_tokens)).toBe(600);

    // 重复扫描：offset 已推进 → 不重复入库
    const n2 = scanExternalUsage({ home, budgetMs: 5000, maxFiles: 50 });
    expect(n2, '★ 重复扫描写入了重复行').toBe(0);

    // 追加新行 → 增量只读新增部分
    const f = path.join(home, '.claude/projects/p1/s1.jsonl');
    fs.appendFileSync(f, JSON.stringify({ type: 'assistant', timestamp: '2026-12-31T10:01:00Z', message: { id: 'm2', model: 'claude-sonnet-5', usage: { input_tokens: 20, output_tokens: 8, cache_read_input_tokens: 180 } } }) + '\n');
    const n3 = scanExternalUsage({ home, budgetMs: 5000, maxFiles: 50 });
    expect(n3, '★ 增量追加未被导入').toBe(1);
    fs.rmSync(home, { recursive: true, force: true });
  });
});

describe('③ 请求日志 UNION 接入外部应用', () => {
  it('UNION 包含 external_usage_log 且带 app / 缓存字段', () => {
    expect(REQUEST_LOG_UNION_SQL).toMatch(/FROM external_usage_log e/);
    expect(REQUEST_LOG_UNION_SQL).toMatch(/'会话日志' AS platform_name/);
    const { sql } = buildRequestLogQuery({ app: 'Claude Code', limit: 10 });
    expect(sql).toMatch(/external_usage_log/);
  });
});
