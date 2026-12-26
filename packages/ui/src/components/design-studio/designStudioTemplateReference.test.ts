import { describe, expect, it } from 'vitest';
import { buildTemplateReferenceSvg } from './designStudioTemplateReference';

describe('本地模板参考图', () => {
  it('圆餐桌按圆形绘制，床使用带枕头细节的矩形，避免模型把方框误判成床', () => {
    const svg = buildTemplateReferenceSvg({
      widthMm: 10000,
      depthMm: 8000,
      rooms: [
        {
          id: 'room-living',
          roomId: 'living',
          name: '客厅',
          floor: 'floor1',
          polygon: [[0, 0], [7000, 0], [7000, 8000], [0, 8000]],
        },
        {
          id: 'room-bed',
          roomId: 'bed',
          name: '卧室',
          floor: 'floor1',
          polygon: [[7000, 0], [10000, 0], [10000, 8000], [7000, 8000]],
        },
      ],
      walls: [
        { id: 'w1', floor: 'floor1', x1: 0, y1: 0, x2: 10000, y2: 0, thickness: 24, kind: 'external' },
      ],
      openings: [],
      furniture: [
        {
          id: 'round-table',
          name: '餐桌',
          floor: 'floor1',
          kind: 'table',
          shape: 'circle',
          x: 4500,
          y: 5000,
          w: 1400,
          h: 1400,
          height: 750,
          rotation: 0,
        },
        {
          id: 'bed',
          name: '床',
          floor: 'floor1',
          kind: 'bed',
          shape: 'rect',
          x: 7600,
          y: 2600,
          w: 2000,
          h: 2200,
          height: 550,
          rotation: 0,
        },
      ],
    });

    expect(svg).toContain('data-furn-kind="table" data-furn-shape="circle"');
    expect(svg).toContain('data-furn-kind="bed" data-furn-shape="rect"');
    expect(svg).toContain('<circle cx="4750.0" cy="3250.0" r="700.0"');
    expect(svg).toContain('fill="#fffaf5"');
    expect(svg).toContain('>客厅</text>');
    expect(svg).toContain('>卧室</text>');
  });
});
