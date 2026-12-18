import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';
import { resolveArtifactRoot } from './artifact-dir.js';
import { createLogger } from './logger.js';
import { fetchOutbound, readResponseBytesLimited } from './outbound-url.js';

const logger = createLogger('drama-asset-library');

// 真实资产网络（Poly Haven · CC0）：
// - 目录代理 api.polyhaven.com（服务端缓存，避免每台客户端都打一遍 API）
// - 模型下载：Poly Haven 只提供多文件 .gltf（.bin + 贴图分离），本服务负责
//   下载全套文件并用 gltf-transform 打包成**单文件 GLB**，前端即可走
//   importDrama3dFile → 自定义道具/场景模型 的现成链路。
// 打包结果按 slug+分辨率全局缓存（CC0 资产与用户无关）。

const POLYHAVEN_API = 'https://api.polyhaven.com';
const CATALOG_TTL_MS = 10 * 60 * 1000;
const MAX_MODEL_BYTES = 200 * 1024 * 1024;
const ALLOWED_RESOLUTIONS = new Set(['1k', '2k']);

interface PolyhavenAssetEntry {
  name?: string;
  categories?: string[];
  tags?: string[];
  thumbnail_url?: string;
}

export interface PolyhavenModelSummary {
  id: string;
  name: string;
  categories: string[];
  tags: string[];
  thumbnailUrl: string;
}

let catalogCache: { at: number; assets: Map<string, PolyhavenAssetEntry> } | null = null;
const inflightPacks = new Map<string, Promise<string>>();

function io(): NodeIO {
  const created = new NodeIO().registerExtensions(KHRONOS_EXTENSIONS);
  return created;
}

async function fetchJson<T>(url: string, timeoutMs = 20000): Promise<T> {
  const response = await fetchOutbound(
    url,
    { signal: AbortSignal.timeout(timeoutMs) },
    { label: 'Poly Haven 地址' },
  );
  if (!response.ok) throw new Error(`Poly Haven 接口请求失败（HTTP ${response.status}）`);
  return JSON.parse((await readResponseBytesLimited(response, 8 * 1024 * 1024)).toString('utf8')) as T;
}

async function loadCatalog(): Promise<Map<string, PolyhavenAssetEntry>> {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.assets;
  const raw = await fetchJson<Record<string, PolyhavenAssetEntry>>(`${POLYHAVEN_API}/assets?type=models`);
  const assets = new Map<string, PolyhavenAssetEntry>();
  for (const [slug, entry] of Object.entries(raw || {})) {
    if (!entry || typeof entry !== 'object') continue;
    assets.set(slug, entry);
  }
  catalogCache = { at: Date.now(), assets };
  return assets;
}

export async function listPolyhavenModels(query: string, category: string): Promise<PolyhavenModelSummary[]> {
  const assets = await loadCatalog();
  const keyword = query.trim().toLowerCase();
  const wanted = category.trim().toLowerCase();
  const list: PolyhavenModelSummary[] = [];
  for (const [slug, entry] of assets) {
    const categories = (entry.categories || []).map((item) => String(item).toLowerCase());
    if (wanted && !categories.some((item) => item.includes(wanted))) continue;
    if (keyword) {
      const haystack = `${slug} ${entry.name || ''} ${(entry.tags || []).join(' ')}`.toLowerCase();
      if (!haystack.includes(keyword)) continue;
    }
    list.push({
      id: slug,
      name: entry.name || slug,
      categories: entry.categories || [],
      tags: (entry.tags || []).slice(0, 8),
      thumbnailUrl: entry.thumbnail_url || '',
    });
  }
  list.sort((a, b) => a.id.localeCompare(b.id));
  return list.slice(0, 120);
}

function libraryCacheDir(): string {
  const dir = path.join(resolveArtifactRoot(), '.yan-zhi', 'asset-library');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function cachedGlbPath(slug: string, resolution: string): string {
  const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(libraryCacheDir(), `${safeSlug}-${resolution}.glb`);
}

async function downloadFile(url: string, target: string): Promise<void> {
  const response = await fetchOutbound(
    url,
    { signal: AbortSignal.timeout(120000) },
    { label: 'Poly Haven 资产地址' },
  );
  if (!response.ok) throw new Error(`资产文件下载失败（HTTP ${response.status}）`);
  const buffer = await readResponseBytesLimited(response, MAX_MODEL_BYTES);
  if (!buffer.length) throw new Error('资产文件为空');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
}

interface PolyhavenFilesManifest {
  // Poly Haven 清单是三层结构：files → gltf → 分辨率 → { url, size, include }
  gltf?: Record<string, { gltf?: { url?: string; size?: number; include?: Record<string, { url?: string }> } }>;
}

/**
 * 下载 Poly Haven 多文件 .gltf 并打包为单文件 GLB。
 * 返回缓存文件路径；同 slug+resolution 并发请求共享同一次打包。
 */
export async function ensurePolyhavenModelGlb(slug: string, resolution: string): Promise<string> {
  const res = ALLOWED_RESOLUTIONS.has(resolution) ? resolution : '1k';
  const target = cachedGlbPath(slug, res);
  if (fs.existsSync(target) && fs.statSync(target).size > 0) return target;

  const inflightKey = `${slug}:${res}`;
  const existing = inflightPacks.get(inflightKey);
  if (existing) return existing;

  const task = (async (): Promise<string> => {
    const manifest = await fetchJson<PolyhavenFilesManifest>(
      `${POLYHAVEN_API}/files/${encodeURIComponent(slug)}`,
      30000,
    );
    const entry = manifest.gltf?.[res]?.gltf;
    if (!entry?.url) throw new Error('该资产没有可用的 glTF 下载');
    if (Number(entry.size || 0) > MAX_MODEL_BYTES) throw new Error('资产体积超过 200MB，拒绝下载');

    const workDir = path.join(libraryCacheDir(), `_work-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    try {
      const gltfPath = path.join(workDir, 'model.gltf');
      await downloadFile(entry.url, gltfPath);
      // .bin 与贴图按 include 清单落盘，保持相对路径结构供 glTFLoader/NodeIO 解析。
      for (const [relativePath, file] of Object.entries(entry.include || {})) {
        if (!file?.url) continue;
        const safeRelative = relativePath.replace(/\\/g, '/').replace(/\.\./g, '');
        await downloadFile(file.url, path.join(workDir, safeRelative));
      }
      const document = await io().read(gltfPath);
      await io().write(target, document);
      logger.info(`Poly Haven 资产打包完成：${slug}（${res}）`);
      return target;
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  })();

  inflightPacks.set(inflightKey, task);
  try {
    return await task;
  } catch (error) {
    // 失败时清掉可能的半成品缓存文件，下次请求重打包。
    try { fs.rmSync(target, { force: true }); } catch { /* 忽略清理失败 */ }
    throw error;
  } finally {
    inflightPacks.delete(inflightKey);
  }
}

export function readPolyhavenModelGlb(slug: string, resolution: string): { file: string; size: number } | null {
  const res = ALLOWED_RESOLUTIONS.has(resolution) ? resolution : '1k';
  const file = cachedGlbPath(slug, res);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  const size = fs.statSync(file).size;
  if (size <= 0) return null;
  return { file, size };
}
