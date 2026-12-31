#!/usr/bin/env node
/**
 * 发布一个桌面端在线更新到自建服务器。
 *
 * 用法：
 *   pnpm release:desktop:update -- --channel=local-personal \
 *     --file=dist-release/desktop/pro/0.1.2/yan-zhi-Setup-0.1.2-x64-local-personal.exe
 *
 * 产物：
 *   shared/downloads/desktop/<channel>/release.json
 *   shared/downloads/desktop/<channel>/<安装包>
 *   shared/downloads/desktop/<channel>/<安装包>.blockmap（仅 Windows NSIS exe）
 *
 * 服务端 /api/desktop-updates/<channel>/latest.yml 会实时读取 release.json，
 * 所以升级入口无需重启后端。
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readConfig } = require('./deploy-server.cjs');
const { assertReleaseReady } = require('./release-metadata.cjs');

const ROOT = path.resolve(__dirname, '..');
const OUT_ROOT = path.join(ROOT, 'dist-release', 'desktop-updates');
const CHANNEL_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;

function fail(message) {
  throw new Error(`[release-desktop-update] ${message}`);
}

function shq(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function expandHome(value) {
  const v = String(value || '');
  if (v === '~') return require('node:os').homedir();
  if (v.startsWith('~/') || v.startsWith('~\\')) return path.join(require('node:os').homedir(), v.slice(2));
  return v;
}

function normalizeChannel(value) {
  const raw = String(value || '').trim().toLowerCase();
  const aliases = {
    personal: 'local-personal',
    enterprise: 'local-enterprise',
    shell: 'network',
  };
  const channel = aliases[raw] || raw;
  if (!CHANNEL_RE.test(channel)) fail(`升级渠道非法: ${value || '(空)'}`);
  return channel;
}

function parseArgs(argv) {
  const cfg = readConfig();
  const out = {
    ...cfg,
    channel: '',
    file: '',
    blockmap: '',
    version: '',
    notes: '',
    notesFile: '',
    publishedAt: '',
    dryRun: false,
    noUpload: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => argv[++i];
    if (arg === '--dry-run') out.dryRun = true;
    else if (arg === '--no-upload') out.noUpload = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg.startsWith('--channel=')) out.channel = arg.slice('--channel='.length);
    else if (arg === '--channel') out.channel = value();
    else if (arg.startsWith('--file=')) out.file = arg.slice('--file='.length);
    else if (arg === '--file') out.file = value();
    else if (arg.startsWith('--blockmap=')) out.blockmap = arg.slice('--blockmap='.length);
    else if (arg === '--blockmap') out.blockmap = value();
    else if (arg.startsWith('--version=')) out.version = arg.slice('--version='.length);
    else if (arg === '--version') out.version = value();
    else if (arg.startsWith('--notes=')) out.notes = arg.slice('--notes='.length);
    else if (arg === '--notes') out.notes = value();
    else if (arg.startsWith('--notes-file=')) out.notesFile = arg.slice('--notes-file='.length);
    else if (arg === '--notes-file') out.notesFile = value();
    else if (arg.startsWith('--published-at=')) out.publishedAt = arg.slice('--published-at='.length);
    else if (arg === '--published-at') out.publishedAt = value();
    else if (arg.startsWith('--host=')) out.host = arg.slice('--host='.length);
    else if (arg.startsWith('--user=')) out.user = arg.slice('--user='.length);
    else if (arg.startsWith('--port=')) out.port = Number(arg.slice('--port='.length));
    else if (arg.startsWith('--remote-dir=')) out.remoteDir = arg.slice('--remote-dir='.length);
    else if (arg.startsWith('--ssh-key=')) out.sshKey = arg.slice('--ssh-key='.length);
    else fail(`未知参数: ${arg}`);
  }
  out.sshKey = expandHome(out.sshKey);
  return out;
}

function printHelp() {
  console.log(`用法: pnpm release:desktop:update -- [选项]

必填:
  --channel=<local-personal|local-enterprise|network|其它合法渠道>
  --file=<electron-builder 生成的 Setup exe 或 macOS zip>

可选:
  --blockmap=<文件>         默认取 <file>.blockmap（macOS zip 不需要）
  --version=<x.y.z>         默认从安装包文件名提取
  --notes=<更新说明>
  --notes-file=<文本文件>
  --published-at=<ISO 时间>
  --dry-run                 只计算元数据，不写文件、不上传
  --no-upload               只生成本地 release.json，不上传服务器
  --host/--user/--port/--remote-dir/--ssh-key  覆盖 deploy-server.config.json`);
}

function inferVersion(filePath, explicit) {
  const raw = String(explicit || '').trim().replace(/^v/i, '');
  if (raw) {
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(raw)) fail(`版本号非法: ${raw}`);
    return raw;
  }
  // 安装包名会在版本号后追加 -x64-local-personal / -x64-shell 等平台后缀，
  // 这些后缀不是 semver 预发布号，不能一起吞进 version。
  const base = path.basename(filePath);
  // Windows: yan-zhi-Setup-0.1.3-x64-local-personal.exe
  // macOS:   yan-zhi-0.1.3-arm64-mac.zip
  const match = /Setup-(\d+\.\d+\.\d+)-/i.exec(base)
    || /(?:^|[-_])(\d+\.\d+\.\d+)(?:[-_.]|$)/.exec(base);
  if (!match) fail('无法从安装包文件名推断版本，请传 --version=x.y.z');
  return match[1];
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('base64')));
  });
}

function run(cmd, args, options = {}) {
  console.log(`[release-desktop-update] $ ${cmd} ${args.join(' ')}`);
  const result = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: options.stdio || 'inherit',
    input: options.input,
    env: { ...process.env, ...(options.env || {}) },
  });
  if (result.error) fail(`${cmd} 启动失败: ${result.error.message}`);
  if (result.status !== 0) fail(`${cmd} 退出码 ${result.status}`);
}

function remoteInstallScript(remoteDir, channel, remoteTemp, file, blockmap) {
  const remoteChannelDir = `${remoteDir}/shared/downloads/desktop/${channel}`;
  const blockmapLines = blockmap ? `BLOCKMAP=${shq(blockmap)}
mv -f "$TMP/$BLOCKMAP" "$DEST/.$BLOCKMAP.next"
mv -f "$DEST/.$BLOCKMAP.next" "$DEST/$BLOCKMAP"
` : '';
  const chmodTargets = blockmap
    ? '"$DEST/$FILE" "$DEST/$BLOCKMAP" "$DEST/release.json"'
    : '"$DEST/$FILE" "$DEST/release.json"';
  return `set -euo pipefail
REMOTE_DIR=${shq(remoteDir)}
DEST=${shq(remoteChannelDir)}
TMP=${shq(remoteTemp)}
FILE=${shq(file)}
${blockmapLines}mkdir -p "$DEST"
chmod 755 "$DEST"
mv -f "$TMP/$FILE" "$DEST/.$FILE.next"
mv -f "$DEST/.$FILE.next" "$DEST/$FILE"
mv -f "$TMP/release.json" "$DEST/.release.json.next"
mv -f "$DEST/.release.json.next" "$DEST/release.json"
chmod 644 ${chmodTargets}
if getent passwd yanzhi >/dev/null 2>&1; then
  chown -R yanzhi:yanzhi "$REMOTE_DIR/shared/downloads/desktop"
fi
case "$TMP" in
  /tmp/yan-zhi-desktop-update-*) rm -rf -- "$TMP" ;;
  *) echo "[release-desktop-update] 拒绝删除非常规临时目录: $TMP" >&2; exit 1 ;;
esac
echo "[release-desktop-update] 已发布 ${channel} 到 $DEST"
`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (!opts.channel) fail('缺少 --channel');
  if (!opts.file) fail('缺少 --file');
  const channel = normalizeChannel(opts.channel);
  const filePath = path.resolve(ROOT, opts.file);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) fail(`安装包不存在: ${filePath}`);
  const file = path.basename(filePath);
  const needsBlockmap = file.toLowerCase().endsWith('.exe');
  const blockmapPath = needsBlockmap
    ? path.resolve(ROOT, opts.blockmap || `${filePath}.blockmap`)
    : '';
  if (needsBlockmap) {
    if (!fs.existsSync(blockmapPath) || !fs.statSync(blockmapPath).isFile()) {
      fail(`blockmap 不存在: ${blockmapPath}（electron-builder 默认会生成）`);
    }
    const bm = path.basename(blockmapPath);
    if (bm !== `${file}.blockmap`) fail('blockmap 必须与安装包同名并追加 .blockmap');
  }
  const blockmap = needsBlockmap ? path.basename(blockmapPath) : '';

  const version = inferVersion(filePath, opts.version);
  assertReleaseReady({ version });
  let notes = String(opts.notes || '');
  if (opts.notesFile) notes = fs.readFileSync(path.resolve(ROOT, opts.notesFile), 'utf8').trim();
  const publishedAt = opts.publishedAt || new Date().toISOString();
  if (Number.isNaN(Date.parse(publishedAt))) fail(`publishedAt 非法: ${publishedAt}`);

  const stat = fs.statSync(filePath);
  const sha512 = await hashFile(filePath);
  const release = {
    version,
    channel,
    publishedAt,
    releaseNotes: notes,
    file,
    sha512,
    size: stat.size,
    blockmap,
  };
  const summary = {
    channel,
    version,
    file,
    blockmap,
    sizeMb: (stat.size / 1024 / 1024).toFixed(2),
    sha512: `${sha512.slice(0, 18)}...`,
  };
  console.log('[release-desktop-update] 元数据:', JSON.stringify(summary, null, 2));
  if (opts.dryRun) {
    console.log('[release-desktop-update] --dry-run：未写文件、未上传');
    return;
  }

  const localDir = path.join(OUT_ROOT, channel);
  fs.mkdirSync(localDir, { recursive: true });
  const localCatalog = path.join(localDir, 'release.json');
  fs.writeFileSync(localCatalog, `${JSON.stringify(release, null, 2)}\n`, 'utf8');
  console.log(`[release-desktop-update] 本地元数据: ${localCatalog}`);
  if (opts.noUpload) return;

  if (!opts.host) fail('缺少服务器地址，请配置 scripts/deploy-server.config.json 或传 --host');
  if (!opts.sshKey || !fs.existsSync(opts.sshKey)) fail(`找不到 SSH 私钥: ${opts.sshKey}`);
  const port = Number(opts.port) || 22;
  const target = `${opts.user || 'root'}@${opts.host}`;
  const remoteDir = String(opts.remoteDir || '/opt/yan-zhi-server').replace(/\/+$/, '');
  const stamp = `${Date.now()}-${process.pid}`;
  const remoteTemp = `/tmp/yan-zhi-desktop-update-${stamp}`;

  const sshCommon = [
    '-i', opts.sshKey,
    '-p', String(port),
    '-o', 'BatchMode=yes',
    '-o', 'IdentitiesOnly=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=20',
  ];
  const scpCommon = [
    '-i', opts.sshKey,
    '-P', String(port),
    '-o', 'BatchMode=yes',
    '-o', 'IdentitiesOnly=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=20',
  ];
  run('ssh', [...sshCommon, target, `mkdir -p ${shq(remoteTemp)}`]);
  run('scp', [...scpCommon, filePath, ...(blockmapPath ? [blockmapPath] : []), localCatalog, `${target}:${remoteTemp}/`]);
  const script = remoteInstallScript(remoteDir, channel, remoteTemp, file, blockmap);
  run('ssh', [...sshCommon, target, 'bash -s'], { input: script, stdio: ['pipe', 'inherit', 'inherit'] });
  console.log(`[release-desktop-update] 发布完成: ${channel} v${version}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error && error.stack ? error.stack : String(error));
    process.exit(1);
  });
}

module.exports = { inferVersion, remoteInstallScript, normalizeChannel };
