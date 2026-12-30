import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import { stringify as stringifyYaml } from 'yaml';

/**
 * 桌面端公开升级接口。
 *
 * 目录约定（生产）：
 *   shared/data          ← DATA_DIR
 *   shared/downloads/desktop/<channel>/release.json
 *   shared/downloads/desktop/<channel>/<installer>.exe
 *   shared/downloads/desktop/<channel>/<installer>.exe.blockmap
 *
 * electron-updater 会请求：
 *   GET /api/desktop-updates/<channel>/latest.yml
 * 随后从同一路径下载安装包和 blockmap。因此客户端修改升级基址时，
 * 换成 http://IP:端口/URI 后，元数据与安装包都会一起走新地址。
 */

const CHANNEL_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export interface DesktopRelease {
  version: string;
  channel: string;
  publishedAt: string;
  releaseNotes: string;
  file: string;
  sha512: string;
  size: number;
  blockmap: string;
}

export interface DesktopUpdatesRouterOptions {
  rootDir?: string;
}

export function isValidChannel(value: string): boolean {
  return CHANNEL_RE.test(String(value || '').trim().toLowerCase());
}

function assertSafeBasename(value: unknown, label: string): string {
  const name = String(value || '').trim();
  if (!name || name === '.' || name === '..' || name !== path.basename(name) || /[\\/\0]/.test(name)) {
    throw new Error(`${label} 必须是单级文件名`);
  }
  return name;
}

export function resolveDesktopUpdatesRoot(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = String(env.YZ_DESKTOP_UPDATE_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  const dataDir = String(env.DATA_DIR || '').trim();
  if (dataDir) return path.resolve(dataDir, '..', 'downloads', 'desktop');
  return path.resolve(process.cwd(), 'dist-release', 'desktop-updates');
}

export function parseDesktopRelease(raw: unknown, expectedChannel: string): DesktopRelease {
  if (!raw || typeof raw !== 'object') throw new Error('release.json 格式不正确');
  const input = raw as Record<string, unknown>;
  const version = String(input.version || '').trim().replace(/^v/i, '');
  if (!VERSION_RE.test(version)) throw new Error('release.json version 不合法');
  const channel = String(input.channel || expectedChannel).trim().toLowerCase();
  if (channel !== expectedChannel) throw new Error('release.json channel 与升级目录不一致');
  const file = assertSafeBasename(input.file, 'file');
  // Windows NSIS 包带 .blockmap 做差分更新；macOS zip 无 blockmap，允许留空。
  const blockmapRaw = input.blockmap === undefined || input.blockmap === null
    ? `${file}.blockmap`
    : String(input.blockmap).trim();
  const blockmap = blockmapRaw ? assertSafeBasename(blockmapRaw, 'blockmap') : '';
  if (blockmap && blockmap !== `${file}.blockmap`) throw new Error('blockmap 文件名必须与安装包匹配');
  const sha512 = String(input.sha512 || '').trim();
  if (!sha512) throw new Error('release.json 缺少 sha512');
  const size = Number(input.size);
  if (!Number.isFinite(size) || size <= 0) throw new Error('release.json size 不合法');
  const publishedAt = String(input.publishedAt || '').trim();
  if (!publishedAt) throw new Error('release.json 缺少 publishedAt');
  return {
    version,
    channel,
    publishedAt,
    releaseNotes: String(input.releaseNotes || '').trim(),
    file,
    sha512,
    size,
    blockmap,
  };
}

export function compareDesktopVersions(a: string, b: string): number {
  const parse = (raw: string) => {
    const match = VERSION_RE.exec(String(raw || '').trim());
    if (!match) return null;
    return {
      core: [Number(match[1]), Number(match[2]), Number(match[3])],
      prerelease: match[4] || '',
    };
  };
  const left = parse(a);
  const right = parse(b);
  if (!left || !right) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] > right.core[i] ? 1 : -1;
  }
  if (left.prerelease === right.prerelease) return 0;
  if (!left.prerelease) return 1;
  if (!right.prerelease) return -1;
  return left.prerelease > right.prerelease ? 1 : -1;
}

function channelDir(rootDir: string, channel: string): string {
  if (!isValidChannel(channel)) throw new Error('升级渠道名称不合法');
  return path.join(rootDir, channel);
}

function readRelease(rootDir: string, channel: string): DesktopRelease | null {
  const file = path.join(channelDir(rootDir, channel), 'release.json');
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error: any) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
  return parseDesktopRelease(JSON.parse(raw), channel);
}

function latestYml(release: DesktopRelease): string {
  return stringifyYaml({
    version: release.version,
    files: [{
      url: release.file,
      sha512: release.sha512,
      size: release.size,
    }],
    path: release.file,
    sha512: release.sha512,
    releaseDate: release.publishedAt,
    ...(release.releaseNotes ? { releaseNotes: release.releaseNotes } : {}),
  });
}

function sendNotFound(res: Response, channel: string): void {
  res.status(404).json({
    error: `升级渠道 ${channel} 暂无可用版本`,
    code: 'DESKTOP_RELEASE_NOT_FOUND',
  });
}

export function createDesktopUpdatesRouter(options: DesktopUpdatesRouterOptions = {}): Router {
  const router = Router();
  const rootDir = path.resolve(options.rootDir || resolveDesktopUpdatesRoot());

  router.get('/:channel/latest.yml', (req: Request, res: Response) => {
    const channel = String(req.params.channel || '').toLowerCase();
    if (!isValidChannel(channel)) {
      res.status(400).json({ error: '升级渠道名称不合法' });
      return;
    }
    try {
      const release = readRelease(rootDir, channel);
      if (!release) {
        sendNotFound(res, channel);
        return;
      }
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.type('text/yaml; charset=utf-8').send(latestYml(release));
    } catch (error: any) {
      res.status(500).json({ error: error && error.message ? error.message : '读取升级元数据失败' });
    }
  });

  router.get('/:channel/check', (req: Request, res: Response) => {
    const channel = String(req.params.channel || '').toLowerCase();
    if (!isValidChannel(channel)) {
      res.status(400).json({ error: '升级渠道名称不合法' });
      return;
    }
    try {
      const release = readRelease(rootDir, channel);
      if (!release) {
        sendNotFound(res, channel);
        return;
      }
      const currentVersion = String(req.query.currentVersion || '').trim();
      const updateAvailable = currentVersion
        ? compareDesktopVersions(release.version, currentVersion) > 0
        : true;
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({
        data: {
          channel,
          currentVersion: currentVersion || null,
          updateAvailable,
          version: release.version,
          publishedAt: release.publishedAt,
          releaseNotes: release.releaseNotes,
          file: release.file,
          sha512: release.sha512,
          size: release.size,
          blockmap: release.blockmap,
        },
      });
    } catch (error: any) {
      res.status(500).json({ error: error && error.message ? error.message : '读取升级元数据失败' });
    }
  });

  router.get('/:channel/:file', (req: Request, res: Response) => {
    const channel = String(req.params.channel || '').toLowerCase();
    const fileName = String(req.params.file || '');
    if (!isValidChannel(channel) || !fileName || fileName !== path.basename(fileName)) {
      res.status(400).json({ error: '升级文件路径不合法' });
      return;
    }
    try {
      const release = readRelease(rootDir, channel);
      if (!release) {
        sendNotFound(res, channel);
        return;
      }
      if (fileName !== release.file && fileName !== release.blockmap) {
        res.status(404).json({ error: '升级文件不存在' });
        return;
      }
      const target = path.join(channelDir(rootDir, channel), fileName);
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        res.status(404).json({ error: '升级文件不存在' });
        return;
      }
      // 安装包文件名自带版本号，可长期不可变缓存；latest.yml 则永不缓存。
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(target, { dotfiles: 'deny', cacheControl: false });
    } catch (error: any) {
      res.status(500).json({ error: error && error.message ? error.message : '读取升级文件失败' });
    }
  });

  return router;
}

export default createDesktopUpdatesRouter();
