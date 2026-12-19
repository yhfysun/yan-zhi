import { Router, type Request, type Response } from 'express';
import path from 'node:path';
import { resolveArtifactDirFor } from '../services/artifact-dir.js';
import { adapterFileExists, streamAdapterFile } from '../services/platform-files.js';

const router = Router();

export function isSafeDramaImagePreviewPath(requested: string, root: string): boolean {
  const normalizedRoot = path.resolve(root);
  const normalizedFile = path.resolve(requested);
  return normalizedFile !== normalizedRoot
    && normalizedFile.startsWith(`${normalizedRoot}${path.sep}`)
    && normalizedFile.toLowerCase().endsWith('.png');
}

// GET /api/drama/image?path=...
// 多媒体工作室与剪辑模式共用；不依赖 clip-mode 插件是否启用。
// 只放行图片派生目录内的 PNG，避免把任意本机路径暴露成浏览器可读 URL。
router.get('/image', async (req: Request, res: Response) => {
  const requested = String(req.query.path || '').trim();
  if (!requested || requested.length > 1000) return res.status(400).json({ error: 'path 非法' });
  const root = path.join(
    resolveArtifactDirFor({ category: 'intermediate' }).dir,
    'drama-image-derivations',
  );
  const normalizedFile = path.resolve(requested);
  if (!isSafeDramaImagePreviewPath(requested, root)) {
    return res.status(403).json({ error: '只能预览多媒体工作室图片派生目录内的文件' });
  }
  if (!(await adapterFileExists(normalizedFile))) {
    return res.status(404).json({ error: '派生图不存在' });
  }
  await streamAdapterFile(req, res, normalizedFile, {
    contentType: 'image/png',
    cacheControl: 'private, max-age=60',
  });
});

export default router;
