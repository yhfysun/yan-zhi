#!/usr/bin/env node
/**
 * 智造设计 · Poly Haven CC0 素材同步器。
 *
 * 只下载 scripts/design-assets.config.json 白名单中的 1K 资产。
 * 产物：
 * - apps/web/public/design-studio/ 下的 gltf/bin/textures/hdri/previews
 * - apps/web/public/design-studio/asset-manifest.json
 *
 * 下载前不信任本地文件：已有文件会校验 API 给出的 md5，不匹配才重下。
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');
const PUBLIC_ROOT = path.join(ROOT, 'apps', 'web', 'public', 'design-studio');
const CONFIG_PATH = path.join(SCRIPT_DIR, 'design-assets.config.json');
const API = 'https://api.polyhaven.com';
const USER_AGENT = 'yan-zhi-design-asset-sync/1.0';

function log(message) {
  console.log(`[design-assets] ${message}`);
}

async function fetchWithRetry(url, options = {}, attempts = 4) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...options,
        headers: {
          'user-agent': USER_AGENT,
          ...(options.headers || {}),
        },
      });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 600));
      }
    }
  }
  throw new Error(`请求失败：${url} · ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

async function fetchJson(url) {
  const response = await fetchWithRetry(url);
  return response.json();
}

async function md5(buffer) {
  return createHash('md5').update(buffer).digest('hex');
}

async function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function fileExists(filePath) {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

async function downloadFile(url, destination, expectedMd5 = '') {
  const absolute = path.join(PUBLIC_ROOT, destination);
  if (await fileExists(absolute)) {
    const existing = await readFile(absolute);
    if (!expectedMd5 || await md5(existing) === expectedMd5) {
      return { bytes: existing.length, sha256: await sha256(existing), skipped: true };
    }
  }
  const response = await fetchWithRetry(url);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (expectedMd5) {
    const actual = await md5(buffer);
    if (actual !== expectedMd5) {
      throw new Error(`md5 校验失败：${destination} 期望 ${expectedMd5}，实际 ${actual}`);
    }
  }
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, buffer);
  return { bytes: buffer.length, sha256: await sha256(buffer), skipped: false };
}

async function downloadThumbnail(assetId, destination) {
  const url = `https://cdn.polyhaven.com/asset_img/thumbs/${encodeURIComponent(assetId)}.png?width=384&height=384&format=webp`;
  try {
    return await downloadFile(url, destination);
  } catch (error) {
    log(`缩略图跳过 ${assetId}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function relativePath(...parts) {
  return parts.join('/').replace(/\\/g, '/');
}

function assetLicenseRecord(site, url, author) {
  return {
    site,
    url,
    author,
    license: 'CC0 1.0',
  };
}

async function syncModel(id, resolution) {
  const [info, files] = await Promise.all([
    fetchJson(`${API}/info/${encodeURIComponent(id)}`),
    fetchJson(`${API}/files/${encodeURIComponent(id)}`),
  ]);
  const bundle = files?.gltf?.[resolution]?.gltf;
  if (!bundle?.url) throw new Error(`模型 ${id} 缺少 gltf/${resolution}`);
  const baseDir = path.posix.join('models', 'polyhaven', id);
  const gltfName = path.posix.basename(new URL(bundle.url).pathname);
  const records = [];
  const main = await downloadFile(bundle.url, path.posix.join(baseDir, gltfName), bundle.md5 || '');
  records.push({
    path: path.posix.join(baseDir, gltfName),
    variant: 'realtime',
    bytes: main.bytes,
    sha256: main.sha256,
  });
  for (const [includePath, meta] of Object.entries(bundle.include || {})) {
    const target = path.posix.join(baseDir, includePath.replace(/\\/g, '/'));
    const downloaded = await downloadFile(meta.url, target, meta.md5 || '');
    records.push({
      path: target,
      variant: 'realtime',
      bytes: downloaded.bytes,
      sha256: downloaded.sha256,
    });
  }
  const thumbPath = path.posix.join('previews', 'models', `${id}.webp`);
  const thumbnail = await downloadThumbnail(id, thumbPath);
  return {
    id: `model:polyhaven:${id}`,
    kind: 'model',
    pack: 'core',
    name: info.name || id,
    category: Array.isArray(info.categories) ? info.categories : [],
    tags: Array.isArray(info.tags) ? info.tags.slice(0, 16) : [],
    description: info.description || '',
    source: assetLicenseRecord('Poly Haven', `https://polyhaven.com/a/${id}`, Object.keys(info.authors || {}).join(', ')),
    dimensionsMm: Array.isArray(info.dimensions) ? info.dimensions.map((value) => Math.round(Number(value) || 0)) : undefined,
    polycount: Number(info.polycount) || 0,
    files: records,
    thumbnail: thumbnail ? { path: thumbPath, bytes: thumbnail.bytes, sha256: thumbnail.sha256 } : undefined,
  };
}

async function syncMaterial(id, resolution) {
  const [info, files] = await Promise.all([
    fetchJson(`${API}/info/${encodeURIComponent(id)}`),
    fetchJson(`${API}/files/${encodeURIComponent(id)}`),
  ]);
  const maps = {
    diffuse: files?.Diffuse?.[resolution]?.jpg,
    normal: files?.nor_gl?.[resolution]?.jpg,
    arm: files?.arm?.[resolution]?.jpg,
  };
  if (!maps.diffuse?.url || !maps.normal?.url) {
    throw new Error(`材质 ${id} 缺少 diffuse/nor_gl/${resolution}`);
  }
  const baseDir = path.posix.join('textures', id);
  const records = [];
  for (const [slot, meta] of Object.entries(maps)) {
    if (!meta?.url) continue;
    const fileName = path.posix.basename(new URL(meta.url).pathname);
    const target = path.posix.join(baseDir, fileName);
    const downloaded = await downloadFile(meta.url, target, meta.md5 || '');
    records.push({
      path: target,
      variant: `pbr:${slot}`,
      bytes: downloaded.bytes,
      sha256: downloaded.sha256,
    });
  }
  const thumbPath = path.posix.join('previews', 'materials', `${id}.webp`);
  const thumbnail = await downloadThumbnail(id, thumbPath);
  return {
    id: `material:polyhaven:${id}`,
    kind: 'material',
    pack: 'core',
    name: info.name || id,
    category: Array.isArray(info.categories) ? info.categories : [],
    tags: Array.isArray(info.tags) ? info.tags.slice(0, 16) : [],
    description: info.description || '',
    source: assetLicenseRecord('Poly Haven', `https://polyhaven.com/a/${id}`, Object.keys(info.authors || {}).join(', ')),
    files: records,
    thumbnail: thumbnail ? { path: thumbPath, bytes: thumbnail.bytes, sha256: thumbnail.sha256 } : undefined,
  };
}

async function syncHdri(id, resolution) {
  const [info, files] = await Promise.all([
    fetchJson(`${API}/info/${encodeURIComponent(id)}`),
    fetchJson(`${API}/files/${encodeURIComponent(id)}`),
  ]);
  const map = files?.hdri?.[resolution]?.hdr;
  if (!map?.url) throw new Error(`HDRI ${id} 缺少 hdr/${resolution}`);
  const target = path.posix.join('hdri', `${id}_${resolution}.hdr`);
  const downloaded = await downloadFile(map.url, target, map.md5 || '');
  const thumbPath = path.posix.join('previews', 'hdri', `${id}.webp`);
  const thumbnail = await downloadThumbnail(id, thumbPath);
  return {
    id: `hdri:polyhaven:${id}`,
    kind: 'hdri',
    pack: 'core',
    name: info.name || id,
    category: Array.isArray(info.categories) ? info.categories : [],
    tags: Array.isArray(info.tags) ? info.tags.slice(0, 16) : [],
    description: info.description || '',
    source: assetLicenseRecord('Poly Haven', `https://polyhaven.com/a/${id}`, Object.keys(info.authors || {}).join(', ')),
    files: [{ path: target, variant: 'realtime', bytes: downloaded.bytes, sha256: downloaded.sha256 }],
    thumbnail: thumbnail ? { path: thumbPath, bytes: thumbnail.bytes, sha256: thumbnail.sha256 } : undefined,
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function main() {
  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const resolution = config.resolution || '1k';
  log(`开始同步 ${resolution} CC0 素材到 ${PUBLIC_ROOT}`);
  const jobs = [
    ...config.polyhaven.models.map((id) => ({ kind: 'model', id })),
    ...config.polyhaven.materials.map((id) => ({ kind: 'material', id })),
    ...config.polyhaven.hdris.map((id) => ({ kind: 'hdri', id })),
  ];
  let done = 0;
  const synced = await mapLimit(jobs, 4, async (job) => {
    try {
      let asset;
      if (job.kind === 'model') asset = await syncModel(job.id, resolution);
      else if (job.kind === 'material') asset = await syncMaterial(job.id, resolution);
      else asset = await syncHdri(job.id, resolution);
      done += 1;
      log(`${done}/${jobs.length} ${job.kind} ${job.id}`);
      return asset;
    } catch (error) {
      log(`跳过 ${job.kind} ${job.id}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  });
  const assets = synced.filter(Boolean);

  for (const item of config.khronos || []) {
    const absolute = path.join(PUBLIC_ROOT, item.file);
    if (!await fileExists(absolute)) {
      log(`跳过缺失的 Khronos 资产 ${item.file}`);
      continue;
    }
    const buffer = await readFile(absolute);
    assets.push({
      id: `model:khronos:${item.id}`,
      kind: 'model',
      pack: 'core',
      name: item.name,
      category: ['furniture', 'seating'],
      tags: ['sample', 'pbr'],
      description: 'Khronos glTF sample model.',
      source: {
        site: 'Khronos glTF Sample Assets',
        url: item.sourceUrl,
        author: 'Khronos glTF Sample Assets contributors',
        license: item.license,
      },
      files: [{
        path: item.file,
        variant: 'realtime',
        bytes: buffer.length,
        sha256: await sha256(buffer),
      }],
    });
  }

  const totals = {
    models: assets.filter((asset) => asset.kind === 'model').length,
    materials: assets.filter((asset) => asset.kind === 'material').length,
    hdris: assets.filter((asset) => asset.kind === 'hdri').length,
    files: assets.reduce((sum, asset) => sum + asset.files.length, 0),
    bytes: assets.reduce((sum, asset) => sum + asset.files.reduce((fileSum, file) => fileSum + file.bytes, 0), 0),
  };
  const manifest = {
    schema: 'yanzhi.design.asset-manifest.v1',
    generatedAt: new Date().toISOString(),
    resolution,
    packs: [
      { id: 'core', name: '空间设计基础包', required: true },
    ],
    totals,
    assets,
  };
  await writeFile(
    path.join(PUBLIC_ROOT, 'asset-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8',
  );
  log(`完成：${totals.models} 模型 / ${totals.materials} 材质 / ${totals.hdris} HDRI / ${(totals.bytes / 1024 / 1024).toFixed(1)} MB`);
}

main().catch((error) => {
  console.error(`[design-assets] 同步失败：${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
});
