// PDF 高保真预览通道：把 PDF 栅格化为 PNG（PyMuPDF），作为纯文本提取（unpdf）的升级渲染。
// 仅在服务端调用 Python 桥（桌面/服务端自带打包 Python；浏览器端经此 HTTP 接口复用）。
// 当打包 Python 不可用或缺少 PyMuPDF 时返回 501，前端自动降级为文本预览。
import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { runPythonScript, getPythonScript } from '@yan-zhi/core';
import {
  cleanupTempWorkDir,
  makeTempWorkDir,
  mkdirAdapter,
  readAdapterBase64,
  writeAdapterBase64,
} from '../services/platform-files.js';
import { joinAnyPath } from '../services/path-any.js';

const router = Router();
router.use(authMiddleware);

// POST /api/preview/pdf  body: { b64: string, dpi?: number }
// 返回: { data: { images: string[] (base64 PNG), count: number } } 或 { error }
router.post('/pdf', async (req: Request, res: Response) => {
  const { b64, dpi } = (req.body || {}) as { b64?: string; dpi?: number };
  if (!b64) {
    res.status(400).json({ error: 'b64 为必填项' });
    return;
  }
  const script = getPythonScript('pdf_preview/pdf2img.py');
  if (!script) {
    res.status(501).json({ error: 'PDF 高保真渲染不可用（缺少 pdf2img.py 脚本）' });
    return;
  }
  let workDir = '';
  try {
    workDir = await makeTempWorkDir('pdf-preview');
    const outDir = joinAnyPath(workDir, 'out');
    const pdfPath = joinAnyPath(workDir, 'input.pdf');
    await mkdirAdapter(outDir);
    await writeAdapterBase64(pdfPath, b64);

    const r = await runPythonScript(script, [
      '--pdf', pdfPath,
      '--out-dir', outDir,
      '--dpi', String(Math.min(Math.max(dpi || 110, 40), 200)),
      '--max-pages', '30',
    ], { timeout: 120000, cwd: workDir });

    if (r.exitCode !== 0) {
      const msg = (r.stderr || r.stdout || '').slice(0, 500);
      res.status(501).json({ error: `PDF 渲染失败: ${msg}` });
      return;
    }
    const parsed = JSON.parse(r.stdout.trim().split('\n').pop() || '{}') as { count?: number; pages?: string[] };
    const pages = (parsed.pages || []).slice(0, 30);
    const images = await Promise.all(pages.map((p) => readAdapterBase64(p)));
    res.json({ data: { images, count: images.length } });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(501).json({ error: `PDF 渲染异常: ${msg}` });
  } finally {
    await cleanupTempWorkDir(workDir);
  }
});

// POST /api/preview/xls-styled  body: { b64: string }
// 旧版 .xls 带样式预览：xlrd(formatting_info) 读取字体/颜色/填充/对齐/合并/列宽（脚本随包分发）。
// 返回: { data: ExcelStyledBook 形状 }；xlrd 不可用或解析失败时 501，前端降级为 SheetJS 无样式转换。
router.post('/xls-styled', async (req: Request, res: Response) => {
  const { b64 } = (req.body || {}) as { b64?: string };
  if (!b64) {
    res.status(400).json({ error: 'b64 为必填项' });
    return;
  }
  const script = getPythonScript('excel_preview/xls2styled.py');
  if (!script) {
    res.status(501).json({ error: 'xls 样式预览不可用（缺少 xls2styled.py 脚本）' });
    return;
  }
  let workDir = '';
  try {
    workDir = await makeTempWorkDir('xls-preview');
    const xlsPath = joinAnyPath(workDir, 'input.xls');
    await writeAdapterBase64(xlsPath, b64);
    const r = await runPythonScript(script, ['--xls', xlsPath], { timeout: 60000, cwd: workDir });
    if (r.exitCode !== 0) {
      const msg = (r.stderr || r.stdout || '').slice(0, 500);
      res.status(501).json({ error: `xls 样式解析失败: ${msg}` });
      return;
    }
    const parsed = JSON.parse(r.stdout.trim().split('\n').pop() || '{}') as { sheets?: unknown[] };
    if (!parsed.sheets?.length) {
      res.status(501).json({ error: 'xls 样式解析结果为空' });
      return;
    }
    res.json({ data: parsed });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(501).json({ error: `xls 样式解析异常: ${msg}` });
  } finally {
    await cleanupTempWorkDir(workDir);
  }
});

export default router;
