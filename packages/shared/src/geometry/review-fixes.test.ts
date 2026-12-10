/**
 * 代码审查发现的问题的回归守门（2026-12-09）。
 *
 * 每个用例都对应一个**实测复现过的缺陷**。它们此前全部是静默的：
 * 要么测试只校验了「看起来对」的部分（GLB 的 magic 与 accessor），
 * 要么缺陷表现为「不报错但结果错」（接触图、位置参数、约束 fail-open）。
 */
import { describe, expect, it } from 'vitest';
import * as ygeo from './index';

describe('GLB · bufferView 偏移（审查 #1，严重）', () => {
  const glb = ygeo.exportGlb(ygeo.runPipe('units("mm")\npart = box(10, 20, 30)').model);
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
  const bufferLength = json.buffers[0].byteLength as number;

  it('每个 bufferView 都落在 buffer 之内', () => {
    for (const bv of json.bufferViews) {
      expect(bv.byteOffset + bv.byteLength, `bufferView ${bv.byteOffset}`).toBeLessThanOrEqual(bufferLength);
    }
  });

  it('bufferView 互不重叠', () => {
    const spans = json.bufferViews
      .map((bv: { byteOffset: number; byteLength: number }) => [bv.byteOffset, bv.byteOffset + bv.byteLength])
      .sort((a: number[], b: number[]) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++) {
      expect(spans[i][0], `第 ${i} 个 bufferView 与前一个重叠`).toBeGreaterThanOrEqual(spans[i - 1][1]);
    }
  });

  it('偏移不是 target 常量（34962 / 34963）', () => {
    for (const bv of json.bufferViews) {
      expect([34962, 34963]).not.toContain(bv.byteOffset);
    }
  });
});

describe('接触图 · 穿过式相交（审查 #2，严重）', () => {
  it('圆柱穿过板心必须报 INTERSECTING，而不是 DISJOINT', () => {
    const { model } = ygeo.runPipe(`
      units("mm")
      plate = box(100, 100, 4)
      rod = cyl(5, 80, segs=32)
    `);
    const pair = ygeo.classifyPair(model.parts[0], model.parts[1]);
    // 早期只有「顶点是否在对方内部」一道判定，两边顶点都在对方之外 → DISJOINT
    expect(pair.relation).toBe('INTERSECTING');
    expect(pair.distance).toBe(0);
  });

  it('面贴面仍然是 CONTACT（倒角的 ulp 漂移不能误判成刺穿）', () => {
    const { model } = ygeo.runPipe(`
      units("mm")
      plate = box(240, 240, 12) | bevel(outer_rim, 2)
      rib = box(100, 8, 12) | translate((0, -60, -12))
    `);
    const pair = ygeo.classifyPair(model.parts[0], model.parts[1]);
    expect(pair.relation).toBe('CONTACT');
  });

  it('间隙采样不会量出假值（相交时返回 0）', () => {
    const a = ygeo.box(100, 100, 4);
    const b = ygeo.cyl(5, 80, { segs: 32 });
    expect(ygeo.clearance(a, b)).toBe(0);
  });
});

describe('DSL · local 语句（审查 #3，严重）', () => {
  it('local 定义的形状不进模型（否则留下幽灵基件）', () => {
    const { model } = ygeo.runPipe(`
      units("mm")
      local rib = box(100, 8, 12)
      rib1 = rib | translate((0, -60, 0))
      rib2 = rib | translate((0, 60, 0))
    `);
    expect(model.parts.map((p) => p.name)).toEqual(['rib1', 'rib2']);
  });

  it('不用 local 时基件确实会留下（缺陷可复现）', () => {
    const { model } = ygeo.runPipe(`
      units("mm")
      rib = box(100, 8, 12)
      rib1 = rib | translate((0, -60, 0))
    `);
    expect(model.parts.map((p) => p.name)).toEqual(['rib', 'rib1']);
  });

  it('引用未定义的 local 报错并列出已定义部件', () => {
    expect(() => ygeo.runPipe('a = box(1,1,1) | translate((0,0,0))\nb = nope | translate((1,0,0))'))
      .toThrow(/未定义的部件或局部形状/);
  });
});

describe('DSL · 位置参数不能被静默丢弃（审查 #4）', () => {
  it('hole 的位置参数 depth 生效（早期静默变通孔）', () => {
    const blind = ygeo.runPipe('units("mm")\na = box(40, 40, 40) | hole(5, (0, 0, 20), 5)').model;
    const through = ygeo.runPipe('units("mm")\na = box(40, 40, 40) | hole(5, (0, 0, 20))').model;
    const blindVolume = ygeo.signedVolume(blind.parts[0].mesh);
    const throughVolume = ygeo.signedVolume(through.parts[0].mesh);
    // 盲孔只挖 5mm，通孔挖穿 40mm → 盲孔体积更大
    expect(blindVolume).toBeGreaterThan(throughVolume);
  });

  it('mat 的位置参数 color 生效', () => {
    const { model } = ygeo.runPipe('a = box(1,1,1) | mat("steel", (0.1, 0.2, 0.3))');
    expect(model.parts[0].material?.color).toEqual([0.1, 0.2, 0.3]);
  });

  it('constraint 的位置参数 parts 生效（早期约束意外扩大到全部部件）', () => {
    const { violations } = ygeo.runPipe(`
      units("mm")
      a = box(100, 10, 10)
      b = box(10, 10, 10)
      constraint("maxBoundingBox", (50, 50, 50), ["a"])
    `);
    // 只该报 a，不该报 b
    expect(violations).toHaveLength(1);
    expect(violations[0].part).toBe('a');
  });
});

describe('约束 · 部件名写错不能静默失效（审查 #5）', () => {
  it('strict 模式下引用不存在的部件会拒绝执行', () => {
    expect(() => ygeo.runPipe(`
      units("mm")
      a = box(10, 10, 10)
      constraint("minWallThickness", 999, parts=["typo"])
    `, { strict: true })).toThrow(/不存在的部件/);
  });

  it('非 strict 模式也会列出违反，而不是当成通过', () => {
    const { violations } = ygeo.runPipe(`
      units("mm")
      a = box(10, 10, 10)
      constraint("minWallThickness", 999, parts=["typo"])
    `);
    expect(violations.length).toBeGreaterThan(0);
  });
});

describe('蓝图 · 隐藏线采样（审查 #6）', () => {
  it('长边只有一端被遮挡时判定为部分隐藏（采样点必须落在边的不同位置）', () => {
    // 一块板 + 一块只挡住板左半边的小板
    const { model } = ygeo.runPipe(`
      units("mm")
      plate = box(200, 100, 4)
      cover = box(100, 100, 4) | translate((-50, 0, 6))
    `);
    const [front] = ygeo.projectBlueprintViews(model, ['front']);
    const mixed = front.segments.some((s) => s.hidden) && front.segments.some((s) => !s.hidden);
    expect(mixed).toBe(true);
  });
});

describe('hole · 刀具形状校验（审查 #7）', () => {
  it('非圆柱刀具直接报错（早期静默变成圆孔）', () => {
    expect(() => ygeo.runPipe('units("mm")\na = box(100, 100, 10) | hole(box(10, 20, 30))'))
      .toThrow(/只支持圆柱/);
  });

  it('圆柱刀具仍然可用', () => {
    const { model } = ygeo.runPipe('units("mm")\na = box(100, 100, 10) | hole(cyl(5, 10))');
    expect(model.parts[0].features.some((f) => f.kind === 'hole')).toBe(true);
  });
});

describe('.ypart.json · 反序列化校验（审查 #8）', () => {
  const good = ygeo.serializeModel(ygeo.runPipe('units("mm")\na = box(1, 1, 1)').model);

  it('合法文件能读回', () => {
    expect(ygeo.deserializeModel(good).parts).toHaveLength(1);
  });

  it('NaN 坐标被拒绝', () => {
    const bad = JSON.parse(JSON.stringify(good));
    bad.parts[0].positions[0] = 'abc';
    expect(() => ygeo.deserializeModel(bad)).toThrow(/不是有限数/);
  });

  it('越界顶点索引被拒绝', () => {
    const bad = JSON.parse(JSON.stringify(good));
    bad.parts[0].faces[0][0] = 999;
    expect(() => ygeo.deserializeModel(bad)).toThrow(/越界/);
  });

  it('tags 长度与 faces 不一致被拒绝', () => {
    const bad = JSON.parse(JSON.stringify(good));
    bad.parts[0].tags = [];
    expect(() => ygeo.deserializeModel(bad)).toThrow(/tags 长度与 faces 不一致/);
  });
});

describe('截面 · 环必须闭合（审查 #10）', () => {
  it('正常零件的截面环闭合且面积正确', () => {
    const r = ygeo.section(ygeo.box(4, 6, 2), 0);
    expect(r.loopCount).toBe(1);
    expect(r.area).toBeCloseTo(24, 6);
  });
});

describe('资源上限（审查 #11）', () => {
  it('分段数超限报可执行的错，而不是把进程打死', () => {
    expect(() => ygeo.cyl(1, 1, { segs: 100000000 })).toThrow(/超过上限/);
  });

  it('阵列数量超限报可执行的错', () => {
    expect(() => ygeo.patternLinear(ygeo.box(1, 1, 1), 'x', 1000000, 1)).toThrow(/超过上限/);
  });

  it('上限常量可查', () => {
    expect(ygeo.MAX_SEGMENTS).toBe(4096);
    expect(ygeo.MAX_PATTERN_COUNT).toBe(4096);
    expect(ygeo.MAX_TRIANGLES).toBe(2_000_000);
  });
});

describe('三角化 · 朝向（审查 #9）', () => {
  /**
   * 根因：早期把**所有**落在耳朵三角形里的顶点都当否决者。
   * 正确判据（earcut 的 isEar）是**只有凹顶点才能否决耳朵** ——
   * 凸顶点落在耳朵里是正常的。过度否决导致找不到耳朵、走进强制切分支，
   * 产出反向三角形（体积/质心/法向量全错且不报错）。
   */
  function reversedTriangleCount(model: ygeo.Model): number {
    let reversed = 0;
    for (const part of model.parts) {
      for (const t of ygeo.meshTriangles(part.mesh)) {
        const n = ygeo.normalize(ygeo.cross(ygeo.sub(t.b, t.a), ygeo.sub(t.c, t.a)));
        // 与所属面的法向量比较
        const faceNormal = ygeo.faceNormal(part.mesh, t.face);
        if (ygeo.dot(n, faceNormal) < 0) reversed++;
      }
    }
    return reversed;
  }

  it('多孔零件（MB-120 的 5 孔）不再产出反向三角形', () => {
    const { model } = ygeo.runPipe(`
      units("mm")
      plate = box(240, 240, 12)
        | hole(16, at=[(0, 0, 6)], segs=48)
        | hole(4.5, at=[(-95, -95, 6), (95, -95, 6), (-95, 95, 6), (95, 95, 6)], segs=24)
    `);
    expect(reversedTriangleCount(model)).toBe(0);
    expect(ygeo.analyzeManifold(model.parts[0].mesh).watertight).toBe(true);
  });

  it('开口抽壳（多环）也没有反向三角形', () => {
    const { model } = ygeo.runPipe('units("mm")\ncup = box(100, 100, 100) | shell(5, open=top)');
    expect(reversedTriangleCount(model)).toBe(0);
  });

  it('闸门仍然拦得住真正的问题（自交桥接）', () => {
    // 孔互相重叠 → 三角化自交 → 应当被拦下
    expect(() => ygeo.runPipe(`
      units("mm")
      a = box(100, 100, 10) | hole(20, at=[(0, 0, 5), (15, 0, 5)])
    `)).toThrow(/相互重叠/);
  });
});
