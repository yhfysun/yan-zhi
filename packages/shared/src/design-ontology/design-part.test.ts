import { describe, expect, it } from 'vitest';
import {
  DESIGN_PART_LIBRARY,
  ENCLOSURE,
  FLANGE_PLATE,
  MB120_BRACKET,
  buildDesignPart,
  designPartFacts,
  diffDesignPartModels,
  findDesignPart,
  summarizeDesignPartDiff,
} from './design-part';
import * as ygeo from '../geometry/index';

describe('零件库', () => {
  it('三个演示零件都在库里，且能按 id 找到', () => {
    expect(DESIGN_PART_LIBRARY.map((p) => p.id)).toEqual([
      'part-mb120-bracket',
      'part-flange-plate',
      'part-enclosure',
    ]);
    expect(findDesignPart('part-mb120-bracket')).toBe(MB120_BRACKET);
    expect(findDesignPart('nope')).toBeUndefined();
  });

  it('每个零件定义都带图号、版本、材料与单位', () => {
    for (const def of DESIGN_PART_LIBRARY) {
      expect(def.drawingNo).toBeTruthy();
      expect(def.revision).toBeTruthy();
      expect(def.material).toBeTruthy();
      expect(def.units).toBeTruthy();
      expect(def.script.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('MB-120 立板组件', () => {
  const built = buildDesignPart(MB120_BRACKET);

  it('严格模式下构建成功（约束全部满足）', () => {
    expect(built.violations).toEqual([]);
    expect(built.model.units).toBe('mm');
  });

  it('产出 4 个部件：基板 + 3 条加强筋（基件用 local 定义，不留幽灵部件）', () => {
    // ★ 早期期望 5 个部件（含基件 rib）——那正是幽灵部件缺陷：
    //   `rib = box(...)` 会真的产出一个部件并 100% 埋进基板。
    expect(built.model.parts.map((p) => p.name)).toEqual(['plate', 'rib1', 'rib2', 'rib3']);
  });

  it('基板尺寸 240 × 240 × 12，且水密', () => {
    const plate = built.facts.find((f) => f.partId === 'plate')!;
    expect(plate.size).toEqual([240, 240, 12]);
    expect(plate.watertight).toBe(true);
  });

  it('基板有 5 个孔（1 个主轴承孔 + 4 个安装孔）和 1 个倒角', () => {
    const plate = built.model.parts.find((p) => p.name === 'plate')!;
    const holes = plate.features.filter((f) => f.kind === 'hole');
    expect(holes).toHaveLength(5);
    expect(holes.every((h) => h.kind === 'hole' && h.through)).toBe(true);
    expect(plate.features.filter((f) => f.kind === 'bevel')).toHaveLength(1);
    expect(built.facts.find((f) => f.partId === 'plate')!.featureCount).toBe(6);
  });

  it('主轴承孔 Ø32（半径 16），安装孔 Ø9（半径 4.5）', () => {
    const plate = built.model.parts.find((p) => p.name === 'plate')!;
    const radii = plate.features
      .filter((f) => f.kind === 'hole')
      .map((f) => (f.kind === 'hole' ? f.radius : 0))
      .sort((a, b) => a - b);
    expect(radii).toEqual([4.5, 4.5, 4.5, 4.5, 16]);
  });

  it('体积与解析解一致：240×240×12 − 主孔 − 4 安装孔 − 倒角', () => {
    const plate = built.facts.find((f) => f.partId === 'plate')!;
    const expected = 240 * 240 * 12
      - Math.PI * 16 * 16 * 12
      - 4 * Math.PI * 4.5 * 4.5 * 12;
    // 倒角会再削掉一点，所以实测应略小于未倒角的解析值
    expect(plate.volume).toBeLessThan(expected);
    expect(plate.volume).toBeGreaterThan(expected - 4000);
  });

  it('加强筋贴在基板背面（z 低于基板）', () => {
    const rib = built.model.parts.find((p) => p.name === 'rib1')!;
    const bb = ygeo.boundingBox(rib.mesh);
    const plate = built.model.parts.find((p) => p.name === 'plate')!;
    const plateBb = ygeo.boundingBox(plate.mesh);
    expect(bb.max[2]).toBeLessThanOrEqual(plateBb.min[2] + 1e-9);
  });

  it('接触图如实报出筋与板的关系', () => {
    const contact = built.model.observations.find((o) => o.kind === 'contact');
    expect(contact?.kind).toBe('contact');
    if (contact?.kind !== 'contact') throw new Error('unreachable');
    const pair = contact.pairs.find((p) => p.a === 'plate' && p.b === 'rib1')!;
    expect(pair.relation).toBe('CONTACT');
  });

  it('确定性：重复构建得到同样的几何事实', () => {
    const again = buildDesignPart(MB120_BRACKET);
    expect(again.facts).toEqual(built.facts);
  });
});

describe('法兰盘与开口壳体', () => {
  it('法兰盘：4 孔阵列 + 中心孔 + 外缘倒角，壁厚约束通过', () => {
    const built = buildDesignPart(FLANGE_PLATE);
    expect(built.violations).toEqual([]);
    const flange = built.facts[0];
    expect(flange.size).toEqual([200, 200, 20]);
    expect(flange.watertight).toBe(true);
    expect(flange.featureCount).toBe(6);
  });

  it('开口壳体：抽壳 + 顶面开口，壁厚约等于壳厚', () => {
    const built = buildDesignPart(ENCLOSURE);
    expect(built.violations).toEqual([]);
    const shell = built.model.parts[0];
    expect(shell.features.some((f) => f.kind === 'shell' && f.open)).toBe(true);
    expect(built.facts[0].watertight).toBe(true);
  });
});

describe('AI 变更提案对比', () => {
  const before = buildDesignPart(FLANGE_PLATE).model;

  it('未变更时没有实质变更', () => {
    const after = buildDesignPart(FLANGE_PLATE).model;
    const diff = diffDesignPartModels(before, after);
    expect(diff.hasChanges).toBe(false);
    expect(diff.changes.every((c) => c.kind === 'unchanged')).toBe(true);
    expect(diff.violations).toEqual([]);
  });

  it('改厚度：产出受影响稳定对象 ID 与体积变化量', () => {
    const after = ygeo.runPipe(
      FLANGE_PLATE.script.replace('box(200, 200, 20)', 'box(200, 200, 24)'),
    ).model;
    const diff = diffDesignPartModels(before, after);
    expect(diff.hasChanges).toBe(true);
    const change = diff.changes.find((c) => c.partId === 'flange')!;
    expect(change.kind).toBe('modified');
    expect(change.deltas.some((d) => d.metric === '体积' && d.after > d.before)).toBe(true);
    expect(change.before!.size).toEqual([200, 200, 20]);
    expect(change.after!.size).toEqual([200, 200, 24]);
  });

  it('新增 / 删除部件被识别为 added / removed', () => {
    const after = ygeo.runPipe(`${FLANGE_PLATE.script}\ngasket = box(180, 180, 2)`).model;
    const diff = diffDesignPartModels(before, after);
    expect(diff.changes.find((c) => c.partId === 'gasket')!.kind).toBe('added');

    const removed = ygeo.runPipe('units("mm")\nother = box(10, 10, 10)').model;
    const diff2 = diffDesignPartModels(before, removed);
    expect(diff2.changes.find((c) => c.partId === 'flange')!.kind).toBe('removed');
  });

  it('变更后违反约束会被列进提案（不能悄悄通过）', () => {
    const after = ygeo.runPipe(`
      units("mm")
      thin = box(200, 200, 4)
      constraint("minWallThickness", 8, parts=["thin"])
    `).model;
    const diff = diffDesignPartModels(before, after);
    expect(diff.violations.length).toBeGreaterThan(0);
    expect(diff.violations[0]).toContain('最小壁厚');
  });

  it('摘要含变更前后、约束结果与几何事实口径', () => {
    const after = ygeo.runPipe(
      FLANGE_PLATE.script.replace('box(200, 200, 20)', 'box(200, 200, 24)'),
    ).model;
    const lines = summarizeDesignPartDiff(diffDesignPartModels(before, after));
    expect(lines.join('\n')).toContain('对象 flange');
    expect(lines.join('\n')).toContain('体积');
    expect(lines.join('\n')).toContain('约束检查：全部通过');
    expect(lines.join('\n')).toContain('不含公差、工艺与结构复核');
  });

  it('designPartFacts 与模型一一对应', () => {
    const facts = designPartFacts(before);
    expect(facts.map((f) => f.partId)).toEqual(before.parts.map((p) => p.name));
  });
});
