import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeGameManifest,
  type GameEngineKind,
  type GameOrientation,
} from '@yan-zhi/shared';
import {
  GameStoreError,
  createGameProject,
  deleteGameProject,
  getGameProject,
  getGameRevision,
} from './game-project-store.js';
import { deleteProjectWorkspace, type WorkspaceFileInput } from './game-workspace-store.js';
import { writeProjectRevision } from './game-revision-service.js';
import { manifestJson } from '../plugins/game-studio/scaffold.js';
import { currentDeviceExecution } from './device-execution.js';
import {
  adapterFileStat,
  adapterFs,
  readAdapterBase64,
  readAdapterText,
} from './platform-files.js';
import {
  basenameAnyPath,
  isAnyAbsolutePath,
  joinAnyPath,
  resolveAnyPath,
} from './path-any.js';

const SKIP_DIRS = new Set([
  '.git', '.godot', '.idea', '.vscode', 'node_modules', 'library', 'temp', 'local',
  'build', 'builds', 'build-artifacts', 'profiles', 'versions',
]);
const SKIP_FILE_RE = /(^|[/\\])(?:\.env(?:\..*)?|id_rsa|id_ed25519|.*\.(?:pem|key|p12|pfx|keystore|jks))$/i;
const TEXT_EXT_RE = /\.(?:gd|tscn|tres|godot|gdshader|json|js|mjs|cjs|ts|tsx|jsx|css|scss|html|xml|yaml|yml|txt|md|csv|cfg|toml|ini|scene|prefab|meta|plist|gradle|properties|sh|bat|ps1)$/i;

const MAX_IMPORT_FILES = 4000;
const MAX_IMPORT_BYTES = 256 * 1024 * 1024;
const MAX_IMPORT_FILE_BYTES = 64 * 1024 * 1024;

function isLikelyText(buffer: Buffer, filePath: string): boolean {
  if (TEXT_EXT_RE.test(filePath)) return true;
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  return !sample.includes(0);
}

function detectEngine(sourcePath: string): GameEngineKind {
  if (fs.existsSync(path.join(sourcePath, 'project.godot'))) return 'godot';
  const hasAssets = fs.existsSync(path.join(sourcePath, 'assets'));
  const hasCocosMeta = ['project.json', 'settings', 'package.json'].some((name) => fs.existsSync(path.join(sourcePath, name)));
  if (hasAssets && hasCocosMeta) return 'cocos';
  throw new GameStoreError(
    'INVALID_INPUT',
    '无法识别工程类型：Godot 需包含 project.godot；Cocos Creator 3.x 需包含 assets/ 与 project.json/package.json/settings',
  );
}

function readGodotName(sourcePath: string): string | undefined {
  try {
    const content = fs.readFileSync(path.join(sourcePath, 'project.godot'), 'utf8');
    return content.match(/^config\/name\s*=\s*"((?:\\.|[^"])*)"/m)?.[1]?.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  } catch {
    return undefined;
  }
}

function readGodotOrientation(sourcePath: string): GameOrientation | undefined {
  try {
    const content = fs.readFileSync(path.join(sourcePath, 'project.godot'), 'utf8');
    const w = Number(content.match(/^window\/size\/viewport_width\s*=\s*(\d+)/m)?.[1] || 0);
    const h = Number(content.match(/^window\/size\/viewport_height\s*=\s*(\d+)/m)?.[1] || 0);
    if (w && h) return h > w ? 'portrait' : 'landscape';
  } catch { /* 使用默认值 */ }
  return undefined;
}

function readJsonName(sourcePath: string): string | undefined {
  for (const name of ['project.json', 'package.json']) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(sourcePath, name), 'utf8')) as { name?: unknown; title?: unknown };
      const value = typeof parsed.title === 'string' ? parsed.title : parsed.name;
      if (typeof value === 'string' && value.trim()) return value.trim();
    } catch { /* 下一个 */ }
  }
  return undefined;
}

export interface ImportExternalGameProjectInput {
  sourcePath: string;
  title?: string;
  orientation?: GameOrientation;
  engine?: GameEngineKind;
  userId?: string;
  requestId?: string;
}

/**
 * 显式导入本地标准 Cocos Creator / Godot 工程到受版本管理的工作区。
 * 只复制源码和资源，跳过缓存、构建产物、.git 以及私钥/密钥库文件；
 * 不跟随符号链接，不读取工程之外的内容。
 */
export function importExternalGameProject(input: ImportExternalGameProjectInput) {
  const rawPath = String(input.sourcePath || '').trim();
  if (!rawPath || !path.isAbsolute(rawPath)) {
    throw new GameStoreError('INVALID_INPUT', '导入工程需要本机绝对路径');
  }
  const sourcePath = path.resolve(rawPath);
  if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isDirectory()) {
    throw new GameStoreError('NOT_FOUND', `工程目录不存在：${sourcePath}`);
  }
  const detectedEngine = detectEngine(sourcePath);
  if (input.engine && input.engine !== detectedEngine) {
    throw new GameStoreError('INVALID_INPUT', `检测到工程引擎为 ${detectedEngine}，与请求的 ${input.engine} 不一致`);
  }
  const engine = detectedEngine;
  const title = String(
    input.title
    || (engine === 'godot' ? readGodotName(sourcePath) : readJsonName(sourcePath))
    || path.basename(sourcePath)
    || '导入的游戏',
  ).trim().slice(0, 120);
  const orientation = input.orientation || (engine === 'godot' ? readGodotOrientation(sourcePath) : undefined) || 'landscape';

  const collected: Array<{ relPath: string; buffer: Buffer }> = [];
  let totalBytes = 0;
  let skipped = 0;
  const walk = (dir: string, relBase: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        skipped += 1;
        continue;
      }
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) {
          skipped += 1;
          continue;
        }
        walk(full, rel);
        continue;
      }
      if (!entry.isFile()) continue;
      if (SKIP_FILE_RE.test(rel)) {
        skipped += 1;
        continue;
      }
      const stat = fs.statSync(full);
      if (stat.size > MAX_IMPORT_FILE_BYTES) {
        throw new GameStoreError('INVALID_INPUT', `工程内单文件超过 64MiB 上限：${rel}`);
      }
      totalBytes += stat.size;
      if (collected.length >= MAX_IMPORT_FILES) {
        throw new GameStoreError('INVALID_INPUT', `工程内文件数超过 ${MAX_IMPORT_FILES} 个上限`);
      }
      if (totalBytes > MAX_IMPORT_BYTES) {
        throw new GameStoreError('INVALID_INPUT', '工程总大小超过 256MiB 导入上限');
      }
      collected.push({ relPath: rel, buffer: fs.readFileSync(full) });
    }
  };
  walk(sourcePath, '');
  if (!collected.length) throw new GameStoreError('INVALID_INPUT', '工程目录没有可导入的文件');

  const runtime = engine === 'godot' ? 'external-godot' as const : 'external-cocos' as const;
  const manifest = createGameProject({
    title,
    runtime,
    engine,
    orientation,
    entry: engine === 'godot' ? 'main.tscn' : collected.find((item) => /assets[/\\].*\.scene$/i.test(item.relPath))?.relPath.replace(/\\/g, '/') || 'assets',
    userId: input.userId || 'guest',
  });
  try {
    const sourceFiles: WorkspaceFileInput[] = collected
      .filter((item) => item.relPath !== 'game.json')
      .map((item) => ({
        path: item.relPath,
        content: isLikelyText(item.buffer, item.relPath) ? item.buffer.toString('utf8') : item.buffer,
      }));
    const revisionManifest = normalizeGameManifest({ ...manifest, currentRevision: 1, updatedAt: manifest.createdAt });
    const files: WorkspaceFileInput[] = [
      { path: 'game.json', content: manifestJson(revisionManifest) },
      ...sourceFiles,
    ];
    const committed = writeProjectRevision({
      projectId: manifest.id,
      expectedRevision: 0,
      summary: `导入 ${engine === 'godot' ? 'Godot' : 'Cocos Creator'} 工程（${sourceFiles.length} 个文件）`,
      files,
      requestId: input.requestId || null,
      bulk: true,
    });
    return {
      project: getGameProject(manifest.id),
      revision: getGameRevision(manifest.id, committed.revision.revision),
      importedFiles: files.length,
      skippedEntries: skipped,
      engine,
      sourcePath,
    };
  } catch (error) {
    deleteProjectWorkspace(manifest.id);
    deleteGameProject(manifest.id);
    throw error;
  }
}

/**
 * 壳端导入：浏览、读取、过滤都经绑定设备的 filesystem 能力；
 * 工程内容写入控制面数据库工作区，服务器不直接扫用户磁盘。
 */
export async function importExternalGameProjectOnSurface(input: ImportExternalGameProjectInput) {
  if (!currentDeviceExecution()?.capabilities.filesystem) return importExternalGameProject(input);
  const rawPath = String(input.sourcePath || '').trim();
  if (!rawPath || !isAnyAbsolutePath(rawPath)) {
    throw new GameStoreError('INVALID_INPUT', '导入工程需要本机绝对路径');
  }
  const sourcePath = resolveAnyPath(rawPath);
  const sourceStat = await adapterFileStat(sourcePath);
  if (!sourceStat?.isDir) {
    throw new GameStoreError('NOT_FOUND', `工程目录不存在：${sourcePath}`);
  }
  const fsp = adapterFs();
  const exists = (rel: string) => fsp.exists(joinAnyPath(sourcePath, rel)).catch(() => false);
  let detectedEngine: GameEngineKind;
  if (await exists('project.godot')) {
    detectedEngine = 'godot';
  } else {
    const hasAssets = await exists('assets');
    const hasCocosMeta = (await Promise.all(['project.json', 'settings', 'package.json'].map(exists))).some(Boolean);
    if (!hasAssets || !hasCocosMeta) {
      throw new GameStoreError(
        'INVALID_INPUT',
        '无法识别工程类型：Godot 需包含 project.godot；Cocos Creator 3.x 需包含 assets/ 与 project.json/package.json/settings',
      );
    }
    detectedEngine = 'cocos';
  }
  if (input.engine && input.engine !== detectedEngine) {
    throw new GameStoreError('INVALID_INPUT', `检测到工程引擎为 ${detectedEngine}，与请求的 ${input.engine} 不一致`);
  }
  const engine = detectedEngine;

  let nameFromFile = '';
  let orientationFromFile: GameOrientation | undefined;
  if (engine === 'godot') {
    const raw = await readAdapterText(joinAnyPath(sourcePath, 'project.godot')).catch(() => '');
    nameFromFile = raw.match(/^config\/name\s*=\s*"((?:\\.|[^"])*)"/m)?.[1]?.replace(/\\"/g, '"').replace(/\\\\/g, '\\') || '';
    const w = Number(raw.match(/^window\/size\/viewport_width\s*=\s*(\d+)/m)?.[1] || 0);
    const h = Number(raw.match(/^window\/size\/viewport_height\s*=\s*(\d+)/m)?.[1] || 0);
    if (w && h) orientationFromFile = h > w ? 'portrait' : 'landscape';
  } else {
    for (const file of ['project.json', 'package.json']) {
      try {
        const parsed = JSON.parse(await readAdapterText(joinAnyPath(sourcePath, file))) as { name?: unknown; title?: unknown };
        const value = typeof parsed.title === 'string' ? parsed.title : parsed.name;
        if (typeof value === 'string' && value.trim()) { nameFromFile = value.trim(); break; }
      } catch { /* 下一个 */ }
    }
  }
  const title = String(
    input.title
    || nameFromFile
    || basenameAnyPath(sourcePath)
    || '导入的游戏',
  ).trim().slice(0, 120);
  const orientation = input.orientation || orientationFromFile || 'landscape';

  const collected: Array<{ relPath: string; buffer: Buffer }> = [];
  let totalBytes = 0;
  let skipped = 0;
  const walk = async (dir: string, relBase: string): Promise<void> => {
    const entries = fsp.listDirEntries
      ? await fsp.listDirEntries(dir)
      : (await fsp.readDir(dir)).map((name) => ({
          name,
          path: joinAnyPath(dir, name),
          isDir: false,
          isSymlink: false,
          size: 0,
        }));
    for (const entry of entries) {
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isSymlink) { skipped += 1; continue; }
      if (entry.isDir) {
        if (SKIP_DIRS.has(entry.name)) { skipped += 1; continue; }
        await walk(entry.path || joinAnyPath(dir, entry.name), rel);
        continue;
      }
      if (SKIP_FILE_RE.test(rel)) { skipped += 1; continue; }
      const full = entry.path || joinAnyPath(dir, entry.name);
      const st = (entry.size ?? 0) > 0 ? { size: entry.size ?? 0 } : await adapterFileStat(full);
      if (!st) continue;
      const fileSize = Number(st.size) || 0;
      if (fileSize > MAX_IMPORT_FILE_BYTES) {
        throw new GameStoreError('INVALID_INPUT', `工程内单文件超过 64MiB 上限：${rel}`);
      }
      totalBytes += fileSize;
      if (collected.length >= MAX_IMPORT_FILES) {
        throw new GameStoreError('INVALID_INPUT', `工程内文件数超过 ${MAX_IMPORT_FILES} 个上限`);
      }
      if (totalBytes > MAX_IMPORT_BYTES) {
        throw new GameStoreError('INVALID_INPUT', '工程总大小超过 256MiB 导入上限');
      }
      collected.push({ relPath: rel, buffer: Buffer.from(await readAdapterBase64(full), 'base64') });
    }
  };
  await walk(sourcePath, '');
  if (!collected.length) throw new GameStoreError('INVALID_INPUT', '工程目录没有可导入的文件');

  const runtime = engine === 'godot' ? 'external-godot' as const : 'external-cocos' as const;
  const manifest = createGameProject({
    title,
    runtime,
    engine,
    orientation,
    entry: engine === 'godot' ? 'main.tscn' : collected.find((item) => /assets[/\\].*\.scene$/i.test(item.relPath))?.relPath.replace(/\\/g, '/') || 'assets',
    userId: input.userId || 'guest',
  });
  try {
    const sourceFiles: WorkspaceFileInput[] = collected
      .filter((item) => item.relPath !== 'game.json')
      .map((item) => ({
        path: item.relPath,
        content: isLikelyText(item.buffer, item.relPath) ? item.buffer.toString('utf8') : item.buffer,
      }));
    const revisionManifest = normalizeGameManifest({ ...manifest, currentRevision: 1, updatedAt: manifest.createdAt });
    const files: WorkspaceFileInput[] = [
      { path: 'game.json', content: manifestJson(revisionManifest) },
      ...sourceFiles,
    ];
    const committed = writeProjectRevision({
      projectId: manifest.id,
      expectedRevision: 0,
      summary: `导入 ${engine === 'godot' ? 'Godot' : 'Cocos Creator'} 工程（${sourceFiles.length} 个文件）`,
      files,
      requestId: input.requestId || null,
      bulk: true,
    });
    return {
      project: getGameProject(manifest.id),
      revision: getGameRevision(manifest.id, committed.revision.revision),
      importedFiles: files.length,
      skippedEntries: skipped,
      engine,
      sourcePath,
    };
  } catch (error) {
    deleteProjectWorkspace(manifest.id);
    deleteGameProject(manifest.id);
    throw error;
  }
}
