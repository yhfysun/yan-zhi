#!/usr/bin/env node
/**
 * 构建 Linux 后端 + Web，自动上传到服务器、切换版本、重启 systemd 并做健康检查。
 *
 * 常用：
 *   pnpm deploy:server
 *   pnpm deploy:web
 *   pnpm deploy:promo
 *   pnpm deploy:server -- --skip-build
 *   pnpm deploy:server -- --archive=dist-release/server/linux-x64/xxx.tar.gz
 *   pnpm deploy:server -- --copy-local-mail-smtp
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { assertReleaseReady } = require('./release-metadata.cjs');
const { safeRmSync } = require('./lib/safe-remove.cjs');

const ROOT = path.resolve(__dirname, '..');
const CONFIG_FILE = path.join(__dirname, 'deploy-server.config.json');
const OUT_ROOT = path.join(ROOT, 'dist-release', 'server', 'linux-x64');
const SERVER_CODE_OUT_ROOT = path.join(ROOT, 'dist-release', 'server', 'app');
const WEB_OUT_ROOT = path.join(ROOT, 'dist-release', 'web');
const PROMO_OUT_ROOT = path.join(ROOT, 'dist-release', 'promo');
const DESIGN_OUT_ROOT = path.join(ROOT, 'dist-release', 'design');

function fail(message) {
  throw new Error(`[deploy-server] ${message}`);
}

// Git Bash 的 GNU tar 会把 Windows 绝对路径里的 C: 误判为远程 host（Cannot connect to C），
// 传给 tar 的路径统一转成 /c/... 形式；scp/ssh 仍用原生 Windows 路径。
function tarPath(p) {
  if (process.platform !== 'win32') return p;
  return '/' + String(p).replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => d.toLowerCase());
}

function expandHome(value) {
  if (!value) return '';
  if (value === '~') return os.homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(os.homedir(), value.slice(2));
  return value;
}

function readConfig() {
  let fileCfg = {};
  try {
    fileCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch (err) {
    fail(`读取 ${path.basename(CONFIG_FILE)} 失败: ${err.message}`);
  }
  return {
    host: process.env.YZ_DEPLOY_HOST || fileCfg.host || '',
    user: process.env.YZ_DEPLOY_USER || fileCfg.user || 'root',
    port: Number(process.env.YZ_DEPLOY_PORT || fileCfg.port || 22),
    domain: process.env.YZ_DEPLOY_DOMAIN || fileCfg.domain || '',
    remoteDir: process.env.YZ_DEPLOY_REMOTE_DIR || fileCfg.remoteDir || '/opt/yan-zhi-server',
    sshKey: process.env.YZ_DEPLOY_SSH_KEY || fileCfg.sshKey || '~/.ssh/id_ed25519',
    keepReleases: Number(process.env.YZ_DEPLOY_KEEP_RELEASES || fileCfg.keepReleases || 5),
  };
}

function parseArgs(argv, cfg) {
  const out = {
    ...cfg,
    archive: '',
    skipBuild: false,
    full: false,
    webOnly: false,
    promoOnly: false,
    designOnly: false,
    setupNginx: true,
    copyLocalSmtp: false,
    dryRun: false,
    help: false,
  };
  for (const arg of argv) {
    if (arg === '--skip-build') out.skipBuild = true;
    else if (arg === '--full') out.full = true;
    else if (arg === '--web-only') out.webOnly = true;
    else if (arg === '--promo-only') out.promoOnly = true;
    else if (arg === '--design-only') out.designOnly = true;
    else if (arg === '--no-nginx') out.setupNginx = false;
    else if (arg === '--copy-local-mail-smtp') out.copyLocalSmtp = true;
    else if (arg === '--dry-run') out.dryRun = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg.startsWith('--archive=')) out.archive = path.resolve(arg.slice('--archive='.length));
    else if (arg.startsWith('--host=')) out.host = arg.slice('--host='.length);
    else if (arg.startsWith('--user=')) out.user = arg.slice('--user='.length);
    else if (arg.startsWith('--port=')) out.port = Number(arg.slice('--port='.length));
    else if (arg.startsWith('--domain=')) out.domain = arg.slice('--domain='.length);
    else if (arg.startsWith('--remote-dir=')) out.remoteDir = arg.slice('--remote-dir='.length);
    else if (arg.startsWith('--ssh-key=')) out.sshKey = arg.slice('--ssh-key='.length);
    else if (arg.startsWith('--keep-releases=')) out.keepReleases = Number(arg.slice('--keep-releases='.length));
    else fail(`未知参数: ${arg}`);
  }
  out.sshKey = expandHome(out.sshKey);
  return out;
}

function printHelp() {
  console.log(`用法: pnpm deploy:server -- [选项]

选项:
  --promo-only               只打包并替换推广页静态目录，不跑 Vite、不重启后端
  --design-only              构建并替换智造设计独立前端到 /design/，不重启后端
  --web-only                 只在本机构建 Web 并替换线上 web，不打包后端、不启动 Docker
  --full                     首次部署或依赖变化时生成并上传完整运行包（Windows 下才需要 Docker）
  --skip-build               复用最近生成的发布包，不重新构建
  --archive=<文件>           上传指定 Linux 发布包
  --host=<IP/域名>           覆盖 deploy-server.config.json 的 host
  --user=<用户>              覆盖 SSH 用户
  --port=<端口>              覆盖 SSH 端口
  --domain=<域名>            同时配置 Nginx 与 HTTPS 反向代理
  --remote-dir=<目录>        服务器安装目录，默认 /opt/yan-zhi-server
  --ssh-key=<文件>           SSH 私钥路径
  --no-nginx                 只发布后端，不改 Nginx
  --copy-local-mail-smtp     从本机已配置的 Gmail 账号复制 SMTP 凭据到服务器
  --keep-releases=<数量>     服务器保留版本数，默认 5
  --dry-run                  只打印计划，不构建、不上传
`);
}

function run(cmd, args, options = {}) {
  console.log(`[deploy-server] $ ${cmd} ${args.join(' ')}`);
  const result = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: options.stdio || 'inherit',
    input: options.input,
    env: { ...process.env, ...(options.env || {}) },
  });
  if (result.error) fail(`${cmd} 启动失败: ${result.error.message}`);
  if (result.status !== 0) fail(`${cmd} 退出码 ${result.status}`);
}

function runPnpm(args, options = {}) {
  const heapMb = Number(process.env.YZ_WEB_BUILD_HEAP_MB) || 8192;
  const env = {
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
    ELECTRON_SKIP_BINARY_DOWNLOAD: '1',
  };
  if (options.heap && !/--max-old-space-size=/.test(process.env.NODE_OPTIONS || '')) {
    env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --max-old-space-size=${heapMb}`.trim();
    console.log(`[deploy-server] 完整 Web 构建 Node 堆上限: ${heapMb} MB（仅推广页请用 pnpm deploy:promo）`);
  }
  if (process.platform !== 'win32') {
    run('pnpm', args, { env });
    return;
  }
  const command = ['pnpm', ...args].join(' ');
  run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], { env });
}

function buildWebPackage() {
  runPnpm(['--filter', '@yan-zhi/web', 'build'], { heap: true });
  const webDist = path.join(ROOT, 'apps', 'web', 'dist');
  if (!fs.existsSync(path.join(webDist, 'index.html'))) {
    fail(`Web 构建产物缺少 index.html: ${webDist}`);
  }
  if (!fs.existsSync(path.join(webDist, 'promo', 'index.html'))) {
    fail(`Web 构建产物缺少推广页: ${path.join(webDist, 'promo', 'index.html')}`);
  }
  fs.mkdirSync(WEB_OUT_ROOT, { recursive: true });
  const archive = path.join(WEB_OUT_ROOT, `yan-zhi-web-${Date.now()}.tar.gz`);
  run('tar', ['-czf', tarPath(archive), '-C', tarPath(webDist), '.']);
  return archive;
}

function newestWebArchive() {
  if (!fs.existsSync(WEB_OUT_ROOT)) fail(`找不到 Web 发布目录: ${WEB_OUT_ROOT}`);
  const files = fs.readdirSync(WEB_OUT_ROOT)
    .filter((name) => name.endsWith('.tar.gz'))
    .map((name) => {
      const full = path.join(WEB_OUT_ROOT, name);
      return { full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  if (!files.length) fail('未找到 Web 发布包，请先执行 pnpm deploy:web');
  return files[0].full;
}

function buildPromoPackage() {
  const promoDir = path.join(ROOT, 'apps', 'web', 'public', 'promo');
  if (!fs.existsSync(path.join(promoDir, 'index.html'))) {
    fail(`推广页源目录缺少 index.html: ${promoDir}`);
  }
  fs.mkdirSync(PROMO_OUT_ROOT, { recursive: true });
  const archive = path.join(PROMO_OUT_ROOT, `yan-zhi-promo-${Date.now()}.tar.gz`);
  run('tar', ['-czf', tarPath(archive), '-C', tarPath(promoDir), '.']);
  return archive;
}

function newestPromoArchive() {
  if (!fs.existsSync(PROMO_OUT_ROOT)) fail(`找不到推广页发布目录: ${PROMO_OUT_ROOT}`);
  const files = fs.readdirSync(PROMO_OUT_ROOT)
    .filter((name) => name.endsWith('.tar.gz'))
    .map((name) => {
      const full = path.join(PROMO_OUT_ROOT, name);
      return { full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  if (!files.length) fail('未找到推广页发布包，请先执行 pnpm deploy:promo');
  return files[0].full;
}

function buildDesignPackage() {
  run(process.execPath, [path.join(ROOT, 'scripts', 'build-design-web.cjs')], {
    env: {
      NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=8192',
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
      ELECTRON_SKIP_BINARY_DOWNLOAD: '1',
    },
  });
  const designDir = path.join(ROOT, 'apps', 'web', 'dist-design');
  if (!fs.existsSync(path.join(designDir, 'index.html'))) {
    fail(`智造设计构建产物缺少 index.html: ${designDir}`);
  }
  if (!fs.existsSync(path.join(designDir, 'design-studio', 'asset-manifest.json'))) {
    fail(`智造设计构建产物缺少素材清单: ${designDir}`);
  }
  fs.mkdirSync(DESIGN_OUT_ROOT, { recursive: true });
  const archive = path.join(DESIGN_OUT_ROOT, `yan-zhi-design-${Date.now()}.tar.gz`);
  run('tar', ['-czf', tarPath(archive), '-C', tarPath(designDir), '.']);
  return archive;
}

function newestDesignArchive() {
  if (!fs.existsSync(DESIGN_OUT_ROOT)) fail(`找不到智造设计发布目录: ${DESIGN_OUT_ROOT}`);
  const files = fs.readdirSync(DESIGN_OUT_ROOT)
    .filter((name) => name.endsWith('.tar.gz'))
    .map((name) => {
      const full = path.join(DESIGN_OUT_ROOT, name);
      return { full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  if (!files.length) fail('未找到智造设计发布包，请先执行 pnpm deploy:design');
  return files[0].full;
}

function dependencyFingerprint() {
  const hash = crypto.createHash('sha256');
  const serverPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps/server/package.json'), 'utf8'));
  // 补丁发版只改 version 时不应被当成依赖变更，否则每次都要重传整份 Linux 运行环境。
  delete serverPkg.version;
  hash.update('apps/server/package.json');
  hash.update('\0');
  hash.update(JSON.stringify(serverPkg));
  hash.update('\0');
  hash.update('pnpm-lock.yaml');
  hash.update('\0');
  hash.update(fs.readFileSync(path.join(ROOT, 'pnpm-lock.yaml')));
  hash.update('\0');
  return hash.digest('hex');
}

function buildServerCodePackage() {
  runPnpm(['--filter', '@yan-zhi/server', 'build']);
  const distDir = path.join(ROOT, 'apps', 'server', 'dist');
  const assetsDir = path.join(ROOT, 'apps', 'server', 'assets');
  if (!fs.existsSync(path.join(distDir, 'apps', 'server', 'src', 'index.js'))) {
    fail(`后端构建产物缺少入口文件: ${distDir}`);
  }
  fs.mkdirSync(SERVER_CODE_OUT_ROOT, { recursive: true });
  const stamp = `${Date.now()}-${process.pid}`;
  const stage = path.join(SERVER_CODE_OUT_ROOT, `.stage-${stamp}`);
  const archive = path.join(SERVER_CODE_OUT_ROOT, `yan-zhi-server-app-${stamp}.tar.gz`);
  safeRmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  try {
    fs.cpSync(distDir, path.join(stage, 'dist'), { recursive: true, force: true });
    // 增量部署只传 dist；内置 Python 工具脚本（含 OCR 的 ocr_rapid.py）不在 tsc 产物里，必须一并带上。
    const pythonScriptsSrc = path.join(ROOT, 'packages', 'core', 'src', 'tool', 'builtin', 'python-scripts');
    if (fs.existsSync(pythonScriptsSrc)) {
      fs.cpSync(
        pythonScriptsSrc,
        path.join(stage, 'dist', 'packages', 'core', 'src', 'tool', 'builtin', 'python-scripts'),
        { recursive: true, force: true },
      );
    }
    fs.mkdirSync(path.join(stage, 'dist', 'apps', 'server', 'plugins', 'installed'), { recursive: true });
    if (fs.existsSync(assetsDir)) {
      fs.cpSync(assetsDir, path.join(stage, 'assets'), { recursive: true, force: true });
    }
    run('tar', ['-czf', tarPath(archive), '-C', tarPath(stage), '.']);
  } finally {
    safeRmSync(stage, { recursive: true, force: true });
  }
  return archive;
}

function newestServerCodePackage() {
  if (!fs.existsSync(SERVER_CODE_OUT_ROOT)) fail(`找不到后端增量发布目录: ${SERVER_CODE_OUT_ROOT}`);
  const files = fs.readdirSync(SERVER_CODE_OUT_ROOT)
    .filter((name) => /^yan-zhi-server-app-.*\.tar\.gz$/.test(name))
    .map((name) => {
      const full = path.join(SERVER_CODE_OUT_ROOT, name);
      return { full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  if (!files.length) fail('未找到后端增量发布包，请先执行 pnpm deploy:server');
  return files[0].full;
}

function buildPackage() {
  if (process.platform === 'win32') {
    const image = 'yanzhi-server-linux-builder';
    const outRoot = path.join(ROOT, 'dist-release', 'server', 'linux-x64');
    fs.mkdirSync(outRoot, { recursive: true });
    run('docker', [
      'build',
      '--progress=plain',
      '-f', path.join(ROOT, 'scripts', 'server-linux.Dockerfile'),
      '-t', image,
      ROOT,
    ]);
    run('docker', [
      'run',
      '--rm',
      '-v', `${outRoot}:/out`,
      image,
      'node',
      'scripts/package-server-linux.cjs',
      '--out=/out',
      '--stage-dir=/tmp/yan-zhi-server-stage',
    ]);
  } else {
    run(process.execPath, [path.join(ROOT, 'scripts', 'package-server-linux.cjs')]);
  }
}

function newestArchive() {
  if (!fs.existsSync(OUT_ROOT)) fail(`找不到发布目录: ${OUT_ROOT}`);
  const files = fs.readdirSync(OUT_ROOT)
    .filter((name) => name.endsWith('.tar.gz'))
    .map((name) => {
      const full = path.join(OUT_ROOT, name);
      return { full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  if (!files.length) fail('未找到 Linux 发布包，请先执行 pnpm package:server:linux');
  return files[0].full;
}

function decryptLocalSecret(payload, key) {
  const [ivB64, tagB64, dataB64] = String(payload).split(':');
  if (!ivB64 || !tagB64 || !dataB64) throw new Error('密文格式不正确');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function readLocalGmailSmtp() {
  const dbPath = process.platform === 'win32'
    ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'yan-zhi', 'server-data', 'data.db')
    : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'yan-zhi', 'server-data', 'data.db');
  if (!fs.existsSync(dbPath)) fail(`找不到本机数据库: ${dbPath}`);
  let Database;
  try {
    Database = require(path.join(ROOT, 'apps', 'server', 'node_modules', 'better-sqlite3'));
  } catch (err) {
    fail(`加载 better-sqlite3 失败: ${err.message}`);
  }
  const db = new Database(dbPath, { readonly: true });
  try {
    const acct = db.prepare(
      `SELECT email, user, smtp_host, smtp_port, smtp_tls, secret_enc
       FROM mail_account
       WHERE smtp_host <> '' AND secret_enc <> ''
       ORDER BY CASE WHEN lower(smtp_host) LIKE '%gmail.com%' THEN 0 ELSE 1 END, updated DESC
       LIMIT 1`,
    ).get();
    const keyRow = db.prepare("SELECT value FROM app_config WHERE key = 'saved_password_master_key'").get();
    if (!acct || !keyRow?.value) fail('本机没有可复用的发信账号或主密钥');
    const pass = decryptLocalSecret(acct.secret_enc, Buffer.from(keyRow.value, 'base64')).replace(/\s+/g, '');
    const user = String(acct.user || acct.email || '').trim();
    if (!user || !pass) fail('本机发信账号凭据为空');
    return {
      host: String(acct.smtp_host || 'smtp.gmail.com').trim(),
      port: Number(acct.smtp_port) || 465,
      secure: acct.smtp_tls == null ? true : !!acct.smtp_tls,
      user,
      pass,
      from: `言智 <${acct.email || user}>`,
    };
  } finally {
    db.close();
  }
}

function shq(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

const HARDENED_SERVICE_UNIT = `[Unit]
Description=Yan Zhi Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=yanzhi
Group=yanzhi
UMask=0077
WorkingDirectory=$REMOTE_DIR/current
Environment=YZ_SHARED_DIR=$REMOTE_DIR/shared
Environment=YZ_ENV_FILE=$REMOTE_DIR/shared/.env
Environment=YZ_EXECUTION_PROFILE=hosted_network
Environment=PLAYWRIGHT_BROWSERS_PATH=$REMOTE_DIR/shared/playwright
UnsetEnvironment=YZ_DESKTOP_LOCAL_EXECUTION
ExecStart=/bin/bash $REMOTE_DIR/current/start.sh
Restart=on-failure
RestartSec=3
LimitNOFILE=65535
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
RestrictSUIDSGID=true
LockPersonality=true
CapabilityBoundingSet=
AmbientCapabilities=
ReadWritePaths=$REMOTE_DIR/shared/data $REMOTE_DIR/shared/downloads $REMOTE_DIR/current/dist/apps/server/plugins/installed

[Install]
WantedBy=multi-user.target`;

const ENSURE_SERVICE_USER_SHELL = `if [ "$(id -u)" -eq 0 ]; then SUDO=""; else SUDO="sudo"; fi
SERVICE_USER="yanzhi"
if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
  $SUDO useradd --system --create-home --home-dir /var/lib/yanzhi --shell /usr/sbin/nologin "$SERVICE_USER"
fi
$SUDO mkdir -p "$REMOTE_DIR/shared/data" "$REMOTE_DIR/shared/downloads"
$SUDO chown -R "$SERVICE_USER:$SERVICE_USER" "$REMOTE_DIR/shared/data" "$REMOTE_DIR/shared/downloads" "$REMOTE_DIR/current/dist/apps/server/plugins/installed"
$SUDO chmod 700 "$REMOTE_DIR/shared/data"
if [ -f "$REMOTE_DIR/shared/.env" ]; then
  $SUDO chown "$SERVICE_USER:$SERVICE_USER" "$REMOTE_DIR/shared/.env"
  $SUDO chmod 600 "$REMOTE_DIR/shared/.env"
fi
cat > /tmp/yan-zhi-server.service <<EOF
${HARDENED_SERVICE_UNIT}
EOF
$SUDO mv /tmp/yan-zhi-server.service /etc/systemd/system/yan-zhi-server.service
$SUDO systemctl daemon-reload`;

/**
 * 远端发布脚本内嵌的「安全删除」shell 函数（2027-01-01，与 scripts/lib/safe-remove.cjs 同口径）：
 *   · 空路径 / 磁盘根 / 常见系统目录 / REMOTE_DIR 本身 / CURRENT 本身 → 拒绝；
 *   · 不在 REMOTE_DIR 或 CURRENT 之下的路径 → 拒绝；
 *   · 其它（发布临时目录 / 备份 / 旧 release）→ 正常 rm -rf。
 * ★ 事故背景：清理目标路径变空或指到工作区根时 rm -rf 照删不误 —— 这里 fail-closed。
 */
const SAFE_RM_RF_FN = `safe_rm_rf() {
  [ -n "$REMOTE_DIR" ] || { echo "[safe-rm] REMOTE_DIR 为空，拒绝删除" >&2; exit 1; }
  for target in "$@"; do
    [ "$target" = "--" ] && continue
    case "$target" in
      ""|"/"|"/root"|"/home"|"/tmp"|"/var"|"/usr"|"$REMOTE_DIR"|"\${CURRENT:-__unset__}") echo "[safe-rm] 拒绝删除受保护路径: '$target'" >&2; exit 1 ;;
    esac
    case "$target" in
      "$REMOTE_DIR"/*) ;;
      "\${CURRENT:-__unset__}"/*) ;;
      *) echo "[safe-rm] 拒绝删除发布目录之外的路径: '$target'" >&2; exit 1 ;;
    esac
  done
  rm -rf -- "$@"
}`;

function webRemoteScript(opts, remoteArchive) {
  return `set -euo pipefail
REMOTE_DIR=${shq(opts.remoteDir)}
ARCHIVE=${shq(remoteArchive)}
${SAFE_RM_RF_FN}
CURRENT="$(readlink -f "$REMOTE_DIR/current" 2>/dev/null || true)"
if [ -z "$CURRENT" ] || [ ! -d "$CURRENT/web" ]; then
  echo "[deploy-web] 找不到线上 web 目录: $REMOTE_DIR/current/web" >&2
  exit 1
fi

STAMP="$(date -u +%Y%m%d-%H%M%S)-$$"
STAGE="$CURRENT/.web-next-$STAMP"
BACKUP="$CURRENT/.web-prev-$STAMP"
SWAPPED=0

rollback() {
  if [ "$SWAPPED" = "1" ] && [ -d "$BACKUP" ]; then
    safe_rm_rf "$CURRENT/web"
    mv "$BACKUP" "$CURRENT/web"
  fi
  safe_rm_rf "$STAGE"
  rm -f "$ARCHIVE"
}
trap rollback EXIT

mkdir -p "$STAGE"
tar -xzf "$ARCHIVE" -C "$STAGE"
test -f "$STAGE/index.html"
test -f "$STAGE/promo/index.html"
chmod -R a+rX "$STAGE"

mv "$CURRENT/web" "$BACKUP"
mv "$STAGE" "$CURRENT/web"
SWAPPED=1

curl -fsS --max-time 8 http://127.0.0.1:3001/index.html >/dev/null
curl -fsS --max-time 8 http://127.0.0.1:3001/promo/ >/dev/null

SWAPPED=0
safe_rm_rf "$BACKUP"
rm -f "$ARCHIVE"
trap - EXIT
echo "[deploy-web] 前端发布完成: $CURRENT/web"
`;
}

function promoRemoteScript(opts, remoteArchive) {
  return `set -euo pipefail
REMOTE_DIR=${shq(opts.remoteDir)}
ARCHIVE=${shq(remoteArchive)}
${SAFE_RM_RF_FN}
CURRENT="$(readlink -f "$REMOTE_DIR/current" 2>/dev/null || true)"
if [ -z "$CURRENT" ] || [ ! -d "$CURRENT/web" ]; then
  echo "[deploy-promo] 找不到线上 web 目录: $REMOTE_DIR/current/web" >&2
  exit 1
fi

STAMP="$(date -u +%Y%m%d-%H%M%S)-$$"
STAGE="$CURRENT/.promo-next-$STAMP"
BACKUP="$CURRENT/.promo-prev-$STAMP"
WEB_PROMO="$CURRENT/web/promo"
SWAPPED=0
HAD_PROMO=0

rollback() {
  if [ "$SWAPPED" = "1" ]; then
    safe_rm_rf "$WEB_PROMO"
    if [ "$HAD_PROMO" = "1" ] && [ -d "$BACKUP" ]; then
      mv "$BACKUP" "$WEB_PROMO"
    fi
  fi
  safe_rm_rf "$STAGE"
  rm -f "$ARCHIVE"
}
trap rollback EXIT

mkdir -p "$STAGE"
tar -xzf "$ARCHIVE" -C "$STAGE"
test -f "$STAGE/index.html"
chmod -R a+rX "$STAGE"

if [ -d "$WEB_PROMO" ]; then
  mv "$WEB_PROMO" "$BACKUP"
  HAD_PROMO=1
fi
mv "$STAGE" "$WEB_PROMO"
SWAPPED=1

curl -fsS --max-time 8 http://127.0.0.1:3001/promo/ >/dev/null

SWAPPED=0
safe_rm_rf "$BACKUP"
rm -f "$ARCHIVE"
trap - EXIT
echo "[deploy-promo] 推广页发布完成: $WEB_PROMO"
`;
}

function designRemoteScript(opts, remoteArchive) {
  return `set -euo pipefail
REMOTE_DIR=${shq(opts.remoteDir)}
ARCHIVE=${shq(remoteArchive)}
${SAFE_RM_RF_FN}
CURRENT="$(readlink -f "$REMOTE_DIR/current" 2>/dev/null || true)"
if [ -z "$CURRENT" ] || [ ! -d "$CURRENT/web" ]; then
  echo "[deploy-design] 找不到线上 web 目录: $REMOTE_DIR/current/web" >&2
  exit 1
fi

STAMP="$(date -u +%Y%m%d-%H%M%S)-$$"
STAGE="$CURRENT/.design-next-$STAMP"
BACKUP="$CURRENT/.design-prev-$STAMP"
WEB_DESIGN="$CURRENT/web/design"
SWAPPED=0
HAD_DESIGN=0

rollback() {
  if [ "$SWAPPED" = "1" ]; then
    safe_rm_rf "$WEB_DESIGN"
    if [ "$HAD_DESIGN" = "1" ] && [ -d "$BACKUP" ]; then
      mv "$BACKUP" "$WEB_DESIGN"
    fi
  fi
  safe_rm_rf "$STAGE"
  rm -f "$ARCHIVE"
}
trap rollback EXIT

mkdir -p "$STAGE"
tar -xzf "$ARCHIVE" -C "$STAGE"
test -f "$STAGE/index.html"
test -f "$STAGE/design-studio/asset-manifest.json"
grep -Fq '/design/assets/' "$STAGE/index.html"
chmod -R a+rX "$STAGE"

if [ -d "$WEB_DESIGN" ]; then
  mv "$WEB_DESIGN" "$BACKUP"
  HAD_DESIGN=1
fi
mv "$STAGE" "$WEB_DESIGN"
SWAPPED=1

curl -fsS --max-time 8 http://127.0.0.1:3001/design/ >/dev/null
curl -fsS --max-time 8 http://127.0.0.1:3001/design/design-studio/asset-manifest.json >/dev/null

SWAPPED=0
safe_rm_rf "$BACKUP"
rm -f "$ARCHIVE"
trap - EXIT
echo "[deploy-design] 智造设计独立前端发布完成: $WEB_DESIGN"
`;
}

function serverRemoteScript(opts, remoteArchive, depsFp) {
  return `set -euo pipefail
REMOTE_DIR=${shq(opts.remoteDir)}
ARCHIVE=${shq(remoteArchive)}
${SAFE_RM_RF_FN}
DEPS_FP=${shq(depsFp || '')}
CURRENT="$(readlink -f "$REMOTE_DIR/current" 2>/dev/null || true)"
if [ -z "$CURRENT" ] || [ ! -d "$CURRENT/dist" ]; then
  echo "[deploy-app] 服务器还没有完整运行环境，请先执行 pnpm deploy:server:full" >&2
  exit 1
fi

REMOTE_FP="$(cat "$CURRENT/.deps-fingerprint" 2>/dev/null || true)"
if [ -n "$REMOTE_FP" ] && [ -n "$DEPS_FP" ] && [ "$REMOTE_FP" != "$DEPS_FP" ]; then
  echo "[deploy-app] 依赖或锁文件已变化，不能只传 dist；请执行 pnpm deploy:server:full" >&2
  exit 1
fi

STAMP="$(date -u +%Y%m%d-%H%M%S)-$$"
STAGE="$CURRENT/.app-next-$STAMP"
BACKUP_DIST="$CURRENT/.dist-prev-$STAMP"
BACKUP_ASSETS="$CURRENT/.assets-prev-$STAMP"
SWAPPED=0
HAD_ASSETS=0

rollback() {
  local restart=0
  if [ "$SWAPPED" = "1" ]; then
    safe_rm_rf "$CURRENT/dist"
    if [ -d "$BACKUP_DIST" ]; then
      mv "$BACKUP_DIST" "$CURRENT/dist"
    fi
    if [ "$HAD_ASSETS" = "1" ] && [ -d "$BACKUP_ASSETS" ]; then
      safe_rm_rf "$CURRENT/assets"
      mv "$BACKUP_ASSETS" "$CURRENT/assets"
    fi
    if [ -n "$REMOTE_FP" ]; then
      printf '%s\\n' "$REMOTE_FP" > "$CURRENT/.deps-fingerprint"
    else
      rm -f "$CURRENT/.deps-fingerprint"
    fi
    restart=1
  fi
  safe_rm_rf "$STAGE" "$BACKUP_DIST" "$BACKUP_ASSETS"
  rm -f "$ARCHIVE"
  if [ "$restart" = "1" ]; then
    systemctl restart yan-zhi-server || true
  fi
}
trap rollback EXIT

mkdir -p "$STAGE"
tar -xzf "$ARCHIVE" -C "$STAGE"
test -f "$STAGE/dist/apps/server/src/index.js"

if [ -d "$CURRENT/dist/apps/server/plugins/installed" ]; then
  mkdir -p "$STAGE/dist/apps/server/plugins/installed"
  cp -a "$CURRENT/dist/apps/server/plugins/installed/." "$STAGE/dist/apps/server/plugins/installed/"
fi
chmod -R a+rX "$STAGE/dist" "$STAGE/assets" 2>/dev/null || true

mv "$CURRENT/dist" "$BACKUP_DIST"
SWAPPED=1
mv "$STAGE/dist" "$CURRENT/dist"
if [ -d "$STAGE/assets" ]; then
  if [ -d "$CURRENT/assets" ]; then
    mv "$CURRENT/assets" "$BACKUP_ASSETS"
    HAD_ASSETS=1
  fi
  mv "$STAGE/assets" "$CURRENT/assets"
fi
if [ -n "$DEPS_FP" ]; then
  printf '%s\\n' "$DEPS_FP" > "$CURRENT/.deps-fingerprint"
fi

${ENSURE_SERVICE_USER_SHELL}
$SUDO systemctl enable yan-zhi-server >/dev/null
$SUDO systemctl restart yan-zhi-server
health_ok() {
  for i in $(seq 1 40); do
    if curl -fsS --max-time 3 http://127.0.0.1:3001/api/health >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}
if ! health_ok; then
  echo "[deploy-app] 后端健康检查失败，回滚 dist" >&2
  journalctl -u yan-zhi-server -n 100 --no-pager >&2 || true
  exit 1
fi

SWAPPED=0
safe_rm_rf "$BACKUP_DIST" "$BACKUP_ASSETS"
rm -f "$ARCHIVE"
trap - EXIT
echo "[deploy-app] 后端代码发布完成: $CURRENT/dist"
curl -fsS --max-time 8 http://127.0.0.1:3001/api/health
echo
`;
}

function remoteScript(opts, remoteArchive, smtp, depsFp = '') {
  const domain = opts.domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const serverNames = domain
    ? (domain.startsWith('www.') ? domain : `${domain} www.${domain}`)
    : '';
  const certDomains = domain
    ? (domain.startsWith('www.') ? `-d ${domain}` : `-d ${domain} -d www.${domain}`)
    : '';
  const smtpBlock = smtp
    ? [
        `SMTP_HOST_B64=${shq(Buffer.from(smtp.host).toString('base64'))}`,
        `SMTP_PORT=${shq(smtp.port)}`,
        `SMTP_SECURE=${smtp.secure ? '1' : '0'}`,
        `SMTP_USER_B64=${shq(Buffer.from(smtp.user).toString('base64'))}`,
        `SMTP_PASS_B64=${shq(Buffer.from(smtp.pass).toString('base64'))}`,
        `SMTP_FROM_B64=${shq(Buffer.from(smtp.from).toString('base64'))}`,
      ].join('\n')
    : '';
  return `set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
umask 022

REMOTE_DIR=${shq(opts.remoteDir)}
ARCHIVE=${shq(remoteArchive)}
${SAFE_RM_RF_FN}
DEPS_FP=${shq(depsFp)}
DOMAIN=${shq(domain)}
SERVER_NAMES=${shq(serverNames)}
CERT_DOMAINS=${shq(certDomains)}
KEEP_RELEASES=${Math.max(1, Number(opts.keepReleases) || 5)}
SETUP_NGINX=${opts.setupNginx && domain ? '1' : '0'}
${smtpBlock}

mkdir -p "$REMOTE_DIR/releases" "$REMOTE_DIR/shared/data" "$REMOTE_DIR/backups"
mkdir -p "$REMOTE_DIR/shared/downloads"
chmod 711 "$REMOTE_DIR/shared"
chmod 700 "$REMOTE_DIR/shared/data"
chmod 755 "$REMOTE_DIR/shared/downloads"

RELEASE_ID="$(date -u +%Y%m%d-%H%M%S)"
STAGE="$REMOTE_DIR/releases/$RELEASE_ID"
mkdir -p "$STAGE"
tar -xzf "$ARCHIVE" -C "$STAGE" --strip-components=1
chmod +x "$STAGE/start.sh"
chmod -R a+rX "$STAGE/web" 2>/dev/null || true
if [ -n "$DEPS_FP" ]; then
  printf '%s\\n' "$DEPS_FP" > "$STAGE/.deps-fingerprint"
fi

ENV_FILE="$REMOTE_DIR/shared/.env"
if [ ! -f "$ENV_FILE" ]; then
  cp "$STAGE/.env.example" "$ENV_FILE"
fi
sed -i "s|^DATA_DIR=.*|DATA_DIR=$REMOTE_DIR/shared/data|" "$ENV_FILE" || true

if [ -n "\${SMTP_USER_B64:-}" ]; then
  TMP_ENV="$(mktemp)"
  grep -Ev '^(YZ_SMTP_HOST|YZ_SMTP_PORT|YZ_SMTP_SECURE|YZ_SMTP_USER|YZ_SMTP_PASS|YZ_SMTP_FROM)=' "$ENV_FILE" > "$TMP_ENV" || true
  cat >> "$TMP_ENV" <<EOF
YZ_SMTP_HOST="$(printf '%s' "$SMTP_HOST_B64" | base64 -d)"
YZ_SMTP_PORT="$SMTP_PORT"
YZ_SMTP_SECURE="$SMTP_SECURE"
YZ_SMTP_USER="$(printf '%s' "$SMTP_USER_B64" | base64 -d)"
YZ_SMTP_PASS="$(printf '%s' "$SMTP_PASS_B64" | base64 -d)"
YZ_SMTP_FROM="$(printf '%s' "$SMTP_FROM_B64" | base64 -d)"
EOF
  mv "$TMP_ENV" "$ENV_FILE"
fi
chmod 600 "$ENV_FILE"

PREV_TARGET=""
if [ -L "$REMOTE_DIR/current" ]; then
  PREV_TARGET="$(readlink -f "$REMOTE_DIR/current" || true)"
fi
ln -sfn "$STAGE" "$REMOTE_DIR/current.next"
mv -Tf "$REMOTE_DIR/current.next" "$REMOTE_DIR/current"

${ENSURE_SERVICE_USER_SHELL}
$SUDO systemctl enable yan-zhi-server >/dev/null
$SUDO systemctl restart yan-zhi-server

health_ok() {
  for i in $(seq 1 40); do
    if curl -fsS --max-time 3 http://127.0.0.1:3001/api/health >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

if ! health_ok; then
  echo "[deploy] 新版本健康检查失败，查看日志并回滚" >&2
  $SUDO journalctl -u yan-zhi-server -n 100 --no-pager >&2 || true
  if [ -n "$PREV_TARGET" ] && [ -d "$PREV_TARGET" ]; then
    ln -sfn "$PREV_TARGET" "$REMOTE_DIR/current.next"
    mv -Tf "$REMOTE_DIR/current.next" "$REMOTE_DIR/current"
    $SUDO systemctl restart yan-zhi-server || true
  fi
  exit 1
fi

# 内置浏览器模式依赖 Playwright Chromium；首次部署或换机时自动补齐，后续复用缓存。
PLAYWRIGHT_BROWSERS_PATH="$REMOTE_DIR/shared/playwright"
if ! ls -d "$PLAYWRIGHT_BROWSERS_PATH"/chromium_headless_shell-* >/dev/null 2>&1; then
  echo "[deploy] 安装 Playwright Chromium（首次部署/新服务器需要）"
  PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_BROWSERS_PATH" \
  PLAYWRIGHT_DOWNLOAD_HOST="\${PLAYWRIGHT_DOWNLOAD_HOST:-https://npmmirror.com/mirrors/playwright}" \
    "$STAGE/runtime/node/bin/node" "$STAGE/node_modules/playwright/cli.js" install --with-deps chromium \
    || echo "[deploy] Playwright Chromium 自动安装失败，请稍后手动执行 install --with-deps chromium" >&2
fi

# 视频合成 / 代码渲染需要 ffmpeg 与 ffprobe；完整版后端首次部署时自动补齐（已有则跳过）。
if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
  echo "[deploy] 安装 ffmpeg（视频/音频合成与代码渲染需要）"
  $SUDO apt-get update -qq && $SUDO apt-get install -y -qq ffmpeg \
    || echo "[deploy] ffmpeg 自动安装失败，请手动执行 apt-get install -y ffmpeg" >&2
fi

if [ "$SETUP_NGINX" = "1" ]; then
  mkdir -p /var/www/certbot
  for link in /etc/nginx/sites-enabled/*; do
    [ -L "$link" ] || continue
    [ "$(basename "$link")" = "yan-zhi" ] && continue
    target="$(readlink -f "$link" || true)"
    [ -f "$target" ] || continue
    if grep -Fq "$DOMAIN" "$target"; then
      cp -a "$link" "$REMOTE_DIR/backups/nginx-enabled-$(basename "$link").symlink" 2>/dev/null || true
      cp -a "$target" "$REMOTE_DIR/backups/nginx-$(basename "$link").conf" 2>/dev/null || true
      rm -f "$link"
    fi
  done

  cat > /etc/nginx/conf.d/yan-zhi-upgrade.conf <<'EOF'
map $http_upgrade $connection_upgrade {
  default upgrade;
  '' close;
}
EOF

  if ! command -v certbot >/dev/null 2>&1; then
    apt-get update -qq
    apt-get install -y -qq certbot
  fi

  cat > /etc/nginx/sites-available/yan-zhi <<EOF
server {
  listen 80;
  listen [::]:80;
  server_name $SERVER_NAMES;

  location ^~ /.well-known/acme-challenge/ {
    root /var/www/certbot;
  }

  location / {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Host \\$host;
    proxy_set_header X-Real-IP \\$remote_addr;
    proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \\$scheme;
  }
}
EOF
  ln -sfn /etc/nginx/sites-available/yan-zhi /etc/nginx/sites-enabled/yan-zhi
  nginx -t
  systemctl reload nginx

  if [ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
    certbot certonly --webroot -w /var/www/certbot $CERT_DOMAINS --non-interactive --agree-tos --register-unsafely-without-email --keep-until-expiring
  else
    certbot renew --quiet || true
  fi

  cat > /etc/nginx/sites-available/yan-zhi <<EOF
server {
  listen 80;
  listen [::]:80;
  server_name $SERVER_NAMES;

  location ^~ /.well-known/acme-challenge/ {
    root /var/www/certbot;
  }

  location / {
    return 301 https://\\$host\\$request_uri;
  }
}

server {
  listen 443 ssl http2;
  listen [::]:443 ssl http2;
  server_name $SERVER_NAMES;

  gzip on;
  gzip_vary on;
  gzip_proxied any;
  gzip_comp_level 5;
  gzip_min_length 1024;
  gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml application/wasm;

  ssl_certificate /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  ssl_session_cache shared:YanZhiSSL:10m;
  ssl_session_timeout 1d;

  client_max_body_size 32m;

  location = /promo { return 301 /promo/; }
  location = /download { return 302 /promo/#download; }

  location = / {
    root /opt/yan-zhi-server/current/web/promo;
    try_files /index.html =404;
    add_header Cache-Control "no-cache";
  }

  location /promo/ {
    alias /opt/yan-zhi-server/current/web/promo/;
    index index.html;
    add_header Cache-Control "no-cache";
  }

  # Vite 产物文件名自带内容哈希：直接由 Nginx 读盘并长期缓存，避免每次请求穿过 Node。
  location ^~ /assets/ {
    root /opt/yan-zhi-server/current/web;
    try_files \\$uri =404;
    expires 1y;
    add_header Cache-Control "public, max-age=31536000, immutable";
    access_log off;
  }

  location /downloads/ {
    alias /opt/yan-zhi-server/shared/downloads/;
    add_header Cache-Control "public, max-age=3600";
  }

  location = /index.html {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Host \\$host;
    proxy_set_header X-Real-IP \\$remote_addr;
    proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_hide_header Cache-Control;
    add_header Cache-Control "no-cache, no-store, must-revalidate" always;
  }

  location / {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Upgrade \\$http_upgrade;
    proxy_set_header Connection \\$connection_upgrade;
    proxy_set_header Host \\$host;
    proxy_set_header X-Real-IP \\$remote_addr;
    proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_connect_timeout 60s;
    proxy_send_timeout 3600s;
    proxy_read_timeout 3600s;
    proxy_buffering off;
    proxy_request_buffering off;
  }
}
EOF
  nginx -t
  systemctl reload nginx
fi

rm -f "$ARCHIVE"
if [ -d "$REMOTE_DIR/releases" ]; then
  ls -1dt "$REMOTE_DIR/releases"/* 2>/dev/null | tail -n +$((KEEP_RELEASES + 1)) | while IFS= read -r old; do
    case "$old" in "$REMOTE_DIR/releases/"*) safe_rm_rf "$old" ;; esac
  done
fi

echo "[deploy] 发布完成: $STAGE"
curl -fsS --max-time 8 http://127.0.0.1:3001/api/health
echo
`;
}

function main() {
  const cfg = parseArgs(process.argv.slice(2), readConfig());
  if (cfg.help) {
    printHelp();
    return;
  }
  if (!cfg.host) fail('缺少服务器地址，请配置 scripts/deploy-server.config.json 或传入 --host');
  if (!cfg.sshKey || !fs.existsSync(cfg.sshKey)) fail(`找不到 SSH 私钥: ${cfg.sshKey}`);
  if (!Number.isInteger(cfg.port) || cfg.port <= 0) fail('SSH 端口不正确');

  const smtp = cfg.copyLocalSmtp ? readLocalGmailSmtp() : null;
  console.log(`[deploy-server] 目标: ${cfg.user}@${cfg.host}:${cfg.port}  目录: ${cfg.remoteDir}`);
  const modeLabel = cfg.designOnly
    ? '仅智造设计独立前端（静态直传 /design/）'
    : cfg.promoOnly
      ? '仅推广页（静态直传）'
    : cfg.webOnly
      ? '仅 Web（本机构建）'
      : cfg.full || cfg.archive
        ? '完整部署（含运行环境）'
        : '后端增量（本机构建，只传 dist/assets）';
  const changesNginx = !cfg.webOnly && !cfg.promoOnly && !cfg.designOnly && (cfg.full || !!cfg.archive) && cfg.setupNginx;
  console.log(`[deploy-server] 模式: ${modeLabel}  域名: ${cfg.domain || '(不配置)'}  Nginx: ${changesNginx ? '配置' : '不改动'}`);
  if (smtp) console.log(`[deploy-server] SMTP: 复用本机邮件账号 ${smtp.user}`);
  const releaseVersion = assertReleaseReady();
  console.log(`[deploy-server] 发版版本: ${releaseVersion}`);
  if (cfg.dryRun) {
    console.log('[deploy-server] --dry-run：未执行构建、上传或远端变更');
    return;
  }

  const sshCommon = [
    '-i', cfg.sshKey,
    '-p', String(cfg.port),
    '-o', 'BatchMode=yes',
    '-o', 'IdentitiesOnly=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=20',
  ];
  const scpCommon = [
    '-i', cfg.sshKey,
    '-P', String(cfg.port),
    '-o', 'BatchMode=yes',
    '-o', 'IdentitiesOnly=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=20',
  ];
  const target = `${cfg.user}@${cfg.host}`;

  if (cfg.designOnly) {
    if (cfg.webOnly || cfg.promoOnly || cfg.full || cfg.archive) {
      fail('--design-only 不能和 --web-only / --promo-only / --full / --archive 同时使用');
    }
    const designArchive = cfg.skipBuild ? newestDesignArchive() : buildDesignPackage();
    const sizeMb = (fs.statSync(designArchive).size / 1024 / 1024).toFixed(1);
    console.log(`[deploy-server] 智造设计发布包: ${designArchive} (${sizeMb} MB)`);
    const remoteDesignArchive = `/tmp/yan-zhi-design-${Date.now()}.tar.gz`;
    run('scp', [...scpCommon, designArchive, `${target}:${remoteDesignArchive}`]);
    const script = designRemoteScript(cfg, remoteDesignArchive);
    run('ssh', [...sshCommon, target, 'bash -s'], { input: script, stdio: ['pipe', 'inherit', 'inherit'] });
    console.log(`[deploy-server] 智造设计完成${cfg.domain ? `: https://${cfg.domain}/design/` : ''}`);
    return;
  }

  if (cfg.promoOnly) {
    if (cfg.webOnly) fail('--promo-only 不能和 --web-only 同时使用');
    if (cfg.archive) fail('--promo-only 不支持 --archive');
    const promoArchive = cfg.skipBuild ? newestPromoArchive() : buildPromoPackage();
    const sizeMb = (fs.statSync(promoArchive).size / 1024 / 1024).toFixed(1);
    console.log(`[deploy-server] 推广页发布包: ${promoArchive} (${sizeMb} MB)`);
    const remotePromoArchive = `/tmp/yan-zhi-promo-${Date.now()}.tar.gz`;
    run('scp', [...scpCommon, promoArchive, `${target}:${remotePromoArchive}`]);
    const script = promoRemoteScript(cfg, remotePromoArchive);
    run('ssh', [...sshCommon, target, 'bash -s'], { input: script, stdio: ['pipe', 'inherit', 'inherit'] });
    console.log(`[deploy-server] 推广页完成${cfg.domain ? `: https://${cfg.domain}/promo/` : ''}`);
    return;
  }

  if (cfg.webOnly) {
    if (cfg.archive) fail('--web-only 不支持 --archive');
    const webArchive = cfg.skipBuild ? newestWebArchive() : buildWebPackage();
    const sizeMb = (fs.statSync(webArchive).size / 1024 / 1024).toFixed(1);
    console.log(`[deploy-server] Web 发布包: ${webArchive} (${sizeMb} MB)`);
    const remoteWebArchive = `/tmp/yan-zhi-web-${Date.now()}.tar.gz`;
    run('scp', [...scpCommon, webArchive, `${target}:${remoteWebArchive}`]);
    const script = webRemoteScript(cfg, remoteWebArchive);
    run('ssh', [...sshCommon, target, 'bash -s'], { input: script, stdio: ['pipe', 'inherit', 'inherit'] });
    console.log(`[deploy-server] Web 完成${cfg.domain ? `: https://${cfg.domain}/promo/` : ''}`);
    return;
  }

  if (!cfg.full && !cfg.archive) {
    const codeArchive = cfg.skipBuild ? newestServerCodePackage() : buildServerCodePackage();
    const sizeMb = (fs.statSync(codeArchive).size / 1024 / 1024).toFixed(1);
    console.log(`[deploy-server] 后端增量包: ${codeArchive} (${sizeMb} MB)`);
    const remoteCodeArchive = `/tmp/yan-zhi-server-app-${Date.now()}.tar.gz`;
    run('scp', [...scpCommon, codeArchive, `${target}:${remoteCodeArchive}`]);
    const script = serverRemoteScript(cfg, remoteCodeArchive, dependencyFingerprint());
    run('ssh', [...sshCommon, target, 'bash -s'], { input: script, stdio: ['pipe', 'inherit', 'inherit'] });
    console.log('[deploy-server] 后端增量完成');
    return;
  }

  let archive = cfg.archive;
  if (!archive) {
    if (!cfg.skipBuild) buildPackage();
    archive = newestArchive();
  }
  if (!fs.existsSync(archive)) fail(`发布包不存在: ${archive}`);
  const sizeMb = (fs.statSync(archive).size / 1024 / 1024).toFixed(1);
  console.log(`[deploy-server] 发布包: ${archive} (${sizeMb} MB)`);

  const remoteArchive = `/tmp/yan-zhi-server-${Date.now()}.tar.gz`;
  run('scp', [...scpCommon, archive, `${target}:${remoteArchive}`]);
  const script = remoteScript(cfg, remoteArchive, smtp, dependencyFingerprint());
  console.log(`[deploy-server] 远端部署脚本已生成（${script.split('\n').length} 行），开始执行`);
  run('ssh', [...sshCommon, target, 'bash -s'], { input: script, stdio: ['pipe', 'inherit', 'inherit'] });
  console.log(`[deploy-server] 完成${cfg.domain && cfg.setupNginx ? `: https://${cfg.domain}` : ''}`);
}

module.exports = {
  parseArgs,
  readConfig,
  readLocalGmailSmtp,
  remoteScript,
  serverRemoteScript,
  webRemoteScript,
  promoRemoteScript,
  designRemoteScript,
  shq,
};

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(err && err.stack ? err.stack : String(err));
    process.exit(1);
  }
}
