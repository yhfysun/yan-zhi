// 抖音直播间官方数据推送（2026-12-03）。
//
// 官方链路不是从直播间网页“抓评论”，而是：
//   1) 开发者向抖音启动 live_comment 数据推送任务；
//   2) 抖音用 HTTP POST 把评论推到开发者服务器；
//   3) 开发者校验 x-signature 后把评论转成站内弹幕。
//
// 官方文档：
//   数据开放说明
//   https://developer.open-douyin.com/docs/resource/zh-CN/interaction/develop/server/live-room-scope/data-open/data-open-desc
//   启动任务
//   https://developer.open-douyin.com/docs/resource/zh-CN/interaction/develop/server/live-room-scope/data-open/start-task
//   查询任务状态
//   https://developer.open-douyin.com/docs/resource/zh-CN/interaction/develop/server/live-room-scope/data-open/query-task-status
//   获取 access_token
//   https://developer.open-douyin.com/docs/resource/zh-CN/interaction/develop/server/interface-request-credential/get-access-token
//
// 重要边界：只有直播间里正在挂载的直播玩法才能启动任务；因此 appId 必须是
// “直播玩法 AppID”，不是普通抖音开放平台应用 ID。
import crypto from 'node:crypto'
import { db } from './db.js'
import { decrypt, encrypt } from './utils/crypto.js'

const CONFIG_KEY = 'live_douyin_official_config'
const TOKEN_URL = 'https://developer.toutiao.com/api/apps/v2/token'
const TASK_BASE = 'https://webcast.bytedance.com/api/live_data/task'
const CALLBACK_PATH = '/api/live/webhooks/douyin'
const CACHE_SAFETY_MS = 5 * 60_000
const CALLBACK_DEDUPE_MAX = 10_000
const CALLBACK_DEDUPE_TTL_MS = 24 * 60 * 60_000

export interface DouyinLiveConfig {
  appId: string
  appSecret: string
  roomId: string
  pushSecret: string
  updatedAt: number
}

export type DouyinTaskStatus = 'idle' | 'starting' | 'running' | 'stopping' | 'stopped' | 'error'

interface DouyinRuntimeState {
  taskStatus: DouyinTaskStatus
  taskId: string
  taskStartedAt: number | null
  lastError: string
  callbackCount: number
  lastCallbackAt: number | null
  lastCommentAt: number | null
  lastMessageId: string
}

export interface DouyinOfficialPublicState {
  configured: boolean
  appId: string
  roomId: string
  hasAppSecret: boolean
  hasPushSecret: boolean
  callbackPath: string
  taskStatus: DouyinTaskStatus
  taskId: string
  taskStartedAt: number | null
  lastError: string
  callbackCount: number
  lastCallbackAt: number | null
  lastCommentAt: number | null
  docsUrl: string
}

export interface DouyinComment {
  msgId: string
  from: string
  text: string
  at: number
  avatarUrl: string
  openId: string
}

type ConfigLoadResult =
  | { ok: true; config: DouyinLiveConfig }
  | { ok: false; error: string }

let runtime: DouyinRuntimeState = emptyRuntime()
let tokenCache: { key: string; token: string; expiresAt: number } | null = null
const callbackSeen = new Map<string, number>()

function emptyRuntime(): DouyinRuntimeState {
  return {
    taskStatus: 'idle',
    taskId: '',
    taskStartedAt: null,
    lastError: '',
    callbackCount: 0,
    lastCallbackAt: null,
    lastCommentAt: null,
    lastMessageId: '',
  }
}

function clean(value: unknown, max = 256): string {
  return String(value ?? '').trim().slice(0, max)
}

function parseStoredConfig(raw: string): DouyinLiveConfig | null {
  let value: Record<string, unknown>
  try {
    value = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return null
  }
  const appId = clean(value.appId)
  const appSecret = clean(value.appSecret, 512)
  const roomId = clean(value.roomId, 128)
  const pushSecret = clean(value.pushSecret, 512)
  if (!appId || !appSecret || !roomId || !pushSecret) return null
  return {
    appId,
    appSecret,
    roomId,
    pushSecret,
    updatedAt: Number(value.updatedAt) || 0,
  }
}

/** 读取并解密官方直播配置。错误会区分“未配置”和“密文损坏”。 */
export function loadDouyinLiveConfig(): ConfigLoadResult {
  const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(CONFIG_KEY) as { value?: string } | undefined
  if (!row?.value) return { ok: false, error: '尚未配置抖音直播开放平台凭据' }
  try {
    const config = parseStoredConfig(decrypt(row.value))
    return config ? { ok: true, config } : { ok: false, error: '抖音直播配置不完整，请重新填写' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface SaveDouyinLiveConfigInput {
  appId?: unknown
  appSecret?: unknown
  roomId?: unknown
  pushSecret?: unknown
}

export function saveDouyinLiveConfig(input: SaveDouyinLiveConfigInput): ConfigLoadResult {
  const previous = loadDouyinLiveConfig()
  const old = previous.ok ? previous.config : null
  const appId = clean(input.appId) || old?.appId || ''
  const roomId = clean(input.roomId, 128) || old?.roomId || ''
  const appSecret = clean(input.appSecret, 512) || old?.appSecret || ''
  const pushSecret = clean(input.pushSecret, 512) || old?.pushSecret || ''
  if (!appId) return { ok: false, error: '请填写直播玩法 AppID' }
  if (!roomId) return { ok: false, error: '请填写抖音直播间 ID' }
  if (!appSecret) return { ok: false, error: '请填写直播玩法 App Secret' }
  if (!pushSecret) return { ok: false, error: '请填写抖音数据推送签名 Secret' }

  const config: DouyinLiveConfig = { appId, appSecret, roomId, pushSecret, updatedAt: Date.now() }
  const payload = encrypt(JSON.stringify(config))
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) '
    + 'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run(CONFIG_KEY, payload, config.updatedAt)
  tokenCache = null
  return { ok: true, config }
}

export function douyinOfficialState(): DouyinOfficialPublicState {
  const loaded = loadDouyinLiveConfig()
  const config = loaded.ok ? loaded.config : null
  return {
    configured: Boolean(config),
    appId: config?.appId || '',
    roomId: config?.roomId || '',
    hasAppSecret: Boolean(config?.appSecret),
    hasPushSecret: Boolean(config?.pushSecret),
    callbackPath: CALLBACK_PATH,
    taskStatus: runtime.taskStatus,
    taskId: runtime.taskId,
    taskStartedAt: runtime.taskStartedAt,
    lastError: runtime.lastError || (!loaded.ok ? loaded.error : ''),
    callbackCount: runtime.callbackCount,
    lastCallbackAt: runtime.lastCallbackAt,
    lastCommentAt: runtime.lastCommentAt,
    docsUrl: 'https://developer.open-douyin.com/docs/resource/zh-CN/interaction/develop/server/live-room-scope/data-open/data-open-desc',
  }
}

/** 从常见直播链接里提取数字直播间 ID；也接受直接粘贴的 roomId。 */
export function extractDouyinRoomId(input: string): string {
  const raw = clean(input, 2048)
  if (/^\d{5,}$/.test(raw)) return raw
  try {
    const u = new URL(raw)
    const parts = u.pathname.split('/').filter(Boolean)
    const hit = [...parts].reverse().find((part) => /^\d{5,}$/.test(part))
    return hit || ''
  } catch {
    return ''
  }
}

/**
 * 官方回调验签。
 * 文档要求：x-signature 以外的回调头按 key 字典序拼成 key=value&...，
 * 再接原始 body 与 secret，做 MD5(16 bytes) 后 Base64。
 */
export function douyinCallbackSignature(
  headers: Record<string, unknown>,
  rawBody: string,
  secret: string,
): string {
  const signedNames = ['x-nonce-str', 'x-timestamp', 'x-roomid', 'x-msg-type'] as const
  const pairs = signedNames
    .filter((name) => headers[name] != null)
    .sort()
    .map((name) => `${name}=${String(headers[name])}`)
  const raw = `${pairs.join('&')}${rawBody}${secret}`
  return crypto.createHash('md5').update(raw, 'utf8').digest('base64')
}

function safeEqualText(a: string, b: string): boolean {
  const left = Buffer.from(String(a || ''), 'utf8')
  const right = Buffer.from(String(b || ''), 'utf8')
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right)
}

export function verifyDouyinCallback(
  headers: Record<string, unknown>,
  rawBody: string,
  secret: string,
): boolean {
  const signature = clean(headers['x-signature'], 512)
  if (!signature || !secret) return false
  return safeEqualText(douyinCallbackSignature(headers, rawBody, secret), signature)
}

function timestampMs(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return Date.now()
  return n < 10_000_000_000 ? Math.trunc(n * 1000) : Math.trunc(n)
}

/** 官方 live_comment payload 是数组；这里把外部数据全量当不可信输入校验。 */
export function parseDouyinComments(payload: unknown): DouyinComment[] {
  const list = Array.isArray(payload) ? payload : []
  const out: DouyinComment[] = []
  for (const row of list) {
    if (!row || typeof row !== 'object') continue
    const item = row as Record<string, unknown>
    const msgId = clean(item.msg_id, 160)
    const text = clean(item.content, 500)
    if (!msgId || !text) continue
    const openId = clean(item.sec_openid, 256)
    const nickname = clean(item.nickname, 80)
    out.push({
      msgId,
      from: nickname || openId || 'anonymous',
      text,
      at: timestampMs(item.timestamp),
      avatarUrl: clean(item.avatar_url, 2048),
      openId,
    })
  }
  return out
}

function pruneCallbackSeen(now = Date.now()): void {
  const cutoff = now - CALLBACK_DEDUPE_TTL_MS
  for (const [id, at] of callbackSeen) if (at < cutoff) callbackSeen.delete(id)
  while (callbackSeen.size > CALLBACK_DEDUPE_MAX) {
    const oldest = callbackSeen.keys().next().value as string | undefined
    if (!oldest) break
    callbackSeen.delete(oldest)
  }
}

/** 判断消息是否首次出现；重复消息直接 ACK，不重复投喂弹幕。 */
export function isNewDouyinMessage(msgId: string, now = Date.now()): boolean {
  pruneCallbackSeen(now)
  if (callbackSeen.has(msgId)) return false
  callbackSeen.set(msgId, now)
  return true
}

export function recordDouyinCallback(): void {
  runtime.callbackCount += 1
  runtime.lastCallbackAt = Date.now()
  runtime.lastError = ''
  if (runtime.taskStatus !== 'running') {
    runtime.taskStatus = 'running'
    runtime.taskStartedAt ||= Date.now()
  }
}

export function recordDouyinComment(msgId: string): void {
  runtime.lastCommentAt = Date.now()
  runtime.lastMessageId = msgId
}

export function setDouyinRuntimeError(message: string): void {
  runtime.lastError = clean(message, 1000)
}

/** 仅测试用 */
export function resetDouyinOfficialRuntime(): void {
  runtime = emptyRuntime()
  tokenCache = null
  callbackSeen.clear()
}

async function fetchJson(url: string, init: RequestInit, timeoutMs = 15_000): Promise<{
  ok: boolean
  status: number
  json: Record<string, unknown> | null
  text: string
  error?: string
}> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    const text = await response.text()
    let json: Record<string, unknown> | null = null
    try { json = JSON.parse(text) as Record<string, unknown> } catch { /* keep raw text for diagnostics */ }
    return { ok: response.ok, status: response.status, json, text }
  } catch (e) {
    return {
      ok: false,
      status: 0,
      json: null,
      text: '',
      error: e instanceof Error ? e.message : String(e),
    }
  }
}

async function getAccessToken(config: DouyinLiveConfig): Promise<string> {
  const cacheKey = crypto.createHash('sha256')
    .update(`${config.appId}\u0000${config.appSecret}`)
    .digest('hex')
  if (tokenCache?.key === cacheKey && tokenCache.expiresAt > Date.now() + CACHE_SAFETY_MS) {
    return tokenCache.token
  }
  const r = await fetchJson(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      appid: config.appId,
      secret: config.appSecret,
      grant_type: 'client_credential',
    }),
  })
  if (!r.ok) {
    throw new Error(r.error || `获取 access_token 失败（HTTP ${r.status}）`)
  }
  const errNo = Number(r.json?.err_no)
  const data = r.json?.data as Record<string, unknown> | undefined
  const token = clean(data?.access_token, 2048)
  if (errNo !== 0 || !token) {
    throw new Error(clean(r.json?.err_tips, 500) || `获取 access_token 失败（err_no=${Number.isFinite(errNo) ? errNo : 'unknown'}）`)
  }
  const expiresIn = Math.max(60, Number(data?.expires_in) || 7200)
  tokenCache = { key: cacheKey, token, expiresAt: Date.now() + expiresIn * 1000 }
  return token
}

function parseTaskError(json: Record<string, unknown> | null, fallback: string): string {
  const code = Number(json?.err_no)
  const msg = clean(json?.err_msg, 1000)
  const logId = clean(json?.logid, 200)
  return `${msg || fallback}${Number.isFinite(code) ? `（err_no=${code}）` : ''}${logId ? ` logid=${logId}` : ''}`
}

async function taskRequest(
  config: DouyinLiveConfig,
  action: 'start' | 'stop' | 'get',
): Promise<{ ok: boolean; message?: string; taskId?: string; status?: number }> {
  const token = await getAccessToken(config)
  const headers = { 'access-token': token, 'content-type': 'application/json' }
  const body = { roomid: config.roomId, appid: config.appId, msg_type: 'live_comment' }
  let url = `${TASK_BASE}/${action}`
  const init: RequestInit = { method: 'POST', headers, body: JSON.stringify(body) }
  if (action === 'get') {
    const query = new URLSearchParams({
      roomid: config.roomId,
      appid: config.appId,
      msg_type: 'live_comment',
    })
    url += `?${query.toString()}`
    init.method = 'GET'
    delete (init as { body?: unknown }).body
  }
  const r = await fetchJson(url, init)
  if (!r.ok) return { ok: false, message: r.error || `抖音接口 HTTP ${r.status}` }
  const errNo = Number(r.json?.err_no)
  if (errNo !== 0) return { ok: false, message: parseTaskError(r.json, '抖音直播数据任务调用失败') }
  const data = r.json?.data as Record<string, unknown> | undefined
  return {
    ok: true,
    taskId: clean(data?.task_id, 200),
    status: Number(data?.status) || undefined,
  }
}

export async function startDouyinCommentTask(): Promise<{ ok: boolean; error?: string; state?: DouyinOfficialPublicState }> {
  const loaded = loadDouyinLiveConfig()
  if (!loaded.ok) return { ok: false, error: loaded.error }
  runtime.taskStatus = 'starting'
  runtime.lastError = ''
  try {
    const r = await taskRequest(loaded.config, 'start')
    if (!r.ok) {
      runtime.taskStatus = 'error'
      runtime.lastError = r.message || '启动评论推送失败'
      return { ok: false, error: runtime.lastError }
    }
    runtime.taskStatus = 'running'
    runtime.taskId = r.taskId || runtime.taskId
    runtime.taskStartedAt = Date.now()
    return { ok: true, state: douyinOfficialState() }
  } catch (e) {
    runtime.taskStatus = 'error'
    runtime.lastError = e instanceof Error ? e.message : String(e)
    return { ok: false, error: runtime.lastError }
  }
}

export async function stopDouyinCommentTask(): Promise<{ ok: boolean; error?: string; state?: DouyinOfficialPublicState }> {
  const loaded = loadDouyinLiveConfig()
  if (!loaded.ok) return { ok: false, error: loaded.error }
  runtime.taskStatus = 'stopping'
  runtime.lastError = ''
  try {
    const r = await taskRequest(loaded.config, 'stop')
    if (!r.ok) {
      runtime.taskStatus = 'error'
      runtime.lastError = r.message || '停止评论推送失败'
      return { ok: false, error: runtime.lastError }
    }
    runtime.taskStatus = 'stopped'
    runtime.taskStartedAt = null
    runtime.taskId = ''
    return { ok: true, state: douyinOfficialState() }
  } catch (e) {
    runtime.taskStatus = 'error'
    runtime.lastError = e instanceof Error ? e.message : String(e)
    return { ok: false, error: runtime.lastError }
  }
}

export async function queryDouyinCommentTask(): Promise<{
  ok: boolean
  error?: string
  status?: 1 | 2 | 3
  state?: DouyinOfficialPublicState
}> {
  const loaded = loadDouyinLiveConfig()
  if (!loaded.ok) return { ok: false, error: loaded.error }
  try {
    const r = await taskRequest(loaded.config, 'get')
    if (!r.ok) {
      runtime.lastError = r.message || '查询评论推送状态失败'
      return { ok: false, error: runtime.lastError }
    }
    const status = r.status === 1 || r.status === 2 || r.status === 3 ? r.status : 1
    runtime.taskStatus = status === 3 ? 'running' : status === 2 ? 'stopped' : 'idle'
    runtime.lastError = ''
    return { ok: true, status, state: douyinOfficialState() }
  } catch (e) {
    runtime.lastError = e instanceof Error ? e.message : String(e)
    return { ok: false, error: runtime.lastError }
  }
}
