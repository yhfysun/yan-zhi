import { describe, expect, it } from 'vitest';
import {
  createObservationSnapshot, validateObservation, consumeObservation, assertObservationActionAllowed,
  isSensitivePage, requiresSensitiveRecheck, clampToolResult, sanitizeAgentError,
  classifyBrowserActionRisk, OBSERVATION_TTL_MS,
} from './agent-observation';

describe('agent observation guard', () => {
  it('观察 TTL 120s；过期/页面变化/签名不匹配/消费即失效', () => {
    const snap = createObservationSnapshot({ url: 'https://a.test/p', title: 'P', pageSignature: 'sig1', now: 1000, generation: 2 });
    expect(snap.expiresAt).toBe(1000 + OBSERVATION_TTL_MS);
    expect(validateObservation(snap, { url: 'https://a.test/p', title: 'P', pageSignature: 'sig1', now: 2000 })).toEqual({ ok: true });
    expect(validateObservation(snap, { url: 'https://a.test/other', now: 2000 }).reason).toBe('DOCUMENT_CHANGED');
    expect(validateObservation(snap, { pageSignature: 'sig2', now: 2000 }).reason).toBe('OBSERVATION_MISMATCH');
    expect(validateObservation(snap, { now: snap.expiresAt + 1 }).reason).toBe('OBSERVATION_EXPIRED');
    consumeObservation(snap);
    expect(validateObservation(snap, { now: 2000 }).reason).toBe('CONSUMED');
    expect(validateObservation(null, { now: 2000 }).reason).toBe('NO_OBSERVATION');
  });

  it('默认禁止坐标点击；显式允许才放行', () => {
    const snap = createObservationSnapshot({ url: 'https://a.test', now: 1000 });
    expect(assertObservationActionAllowed(snap, { url: 'https://a.test', now: 1100 }, { kind: 'click', x: 10, y: 20 }).reason)
      .toBe('COORDINATE_CLICK_DISABLED');
    const allowed = createObservationSnapshot({ url: 'https://a.test', now: 1000, allowCoordinateClick: true });
    expect(assertObservationActionAllowed(allowed, { url: 'https://a.test', now: 1100 }, { kind: 'click', x: 10, y: 20 }).ok).toBe(true);
  });

  it('敏感页识别与复查标记', () => {
    expect(isSensitivePage({ url: 'https://x.test/login', title: '登录' })).toBe(true);
    expect(isSensitivePage({ url: 'https://x.test/checkout', text: '确认支付' })).toBe(true);
    expect(isSensitivePage({ url: 'https://x.test/article', title: '普通文章', text: '阅读正文' })).toBe(false);
    expect(requiresSensitiveRecheck({ title: '密码修改' })).toBe(true);
  });

  it('结果限长与错误脱敏', () => {
    const long = clampToolResult('x'.repeat(100), 40);
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long).toContain('截断');
    expect(clampToolResult('short', 40)).toBe('short');
    const err = sanitizeAgentError(new Error('SyntaxError: Unexpected token at C:\\secret\\a.js token=abc123'));
    expect(err.errorCode).toBe('SCRIPT_SYNTAX_ERROR');
    expect(err.message).not.toContain('C:\\secret');
    expect(err.message).not.toContain('abc123');
  });

  it('动作风险分级：只读/可逆/不可逆', () => {
    expect(classifyBrowserActionRisk('observe')).toBe('read');
    expect(classifyBrowserActionRisk('click', { selector: '#next' })).toBe('reversible');
    expect(classifyBrowserActionRisk('click', { text: '确认支付' })).toBe('irreversible');
    expect(classifyBrowserActionRisk('submit_form')).toBe('irreversible');
  });
});
