// 腾讯系（CodeBuddy / WorkBuddy，copilot.tencent.com）本机登录态接入
// （2026-12-31 多渠道接入方案 P3 腾讯线，摸底来源：MIT 插件 evlon/dsh-codebuddy-models
//  与 EricFL1998/dsh-subscription-oauth，协议按其实现重写，版权口径见 ADR-0003 决策 7）。
//
// ★ 协议事实（源自上述 MIT 参考实现，2026-12-31 核读）：
//   - 后端 https://copilot.tencent.com；聊天 POST /v2/chat/completions（OpenAI 兼容 SSE：
//     choices[].delta content/reasoning_content/tool_calls + finish_reason + usage + [DONE]，
//     流末帧 usage.credit = 该轮真实计费积分）；
//   - 模型目录 GET /console/enterprises/{enterpriseId}/models；
//   - token 刷新 POST /v2/plugin/auth/token/refresh（x-refresh-token 头，body '{}'），
//     成功后把新 auth 原子写回本机 .info 文件——与桌面客户端自身行为一致；
//   - 凭据在本机桌面客户端登录文件：%LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\*.info
//     （JSON：auth.accessToken/refreshToken/expiresAt/domain + account.uid/enterpriseId/nickname）。
//
// ★ 合规口径：**只读本机用户自己的登录态，不做登录、不存密码、不自动化绕过风控**
//   ——与参考插件同一红线；token 刷新结果写回原文件属于客户端自身行为的复现。

import { promises as fs, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureGenericPlatform } from './subscription-generic-adapter.js';
import { TENCENT_BACKEND, TENCENT_CONFIG_USER_AGENT } from './subscription-tencent-protocol.js';

export { TENCENT_BACKEND, TENCENT_CONFIG_USER_AGENT };
/** x-domain 兜底值（auth 记录无 domain 时） */
export const TENCENT_DEFAULT_DOMAIN = 'www.codebuddy.cn';
const AUTH_RELATIVE = path.join('CodeBuddyExtension', 'Data', 'Public', 'auth');

/** 新版 WorkBuddy 把 *.info 里的令牌字段写成 $wbEncrypted 加密信封，后端只读不到明文 */
export const LOCAL_AUTH_ENCRYPTED = 'LOCAL_AUTH_ENCRYPTED';
export const LOCAL_AUTH_ENCRYPTED_MESSAGE =
  '本机 WorkBuddy 登录态已加密，无法只读导入；请用「官方授权登录」在浏览器登录一次，即可自动同步模型与额度。';
/** 官方设备码轮询「等待用户在浏览器完成登录」的状态码（实测 copilot.tencent.com） */
export const TENCENT_LOGIN_PENDING_CODE = 11217;
/**
 * 官方插件/CLI 设备码通道标识。
 * ★ 必须是 CLI：platform=workbuddy|codebuddy 打开的是桌面客户端自身登录页，
 *   登录成功后只写本机加密登录态，不会把 state 绑定到 /v2/plugin/auth/token；
 *   只有 platform=CLI 的 authUrl 完成登录后轮询才能换到 accessToken。
 */
export const TENCENT_DEVICE_PLATFORM = 'CLI';

export function isEncryptedField(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && (value as any).$wbEncrypted === 1 && typeof (value as any).envelope === 'string';
}

export class LocalAuthEncryptedError extends Error {
  readonly code = LOCAL_AUTH_ENCRYPTED;
  constructor() {
    super(LOCAL_AUTH_ENCRYPTED_MESSAGE);
    this.name = 'LocalAuthEncryptedError';
  }
}

/** 解析后的本机桌面登录态 */
export interface TencentLocalAuth {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  domain?: string;
  uid: string;
  enterpriseId: string;
  nickname?: string;
  file: string;
}

/** 候选登录目录（按平台），与桌面客户端存储位置一致 */
export function tencentAuthDirs(home: string = os.homedir(), localAppData?: string): string[] {
  if (process.platform === 'darwin') {
    return [path.join(home, 'Library', 'Application Support', 'CodeBuddyExtension', 'Data', 'Public', 'auth')];
  }
  if (process.platform === 'win32') {
    const local = localAppData ?? process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
    return [path.join(local, 'CodeBuddyExtension', 'Data', 'Public', 'auth')];
  }
  const xdg = process.env.XDG_DATA_HOME ?? path.join(home, '.local', 'share');
  return [path.join(xdg, 'CodeBuddyExtension', 'Data', 'Public', 'auth')];
}

/** 最近修改的 *.info 登录文件；没有返回 undefined */
export async function findNewestAuthFile(candidates?: string[]): Promise<string | undefined> {
  const dirs = candidates ?? tencentAuthDirs();
  let best: { file: string; mtime: number } | undefined;
  for (const dir of dirs) {
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.endsWith('.info')) continue;
      const file = path.join(dir, entry);
      try {
        const stat = await fs.stat(file);
        if (!best || stat.mtimeMs > best.mtime) best = { file, mtime: stat.mtimeMs };
      } catch {
        continue;
      }
    }
  }
  return best?.file;
}

/** 解析 .info 文件为登录态；缺 accessToken 抛可行动错误 */
export async function parseAuthFile(file: string): Promise<TencentLocalAuth> {
  let raw: any;
  try {
    raw = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    throw new Error(`无法读取腾讯登录文件 ${file}：${(error as Error).message}`);
  }
  const auth = raw?.auth ?? {};
  const account = raw?.account ?? {};
  if (isEncryptedField(auth.accessToken) || isEncryptedField(auth.refreshToken) || isEncryptedField(account.nickname)) {
    throw new LocalAuthEncryptedError();
  }
  const accessToken = typeof auth.accessToken === 'string' ? auth.accessToken : '';
  if (!accessToken) {
    throw new Error('腾讯登录文件缺少 accessToken，请先在 CodeBuddy / WorkBuddy 桌面端重新登录');
  }
  return {
    accessToken,
    refreshToken: typeof auth.refreshToken === 'string' ? auth.refreshToken : '',
    expiresAt: typeof auth.expiresAt === 'number' ? auth.expiresAt : 0,
    ...(typeof auth.domain === 'string' && auth.domain ? { domain: auth.domain } : {}),
    uid: typeof account.uid === 'string' ? account.uid : '',
    enterpriseId: typeof account.enterpriseId === 'string' ? account.enterpriseId : '',
    ...(typeof account.nickname === 'string' && account.nickname ? { nickname: account.nickname } : {}),
    file,
  };
}

/** 探测本机登录态（不刷新、不修改任何文件） */
export async function readLocalTencentAuth(candidates?: string[]): Promise<TencentLocalAuth | undefined> {
  const file = await findNewestAuthFile(candidates);
  if (!file) return undefined;
  try {
    return await parseAuthFile(file);
  } catch {
    return undefined;
  }
}

/** 预检用：区分「没找到登录文件」与「找到但已加密」，不泄露任何令牌或文件路径 */
export async function inspectLocalTencentAuth(
  candidates?: string[],
): Promise<{ found: boolean; encrypted: boolean; reason?: string }> {
  const file = await findNewestAuthFile(candidates);
  if (!file) return { found: false, encrypted: false };
  let raw: any;
  try {
    raw = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    return { found: false, encrypted: false, reason: `无法读取本机登录文件：${(error as Error).message}` };
  }
  const auth = raw?.auth ?? {};
  const account = raw?.account ?? {};
  if (isEncryptedField(auth.accessToken) || isEncryptedField(auth.refreshToken) || isEncryptedField(account.nickname)) {
    return { found: false, encrypted: true, reason: LOCAL_AUTH_ENCRYPTED_MESSAGE };
  }
  if (typeof auth.accessToken !== 'string' || !auth.accessToken) {
    return { found: false, encrypted: false, reason: '本机登录文件缺少 accessToken，请先在 WorkBuddy / CodeBuddy 桌面端重新登录' };
  }
  return { found: true, encrypted: false };
}

/** 按参考实现构造鉴权头（Bearer + x-user-id / x-enterprise-id / x-tenant-id / x-domain） */
export function buildTencentHeaders(auth: TencentLocalAuth): Record<string, string> {
  return {
    authorization: `Bearer ${auth.accessToken}`,
    'x-user-id': auth.uid,
    'x-enterprise-id': auth.enterpriseId,
    'x-tenant-id': auth.enterpriseId,
    'x-domain': auth.domain ?? TENCENT_DEFAULT_DOMAIN,
    'user-agent': 'yan-zhi/0.1.3 (subscription-generic)',
  };
}

/** 临期（<60s）或强制时调刷新端点，成功则原子写回 .info（与桌面端行为一致）；失败抛错 */
export async function refreshTencentToken(
  auth: TencentLocalAuth,
  force = false,
  fetchImpl: typeof fetch = fetch,
): Promise<TencentLocalAuth> {
  const nearExpiry = Date.now() + 60_000 >= auth.expiresAt;
  if (!nearExpiry && !force) return auth;
  if (!auth.refreshToken) throw new Error('腾讯登录文件缺少 refreshToken，请在桌面端重新登录后重新导入');
  const headers = buildTencentHeaders(auth);
  headers['x-refresh-token'] = auth.refreshToken;
  headers['x-auth-refresh-source'] = 'plugin';
  const response = await fetchImpl(`${TENCENT_BACKEND}/v2/plugin/auth/token/refresh`, {
    method: 'POST',
    headers,
    body: '{}',
  }).catch((error: Error) => {
    throw new Error(`刷新腾讯 token 网络失败：${error.message}`);
  });
  if (!response.ok) {
    throw new Error(`刷新腾讯 token 失败：HTTP ${response.status}，请在桌面端重新登录后重新导入`);
  }
  const payload = await response.json().catch(() => null) as any;
  const nextAuth = payload?.auth ?? payload ?? {};
  const accessToken = typeof nextAuth.accessToken === 'string' ? nextAuth.accessToken : '';
  if (!accessToken) throw new Error('刷新响应缺少 accessToken，请在桌面端重新登录后重新导入');
  const refreshed: TencentLocalAuth = {
    ...auth,
    accessToken,
    ...(typeof nextAuth.refreshToken === 'string' && nextAuth.refreshToken ? { refreshToken: nextAuth.refreshToken } : {}),
    expiresAt: typeof nextAuth.expiresAt === 'number' ? nextAuth.expiresAt : Date.now() + 3600_000,
    ...(typeof nextAuth.domain === 'string' && nextAuth.domain ? { domain: nextAuth.domain } : {}),
  };
  // 原子写回（临时文件 + rename），保持桌面端可读的同一 JSON 形状；官方授权登录态无本机文件，跳过
  if (auth.file) {
    try {
      const raw = JSON.parse(await fs.readFile(auth.file, 'utf8'));
      raw.auth = { ...(raw.auth ?? {}), accessToken: refreshed.accessToken, refreshToken: refreshed.refreshToken, expiresAt: refreshed.expiresAt, ...(refreshed.domain ? { domain: refreshed.domain } : {}) };
      const tmp = `${auth.file}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(raw, null, 2), 'utf8');
      await fs.rename(tmp, auth.file);
    } catch {
      // 写回失败不阻断接入——桌面端下次登录会重写；仅本进程内使用新 token
    }
  }
  return refreshed;
}

/** 拉模型目录：个人账号走 /v3/config（按账号身份下发），企业号追加企业目录；失败返回空 */
export async function fetchTencentModelIds(
  auth: TencentLocalAuth,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const ids: string[] = [];
  const seen = new Set<string>();
  const push = (list: any[]): void => {
    for (const row of list) {
      const id = String(row?.id ?? row?.model_id ?? row?.modelId ?? '').trim();
      if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
    }
  };
  // 个人账号 enterpriseId 为空，/console/enterprises/{eid}/models 不可用；
  // 官方 /v3/config 按 Bearer + x-user-id 身份下发可用模型目录。
  try {
    const response = await fetchImpl(`${TENCENT_BACKEND}/v3/config`, {
      headers: {
        ...buildTencentHeaders(auth),
        'user-agent': TENCENT_CONFIG_USER_AGENT,
        accept: 'application/json',
      },
    });
    if (response.ok) {
      const payload = await response.json().catch(() => null) as any;
      const data = payload?.data ?? payload ?? {};
      if (Array.isArray(data?.models)) push(data.models);
    }
  } catch { /* 不影响企业目录兜底 */ }
  if (auth.enterpriseId) {
    const url = `${TENCENT_BACKEND}/console/enterprises/${encodeURIComponent(auth.enterpriseId)}/models`;
    try {
      const response = await fetchImpl(url, {
        headers: { ...buildTencentHeaders(auth), 'user-agent': TENCENT_CONFIG_USER_AGENT, accept: 'application/json' },
      });
      if (response.ok) {
        const payload = await response.json().catch(() => null) as any;
        const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.data) ? payload.data : (Array.isArray(payload?.models) ? payload.models : []));
        push(list);
      }
    } catch { /* 目录拉取失败返回已拿到的模型 */ }
  }
  return ids;
}

/** 官方设备码授权的无鉴权头（与 WorkBuddy 客户端登录流程一致） */
function tencentAuthStateHeaders(): Record<string, string> {
  return {
    'content-type': 'application/json',
    'X-No-Authorization': 'true',
    'X-No-User-Id': 'true',
    'X-No-Enterprise-Id': 'true',
    'X-No-Department-Info': 'true',
    'X-No-Tenant-Id': 'true',
  };
}

/** 从 set-cookie 中提取上游路由粘滞 Cookie；state 与 token 轮询必须复用同一份（否则可能一直 11217） */
export function extractAuthCookie(response: Response): string | undefined {
  const raw = response.headers.get('set-cookie');
  if (!raw) return undefined;
  const match = raw.match(/tgw_l7_route=[^;,\s]+/);
  return match?.[0];
}

/** 发起腾讯系官方设备码授权：返回 state + 浏览器登录链接（用户人工扫码/登录，不碰本机加密文件） */
export async function startTencentDeviceLogin(
  platform: 'workbuddy' | 'codebuddy',
  fetchImpl: typeof fetch = fetch,
): Promise<{
  state: string;
  authUrl: string;
  platform: 'workbuddy' | 'codebuddy';
  expiresAt: number;
  cookie?: string;
}> {
  const response = await fetchImpl(`${TENCENT_BACKEND}/v2/plugin/auth/state?platform=${TENCENT_DEVICE_PLATFORM}`, {
    method: 'POST',
    headers: tencentAuthStateHeaders(),
    body: '{}',
  }).catch((error: Error) => {
    throw new Error(`发起腾讯官方授权失败：${error.message}`);
  });
  if (!response.ok) throw new Error(`发起腾讯官方授权失败：HTTP ${response.status}`);
  const payload = await response.json().catch(() => null) as any;
  const data = payload?.data?.data ?? payload?.data ?? {};
  const state = typeof data.state === 'string' ? data.state : '';
  const authUrl = typeof data.authUrl === 'string' ? data.authUrl : '';
  if (!state || !authUrl) throw new Error('腾讯官方授权响应缺少 state 或登录链接，请稍后重试');
  return { state, authUrl, platform, expiresAt: Date.now() + 10 * 60_000, cookie: extractAuthCookie(response) };
}

/** 轮询官方设备码授权：未登录返回 pending:true；完成后返回可直接落库的登录态 */
export async function pollTencentDeviceLogin(
  state: string,
  fetchImpl: typeof fetch = fetch,
  cookie?: string,
): Promise<{ pending: true } | { pending: false; auth: TencentLocalAuth }> {
  const headers = { ...tencentAuthStateHeaders(), ...(cookie ? { cookie } : {}) };
  const response = await fetchImpl(`${TENCENT_BACKEND}/v2/plugin/auth/token?state=${encodeURIComponent(state)}`, {
    headers,
  }).catch((error: Error) => {
    throw new Error(`轮询腾讯官方授权失败：${error.message}`);
  });
  if (!response.ok) throw new Error(`轮询腾讯官方授权失败：HTTP ${response.status}`);
  const payload = await response.json().catch(() => null) as any;
  const data = payload?.data?.data ?? payload?.data ?? {};
  if (payload?.code === TENCENT_LOGIN_PENDING_CODE || !data?.accessToken) return { pending: true };
  if (payload?.code && payload.code !== 0) {
    throw new Error(`腾讯官方授权失败：${payload.msg || `code ${payload.code}`}`);
  }
  const token: any = {
    accessToken: String(data.accessToken),
    refreshToken: typeof data.refreshToken === 'string' ? data.refreshToken : '',
    expiresAt: typeof data.expiresAt === 'number'
      ? data.expiresAt
      : Date.now() + (typeof data.expiresIn === 'number' ? data.expiresIn : 3600) * 1000,
    domain: typeof data.domain === 'string' && data.domain ? data.domain : TENCENT_DEFAULT_DOMAIN,
    file: '',
  };
  // 账号信息（uid / enterpriseId / nickname）：官方 CLI 端点 /v2/plugin/login/account，拿不到不阻断模型接入
  try {
    const accRes = await fetchImpl(
      `${TENCENT_BACKEND}/v2/plugin/login/account?state=${encodeURIComponent(state)}`,
      { headers: { authorization: `Bearer ${token.accessToken}`, 'x-domain': token.domain, ...(cookie ? { cookie } : {}) } },
    );
    if (accRes.ok) {
      const accPayload = await accRes.json().catch(() => null) as any;
      const acc = accPayload?.data?.data ?? accPayload?.data ?? accPayload ?? {};
      token.uid = typeof acc.uid === 'string' ? acc.uid : '';
      token.enterpriseId = typeof acc.enterpriseId === 'string' ? acc.enterpriseId : '';
      token.nickname = typeof acc.nickname === 'string' ? acc.nickname : undefined;
    }
  } catch { /* 账号明细失败不影响 token 落库 */ }
  return { pending: false, auth: token as TencentLocalAuth };
}

/** 把一份腾讯登录态落库为 generic 平台并同步模型目录（本机导入与官方授权共用唯一实现） */
export async function ensureTencentFromAuth(
  userId: string,
  presetKey: 'codebuddy-subscription' | 'workbuddy-subscription',
  auth: TencentLocalAuth,
  options?: { fetchImpl?: typeof fetch; modelIds?: string[] },
): Promise<{ platformId: string; enabled: boolean; models: string[]; account: string; file: string; refreshed: boolean }> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const before = auth.accessToken;
  const fresh = await refreshTencentToken(auth, false, fetchImpl);
  const refreshed = fresh.accessToken !== before;
  const headers = buildTencentHeaders(fresh);
  const dirModels = options?.modelIds?.length ? [] : await fetchTencentModelIds(fresh, fetchImpl);
  const modelIds = options?.modelIds?.length ? options.modelIds : dirModels;
  const result = await ensureGenericPlatform(userId, presetKey, {
    baseUrl: TENCENT_BACKEND,
    apiKey: fresh.accessToken,
    headers,
    ...(modelIds.length ? { modelIds } : {}),
    ...(fresh.nickname ? { displayName: `腾讯 ${fresh.nickname}` } : {}),
  });
  return {
    ...result,
    account: fresh.nickname || fresh.uid || 'local',
    file: fresh.file,
    refreshed,
  };
}

/**
 * 从本机桌面登录态接入腾讯系渠道（幂等）：
 * 读最新 .info → 临期刷新 → 建平台（generic，带 x-* 鉴权头）→ 拉目录同步模型。
 */
export async function ensureTencentFromLocal(
  userId: string,
  presetKey: 'codebuddy-subscription' | 'workbuddy-subscription',
  options?: { candidates?: string[]; fetchImpl?: typeof fetch; modelIds?: string[] },
): Promise<{ platformId: string; enabled: boolean; models: string[]; account: string; file: string; refreshed: boolean }> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const file = await findNewestAuthFile(options?.candidates);
  if (!file) {
    throw new Error('本机未找到 CodeBuddy / WorkBuddy 桌面端登录文件，请先在桌面客户端登录或使用官方授权');
  }
  const auth = await parseAuthFile(file);
  return ensureTencentFromAuth(userId, presetKey, auth, { fetchImpl, modelIds: options?.modelIds });
}
