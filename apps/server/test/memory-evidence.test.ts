import { describe, expect, it } from 'vitest';
import { verifyMemoryEvidence } from '../src/services/memory-evidence.js';

const messages = [
  { id: 'msg_user_valid', role: 'user', content: '以后所有方案都优先使用 TypeScript。' },
  { id: 'msg_assistant_inference', role: 'assistant', content: '推测用户更喜欢深色主题。' },
  { id: 'msg_user_other', role: 'user', content: '今天先看小说。' },
];
const snapshotIds = messages.map((m) => m.id);

describe('记忆证据校验', () => {
  it('拒绝不存在的伪造消息 ID', () => {
    const result = verifyMemoryEvidence({
      messageId: 'msg_forged',
      quote: '以后所有方案都优先使用 TypeScript。',
      claimedUserStatement: true,
    }, messages, snapshotIds);

    expect(result.valid).toBe(false);
    expect(result.reason).toContain('不存在');
  });

  it('拒绝已不在本次抽取快照中的过期消息', () => {
    const result = verifyMemoryEvidence({
      messageId: 'msg_user_valid',
      quote: '以后所有方案都优先使用 TypeScript。',
      claimedUserStatement: true,
    }, messages, ['msg_user_other']);

    expect(result.valid).toBe(false);
    expect(result.reason).toContain('快照');
  });

  it('拒绝把助手推断误标为用户直接陈述', () => {
    const result = verifyMemoryEvidence({
      messageId: 'msg_assistant_inference',
      quote: '推测用户更喜欢深色主题。',
      claimedUserStatement: true,
    }, messages, snapshotIds);

    expect(result.valid).toBe(false);
    expect(result.actualRole).toBe('assistant');
    expect(result.reason).toContain('助手');
  });

  it('接受带有效原文和消息 ID 的用户陈述', () => {
    const result = verifyMemoryEvidence({
      messageId: 'msg_user_valid',
      quote: '以后所有方案都优先使用 TypeScript。',
      claimedUserStatement: true,
    }, messages, snapshotIds);

    expect(result).toMatchObject({
      valid: true,
      messageId: 'msg_user_valid',
      actualRole: 'user',
    });
  });

  it('允许助手推断引用真实助手消息，但不能伪装成用户陈述', () => {
    const result = verifyMemoryEvidence({
      messageId: 'msg_assistant_inference',
      quote: '推测用户更喜欢深色主题。',
      claimedUserStatement: false,
    }, messages, snapshotIds);

    expect(result.valid).toBe(true);
    expect(result.actualRole).toBe('assistant');
    expect(result.reason).toContain('推断');
  });

  it('没有引用或消息 ID 时不得视为已验证', () => {
    const result = verifyMemoryEvidence({
      claimedUserStatement: true,
    }, messages, snapshotIds);

    expect(result.valid).toBe(false);
    expect(result.reason).toContain('缺少');
  });
});
