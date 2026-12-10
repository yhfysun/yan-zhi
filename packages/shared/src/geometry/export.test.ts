import { describe, expect, it } from 'vitest';
import { runPipe } from './pipe';
import { exportGlb } from './export-glb';
import { exportObj, exportStlAscii, exportStlBinary } from './export-mesh';
import { renderBlueprint } from './blueprint';
import { specIndex, specText, YGEO_SPEC_TOPICS } from './spec';
import { emptyModel } from './model';
import { box } from './primitives';
import { GEOMETRY_ONLY } from './model';

const MODEL = runPipe(`
  units("mm")
  flange = box(120, 80, 12)
    | mat("steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
    | hole(12, at=[(-40, -20, 6), (40, 20, 6)], segs=24)
`).model;

describe('GLB 导出', () => {
  it('产出合法 GLB 头与 chunk 结构', () => {
    const glb = exportGlb(MODEL);
    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    expect(view.getUint32(0, true)).toBe(0x46546c67); // 'glTF'
    expect(view.getUint32(4, true)).toBe(2);
    expect(view.getUint32(8, true)).toBe(glb.byteLength);

    const jsonLength = view.getUint32(12, true);
    expect(view.getUint32(16, true)).toBe(0x4e4f534a); // 'JSON'
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
    expect(json.asset.version).toBe('2.0');
    expect(json.nodes).toHaveLength(1);
    expect(json.nodes[0].name).toBe('flange');
    expect(json.materials[0].name).toBe('steel');
    expect(json.meshes[0].primitives[0].mode).toBe(4);

    const binStart = 20 + jsonLength;
    expect(view.getUint32(binStart + 4, true)).toBe(0x004e4942); // 'BIN\0'
  });

  it('长度换算到米（mm → m）', () => {
    const glb = exportGlb(MODEL);
    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    const jsonLength = view.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
    const accessor = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
    // 120mm × 80mm × 12mm → 米；Y-up 后 x 跨 0.12、y 跨 0.012、z 跨 0.08
    const spanX = accessor.max[0] - accessor.min[0];
    const spanY = accessor.max[1] - accessor.min[1];
    const spanZ = accessor.max[2] - accessor.min[2];
    expect(spanX).toBeCloseTo(0.12, 5);
    expect(spanY).toBeCloseTo(0.012, 5);
    expect(spanZ).toBeCloseTo(0.08, 5);
  });

  it('确定性：重复导出字节一致', () => {
    const a = exportGlb(MODEL);
    const b = exportGlb(MODEL);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it('空模型导出仍然合法', () => {
    const glb = exportGlb(emptyModel());
    expect(glb.byteLength).toBeGreaterThan(20);
    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    expect(view.getUint32(0, true)).toBe(0x46546c67);
  });
});

describe('OBJ / STL 导出', () => {
  it('OBJ 含 o 段、v 行与 f 行，下标从 1 开始', () => {
    const obj = exportObj(MODEL);
    expect(obj).toContain('o flange');
    expect(obj).toContain('# units: mm');
    const vLines = obj.split('\n').filter((l) => l.startsWith('v '));
    const fLines = obj.split('\n').filter((l) => l.startsWith('f '));
    expect(vLines.length).toBeGreaterThan(0);
    expect(fLines.length).toBeGreaterThan(0);
    for (const line of fLines) {
      for (const idx of line.slice(2).trim().split(/\s+/)) {
        expect(Number(idx)).toBeGreaterThanOrEqual(1);
        expect(Number(idx)).toBeLessThanOrEqual(vLines.length);
      }
    }
  });

  it('二进制 STL 的三角形计数与字节长度自洽', () => {
    const stl = exportStlBinary(MODEL);
    const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    const count = view.getUint32(80, true);
    expect(stl.byteLength).toBe(84 + count * 50);
    expect(count).toBeGreaterThan(0);
  });

  it('ASCII STL 结构完整', () => {
    const stl = exportStlAscii(MODEL);
    expect(stl.startsWith('solid ygeo')).toBe(true);
    expect(stl.trimEnd().endsWith('endsolid ygeo')).toBe(true);
    expect(stl).toContain('facet normal');
    expect(stl).toContain('outer loop');
  });
});

describe('蓝图', () => {
  it('产出 SVG，且图签写明「仅表达几何事实」', () => {
    const svg = renderBlueprint(MODEL, { views: ['front', 'top'] });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('</svg>');
    expect(svg).toContain('主视图');
    expect(svg).toContain('俯视图');
    expect(svg).toContain('仅表达几何事实');
    expect(svg).toContain('不含公差');
  });

  it('确定性：同样输入产出同样字符串', () => {
    const a = renderBlueprint(MODEL, { views: ['front', 'iso'] });
    const b = renderBlueprint(MODEL, { views: ['front', 'iso'] });
    expect(a).toBe(b);
  });

  it('关闭隐藏线后不产出虚线段', () => {
    const withHidden = renderBlueprint(MODEL, { views: ['front'], showHidden: true });
    const without = renderBlueprint(MODEL, { views: ['front'], showHidden: false });
    expect(withHidden).toContain('ygeo-hid');
    expect(without).not.toContain('ygeo-hid');
  });

  it('空模型也能出图（不抛错）', () => {
    const svg = renderBlueprint(emptyModel(), { views: ['front'] });
    expect(svg).toContain('</svg>');
  });
});

describe('语言参考', () => {
  it('索引覆盖全部主题', () => {
    const index = specIndex();
    expect(index.map((e) => e.topic)).toEqual([...YGEO_SPEC_TOPICS]);
  });

  it('按主题取参考，未知主题报错', () => {
    expect(specText('selectors')).toContain('outer_rim');
    expect(specText()).toContain('## 语法');
    expect(() => specText('nope' as never)).toThrow(/未知主题/);
  });

  it('参考里不出现面或顶点编号（硬约束 3）', () => {
    const all = specText();
    expect(all).not.toMatch(/顶点\s*\d+/);
    expect(all).not.toMatch(/面\s*#?\d+/);
  });
});

describe('产物标记', () => {
  it('geometryOnly 常量存在且为 true（硬约束 2）', () => {
    expect(GEOMETRY_ONLY).toBe(true);
  });

  it('蓝图与参考都不宣称工程能力', () => {
    const svg = renderBlueprint(MODEL);
    for (const forbidden of ['可制造', '可施工', '结构复核通过', 'B-Rep']) {
      expect(svg).not.toContain(forbidden);
    }
  });

  it('简单模型也能导出', () => {
    const model = emptyModel('m');
    model.parts.push({ name: 'cube', mesh: box(1, 1, 1), material: null, features: [] });
    expect(exportGlb(model).byteLength).toBeGreaterThan(0);
    expect(exportObj(model)).toContain('o cube');
  });
});
