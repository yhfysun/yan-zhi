import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const analyzeMock = vi.fn(async () => ({ text: '板书文字', explanation: '讲解', provider: 'mock', hasModel: true }));
const getSubsMock = vi.fn(() => ({ ready: true, cues: [{ text: '你好', start: 0, end: 1 }] }));
const startTranscribeMock = vi.fn(() => ({ jobId: 'sub_mock', cached: false }));
const getJobMock = vi.fn(() => ({ state: 'done', cues: [] }));

vi.mock('../src/routes/learning-video.js', () => ({
  analyzeVideoFrame: (...a: unknown[]) => analyzeMock(...a),
  getVideoSubtitles: (...a: unknown[]) => getSubsMock(...a),
  startVideoTranscribe: (...a: unknown[]) => startTranscribeMock(...a),
  getVideoTranscribeJob: (...a: unknown[]) => getJobMock(...a),
}));

import { executeApiTool, SUPPORTED_API_TOOLS } from '../src/mcp/api-tool-executor';
import { executeVideoLearningTool } from '../src/mcp/learning-video-tools';
import { hostedHardDeniedToolNames, isHostedWebExecutableTool } from '../src/execution-profile';
import { getApiToolRegistry, initApiToolRegistry, API_MODULES } from '@yan-zhi/core';

describe('视频课能力开放给 agent（#8）', () => {
  it('三个工具在 core schema 注册表、API_MODULES 与 SUPPORTED_API_TOOLS 三处齐全', () => {
    initApiToolRegistry();
    expect(API_MODULES).toContain('video-learning');
    const defs = getApiToolRegistry().get('video-learning') || [];
    expect(defs.map((d) => d.name).sort()).toEqual(['video_frame_analyze', 'video_mindmap', 'video_transcribe']);
    for (const name of defs.map((d) => d.name)) expect(SUPPORTED_API_TOOLS.has(name)).toBe(true);
  });

  it('执行域白名单：帧识别/字幕转写禁止托管网络版，纯文本导图允许', () => {
    const denied = hostedHardDeniedToolNames();
    expect(denied).toContain('video_frame_analyze');
    expect(denied).toContain('video_transcribe');
    expect(isHostedWebExecutableTool('video_mindmap')).toBe(true);
  });

  it('video_mindmap 产出 ```mind 围栏，且经 executeApiTool 可调用', async () => {
    const r = await executeVideoLearningTool('video_mindmap', {
      title: '配方法',
      notes: '## 概念\n- ⏱1:02 完全平方公式\n',
    }, 'u1');
    expect(r.fence).toContain('```mind');
    expect(r.outline).toContain('完全平方公式');
    expect((r.outline as string)).not.toContain('⏱');

    const viaExecutor = await executeApiTool('video_mindmap', { title: '测试', notes: '- 甲' }, 'u1');
    expect(viaExecutor.isError).toBe(false);
    expect(viaExecutor.content[0].text).toContain('```mind');
  });

  it('video_frame_analyze：传 path 时按工作目录解析图片并送 OCR', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'yz-video-tool-'));
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    writeFileSync(path.join(dir, 'frame.png'), png);
    analyzeMock.mockClear();
    const r = await executeVideoLearningTool('video_frame_analyze', { path: 'frame.png', question: '这是啥' }, 'u1', dir);
    expect(r).toMatchObject({ text: '板书文字', explanation: '讲解' });
    expect(analyzeMock).toHaveBeenCalledWith(expect.objectContaining({ image: png.toString('base64'), question: '这是啥', userId: 'u1' }));
  });

  it('video_frame_analyze：无效图片魔数直接报错，不喂给 OCR 栈', async () => {
    await expect(executeVideoLearningTool('video_frame_analyze', { image: 'bm90LWFuLWltYWdl' }, 'u1'))
      .rejects.toThrow('不是有效的图片数据');
  });

  it('video_transcribe：start / status / get 三分支复用同一套任务与缓存', async () => {
    startTranscribeMock.mockClear();
    const started = await executeVideoLearningTool('video_transcribe', { url: 'https://www.bilibili.com/video/BV1GJ411x7h7' }, 'u1');
    expect(started).toMatchObject({ state: 'running', jobId: 'sub_mock' });
    expect(startTranscribeMock).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://www.bilibili.com/video/BV1GJ411x7h7' }));
    expect(await executeVideoLearningTool('video_transcribe', { action: 'status', jobId: 'sub_mock' }, 'u1'))
      .toMatchObject({ state: 'done' });
    expect(await executeVideoLearningTool('video_transcribe', { action: 'get', url: 'https://www.bilibili.com/video/BV1GJ411x7h7' }, 'u1'))
      .toMatchObject({ ready: true });
  });
});
