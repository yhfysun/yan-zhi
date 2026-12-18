// OnlyOffice Document Server 对接（docx / xlsx / pptx 真·高保内嵌可编辑，2026-12-13）。
//
// 定位：引擎本体（OnlyOffice DS）**不进安装包**，由用户自行部署（Docker / 原生）。
//      本文件只做「应用侧对接」：存配置、探测健康、签发编辑器配置、提供签名下载与保存回调。
//      默认关（enabled=false）时前端完全不触碰这套，走原有 docx-preview / mammoth / OfficeDocumentView。
//
// 安全：
//   · 会话类端点（/config /status /doc-config）经 authMiddleware，沿用登录身份。
//   · DS 取文件（/file/:token）与保存回调（/callback/:token）由 OnlyOffice 服务器发起，
//     带不了我们的 Bearer —— 改用短期签名 token 鉴权；路径仍二次校验 allowed-roots。
//   · 下载 URL 与回调 URL 的「可达基址」是用户配的 reachableHost（DS 要能反向访问本服务）。
//
// 端点：
//   GET  /api/office/onlyoffice/config      → { data: { enabled, serverUrl, reachableHost, hasJwtSecret } }
//   POST /api/office/onlyoffice/config      → 保存 { enabled, serverUrl, jwtSecret?, reachableHost? }
//   GET  /api/office/onlyoffice/status      → { data: { enabled, ok, detail } }  （服务端代理探测，免 CORS）
//   POST /api/office/onlyoffice/doc-config  { path } → { data: { serverUrl, config } }
//   GET  /api/office/onlyoffice/file/:token     → 文件流（DS 用）
//   POST /api/office/onlyoffice/callback/:token → DS 保存回写
import { Router, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { isAllowedPathForUser } from '../services/allowed-roots.js';
import { dataDir } from '../db.js';
import { detectRunningDs, startProvision, getProvisionState } from '../services/onlyoffice-install.js';
import {
  executionProfileForRequest,
  getExecutionProfile,
  hostedRemoteTargetDeniedReason,
  isHostedNetworkProfile,
  type ExecutionProfile,
} from '../execution-profile.js';

const router = Router();

const CONFIG_PATH = path.join(dataDir, 'onlyoffice.json');

/** OO 支持的办公扩展名 → documentType（OO 口径：word / cell / slide） */
const EXT_TYPE: Record<string, 'word' | 'cell' | 'slide'> = {
  '.docx': 'word', '.xlsx': 'cell', '.xlsm': 'cell', '.pptx': 'slide',
};

interface OoConfig {
  enabled: boolean;
  serverUrl: string;      // 浏览器加载 api.js 的地址（DS 公网/本机地址），如 http://localhost:8080
  reachableHost: string;  // DS 反向访问本服务的基址，如 http://127.0.0.1:3001 或 http://host.docker.internal:3001
  jwtSecret: string;      // 与本服务↔DS 共享的签名密钥
  dsJwt: boolean;         // 编辑器 config 是否需要签 token 给 DS 校验（复用外部 DS 时多为 false）
}

const DEFAULT_CONFIG: OoConfig = { enabled: false, serverUrl: '', reachableHost: '', jwtSecret: '', dsJwt: false };

function readConfig(): OoConfig {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function writeConfig(cfg: OoConfig): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg), 'utf8');
}

/** 去掉结尾多余的 /，避免拼出 //api/... */
function trimSlash(s: string): string {
  return String(s || '').trim().replace(/\/+$/, '');
}

function privateOrReservedAddress(addr: string): boolean {
  const raw = String(addr || '').trim().toLowerCase();
  const ip = raw.replace(/^::ffff:/, '');
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0
      || a === 10
      || a === 127
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || a >= 224;
  }
  if (isIP(ip) === 6) {
    return ip === '::'
      || ip === '::1'
      || ip.startsWith('fe8')
      || ip.startsWith('fe9')
      || ip.startsWith('fea')
      || ip.startsWith('feb')
      || ip.startsWith('fc')
      || ip.startsWith('fd')
      || ip.startsWith('ff');
  }
  return false;
}

/** 托管版 OnlyOffice 目标校验：拒绝回环、私网、链路本地与云元数据，并在 DNS 后复查。 */
export async function validateHostedHttpUrl(
  raw: string,
  label: string,
  profile: ExecutionProfile = getExecutionProfile(),
): Promise<string | null> {
  if (!isHostedNetworkProfile(profile)) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return `${label} 不是合法 URL`;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return `${label} 只允许 http/https`;
  if (parsed.username || parsed.password) return `${label} 不允许携带用户名/密码`;
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const denied = hostedRemoteTargetDeniedReason(host);
  if (denied) return `${label}：${denied}`;
  if (privateOrReservedAddress(host)) return `${label} 禁止连接回环/私网/链路本地/云元数据地址：${host}`;
  if (!isIP(host)) {
    try {
      const addrs = await lookup(host, { all: true, verbatim: true });
      for (const row of addrs) {
        if (privateOrReservedAddress(row.address) || hostedRemoteTargetDeniedReason(row.address)) {
          return `${label} 域名解析到受限地址（${row.address}），已拒绝`;
        }
      }
    } catch {
      return `${label} 域名无法解析：${host}`;
    }
  }
  return null;
}

/** 文件级稳定 key：路径 + 修改时间，改过就换，逼 DS 重新拉取 */
function docKey(p: string): string {
  let mtime = 0;
  try { mtime = fs.statSync(p).mtimeMs; } catch { /* ignore */ }
  return crypto.createHash('md5').update(`${p}:${Math.round(mtime)}`).digest('hex').slice(0, 32);
}

// ===== 会话类端点（前端调用，带 Bearer）=====

router.get('/config', authMiddleware, (_req: Request, res: Response) => {
  const cfg = readConfig();
  // 不回传明文密钥，只告诉前端是否已配置
  res.json({ data: { enabled: cfg.enabled, serverUrl: cfg.serverUrl, reachableHost: cfg.reachableHost, hasJwtSecret: !!cfg.jwtSecret } });
});

router.post('/config', authMiddleware, async (req: Request, res: Response) => {
  const body = (req.body || {}) as Partial<OoConfig>;
  const cur = readConfig();
  const next: OoConfig = {
    enabled: typeof body.enabled === 'boolean' ? body.enabled : cur.enabled,
    serverUrl: typeof body.serverUrl === 'string' ? trimSlash(body.serverUrl) : cur.serverUrl,
    reachableHost: typeof body.reachableHost === 'string' ? trimSlash(body.reachableHost) : cur.reachableHost,
    jwtSecret: typeof body.jwtSecret === 'string' && body.jwtSecret ? body.jwtSecret.trim() : cur.jwtSecret,
    dsJwt: cur.dsJwt,
  };
  if (next.enabled) {
    const profile = executionProfileForRequest(isLoopbackRequest(req));
    if (!/^https?:\/\//i.test(next.serverUrl)) { res.status(400).json({ error: '启用需填写 DS 服务地址（http(s)://…）' }); return; }
    if (!/^https?:\/\//i.test(next.reachableHost)) { res.status(400).json({ error: '启用需填写 DS 可访问的本服务地址（reachableHost）' }); return; }
    const serverDenied = await validateHostedHttpUrl(next.serverUrl, 'serverUrl', profile);
    if (serverDenied) { res.status(403).json({ error: serverDenied, code: 'HOSTED_OUTBOUND_TARGET_DENIED' }); return; }
    const callbackDenied = await validateHostedHttpUrl(next.reachableHost, 'reachableHost', profile);
    if (callbackDenied) { res.status(403).json({ error: callbackDenied, code: 'HOSTED_OUTBOUND_TARGET_DENIED' }); return; }
  }
  try {
    writeConfig(next);
  } catch (e: unknown) {
    res.status(500).json({ error: `保存配置失败：${e instanceof Error ? e.message : String(e)}` }); return;
  }
  res.json({ data: { enabled: next.enabled, serverUrl: next.serverUrl, reachableHost: next.reachableHost, hasJwtSecret: !!next.jwtSecret } });
});

// 服务端代理健康探测：避开浏览器直连 DS 的 CORS / 混合内容问题。
router.get('/status', authMiddleware, async (req: Request, res: Response) => {
  const cfg = readConfig();
  if (!cfg.enabled || !cfg.serverUrl) { res.json({ data: { enabled: cfg.enabled, ok: false, detail: '未启用或未配置地址' } }); return; }
  const denied = await validateHostedHttpUrl(
    cfg.serverUrl,
    'serverUrl',
    executionProfileForRequest(isLoopbackRequest(req)),
  );
  if (denied) {
    res.status(403).json({ data: { enabled: true, ok: false, detail: denied }, error: denied, code: 'HOSTED_OUTBOUND_TARGET_DENIED' });
    return;
  }
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    // DS 标准健康端点返回纯文本 "true"
    const r = await fetch(`${trimSlash(cfg.serverUrl)}/healthcheck`, { signal: ctl.signal }).finally(() => clearTimeout(t));
    const text = (await r.text()).trim();
    const ok = r.ok && (text === 'true' || text.length === 0 || r.status === 200);
    res.json({ data: { enabled: true, ok, detail: ok ? '引擎在线' : `健康检查返回 ${r.status} ${text.slice(0, 80)}` } });
  } catch (e: unknown) {
    res.json({ data: { enabled: true, ok: false, detail: `无法连接引擎：${e instanceof Error ? e.message : String(e)}` } });
  }
});

// ===== 单一开关驱动的自动配置（无损：只检测复用，不安装任何东西）=====
// 落一次自动配置。始终保证有 jwtSecret（供我们自己的 file/callback 访问令牌用）；
// dsJwt=false 表示「与外部 DS 不共享密钥」→ 不给编辑器 config 签 token（避免 DS 校验失败）。
function persistAutoReady(serverUrl: string, reachableHost: string, sharedSecret = false): void {
  const cur = readConfig();
  const secret = cur.jwtSecret || crypto.randomBytes(24).toString('hex');
  writeConfig({
    enabled: true,
    serverUrl: trimSlash(serverUrl),
    reachableHost: trimSlash(reachableHost),
    jwtSecret: secret,
    dsJwt: sharedSecret,
  });
}

// POST /enable —— 前端唯一入口。秒查复用现成 DS；没找到则起一次无损检测，前端转 /state 轮询。
// ★ 绝不安装任何东西（不装 Docker、不静默装引擎）；needInstall 时由前端在用户确认后另行处理。
router.post('/enable', authMiddleware, async (req: Request, res: Response) => {
  if (isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)))) {
    res.status(403).json({
      error: '网络版不会探测服务器本机端口。请手动填写外部 OnlyOffice 地址，且不得指向后端宿主机、私网或云元数据。',
      code: 'HOSTED_LOCAL_ENGINE_PROBE_DISABLED',
    });
    return;
  }
  try {
    const found = await detectRunningDs();
    if (found) { persistAutoReady(found.serverUrl, found.reachableHost, false); res.json({ data: { ready: true, method: 'reuse' } }); return; }
  } catch { /* 探测异常按“没找到”处理 */ }
  startProvision();
  res.json({ data: { ready: false, needInstall: true } });
});

// GET /state —— 轮询：已启用直接就绪；否则回报无损检测结果（复用 / 需要安装）。
router.get('/state', authMiddleware, async (req: Request, res: Response) => {
  const cfg = readConfig();
  if (cfg.enabled && cfg.serverUrl) {
    res.json({ data: { ready: true, enabled: true, serverUrl: cfg.serverUrl, message: '引擎已启用' } });
    return;
  }
  if (isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)))) {
    res.json({
      data: {
        ready: false,
        enabled: false,
        detecting: false,
        needInstall: false,
        message: '网络版不探测宿主端口；请手动配置外部 OnlyOffice 服务地址。',
      },
    });
    return;
  }
  const st = getProvisionState();
  if (st.done && st.method === 'reuse' && st.serverUrl && st.reachableHost) {
    persistAutoReady(st.serverUrl, st.reachableHost, false);
    res.json({ data: { ready: true, enabled: true, method: 'reuse', message: '已复用本机引擎' } });
    return;
  }
  res.json({
    data: {
      ready: false,
      enabled: false,
      detecting: st.running,
      needInstall: st.done && st.method === 'none',
      message: st.message,
    },
  });
});

// POST /disable —— 关掉（保留 serverUrl/密钥，下次开关免重配）。
router.post('/disable', authMiddleware, (_req: Request, res: Response) => {
  const cur = readConfig();
  writeConfig({ ...cur, enabled: false });
  res.json({ data: { ready: false } });
});

// 签发编辑器配置：DS 用它 + api.js 起一个内嵌编辑器实例。
router.post('/doc-config', authMiddleware, (req: Request, res: Response) => {
  const cfg = readConfig();
  if (!cfg.enabled || !cfg.serverUrl) { res.status(400).json({ error: 'ENGINE_NOT_CONFIGURED', message: 'OnlyOffice 引擎未启用' }); return; }
  if (!cfg.jwtSecret) { res.status(400).json({ error: 'ENGINE_NO_SECRET', message: '请先配置与引擎共享的密钥（JWT Secret）' }); return; }

  const userId = req.user!.userId;
  const username = req.user!.username || userId;
  const p = String((req.body || {}).path || '').trim();
  if (!p || p.length > 1000) { res.status(400).json({ error: 'path 为必填项' }); return; }
  const ext = path.extname(p).toLowerCase();
  const documentType = EXT_TYPE[ext];
  if (!documentType) { res.status(400).json({ error: `不支持的格式：${ext || '未知'}` }); return; }
  const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
  if (!isAllowedPathForUser(userId, p, executionProfile)) { res.status(403).json({ error: '路径不在允许范围内' }); return; }
  try { if (!fs.statSync(p).isFile()) { res.status(404).json({ error: '文件不存在' }); return; } }
  catch { res.status(404).json({ error: '文件不存在' }); return; }

  const base = trimSlash(cfg.reachableHost);
  // 访问令牌：DS 拉文件 / 回调保存都靠它（短期、含路径与身份）。
  const token = jwt.sign({ userId, username, path: p, mode: 'edit', executionProfile }, cfg.jwtSecret, { expiresIn: '8h' });

  const config: any = {
    document: {
      fileType: ext.replace('.', ''),
      key: docKey(p),
      title: path.basename(p),
      url: `${base}/api/office/onlyoffice/file/${token}`,
      permissions: { edit: true, download: true, comment: true },
    },
    documentType,
    editorConfig: {
      callbackUrl: `${base}/api/office/onlyoffice/callback/${token}`,
      mode: 'edit',
      lang: 'zh-CN',
      user: { id: userId, name: username },
      customization: { autosave: true, forcesave: true, compactHeader: true },
    },
    type: 'desktop',
  };
  // DS 若开启 JWT 且与我们共享密钥，需校验整份 config 的签名 token；复用外部 DS（不共享密钥）时不签，避免校验失败。
  if (cfg.dsJwt) config.token = jwt.sign(config, cfg.jwtSecret, { expiresIn: '8h' });

  res.json({ data: { serverUrl: trimSlash(cfg.serverUrl), config } });
});

// ===== DS 侧端点（无会话，token 鉴权）=====

/** 校验 DS 传回的 token，返回载荷或 null。 */
function verifyAccess(req: Request): { userId: string; path: string; executionProfile: ExecutionProfile } | null {
  const cfg = readConfig();
  if (!cfg.jwtSecret) return null;
  try {
    const payload = jwt.verify(String(req.params.token || ''), cfg.jwtSecret) as any;
    if (!payload?.userId || !payload?.path) return null;
    const executionProfile: ExecutionProfile = payload.executionProfile === 'hosted_network'
      || payload.executionProfile === 'local_desktop'
      ? payload.executionProfile
      : getExecutionProfile();
    return { userId: payload.userId, path: payload.path, executionProfile };
  } catch {
    return null;
  }
}

// DS 拉取原始文档字节。
router.get('/file/:token', async (req: Request, res: Response) => {
  const v = verifyAccess(req);
  if (!v) { res.status(401).json({ error: 'invalid token' }); return; }
  if (!isAllowedPathForUser(v.userId, v.path, v.executionProfile)) { res.status(403).json({ error: 'forbidden path' }); return; }
  try { if (!fs.statSync(v.path).isFile()) { res.status(404).json({ error: 'not found' }); return; } }
  catch { res.status(404).json({ error: 'not found' }); return; }
  res.sendFile(path.resolve(v.path), (err) => { if (err && !res.headersSent) res.status(500).json({ error: 'send failed' }); });
});

// DS 保存回调：status 2（关闭时保存）/ 6（强制保存）时，从 DS 存储下载新版并原子回写。
router.post('/callback/:token', async (req: Request, res: Response) => {
  const v = verifyAccess(req);
  if (!v) { res.json({ error: 1 }); return; }
  const { status, url } = (req.body || {}) as { status?: number; url?: string };
  // 非保存态（编辑中/无改动关闭）：确认即可。
  if (status !== 2 && status !== 6) { res.json({ error: 0 }); return; }
  if (!url) { res.json({ error: 1 }); return; }
  if (!isAllowedPathForUser(v.userId, v.path, v.executionProfile)) { res.json({ error: 1 }); return; }
  if (isHostedNetworkProfile(v.executionProfile)) {
    const cfg = readConfig();
    let sameOrigin = false;
    try { sameOrigin = new URL(url).origin === new URL(cfg.serverUrl).origin; } catch { sameOrigin = false; }
    if (!sameOrigin) { res.json({ error: 1 }); return; }
    const denied = await validateHostedHttpUrl(url, 'OnlyOffice 回调下载地址', v.executionProfile);
    if (denied) { res.json({ error: 1 }); return; }
  }

  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 30000);
    const r = await fetch(url, { signal: ctl.signal }).finally(() => clearTimeout(t));
    if (!r.ok) { res.json({ error: 1 }); return; }
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) { res.json({ error: 1 }); return; }
    // 原子写：先写同目录临时文件再 rename，避免写一半损坏原文件。
    const tmp = `${v.path}.oo-${Date.now()}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, v.path);
    res.json({ error: 0 });
  } catch {
    res.json({ error: 1 });
  }
});

export default router;
