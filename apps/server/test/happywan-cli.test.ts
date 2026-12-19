import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LibtvVideoGenerateRequest } from '@yan-zhi/shared';
import {
  buildHappyWanGenerationCommand,
  downloadHappyWanTask,
  HappyWanCliError,
  parseHappyWanModels,
  parseHappyWanTaskResult,
  parseHappyWanWhoami,
  pollHappyWanTask,
  probeHappyWanCli,
  submitHappyWanVideo,
  type HappyWanCommandRunner,
} from '../src/services/happywan-cli.js';
import type { RunCmdResult } from '../src/services/exec-cmd.js';

function ok(stdout = ''): RunCmdResult {
  return { ok: true, code: 0, stdout, stderr: '', error: '', timedOut: false };
}

function fail(stdout = '', stderr = ''): RunCmdResult {
  return { ok: false, code: 1, stdout, stderr, error: stderr || 'failed', timedOut: false };
}

function runner(
  locate: () => string | null,
  run: (args: string[]) => RunCmdResult,
): HappyWanCommandRunner {
  return {
    locate: async () => locate(),
    run: async (_file, args) => run(args),
  };
}

const MODELS_JSON = JSON.stringify({
  ok: true,
  schemaVersion: 1,
  command: 'models',
  result: {
    models: [
      { id: 'happywan', name: 'HappyWan', commands: ['omni2video', 'frame2video', 'videoedit'] },
      { id: 'happywan-prime', name: 'HappyWan Prime', commands: ['omni2video', 'frame2video', 'videoedit'] },
      { id: 'happyhorse1.1', name: 'Happy Horse 1.1', commands: ['omni2video', 'frame2video'] },
      { id: 'wan3.0', name: 'Wan 3.0', commands: ['omni2video', 'frame2video', 'videoedit'] },
    ],
  },
});

const OMNI_HELP = `
HappyWan and HappyWan Prime: 3–45s, up to 50 images, 10 videos including the edit source, and 10 audio clips.
Happy Horse 1.1: 3–15s, 720p or 1080p, up to 9 reference images with a prompt, and first-frame-only animation.
Wan 3.0: 2–30s, up to 10 images, 5 reference videos plus a separate edit source, and 5 audio clips.
`;

function request(overrides: Partial<LibtvVideoGenerateRequest> = {}): LibtvVideoGenerateRequest {
  return {
    idempotencyKey: 'drt-test',
    shotId: 'shot-1',
    prompt: '清晨早餐店，老板娘递出豆浆',
    modelKey: 'happywan',
    mode: 'text-to-video',
    durationSec: 5,
    size: '1080x1920',
    references: [],
    nativeAudio: true,
    longTake: false,
    ...overrides,
  };
}

describe('HappyWan 官方 CLI 解析与契约', () => {
  it('whoami 输出能识别任一区域已登录', () => {
    const state = parseHappyWanWhoami(JSON.stringify({
      ok: true,
      result: { activeRegion: 'cn', regions: { cn: { loggedIn: true }, global: { loggedIn: false } } },
    }));
    expect(state.loggedIn).toBe(true);
    expect(state.activeRegion).toBe('cn');
  });

  it('models + 帮助文本解析真实模型上限，不写死宣传数字', () => {
    const models = parseHappyWanModels(MODELS_JSON, OMNI_HELP);
    const happywan = models.find((item) => item.modelKey === 'happywan')!;
    expect(happywan.maxDurationSec).toBe(45);
    expect(happywan.maxReferences).toBe(70);
    expect(happywan.nativeAudio).toBe(true);
    expect(happywan.supportsFirstFrame).toBe(true);
    expect(happywan.supportedReferenceRoles).toEqual(expect.arrayContaining([
      'character-identity', 'scene', 'first-frame', 'audio', 'video-motion',
    ]));

    const wan = models.find((item) => item.modelKey === 'wan3.0')!;
    expect(wan.maxDurationSec).toBe(30);
    expect(wan.maxReferences).toBe(20);
  });

  it('探测状态区分未安装、已安装未登录、已登录', async () => {
    const missing = await probeHappyWanCli({ runner: runner(() => null, () => fail()) });
    expect(missing.status).toBe('not_installed');
    expect(missing.loggedIn).toBe(false);

    const unlogged = await probeHappyWanCli({
      runner: runner(() => 'C:/bin/happywan.exe', (args) => {
        if (args[0] === '--version') return ok('0.2.0');
        if (args[0] === 'whoami') {
          return ok(JSON.stringify({ ok: true, result: { regions: { cn: { loggedIn: false }, global: { loggedIn: false } } } }));
        }
        return fail();
      }),
    });
    expect(unlogged.status).toBe('installed');
    expect(unlogged.version).toBe('0.2.0');

    const ready = await probeHappyWanCli({
      runner: runner(() => 'C:/bin/happywan.exe', (args) => {
        if (args[0] === '--version') return ok('0.2.0');
        if (args[0] === 'whoami') {
          return ok(JSON.stringify({ ok: true, result: { activeRegion: 'cn', regions: { cn: { loggedIn: true } } } }));
        }
        return fail();
      }),
    });
    expect(ready.status).toBe('ready');
    expect(ready.detail).toContain('已登录');
  });

  it('首帧走 frame2video；多参考走 omni2video 并映射画幅/分辨率', () => {
    const first = buildHappyWanGenerationCommand(request(), { firstFrame: 'frame.png' });
    expect(first.command).toBe('frame2video');
    expect(first.args).toEqual(expect.arrayContaining(['--first-frame', 'frame.png', '--resolution', '1080p', '--yes', '--json']));
    expect(first.args).not.toContain('--aspect-ratio');

    const multi = buildHappyWanGenerationCommand(request(), {
      firstFrame: 'frame.png',
      images: ['scene.png'],
      videos: ['motion.mp4'],
      audios: ['voice.mp3'],
    });
    expect(multi.command).toBe('omni2video');
    expect(multi.args).toEqual(expect.arrayContaining([
      '--aspect-ratio', '9:16', '--resolution', '1080p',
      '--images', 'frame.png', '--images', 'scene.png',
      '--videos', 'motion.mp4', '--audios', 'voice.mp3',
    ]));
  });

  it('真实提交解析 taskId；SUBMIT_OUTCOME_UNKNOWN 显式标记且不伪装成功', async () => {
    const seen: string[][] = [];
    const submitted = await submitHappyWanVideo(request(), {}, {
      runner: runner(() => 'C:/bin/happywan.exe', (args) => {
        seen.push(args);
        return ok(JSON.stringify(args.includes('--dry-run')
          ? { ok: true, stage: 'validated', result: { dryRun: true } }
          : { ok: true, result: { taskId: '12345', status: 'queued' } }));
      }),
    });
    expect(submitted.taskId).toBe('12345');
    expect(submitted.status).toBe('queued');
    expect(seen).toHaveLength(2);
    expect(seen[0]).toContain('--dry-run');
    expect(seen[0]).not.toContain('--yes');
    expect(seen[1]).toContain('--yes');

    let error: unknown;
    try {
      await submitHappyWanVideo(request(), {}, {
        runner: runner(() => 'C:/bin/happywan.exe', (args) => (
          args.includes('--dry-run')
            ? ok(JSON.stringify({ ok: true, stage: 'validated' }))
            : fail(JSON.stringify({
                ok: false,
                error: { code: 'SUBMIT_OUTCOME_UNKNOWN', message: 'unknown' },
                traceId: 'trace-1',
              }))
        )),
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(HappyWanCliError);
    expect((error as HappyWanCliError).outcomeUnknown).toBe(true);
    expect((error as HappyWanCliError).traceId).toBe('trace-1');
  });

  it('dry-run 失败时停在本地校验，绝不进入付费提交', async () => {
    const seen: string[][] = [];
    await expect(submitHappyWanVideo(request(), {}, {
      runner: runner(() => 'C:/bin/happywan.exe', (args) => {
        seen.push(args);
        return fail(JSON.stringify({
          ok: false,
          error: { code: 'VALIDATION_FAILED', message: '参考视频时长超限' },
        }));
      }),
    })).rejects.toThrow('参考视频时长超限');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('--dry-run');
    expect(seen[0]).not.toContain('--yes');
  });

  it('任务查询与下载产物走官方 task/download 命令', async () => {
    const parsed = parseHappyWanTaskResult(JSON.stringify({
      ok: true,
      result: { taskId: '12345', status: 'completed', actualCostCny: 2.5 },
    }));
    expect(parsed.status).toBe('completed');
    expect(parsed.actualCostCny).toBe(2.5);

    const polled = await pollHappyWanTask('12345', {
      runner: runner(() => 'C:/bin/happywan.exe', (args) => (
        args[0] === 'task'
          ? ok(JSON.stringify({ ok: true, result: { taskId: '12345', status: 'running' } }))
          : fail()
      )),
    });
    expect(polled.status).toBe('running');

    const dir = mkdtempSync(join(tmpdir(), 'yz-happywan-download-'));
    try {
      writeFileSync(join(dir, 'result.mp4'), 'fake-video');
      const downloaded = await downloadHappyWanTask('12345', dir, {
        runner: runner(() => 'C:/bin/happywan.exe', (args) => (
          args[0] === 'download' ? ok(JSON.stringify({ ok: true, result: {} })) : fail()
        )),
      });
      expect(downloaded.file).toBe(join(dir, 'result.mp4'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
