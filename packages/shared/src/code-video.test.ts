import { describe, expect, it } from 'vitest';
import {
  buildCodeVideoFfmpegArgs,
  CODE_VIDEO_RESOLUTIONS,
  codeVideoDuration,
  validateCodeVideoProject,
} from './code-video';

function project(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    name: '产品演示',
    resolution: '1080p',
    fps: 30,
    scenes: [
      { id: 'intro', file: 'scenes/intro.html', durationSec: 3 },
      { id: 'demo', file: 'scenes/demo.html', durationSec: 5, transition: 'fade' },
    ],
    ...overrides,
  };
}

describe('code video · project 校验', () => {
  it('合法项目通过并归一化 transition 默认值', () => {
    const r = validateCodeVideoProject(project());
    expect(r.ok).toBe(true);
    expect(r.project?.scenes.map((s) => s.transition)).toEqual(['none', 'fade']);
    expect(r.project?.name).toBe('产品演示');
  });

  it('★★ scene id 重复 → 整体拒绝', () => {
    const r = validateCodeVideoProject(project({
      scenes: [
        { id: 'intro', file: 'a.html', durationSec: 1 },
        { id: 'intro', file: 'b.html', durationSec: 1 },
      ],
    }));
    expect(r.ok).toBe(false);
    expect(r.errors.some((e) => e.includes('id 重复'))).toBe(true);
  });

  it('★★ durationSec 必须 >0，file 不能为空', () => {
    expect(validateCodeVideoProject(project({ scenes: [{ id: 'a', file: 'a.html', durationSec: 0 }] })).ok).toBe(false);
    expect(validateCodeVideoProject(project({ scenes: [{ id: 'a', file: '', durationSec: 1 }] })).ok).toBe(false);
  });

  it('★ resolution 白名单 + fps 1~120', () => {
    expect(validateCodeVideoProject(project({ resolution: '8K' })).ok).toBe(false);
    expect(validateCodeVideoProject(project({ fps: 0 })).ok).toBe(false);
    expect(validateCodeVideoProject(project({ fps: 121 })).ok).toBe(false);
    for (const r of Object.keys(CODE_VIDEO_RESOLUTIONS)) {
      expect(validateCodeVideoProject(project({ resolution: r })).ok).toBe(true);
    }
  });

  it('transition 枚举 + 空 scenes 拒绝', () => {
    expect(validateCodeVideoProject(project({ scenes: [{ id: 'a', file: 'a.html', durationSec: 1, transition: 'wipe' }] })).ok).toBe(false);
    expect(validateCodeVideoProject(project({ scenes: [] })).ok).toBe(false);
  });

  it('audio gain 0~1，schemaVersion=1', () => {
    expect(validateCodeVideoProject(project({ audio: [{ file: 'a.mp3', gain: 1.5 }] })).ok).toBe(false);
    expect(validateCodeVideoProject(project({ audio: [{ file: 'a.mp3', gain: 0.2 }] })).ok).toBe(true);
    expect(validateCodeVideoProject(project({ schemaVersion: 2 })).ok).toBe(false);
  });

  it('非对象输入 → 拒绝', () => {
    expect(validateCodeVideoProject(null).ok).toBe(false);
  });

  it('codeVideoDuration 累加场景时长', () => {
    expect(codeVideoDuration(validateCodeVideoProject(project()).project!)).toBe(8);
  });
});

describe('code video · ffmpeg 拼接命令', () => {
  it('★ 多分片无音频：concat demuxer + -c:v copy（滤镜与 copy 不能共存）', () => {
    const args = buildCodeVideoFfmpegArgs({
      parts: ['p1.mp4', 'p2.mp4'], out: 'out.mp4', resolution: '1080p', fps: 30,
      concatListFile: 'list.txt',
    });
    expect(args.join(' ')).toContain('-f concat');
    expect(args).toContain('list.txt');
    expect(args.join(' ')).toContain('-c:v copy');
    expect(args.join(' ')).not.toContain('-filter_complex');
    expect(args[args.length - 1]).toBe('out.mp4');
  });

  it('★ 有音频：流复制视频 + aac 音频 + -shortest', () => {
    const args = buildCodeVideoFfmpegArgs({
      parts: ['p1.mp4'], out: 'out.mp4', audio: 'bgm.mp3', resolution: '1080p', fps: 30,
      concatListFile: 'list.txt',
    });
    expect(args.join(' ')).toContain('-c:v copy');
    expect(args).toContain('-shortest');
    expect(args.join(' ')).toContain('aac');
  });

  it('★ 需要重编码时才走滤镜 concat + libx264', () => {
    const args = buildCodeVideoFfmpegArgs({
      parts: ['p1.mp4', 'p2.mp4'], out: 'out.mp4', resolution: '1080p', fps: 30, reencode: true,
    });
    expect(args.join(' ')).toContain('-filter_complex');
    expect(args.join(' ')).toContain('concat=n=2');
    expect(args.join(' ')).toContain('libx264');
  });

  it('强制 -y 覆盖与 faststart', () => {
    const args = buildCodeVideoFfmpegArgs({
      parts: ['p1.mp4'], out: 'out.mp4', resolution: '720p', fps: 24, concatListFile: 'l.txt',
    });
    expect(args[0]).toBe('-y');
    expect(args.join(' ')).toContain('+faststart');
  });
});
