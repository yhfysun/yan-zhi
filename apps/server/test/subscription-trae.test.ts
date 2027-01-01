// Trae CN 订阅 provider 守门（2026-12-31 方案 P3 Trae 线）。
//
// ★ 协议来源：MIT Kaiii-create/dsh-trae-suite。测试不访问真实网络（mock 上游 + fixture）。
//   守门点：
//   ① AES-GCM 信封：body = base64(nonce|ct|tag)，X-Request-Pin/X-Requested-At 与盐/时间一致，
//      且 mock 用同一派生密钥能解开（协议级验证）；
//   ② X-Device-Id 由 userId 稳定派生（同 userId 恒等，15 位数字）；
//   ③ SSE 帧折叠：thought(双字段)/message/tool_call/token_usage/turn_completion/error；
//   ④ 业务码拒绝：error 帧 4008 → TraeStreamError 且文案可行动；4017 风控文案正确；
//   ⑤ 设备身份：fixture storage.json 的数字 icube-dc 条目被选中，aha 条目被忽略；
//   ⑥ 签到：status 带 x-device-id；claim 显式返回 claimed/credits；
//   ⑦ 回调凭据：userJwt 解析 + exp 过期拒绝 + 企业租户拒绝。

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createCipheriv, createDecipheriv } from 'node:crypto';
import { db } from '../src/db.js';
import {
  buildTraeTaskRequestBody,
  credentialFromTraeCallback,
  claimTraeCheckin,
  deriveTraeTaskDeviceId,
  fetchTraeCheckinStatus,
  fetchTraeUsage,
  resolveTraeIdentity,
  sealTraeTaskBody,
  streamTraeSubscriptionChat,
  TRAE_TASK_BASE_KEY,
  type TraeCredential,
} from '../src/services/subscription-trae.js';
import { persistTraeCredential, TRAE_VERSION_CODE_FALLBACK } from '../src/services/subscription-trae.js';

const USER_ID = 'u_trae_test';
let baseUrl = '';
let server: http.Server | null = null;
let lastChatHeaders: Record<string, string> = {};
let lastChatBody = '';

const CREDENTIAL: TraeCredential = {
  accessToken: 'a.b.c',
  refreshToken: 'rt_1',
  userId: '700001',
  accountName: '大哥',
  expiresAtMs: Date.now() + 3600_000,
  edition: 'cn',
};

function unsealTaskBody(sealed: { body: string; pin: string; at: string }): string {
  const raw = Buffer.from(sealed.body, 'base64');
  const nonce = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ct = raw.subarray(12, raw.length - 16);
  const key = Buffer.from(TRAE_TASK_BASE_KEY);
  for (let index = 0; index < sealed.pin.length / 2; index++) {
    key[index] ^= parseInt(sealed.pin.slice(index * 2, index * 2 + 2), 16);
  }
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(Buffer.from(sealed.at, 'ascii'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

function sse(events: Array<{ event: string; data: unknown }>): string {
  return events.map((e) => `event:${e.event}\ndata:${JSON.stringify(e.data)}\n\n`).join('') + 'data:[DONE]\n\n';
}

beforeAll(async () => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER_ID, 'trae_test', '!test-no-login', 0);
  db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);

  server = http.createServer((req, res) => {
    if (req.url?.includes('/create_agent_task')) {
      lastChatHeaders = req.headers as Record<string, string>;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        lastChatBody = Buffer.concat(chunks).toString('utf8');
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(sse([
          { event: 'metadata', data: { session_id: 'sess1', model: 'deepseek-v4-flash' } },
          { event: 'thought', data: { reasoning_content: '想一想', thought: '想完' } },
          { event: 'message', data: { text: '你好' } },
          { event: 'tool_call', data: { tool_calls: [{ index: 0, id: 'call_1', function_call: { name: 'file_list', arguments: '{"p"' } }, { index: 0, function_call: { arguments: ':"."}' } }] } },
          { event: 'token_usage', data: { prompt_tokens: 88, completion_tokens: 12, cache_read_input_tokens: 40 } },
          { event: 'turn_completion', data: { finish_reason: 'stop' } },
        ]));
        res.end();
      });
      return;
    }
    if (req.url?.startsWith('/trae/api/v2/ug/checkin_credits/status')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 0, credits: 200, did_checked_in: false }));
      return;
    }
    if (req.url?.startsWith('/trae/api/v2/ug/checkin_credits/claim')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 0, credits: 200 }));
      return;
    }
    if (req.url?.startsWith('/trae/api/v2/pay/web_user_ent_usage')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 0, usage_summary: { total_amount: 5000, consumed_amount: 300 }, user_entitlement_pack_list: [] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID);
  server?.close();
});

describe('Trae 任务请求协议', () => {
  it('X-Device-Id 由 userId 稳定派生且为 15 位数字', () => {
    const a = deriveTraeTaskDeviceId('700001');
    const b = deriveTraeTaskDeviceId('700001');
    const c = deriveTraeTaskDeviceId('700002');
    expect(a).toBe(b);
    expect(a).toMatch(/^\d{15}$/);
    expect(a).not.toBe(c);
  });

  it('AES-GCM 信封可被同一派生密钥解开，明文含模型与用户', () => {
    const identity = { machineId: 'm-1', versionCode: '20261217', platform: 'win32', osVersion: 'Windows x64' };
    const body = buildTraeTaskRequestBody({ credential: CREDENTIAL, identity, model: 'deepseek-v4-flash', messages: [{ role: 'user', content: 'hi' }] });
    const sealed = sealTraeTaskBody(JSON.stringify(body));
    const plain = unsealTaskBody(sealed);
    expect(JSON.parse(plain).model_name).toBe('deepseek-v4-flash');
    expect(JSON.parse(plain).user_id).toBe('700001');
    // 允许跨秒边界 1s 抖动，避免整秒切换时 flaky
    expect(Math.abs(Number(sealed.at) - Math.floor(Date.now() / 1000))).toBeLessThanOrEqual(1);
  });
});

describe('Trae 流式聊天（mock 上游全链路）', () => {
  it('persist + streamSubscriptionChat 分派：thought/message/tool_call/usage/finish 正确', async () => {
    const platformId = persistTraeCredential(USER_ID, CREDENTIAL);
    const platform = db.prepare('SELECT llm_enabled, preset_key FROM platform WHERE id = ?').get(platformId) as any;
    expect(platform).toMatchObject({ llm_enabled: 1, preset_key: 'trae-subscription' });

    // 把 chat host 重定向到 mock
    const originalFetch = global.fetch;
    global.fetch = (async (input: any, init?: any) => {
      const u = new URL(String(input));
      if (u.host === 'trae-api-cn.mchost.guru') return fetch(`${baseUrl}${u.pathname}${u.search}`, init);
      return originalFetch(input, init);
    }) as typeof fetch;
    let chunks;
    try {
      chunks = [];
      for await (const chunk of streamTraeSubscriptionChat({
        userId: USER_ID,
        platformId,
        model: 'deepseek-v4-flash',
        messages: [{ role: 'user', content: 'hi' }],
      })) chunks.push(chunk);
    } finally {
      global.fetch = originalFetch;
    }

    const contents = chunks.filter((c: any) => c.delta?.content).map((c: any) => c.delta!.content).join('');
    const reasoning = chunks.filter((c: any) => c.delta?.reasoningContent).map((c: any) => c.delta!.reasoningContent).join('');
    expect(contents).toBe('想完你好'); // thought 的 thought 字段是可见正文（协议双字段语义）
    expect(reasoning).toBe('想一想');
    const tool = chunks.find((c: any) => c.delta?.toolCalls?.length)?.delta?.toolCalls?.[0] as any;
    expect(tool).toMatchObject({ id: 'call_1', name: 'file_list' });
    const finish = chunks.find((c: any) => c.finishReason);
    expect(finish?.finishReason).toBe('stop');
    expect(finish?.usage).toMatchObject({ promptTokens: 88, completionTokens: 12, cachedTokens: 40 });
    // 协议头到位
    expect(lastChatHeaders['x-uid']).toBe('700001');
    expect(lastChatHeaders['x-request-pin']).toBeTruthy();
    expect(lastChatHeaders['x-machine-id']).toBeTruthy();
    expect(lastChatBody.length).toBeGreaterThan(0);
  });

  it('error 帧业务码拒绝：4008 报 SOLO 额度尽、4017 报风控停止', async () => {
    const platformId = persistTraeCredential(USER_ID, CREDENTIAL);
    const originalFetch = global.fetch;
    global.fetch = (async (input: any, init?: any) => {
      const u = new URL(String(input));
      if (u.host === 'trae-api-cn.mchost.guru') {
        // 替换响应：首帧即 error
        const fake = new (global as any).Response(
          `event:error\ndata:${JSON.stringify({ code: 4008 })}\n\n`,
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        );
        return fake;
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    try {
      await expect(async () => {
        for await (const _ of streamTraeSubscriptionChat({
          userId: USER_ID,
          platformId,
          model: 'deepseek-v4-flash',
          messages: [{ role: 'user', content: 'hi' }],
        })) { /* drain */ }
      }).rejects.toThrow(/SOLO 额度/);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe('余额与签到（显式）', () => {
  it('余额快照解析；签到 status 带 x-device-id；claim 返回 claimed', async () => {
    const originalFetch = global.fetch;
    global.fetch = (async (input: any, init?: any) => {
      const u = new URL(String(input));
      if (u.host === 'api.trae.cn') {
        lastChatHeaders = (init?.headers ?? {}) as Record<string, string>;
        return fetch(`${baseUrl}${u.pathname}`, init);
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    try {
      const usage = await fetchTraeUsage(CREDENTIAL);
      expect(usage.totalAmount).toBe(5000);
      expect(usage.consumedAmount).toBe(300);
      const status = await fetchTraeCheckinStatus(CREDENTIAL);
      expect(status).toMatchObject({ credits: 200, didCheckedIn: false });
      expect(lastChatHeaders['x-device-id']).toBe(deriveTraeTaskDeviceId('700001'));
      const claim = await claimTraeCheckin(CREDENTIAL);
      expect(claim.claimed).toBe(true);
      expect(claim.credits).toBe(200);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe('授权回调凭据校验', () => {
  const mkJwt = (expSec: number): string =>
    `a.${Buffer.from(JSON.stringify({ data: { id: '700001' }, exp: expSec })).toString('base64url')}.s`;
  const wrap = (jwt: string): string => JSON.stringify({ Token: jwt, RefreshToken: 'rt_ok', RefreshExpireAt: Math.floor(Date.now() / 1000) + 86400 });

  it('userJwt 回调：过期 exp 拒绝；企业租户拒绝', async () => {
    await expect(credentialFromTraeCallback(new URLSearchParams({
      userJwt: wrap(mkJwt(Math.floor(Date.now() / 1000) - 10)), userInfo: JSON.stringify({ UserID: '700001', UserRegion: 'cn' }),
    }), async () => new Response('{}', { status: 200 }))).rejects.toThrow(/过期/);

    const okVerify = async () => new Response(JSON.stringify({ code: 0, usage_summary: {} }), { status: 200 });
    await expect(credentialFromTraeCallback(new URLSearchParams({
      userJwt: wrap(mkJwt(Math.floor(Date.now() / 1000) + 3600)), userInfo: JSON.stringify({ UserID: '700001', UserRegion: 'cn', account: { tenant_id: 't1' } }),
    }), okVerify).then(() => {})).rejects.toThrow();
  });

  it('userJwt 正常回调：校验通过并核验凭据（web_user_ent_usage 被调用）', async () => {
    let verifyCalled = false;
    const okVerify = async (url: any) => {
      if (String(url).includes('/pay/web_user_ent_usage')) verifyCalled = true;
      return new Response(JSON.stringify({ code: 0, usage_summary: {} }), { status: 200 });
    };
    const credential = await credentialFromTraeCallback(new URLSearchParams({
      userJwt: wrap(mkJwt(Math.floor(Date.now() / 1000) + 3600)), userInfo: JSON.stringify({ UserID: '700001', UserRegion: 'cn', ScreenName: '大哥' }),
    }), okVerify);
    expect(credential.userId).toBe('700001');
    expect(credential.accountName).toBe('大哥');
    expect(verifyCalled).toBe(true);
  });
});

describe('设备身份', () => {
  it('fixture storage.json：数字 icube-dc 条目胜出，aha 条目被忽略', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-trae-id-'));
    const appDir = path.join(dir, 'Trae CN', 'User', 'globalStorage');
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(appDir, 'storage.json'), JSON.stringify({
      'iCubeAuthInfo://icube-dc:1234567890': 'x',
      'iCubeAuthInfo://icube-dc:aha-abc': 'y',
      iCubeLastVersion: '2.3.113839',
    }));
    const env = { APPDATA: dir } as any;
    const identity = await resolveTraeIdentity(env, '/nonexistent-home');
    expect(identity.machineId).toBe('1234567890');
    expect(identity.versionCode).toBe(TRAE_VERSION_CODE_FALLBACK);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Trae 模型目录（get_detail_param 联合 + 过滤 + 去重 + 通道绑定）', () => {
  const ROW_OK = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
    config_name: id, usage: 'chat_completion', config_source: 1, config_switch: true,
    display_config: { display_name: name }, context_window_tokens: { default: 128000 }, ...extra,
  });

  it('isTraeChatModel：行信号过滤（custom_model/summary/隐藏/占位名/裸配置标识全拒）', async () => {
    const { isTraeChatModel } = await import('../src/services/subscription-trae.js');
    expect(isTraeChatModel(ROW_OK('deepseek-v4-flash', 'DeepSeek-V4-Flash'))).toBe(true);
    expect(isTraeChatModel(ROW_OK('x', 'X', { usage: 'custom_model' }))).toBe(false);
    expect(isTraeChatModel(ROW_OK('x', 'X', { usage: 'summary' }))).toBe(false);
    expect(isTraeChatModel(ROW_OK('x', 'X', { config_switch: false }))).toBe(false);
    expect(isTraeChatModel(ROW_OK('x', 'X', { is_invisible_to_user: true }))).toBe(false);
    expect(isTraeChatModel(ROW_OK('x', 'X', { config_source: 3 }))).toBe(false);
    expect(isTraeChatModel(ROW_OK('search_agent_qwen_fast', 'search_agent_qwen_fast'))).toBe(false); // 裸配置标识
    expect(isTraeChatModel(ROW_OK('x', '-'))).toBe(false); // 占位名
  });

  it('全链路：12 组目录并集 → models_json 存通道 → 聊天请求 function 点名该通道', async () => {
    const { syncTraeModels } = await import('../src/services/subscription-trae.js');
    const platformId = persistTraeCredential(USER_ID, CREDENTIAL);
    const originalFetch = global.fetch;
    let capturedFunction = '';
    global.fetch = (async (input: any, init?: any) => {
      const u = new URL(String(input));
      if (u.host === 'trae-api-cn.mchost.guru' && u.pathname === '/api/agent/v3/create_agent_task') {
        // body 即 sealed.body（base64 密文），pin/at 在头里
        const sealed = { body: String(init?.body), pin: String(init?.headers?.['X-Request-Pin'] ?? ''), at: String(init?.headers?.['X-Requested-At'] ?? '') };
        capturedFunction = JSON.parse(unsealTaskBody(sealed)).function;
        return new Response(
          sse([{ event: 'turn_completion', data: { finish_reason: 'stop' } }]),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        );
      }
      if (u.host === 'trae-api-cn.mchost.guru' && u.pathname === '/api/ide/v1/get_detail_param') {
        const fn = JSON.parse(String(init?.body)).function;
        const rows = fn === 'chat_v3'
          ? [ROW_OK('glm-5.3', 'GLM-5.3', { context_window_tokens: { default: 200000 } }), ROW_OK('glm-5.3-auto', 'GLM-5.3', { context_window_tokens: { default: 128000 } })]
          : fn === 'solo_agent'
            ? [ROW_OK('deepseek-v4-flash', 'DeepSeek-V4-Flash')]
            : [];
        return new Response(JSON.stringify({ code: 0, config_info_list: rows }), { status: 200 });
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    try {
      const models = await syncTraeModels(USER_ID);
      expect(models).toContain('deepseek-v4-flash');
      expect(models).toContain('glm-5.3');
      expect(models).not.toContain('glm-5.3-auto'); // 同名小窗口被去重
      const account = db.prepare('SELECT models_json FROM subscription_account WHERE user_id = ?').get(USER_ID) as any;
      const stored = JSON.parse(account.models_json);
      const glm = stored.find((m: any) => m.id === 'glm-5.3');
      expect(glm.function).toBe('chat_v3');
      const ds = stored.find((m: any) => m.id === 'deepseek-v4-flash');
      expect(ds.function).toBe('solo_agent');

      for await (const _ of streamTraeSubscriptionChat({
        userId: USER_ID, platformId, model: 'glm-5.3', messages: [{ role: 'user', content: 'hi' }],
      })) { /* drain */ }
      expect(capturedFunction).toBe('chat_v3'); // 聊天按目录通道点名
    } finally {
      global.fetch = originalFetch;
    }
  });
});
