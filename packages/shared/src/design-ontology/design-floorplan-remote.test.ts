import { describe, expect, it } from 'vitest';
import { parseDesignRemoteCatalog } from './design-floorplan-remote';

const sample = {
  baseUrl: 'https://xiao.zhu-ai.cn/',
  baseDir: 'C:\\site\\images\\design',
  webBaseDir: 'images/design/',
  smallDir: 'images/design/13X8/plan.jpg',
  exactDir: '13.6X8.4',
  records: [
    [
      '20261013213434355585',
      '20261013213434355585-13.6X8.4-plane1-1-3-5-4-1_0.zhu',
      ['images/design/13X8/20261013213434355585-13.6X8.4-plane1-1-3-5-4-1_0.jpg'].join('[inv]'),
      ['http://bs.9gf.cn/20261013213434355585-13.5X8.5-european-1-3-5-4-1_1.jpg?e=1&token=x'].join('[inv]'),
    ].join('[Inv]'),
    'bad-record',
  ],
};

describe('外部在线图纸目录解析', () => {
  it('解析尺寸、层数、风格、平面图和外立面预览', () => {
    const { records, issues } = parseDesignRemoteCatalog(sample);
    expect(issues).toEqual(['图纸记录缺少 id 或平面图：bad-record']);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      id: 'xiao_20261013213434355585',
      widthMm: 13600,
      depthMm: 8400,
      floors: 3,
      bedrooms: 1,
      style: 'european',
      hasTerrace: true,
      attribution: '目录与预览图来自 xiao.zhu-ai.cn',
    });
    expect(records[0].planImageUrls[0]).toBe('https://xiao.zhu-ai.cn/images/design/13X8/20261013213434355585-13.6X8.4-plane1-1-3-5-4-1_0.jpg');
    expect(records[0].exteriorImageUrls[0]).toBe('http://bs.9gf.cn/20261013213434355585-13.5X8.5-european-1-3-5-4-1_1.jpg?e=1&token=x');
  });

  it('拒绝非对象数据', () => {
    const { records, issues } = parseDesignRemoteCatalog(null);
    expect(records).toEqual([]);
    expect(issues[0]).toContain('对象');
  });
});
