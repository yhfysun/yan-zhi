import { describe, expect, it } from 'vitest';
import { templateCover } from './game-template-meta';

describe('game-template-meta 模板封面', () => {
  it('OpenGame 移植模板返回随前端打包的封面资源', () => {
    const cover = templateCover({
      id: 'gt_test_slime',
      title: '史莱姆膨胀城',
      description: '',
      runtime: 'canvas2d',
      orientation: 'portrait',
      provenance: {
        source: 'opengame@ef39c56:templates/games/slime-swell',
        license: 'Apache-2.0',
        author: 'OpenGame (nexu-io)',
      },
    });
    expect(cover).toContain('slime-swell');
  });

  it('直播玩法模板继续使用原有内置封面', () => {
    const cover = templateCover({
      id: 'gt_live',
      title: '赤壁 · 借东风（3D）',
      description: '',
      runtime: 'three3d',
      orientation: 'portrait',
      provenance: {
        source: 'yanzhi@danmaku3d:chibi3d',
        license: 'UNLICENSED',
        author: '言智游戏工作室',
      },
    });
    expect(cover).toContain('chibi-3d');
  });
});
