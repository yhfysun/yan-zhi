// 订阅 adapter 注册表守门（2026-12-31 多渠道接入方案 §3.1/§3.4）。
//
// ★ 守门点：
//   ① codex-subscription 必须已注册（Codex 迁移不能回归）；
//   ② 未注册 preset_key 返回 undefined —— 分派层据此报「已接入清单」可行动错误；
//   ③ 注册表是唯一路由口：subscription-chat.ts 不得再出现 preset_key 硬编码白名单。

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getSubscriptionAdapter,
  listSubscriptionAdapterPresetKeys,
  registerSubscriptionAdapter,
} from '../src/services/subscription-adapters.js';

describe('subscription adapter registry', () => {
  it('codex-subscription 已注册且返回流式函数', () => {
    const adapter = getSubscriptionAdapter('codex-subscription');
    expect(typeof adapter).toBe('function');
  });

  it('未知 preset_key 返回 undefined，不抛错（分派层负责报错）', () => {
    expect(getSubscriptionAdapter('nonexistent-subscription')).toBeUndefined();
    expect(getSubscriptionAdapter('')).toBeUndefined();
    expect(getSubscriptionAdapter(null)).toBeUndefined();
    expect(getSubscriptionAdapter(undefined)).toBeUndefined();
  });

  it('C 类五家通用渠道已注册（注册 ≠ 可用：无凭据平台 llm_enabled=0）', () => {
    for (const key of [
      'codebuddy-subscription',
      'trae-subscription',
      'qcode-subscription',
      'qwen-office-subscription',
      'workbuddy-subscription',
    ]) {
      expect(typeof getSubscriptionAdapter(key)).toBe('function');
    }
  });

  it('已接入清单包含 codex-subscription 且排序稳定', () => {
    const keys = listSubscriptionAdapterPresetKeys();
    expect(keys).toContain('codex-subscription');
    expect([...keys].sort()).toEqual(keys);
  });

  it('注册新 provider 可被查到；同 key 覆盖旧实现', async () => {
    const calls: string[] = [];
    const fake = async function* (input: { presetKey: string }) {
      calls.push(input.presetKey);
      yield { delta: { content: 'ok' } } as any;
    };
    registerSubscriptionAdapter('test-fake-provider', fake);
    expect(getSubscriptionAdapter('test-fake-provider')).toBe(fake);
    const chunks: unknown[] = [];
    for await (const c of getSubscriptionAdapter('test-fake-provider')!({
      userId: 'u', platformId: 'p', presetKey: 'test-fake-provider', model: 'm', messages: [],
    })) chunks.push(c);
    expect(chunks).toHaveLength(1);
    // 覆盖注册
    const fake2 = async function* () { yield { delta: { content: 'v2' } } as any; };
    registerSubscriptionAdapter('test-fake-provider', fake2);
    expect(getSubscriptionAdapter('test-fake-provider')).toBe(fake2);
  });

  it('注册表拒绝空 key 与非函数实现', () => {
    expect(() => registerSubscriptionAdapter('', async function* gen() {})).toThrow(/preset_key/);
    expect(() => registerSubscriptionAdapter('bad-impl', undefined as any)).toThrow(/必须是函数/);
  });

  it('守门：subscription-chat.ts 不再硬编码 preset_key 白名单比较', () => {
    const src = readFileSync(
      resolve(__dirname, '../src/services/subscription-chat.ts'),
      'utf8',
    );
    expect(src).not.toMatch(/preset_key\s*!==\s*'/);
    expect(src).toContain('getSubscriptionAdapter');
    expect(src).toContain('listSubscriptionAdapterPresetKeys');
  });
});
