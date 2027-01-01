// API 客户端 —— 自动附带 JWT Token
// Electron file:// 协议下 /api 会失效，需用本机内嵌后端绝对地址（端口随实例：生产 3001 / 开发 3002）
import { resolveLocalApiPort, localApiBase } from '@yan-zhi/shared/utils/local-server';
import { getLicenseCodeSync } from './license-code';

export const isElectron = typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
const mobileShellPreview = import.meta.env.DEV
  && typeof window !== 'undefined'
  && new URLSearchParams(window.location?.search || '').get('mobileRuntime') === '1';
export const isCapacitor = mobileShellPreview
  || (typeof window !== 'undefined' && !!(window as any).Capacitor?.isNativePlatform);
/** 完整桌面版有随包后端；轻量壳没有，只能连远程后端。 */
export const hasLocalBackend = isElectron && !!(window as any).electronAPI?.hasLocalBackend;
/** 只允许轻量壳显示/修改远程服务器地址。 */
export const isShellMode = isElectron && !!(window as any).electronAPI?.isShellMode;

/**
 * 本机单机端的内嵌后端基址。
 *
 * ★★★ 端口**不能硬编码**（2026-09-27）：开发实例监听 3002、安装版监听 3001，
 *   两个实例可同时运行。前端若写死 3001，开发实例界面会去请求**安装版的后端**
 *   （数据串台），而安装版界面也会被开发版后端接管（用户报的"改代码软件就变了"）。
 *
 * 端口解析统一走 `@yan-zhi/shared` 的 `resolveLocalApiPort`（读 preload 下发的 apiPort），
 * 不在本文件另写一套 —— 否则又是一处会漂移的硬编码。
 */
export const LOCAL_API_PORT: number = resolveLocalApiPort();
export const LOCAL_API_BASE = localApiBase();

/**
 * 是否「本机单机端」—— Electron 桌面端 / Capacitor 移动端。
 *
 * ★★★ 为什么两端必须同判（2026-09-27 用户：「移动端不应该也是默认登录？」）：
 *   这两端都跑**内嵌后端**（`@capawesome/capacitor-nodejs` 起的 127.0.0.1:3001），
 *   而后端 `authMiddleware` 恒定把身份置为 guest（全库 seed 数据 user_id 都是 guest）。
 *   即身份是**本地自带的**，不是用户登进来的 —— 所以两端都不该有"登录"概念。
 *
 * ★ 为什么不能直接用 `isElectron`：`auth.ts` 的 loadUser 只对桌面端取 guest token，
 *   移动端 `user` 恒为 null → 所有「未登录 → 登录入口」的 v-else 分支在**移动端稳定出现**，
 *   渲染出一个点了没用的「登录」死入口（Web 端才是真有登录需求的那一端）。
 */
export const isLocalClient = isElectron || isCapacitor;

// 移动端支持用户配置远程后端地址（方案 A：连远程节点）；未配置时走内嵌本地后端（方案 B）
// ★ 常量必须先于 `mobileRemoteBase = getMobileApiBase()` 初始化：否则模块求值期访问
//   后声明的 const 落入 TDZ，getMobileApiBase 的 try/catch 会吞掉 ReferenceError 返回 ''，
//   表现为移动端填了后端服务地址却始终走 127.0.0.1:3001 内嵌后端。
const MOBILE_API_BASE_KEY = 'mobile_api_base';
const mobileRemoteBase = getMobileApiBase();

// ===== 全局后端地址（轻量壳/任意端连远程后端） =====
// localStorage key `yz_server_base`：对所有端生效的最高优先级后端地址。
// 场景：桌面轻量壳（无内嵌后端）填主机后端地址即可当完整客户端用；
// Web/移动端也能借此连任意远程节点。保存后需 reload 生效（与 mobile_api_base 同语义）。
const SERVER_BASE_KEY = 'yz_server_base';
const WORKSPACE_KEY = 'yz_tenant_id';
/** 用户配置（页面可改，最高优先级）。 */
export function getServerBase(): string {
  try {
    return localStorage.getItem(SERVER_BASE_KEY) || '';
  } catch {
    return '';
  }
}
/** 打包内置的后端地址（轻量壳 server-base.json，主进程经 preload 下发；'' = 未内置）。 */
export function getBakedServerBase(): string {
  try {
    return (window as any).electronAPI?.serverBase || '';
  } catch {
    return '';
  }
}
export function setServerBase(url: string): string {
  const trimmed = (url || '').trim().replace(/\/+$/, '');
  if (trimmed && !/^https?:\/\//i.test(trimmed)) {
    throw new Error('后端地址必须以 http:// 或 https:// 开头');
  }
  try {
    if (trimmed) localStorage.setItem(SERVER_BASE_KEY, trimmed);
    else localStorage.removeItem(SERVER_BASE_KEY);
  } catch { /* ignore */ }
  return trimmed;
}

/** 管理员视图切换：查看目标用户的数据（后端 X-YZ-View-As 收口校验 admin 权限） */
const VIEW_AS_KEY = 'yz_view_as';
export function getViewAs(): { id: string; username: string } | null {
  try {
    const raw = localStorage.getItem(VIEW_AS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
export function setViewAs(v: { id: string; username: string } | null): void {
  try {
    if (v) localStorage.setItem(VIEW_AS_KEY, JSON.stringify(v));
    else localStorage.removeItem(VIEW_AS_KEY);
  } catch { /* ignore */ }
}

/** 生效后端地址：用户页面配置 > 打包内置 > ''（未配置，走各端默认）。 */
export function getEffectiveServerBase(): string {
  // 完整桌面版必须使用随包后端。旧壳包可能在同一用户目录留下 yz_server_base，
  // 若不隔离会把 Pro 包静默劫持到另一台服务器，表现得像“打错包/模式不对”。
  if (hasLocalBackend) return '';
  return getServerBase() || getBakedServerBase();
}

/** 配置了后端地址时返回 `<base>/api`，否则 ''（未配置）。 */
function serverBaseApi(): string {
  const base = getEffectiveServerBase();
  return base ? base + '/api' : '';
}

export const API_BASE = hasLocalBackend
  ? LOCAL_API_BASE
  : serverBaseApi()
    || (isElectron
      ? LOCAL_API_BASE
      : isCapacitor && !mobileShellPreview
        ? (mobileRemoteBase ? mobileRemoteBase.replace(/\/$/, '') + '/api' : LOCAL_API_BASE)
        : '/api');
const BASE_URL = API_BASE;

/** 拼出带本机端口/远程基址的完整 API 地址，供图片等需要带授权头的裸请求使用。 */
export function apiUrl(path: string): string {
  return BASE_URL + path;
}

/**
 * 把 API 路径（如 `/plugin/ops-shell/term/ws`）转成 WebSocket URL。
 *
 * 为什么要有这个函数：API_BASE 各端形态不同 —— Electron/Capacitor 是绝对地址、
 * Web 是 `/api` 相对路径。各处自己拼 `ws://` 必然在某一端拼错，统一在这里补成
 * 绝对地址再换协议。
 *
 * 授权码走 `?license=`：浏览器 WebSocket **带不了自定义请求头**，与媒体流是同一限制，
 * 后端 `extractLicenseCode` 已兜底解析该 query（见 server/license-guard.ts）；
 * 服务端的 upgrade 分发层会用它做与 REST 同口径的授权校验。
 */
export function wsUrl(path: string): string {
  const base = API_BASE.startsWith('http') ? API_BASE : `${window.location.origin}${API_BASE}`;
  const u = new URL(base);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  const prefix = u.pathname.replace(/\/+$/, '');
  const url = `${u.origin}${prefix}${path.startsWith('/') ? path : `/${path}`}`;
  const license = getLicenseCodeSync();
  // multi 多用户模式：浏览器 WS 带不了 Authorization 头 → token 走 ?token= query
  // （服务端 wsUpgradeAuthorized 校验；guest 模式后端不看它，带上无害）。
  const token = getToken();
  const workspaceId = getWorkspaceId();
  const parts: string[] = [];
  if (license) parts.push(`license=${encodeURIComponent(license)}`);
  if (token) parts.push(`token=${encodeURIComponent(token)}`);
  if (workspaceId) parts.push(`workspace=${encodeURIComponent(workspaceId)}`);
  const extra = parts.join('&');
  return extra ? `${url}${url.includes('?') ? '&' : '?'}${extra}` : url;
}

/**
 * 媒体直链的 query 鉴权参数（**已带前导 `&`**，直接拼到已有 query 后面）。
 *
 * ★★★ 为什么必须有（2026-11-02 用户报「视频 0MB 流式读取失败且超过内嵌播放上限」）：
 *   `<video>` / `<audio>` / `<img>` / iframe 的请求由浏览器自己发起，**带不了
 *   Authorization 头**，也带不了 X-YZ-View-As。multi 模式下媒体端点于是被判
 *   游客或 403/401 —— 界面上一切媒体预览全挂，而普通接口（走 apiFetch）完全正常。
 *   服务端已按同一口径兜底：query 令牌只在 GET/HEAD 上接受（见 server/auth.ts）。
 * ★ 与 wsUrl 注入的 extra 完全同口径，新增媒体地址时不要再各自拼 license。
 */
export function mediaAuthQuery(): string {
  const parts: string[] = [];
  const license = getLicenseCode();
  if (license) parts.push(`license=${encodeURIComponent(license)}`);
  const token = getToken();
  if (token) parts.push(`token=${encodeURIComponent(token)}`);
  const workspaceId = getWorkspaceId();
  if (workspaceId) parts.push(`workspace=${encodeURIComponent(workspaceId)}`);
  const viewAs = getViewAs();
  if (viewAs?.id) parts.push(`viewAs=${encodeURIComponent(viewAs.id)}`);
  return parts.length ? '&' + parts.join('&') : '';
}

/**
 * 给浏览器直连的媒体 URL 补上鉴权 query。
 *
 * `<img>` / CSS background-image / `<video>` 等请求无法带 Authorization 头，
 * multi 模式下必须走 query 令牌；否则接口数据正常，但图片会全部变成破图。
 */
export function withMediaAuthQuery(url: string): string {
  const query = mediaAuthQuery();
  if (!query) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${query.slice(1)}`;
}

/** 当前配置的移动端远程后端地址；未配置返回 ''（走 APK 内嵌本地后端） */
export function getMobileApiBase(): string {
  try {
    return localStorage.getItem(MOBILE_API_BASE_KEY) || '';
  } catch {
    return '';
  }
}

/**
 * 写入移动端远程后端地址；传空串 = 清除配置，回落内嵌本地后端。
 * 只校验 http(s) 形态并去尾斜杠，不做连通性探测（探测交给「测试」入口或用户）。
 * ⚠️ BASE_URL 是模块级常量：本函数写完后**新值不会自动作用于已建立的请求**，
 * 设置页保存后需 location.reload() 一次性重载生效（免用户手动重启 App）。
 */
export function setMobileApiBase(url: string): string {
  const trimmed = (url || '').trim().replace(/\/+$/, '');
  if (trimmed && !/^https?:\/\//i.test(trimmed)) {
    throw new Error('API 地址必须以 http:// 或 https:// 开头');
  }
  try {
    if (trimmed) localStorage.setItem(MOBILE_API_BASE_KEY, trimmed);
    else localStorage.removeItem(MOBILE_API_BASE_KEY);
  } catch { /* ignore */ }
  return trimmed;
}

/**
 * 当前是否配置了远程（非内嵌）后端——移动端填了 `mobile_api_base`，或轻量壳填了服务器地址。
 * 远程后端 / 企业登录后端在探测失败时必须按「需要登录」封口处理，不能误判成免登录 guest。
 */
export function hasRemoteBackendConfigured(): boolean {
  if (hasLocalBackend) return false;
  if (isCapacitor && !mobileShellPreview) return !!getMobileApiBase();
  if (isShellMode) return !!getEffectiveServerBase();
  return false;
}

export function getToken(): string | null {
  try {
    return localStorage.getItem('auth_token');
  } catch {
    return null;
  }
}

export function getWorkspaceId(): string {
  try {
    return localStorage.getItem(WORKSPACE_KEY) || '';
  } catch {
    return '';
  }
}

export function setWorkspaceId(id: string | null): void {
  try {
    if (id) localStorage.setItem(WORKSPACE_KEY, id);
    else localStorage.removeItem(WORKSPACE_KEY);
  } catch { /* ignore */ }
}

/** 本地已存授权码。授权门禁（后端 YZ_LICENSE_GUARD=1）开启时所有业务接口都要带上。
 *
 *  取值走 license-code 模块的内存缓存：授权码已改为存 keyring（桌面端 DPAPI 加密），
 *  异步 IO 不适合放在同步的请求头构造里。缓存由授权 store 在启动时填充。 */
export function getLicenseCode(): string | null {
  return getLicenseCodeSync();
}

/**
 * 给直连（不走 apiFetch）的请求补上鉴权与授权头。
 *
 * 为什么需要：SSE 流、tool-result 这类请求直接用 fetch，各自重复拼 Authorization；
 * 授权门禁上线后如果漏补 x-license，会表现为「界面正常但聊天流 403」这种局部故障。
 * 统一走这里，新增直连请求不再需要各自记住两套头。
 * 传 undefined 的 value 会被跳过，便于调用方保留自己的 Content-Type（如 SSE 不设 JSON）。
 */
export function buildRequestHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const token = getToken();
  if (token && !headers['Authorization']) headers['Authorization'] = `Bearer ${token}`;
  const workspaceId = getWorkspaceId();
  if (workspaceId && !headers['x-yz-workspace']) headers['x-yz-workspace'] = workspaceId;
  const license = getLicenseCode();
  if (license && !headers['x-license']) headers['x-license'] = license;
  return headers;
}

export function setToken(t: string | null) {
  try {
    if (t) localStorage.setItem('auth_token', t);
    else localStorage.removeItem('auth_token');
  } catch {}
}

/**
 * 接口错误。除了一句 error，还要能把后端附带的结构化明细带出来。
 *
 * 为什么需要 details：后端在 400 时会把「为什么不让你跑」的清单放在响应 data 里
 * （典型是工作流预检 issues）。若只返回 error，前端就只能显示笼统的「启动失败」，
 * 用户不知道该改什么 —— 实测踩到过（预检面板显示成「启动失败 / 运行前检查未通过」）。
 *
 * ⚠️ 字段名**必须叫 details 不能叫 data**：成功分支是 `{ data }`，调用方普遍用
 * `'data' in r` 区分成功/失败。错误分支若也叫 data，这个判别对两边都成立，
 * TypeScript 会把 data 推成 `T | unknown` = unknown，连带 15+ 处调用方全部类型报错。
 */
export interface ApiError {
  error: string;
  status?: number;
  code?: string;
  details?: unknown;
}

/**
 * 首次登录强制改密闸（403 PASSWORD_CHANGE_REQUIRED）全局回调。
 * 后台任何业务接口被闸挡住时立即通知 UI 弹回改密页，而不是让各页面把
 * 「首次登录请先修改密码」包装成「尚未配置模型平台 / 预检暂不可用」。
 */
type PasswordChangeRequiredListener = () => void;
const passwordChangeRequiredListeners = new Set<PasswordChangeRequiredListener>();
export function onPasswordChangeRequired(listener: PasswordChangeRequiredListener): () => void {
  passwordChangeRequiredListeners.add(listener);
  return () => { passwordChangeRequiredListeners.delete(listener); };
}
function notifyPasswordChangeRequired(code: unknown): void {
  if (code !== 'PASSWORD_CHANGE_REQUIRED') return;
  for (const listener of passwordChangeRequiredListeners) {
    try { listener(); } catch { /* 监听器异常不影响接口原错误返回 */ }
  }
}

/**
 * GET 请求在「后端不可达」时的退避重试延迟（毫秒）。
 *
 * ★ 为什么 GET 需要重试而 POST 不需要（2026-11-16）：
 *   移动端内嵌 Node 后端是**异步拉起**的，且已知存在「启动即死/静默死亡」的窗口
 *   （见 docs/移动端遗留问题与设备信息-2026-11-16.md 的 P0 条目）。
 *   这段时间里任何 GET 都会拿到 `status: 0`（连接被拒）。
 *   而**学习各科目页面全是裸 api.get**（无重试）⇒ 一进课程页就弹
 *   「学习路线加载失败」「课时加载失败」，用户看到的就是**课程页面读取异常**
 *   （重进页面也未必好 —— 后端可能仍在起）。
 *   GET 幂等，重试绝对安全；POST 重试会重复写入 ⇒ **只对 GET/HEAD 重试**。
 *   退避总预算 ~2.4s，覆盖内嵌后端实测 1~3s 的冷启动窗口。
 */
const GET_RETRY_DELAYS_MS = [400, 800, 1200];
/**
 * 插件后端路由在宿主启动完成前会短暂 404。
 *
 * 插件系统在主进程监听之后异步恢复/激活插件，页面可能先挂载并发 GET。
 * 这不是“插件缺失”，而是一个启动窗口；若立即把 404 弹给用户，就会出现
 * “页面内容明明已显示，却红框提示后端缺功能”。只对幂等 GET 的插件路径做短退避。
 */
const PLUGIN_ROUTE_RETRY_DELAYS_MS = [250, 500, 750, 1000, 1500, 2000, 3000];

/** 该请求是否幂等（可安全重试）。未指定 method 的 api.get 视为 GET。 */
function isIdempotentMethod(method?: string): boolean {
  const m = String(method || 'GET').toUpperCase();
  return m === 'GET' || m === 'HEAD';
}

function isPluginRoute(path: string): boolean {
  return path.startsWith('/plugin/');
}

/** 从本地/上游错误报文里尽量抠出人话：兼容 {error:'x'} / {message:'x'} / {error:{message:'x'}}。 */
function httpErrorDetail(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (!raw || typeof raw !== 'object') return '';
  const v = raw as Record<string, unknown>;
  for (const key of ['message', 'msg', 'detail', 'error']) {
    const x = v[key];
    if (typeof x === 'string' && x.trim()) return x.trim();
    if (x && typeof x === 'object' && typeof (x as { message?: unknown }).message === 'string') {
      const m = String((x as { message: string }).message).trim();
      if (m) return m;
    }
  }
  return '';
}

function friendlyHttpError(status: number, raw?: unknown): string {
  const text = httpErrorDetail(raw);
  if (status === 404) {
    const low = text.toLowerCase();
    if (text && !/^HTTP\s*404\b/i.test(text) && low !== 'not found' && low !== '404 not found') return text;
    return '当前后端缺少这个功能（本地路由返回 404），请更新服务端或对应插件后重试。';
  }
  if (status === 401 || status === 403) {
    if (text && !/^HTTP\s*\d+/i.test(text)) return text;
    return `本地服务拒绝访问（HTTP ${status}）：请检查登录状态、授权码或当前账号权限。`;
  }
  if (status >= 500) {
    // 后端 5xx 通常会带具体原因（如 SQL/校验异常文本），优先透出真实信息，
    // 否则一律泛化成「服务暂时不可用」会让用户和排障者都看不到根因。
    if (text && !/^HTTP\s*\d+/i.test(text)) return text;
    return '服务暂时不可用，请稍后重试；如果持续失败，请查看后端日志。';
  }
  return text && !/^HTTP\s*\d+/i.test(text) ? text : `请求失败（${status}）`;
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit = {},
  opts: { retry?: boolean } = {},
): Promise<{ data: T } | ApiError> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string> | undefined) || {}),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const workspaceId = getWorkspaceId();
  if (workspaceId) headers['x-yz-workspace'] = workspaceId;
  // 管理员视图切换（2026-11-01）：查看指定用户的数据（后端校验 admin 权限，普通用户带了这个头也会被忽略）
  const viewAs = getViewAs();
  if (viewAs?.id) headers['x-yz-view-as'] = viewAs.id;
  const licenseCode = getLicenseCode();
  if (licenseCode) headers['x-license'] = licenseCode;

  // ★ 两类启动竞态都只对幂等方法重试：
  //   ① 后端尚未监听 → status 0；
  //   ② 插件层尚未挂载路由 → 插件 GET 的 404。
  const idempotent = isIdempotentMethod(options.method);
  let networkAttempt = 0;
  let pluginRouteAttempt = 0;

  for (;;) {
    const outcome = await fetchOnce<T>(path, options, headers);
    if (opts.retry !== false && outcome.status === 0 && idempotent && networkAttempt < GET_RETRY_DELAYS_MS.length) {
      await new Promise((r) => setTimeout(r, GET_RETRY_DELAYS_MS[networkAttempt]));
      networkAttempt += 1;
      continue;
    }
    if (
      outcome.status === 404
      && idempotent
      && isPluginRoute(path)
      && pluginRouteAttempt < PLUGIN_ROUTE_RETRY_DELAYS_MS.length
    ) {
      await new Promise((r) => setTimeout(r, PLUGIN_ROUTE_RETRY_DELAYS_MS[pluginRouteAttempt]));
      pluginRouteAttempt += 1;
      continue;
    }
    return outcome.result;
  }
}

/** 单次请求：返回归一化结果。status 0 = 未拿到 HTTP 响应（网络层失败，可重试）。 */
async function fetchOnce<T>(
  path: string,
  options: RequestInit,
  headers: Record<string, string>,
): Promise<{ result: { data: T } | ApiError; status: number }> {
  const res = await fetch(BASE_URL + path, { ...options, headers }).catch((e: unknown) => {
    // ★★★ 网络层错误**必须转成 ApiError 返回，绝不能抛出去**。
    //
    // 背景（2026-09-22 定位到的移动端"数据不初始化"根因）：
    //   Capacitor 真机的启动顺序是「WebView 先加载前端 → 内嵌 Node 后端后启动」，
    //   于是**首个请求必然打在一个还没监听的后端上** → `ERR_CONNECTION_REFUSED`
    //   → `fetch` 抛 `TypeError: Failed to fetch`。
    //   而本函数原先没有 catch，异常直接冒泡：
    //     ① `licenseStore.init()` 挂掉 → 路由守卫 `await init()` 抛错 →
    //        **`[Vue Router] Unexpected error when starting the router`** →
    //        `.chat-page` 从未挂载 → `useChat.onMounted()` 根本没执行 →
    //        **平台/模型/智能体/技能全是空的**（用户："数据初始化不行"）；
    //     ② 任何一处调用方（如 mounted hook）也会被这一下打死
    //        （`Unhandled error during execution of mounted hook`）。
    //   ★ 这与 ApiError 的设计意图一致：**失败是返回值，不是异常** ——
    //     只有"网络层没接住"这个漏洞让异常漏了出去。
    //   返回 status: 0 作为"未拿到 HTTP 响应"的哨兵值，调用方据此区分
    //   「后端不可达（可重试）」与「后端明确拒绝（4xx/5xx）」。
    void e;
    return null;
  });
  if (!res) {
    return { result: { error: 'NETWORK_UNREACHABLE', status: 0 }, status: 0 };
  }
  const json = await res.json().catch(() => ({ error: friendlyHttpError(res.status) }));
  if (!res.ok) {
    notifyPasswordChangeRequired((json as any).code);
    // 本地模式已屏蔽鉴权，401 不再清 token 跳登录
    return {
      result: {
        error: friendlyHttpError(res.status, json),
        status: res.status,
        code: (json as any).code,
        details: (json as any).data ?? (json as any).error?.details,
      },
      status: res.status,
    };
  }
  if (json.error) {
    notifyPasswordChangeRequired((json as any).code);
    return {
      result: { error: json.error, status: res.status, code: (json as any).code, details: (json as any).data ?? (json as any).error?.details },
      status: res.status,
    };
  }
  // 认证接口返回 { token, user }，其他接口返回 { data: ... }
  if (json.token) return { result: { data: json as T }, status: res.status };
  // ★ 2026-10-11：透传 data 之外的顶层字段（如消息分页的 hasMore / oldestCursor）。
  //   此前只返回 { data }，分页元数据被静默丢弃 → 前端 hasMore 恒 false，懒加载永不触发。
  //   ★ 向后兼容：调用方不读这些字段则行为不变；仅当响应**没有 data 键**时回落整个 json。
  //   ★★ 2027-01-01：绝不能用 `payload ?? json` 回落 —— 后端 `{ data: null }`（如当天无日报）
  //      会被错包成 `{ data: { data: null } }`，调用方拿到非空伪对象 `digest`，
  //      模板读 `digest.stats.scanned` 抛 TypeError 打断 Vue 渲染队列 ⇒ 弹窗 tab/关闭全失灵。
  if (!json || typeof json !== 'object' || !Object.prototype.hasOwnProperty.call(json, 'data')) {
    return { result: { data: json as T }, status: res.status };
  }
  const { data: payload, ...meta } = json as Record<string, any>;
  return { result: { data: payload, ...meta } as { data: T }, status: res.status };
}

export const api = {
  get<T = any>(path: string) {
    return apiFetch<T>(path);
  },
  post<T = any>(path: string, body?: unknown) {
    return apiFetch<T>(path, { method: 'POST', body: body !== undefined ? JSON.stringify(body) : undefined });
  },
  patch<T = any>(path: string, body: unknown) {
    return apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
  },
  put<T = any>(path: string, body?: unknown) {
    return apiFetch<T>(path, { method: 'PUT', body: body !== undefined ? JSON.stringify(body) : undefined });
  },
  delete<T = any>(path: string) {
    return apiFetch<T>(path, { method: 'DELETE' });
  },
};
