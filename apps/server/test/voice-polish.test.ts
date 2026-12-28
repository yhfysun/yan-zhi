import { afterEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  DEFAULT_POLISH_SETTINGS,
  POLISH_MAX_CHARS,
  getPolishSettings,
  polishTranscript,
  savePolishSettings,
  stripModelWrapper,
} from '../src/services/voice-polish.js';

const USER = 'u_polish_test';

afterEach(() => {
  db.prepare('DELETE FROM app_config WHERE key = ?').run(`voice.polish.settings:${USER}`);
});

describe('voice-polish：默认关闭（红线 2）', () => {
  it('默认 enabled=false 且 tone=as-is，语音行为与改造前一致', () => {
    expect(DEFAULT_POLISH_SETTINGS.enabled).toBe(false);
    expect(DEFAULT_POLISH_SETTINGS.tone).toBe('as-is');
    const s = getPolishSettings('no_such_user_ever');
    expect(s.enabled).toBe(false);
  });

  it('未开启时直接返回原文并标 DISABLED，不会去调模型', async () => {
    const r = await polishTranscript(USER, { raw: '明天三点开会 记得带电脑', tone: 'concise' });
    expect(r.ok).toBe(false);
    expect(r.text).toBe('明天三点开会 记得带电脑');
  });

  it('tone=as-is 时零处理', async () => {
    savePolishSettings(USER, { enabled: true });
    const r = await polishTranscript(USER, { raw: '原话', tone: 'as-is' });
    expect(r.ok).toBe(true);
    expect(r.text).toBe('原话');
    expect(r.reason).toBe('AS_IS');
  });
});

describe('voice-polish：失败必须吞字（原文仍在）', () => {
  it('空输入 → ok:false', async () => {
    expect((await polishTranscript(USER, { raw: '   ' })).ok).toBe(false);
  });

  it('超长（多半是粘贴）→ TOO_LONG，不烧 token', async () => {
    savePolishSettings(USER, { enabled: true });
    const r = await polishTranscript(USER, { raw: '字'.repeat(POLISH_MAX_CHARS + 10) });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('TOO_LONG');
    expect(r.text.length).toBe(POLISH_MAX_CHARS + 10);
  });

  it('没有可用模型 → NO_MODEL，且原文可用', async () => {
    savePolishSettings(USER, { enabled: true });
    const r = await polishTranscript(USER, { raw: '把明天上午的评审挪到下午两点', tone: 'formal', scene: 'mail' });
    // 测试库里通常没有该用户的模型；有模型时也不会抛异常
    expect(['NO_MODEL', undefined]).toContain(r.reason);
    expect(r.text.length).toBeGreaterThan(0);
  });
});

describe('voice-polish：设置持久化', () => {
  it('只改 scene 不会把 enabled 顺手打开', () => {
    savePolishSettings(USER, { scene: 'mail' });
    const s = getPolishSettings(USER);
    expect(s.enabled).toBe(false);
    expect(s.scene).toBe('mail');
  });

  it('非法 scene/tone 被丢弃，保留原值', () => {
    savePolishSettings(USER, { enabled: true, scene: 'chat' });
    const s = savePolishSettings(USER, { scene: 'whatever', tone: 'weird' });
    expect(s.scene).toBe('chat');
    expect(s.tone).toBe('as-is');
  });
});

describe('voice-polish：剥掉模型的包装', () => {
  it('去掉代码块围栏', () => {
    expect(stripModelWrapper('```markdown\n正文内容\n```')).toBe('正文内容');
  });

  it('去掉「以下是整理结果：」这类前言行', () => {
    expect(stripModelWrapper('好的，以下是整理结果：\n明天上午三点开会，请带电脑。')).toBe('明天上午三点开会，请带电脑。');
  });

  it('去掉成对引号包裹', () => {
    expect(stripModelWrapper('“明天三点开会”')).toBe('明天三点开会');
  });

  it('正文里本来就有的引号不被误删', () => {
    expect(stripModelWrapper('他说"明天见"就走了')).toBe('他说"明天见"就走了');
  });

  it('长前言不当成前言删掉（只有 ≤24 字的引导句才剥）', () => {
    const long = '以下是一段很长的内容，它本身就是正文的一部分，不应该被当成客套话删掉。';
    expect(stripModelWrapper(long)).toBe(long);
  });
});
