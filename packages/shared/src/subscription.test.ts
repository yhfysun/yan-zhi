import { describe, expect, it } from 'vitest';
import { isSubscriptionProtocol } from './subscription.js';
import { normalizeProtocol } from './types/index.js';

describe('订阅模型协议', () => {
  it('保留 subscription 协议，不被归一化成 OpenAI', () => {
    expect(normalizeProtocol('subscription')).toBe('subscription');
  });

  it('协议识别只接受精确值', () => {
    expect(isSubscriptionProtocol('subscription')).toBe(true);
    expect(isSubscriptionProtocol(' subscription ')).toBe(true);
    expect(isSubscriptionProtocol('subscription-oauth')).toBe(false);
    expect(isSubscriptionProtocol(undefined)).toBe(false);
  });
});
