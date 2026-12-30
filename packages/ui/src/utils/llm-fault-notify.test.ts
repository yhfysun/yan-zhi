// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyLlmFault,
  LLM_FAULT_NOTIFY_WINDOW_MS,
  notifyLlmFault,
  resetLlmFaultNotifyThrottle,
} from './llm-fault-notify';

describe('模型平台故障桌面通知', () => {
  beforeEach(() => resetLlmFaultNotifyThrottle());

  it('四类平台故障正确分类并给出可行动短文案', () => {
    const cases = [
      ['LLM 请求失败: 404 Not Found（URL 不对，请检查平台 API URL。当前请求: https://a.local-llm/v1/chat/completions）', 'platform_unavailable'],
      ['LLM 请求失败: 502 Bad Gateway', 'upstream_5xx'],
      ['LLM 请求失败: 429 Too Many Requests', 'rate_limited'],
      ['等待图片生成超时：您已经触发使用频率限制', 'rate_limited'],
      ['LLM 请求失败: 403 Forbidden {"error":{"code":"insufficient_user_quota"}}', 'quota_exhausted'],
      ['账户余额不足，请充值', 'quota_exhausted'],
    ] as const;
    for (const [reason, kind] of cases) {
      expect(classifyLlmFault(reason, 'DeepSeek')?.kind).toBe(kind);
    }
    expect(classifyLlmFault('LLM 请求失败: 404 Not Found', 'DeepSeek')?.body).toContain('DeepSeek');
    expect(classifyLlmFault('LLM 请求失败: 404 Not Found')?.body).not.toContain('<!DOCTYPE html>');
  });

  it('400 参数错误 / 401 Key 无效 / 网络断开不弹平台故障通知', () => {
    expect(classifyLlmFault('LLM 请求失败: 400 Bad Request {"error":{"message":"messages 参数非法"}}')).toBeNull();
    expect(classifyLlmFault('LLM 请求失败: 401 Unauthorized（API Key 无效或未配置）')).toBeNull();
    expect(classifyLlmFault('NETWORK_UNREACHABLE')).toBeNull();
    expect(classifyLlmFault('')).toBeNull();
  });

  it('同一平台故障 60s 内只弹一次，不同平台或超窗后放行', async () => {
    const send = vi.fn();
    const t0 = 1_000_000;
    expect(await notifyLlmFault('LLM 请求失败: 502 Bad Gateway', 'DeepSeek', send, t0)).toBe(true);
    expect(await notifyLlmFault('LLM 请求失败: 502 Bad Gateway', 'DeepSeek', send, t0 + 1000)).toBe(false);
    expect(await notifyLlmFault('LLM 请求失败: 502 Bad Gateway', 'OpenAI', send, t0 + 1000)).toBe(true);
    expect(await notifyLlmFault('LLM 请求失败: 502 Bad Gateway', 'DeepSeek', send, t0 + LLM_FAULT_NOTIFY_WINDOW_MS + 1)).toBe(true);
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenCalledWith('模型平台故障 · 上游异常', expect.stringContaining('DeepSeek'));
  });

  it('默认走 Electron rcNotify，失败不影响主流程', async () => {
    const rcNotify = vi.fn().mockResolvedValue({ ok: true });
    (window as any).electronAPI = { rcNotify };
    expect(await notifyLlmFault('LLM 请求失败: 429 Too Many Requests', 'DeepSeek')).toBe(true);
    expect(rcNotify).toHaveBeenCalledTimes(1);
    expect(rcNotify.mock.calls[0][0]).toContain('触发限频');

    resetLlmFaultNotifyThrottle();
    (window as any).electronAPI = { rcNotify: vi.fn().mockRejectedValue(new Error('ipc down')) };
    expect(await notifyLlmFault('LLM 请求失败: 429 Too Many Requests', 'DeepSeek')).toBe(false);
  });
});
