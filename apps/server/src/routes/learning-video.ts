/**
 * 视频课 P1 路由（2026-12-29）：/api/learning/video
 * - frame-analyze：暂停帧 → 本地 OCR 出板书文字 + callModel 就地出讲解（不走会话任务，不绕对话）
 * - transcribe：yt-dlp 下载/本地文件 → whisper 字幕轨（异步 job + 结果落盘，重启后字幕仍在）
 * - accounts：平台账号密码托管（复用 vault 加密保管箱，reveal 仅限桌面回环，供 webview 自动填充）
 */
import { Router, type Request, type Response } from 'express';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { runOcr } from '../services/ocr.js';
import { callModel, findDefaultModel } from '../services/memory-llm.js';
import { transcribeClipAudio, type AsrCue } from '../services/clip-asr.js';
import { ytdlpFetch } from '../mcp/ytdlp-runtime.js';
import {
  createVaultCredential, listVaultCredentials, deleteVaultCredential, decryptVaultCredential,
} from '../services/credential-vault.js';
import { recordAuditEvent } from '../services/audit-timeline.js';
import { createLogger } from '../services/logger.js';

const logger = createLogger('learning-video');

const router = Router();
router.use(authMiddleware);

function uidOf(req: Request): string {
  return req.user!.userId;
}

function dataDir(): string {
  const base = process.env.DATA_DIR?.trim();
  return base || path.resolve(process.cwd(), 'data');
}

// ── 帧识别：OCR 板书文字 + 就地讲解（路由与 agent 工具共用同一实现）──────
function isSupportedImage(buffer: Buffer): boolean {
  return (buffer[0] === 0x89 && buffer[1] === 0x50) // PNG
    || (buffer[0] === 0xff && buffer[1] === 0xd8) // JPEG
    || (buffer.slice(0, 4).toString('ascii') === 'GIF8') // GIF
    || (buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP') // WEBP
    || (buffer.slice(0, 2).toString('ascii') === 'BM'); // BMP
}

export async function analyzeVideoFrame(input: {
  image?: string;
  question?: string;
  atSec?: number;
  userId: string;
}): Promise<{ text: string; explanation: string; provider: string; hasModel: boolean }> {
  const raw = String(input.image || '');
  const b64 = raw.startsWith('data:') ? raw.slice(raw.indexOf(',') + 1) : raw;
  const buffer = Buffer.from(b64, 'base64');
  if (!buffer.length) throw new Error('图片为空');
  if (!isSupportedImage(buffer)) throw new Error('不是有效的图片数据');

  let text = '';
  let provider = '';
  try {
    const ocr = await runOcr(buffer);
    text = String(ocr.text || '').replace(/\s+\n/g, '\n').trim();
    provider = ocr.provider;
  } catch (e) {
    logger.warn(`视频帧 OCR 失败: ${String((e as Error)?.message || e)}`);
  }

  let explanation = '';
  const question = String(input.question || '').trim();
  const model = findDefaultModel(input.userId);
  if (model && (text || question)) {
    const at = Number.isFinite(input.atSec) ? `视频 ${Math.round(input.atSec as number)} 秒处` : '当前画面';
    const prompt = [
      `用户在学习视频课，暂停在${at}。以下是该帧画面上 OCR 识别出的板书/PPT 文字（可能不完整或有错字）：`,
      '"""',
      text || '（未识别到文字）',
      '"""',
      question ? `用户的问题：${question}` : '',
      '请用不超过 150 字讲清这段内容的要点与背景，纠正明显的 OCR 错字；识别不到文字时，说明这一帧可能是纯画面并提示用户换个暂停点。直接输出讲解正文。',
    ].filter(Boolean).join('\n');
    try {
      explanation = (await callModel(model, [{ role: 'user', content: prompt }])).trim();
    } catch (e) {
      logger.warn(`视频帧讲解失败: ${String((e as Error)?.message || e)}`);
    }
  }
  return { text, explanation, provider, hasModel: Boolean(model) };
}

router.post('/frame-analyze', async (req: Request, res: Response) => {
  try {
    const body = req.body as { image?: string; question?: string; atSec?: number };
    res.json({ data: await analyzeVideoFrame({ ...body, userId: uidOf(req) }) });
  } catch (e: any) {
    res.status(400).json({ error: String(e?.message || e) });
  }
});

// ── whisper 字幕轨：异步 job + 结果落盘 ─────────────────────────
type SubtitleJob = {
  state: 'running' | 'done' | 'error';
  message?: string;
  cues?: AsrCue[];
  model?: string;
  extra?: Record<string, unknown>;
  startedAt: number;
};
const jobs = new Map<string, SubtitleJob>();
const JOB_TTL_MS = 60 * 60 * 1000;

function subsFile(key: string): string {
  const dir = path.join(dataDir(), 'learning-video');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return path.join(dir, `subs-${key}.json`);
}

function sourceKey(url: string, part?: string): string {
  return createHash('sha256').update(`${url}#${part || ''}`).digest('hex').slice(0, 24);
}

function pruneJobs(): void {
  const now = Date.now();
  for (const [id, job] of jobs) if (now - job.startedAt > JOB_TTL_MS) jobs.delete(id);
}

/** 查询某视频已落盘的字幕轨（路由与 agent 工具共用）。 */
export function getVideoSubtitles(url: string, part?: string): { ready: boolean; cues?: AsrCue[]; model?: string } {
  const key = sourceKey(String(url || ''), part);
  const file = subsFile(key);
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { cues?: AsrCue[]; model?: string };
      return { ready: true, cues: parsed.cues || [], model: parsed.model };
    } catch { /* 坏文件当没有 */ }
  }
  return { ready: false };
}

/** 启动字幕转写任务（路由与 agent 工具共用，幂等命中缓存）。 */
export function startVideoTranscribe(input: {
  url: string;
  part?: string;
  model?: string;
  language?: string;
}): { jobId: string; cached: boolean } {
  pruneJobs();
  const url = String(input.url || '').trim();
  if (!url) throw new Error('url 必填');
  const key = sourceKey(url, input.part);
  if (existsSync(subsFile(key))) return { jobId: '', cached: true };
  for (const job of jobs.values()) if (job.state === 'running') throw new Error('已有字幕任务在跑，稍后再试');
  const jobId = `sub_${Date.now().toString(36)}`;
  jobs.set(jobId, { state: 'running', startedAt: Date.now() });
  void runTranscribeJob(jobId, key, url, input.model, input.language);
  return { jobId, cached: false };
}

/** 查询字幕任务状态（路由与 agent 工具共用）。 */
export function getVideoTranscribeJob(jobId: string): { state: string; message?: string; cues?: AsrCue[]; model?: string; extra?: Record<string, unknown> } | null {
  const job = jobs.get(String(jobId || ''));
  if (!job) return null;
  return { state: job.state, message: job.message, cues: job.cues, model: job.model, extra: job.extra };
}

router.get('/subtitles', (req: Request, res: Response) => {
  res.json({ data: getVideoSubtitles(String(req.query.url || ''), req.query.part ? String(req.query.part) : undefined) });
});

router.post('/transcribe', (req: Request, res: Response) => {
  try {
    const body = req.body as { url?: string; part?: string; model?: string; language?: string };
    res.json({ data: startVideoTranscribe({ ...body, url: String(body.url || '') }) });
  } catch (e: any) {
    res.status(e?.message === '已有字幕任务在跑，稍后再试' ? 409 : 400).json({ error: String(e?.message || e) });
  }
});

router.get('/transcribe/:jobId', (req: Request, res: Response) => {
  const job = getVideoTranscribeJob(String(req.params.jobId));
  if (!job) { res.status(404).json({ error: '任务不存在或已过期' }); return; }
  res.json({ data: job });
});

async function runTranscribeJob(jobId: string, key: string, url: string, model?: string, language?: string): Promise<void> {
  const job = jobs.get(jobId);
  if (!job) return;
  let downloaded: string | null = null;
  try {
    let input = '';
    if (/^https?:\/\//i.test(url)) {
      // 直链音视频文件直接给 whisper 管线（clip-asr 内 ffmpeg 能吃 URL），页面链接先 ytdlp 下载
      if (/\.(mp4|mkv|webm|m4v|mov|mp3|m4a|wav)([?#].*)?$/i.test(url)) {
        input = url;
      } else {
        job.message = '下载音频中…';
        const outPrefix = path.join(dataDir(), 'learning-video', `dl-${key}`);
        if (!existsSync(path.dirname(outPrefix))) mkdirSync(path.dirname(outPrefix), { recursive: true });
        const fetched = await ytdlpFetch(url, outPrefix, { timeoutMs: 600000 });
        if (!fetched.ok || !fetched.file) {
          job.state = 'error';
          job.message = `该视频暂不支持下载转字幕（${String(fetched.error || '未知原因').slice(0, 160)}）。DRM 或登录墙内容无法生成。`;
          return;
        }
        downloaded = fetched.file;
        input = fetched.file;
      }
    } else {
      input = url; // 本地文件路径
    }
    job.message = 'whisper 转写中（长视频较慢，可先继续观看）…';
    const result = await transcribeClipAudio({ input, model, language: language || 'zh' });
    if (!result.ok || !result.cues) {
      job.state = 'error';
      job.message = result.error || '转写失败';
      job.extra = result.extra;
      return;
    }
    writeFileSync(subsFile(key), JSON.stringify({ cues: result.cues, model: result.model, createdAt: Date.now() }), 'utf8');
    job.state = 'done';
    job.cues = result.cues;
    job.model = result.model;
  } catch (e: unknown) {
    job.state = 'error';
    job.message = String((e as Error)?.message || e);
  } finally {
    // 清理本路由自己下载的临时媒体（数据目录内、非用户文件），字幕结果已落 JSON 不依赖它
    if (downloaded) { try { unlinkSync(downloaded); } catch { /* 尽力而为 */ } }
  }
}

// ── 平台账号托管（复用 vault；reveal 仅桌面回环，供自动填充）──────
const ACCOUNT_KIND = 'web-account';

function accountMetaOf(c: { meta: Record<string, unknown> }): { platform?: string; username?: string } {
  return { platform: String(c.meta?.platform || ''), username: String(c.meta?.username || '') };
}

router.get('/accounts', (req: Request, res: Response) => {
  const list = listVaultCredentials(uidOf(req))
    .filter((c) => c.kind === ACCOUNT_KIND)
    .map((c) => ({ id: c.id, platform: accountMetaOf(c).platform, username: accountMetaOf(c).username, updatedAt: c.updatedAt }));
  res.json({ data: list });
});

router.put('/accounts', (req: Request, res: Response) => {
  try {
    const { platform, username, password } = req.body as { platform?: string; username?: string; password?: string };
    const platformKey = String(platform || '').trim();
    const uname = String(username || '').trim();
    const pwd = String(password || '');
    if (!platformKey || !uname || !pwd) { res.status(400).json({ error: '平台、用户名、密码都必填' }); return; }
    const existing = listVaultCredentials(uidOf(req)).find((c) => c.kind === ACCOUNT_KIND && accountMetaOf(c).platform === platformKey);
    if (existing) {
      // rotate 只更新密文、meta 改不了 → 删旧建新，用户名/平台键才能同步更新
      deleteVaultCredential(uidOf(req), existing.id);
    }
    const created = createVaultCredential(uidOf(req), {
      name: `视频平台账号 · ${platformKey}`,
      kind: ACCOUNT_KIND,
      secret: pwd,
      meta: { platform: platformKey, username: uname },
    });
    res.json({ data: { id: created.id, platform: platformKey, username: uname } });
  } catch (e: any) {
    res.status(400).json({ error: String(e?.message || e) });
  }
});

router.delete('/accounts/:platform', (req: Request, res: Response) => {
  const platformKey = String(req.params.platform || '');
  const existing = listVaultCredentials(uidOf(req)).find((c) => c.kind === ACCOUNT_KIND && accountMetaOf(c).platform === platformKey);
  if (!existing) { res.status(404).json({ error: '该平台没有已存账号' }); return; }
  deleteVaultCredential(uidOf(req), existing.id);
  res.json({ ok: true });
});

// 自动填充专用：明文只在「桌面回环 + 本机登录态」下短暂出境，且落审计。
router.post('/accounts/reveal', (req: Request, res: Response) => {
  if (!isLoopbackRequest(req)) { res.status(403).json({ error: '仅桌面本机能取回账号内容' }); return; }
  const platformKey = String(req.body?.platform || '').trim();
  if (!platformKey) { res.status(400).json({ error: 'platform 必填' }); return; }
  const meta = listVaultCredentials(uidOf(req)).find((c) => c.kind === ACCOUNT_KIND && accountMetaOf(c).platform === platformKey);
  if (!meta) { res.status(404).json({ error: '该平台没有已存账号' }); return; }
  const decrypted = decryptVaultCredential(uidOf(req), meta.id);
  if (!decrypted) { res.status(404).json({ error: '凭证不存在' }); return; }
  recordAuditEvent({
    userId: uidOf(req), category: 'credential', action: 'video.autofill.reveal',
    target: platformKey, decision: 'ok', detail: '视频课自动填充登录表单',
  });
  res.json({ data: { username: accountMetaOf(meta).username || '', password: decrypted.secret } });
});

export default router;
