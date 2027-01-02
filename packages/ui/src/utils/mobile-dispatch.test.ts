import { describe, expect, it } from 'vitest';
import { inferMobileTaskMode, isWorkforceModeKey, previewMobileDispatch } from './mobile-dispatch';

describe('mobile-dispatch · 移动端自动派活', () => {
  it('按关键词自动选择模式', () => {
    expect(inferMobileTaskMode('帮我修复登录接口的 bug')).toBe('dev');
    expect(inferMobileTaskMode('剪一条 30 秒口播视频')).toBe('clip');
    expect(inferMobileTaskMode('做一个新产品的宣传海报')).toBe('design-studio');
    expect(inferMobileTaskMode('帮我背单词并准备考试')).toBe('learning');
    expect(inferMobileTaskMode('整理今天的会议纪要')).toBe('office');
  });

  it('空文本或无关文本回落 office，不抛出', () => {
    expect(inferMobileTaskMode('')).toBe('office');
    expect(inferMobileTaskMode('你好')).toBe('office');
    expect(inferMobileTaskMode('asdfghjkl')).toBe('office');
  });

  it('派活预览带模式简称与主智能体角色名', () => {
    const p = previewMobileDispatch('写一个接口并补测试', (key) => `${key}-role`);
    expect(p.modeKey).toBe('dev');
    expect(p.modeShort).toBe('开发模式');
    expect(p.agentRole).toBe('dev-role');
  });

  it('模式白名单校验', () => {
    expect(isWorkforceModeKey('office')).toBe(true);
    expect(isWorkforceModeKey('design-studio')).toBe(true);
    expect(isWorkforceModeKey('nope')).toBe(false);
  });
});
