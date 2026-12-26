import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setPlatformAdapter } from '@yan-zhi/core';
import { createSeedDramaProjects } from '@yan-zhi/shared';
import { nodeAdapter } from '../src/node-adapter';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-drama-video-gen-'));
process.env.DATA_DIR = dataDir;

const USER = 'u-video-gen';

let store: typeof import('../src/services/drama-store.js');
let service: typeof import('../src/services/drama-video-generate.js');
let executor: typeof import('../src/mcp/api-tool-executor.js');
let dbMod: typeof import('../src/db.js');
let projectId = '';
let shotId = '';

beforeAll(async () => {
  setPlatformAdapter(nodeAdapter);
  dbMod = await import('../src/db.js');
  store = await import('../src/services/drama-store.js');
  service = await import('../src/services/drama-video-generate.js');
  executor = await import('../src/mcp/api-tool-executor.js');
  dbMod.db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(USER, 'video-gen', '!test', Date.now());
  const project = createSeedDramaProjects()[0];
  projectId = project.id;
  shotId = project.episodes[0].shots[0].id;
  store.saveDramaProjects(USER, [project]);
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows keeps handles briefly after the worker finishes.
  }
});

describe('drama video_generate', () => {
  it('透传 api_video_generate 参数并把真实视频写回镜头产物', async () => {
    const fakeFile = join(dataDir, 'generated-video.mp4');
    writeFileSync(fakeFile, Buffer.from('fake-video'));
    const calls: Array<Record<string, unknown>> = [];
    const result = await service.generateDramaVideo({
      userId: USER,
      projectId,
      shotId,
      prompt: '橘猫在暴雨里翻煎饼，镜头缓慢推近',
      engine: 'cloud',
      model: 'video-test',
      platformId: 'p-video',
      seconds: '5',
      size: '1080P',
      firstFrame: 'C:/frames/first.png',
      lastFrame: 'C:/frames/last.png',
      waitMinutes: 3,
    }, async (args) => {
      calls.push(args);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            ok: true,
            type: 'video',
            file: fakeFile,
            url: '/api/generated/videos/generated-video.mp4',
            model: 'video-test',
            description: '橘猫在暴雨里翻煎饼',
            taskId: 'task-1',
            status: 'completed',
          }),
        }],
        isError: false,
      };
    });

    expect(calls).toEqual([{
      prompt: '橘猫在暴雨里翻煎饼，镜头缓慢推近',
      engine: 'cloud',
      model: 'video-test',
      platformId: 'p-video',
      seconds: '5',
      size: '1080P',
      firstFrame: 'C:/frames/first.png',
      lastFrame: 'C:/frames/last.png',
      waitMinutes: 3,
    }]);
    expect(result.recorded).toBe(true);
    expect(result.video.taskId).toBe('task-1');
    const savedShot = (result.project || store.getDramaProject(USER, projectId))!
      .episodes.flatMap((episode) => episode.shots)
      .find((shot) => shot.id === shotId)!;
    expect(savedShot.status).toBe('review');
    expect(savedShot.outputs?.at(-1)).toMatchObject({
      kind: 'video',
      file: fakeFile,
      url: '/api/generated/videos/generated-video.mp4',
      model: 'video-test',
      meta: {
        engine: 'cloud',
        resolution: '1080P',
        seconds: '5',
        firstFrame: 'C:/frames/first.png',
        lastFrame: 'C:/frames/last.png',
      },
    });
    expect(result.outputId).toBe(savedShot.outputs?.at(-1)?.id);
  });

  it('同镜升级到 1080P 时保留样片并记录升级血缘', async () => {
    const draftFile = join(dataDir, 'sample-480.mp4');
    const finalFile = join(dataDir, 'final-1080.mp4');
    writeFileSync(draftFile, Buffer.from('sample'));
    writeFileSync(finalFile, Buffer.from('final'));

    const draft = await service.generateDramaVideo({
      userId: USER,
      projectId,
      shotId,
      prompt: '先出样片',
      engine: 'cloud',
      seconds: '5',
      size: '480P',
    }, async () => ({
      content: [{ type: 'text', text: JSON.stringify({
        ok: true, type: 'video', file: draftFile, model: 'video-test', description: '样片',
      }) }],
      isError: false,
    }));
    expect(draft.outputId).toBeTruthy();

    const final = await service.generateDramaVideo({
      userId: USER,
      projectId,
      shotId,
      prompt: '先出样片',
      engine: 'cloud',
      seconds: '5',
      size: '1080P',
      upgradeFromOutputId: draft.outputId,
    }, async () => ({
      content: [{ type: 'text', text: JSON.stringify({
        ok: true, type: 'video', file: finalFile, model: 'video-test', description: '正片',
      }) }],
      isError: false,
    }));
    expect(final.outputId).toBeTruthy();
    expect(final.outputId).not.toBe(draft.outputId);
    const savedShot = store.getDramaProject(USER, projectId)!
      .episodes.flatMap((episode) => episode.shots)
      .find((shot) => shot.id === shotId)!;
    expect(savedShot.outputs?.some((item) => item.id === draft.outputId && item.file === draftFile)).toBe(true);
    const finalOutput = savedShot.outputs?.find((item) => item.id === final.outputId);
    expect(finalOutput).toMatchObject({
      file: finalFile,
      note: expect.stringContaining(`升级自 ${draft.outputId}`),
      meta: {
        resolution: '1080P',
        upgradedFrom: draft.outputId,
        upgradedFromResolution: '480P',
      },
    });
  });

  it('升级来源不存在或不是视频时在调用模型前拒绝', async () => {
    let called = 0;
    await expect(service.generateDramaVideo({
      userId: USER,
      projectId,
      shotId,
      prompt: 'x',
      upgradeFromOutputId: 'missing-output',
    }, async () => {
      called += 1;
      return { content: [], isError: false };
    })).rejects.toThrow(/升级来源产物不存在/);
    expect(called).toBe(0);
  });

  it('任务仍在处理时抛出带 taskId 的真实原因，不写假产物', async () => {
    const before = store.getDramaProject(USER, projectId)!.episodes[0].shots[0].outputs?.length || 0;
    await expect(service.generateDramaVideo({
      userId: USER,
      projectId,
      shotId,
      prompt: '测试 pending',
    }, async () => ({
      content: [{
        type: 'text',
        text: JSON.stringify({ ok: false, pending: true, taskId: 'task-9', note: '视频任务仍在处理中' }),
      }],
      isError: false,
    }))).rejects.toThrow(/task-9/);
    const after = store.getDramaProject(USER, projectId)!.episodes[0].shots[0].outputs?.length || 0;
    expect(after).toBe(before);
  });

  it('未落盘时返回 recorded=false，不写入镜头产物', async () => {
    const before = store.getDramaProject(USER, projectId)!.episodes[0].shots[0].outputs?.length || 0;
    const result = await service.generateDramaVideo({
      userId: USER,
      projectId,
      shotId,
      prompt: '测试仅远程地址',
    }, async () => ({
      content: [{
        type: 'text',
        text: JSON.stringify({ ok: true, type: 'video', url: 'https://example.test/video.mp4', model: 'm' }),
      }],
      isError: false,
    }));
    expect(result.recorded).toBe(false);
    expect(result.note).toContain('未落盘');
    const after = store.getDramaProject(USER, projectId)!.episodes[0].shots[0].outputs?.length || 0;
    expect(after).toBe(before);
  });

  it('缺少 prompt / project / shot 时在调用视频模型前拒绝', async () => {
    let called = 0;
    const fake = async () => {
      called += 1;
      return { content: [], isError: false };
    };
    await expect(service.generateDramaVideo({
      userId: USER,
      projectId,
      shotId,
      prompt: '   ',
    }, fake)).rejects.toThrow(/prompt/);
    await expect(service.generateDramaVideo({
      userId: USER,
      projectId: '',
      shotId,
      prompt: 'x',
    }, fake)).rejects.toThrow(/projectId/);
    await expect(service.generateDramaVideo({
      userId: USER,
      projectId,
      shotId: 'missing-shot',
      prompt: 'x',
    }, fake)).rejects.toThrow(/镜头不存在/);
    expect(called).toBe(0);
  });

  it('drama_project 已接入 video_generate op', async () => {
    const result = await executor.dramaProjectTool({
      op: 'video_generate',
      projectId,
      shotId,
      prompt: '',
    }, USER);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('prompt');
    expect(result.content[0]?.text).not.toContain('op 必须是');
  });

  it('canvas_build 用一句 brief 保存可编辑的样片→正片画布', async () => {
    const result = await executor.dramaProjectTool({
      op: 'canvas_build',
      projectId,
      shotId,
      brief: '橘猫在暴雨里翻煎饼，暖黄摊灯对冷蓝雨夜',
      draftSize: '480P',
      finalSize: '1080P',
    }, USER);
    expect(result.isError).toBe(false);
    const payload = JSON.parse(result.content[0]?.text || '{}');
    expect(payload.ok).toBe(true);
    expect(payload.canvas.nodes.map((node: { id: string }) => node.id)).toEqual(expect.arrayContaining([
      'input-1', 'script-1', 'camera-1', 'video-draft-1', 'video-final-1', 'review-1', 'output-1',
    ]));
    const saved = store.getDramaProject(USER, projectId)!;
    expect(saved.creativeCanvas?.nodes.length).toBe(payload.canvas.nodes.length);
    const draft = saved.creativeCanvas?.nodes.find((node) => node.id === 'video-draft-1');
    const final = saved.creativeCanvas?.nodes.find((node) => node.id === 'video-final-1');
    expect(draft?.config).toMatchObject({ size: '480P', provider: 'api' });
    expect(final?.config).toMatchObject({ size: '1080P', upgradeFromNodeId: 'video-draft-1' });
  });
});
