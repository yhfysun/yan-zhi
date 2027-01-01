import { describe, expect, it } from 'vitest';
import { processDramaRegionEdit } from '../src/services/drama-image-process.js';
import { clampRegion, processRegionEdit, safeSegment } from '../src/services/visual-region-edit.js';

const noopGenerate = async () => ({ content: [{ text: '{}' }] });

describe('公共局部重绘能力（短剧与视觉创作共用）', () => {
  it('region 限幅与目录段名消毒稳定', () => {
    expect(clampRegion({ x: 2, y: -1, width: 0, height: 9 })).toEqual({
      x: 1, y: 0, width: 0.3, height: 1,
    });
    expect(safeSegment('../a/b c')).toBe('.._a_b_c');
  });

  it('权利未确认、缺少 prompt、源图不存在都在调用图片模型前被拒绝', async () => {
    await expect(processRegionEdit({
      sourceFile: 'D:/not-exists.png', prompt: '换背景', rightsConfirmed: true,
    }, noopGenerate)).rejects.toThrow('源图片不存在');
    await expect(processRegionEdit({
      sourceFile: __filename, prompt: '  ', rightsConfirmed: true,
    }, noopGenerate)).rejects.toThrow('修改要求');
    await expect(processRegionEdit({
      sourceFile: __filename, prompt: '换背景', rightsConfirmed: false,
    }, noopGenerate)).rejects.toThrow('确认你拥有处理该素材的权利');
  });

  it('短剧薄包装与公共实现使用同一校验（不另造第二套）', async () => {
    await expect(processDramaRegionEdit({
      sourceFile: __filename, prompt: '换背景', rightsConfirmed: false,
    }, noopGenerate)).rejects.toThrow('确认你拥有处理该素材的权利');
  });
});
