// ygeo · OBJ / STL 导出。
//
// 与 GLB 不同，这两个格式保持**模型坐标系（z 向上）**，因为 STL 主要用于 3D 打印，
// 打印切片软件默认 z 向上；改成 Y-up 反而会让切片结果躺倒。
// 长度保持脚本声明的 units（不换算到米），由下游按需处理。

import { type Model } from './model';
import { triangleSoup } from './features';

function round(n: number): string {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? '0' : String(r);
}

/** Wavefront OBJ（每个零件一个 o 段，平面着色三角形） */
export function exportObj(model: Model): string {
  const lines: string[] = ['# ygeo export', `# units: ${model.units}`];
  let base = 0;
  for (const part of model.parts) {
    const soup = triangleSoup(part.mesh);
    const count = soup.positions.length / 3;
    if (count === 0) continue;
    lines.push(`o ${part.name}`);
    for (let i = 0; i < count; i++) {
      lines.push(
        `v ${round(soup.positions[i * 3])} ${round(soup.positions[i * 3 + 1])} ${round(soup.positions[i * 3 + 2])}`,
      );
    }
    for (let i = 0; i < soup.indices.length; i += 3) {
      lines.push(`f ${base + soup.indices[i] + 1} ${base + soup.indices[i + 1] + 1} ${base + soup.indices[i + 2] + 1}`);
    }
    base += count;
  }
  return lines.join('\n') + '\n';
}

/** 二进制 STL（80 字节头 + 三角形计数 + 每三角形 50 字节） */
export function exportStlBinary(model: Model): Uint8Array {
  const soups = model.parts.map((p) => triangleSoup(p.mesh));
  const triangleCount = soups.reduce((sum, s) => sum + s.indices.length / 3, 0);
  const out = new Uint8Array(84 + triangleCount * 50);
  const view = new DataView(out.buffer);
  const header = new TextEncoder().encode('ygeo export (geometry only)');
  out.set(header.subarray(0, 80), 0);
  view.setUint32(80, triangleCount, true);

  let cursor = 84;
  for (const soup of soups) {
    for (let i = 0; i < soup.indices.length; i += 3) {
      const a = soup.indices[i] * 3;
      const b = soup.indices[i + 1] * 3;
      const c = soup.indices[i + 2] * 3;
      // 法向量取第一个顶点的面法线（三角形汤里三个顶点法线相同）
      view.setFloat32(cursor, soup.normals[a], true);
      view.setFloat32(cursor + 4, soup.normals[a + 1], true);
      view.setFloat32(cursor + 8, soup.normals[a + 2], true);
      for (let k = 0; k < 3; k++) {
        const o = k === 0 ? a : k === 1 ? b : c;
        view.setFloat32(cursor + 12 + k * 12, soup.positions[o], true);
        view.setFloat32(cursor + 16 + k * 12, soup.positions[o + 1], true);
        view.setFloat32(cursor + 20 + k * 12, soup.positions[o + 2], true);
      }
      view.setUint16(cursor + 48, 0, true);
      cursor += 50;
    }
  }
  return out;
}

/** ASCII STL */
export function exportStlAscii(model: Model): string {
  const lines: string[] = [`solid ygeo`];
  for (const part of model.parts) {
    const soup = triangleSoup(part.mesh);
    for (let i = 0; i < soup.indices.length; i += 3) {
      const a = soup.indices[i] * 3;
      const b = soup.indices[i + 1] * 3;
      const c = soup.indices[i + 2] * 3;
      lines.push(`  facet normal ${round(soup.normals[a])} ${round(soup.normals[a + 1])} ${round(soup.normals[a + 2])}`);
      lines.push('    outer loop');
      for (const o of [a, b, c]) {
        lines.push(`      vertex ${round(soup.positions[o])} ${round(soup.positions[o + 1])} ${round(soup.positions[o + 2])}`);
      }
      lines.push('    endloop');
      lines.push('  endfacet');
    }
  }
  lines.push('endsolid ygeo');
  return lines.join('\n') + '\n';
}
