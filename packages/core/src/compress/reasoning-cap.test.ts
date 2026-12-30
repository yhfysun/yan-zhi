/**
 * 老 assistant 推理过程常态压缩守门单测（2026-12-30）。
 * 对齐 GenericAgent `compress_history_tags` 的旧 thinking 头尾节选，但保留非空字段。
 */
import { describe, it, expect } from 'vitest';
import {
  capStaleReasoning,
  COMPRESS_REASONING_CAP_CHARS,
  COMPRESS_STALE_REASONING_CAP_CHARS,
  REASONING_CAP_MARKER,
} from './window';
import type { Message } from '@yan-zhi/shared';

function makeMsg(role: Message['role'], id: string, content = '', reasoningContent?: string): Message {
  return {
    id,
    conversationId: 'conv-1',
    role,
    content,
    ...(reasoningContent !== undefined ? { reasoningContent } : {}),
    createdAt: 0,
  } as Message;
}

describe('capStaleReasoning（老推理过程两档压缩）', () => {
  it('最近 keepRecent 条 assistant 推理保持原文', () => {
    const long = '思考开头 '.repeat(400);
    const msgs = [
      makeMsg('assistant', 'a1', '', long),
      makeMsg('tool', 't1', '结果'),
      makeMsg('assistant', 'a2', '', long),
    ];
    const out = capStaleReasoning(msgs, 2);
    expect(out).toBe(msgs); // 无变化返回原引用
    expect(out[0].reasoningContent).toBe(long);
    expect(out[2].reasoningContent).toBe(long);
  });

  it('次新区压到 2KB、陈旧区压到 512 字符，且保留头尾与标记', () => {
    const long = 'START_SIGNAL'.padEnd(9000, 'z') + 'END_SIGNAL';
    const msgs: Message[] = [];
    for (let i = 0; i < 10; i++) {
      msgs.push(makeMsg('assistant', `a${i}`, '', long));
      msgs.push(makeMsg('tool', `t${i}`, 'ok'));
    }
    const keepRecent = 2;
    const out = capStaleReasoning(msgs, keepRecent);

    // 最近 2 条 assistant 原文
    expect(out[16].reasoningContent).toBe(long);
    expect(out[18].reasoningContent).toBe(long);
    // 次新（rank 2~5）→ 2KB
    const mid = out[14].reasoningContent || '';
    expect(mid.length).toBeLessThanOrEqual(COMPRESS_REASONING_CAP_CHARS);
    expect(mid).toContain(REASONING_CAP_MARKER);
    expect(mid.startsWith('START_SIGNAL')).toBe(true);
    expect(mid.endsWith('END_SIGNAL')).toBe(true);
    // 陈旧（rank >= 6）→ 512
    const old = out[2].reasoningContent || '';
    expect(old.length).toBeLessThanOrEqual(COMPRESS_STALE_REASONING_CAP_CHARS);
    expect(old).toContain(REASONING_CAP_MARKER);
  });

  it('幂等：重复调用输出完全一致', () => {
    const long = 'A'.repeat(3000);
    const msgs = [makeMsg('assistant', 'a1', '', long), makeMsg('assistant', 'a2', '', long)];
    const once = capStaleReasoning(msgs, 1);
    const twice = capStaleReasoning(once, 1);
    expect(twice).toBe(once);
    expect(twice[0].reasoningContent).toBe(once[0].reasoningContent);
  });

  it('不增删消息、不改 tool_calls 配对与 content', () => {
    const long = 'B'.repeat(3000);
    const msgs = [
      makeMsg('assistant', 'a1', '调用工具', long) as Message & { toolCalls?: unknown[] },
      makeMsg('tool', 't1', '结果'),
      makeMsg('assistant', 'a2', '回复', long),
    ];
    (msgs[0] as any).toolCalls = [{ id: 'tc1', function: { name: 'cmd_exec', arguments: '{}' } }];
    (msgs[2] as any).toolCalls = [];
    const out = capStaleReasoning(msgs, 1);
    expect(out.length).toBe(msgs.length);
    expect(out.map((m) => m.id)).toEqual(msgs.map((m) => m.id));
    expect(out.map((m) => m.role)).toEqual(msgs.map((m) => m.role));
    expect(out.map((m) => m.content)).toEqual(msgs.map((m) => m.content));
    expect((out[0] as any).toolCalls).toEqual((msgs[0] as any).toolCalls);
    expect(out[0].reasoningContent).not.toBe(long); // DeepSeek 历史仍带非空 reasoning_content
    expect(out[0].reasoningContent!.length).toBeGreaterThan(0);
  });

  it('无 reasoningContent 或空串不动', () => {
    const msgs = [
      makeMsg('assistant', 'a1', ''),
      makeMsg('assistant', 'a2', 'hi', ''),
      makeMsg('tool', 't1', 'ok'),
    ];
    expect(capStaleReasoning(msgs, 0)).toBe(msgs);
  });
});
