import { beforeEach, describe, expect, it } from 'vitest';
import { resetFloors } from './designStudioFloors';
import { resetPlan, setPreset } from './designStudioPlanStore';
import { createDesignLineArtSvg, lineArtFileStem } from './designStudioLineArtExport';

beforeEach(() => {
  resetFloors();
  resetPlan();
  setPreset('villa118');
});

describe('designStudioLineArtExport', () => {
  it('四种工程线稿均可确定性产出 SVG', () => {
    const svgs = (['plan', 'elevation', 'section', 'axon'] as const).map((mode) => (
      createDesignLineArtSvg({ mode, floor: 'floor1', face: 'south', revision: 9 })
    ));
    for (const svg of svgs) {
      expect(svg).toContain('<svg');
      expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(svg).toContain('</svg>');
      expect(svg).not.toContain('<image');
    }
  });

  it('立面与剖面携带 revision、单位和确定性派生说明', () => {
    const elevation = createDesignLineArtSvg({
      mode: 'elevation',
      floor: 'floor1',
      face: 'east',
      revision: 12,
    });
    expect(elevation).toContain('东立面线稿');
    expect(elevation).toContain('rev 12');
    expect(elevation).toContain('确定性模型派生');
    const section = createDesignLineArtSvg({ mode: 'section', floor: 'floor1', revision: 12 });
    expect(section).toContain('剖面线稿');
    expect(section).toContain('<rect');
  });

  it('文件名和轴线方向使用可读标签', () => {
    expect(lineArtFileStem({ mode: 'elevation', floor: 'floor1', face: 'north' })).toContain('北立面线稿');
    expect(lineArtFileStem({ mode: 'axon', floor: 'floor1' })).toContain('轴测线稿');
  });
});
