import { createServer, type RequestListener, type Server } from 'node:http';
import crypto from 'node:crypto';
import type {
  SubscriptionAccountView,
  SubscriptionLoginStart,
  SubscriptionLoginStatus,
} from '@yan-zhi/shared';
import {
  CODEX_CALLBACK_PATH,
  buildCodexOAuthAttempt,
  exchangeCodexCode,
  fetchCodexUsage,
  listCodexModels,
} from './subscription-codex.js';
import {
  ensureCodexPlatform,
  listCodexAccounts,
  persistCodexSession,
  saveCodexAccountModels,
  saveCodexAccountUsage,
  syncCodexModels,
} from './subscription-store.js';

const FLOW_TIMEOUT_MS = 180_000;
const CALLBACK_PORTS = [1455, 1457] as const;

interface PendingCodexLogin {
  attemptId: string;
  userId: string;
  platformId: string;
  state: string;
  codeVerifier: string;
  redirectUri: string;
  status: SubscriptionLoginStatus;
  servers: Server[];
  timer: ReturnType<typeof setTimeout>;
}

const pending = new Map<string, PendingCodexLogin>();

function successPage(): string {
  return '<!doctype html><html><head><meta charset="utf-8"><title>登录成功</title></head>'
    + '<body style="font-family:system-ui,sans-serif;padding:32px"><h1>ChatGPT 登录成功</h1>'
    + '<p>可以关闭此页面并返回言智。</p></body></html>';
}

function failurePage(message: string): string {
  const safe = message.replace(/[<>&]/g, '');
  return '<!doctype html><html><head><meta charset="utf-8"><title>登录失败</title></head>'
    + `<body style="font-family:system-ui,sans-serif;padding:32px"><h1>ChatGPT 登录失败</h1>`
    + `<p>${safe}</p></body></html>`;
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.removeListener('error', onError);
      resolve();
    });
  });
}

async function bindCallbackServers(handler: RequestListener): Promise<{ port: number; servers: Server[] }> {
  let lastError: unknown;
  for (const port of CALLBACK_PORTS) {
    const servers: Server[] = [];
    let unusable = false;
    for (const host of ['127.0.0.1', '::1']) {
      const server = createServer(handler);
      try {
        await listen(server, port, host);
        servers.push(server);
      } catch (error: any) {
        server.close();
        if (error?.code === 'EADDRNOTAVAIL' || error?.code === 'EPROTONOSUPPORT') continue;
        lastError = error;
        unusable = true;
        break;
      }
    }
    if (!unusable && servers.length) return { port, servers };
    for (const server of servers) server.close();
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`Codex 登录回调端口 ${CALLBACK_PORTS.join('/')} 均不可用`);
}

function closeServers(attempt: PendingCodexLogin): void {
  for (const server of attempt.servers) {
    try {
      server.close();
      server.closeAllConnections();
    } catch {}
  }
  attempt.servers = [];
}

function retireAttempt(attempt: PendingCodexLogin): void {
  clearTimeout(attempt.timer);
  closeServers(attempt);
  const cleanup = setTimeout(() => pending.delete(attempt.attemptId), 5 * 60_000);
  cleanup.unref();
}

function failAttempt(attempt: PendingCodexLogin, error: unknown): void {
  if (attempt.status.status !== 'pending') return;
  attempt.status = {
    status: 'error',
    error: error instanceof Error ? error.message : String(error),
  };
  retireAttempt(attempt);
}

async function finishLogin(attempt: PendingCodexLogin, code: string): Promise<void> {
  if (attempt.status.status !== 'pending') return;
  try {
    const session = await exchangeCodexCode({
      code,
      codeVerifier: attempt.codeVerifier,
      redirectUri: attempt.redirectUri,
    });
    const [models, usage] = await Promise.all([
      listCodexModels(session),
      fetchCodexUsage(session).catch(() => undefined),
    ]);
    const account = persistCodexSession(
      attempt.userId,
      attempt.platformId,
      session,
      JSON.stringify(models),
      usage ? JSON.stringify(usage) : undefined,
    );
    const accountRow = listCodexAccounts(attempt.userId, attempt.platformId)
      .find((row) => row.account_key === session.accountId);
    if (accountRow) {
      saveCodexAccountModels(accountRow.id, models);
      if (usage) saveCodexAccountUsage(accountRow.id, usage);
    }
    syncCodexModels(attempt.userId, attempt.platformId, models);
    attempt.status = {
      status: 'success',
      account,
      modelCount: models.length,
    };
  } catch (error) {
    attempt.status = {
      status: 'error',
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    retireAttempt(attempt);
  }
}

function parseManualCallback(raw: string, expectedState: string): string {
  const value = raw.trim();
  let code = '';
  let state = '';
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value);
    code = url.searchParams.get('code') || '';
    state = url.searchParams.get('state') || '';
  } else if (value.includes('code=')) {
    const params = new URLSearchParams(value);
    code = params.get('code') || '';
    state = params.get('state') || '';
  } else {
    code = value;
  }
  if (!code || /\s/.test(code)) throw new Error('没有从粘贴内容中识别到授权码');
  if (state && state !== expectedState) throw new Error('授权回调 state 不匹配，请重新登录');
  return code;
}

export async function startCodexLogin(userId: string): Promise<SubscriptionLoginStart> {
  const active = Array.from(pending.values()).find((attempt) => attempt.userId === userId && attempt.status.status === 'pending');
  if (active) {
    clearTimeout(active.timer);
    closeServers(active);
    pending.delete(active.attemptId);
  }
  const { id: platformId } = ensureCodexPlatform(userId);
  const attemptId = crypto.randomUUID();

  let pendingAttempt!: PendingCodexLogin;
  const handler: RequestListener = (request, response) => {
    const url = new URL(request.url || '/', 'http://localhost');
    if (url.pathname !== CODEX_CALLBACK_PATH) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
      return;
    }
    const error = url.searchParams.get('error_description') || url.searchParams.get('error');
    if (error) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(failurePage(error));
      failAttempt(pendingAttempt, new Error(error));
      return;
    }
    if (url.searchParams.get('state') !== pendingAttempt.state) {
      response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('state mismatch');
      return;
    }
    const code = url.searchParams.get('code');
    if (!code) {
      response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('missing code');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(successPage());
    void finishLogin(pendingAttempt, code);
  };

  const bound = await bindCallbackServers(handler);
  const redirectUri = `http://localhost:${bound.port}${CODEX_CALLBACK_PATH}`;
  const oauthAttempt = buildCodexOAuthAttempt({ redirectUri, attemptId });
  const timer = setTimeout(() => {
    failAttempt(pendingAttempt, new Error('ChatGPT 登录超时，请重新发起'));
  }, FLOW_TIMEOUT_MS);
  timer.unref();
  pendingAttempt = {
    attemptId,
    userId,
    platformId,
    state: oauthAttempt.state,
    codeVerifier: oauthAttempt.codeVerifier,
    redirectUri,
    status: { status: 'pending' },
    servers: bound.servers,
    timer,
  };
  pending.set(attemptId, pendingAttempt);
  return { attemptId, authUrl: oauthAttempt.authorizeUrl, platformId };
}

export function getCodexLoginStatus(userId: string, attemptId: string): SubscriptionLoginStatus {
  const attempt = pending.get(attemptId);
  if (!attempt || attempt.userId !== userId) return { status: 'error', error: '登录尝试不存在或已过期' };
  return attempt.status;
}

export async function completeCodexLoginManually(input: {
  userId: string;
  attemptId: string;
  callback: string;
}): Promise<SubscriptionLoginStatus> {
  const attempt = pending.get(input.attemptId);
  if (!attempt || attempt.userId !== input.userId) {
    return { status: 'error', error: '登录尝试不存在或已过期' };
  }
  if (attempt.status.status !== 'pending') return attempt.status;
  try {
    await finishLogin(attempt, parseManualCallback(input.callback, attempt.state));
    return attempt.status;
  } catch (error) {
    failAttempt(attempt, error);
    return attempt.status;
  }
}

export function cancelCodexLogin(userId: string, attemptId: string): boolean {
  const attempt = pending.get(attemptId);
  if (!attempt || attempt.userId !== userId) return false;
  attempt.status = { status: 'error', error: '登录已取消' };
  retireAttempt(attempt);
  return true;
}
