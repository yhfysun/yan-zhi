/**
 * 视频课能力开放给大模型（问题账本 #8，2026-12-29 用户原话"这些功能大模型也要可以调用啊"）。
 *
 * 三个工具直接复用 /api/learning/video 的同一套实现（路由与 agent 工具零分叉）：
 * - video_frame_analyze：视频帧 → 板书 OCR + 就地讲解
 * - video_transcribe：视频页/直链/本地文件 → whisper 字幕轨（异步 job）
 * - video_mindmap：笔记/标题 → ```mind 大纲围栏（可直接贴进视频课笔记）
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { buildMindOutline } from '@yan-zhi/shared/learning/video-mindmap';
import {
  analyzeVideoFrame,
  getVideoSubtitles,
  getVideoTranscribeJob,
  startVideoTranscribe,
} from '../routes/learning-video.js';

const MAX_FRAME_BYTES = 8 * 1024 * 1024;

function str(args: Record<string, unknown>, key: string): string {
  return String(args[key] ?? '').trim();
}

function assertImageMagic(buffer: Buffer): void {
  const ok = (buffer[0] === 0x89 && buffer[1] === 0x50)
    || (buffer[0] === 0xff && buffer[1] === 0xd8)
    || (buffer.slice(0, 4).toString('ascii') === 'GIF8')
    || (buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP')
    || (buffer.slice(0, 2).toString('ascii') === 'BM');
  if (!ok) throw new Error('不是有效的图片数据');
}

function resolveFrameImage(args: Record<string, unknown>, workspaceDir?: string | null): string {
  const direct = String(args.image || '').trim();
  if (direct) {
    const b64 = direct.startsWith('data:') ? direct.slice(direct.indexOf(',') + 1) : direct;
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length) throw new Error('图片为空');
    assertImageMagic(buf);
    return b64;
  }
  const p = str(args, 'path');
  if (!p) throw new Error('image（base64）或 path（本地图片路径）二选一必填');
  const full = path.isAbsolute(p) || !workspaceDir ? p : path.resolve(workspaceDir, p);
  if (!existsSync(full)) throw new Error(`图片不存在：${p}`);
  if (!statSync(full).isFile()) throw new Error(`不是文件：${p}`);
  if (statSync(full).size > MAX_FRAME_BYTES) throw new Error('图片超过 8MB 上限，请先压缩');
  return readFileSync(full).toString('base64');
}

export async function executeVideoLearningTool(
  name: 'video_frame_analyze' | 'video_transcribe' | 'video_mindmap',
  args: Record<string, unknown>,
  userId: string,
  workspaceDir?: string | null,
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'video_frame_analyze': {
      const image = resolveFrameImage(args, workspaceDir);
      const question = str(args, 'question');
      const atSec = Number(args.atSec);
      return await analyzeVideoFrame({
        image,
        question: question || undefined,
        atSec: Number.isFinite(atSec) ? atSec : undefined,
        userId,
      });
    }
    case 'video_transcribe': {
      const action = str(args, 'action') || 'start';
      if (action === 'status') {
        const jobId = str(args, 'jobId');
        if (!jobId) throw new Error('jobId 必填');
        const job = getVideoTranscribeJob(jobId);
        if (!job) throw new Error('字幕任务不存在或已过期');
        return job;
      }
      const url = str(args, 'url');
      if (!url) throw new Error('url 必填（视频原页链接、音视频直链或本地文件路径）');
      const part = str(args, 'part') || undefined;
      if (action === 'get') {
        return getVideoSubtitles(url, part);
      }
      const r = startVideoTranscribe({
        url,
        part,
        model: str(args, 'model') || undefined,
        language: str(args, 'language') || undefined,
      });
      if (r.cached) return { ...getVideoSubtitles(url, part), cached: true, jobId: '' };
      return { state: 'running', jobId: r.jobId, message: '字幕任务已启动，用 action=status + jobId 查询进度' };
    }
    case 'video_mindmap': {
      const notes = str(args, 'notes');
      const title = str(args, 'title');
      const maxNodes = Number(args.maxNodes);
      return buildMindOutline({
        title: title || undefined,
        notes,
        maxNodes: Number.isFinite(maxNodes) ? maxNodes : undefined,
      });
    }
  }
}
