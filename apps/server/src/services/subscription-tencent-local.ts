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

/** CodeBuddy 腾讯后端（CodeBuddy 与 WorkBuddy 国内版同源） */
export const TENCENT_BACKEND = 'https://copilot.tencent.com';
/** x-domain 兜底值（auth 记录无 domain 时） */
export const TENCENT_DEFAULT_DOMAIN = 'www.codebuddy.cn';
const AUTH_RELATIVE = path.join('CodeBuddyExtension', 'Data', 'Public', 'auth');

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
  // 原子写回（临时文件 + rename），保持桌面端可读的同一 JSON 形状
  try {
    const raw = JSON.parse(await fs.readFile(auth.file, 'utf8'));
    raw.auth = { ...(raw.auth ?? {}), accessToken: refreshed.accessToken, refreshToken: refreshed.refreshToken, expiresAt: refreshed.expiresAt, ...(refreshed.domain ? { domain: refreshed.domain } : {}) };
    const tmp = `${auth.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(raw, null, 2), 'utf8');
    await fs.rename(tmp, auth.file);
  } catch {
    // 写回失败不阻断接入——桌面端下次登录会重写；仅本进程内使用新 token
  }
  return refreshed;
}

/** 拉模型目录：GET /console/enterprises/{enterpriseId}/models；宽松解析，失败返回空（用户可手填 modelIds） */
export async function fetchTencentModelIds(
  auth: TencentLocalAuth,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  if (!auth.enterpriseId) return [];
  const url = `${TENCENT_BACKEND}/console/enterprises/${encodeURIComponent(auth.enterpriseId)}/models`;
  try {
    const response = await fetchImpl(url, { headers: { ...buildTencentHeaders(auth), accept: 'application/json' } });
    if (!response.ok) return [];
    const payload = await response.json().catch(() => null) as any;
    const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.data) ? payload.data : (Array.isArray(payload?.models) ? payload.models : []));
    return list
      .map((row: any) => String(row?.id ?? row?.model_id ?? row?.modelId ?? '').trim())
      .filter(Boolean);
  } catch {
    return [];
  }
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
    throw new Error('本机未找到 CodeBuddy / WorkBuddy 桌面端登录文件，请先在桌面客户端登录');
  }
  let auth = await parseAuthFile(file);
  const before = auth.accessToken;
  auth = await refreshTencentToken(auth, false, fetchImpl);
  const refreshed = auth.accessToken !== before;
  const headers = buildTencentHeaders(auth);
  const dirModels = options?.modelIds?.length ? [] : await fetchTencentModelIds(auth, fetchImpl);
  const modelIds = options?.modelIds?.length ? options.modelIds : dirModels;
  const result = await ensureGenericPlatform(userId, presetKey, {
    baseUrl: TENCENT_BACKEND,
    apiKey: auth.accessToken,
    headers,
    ...(modelIds.length ? { modelIds } : {}),
    ...(auth.nickname ? { displayName: `腾讯 ${auth.nickname}` } : {}),
  });
  return {
    ...result,
    account: auth.nickname || auth.uid || 'local',
    file,
    refreshed,
  };
}
