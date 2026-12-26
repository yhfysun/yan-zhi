/**
 * Promote manually reviewed template images without spending image-generation quota.
 *
 * A passing legacy v1 image is copied to the v2 asset id with the same server URL.
 * The legacy row is preserved; the template API can then show the reviewed image
 * immediately while only failed or missing jobs remain in the generation queue.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');
const REVIEWED_PASSED_V1 = new Set([
  '20250926231951365459:floor2',
  '20260501052130796590:floor1',
  '20260514072847782084:floor1',
  '20251013222452962828:floor1',
]);

type GalleryRow = {
  id: string;
  projectId: string;
  projectTitle: string;
  floorId: string;
  floorLabel: string;
  src: string;
  model?: string;
  label: string;
};

function arg(name: string, fallback = ''): string {
  const prefix = `--${name}=`;
  const hit = process.argv.slice(2).find((item) => item.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

function envFile(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const raw = readFileSync(path.join(ROOT, '.env.local'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const match = /^([^#=]+)=(.*)$/.exec(line.trim());
      if (match) out[match[1].trim()] = match[2].trim();
    }
  } catch { /* 使用进程环境变量 */ }
  return out;
}

async function jsonRequest<T>(
  baseUrl: string,
  pathname: string,
  options: RequestInit = {},
  token = '',
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${baseUrl}${pathname}`, { ...options, headers });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`${options.method || 'GET'} ${pathname} 失败（${response.status}）：${body.slice(0, 600)}`);
  }
  return response.json() as Promise<T>;
}

async function getToken(baseUrl: string): Promise<string> {
  if (process.env.YZ_API_TOKEN?.trim()) return process.env.YZ_API_TOKEN.trim();
  const local = envFile();
  const username = process.env.YZ_ADMIN_USERNAME || local.YANZHI_DEV_USERNAME || '';
  const password = process.env.YZ_ADMIN_PASSWORD || local.YANZHI_DEV_PASSWORD || '';
  if (!username || !password) throw new Error('缺少管理员凭据');
  const result = await jsonRequest<{ token?: string }>(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  if (!result.token) throw new Error('登录成功但服务端未返回 token');
  return result.token;
}

function safeFilePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'template';
}

async function main(): Promise<void> {
  const baseUrl = arg('base', 'https://vigorduovex.xyz').replace(/\/+$/, '');
  const token = await getToken(baseUrl);
  const me = await jsonRequest<{ isSuperAdmin?: boolean }>(baseUrl, '/api/auth/me', {}, token);
  if (me.isSuperAdmin === false) throw new Error('当前账号不是超级管理员，无法登记模板资产');

  const report = {
    promoted: [] as Array<{ sourceKey: string; floorId: string; assetId: string; imageUrl: string }>,
    skipped: [] as string[],
    missingLegacy: [] as string[],
  };

  const grouped = new Map<string, string[]>();
  for (const key of REVIEWED_PASSED_V1) {
    const [sourceKey, floorId] = key.split(':');
    const list = grouped.get(sourceKey) || [];
    list.push(floorId);
    grouped.set(sourceKey, list);
  }

  for (const [sourceKey, floorIds] of grouped) {
    const projectId = `template:${sourceKey}`;
    const gallery = await jsonRequest<{ data?: GalleryRow[] }>(
      baseUrl,
      `/api/design/gallery?projectId=${encodeURIComponent(projectId)}`,
      {},
      token,
    );
    const rows = gallery.data || [];
    for (const floorId of floorIds) {
      const safeKey = safeFilePart(sourceKey);
      const v2Id = `template-asset-v2-${safeKey}-${floorId}`;
      if (rows.some((row) => row.id === v2Id)) {
        report.skipped.push(v2Id);
        continue;
      }
      const legacyId = `template-asset-${safeKey}-${floorId}`;
      const legacy = rows.find((row) => row.id === legacyId && row.src);
      if (!legacy) {
        report.missingLegacy.push(`${sourceKey}:${floorId}`);
        console.warn(`跳过 ${sourceKey} ${floorId}：找不到已复核的旧图 ${legacyId}`);
        continue;
      }
      const result = await jsonRequest<{ data?: { id?: string; canDelete?: boolean } }>(
        baseUrl,
        '/api/design/gallery',
        {
          method: 'POST',
          body: JSON.stringify({
            id: v2Id,
            assetSource: 'template',
            projectId,
            projectTitle: legacy.projectTitle || `本地模板 · ${sourceKey}`,
            revision: 0,
            floorId,
            floorLabel: legacy.floorLabel || floorId,
            drawingKey: `template:${sourceKey}:${floorId}`,
            label: legacy.label || `模板平面效果图 · ${floorId}`,
            url: legacy.src,
            model: legacy.model || 'nano-banana',
          }),
        },
        token,
      );
      if (result.data?.canDelete !== false) {
        throw new Error(`复核复用资产 ${v2Id} 未返回不可删除状态`);
      }
      report.promoted.push({
        sourceKey,
        floorId,
        assetId: result.data?.id || v2Id,
        imageUrl: legacy.src,
      });
      console.log(`复用已复核旧图：${sourceKey} ${floorId}`);
    }
  }

  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(`复用已复核模板资产失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
