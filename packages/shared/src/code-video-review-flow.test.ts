import { describe, expect, it } from 'vitest';
import { validateVideoReviewSelection, toAgentInstructions } from './video-review';
import { validateCodeVideoProject, buildCodeVideoFfmpegArgs } from './code-video';

/**
 * 审片 → 修订 → 重渲染闭环（阶段4）。
 * 不跑真实渲染，只钉住三段数据契约能首尾相接：
 *   selection.json → Agent 修订指令 → 场景重渲染计划 → ffmpeg 拼接命令
 */
describe('code video · 审片联动闭环', () => {
  const project = validateCodeVideoProject({
    schemaVersion: 1, name: 'demo', resolution: '1080p', fps: 30,
    scenes: [
      { id: 'intro', file: 'scenes/intro.html', durationSec: 2 },
      { id: 'main', file: 'scenes/main.html', durationSec: 3 },
    ],
  }).project!;

  it('★★ 批注按编号生成修订指令，每条指向具体场景', () => {
    const notes = validateVideoReviewSelection({
      schemaVersion: 1, target: 'demo',
      notes: [
        { id: 2, sceneId: 'main', timeSec: 4.2, kind: 'box', geometry: [0.1, 0.1, 0.5, 0.5], text: '标题左移' },
        { id: 1, sceneId: 'intro', timeSec: 1, kind: 'range', endSec: 2, text: '放大字幕' },
      ],
    });
    expect(notes.ok).toBe(true);
    const instructions = toAgentInstructions(notes.selection!);
    expect(instructions.map((i) => i.id)).toEqual([1, 2]);
    expect(instructions[0].instruction).toContain('intro');
    expect(instructions[1].instruction).toContain('main');
    expect(instructions.every((i) => i.instruction.includes('只修改这一处'))).toBe(true);
  });

  it('★ 修订后重渲染：场景 id 与项目一致，拼接命令可用', () => {
    const ids = project.scenes.map((s) => s.id);
    const parts = ids.map((id, i) => `part-${String(i).padStart(3, '0')}-${id}.mp4`);
    const args = buildCodeVideoFfmpegArgs({
      parts, out: 'demo-v2.mp4', resolution: project.resolution, fps: project.fps, concatListFile: 'list.txt',
    });
    expect(args).toContain('-y');
    expect(args.join(' ')).toContain('-f concat');
    expect(args.join(' ')).toContain('-c:v copy');
    expect(args[args.length - 1]).toBe('demo-v2.mp4');
  });

  it('空批注不触发修订指令', () => {
    const empty = validateVideoReviewSelection({ schemaVersion: 1, target: 'demo', notes: [] });
    expect(empty.ok).toBe(false);
    expect(empty.selection).toBeNull();
  });
});
