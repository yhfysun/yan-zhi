// ygeo · 最小 GLB writer（glTF 2.0 binary）。
//
// 零依赖：直接按规范拼 JSON chunk + BIN chunk。
//   · 模型坐标系 z 向上 → glTF 的 Y-up：(x, y, z) → (x, z, −y)（纯旋转，绕序不变）；
//   · 长度按 units 换算到米（glTF 规定单位是米）；
//   · 每个零件一个 node + 一个 mesh，平面着色（三角形汤）。
//
// 确定性（硬约束 7）：不含时间戳、不含随机数、JSON 键顺序固定，
// 同一脚本同参数必然产出字节一致的 GLB。

import { type Model, unitToMeter } from './model';
import { triangleSoup } from './features';

const GLB_MAGIC = 0x46546c67; // 'glTF'
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const CHUNK_BIN = 0x004e4942; // 'BIN\0'

const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

interface BufferBuilder {
  chunks: Uint8Array[];
  offset: number;
}

/**
 * 追加一段数据并返回它在 buffer 里的**起始偏移**。
 *
 * ★ 这里曾经 `return target`（把 34962/34963 当成偏移写进 bufferViews[].byteOffset），
 *   导致每个 bufferView 都指向 buffer 之外、且互相重叠 —— 产出的 GLB 全部损坏，
 *   而只校验 magic/version/accessor 的测试全绿。偏移必须由调用方回填。
 */
function pushChunk(b: BufferBuilder, data: Uint8Array): number {
  const pad = (4 - (b.offset % 4)) % 4;
  if (pad > 0) {
    b.chunks.push(new Uint8Array(pad));
    b.offset += pad;
  }
  const byteOffset = b.offset;
  b.chunks.push(data);
  b.offset += data.byteLength;
  return byteOffset;
}

function asBytes(view: ArrayBufferView): Uint8Array {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}

/** z-up → Y-up，并换算到米 */
function toGlb(x: number, y: number, z: number, k: number): [number, number, number] {
  return [x * k, z * k, -y * k];
}

export function exportGlb(model: Model): Uint8Array {
  const k = unitToMeter(model.units);
  const builder: BufferBuilder = { chunks: [], offset: 0 };

  const bufferViews: Array<Record<string, number>> = [];
  const accessors: Array<Record<string, unknown>> = [];
  const materials: Array<Record<string, unknown>> = [];
  const meshes: Array<Record<string, unknown>> = [];
  const nodes: Array<Record<string, unknown>> = [];

  const addView = (data: Uint8Array, target: number): number => {
    const byteOffset = pushChunk(builder, data);
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: data.byteLength,
      target,
    });
    return bufferViews.length - 1;
  };

  for (const part of model.parts) {
    const soup = triangleSoup(part.mesh);
    const vertexCount = soup.positions.length / 3;
    if (vertexCount === 0) continue;

    const positions = new Float32Array(vertexCount * 3);
    const normals = new Float32Array(vertexCount * 3);
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < vertexCount; i++) {
      const p = toGlb(soup.positions[i * 3], soup.positions[i * 3 + 1], soup.positions[i * 3 + 2], k);
      positions[i * 3] = p[0];
      positions[i * 3 + 1] = p[1];
      positions[i * 3 + 2] = p[2];
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
      if (p[2] < minZ) minZ = p[2];
      if (p[2] > maxZ) maxZ = p[2];
      const n = toGlb(soup.normals[i * 3], soup.normals[i * 3 + 1], soup.normals[i * 3 + 2], 1);
      normals[i * 3] = n[0];
      normals[i * 3 + 1] = n[1];
      normals[i * 3 + 2] = n[2];
    }
    const indices = new Uint32Array(soup.indices);

    const posView = addView(asBytes(positions), ARRAY_BUFFER);
    const nrmView = addView(asBytes(normals), ARRAY_BUFFER);
    const idxView = addView(asBytes(indices), ELEMENT_ARRAY_BUFFER);

    accessors.push({
      bufferView: posView,
      componentType: 5126, // FLOAT
      count: vertexCount,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    });
    const posAccessor = accessors.length - 1;
    accessors.push({
      bufferView: nrmView,
      componentType: 5126,
      count: vertexCount,
      type: 'VEC3',
    });
    const nrmAccessor = accessors.length - 1;
    accessors.push({
      bufferView: idxView,
      componentType: 5125, // UNSIGNED_INT
      count: indices.length,
      type: 'SCALAR',
    });
    const idxAccessor = accessors.length - 1;

    const mat = part.material;
    materials.push({
      name: mat?.name ?? `${part.name}-default`,
      pbrMetallicRoughness: {
        baseColorFactor: [
          mat?.color[0] ?? 0.8,
          mat?.color[1] ?? 0.8,
          mat?.color[2] ?? 0.8,
          1,
        ],
        metallicFactor: mat?.metallic ?? 0,
        roughnessFactor: mat?.roughness ?? 0.6,
      },
    });
    const materialIndex = materials.length - 1;

    meshes.push({
      name: part.name,
      primitives: [
        {
          attributes: { POSITION: posAccessor, NORMAL: nrmAccessor },
          indices: idxAccessor,
          material: materialIndex,
          mode: 4, // TRIANGLES
        },
      ],
    });
    nodes.push({ name: part.name, mesh: meshes.length - 1 });
  }

  const binLength = builder.offset;
  const json = {
    asset: { version: '2.0', generator: 'ygeo' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLength }],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const jsonLength = jsonBytes.byteLength + jsonPad;
  const binPad = (4 - (binLength % 4)) % 4;
  const binChunkLength = binLength + binPad;

  const total = 12 + 8 + jsonLength + 8 + binChunkLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, total, true);

  view.setUint32(12, jsonLength, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i++) out[20 + jsonBytes.byteLength + i] = 0x20; // JSON 用空格补齐

  const binStart = 20 + jsonLength;
  view.setUint32(binStart, binChunkLength, true);
  view.setUint32(binStart + 4, CHUNK_BIN, true);
  let cursor = binStart + 8;
  for (const chunk of builder.chunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  // BIN chunk 用 0 补齐，out 已初始化为 0

  return out;
}
