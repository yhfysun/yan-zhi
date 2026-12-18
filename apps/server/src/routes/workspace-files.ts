// 本地（工作区/空间/产物）文件的**通用流式读取**端点。
//
// ★★★ 为什么必须有（2026-10-02 修「本地视频预览黑屏」）：
//   FilePreview 对视频/音频优先走 HTTP URL（blob: 媒体不支持 Range → 大码率视频黑屏），
//   但既有两条通道都只覆盖部分场景：
//     · /conversations/:id/file-stream —— 只认「登记进 conversation_file 的交付物」；
//     · /spaces/:id/resources/:dir/raw —— 只认 RESOURCE_DIR_NAMES 白名单目录、且只允许一层文件名。
//   用户在**工作区文件树**里点开任意嵌套目录（如 02-work/clip2/s_002.mp4）或未登记的
//   本地视频时，两条通道都拿不到 URL → 退回 Blob 兜底 → 高分辨率视频直接黑屏。
//
//   本端点按**绝对路径**流式读文件，允许范围用 path-guard 的「允许根」判：
//     全局工作目录 ∪ 用户的空间目录 ∪ 用户各会话的产物根/目录。
//   越界一律 403（防目录穿越/防读任意盘文件）；命中则 sendFile（原生 Range/206）。
//
// ★ 安全取向：只读（GET）、只允许 isFile、路径必须落在允许根内；
//   与 media 路由「单段文件名」的白名单口径相比，这里是**根级守卫**，
//   两者互补而不互代（媒体路由继续管它管得了的）。

import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { isAllowedPathForUser } from '../services/allowed-roots.js';
import { getPlatformAdapter } from '@yan-zhi/core';
import { currentDeviceExecution } from '../services/device-execution.js';
import { requestExecutionProfile } from '../services/request-provenance.js';
import { basenameAnyPath } from '../services/path-any.js';

const router = Router();
router.use(authMiddleware);

router.get('/file-stream', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const p = String(req.query.path || '').trim();
  if (!p || p.length > 1000) { res.status(400).json({ error: 'path 为必填项' }); return; }

  const executionProfile = requestExecutionProfile(req);
  const deviceFs = currentDeviceExecution()?.capabilities.filesystem === true;
  if (!deviceFs && !isAllowedPathForUser(userId, p, executionProfile)) {
    res.status(403).json({ error: '路径不在允许范围内' });
    return;
  }

  const fs = getPlatformAdapter().fs;
  let st: { size: number; mtimeMs: number; isDir: boolean } | null = null;
  try {
    st = fs.stat ? await fs.stat(p) : null;
    if (st?.isDir) { res.status(404).json({ error: '文件不存在' }); return; }
    if (!st && !(await fs.exists(p))) { res.status(404).json({ error: '文件不存在' }); return; }
  } catch {
    res.status(404).json({ error: '文件不存在' }); return;
  }
  const rangeHeader = String(req.headers.range || '').trim();
  const size = Number(st?.size) || 0;
  let start = 0;
  let end = Math.max(0, size - 1);
  let partial = false;
  if (rangeHeader && size > 0) {
    const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
    if (m) {
      partial = true;
      if (m[1] === '' && m[2] !== '') {
        const suffix = Math.max(1, Number(m[2]) || 0);
        start = Math.max(0, size - suffix);
        end = size - 1;
      } else {
        start = Math.max(0, Number(m[1]) || 0);
        end = m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2]) || start);
      }
      if (start >= size || end < start) {
        res.status(416).setHeader('Content-Range', `bytes */${size}`);
        res.end();
        return;
      }
      // 单次最多回传 16MB；播放器会继续发后续 Range。
      end = Math.min(end, start + 16 * 1024 * 1024 - 1);
    }
  }
  try {
    const range = fs.readFileRangeBase64
      ? await fs.readFileRangeBase64(p, start, end)
      : { base64: await fs.readFileBase64(p), size, mtimeMs: Number(st?.mtimeMs) || 0 };
    const buf = Buffer.from(range.base64 || '', 'base64');
    res.type(basenameAnyPath(p));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(buf.length));
    if (partial) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${start + buf.length - 1}/${range.size || size}`);
    }
    res.send(buf);
  } catch {
    res.status(404).json({ error: '文件不存在' });
  }
});

export default router;
