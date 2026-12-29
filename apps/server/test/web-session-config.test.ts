import { describe, expect, it } from 'vitest';
import type { Message } from '@yan-zhi/shared';
import {
  buildWebSessionPrompt,
  isHostedVerifiedTiancaiConfig,
  normalizeWebSessionConfig,
  parseStoredWebSessionConfig,
  storedWebSessionCredentialIds,
} from '../src/services/web-session-config.js';

function message(role: Message['role'], content: string): Message {
  return {
    id: `${role}-${Math.random()}`,
    conversationId: 'c',
    role,
    content,
    createdAt: 0,
  };
}

describe('网页会话配置与提示词', () => {
  it('天材预设自动补齐 HTTPS 页面与选择器', () => {
    const config = normalizeWebSessionConfig({ preset: 'tiancai' });
    expect(config.siteUrl).toBe('https://vip.tiancaiai.cn');
    expect(config.loginUrl).toBe('https://vip.tiancaiai.cn/login');
    expect(config.selectors.send).toBe('#composer-submit-button');
    expect(config.responseTimeoutMs).toBe(300_000);
    expect(config.quota).toEqual({ dailyLimit: 30, hourlyLimit: 6 });
    expect(isHostedVerifiedTiancaiConfig(config)).toBe(true);
  });

  it('DeepSeek 模板自带默认配置，AFS 使用用户补全的实际地址', () => {
    const deepseek = normalizeWebSessionConfig({ preset: 'deepseek' });
    expect(deepseek.siteUrl).toBe('https://chat.deepseek.com');
    expect(deepseek.loginUrl).toBe('https://chat.deepseek.com/sign_in');
    expect(deepseek.selectors.assistant).toContain('.ds-markdown');

    const afs = normalizeWebSessionConfig({
      preset: 'afs',
      siteUrl: 'https://afs.example.com',
      loginUrl: 'https://afs.example.com/login',
      chatUrl: 'https://afs.example.com/chat',
      selectors: { assistant: '[data-role="assistant"]' },
    });
    expect(afs.preset).toBe('afs');
    expect(afs.selectors.assistant).toBe('[data-role="assistant"]');
    expect(afs.selectors.input).toBeTruthy();
    expect(isHostedVerifiedTiancaiConfig(afs)).toBe(false);
  });

  it('云端只放行官方天材模板，改地址或选择器仍拒绝', () => {
    const official = normalizeWebSessionConfig({ preset: 'tiancai' });
    expect(isHostedVerifiedTiancaiConfig({
      ...official,
      siteUrl: 'https://example.com',
      chatUrl: 'https://example.com',
    })).toBe(false);
    expect(isHostedVerifiedTiancaiConfig({
      ...official,
      selectors: { ...official.selectors, send: '#other-submit' },
    })).toBe(false);
    expect(isHostedVerifiedTiancaiConfig(normalizeWebSessionConfig({
      preset: 'generic',
      siteUrl: 'https://example.com',
      loginUrl: 'https://example.com/login',
      chatUrl: 'https://example.com/chat',
    }))).toBe(false);
  });

  it('通用配置拒绝 HTTP 站点', () => {
    expect(() => normalizeWebSessionConfig({
      preset: 'generic',
      siteUrl: 'http://example.com',
      loginUrl: 'http://example.com/login',
      chatUrl: 'http://example.com/chat',
    })).toThrow(/HTTPS/);
  });

  it('发送额度有界，小时额度不超过日额度', () => {
    const config = normalizeWebSessionConfig({
      preset: 'generic',
      siteUrl: 'https://example.com',
      loginUrl: 'https://example.com/login',
      chatUrl: 'https://example.com/chat',
      quota: { dailyLimit: 5, hourlyLimit: 99 },
    });
    expect(config.quota).toEqual({ dailyLimit: 5, hourlyLimit: 5 });
  });

  it('已存配置从 headers_json.webSession 读取，坏数据返回 null', () => {
    const stored = {
      webSession: normalizeWebSessionConfig({ preset: 'tiancai' }),
      webSessionCredentialId: 'pw_x',
    };
    expect(parseStoredWebSessionConfig(JSON.stringify(stored))?.preset).toBe('tiancai');
    expect(parseStoredWebSessionConfig('{bad json')).toBeNull();
  });

  it('账号池凭证 ID 有序去重，并兼容旧版单账号字段', () => {
    expect(storedWebSessionCredentialIds(JSON.stringify({
      webSessionCredentialIds: ['acc-1', 'acc-2', 'acc-1'],
      webSessionCredentialId: 'legacy-1',
    }))).toEqual(['acc-1', 'acc-2', 'legacy-1']);
    expect(storedWebSessionCredentialIds(JSON.stringify({
      webSessionCredentialId: 'legacy-only',
    }))).toEqual(['legacy-only']);
    expect(storedWebSessionCredentialIds('{bad')).toEqual([]);
  });

  it('历史按角色展开，system 固定在顶部', () => {
    const prompt = buildWebSessionPrompt([
      message('system', '遵守输出格式'),
      message('user', '第一个问题'),
      message('assistant', '第一个回答'),
      message('user', '继续'),
    ]);
    expect(prompt.indexOf('遵守输出格式')).toBeLessThan(prompt.indexOf('第一个问题'));
    expect(prompt).toContain('【助手】\n第一个回答');
    expect(prompt).toContain('【用户】\n继续');
    expect(prompt).not.toContain('这是言智应用通过网页会话发来的请求');
    expect(prompt).not.toContain('不要复述本段说明');
  });

  it('超长历史保留最近内容', () => {
    const prompt = buildWebSessionPrompt([
      message('system', 'S'),
      message('user', '旧内容'.repeat(20_000)),
      message('user', '最后问题'),
    ], 1_000);
    expect(prompt.length).toBeLessThanOrEqual(1_000);
    expect(prompt).toContain('较早内容已省略');
    expect(prompt).toContain('最后问题');
  });
});
