// 办公三件套（docx / xlsx / pptx）统一文件接口（2026-11-02，P2）。
//
// 为什么放在服务端：生成/解析都依赖 Python 的 python-docx / openpyxl / python-pptx
// （已预烤进随包解释器）。AI 与人工操作共用这一套接口 —— AI 只是在更上层发起同样的请求。
//
// 安全：所有路径必须落在「本用户允许的根」内（allowed-roots 与 workspace/file-stream 同源），
//      新建文件名做字符清洗，不允许带路径分隔符。
//
// 端点：
//   POST /api/office/create  { dir, name, kind: 'doc'|'sheet'|'slides' } → { data: { path } }
//   GET  /api/office/content?path=...                                   → { data: 结构化内容 }
//   GET  /api/office/export?path=...                                    → 文件流（下载）
import { Router, Request, Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { authMiddleware } from '../auth.js';
import {
  copyWorkspaceOfficeTemplateFile,
  getBuiltinOfficeTemplate,
  getBuiltinOfficeTemplates,
  getPlatformAdapter,
  getPythonScript,
  listWorkspaceOfficeTemplates,
  renderBuiltinOfficeTemplateFile,
  runPythonScript,
} from '@yan-zhi/core';
import {
  OFFICE_TEMPLATE_KIND_EXT,
  normalizeOfficeTemplateValues,
  toPublicOfficeTemplate,
  type OfficeTemplateKind,
} from '@yan-zhi/shared';
import { isAllowedPathForUser } from '../services/allowed-roots.js';
import { serverState } from '../state.js';
import { dataDir } from '../db.js';
import { currentDeviceExecution } from '../services/device-execution.js';
import {
  basenameAnyPath,
  extnameAnyPath,
  joinAnyPath,
} from '../services/path-any.js';

const router = Router();
router.use(authMiddleware);

const KIND_EXT = { doc: '.docx', sheet: '.xlsx', slides: '.pptx' } as const;
type OfficeKind = keyof typeof KIND_EXT;
const READABLE_EXT = new Set(['.docx', '.xlsx', '.xlsm', '.pptx']);

function isOfficeKind(v: unknown): v is OfficeKind {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(KIND_EXT, v);
}

/** 文件名清洗：去掉路径分隔符与 Windows 非法字符，避免穿越与创建失败 */
function safeBaseName(raw: string): string {
  return String(raw || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
}

function lastJsonLine(stdout: string): any {
  const line = (stdout || '').trim().split('\n').filter(Boolean).pop() || '{}';
  return JSON.parse(line);
}

function deviceFs() {
  return getPlatformAdapter().fs;
}

function inDeviceFilesystem(): boolean {
  return currentDeviceExecution()?.capabilities.filesystem === true;
}

function allowedOfficePath(userId: string, filePath: string): boolean {
  if (inDeviceFilesystem()) return true; // 壳端 runtime 再按 workspaceRoots 做 realpath 校验
  return isAllowedPathForUser(userId, filePath);
}

function officeWorkspaceDir(): string {
  return currentDeviceExecution()?.workspaceDir || serverState.workspaceDir || '';
}

async function isExistingDirectory(dir: string): Promise<boolean> {
  try {
    const st = deviceFs().stat ? await deviceFs().stat?.(dir) : null;
    if (st) return !!st.isDir;
    return await deviceFs().readDir(dir).then(() => true).catch(() => false);
  } catch {
    return false;
  }
}

/** 同名时生成「名称 (2).ext」而不覆盖既有文件 */
async function availablePath(dir: string, base: string, ext: string): Promise<string> {
  let candidate = joinAnyPath(dir, base + ext);
  let n = 2;
  while (await deviceFs().exists(candidate).catch(() => false) && n < 100) {
    candidate = joinAnyPath(dir, `${base} (${n})${ext}`);
    n += 1;
  }
  return candidate;
}

/** 模板目录：<工作区>/.office-templates —— 按 kind 找 default.<ext> / <kind>.<ext> 或用户指定名 */
async function resolveTemplate(kind: OfficeKind, requested: string): Promise<string | null> {
  const ws = officeWorkspaceDir().trim();
  if (!ws) return null;
  const dir = joinAnyPath(ws, '.office-templates');
  if (!(await deviceFs().exists(dir).catch(() => false))) return null;
  const ext = KIND_EXT[kind];
  const candidates: string[] = [];
  if (requested) {
    const b = safeBaseName(requested);
    if (b) candidates.push(joinAnyPath(dir, /\.[a-z0-9]+$/i.test(b) ? b : b + ext));
  }
  candidates.push(joinAnyPath(dir, `default${ext}`));
  candidates.push(joinAnyPath(dir, `${kind}${ext}`));
  for (const c of candidates) {
    try {
      const st = await deviceFs().stat?.(c);
      if (st && !st.isDir) return c;
      if (!deviceFs().stat && await deviceFs().exists(c)) return c;
    } catch { /* ignore */ }
  }
  return null;
}

router.post('/create', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { dir, name, kind } = (req.body || {}) as { dir?: string; name?: string; kind?: string };
  if (!dir || !isOfficeKind(kind)) { res.status(400).json({ error: 'dir 与 kind（doc/sheet/slides）为必填项' }); return; }
  if (!allowedOfficePath(userId, dir)) { res.status(403).json({ error: '目录不在允许范围内' }); return; }
  let isDir = false;
  try { isDir = !!(await deviceFs().stat?.(dir))?.isDir; if (!deviceFs().stat) isDir = await deviceFs().readDir(dir).then(() => true).catch(() => false); } catch { isDir = false; }
  if (!isDir) { res.status(404).json({ error: '目录不存在' }); return; }

  const base = safeBaseName(name || '未命名');
  if (!base) { res.status(400).json({ error: '名称无效' }); return; }
  const ext = KIND_EXT[kind];
  const out = await availablePath(dir, base, ext);
  if (!allowedOfficePath(userId, out)) { res.status(403).json({ error: '目标路径不在允许范围内' }); return; }

  // 模板优先：<工作区>/.office-templates 里有对应模板就复制，否则回落空白文档
  const requested = typeof req.body?.template === 'string' ? req.body.template : '';
  const templatePath = await resolveTemplate(kind, requested);
  if (templatePath) {
    try {
      if (deviceFs().copy) await deviceFs().copy!(templatePath, out);
      else {
        const data = await deviceFs().readFileBase64(templatePath);
        await deviceFs().writeFileBase64(out, data);
      }
      res.json({ data: { path: out, name: basenameAnyPath(out), template: basenameAnyPath(templatePath) } });
      return;
    } catch { /* 模板复制失败 → 继续走空白文档 */ }
  }

  const script = getPythonScript('office/office_docs.py');
  if (!script) { res.status(501).json({ error: '办公文档脚本缺失（office/office_docs.py）' }); return; }

  try {
    const r = await runPythonScript(script, ['create', '--kind', kind, '--path', out, '--title', base], {
      timeout: 60000,
      cwd: officeWorkspaceDir() || dir,
    });
    if (r.exitCode !== 0) {
      const msg = (r.stderr || r.stdout || '').slice(0, 500);
      res.status(500).json({ error: `创建失败：${msg}` }); return;
    }
    res.json({ data: { path: out, name: basenameAnyPath(out) } });
  } catch (e: unknown) {
    res.status(500).json({ error: `创建异常：${e instanceof Error ? e.message : String(e)}` });
  }
});

// GET /api/office/templates?kind=doc|sheet|slides&category=...&q=...
// 工作台模板中心和 AI 工具共用同一批内置模板与工作区模板。
router.get('/templates', async (req: Request, res: Response) => {
  try {
    const workspaceDir = officeWorkspaceDir().trim();
    const builtins = getBuiltinOfficeTemplates().map((template) => toPublicOfficeTemplate(template));
    const workspaceTemplates = workspaceDir
      ? (await listWorkspaceOfficeTemplates(deviceFs(), workspaceDir)).map((template) => toPublicOfficeTemplate(template))
      : [];
    const kind = String(req.query.kind || '').trim();
    const category = String(req.query.category || '').trim().toLowerCase();
    const q = String(req.query.q || '').trim().toLowerCase();
    const items = [...builtins, ...workspaceTemplates].filter((item) => {
      if (kind && item.kind !== kind) return false;
      if (category && item.category.toLowerCase() !== category) return false;
      if (q) {
        const haystack = [item.name, item.category, item.summary, ...item.tags].join('\n').toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
    const categories = [...new Set([...builtins, ...workspaceTemplates].map((item) => item.category))];
    res.json({ data: { items, categories, total: items.length } });
  } catch (e: unknown) {
    res.status(500).json({ error: `读取模板失败：${e instanceof Error ? e.message : String(e)}` });
  }
});

// POST /api/office/templates/render
// { templateId, dir, name, values } → 按模板生成真实 Office 文件到工作区
router.post('/templates/render', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const templateId = String(req.body?.templateId || '').trim();
  const dir = String(req.body?.dir || '').trim();
  const rawName = String(req.body?.name || '').trim();
  if (!templateId || !dir) {
    res.status(400).json({ error: 'templateId 与 dir 为必填项' });
    return;
  }
  if (!allowedOfficePath(userId, dir)) {
    res.status(403).json({ error: '目录不在允许范围内' });
    return;
  }
  if (!(await isExistingDirectory(dir))) {
    res.status(404).json({ error: '目录不存在' });
    return;
  }

  try {
    const workspaceDir = officeWorkspaceDir().trim();
    const builtin = getBuiltinOfficeTemplate(templateId);
    let kind: OfficeTemplateKind | null = null;
    let templateName = '';
    let workspaceTemplatePath = '';
    let source: 'builtin' | 'workspace' = 'builtin';

    if (builtin) {
      kind = builtin.kind;
      templateName = builtin.name;
    } else {
      const workspaceTemplates = workspaceDir
        ? await listWorkspaceOfficeTemplates(deviceFs(), workspaceDir)
        : [];
      const found = workspaceTemplates.find((item) => item.id === templateId);
      if (!found) {
        res.status(404).json({ error: '模板不存在或已被移除' });
        return;
      }
      kind = found.kind;
      templateName = found.name;
      workspaceTemplatePath = found.filePath;
      source = 'workspace';
    }

    if (!kind) {
      res.status(404).json({ error: '模板不存在或类型无效' });
      return;
    }
    const base = safeBaseName(rawName || templateName || '未命名');
    if (!base) {
      res.status(400).json({ error: '名称无效' });
      return;
    }
    const ext = OFFICE_TEMPLATE_KIND_EXT[kind];
    const out = await availablePath(dir, base, ext);
    if (!allowedOfficePath(userId, out)) {
      res.status(403).json({ error: '目标路径不在允许范围内' });
      return;
    }

    if (builtin) {
      const normalized = normalizeOfficeTemplateValues(builtin, req.body?.values);
      if (normalized.errors.length) {
        res.status(400).json({ error: normalized.errors.join('；') });
        return;
      }
      const result = await renderBuiltinOfficeTemplateFile(
        builtin,
        normalized.values,
        out,
        workspaceDir || dir,
      );
      res.json({
        data: {
          path: result.path,
          name: basenameAnyPath(result.path),
          template: { id: builtin.id, name: builtin.name, kind: builtin.kind, source },
          verification: result.verification,
        },
      });
      return;
    }

    await copyWorkspaceOfficeTemplateFile(workspaceTemplatePath, out);
    res.json({
      data: {
        path: out,
        name: basenameAnyPath(out),
        template: { id: templateId, name: templateName, kind, source },
      },
    });
  } catch (e: unknown) {
    res.status(500).json({ error: `模板生成失败：${e instanceof Error ? e.message : String(e)}` });
  }
});

router.get('/content', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const p = String(req.query.path || '').trim();
  if (!p || p.length > 1000) { res.status(400).json({ error: 'path 为必填项' }); return; }
  if (!allowedOfficePath(userId, p)) { res.status(403).json({ error: '路径不在允许范围内' }); return; }
  const ext = extnameAnyPath(p).toLowerCase();
  if (!READABLE_EXT.has(ext)) { res.status(400).json({ error: `不支持的格式：${ext || '未知'}` }); return; }
  try {
    if ((await deviceFs().stat?.(p))?.isDir) { res.status(404).json({ error: '文件不存在' }); return; }
    if (!deviceFs().stat && !(await deviceFs().exists(p))) { res.status(404).json({ error: '文件不存在' }); return; }
  } catch {
    res.status(404).json({ error: '文件不存在' }); return;
  }

  const script = getPythonScript('office/office_docs.py');
  if (!script) { res.status(501).json({ error: '办公文档脚本缺失（office/office_docs.py）' }); return; }
  try {
    const r = await runPythonScript(script, ['read', '--path', p], {
      timeout: 60000,
      cwd: officeWorkspaceDir() || undefined,
    });
    if (r.exitCode !== 0) {
      const msg = (r.stderr || r.stdout || '').slice(0, 500);
      res.status(500).json({ error: `解析失败：${msg}` }); return;
    }
    const parsed = lastJsonLine(r.stdout);
    if (parsed?.ok === false) { res.status(500).json({ error: parsed.error || '解析失败' }); return; }
    res.json({ data: parsed.data });
  } catch (e: unknown) {
    res.status(500).json({ error: `解析异常：${e instanceof Error ? e.message : String(e)}` });
  }
});

// POST /api/office/save
//   pptx: { path, slides: [{ index, shapes: [{ shape, text }] }] } —— 只改指定形状的文本
//   docx: { path, blocks: [{ type:'heading'|'paragraph', text } | { type:'table', rows }] }
//         按块序号回写标题/段落/表格，保留段落样式与版式
router.post('/save', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { path: p, slides, blocks } = (req.body || {}) as { path?: string; slides?: unknown; blocks?: unknown };
  if (!p) { res.status(400).json({ error: 'path 为必填项' }); return; }
  if (!allowedOfficePath(userId, p)) { res.status(403).json({ error: '路径不在允许范围内' }); return; }
  const ext = extnameAnyPath(p).toLowerCase();
  if (ext !== '.pptx' && ext !== '.docx') { res.status(400).json({ error: '目前仅支持写回 .docx / .pptx' }); return; }
  if (ext === '.pptx' && !Array.isArray(slides)) { res.status(400).json({ error: 'pptx 保存需要 slides' }); return; }
  if (ext === '.docx' && !Array.isArray(blocks)) { res.status(400).json({ error: 'docx 保存需要 blocks' }); return; }
  try {
    if ((await deviceFs().stat?.(p))?.isDir) { res.status(404).json({ error: '文件不存在' }); return; }
    if (!deviceFs().stat && !(await deviceFs().exists(p))) { res.status(404).json({ error: '文件不存在' }); return; }
  } catch {
    res.status(404).json({ error: '文件不存在' }); return;
  }

  const script = getPythonScript('office/office_docs.py');
  if (!script) { res.status(501).json({ error: '办公文档脚本缺失（office/office_docs.py）' }); return; }
  const tempRoot = inDeviceFilesystem()
    ? joinAnyPath(officeWorkspaceDir(), '.yan-zhi/tmp')
    : os.tmpdir();
  const tmpJson = joinAnyPath(tempRoot, `yz_office_save_${Date.now()}_${Math.random().toString(36).slice(2)}.json`);
  try {
    if (inDeviceFilesystem()) await deviceFs().mkdir(tempRoot);
    await deviceFs().writeFileBase64(
      tmpJson,
      Buffer.from(JSON.stringify(ext === '.pptx' ? { slides } : { blocks }), 'utf8').toString('base64'),
    );
    const r = await runPythonScript(script, ['save', '--path', p, '--json-file', tmpJson], {
      timeout: 60000,
      cwd: officeWorkspaceDir() || undefined,
    });
    if (r.exitCode !== 0) {
      const msg = (r.stderr || r.stdout || '').slice(0, 500);
      res.status(500).json({ error: `保存失败：${msg}` }); return;
    }
    res.json({ data: { path: p } });
  } catch (e: unknown) {
    res.status(500).json({ error: `保存异常：${e instanceof Error ? e.message : String(e)}` });
  } finally {
    try { await deviceFs().remove(tmpJson); } catch { /* ignore */ }
  }
});

router.get('/export', async (req: Request, res: Response) => {  const userId = req.user!.userId;
  const p = String(req.query.path || '').trim();
  if (!p || p.length > 1000) { res.status(400).json({ error: 'path 为必填项' }); return; }
  if (!allowedOfficePath(userId, p)) { res.status(403).json({ error: '路径不在允许范围内' }); return; }
  try {
    if ((await deviceFs().stat?.(p))?.isDir) { res.status(404).json({ error: '文件不存在' }); return; }
  } catch {
    res.status(404).json({ error: '文件不存在' }); return;
  }
  try {
    const b64 = await deviceFs().readFileBase64(p);
    const name = basenameAnyPath(p) || 'office-document';
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.send(Buffer.from(b64, 'base64'));
  } catch {
    res.status(404).json({ error: '文件不存在' });
  }
});

// ── Word(.docx) → PDF：用本机已装的 Word/WPS（COM）无头导出，版式 100% 真实 ──
// 只读预览用；结果按「路径+修改时间+大小」缓存到 <dataDir>/office-pdf-cache，秒开复用。
// 仅 Windows；未装 Word/WPS（COM 不可用）返回 424，前端回退内置预览 / 本机打开。
function psQuote(s: string): string { return s.replace(/'/g, "''"); }
function psEncode(script: string): string { return Buffer.from(script, 'utf16le').toString('base64'); }

function buildPdfScript(src: string, dst: string): string {
  return [
    "$ErrorActionPreference='Stop'",
    `$src='${psQuote(src)}'`,
    `$dst='${psQuote(dst)}'`,
    "$app=$null",
    "foreach($p in @('Word.Application','KWPS.Application','wps.Application','Kwps.Application')){ try{ $app=New-Object -ComObject $p; break }catch{} }",
    "if($null -eq $app){ Write-Error 'NO_OFFICE_COM'; exit 2 }",
    "try{ $app.Visible=$false }catch{}",
    "try{ $app.DisplayAlerts=0 }catch{}",
    "$doc=$app.Documents.Open($src,$false,$true)",
    "try{ $doc.ExportAsFixedFormat($dst,17) }catch{ $doc.SaveAs2($dst,17) }",
    "$doc.Close($false)",
    "$app.Quit()",
    "try{ [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc) }catch{}",
    "try{ [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) }catch{}",
    "Write-Output 'YZ_OK'",
  ].join('\n');
}

/** 同一目标并发去重：多个请求命中同一转换时共享一次执行 */
const pdfInflight = new Map<string, Promise<void>>();

function convertDocxToPdf(src: string, dst: string): Promise<void> {
  const existing = pdfInflight.get(dst);
  if (existing) return existing;
  const job = new Promise<void>((resolve, reject) => {
    if (process.platform !== 'win32') { reject(new Error('仅 Windows 支持本机 Word/WPS 转换')); return; }
    const tmp = dst + '.tmp';
    const script = buildPdfScript(src, tmp);
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', psEncode(script)], { windowsHide: true });
    let out = '';
    let err = '';
    let killed = false;
    const to = setTimeout(() => { killed = true; try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 90000);
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { err += String(d); });
    child.on('error', (e) => { clearTimeout(to); try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ } reject(e); });
    child.on('close', (code) => {
      clearTimeout(to);
      if (killed) { try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ } reject(new Error('转换超时（Word/WPS 无响应）')); return; }
      if (code === 0 && out.includes('YZ_OK') && fs.existsSync(tmp)) {
        try { fs.renameSync(tmp, dst); resolve(); return; }
        catch (e) { try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ } reject(e instanceof Error ? e : new Error(String(e))); return; }
      }
      try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
      reject(new Error((err || out || `powershell exit ${code}`).slice(0, 400)));
    });
  });
  pdfInflight.set(dst, job);
  job.finally(() => pdfInflight.delete(dst));
  return job;
}

router.get('/docx-pdf', async (req: Request, res: Response) => {
  if (inDeviceFilesystem()) {
    res.status(501).json({ error: '远程壳模式不在 Web 后端启动 Word/WPS COM；请在壳端使用本机 Word/WPS 或内置预览' });
    return;
  }
  const userId = req.user!.userId;
  const p = String(req.query.path || '').trim();
  if (!p || p.length > 1000) { res.status(400).json({ error: 'path 为必填项' }); return; }
  if (!allowedOfficePath(userId, p)) { res.status(403).json({ error: '路径不在允许范围内' }); return; }
  if (path.extname(p).toLowerCase() !== '.docx') { res.status(400).json({ error: '仅支持 .docx' }); return; }
  if (process.platform !== 'win32') { res.status(501).json({ error: '仅 Windows 支持本机 Word/WPS 转 PDF 预览' }); return; }
  let st: fs.Stats;
  try { st = fs.statSync(p); if (!st.isFile()) throw new Error('not-file'); }
  catch { res.status(404).json({ error: '文件不存在' }); return; }

  const cacheDir = path.join(dataDir, 'office-pdf-cache');
  try { fs.mkdirSync(cacheDir, { recursive: true }); } catch { /* ignore */ }
  const key = crypto.createHash('sha1').update(`${p}|${st.mtimeMs}|${st.size}`).digest('hex');
  const pdf = path.join(cacheDir, `${key}.pdf`);

  try {
    if (!fs.existsSync(pdf)) await convertDocxToPdf(p, pdf);
    const b64 = fs.readFileSync(pdf).toString('base64');
    res.json({ data: { base64: b64 } });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    const noCom = /NO_OFFICE_COM|Cannot create|无法创建|0x80040154|__ComObject|Class not registered|服务器上没有/i.test(msg);
    res.status(noCom ? 424 : 500).json({ error: noCom ? '未检测到本机 Word/WPS（COM 不可用）' : `转换失败：${msg.slice(0, 300)}` });
  }
});

export default router;
