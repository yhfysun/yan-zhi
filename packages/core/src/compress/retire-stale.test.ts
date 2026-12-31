/**
 * 陈旧工具结果「淘汰档」单测（2026-12-31）。
 *
 * 钉住 retireStaleToolResults 的三重保守边界与幂等：
 *   ① 只动陈旧区（排名 ≥ keepRecent×3）；② 只动可判定类别（file_read）且映射可查；
 *   ③ 只动超长结果；④ 占位行保留调用痕迹与 tool 配对；⑤ 幂等 + 无变化返回原引用。
 */
import { describe, it, expect } from 'vitest';
import { retireStaleToolResults, RETIRED_RESULT_MARKER, RETIRE_ELIGIBLE_TOOLS, RETIRE_MIN_CHARS } from './window';
import type { Message } from '@yan-zhi/shared';

const asstWithCall = (id: string, toolCallId: string, toolName: string, args: Record<string, unknown>): Message => ({
  id, conversationId: 'c1', role: 'assistant', content: '', createdAt: 0,
  toolCalls: [{ id: toolCallId, toolName, arguments: JSON.stringify(args) }],
} as unknown as Message);

const toolMsg = (id: string, toolCallId: string, content: string): Message => ({
  id, conversationId: 'c1', role: 'tool', content, toolCallId, createdAt: 0,
} as unknown as Message);

/** 组一个「老到陈旧区」的会话：keepRecent=1 时，第 4 条 tool 结果（rank=3）起进陈旧区 */
function staleZoneFixture(toolName: string, args: Record<string, unknown>, contentLen: number) {
  const big = 'x'.repeat(contentLen);
  return [
    asstWithCall('a0', 'tc0', toolName, args), toolMsg('t0', 'tc0', big), // rank 3 → 陈旧区
    asstWithCall('a1', 'tc1', toolName, args), toolMsg('t1', 'tc1', big), // rank 2 → 陈旧区
    asstWithCall('a2', 'tc2', toolName, args), toolMsg('t2', 'tc2', big), // rank 1 → 次新区
    asstWithCall('a3', 'tc3', toolName, args), toolMsg('t3', 'tc3', big), // rank 0 → 原文保护区
  ];
}

describe('retireStaleToolResults · 三重保守边界', () => {
  it('★★ 陈旧区的 file_read 长结果被淘汰为单行占位，占位带 path 与原文长度', () => {
    const msgs = staleZoneFixture('file_read', { path: 'docs/a.md' }, 5000);
    const out = retireStaleToolResults(msgs, 1);
    const retired = out[1] as any;
    expect(retired.content).toContain(RETIRED_RESULT_MARKER);
    expect(retired.content).toContain('file_read');
    expect(retired.content).toContain('docs/a.md');
    expect(retired.content).toContain('5000');
    expect(retired.role).toBe('tool');
    expect(retired.toolCallId).toBe('tc0');
    // 结构不动：条数与顺序保持
    expect(out.length).toBe(msgs.length);
  });

  it('★★ 保护区（最近 keepRecent 条）与次新区一律不动', () => {
    const msgs = staleZoneFixture('file_read', { path: 'a.md' }, 5000);
    const out = retireStaleToolResults(msgs, 1);
    expect((out[7] as any).content.length, '★ 保护区被淘（刚读到就没了）').toBe(5000);
    expect((out[5] as any).content.length, '★ 次新区被淘（cap 的职责范围）').toBe(5000);
  });

  it('★★ 非 file_read 工具不淘汰（搜索/grep 类结果难以判定过期）', () => {
    for (const name of ['api_codex_web_search', 'file_grep', 'cmd_exec']) {
      const msgs = staleZoneFixture(name, { path: 'x' }, 5000);
      const out = retireStaleToolResults(msgs, 1);
      expect((out[1] as any).content.length, `★ ${name} 被误淘`).toBe(5000);
    }
  });

  it('★★ toolCallId 查不到映射（裸 tool 消息）一律不动', () => {
    const orphan: Message[] = [
      { id: 't1', conversationId: 'c1', role: 'tool', content: 'x'.repeat(5000), createdAt: 0 } as unknown as Message,
      { id: 't2', conversationId: 'c1', role: 'tool', content: 'x'.repeat(5000), createdAt: 0 } as unknown as Message,
      { id: 't3', conversationId: 'c1', role: 'tool', content: 'x'.repeat(5000), createdAt: 0 } as unknown as Message,
      { id: 't4', conversationId: 'c1', role: 'tool', content: 'x'.repeat(5000), createdAt: 0 } as unknown as Message,
    ];
    expect(retireStaleToolResults(orphan, 1)).toBe(orphan);
  });

  it('★★ 短结果（< RETIRE_MIN_CHARS）不动', () => {
    const msgs = staleZoneFixture('file_read', { path: 'a.md' }, RETIRE_MIN_CHARS - 1);
    const out = retireStaleToolResults(msgs, 1);
    expect((out[1] as any).content.length).toBe(RETIRE_MIN_CHARS - 1);
  });
});

describe('retireStaleToolResults · 幂等与引用语义', () => {
  it('★★ 无变化时返回原引用', () => {
    const msgs = staleZoneFixture('file_grep', {}, 100);
    expect(retireStaleToolResults(msgs, 1)).toBe(msgs);
    expect(retireStaleToolResults([], 3)).toEqual([]);
  });

  it('★★ 已淘汰的占位行再次处理是 no-op（幂等）', () => {
    const msgs = staleZoneFixture('file_read', { path: 'a.md' }, 5000);
    const once = retireStaleToolResults(msgs, 1);
    const twice = retireStaleToolResults(once, 1);
    expect((twice[1] as any).content).toBe((once[1] as any).content);
  });

  it('★★ 非法 JSON 入参不阻断：占位行退化为无路径', () => {
    const msgs = [
      { id: 'a0', conversationId: 'c1', role: 'assistant', content: '', createdAt: 0,
        toolCalls: [{ id: 'tc0', toolName: 'file_read', arguments: '{broken' }] } as unknown as Message,
      toolMsg('t0', 'tc0', 'x'.repeat(5000)),
      toolMsg('t1', 'tc-x', 'y'.repeat(5000)),
      toolMsg('t2', 'tc-y', 'z'.repeat(5000)),
      toolMsg('t3', 'tc-z', 'w'.repeat(5000)),
    ];
    const out = retireStaleToolResults(msgs as Message[], 1);
    expect((out[1] as any).content).toContain(RETIRED_RESULT_MARKER);
    expect((out[1] as any).content).not.toContain('undefined');
  });
});

describe('retireStaleToolResults · 钉参数默认值（模型升级消融锚点）', () => {
  it('★★ 白名单首批只有 file_read；阈值 2KB；陈旧区系数 3', () => {
    expect([...RETIRE_ELIGIBLE_TOOLS]).toEqual(['file_read']);
    expect(RETIRE_MIN_CHARS).toBe(2048);
    // 陈旧区口径与 capStaleToolResults 一致：rank ≥ keepRecent×3
    const msgs = staleZoneFixture('file_read', { path: 'a.md' }, 5000);
    const keepRecent = 6; // 默认值：fixture 全部 4 条都在 3×6=18 以内 → 全不动
    const out = retireStaleToolResults(msgs, keepRecent);
    expect((out[1] as any).content.length).toBe(5000);
  });
});
