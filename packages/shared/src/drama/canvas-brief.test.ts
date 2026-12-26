import { describe, expect, it } from 'vitest';
import { buildDramaCanvasFromBrief, topologicalDramaCanvasOrder } from './canvas';
import { createSeedDramaProjects } from './production';

describe('buildDramaCanvasFromBrief', () => {
  it('把一句话展开为可编辑的样片 → 正片 → 审片 → 输出画布', () => {
    const project = createSeedDramaProjects()[0];
    const shot = project.episodes[0].shots[0];
    const canvas = buildDramaCanvasFromBrief({
      project,
      shotId: shot.id,
      brief: '橘猫在暴雨里翻煎饼，20 秒',
      draftSize: '480P',
      finalSize: '1080P',
    });

    expect(canvas.nodes.map((node) => node.id)).toEqual(expect.arrayContaining([
      'input-1', 'script-1', 'camera-1', 'video-draft-1', 'video-final-1', 'review-1', 'output-1',
    ]));
    const draft = canvas.nodes.find((node) => node.id === 'video-draft-1')!;
    const final = canvas.nodes.find((node) => node.id === 'video-final-1')!;
    expect(draft).toMatchObject({
      type: 'video-generate',
      label: '样片 · 480P',
      config: {
        provider: 'api',
        videoEngine: 'cloud',
        size: '480P',
        seconds: String(Math.round(shot.duration)),
        firstFrameSource: '__none__',
      },
    });
    expect(final).toMatchObject({
      type: 'video-generate',
      label: '正片 · 1080P',
      config: {
        size: '1080P',
        upgradeFromNodeId: 'video-draft-1',
      },
    });
    expect(canvas.nodes.find((node) => node.id === 'script-1')?.config.prompt).toContain(project.artStyle);
    expect(canvas.nodes.find((node) => node.id === 'review-1')?.config.shotId).toBe(shot.id);
    const order = topologicalDramaCanvasOrder(canvas).map((node) => node.id);
    expect(order.indexOf('video-draft-1')).toBeLessThan(order.indexOf('video-final-1'));
    expect(order.indexOf('video-final-1')).toBeLessThan(order.indexOf('output-1'));
  });

  it('镜头有参考图时自动加入非破坏式首帧处理节点', () => {
    const project = createSeedDramaProjects()[0];
    const shot = project.episodes[0].shots[0];
    const noImage = buildDramaCanvasFromBrief({ project, shotId: shot.id, brief: '纯文字试片' });
    expect(noImage.nodes.some((node) => node.id === 'image-1')).toBe(false);

    shot.references = [{
      id: 'ref-first',
      role: 'first-frame',
      label: '主角首帧',
      file: 'C:/tmp/first-frame.png',
      required: true,
      source: 'user',
    }];
    const withImage = buildDramaCanvasFromBrief({ project, shotId: shot.id, brief: '图生视频试片' });
    expect(withImage.nodes.find((node) => node.id === 'image-1')).toMatchObject({
      type: 'image-process',
      config: {
        sourceNodeId: 'input-1',
        operation: 'remove-background',
        referenceRole: 'first-frame',
      },
    });
    expect(withImage.nodes.find((node) => node.id === 'input-1')?.config.inputFile).toBe('C:/tmp/first-frame.png');
    expect(withImage.edges.some((edge) => edge.source === 'image-1' && edge.target === 'video-draft-1')).toBe(true);
    expect(withImage.edges.some((edge) => edge.source === 'image-1' && edge.target === 'video-final-1')).toBe(true);
  });

  it('空 brief 不生成画布', () => {
    const project = createSeedDramaProjects()[0];
    expect(() => buildDramaCanvasFromBrief({ project, brief: '   ' })).toThrow(/一句创意/);
  });
});
