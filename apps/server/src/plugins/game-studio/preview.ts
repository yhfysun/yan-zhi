// 游戏预览运行器（plan.md Task 2.2）
//
// 隔离模型：
//   - 独立 Node HTTP 服务、仅绑定 127.0.0.1、**独立端口 = 独立 origin**：
//     游戏脚本与宿主应用（主服务端口）不同源，读不到宿主 localStorage / Cookie / 桌面 API。
//   - 只通过 GameWorkspaceStore 读取工程文件（路径校验/symlink 防护复用 Task 1.2）。
//   - CSP 默认只允许同源资源，禁止外链与连接外网（Task 6.1 的"禁止外链"预演）。
//   - 注入控制台桥（/_yz/console-bridge.js）：游戏页 console.error / window.onerror /
//     unhandledrejection 经 postMessage 回传父窗口，供证据面板展示（Task 2.2 验收）。
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { randomUUID } from 'node:crypto';
import { getGameBuild, listGamePublications } from '../../services/game-project-store.js';
import type { AddressInfo } from 'node:net';
import { GameStoreError } from '../../services/game-project-store.js';
import { getGameProject, getGameTemplate } from '../../services/game-project-store.js';
import { readTemplateFile } from '../../services/game-template-store.js';
import { normalizeWorkspaceRelPath, readProjectFile } from '../../services/game-workspace-store.js';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.glsl': 'text/plain; charset=utf-8',
  '.gltf': 'model/gltf+json',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/** 沙箱 CSP：同源 + 内联脚本/样式（Game-as-Code 单文件模板）；禁外网连接。origin 本身已隔离 */
const CSP = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "script-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
].join('; ');

const CONSOLE_BRIDGE_JS = `// 言智游戏预览控制台桥：把运行时报错、资源加载失败、帧率与首帧回传宿主证据面板
(function () {
  'use strict';
  function send(level, message) {
    try {
      parent.postMessage({ source: 'yz-game-console', level: level, message: String(message), at: Date.now() }, '*');
    } catch { /* 桥失败不影响游戏 */ }
  }
  function stringify(args) {
    return Array.prototype.map.call(args, function (a) {
      if (a instanceof Error) return a.stack || (a.name + ': ' + a.message);
      if (typeof a === 'object' && a !== null) { try { return JSON.stringify(a); } catch { return String(a); } }
      return String(a);
    }).join(' ');
  }
  var origError = console.error.bind(console);
  console.error = function () { send('error', stringify(arguments)); origError.apply(null, arguments); };
  var origWarn = console.warn.bind(console);
  console.warn = function () { send('warn', stringify(arguments)); origWarn.apply(null, arguments); };
  window.addEventListener('error', function (e) {
    // 资源加载失败（img/script/link 等）在捕获阶段以 Event 出现，e.message 为空
    var target = e.target;
    if (target && target !== window && target.tagName) {
      var srcAttr = target.src || target.href || '';
      send('resource', target.tagName.toLowerCase() + ' 加载失败: ' + srcAttr);
      return;
    }
    send('error', e.message + ' (' + (e.filename || '') + ':' + (e.lineno || 0) + ')');
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    send('error', 'Unhandled rejection: ' + (e.reason && e.reason.message || e.reason));
  });
  window.addEventListener('securitypolicyviolation', function (e) {
    send('csp', 'CSP 拦截 ' + (e.violatedDirective || e.effectiveDirective) + ': ' + (e.blockedURL || '') + '（禁止外链/外脚本）');
  });

  // 帧率采样：滚动 2 秒窗口，每 2 秒上报一次；长期无渲染（挂机/死循环卡顿）也可见
  var frames = [];
  var reportEveryMs = 2000;
  var lastReport = performance.now();
  function tick(now) {
    frames.push(now);
    while (frames.length && now - frames[0] > reportEveryMs) frames.shift();
    if (now - lastReport >= reportEveryMs) {
      var fps = frames.length > 1 ? Math.round((frames.length - 1) * 1000 / (frames[frames.length - 1] - frames[0])) : 0;
      send('fps', String(fps));
      lastReport = now;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  send('ready', 'preview');
})();
`;

/**
 * 弹幕桥（直播互动）：宿主把弹幕事件 postMessage 进来，游戏通过约定钩子接收。
 *
 * 契约（游戏侧，写在模板与文档里）：
 *   window.__yzDanmakuHandler(event)   // event: { kind, user, text, giftId?, value?, at }
 * 也可用 window.__yzDanmaku.on(fn) 注册多个监听。没有宿主的场景（导出包直接打开）
 * 静默不报错——离线玩不影响。
 *
 * 安全：只接受 source === 'yz-danmaku' 的消息；昵称截断 24 字、文本截断 120 字，
 * 只是展示用的字符串，不参与 DOM 写入（游戏自己决定怎么画）。
 */
const DANMAKU_BRIDGE_JS = `// 言智弹幕桥：接收宿主转发的直播弹幕，交给游戏注册的钩子
(function () {
  'use strict';
  var handlers = [];
  function clip(v, n) { var s = String(v == null ? '' : v); return s.length > n ? s.slice(0, n) : s; }
  function sanitize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var kind = raw.kind === 'gift' || raw.kind === 'follow' ? raw.kind : 'comment';
    var ev = {
      kind: kind,
      user: clip(raw.user, 24),
      text: clip(raw.text, 120),
      at: Number(raw.at) || Date.now()
    };
    if (kind === 'gift') {
      ev.giftId = clip(raw.giftId, 32);
      ev.giftName = clip(raw.giftName, 24);
      ev.value = Number(raw.value) || 0;
      ev.count = Number(raw.count) || 1;
    }
    return ev;
  }
  function dispatch(ev) {
    var list = handlers.slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](ev); } catch (e) { /* 单个监听异常不影响其他 */ }
    }
    if (typeof window.__yzDanmakuHandler === 'function') {
      try { window.__yzDanmakuHandler(ev); } catch (e) { /* 游戏回调异常不冒泡 */ }
    }
  }
  window.__yzDanmaku = {
    on: function (fn) { if (typeof fn === 'function') { handlers.push(fn); return function () { handlers = handlers.filter(function (h) { return h !== fn; }); }; } return function () {}; },
    /** 游戏接管期间的临时屏蔽（如暂停界面） */
    paused: false
  };
  window.addEventListener('message', function (e) {
    var data = e.data;
    if (!data || data.source !== 'yz-danmaku') return;
    if (window.__yzDanmaku.paused) return;
    var ev = sanitize(data);
    if (ev) dispatch(ev);
  });
  // 告知宿主：本页已加载桥，可以开始投递
  try { parent.postMessage({ source: 'yz-danmaku-ready', at: Date.now() }, '*'); } catch (e) { /* ignore */ }
})();
`;

function probeIdlePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const port = (probe.address() as AddressInfo).port;
      probe.close(() => resolve(port));
    });
    probe.on('error', reject);
  });
}

/** 工程与只读模板共用同一套静态文件响应、CSP 与桥注入。 */
function servePreviewFile(res: http.ServerResponse, relPath: string, body: Buffer): void {
  const ext = path.extname(relPath).toLowerCase();
  const contentType = MIME[ext] || 'application/octet-stream';
  const headers: Record<string, string> = {
    'content-type': contentType,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  };
  if (contentType.startsWith('text/html')) {
    headers['content-security-policy'] = CSP;
    body = injectConsoleBridge(body);
  }
  res.writeHead(200, headers);
  res.end(body);
}

export interface GamePreviewStatus {
  running: boolean;
  port?: number;
  origin?: string;
  startedAt?: number;
}

export class GamePreviewServer {
  private server: http.Server | null = null;
  private port: number | null = null;
  private startedAt = 0;
  private starting: Promise<GamePreviewStatus> | null = null;

  status(): GamePreviewStatus {
    if (!this.server) return { running: false };
    return {
      running: true,
      port: this.port!,
      origin: `http://127.0.0.1:${this.port}`,
      startedAt: this.startedAt,
    };
  }

  /** 确保预览服务在跑（幂等；并发调用共享同一次启动） */
  async ensureRunning(): Promise<GamePreviewStatus> {
    if (this.server) return this.status();
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const port = await probeIdlePort();
      const server = http.createServer((req, res) => this.handle(req, res));
      server.on('clientError', (_err, socket) => {
        try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch { /* ignore */ }
      });
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
      });
      this.server = server;
      this.port = port;
      this.startedAt = Date.now();
      return this.status();
    })();
    try {
      return await this.starting;
    } finally {
      this.starting = null;
    }
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    this.port = null;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      // 控制台桥脚本
      if (url.pathname === '/_yz/console-bridge.js') {
        res.writeHead(200, {
          'content-type': MIME['.js'],
          'cache-control': 'no-store',
        });
        res.end(CONSOLE_BRIDGE_JS);
        return;
      }
      // 弹幕桥脚本（直播互动）
      if (url.pathname === '/_yz/danmaku-bridge.js') {
        res.writeHead(200, {
          'content-type': MIME['.js'],
          'cache-control': 'no-store',
        });
        res.end(DANMAKU_BRIDGE_JS);
        return;
      }

      // /t/<templateId>/<相对路径>：只读模板的真实试玩与直播预览。
      const templateMatch = /^\/t\/(gt_[0-9a-f]{32})(?:\/(.*))?$/.exec(url.pathname);
      if (templateMatch) {
        const templateId = templateMatch[1];
        const template = getGameTemplate(templateId);
        if (!template) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('Game template not found');
          return;
        }
        const relPath = templateMatch[2]
          ? normalizeWorkspaceRelPath(templateMatch[2])
          : normalizeWorkspaceRelPath(template.entry, 'index.html');
        if (!relPath) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        }
        servePreviewFile(res, relPath, readTemplateFile(templateId, relPath));
        return;
      }

      // 分享路由（Task 8.3）：/share/<token>/<zip内路径>；无令牌或令牌失效一律 404
      const shareMatch = /^\/share\/([0-9a-f]{32})(?:\/(.*))?$/.exec(url.pathname);
      if (shareMatch) {
        const state = shareState.get(shareMatch[1]);
        if (!state) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('Share link expired or disabled');
          return;
        }
        const rel = (shareMatch[2] || '').replace(/^\/+/, '');
        const entry = rel ? state.zip.getEntry(rel) : state.zip.getEntry('index.html');
        if (!entry || entry.isDirectory) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        }
        const ext = path.extname(entry.entryName).toLowerCase();
        let shareBody: Buffer = entry.getData();
        const shareHeaders: Record<string, string> = {
          'content-type': MIME[ext] || 'application/octet-stream',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        };
        if (ext === '.html' || ext === '.htm') {
          // 分享页同样注入桥：直播互动要能在分享链接里跑
          shareHeaders['content-security-policy'] = CSP;
          shareBody = injectConsoleBridge(shareBody);
        }
        res.writeHead(200, shareHeaders);
        res.end(shareBody);
        return;
      }

      // /p/<projectId>/<相对路径>；缺省路径用工程 manifest.entry
      const match = /^\/p\/(gp_[0-9a-f]{32})(?:\/(.*))?$/.exec(url.pathname);
      if (!match) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const projectId = match[1];
      const project = getGameProject(projectId);
      if (!project) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Game project not found');
        return;
      }
      const rawRel = match[2] || '';
      const relPath = rawRel
        ? normalizeWorkspaceRelPath(rawRel)
        : normalizeWorkspaceRelPath(project.entry, 'index.html');
      if (!relPath) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      servePreviewFile(res, relPath, readProjectFile(projectId, relPath));
    } catch (error) {
      if (error instanceof GameStoreError && error.code === 'NOT_FOUND') {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Preview error');
    }
  }
}

// ===== 分享（Task 8.3）：令牌门禁的 loopback 分享，只服务已导出的构建包 =====
// 语义：仅在用户主动开启时可用（enableShare 生成一次性令牌）；源码工作区/证据/版本快照不暴露，
// 只服务导出 ZIP 的内容；stop 入口随时关闭。令牌存内存，应用重启后分享自动失效。
const shareState = new Map<string, { projectId: string; zipPath: string; zip: AdmZip; createdAt: number }>();

export interface ShareHandle {
  url: string;
  token: string;
  projectId: string;
  stop(): void;
}

/** 开启分享：取该工程最新一次成功的 local-zip 构建产物 */
export async function enableGameShare(projectId: string): Promise<ShareHandle> {
  const preview = await gamePreviewServer.ensureRunning();
  const build = listGamePublications(projectId)
    .filter((p) => p.target === 'local-zip' && p.status === 'published')
    .map((p) => getGameBuild(p.buildId))
    .find((b) => b && b.status === 'passed' && b.artifacts[0] && fs.existsSync(b.artifacts[0]));
  if (!build) {
    throw new GameStoreError('INVALID_INPUT', '没有可分享的导出包：请先在编辑器中执行导出');
  }
  const token = randomUUID().replace(/-/g, '');
  const zipPath = build.artifacts[0];
  shareState.set(token, {
    projectId,
    zipPath,
    zip: new AdmZip(zipPath),
    createdAt: Date.now(),
  });
  return {
    token,
    projectId,
    url: `${preview.origin}/share/${token}/`,
    stop: () => shareState.delete(token),
  };
}

export function disableGameShare(projectId: string): number {
  let removed = 0;
  for (const [token, state] of shareState) {
    if (state.projectId === projectId) {
      shareState.delete(token);
      removed++;
    }
  }
  return removed;
}

/** 预览服务单例：插件 deactivate 时停止，QA 服务（playtest/simulate）复用同一实例 */
export const gamePreviewServer = new GamePreviewServer();

/**
 * 在 </head> 或文档开头注入两个桥（同源脚本，配合 CSP script-src 'self'）：
 *   - console-bridge：运行时报错 / 帧率回传证据面板；
 *   - danmaku-bridge：直播弹幕投递通道（没有宿主时静默）。
 */
function injectConsoleBridge(html: Buffer): Buffer {
  const text = html.toString('utf8');
  const tags: string[] = [];
  if (!text.includes('/_yz/console-bridge.js')) tags.push('<script src="/_yz/console-bridge.js"></script>');
  if (!text.includes('/_yz/danmaku-bridge.js')) tags.push('<script src="/_yz/danmaku-bridge.js"></script>');
  if (!tags.length) return html; // 已注入（游戏自带桥的场景）
  const inject = tags.join('\n');
  if (/<\/head>/i.test(text)) return Buffer.from(text.replace(/<\/head>/i, `${inject}\n</head>`), 'utf8');
  if (/<body[^>]*>/i.test(text)) return Buffer.from(text.replace(/<body[^>]*>/i, (m) => `${m}\n${inject}`), 'utf8');
  return Buffer.from(`${inject}\n${text}`, 'utf8');
}
