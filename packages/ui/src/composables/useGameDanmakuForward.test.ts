// @vitest-environment jsdom
// 弹幕转发：宿主把直播弹幕投给游戏 iframe。这里钉住「清洗契约」——
// 昵称/文本截断、kind 归一、空评论丢弃、礼物字段只传数值。
import { describe, expect, it } from 'vitest';
import { DANMAKU_TEXT_MAX, DANMAKU_USER_MAX, normalizeForwardEvent } from './useGameDanmakuForward';

describe('normalizeForwardEvent', () => {
  it('评论：压缩连续空白，at 缺省用当前时间', () => {
    const ev = normalizeForwardEvent({ text: ' 甜   啊 ', from: '小王' }, 1700000000000);
    expect(ev).toEqual({ kind: 'comment', user: '小王', text: '甜 啊', at: 1700000000000 });
  });

  it('超长昵称与文本被截断', () => {
    const ev = normalizeForwardEvent({ text: 'x'.repeat(500), user: 'u'.repeat(100) });
    expect(ev?.user.length).toBe(DANMAKU_USER_MAX);
    expect(ev?.text.length).toBe(DANMAKU_TEXT_MAX);
  });

  it('空评论丢弃（没有内容的事件对游戏无意义）', () => {
    expect(normalizeForwardEvent({ text: '   ', from: 'a' })).toBeNull();
    expect(normalizeForwardEvent({})).toBeNull();
  });

  it('礼物：保留 giftId/value/count 数值，空文本也允许通过', () => {
    const ev = normalizeForwardEvent({ kind: 'gift', giftId: 'super', value: 888, count: 2, user: '老板' });
    expect(ev).toMatchObject({ kind: 'gift', giftId: 'super', value: 888, count: 2, text: '' });
  });

  it('未知 kind 归一为 comment；follow 保留', () => {
    expect(normalizeForwardEvent({ kind: 'weird', text: 'hi' })?.kind).toBe('comment');
    expect(normalizeForwardEvent({ kind: 'follow', text: '关注了' })?.kind).toBe('follow');
  });

  it('非对象输入返回 null', () => {
    expect(normalizeForwardEvent(null as unknown as Record<string, unknown>)).toBeNull();
    expect(normalizeForwardEvent('abc' as unknown as Record<string, unknown>)).toBeNull();
  });
});
