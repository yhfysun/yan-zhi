import { describe, expect, it } from 'vitest';
import { PipeError, runPipe } from './pipe';
import { analyzeManifold, signedVolume } from './mesh';
import { exportGlb } from './export-glb';

const FLANGE = `
units("mm")
flange = box(120, 80, 12)
  | mat("steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | hole(12, at=[(-40, -20, 6), (40, -20, 6), (-40, 20, 6), (40, 20, 6)], segs=32)
  | bevel(outer_rim, 2)
out(["glb", "svg"])
`;

describe('YGeo-Pipe 解析与执行', () => {
  it('法兰：4 孔 + 顶缘倒角，产出水密零件', () => {
    const { model } = runPipe(FLANGE);
    expect(model.units).toBe('mm');
    expect(model.parts).toHaveLength(1);
    const part = model.parts[0];
    expect(part.name).toBe('flange');
    expect(part.material?.name).toBe('steel');
    expect(part.features.filter((f) => f.kind === 'hole')).toHaveLength(4);
    expect(part.features.some((f) => f.kind === 'bevel')).toBe(true);
    const report = analyzeManifold(part.mesh);
    expect(report.watertight).toBe(true);
    expect(signedVolume(part.mesh)).toBeGreaterThan(0);
    expect(model.requestedOutputs).toEqual(['glb', 'svg']);
  });

  it('通孔体积与解析解一致', () => {
    const { model } = runPipe(`
      units("mm")
      plate = box(100, 100, 10) | hole(10, at=[(0, 0, 5)], segs=64)
    `);
    const expected = 100 * 100 * 10 - Math.PI * 100 * 10;
    expect(Math.abs(signedVolume(model.parts[0].mesh) - expected)).toBeLessThan(20);
  });

  it('on(base) 把零件叠到另一部件顶面', () => {
    const { model } = runPipe(`
      base = box(10, 10, 2)
      cap = box(4, 4, 1) | on(base)
    `);
    expect(model.parts).toHaveLength(2);
    const cap = model.parts.find((p) => p.name === 'cap')!;
    // base 顶面 z = 1，cap 自身高 1 且中心在原点 → 底面应落在 z = 1
    let minZ = Infinity;
    for (let i = 0; i < cap.mesh.positions.length / 3; i++) {
      minZ = Math.min(minZ, cap.mesh.positions[i * 3 + 2]);
    }
    expect(minZ).toBeCloseTo(1, 9);
  });

  it('查询语句把几何事实写进 observations', () => {
    const { model } = runPipe(`
      a = box(10, 10, 10)
      b = box(10, 10, 10) | translate((30, 0, 0))
      section(a, 0)
      clearance(a, b)
      contact()
    `);
    const kinds = model.observations.map((o) => o.kind);
    expect(kinds).toEqual(['section', 'clearance', 'contact']);
    const sec = model.observations[0];
    expect(sec.kind === 'section' && sec.area).toBeCloseTo(100, 6);
    const clr = model.observations[1];
    expect(clr.kind === 'clearance' && clr.distance).toBeCloseTo(20, 6);
    const contact = model.observations[2];
    expect(contact.kind === 'contact' && contact.pairs[0].relation).toBe('DISJOINT');
  });

  it('装配接触图能区分贴合与分离', () => {
    const { model } = runPipe(`
      a = box(10, 10, 10)
      b = box(10, 10, 10) | translate((10, 0, 0))
      c = box(10, 10, 10) | translate((100, 0, 0))
      contact()
    `);
    const contact = model.observations.find((o) => o.kind === 'contact');
    expect(contact?.kind).toBe('contact');
    if (contact?.kind !== 'contact') throw new Error('unreachable');
    const ab = contact.pairs.find((p) => p.a === 'a' && p.b === 'b')!;
    const ac = contact.pairs.find((p) => p.a === 'a' && p.b === 'c')!;
    expect(ab.relation).toBe('CONTACT');
    expect(ac.relation).toBe('DISJOINT');
  });

  it('确定性：同脚本两次执行产出字节一致的 GLB', () => {
    const a = exportGlb(runPipe(FLANGE).model);
    const b = exportGlb(runPipe(FLANGE).model);
    expect(a.length).toBe(b.length);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});

describe('YGeo-Pipe 报错带行列号', () => {
  it('语法错误定位到行列', () => {
    try {
      runPipe('a = box(1, 2, 3)\nb = box(1, 2\n');
      throw new Error('应当抛错');
    } catch (e) {
      expect(e).toBeInstanceOf(PipeError);
      // 括号没闭合：报错落在缺失的 ")" 处（文件末尾）
      expect((e as PipeError).line).toBeGreaterThanOrEqual(2);
      expect((e as PipeError).message).toMatch(/期望 "\)"/);
    }
  });

  it('未知操作 / 未知标识符 / 未知语句都报错', () => {
    expect(() => runPipe('a = box(1,1,1) | frobnicate(1)')).toThrow(/未知操作/);
    expect(() => runPipe('a = box(1,1,1) | bevel(nonsense, 1)')).toThrow(/不是选择器/);
    expect(() => runPipe('frobnicate(1)')).toThrow(/未知语句/);
  });

  it('未定义部件引用报错并列出已定义部件', () => {
    expect(() => runPipe('a = box(1,1,1)\nb = box(1,1,1) | on(missing)')).toThrow(/未定义的部件 "missing"/);
  });

  it('单位非法时报错', () => {
    expect(() => runPipe('units("furlong")')).toThrow(/不支持的单位/);
  });

  it('几何错误不会被吞掉：孔越界直接报错', () => {
    expect(() => runPipe('a = box(10, 10, 1) | hole(20, at=[(0, 0, 0.5)])')).toThrow(/越出面边界/);
  });
});

describe('约束与严格模式', () => {
  it('非严格模式返回违反清单', () => {
    const { violations } = runPipe(`
      a = box(10, 10, 10)
      constraint("requireWatertight", parts=["a"])
    `);
    expect(violations).toHaveLength(0);
  });

  it('壁厚低于下限：非严格返回违反，严格模式拒绝整条脚本', () => {
    const script = `
      cup = box(20, 20, 20) | shell(0.5, open=top)
      constraint("minWallThickness", 5, parts=["cup"])
    `;
    const loose = runPipe(script);
    expect(loose.violations.length).toBeGreaterThan(0);
    expect(loose.violations[0].constraintKind).toBe('minWallThickness');
    expect(() => runPipe(script, { strict: true })).toThrow(/约束未满足/);
  });

  it('包围盒上限约束', () => {
    const { violations } = runPipe(`
      a = box(100, 10, 10)
      constraint("maxBoundingBox", (50, 50, 50), parts=["a"])
    `);
    expect(violations.some((v) => v.constraintKind === 'maxBoundingBox')).toBe(true);
  });
});
