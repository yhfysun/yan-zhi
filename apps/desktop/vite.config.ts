import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync } from 'fs';

/**
 * 宠物资源裁剪（--pets → YZ_BUILD_PETS）。
 *
 * 宠物素材是**静态 import**（webp 走 Rollup、VRM 走 publicDir），运行时过滤不解决问题：
 * 资源只要被引用就一定会 emit 进 dist。所以：
 *   1) 2D：把 packages/ui 的 pet-assets.ts 整个替换成"只 import 选中精灵图"的生成模块
 *      —— 未选的 webp 没有任何 import，Rollup 自然不会产出；
 *   2) 3D：publicDir 是整目录拷贝，构建结束（closeBundle）后删掉 dist/vrm 下未选的模型。
 *
 * YZ_BUILD_PETS 未设置 = 全量，返回 null 走原模块（行为与改动前完全一致）。
 */
const PET_ASSETS_MODULE = resolve(__dirname, '../../packages/ui/src/components/pet/pet-assets.ts');
const PET_CATALOG_FILE = resolve(__dirname, '../../packages/ui/src/assets/pet-packs/catalog.json');
const PET_PACKS_DIR = resolve(__dirname, '../../packages/ui/src/assets/pet-packs');
const PET_VRM_DIR = resolve(__dirname, '../web/public/vrm');
const DESKTOP_DIST = resolve(__dirname, 'dist');
const PROD_API_PORT = 3001;
const DEV_API_PORT = 3002;
const configuredApiPort = Number(process.env.YANZHI_API_PORT);
const apiProxyPort = Number.isInteger(configuredApiPort) && configuredApiPort > 0 && configuredApiPort < 65536
  && configuredApiPort !== PROD_API_PORT
  ? configuredApiPort
  : DEV_API_PORT;

interface PetEntry {
  id: string;
  file: string;
}

function resolvePetSelection(): { packs: PetEntry[]; vrms: PetEntry[] } | null {
  const raw = process.env.YZ_BUILD_PETS;
  if (raw === undefined) return null;
  const catalog = JSON.parse(readFileSync(PET_CATALOG_FILE, 'utf8')) as { packs?: PetEntry[]; vrms?: PetEntry[] };
  const packs = catalog.packs || [];
  const vrms = catalog.vrms || [];
  const tokens = String(raw).split(/[,\s]+/).filter(Boolean);
  if (!tokens.length) return null;
  if (tokens.includes('none')) return { packs: [], vrms: [] };

  const allIds = [...packs.map((p) => p.id), ...vrms.map((v) => v.id)];
  const unknown = tokens.filter((t) => !allIds.includes(t));
  if (unknown.length) throw new Error(`YZ_BUILD_PETS 含未知宠物: ${unknown.join(', ')}（可选: ${allIds.join(' / ')}）`);
  return { packs: packs.filter((p) => tokens.includes(p.id)), vrms: vrms.filter((v) => tokens.includes(v.id)) };
}

function petSelectionPlugin(): Plugin | null {
  const selection = resolvePetSelection();
  if (!selection) return null;
  const selectedVrmIds = selection.vrms.map((v) => v.id);

  return {
    name: 'yz-pet-selection',
    enforce: 'pre',
    load(id) {
      const clean = id.split('?')[0].replace(/\\/g, '/');
      if (!clean.endsWith('/packages/ui/src/components/pet/pet-assets.ts')) return null;
      const imports = selection.packs
        .map((p, i) => `import __p${i} from ${JSON.stringify(resolve(PET_PACKS_DIR, p.file).replace(/\\/g, '/'))};`)
        .join('\n');
      const urls = selection.packs.map((p, i) => `${JSON.stringify(p.id)}: __p${i}`).join(', ');
      return [
        imports,
        `import __catalog from ${JSON.stringify(PET_CATALOG_FILE.replace(/\\/g, '/'))};`,
        `export const PET_PACK_URLS = { ${urls} };`,
        'export const PET_PACKS = __catalog.packs.filter((p) => Object.prototype.hasOwnProperty.call(PET_PACK_URLS, p.id));',
        `export const PET_VRM_MODELS = __catalog.vrms.filter((v) => ${JSON.stringify(selectedVrmIds)}.includes(v.id));`,
        'export const HAS_PET_ASSETS = PET_PACKS.length > 0 || PET_VRM_MODELS.length > 0;',
      ].join('\n');
    },
    closeBundle() {
      // publicDir 是整目录拷贝，Rollup 管不到 —— 构建结束后删掉未选的 VRM。
      if (!existsSync(PET_VRM_DIR) || !existsSync(DESKTOP_DIST)) return;
      const keep = new Set(selection.vrms.map((v) => v.file));
      let removed = 0;
      for (const name of readdirSync(PET_VRM_DIR)) {
        if (keep.has(name)) continue;
        const target = resolve(DESKTOP_DIST, 'vrm', name);
        if (!existsSync(target)) continue;
        rmSync(target, { recursive: true, force: true });
        removed += 1;
      }
      // 一个 3D 模型都没选：整个 dist/vrm 目录也不该留下（空目录容易被误读成"资源还在"）
      if (!keep.size) rmSync(resolve(DESKTOP_DIST, 'vrm'), { recursive: true, force: true });
      if (removed) console.log(`[pet-selection] 已从 dist/vrm 移除 ${removed} 个未选 VRM`);
    },
  };
}

const petPlugin = petSelectionPlugin();

/**
 * Vditor 离线资源：RichNoteEditor 以 `${origin}/vditor` 为 cdn，运行时请求
 * `/vditor/dist/js/i18n/zh_CN.js` 等，但 apps/web/public/vditor/dist 从未落地 ⇒ 404 报错条。
 * dev 中间件与打包产物统一从 packages/ui/node_modules/vditor/dist 供给，不把 24MB 塞进 git。
 */
function vditorDistPlugin(): Plugin {
  const distDir = resolve(__dirname, '../../packages/ui/node_modules/vditor/dist');
  return {
    name: 'vditor-dist-assets',
    configureServer(server) {
      server.middlewares.use('/vditor/dist', (req, res, next) => {
        const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
        const file = resolve(distDir, rel);
        if (!file.startsWith(distDir + '\\') && !file.startsWith(distDir + '/')) return next();
        if (!existsSync(file)) return next();
        const type = file.endsWith('.js') ? 'application/javascript; charset=utf-8'
          : file.endsWith('.css') ? 'text/css; charset=utf-8'
          : file.endsWith('.svg') ? 'image/svg+xml'
          : 'application/octet-stream';
        res.setHeader('Content-Type', type);
        res.end(readFileSync(file));
      });
    },
    closeBundle() {
      if (!existsSync(distDir)) return;
      cpSync(distDir, resolve(__dirname, 'dist/vditor/dist'), { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  plugins: [
    // ★ 必须在 vue 插件之前（enforce: 'pre'）：pet-assets.ts 要被整体替换，不能先被别的插件读过。
    ...(petPlugin ? [petPlugin] : []),
    vditorDistPlugin(),
    // 关键：<webview> 是 Electron 提供的自定义元素（custom element），
    // 不在 HTML 标准标签集里，Vue 默认会尝试当组件解析 → "Failed to resolve component: webview"。
    // 注册到 isCustomElement 后编译器跳过它、走原生 createElement，渲染层才能拿到 Electron 提供的 webview 实例。
    vue({
      template: {
        compilerOptions: {
          isCustomElement: (tag) => tag === 'webview',
        },
      },
    }),
  ],
  resolve: {
    // 关键：packages/*/src 下有 tsc 编译残留 .js（8月24日旧产物）。Vite 默认 .js 优先于 .ts，
    // 会导致前端加载旧 .js（缺新功能导出，如 localAddDoc → SyntaxError）。让 .ts 优先。
    extensions: ['.ts', '.mjs', '.js', '.vue', '.json'],
    // 数组形式（支持正则 find）。three 收口到唯一物理实例：workspace 源码软链 + 预打包
    // 排除会产生两份 THREE 实例。用 alias 而非 resolve.dedupe —— dedupe 强制从 apps 根解析，
    // 但 three 只装在 packages/ui 下（desktop/web 无 three 依赖）→ Rollup "failed to resolve"。
    // 正则 ^three$ 精确匹配裸导入：字符串前缀会劫持 three/addons/* 到物理目录（真身在
    // examples/jsm，addons 只是 exports 别名）导致 ENOENT。
    alias: [
      { find: /^three$/, replacement: resolve(__dirname, '../../packages/ui/node_modules/three') },
      { find: '@yan-zhi/ui', replacement: resolve(__dirname, '../../packages/ui/src') },
      { find: /^@yan-zhi\/core$/, replacement: resolve(__dirname, '../../packages/core/src/browser.ts') },
      { find: '@yan-zhi/core', replacement: resolve(__dirname, '../../packages/core/src') },
      { find: '@yan-zhi/shared', replacement: resolve(__dirname, '../../packages/shared/src') },
    ],
  },
  // 关键：workspace 包是源码软链（非预构建 dist），默认会被 Vite 预打包进 .vite 缓存且不监听 HMR。
  // 排除后改为按需编译并监听源码，改 packages/* 后桌面前端实时热更，无需手动重启。
  // three 必须在 resolve 层去重：workspace 源码软链 + 预打包排除会产生两份 THREE 实例
  optimizeDeps: {
    exclude: ['@yan-zhi/ui', '@yan-zhi/core', '@yan-zhi/shared'],
    // vditor 是 UMD 包，动态 import 需预构建才能被模块图解析（#17/#20 富笔记编辑器）
    include: ['three', 'vditor'],
  },
  base: './',
  // 桌面端共享 web 的 public 目录（纹理图片、GeoJSON 等静态资源）
  publicDir: resolve(__dirname, '../web/public'),
  server: {
    port: 1420,
    strictPort: true,
    // ★ 冷启动提速（2026-12-13 修「脚本启动黑屏」）：
    //   vite 在改写一个模块的**静态** import 时，会对每个子请求发 warmupRequest（见
    //   dev server 的 import 分析：`imp.d === -1 → server.warmupRequest(hmrUrl)`），
    //   所以预热入口 HTML 就会把整棵静态依赖图在后台编译起来；路由里的动态 import 页
    //   组件仍按需加载，不会为用不到的页面抢 CPU。
    //   价值在时序：这段编译原本落在「主窗已亮出、渲染层还没 mount」的黑屏窗口期，
    //   预热把它挪到后端健康检查（splash 可见）期间，用户看到进度壳而不是空窗。
    warmup: {
      clientFiles: ['./index.html', './src/main.ts'],
    },
    // 本机 chokidar 监听会静默挂掉（改 packages/ui 不触发 HMR，实测 2026-09-15）：
    // 轮询兜底，保证 packages/* 源码改动一定能被看到。
    watch: {
      usePolling: true,
      // ★ 2026-12-14：500ms 在 Windows 上会让 4 个文件轮询线程常驻打满约 2 个核
      //   （实测 Vite 空载 5 秒吃 ~9.5 CPU 秒，页面并不发请求）；阈值来自大量源模块 +
      //   并发 agent 写入。保留轮询兜底，但降到 2 秒一次，HMR 延迟仍在可接受范围。
      //   需要更快反馈可显式设 YZ_VITE_POLL_INTERVAL_MS=500。
      interval: Math.max(500, Number(process.env.YZ_VITE_POLL_INTERVAL_MS) || 2000),
      // 轮询是整棵树扫描：把不参与 HMR 的大目录排除，冷启动扫描量与常驻 CPU 都会降。
      ignored: [
        '**/node_modules/**',
        '**/dist/**',
        '**/dist-release/**',
        '**/release/**',
        '**/build/**',
        '**/resources/**',
        '**/scripts/**',
        '**/test/**',
        '**/tests/**',
        '**/*.test.*',
        '**/*.spec.*',
        '**/logs/**',
        '**/tmp/**',
        '**/.workbuddy/**',
        '**/.git/**',
      ],
    },
    // 代理后端 API（/api → 本机内嵌后端）。dev 固定 3002，不得回落到正式版 3001。
    proxy: {
      '/api': {
        // ★★ 必须用 127.0.0.1 而不是 localhost（与 apps/web 同口径，2026-10-07）：
        //   Node 18+ 会把 localhost 优先解析到 ::1，而本机 IPv6 是黑洞 →
        //   代理 `AggregateError [ECONNREFUSED]` → 界面全部 /api 500，
        //   但直连 127.0.0.1 正常，症状极易被误判成"后端没起"。
        target: `http://127.0.0.1:${apiProxyPort}`,
        changeOrigin: true,
        // 运维控制台的交互终端走 WebSocket（/api/plugin/ops-shell/term/ws）：
        // 不开这一项，dev 下 upgrade 请求不会被转发，前端只能回退到 SSE 通道。
        ws: true,
      },
    },
  },
  // 生产构建加固：不输出 sourcemap、去掉注释与 debugger（防逆向的第一层）。
  esbuild: {
    legalComments: 'none',
    drop: ['debugger'],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    // 远控采集窗口与主窗口是两套生命周期。Vite 的多入口预加载曾把远控采集共用块
    // （含 WebRTC/远控依赖，线上产物约 19MB）塞进主窗口 index.html，导致首屏
    // 尚未挂载就先解析一大块无关代码。该块改为真正需要时再加载。
    modulePreload: {
      resolveDependencies(_filename, deps) {
        return deps.filter((dep) => !/[\\/]useRcHostSignaling-[^/]+\.js$/.test(dep));
      },
    },
    // ★ 构建清单：scripts/verify-mode-prune.cjs 用它断言「未选模式的源模块没有产出 chunk」。
    //   清单本身就是产物的一部分（.vite/manifest.json，几 KB），不影响运行。
    manifest: true,
    // 多入口：capture.html 是远控采集窗口、rc-card.html 是被控端悬浮卡片（都与主窗口解耦）。
    // dev 由 vite 直接按文件路径服务；打包后输出 dist/*.html，主进程 loadFile 加载。
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        capture: resolve(__dirname, 'capture.html'),
        'rc-card': resolve(__dirname, 'rc-card.html'),
        // dev-only 冒烟入口：弹幕游戏五玩法渲染/交互验证（不进主界面）
        'game-harness': resolve(__dirname, 'game-harness.html'),
      },
    },
  },
});
