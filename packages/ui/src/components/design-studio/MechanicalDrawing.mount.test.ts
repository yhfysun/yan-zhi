/**
 * MechanicalDrawing 的模型驱动守门。
 *
 * 背景：这张图此前是**写死的 MB-120 坐标** —— 改一个孔位要手改 SVG，
 * 而且改完没人能验证它和「零件」是不是一回事。现在工程图视图由 ygeo 内核
 * 从 YGeo-Pipe 脚本投影出来，这个测试钉住三件事：
 *   ① 默认绑定的零件真的能构建出模型（不是空壳）；
 *   ② 图上画的是内核投影的线段，不是那套写死的坐标；
 *   ③ 边界文案不宣称工程能力。
 */
// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp, h, type App } from 'vue';
import MechanicalDrawing from './MechanicalDrawing.vue';
import { MB120_BRACKET, buildDesignPart, findDesignPart } from '@yan-zhi/shared';

const SOURCE = fs.readFileSync(path.resolve(__dirname, './MechanicalDrawing.vue'), 'utf-8');

function mount(props: Record<string, unknown>): { host: HTMLElement; app: App } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({ render: () => h(MechanicalDrawing as never, props) });
  app.mount(host);
  return { host, app };
}

function withMount(props: Record<string, unknown>, assert: (host: HTMLElement) => void): void {
  const { host, app } = mount(props);
  try {
    assert(host);
  } finally {
    app.unmount();
    host.remove();
  }
}

describe('MechanicalDrawing · 模型驱动', () => {
  it('默认绑定 MB-120 立板组件，且该零件真能构建出模型', () => {
    expect(findDesignPart('part-mb120-bracket')).toBe(MB120_BRACKET);
    expect(buildDesignPart(MB120_BRACKET).model.parts.length).toBeGreaterThan(0);
    withMount({ view: 'drawing' }, (host) => {
      expect(host.textContent).toContain('MB-120 立板组件');
    });
  });

  it('工程图视图渲染的是内核投影线段（visible-line / hidden-line）', () => {
    withMount({ view: 'drawing' }, (host) => {
      const svg = host.querySelector('svg.mechanical-svg');
      expect(svg).not.toBeNull();
      expect(svg!.querySelectorAll('line.visible-line').length).toBeGreaterThan(0);
      // 装配体有互相遮挡的部件，应当出现隐藏线
      expect(svg!.querySelectorAll('line.hidden-line').length).toBeGreaterThan(0);
    });
  });

  it('三视图都画出来了，且带尺寸链', () => {
    withMount({ view: 'drawing' }, (host) => {
      const text = host.textContent || '';
      expect(text).toContain('主视图');
      expect(text).toContain('右视图');
      expect(text).toContain('俯视图');
      // 主视图宽 240（MB-120 基板）
      expect(text).toContain('240');
    });
  });

  it('图签来自零件定义（图号 / 版本 / 材料 / 单位）', () => {
    withMount({ view: 'drawing' }, (host) => {
      const text = host.textContent || '';
      expect(text).toContain('MB120-02');
      expect(text).toContain('rev 08');
      expect(text).toContain('6061-T6');
      expect(text).toContain('mm');
    });
  });

  it('换绑其它零件时图签与尺寸跟着变', () => {
    withMount({ view: 'drawing', partId: 'part-flange-plate' }, (host) => {
      const text = host.textContent || '';
      expect(text).toContain('法兰盘');
      expect(text).toContain('FL-200-01');
      expect(text).toContain('200');
    });
  });

  it('未知 partId 时回退到演示图，且图签不谎称是真实零件', () => {
    withMount({ view: 'drawing', partId: 'part-does-not-exist' }, (host) => {
      expect(host.textContent).toContain('演示数据');
      expect(host.querySelectorAll('line.visible-line').length).toBe(0);
    });
  });

  it('边界文案：模型驱动时写「几何示意图 · 不得用于制造」', () => {
    withMount({ view: 'drawing' }, (host) => {
      expect(host.textContent).toContain('几何示意图 · 不得用于制造');
    });
  });

  it('立体视图渲染内核平涂三角形', () => {
    withMount({ view: 'solid' }, (host) => {
      const polygons = host.querySelectorAll('g.solid-triangles polygon');
      expect(polygons.length).toBeGreaterThan(0);
      // 画家算法：每个三角形都有填充色
      expect(polygons[0].getAttribute('fill')).toMatch(/^rgb\(/);
      expect(host.textContent).toContain('立体视图');
    });
  });

  it('分解视图把各部件拉开（三角形数量与立体视图一致，但坐标不同）', () => {
    const solid = mount({ view: 'solid' });
    const solidCount = solid.host.querySelectorAll('g.solid-triangles polygon').length;
    const solidFirst = solid.host.querySelector('g.solid-triangles polygon')?.getAttribute('points');
    solid.app.unmount();
    solid.host.remove();

    const exploded = mount({ view: 'exploded' });
    const explodedCount = exploded.host.querySelectorAll('g.solid-triangles polygon').length;
    const explodedFirst = exploded.host.querySelector('g.solid-triangles polygon')?.getAttribute('points');
    exploded.app.unmount();
    exploded.host.remove();

    expect(explodedCount).toBe(solidCount);
    expect(explodedFirst).not.toBe(solidFirst);
  });
});

describe('MechanicalDrawing · 源码守门', () => {
  it('工程图视图已改为模型驱动，写死坐标只作为回退', () => {
    expect(SOURCE).toContain('projectBlueprintViews');
    expect(SOURCE).toContain('v-if="view === \'drawing\' && placed.length"');
    expect(SOURCE).toContain('v-else-if="view === \'drawing\'"');
  });

  it('构建失败时如实报错，不静默回退', () => {
    expect(SOURCE).toContain('零件构建失败');
    expect(SOURCE).toContain('buildError');
  });

  it('立体/分解视图也是模型驱动的（轴测平涂，不是手绘坐标）', () => {
    expect(SOURCE).toContain('projectSolidTriangles');
    expect(SOURCE).toContain('solidTriangles');
  });

  it('三个视图都由内核算出，像素级预览仍复用 three 视口', () => {
    expect(SOURCE).toContain('像素级预览复用现有 three 视口');
  });

  it('文案不出现肯定式的可制造/可施工/结构复核断言', () => {
    for (const word of ['可制造', '可施工', '已通过结构复核']) {
      const at = SOURCE.indexOf(word);
      if (at < 0) continue;
      const before = SOURCE.slice(Math.max(0, at - 24), at);
      expect(
        /不得|不可|不是|不能|不含|未|非/.test(before),
        `出现了肯定式断言「${word}」`,
      ).toBe(true);
    }
  });
});
