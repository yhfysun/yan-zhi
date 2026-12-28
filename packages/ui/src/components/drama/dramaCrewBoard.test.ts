import { describe, expect, it } from 'vitest';
import { createSeedDramaProjects, type DramaProject, type DramaShot } from '@yan-zhi/shared';
import { buildDramaCrewStages } from './dramaCrewBoard';

function makeShot(patch: Partial<DramaShot> = {}): DramaShot {
  const base = createSeedDramaProjects()[0].episodes[0].shots[0];
  return { ...base, ...patch };
}

function baseProject(): DramaProject {
  return createSeedDramaProjects()[0];
}

describe('buildDramaCrewStages（短剧岗位卡流水线）', () => {
  it('空项目返回空列表', () => {
    expect(buildDramaCrewStages(null)).toEqual([]);
    expect(buildDramaCrewStages(undefined)).toEqual([]);
  });

  it('固定六岗位顺序与中文标签', () => {
    const stages = buildDramaCrewStages(baseProject(), { modelLabel: '豆包 Seed' });
    expect(stages.map((s) => s.label)).toEqual(['选题', '剧本', '分镜', '图像', '视频', '配音']);
    expect(stages.map((s) => s.key)).toEqual(['topic', 'script', 'storyboard', 'image', 'video', 'voice']);
    // 前三岗位用 LLM 展示名，后三岗位用提案配方里的模型
    expect(stages[0].model).toBe('豆包 Seed');
    expect(stages[3].model).toBeTruthy();
    expect(stages[3].model).not.toBe('未接入');
  });

  it('没有配方时图像/视频/配音标为未接入', () => {
    const project = { ...baseProject(), proposals: [], selectedProposalId: '' };
    const stages = buildDramaCrewStages(project);
    for (const key of ['image', 'video', 'voice'] as const) {
      const stage = stages.find((s) => s.key === key)!;
      expect(stage.status).toBe('unconnected');
      expect(stage.statusLabel).toBe('未接入');
      expect(stage.model).toBe('未接入');
    }
  });

  it('镜头产出齐全且通过 → 已完成；齐全未通过 → 待验收；部分 → 进行中', () => {
    const project = baseProject();
    const recipe = project.proposals.find((p) => p.id === project.selectedProposalId)?.recipe
      || project.proposals[0].recipe;

    const withOutputs = (status: DramaShot['status']): DramaProject => ({
      ...project,
      episodes: [{
        ...project.episodes[0],
        shots: [
          makeShot({
            status,
            outputs: [{ id: 'o1', kind: 'image', file: 'a.png', createdAt: 1 }],
          }),
        ],
      }],
    });

    const done = buildDramaCrewStages(withOutputs('approved'));
    expect(done.find((s) => s.key === 'image')!.status).toBe('done');
    expect(done.find((s) => s.key === 'image')!.model).toBe(recipe.imageModel);

    const review = buildDramaCrewStages(withOutputs('review'));
    expect(review.find((s) => s.key === 'image')!.status).toBe('review');
    expect(review.find((s) => s.key === 'image')!.statusLabel).toBe('待验收');

    const partial: DramaProject = {
      ...project,
      episodes: [{
        ...project.episodes[0],
        shots: [
          makeShot({ status: 'approved', outputs: [{ id: 'o1', kind: 'video', file: 'a.mp4', createdAt: 1 }] }),
          makeShot({ status: 'ready', outputs: [] }),
        ],
      }],
    };
    const working = buildDramaCrewStages(partial);
    expect(working.find((s) => s.key === 'video')!.status).toBe('working');
    expect(working.find((s) => s.key === 'video')!.detail).toBe('1/2 镜出片');
  });

  it('派活目标阶段：选题/剧本/分镜→script，图像/视频/配音→episodes', () => {
    const stages = buildDramaCrewStages(baseProject());
    const targets = Object.fromEntries(stages.map((s) => [s.key, s.targetStage]));
    expect(targets).toEqual({
      topic: 'script', script: 'script', storyboard: 'script',
      image: 'episodes', video: 'episodes', voice: 'episodes',
    });
  });

  it('楼层归属：选题在 3F 统筹层，剧本/分镜在 2F 创作层，图像/视频/配音在 1F 制作层', () => {
    const stages = buildDramaCrewStages(baseProject());
    const floors = Object.fromEntries(stages.map((s) => [s.key, `${s.floor}F ${s.floorLabel}`]));
    expect(floors).toEqual({
      topic: '3F 统筹层',
      script: '2F 创作层', storyboard: '2F 创作层',
      image: '1F 制作层', video: '1F 制作层', voice: '1F 制作层',
    });
  });
});
