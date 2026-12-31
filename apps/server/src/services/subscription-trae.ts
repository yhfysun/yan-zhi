// Trae CN 订阅 provider（2026-12-31 多渠道接入方案 P3 Trae 线）。
//
// ★ 协议来源：MIT 插件 Kaiii-create/dsh-trae-suite（lib/protocol.js | protocol-solo.js |
//   agent-task.js | identity.js | usage.js），按言智 ChatChunk / subscription_account
//   契约重写；版权口径见 ADR-0003 决策 7（保留来源注记，代码许可不替代上游服务条款）。
//
// ★ 协议事实（源自参考实现，2026-12-31 核读）：
//   - 授权：官方页 https://www.trae.cn/authorization?client_id=ono9krqynydwx5&...，
//     回调 http://127.0.0.1:{port}/authorize；query 带 userJwt/userInfo（或 code→
//     POST /cloudide/api/v3/trae/oauth/ExchangeToken 兑换）；凭据校验
//     POST /trae/api/v2/pay/web_user_ent_usage（Authorization: Cloud-IDE-JWT <token>）；
//   - 聊天：POST https://trae-api-cn.mchost.guru/api/agent/v3/create_agent_task，
//     请求体经 AES-256-GCM 封装（基钥 XOR 8 字节盐派生，AAD=unix 秒，nonce|ct|tag→base64，
//     X-Request-Pin/X-Requested-At 头回传）；X-Device-Id 由 userId 稳定派生（15 位数字）；
//   - SSE：event 帧 thought/message/tool_call/token_usage/turn_completion/metadata/
//     timing_cost/error；error 帧带业务码（1001 凭据 / 3004 队列 / 4008 SOLO 额度尽 /
//     4011 限速 / 4017 风控 / 1005 付费模型 / 4001 通道不符）；
//   - 余额：POST /trae/api/v2/pay/web_user_ent_usage（require_usage:true）；
//     签到：POST /trae/api/v2/ug/checkin_credits/status|claim（claim 需 x-device-id，
//     did_checked_in 按设备判定）；
//   - 设备身份：读本机 Trae 安装的 storage.json（%APPDATA%/Trae CN|TRAE SOLO CN/User/
//     globalStorage/storage.json）的 `iCubeAuthInfo://icube-dc:` 条目——上游只认**数字**条目，
//     `aha-` 前缀与 telemetry UUID 都会被 4011 拒；无安装时回退机器稳定哈希。
//
// ★ 合规口径：授权走官方页面由用户人工完成；签到只经显式开关（动的是账号资产）；
//   不自动化绕过风控——被 4017 拒时直接停止该请求。

import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { db } from '../db.js';
import { encrypt, decrypt } from '../utils/crypto.js';
import { syncCodexModels } from './subscription-store.js';
import type { SubscriptionStreamInput } from './subscription-adapters.js';

/* ---------------- 常量（与官方桌面/CLI 客户端一致的公开口径） ---------------- */

export const TRAE_CLIENT_ID = 'ono9krqynydwx5';
export const TRAE_AUTH_HOST = 'https://api.trae.cn';
export const TRAE_CHAT_HOST = 'https://trae-api-cn.mchost.guru';
export const TRAE_CREATE_TASK_PATH = '/api/agent/v3/create_agent_task';
export const TRAE_DIRECTORY_PATH = '/api/ide/v1/get_detail_param';
export const TRAE_VERIFY_PATH = '/trae/api/v2/pay/web_user_ent_usage';
export const TRAE_CHECKIN_STATUS_PATH = '/trae/api/v2/ug/checkin_credits/status';
export const TRAE_CHECKIN_CLAIM_PATH = '/trae/api/v2/ug/checkin_credits/claim';
export const TRAE_EXCHANGE_PATH = '/cloudide/api/v3/trae/oauth/ExchangeToken';

const TRAE_APP_ID = '6eefa01c-1036-4c7e-9ca5-d891f63bfcd8';
const TRAE_AGENT_VERSION = '3.4.42';
const TRAE_AGENT_VERSION_CODE = '20261217';
export const TRAE_TASK_BASE_KEY = Buffer.from(
  '6195f24ca4d430f8a4833de7db8dac37d148a084e7464a351ffa68585c16b955',
  'hex',
);

/** 目录拉取前的建议模型清单（社区口径，仅提示；目录自动拉取后续轮迭代） */
export const TRAE_DEFAULT_MODEL_IDS = ['deepseek-v4-flash', 'glm-5.3', 'kimi-k3', 'doubao-seed-2.0-pro'];

/** Trae 业务码 → 可行动文案（绝不回显上游可能含请求内容的 message） */
const TRAE_CODE_HINTS: Record<number, string> = {
  1001: '凭据未被接受，请重新授权',
  1005: '该模型需要账号的付费套餐',
  3004: 'Trae 对该账号的共享请求队列限流，请稍后重试',
  4001: 'Trae 不通过当前通道提供该模型',
  4008: '该账号的 SOLO 额度已用尽',
  4011: 'Trae 对该账号限速（非余额耗尽）',
  4017: 'Trae 风控限制了该账号，本轮已停止',
};

/** 账号级失败码（换号/冷却语义）；4017 风控必须停止，不重试 */
export const TRAE_ACCOUNT_FAILURES = new Set([1001, 3004, 4008, 4011]);

/* ---------------- 凭据与身份 ---------------- */

export interface TraeCredential {
  accessToken: string;
  refreshToken: string;
  userId: string;
  accountName?: string;
  expiresAtMs: number;
  refreshExpiresAtMs?: number;
  edition: 'cn';
}

export interface TraeIdentity {
  machineId: string;
  versionCode: string;
  platform: string;
  osVersion?: string;
}

/** iCubeAuthInfo 设备中心条目前缀（上游只认数字条目） */
const ICUBE_DC_PREFIX = 'iCubeAuthInfo://icube-dc:';
/** Trae 安装目录名（最新代次在前） */
const TRAE_APP_NAMES = ['Trae CN', 'TRAE SOLO CN'];
export const TRAE_VERSION_CODE_FALLBACK = '20260716';

/** 本机 Trae 安装的 storage.json 候选（只认 CN/SOLO CN 国内版） */
function traeStorageCandidates(platform = process.platform, home = homedir(), env = process.env): string[] {
  const out: string[] = [];
  if (platform === 'win32') {
    const roaming = env.APPDATA || join(home, 'AppData', 'Roaming');
    for (const name of TRAE_APP_NAMES) out.push(join(roaming, name, 'User', 'globalStorage', 'storage.json'));
  } else if (platform === 'darwin') {
    const support = join(home, 'Library', 'Application Support');
    for (const name of TRAE_APP_NAMES) out.push(join(support, name, 'User', 'globalStorage', 'storage.json'));
  } else {
    const config = env.XDG_CONFIG_HOME || join(home, '.config');
    for (const name of TRAE_APP_NAMES) out.push(join(config, name, 'User', 'globalStorage', 'storage.json'));
  }
  return out;
}

/** 数字设备中心条目优先（aha 前缀被上游拒绝）；无唯一解回退 telemetry.devDeviceId，再回退机器哈希 */
function canonicalDeviceCenterEntry(storage: Record<string, string>): string | undefined {
  const entries = Object.keys(storage)
    .filter((key) => key.startsWith(ICUBE_DC_PREFIX))
    .map((key) => key.slice(ICUBE_DC_PREFIX.length))
    .filter((suffix) => suffix !== '');
  const numeric = entries.filter((suffix) => /^\d+$/.test(suffix));
  if (numeric.length === 1) return numeric[0];
  if (entries.length === 1) return entries[0];
  return undefined;
}

export function normalizeVersionCode(buildVersion: string | undefined): string {
  const trimmed = typeof buildVersion === 'string' ? buildVersion.trim() : '';
  return trimmed && /^\d+$/.test(trimmed) ? trimmed : TRAE_VERSION_CODE_FALLBACK;
}

/** 机器稳定哈希（无 Trae 安装时的兜底设备身份） */
function machineHash(platform = process.platform): string {
  const seed = [homedir(), platform, process.env.COMPUTERNAME ?? process.env.HOSTNAME ?? ''].join('\0');
  return createHash('sha256').update(seed, 'utf8').digest('hex');
}

/** 读本机 Trae 设备身份；无安装回退稳定哈希（授权/聊天都必须带对 machineId） */
export async function resolveTraeIdentity(env = process.env, home = homedir()): Promise<TraeIdentity> {
  const platform = process.platform;
  let machineId: string | undefined;
  let versionCode = TRAE_VERSION_CODE_FALLBACK;
  for (const file of traeStorageCandidates(platform, home, env)) {
    try {
      const storage = JSON.parse(await readFile(file, 'utf8')) as Record<string, string>;
      const entry = canonicalDeviceCenterEntry(storage);
      if (entry !== undefined && !machineId) machineId = entry;
      const build = typeof storage.iCubeLastVersion === 'string' ? storage.iCubeLastVersion : undefined;
      if (build) versionCode = normalizeVersionCode(build);
      if (machineId) break;
    } catch {
      continue;
    }
  }
  if (!machineId) {
    // telemetry.devDeviceId 兜底（无法读到时用机器哈希，保证同机稳定）
    machineId = machineHash(platform).slice(0, 32);
  }
  const osName = platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : 'Linux';
  return {
    machineId,
    versionCode,
    platform,
    osVersion: `${osName} ${process.arch}`,
  };
}

/** create_agent_task 的 X-Device-Id：userId 稳定派生的 15 位数字（与官方客户端绑定口径一致） */
export function deriveTraeTaskDeviceId(userId: string): string {
  const prefix = `devid:${String(userId)}`;
  const bytes: number[] = [];
  for (let counter = 0; bytes.length < 15; counter++) {
    const index = Buffer.alloc(4);
    index.writeUInt32BE(counter >>> 0);
    const digest = createHash('sha256').update(prefix, 'utf8').update(index).digest();
    for (const byte of digest) {
      bytes.push(byte);
      if (bytes.length === 15) break;
    }
  }
  return bytes.map((byte) => String(byte % 10)).join('');
}

/* ---------------- 授权 ---------------- */

/** 官方授权页 URL（用户人工完成；回调回本机） */
export function buildTraeAuthorizationUrl(
  callbackUrl: string,
  identity: TraeIdentity,
  traceId: string,
): string {
  const query = new URLSearchParams({
    login_version: '1',
    auth_from: 'solo',
    login_channel: 'native_ide',
    plugin_version: '2.3.24254',
    auth_type: 'local',
    client_id: TRAE_CLIENT_ID,
    redirect: '0',
    login_trace_id: traceId,
    auth_callback_url: callbackUrl,
    machine_id: identity.machineId,
    device_id: identity.machineId,
    x_device_id: identity.machineId,
    x_machine_id: identity.machineId,
    x_device_brand: 'Windows PC',
    x_device_type: 'windows',
    x_os_version: 'Windows',
    x_env: '',
    x_app_version: '3.3.65',
    x_app_type: 'stable',
    hide_saas_login: 'true',
  });
  return `https://www.trae.cn/authorization?${query}`;
}

async function postTraeJson(
  path: string,
  body: unknown,
  extraHeaders: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<any> {
  const response = await fetchImpl(`${TRAE_AUTH_HOST}${path}`, {
    method: 'POST',
    headers: {
      Authorization: 'Cloud-IDE-JWT',
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0',
      Origin: 'https://www.trae.cn',
      Referer: 'https://www.trae.cn/',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  } as any).catch((error: Error) => {
    throw new Error(`连接 Trae 官方接口失败：${error.message}`);
  });
  const text = await response.text();
  let payload: any;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`Trae 官方接口未返回 JSON（HTTP ${response.status}）`);
  }
  const code = payload?.code ?? payload?.Code;
  if (!response.ok || (code !== undefined && String(code) !== '0')) {
    const safe = /^\d{1,8}$/.test(String(code)) ? `，业务码 ${code}` : '';
    throw new Error(`Trae 官方接口未通过（HTTP ${response.status}${safe}）`);
  }
  return payload;
}

function decodeTraeJwt(token: string): any {
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('未收到有效的三段式登录 JWT');
  }
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    throw new Error('登录 JWT 无法解析');
  }
}

/** 只读凭据核验：一次余额查询（无生成、无签到、不耗额度） */
export async function verifyTraeCredential(credential: TraeCredential, fetchImpl: typeof fetch = fetch): Promise<void> {
  const payload = await postTraeJson(
    TRAE_VERIFY_PATH,
    { require_usage: true },
    { Authorization: `Cloud-IDE-JWT ${credential.accessToken}` },
    fetchImpl,
  );
  const ok = payload?.usage_summary && typeof payload.usage_summary === 'object';
  const packs = Array.isArray(payload?.user_entitlement_pack_list);
  if (!ok && !packs) throw new Error('Trae 账号查询返回结构无法确认认证成功');
}

/** 回调 query → 校验后的凭据（区域/客户端/身份/过期/企业租户五道闸，照参考实现口径） */
export async function credentialFromTraeCallback(
  query: URLSearchParams,
  fetchImpl: typeof fetch = fetch,
): Promise<TraeCredential> {
  if (query.has('error')) throw new Error('官网没有完成授权，请重新发起');
  let userInfo: any = {};
  try {
    userInfo = JSON.parse(query.get('userInfo') || '{}');
  } catch {
    userInfo = {};
  }
  const regionRaw = userInfo.UserRegion ?? userInfo.userRegion ?? query.get('userRegion') ?? query.get('region');
  const regionName = typeof regionRaw === 'object' && regionRaw ? regionRaw.region : regionRaw;
  if (regionName && !['cn', 'china'].includes(String(regionName).toLowerCase())) {
    throw new Error('仅支持 Trae 国内版个人账号，已拒绝其他区域');
  }
  const clientId = query.get('clientId') || query.get('clientID') || TRAE_CLIENT_ID;
  if (clientId !== TRAE_CLIENT_ID) throw new Error('授权客户端不匹配，已停止');

  let accessToken = '';
  let refreshToken = query.get('refreshToken') || '';
  if (query.has('userJwt')) {
    // userJwt 是官方回传的 JSON 字符串（含 Token/RefreshToken），不是 JWT 本体
    let jwt: any;
    try {
      jwt = JSON.parse(query.get('userJwt') || '{}');
    } catch {
      throw new Error('回调 userJwt 无法解析');
    }
    if (!jwt || typeof jwt !== 'object') throw new Error('回调 userJwt 结构无法识别');
    accessToken = String(jwt.Token ?? jwt.token ?? '');
    refreshToken = String(jwt.RefreshToken ?? jwt.refreshToken ?? '') || refreshToken;
  }
  if (!accessToken && !refreshToken) {
    throw new Error('回调中没有可用的凭据（授权码流程暂不支持）');
  }
  if (!accessToken) {
    const payload = await postTraeJson(
      TRAE_EXCHANGE_PATH,
      {
        ClientID: TRAE_CLIENT_ID,
        ClientSecret: '-',
        RefreshToken: refreshToken,
        UserID: String(userInfo.UserID ?? userInfo.userId ?? query.get('userId') ?? ''),
      },
      { 'Content-Type': 'application/json' },
      fetchImpl,
    );
    const result = payload?.Result ?? payload?.result;
    if (!result || typeof result !== 'object') throw new Error('官网未返回可识别的令牌兑换结果');
    accessToken = String(result.Token ?? result.token ?? '');
    refreshToken = String(result.RefreshToken ?? result.refreshToken ?? '') || refreshToken;
  }
  if (!refreshToken) throw new Error('官方兑换结果缺少可用的刷新令牌');

  const claims = decodeTraeJwt(accessToken);
  const claimIds = [claims?.data?.id, claims?.data?.user_id, claims?.user_id]
    .filter((v: unknown) => v !== undefined && v !== null && v !== '')
    .map(String);
  const claimId = claimIds[0] || '';
  if (!claimId) throw new Error('Token 内没有可识别的账号 ID；未保存');
  const infoId = String(userInfo.UserID ?? userInfo.userId ?? query.get('userId') ?? '');
  if (infoId && infoId !== claimId) throw new Error('Token 与回传账号身份不一致；已停止保存');
  const expiresAtMs = Number(claims?.exp) > 0 ? Number(claims.exp) * (Number(claims.exp) < 1e11 ? 1000 : 1) : 0;
  if (expiresAtMs <= Date.now() + 30_000) throw new Error('官网返回的访问令牌已过期，请重新授权');
  const scopes = [query.get('scope'), userInfo.Scope, userInfo.scope].map((v) => String(v ?? '').trim().toLowerCase());
  if (scopes.includes('saas') || String(userInfo.account?.tenant_id ?? '').trim()) {
    throw new Error('目前只写入个人账号，不处理企业租户');
  }
  const credential: TraeCredential = {
    accessToken,
    refreshToken,
    userId: claimId,
    accountName: String(userInfo.ScreenName ?? userInfo.screenName ?? userInfo.username ?? claimId).slice(0, 64),
    expiresAtMs,
    edition: 'cn',
  };
  await verifyTraeCredential(credential, fetchImpl);
  return credential;
}

/* ---------------- 聊天：AES-GCM 信封 + SSE 帧 → ChatChunk ---------------- */

const TRAE_ID = (bytes = 16) => randomBytes(bytes).toString('hex');

function traeContentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part: any) => (typeof part === 'string' ? part : (typeof part?.text === 'string' ? part.text : (typeof part?.content === 'string' ? part.content : ''))))
    .filter(Boolean)
    .join('\n');
}

function traeFlattenMessages(messages: unknown[], system: string): { prompt: string; system: string } {
  const systemParts = system ? [system] : [];
  const blocks: string[] = [];
  for (const message of messages ?? []) {
    const m = message as any;
    const role = String(m?.role ?? 'user').toLowerCase();
    const text = traeContentToText(m?.content);
    if (role === 'system' || role === 'developer') {
      if (text) systemParts.push(text);
    } else if (role === 'user') {
      blocks.push(`User: ${text}`);
    } else if (role === 'assistant') {
      blocks.push(text ? `Assistant: ${text}` : 'Assistant:');
    } else {
      blocks.push(`${role}: ${text}`);
    }
  }
  return { prompt: blocks.join('\n\n'), system: [...new Set(systemParts)].join('\n\n') };
}

function traeDayInfo(now = new Date()): { date: string; stamp: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'long',
    }).formatToParts(now).map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    stamp: `${parts.year}${parts.month}${parts.day} 00:00:00, ${parts.weekday}`,
  };
}

/** 官方 3.4.x 的任务请求明文体（字段为协议必需，勿删减） */
export function buildTraeTaskRequestBody(input: {
  credential: TraeCredential;
  identity: TraeIdentity;
  model: string;
  messages: unknown[];
  system?: string;
  /** 模型所属目录通道（模型只能通过列出它的 function 调用；缺省 solo_agent） */
  function?: string;
}): Record<string, unknown> {
  if (!input.model) throw new Error('Trae 任务需要模型 ID');
  if (!input.credential?.accessToken) throw new Error('Trae 任务需要已授权账号');
  if (!input.identity?.machineId) throw new Error('Trae 任务需要本机设备身份');
  const deviceId = deriveTraeTaskDeviceId(input.credential.userId);
  const flat = traeFlattenMessages(input.messages, input.system ?? '');
  if (!flat.prompt) throw new Error('消息内容为空');
  const day = traeDayInfo();
  const osName = input.identity.platform === 'win32' ? 'Windows' : input.identity.platform === 'darwin' ? 'macOS' : 'Linux';
  const query = JSON.stringify([{ type: 'text', data: { content: flat.prompt } }]);
  const variables: Record<string, unknown> = {
    agent_name: 'Agent', agent_type: 'solo_agent', is_solo_mode: true, is_in_chat_mode: false, is_in_plan_v2: true,
    finish_tool_name: 'finish', response_can_be_text: true, native_function_call: true, is_auto_mode: false,
    powered_by: input.model, date: day.date, current_time: day.stamp, user_timezone: 'Asia/Shanghai',
    locale: 'zh-cn', language_settings: 'zh-cn', system_type: osName, os_version: input.identity.osVersion ?? '',
    unique_user_id: deviceId, terminal_shell_type: input.identity.platform === 'win32' ? 'powershell7+' : 'bash',
    custom_agent_prompt: flat.system || null, raw_input: flat.prompt, input: flat.prompt,
  };
  return {
    agent_id: null,
    tunnel_id: null,
    is_custom_model: false,
    provider: '',
    conversation_id: randomUUID(),
    session_id: TRAE_ID(12),
    user_id: String(input.credential.userId),
    device_id: deviceId,
    ide_version: TRAE_AGENT_VERSION,
    plugin_channel: 'stable_cn',
    agent_type: 'solo_agent',
    function: input.function || 'solo_agent',
    config_name: input.model,
    model_name: input.model,
    config_source: 1,
    agent_version: 'v3',
    mode_type: 2,
    is_solo_mode: true,
    session_type: 'side_chat',
    permission_profile_id: 'auto_approval',
    extra: { auth_token: input.credential.accessToken, user_scope: 'marscode' },
    query,
    user_input: { id: TRAE_ID(12), messages: [{ type: 'text', text_content: flat.prompt }], query },
    history_id_list: [],
    missing_history: null,
    available_tool_list: Array.from({ length: 16 }, (_, index) => `__trae_client_tool_slot_${index}`),
    mcp_tool_list: [],
    mcp_tool_name: {},
    render_context: { variables: JSON.stringify(variables), references: {} },
    request_seq: 1,
    queue_id: null,
    custom_agent_list: [],
    custom_subagent_info: {},
    skill_list: [],
    skill_list_changed: false,
    access_type: 0,
    is_remote_req: false,
    history_message_limit: 600,
    raw_rules: flat.system ? [{ file_path: 'SYSTEM_INSTRUCTIONS.md', content: flat.system, rule_type: 'always_apply' }] : [],
  };
}

/** AES-256-GCM 封装：基钥 XOR 8 字节盐，AAD=unix 秒；nonce|ct|tag → base64 */
export function sealTraeTaskBody(plain: string, now = Date.now()): { body: string; pin: string; at: string } {
  const salt = randomBytes(8);
  const nonce = randomBytes(12);
  const at = String(Math.floor(now / 1000));
  const key = Buffer.from(TRAE_TASK_BASE_KEY);
  for (let index = 0; index < salt.length; index++) key[index] ^= salt[index];
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(at, 'ascii'));
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(plain, 'utf8')), cipher.final()]);
  return { body: Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]).toString('base64'), pin: salt.toString('hex'), at };
}

function traeTaskHeaders(credential: TraeCredential, identity: TraeIdentity, sealed: { pin: string; at: string }): Record<string, string> {
  const traceId = `00-${TRAE_ID()}-${TRAE_ID()}-01`;
  const requestId = `req_${TRAE_ID()}`;
  const deviceId = deriveTraeTaskDeviceId(credential.userId);
  return {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'User-Agent': 'TraeClient/TTNet',
    'X-Ide-Token': credential.accessToken,
    'X-Uid': String(credential.userId),
    'X-App-Id': TRAE_APP_ID,
    'X-App-Version': TRAE_AGENT_VERSION,
    'X-App-Version-Code': identity.versionCode || TRAE_AGENT_VERSION_CODE,
    'X-Ide-Version': TRAE_AGENT_VERSION,
    'X-Ide-Version-Code': identity.versionCode || TRAE_AGENT_VERSION_CODE,
    'X-Ide-Version-Type': 'stable',
    'X-Plugin-Channel': 'stable_cn',
    'Package-Type': 'stable_cn',
    'X-Device-Type': 'windows',
    'X-Device-Brand': 'CREFG-XX',
    'X-Device-Cpu': 'Intel',
    'X-Device-Id': deviceId,
    'X-Machine-Id': identity.machineId,
    'X-Os-Version': 'Windows 11 Home China',
    'X-User-Region': 'CN',
    'X-Custom-Trace-Id': traceId.slice(0, 16),
    'X-Tt-Trace-Id': traceId,
    'X-Request-Id': requestId,
    'X-Trae-Request-Id': TRAE_ID(),
    Referer: 'https://www.trae.cn/',
    'X-Request-Pin': sealed.pin,
    'X-Requested-At': sealed.at,
    'X-Requested-At-Ms': String(Date.now()),
  };
}

/** Trae 流内业务拒绝（HTTP 200 但首帧 event:error） */
export class TraeStreamError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.name = 'TraeStreamError';
    this.code = code;
  }
}

function traeRefusal(data: any): TraeStreamError {
  const raw = Number(data?.code ?? data?.Code);
  const code = Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
  return new TraeStreamError(code, TRAE_CODE_HINTS[code] ?? `Trae 拒绝了请求（${code}）`);
}

interface TraeFoldedChunk { content?: string; reasoningContent?: string; toolCalls?: any[]; }

/** 帧 → ChatChunk 片段折叠（照 StreamFolder 语义：thought 双字段分流、tool_call 片段拼接） */
function traeFoldFrame(event: string, data: any): { chunks: TraeFoldedChunk[]; done: boolean } {
  if (event === 'metadata' || event === 'timing_cost') return { chunks: [], done: false };
  if (event === 'error') throw traeRefusal(data);
  if (event === 'token_usage') return { chunks: [], done: false }; // usage 单独在 parse 层处理
  if (['done', 'response_done', 'stream_done', 'turn_completion', 'chat_done'].includes(event)) {
    const text = typeof data?.response === 'string' ? data.response : (typeof data?.text === 'string' ? data.text : (typeof data?.content === 'string' ? data.content : ''));
    const chunks: TraeFoldedChunk[] = text ? [{ content: text }] : [];
    const finish = typeof data?.finish_reason === 'string' && data.finish_reason ? data.finish_reason : 'stop';
    return { chunks, done: true, ...({ finish } as any) };
  }
  if (event === 'tool_call') {
    const calls = Array.isArray(data?.tool_calls) ? data.tool_calls : [data?.tool_call ?? data];
    const toolCalls = calls
      .filter((call: any) => call && typeof call === 'object')
      .map((call: any, index: number) => {
        const wire = call.function ?? call.function_call ?? {};
        const name = typeof wire?.name === 'string' && wire.name.trim() !== '' ? wire.name : undefined;
        const args = typeof wire?.arguments === 'string' ? wire.arguments : undefined;
        return {
          index: Number.isSafeInteger(call.index) && call.index >= 0 ? call.index : index,
          ...(typeof call.id === 'string' && call.id ? { id: call.id } : {}),
          ...(name ? { name } : {}),
          ...(args ? { arguments: args } : {}),
        };
      });
    return { chunks: toolCalls.length ? [{ toolCalls }] : [], done: false };
  }
  if (['thought', 'output', 'message', 'delta', 'content', 'text', 'answer', 'chunk', 'output_delta', 'message_delta'].includes(event)) {
    const chunks: TraeFoldedChunk[] = [];
    const reasoning = typeof data?.reasoning_content === 'string' ? data.reasoning_content : (typeof data?.reasoning === 'string' ? data.reasoning : '');
    let content = typeof data?.response === 'string' ? data.response : (typeof data?.text === 'string' ? data.text : (typeof data?.content === 'string' ? data.content : ''));
    if (event === 'thought' && reasoning !== '' && typeof data?.thought === 'string') {
      // thought 帧可能双字段：reasoning 是分析、thought/response 是可见正文
      content = data.thought;
    }
    if (reasoning) chunks.push({ reasoningContent: reasoning });
    if (content) chunks.push({ content });
    if (Array.isArray(data?.tool_calls) && data.tool_calls.length) {
      chunks.push({ toolCalls: data.tool_calls });
    }
    return { chunks, done: false };
  }
  return { chunks: [], done: false };
}

/* ---------------- 存储（subscription_account，provider='trae'） ---------------- */

export interface TraePlatformRow {
  id: string;
  user_id: string;
  protocol: string;
  preset_key: string;
  api_url: string | null;
  llm_enabled: number;
}

export function traePlatformId(userId: string): string {
  return `sub_trae_${userId}`.slice(0, 64);
}

export function findTraePlatform(userId: string): TraePlatformRow | undefined {
  return db.prepare(
    `SELECT id, user_id, protocol, preset_key, api_url, llm_enabled FROM platform
      WHERE user_id = ? AND protocol = 'subscription' AND preset_key = 'trae-subscription' LIMIT 1`,
  ).get(userId) as TraePlatformRow | undefined;
}

export function findTraeAccount(userId: string, platformId: string): { id: string; credential_enc: string; models_json: string | null; status: string } | undefined {
  return db.prepare(
    `SELECT id, credential_enc, models_json, status FROM subscription_account
      WHERE user_id = ? AND platform_id = ? AND provider = 'trae' ORDER BY updated_at DESC LIMIT 1`,
  ).get(userId, platformId) as { id: string; credential_enc: string; models_json: string | null; status: string } | undefined;
}

function ensureTraePlatformRow(userId: string): string {
  const id = traePlatformId(userId);
  const now = Date.now();
  const existing = db.prepare('SELECT id FROM platform WHERE id = ? AND user_id = ?').get(id, userId);
  if (!existing) {
    db.prepare(
      `INSERT INTO platform
        (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, llm_enabled, is_builtin, preset_key, pause_min_ms, pause_max_ms, created_at)
       VALUES (?, ?, 'Trae CN 订阅', 'subscription', ?, '', ?, 1, 0, 1, 'trae-subscription', 0, 0, ?)`,
    ).run(id, userId, TRAE_CHAT_HOST, JSON.stringify({ provider: 'trae' }), now);
  }
  return id;
}

export function persistTraeCredential(userId: string, credential: TraeCredential): string {
  const platformId = ensureTraePlatformRow(userId);
  const now = Date.now();
  const accountKey = credential.userId;
  const id = `subacct_trae_${userId}`.slice(0, 64);
  const encrypted = encrypt(JSON.stringify(credential));
  const existing = db.prepare('SELECT id FROM subscription_account WHERE id = ?').get(id);
  if (existing) {
    db.prepare(
      `UPDATE subscription_account SET status = 'connected', credential_enc = ?, updated_at = ? WHERE id = ?`,
    ).run(encrypted, now, id);
  } else {
    db.prepare(
      `INSERT INTO subscription_account
        (id, platform_id, user_id, provider, account_key, display_name, status, credential_enc, created_at, updated_at)
       VALUES (?, ?, ?, 'trae', ?, ?, 'connected', ?, ?, ?)`,
    ).run(id, platformId, userId, accountKey, credential.accountName ?? accountKey, encrypted, now, now);
  }
  db.prepare('UPDATE platform SET llm_enabled = 1 WHERE id = ? AND user_id = ?').run(platformId, userId);
  syncCodexModels(userId, platformId, TRAE_DEFAULT_MODEL_IDS.map((mid) => ({ id: mid, name: mid })));
  return platformId;
}

function loadTraeCredential(userId: string): TraeCredential {
  const platform = findTraePlatform(userId);
  const account = platform ? findTraeAccount(userId, platform.id) : undefined;
  if (!platform || !account || account.status !== 'connected') {
    throw new Error('Trae 订阅账号未授权或已失效，请先在订阅设置里完成授权');
  }
  try {
    return JSON.parse(decrypt(account.credential_enc)) as TraeCredential;
  } catch {
    throw new Error('Trae 凭据无法解密，请重新授权');
  }
}

/** 目录通道映射（models_json 存的 id→function；模型只能通过列出它的通道调用） */
function loadTraeModelFunction(userId: string, model: string): string | undefined {
  const platform = findTraePlatform(userId);
  const account = platform ? findTraeAccount(userId, platform.id) : undefined;
  if (!account?.models_json) return undefined;
  try {
    const parsed = JSON.parse(account.models_json) as Array<{ id: string; function?: string }>;
    return parsed.find((m) => m.id === model)?.function;
  } catch {
    return undefined;
  }
}

/** 路由层读取凭据（解密不出服务端，仅服务端内部使用） */
export async function loadTraeCredentialOrThrow(userId: string): Promise<TraeCredential> {
  return loadTraeCredential(userId);
}

/* ---------------- 余额 / 签到（显式开关） ---------------- */

export interface TraeUsageSnapshot {
  totalAmount?: number;
  consumedAmount?: number;
  consumptionRatio?: number;
  packs: Array<{ creditsLimit?: number; consumedCredits?: number }>;
}

export async function fetchTraeUsage(credential: TraeCredential, fetchImpl: typeof fetch = fetch): Promise<TraeUsageSnapshot> {
  const payload = await postTraeJson(
    TRAE_VERIFY_PATH,
    { require_usage: true },
    { Authorization: `Cloud-IDE-JWT ${credential.accessToken}` },
    fetchImpl,
  );
  const summary = payload?.usage_summary ?? {};
  const rawPacks = Array.isArray(payload?.user_entitlement_pack_list) ? payload.user_entitlement_pack_list : [];
  const packs = rawPacks.map((pack: any) => {
    const quota = pack?.entitlement_base_info?.quota ?? {};
    const usage = pack?.usage ?? {};
    return {
      ...(Number(quota.credits_limit) > 0 ? { creditsLimit: Number(quota.credits_limit) } : {}),
      ...(Number(usage.credits_amount) > 0 ? { consumedCredits: Number(usage.credits_amount) } : {}),
    };
  });
  return {
    ...(Number(summary.total_amount) > 0 ? { totalAmount: Number(summary.total_amount) } : {}),
    ...(Number(summary.consumed_amount) > 0 ? { consumedAmount: Number(summary.consumed_amount) } : {}),
    ...(Number(summary.consumption_ratio) > 0 ? { consumptionRatio: Number(summary.consumption_ratio) } : {}),
    packs,
  };
}

/** 今日签到状态（did_checked_in 按设备判定，必须带 x-device-id） */
export async function fetchTraeCheckinStatus(
  credential: TraeCredential,
  fetchImpl: typeof fetch = fetch,
): Promise<{ credits: number; didCheckedIn: boolean; extraCredits?: number }> {
  const payload = await postTraeJson(
    TRAE_CHECKIN_STATUS_PATH,
    {},
    {
      Authorization: `Cloud-IDE-JWT ${credential.accessToken}`,
      'x-device-id': deriveTraeTaskDeviceId(credential.userId),
    },
    fetchImpl,
  );
  return {
    credits: Number(payload?.credits) || 0,
    didCheckedIn: payload?.did_checked_in === true,
    ...(Number(payload?.extra_credits) > 0 ? { extraCredits: Number(payload.extra_credits) } : {}),
  };
}

/** 领取今日签到奖励——唯一的写操作，仅显式调用（路由默认不开自动签到） */
export async function claimTraeCheckin(
  credential: TraeCredential,
  fetchImpl: typeof fetch = fetch,
): Promise<{ claimed: boolean; credits?: number; message: string }> {
  const response = await fetchImpl(`${TRAE_AUTH_HOST}${TRAE_CHECKIN_CLAIM_PATH}`, {
    method: 'POST',
    headers: {
      Authorization: `Cloud-IDE-JWT ${credential.accessToken}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0',
      Origin: 'https://www.trae.cn',
      Referer: 'https://www.trae.cn/',
      'x-device-id': deriveTraeTaskDeviceId(credential.userId),
    },
    body: JSON.stringify({}),
  }).catch((error: Error) => {
    throw new Error(`签到请求网络失败：${error.message}`);
  });
  const payload = await response.json().catch(() => null) as any;
  const code = Number(payload?.code ?? payload?.Code ?? -1);
  if (!response.ok) throw new Error(`签到失败：HTTP ${response.status}`);
  if (code !== 0) return { claimed: false, message: `上游未发放（业务码 ${code}，可能已签或无资格）` };
  return { claimed: true, credits: Number(payload?.credits) || undefined, message: '签到成功' };
}

/* ---------------- 流式聊天入口（注册表实现） ---------------- */

interface TraeSseFrame { event: string; data: any }

function parseTraeSseFrame(block: string): TraeSseFrame | undefined {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (!dataLines.length) return { event, data: undefined };
  const raw = dataLines.join('\n');
  if (raw === '[DONE]') return { event: 'done', data: undefined };
  try {
    return { event, data: JSON.parse(raw) };
  } catch {
    return { event, data: undefined };
  }
}

async function* readTraeSse(body: ReadableStream<Uint8Array>): AsyncGenerator<TraeSseFrame> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let blockEnd: number;
      while ((blockEnd = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, blockEnd);
        buffer = buffer.slice(blockEnd + 2);
        if (block.trim()) {
          const frame = parseTraeSseFrame(block);
          if (frame) yield frame;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function* streamTraeSubscriptionChat(input: SubscriptionStreamInput): AsyncIterable<import('@yan-zhi/shared').ChatChunk> {
  const platform = db.prepare(
    `SELECT id, user_id, protocol, preset_key FROM platform
      WHERE id = ? AND user_id = ? AND llm_enabled = 1`,
  ).get(input.platformId, input.userId) as TraePlatformRow | undefined;
  if (!platform || platform.protocol !== 'subscription' || platform.preset_key !== 'trae-subscription') {
    throw new Error('订阅模型平台不存在或已禁用');
  }
  const credential = loadTraeCredential(input.userId);
  const identity = await resolveTraeIdentity();
  const body = buildTraeTaskRequestBody({
    credential,
    identity,
    model: input.model,
    messages: input.messages,
    function: loadTraeModelFunction(input.userId, input.model),
    ...(typeof (input.options as any)?.system === 'string' ? { system: (input.options as any).system } : {}),
  });
  const sealed = sealTraeTaskBody(JSON.stringify(body));
  const response = await fetch(`${TRAE_CHAT_HOST}${TRAE_CREATE_TASK_PATH}`, {
    method: 'POST',
    headers: traeTaskHeaders(credential, identity, sealed),
    body: sealed.body,
    signal: input.options?.signal,
  });
  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => '');
    const error = new Error(`Trae 请求失败：HTTP ${response.status}${text ? ` ${text.slice(0, 200)}` : ''}`);
    (error as any).status = response.status;
    throw error;
  }
  let usage: any;
  for await (const frame of readTraeSse(response.body)) {
    if (frame.event === 'token_usage') {
      const u = frame.data?.usage && typeof frame.data.usage === 'object' ? frame.data.usage : frame.data;
      usage = {
        promptTokens: Number(u?.prompt_tokens ?? u?.input_tokens) || 0,
        completionTokens: Number(u?.completion_tokens ?? u?.output_tokens) || 0,
        ...(Number(u?.cache_read_input_tokens) > 0 ? { cachedTokens: Number(u.cache_read_input_tokens) } : {}),
      };
      continue;
    }
    const folded = traeFoldFrame(frame.event, frame.data);
    for (const chunk of folded.chunks) {
      yield {
        delta: {
          ...(chunk.content ? { content: chunk.content } : {}),
          ...(chunk.reasoningContent ? { reasoningContent: chunk.reasoningContent } : {}),
          ...(chunk.toolCalls ? { toolCalls: chunk.toolCalls } : {}),
        },
      } as any;
    }
    if ((folded as any).finish) {
      yield { finishReason: (folded as any).finish, ...(usage ? { usage } : {}) } as any;
      return;
    }
  }
  if (usage) yield { usage } as any;
}

/* ---------------- 模型目录（get_detail_param，12 个 SOLO 功能组联合） ----------------
 * ★ Trae 不发布统一模型列表：每个 SOLO function 一份独立名单，模型只能通过
 *   列出它的 function 调用（用错通道 4001/4011）。目录 = 全组并集 + 行信号过滤
 *   （usage=chat_completion、config_source 1/2、真实显示名）+ 同显示名去重
 *   （更大上下文窗口才保留，歧义项名字后缀 id）。读取免费、不耗额度。
 *   协议来源：MIT dsh-trae-suite lib/directory.js。 */

export const TRAE_DIRECTORY_FUNCTIONS = [
  'solo_work_remote', 'solo_work_lite', 'solo_agent_remote', 'solo_agent',
  'chat_v3', 'solo_coder', 'builder_v3', 'chat', 'inline_chat',
  'solo_agent_lite', 'solo_design_lite', 'solo_design_remote',
];

/** 行信号过滤（行自身属性，非名字黑名单——新 helper 不会漏网） */
export function isTraeChatModel(row: any): boolean {
  if (!row || typeof row !== 'object') return false;
  const id = typeof row.config_name === 'string' ? row.config_name.trim() : '';
  if (!id) return false;
  if (row.usage !== undefined && row.usage !== 'chat_completion') return false;
  if (row.config_switch === false) return false;
  if (row.is_invisible_to_user === true) return false;
  const source = row.config_source;
  if (source !== undefined && source !== 1 && source !== 2) return false;
  const displayName = typeof row.display_config?.display_name === 'string' ? row.display_config.display_name.trim() : '';
  if (!displayName || displayName === '-') return false;
  if (source !== 2) {
    if (displayName === id && !id.includes('-')) return false;
    if (!displayName.includes(' ') && displayName.includes('_')) return false;
  }
  return true;
}

function traeRowContextWindow(row: any): number | undefined {
  const raw = row?.context_window_tokens;
  const positive = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
  if (typeof raw === 'number') return positive(raw);
  if (raw && typeof raw === 'object') {
    for (const value of Object.values(raw)) {
      const size = positive(value);
      if (size !== undefined) return size;
    }
  }
  return undefined;
}

/** 行 → 选择器模型（function 通道必须随行走，聊天请求要点名它） */
export function traeRowToModel(row: any, fn: string): { id: string; name: string; function: string; contextWindow?: number } | undefined {
  const id = typeof row?.config_name === 'string' ? row.config_name.trim() : '';
  if (!id) return undefined;
  const displayName = typeof row?.display_config?.display_name === 'string' ? row.display_config.display_name.trim() : '';
  const contextWindow = traeRowContextWindow(row);
  return {
    id,
    name: displayName || id,
    function: fn,
    ...(contextWindow !== undefined ? { contextWindow } : {}),
  };
}

/** 同显示名去重：仅当新行上下文窗口**严格更大**才保留，且双方名字都缀 id 以便区分 */
export function traeDedupeByName(
  models: Array<{ id: string; name: string; function: string; contextWindow?: number }>,
): Array<{ id: string; name: string; function: string; contextWindow?: number }> {
  const keyOf = (name: string) => String(name).trim().toLowerCase();
  const kept: Array<{ id: string; name: string; function: string; contextWindow?: number }> = [];
  const claimed = new Map<string, number>();
  for (const model of models) {
    const key = keyOf(model.name);
    if (!key) continue;
    const existing = claimed.get(key);
    const window = model.contextWindow ?? 0;
    if (existing !== undefined) {
      if (!(window > existing)) continue;
      const previous = kept.find((entry) => keyOf(entry.name) === key);
      if (previous && !previous.name.includes('(')) previous.name = `${previous.name} (${previous.id})`;
      model.name = `${model.name} (${model.id})`;
    }
    claimed.set(key, Math.max(claimed.get(key) ?? 0, window));
    kept.push(model);
  }
  return kept;
}

async function readTraeFunctionGroup(
  fn: string,
  credential: TraeCredential,
  identity: TraeIdentity,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<any[]> {
  const trace = randomBytes(16).toString('hex');
  const response = await fetchImpl(`${TRAE_CHAT_HOST}${TRAE_DIRECTORY_PATH}`, {
    method: 'POST',
    headers: {
      Authorization: `Cloud-IDE-JWT ${credential.accessToken}`,
      'X-Ide-Token': credential.accessToken,
      'x-plugin-channel': 'icube-ai',
      'User-Agent': `Trae/${TRAE_AGENT_VERSION}`,
      'x-app-id': TRAE_APP_ID,
      'x-machine-id': identity.machineId,
      'x-device-id': deriveTraeTaskDeviceId(credential.userId),
      'x-device-type': identity.platform === 'darwin' ? 'mac' : identity.platform === 'win32' ? 'windows' : identity.platform,
      'x-app-version': TRAE_AGENT_VERSION,
      'x-ide-version': TRAE_AGENT_VERSION,
      'x-app-version-code': identity.versionCode,
      'x-ide-version-code': identity.versionCode,
      'x-ide-version-type': 'stable',
      'x-custom-trace-id': trace,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ function: fn, config_names: null, need_prompt: false, current_config_info: null, poly_prompt: true }),
    signal,
  } as any);
  if (!response.ok) throw new Error(`directory ${fn} HTTP ${response.status}`);
  const payload = await response.json() as any;
  const code = payload?.code ?? payload?.Code;
  if (code !== undefined && String(code) !== '0') throw new Error(`directory ${fn} code ${code}`);
  const list = payload?.config_info_list ?? payload?.data?.config_info_list;
  if (!Array.isArray(list)) throw new Error(`directory ${fn} 响应结构无效`);
  return list;
}

/**
 * 读全目录：并发 4 批、按优先序提交；单组失败不吞其它组，全组失败才抛
 * （目录不可达 ≠ 空目录，两个事实不能混）。
 */
export async function fetchTraeDirectory(
  credential: TraeCredential,
  identity: TraeIdentity,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<{ models: Array<{ id: string; name: string; function: string; contextWindow?: number }>; failures: string[] }> {
  const byId = new Map<string, { id: string; name: string; function: string; contextWindow?: number }>();
  const failures: string[] = [];
  const results: Array<PromiseSettledResult<any[]>> = [];
  for (let i = 0; i < TRAE_DIRECTORY_FUNCTIONS.length; i += 4) {
    const batch = TRAE_DIRECTORY_FUNCTIONS.slice(i, i + 4);
    const batchSignal = AbortSignal.any([AbortSignal.timeout(6500), ...(signal ? [signal] : [])]);
    results.push(...(await Promise.allSettled(batch.map((fn) => readTraeFunctionGroup(fn, credential, identity, fetchImpl, batchSignal)))));
    if (signal?.aborted) throw new Error('aborted');
  }
  results.forEach((result, index) => {
    const fn = TRAE_DIRECTORY_FUNCTIONS[index];
    if (result.status === 'rejected') {
      failures.push(fn);
      return;
    }
    for (const row of result.value) {
      if (!isTraeChatModel(row)) continue;
      const model = traeRowToModel(row, fn);
      if (model && !byId.has(model.id)) byId.set(model.id, model);
    }
  });
  if (failures.length === results.length) throw new Error('Trae 模型目录不可达（全部功能组失败）');
  return { models: traeDedupeByName([...byId.values()]), failures };
}

/** 授权/手动刷新后调用：拉目录 → 存 models_json（id/name/function 映射，聊天按此点名通道）→ 同步模型表 */
export async function syncTraeModels(userId: string, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const platform = findTraePlatform(userId);
  const account = platform ? findTraeAccount(userId, platform.id) : undefined;
  if (!platform || !account || account.status !== 'connected') {
    throw new Error('Trae 订阅账号未授权，请先完成授权');
  }
  const credential = JSON.parse(decrypt(account.credential_enc)) as TraeCredential;
  const identity = await resolveTraeIdentity();
  const { models } = await fetchTraeDirectory(credential, identity, fetchImpl);
  db.prepare('UPDATE subscription_account SET models_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(models), Date.now(), account.id);
  syncCodexModels(userId, platform.id, models.map((m) => ({ id: m.id, name: m.name })));
  return models.map((m) => m.id);
}
